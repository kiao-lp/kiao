# The profile executor strips image environment variables. Keep executables at standard paths.
FROM golang:1.27.4-bookworm@sha256:ce59b41415e2524ae99926fe1f37ce48ba8c194dcbd2a56a65436cdcefa2bd34 AS go
FROM node:24-bookworm@sha256:9a870218441ce75f25e49dff2ab2a8eefd47004b77da810b4b51986adf4cffcc AS tools
COPY --from=go /usr/local/go /usr/local/go

FROM tools AS dependencies
WORKDIR /manifests
COPY . .
RUN set -eu; \
    for project in reference/kiao-style reference/kiao-worker reference/kiao-mcp exchange/dashboard; do \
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
