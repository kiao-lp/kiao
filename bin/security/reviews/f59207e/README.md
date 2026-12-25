---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Traitement des alertes OSV de `f59207e`

Le premier night build a signalé **31 alertes OSV** sur la révision publique
`f59207e8437a6cd65b107e398c1a5359badd5300`. Le rapport initial est archivé dans
`ci-results/security/report.json` au commit `bddd28e71` du monorepo.
[Exécution GitHub Actions du 22 décembre 2026](https://github.com/kiao-lp/kiao/actions/runs/51186922035)

Le 23 décembre 2026, OSV-Scanner 2.8.0 a retrouvé les **31 alertes** sur les quatre verrous
d’origine. Avec la même base OSV, `npm run --silent security` a produit **zéro alerte**
sur les **13 entrées OSV** du dépôt corrigé. `inventory.missing` et `errors` sont vides.
Les six analyses `govulncheck` et le contrôle Semgrep ont aussi rendu zéro signalement.
[Nouveau rapport JSON](report.json)

## Correspondance des 31 alertes

Toutes les lignes du tableau sont résolues dans le nouveau rapport. Les deux occurrences
de `CVE-2026-137201` correspondent à deux verrous et à deux branches de `semver`.

| Périmètre | Dépendance et version verrouillée | Avis du rapport initial | Nombre |
| --- | --- | --- | ---: |
| Pi | `cross-spawn` 7.0.6 → **7.1.2** | `CVE-2026-137197`, `CVE-2026-137198`, `CVE-2026-137199` | 3 |
| Pi | `semver` 7.8.5 → **7.8.6** | `CVE-2026-137201` | 1 |
| Dashboard | `parse5` 7.3.0 → **8.1.1** | `CVE-2026-133245` | 1 |
| Dashboard | `glob` 11.1.0 → **14.0.9** | `CVE-2026-118773` | 1 |
| Dashboard | `minimatch` 10.2.6 → **11.0.22** | `CVE-2026-118764`, `CVE-2026-140006` | 2 |
| Dashboard | `semver` 5.7.2 → **5.7.3** | `CVE-2026-137201` | 1 |
| SDK MCP | `@hono/node-server` 1.19.14 → **2.1.13** | `GHSA-frvp-7c67-39w9`, `CVE-2026-118663`, `CVE-2026-126210` | 3 |
| SDK MCP | `hono` 4.12.26 → **4.13.28** | `CVE-2026-59895`, `CVE-2026-59896`, `CVE-2026-59897`, `CVE-2026-69207`, `CVE-2026-71848`, `CVE-2026-71849`, `CVE-2026-71850`, `CVE-2026-84363`, `CVE-2026-84364`, `CVE-2026-84365`, `CVE-2026-93981`, `CVE-2026-111757`, `CVE-2026-126355`, `CVE-2026-126356`, `CVE-2026-126357`, `CVE-2026-126358`, `CVE-2026-126359`, `CVE-2026-154431` | 18 |
| Outillage Nx | `minimatch` 11.0.8 → **11.0.22** | `CVE-2026-141514` | 1 |
| **Total** | | | **31** |

## Motifs et vérifications

- **Pi.** Les trois avis `cross-spawn` concernent Windows. Le manifeste d’installation
  surcharge les versions demandées par Pi et son client MCP, avec un correctif `semver`
  valable sur toutes les plateformes. Pi 1.7.0 conserve son protocole `pi-rpc-1.7` et
  son identifiant d’installation. Le worker vérifie les versions corrigées et réinstalle
  les copies obsolètes lors d’une installation demandée. Les tests Go de l’installateur et
  du harness passent, y compris les tests de référence en mode `-race`. La qualification
  RPC passe sur Linux avec le Pi installé via le worker et sur Alpine 3.24 avec Node 24.24.0.
  L’évaluation de Windows s’appuie sur les avis de l’éditeur.
  [Qualification Pi](../../../../operation/worker/docs/pi-qualification.md)
- **Rendu Markdown.** Le verrou du Dashboard fait passer `hast-util-raw` à **9.2.2**
  et `hast-util-from-html` à **2.1.0**. Ces parents permettent à l’aperçu et à l’export
  Word de résoudre `parse5` **8.1.1**. Les 339 tests Vitest ciblés et les trois tests
  Playwright du rendu et de l’export sur le build de production passent.
  [Avis parse5 et version corrigée](https://github.com/advisories/GHSA-wp8c-jm64-5g84)
- **Outillage Dashboard et Nx.** Workbox utilise `glob` pour préparer le précache à la
  compilation. `workbox-build` 7.4.1 demande `glob` 11.x. Le premier correctif est en
  14.0.2. La surcharge limitée à Workbox sélectionne 14.0.9 et amène `minimatch`
  11.0.22 dans cette chaîne. Le build PWA a produit 542 entrées de précache, dont les
  fichiers de l’éditeur Markdown. Le `semver` 5.x de `make-dir` a reçu son correctif dans
  sa branche. Nx 24.1.1 et `@nx/devkit` épinglent encore `minimatch` 11.0.8. La surcharge
  du verrou racine les fait passer à 11.0.22. Le contrôle Nx a relevé zéro violation de
  dépendances et signale une couverture d’architecture partielle.
  [Avis glob](https://github.com/isaacs/node-glob/security/advisories/GHSA-3g3m-2fjr-6pw4) ·
  [Avis semver](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) ·
  [Avis minimatch pour Nx](https://github.com/advisories/GHSA-3924-r96c-gp9w)
- **SDK MCP.** `@modelcontextprotocol/sdk` 1.32.3 accepte les deux versions corrigées.
  Les trois serveurs KIAO utilisent `stdio`, donc les modules HTTP de Hono sont absents
  de leurs bundles. Les 125 tests MCP et l’initialisation avec `tools/list` des trois
  serveurs passent. Le catalogue référence `mcp-kiao` à `5aa7a9602b25fa9a7aef28b098391b3869aa1375`
  et `mcp-hybridflow` à `1d024ed78d69fba9b907ff884ec15fcfe7357977`. Le paquet
  Hybridflow enregistre le SHA-256 du nouveau verrou et son bundle reconstruit est
  identique octet pour octet. La préparation avec `stage --fresh` a restauré les deux
  commits depuis leurs dépôts distants et validé leur provenance.
  [Catalogue KIAO](../../../../agentic-resources.json) ·
  [Version Hono 4.13.28](https://github.com/honojs/hono/releases/tag/v4.13.28) ·
  [Avis de l’adaptateur Node](https://github.com/honojs/node-server/security/advisories/GHSA-rmxm-3fg6-px4f)

**Alertes restantes** · Aucune sur le périmètre contrôlé. Le contrôle s’exécute selon le
même inventaire npm et Go que pour le night build. [Procédure du contrôle](../../README.md)
