#!/bin/bash
# Usage: bin/build-profile-image.sh [image-tag]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR/.."

if [ "$(readlink reference/kiao-mcp || true)" = ../agentic-resources/mcp-kiao ]; then
    python3 "$SCRIPT_DIR/stage-agentic-repositories.py" restore --name mcp-kiao "$PWD"
fi

# Send only dependency manifests to Docker, with the paths needed by local dependencies.
files=(bin/docker/build-profile/Dockerfile)
mcp_source=reference/kiao-mcp
if [ -L "$mcp_source" ]; then
    files+=("$mcp_source")
    mcp_source="$(realpath --relative-to="$PWD" "$mcp_source")"
    case "$mcp_source" in
        ..|../*) echo 'The kiao-mcp checkout must be inside the project.' >&2; exit 1 ;;
    esac
fi
for project in reference/{kiao-style,kiao-worker} "$mcp_source" exchange/dashboard; do
    files+=("$project/package.json" "$project/package-lock.json")
done
for module in operation/{worker,hybridflow-store,agentic-resource-manager,credentialstore,gitidentity}; do
    files+=("$module/go.mod")
    if [ -f "$module/go.sum" ]; then
        files+=("$module/go.sum")
    fi
done

image="${1:-kiao-build-profile:local}"
tar -cf - "${files[@]}" | docker build --platform linux/amd64 \
    --file bin/docker/build-profile/Dockerfile --tag "$image" -
docker image inspect --format '{{.Id}}' "$image"
