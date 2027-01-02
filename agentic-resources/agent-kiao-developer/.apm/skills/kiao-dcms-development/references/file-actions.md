---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# File actions

See the [integration sequence](/docs/solution-design/file-actions.md) and [authoring procedure](#authoring-a-file-action).

| Method | Path | Query / body | Response |
|---|---|---|---|
| GET | `/actions` | — | `ActionDescriptor[]` — every declared action |
| GET | `/actions` | `path` | `ActionDescriptor[]` — the ones applying to that entry; unknown path → 404 |
| POST | `/actions/run` | `{ id, path, params? }` | `ActionResult` |

Use the [shared action types](/reference/kiao-worker/src/types.ts) for descriptors,
parameters and results. The menu displays the manifest label verbatim.

**Applicability is the contract.** Both keys of `appliesTo` are optional and are AND-ed, so an
empty rule matches any entry. `extensions` matches case-insensitively against the end of the *file
name* (not the path), which is what makes compound extensions like `.ttst.md` and `.mlunit.json`
work. `directory`, when present, requires the entry to be (or not to be) a directory. Dashboard and worker evaluate the same rule from `{ path, isDirectory }`. Keep their applicability test tables aligned.

Which service implements an action is deployment configuration and is never disclosed: a client
names an action by id and this service routes it. Running one forwards the caller's `Authorization`
header and `X-Request-Id` to the provider. Failures split in two: an operation the provider refused
comes back `200 {"ok": false, "message": "…"}`, while a provider that cannot be reached or that exceeds the
10-minute budget is a `502`.
An unknown action id is `404`, and a `path` escaping the DCMS root is `400`, refused before
anything leaves the service.

## Manifest and provider

The assembly points `KIAO_WORKER_ACTIONS_PATH` at a JSON manifest. Worker loads it once at startup and refuses a malformed manifest. An unset or blank path yields an empty catalogue.

Each entry has a unique, required `id`, a required `label` and an absolute `provider` URL. Optional `group` and `order` sort the menu. An absent group sorts as `6-actions`. Optional parameter declarations require `name` and `type`. An enum also declares `values`. The label falls back to the parameter name. The prompt uses the declared default, or the first enum member, `false` or the empty string for the respective type.

Worker posts `{path, params}` to the provider, normalizing absent params to `{}`. A provider handles `{}` and `null` as no parameters, reads or writes via worker with the caller's token, and returns an `ActionResult`. Include store-relative files or directories in `changedPaths` even when the operation refuses after writing. Worker passes a 2xx result through and maps non-2xx provider responses to `{ok: false, message, changedPaths: []}`, including the provider's HTTP status in the message.

## Authoring a file action

1. Implement the [provider endpoint](#manifest-and-provider) and add its entry to the target
   assembly's manifest. The example below declares one action for `.ttst.md` files.
2. Restart worker after changing the manifest. Check the catalogue with `GET /actions`,
   applicability with `GET /actions?path=…` and the result with `POST /actions/run`.
3. Test success, invalid input and provider refusal. If the provider writes before refusing,
   verify that `changedPaths` includes those writes.
4. When applicability changes, update the matching cases in
   [Dashboard's `appliesTo.test.ts`](/exchange/dashboard/src/core/files/actions/appliesTo.test.ts)
   and [worker's `actions_test.go`](/operation/worker/internal/files/http/actions_test.go) together.

```json
{
  "actions": [
    {
      "id": "audio.speech",
      "label": "Generate speech",
      "appliesTo": { "extensions": [".ttst.md"] },
      "provider": "http://localhost:18083/api/actions/audio.speech"
    }
  ]
}
```
