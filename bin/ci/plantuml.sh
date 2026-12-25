#!/usr/bin/env bash
set -euo pipefail
PROJECT_ROOT=$PWD
source bin/stage-plantuml.sh
stage_pinned_plantuml "$1/plantuml.jar"
java -jar "$1/plantuml.jar" -picoweb:18081:127.0.0.1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
export E2E_PLANTUML_URL=http://127.0.0.1:18081
export VITE_PLANTUML_SERVER_URL=$E2E_PLANTUML_URL
curl -sS --retry 10 --retry-connrefused "$E2E_PLANTUML_URL/" -o /dev/null
cd e2e
bin/run-tests.sh tests/dashboard/plantuml-server.spec.ts
