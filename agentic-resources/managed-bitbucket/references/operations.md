---
document:
  status: DRAFT
  role: DERIVED
  provenance: Matrice M1, contrat fournisseur et recettes du paquet.
---

# Opérations Bitbucket

Un droit M3 associe le reçu approuvé, l’opération, la ressource **exacte** et la connexion. Le propriétaire fixe les valeurs de chaque paramètre fourni avec `parameterValues`. Utiliser les exemples de formes et de requêtes dans [recette.json](../tests/recette.json), le contrat OpenAPI et [le manifeste](../kiao-broker.json). Les recettes rejouent des requêtes historiques déclarées avec des données locales. Les champs publics sont la projection commune retenue. Chaque candidat illustre des variantes bornées d’usages historiques. Les filtres, formats et champs supplémentaires demandent une révision et une recette dédiées.

Un droit fixe le workspace, le dépôt et, pour une PR, son numéro. Les écritures de recette approuvent les valeurs exactes de branche et de corps. Le courtier suit au plus trois pages avec des liens HTTPS préservant le dépôt et les filtres. Une liste de pipelines porte sur une branche exacte. Le lancement exige son propre droit.

| Opération | Usage M1 | Méthode |
| --- | --- | --- |
| `bitbucket.workspace.get` | `workspace get` | GET |
| `bitbucket.workspace.members` | `workspace members` | GET |
| `bitbucket.workspace.projects` | `workspace projects` | GET |
| `bitbucket.repo.get` | `repo get` | GET |
| `bitbucket.repo.list` | `repo list` | GET |
| `bitbucket.branch.get` | `branch get` | GET |
| `bitbucket.branch.list` | `branch list` | GET |
| `bitbucket.tag.get` | `tag get` | GET |
| `bitbucket.tag.list` | `tag list` | GET |
| `bitbucket.commit.list` | `commit list` | GET |
| `bitbucket.commit.get` | `commit get` | GET |
| `bitbucket.commit.statuses` | `commit statuses` | GET |
| `bitbucket.pr.list` | `pr list` | GET |
| `bitbucket.pr.get` | `pr get` | GET |
| `bitbucket.pr.state` | `carte Bitbucket PR Status / bitbucket-status GET pullrequests/{id}` | GET |
| `bitbucket.pr.create` | `pr create` | POST |
| `bitbucket.pr.update` | `pr update` | PUT |
| `bitbucket.pr.statuses` | `pr statuses` | GET |
| `bitbucket.pr.comments` | `pr comments` | GET |
| `bitbucket.pr.comment` | `pr comment` | POST |
| `bitbucket.pr.approve` | `pr approve` | POST |
| `bitbucket.pr.request_changes` | `pr request-changes` | POST |
| `bitbucket.pr.decline` | `pr decline` | POST |
| `bitbucket.pipeline.list` | `pipeline list` | GET |
| `bitbucket.pipeline.run` | `pipeline run` | POST |

## Opérations du lot A reprises avec R2

Un droit approuve le dépôt, le run et éventuellement le step parmi les UUID canoniques. Les redirections sont épinglées dans le droit du propriétaire. Pour une fusion asynchrone, les deux droits portent sur la même PR, la même connexion et le hash attendu. Le suivi prend un handle de la session et effectue au plus trois GET. Après un 202, conserver ce handle et relire la PR à l’issue du suivi.

| Opération | Usage M1 | Route |
| --- | --- | --- |
| `bitbucket.workspace.list` | `workspace list` | `GET /2.0/user/workspaces` |
| `bitbucket.pr.diffstat` | `pr diffstat` | `GET /2.0/repositories/{workspace}/{repo}/pullrequests/{pr}/diffstat` |
| `bitbucket.pr.diff` | `pr diff` | `GET /2.0/repositories/{workspace}/{repo}/pullrequests/{pr}/diff` |
| `bitbucket.pr.diff_download` | `pr diff --output FILE` | `GET /2.0/repositories/{workspace}/{repo}/pullrequests/{pr}/diff` |
| `bitbucket.pr.unapprove` | `pr unapprove` | `DELETE /2.0/repositories/{workspace}/{repo}/pullrequests/{pr}/approve` |
| `bitbucket.pr.clear_request_changes` | `pr clear-request-changes` | `DELETE /2.0/repositories/{workspace}/{repo}/pullrequests/{pr}/request-changes` |
| `bitbucket.pr.merge` | `pr merge` | `POST /2.0/repositories/{workspace}/{repo}/pullrequests/{pr}/merge` |
| `bitbucket.pr.merge_status` | `api get LOCATION après pr merge (202)` | `GET /2.0/repositories/{workspace}/{repo}/pullrequests/{pr}/merge/task-status/{task}` |
| `bitbucket.pipeline.get` | `pipeline get` | `GET /2.0/repositories/{workspace}/{repo}/pipelines/{run}` |
| `bitbucket.pipeline.steps` | `pipeline steps` | `GET /2.0/repositories/{workspace}/{repo}/pipelines/{run}/steps` |
| `bitbucket.pipeline.log` | `pipeline log` | `GET /2.0/repositories/{workspace}/{repo}/pipelines/{run}/steps/{step}/log` |
| `bitbucket.pipeline.log_download` | `pipeline log --output FILE` | `GET /2.0/repositories/{workspace}/{repo}/pipelines/{run}/steps/{step}/log` |
| `bitbucket.pipeline.stop` | `pipeline stop` | `POST /2.0/repositories/{workspace}/{repo}/pipelines/{run}/stopPipeline` |
| `bitbucket.commit.build_state` | `carte Bitbucket Commit Status / bitbucket-status GET commit/{hash}/statuses` | `GET /2.0/repositories/{workspace}/{repo}/commit/{commit}/statuses` |

[API fournisseur](https://developer.atlassian.com/cloud/bitbucket/rest/)

## Rejouer la recette

Depuis le dossier du paquet, lancer `tests/verify-apm.sh "$PWD" "$(command -v apm)"` avec APM 0.39.1 pour vérifier l’installation indépendante.

Pour comparer les échanges avec un ancien client, indiquer dans `archive` le dossier de référence à tester et lancer `tests/verify.sh ../../operation/worker "$archive"`. Les tests rejouent les requêtes via les clients historiques vers des services TLS locaux et passent les nouveaux contrats par le socket R2. Les mutations sont comptées et suivies d’une relecture sur le témoin.

Définir `KIAO_TEST_BROKER_IMAGE` avec le digest de l’image de recette pour jouer aussi les exemples autorisé et refusé dans Codex et dans un System Script isolés. L’inférence de la carte AI utilise un témoin local.
