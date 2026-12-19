---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Deployment solution design

Answers the question: which deployment target hosts which process, and how?

kiao — DCMS (the document management feature of Dashboard + the files service in worker) and
hybridflow (the workflow/agent UI + the hybridflow-runner in worker + hybridflow-store) in one
deliverable — ships to **two targets**, both built from the shared
stage in [`bin/build-all.sh`](/bin/build-all.sh) ([`bin/README.md`](/bin/README.md)): the image
and the executable. Each end script rebuilds the Dashboard bundle itself — its
`VITE_*` values are baked in at build time and differ per target. One diagram per
target below.

### Image

<!-- kiao:diagram
```plantuml
@startuml
skinparam componentStyle rectangle
skinparam defaultTextAlignment center
left to right direction

actor "Browser" as Browser

node "Docker image\nkiao:latest\none container (Alpine)" as Image {
  component "nginx :80\nSPA + reverse proxy" as Nginx
  component "worker :18080\ndebug, root=/data" as Files
  component "hybridflow-store :18081\nown boards" as Hybridflow
  database "PostgreSQL\nloopback only" as DB
  component "plantuml.jar\n-picoweb :8080" as Plant
}

Browser --&gt; Nginx : HTTP\nlocalhost/dashboard/
Nginx --&gt; Files : /api/files/\n/api/hybridflow/
Nginx --&gt; Plant : /plantuml/
Hybridflow --&gt; DB
Files --&gt; Hybridflow : 127.0.0.1:18081\n(per-start token)
@enduml
```
-->
![PlantUML diagram 1](Deployment.assets/01-plantuml.svg)

One Alpine container ([`Dockerfile`](/bin/docker/kiao-image/Dockerfile),
[`docker-entrypoint.sh`](/bin/docker/kiao-image/docker-entrypoint.sh),
[`kiao.conf.template`](/bin/docker/kiao-image/kiao.conf.template)): nginx on `:80` serving the
SPA and proxying the `/api/*` and `/plantuml/` routes. The default configuration starts
hybridflow-store in `debug` auth mode with an embedded PostgreSQL on loopback and a service
token minted at startup. `KIAO_HYBRIDFLOW_STORE_DATABASE_URL` selects another PostgreSQL for
that instance. `KIAO_WORKER_HYBRIDFLOW_URL` and `KIAO_WORKER_HYBRIDFLOW_TOKEN` select a shared
hybridflow-store instance. Nginx sends Dashboard's board requests to worker, which proxies
them through the same connection the runner uses. PlantUML runs in `-picoweb` mode.
See [kiao-docker.md](/docs/user-manual/deep-dive/kiao-docker.md).

### Executable

<!-- kiao:diagram
```plantuml
@startuml
skinparam componentStyle rectangle
skinparam defaultTextAlignment center
left to right direction

actor "Browser" as Browser

node "Debian machine\nkiao <folder>" as Machine {
  component "launcher\nfront server\n127.0.0.1:48400+" as Launcher
  artifact "Dashboard SPA\n(static, via launcher)" as SPA
  component "worker\ndebug" as Files
  component "hybridflow-store\nown DB only" as Hybridflow
  artifact "plantuml.jar\n-pipe, machine JRE" as Plant
}

node "shared hybridflow services" as Boards {
  component "hybridflow-store\n:18081" as RemoteBoards
  component "agentic-resource-manager\n:18082" as Resources
  artifact "agent Git working trees" as Agents
}

Browser --&gt; Launcher : HTTP\n127.0.0.1/dashboard/
Launcher --&gt; Files : /api/files/\n/api/hybridflow/\n/api/agentic/
Files --&gt; Hybridflow : boards and run claims\n(local store)
Files --&gt; RemoteBoards : boards and run claims\n(shared store, service token)
Files --&gt; Resources : agent management\nand prepared publications\n(service token)
RemoteBoards --&gt; Resources : agent identities
Resources --&gt; Agents
Launcher ..> SPA : serves
Launcher ..> Plant : renders
@enduml
```
-->
![PlantUML diagram 2](Deployment.assets/02-plantuml.svg)

`kiao <folder>` ([`bin/install-kiao-executable.sh`](/bin/install-kiao-executable.sh), parts
under `~/.local/share/kiao`): the Go launcher is the front server — what nginx is in the
image ([`web.go`](/bin/kiao-launcher/web.go)) — on the next free ports from 48400, loopback-bound,
one instance per folder. The SPA is built with `VITE_NO_SECURITY` and no service worker.
The local worker runs in `debug` auth mode. The launcher forwards Dashboard's board requests to
worker. Worker proxies them to the store selected for the runner and supplies the service token
and `X-Kiao-Actor` server-side. A database URL
in `KIAO_HYBRIDFLOW_STORE_DATABASE_URL` starts a local hybridflow-store instance. The remote
service URL and local database URL are mutually exclusive. Diagrams render locally through
the shipped `plantuml.jar` in `-pipe` mode.

The command connects to the shared agentic-resource-manager beside hybridflow-store through
`KIAO_AGENTIC_RESOURCE_MANAGER_URL` and its service token. Worker proxies Dashboard's
agent management to that server, which owns drafts, Git repositories and APM preparation.
Worker caches the prepared publications for execution with the machine's harness and MCP
runtimes. See [kiao-executable.md](/docs/user-manual/deep-dive/kiao-executable.md).
