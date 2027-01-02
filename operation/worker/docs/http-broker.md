---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# HTTP broker packages

Each service has a single-skill APM package. Pass the package directory and the full Git
commit to the worker. For example, `worker http-broker import agentic-resources/managed-jira "$(git rev-parse HEAD)"`
selects just that subtree. The worker reads regular Git blobs and stores the contract and its approval state independently of the clone. APM deploys the skill and client into the caller's execution. [APM delivery](../../../docs/solution-design/agentic-resources.md)

## Package files

| Path | Purpose |
| --- | --- |
| `apm.yml` | APM name `managed-<integration>` and semantic version. The importer also accepts `courtier-<integration>` for previous releases. |
| `SKILL.md`, `scripts/` | Skill with the same name as the APM package, a description and its caller-side client. |
| `agents/openai.yaml` | Codex display name in the form `Jira · Managed access`. The heading in the French skill uses `Jira · accès contrôlé`. |
| `openapi.json` | Standard paths, named operations, parameters, request bodies, responses, schemas and security schemes. The manifest can name several entry documents. |
| `kiao-broker.json` | Version 1 policy for a subset of the named operations. |

The importer validates OpenAPI 3.1 JSON and compiles its schema objects with JSON Schema 2020-12. The official OpenAPI schema is embedded for offline use. [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html) · [Published validation schema](https://spec.openapis.org/oas/3.1/schema/2025-09-15) · [Embedded schema](../internal/core/httpbroker/schemas/openapi-3.1.json) · [OpenAPI license](../internal/core/httpbroker/schemas/LICENSE.openapi)

Every routable operation has a unique, case-sensitive `operationId` across all entry documents. The policy names the entry document for that ID. Parameters on the operation override inherited path-item parameters of the same name and location. Object references resolve relative to their source document. The local profile accepts JSON documents with ASCII path components and JSON Pointer fragments. It rejects duplicate object keys, references outside the package, URI base changes, dynamic references, webhooks and callbacks. Each JSON document is limited to 2 MiB, with at most 128 contract documents and 16 MiB in total.

## Bindings

A policy references closed object schemas for the resource and public result. Bindings target an OpenAPI parameter by location and name, such as `path.issueKey`, or a JSON request-body field by pointer, such as `body#/summary`. Each target takes a constant or a pointer into the resource or caller parameters. The target schema gives the input type. The authentication binding names the connection type and its OpenAPI security scheme. Omit the scheme for an operation that permits anonymous access.

For each admitted JSON status, `requireEqual` pairs JSON pointers in the provider body and resource. Each `select` entry maps a top-level public field to a pointer in the provider body. The importer checks pointers against explicit properties and array items. [Manifest schema](../internal/core/httpbroker/schemas/kiao-broker-v1.json) · [Jira policy](../internal/core/httpbroker/testdata/managed-jira/kiao-broker.json) · [Asana contract](../internal/core/httpbroker/testdata/managed-asana/openapi.json)

For a pinned artifact, declare a non-paginated GET with a binary `200` response in OpenAPI and use `artifact` in place of the JSON response projection. Set `mediaType`, `maxBytes` (up to 256 MiB), and `sha256FromResource` (a JSON Pointer to the exact lowercase SHA-256 in the grant). The connection serves bytes at the declared route. Private redirects require the destination grants described below.

### Prerequisite reads and versions

An operation's `preflight` array names up to eight reads in its approved package. A check uses the enclosing grant's resource, a nested object selected by `resource`, or each object of an approved array selected by `eachResource` (up to 32). Each operation binds its own path and filters to the selected object or to constants. Each read checks its provider schema, identity predicates and public projection. The operation dispatches only after all checks pass. The client can call a check directly only with a separate grant. [Prerequisite validation](../internal/core/httpbroker/preflight.go)

For a file replacement, the following policy members check the site, its drive and the file metadata before sending the approved bytes. Define the first two reads to compare the returned IDs with the grant. Define the file read to require a file facet and compare the item ID and parent drive. For Graph remote items and folders, keep their shapes outside the file schema. The last read projects the file's ETag into `etag`.

```json
{
  "preflight": [
    {"operationId":"graph.site"},
    {"operationId":"graph.drive"},
    {"operationId":"graph.file","version":{"body":"/etag","resource":"/etag"}}
  ],
  "bindings": {
    "path.drive":{"fromResource":"/drive"},
    "path.item":{"fromResource":"/item"},
    "header.If-Match":{"fromResource":"/etag"}
  }
}
```

A version check compares the projected value with the approved string or integer. A mismatch returns 412 before the mutation. A declared `If-Match` parameter must be required and bind the same resource field. The checked request carries one entity tag. Credential rotation or loss of the grant between a read and dispatch stops the call. Reads, pages and the final request share the time, credential revision, JSON byte budget and execution dispatch limit.

The provider supplies atomic concurrency control when its mutation endpoint enforces the conditional request. Graph documents a conditional 412 for drive item metadata updates. For a direct file-content PUT, send the reviewed tag and propagate a provider 412. The Graph v1.0 page for that PUT lists no conditional guarantee. For a page update, publish or text web part update, check the page version just before dispatch. A concurrent provider change can occur after that check. Publish acknowledges submission with 204. Read `publishingState` to distinguish approval pending from published. [Drive item metadata](https://learn.microsoft.com/en-us/graph/api/driveitem-update?view=graph-rest-1.0) · [Content upload](https://learn.microsoft.com/en-us/graph/api/driveitem-put-content?view=graph-rest-1.0) · [Page update](https://learn.microsoft.com/en-us/graph/api/sitepage-update?view=graph-rest-1.0) · [Publish](https://learn.microsoft.com/en-us/graph/api/sitepage-publish?view=graph-rest-1.0) · [Web part update](https://learn.microsoft.com/en-us/graph/api/webpart-update?view=graph-rest-1.0)

For an issue link, run the same GET twice with `resource` set to `/inward` and `/outward`. Bind the two keys in the POST to those same objects. For an inline comment, `requireText` on the read can check a unique literal selection, for example `[{"body":"/body/storage/value","resource":"/anchor","format":"storageParagraph"}]`. This profile accepts one plain storage paragraph. Use `plain` for a plain text field. Bind the identical selection, occurrence count 1 and index 0 on creation. [Issue, space and property examples](../internal/core/containerexec/http_scope_test.go)

### Request and response bytes

For a native request body, add `requestBody` to the operation policy and declare the same media type in OpenAPI. The following policy member sends the original UTF-8 bytes of a JUnit report after checking its issue scope.

```json
{
  "requestBody": {
    "mediaType": "text/xml",
    "base64urlFromParameters": "/payload",
    "sha256FromResource": "/sha256",
    "maxBytes": 32768,
    "xmlRoots": ["testsuite", "testsuites"],
    "xmlReport": {"format":"junit", "scopeFromResource":"/scope", "lookupOperation":"xray.verifyReportIssue"}
  }
}
```

The client puts unpadded RFC 4648 base64url in `parameters.payload`. The worker checks the decoded size, the SHA-256 in the exact resource grant and the OpenAPI body schema before sending any bytes. An optional `parameterValues` entry can further restrict the encoded input. The 64 KiB socket limit includes the JSON envelope and its encoded data. The XML reader checks one well-formed document with an approved root, a depth of at most 128 and no DTD. It preserves the original encoding bytes, whitespace and line endings.

For an Xray import, declare `xmlReport.format` as `junit`, `nunit`, `xunit`, `testng` or `robot`. Bind the query parameters `projectKey`, `testExecKey` and `testPlanKey` to `project`, `execution` and `plan` inside `scopeFromResource`. Declare the latter two parameters optional for operations that permit their omission. A scope on existing issues can be granted as follows.

```json
{"scope":{"project":"QA","execution":"QA-31","plan":"QA-22","tests":["QA-17"],"implicitCases":[],"createExecution":false}}
```

The worker inspects every case in the digest-verified bytes. These profiles admit the JUnit `test_key` property, NUnit `Test` property, xUnit `test` trait, TestNG `test` attribute and Robot issue-key tag. Namespaces, ambiguous references and other effect-bearing extensions such as requirement links are refused. An unkeyed case requires its qualified identity in `implicitCases`, granting a possible update or creation in the project for those exact bytes. Omitting the execution also requires `createExecution: true`. Use an account scoped to the project. The format tables specify admitted elements, attributes, roots and how each implicit identity is computed. [Report profiles](../internal/core/httpbroker/xray.go) · [Five import examples and refusals](../internal/core/containerexec/http_report_test.go)

Declare `lookupOperation` on the Xray GraphQL endpoint of the same connection. Bind `body#/query` to the fixed query in the linked file, `body#/operationName` to the constant `VerifyReportIssue` and `body#/variables/jql` to `/jql` in its closed resource. Select `tests`, `executions`, `plans` from `/data/getTests`, `/data/getTestExecutions`, `/data/getTestPlans` and optional `errors` from `/errors`. Each collection exposes `total` and `results[].jira` with `key` and `project.key`. For each referenced grant key the worker issues its own exact-key query and verifies one result of the requested type in that project. A partial GraphQL response, missing issue or different type stops the import. The execution key in the import response must match the existing execution or belong to the granted creation project. The lookups and import are separate provider requests. [Fixed GraphQL query](../internal/core/httpbroker/schemas/xray-verify-report-issue.graphql) · [Private lookup and result checks](../internal/core/httpbroker/xray_lookup.go)

For `application/octet-stream`, use an OpenAPI string with `format: binary`. For `multipart/form-data`, declare an object with one binary string property named `file` and add `filenameFromResource` to the policy. The worker builds the multipart boundary and sends the filename and file bytes from the grant. A Jira operation can declare the header parameter `X-Atlassian-Token` and bind it to `{"const":"no-check"}`. [Request construction and byte validation](../internal/core/httpbroker/representations.go)

Each status in `response` selects its own representation.

| Manifest member | OpenAPI response and public result |
| --- | --- |
| `"204": {"empty": true}` | A success declared without content. The socket returns the provider status and zero bytes. This also supports empty 200 and 201 responses. |
| `"200": {"bytes": {"mediaType": "text/plain", "maxBytes": 32768}}` | A GET returns complete bytes up to the declared bound (at most 256 KiB). The supported types are `text/plain`, `text/x-diff` and `application/octet-stream`. Text uses UTF-8. The worker verifies the representation before release and sets the public media type and length. |
| `"202": {"followUp": "bitbucket.pr.merge_status"}` | The worker checks the empty acknowledgement and its private `Location`. The socket returns 202 with `{"handle":"…"}`. |
| `"200": {"select": …, "publicSchema": …}` | The worker validates and projects JSON. An operation can declare both a synchronous JSON success and an empty or asynchronous success at another status. |

### Private redirects and follow-up

A GET can declare `maxRedirects` from 1 to 4. Declare each permitted redirect status in OpenAPI with a string `Location` response header. For each hop, the owner supplies a `redirectTargets` entry on that operation's profile grant, in traversal order. For example, a signed download for one file can use the following grant member.

```json
{
  "redirectTargets": [
    {
      "url": "https://files.example.com/exports/content?file=guide",
      "signedQuery": ["sig", "expires"]
    }
  ]
}
```

Each target fixes the HTTPS origin, escaped path, and resource-selecting query values. Each named private query parameter must occur once. The worker keeps its signed spelling on the wire. Every hop consumes a dispatch and rechecks the profile, approval, connection and expiry. A fresh GET carries the agreed media type. Set `connectionAuth: true` only on a target inside the connection's origin and base path with a fixed query. Signature values, private locations and credentials reflected in a projection or downloaded bytes cause the worker to withhold the result. [Redirect checks](../internal/core/httpbroker/location.go)

For an asynchronous mutation, grant both operations for the same receipt, resource and connection. The status operation declares `"poll": {"fromOperation": "bitbucket.pr.merge", "pathParameter": "taskId"}` and a GET route ending in `/{taskId}`. Bind its other parameters to resource fields or constants. At acceptance the worker reconstructs that route, checks the provider's location against it, and retains the private task identifier in this execution. The client calls the status operation with the original resource and `parameters: {"handle": "…"}`. Set `poll.maxAttempts` (1–32) to limit GET attempts per local handle, including concurrent calls. A client can stop waiting by ceasing to poll. Use an enumerated task state and conditional identity checks such as `{"body":"/merge_result/id","resource":"/pr","when":{"body":"/task_status","value":"SUCCESS"}}`. Check the expected merge commit in the same way. Polling sends only GET requests. Credential rotation invalidates pending handles and closing the socket ends their lifetime. [Follow-up checks](../internal/core/httpbroker/poll.go)

## Owner administration

Run the worker binary on the host under its service account with the instance's DCMS and account directory settings. Review the Git commit and the listed contract files before approving the receipt.

```sh
worker http-broker import "$repo" "$commit"
worker http-broker approve "$integration" "$commit" "$contract_sha256" "$manifest_sha256"
worker http-broker resolve "$integration" "$commit" "$contract_sha256" "$manifest_sha256" "$operation_id"
worker http-broker revoke "$integration" "$commit" "$contract_sha256" "$manifest_sha256"
```

Import returns the exact revision and per-file digests. The manifest digest covers its original bytes. For one contract file, the contract digest covers its original bytes. For several files, hash the concatenated UTF-8 records `<lowercase SHA-256><two spaces><package-relative path><LF>` in bytewise path order. The file set includes the entry contracts and the transitive local documents reached from them or the manifest.

A new commit starts in the imported state, including client-only changes. Reimport preserves an existing decision. `Registry.Resolve` checks the current approval, verifies the snapshot bytes and returns the named OpenAPI operation and its bindings. A transport must resolve the revision from its worker-side grant for each call, retry and page. The CLI's `resolve` command reports the method, path template and policy locally.

The registry lives in `instances/<root-id>/http-broker/` under the worker's private account directory. Each instance uses its own directory. Container profiles exclude this account directory from caller mounts. Registry creation also checks physical overlap with DCMS, including bind-mount aliases. The owner commands serialize changes and atomically replace each revision record. [Account location](../../credentialstore/location.go) · [Container mount checks](../internal/core/containerexec/mounts.go)

### Named connections

[Credential Store](../../../docs/user-manual/quick-guide/configuration.md) and the CLI
share the same instance-scoped vault records, validation, revision checks and revocation.
On a catalogue read, the worker asks the configured resource manager for **current publications**
and verifies each relevant deployment against the selected commit and lock digest.
It reads `kiao-broker.json` and its local contracts from the published skill projections.
The worker caches public requirements by source, agent, commit and lock digest.
Discovery and credential edits leave the approval registry and execution profiles untouched.

The catalogue groups authenticated operations by **connection type, scheme, mode and Graph
issuer**. It takes Basic and bearer authentication from the referenced OpenAPI security scheme
and honors the manifest's `exchange` for Graph and Xray. Anonymous operations have no secret
to configure. A single fixed server supplies a read-only site URL. At dispatch the broker
checks the effective server of the specific granted operation again.

For Asana at `https://app.asana.com`, the bearer credential is an opaque personal access
token. **Test connection** reads the account name from `GET /api/1.0/users/me` at that
origin. The worker records only the account name for the tested credential revision.
Replacing or revoking the token clears the test result.

Each group retains the **integration and publishing agent** for each declared site.
Setup lists all matching publications. A named connection lists only declarations
compatible with its site. The [public examples](../internal/core/httpbroker/requesters.go) describe a recognized
authenticated operation without copying contract text, bindings or agent instructions.
These declarations describe possible uses. Only the approval and execution grant
determine which operations may run.

`worker http-broker connection-set NAME` reads one JSON object on standard input. Supply it from an owner-controlled input on the worker. The command stores the connection in the instance's private account and produces empty output on success. `worker http-broker connection-revoke NAME` removes its usable credential. A name keeps its destination and authentication protocol across rotation and revocation. Use a new name and update the grant when the service or issuer moves.

| Connection field | Value |
| --- | --- |
| `type`, `authScheme` | Match the manifest's `authentication.connectionType` and `scheme`. Anonymous access omits `authScheme`. |
| `baseUrl` | Absolute HTTPS service origin with an optional fixed path prefix and no trailing slash. The worker checks the effective OpenAPI `servers` declaration. |
| `mode` | `basic` takes `user` and `secret`. `bearer` takes `secret`. `anonymous` takes neither. |
| `mode: xray` | Declare `authentication.exchange` as `xray` with an HTTP bearer scheme. Supply the client ID in `user`, its secret and the same-origin `tokenUrl` at `/api/v2/authenticate`. The worker reads the token's `exp`. For an opaque token, set `tokenLifetimeSeconds` between 1 and 3600. |
| `mode: graph` | Declare `authentication.exchange` as `graph` with an OpenAPI OAuth2 `clientCredentials` flow. Supply `user`, `secret` and the exact tenant-specific `tokenUrl` from that flow. The worker requests `<service origin>/.default` and reads `expires_in`. |
| `expiresAt` | Optional RFC 3339 expiry for the connection and upper bound for its tokens. |

### Execution socket

Set `httpGrants` on the execution profile. Each grant contains the approved four-field `approval` receipt, `operationId`, an exact `resource` object and a connection name. For example, grant `jira.issue.get` on `{"type":"issue","key":"ABC-1"}` through `jira-lecture-recette` with the receipt from the Jira import. Each `fromParameters` binding requires the owner's allowed values in `parameterValues`, keyed by its JSON pointer into the caller's parameters. A binding to a whole list or object compares the whole value. For example, `{"/related":["ABC-2"],"/target":[{"project":"ABC"}]}` authorizes those two references. The bound values must also satisfy the OpenAPI schemas.

Agents and System Scripts use the same shell command inside the execution.

```sh
curl --disable --silent --show-error --fail-with-body \
  --unix-socket "$KIAO_CHANNEL_SOCKET" \
  --json '{"integration":"jira","operation":"jira.issue.get","resource":{"type":"issue","key":"ABC-1"},"parameters":{}}' \
  http://localhost/delegate/http
```

The worker assembles the path, query, headers and body from the approved operation. It checks the current profile, approval and connection before token exchange, service dispatch and release of the result. Each execution has its own token cache keyed by connection, credential revision and destination. A provider authentication failure invalidates the matching token. Public projections reject a reflected client ID, client secret or access token from an Xray or Graph exchange. Ending the execution closes the Unix listener and cancels pending calls.

### Collections and projections

`requireEachEqual` compares a grant field with every provider row before projection. `filterRows` instead selects matching rows of a named public array. The following projection member retains a filter only when the same approved tuple contains its ID and its complete JQL. Use exact, project-bounded JQL in the receipt and grant. A newly edited filter must match again.

```json
{"filterRows":{"filters":{"allow":"/filters","fields":{"/id":"/id","/jql":"/jql"}}}}
```

A tuple comparison includes the presence of optional fields. A Jira link tuple can therefore describe the inward key, outward key and type. Use an exclusive inward/outward schema for such rows. For nested memberships, set `members` to the row's array pointer and `memberFields` to the comparisons on one membership. The worker retains the parent and only its memberships that match the same approved tuple. A filter takes at most 256 tuples and each comparison map has at most 16 fields. The public schema selects its declared properties recursively. Use a bounded recursive schema for ADF and constrain link destinations in the mark's `href` schema. [Tuple filtering](../internal/core/httpbroker/rows.go) · [Scope and nested projection tests](../internal/core/containerexec/http_scope_test.go)

For a paged GET, set `query`, `items` (the selected public array) and `maxPages` (1–10). The worker reconstructs every request and validates the combined public schema before release. Grant revocation, repeat cursors, inconsistent metadata or an exceeded budget fail the whole call. A private read can use the same paging rules.

| Pagination mode | Members and continuation |
| --- | --- |
| `link` (default) | `next` points to an absolute HTTPS or relative next link. Its resolved origin, escaped path and fixed query must match the current collection. An authenticated redirect to a fixed same-service collection can continue there. |
| `cursor` | `next` points to an opaque value. The worker encodes it as the dedicated optional string query parameter on the original route. For either link or cursor, optional `last` names a required boolean that must agree with the presence of a continuation. |
| `offset` | `offset` names the returned start, with `total`, `last` or both. The dedicated integer query starts at zero. Advance by the number of raw rows before filtering, check the echoed start and a stable total, and require progress until the end. |

Braced hexadecimal UUIDs are valid as complete path segments. Ordinary OpenAPI bindings still fix the repository and run. A step-specific log can require a private step read under that run. [Path construction](../internal/core/httpbroker/bindings.go)

An optional `aggregate` reduces the complete checked collection to one status. For Bitbucket set `items` to the projected array, `field` to `/state`, `order` to `["FAILED","INPROGRESS","STOPPED","SUCCESSFUL"]`, `maskOnUnknown` to `["SUCCESSFUL"]`, `result` to `state`, and `publicSchema` to the closed result schema. The aggregate of an empty list is an empty string. An unknown build masks an otherwise successful result. [Pagination and aggregation examples](../internal/core/containerexec/http_collection_test.go)

The request limit is 64 KiB. The combined provider response limit is 1 MiB and the combined public result is limited to 256 KiB. Each token response is limited to 32 KiB. The worker allows 12 seconds per operation, four concurrent calls and 128 outbound requests per execution, including exchanges and pages. It returns the projected JSON on success or a public `{code,status}` error. Audit records contain the integration ID, operation ID and status. [Socket runtime](../internal/core/httpbroker/runtime.go) · [Connection and token handling](../internal/core/httpbroker/auth.go) · [Local service tests](../internal/core/httpbroker/runtime_test.go)

The artifact path uses its own byte limits. Each call reserves the declared maximum against a 512 MiB execution budget. The worker verifies the media type, complete length bound and SHA-256 in a private temporary file, then rechecks the grant before writing the bytes to the socket. An unapproved redirect, partial response, wrong digest or wrong media type returns a JSON error. The worker sets the response media type and length itself. [Artifact validation](../internal/core/httpbroker/artifact.go) · [Artifact tests](../internal/core/httpbroker/artifact_test.go)

## Local acceptance

From the worker source directory, build the binary and prepare a separate owner directory for this run.

```sh
trial=$(mktemp -d)
mkdir "$trial/dcms"
export KIAO_WORKER_DCMS_ROOT="$trial/dcms"
export KIAO_CREDENTIALS_PATH="$trial/account"
export KIAO_WORKER_CREDENTIALS_PATH="$trial/legacy"
go build -o "$trial/worker" .
go test -count=1 ./internal/core/httpbroker
fixtures=internal/core/httpbroker/testdata
for service in jira asana; do
  repo="$trial/$service"
  commit=$(sh "$fixtures/repository.sh" "managed-$service" "$repo")
  "$trial/worker" http-broker import "$repo" "$commit"
done
```

The Jira client sends `jira.issue.get` for issue `ABC-1`. The Asana client sends `asana.task.get` for task `12001` and uses a separate schema document. Both clients use the execution socket in `KIAO_CHANNEL_SOCKET`. The package tests exercise them against a local socket double. [Jira caller](../internal/core/httpbroker/testdata/managed-jira/SKILL.md) · [Asana caller](../internal/core/httpbroker/testdata/managed-asana/SKILL.md)

To exercise the real execution socket, build the fixture from a locally loaded image containing Python, curl, Node and Git and a local native Codex binary. The test runs the packaged client in four harness containers and curl in a System Script. Codex uses its native CLI and a local Responses fixture. The other three native drivers use local protocol doubles. [Docker fixture](../internal/hybridflow-runner/http/testdata/broker/build.sh) · [Caller integration test](../internal/hybridflow-runner/http/container_http_broker_test.go)

```sh
broker_image=$(sh internal/hybridflow-runner/http/testdata/broker/build.sh "$local_base_image" "$codex_binary")
KIAO_TEST_BROKER_IMAGE="$broker_image" KIAO_TEST_CONTAINER_EXEC=1 \
  go test -race -count=1 ./internal/hybridflow-runner/http -run '^TestDockerHTTPBrokerCallers$'
```
