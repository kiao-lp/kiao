---
name: managed-searxng
description: Utiliser searxng via le socket M3 pour les opérations accordées au profil.
---

# SearXNG · accès contrôlé

Depuis la racine de ce skill, appelle le client avec une opération et une ressource JSON.

```sh
python3 scripts/client.py searxng.search '{"type": "recherche", "q": "documentation", "language": "fr", "engines": "wikipedia", "page": 1}'
```

Le shell peut envoyer la même enveloppe en HTTP.

```sh
curl --disable --fail-with-body --unix-socket "$KIAO_CHANNEL_SOCKET" \
  --json '{"integration": "searxng", "operation": "searxng.search", "resource": {"type": "recherche", "q": "documentation", "language": "fr", "engines": "wikipedia", "page": 1}, "parameters": {}}' \
  http://localhost/delegate/http
```

Les [exemples](examples/calls.json) donnent une enveloppe par opération. Utilise les
valeurs accordées par le profil. Pour un artefact, le client vérifie le SHA-256
puis remplace le fichier indiqué à `--output`. Un refus se lit sur stderr.

[Installation et recette](README.md)
