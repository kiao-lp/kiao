---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Playwright · accès contrôlé

Site, parcours et données de page accordés ; les sous-requêtes et changements de destination sont eux aussi bornés.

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

Installe `provider/requirements.txt` et le navigateur avec
`python3 -m playwright install chromium`. Chaque parcours fixe l’origine,
la page, le sélecteur de consentement et le sélecteur du contenu. L’exploitant
peut limiter la sortie réseau de ce service aux origines du parcours.

Les cas de recette se lancent avec `python3 -m unittest discover -s tests`.
Les réponses amont et leurs projections attendues sont dans [cases.json](tests/cases.json).
