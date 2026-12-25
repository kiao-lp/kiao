#!/bin/bash
# Usage: ./bin/test-derived-image.sh [local-base-image]
set -euo pipefail

bin_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
base_image="${1:-kiao:latest}"
parent=""
child=""
derived_image=""

cleanup() {
    local status=$? container
    set +e
    for container in "$child" "$parent"; do
        [ -n "$container" ] || continue
        if [ "$status" -ne 0 ]; then docker logs --tail 50 "$container" >&2; fi
        docker container rm --force --volumes "$container" >/dev/null
    done
    if [ -n "$derived_image" ]; then docker image rm "$derived_image" >/dev/null; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

start_and_wait() {
    local state deadline=$((SECONDS + 180))
    docker start "$1" >/dev/null
    while [ "$SECONDS" -lt "$deadline" ]; do
        state=$(docker inspect --format '{{.State.Status}} {{.State.Health.Status}}' "$1")
        case "$state" in
            'running healthy') return 0 ;;
            'running starting') sleep 1 ;;
            *) break ;;
        esac
    done
    echo "Expected a healthy Kiao container, got $state" >&2
    return 1
}

# Start with populated volumes so they hide any scripts accidentally installed there.
options=(--platform linux/amd64 --pull never --network none)
parent=$(docker create "${options[@]}" -v /data -v /opt/kiao/dev -v /var/lib/postgresql/data "$base_image")
derived_image="kiao-derived-test:$parent"
docker build --platform linux/amd64 --build-arg "KIAO_IMAGE=$base_image" \
    --tag "$derived_image" "$bin_dir/docker/derived-image"

start_and_wait "$parent"
docker exec "$parent" sh -ec '
    mkdir /data/project
    printf "check:\n\t@echo checks-passed\n" > /data/project/Makefile
    touch /opt/kiao/dev/volume-marker
'
docker stop "$parent" >/dev/null

child=$(docker create "${options[@]}" --volumes-from "$parent" "$derived_image")
start_and_wait "$child"
docker exec -i "$child" sh -eu <<'CHECK'
    set -o pipefail
    test -f /opt/kiao/dev/volume-marker
    project-check /data/project | grep -Fx checks-passed
    curl --noproxy '*' -fsS --max-time 30 http://127.0.0.1/api/files/toolbox -o /tmp/derived-toolbox.json
    jq -e '
        any(.components[]; .id == "project-make" and .state == "present") and
        any(.components[]; .id == "graphviz")
    ' /tmp/derived-toolbox.json
    if [ -n "${KIAO_WORKER_TOOLBOX_IMAGE_INVENTORY:-}" ]; then
        jq -e 'any(.components[]; .id == "project-make" and .runtime.origin == "image")' /tmp/derived-toolbox.json
    fi
CHECK
echo "Derived image passed startup, volume reuse, script and catalogue checks."
