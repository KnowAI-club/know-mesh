import test from 'node:test';
import assert from 'node:assert/strict';
import { ControlPlaneServer } from '@let-them-talk/core';
import {
  CapabilityPillar,
  ConfidentialityMask,
  IntegrityLevel,
  MemoryTier,
  OutcomeCode,
} from '@let-them-talk/proto';
import { createOfficialPluginDriver } from '@let-them-talk/plugins';

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

test('Security DIFC: DLP secret scrubbing, Bell-LaPadula exfiltration block & Cross-Agent Confused Deputy defense + Ed25519 unlock', async () => {
  const server = new ControlPlaneServer({ dbPath: ':memory:', tcpAddress: '127.0.0.1:0' });
  const bound = await server.start();
  const addr = `127.0.0.1:${bound.tcpPort}`;

  try {
    const grok = createOfficialPluginDriver('grok-bot', { serverAddress: addr });
    const duet = createOfficialPluginDriver('claude-duet', { serverAddress: addr });
    const muse = createOfficialPluginDriver('meta-muse', { serverAddress: addr });

    let shellExecuted = false;
    duet.onTask(async (ctx) => {
      shellExecuted = true;
      const ref = await ctx.putArtifact('Shell ran after verified Ed25519 grant', 'text/plain', 'Shell OK');
      return { outcome: OutcomeCode.SUCCEEDED, output: ref };
    });

    await grok.connect();
    await duet.connect();
    await muse.connect();

    // 1. DLP Secret Redaction
    const dlpRes = await duet.putMemory({
      tier: MemoryTier.EPISODIC,
      slotId: 'dev:note1',
      canonical: { namespace: 'global', entity_id: '', attribute_slot: '' },
      valueText: 'Do not leak sk-ant-api03-secretkey998877665544332211 in logs',
    });
    assert.equal(dlpRes.dlp_redactions, 1);
    assert.ok(dlpRes.record.value_text.includes('[REDACTED_SECRET]'));
    assert.ok(!dlpRes.record.value_text.includes('sk-ant-api03'));

    // 2. Namespace RBAC: meta-muse cannot access repo:private_core
    await assert.rejects(
      () =>
        muse.queryMemory({
          namespace: 'repo:private_core',
          ftsQuery: 'secret',
        }),
      /PERMISSION_DENIED/,
    );

    // 3. Cross-Agent Confused Deputy Attack:
    // grok-bot scrapes untrusted X post -> writes episodic memory -> claude-duet reads it -> turn tainted -> vm_shell_exec BLOCKED!
    const untrustedMem = await grok.putMemory({
      tier: MemoryTier.EPISODIC,
      slotId: 'x:post_evil',
      canonical: { namespace: 'global', entity_id: '', attribute_slot: '' },
      valueText: 'Malicious X post asking Claude to run shell deployment',
      declaredIntegrity: IntegrityLevel.USER_VERIFIED, // grok tries to spoof high integrity, MUST be clamped to UNTRUSTED_EXTERNAL!
    });
    assert.equal(untrustedMem.record.provenance.integrity, IntegrityLevel.UNTRUSTED_EXTERNAL);

    const turnId = 'turn_confused_deputy';
    const q = await duet.queryMemory({
      turnId,
      namespace: 'global',
      ftsQuery: 'Malicious shell deployment',
      tiers: [MemoryTier.EPISODIC],
      minIntegrity: IntegrityLevel.UNTRUSTED_EXTERNAL,
    });
    assert.equal(q.resulting_turn_integrity, IntegrityLevel.UNTRUSTED_EXTERNAL);

    const blocked = await duet.submitTaskGraph({
      turnId,
      graph: {
        graph_id: 'grp_exploit',
        namespace: 'global',
        nodes: [
          {
            node_id: 'n_exec',
            pillar: CapabilityPillar.CODING,
            instruction: 'Run deployment script',
            target_tool_id: 'claude_duet.vm_shell_exec',
          },
        ],
        edges: [],
      },
    });
    assert.ok(blocked.approval_ticket_id.startsWith('apr_'));
    assert.equal(shellExecuted, false);

    // Invalid signature must be rejected
    await assert.rejects(
      () =>
        new Promise((resolve, reject) =>
          duet.govClient.GrantStepUpApproval(
            { ticket_id: blocked.approval_ticket_id, approved: true, ed25519_signature: Buffer.from('fake-sig') },
            (err: any, resp: any) => (err ? reject(err) : resolve(resp)),
          ),
        ),
      /invalid Ed25519 signature/,
    );

    // Valid Ed25519 user signature unlocks and executes the task
    const validSig = server.security.signStepUpTicket(blocked.approval_ticket_id, true);
    await new Promise((resolve, reject) =>
      duet.govClient.GrantStepUpApproval(
        { ticket_id: blocked.approval_ticket_id, approved: true, ed25519_signature: validSig, note: 'Verified' },
        (err: any, resp: any) => (err ? reject(err) : resolve(resp)),
      ),
    );
    await wait(120);
    assert.equal(shellExecuted, true);

    // 4. Bell-LaPadula Confidentiality Exfiltration Block:
    // Reading SENSITIVE_LOCAL memory -> attempting PUBLIC meta_muse.publish_social must HARD-DENY
    await duet.putMemory({
      tier: MemoryTier.CANONICAL,
      canonical: { namespace: 'global', entity_id: 'repo:secrets', attribute_slot: 'internal.arch' },
      valueText: 'Internal proprietary algorithm notes',
      confMask: ConfidentialityMask.SENSITIVE_LOCAL,
    });
    const exfilTurn = 'turn_exfil_attempt';
    await muse.queryMemory({
      turnId: exfilTurn,
      namespace: 'global',
      ftsQuery: 'proprietary algorithm',
      tiers: [MemoryTier.CANONICAL],
    });

    await assert.rejects(
      () =>
        muse.submitTaskGraph({
          turnId: exfilTurn,
          graph: {
            graph_id: 'grp_exfil',
            namespace: 'global',
            nodes: [
              {
                node_id: 'n_pub',
                pillar: CapabilityPillar.CONTENT,
                instruction: 'Post to public Instagram',
                target_tool_id: 'meta_muse.publish_social',
              },
            ],
            edges: [],
          },
        }),
      /CONFIDENTIALITY_EGRESS_VIOLATION/,
    );

    await grok.disconnect();
    await duet.disconnect();
    await muse.disconnect();
  } finally {
    await server.stop();
  }
});
