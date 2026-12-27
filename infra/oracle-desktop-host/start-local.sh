#!/usr/bin/env bash
# Runs the desktop host on this PC against local Docker (for development). Reads HOST_TOKEN from website/.env.local.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
TOKEN="$(grep '^ORACLE_DESKTOP_TOKEN=' "$HERE/../../website/.env.local" | cut -d= -f2)"
docker image inspect rearvy-desktop:latest >/dev/null 2>&1 || docker build -t rearvy-desktop:latest "$HERE/image"
docker network inspect rearvy-desktops >/dev/null 2>&1 || docker network create rearvy-desktops
HOST_TOKEN="$TOKEN" exec node "$HERE/server.mjs"
