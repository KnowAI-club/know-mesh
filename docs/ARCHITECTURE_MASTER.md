# Let Them Talk — Master Architecture & Component Documentation Index

**Let Them Talk** is a **24/7 Headless, Pure-gRPC Personal Agent Mesh** connecting **ChatGPT (OpenAI Dots)**, **Gemini Spark (Tasks in Gemini)**, **Grok Bot**, **Meta Muse**, **Muse Spark**, and **Claude Duet** with built-in 3-Tier Shared Memory, Zero-Trust DIFC Taint Security, and Empirical Bandit Pillar-DAG Routing—requiring **zero open laptop** in production.

---

## 1. Linked Parent $\rightarrow$ Child Multi-Repository Graph (`KnowAI-club`)

```text
KnowAI-club/let-them-talk  (Parent Umbrella Repo: CLI, 24/7 Docker/Caddy Kit, Mission Control UI, E2E Tests)
 ├── packages/proto   ──► KnowAI-club/let-them-talk-proto   (Canonical mesh.proto v2.0 ABI & Loader)
 ├── packages/core    ──► KnowAI-club/let-them-talk-core    (Pure-gRPC Control Server, Memory, DIFC, Router, DAG)
 └── packages/plugins ──► KnowAI-club/let-them-talk-plugins (Bidirectional SDK, 24/7 Cloud Ingress & 6 Agent Bundles)
```

---

## 2. Complete Component Documentation Catalog

### Child Repo 1 — `KnowAI-club/let-them-talk-proto` (`packages/proto`)
- [PROTO_SPECIFICATION.md](../packages/proto/docs/PROTO_SPECIFICATION.md) — All 3 gRPC services (`ControlPlaneService`, `ArtifactCasService`, `MemoryGovernanceService`), every RPC endpoint, every Protobuf message field, bitmask, and wire frame cap.

### Child Repo 2 — `KnowAI-club/let-them-talk-core` (`packages/core`)
1. [01-ARTIFACT-CAS-VAULT.md](../packages/core/docs/01-ARTIFACT-CAS-VAULT.md) — SHA-256 Content-Addressed Store, `UploadArtifact` / `DownloadArtifact` chunked gRPC streaming, zero-copy local FS commits, and `ContextSlice` projections.
2. [02-TRANSPORT-LEASE-FENCING.md](../packages/core/docs/02-TRANSPORT-LEASE-FENCING.md) — Atomic `lease_epoch` zombie-stream fencing, durable SQLite `outbound_wal` outbox replay, `25s` `DATA`-frame heartbeats, and `15m` graceful `StreamRotateDrain`.
3. [03-SHARED-MEMORY-ENGINE.md](../packages/core/docs/03-SHARED-MEMORY-ENGINE.md) — Built-in 3-Tier SQLite WAL/FTS5 Shared Memory (`TIER_SCRATCH`, `TIER_EPISODIC`, `TIER_CANONICAL` + optimistic `expected_slot_revision` CAS + Slot Alias Registry + 64-bit SimHash conflict quarantine + `resolveConflict` + `causal_depth <= 2` breaker).
4. [04-DIFC-ZERO-TRUST-SECURITY.md](../packages/core/docs/04-DIFC-ZERO-TRUST-SECURITY.md) — Server-owned `EffectClass` registry, Biba Integrity $\times$ Bell-LaPadula Confidentiality taint lattice, DLP secret scrubbing, exfiltration blocking, and Ed25519 Step-Up Approvals.
5. [05-BANDIT-UTILITY-ROUTER.md](../packages/core/docs/05-BANDIT-UTILITY-ROUTER.md) — Discounted Beta-Bernoulli $(\alpha, \beta)$ empirical quality router, Little's Law queueing delay penalty, consumer `ReportArtifactFeedback` NACK back-propagation, and 3-strike exponential circuit breaker.
6. [06-DAG-SCHEDULER-AND-YIELD-BROKER.md](../packages/core/docs/06-DAG-SCHEDULER-AND-YIELD-BROKER.md) — Kahn's DAG validator, compound multi-pillar decomposer, `TaskYield`/`TaskResume` slot-releasing continuation broker, leaf-slot reservation, and $O(V+E)$ Global Wait-For Graph deadlock guard.
7. [07-CONTROL-PLANE-SERVER.md](../packages/core/docs/07-CONTROL-PLANE-SERVER.md) — Unified 24/7 pure-gRPC server wiring TCP/mTLS and UDS transports, admin approval resume, and audit streaming.
8. [08-RUNTIME-SETTINGS-AND-ROUTING-PROTOCOLS.md](../packages/core/docs/08-RUNTIME-SETTINGS-AND-ROUTING-PROTOCOLS.md) — Persistent SQLite `RuntimeSettingsStore`, 5 hot-swappable routing protocols (`BANDIT_UTILITY`, `STRICT_PRIORITY`, `LOWEST_LATENCY`, `ROUND_ROBIN`, `STICKY_AFFINITY`), and zero-hardcoding controls.

### Child Repo 3 — `KnowAI-club/let-them-talk-plugins` (`packages/plugins`)
1. [01-BIDIRECTIONAL-PLUGIN-SDK.md](../packages/plugins/docs/01-BIDIRECTIONAL-PLUGIN-SDK.md) — `PamPluginDriver` full-duplex gRPC client SDK.
2. [02-24X7-CLOUD-INGRESS-AND-SUPERVISOR.md](../packages/plugins/docs/02-24X7-CLOUD-INGRESS-AND-SUPERVISOR.md) — 24/7 Headless Streamable-MCP Cloud Ingress (`/ingress/<plugin_id>/mcp`), Scoped Per-Agent HMAC Tokens, OAuth 2.1 Discovery, `WebhookWakeProvider`, and Out-of-Process Plugin Supervisor.
3. [03-OFFICIAL-6-AGENT-PLUGINS.md](../packages/plugins/docs/03-OFFICIAL-6-AGENT-PLUGINS.md) — Manifests, capability weights, feature bitmasks, and DIFC security ceilings for all 6 official agents:
   - **Claude Duet:** [skills/SKILL.md](../packages/plugins/catalog/claude-duet/skills/SKILL.md)
   - **ChatGPT / OpenAI Dots:** [skills/SKILL.md](../packages/plugins/catalog/chatgpt-dots/skills/SKILL.md)
   - **Gemini Spark:** [GEMINI.md](../packages/plugins/catalog/gemini-spark/GEMINI.md)
   - **Grok Bot:** [skills/SKILL.md](../packages/plugins/catalog/grok-bot/skills/SKILL.md)
   - **Meta Muse:** [skills/SKILL.md](../packages/plugins/catalog/meta-muse/skills/SKILL.md)
   - **Muse Spark:** [skills/SKILL.md](../packages/plugins/catalog/muse-spark/skills/SKILL.md)

### Parent Repo — `KnowAI-club/let-them-talk` (Root)
1. [SELF-HOSTING-GUIDE.md](./SELF-HOSTING-GUIDE.md) — Complete open-source self-hosting manual across 5 topologies (Fresh VPS + Caddy, Existing Nginx/Traefik, Home Lab + Cloudflare Tunnel/Tailscale, PaaS, Bare-Metal `systemd`).
2. [RUNTIME-SETTINGS-AND-ROUTING.md](./RUNTIME-SETTINGS-AND-ROUTING.md) — Live Mission Control UI Settings, 5 hot-swappable routing protocols, gRPC `GetRuntimeSettings`/`UpdateRuntimeSettings`, and `pam config` reference.
3. [DEPLOYMENT-24X7-CLOUD.md](./DEPLOYMENT-24X7-CLOUD.md) — 1-command 24/7 Docker Compose + Caddy TLS `:443` and reverse-proxy deployment (zero laptop required).
4. [MISSION-CONTROL-UI.md](./MISSION-CONTROL-UI.md) — Mobile & desktop live Task Graph Launcher, 6-agent copy-paste connector tokens, Runtime Settings & Routing Protocol panel, 1-click Memory Conflict Resolution, Ed25519 Step-Up Approvals, and public Marketplace Compliance & OAuth Discovery pages (`/privacy`, `/terms`, `/.well-known/*`).
5. [CLI-REFERENCE.md](./CLI-REFERENCE.md) — `pam init`, `pam doctor`, `pam up [--out-of-process]`, `pam config get|set|reset`, `pam tokens`, `pam package-plugins`, `pam backup`, `pam approve` / `pam reject`, `pam demo`, `pam routes`, `pam watch`, `pam mcp-bridge`.
6. [PLUGIN-PUBLISHING-GUIDE.md](./PLUGIN-PUBLISHING-GUIDE.md) — Step-by-step Marketplace Publishing, OAuth/Privacy verification, Review Justifications, and 1-command Community Installation guide for all 6 platforms.
