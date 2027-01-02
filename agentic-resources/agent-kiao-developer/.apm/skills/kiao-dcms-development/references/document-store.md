---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# DCMS documents, paths and store scope

## Document et contenu

Un **document** est un artefact informationnel identifiable et persisté, créé, reçu,
assemblé ou manipulé. Un **contenu** est une unité informationnelle identifiable et
structurée, destinée à être publiée ou diffusée.

Le document est le concept central de DCMS. Il peut prendre la forme d'une note, d'un fichier
de code source, d'un modèle ou d'un média. Une base de connaissances repose elle aussi sur des
documents et leurs relations.

La présentation des usages peut énumérer les bases de documents, de code source ou de
connaissances. Dans les descriptions opérationnelles et techniques, « document » désigne
l'ensemble de ces artefacts. « Contenu » précise une destination de publication ou de diffusion.

## DCMS root

Employer **DCMS root** dans la documentation, l’interface et le code pour désigner le
répertoire choisi comme racine du dépôt documentaire. La racine du dépôt Git,
l’état opérationnel et le [répertoire de travail](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md#dossiers-et-chemins)
peuvent partager ce chemin. Ils gardent chacun leur fonction.

Les chemins de l’API sont relatifs au DCMS root. Les outils qui travaillent sur la machine
du worker utilisent son chemin absolu. L’état opérationnel se trouve par défaut sous cette racine.

Pour un nouveau déploiement, utiliser `KIAO_WORKER_DCMS_ROOT`. Une valeur non vide est
prioritaire sur `KIAO_WORKER_ROOT_PATH`. La réponse de `/storeInfo` expose le champ `rootPath`. Voir la [configuration du worker](/operation/worker/docs/configuration.md).

## DCMS link

Un **DCMS link** désigne un document ou un dossier. Il commence par un seul `/` et se
résout depuis le DCMS root. Par exemple, `/docs/guide.md` désigne un document, `/docs`
un dossier et `/` le DCMS root lui-même. L’action **Copy DCMS link** copie ce lien.

Le préfixe `/hybridflow/boards` et ses descendants sont réservés aux **Hybridflow links**.
Ils ouvrent des panneaux et restent inchangés lors du renommage ou de la suppression
d’un document. Voir les [liens Hybridflow](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/interactions.md#hybridflow-links).

Un DCMS link peut servir de destination Markdown ou de valeur dans un champ structuré,
comme `members` ou `contents[].path` dans une unité et `settings.folder` dans Hybridflow.
Les schémas `unit::` et `template::` peuvent porter un DCMS link après leur préfixe.
La forme du DCMS link est indépendante de l’origine web et du point de montage de Dashboard.
Dans une destination Markdown ordinaire, un espace s’écrit `%20`. Un fragment peut cibler
un titre ou un passage. Les champs structurés suivent la convention de leur format.
Pour convertir un chemin d’API en lien DCMS et inversement, utiliser `dcmsLinkOf` et
`storePathOf` de `kiao-worker/utils`.

| Forme | Exemple | Base de résolution |
| --- | --- | --- |
| DCMS link | `/docs/guide.md` | DCMS root |
| Lien Markdown relatif au document | `docs/guide.md` | Dossier du document qui contient le lien |
| Chemin d’API de fichiers (`FileDto.path`) | `docs/guide.md` | DCMS root |
| URL Dashboard | `https://example.com/dashboard/docs/guide.md` | Origine et point de montage indiqués dans l’URL |
| Chemin absolu sur la machine du worker | `/srv/kiao/docs/guide.md` | Racine du système de fichiers du worker |

## `.kiao-files`

Le responsable du dépôt peut exclure des chemins des migrations, des mises à jour
de liens ou de la recherche automatique. Une exclusion limite un traitement.
Elle ne change ni la nature du document, ni la possibilité de cibler directement son dossier.

Use `.kiao-files` to exclude dependencies, build outputs or nested checkouts from
automatic passes. Each migration also checks its target format.

It can sit in **any directory**, and covers that directory and everything below it — so a repository
living inside a store carries its own next to its `.gitignore`, and a store that is several
unrelated repositories, or no repository at all, is still declared correctly. A nested file adds to
what its ancestors said; nothing can re-include what an ancestor excluded.

worker seeds one at the DCMS root on first start, with the common machinery names **already
in force** — unlike the `migration-ignore` it replaces, which was seeded fully commented out. The
asymmetry is deliberate: a migration that rewrites too much costs a restore from git, while an
exclusion that is too broad costs some links not being updated. Only the first is worth making an
operator opt in to. Once the file exists it is the operator's, and the service never rewrites it.
A root that cannot be written keeps the defaults in memory, so a read-only store is bounded too.
Only `.git` and the worker's state directory
are hard-wired exclusions in the worker's walks; those remain excluded whatever the declaration says.

The link fixer reads every scannable file on every rename and delete; search reads every eligible
file below the requested folder. Excluding dependencies and build trees bounds that work,
particularly on bind mounts where filesystem calls cross a host boundary.

The runner cannot enforce any of it — a migration is a Node script with full filesystem access.
Normal startup logs the declarations; scripts must report their own scope, and the helpers honour it:
`scan()` skips declared files and does not descend into declared directories, and `loadIgnore()`
gives a hand-rolled walk the same matcher. Nothing names the file to a script any more: it has a
fixed name at a known place, so `KIAO_DATA_ROOT` locates the declarations. The matcher also excludes
the configured state directory and its physical location. If state is inside the DCMS root, the
matcher excludes the installed `agentic-packages/` directory.

### Three concerns, declared separately

Three things walk a store on their own, and a folder can be out of bounds for one and not the
others:

| Section | Bounds |
| --- | --- |
| *(before any section)* | all of them |
| `[migration]` | file-store migrations |
| `[refactor]` | link updates after a rename or a delete (worker's link fixer) |
| `[search]` | search, and the scope a delete reports before it asks for confirmation |

The first two rewrite files nobody asked them to touch. `[search]` does not: it bounds the walks
that answer a question about one folder by reading everything under it, where an undeclared build
tree or network mount costs time and a useless answer rather than a restore from git. It is named
for search because that is what an operator whose store has become slow goes looking for; the delete
scope rides with it because it is the same walk into the same folder nobody meant to include. Only
worker consumes it — a migration is not a search — but a rule written before any section
bounds it, which is why a store that already declared its `node_modules` gets a faster search
without editing anything.

**A folder that is excluded is still walked when it is the folder that was named.** A search of a
declared `vendor/` searches it, a delete of it describes it in full, and a migration pointed at it
by hand is the operator's business; the exclusion keeps a pass out of the folders nobody pointed it
at, not out of the one that was pointed at. That is what keeps an exclusion from becoming a folder
nobody can ever look inside — the rest of the declaration still applies within it.

An unknown section is parsed and never consulted, so a later consumer can be added without breaking
a service that predates it.

### Syntax

A deliberately small subset of `.gitignore`:

| | |
| --- | --- |
| `# comment`, blank line | not a pattern |
| `node_modules` | no `/` in the pattern: matches at **any depth** |
| `build/generated` | contains a `/`: **anchored** at the declaring folder |
| `vendor/` | a trailing slash is decoration — the same rule as `vendor` |
| `/vendor` | a leading slash is what anchors |
| `*.generated.json` | `*` matches within **one** path segment — there is no `**` |
| `.*` | how a declaration excludes dot-directories |
| any directory match | covers everything under it |
| `/` alone | covers the whole folder: nothing in it is content |

There is **no negation** (`!`) and no character class. Matching is case-sensitive, and paths are
compared relative to the declaring folder, with forward slashes.

The grammar is read by two implementations — [`lib/kiao-fs.js`](/migrations/lib/kiao-fs.js), and
[`internal/files/scope/kiaofiles.go`](/operation/worker/internal/files/scope/kiaofiles.go)
in worker, which bounds the link fixer, search and the delete scope with it.
They are pinned to each other by a shared table of cases,
[`test/kiao-files-corpus.json`](/migrations/test/kiao-files-corpus.json), that both test suites read. **A change
to the grammar goes there first.**

### The worked example: this repository

The [checkout declaration](/.kiao-files) protects fixtures and authored architecture
documents from startup migrations. It allows renames to repair links in documentation
while keeping fixture assertions intact. Fixtures remain searchable.

Reuse the shape for any store that is not purely content:

```
# A mixed store: units and notes are content, the rest is a source tree.
node_modules
vendor/
exchange/

[refactor]
samples

[search]
# A network mount: searching it from the root would go out over the wire. Searched directly,
# it still answers.
archive
```

### Migrating from `migration-ignore`

The declaration used to be `<state-path>/migration-ignore`, inside the service's own state
directory, and answered for migrations alone. worker converts a store on first start: it
writes `.kiao-files` with the defaults, appends the legacy patterns verbatim under `[migration]`,
and removes the old file — a declaration nothing reads any more is a file someone will keep editing.
Both steps are logged, with both paths. A store that has not been converted yet is still honoured as
it stands, so a migration run by hand on one behaves the same.

## Store-owned documents

Each store has its own [shared configuration](config-documents.md) under
`kiao-user-config/`, including value providers and templates. Runtime state and display
preferences have separate lifetimes. Ordinary documents can live anywhere in the store.

`tags.json` is an ordered list of `{label, color}` entries. Consumers store tag words on documents. A word absent from the catalogue displays in neutral grey. The colour is stored as a hex value.

`pdf-themes/*.json` provides export themes. The filename is identity and `label` names the menu entry. Dashboard loads themes on menu opening, skips invalid or unreadable themes, and offers neutral export. CSS properties, CSS text and header HTML style the print tab. Template placeholders supply the escaped title and date. Worker restores delivered defaults by filename at startup. A custom theme uses its own filename.
