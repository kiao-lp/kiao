# The profile executor strips image environment variables. Keep executables at standard paths.
FROM golang:1.27.5-bookworm@sha256:98a349c745bacbe5a9d82c4bdf1547eae9ce476a7e40a950b9b3fde86dc958f4 AS go
FROM node:24-bookworm@sha256:9a870218441ce75f25e49dff2ab2a8eefd47004b77da810b4b51986adf4cffcc AS tools
COPY --from=go /usr/local/go /usr/local/go

FROM tools AS dependencies
WORKDIR /manifests
COPY . .
RUN set -eu; \
    for project in . reference/kiao-style reference/kiao-worker reference/kiao-mcp exchange/dashboard; do \
        (cd -P "$project" && npm install --no-save --ignore-scripts --no-audit --no-fund --logs-max=0 --cache /cache/npm); \
    done
RUN set -eu; \
    export GOTOOLCHAIN=local GOMODCACHE=/cache/go; \
    for module in operation/worker operation/hybridflow-store operation/agentic-resource-manager; do \
        (cd "$module" && /usr/local/go/bin/go mod download); \
    done

FROM tools
COPY --from=dependencies /cache/npm/_cacache /opt/kiao-build/npm/_cacache
COPY --from=dependencies /cache/go/cache/download /opt/kiao-build/go-proxy
