# Component: Unified CLI & 6-Agent Live Demo (`bin/pam.ts`, `src/demo/run-demo.ts`)

- **Files:** `bin/pam.ts`, `src/demo/run-demo.ts`
- **Npm Scripts:** `npm run up`, `npm run demo`, `npm run routes`, `npm run watch`

---

## Commands & Arguments

| Command | Flags / Env Vars | Action |
| :--- | :--- | :--- |
| `pam up` | `--out-of-process`, `--domain mesh.knowaiclub.com`, `--tcp 0.0.0.0:50051`, `--uds /tmp/know-mesh/control.sock`, `--ingress-host`, `--ingress-port 8443`, `--ui-port 8080`, `PAM_DATA_DIR`, `PAM_SHARED_SECRET`, `PAM_INGRESS_TOKEN`, `PAM_ADMIN_TOKEN`, `PAM_DOMAIN` | Boots 24/7 headless `ControlPlaneServer`, connects all 6 official plugins (in-process over UDS by default, or isolated child processes via `PluginProcessSupervisor` when `--out-of-process` is passed), starts `CloudIngressServer` with `WebhookWakeProvider`, and starts `MissionControlDashboard` with public compliance & OAuth discovery endpoints. |
| `pam tokens` | `--domain mesh.knowaiclub.com`, `PAM_INGRESS_TOKEN`, `PAM_SHARED_SECRET` | Prints the public MCP URL, OAuth Client ID (`know-mesh-<id>`), and derived per-agent scoped Bearer token (`derivePluginIngressToken`) for all 6 official agents, plus OAuth/Privacy/Terms URLs. |
| `pam package-plugins` | `--out ./dist/marketplace`, `--domain mesh.knowaiclub.com` | Stamps `${PAM_DOMAIN}` into copies of all 6 `packages/plugins/catalog/<id>` bundles (preserving `${PAM_INGRESS_TOKEN}`), validates every `.json` manifest, creates submission-ready `.zip` archives (`dist/marketplace/know-mesh-<id>.zip`, with `.tar.gz` fallback), and writes `dist/marketplace/MANIFEST.json` with SHA-256 checksums. |
| `pam backup` | `--db ./data/control.db`, `--out ./data/backup.db` | Performs a hot, consistent online SQLite WAL backup using Node 22's native `node:sqlite` `backup()` API without stopping the 24/7 server. |
| `pam approve <ticketId>` | `--ui http://127.0.0.1:8080`, `--token <adminToken>`, `PAM_UI_URL`, `PAM_ADMIN_TOKEN` | Signs and approves a pending Ed25519 step-up ticket via Mission Control (`POST /approve/:ticketId/yes`), immediately resuming the paused task graph. |
| `pam reject <ticketId>` | `--ui http://127.0.0.1:8080`, `--token <adminToken>`, `PAM_UI_URL`, `PAM_ADMIN_TOKEN` | Rejects a pending Ed25519 step-up ticket (`POST /approve/:ticketId/no`). |
| `pam demo` | None | Spins up an ephemeral Control Server + all 6 personal agent plugins over UDS & TCP, demonstrating SimHash semantic conflict quarantine, multi-pillar DAG decomposition, mid-task bidirectional `TaskYield` Q&A (`Claude Duet` $\leftrightarrow$ `Meta Muse`), and DIFC Confused Deputy blocking + Ed25519 approval unlock. |
| `pam routes` | `--server 127.0.0.1:50051` | Calls `MemoryGovernanceService.InspectRoutes` across all 5 capability pillars. |
| `pam watch` | `--server 127.0.0.1:50051`, `--graph <id>` | Opens `MemoryGovernanceService.WatchMeshEvents` server stream and prints live audit events. |
| `pam mcp-bridge` | `--agent <plugin_id>`, `--server <addr>` | Optional local dev CLI `stdio` MCP bridge wrapping `PamPluginDriver`. |

---

## Common Operator Workflows

```bash
# 1. Start 24/7 production control plane (in-process drivers)
PAM_DOMAIN=mesh.knowaiclub.com PAM_ADMIN_TOKEN=... PAM_INGRESS_TOKEN=... node --no-warnings bin/pam.ts up

# 2. Start 24/7 control plane with isolated out-of-process plugin workers
node --no-warnings bin/pam.ts up --out-of-process

# 3. Print scoped per-agent tokens & OAuth metadata URLs
node --no-warnings bin/pam.ts tokens --domain mesh.knowaiclub.com

# 4. Build validated marketplace submission bundles (.zip + MANIFEST.json)
node --no-warnings bin/pam.ts package-plugins --out ./dist/marketplace --domain mesh.knowaiclub.com

# 5. Hot online SQLite WAL backup while server is live
node --no-warnings bin/pam.ts backup --db ./data/control.db --out ./data/control-$(date +%F).db

# 6. Approve or reject a DIFC step-up ticket from CLI
node --no-warnings bin/pam.ts approve tkt_abc123 --ui https://mesh.knowaiclub.com --token "$PAM_ADMIN_TOKEN"
```
