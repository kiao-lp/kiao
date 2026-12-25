---
name: managed-bitbucket
description: Exécuter les opérations Bitbucket approuvées sur le socket privé du courtier HTTP KIAO.
---

# Bitbucket · accès contrôlé

Utiliser [scripts/appel.sh](scripts/appel.sh) dans une tâche AI isolée ou un System Script muni du profil R2. Le client lit l’enveloppe JSON sur stdin et appelle le socket indiqué par `KIAO_CHANNEL_SOCKET`. Il renvoie la projection JSON du courtier et quitte avec un code non nul si l’appel échoue.

Depuis le dossier du skill, avec les droits de recette du propriétaire.

```sh
sh scripts/appel.sh < examples/autorise.json
sh scripts/appel.sh < examples/hors-perimetre.json
```

Un droit fixe le workspace, le dépôt et, pour une PR, son numéro. Les écritures de recette approuvent les valeurs exactes de branche et de corps. Le courtier suit au plus trois pages avec des liens HTTPS préservant le dépôt et les filtres. Une liste de pipelines porte sur une branche exacte. Le lancement exige son propre droit.

Pour trouver les paramètres et les exemples, lire [le mode d’emploi](references/operations.md). Après un résultat incertain d’une écriture, relire la ressource avant de soumettre une autre mutation.

Pour un aperçu, passer l’enveloppe à `python3 scripts/bytes.py --head 8192` pour un diff ou `--tail 8192` pour un log. Un téléchargement exige le droit correspondant et `--output FICHIER`. Le choix implicite d’un step utilise `--implicit-step`, avec un droit de lecture des steps en plus du droit sur le log.
