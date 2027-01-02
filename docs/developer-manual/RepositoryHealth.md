---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Santé du dépôt KIAO

Les commandes s’exécutent depuis la racine du dépôt de base KIAO, sauf indication contraire.

- [La procédure de vérification KIAO](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-verify/SKILL.md)
  aide à choisir un test ciblé et explique comment démarrer une pile temporaire.
- [Les vérifications Go du worker](/operation/worker/docs/README.md) se lancent depuis
  `operation/worker/`. Pour cibler un paquet, utilisez `go test ./internal/files/search/`.
  Le guide donne aussi des exemples de `go vet` et de `go test -race`.
- [Les tests de hybridflow-store](/operation/hybridflow-store/docs/README.md) se lancent avec
  `go test ./...` depuis `operation/hybridflow-store/`. Le guide indique comment inclure les tests
  qui utilisent PostgreSQL.
- [Le guide des tests Dashboard](/exchange/dashboard/docs/testing.md) présente les utilitaires
  Vitest. Après `./bin/nx.sh run dashboard:install`, ciblez un fichier avec
  `npm --prefix exchange/dashboard test -- src/plugins/code-edit/index.test.tsx`.
- [Le lanceur Playwright](/e2e/bin/run-tests.sh) démarre les piles de test. Exécutez
  `./bin/test-e2e.sh` pour la suite ou ajoutez `tests/dashboard/file-search.spec.ts` pour cibler
  un fichier. Le lanceur accepte `--detach`, `--status` et `--wait`. Les résultats détaillés sont
  dans `log/e2e-results.json`.
- [Le guide des métriques et des rapports](/bin/architecture/README.md) décrit les mesures de
  cohésion, de couplage et de couverture. Utilisez `npm run coverage` pour la couverture locale,
  `npm run coverage -- --diff --uncovered` pour repérer le code modifié sans couverture et
  `npm run metrics` pour combiner couverture et conformance dans `dist/architecture-with-tests/`.
  Un échec des suites instrumentées ou de la conformance fait échouer ce dernier contrôle.
- [Le script de collecte Playwright](/bin/architecture/coverage/browser-run.cjs) se lance avec
  `npm run coverage:e2e -- tests/dashboard/epub-reader.spec.ts`. Après une mesure avec
  `npm run coverage` et la collecte, `npm run metrics -- --read --playwright dist/coverage/playwright.json`
  intègre la couverture navigateur au rapport combiné.
- [La définition des dépendances](/architecture.json) fixe les règles évaluées par
  `npm run conformance`. Les verdicts `forbidden` et `incomplete` bloquent le build partagé.
  Le verdict `partial` laisse le build continuer avec un avertissement. Consultez
  `dist/conformance-result.json` pour le verdict Nx, puis `dist/architecture/report.json` et
  `dist/architecture/plan.md` pour le détail.
- [Le manifeste npm du dépôt](/package.json) répertorie les commandes de mesure et de contrôle.
  `npm run test:architecture` vérifie l’outillage de conformance et de couverture. `npm run plan`
  régénère le plan à partir du rapport de conformance enregistré.
- [Le guide de compilation](/bin/README.md) présente les prérequis et les variantes du build.
  `npm ci` installe l’outillage de la racine et `./bin/build-all.sh` lance le build partagé.
  Après la construction de l’image KIAO, `./bin/test-derived-image.sh` vérifie le fonctionnement
  d’une image dérivée.
- [Le guide des contrôles de sécurité](/bin/security/README.md) décrit les scanners et leurs
  prérequis. `python3 -B bin/security --inventory` liste les entrées et `python3 -B bin/security`
  produit le rapport JSON. Lisez les constats dans `checks.*.items`, même si la commande se termine
  avec le code 0.
- `./bin/security/pre-commit --check` vérifie les secrets dans le diff indexé et avertit si un
  fichier source stagé dépasse son seuil de taille. Le code 1 signale une correspondance bloquante
  et le code 2 indique un échec de l’analyse Gitleaks. [Hook avant commit](/bin/security/pre-commit)
- [Le lanceur des contrôles de CI](/bin/ci/verify.py) indique les commandes pour tester l’outillage,
  les migrations et les ressources agentiques. Par exemple, `node --test migrations/test/*.test.js`
  exécute les tests des migrations de documents.
- [Le workflow GitHub de vérification](/.github/workflows/verify.yml) lance les groupes `metrics`,
  `build` et `security`. Sur le dépôt publié, déclenchez-le manuellement sur `main` avec
  l’identifiant complet du commit dans `public_sha`.
- [Le guide des résultats de CI](/bin/ci/README.md) indique où trouver `checks.json`, les rapports
  et les traces Playwright d’une révision publiée. Il explique comment vérifier si un cas a été
  ignoré, a réussi après une relance ou a été exécuté dans une autre suite.
