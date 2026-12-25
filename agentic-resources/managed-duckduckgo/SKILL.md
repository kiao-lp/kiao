---
name: managed-duckduckgo
description: Utiliser duckduckgo via le socket M3 pour les opérations accordées au profil.
---

# DuckDuckGo · accès contrôlé

Depuis la racine de ce skill, appelle le client avec une opération et une ressource JSON.

```sh
python3 scripts/client.py duckduckgo.search '{"type": "search", "id": "documentation"}'
```

Le shell peut envoyer la même enveloppe en HTTP.

```sh
curl --disable --fail-with-body --unix-socket "$KIAO_CHANNEL_SOCKET" \
  --json '{"integration": "duckduckgo", "operation": "duckduckgo.search", "resource": {"type": "search", "id": "documentation"}, "parameters": {}}' \
  http://localhost/delegate/http
```

Les [exemples](examples/calls.json) donnent une enveloppe par opération. Utilise les
valeurs accordées par le profil. Pour un artefact, le client vérifie le SHA-256
puis remplace le fichier indiqué à `--output`. Un refus se lit sur stderr.

[Installation et recette](README.md)
