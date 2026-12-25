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

rm -f "$PROJECT_ROOT/dist/kiao-build-revision"
if [ -d /opt/kiao-build/npm ] && [ -d /opt/kiao-build/go-proxy ]; then
    # Profile containers have a small, non-executable /tmp and a read-only image.
    cache="$PROJECT_ROOT/dist/cache/profile-build"
    export NPM_CONFIG_OFFLINE=true NPM_CONFIG_CACHE="$cache/npm"
    export GOPROXY=file:///opt/kiao-build/go-proxy GOMODCACHE="$cache/go-mod"
    export GOCACHE="$cache/go-build" TMPDIR="$cache/tmp"
    mkdir -p "$NPM_CONFIG_CACHE" "$GOMODCACHE" "$GOCACHE" "$TMPDIR"
    cp -R /opt/kiao-build/npm/. "$NPM_CONFIG_CACHE/"
fi

# Only a complete run for this revision and catalogue may authorize delivery.
revision="$(git -C "$PROJECT_ROOT" rev-parse HEAD)"
mkdir -p "$PROJECT_ROOT/dist"
cp "$PROJECT_ROOT/agentic-resources.json" "$PROJECT_ROOT/dist/agentic-resources.json"

"$SCRIPT_DIR/nx.sh" conformance:check
"$SCRIPT_DIR/nx.sh" run kiao:shared --nxBail --outputStyle=static

if [ "$revision" != "$(git -C "$PROJECT_ROOT" rev-parse HEAD)" ] ||
   ! cmp -s "$PROJECT_ROOT/agentic-resources.json" "$PROJECT_ROOT/dist/agentic-resources.json"; then
    echo "ERROR: Git revision or resource catalogue changed during the build. Run ./bin/build-all.sh again." >&2
    exit 1
fi
echo "$revision" > "$PROJECT_ROOT/dist/kiao-build-revision"

echo "------------------------------------------------"
echo "Shared build complete. To install kiao or build the image, run the corresponding script:"
echo "  ./bin/build-kiao-image.sh          the kiao Docker image"
echo "  ./bin/install-kiao-executable.sh   the kiao executable on this machine"
echo "------------------------------------------------"
