---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# File actions — the server extension point for file operations

A file action is an operation on a store file, offered in the browser's context menu and executed
by a provider service. Adding one requires a JSON manifest entry and a provider endpoint, with
no worker or Dashboard implementation change. The DCMS development skill defines the
[wire protocol](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/file-actions.md)
and explains [how to add a file action](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/file-actions.md#authoring-a-file-action).

## From right-click to refresh

<!-- kiao:diagram
```plantuml
@startuml
title A file action, from right-click to refresh
actor Author
participant Dashboard
participant "worker\nregistry + proxy" as FS
participant "provider\noperation owner" as PUB

Author -> Dashboard : Right-click intro.ttst.md
Dashboard -> Dashboard : Evaluate appliesTo locally\n(synchronous menu, no round trip)
Author -> Dashboard : Generate speech (MP3)
Dashboard -> FS : POST /actions/run\n{id, path, params}
FS -> FS : Path within the store?\n(unknown id: 404, outside store: 400)
FS -> PUB : POST <provider>\n{path, params} + Authorization + X-Request-Id
activate PUB
PUB -> FS : GET / PUT store files\nwith the caller's Bearer token
FS --&gt; PUB : Files
PUB --&gt; FS : 200 {ok, message, changedPaths}
deactivate PUB
FS --&gt; Dashboard : Verbatim result
Dashboard -> Author : Toast + refresh file list
@enduml
```
-->
![File action execution sequence](file-actions.assets/01-plantuml.svg)

Three roles divide the responsibilities:

| Role | Knows | Does not know |
| --- | --- | --- |
| Dashboard | Action descriptors, applicability and requested parameters. | Provider routing; the provider URL never crosses the client wire. |
| worker | The manifest, applicability rule and provider destination. | The operation's business logic; `actions.go` names neither TTS nor units. |
| Provider | Its operation and store access through worker. | The menu, applicability rule and other actions. |

## Choose the extension point

Use an action when the provider can resolve its work from a store path and the target assembly supplies a manifest. Use a Dashboard plugin for operations requiring tab state or browser renderers. The context menu requires a single named entry and fills any declared parameters before sending the request. Completion displays the result and refreshes the file list when writes are reported.
