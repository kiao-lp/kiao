#!/bin/bash
# Resolve Nx from this checkout, even when an assembly calls us from another directory.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [[ "${1:-}" = conformance:check && ! " $* " =~ [[:space:]](--printConfig|--help|-h|--version)([[:space:]]|=) ]]; then
    node bin/architecture/publish.cjs
fi

# The build scripts are also entry points on a fresh checkout.
if [ ! -x node_modules/.bin/nx ] || ! node -e '
    for (const [name, version] of Object.entries(require("./package.json").devDependencies)) {
        if (require("./node_modules/" + name + "/package.json").version !== version) process.exit(1);
    }
' 2>/dev/null; then
    npm ci --include=dev --no-audit --no-fund >&2
fi

# Vite loads its own environment files for the selected assembly.
export NX_LOAD_DOT_ENV_FILES=false
# Nx otherwise forces colour in child processes even when the caller disables it.
if [ -n "${NO_COLOR:-}" ] && [ -z "${FORCE_COLOR:-}" ]; then export FORCE_COLOR=0; fi
case "${1:-}" in
    conformance*|graph|show)
        # Isolate the assembly projection and file map from ordinary builds and other checks.
        work="$(mktemp -d)"
        trap 'rm -rf "$work"' EXIT
        export NX_WORKSPACE_DATA_DIRECTORY="$work/nx"
        export KIAO_ARCH_SNAPSHOT="$work/sources.json"
        node bin/architecture/collect.cjs "$KIAO_ARCH_SNAPSHOT"
        ./node_modules/.bin/nx "$@"
        ;;
    # Individual native targets keep their own prerequisites. In particular, running
    # the security inventory does not need the architecture extractors.
    run|run-many) KIAO_NATIVE_TARGETS=1 exec ./node_modules/.bin/nx "$@" ;;
    *) exec ./node_modules/.bin/nx "$@" ;;
esac
