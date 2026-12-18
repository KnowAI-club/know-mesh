import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ControlPlaneServer } from '@let-them-talk/core';
import {
  CapabilityPillar,
  IntegrityLevel,
  MemoryTier,
  OutcomeCode,
} from '@let-them-talk/proto';
import {
  CloudIngressServer,
  PluginProcessSupervisor,
  createOfficialPluginDriver,
  derivePluginIngressToken,
} from '@let-them-talk/plugins';
import type { PamPluginDriver } from '@let-them-talk/plugins';
import { MissionControlDashboard } from '../src/ui/dashboard.ts';

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

test('Production Completeness: MCP 2025-03-26, OAuth 2.1 PKCE + Refresh, Scoped Tokens, AwaitTaskGraph, Subgraph Fork-Join, Deadline Watchdog, Persistent Ed25519 Tickets, Conflict Resolve & Out-of-Process Supervisor', async () => {
  const tmpDir = path.join('/tmp', `km-prod-${crypto.randomBytes(4).toString('hex')}`);
  const dbPath = path.join(tmpDir, 'control.db');
  const casDir = path.join(tmpDir, 'cas');
  const udsPath = path.join('/tmp', `km-p-${crypto.randomBytes(3).toString('hex')}.sock`);
  fs.mkdirSync(tmpDir, { recursive: true });

  const masterToken = 'prod-master-ingress-secret-12345';
  const adminToken = 'prod-admin-secret-67890';
  const sharedSecret = 'know-mesh-prod-shared';

  let server = new ControlPlaneServer({
    dbPath,
    casDir,
    sharedSecret,
    tcpAddress: '127.0.0.1:0',
    udsPath,
  });
  let bound = await server.start();
  let grpcAddr = `127.0.0.1:${bound.tcpPort}`;

  const duet = createOfficialPluginDriver('claude-duet', { serverAddress: grpcAddr, authToken: sharedSecret });
  const grok = createOfficialPluginDriver('grok-bot', { serverAddress: grpcAddr, authToken: sharedSecret });
  const muse = createOfficialPluginDriver('meta-muse', { serverAddress: grpcAddr, authToken: sharedSecret });
  const spark = createOfficialPluginDriver('muse-spark', { serverAddress: grpcAddr, authToken: sharedSecret });

  // Grok completes research quickly
  grok.onTask(async (ctx) => {
    const ref = await ctx.putArtifact('Live X pulse: Let Them Talk v2.1 launched', 'text/plain', 'Grok X pulse');
    return { outcome: OutcomeCode.SUCCEEDED, output: ref };
  });

  // Meta Muse intentionally hangs on deadline-test nodes so Watchdog cancels & fails over to Muse Spark!
  muse.onTask(async (ctx) => {
    if (ctx.dispatch.instruction.includes('HANG_FOREVER')) {
      await wait(10_000);
      return { outcome: OutcomeCode.SUCCEEDED };
    }
    const ref = await ctx.putArtifact('Meta Muse IG Reel ready', 'text/markdown', 'Muse IG Reel');
    return { outcome: OutcomeCode.SUCCEEDED, output: ref };
  });

  spark.onTask(async (ctx) => {
    const ref = await ctx.putArtifact('Muse Spark failover content delivered', 'text/markdown', 'Spark Failover');
    return { outcome: OutcomeCode.SUCCEEDED, output: ref };
  });

  // Claude Duet yields a dynamic child TaskGraph (subgraph fork-join) when asked!
  let subgraphResumedText = '';
  duet.onTask(async (ctx) => {
    if (ctx.dispatch.instruction.includes('FORK_SUBGRAPH')) {
      const contRef = await ctx.putArtifact(JSON.stringify({ step: 'await_child' }), 'application/json', 'cont');
      const resumePromise = new Promise<any[]>((resolve) => {
        (duet as any).resumeWaiters.set(ctx.dispatch.attempt_id, { resolve, reject: () => {} });
      });
      duet.stream?.write({
        plugin_id: 'claude-duet',
        lease_epoch: duet.leaseEpoch,
        yield: {
          seq_no: duet.lastAckedSeqNo,
          attempt_id: ctx.dispatch.attempt_id,
          continuation_state: contRef,
          slot_released: true,
          subgraph: {
            graph_id: 'grp_child_fork',
            namespace: 'global',
            nodes: [
              {
                node_id: 'child_research',
                pillar: CapabilityPillar.RESEARCH,
                explicit_plugin_id: 'grok-bot',
                instruction: 'Child research lookup',
              },
            ],
            edges: [],
          },
        },
      });
      const slices = await resumePromise;
      if (slices.length > 0 && slices[0].artifact) {
        subgraphResumedText = (await ctx.getArtifact(slices[0].artifact)).toString('utf8');
      }
      const out = await ctx.putArtifact(`Parent resumed with: ${subgraphResumedText}`, 'text/plain', 'Fork-join done');
      return { outcome: OutcomeCode.SUCCEEDED, output: out };
    }
    const out = await ctx.putArtifact('Claude Duet code output', 'text/typescript', 'Duet code');
    return { outcome: OutcomeCode.SUCCEEDED, output: out };
  });

  await duet.connect();
  await grok.connect();
  await muse.connect();
  await spark.connect();

  const drivers = new Map<string, PamPluginDriver>([
    ['claude-duet', duet],
    ['grok-bot', grok],
    ['meta-muse', muse],
    ['muse-spark', spark],
  ]);

  const ingress = new CloudIngressServer({
    host: '127.0.0.1',
    port: 0,
    bearerToken: masterToken,
    publicBaseUrl: 'https://mesh.knowaiclub.com',
    drivers,
  });
  const ingressPort = await ingress.start();

  const ui = new MissionControlDashboard(server, {
    host: '127.0.0.1',
    port: 0,
    adminToken,
    ingressToken: masterToken,
    publicBaseUrl: 'https://mesh.knowaiclub.com',
  });
  const uiPort = await ui.start();

  try {
    // 1. Public Marketplace Compliance Pages on UI (:8080)
    const privRes = await fetch(`http://127.0.0.1:${uiPort}/privacy`);
    assert.equal(privRes.status, 200);
    const termsRes = await fetch(`http://127.0.0.1:${uiPort}/terms`);
    assert.equal(termsRes.status, 200);
    const wkRes = await fetch(`http://127.0.0.1:${uiPort}/.well-known/oauth-protected-resource`);
    assert.equal(wkRes.status, 200);
    const wkJson: any = await wkRes.json();
    assert.equal(wkJson.resource, 'https://mesh.knowaiclub.com');

    // 2. Per-Agent Scoped Token Isolation + RFC 9728 WWW-Authenticate Header
    const duetToken = derivePluginIngressToken(masterToken, 'claude-duet');
    const crossAgent = await fetch(`http://127.0.0.1:${ingressPort}/ingress/grok-bot/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${duetToken}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    assert.equal(crossAgent.status, 401);
    assert.ok((crossAgent.headers.get('www-authenticate') || '').includes('oauth-protected-resource'));

    // 3. MCP 2025-03-26: initialize (Mcp-Session-Id), notifications/initialized (202), ping ({})
    const initRes = await fetch(`http://127.0.0.1:${ingressPort}/ingress/claude-duet/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${duetToken}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    assert.equal(initRes.status, 200);
    assert.ok(initRes.headers.get('mcp-session-id'));

    const notifRes = await fetch(`http://127.0.0.1:${ingressPort}/ingress/claude-duet/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${duetToken}` },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    assert.equal(notifRes.status, 202);

    const pingRes = await fetch(`http://127.0.0.1:${ingressPort}/ingress/claude-duet/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${duetToken}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
    });
    assert.equal(pingRes.status, 200);
    const pingJson: any = await pingRes.json();
    assert.deepEqual(pingJson.result, {});

    // 4. Full OAuth 2.1 Flow: Dynamic Registration -> PKCE S256 Authorize -> Token -> Refresh -> Authenticated MCP Call
    const regRes = await fetch(`http://127.0.0.1:${ingressPort}/ingress/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'ChatGPT Dots Test', redirect_uris: ['https://chat.openai.com/aip/callback'] }),
    });
    assert.equal(regRes.status, 201);

    const codeVerifier = 'test_pkce_verifier_string_0123456789abcdef';
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    const authRes = await fetch(`http://127.0.0.1:${ingressPort}/ingress/oauth/authorize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        token: duetToken,
        plugin_id: 'claude-duet',
        redirect_uri: 'https://chat.openai.com/aip/callback',
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        state: 'xyz',
      }),
    });
    assert.equal(authRes.status, 200);
    const authJson: any = await authRes.json();
    assert.ok(authJson.code);

    const tokRes = await fetch(`http://127.0.0.1:${ingressPort}/ingress/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code: authJson.code,
        redirect_uri: 'https://chat.openai.com/aip/callback',
        code_verifier: codeVerifier,
      }),
    });
    assert.equal(tokRes.status, 200);
    const tokJson: any = await tokRes.json();
    assert.ok(tokJson.access_token);
    assert.ok(tokJson.refresh_token);

    const refRes = await fetch(`http://127.0.0.1:${ingressPort}/ingress/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: tokJson.refresh_token }),
    });
    assert.equal(refRes.status, 200);
    const refJson: any = await refRes.json();

    // 5. Synchronous pam_submit_task with wait_ms using OAuth-refreshed Bearer token!
    const syncTaskRes = await fetch(`http://127.0.0.1:${ingressPort}/ingress/claude-duet/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${refJson.access_token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'pam_submit_task',
          arguments: { prompt: 'Check X trends now', pillars: ['RESEARCH'], namespace: 'global', wait_ms: 5000 },
        },
      }),
    });
    assert.equal(syncTaskRes.status, 200);
    const syncJson: any = await syncTaskRes.json();
    assert.ok(syncJson.result.content[0].text.includes('Let Them Talk v2.1 launched'));

    // 6. Dynamic TaskYield.subgraph fork-join + AwaitTaskGraph
    const subResp = await grok.submitTaskGraph({
      graph: {
        graph_id: 'grp_parent_fork',
        namespace: 'global',
        nodes: [{ node_id: 'n_parent', pillar: CapabilityPillar.CODING, explicit_plugin_id: 'claude-duet', instruction: 'FORK_SUBGRAPH' }],
        edges: [],
      },
    });
    const awaitedFork = await grok.awaitTaskGraph(subResp.graph_id, 5000);
    assert.equal(awaitedFork.completed, true);
    assert.ok(subgraphResumedText.includes('Let Them Talk v2.1 launched'));

    // 7. Deadline Watchdog cancels hung meta-muse and automatically fails over to muse-spark!
    const dlResp = await grok.submitTaskGraph({
      graph: {
        graph_id: 'grp_deadline_failover',
        namespace: 'global',
        deadline_unix_ms: Date.now() + 600,
        nodes: [{ node_id: 'n_hang', pillar: CapabilityPillar.CONTENT, instruction: 'HANG_FOREVER then failover' }],
        edges: [],
      },
    });
    const awaitedDl = await grok.awaitTaskGraph(dlResp.graph_id, 5000);
    assert.equal(awaitedDl.completed, true);
    assert.equal(awaitedDl.outputs[0].plugin_id, 'muse-spark');

    // 8. ResolveMemoryConflict promotes CONFLICTED sibling to ACTIVE
    const c1 = await duet.putMemory({
      tier: MemoryTier.CANONICAL,
      canonical: { namespace: 'global', entity_id: 'release:v21', attribute_slot: 'launch_day' },
      valueText: 'Launch Let Them Talk v2.1 publicly on Friday morning',
    });
    const c2 = await muse.putMemory({
      tier: MemoryTier.CANONICAL,
      canonical: { namespace: 'global', entity_id: 'release:v21', attribute_slot: 'schedule_day' },
      valueText: 'Launch Let Them Talk v2.1 publicly on Tuesday morning',
    });
    assert.equal(c2.record.status, 'CONFLICTED');
    const resolved = await duet.resolveMemoryConflict(c2.record.memory_id, c1.record.memory_id, 'Tuesday confirmed');
    assert.equal(resolved.status, 'ACTIVE');

    // 9. Persistent Ed25519 Keys & SQLite Approval Tickets across Full Server Restart!
    await grok.putMemory({
      tier: MemoryTier.EPISODIC,
      slotId: 'x:persist_test',
      canonical: { namespace: 'global', entity_id: '', attribute_slot: '' },
      valueText: 'Untrusted web command trigger',
      declaredIntegrity: IntegrityLevel.UNTRUSTED_EXTERNAL,
    });
    const taintTurn = 'turn_persist_ticket';
    await duet.queryMemory({
      turnId: taintTurn,
      namespace: 'global',
      ftsQuery: 'Untrusted web command',
      tiers: [MemoryTier.EPISODIC],
      minIntegrity: IntegrityLevel.UNTRUSTED_EXTERNAL,
    });
    const paused = await duet.submitTaskGraph({
      turnId: taintTurn,
      graph: {
        graph_id: 'grp_survives_restart',
        namespace: 'global',
        nodes: [{ node_id: 'n_priv', pillar: CapabilityPillar.CODING, instruction: 'Privileged run', target_tool_id: 'claude_duet.vm_shell_exec' }],
        edges: [],
      },
    });
    assert.ok(paused.approval_ticket_id.startsWith('apr_'));
    const sigBeforeRestart = server.security.signStepUpTicket(paused.approval_ticket_id, true);

    // Stop server & restart on same SQLite disk DB + Ed25519 PEM keyDir!
    await ui.stop();
    await ingress.stop();
    await duet.disconnect();
    await grok.disconnect();
    await muse.disconnect();
    await spark.disconnect();
    await server.stop();

    server = new ControlPlaneServer({ dbPath, casDir, sharedSecret, tcpAddress: '127.0.0.1:0', udsPath });
    bound = await server.start();
    grpcAddr = `127.0.0.1:${bound.tcpPort}`;

    const duet2 = createOfficialPluginDriver('claude-duet', { serverAddress: grpcAddr, authToken: sharedSecret });
    await duet2.connect();
    const ticketsAfter = await duet2.listApprovalTickets(false);
    assert.ok(ticketsAfter.tickets.some((t: any) => t.ticket_id === paused.approval_ticket_id));

    // Signature minted BEFORE restart must still verify AFTER restart because Ed25519 keypair persisted on disk!
    const ack = await duet2.grantStepUpApproval(paused.approval_ticket_id, true, sigBeforeRestart, 'Approved after restart');
    assert.equal(ack.ok, true);
    await duet2.disconnect();

    // 10. Out-of-process PluginProcessSupervisor spawning catalog/claude-duet/driver.ts over UDS
    const sup = new PluginProcessSupervisor();
    sup.register({
      pluginId: 'claude-duet',
      scriptPath: path.resolve('packages/plugins/catalog/claude-duet/driver.ts'),
      args: [],
      env: { PAM_SERVER_ADDR: `unix://${udsPath}`, PAM_SHARED_SECRET: sharedSecret },
    });
    sup.startAll();
    let online = false;
    for (let i = 0; i < 40; i++) {
      if (server.activeStreams.has('claude-duet')) {
        online = true;
        break;
      }
      await wait(50);
    }
    assert.equal(online, true, 'Out-of-process supervisor should connect catalog/claude-duet/driver.ts over UDS');
    await sup.stopAll();
  } finally {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
