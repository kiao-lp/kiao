---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Hybridflow — board and flow node interactions

[Hybridflow concepts](/docs/architecture/data/hybridflow-concept-catalog.md) · [Task lifecycle](/docs/architecture/hybridflow-execution.md)

Dashboard and worker reach the same HTTP service. `BoardStore` denotes the worker
port or the PostgreSQL adapter in hybridflow-store, depending on the package.

## The board on screen

Dashboard sends board requests to worker's hybridflow-store proxy. The proxy and the runner use the same configured store instance.

```mermaid
sequenceDiagram
    participant D as Dashboard
    participant W as worker proxy
    participant S as hybridflow-store
    D->>W: Read board or patch flow node
    W->>S: Forward to the selected store
    S-->>W: Board or result
    W-->>D: Board or result
```

**A patch names a flow node and the fields to change.** Runs updating different nodes can
proceed independently while a person edits the board.

`GET /changes?wait=1` stays open until the board changes. Dashboard rereads and performs a
**three-way merge** so the updated status appears on the card while local edits survive.

## A flow node being played

The play loop stays in the hybridflow-runner inside worker, which launches the harness and
owns the turn socket. What the play loop needs from the boards is
one narrow seam — a port of **named operations** (`internal/hybridflow-runner/boards/boards.go`):
claim, reopen, hold, finish, chat, drop, answered over HTTP by hybridflow-store.
One line of configuration names it: `KIAO_WORKER_HYBRIDFLOW_URL`.

<!-- kiao:diagram
```plantuml
@startuml
skin rose

boundary Dashboard <<Web App>>
box "worker"
participant Runner <<play loop>>
database Spool <<hybridflow-spool.jsonl>>
end box
boundary HybridflowStore <<Go>>
participant Harness <<Claude Code / Codex / Muse / Pi>>

Dashboard -> Runner : POST /hybridflow-runner/chain-runs/play
Runner -> HybridflowStore : claim, mark, release\n(named operations)
Runner -> Spool : queue the mark\n(link down only)
Spool -> HybridflowStore : replay in order\n(link back)
Runner -> Harness : start the turn
Harness --&gt; Runner : turn events
Runner -> Dashboard : the turn, over the socket
@enduml
```
-->
![PlantUML diagram 2](interactions.assets/02-plantuml.svg)

**A run's credential.** A run lasts hours; the token of the person who clicked Play
lasts minutes. So the runner presents a **service token** the deployment configures
on both sides — the same shape as the credentials it already issues to its own turns —
and names the run's owner in `X-Kiao-Actor`. The service attributes flow node changes to
that owner. A caller bearing a JWT may not use the
header: it is who its token says it is, and the right to speak for somebody is the
service token's alone. The variables on both sides are listed in
the configuration table.

### When the link is down: the spool

**The queue lives in the runner**, not in the store: a JSONL file,
`hybridflow-spool.jsonl`, under the worker state directory, mirrored in memory
with a cache of the last board seen (`internal/hybridflow-runner/boards/boards_spool.go`).

**Live first, queue second.** Every mark is tried against the store as usual, so a
claim refused (409) or a flow node gone (404) still reaches the runner at once. Only a mark
the store cannot be asked about — link down, timeout, 5xx — is appended to the spool,
answered **optimistically** from the cached board, and replayed **in order** by a
background sender once the link is back. Reads fall back to that same cache, so a chain
walks on across the outage; what a run cannot do blind is **start** a board it never
read, which would be inventing the flow node.

**A disk-backed enqueue succeeds only after persistence.** The candidate queue is written
to a sibling temporary file, synced, closed and atomically renamed over the spool. Directory
creation, temporary-file creation, encoding, writing, syncing, closing and rename errors
reach the calling operation (`ReportUsage`, `SettleRun` or a flow node mark). On failure the
previous file, in-memory queue and optimistic board cache are retained; the new record is
not sent, and the caller can retry. A process without a configured spool path has only
an in-memory queue and no restart guarantee.

The sender removes a delivered record, or a terminal refusal (409, 404, 400), only after
persisting the reduced queue. If that save fails, it logs the error, retains the head and
stops the pass. A subsequent pass or process restart replays the retained records in order.
A crash during transmission has the same outcome. Delivery is at least once: usage reports
keep their persisted report id, so the store's idempotent insertion counts each report once.
An absent report id is generated before enqueueing. Cached optimistic marks remain visible
while earlier marks are acknowledged and later marks for that board remain queued.

**Usage reports queue first.** A turn's bill changes no flow node, so there is no refusal the
run must hear before its next turn: the runner persists it on the spool, then wakes the
sender to post it without a network call on the play loop. Turn settlement logs a filing
error if the spool cannot be saved; it does not claim that the bill was queued.

**Why a spool file and not a broker.** One consumer, a few marks per flow node, and the
claim must be answered live *before* the turn starts — always queueing would run turns
on flow nodes another run holds. A broker would add a deployment, ordering and exactly-once
semantics for a problem a crash-safe append file solves in one place, beside the runner
that is its only writer and only reader.

## Board synchronization

Reconcile the last service state, local edits and incoming service state by stable IDs. Fields unchanged locally take incoming values. Local changes win, including conflicting edits. Include incoming additions and service deletions unless the deleted entry was edited locally. Preserve local order and place new service IDs beside their neighbours.

Board and node UUIDs remain stable across edits and moves. Clipboard paste assigns new IDs. Cut writes the clipboard before removing nodes. Canvas position never selects the next node.

## Hybridflow links

Le préfixe réservé `/hybridflow/boards` ouvre la liste.
La destination `/hybridflow/boards/<slug>` ouvre **Board**. Le suffixe
`/flow-nodes/<id>` ouvre aussi **Flow node** pour le nœud de cette board.
Le slug est l’identifiant public actuel de la board. Le modifier change ses liens.

Dans Dashboard et les outils MCP, utiliser `hybridflowLinkOf` et `parseHybridflowLink`
de `kiao-worker/utils`. Les résultats de recherche de boards et de nœuds fournissent
le champ `link` à reprendre dans le Markdown. Le skill `hybridflow` décrit les appels.
Le répertoire de pièces jointes `/boards/<slug>/` relève de DCMS.

## Représentation des passerelles

La passerelle exclusive évalue les conditions en CEL. La passerelle parallèle a pour valeur de type
`gateway` dans PostgreSQL, l’API, le presse-papiers et les archives. Ses journaux d’exécution
utilisent `gateway-waiting` et `gateway-forked`.

## Dossiers et chemins

Le **dossier de la tâche** (*task folder*) se configure dans `settings.folder` au moyen d’un
DCMS link ou d’une expression comme `{{boardFolder}}` ou `{{workflowFolder}}`. Le runner évalue l’expression au
lancement d’une tâche IA. `/` désigne le DCMS root. Une valeur vide laisse le réglage
indéfini. Une tâche humaine peut aussi désigner un dossier dans Dashboard.
Voir les [chemins DCMS](../dcms/document-store.md).

Le **dossier de la conversation** (*conversation folder*) est fixé à la création de la
conversation. Les métadonnées et les événements de début de tour utilisent le champ
`folder` sous la forme d’un chemin normalisé relatif au DCMS root. La chaîne vide
représente le DCMS root. Avant chaque tour, le runner résout ce chemin et suit les liens
symboliques pour obtenir le répertoire de travail.

Avec un DCMS root à `/srv/kiao`, un lien de tâche `/docs` peut ainsi donner le chemin de
conversation `docs` et le répertoire de travail `/srv/kiao/docs`.

## Compatibility of working-directory fields

The task setting is `settings.folder`, the stored conversation field is `folder`, and the execution trace field is `workDir`. The runner resolves the folder on its host and gives the harness an absolute working directory.
