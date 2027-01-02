---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Hybridflow — board and flow node interactions

## Tableau

Un **tableau** (*board*) rassemble les workflows et les nœuds de flux. Le service
**hybridflow-store** gère ces ensembles et le registre des runners.

Dashboard et le worker accèdent au même service HTTP. Selon le paquet, `BoardStore`
désigne le port du worker ou l’adaptateur PostgreSQL de hybridflow-store.

## Groupes contextuels imbriquables

Un **groupe contextuel imbriquable** (GCI) définit des valeurs nommées, un dossier facultatif
et les fichiers ou répertoires à y copier lors de sa création. Le tableau est le groupe externe.
Chaque workflow appartient à un tableau. Une tâche peut lire directement les valeurs de l’un
ou l’autre groupe. Dans le contexte hérité, la première définition d’une clé en remontant
du workflow vers le tableau l’emporte, y compris si sa valeur est nulle.

## Nœuds, cartes et tâches

- **`flow node`** (*nœud de flux*) désigne un élément d’un tableau Hybridflow. Il peut appartenir
  à un workflow et représente une tâche, une étape de contrôle ou une information affichée.
  Ce terme s’emploie pour son identité, ses données, ses liens et son cycle de vie, y compris
  dans l’interface quand une action crée, exécute ou archive cet élément.
- **`card`** (*carte*) désigne la représentation graphique d’un nœud de flux. Ce terme s’emploie
  pour ce qui est dessiné sur le tableau, quelle que soit sa forme, et pour les gestes sur
  cette représentation, comme sa sélection, son déplacement sur le canevas ou son
  redimensionnement.
- **`task`** (*tâche*) désigne une unité de travail. Les types AI et Human confient le travail
  à un agent ou à une personne. Le type Hybrid (`hybrid`) associe une personne et des agents IA
  et suit le même parcours manuel que le type Human. La tâche d’appel (`call`) déclenche une
  chaîne à partir d’un évènement de démarrage du même tableau ou d’un autre tableau.
- Une tâche peut être liée à plusieurs **conversations**. Une tâche IA non répétable utilise
  sa **conversation principale** pour l’exécution. Les **conversations secondaires**
  permettent de travailler sur la même tâche avec l’agent choisi pour chacune. Une tâche peut
  conserver uniquement des conversations secondaires.

Voir les [exécutions de chaînes](chain-runs.md),
les [agents et harnesses](harnesses.md)
et les [publications associées aux conversations](agentic-resources.md).

## Archivage d’un nœud

Seuls les nœuds actifs et les liens entre eux participent au tableau. Cette règle vaut pour les
contraintes, les routes, les schémas, les conversations, le placement, les copies de workflows
et l’exécution. Archiver un nœud libère immédiatement les entrées et sorties qu’il occupait.
Si la première branche d’un limiteur disparaît, sa sortie facultative reste inactive pour
éviter de changer le sens de la branche.

`GET /boards/{handle}` renvoie le graphe actif. Le store conserve les données archivées pour
les statistiques et la restauration. `?archived=1` et la sauvegarde complète du tableau
incluent ces données et les liens conservés. Une restauration (`archived: false`) vérifie
les liens encore enregistrés dans le graphe actuel. En cas de conflit, le nœud reste archivé.

## The board on screen

Dashboard sends board requests to worker's hybridflow-store proxy. The proxy and the runner use the same configured store instance.

The board owns three display preferences. `showStatuses` controls the status
label and color on task cards. `showAgents` controls the agent label on AI task cards.
`showSchemaLinks` controls dotted lines between JSON Schema cards and outgoing
arrows whose source declares that output type. Hiding them preserves type checks.
All three default to `true` for new and existing boards. Board summaries return all
three booleans. A board patch updates each supplied preference independently.
Version 2 board archives use the same fields and may omit preferences set to `true`.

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

## Flow node status history

`repeatable` is a flow node property. The store applies the default on creation and import.
The editor and store apply these status rules. A display node has no editable status.
[Shared lifecycle cases](/testdata/hybridflow/node-lifecycle.json)

| Node type | Repeatable | Status codes |
| --- | --- | --- |
| AI | Configurable, defaults to false | `draft`, `ready`, `running`, `blocked`, `waiting-refresh`, `interrupted`, `done`, `error` |
| Human and Hybrid | Configurable, defaults to false | `draft`, `ready`, `todo`, `blocked`, `running`, `done`, `error` |
| Script | Configurable, defaults to false | `draft`, `ready`, `running`, `interrupted`, `done`, `error` |
| Start, Kiao Ready, End, Shutdown, Scheduler, Harness usage, both gateways, Limiter and Call | Always true | `ready`, `running`, `error` |
| Note, Value and Role | Always false | `ready` |

The store rejects edits to fixed repeatability. Retyping or importing a node maps
an incompatible status to `ready`. The **Repeatable** checkbox and status menu
reflect the node type. Ready repeatable cards use the board's neutral border.

Hybridflow-store records each committed status transition on the node. Each line contains
the time the store applied the change, in UTC, followed by the previous and new status
codes. This also applies to runner updates replayed after an outage.

`GET /flow-nodes/{id}/audit-log` returns the read-only string `auditLog` in a JSON object,
with the newest transition first. Recording begins at the first status transition after
creation or migration. The log follows the node's ID through moves and archiving. A copy,
including a node pasted from a board export, starts its own log.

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
participant Harness <<agent CLI>>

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

Un **Hybridflow link** désigne un tableau ou un nœud indépendamment de l’origine web
et du point de montage de Dashboard. Le déplacement d’un document ne change pas ce lien.

Le préfixe réservé `/hybridflow/boards` ouvre la liste.
La destination `/hybridflow/boards/<slug>` ouvre **Board**. Le suffixe
`/flow-nodes/<id>` ouvre aussi **Flow node** pour le nœud de ce tableau.
Le slug est l’identifiant public du tableau. Le modifier change ses liens.

Dans Dashboard et les outils MCP, utiliser `hybridflowLinkOf` et `parseHybridflowLink`
de `kiao-worker/utils`. Les résultats de recherche de tableaux et de nœuds fournissent
le champ `link` à reprendre dans le Markdown. Le skill `hybridflow` décrit les appels.
Le répertoire de pièces jointes `/boards/<slug>/` relève de DCMS.

## Passerelles

- Une **passerelle parallèle** (*parallel gateway*) est un nœud de flux qui attend que
  toutes ses branches entrantes aient terminé avec succès, puis lance ses branches sortantes
  en parallèle. Elle permet de joindre des branches, de les lancer ou de combiner les deux.
- Une **passerelle exclusive** (*exclusive gateway*) avance à chaque arrivée. Avec un seul
  successeur et une liste de routes vide, elle lui transmet le résultat du prédécesseur qui
  l’a activée. Avec des routes, elle sélectionne le successeur de la première condition vraie.

Employer **passerelle** (*gateway*) pour la famille et le nom complet pour chaque type
dans le code, la documentation et les libellés.

### Représentation des passerelles

La passerelle exclusive évalue les conditions en CEL. La passerelle parallèle a pour valeur de type
`gateway` dans PostgreSQL, l’API, le presse-papiers et les archives. Ses journaux d’exécution
utilisent `gateway-waiting` et `gateway-forked`.

## Dossiers et chemins

Le **répertoire de travail** (*working directory*) d’une tâche IA est le répertoire que le
runner désigne au harness par un chemin absolu sur la machine d’exécution. Il délimite le
périmètre de travail de la tâche et sert de base aux chemins relatifs. Le mode d’autorisation
du harness et les droits du compte d’exécution régissent les accès. Les tours d’une
conversation libre reçoivent aussi un répertoire de travail.

Le **dossier de la tâche** (*task folder*) se configure dans `settings.folder` au moyen d’un
DCMS link ou d’une expression comme `{{boardFolder}}` ou `{{workflowFolder}}`. Le runner évalue l’expression au
lancement d’une tâche IA. `/` désigne le DCMS root. Une valeur vide laisse le réglage
indéfini. Une tâche humaine peut aussi désigner un dossier dans Dashboard.
Voir les [chemins DCMS](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms-development/references/document-store.md).

Le **dossier de la conversation** (*conversation folder*) est fixé à la création de la
conversation. Les métadonnées et les événements de début de tour utilisent le champ
`folder` sous la forme d’un chemin normalisé relatif au DCMS root. La chaîne vide
représente le DCMS root. Avant chaque tour, le runner résout ce chemin et suit les liens
symboliques pour obtenir le répertoire de travail.

Avec un DCMS root à `/srv/kiao`, un lien de tâche `/docs` peut ainsi donner le chemin de
conversation `docs` et le répertoire de travail `/srv/kiao/docs`.

## Compatibility of working-directory fields

The task setting is `settings.folder`, the stored conversation field is `folder`, and the execution trace field is `workDir`. The runner resolves the folder on its host and gives the harness an absolute working directory.
