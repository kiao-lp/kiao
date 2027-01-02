---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# VPS Deploy · accès contrôlé

Hôte du déploiement, répertoire de staging et version/artéfact, sauvegarde de la base et unité installée.

Importe le commit avec `worker http-broker import DEPOT COMMIT`, approuve la
révision retournée, puis associe l’opération et la ressource exacte à une
connexion HTTPS nommée dans les droits HTTP du profil. Le skill APM livre le
client Python 3.11+ et les enveloppes de référence.

## Service HTTPS de confiance

Démarre `provider/gateway.py --help` dans un processus séparé, administré par
le propriétaire, avec sa configuration, son certificat et son jeton privés.
[provider.json](examples/provider.json) illustre la configuration. La connexion
du worker utilise le type indiqué dans le manifeste, le schéma `bearer` et
l’origine HTTPS du service. Le jeton du service et les accès fournisseur
restent chez l’exploitant. Les routes nommées ne reçoivent que les ressources
déclarées. Un identifiant sans correspondance reçoit 404.

Configure les commandes de sauvegarde, staging et installation de ton site
sous forme de listes argv fixes. Le service exige un succès de l’étape précédente
pour la même version et empreinte de lot. Donne au compte du service l’accès
au lot déjà assemblé, à un fichier d’état privé et à la cible SSH prévue.
Les procédures d’exploitation doivent pouvoir reprendre une étape interrompue.

Les cas de recette se lancent avec `python3 -m unittest discover -s tests`.
Les réponses amont et leurs projections attendues sont dans [cases.json](tests/cases.json).
