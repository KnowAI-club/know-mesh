#!/usr/bin/env node --no-warnings
import path from 'node:path';
import grpc from '@grpc/grpc-js';
import { ControlPlaneServer } from '@know-mesh/core';
import { CapabilityPillar, loadPamProto } from '@know-mesh/proto';
import {
  CloudIngressServer,
  OFFICIAL_PLUGIN_CATALOG,
  attachStdioMcpBridge,
  createOfficialPluginDriver,
} from '@know-mesh/plugins';
import type { OfficialPluginId, PamPluginDriver } from '@know-mesh/plugins';
import { MissionControlDashboard } from '../src/ui/dashboard.ts';
import { runSixAgentDemo } from '../src/demo/run-demo.ts';

function getArg(flag: string, fallback = ''): string {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return fallback;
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

  const drivers = new Map<string, PamPluginDriver>();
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

  // Connect all 6 official 24/7 plugin drivers locally over UDS into ControlPlaneServer
  for (const id of Object.keys(OFFICIAL_PLUGIN_CATALOG) as OfficialPluginId[]) {
    const d = createOfficialPluginDriver(id, {
      serverAddress: `unix://${bound.udsPath}`,
      authToken: sharedSecret,
      supportsLocalCas: true,
    });
    await d.connect();
    drivers.set(id, d);
  }

  ingress = new CloudIngressServer({
    host: ingressHost,
    port: ingressPort,
    bearerToken: ingressToken,
    drivers,
  });
  const boundIngress = await ingress.start();

  const ui = new MissionControlDashboard(core, { host: ingressHost, port: uiPort, adminToken });
  const boundUi = await ui.start();

  console.log('Know-Mesh 24/7 Headless Control Plane RUNNING');
  console.log(`  - Pure-gRPC TCP Spine : ${tcpAddr} (port ${bound.tcpPort})`);
  console.log(`  - Pure-gRPC UDS Spine : unix://${bound.udsPath}`);
  console.log(`  - 24/7 Cloud Ingress  : http://${ingressHost}:${boundIngress}/ingress/<plugin_id>/mcp`);
  console.log(`  - Mission Control UI  : http://${ingressHost}:${boundUi}/`);

  const shutdown = async () => {
    await ui.stop();
    await ingress?.stop();
    for (const d of drivers.values()) await d.disconnect();
    await core.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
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
  pam up           Start 24/7 headless Control Server + 6 Plugin Drivers + Cloud Ingress + Mission Control UI
  pam demo         Run full 6-agent pure-gRPC demonstration (routing, TaskYield Q&A, 3-tier memory, DIFC defense)
  pam routes       Inspect live Bandit Utility Router rankings over gRPC
  pam watch        Stream live gRPC audit timeline events
  pam mcp-bridge   Optional local stdio MCP bridge (--agent <id> --server <addr>)
`);
}
