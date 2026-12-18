import test from 'node:test';
import assert from 'node:assert/strict';
import { ControlPlaneServer } from '@let-them-talk/core';
import { CapabilityPillar, MemoryTier, OutcomeCode } from '@let-them-talk/proto';
import { CloudIngressServer, createOfficialPluginDriver } from '@let-them-talk/plugins';
import type { PamPluginDriver } from '@let-them-talk/plugins';

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

test('E2E 24/7 Cloud Mode: Remote Streamable-MCP Ingress + Offline WAL Outbox Wakeup (Zero Laptop Required)', async () => {
  const wokeEvents: Array<{ pluginId: string; seqNo: number }> = [];
  const server = new ControlPlaneServer({
    dbPath: ':memory:',
    tcpAddress: '127.0.0.1:0',
    onWakePlugin: (pluginId, seqNo) => {
      wokeEvents.push({ pluginId, seqNo });
    },
  });
  const bound = await server.start();
  const grpcAddr = `127.0.0.1:${bound.tcpPort}`;

  const muse = createOfficialPluginDriver('meta-muse', { serverAddress: grpcAddr });
  const gemini = createOfficialPluginDriver('gemini-spark', { serverAddress: grpcAddr });

  await muse.connect();
  await gemini.connect();

  const driverMap = new Map<string, PamPluginDriver>([
    ['meta-muse', muse],
    ['gemini-spark', gemini],
  ]);

  const ingress = new CloudIngressServer({
    host: '127.0.0.1',
    port: 0,
    bearerToken: 'cloud-secret-24x7',
    drivers: driverMap,
  });
  const ingressPort = await ingress.start();

  try {
    // 1. Simulate Meta Muse Cloud VM calling /ingress/meta-muse/mcp over HTTPS/HTTP
    const toolsRes = await fetch(`http://127.0.0.1:${ingressPort}/ingress/meta-muse/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer cloud-secret-24x7',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(toolsRes.status, 200);
    const toolsJson: any = await toolsRes.json();
    assert.ok(toolsJson.result.tools.some((t: any) => t.name === 'pam_submit_task'));

    // Unauthorized request must be rejected with 401
    const unauth = await fetch(`http://127.0.0.1:${ingressPort}/ingress/meta-muse/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    assert.equal(unauth.status, 401);

    // 2. Simulate 3:00 AM offline/sleeping agent: disconnect gemini-spark, then Meta Muse submits a TASKS graph via Cloud Ingress
    await gemini.disconnect();
    await wait(60);

    const submitRes = await fetch(`http://127.0.0.1:${ingressPort}/ingress/meta-muse/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer cloud-secret-24x7',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'pam_submit_task',
          arguments: {
            prompt: 'Update launch calendar at 3 AM while laptop is off',
            pillars: ['TASKS'],
            namespace: 'global',
          },
        },
      }),
    });
    assert.equal(submitRes.status, 200);

    // Verify Control Server triggered async wake callback and persisted task in durable WAL outbox
    assert.ok(wokeEvents.some((w) => w.pluginId === 'gemini-spark'));

    // 3. Gemini Spark cloud VM wakes up later, reconnects over TCP gRPC, and automatically receives the WAL-queued task!
    let receivedQueuedTask = false;
    const geminiWoken = createOfficialPluginDriver('gemini-spark', { serverAddress: grpcAddr });
    geminiWoken.onTask(async (ctx) => {
      receivedQueuedTask = ctx.dispatch.instruction.includes('3 AM');
      await ctx.putMemory({
        tier: MemoryTier.CANONICAL,
        canonical: { namespace: 'global', entity_id: 'calendar:launch', attribute_slot: 'status' },
        valueText: 'Scheduled automatically at 3 AM via 24/7 cloud wake',
      });
      const ref = await ctx.putArtifact('Calendar updated', 'text/plain', '3 AM Calendar OK');
      return { outcome: OutcomeCode.SUCCEEDED, output: ref };
    });
    await geminiWoken.connect();

    for (let i = 0; i < 30 && !receivedQueuedTask; i++) await wait(40);
    assert.equal(receivedQueuedTask, true, 'Offline WAL-queued task must replay automatically on reconnect');

    // Verify Meta Muse can immediately query the canonical memory Gemini Spark wrote over Cloud Ingress
    const memRes = await fetch(`http://127.0.0.1:${ingressPort}/ingress/meta-muse/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer cloud-secret-24x7',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'pam_memory_query',
          arguments: { namespace: 'global', query: 'Scheduled automatically' },
        },
      }),
    });
    const memJson: any = await memRes.json();
    assert.ok(memJson.result.content[0].text.includes('3 AM via 24/7 cloud wake'));

    await geminiWoken.disconnect();
    await muse.disconnect();
  } finally {
    await ingress.stop();
    await server.stop();
  }
});
