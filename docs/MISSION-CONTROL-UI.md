# Component: Mobile & Desktop Mission Control UI (`MissionControlDashboard`)

- **File:** `src/ui/dashboard.ts`
- **CLI Command:** `pam up --ui-port 8080`
- **Options:** `{ host?, port?, adminToken?, ingressToken?, publicBaseUrl? }`
- **Authentication:** Operator endpoints require `PAM_ADMIN_TOKEN` (via `POST /login` `HttpOnly; SameSite=Strict` cookie `pam_admin`, or `Authorization: Bearer <PAM_ADMIN_TOKEN>` header). Public marketplace compliance and OAuth discovery endpoints are intentionally unauthenticated so `https://mesh.knowaiclub.com` serves them cleanly through standard reverse-proxy `location /` rules without Nginx changes.

---

## 1. Public Marketplace Compliance & OAuth Discovery Endpoints (Unauthenticated)

| Path | Method | Data Format | Description |
| :--- | :--- | :--- | :--- |
| `/privacy` | `GET` | `text/html` | Know-Mesh Connector Privacy Policy (self-hosted 24/7 user ownership, zero third-party telemetry, DLP secret redaction, DIFC taint isolation, local SQLite/CAS storage, scoped per-agent tokens). |
| `/terms` | `GET` | `text/html` | Know-Mesh Connector Terms of Service (MIT license, human-in-the-loop Ed25519 approval responsibility, operator security, third-party platform compliance). |
| `/.well-known/oauth-protected-resource` | `GET` | `application/json` | RFC 9728 OAuth Protected Resource Metadata delegated to `handleWellKnownAndOAuth()`. |
| `/.well-known/oauth-authorization-server` | `GET` | `application/json` | RFC 8414 OAuth 2.1 Authorization Server Metadata (PKCE S256 + DCR) delegated to `handleWellKnownAndOAuth()`. |
| `/.well-known/openid-configuration` | `GET` | `application/json` | OpenID Discovery mirror for clients expecting OIDC metadata. |

---

## 2. Authentication Endpoints

| Path | Method | Auth | Data Format | Description |
| :--- | :--- | :--- | :--- | :--- |
| `/` | `GET` | Public Login / Authed Console | `text/html` | Renders sign-in page if unauthenticated, or full Mission Control console if authenticated. |
| `/login` | `POST` | JSON `{ "token" }` | `application/json` | Timing-safe verification against `PAM_ADMIN_TOKEN`; sets `HttpOnly; SameSite=Strict` session cookie (`Secure` when `X-Forwarded-Proto: https`). |
| `/logout` | `POST` | None | `application/json` | Clears the `pam_admin` session cookie. |

---

## 3. Authenticated Operator Endpoints (`401` if unauthenticated)

| Path | Method | Payload / Response | Description |
| :--- | :--- | :--- | :--- |
| `/connectors` | `GET` | JSON `{ public_base_url, oauth, privacy_url, terms_url, connectors[] }` | Lists all 6 official plugins from `OFFICIAL_PLUGIN_CATALOG` with live online status, public MCP URL (`${publicBaseUrl}/ingress/<id>/mcp`), derived per-agent scoped Bearer token (`derivePluginIngressToken`), OAuth client ID, and ready-to-copy JSON config. |
| `/dispatch` | `POST` | Body `{ prompt, pillars?, namespace? }` $\rightarrow$ `{ ok, graph_id, planned_nodes, approval_ticket_id? }` | Submits a live `CompoundPrompt` to `ControlPlaneServer` (over gRPC `SubmitTaskGraph`) and returns planned node assignments or an Ed25519 approval ticket if DIFC-gated. |
| `/conflicts/resolve` | `POST` | Body `{ winning_memory_id, losing_memory_id, note? }` $\rightarrow$ `{ ok, record }` | Calls `core.memory.resolveConflict(...)` to promote the winning `MemoryRecord` to `ACTIVE` and mark the losing record `SUPERSEDED`. |
| `/approve/:ticketId/yes\|no` | `POST` | JSON `{ ok, ticketId, approved }` | Calls `core.resumeApprovalFromAdmin(ticketId, approved, note)` (with graceful fallback to `signStepUpTicket` + `resolveTicket`) so paused task graphs resume immediately. |
| `/state` | `GET` | JSON `{ routes, memories, tickets }` | Returns live Bandit routing rankings, 3-tier Shared Memory records, and pending Ed25519 approval tickets (including `taint_lineage`). |
| `/events` | `GET` | `text/event-stream` | Streams live `MeshAuditEvent` frames with `25s` `: keepalive` comments (`X-Accel-Buffering: no`). |

---

## 4. Operator Console Panels

1. **Live Task Graph Launcher** — Prompt textarea, multi-pillar checkboxes (`RESEARCH`, `CONTENT`, `MEMORY`, `TASKS`, `CODING`), namespace selector, and instant dispatch result banner.
2. **6-Agent Connector Setup & Copy-Paste Tokens** — Live online/standby status per agent with 1-click **Copy URL**, **Copy Token**, and **Copy JSON** buttons.
3. **Pending Ed25519 Step-Up Approvals** — Displays pending tickets with DIFC `taint_lineage` badges and 1-click **Approve (Ed25519)** / **Reject** buttons that immediately resume paused graphs.
4. **3-Tier Shared Memory & Conflict Resolution** — Displays `CANONICAL` and `EPISODIC` records with 1-click **Keep This** / **Keep Existing** buttons on `CONFLICTED` pairs.
5. **Capability Bandit Routes** — Real-time empirical utility scores per pillar across all 6 agents.
6. **Live gRPC Event Stream** — Auto-scrolling SSE audit log with timestamps and category badges.
