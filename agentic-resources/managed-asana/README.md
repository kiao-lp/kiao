---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Asana · accès contrôlé

Workspace/projet/GID de tâche. Prouver l’appartenance réelle via memberships.project.gid ou accorder le GID exact. Gérer les tâches multi-projets sans révéler les autres appartenances.

Importe le commit avec `worker http-broker import DEPOT COMMIT`, approuve la
révision retournée, puis associe l’opération et la ressource exacte à une
connexion HTTPS nommée dans les droits HTTP du profil. Le skill APM livre le
client Python 3.11+ et les enveloppes de référence.


Dans **Tools → Credential Store → Asana · Managed access**, ouvre **Create a token
in Asana**, crée un jeton d’accès personnel et colle sa valeur dans **Personal access
token**. Après l’enregistrement, **More actions → Test connection** affiche le compte
reconnu par Asana. [Console Asana](https://app.asana.com/0/my-apps)

La connexion va à `https://app.asana.com`. Le profil accorde le GID exact de chaque
tâche à lire. Le résultat contient `gid`, `name` et `completed`.
[Référence Asana](https://developers.asana.com/reference/gettask)

Les cas de recette se lancent avec `python3 -m unittest discover -s tests`.
Les réponses amont et leurs projections attendues sont dans [cases.json](tests/cases.json).
