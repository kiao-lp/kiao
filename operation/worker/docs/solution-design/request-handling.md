---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

<a id="request-handling-and-state"></a>
# Request lifecycle

← [worker](../../README.md). See its authorization and error contracts.

**Middleware chain** (`core/http/http.go`, mounted in `app/server.go`, outermost first): `recover → cors → request-id → trace →
auth → mux`. `GET /healthz` is registered on the root mux *outside* that chain, so the liveness
probe stays unauthenticated, untraced and cheap. The panic-recovery wrapper logs a stack and
returns 500 so one bad request can't take the process down; it deliberately does **not** wrap the
`ResponseWriter`, keeping the WebSocket handler's `http.Hijacker` reachable.

## Multipart uploads

The [file handlers](../../internal/files/http/handlers_files.go) and the
[attachment handler](../../internal/hybridflow-runner/http/claude_attachments.go)
accept one file per request. Go keeps up to **1 MiB of file data** in memory and
can write larger parts to temporary files. The middleware passes a copy of the
request to the handler, so the HTTP server cannot see the form on that copy.

Defer [`httpkit.RemoveMultipartFiles(r)`](../../internal/core/http/http.go)
**before parsing**. A query error can accompany a fully parsed form. Defer the
opened file's `Close` afterwards so it closes before cleanup on every return.
The saved document or attachment has its own lifetime.

## Worker logs

`httpkit.WithRequestID` assigns a short id to every request it handles, stores it in the
context and echoes it as `X-Request-Id`. `httpkit.TraceMiddleware` logs one structured line per
request (method, redacted path, user/roles/source, status, auth decision, elapsed).

The worker writes **structured text to stdout**, with a `component=` field for the subsystem.
For a systemd service with the default output settings, read the journal with
`journalctl -u kiao-worker -n 100 --no-pager`. Substitute your unit name if it differs.
Set `KIAO_WORKER_LOG_FILE` to also append worker log entries to a file. The parent directory
must exist and be writable by the worker. [Deployment settings](./configuration.md#deployment-settings)

## Shutdown

**Graceful shutdown** (`app/main.go`). On `SIGINT`/`SIGTERM` (systemd stop) the service stops accepting
connections, stops active turns, and drains in-flight requests within a 20 s grace
window. It sets `ReadHeaderTimeout` and `IdleTimeout` but **no** `ReadTimeout`/`WriteTimeout` —
those would abort large up/downloads and the long-lived `/ws/hybridflow-runner` socket, which are legitimate.

## Related responsibilities

- [Operational state](./state.md): directory isolation, process lock and legacy adoption.
- [Store scope](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/document-store.md#kiao-files): `.kiao-files` exclusions for automatic passes.
- [Config documents](../../../../agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/references/config-documents.md): allowed names, validation and save listeners.
