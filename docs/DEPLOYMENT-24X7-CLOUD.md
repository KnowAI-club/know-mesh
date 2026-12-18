# 24/7 Headless Cloud Deployment Guide (Zero Laptop Dependency)

Because **ChatGPT Dots, Claude Duet, Gemini Spark, Grok Bot, and Meta Muse** operate 24/7 on vendor cloud VMs, **Let Them Talk** is architected to run headlessly 24/7 on any always-on cloud VM / VPS / container platform—your personal computer can stay completely turned off.

> For the complete 5-topology self-hosting manual (Fresh VPS + Caddy, Existing Nginx/Traefik, Home Lab + Cloudflare Tunnel/Tailscale, PaaS Fly/Railway/Render, and Bare-Metal `systemd`), see **[SELF-HOSTING-GUIDE.md](./SELF-HOSTING-GUIDE.md)**.

---

## Option 1: 1-Command Cloud VPS Deployment (Docker Compose + Automatic Public CA TLS `:443`)

Works on any \$4–\$6/mo Linux VPS (Hetzner, DigitalOcean, AWS Lightsail, GCP Compute Engine):

```bash
git clone --recurse-submodules https://github.com/KnowAI-club/let-them-talk.git
cd know-mesh
./scripts/install.sh --domain mesh.yourdomain.com
```

**What this gives you 24/7 automatically:**
- **Caddy (`:443`)** provisions a public Let's Encrypt TLS 1.3 certificate (mandatory to pass **Meta Sentinel** and all vendor cloud egress proxies) and proxies `/pam.v1.*` (pure-gRPC `h2c`), `/ingress/<plugin_id>/mcp` (with streaming flush `flush_interval -1`), `/.well-known/*`, and `/`.
- **`know-mesh` (`:50051` pure gRPC + `:8443` Streamable-MCP ingress + `:8080` Mobile Mission Control UI)** persists SQLite WAL memory, runtime settings, Ed25519 keys, and SHA-256 CAS blobs on Docker volume `know_mesh_data`.
- **Phone-Friendly Step-Up Approvals & Live Routing Controls:** Open `https://mesh.yourdomain.com` from your phone browser at any time to switch routing protocols live, review DIFC taint chains, and tap **Approve (Ed25519)** while your laptop is shut off.

---

## Option 2: Behind an Existing Nginx / Traefik / OPNsense Reverse Proxy

Use `deploy/docker-compose.reverse-proxy.yml` + `deploy/nginx.conf.example`:

```bash
node --no-warnings ./bin/ltt.ts init --domain mesh.yourdomain.com --bind-ip 127.0.0.1
docker compose -f deploy/docker-compose.reverse-proxy.yml up -d --build
```

---

## Option 3: Local Development on Your Laptop
Run `npm run up` or `npm run demo` locally on macOS/Linux/Windows for rapid development and video screen-recording—identical codebase and `.proto` contract as 24/7 cloud production.
