---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Components and installation

[User manual](../README.md)

## What to install

The Docker image is the standard installation.

| Form | What it runs | What you provide |
|---|---|---|
| **`kiao` Docker image** | Dashboard, worker, hybridflow-store, PostgreSQL and a diagram renderer in one container | Docker |
| **`kiao` executable** | Dashboard, worker and a local diagram renderer. It also starts hybridflow-store when configured with a database. | A Debian-based Linux machine (Debian, Ubuntu or Mint). For boards, an existing hybridflow-store instance or a PostgreSQL database. For agents, the shared agentic-resource-manager. |

**Dashboard** is the browser interface. **worker** serves your files and runs harness work.
**hybridflow-store** stores boards in **PostgreSQL**. The installer and the image assemble
these parts for you. **agentic-resource-manager** centralizes agent sources, Git releases and
prepared execution packages. The executable connects to its shared instance beside hybridflow-store.

## Install the Docker image

Install and start Docker. [Docker Desktop for Windows](https://docs.docker.com/desktop/setup/install/windows-install/) · [Docker Desktop for macOS](https://docs.docker.com/desktop/setup/install/mac-install/) · [Docker Engine for Linux](https://docs.docker.com/engine/install/)

Run the published image with **named Docker volumes** on all three platforms.

```shell
docker run -d --platform linux/amd64 --name kiao -p 127.0.0.1:48302:80 -v kiao-documents:/data -v kiao-dev:/opt/kiao/dev -v kiao-postgres:/var/lib/postgresql/data ghcr.io/kiao-lp/kiao:latest
```

Open <http://localhost:48302/dashboard/>. Reuse the same mounts when replacing the container.
`kiao-documents` keeps your files and local agent repositories, `kiao-dev` keeps caches and
installed tools, and `kiao-postgres` keeps your boards. Stop Kiao with `docker stop kiao` and
restart it with `docker start kiao`.

For local builds, archives and configuration, see the [Docker image reference](../deep-dive/kiao-docker.md).
To run execution profiles on a Linux host, launch KIAO with
[access to Docker Engine](../deep-dive/kiao-docker.md#connect-the-worker-to-docker-engine-on-linux).

## Install the executable

Building from source on Debian-based Linux requires Git, Go 1.27.5+, Node.js 24 LTS with npm,
and network access. Run these commands from the Kiao source checkout, in the directory containing `bin/`.

```bash
./bin/build-all.sh
./bin/install-kiao-executable.sh
export PATH="$HOME/.local/bin:$PATH"
```

The default installation puts the command in `~/.local/bin` and its files in
`~/.local/share/kiao`. Keep `~/.local/bin` on your shell's `PATH` for later sessions.

Open an example folder:

```bash
mkdir -p "$HOME/kiao-example"
kiao "$HOME/kiao-example"
```

Kiao opens Dashboard in your browser and prints its address. It chooses free ports starting
at 48400. Stop this instance with Ctrl+C in the terminal.

This example works with files immediately. To use boards, connect to hybridflow-store or
provide a database for the executable to start its own instance. See
[Executable: Boards](../deep-dive/kiao-executable.md#boards).
For diagram dependencies, installation flags and other command options, see the
[executable reference](../deep-dive/kiao-executable.md#install).
