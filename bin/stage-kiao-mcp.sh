#!/bin/bash
set -e

# Stage freshly built servers and runtime dependencies; targets need Node, not npm.
# Usage: bin/stage-kiao-mcp.sh <destination>

DEST="$1"
if [ -z "$DEST" ]; then
    echo "usage: $(basename "$0") <destination>" >&2
    exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
SRC="$PROJECT_ROOT/reference/kiao-mcp"

# The standalone hybridflow bundle imports the shared template engine at build time.
if [ ! -f "$PROJECT_ROOT/reference/kiao-worker/dist/template-lang.js" ]; then
    echo "Building kiao-worker for the MCP bundle..."
    (cd "$PROJECT_ROOT/reference/kiao-worker" && npm install --no-audit --no-fund && npm run build)
fi

if [ "${2:-}" = --from-build ]; then
    # Nx has already installed and compiled the pinned checkout.
    (cd "$SRC" && npm test)
else
    echo "Building kiao-mcp from source..."
    (cd "$SRC" && npm install --no-save --no-audit --no-fund && npm test && npm run build)
fi

if [ ! -d "$SRC/dist" ]; then
    echo "kiao-mcp build produced no $SRC/dist" >&2
    exit 1
fi

echo "Bundling kiao-mcp into $DEST..."
rm -rf "$DEST"
mkdir -p "$DEST"
cp -a "$SRC/dist" "$DEST/dist"
cp "$SRC/package.json" "$SRC/package-lock.json" "$DEST/"
node "$SCRIPT_DIR/stage-license.mjs" "$DEST/LICENSE"
# Consumers bundle shared.js themselves; it is not a server entrypoint.
rm -f "$DEST/dist/shared.js" "$DEST/dist/shared.d.ts"

# file: dependencies must stay dev-only; the smoke test catches unvendored runtime imports.
(cd "$DEST" && npm ci --omit=dev --omit=peer --no-audit --no-fund)

# Cover both the toolbox servers and the per-turn Dashboard tool in hybridflow-runner/config/mcp.go.
for entry in index.js hybridflow-entry.js dashboard-entry.js; do
    if [ ! -f "$DEST/dist/$entry" ]; then
        echo "kiao-mcp bundle is missing dist/$entry" >&2
        exit 1
    fi
    # Servers require a per-turn token. The stderr banner proves imports resolved; EOF stops them.
    if ! (cd "$DEST" && KIAO_MCP_ACCESS_TOKEN=smoke-test WORKER_URL=http://127.0.0.1:1 \
            node "dist/$entry" </dev/null 2>&1 | grep -q 'connected'); then
        echo "kiao-mcp bundle: dist/$entry does not start; the staged dependencies are incomplete" >&2
        exit 1
    fi
done

echo "kiao-mcp staged: $(du -sh "$DEST" | cut -f1)"
