import test from 'node:test';
import assert from 'node:assert/strict';
import { ControlPlaneServer } from '@let-them-talk/core';
import { CapabilityPillar, OutcomeCode, PillarMask } from '@let-them-talk/proto';
import { createOfficialPluginDriver } from '@let-them-talk/plugins';

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

test('Router & Orchestration: Compound DAG split, Bandit fast-fail black-hole failover, TaskYield slot release & WFG deadlock guard', async () => {
  const server = new ControlPlaneServer({ dbPath: ':memory:', tcpAddress: '127.0.0.1:0' });
  const bound = await server.start();
  const addr = `127.0.0.1:${bound.tcpPort}`;

  try {
    const muse = createOfficialPluginDriver('meta-muse', { serverAddress: addr });
    const spark = createOfficialPluginDriver('muse-spark', { serverAddress: addr });
    const duet = createOfficialPluginDriver('claude-duet', { serverAddress: addr });
    const grok = createOfficialPluginDriver('grok-bot', { serverAddress: addr });

    let sparkHandledContent = false;
    let duetGotClarification = false;

    // Simulate meta-muse degraded into a Fast-Fail Black Hole (returns REFUSED_CAPABILITY fast)
    muse.onTask(async () => ({
      outcome: OutcomeCode.REFUSED_CAPABILITY,
      detail: 'Quota exhausted fast refusal',
    }));

    spark.onTask(async (ctx) => {
      if (ctx.dispatch.node_id.startsWith('clarify:')) {
        const ref = await ctx.putArtifact('Use concise 12-line TS code', 'text/plain', 'Muse Spark answer');
        return { outcome: OutcomeCode.SUCCEEDED, output: ref };
      }
      sparkHandledContent = true;
      const ref = await ctx.putArtifact('Muse Spark packaged carousel after failover', 'text/markdown', 'Carousel ready');
      return { outcome: OutcomeCode.SUCCEEDED, output: ref };
    });

    grok.onTask(async (ctx) => {
      const ref = await ctx.putArtifact('Live X research findings', 'text/plain', 'X trends');
      return { outcome: OutcomeCode.SUCCEEDED, output: ref };
    });

    duet.onTask(async (ctx) => {
      // Test Park-and-Yield bidirectional clarification (releases slot while waiting)
      const replies = await ctx.yieldClarification({
        question: 'Max lines for Reel code snippet?',
        targetPluginId: 'muse-spark',
        slotReleased: true,
      });
      if (replies.length === 1) {
        const txt = (await ctx.getArtifact(replies[0].artifact)).toString('utf8');
        duetGotClarification = txt.includes('12-line TS');
      }
      const ref = await ctx.putArtifact('Verified TS snippet', 'text/typescript', 'Snippet ready');
      return { outcome: OutcomeCode.SUCCEEDED, output: ref };
    });

    await muse.connect();
    await spark.connect();
    await duet.connect();
    await grok.connect();

    // 1. Submit compound multi-pillar prompt (RESEARCH + CODING + CONTENT)
    // meta-muse fails fast -> server automatically fails over to muse-spark!
    const res = await grok.submitTaskGraph({
      compound: {
        pillars_mask: PillarMask.RESEARCH | PillarMask.CODING | PillarMask.CONTENT,
        prompt: 'Research X trends, write demo code, and draft IG Reel',
        namespace: 'global',
      },
    });
    assert.equal(res.planned_nodes.length, 3);

    for (let i = 0; i < 40 && (!sparkHandledContent || !duetGotClarification); i++) {
      await wait(50);
    }
    assert.equal(duetGotClarification, true, 'Claude Duet should resume with Muse Spark clarification via TaskYield/TaskResume');
    assert.equal(sparkHandledContent, true, 'Content node should fail over from broken meta-muse to muse-spark');

    // 2. Verify 3 consecutive failures trip meta-muse's circuit breaker so InspectRoutes ranks muse-spark #1
    server.router.recordOutcome('meta-muse', CapabilityPillar.CONTENT, OutcomeCode.REFUSED_CAPABILITY, 100);
    server.router.recordOutcome('meta-muse', CapabilityPillar.CONTENT, OutcomeCode.REFUSED_CAPABILITY, 100);
    server.router.recordOutcome('meta-muse', CapabilityPillar.CONTENT, OutcomeCode.REFUSED_CAPABILITY, 100);
    const routes = await duet.inspectRoutes(CapabilityPillar.CONTENT);
    assert.equal(routes.candidates[0].plugin_id, 'muse-spark');
    const museEntry = routes.candidates.find((c: any) => c.plugin_id === 'meta-muse');
    assert.equal(museEntry.circuit_open, true);

    // 3. Verify Global Wait-For Graph (WFG) detects cross-chain deadlock
    server.broker.addWaitEdge('claude-duet', 'gemini-spark');
    assert.equal(server.broker.wouldCauseDeadlock('gemini-spark', 'claude-duet'), true);
    server.broker.removeWaitEdge('claude-duet', 'gemini-spark');
    assert.equal(server.broker.wouldCauseDeadlock('gemini-spark', 'claude-duet'), false);

    await muse.disconnect();
    await spark.disconnect();
    await duet.disconnect();
    await grok.disconnect();
  } finally {
    await server.stop();
  }
});
