# Component: Unified CLI & 6-Agent Live Demo (`bin/pam.ts`, `src/demo/run-demo.ts`)

- **Files:** `bin/pam.ts`, `src/demo/run-demo.ts`
- **Npm Scripts:** `npm run up`, `npm run demo`, `npm run routes`, `npm run watch`

---

## Commands & Arguments

| Command | Flags / Env Vars | Action |
| :--- | :--- | :--- |
| `pam init` | `--domain mesh.example.com`, `--bind-ip 127.0.0.1`, `--out ./.env`, `--force` | Generates a `chmod 600` `.env` file with 256-bit random `PAM_SHARED_SECRET`, `PAM_INGRESS_TOKEN`, and `PAM_ADMIN_TOKEN`. |
| `pam doctor` | `--url https://mesh.example.com`, `--token <ingressToken>`, `--grpc <host:port>` | Runs a 6-point self-hosting diagnostic (`/healthz`, `/privacy` & `/terms`, OAuth 2.1 RFC 9728/8414 metadata, unauthenticated `401` header, authenticated MCP `2025-03-26` `202` + `ping`, and pure-gRPC TLS `:443` `InspectRoutes`). |
| `pam up` | `--out-of-process`, `--domain <host>`, `--tcp 0.0.0.0:50051`, `--uds /tmp/know-mesh/control.sock`, `--ingress-host`, `--ingress-port 8443`, `--ui-port 8080`, `PAM_DATA_DIR`, `PAM_SETTINGS_FILE`, `PAM_PLUGINS_CONFIG`, `PAM_SHARED_SECRET`, `PAM_INGRESS_TOKEN`, `PAM_ADMIN_TOKEN`, `PAM_DOMAIN` | Boots 24/7 headless `ControlPlaneServer`, loads all official + custom plugins (`loadPluginCatalog()`), starts `CloudIngressServer` with `WebhookWakeProvider`, and starts `MissionControlDashboard`. |
| `pam config get` | `--server 127.0.0.1:50051`, `--tls` | Fetches the live SQLite-persisted `MeshRuntimeSettings` JSON and version over gRPC (`GetRuntimeSettings`). |
| `pam config set '<json>'` | `--server 127.0.0.1:50051`, `--replace`, `--actor <name>`, `--tls` | Validates, persists, and hot-reloads runtime settings (routing protocol, SLAs, plugin toggles, memory/DIFC rules) over gRPC without restarting. |
| `pam config reset` | `--server 127.0.0.1:50051`, `--actor <name>`, `--tls` | Resets all runtime settings to defaults over gRPC. |
| `pam tokens` | `--domain mesh.example.com`, `PAM_INGRESS_TOKEN`, `PAM_SHARED_SECRET` | Prints the public MCP URL, OAuth Client ID (`know-mesh-<id>`), and derived per-agent scoped Bearer token for all configured agents. |
| `pam package-plugins` | `--out ./dist/marketplace`, `--domain mesh.example.com`, `--org-url`, `--support-email` | Stamps `${PAM_DOMAIN}`, `${PAM_ORG_URL}`, and `${PAM_SUPPORT_EMAIL}` into all plugin bundles, validates every `.json` manifest, builds `.zip` archives, and writes `MANIFEST.json` with SHA-256 checksums. |
| `pam backup` | `--db ./data/control.db`, `--out ./data/backup.db` | Performs a hot, consistent online SQLite WAL backup using Node 22's native `node:sqlite` `backup()` API without stopping the server. |
| `pam approve <ticketId>` | `--ui http://127.0.0.1:8080`, `--token <adminToken>`, `PAM_UI_URL`, `PAM_ADMIN_TOKEN` | Signs and approves a pending Ed25519 step-up ticket via Mission Control, immediately resuming the paused task graph. |
| `pam reject <ticketId>` | `--ui http://127.0.0.1:8080`, `--token <adminToken>`, `PAM_UI_URL`, `PAM_ADMIN_TOKEN` | Rejects a pending Ed25519 step-up ticket. |
| `pam demo` | None | Spins up an ephemeral Control Server + all 6 personal agent plugins over UDS & TCP, demonstrating SimHash conflict quarantine, multi-pillar DAG decomposition, mid-task `TaskYield` Q&A, and DIFC Confused Deputy blocking + Ed25519 approval unlock. |
| `pam routes` | `--server 127.0.0.1:50051` | Calls `MemoryGovernanceService.InspectRoutes` across all 5 capability pillars. |
| `pam watch` | `--server 127.0.0.1:50051`, `--graph <id>` | Opens `MemoryGovernanceService.WatchMeshEvents` server stream and prints live audit events. |
| `pam mcp-bridge` | `--agent <plugin_id>`, `--server <addr>` | Optional local dev CLI `stdio` MCP bridge wrapping `PamPluginDriver`. |

---

## Common Operator Workflows

```bash
# 1. Initialize secrets for your own domain
node --no-warnings bin/pam.ts init --domain mesh.yourdomain.com

# 2. Switch routing protocol live without restarting
node --no-warnings bin/pam.ts config set '{"routing":{"protocol":"STRICT_PRIORITY"}}'

# 3. Verify a live self-hosted deployment end-to-end
node --no-warnings bin/pam.ts doctor --url https://mesh.yourdomain.com --token "$PAM_INGRESS_TOKEN"

# 4. Print scoped per-agent tokens & OAuth metadata URLs
node --no-warnings bin/pam.ts tokens --domain mesh.yourdomain.com

# 5. Build validated marketplace submission bundles (.zip + MANIFEST.json)
node --no-warnings bin/pam.ts package-plugins --out ./dist/marketplace --domain mesh.yourdomain.com

# 6. Hot online SQLite WAL backup while server is live
node --no-warnings bin/pam.ts backup --db ./data/control.db --out ./data/control-$(date +%F).db
```
