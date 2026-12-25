#!/bin/bash
# Requires Node.js 24 LTS with npm to start Dashboard.
set -e

# One stack per Playwright worker isolates concurrent specs. Ports match tests/harness.ts
# and stay below the Windows ephemeral range (49152+). Default shard: 0.
# E2E_WORKER_PORT / E2E_APP_PORT override ports; VITE_PLUGINS narrows the assembly.

SHARD="${1:-0}"

# Inherited by all descendants so run-tests.sh can reap interrupted stacks via
# /proc/<pid>/environ without touching the developer's own kiao.
export KIAO_E2E=1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(dirname "$(dirname "$SCRIPT_DIR")")"
WORKER_DIR="$REPO_ROOT/operation/worker"
DASHBOARD_DIR="$REPO_ROOT/exchange/dashboard"
DATA_TEMPLATE="$REPO_ROOT/e2e/data/files-template"

WORKER_PORT="${E2E_WORKER_PORT:-$((48310 + SHARD))}"
APP_PORT="${E2E_APP_PORT:-$((48332 + SHARD))}"
AGENTIC_PORT="${E2E_AGENTIC_PORT:-$((WORKER_PORT + 50))}"
LOG_TAG="${E2E_LOG_TAG:-shard-$SHARD}"

# Refuse an occupied worker port: Playwright probes only Dashboard and could otherwise
# run against another store even after this worker fails to bind.
listening() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

if listening "$WORKER_PORT"; then
  echo "[E2E $LOG_TAG] port $WORKER_PORT is taken — refusing to run against a store that is not this stack's." >&2
  echo "[E2E $LOG_TAG]   A kiao container publishing it, or a stack an interrupted run left behind." >&2
  echo "[E2E $LOG_TAG]   Free that port, or give this stack another with E2E_WORKER_PORT." >&2
  exit 1
fi

if listening "$AGENTIC_PORT"; then
  echo "[E2E $LOG_TAG] resource port $AGENTIC_PORT is taken; set E2E_AGENTIC_PORT to a free port." >&2
  exit 1
fi

KIAO_APM_BINARY="$(python3 "$REPO_ROOT/bin/apm-runtime.py")"
export KIAO_APM_BINARY
TEMP_DCMS_ROOT="$(mktemp -d "/tmp/kiao-e2e-$LOG_TAG-XXXXXX")"
export KIAO_WORKER_STATE_PATH="$TEMP_DCMS_ROOT-state"
credential_fixture="$(mktemp -d "/tmp/kiao-e2e-credentials-$LOG_TAG-XXXXXX")"
export KIAO_CREDENTIALS_PATH="$credential_fixture/store"
unset KIAO_WORKER_CREDENTIALS_PATH
export KIAO_WORKER_GIT_SSH_DIRECTORY="$credential_fixture/ssh"
export CLAUDE_CONFIG_DIR="$credential_fixture/claude" CODEX_HOME="$credential_fixture/codex"
export XDG_CONFIG_HOME="$credential_fixture/config"
export VIBE_HOME="$credential_fixture/vibe"
unset CODEX_API_KEY CLAUDE_CODE_OAUTH_TOKEN MISTRAL_API_KEY
mkdir -p "$REPO_ROOT/log"
cp -r "$DATA_TEMPLATE/." "$TEMP_DCMS_ROOT/"
if [ "${KIAO_TEST_CONTAINER_EXEC:-}" = 1 ]; then
  # The container UID needs to read and traverse the root when the profile grants it.
  chmod 0755 "$TEMP_DCMS_ROOT"
  cp "$REPO_ROOT/e2e/data/container-profiles.json" "$TEMP_DCMS_ROOT/.kiao-config/"
  if [ -n "${KIAO_TEST_CODEX_IMAGE:-}" ]; then
    node - "$TEMP_DCMS_ROOT/.kiao-config/container-profiles.json" <<'JS'
const fs = require('node:fs');
const file = process.argv[2];
const document = JSON.parse(fs.readFileSync(file));
document.profiles.push({
  id: 'codex-review', image: process.env.KIAO_TEST_CODEX_IMAGE,
  channels: [{ transport: 'codex-responses', destination: 'https://api.openai.com',
    resource: '/v1/responses', operation: 'POST', credential: 'CODEX_RESPONSES_KEY' }],
});
fs.writeFileSync(file, JSON.stringify(document));
JS
  fi
fi
echo "[E2E $LOG_TAG] Created temporary DCMS root at $TEMP_DCMS_ROOT"

# VITE_PLUGIN_PATHS also controls assembly and spec selection. Overlay each project
# fixture and add its id to the template's pinned plugin list so the store loads it.
IFS=',' read -ra PLUGIN_PATHS <<< "${VITE_PLUGIN_PATHS:-}"
for path in "${PLUGIN_PATHS[@]}"; do
  path="$(echo "$path" | xargs)"
  [ -n "$path" ] || continue
  dir="$(cd "$DASHBOARD_DIR" && cd "$path" && pwd)"
  if [ -d "$dir/e2e/files" ]; then cp -r "$dir/e2e/files/." "$TEMP_DCMS_ROOT/"; fi
  node -e '
    const { readFileSync, writeFileSync } = require("node:fs");
    const [config, manifest] = process.argv.slice(1);
    const id = JSON.parse(readFileSync(manifest, "utf-8")).kiaoPlugin.id;
    const store = JSON.parse(readFileSync(config, "utf-8"));
    if (!store.plugins.includes(id)) store.plugins.push(id);
    writeFileSync(config, JSON.stringify(store, null, 2) + "\n");
  ' "$TEMP_DCMS_ROOT/.kiao-config/dashboard.json" "$dir/package.json"
  echo "[E2E $LOG_TAG] Dropped in $(basename "$dir")"
done
mv "$TEMP_DCMS_ROOT/.kiao-config" "$KIAO_WORKER_STATE_PATH"
chmod 0700 "$KIAO_WORKER_STATE_PATH"

# go run and npm fork the port holders. Kill descendants first to avoid stale services
# serving a deleted store when Playwright reuses an existing server.
kill_tree() {
  local pid="$1"
  [ -n "$pid" ] || return 0
  local child
  for child in $(pgrep -P "$pid" 2>/dev/null); do kill_tree "$child"; done
  kill "$pid" 2>/dev/null || true
}

# TERM and EXIT can both invoke cleanup; keep it idempotent.
CLEANED=0
vite_cache_dir=''
STORE_PID=''
cleanup() {
  [ "$CLEANED" = "1" ] && return 0
  CLEANED=1

  echo "[E2E $LOG_TAG] Stopping services..."
  kill_tree "$WORKER_PID"
  kill_tree "$CMS_PID"
  kill_tree "$STORE_PID"
  kill_tree "$AGENTIC_PID"
  if [ -n "$STORE_PID" ]; then wait "$STORE_PID" || true; fi
  if [ -n "$vite_cache_dir" ]; then rm -rf "$vite_cache_dir"; fi

  if [ -d "$KIAO_WORKER_STATE_PATH/agentic-packages" ]; then
    find "$KIAO_WORKER_STATE_PATH/agentic-packages" -type d -exec chmod u+w {} +
  fi
  if [ -d "$TEMP_DCMS_ROOT" ]; then rm -rf "$TEMP_DCMS_ROOT"; fi
  rm -rf "$credential_fixture" "$KIAO_WORKER_STATE_PATH"
  echo "[E2E $LOG_TAG] Cleanup complete."
}
trap cleanup EXIT INT TERM

echo "[E2E $LOG_TAG] Starting Worker on $WORKER_PORT..."
GO="$("$REPO_ROOT/bin/find-go.sh")"
# Let this Go locate its SDK instead of inheriting another installation's root.
unset GOROOT
cd "$WORKER_DIR"
export KIAO_WORKER_AUTH_MODE=debug
export KIAO_WORKER_DASHBOARD_MCP_PATH="$REPO_ROOT/reference/kiao-mcp"
export KIAO_WORKER_DCMS_ROOT="$TEMP_DCMS_ROOT"
export KIAO_WORKER_MIGRATIONS_ENABLED=false
export SERVER_PORT="$WORKER_PORT"
export GOTOOLCHAIN=local
export KIAO_AGENTIC_RESOURCE_MANAGER_URL="http://localhost:$AGENTIC_PORT"
export KIAO_AGENTIC_RESOURCE_MANAGER_AUTH_MODE=debug
export KIAO_AGENTIC_RESOURCE_MANAGER_PORT="$AGENTIC_PORT"
resource_root="$TEMP_DCMS_ROOT/agentic-resource-management"
export KIAO_AGENTIC_RESOURCES_PATH="$resource_root/agents"
export KIAO_AGENTIC_DEPENDENCIES_PATH="$resource_root/dependencies"
export KIAO_AGENTIC_RESOURCE_MANAGER_CACHE="$KIAO_WORKER_STATE_PATH/agentic-cache"
export KIAO_AGENTIC_RESOURCE_MANAGER_SERVICE_TOKEN=""
unset KIAO_AGENTIC_SNAPSHOT
export KIAO_AGENTIC_RESOURCES_ROOT="$resource_root"
mkdir -p "$resource_root"
cp -r "$REPO_ROOT/e2e/data/agentic-dependencies" "$KIAO_AGENTIC_DEPENDENCIES_PATH"
cp -r "$WORKER_DIR/internal/core/httpbroker/testdata/"managed-{jira,asana} "$KIAO_AGENTIC_DEPENDENCIES_PATH/"
for fixture in "$KIAO_AGENTIC_DEPENDENCIES_PATH"/*/; do
  git -C "$fixture" init -q -b main
  git -C "$fixture" add --all
  git -C "$fixture" -c user.name=Test -c user.email=test@localhost commit -qm 'add dependency fixture'
done
run_service() {
  if [ -n "${E2E_COVERAGE_DIR:-}" ]; then
    export GOCOVERDIR="$E2E_COVERAGE_DIR/go"
    exec "$E2E_COVERAGE_DIR/$1"
  fi
  exec "$GO" run .
}
if [ -n "${E2E_COVERAGE_DIR:-}" ] && [ -f "$E2E_COVERAGE_DIR/store.url" ]; then
  if [ "$LOG_TAG" = minimal ]; then
    unset KIAO_WORKER_HYBRIDFLOW_URL KIAO_WORKER_HYBRIDFLOW_TOKEN
  else
    # The coverage launcher owns one private database and one full assembly.
    port="${E2E_HYBRIDFLOW_URL##*:}"
    if listening "$port"; then
      echo "[E2E $LOG_TAG] board store port $port is taken, refusing to reuse it." >&2
      exit 1
    fi
    (
      export KIAO_HYBRIDFLOW_STORE_PORT="$port"
      export KIAO_HYBRIDFLOW_STORE_DATABASE_URL="$(cat "$E2E_COVERAGE_DIR/store.url")"
      export KIAO_HYBRIDFLOW_STORE_SERVICE_TOKEN="$E2E_HYBRIDFLOW_TOKEN"
      # Accept the temporary service token only. No local or remote user realm.
      export KIAO_HYBRIDFLOW_STORE_AUTH_MODE=prod
      export KIAO_KEYCLOAK_ISSUER_URI=http://127.0.0.1:1 KIAO_KEYCLOAK_JWK_SET_URI=http://127.0.0.1:1
      export KIAO_HYBRIDFLOW_STORE_WATCH_TIMEOUT_SECONDS=2
      run_service hybridflow-store
    ) > "$REPO_ROOT/log/store-$LOG_TAG.log" 2>&1 &
    STORE_PID=$!
    for _ in $(seq 60); do
      if ! kill -0 "$STORE_PID" 2>/dev/null; then break; fi
      if listening "$port"; then break; fi
      sleep 0.5
    done
    if ! kill -0 "$STORE_PID" 2>/dev/null || ! listening "$port"; then
      echo "[E2E $LOG_TAG] board store failed to start, see log/store-$LOG_TAG.log" >&2
      exit 1
    fi
  fi
fi
( cd "$REPO_ROOT/operation/agentic-resource-manager" && run_service agentic-resource-manager ) > "$REPO_ROOT/log/agentic-$LOG_TAG.log" 2>&1 &
AGENTIC_PID=$!
run_service worker > "$REPO_ROOT/log/worker-$LOG_TAG.log" 2>&1 &
WORKER_PID=$!

# go run compiles before binding; watch for early exit while waiting for its port.
for _ in $(seq 120); do
  if ! kill -0 "$WORKER_PID" 2>/dev/null; then
    echo "[E2E $LOG_TAG] worker exited before it was listening — see log/worker-$LOG_TAG.log:" >&2
    tail -3 "$REPO_ROOT/log/worker-$LOG_TAG.log" >&2
    exit 1
  fi
  if ! kill -0 "$AGENTIC_PID" 2>/dev/null; then
    echo "[E2E $LOG_TAG] resource manager exited; see log/agentic-$LOG_TAG.log" >&2
    tail -3 "$REPO_ROOT/log/agentic-$LOG_TAG.log" >&2
    exit 1
  fi
  listening "$WORKER_PORT" && listening "$AGENTIC_PORT" && break
  sleep 0.5
done

# Start Dashboard last: Playwright uses it as the stack readiness signal.
echo "[E2E $LOG_TAG] Starting Dashboard on $APP_PORT..."
cd "$DASHBOARD_DIR"
export VITE_NO_SECURITY=true
export VITE_BACKEND_URL="http://localhost:$WORKER_PORT"
# Isolate process locks and the dependencies optimized for this stack's plugin projects.
vite_cache_dir="$(mktemp -d "$DASHBOARD_DIR/node_modules/.vite-e2e-$APP_PORT-XXXXXX")"
export KIAO_VITE_CACHE_DIR="$vite_cache_dir"
if [ "${E2E_BUILT:-0}" = "1" ]; then
  # Exercise the delivered import map and lazy modules after `npm run build` (sequentially).
  npm run serve -- --port "$APP_PORT" > "$REPO_ROOT/log/dashboard-$LOG_TAG.log" 2>&1 &
else
  config=()
  if [ -n "${E2E_COVERAGE_DIR:-}" ]; then config=(--config "$E2E_COVERAGE_DIR/browser.config.mjs"); fi
  npm start -- --port "$APP_PORT" "${config[@]}" > "$REPO_ROOT/log/dashboard-$LOG_TAG.log" 2>&1 &
fi
CMS_PID=$!

echo "[E2E $LOG_TAG] Environment running..."
wait
