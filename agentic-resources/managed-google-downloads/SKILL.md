---
name: managed-google-downloads
description: Utiliser google_downloads via le socket M3 pour les opérations accordées au profil.
---

# Google Downloads · accès contrôlé

Depuis la racine de ce skill, appelle le client avec une opération et une ressource JSON.

```sh
python3 scripts/client.py google_downloads.go_archive.read '{"type": "distribution", "id": "go1.27.4.linux-amd64.tar.gz", "sha256": "972514b1d1f17c95bf421a8dd7cec16cf8411a083caae9b7c795a51c8c43d5ce"}' --output resultat
```

Le shell peut envoyer la même enveloppe en HTTP.

```sh
curl --disable --fail-with-body --unix-socket "$KIAO_CHANNEL_SOCKET" \
  --json '{"integration": "google-downloads", "operation": "google_downloads.go_archive.read", "resource": {"type": "distribution", "id": "go1.27.4.linux-amd64.tar.gz", "sha256": "972514b1d1f17c95bf421a8dd7cec16cf8411a083caae9b7c795a51c8c43d5ce"}, "parameters": {}}' \
  http://localhost/delegate/http --output resultat
```

Les [exemples](examples/calls.json) donnent une enveloppe par opération. Utilise les
valeurs accordées par le profil. Pour un artefact, le client vérifie le SHA-256
puis remplace le fichier indiqué à `--output`. Un refus se lit sur stderr.

[Installation et recette](README.md)
