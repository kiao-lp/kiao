---
document:
  status: DRAFT
  role: DERIVED
  provenance: Matrice M1, contrat fournisseur et recettes du paquet.
---

# Opérations Jira

Un droit M3 associe le reçu approuvé, l’opération, la ressource **exacte** et la connexion. Le propriétaire fixe les valeurs de chaque paramètre fourni avec `parameterValues`. Utiliser les exemples de formes et de requêtes dans [recette.json](../tests/recette.json), le contrat OpenAPI et [le manifeste](../kiao-broker.json). Les recettes rejouent des requêtes historiques déclarées avec des données locales. Les champs publics sont la projection commune retenue. Chaque candidat illustre des variantes bornées d’usages historiques. Les filtres, formats et champs supplémentaires demandent une révision et une recette dédiées.

Accorder séparément le projet et chaque ticket. Les JQL de recette sont des filtres complets de projet inscrits dans le droit. Les recherches de la première recette refusent une réponse incomplète. Les vues de ticket exposent des champs fixés au contrat. Pour les commentaires, inscrire le corps et l’audience exacts dans le droit.

| Opération | Usage M1 | Méthode |
| --- | --- | --- |
| `jira.issue.get` | `issue get` | GET |
| `jira.issue.details` | `issue get --fields <champs métier approuvés>` | GET |
| `jira.issue.search` | `issue search` | POST |
| `jira.issue.create` | `issue create` | POST |
| `jira.issue.edit` | `issue edit` | PUT |
| `jira.issue.transitions` | `issue transitions` | GET |
| `jira.issue.edit_field` | `issue edit-field` | GET |
| `jira.issue.link_types` | `issue link-types` | GET |
| `jira.comment.get` | `comment get` | GET |
| `jira.comment.create` | `comment create` | POST |
| `jira.comment.edit` | `comment edit` | PUT |
| `jira.project.get` | `project get` | GET |
| `jira.project.list` | `project list` | GET |
| `jira.project.types` | `project types` | GET |
| `jira.project.create_fields` | `project create-fields` | GET |
| `jira.project.components` | `project components` | GET |
| `jira.project.versions` | `project versions` | GET |
| `jira.field.search` | `field search` | GET |
| `jira.user.me` | `user me` | GET |
| `jira.user.search` | `user search` | GET |
| `jira.filter.get` | `filter get` | GET |
| `jira.board.get` | `board get` | GET |
| `jira.board.issues` | `board issues` | GET |
| `jira.board.backlog` | `board backlog` | GET |
| `jira.sprint.issues` | `sprint issues` | GET |
| `jira.sprint.list` | `sprint list` | GET |
| `jira.sprint.get` | `sprint get` | GET |
| `jira.sprint.create` | `sprint create` | POST |
| `jira.sprint.edit` | `sprint edit` | POST |
| `jira.worklog.get` | `worklog get` | GET |
| `jira.worklog.add` | `worklog add` | POST |
| `jira.attachment.list` | `attachment list` | GET |
| `jira.request.comment.create` | `commentaire de demande Service Management, public ou interne` | POST |

## Opérations du lot A reprises avec R2

Les écritures relisent les identités accordées et vérifient le projet avant l’envoi. Un acquittement vide signale que Jira a accepté l’écriture. Relire l’état métier après l’appel. Les déplacements de sprint utilisent un lot exact de deux tickets approuvés. Les schémas ADF et les audiences admises sont déclarés dans le contrat. Le téléchargement exige l’empreinte de la pièce et sa présence sur le ticket.

| Opération | Usage M1 | Route |
| --- | --- | --- |
| `jira.issue.assign` | `issue assign` | `PUT /rest/api/3/issue/{key}/assignee` |
| `jira.issue.transition` | `issue transition` | `POST /rest/api/3/issue/{key}/transitions` |
| `jira.issue.link` | `issue link` | `POST /rest/api/3/issueLink` |
| `jira.watcher.add` | `api POST /rest/api/3/issue/{issue}/watchers` | `POST /rest/api/3/issue/{key}/watchers` |
| `jira.sprint.move` | `sprint move` | `POST /rest/agile/1.0/sprint/{sprint}/issue` |
| `jira.sprint.backlog` | `sprint backlog` | `POST /rest/agile/1.0/backlog/issue` |
| `jira.attachment.upload` | `attachment upload` | `POST /rest/api/3/issue/{key}/attachments` |
| `jira.attachment.download` | `attachment download` | `GET /rest/api/3/attachment/content/{attachment}` |
| `jira.comment.list` | `comment list` | `GET /rest/api/3/issue/{key}/comment` |
| `jira.worklog.list` | `worklog list` | `GET /rest/api/3/issue/{key}/worklog` |
| `jira.issue.changelog` | `api GET /rest/api/3/issue/{issue}/changelog` | `GET /rest/api/3/issue/{key}/changelog` |
| `jira.issue.description` | `issue get --fields description avec --raw (ADF)` | `GET /rest/api/3/issue/{key}` |
| `jira.issue.links` | `issue get --fields issuelinks` | `GET /rest/api/3/issue/{key}` |
| `jira.filter.list` | `filter list` | `GET /rest/api/3/filter/search` |
| `jira.board.list` | `board list` | `GET /rest/agile/1.0/board` |
| `jira.priority.search` | `api GET /rest/api/3/priority/search` | `GET /rest/api/3/priorityscheme/{scheme}/priorities` |

[API fournisseur](https://developer.atlassian.com/cloud/jira/platform/rest/v3/)

## Rejouer la recette

Depuis le dossier du paquet, lancer `tests/verify-apm.sh "$PWD" "$(command -v apm)"` avec APM 0.39.1 pour vérifier l’installation indépendante.

Pour comparer les échanges avec un ancien client, indiquer dans `archive` le dossier de référence à tester et lancer `tests/verify.sh ../../operation/worker "$archive"`. Les tests rejouent les requêtes via les clients historiques vers des services TLS locaux et passent les nouveaux contrats par le socket R2. Les mutations sont comptées et suivies d’une relecture sur le témoin.

Définir `KIAO_TEST_BROKER_IMAGE` avec le digest de l’image de recette pour jouer aussi les exemples autorisé et refusé dans Codex et dans un System Script isolés. L’inférence de la carte AI utilise un témoin local.
