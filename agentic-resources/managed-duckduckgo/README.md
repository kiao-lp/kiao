---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# DuckDuckGo · accès contrôlé

Recherche sur le moteur convenu, région, limite et droits indépendants pour lire une page résultat.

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

Installe `provider/requirements.txt`. Affecte un identifiant distinct à toute page
à lire. Un résultat de recherche fournit un lien et un extrait. Une lecture de
page exige son propre droit et une URL enregistrée par l’exploitant.

Les cas de recette se lancent avec `python3 -m unittest discover -s tests`.
Les réponses amont et leurs projections attendues sont dans [cases.json](tests/cases.json).
