---
name: managed-google-speech
description: Utiliser google_speech via le socket M3 pour les opérations accordées au profil.
---

# Google Speech · accès contrôlé

Depuis la racine de ce skill, appelle le client avec une opération et une ressource JSON.

```sh
python3 scripts/client.py google_speech.speech.synthesize '{"type": "utterance", "id": "export-fr"}'
```

Le shell peut envoyer la même enveloppe en HTTP.

```sh
curl --disable --fail-with-body --unix-socket "$KIAO_CHANNEL_SOCKET" \
  --json '{"integration": "google-speech", "operation": "google_speech.speech.synthesize", "resource": {"type": "utterance", "id": "export-fr"}, "parameters": {}}' \
  http://localhost/delegate/http
```

Les [exemples](examples/calls.json) donnent une enveloppe par opération. Utilise les
valeurs accordées par le profil. Pour un artefact, le client vérifie le SHA-256
puis remplace le fichier indiqué à `--output`. Un refus se lit sur stderr.

[Installation et recette](README.md)
