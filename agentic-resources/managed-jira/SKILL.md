---
name: managed-jira
description: Exécuter les opérations Jira approuvées sur le socket privé du courtier HTTP KIAO.
---

# Jira · accès contrôlé

Utiliser [scripts/appel.sh](scripts/appel.sh) dans une tâche AI isolée ou un System Script muni du profil R2. Le client lit l’enveloppe JSON sur stdin et appelle le socket indiqué par `KIAO_CHANNEL_SOCKET`. Il renvoie la projection JSON du courtier et quitte avec un code non nul si l’appel échoue.

Depuis le dossier du skill, avec les droits de recette du propriétaire.

```sh
sh scripts/appel.sh < examples/autorise.json
sh scripts/appel.sh < examples/hors-perimetre.json
```

Accorder séparément le projet et chaque ticket. Les JQL de recette sont des filtres complets de projet inscrits dans le droit. Les recherches à jeton refusent une réponse incomplète. Les vues de ticket exposent des champs fixés au contrat. Pour les commentaires, inscrire le corps et l’audience exacts dans le droit.

Pour trouver les paramètres et les exemples, lire [le mode d’emploi](references/operations.md). Après un résultat incertain d’une écriture, relire la ressource avant de soumettre une autre mutation.

Les exemples [lien de couverture](examples/xray-jira-link.json) et [édition du défaut](examples/xray-jira-edit.json) utilisent des droits Jira séparés pour le témoin Xray. Un acquittement vide termine la requête. Relire le ticket pour observer l’état. Pour télécharger une pièce, passer l’enveloppe à `python3 scripts/bytes.py --output export.csv`.
