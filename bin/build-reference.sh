#!/bin/bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ ! -f "$SCRIPT_DIR/../reference/kiao-mcp/package.json" ]; then
    echo "ERROR: kiao-mcp source is missing. Run ./bin/build-all.sh to restore it or use the published KIAO checkout." >&2
    exit 1
fi

exec "$SCRIPT_DIR/nx.sh" run kiao-mcp:build --outputStyle=static
