# Know-Mesh — Master Architecture & Component Documentation Index

**Know-Mesh** is a **24/7 Headless, Pure-gRPC Personal Agent Mesh** connecting **ChatGPT (OpenAI Dots)**, **Gemini Spark (Tasks in Gemini)**, **Grok Bot**, **Meta Muse**, **Muse Spark**, and **Claude Duet** with built-in 3-Tier Shared Memory, Zero-Trust DIFC Taint Security, and Empirical Bandit Pillar-DAG Routing—requiring **zero open laptop** in production.

---

## 1. Linked Parent $\rightarrow$ Child Multi-Repository Graph (`KnowAI-club`)

```text
KnowAI-club/know-mesh  (Parent Umbrella Repo: CLI, 24/7 Docker/Caddy Kit, Mission Control UI, E2E Tests)
 ├── packages/proto   ──► KnowAI-club/know-mesh-proto   (Canonical mesh.proto v2.0 ABI & Loader)
 ├── packages/core    ──► KnowAI-club/know-mesh-core    (Pure-gRPC Control Server, Memory, DIFC, Router, DAG)
 └── packages/plugins ──► KnowAI-club/know-mesh-plugins (Bidirectional SDK, 24/7 Cloud Ingress & 6 Agent Bundles)
```

---

## 2. Complete Component Documentation Catalog

### Child Repo 1 — `KnowAI-club/know-mesh-proto` (`packages/proto`)
- [PROTO_SPECIFICATION.md](../packages/proto/docs/PROTO_SPECIFICATION.md) — All 3 gRPC services (`ControlPlaneService`, `ArtifactCasService`, `MemoryGovernanceService`), every RPC endpoint, every Protobuf message field, bitmask, and wire frame cap.

### Child Repo 2 — `KnowAI-club/know-mesh-core` (`packages/core`)
1. [01-ARTIFACT-CAS-VAULT.md](../packages/core/docs/01-ARTIFACT-CAS-VAULT.md) — SHA-256 Content-Addressed Store, `UploadArtifact` / `DownloadArtifact` chunked gRPC streaming, zero-copy local FS commits, and `ContextSlice` projections.
2. [02-TRANSPORT-LEASE-FENCING.md](../packages/core/docs/02-TRANSPORT-LEASE-FENCING.md) — Atomic `lease_epoch` zombie-stream fencing, durable SQLite `outbound_wal` outbox replay, `25s` `DATA`-frame heartbeats, and `15m` graceful `StreamRotateDrain`.
3. [03-SHARED-MEMORY-ENGINE.md](../packages/core/docs/03-SHARED-MEMORY-ENGINE.md) — Built-in 3-Tier SQLite WAL/FTS5 Shared Memory (`TIER_SCRATCH`, `TIER_EPISODIC`, `TIER_CANONICAL` + optimistic `expected_slot_revision` CAS + Slot Alias Registry + 64-bit SimHash conflict quarantine + `resolveConflict` + `causal_depth <= 2` breaker).
4. [04-DIFC-ZERO-TRUST-SECURITY.md](../packages/core/docs/04-DIFC-ZERO-TRUST-SECURITY.md) — Server-owned `EffectClass` registry, Biba Integrity $\times$ Bell-LaPadula Confidentiality taint lattice, DLP secret scrubbing, exfiltration blocking, and Ed25519 Step-Up Approvals.
5. [05-BANDIT-UTILITY-ROUTER.md](../packages/core/docs/05-BANDIT-UTILITY-ROUTER.md) — Discounted Beta-Bernoulli $(\alpha, \beta)$ empirical quality router, Little's Law queueing delay penalty, consumer `ReportArtifactFeedback` NACK back-propagation, and 3-strike exponential circuit breaker.
6. [06-DAG-SCHEDULER-AND-YIELD-BROKER.md](../packages/core/docs/06-DAG-SCHEDULER-AND-YIELD-BROKER.md) — Kahn's DAG validator, compound multi-pillar decomposer, `TaskYield`/`TaskResume` slot-releasing continuation broker, leaf-slot reservation, and $O(V+E)$ Global Wait-For Graph deadlock guard.
7. [07-CONTROL-PLANE-SERVER.md](../packages/core/docs/07-CONTROL-PLANE-SERVER.md) — Unified 24/7 pure-gRPC server wiring TCP/mTLS and UDS transports, admin approval resume, and audit streaming.

### Child Repo 3 — `KnowAI-club/know-mesh-plugins` (`packages/plugins`)
1. [01-BIDIRECTIONAL-PLUGIN-SDK.md](../packages/plugins/docs/01-BIDIRECTIONAL-PLUGIN-SDK.md) — `PamPluginDriver` full-duplex gRPC client SDK.
2. [02-24X7-CLOUD-INGRESS-AND-SUPERVISOR.md](../packages/plugins/docs/02-24X7-CLOUD-INGRESS-AND-SUPERVISOR.md) — 24/7 Headless Streamable-MCP Cloud Ingress (`/ingress/<plugin_id>/mcp`), Scoped Per-Agent HMAC Tokens, OAuth 2.1 Discovery, `WebhookWakeProvider`, and Out-of-Process Plugin Supervisor.
3. [03-OFFICIAL-6-AGENT-PLUGINS.md](../packages/plugins/docs/03-OFFICIAL-6-AGENT-PLUGINS.md) — Manifests, capability weights, feature bitmasks, and DIFC security ceilings for all 6 official agents:
   - **Claude Duet:** [skills/SKILL.md](../packages/plugins/catalog/claude-duet/skills/SKILL.md)
   - **ChatGPT / OpenAI Dots:** [skills/SKILL.md](../packages/plugins/catalog/chatgpt-dots/skills/SKILL.md)
   - **Gemini Spark:** [GEMINI.md](../packages/plugins/catalog/gemini-spark/GEMINI.md)
   - **Grok Bot:** [skills/SKILL.md](../packages/plugins/catalog/grok-bot/skills/SKILL.md)
   - **Meta Muse:** [skills/SKILL.md](../packages/plugins/catalog/meta-muse/skills/SKILL.md)
   - **Muse Spark:** [skills/SKILL.md](../packages/plugins/catalog/muse-spark/skills/SKILL.md)

### Parent Repo — `KnowAI-club/know-mesh` (Root)
1. [DEPLOYMENT-24X7-CLOUD.md](./DEPLOYMENT-24X7-CLOUD.md) — 1-command 24/7 Docker Compose + Caddy TLS `:443` and `systemd` deployment (zero laptop required).
2. [MISSION-CONTROL-UI.md](./MISSION-CONTROL-UI.md) — Mobile & desktop live Task Graph Launcher, 6-agent copy-paste connector tokens, 1-click Memory Conflict Resolution, Ed25519 Step-Up Approvals, and public Marketplace Compliance & OAuth Discovery pages (`/privacy`, `/terms`, `/.well-known/*`).
3. [CLI-REFERENCE.md](./CLI-REFERENCE.md) — `pam up [--out-of-process]`, `pam tokens`, `pam package-plugins`, `pam backup`, `pam approve` / `pam reject`, `pam demo`, `pam routes`, `pam watch`, `pam mcp-bridge`.
4. [PLUGIN-PUBLISHING-GUIDE.md](./PLUGIN-PUBLISHING-GUIDE.md) — Step-by-step Marketplace Publishing, OAuth/Privacy verification, Review Justifications, and 1-command Community Installation guide for all 6 platforms.
