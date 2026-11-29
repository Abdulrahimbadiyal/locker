#!/usr/bin/env bash
# Deploys the locker (new-app) server + built admin + client APK to EC2 into
# /opt/locker, installs Node 24 if needed, seeds the two super admins, runs it
# under systemd, points the applock.orbit-group.online nginx vhost at it, and
# stops the old applocker service.
#   SSH_TARGET=ubuntu@3.25.107.155 ./deploy-locker.sh
# First install only (no /opt/locker/server/.env yet): also set ADMIN_PASSWORD,
# the super-admin password written to the server's .env. It is sent over the
# SSH session's stdin, never on a command line, and is not kept in this repo.
#   SSH_TARGET=... ADMIN_PASSWORD='...' ./deploy-locker.sh
# To also create an extra super admin on any deploy, set NEW_ADMIN_USER and
# NEW_ADMIN_PASS (sent over the SSH session's stdin, not kept in this repo):
#   SSH_TARGET=... NEW_ADMIN_USER=admin NEW_ADMIN_PASS='...' ./deploy-locker.sh
set -euo pipefail
cd "$(dirname "$0")"

: "${SSH_TARGET:?set SSH_TARGET=user@host}"
DOMAIN="${DOMAIN:-applock.orbit-group.online}"
PORT="${PORT:-4010}"
SSH="ssh -o StrictHostKeyChecking=accept-new $SSH_TARGET"

echo "==> Packaging"
STAGE=$(mktemp -d)
mkdir -p "$STAGE/server"
cp -R server/src "$STAGE/server/src"
cp -R server/public "$STAGE/server/public"
cp server/package.json server/package-lock.json server/seed-users.mjs server/create-admin.mjs "$STAGE/server/" 2>/dev/null || true
tar -C "$STAGE" -czf "$STAGE.tgz" .
scp "$STAGE.tgz" "$SSH_TARGET:/tmp/locker.tgz"
rm -rf "$STAGE" "$STAGE.tgz"

echo "==> Installing on $SSH_TARGET (domain=$DOMAIN port=$PORT)"
{ printf 'ADMIN_PASSWORD=%q\nNEW_ADMIN_USER=%q\nNEW_ADMIN_PASS=%q\n' "${ADMIN_PASSWORD:-}" "${NEW_ADMIN_USER:-}" "${NEW_ADMIN_PASS:-}"; cat <<'REMOTE'
set -euo pipefail

# Node 24+ (node:sqlite). Install from NodeSource if the current major < 24.
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
if [ "$NODE_MAJOR" -lt 24 ]; then
  echo "Installing Node 24 (current: $NODE_MAJOR)"
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
fi
node -v

sudo mkdir -p /opt/locker/server/data
id locker >/dev/null 2>&1 || sudo useradd --system --home /opt/locker --shell /usr/sbin/nologin locker
TMP=$(mktemp -d); tar -C "$TMP" -xzf /tmp/locker.tgz
# Keep data/ and .env; replace code + built assets.
sudo rsync -a --delete --exclude data --exclude .env "$TMP/server/" /opt/locker/server/

cd /opt/locker/server
sudo npm install --omit=dev --no-audit --no-fund

if [ ! -f .env ]; then
  if [ -z "$ADMIN_PASSWORD" ]; then
    echo "First install: run again with ADMIN_PASSWORD='...' set (super-admin password)." >&2
    exit 1
  fi
  SECRET=$(openssl rand -hex 32)
  sudo install -m 600 /dev/null .env
  sudo tee .env >/dev/null <<ENV
PORT=$PORT
DB_PATH=/opt/locker/server/data/locker.sqlite
JWT_SECRET=$SECRET
SUPER_ADMIN_EMAIL=shaik.ali
SUPER_ADMIN_PASSWORD=$ADMIN_PASSWORD
TERMS_VERSION=2026-11-28
ENV
  sudo chmod 600 .env
fi

# Seed both super admins (idempotent).
sudo bash -c 'set -a; . /opt/locker/server/.env; set +a; node /opt/locker/server/seed-users.mjs'

# Optionally create one more super admin (username and password passed at deploy
# time, never stored in the repo).
if [ -n "$NEW_ADMIN_USER" ] && [ -n "$NEW_ADMIN_PASS" ]; then
  sudo NEW_ADMIN_USER="$NEW_ADMIN_USER" NEW_ADMIN_PASS="$NEW_ADMIN_PASS" \
    bash -c 'set -a; . /opt/locker/server/.env; set +a; node /opt/locker/server/create-admin.mjs'
fi

sudo chown -R locker:locker /opt/locker

# systemd service
sudo tee /etc/systemd/system/locker.service >/dev/null <<UNIT
[Unit]
Description=Locker server (EMI device management)
After=network.target

[Service]
Type=simple
User=locker
WorkingDirectory=/opt/locker/server
EnvironmentFile=/opt/locker/server/.env
ExecStart=/usr/bin/node src/index.js
Restart=always
RestartSec=3
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable --now locker
sudo systemctl restart locker
sleep 2
curl -fsS "http://127.0.0.1:$PORT/api/health" && echo " <- locker up"

# Point the existing applock vhost at the new server, then stop the old one.
SITE=$(ls /etc/nginx/sites-enabled/ | grep -i "$DOMAIN" | head -1 || true)
if [ -n "$SITE" ]; then
  sudo sed -i "s|proxy_pass http://127.0.0.1:[0-9]*|proxy_pass http://127.0.0.1:$PORT|g" "/etc/nginx/sites-enabled/$SITE"
  sudo nginx -t && sudo systemctl reload nginx && echo "nginx -> :$PORT"
fi
sudo systemctl stop applocker 2>/dev/null || true
sudo systemctl disable applocker 2>/dev/null || true
echo "old applocker stopped"
rm -rf "$TMP" /tmp/locker.tgz
REMOTE
} | $SSH "DOMAIN=$DOMAIN PORT=$PORT bash -s"
echo "==> Done: https://$DOMAIN/admin  ·  https://$DOMAIN/downloads"
