#!/usr/bin/env bash
# Deploys the locker (new-app) server + built admin + client APK to EC2 into
# /opt/locker, installs Node 24 if needed, seeds the two super admins, runs it
# under systemd on $PORT, and serves it at https://$DOMAIN through its own nginx
# vhost (created if missing, using the platform wildcard cert). It runs beside
# the old applocker (applock.orbit-group.online), which it leaves alone unless
# STOP_OLD_APPLOCKER=1.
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
DOMAIN="${DOMAIN:-locker.orbit-group.online}"
PORT="${PORT:-4030}"
STOP_OLD_APPLOCKER="${STOP_OLD_APPLOCKER:-0}"
SSH="ssh -o StrictHostKeyChecking=accept-new $SSH_TARGET"

echo "==> Packaging"
STAGE=$(mktemp -d)
mkdir -p "$STAGE/server"
cp -R server/src "$STAGE/server/src"
cp -R server/public "$STAGE/server/public"
# lock-app.apk is the arm64-only build compiled for applock.orbit-group.online
# (the old server). This site serves its own universal build as locker.apk, so
# don't publish the other one here.
rm -f "$STAGE/server/public/downloads/lock-app.apk"
cp server/package.json server/package-lock.json server/seed-users.mjs server/create-admin.mjs "$STAGE/server/" 2>/dev/null || true
# COPYFILE_DISABLE / --no-xattrs: keep macOS metadata (._* files, xattrs) out of the archive.
COPYFILE_DISABLE=1 tar --no-xattrs -C "$STAGE" -czf "$STAGE.tgz" .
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
# Keep .env's PORT in step with this deploy (it may predate a port change).
sudo sed -i "s/^PORT=.*/PORT=$PORT/" .env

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

# nginx vhost for $DOMAIN: create it if missing, else repoint its proxy_pass.
SITE="/etc/nginx/sites-available/$DOMAIN"
if [ ! -f "$SITE" ]; then
  sudo tee "$SITE" >/dev/null <<NGINX
# Locker (EMI device management) — deployed by deploy-locker.sh.
# Uses the platform wildcard certificate (snippets/orbit-ssl.conf).
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name $DOMAIN;
    include snippets/orbit-ssl.conf;
    client_max_body_size 200m;

    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_read_timeout 60s;
    }
}
NGINX
  sudo ln -sf "$SITE" "/etc/nginx/sites-enabled/$DOMAIN"
  echo "created nginx vhost $DOMAIN"
else
  sudo sed -i "s|proxy_pass http://127.0.0.1:[0-9]*|proxy_pass http://127.0.0.1:$PORT|g" "$SITE"
  # Ensure APK uploads (admin "push app") aren't blocked by a small body limit.
  if grep -q "client_max_body_size" "$SITE"; then
    sudo sed -i "s|client_max_body_size .*;|client_max_body_size 300m;|" "$SITE"
  else
    sudo sed -i "/server_name .*;/a\\    client_max_body_size 300m;" "$SITE"
  fi
fi
sudo nginx -t && sudo systemctl reload nginx && echo "nginx $DOMAIN -> :$PORT"

if [ "$STOP_OLD_APPLOCKER" = "1" ]; then
  sudo systemctl stop applocker 2>/dev/null || true
  sudo systemctl disable applocker 2>/dev/null || true
  echo "old applocker stopped"
fi
rm -rf "$TMP" /tmp/locker.tgz
REMOTE
} | $SSH "DOMAIN=$DOMAIN PORT=$PORT STOP_OLD_APPLOCKER=$STOP_OLD_APPLOCKER bash -s"
echo "==> Done: https://$DOMAIN/admin  ·  https://$DOMAIN/downloads"
