# Component: Unified CLI & 6-Agent Live Demo (`bin/pam.ts`, `src/demo/run-demo.ts`)

- **Files:** `bin/pam.ts`, `src/demo/run-demo.ts`
- **Npm Scripts:** `npm run up`, `npm run demo`, `npm run routes`, `npm run watch`

---

## Commands & Arguments

| Command | Flags / Env Vars | Underlying gRPC Action |
| :--- | :--- | :--- |
| `pam up` | `--tcp 0.0.0.0:50051`, `--uds /tmp/know-mesh/control.sock`, `--ingress-host`, `--ingress-port 8443`, `--ui-port 8080`, `PAM_DATA_DIR`, `PAM_SHARED_SECRET`, `PAM_INGRESS_TOKEN` | Boots 24/7 headless `ControlPlaneServer`, connects all 6 official `PamPluginDriver`s, starts `CloudIngressServer` (`/ingress/<id>/mcp`), and starts `MissionControlDashboard`. |
| `pam demo` | None | Spins up an ephemeral Control Server + all 6 personal agent plugins over UDS & TCP, demonstrating SimHash semantic conflict quarantine, multi-pillar DAG decomposition, mid-task bidirectional `TaskYield` Q&A (`Claude Duet` $\leftrightarrow$ `Meta Muse`), and DIFC Confused Deputy blocking + Ed25519 approval unlock. |
| `pam routes` | `--server 127.0.0.1:50051` | Calls `MemoryGovernanceService.InspectRoutes` across all 5 capability pillars. |
| `pam watch` | `--server 127.0.0.1:50051`, `--graph <id>` | Opens `MemoryGovernanceService.WatchMeshEvents` server stream and prints live audit events. |
| `pam mcp-bridge` | `--agent <plugin_id>`, `--server <addr>` | Optional local dev CLI `stdio` MCP bridge wrapping `PamPluginDriver`. |
