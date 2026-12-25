---
name: managed-vps-deploy
description: Utiliser vps_deploy via le socket M3 pour les opérations accordées au profil.
---

# VPS Deploy · accès contrôlé

Depuis la racine de ce skill, appelle le client avec une opération et une ressource JSON.

```sh
python3 scripts/client.py vps_deploy.database.backup '{"type": "deployment", "id": "recette-v1.2.3"}'
```

Le shell peut envoyer la même enveloppe en HTTP.

```sh
curl --disable --fail-with-body --unix-socket "$KIAO_CHANNEL_SOCKET" \
  --json '{"integration": "vps-deploy", "operation": "vps_deploy.database.backup", "resource": {"type": "deployment", "id": "recette-v1.2.3"}, "parameters": {}}' \
  http://localhost/delegate/http
```

Les [exemples](examples/calls.json) donnent une enveloppe par opération. Utilise les
valeurs accordées par le profil. Pour un artefact, le client vérifie le SHA-256
puis remplace le fichier indiqué à `--output`. Un refus se lit sur stderr.

[Installation et recette](README.md)
