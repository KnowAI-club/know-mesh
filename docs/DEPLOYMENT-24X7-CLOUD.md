# 24/7 Headless Cloud Deployment Guide (Zero Laptop Dependency)

Because **ChatGPT Dots, Claude Duet, Gemini Spark, Grok Bot, and Meta Muse** operate 24/7 on vendor cloud VMs, **Know-Mesh** is architected to run headlessly 24/7 on any always-on cloud VM / VPS / container platform—your personal computer can stay completely turned off.

---

## Option 1: 1-Command Cloud VPS Deployment (Docker Compose + Automatic Public CA TLS `:443`)

Works on any \$4–\$6/mo Linux VPS (Hetzner, DigitalOcean, AWS Lightsail, GCP Compute Engine):

```bash
git clone --recurse-submodules https://github.com/KnowAI-club/know-mesh.git
cd know-mesh

export PAM_DOMAIN=mesh.yourdomain.com
export PAM_SHARED_SECRET=$(openssl rand -hex 32)
export PAM_INGRESS_TOKEN=$(openssl rand -hex 32)

docker compose up -d
```

**What this gives you 24/7 automatically:**
- **Caddy (`:443`)** provisions a public Let's Encrypt TLS 1.3 certificate (mandatory to pass **Meta Sentinel** and all vendor cloud egress proxies) and proxies `/ingress/<plugin_id>/mcp` with streaming flush (`flush_interval -1`).
- **`know-mesh` (`:50051` pure gRPC + `:8443` Streamable-MCP ingress + `:8080` Mobile Mission Control UI)** persists SQLite WAL memory and SHA-256 CAS blobs on Docker volume `know_mesh_data`.
- **Phone-Friendly Step-Up Approvals:** Open `https://mesh.yourdomain.com` from your phone browser at any time to review DIFC taint chains and tap **Approve (Ed25519)** while your laptop is shut off.

---

## Option 2: Native Linux `systemd` Daemon

Copy `deploy/systemd/know-mesh.service` to `/etc/systemd/system/know-mesh.service`, set your secrets, and run:
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now know-mesh
sudo journalctl -u know-mesh -f
```

---

## Option 3: Local Development on Your Laptop
Run `npm run up` or `npm run demo` locally on macOS/Linux/Windows for rapid development and video screen-recording—identical codebase and `.proto` contract as 24/7 cloud production.
