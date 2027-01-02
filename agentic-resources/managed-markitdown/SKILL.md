---
name: managed-markitdown
description: Utiliser markitdown via le socket M3 pour les opérations accordées au profil.
---

# MarkItDown · accès contrôlé

Depuis la racine de ce skill, appelle le client avec une opération et une ressource JSON.

```sh
python3 scripts/client.py markitdown.document.read_for_conversion '{"type": "document", "id": "export-docx"}'
```

Le shell peut envoyer la même enveloppe en HTTP.

```sh
curl --disable --fail-with-body --unix-socket "$KIAO_CHANNEL_SOCKET" \
  --json '{"integration": "markitdown", "operation": "markitdown.document.read_for_conversion", "resource": {"type": "document", "id": "export-docx"}, "parameters": {}}' \
  http://localhost/delegate/http
```

Les [exemples](examples/calls.json) donnent une enveloppe par opération. Utilise les
valeurs accordées par le profil. Pour un artefact, le client vérifie le SHA-256
puis remplace le fichier indiqué à `--output`. Un refus se lit sur stderr.

[Installation et recette](README.md)
