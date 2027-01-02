---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Google Downloads · accès contrôlé

Distribution Go (OS, architecture, version) ou version des command-line tools Android, nom et taille/digest.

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

Prépare l’archive Go et sa somme officielle de `dl.google.com/go/`,
ainsi que le ZIP Android et son SHA-256 de référence. L’origine de la
connexion est le cache HTTPS de confiance. Le client reçoit les octets
uniquement pour le couple nom/empreinte accordé. Le paquet ne lance aucune
installation.

Les cas de recette se lancent avec `python3 -m unittest discover -s tests`.
Les réponses amont et leurs projections attendues sont dans [cases.json](tests/cases.json).
