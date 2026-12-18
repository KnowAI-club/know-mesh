#!/usr/bin/env node --no-warnings
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, backup } from 'node:sqlite';
import grpc from '@grpc/grpc-js';
import { ControlPlaneServer } from '@know-mesh/core';
import { CapabilityPillar, loadPamProto } from '@know-mesh/proto';
import * as pluginsPkg from '@know-mesh/plugins';
import {
  CloudIngressServer,
  OFFICIAL_PLUGIN_CATALOG,
  PluginProcessSupervisor,
  attachStdioMcpBridge,
  createOfficialPluginDriver,
} from '@know-mesh/plugins';
import type { OfficialPluginId, PamPluginDriver, WakeProvider } from '@know-mesh/plugins';
import { MissionControlDashboard } from '../src/ui/dashboard.ts';
import { runSixAgentDemo } from '../src/demo/run-demo.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function getArg(flag: string, fallback = ''): string {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return fallback;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function deriveScopedToken(masterToken: string, pluginId: string): string {
  const fn = (pluginsPkg as any).derivePluginIngressToken;
  if (typeof fn === 'function') {
    return fn(masterToken, pluginId);
  }
  return crypto.createHmac('sha256', masterToken).update(`know-mesh:ingress:${pluginId}`).digest('hex');
}

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function createBundleArchive(stageDir: string, outDir: string, archiveBase: string): { filename: string; fullPath: string } {
  const zipName = `${archiveBase}.zip`;
  const zipPath = path.resolve(outDir, zipName);
  if (fs.existsSync(zipPath)) fs.rmSync(zipPath, { force: true });

  try {
    execFileSync('zip', ['-rq', zipPath, '.'], { cwd: stageDir, stdio: 'pipe' });
    return { filename: zipName, fullPath: zipPath };
  } catch {
    const tgzName = `${archiveBase}.tar.gz`;
    const tgzPath = path.resolve(outDir, tgzName);
    if (fs.existsSync(tgzPath)) fs.rmSync(tgzPath, { force: true });
    execFileSync('tar', ['-czf', tgzPath, '-C', stageDir, '.'], { stdio: 'pipe' });
    return { filename: tgzName, fullPath: tgzPath };
  }
}

const cmd = process.argv[2] || 'help';

if (cmd === 'demo') {
  await runSixAgentDemo();
} else if (cmd === 'up') {
  const dataDir = process.env.PAM_DATA_DIR || path.resolve('./data');
  const tcpAddr = getArg('--tcp', process.env.PAM_TCP_ADDR || '0.0.0.0:50051');
  const udsPath = getArg('--uds', '/tmp/know-mesh/control.sock');
  const ingressHost = getArg('--ingress-host', process.env.PAM_INGRESS_HOST || '0.0.0.0');
  const ingressPort = Number(getArg('--ingress-port', process.env.PAM_INGRESS_PORT || '8443'));
  const uiPort = Number(getArg('--ui-port', process.env.PAM_UI_PORT || '8080'));
  const sharedSecret = process.env.PAM_SHARED_SECRET || 'know-mesh-dev-secret';
  const ingressToken = process.env.PAM_INGRESS_TOKEN || sharedSecret;
  const adminToken = process.env.PAM_ADMIN_TOKEN || sharedSecret;
  const domain = getArg('--domain', process.env.PAM_DOMAIN || 'mesh.knowaiclub.com');
  const publicBaseUrl = `https://${domain}`;
  const outOfProcess = hasFlag('--out-of-process');

  const drivers = new Map<string, PamPluginDriver>();
  let supervisor: PluginProcessSupervisor | null = null;
  let ingress: CloudIngressServer | null = null;

  const core = new ControlPlaneServer({
    dbPath: path.join(dataDir, 'control.db'),
    casDir: path.join(dataDir, 'cas'),
    sharedSecret,
    tcpAddress: tcpAddr,
    udsPath,
    onWakePlugin: (pluginId, seqNo, dispatch) => {
      ingress?.pushWakeNotification(pluginId, {
        seq_no: seqNo,
        attempt_id: dispatch.attempt_id,
        instruction: dispatch.instruction,
      });
    },
  });

  const bound = await core.start();

  const pluginIds = Object.keys(OFFICIAL_PLUGIN_CATALOG) as OfficialPluginId[];

  if (outOfProcess) {
    supervisor = new PluginProcessSupervisor();
    for (const id of pluginIds) {
      const driverScript = path.join(REPO_ROOT, 'packages', 'plugins', 'catalog', id, 'driver.ts');
      supervisor.register({
        pluginId: id,
        scriptPath: driverScript,
        args: ['--server', `unix://${bound.udsPath}`],
        env: {
          PAM_SHARED_SECRET: sharedSecret,
          PAM_PLUGIN_ID: id,
          PAM_SERVER_ADDR: `unix://${bound.udsPath}`,
        },
      });
    }
    supervisor.startAll();
  } else {
    // Connect all 6 official 24/7 plugin drivers locally over UDS into ControlPlaneServer
    for (const id of pluginIds) {
      const d = createOfficialPluginDriver(id, {
        serverAddress: `unix://${bound.udsPath}`,
        authToken: sharedSecret,
        supportsLocalCas: true,
      });
      await d.connect();
      drivers.set(id, d);
    }
  }

  const WebhookWakeCtor = (pluginsPkg as any).WebhookWakeProvider;
  const wakeProvider: WakeProvider | undefined =
    typeof WebhookWakeCtor === 'function' ? new WebhookWakeCtor() : undefined;

  const ingressOpts: any = {
    host: ingressHost,
    port: ingressPort,
    bearerToken: ingressToken,
    publicBaseUrl,
    drivers,
    wakeProvider,
  };
  ingress = new CloudIngressServer(ingressOpts);
  const boundIngress = await ingress.start();

  const ui = new MissionControlDashboard(core, {
    host: ingressHost,
    port: uiPort,
    adminToken,
    ingressToken,
    publicBaseUrl,
  });
  const boundUi = await ui.start();

  console.log('Know-Mesh 24/7 Headless Control Plane RUNNING');
  console.log(`  - Pure-gRPC TCP Spine : ${tcpAddr} (port ${bound.tcpPort})`);
  console.log(`  - Pure-gRPC UDS Spine : unix://${bound.udsPath}`);
  console.log(`  - Plugin Mode         : ${outOfProcess ? 'out-of-process (PluginProcessSupervisor)' : 'in-process (6 UDS drivers)'}`);
  console.log(`  - 24/7 Cloud Ingress  : http://${ingressHost}:${boundIngress}/ingress/<plugin_id>/mcp`);
  console.log(`  - Mission Control UI  : http://${ingressHost}:${boundUi}/`);
  console.log(`  - Public Base URL     : ${publicBaseUrl}`);

  const shutdown = async () => {
    await ui.stop();
    await ingress?.stop();
    if (supervisor) await supervisor.stopAll();
    for (const d of drivers.values()) await d.disconnect();
    await core.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} else if (cmd === 'tokens') {
  const sharedSecret = process.env.PAM_SHARED_SECRET || 'know-mesh-dev-secret';
  const ingressToken = process.env.PAM_INGRESS_TOKEN || sharedSecret;
  const domain = getArg('--domain', process.env.PAM_DOMAIN || 'mesh.knowaiclub.com');
  const baseUrl = `https://${domain}`;

  console.log(`Know-Mesh Scoped Per-Agent Ingress Credentials (${baseUrl})\n`);
  console.log(`OAuth Protected Resource : ${baseUrl}/.well-known/oauth-protected-resource`);
  console.log(`OAuth Auth Server        : ${baseUrl}/.well-known/oauth-authorization-server`);
  console.log(`Privacy Policy           : ${baseUrl}/privacy`);
  console.log(`Terms of Service         : ${baseUrl}/terms\n`);

  for (const id of Object.keys(OFFICIAL_PLUGIN_CATALOG) as OfficialPluginId[]) {
    const profile = OFFICIAL_PLUGIN_CATALOG[id];
    const token = deriveScopedToken(ingressToken, id);
    console.log(`[${id}] ${profile.displayName} (${profile.vendor})`);
    console.log(`  MCP URL         : ${baseUrl}/ingress/${id}/mcp`);
    console.log(`  OAuth Client ID : know-mesh-${id}`);
    console.log(`  Bearer Token    : ${token}\n`);
  }
} else if (cmd === 'package-plugins') {
  const outDir = path.resolve(getArg('--out', './dist/marketplace'));
  const domain = getArg('--domain', process.env.PAM_DOMAIN || 'mesh.knowaiclub.com');
  const baseUrl = `https://${domain}`;
  const catalogRoot = path.join(REPO_ROOT, 'packages', 'plugins', 'catalog');
  const stagingRoot = path.join(outDir, '_staging');

  fs.mkdirSync(outDir, { recursive: true });
  if (fs.existsSync(stagingRoot)) fs.rmSync(stagingRoot, { recursive: true, force: true });
  fs.mkdirSync(stagingRoot, { recursive: true });

  const bundles: Array<Record<string, unknown>> = [];
  const textExts = new Set(['.json', '.md', '.txt', '.yaml', '.yml']);

  for (const id of Object.keys(OFFICIAL_PLUGIN_CATALOG) as OfficialPluginId[]) {
    const profile = OFFICIAL_PLUGIN_CATALOG[id];
    const srcDir = path.join(catalogRoot, id);
    if (!fs.existsSync(srcDir)) {
      throw new Error(`Missing plugin catalog directory: ${srcDir}`);
    }

    const stageDir = path.join(stagingRoot, `know-mesh-${id}`);
    fs.cpSync(srcDir, stageDir, { recursive: true });

    const files = walkFiles(stageDir);
    const jsonManifests: string[] = [];

    for (const file of files) {
      const ext = path.extname(file).toLowerCase();
      if (textExts.has(ext)) {
        const orig = fs.readFileSync(file, 'utf8');
        const stamped = orig.replaceAll('${PAM_DOMAIN}', domain);
        if (stamped !== orig) {
          fs.writeFileSync(file, stamped, 'utf8');
        }
        if (ext === '.json') {
          try {
            JSON.parse(stamped);
            jsonManifests.push(path.relative(stageDir, file));
          } catch (err: any) {
            throw new Error(`Invalid JSON manifest in ${id}/${path.relative(stageDir, file)}: ${err.message}`);
          }
        }
      }
    }

    const archive = createBundleArchive(stageDir, outDir, `know-mesh-${id}`);
    const bytes = fs.readFileSync(archive.fullPath);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');

    bundles.push({
      plugin_id: id,
      display_name: profile.displayName,
      vendor: profile.vendor,
      archive: archive.filename,
      bytes: bytes.length,
      sha256,
      mcp_url: `${baseUrl}/ingress/${id}/mcp`,
      oauth_client_id: `know-mesh-${id}`,
      validated_manifests: jsonManifests,
    });
  }

  fs.rmSync(stagingRoot, { recursive: true, force: true });

  const manifest = {
    generated_at: new Date().toISOString(),
    domain,
    base_url: baseUrl,
    privacy_url: `${baseUrl}/privacy`,
    terms_url: `${baseUrl}/terms`,
    oauth_protected_resource_url: `${baseUrl}/.well-known/oauth-protected-resource`,
    oauth_authorization_server_url: `${baseUrl}/.well-known/oauth-authorization-server`,
    bundles,
  };

  const manifestPath = path.join(outDir, 'MANIFEST.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  console.log(`Packaged ${bundles.length} Know-Mesh marketplace plugin bundles for ${domain}:`);
  for (const b of bundles) {
    console.log(`  - ${String(b.archive).padEnd(32)} ${String(b.bytes).padStart(7)} bytes  sha256:${String(b.sha256).slice(0, 16)}...`);
  }
  console.log(`  - Manifest: ${manifestPath}`);
} else if (cmd === 'backup') {
  const dbPath = path.resolve(getArg('--db', './data/control.db'));
  const outPath = path.resolve(getArg('--out', './data/backup.db'));

  if (!fs.existsSync(dbPath)) {
    console.error(`Source SQLite database not found: ${dbPath}`);
    process.exit(1);
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    const pagesCopied = await backup(db, outPath);
    const size = fs.statSync(outPath).size;
    console.log(`Online SQLite WAL backup complete:`);
    console.log(`  - Source : ${dbPath}`);
    console.log(`  - Backup : ${outPath} (${size} bytes, ${pagesCopied} pages)`);
  } finally {
    db.close();
  }
} else if (cmd === 'approve' || cmd === 'reject') {
  const ticketId = process.argv[3];
  if (!ticketId || ticketId.startsWith('--')) {
    console.error(`Usage: pam ${cmd} <ticketId> [--ui http://127.0.0.1:8080] [--token <adminToken>]`);
    process.exit(1);
  }
  const uiUrl = getArg('--ui', process.env.PAM_UI_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '');
  const adminToken =
    getArg('--token', '') || process.env.PAM_ADMIN_TOKEN || process.env.PAM_SHARED_SECRET || 'know-mesh-dev-secret';
  const decision = cmd === 'approve' ? 'yes' : 'no';

  const res = await fetch(`${uiUrl}/approve/${encodeURIComponent(ticketId)}/${decision}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const body = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!res.ok || !body.ok) {
    console.error(`Failed to ${cmd} ticket ${ticketId}:`, body.error || res.statusText);
    process.exit(1);
  }
  console.log(`Ticket ${ticketId} ${cmd === 'approve' ? 'APPROVED (Ed25519 signed & resumed)' : 'REJECTED'}.`);
} else if (cmd === 'routes') {
  const addr = getArg('--server', '127.0.0.1:50051');
  const pam = loadPamProto();
  const client = new pam.MemoryGovernanceService(addr, grpc.credentials.createInsecure());
  for (const pillar of [
    CapabilityPillar.RESEARCH,
    CapabilityPillar.CONTENT,
    CapabilityPillar.MEMORY,
    CapabilityPillar.TASKS,
    CapabilityPillar.CODING,
  ]) {
    const resp: any = await new Promise((resolve, reject) =>
      client.InspectRoutes({ pillar, req_features: 0, opt_features: 0 }, (e: any, r: any) => (e ? reject(e) : resolve(r))),
    );
    console.log(`\n${pillar}:`);
    for (const c of resp.candidates || []) {
      console.log(`  - ${c.plugin_id.padEnd(14)} score=${c.utility_score} beta=${c.beta_quality_mean} online=${c.online} circuit_open=${c.circuit_open}`);
    }
  }
  client.close();
} else if (cmd === 'watch') {
  const addr = getArg('--server', '127.0.0.1:50051');
  const pam = loadPamProto();
  const client = new pam.MemoryGovernanceService(addr, grpc.credentials.createInsecure());
  const stream = client.WatchMeshEvents({ graph_id: getArg('--graph', '') });
  stream.on('data', (evt: any) => {
    console.log(`[${new Date(evt.ts_ms).toISOString()}] [${evt.category}] (${evt.plugin_id}) ${evt.summary}`);
  });
  stream.on('error', (err: any) => {
    console.error('Watch stream ended:', err.message);
    process.exit(1);
  });
} else if (cmd === 'mcp-bridge') {
  const pluginId = getArg('--agent', 'claude-duet') as OfficialPluginId;
  const addr = getArg('--server', '127.0.0.1:50051');
  const driver = createOfficialPluginDriver(pluginId, {
    serverAddress: addr,
    authToken: process.env.PAM_SHARED_SECRET || 'know-mesh-dev-secret',
    supportsLocalCas: addr.startsWith('unix://'),
  });
  await driver.connect();
  attachStdioMcpBridge(driver);
} else {
  console.log(`Know-Mesh CLI (pam)

Commands:
  pam up [--out-of-process]              Start 24/7 Control Server + 6 Plugin Drivers + Cloud Ingress + Mission Control UI
  pam demo                               Run full 6-agent pure-gRPC demonstration (routing, TaskYield Q&A, 3-tier memory, DIFC)
  pam tokens [--domain <host>]           Print public MCP URL, OAuth Client ID, and scoped Bearer token for all 6 agents
  pam package-plugins [--out --domain]   Stamp domain, validate JSON manifests, and build marketplace .zip archives + MANIFEST.json
  pam backup [--db --out]                Hot online SQLite WAL backup using Node 22 node:sqlite backup()
  pam approve <ticketId> [--ui --token]  Approve and resume a pending Ed25519 step-up ticket
  pam reject <ticketId> [--ui --token]   Reject a pending Ed25519 step-up ticket
  pam routes [--server <addr>]           Inspect live Bandit Utility Router rankings over gRPC
  pam watch [--server <addr> --graph]    Stream live gRPC audit timeline events
  pam mcp-bridge [--agent --server]      Optional local stdio MCP bridge
`);
}
