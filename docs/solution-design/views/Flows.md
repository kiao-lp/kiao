---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Container flows

Default Dashboard routes in the KIAO image and executable. Arrows point from caller to callee or from a service to its storage.

<!-- kiao:diagram
````archdia
---
type: PLANTUML
---
```plantuml
@startuml
skinparam componentStyle rectangle
skinparam defaultTextAlignment center
left to right direction

actor "user" as PersonalUser

package "🌐 Exchange" {
    component "Dashboard" <<service/web>> as Dashboard
    node "Front server\n(Nginx / kiao launcher)" as GW
}

package "🌐 Operation" {
    rectangle "worker" <<service>> as Worker
    rectangle "hybridflow-store" <<service>> as MSHybridflowStore
    rectangle "agentic-resource-manager" <<service>> as ResourceManager
}

package "🌐 Data Repository" {
    storage "DCMS documents" as Documents
    storage "Worker state" as WorkerState
    database "PostgreSQL" as PostgreSQL
    folder "Agent Git repositories" as AgentRepositories
}

PersonalUser --&gt; Dashboard
Dashboard --&gt; GW
GW --&gt; Worker : HTTP APIs
GW --&gt; Worker : WebSocket for turns

Worker --&gt; MSHybridflowStore : Boards and executions
Worker --&gt; ResourceManager : Agent management and APM packages
MSHybridflowStore --&gt; ResourceManager : Agent lookup

Worker --&gt; Documents
Worker --&gt; WorkerState
MSHybridflowStore --&gt; PostgreSQL
ResourceManager --&gt; AgentRepositories
@enduml
```
===
---
type: LAYOUT
---
```json
{
  "size": {
    "width": 1140,
    "height": 560
  },
  "positions": {
    "PersonalUser": {
      "x": 168,
      "y": 39
    },
    "Dashboard": {
      "x": 144,
      "y": 154
    },
    "GW": {
      "x": 75,
      "y": 277
    },
    "Worker": {
      "x": 420,
      "y": 287
    },
    "MSHybridflowStore": {
      "x": 650,
      "y": 287
    },
    "ResourceManager": {
      "x": 900,
      "y": 287
    },
    "Documents": {
      "x": 249,
      "y": 440
    },
    "WorkerState": {
      "x": 478,
      "y": 440
    },
    "PostgreSQL": {
      "x": 663,
      "y": 440
    },
    "AgentRepositories": {
      "x": 917,
      "y": 440
    }
  },
  "bends": {
    "Worker->ResourceManager": [
      0,
      -85
    ],
    "Worker->Documents": [
      50,
      0
    ]
  }
}
```
````
-->
![Container flows for Dashboard, worker, hybridflow-store and agentic-resource-manager](Flows.assets/01-archdia.svg)

The **front server** forwards the HTTP paths `/api/files/`, `/api/hybridflow/` and `/api/agentic/`
and the conversation WebSocket `/api/ws/hybridflow-runner` to worker. Worker serves files and
proxies board and agent requests. Its board proxy and runner use the same hybridflow-store instance.
[Image routing](../../../bin/docker/kiao-image/kiao.conf.template)
· [Launcher routing](../../../bin/kiao-launcher/web.go)
· [Worker proxy](../../../operation/worker/internal/hybridflow-runner/http/resources.go)
· [Runner client](../../../operation/worker/internal/hybridflow-runner/boards/boards_client.go)
