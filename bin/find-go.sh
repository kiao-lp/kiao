#!/bin/sh
# Prints the Go executable used by Kiao's build and local-run scripts.
# Prefer the toolchain installed by bin/install-go-toolchain.sh, even when PATH
# contains an older Go. Other installations remain usable when it is absent.

# The hosted runner can have an older SDK alongside the pinned setup-go toolchain.
if [ "${GITHUB_ACTIONS:-}" = true ] && [ -n "${RUNNER_TOOL_CACHE:-}" ]; then
    case "$(command -v go || true)" in
        "$RUNNER_TOOL_CACHE"/*) command -v go; exit 0 ;;
    esac
fi

if [ -x /usr/local/go/bin/go ]; then
    echo /usr/local/go/bin/go
    exit 0
fi

if command -v go >/dev/null 2>&1; then
    command -v go
    exit 0
fi

for candidate in "$HOME/go-sdk/go/bin/go" "$HOME/sdk/go/bin/go"; do
    if [ -x "$candidate" ]; then
        echo "$candidate"
        exit 0
    fi
done

echo "ERROR: Go toolchain not found. Run bin/install-go-toolchain.sh to install Go 1.27.5+." >&2
exit 1
