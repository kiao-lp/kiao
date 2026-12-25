---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# SearXNG · accès contrôlé

Instance SearXNG désignée, recherche, filtres/moteurs et pages bornés.

Importe le commit avec `worker http-broker import DEPOT COMMIT`, approuve la
révision retournée, puis associe l’opération et la ressource exacte à une
connexion HTTPS nommée dans les droits HTTP du profil. Le skill APM livre le
client Python 3.11+ et les enveloppes de référence.


Configure une connexion anonyme sur l’instance HTTPS où `format=json`
est activé. Accorde un ensemble exact de recherche, langue, moteurs et page.
[Référence SearXNG](https://docs.searxng.org/dev/search_api.html)

Les cas de recette se lancent avec `python3 -m unittest discover -s tests`.
Les réponses amont et leurs projections attendues sont dans [cases.json](tests/cases.json).
