#!/bin/bash
# Checks that bin/build-all.sh has produced the shared artefacts named on the command line, and
# stops with one pointer back to it when it has not.
#
# The two kiao end scripts no longer build anything they have in common (see the header of
# bin/build-all.sh); they assume it. This is what turns that assumption into a sentence an operator
# can act on, instead of a Vite error about an unresolved `file:` import or a `cp` on a path that
# is not there.
#
# The shared stage stamps its Git revision and catalogue. Rebuild after changing either.
#
# Usage: bin/require-build-all.sh <artefact>...
#   reference         the reference libraries (reference/)
#   dashboard-deps     the Dashboard dependency tree
#   worker            the linux/amd64 worker binary
#   hybridflow-store  the linux/amd64 hybridflow-store binary
#   agentic-resource-manager  the linux/amd64 agentic-resource-manager binary
#   kiao-mcp          the staged, self-contained kiao-mcp bundle
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

missing=""

# $1 the path that proves the artefact is there, $2 what to call it
want() {
    if [ ! -e "$PROJECT_ROOT/$1" ]; then
        missing="$missing  $2 (expected at $1)
"
    fi
}

for artefact in "$@"; do
    case "$artefact" in
        reference)
            want "reference/kiao-style/dist/index.js" "kiao-style"
            want "reference/kiao-worker/dist/index.js" "kiao-worker"
            want "reference/kiao-mcp/dist/shared.js" "kiao-mcp reference library"
            ;;
        dashboard-deps) want "exchange/dashboard/node_modules" "the Dashboard dependency tree" ;;
        worker)        want "operation/worker/worker" "the worker binary (linux/amd64)" ;;
        hybridflow-store) want "operation/hybridflow-store/hybridflow-store" "the hybridflow-store binary (linux/amd64)" ;;
        agentic-resource-manager) want "operation/agentic-resource-manager/agentic-resource-manager" "the agentic-resource-manager binary" ;;
        kiao-mcp)      want "dist/kiao-mcp/dist/index.js" "the staged kiao-mcp bundle" ;;
        *) echo "require-build-all.sh: unknown artefact '$artefact'" >&2; exit 1 ;;
    esac
done

if [ -n "$missing" ]; then
    echo "ERROR: this build needs what ./bin/build-all.sh produces, and these are not there:" >&2
    printf '%s' "$missing" >&2
    echo "" >&2
    echo "       Run ./bin/build-all.sh first. It builds everything the kiao end scripts share," >&2
    echo "       once, so that running two of them in a row does not build it twice." >&2
    exit 1
fi

if ! revision="$(git -C "$PROJECT_ROOT" rev-parse --verify HEAD)" ||
   [ "$revision" != "$(cat "$PROJECT_ROOT/dist/kiao-build-revision" 2>/dev/null)" ] ||
   ! cmp -s "$PROJECT_ROOT/agentic-resources.json" "$PROJECT_ROOT/dist/agentic-resources.json"; then
    echo "ERROR: run ./bin/build-all.sh for the current Git revision and agentic catalogue." >&2
    exit 1
fi
