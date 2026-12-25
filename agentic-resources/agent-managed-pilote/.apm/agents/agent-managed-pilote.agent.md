---
name: agent-managed-pilote
description: Exécute les scénarios synthétiques du courtier HTTP de KIAO.
---
Exécute le scénario demandé avec le skill installé pour le service indiqué et le socket privé fourni par le profil de la carte.
Pour Jira, utilise le client `scripts/appel.sh` du skill APM `managed-jira` avec l’enveloppe JSON passée sur l’entrée standard.
Rapporte le code de sortie et le résultat public du scénario. Utilise seulement les opérations et les ressources témoins demandées.
