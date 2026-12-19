#!/bin/bash
# Shared prerequisites for build-kiao-image.sh and install-kiao-executable.sh.
# Requires Node.js 24 LTS with npm for the reference libraries and Dashboard dependencies.
# Run first; the end scripts check these outputs with require-build-all.sh.
# Dashboard bundles stay target-specific because VITE_* values are baked in.
# The image uses linux/amd64 binaries; the executable installer builds native ones.
set -e

trap 'echo "ERROR: Shared build failed. Installation did not start. The kiao executable was not updated." >&2' ERR

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

if [ -d /opt/kiao-build/npm ] && [ -d /opt/kiao-build/go-proxy ]; then
    # Profile containers have a small, non-executable /tmp and a read-only image.
    cache="$PROJECT_ROOT/dist/cache/profile-build"
    export NPM_CONFIG_OFFLINE=true NPM_CONFIG_CACHE="$cache/npm"
    export GOPROXY=file:///opt/kiao-build/go-proxy GOMODCACHE="$cache/go-mod"
    export GOCACHE="$cache/go-build" TMPDIR="$cache/tmp"
    mkdir -p "$NPM_CONFIG_CACHE" "$GOMODCACHE" "$GOCACHE" "$TMPDIR"
    cp -R /opt/kiao-build/npm/. "$NPM_CONFIG_CACHE/"
fi

rm -f "$PROJECT_ROOT/dist/kiao-build-revision"
if [ "$(readlink "$PROJECT_ROOT/reference/kiao-mcp" || true)" = ../agentic-resources/mcp-kiao ]; then
    python3 "$SCRIPT_DIR/stage-agentic-repositories.py" restore --name mcp-kiao "$PROJECT_ROOT"
fi

# Build reference libraries before their consumers.
"$SCRIPT_DIR/build-reference.sh"

# The image consumes operation/worker/worker, cross-compiled for linux/amd64.
echo "Building Worker (Go, linux/amd64)..."
if [ -d "$PROJECT_ROOT/operation/worker" ]; then
    "$PROJECT_ROOT/operation/worker/build.sh"
    echo "Worker built."
else
    echo "Warning: worker not found."
fi

# Build hybridflow-store for linux/amd64 alongside the worker that calls it.
echo "Building hybridflow-store (Go, linux/amd64)..."
if [ -d "$PROJECT_ROOT/operation/hybridflow-store" ]; then
    "$PROJECT_ROOT/operation/hybridflow-store/build.sh"
    echo "hybridflow-store built."
else
    echo "Warning: hybridflow-store not found."
fi

"$PROJECT_ROOT/operation/agentic-resource-manager/build.sh"

# Stage a self-contained bundle (dependencies included) so the image needs no npm.
echo "Staging kiao-mcp..."
bash "$SCRIPT_DIR/stage-kiao-mcp.sh" "$PROJECT_ROOT/dist/kiao-mcp"

# Share dependencies only; each end script bundles its own VITE_* configuration.
DASHBOARD_DIR="$PROJECT_ROOT/exchange/dashboard"
if [ -d "$DASHBOARD_DIR" ]; then
    echo "Installing Dashboard dependencies in $DASHBOARD_DIR..."
    pushd "$DASHBOARD_DIR" > /dev/null
    npm install --no-save --no-audit --no-fund
    popd > /dev/null
    echo "Dashboard dependencies installed."
else
    echo "Warning: Dashboard directory not found."
fi

cp "$PROJECT_ROOT/agentic-resources.json" "$PROJECT_ROOT/dist/agentic-resources.json"
git -C "$PROJECT_ROOT" rev-parse HEAD > "$PROJECT_ROOT/dist/kiao-build-revision"

echo "------------------------------------------------"
echo "Shared build complete. To install kiao or build the image, run the corresponding script:"
echo "  ./bin/build-kiao-image.sh          the kiao Docker image"
echo "  ./bin/install-kiao-executable.sh   the kiao executable on this machine"
echo "------------------------------------------------"
