import test from 'node:test';
import assert from 'node:assert/strict';
import { ControlPlaneServer } from '@let-them-talk/core';
import { IntegrityLevel, MemoryTier } from '@let-them-talk/proto';
import { createOfficialPluginDriver } from '@let-them-talk/plugins';

test('Memory: 3-tier isolation, optimistic slot CAS, alias normalization, 64-bit SimHash conflict & causal_depth breaker', async () => {
  const server = new ControlPlaneServer({ dbPath: ':memory:', tcpAddress: '127.0.0.1:0' });
  const bound = await server.start();
  const addr = `127.0.0.1:${bound.tcpPort}`;

  try {
    const dots = createOfficialPluginDriver('chatgpt-dots', { serverAddress: addr });
    const gemini = createOfficialPluginDriver('gemini-spark', { serverAddress: addr });
    await dots.connect();
    await gemini.connect();

    // 1. TIER_SCRATCH is excluded from FTS5 canonical queries
    await dots.putMemory({
      tier: MemoryTier.SCRATCH,
      slotId: 'grp_tmp:draft',
      valueText: 'ephemeral_unique_scratch_token_99123',
      ttlSec: 300,
    });
    const canonicalSearch = await gemini.queryMemory({
      namespace: 'global',
      ftsQuery: 'ephemeral_unique_scratch_token_99123',
      tiers: [MemoryTier.CANONICAL],
    });
    assert.equal(canonicalSearch.records.length, 0);

    const scratchLookup = await gemini.queryMemory({
      namespace: 'global',
      tiers: [MemoryTier.SCRATCH],
      scratchGraphId: 'grp_tmp',
    });
    assert.equal(scratchLookup.records.length, 1);

    // 2. Canonical write + Alias Normalization ('tz' -> 'pref.timezone') + Optimistic CAS conflict
    const r1 = await dots.putMemory({
      tier: MemoryTier.CANONICAL,
      canonical: { namespace: 'global', entity_id: 'user:self', attribute_slot: 'tz' },
      valueText: 'Asia/Kolkata',
      expectedSlotRevision: 0,
    });
    assert.equal(r1.record.canonical.attribute_slot, 'pref.timezone');
    assert.equal(r1.record.slot_revision, 1);

    // Stale expected_slot_revision=0 must abort with CAS_CONFLICT!
    await assert.rejects(
      () =>
        gemini.putMemory({
          tier: MemoryTier.CANONICAL,
          canonical: { namespace: 'global', entity_id: 'user:self', attribute_slot: 'timezone' },
          valueText: 'America/New_York',
          expectedSlotRevision: 0,
        }),
      /CAS_CONFLICT/,
    );

    // Correct expected_slot_revision=1 cleanly supersedes revision 1 -> revision 2
    const r2 = await gemini.putMemory({
      tier: MemoryTier.CANONICAL,
      canonical: { namespace: 'global', entity_id: 'user:self', attribute_slot: 'timezone' },
      valueText: 'America/New_York',
      expectedSlotRevision: 1,
    });
    assert.equal(r2.record.slot_revision, 2);
    assert.equal(r2.record.status, 'ACTIVE');

    // 3. Sibling Semantic Conflict Quarantine via FTS5 + 64-bit SimHash
    await dots.putMemory({
      tier: MemoryTier.CANONICAL,
      canonical: { namespace: 'global', entity_id: 'video:know_mesh', attribute_slot: 'launch_date' },
      valueText: 'Publish the Let Them Talk YouTube video on Friday morning',
      expectedSlotRevision: 0,
    });
    const sibConflict = await gemini.putMemory({
      tier: MemoryTier.CANONICAL,
      canonical: { namespace: 'global', entity_id: 'video:know_mesh', attribute_slot: 'calendar_note' },
      valueText: 'Publish the Let Them Talk YouTube video on Monday morning',
      expectedSlotRevision: 0,
    });
    assert.equal(sibConflict.record.status, 'CONFLICTED');
    assert.equal(sibConflict.conflicts.length, 1);

    // 4. Reflection-storm breaker: background trigger with causal_depth > 2 must fail with RESOURCE_EXHAUSTED
    await assert.rejects(
      () =>
        dots.putMemory({
          tier: MemoryTier.EPISODIC,
          slotId: 'storm:1',
          canonical: { namespace: 'global', entity_id: '', attribute_slot: '' },
          valueText: 'Echo reflection loop',
          causalDepth: 3,
          isBackgroundTrigger: true,
          declaredIntegrity: IntegrityLevel.AGENT_INFERRED,
        }),
      /RESOURCE_EXHAUSTED/,
    );

    await dots.disconnect();
    await gemini.disconnect();
  } finally {
    await server.stop();
  }
});
