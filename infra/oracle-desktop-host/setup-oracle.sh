#!/usr/bin/env bash
# One-time setup of the Rearvy desktop host on an Ubuntu/Debian machine (Oracle Cloud Always Free ARM works).
# Run as root from this folder:   sudo bash setup-oracle.sh
# It installs Docker and Node, builds the desktop image, blocks desktops from reaching private networks and the
# cloud metadata address, and starts the host as a service on 127.0.0.1:8787 with a generated secret.
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Run as root: sudo bash setup-oracle.sh"; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"
INSTALL_DIR=/opt/rearvy-desktop-host
NETWORK=rearvy-desktops
SUBNET=172.30.0.0/16

echo "==> Installing Docker and Node"
if ! command -v docker >/dev/null; then curl -fsSL https://get.docker.com | sh; fi
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
apt-get install -y iptables iptables-persistent >/dev/null

echo "==> Building the desktop image (a few minutes the first time)"
docker build -t rearvy-desktop:latest "$HERE/image"

echo "==> Creating the desktop network"
docker network inspect "$NETWORK" >/dev/null 2>&1 || docker network create --subnet "$SUBNET" "$NETWORK"

echo "==> Blocking desktops from private networks and the cloud metadata address"
# DOCKER-USER runs before Docker's own rules. Desktops may reach the public internet and nothing internal.
# Desktops can not reach each other either (traffic inside the subnet is dropped).
add_rule() { iptables -C DOCKER-USER "$@" 2>/dev/null || iptables -I DOCKER-USER "$@"; }
for range in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10; do
  add_rule -s "$SUBNET" -d "$range" -j DROP
done
netfilter-persistent save >/dev/null

echo "==> Installing the host service"
mkdir -p "$INSTALL_DIR"
cp "$HERE/server.mjs" "$HERE/actions.mjs" "$INSTALL_DIR/"
if [ ! -f "$INSTALL_DIR/host.env" ]; then
  umask 077
  printf 'HOST_TOKEN=%s\nBIND=127.0.0.1\nPORT=8787\nMAX_RUNNING=6\nIDLE_MINUTES=5\n' "$(openssl rand -hex 32)" > "$INSTALL_DIR/host.env"
fi
cat > /etc/systemd/system/rearvy-desktop-host.service <<UNIT
[Unit]
Description=Rearvy desktop host
After=docker.service network-online.target
Requires=docker.service

[Service]
EnvironmentFile=$INSTALL_DIR/host.env
ExecStart=/usr/bin/env node $INSTALL_DIR/server.mjs
Restart=always
RestartSec=3
User=root

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now rearvy-desktop-host
sleep 2

TOKEN="$(grep '^HOST_TOKEN=' "$INSTALL_DIR/host.env" | cut -d= -f2)"
echo
echo "==> Host is running. Health check:"
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8787/health || true
echo
echo
echo "Your secret (put it in Rearvy as ORACLE_DESKTOP_TOKEN):"
echo "  $TOKEN"
echo
echo "Next: expose 127.0.0.1:8787 over HTTPS (see README.md, Cloudflare Tunnel) and set ORACLE_DESKTOP_URL."
