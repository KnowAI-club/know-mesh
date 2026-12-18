# Component: Mobile & Desktop Mission Control UI (`MissionControlDashboard`)

- **File:** `src/ui/dashboard.ts`
- **CLI Command:** `pam up --ui-port 8080`
- **24/7 Cloud Role:** Provides a responsive, zero-dependency browser console (accessible on a mobile phone over HTTPS via Caddy when your laptop is closed) to observe live gRPC routing events, inspect 3-Tier Shared Memory & quarantined conflicts, and grant cryptographic Ed25519 Step-Up Approvals with one tap.

---

## Endpoints
| Path | Method | Data Format | Description |
| :--- | :--- | :--- | :--- |
| `/` | `GET` | `text/html` | Single-page live Mission Control dashboard. |
| `/events` | `GET` | `text/event-stream` (SSE) | Replays last 40 `MeshAuditEvent` entries and streams live gRPC spine audit events in real time. |
| `/state` | `GET` | `application/json` | Snapshot of `BanditUtilityRouter` rankings across all 5 pillars, `SharedMemoryEngine` records, and unresolved `PendingApprovalTicket`s. |
| `/approve/:ticketId/yes\|no` | `POST` | `application/json` | Signs the pending ticket with the Control Server's Ed25519 approval key and calls `DifcSecurityEngine.resolveTicket(...)` to unlock or reject the paused graph. |
