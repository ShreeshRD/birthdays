#!/usr/bin/env bash
# Start the birthday sync server on the LAN (http://<laptop-ip>:8787).
# Usage: scripts/start.sh [--foreground]
set -euo pipefail
cd "$(dirname "$0")/.."

exec python3 server/server.py "$@"
