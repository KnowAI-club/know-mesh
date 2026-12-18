# Component: Mobile & Desktop Mission Control UI (`MissionControlDashboard`)

- **File:** `src/ui/dashboard.ts`
- **CLI Command:** `pam up --ui-port 8080`
- **Authentication:** Requires `PAM_ADMIN_TOKEN` (via `POST /login` `HttpOnly; SameSite=Strict` cookie `pam_admin`, or `Authorization: Bearer <PAM_ADMIN_TOKEN>` header). Unauthenticated requests to `/state`, `/events`, and `/approve/*` return `401 Unauthorized`.

---

## Endpoints
| Path | Method | Auth | Data Format | Description |
| :--- | :--- | :--- | :--- | :--- |
| `/` | `GET` | Public Login / Authed Console | `text/html` | Renders sign-in page if unauthenticated, or live Mission Control console if authenticated. |
| `/login` | `POST` | JSON `{ "token" }` | `application/json` | Timing-safe verification against `PAM_ADMIN_TOKEN`; sets `HttpOnly; SameSite=Strict` session cookie. |
| `/logout` | `POST` | None | `application/json` | Clears the `pam_admin` session cookie. |
| `/events` | `GET` | Required (`401` if unauth) | `text/event-stream` | Streams live `MeshAuditEvent` frames with `25s` `: keepalive` comments (`X-Accel-Buffering: no`). |
| `/state` | `GET` | Required (`401` if unauth) | `application/json` | Returns live Bandit routing rankings, 3-tier Shared Memory records, and pending Ed25519 approval tickets. |
| `/approve/:ticketId/yes\|no` | `POST` | Required (`401` if unauth) | `application/json` | Cryptographically signs and resolves the pending Ed25519 Step-Up Approval ticket. |
