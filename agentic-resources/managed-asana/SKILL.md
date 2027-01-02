---
name: managed-asana
description: Utiliser asana via le socket M3 pour les opérations accordées au profil.
---

# Asana · accès contrôlé

Depuis la racine de ce skill, appelle le client avec une opération et une ressource JSON.

```sh
python3 scripts/client.py asana.task.get '{"type": "task", "gid": "12001"}'
```

Le shell peut envoyer la même enveloppe en HTTP.

```sh
curl --disable --fail-with-body --unix-socket "$KIAO_CHANNEL_SOCKET" \
  --json '{"integration": "asana", "operation": "asana.task.get", "resource": {"type": "task", "gid": "12001"}, "parameters": {}}' \
  http://localhost/delegate/http
```

Les [exemples](examples/calls.json) donnent une enveloppe par opération. Utilise les
valeurs accordées par le profil. Pour un artefact, le client vérifie le SHA-256
puis remplace le fichier indiqué à `--output`. Un refus se lit sur stderr.
Si Asana refuse le jeton, invite le propriétaire à vérifier la connexion nommée
avec **Test connection** dans **Tools → Credential Store**. Le propriétaire saisit
ou remplace le jeton dans le coffre.

[Installation et recette](README.md)
