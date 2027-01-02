#!/bin/bash
# Use the host toolchain without overwriting the linux/amd64 image binaries.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
go="$("$root/bin/find-go.sh")"
unset GOROOT
export GOTOOLCHAIN=local
out="$root/dist/kiao-executable/bin/$1"
flags="-s -w"
case "$1" in
    credentialstore|gitidentity)
        cd "$root/operation/$1"
        exec "$go" build ./...
        ;;
    worker|hybridflow-store)
        cd "$root/operation/$1"
        export CGO_ENABLED=0
        ;;
    kiao)
        cd "$root/bin/kiao-launcher"
        flags+=" -X main.version=${KIAO_INSTALL_VERSION:?} -X 'main.installedHome=${KIAO_INSTALL_HOME:?}'"
        ;;
    *) echo "Unknown Go project: $1" >&2; exit 1 ;;
esac
exec "$go" build -trimpath -ldflags "$flags" -o "$out" .
