#!/usr/bin/env bash
# Publish the multiplayer server: bundle multiplayer/server.ts into one file, copy it with its compose file and
# settings to the host, and (re)start it there. Whoever is connected is dropped for a second and comes back by itself.
#
#   bash scripts/publish_multiplayer.sh             build and publish
#   bash scripts/publish_multiplayer.sh --no-build  publish the last build
#
# Settings: ~/.config/voxelpest/multiplayer.env (from multiplayer/multiplayer.env.example). Needs Bun here, ssh and
# rsync, and Docker with the compose plugin on the host.
set -euo pipefail
cd "$(dirname "$0")/.."

BUILD=1
for a in "$@"; do
    case "$a" in
        --no-build) BUILD=0 ;;
        *) echo "unknown option $a"; exit 2 ;;
    esac
done

CONF=${VOXELPEST_MULTIPLAYER_ENV:-${XDG_CONFIG_HOME:-$HOME/.config}/voxelpest/multiplayer.env}
[ -f "$CONF" ] || [ -n "${VOXELPEST_MULTIPLAYER_ENV:-}" ] || CONF=multiplayer/multiplayer.env   # or next to the example (not in git)
[ -f "$CONF" ] || { echo "No settings yet: copy multiplayer/multiplayer.env.example to ~/.config/voxelpest/multiplayer.env (or multiplayer/multiplayer.env) and fill it in."; exit 1; }
set -a; . "$CONF"; set +a
: "${MP_HOST:?set MP_HOST in $CONF}"
DIR=${MP_DIR:-/srv/voxelpest-multiplayer}
HOST=$MP_HOST
step() { printf '\n== %s\n' "$*"; }

if [ "$BUILD" = 1 ]; then
    step "multiplayer server"
    (cd multiplayer && bun install --frozen-lockfile --silent && bun test && bun run build)
fi
[ -f build/multiplayer/server.js ] || { echo "no build/multiplayer/server.js yet: run without --no-build"; exit 1; }

step "uploading to $HOST:$DIR"
ssh "$HOST" "mkdir -p '$DIR/certs'"
rsync -a multiplayer/docker-compose.yml build/multiplayer/server.js "$HOST:$DIR/"
ENVF=$(mktemp)
trap 'rm -f "$ENVF"' EXIT
for k in ALLOWED_ORIGINS MP_PORT MP_BIND TRUST_PROXY TLS_CERT TLS_KEY MAX_CLIENTS MAX_PER_IP BUN_VERSION; do
    if [ -n "${!k:-}" ]; then printf "%s='%s'\n" "$k" "${!k}" >> "$ENVF"; fi
done
rsync "$ENVF" "$HOST:$DIR/.env"

if [ "${RUN_COMPOSE:-true}" = true ]; then
    step "docker compose up"
    # the file is mounted, not built in: the container starts again to read the new one
    ssh "$HOST" "cd '$DIR' && docker compose pull --quiet && docker compose up -d --force-recreate"
    sleep 2
    ssh "$HOST" "curl -fsS http://127.0.0.1:${MP_PORT:-8787}/status || docker logs --tail 20 voxelpest-multiplayer" || true
    echo
fi
step "done: the viewer connects to it once its build has MULTIPLAYER_URL (web.env), e.g. wss://your.subdomain"
