#!/usr/bin/env bash
# Reuse the host Codex binary from native-tools.sh inside the local protocol fixtures.
set -euo pipefail
work=$1
binary=$(find "$work/cli/node_modules" -type f -path '*/bin/codex' -print -quit)
test -x "$binary"
node -e 'const {fixtureImages} = require("./bin/architecture/coverage/prerequisites.cjs")
    console.log(fixtureImages("operation/worker").join("\n"))' > "$work/images"
while read -r image; do docker pull "$image"; done < "$work/images"
docker pull node:24-bookworm
sh operation/worker/internal/hybridflow-runner/http/testdata/broker/build.sh \
    node:24-bookworm "$binary" > "$work/image"
grep -Eq '^sha256:[0-9a-f]{64}$' "$work/image"
