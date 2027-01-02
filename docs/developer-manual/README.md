---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Kiao developer manual

Set up your development environment, [build Kiao from source](#build-from-source)
and [run Kiao or the tests locally](#run).

- [Documentation guide](/docs/developer-manual/Document-Guide.md) : write and maintain the technical guides and indexes.
- [Repository health](/docs/developer-manual/RepositoryHealth/README.md) maps checks, triggers, blocking rules and report sources.
- [Local checks](/docs/developer-manual/RepositoryHealth/LocalChecks.md) lists developer commands and their outputs.
- [Santé du dépôt KIAO](/docs/developer-manual/RepositoryHealth.md) lists test commands and references in French.
- [Solution design](/docs/solution-design/README.md) : find the shared contracts and container guides.

Use the principles, constraints and structure supplied with KIAO Developer throughout
development. The [final architecture review](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-documentation/SKILL.md#final-architecture-review)
comes after all changes and checks. Only open `/architecture/` if the result calls for an update.

## Prerequisites

- Linux or WSL with Git
- Node.js 24 LTS with npm
- Python 3.11+ with `venv`
- Go 1.27.5+ (the backend services in `operation/`)
- Docker for the Docker image or local PostgreSQL ([installation instructions](https://docs.docker.com/engine/install/))

## Install the Go toolchain

The Go services in `operation/` require
Go 1.27.5+, which is newer than the `golang-go` package shipped by Debian/Mint apt.

On a Debian-based system (Debian, Ubuntu, Linux Mint), install the official toolchain with:

```bash
./bin/install-go-toolchain.sh
```

The script downloads the official binary tarball, verifies its checksum, installs it
to `/usr/local/go`, and puts it first on `PATH` for new shells (via `/etc/profile.d/go.sh`).
That profile also clears `GOROOT`, so Go locates its own SDK.
Rerunning the installer repairs that configuration even if the requested Go version is already
installed. Kiao's build, local-run and e2e scripts use this toolchain immediately, regardless of
the current shell's `PATH` and `GOROOT`. For other commands in the current shell, run:

```bash
unset GOROOT
export PATH=/usr/local/go/bin:$PATH
go version
```

Override the version with `GO_VERSION=x.y.z ./bin/install-go-toolchain.sh` if needed.

## Build from source

Install the [prerequisites](#prerequisites), then work from the root of the published Git
checkout. It includes the catalogued MCP sources for both builds.

1. **Install [Nx and Conformance](../../bin/README.md#nx-and-conformance)** with `npm ci`.
2. **Run the [shared build](../../bin/README.md#the-shared-build-stage)** with `./bin/build-all.sh`.
   It runs Conformance, builds the reference libraries and Go binaries, stages `kiao-mcp`
   and installs Dashboard dependencies.
3. **Choose a target** and run its script.
   - [Build the Docker image](../user-manual/deep-dive/kiao-docker.md#build-or-load-the-image)
     with `./bin/build-kiao-image.sh`.
   - [Install the executable](../user-manual/deep-dive/kiao-executable.md#install)
     with `./bin/install-kiao-executable.sh`.

### Run checks separately

You can run these checks from the same checkout without starting Kiao.

- Run `npm run conformance` to check dependency boundaries. Read the
  [dependency plan and coverage](../../bin/architecture/README.md) to interpret the results.
- Use `npm run coverage` to measure [test coverage](../../bin/architecture/README.md#test-coverage)
  or `npm run metrics` to combine coverage and dependency checks in the architecture report.
- Before installing the scanners, run `python3 -B bin/security --inventory` to see which
  files the [source security checks](../../bin/security/README.md) cover.
  After installation, run `python3 -B bin/security` to scan the source.

## Run

```bash
./bin/local-start-kiao.sh            # kiao over a folder, on fixed local ports
./bin/test-e2e.sh                    # the Playwright suite (starts its own throwaway stacks)
```

`config/local/` defines the local ports and PostgreSQL settings for boards.
See [the end-to-end test guide](../../AGENTS.md#e2e-tests-playwright) for how to run individual tests.
