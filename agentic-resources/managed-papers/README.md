---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Papers · accès contrôlé

Source bibliographique identifiée, recherche bornée, identifiant de publication (DOI/ID natif), copie et accès au texte autorisés par source. Chaque origine de repli a son propre droit.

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

Installe `provider/requirements.txt` et Poppler (`pdftotext`). Une recherche
multi-source fixe une liste de sources côté service et une limite par source.
Une lecture ou un téléchargement utilise une copie de PDF que l’exploitant a
le droit de distribuer. Prépare une route séparée par source et par copie.
Le choix d’un repli se fait parmi ces routes autorisées. Les clés IEEE et
ACM, lorsqu’elles sont configurées, appartiennent au processus Paper Search.
[Exemples de configuration des sources](examples/provider.json)

Les cas de recette se lancent avec `python3 -m unittest discover -s tests`.
Les réponses amont et leurs projections attendues sont dans [cases.json](tests/cases.json).
