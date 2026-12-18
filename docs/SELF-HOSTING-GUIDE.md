# Let Them Talk Self-Hosting Guide

Let Them Talk is **100% open-source, domain-agnostic, and self-hostable** on any server, VPS, home lab, or cloud PaaS. Zero KnowAI domains, IPs, or vendor keys are hard-coded anywhere in the controller or sub-repositories.

---

## Prerequisites

- **DNS:** Point an `A` (or `AAAA`) record for your chosen domain (e.g., `mesh.yourdomain.com`) to your server's public IP.
  - **Important for Cloudflare DNS users:** Set the DNS record to **DNS Only (Grey Cloud)** if you want direct HTTP/2 pure-gRPC on `:443` without Cloudflare's proxy buffering SSE/gRPC streams.
- **Runtime:** Either **Docker + Docker Compose v2** (recommended) or **Node.js >= 22.14** (for bare-metal `systemd`).
- **Ports:** `80/tcp` and `443/tcp` open to the internet for TLS, OAuth 2.1, Streamable MCP, Mission Control UI, and pure-gRPC `:443`.

---

## Quick Start (One-Command Installer)

```bash
git clone --recurse-submodules https://github.com/KnowAI-club/let-them-talk.git
cd know-mesh
./scripts/install.sh --domain mesh.yourdomain.com
```

Or initialize secrets manually with the CLI:

```bash
node --no-warnings ./bin/ltt.ts init --domain mesh.yourdomain.com
```

This creates a `chmod 600` `.env` file with 256-bit random `PAM_SHARED_SECRET`, `PAM_INGRESS_TOKEN`, and `PAM_ADMIN_TOKEN`.

---

## Supported Hosting Topologies

### 1. Fresh VPS / Cloud VM (Ubuntu, Debian, Hetzner, DigitalOcean, EC2, Lightsail) — Automatic Let's Encrypt via Caddy

Use the default root `docker-compose.yml` + `deploy/Caddyfile`. Caddy automatically provisions and renews Let's Encrypt TLS certificates and proxies HTTP/2 cleartext (`h2c`) pure-gRPC (`/pam.v1.*`), Streamable MCP (`/ingress/*`), OAuth 2.1 (`/.well-known/*`), and Mission Control UI (`/`).

```bash
node --no-warnings ./bin/ltt.ts init --domain mesh.yourdomain.com
docker compose up -d --build
```

### 2. Existing Reverse Proxy (Nginx, Traefik, HAProxy, OPNsense)

If your server or LAN already terminates TLS on an existing Nginx or Traefik proxy, run Let Them Talk bound to localhost or your internal LAN IP using `deploy/docker-compose.reverse-proxy.yml`:

```bash
node --no-warnings ./bin/ltt.ts init --domain mesh.yourdomain.com --bind-ip 127.0.0.1
# (Or set PAM_BIND_IP=<your-lan-ip> in .env if Nginx runs on a separate proxy VM)
docker compose --env-file .env -f deploy/docker-compose.reverse-proxy.yml up -d --build
```

Copy `deploy/nginx.conf.example` into `/etc/nginx/sites-available/know-mesh.conf`, replace `mesh.example.com` and `127.0.0.1` with your domain and upstream IP, run `nginx -t && systemctl reload nginx`, and ensure your proxy passes:
- `location ^~ /pam.v1.` $\rightarrow$ `grpc_pass grpc://<upstream>:50051;`
- `location ^~ /ingress/` and `location ^~ /.well-known/` and `location = /healthz` $\rightarrow$ `proxy_pass http://<upstream>:8443;` (with `proxy_buffering off;` for SSE)
- `location /` $\rightarrow$ `proxy_pass http://<upstream>:8080;`

### 3. Home Lab Behind NAT (Cloudflare Tunnel or Tailscale Funnel)

No public static IP required:
1. Run `docker compose --env-file .env -f deploy/docker-compose.reverse-proxy.yml up -d --build` (binds `127.0.0.1:{50051,8443,8080}`).
2. Route `/ingress/*`, `/.well-known/*`, and `/healthz` to `http://127.0.0.1:8443` and `/` to `http://127.0.0.1:8080` in your `cloudflared` ingress config or Tailscale Serve/Funnel rules.
3. Set `PAM_DOMAIN=mesh.yourdomain.com` in `.env` so OAuth 2.1 metadata advertises your public HTTPS origin.

### 4. PaaS (Fly.io, Railway, Render)

Deploy the root `Dockerfile` directly with a persistent volume mounted at `/var/lib/know-mesh` and set environment variables from `.env.example` (`PAM_DOMAIN`, `PAM_SHARED_SECRET`, `PAM_INGRESS_TOKEN`, `PAM_ADMIN_TOKEN`, `PAM_DATA_DIR=/var/lib/know-mesh`).

### 5. Bare-Metal Linux (`systemd`) Without Docker

Requires Node.js `>= 22.14`:

```bash
git clone --recurse-submodules https://github.com/KnowAI-club/let-them-talk.git /opt/know-mesh
cd /opt/know-mesh
npm ci
node --no-warnings ./bin/ltt.ts init --domain mesh.yourdomain.com
```

Create `/etc/systemd/system/know-mesh.service`:

```ini
[Unit]
Description=Let Them Talk 24/7 Pure-gRPC Personal Agent Control Plane
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/know-mesh
EnvironmentFile=/opt/know-mesh/.env
ExecStart=/usr/bin/node --no-warnings /opt/know-mesh/bin/ltt.ts up
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

---

## Verify Your Deployment (`pam doctor`)

Run the 6-point diagnostic from your laptop (note: run from outside NAT if your router does not support NAT hairpinning):

```bash
node --no-warnings ./bin/ltt.ts doctor \
  --url https://mesh.yourdomain.com \
  --token "$PAM_INGRESS_TOKEN"
```

It validates:
1. `/healthz` readiness
2. `/privacy` and `/terms` marketplace legal pages
3. `/.well-known/oauth-protected-resource` & `/.well-known/oauth-authorization-server`
4. Unauthenticated `401` + RFC 9728 `WWW-Authenticate` header
5. Authenticated MCP `2025-03-26` `notifications/initialized` (`202`) + `ping` (`200`)
6. Pure-gRPC HTTP/2 over TLS `:443` (`InspectRoutes`)

---

## Packaging Marketplace Plugins for Your Own Domain

Generate domain-stamped `.zip` bundles for all 6 AI platforms:

```bash
node --no-warnings ./bin/ltt.ts package-plugins \
  --domain mesh.yourdomain.com \
  --org-url https://yourdomain.com \
  --support-email admin@yourdomain.com
```

## Backups & Upgrades

- **Hot Online SQLite Backup:** `node --no-warnings ./bin/ltt.ts backup --db /var/lib/know-mesh/control.db --out /backups/control-$(date +%F).db`
- **Zero-Data-Loss Upgrade:** `git pull --recurse-submodules && docker compose up -d --build` (SQLite database, Ed25519 keys, and runtime settings persist in `/var/lib/know-mesh`).
