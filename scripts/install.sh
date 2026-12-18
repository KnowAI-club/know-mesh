#!/usr/bin/env bash
set -euo pipefail

# Let Them Talk Self-Host Bootstrap Installer
# Usage:
#   ./scripts/install.sh --domain mesh.yourdomain.com [--reverse-proxy] [--bind-ip 127.0.0.1]

DOMAIN="${PAM_DOMAIN:-}"
BIND_IP="${PAM_BIND_IP:-127.0.0.1}"
REVERSE_PROXY=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2 ;;
    --bind-ip) BIND_IP="$2"; shift 2 ;;
    --reverse-proxy) REVERSE_PROXY=1; shift ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

echo "==> Checking prerequisites..."
command -v git >/dev/null 2>&1 || { echo "Error: git is required."; exit 1; }

if [ -f .gitmodules ] && [ ! -f packages/proto/package.json ]; then
  echo "==> Initializing linked child submodules..."
  git submodule update --init --recursive
fi

if [ ! -f .env ]; then
  if [ -z "$DOMAIN" ]; then
    DOMAIN="mesh.example.com"
  fi
  echo "==> Generating .env with 256-bit cryptographic secrets (chmod 600)..."
  umask 077
  if command -v node >/dev/null 2>&1; then
    node --no-warnings ./bin/ltt.ts init --domain "$DOMAIN" --bind-ip "$BIND_IP"
  else
    cat > .env <<EOF
PAM_DOMAIN=${DOMAIN}
PAM_PUBLIC_URL=
PAM_BIND_IP=${BIND_IP}
PAM_SHARED_SECRET=$(openssl rand -hex 32)
PAM_INGRESS_TOKEN=$(openssl rand -hex 32)
PAM_ADMIN_TOKEN=$(openssl rand -hex 32)
PAM_DATA_DIR=/var/lib/know-mesh
EOF
    chmod 600 .env
  fi
else
  echo "==> Existing .env detected; preserving current secrets."
fi

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  if [ "$REVERSE_PROXY" -eq 1 ]; then
    echo "==> Starting Let Them Talk behind your reverse proxy (deploy/docker-compose.reverse-proxy.yml)..."
    docker compose -f deploy/docker-compose.reverse-proxy.yml up -d --build
  else
    echo "==> Starting Let Them Talk with built-in Caddy auto-TLS (docker-compose.yml)..."
    docker compose up -d --build
  fi
  echo ""
  echo "==> Let Them Talk is running! Next steps:"
  echo "    1. Verify live endpoints: node --no-warnings ./bin/ltt.ts doctor --url https://${DOMAIN:-mesh.example.com}"
  echo "    2. Print per-agent tokens: node --no-warnings ./bin/ltt.ts tokens"
  echo "    3. Package plugin bundles: node --no-warnings ./bin/ltt.ts package-plugins --domain ${DOMAIN:-mesh.example.com}"
else
  echo "Docker Compose not detected. To run bare-metal on Node >= 22.18:"
  echo "  npm install && npm run up"
fi
