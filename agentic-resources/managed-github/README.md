---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# GitHub · accès contrôlé

Organisation/propriétaire + dépôt exact, numéro du ticket ; pour un binaire : dépôt, tag, nom et empreinte approuvés.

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

La connexion de lecture va à `https://api.github.com` avec un bearer de
lecture Issues. [Référence GitHub Issues](https://docs.github.com/en/rest/issues/issues)
Le téléchargement vise le service d’artefacts et le [pin PlantUML](examples/plantuml.json).
Sur le serveur, nourris le cache avec la procédure `stage_pinned_plantuml`
du projet et rends le JAR lisible au service HTTPS. Le worker renvoie le JAR
uniquement si son empreinte complète correspond à celle du profil.

Les cas de recette se lancent avec `python3 -m unittest discover -s tests`.
Les réponses amont et leurs projections attendues sont dans [cases.json](tests/cases.json).
