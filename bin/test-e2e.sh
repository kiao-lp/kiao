#!/bin/bash
# Requires Node.js 24 LTS with npm to run Playwright.
exec "$(dirname "$(readlink -f "$0")")/../e2e/bin/run-tests.sh" "$@"
