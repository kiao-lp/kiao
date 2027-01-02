#!/usr/bin/env bash
# Run the shipped entrypoint twice on disposable Docker volumes.
set -euo pipefail
image=${1:-kiao:latest}
name="kiao-state-test-$$-$RANDOM"
documents="$name-documents"
state="$name-state"
boards="$name-boards"
holder="$name-lock"

cleanup() {
    docker rm -f "$name" "$holder" >/dev/null 2>&1 || true
    docker volume rm "$documents" "$state" "$boards" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker volume create "$documents" >/dev/null
docker volume create "$state" >/dev/null
docker volume create "$boards" >/dev/null
documents_mount="type=volume,source=$documents,target=/data"
state_mount="type=volume,source=$state,target=/state"
state_env="KIAO_WORKER_STATE_PATH=/state"

docker run --rm --mount "$documents_mount" --entrypoint sh "$image" -ec '
    umask 077
    cd /data
    printf "# Store\n" > document.md
    mkdir -p .kiao-config/claude/.claude/projects/old .kiao-config/conversations/conv-1789362157662-8fd5
    cd .kiao-config
    printf "*\n" > .gitignore
    printf "{\"runnerId\":\"saved-runner\"}\n" > runner.json
    printf "{\"version\":1,\"profiles\":[{\"id\":\"saved-profile\",\"image\":\"sha256:%064d\"}]}\n" 1 > container-profiles.json
    printf "{\"version\":2,\"sources\":{}}\n" > files-migrations.json
    printf "{\"version\":1}\n" > harness-state.json
    printf "{\"schemaVersion\":1,\"id\":\"conv-1789362157662-8fd5\",\"harness\":\"claude\"}\n" > conversations/conv-1789362157662-8fd5/meta.json
    printf "{\"role\":\"user\",\"text\":\"original prompt\"}\n" > conversations/conv-1789362157662-8fd5/transcript.jsonl
    printf "{\"permissions\":{\"deny\":[\"Read(test-fixture)\"]}}\n" > claude/managed-settings.json
    printf "Original memory\n" > claude/.claude/CLAUDE.md
    printf "session history\n" > claude/.claude/projects/old/session.jsonl
    truncate -s 1048576 z-interrupted-copy.log
    sha256sum z-interrupted-copy.log > checksums
'

docker run -d --name "$holder" --mount "$documents_mount" --entrypoint sh "$image" -ec '
    exec 9>>/data/.kiao-config/state.lock
    flock -n 9
    touch /tmp/locked
    exec sleep 90
' >/dev/null
for ((try = 0; try < 50; try++)); do
    if docker exec "$holder" test -f /tmp/locked; then break; fi
    sleep 0.1
done
docker exec "$holder" test -f /tmp/locked

expect_refusal() {
    local reason=$1 output
    shift
    if output=$(timeout 20s docker run --rm --name "$name" --mount "$documents_mount" --env "$state_env" "$@" "$image" 2>&1); then
        echo "Startup should have failed: $reason" >&2
        return 1
    fi
    printf '%s\n' "$output"
    [[ $output == *"$reason"* && $output == *"/data/.kiao-config"* && $output == *"/state"* ]]
}

expect_refusal "still in use" --mount "$state_mount"
docker rm -f "$holder" >/dev/null
expect_refusal "mount a persistent volume"
expect_refusal "overlaps state directory" --mount "type=volume,source=$documents,target=/state"

docker run --rm --mount "$state_mount" --entrypoint sh "$image" -ec 'printf "independent state\n" > /state/runner.json'
expect_refusal "destination already contains worker state" --mount "$state_mount"
docker run --rm --mount "$documents_mount" --mount "$state_mount" --entrypoint sh "$image" -ec '
    grep -q saved-runner /data/.kiao-config/runner.json
    grep -q "independent state" /state/runner.json
    rm /state/runner.json
'

# The file-size limit interrupts the real startup copy after its staging directory exists.
if timeout 20s docker run --rm --name "$name" --mount "$documents_mount" --mount "$state_mount" --env "$state_env" \
        --entrypoint sh "$image" -ec 'ulimit -f 64; exec /usr/local/bin/docker-entrypoint.sh'; then
    echo "Expected an interrupted migration" >&2
    exit 1
fi
docker run --rm --mount "$documents_mount" --mount "$state_mount" --entrypoint sh "$image" -ec '
    cd /data/.kiao-config
    sha256sum -c checksums
    test -d /state/.kiao-state-move-*
    test ! -e /state/runner.json
'

start() {
    docker run -d --name "$name" --mount "$documents_mount" --mount "$state_mount" \
        --mount "type=volume,source=$boards,target=/var/lib/postgresql/data" \
        --env "$state_env" --env KIAO_DEV_ENABLED=false \
        --env KIAO_CLAUDE_HOME=/data/.kiao-config/claude "$image" >/dev/null
    for ((try = 0; try < 80; try++)); do
        if docker exec "$name" curl -fsS -o /dev/null http://127.0.0.1/dashboard/ 2>/dev/null; then return; fi
        if [[ $(docker inspect -f '{{.State.Running}}' "$name") != true ]]; then break; fi
        sleep 1
    done
    docker logs "$name" >&2
    docker exec "$name" cat /var/log/worker.log >&2 || true
    return 1
}

check_state() {
    docker exec "$name" sh -ec '
        test ! -e /data/.kiao-config
        test ! -e /data/.kiao-config.relocating
        test -f /data/document.md
        cd /state
        sha256sum -c checksums
        cmp claude/managed-settings.json /etc/claude-code/managed-settings.json
        grep -q "Original memory" claude/.claude/CLAUDE.md
        grep -q "session history" claude/.claude/projects/old/session.jsonl
        test "$(stat -c %a conversations/conv-1789362157662-8fd5/transcript.jsonl)" = 600
        test "$(stat -c %a claude/.claude/CLAUDE.md)" = 600
        grep -q "saved-runner" /var/log/worker.log
        curl -fsS http://127.0.0.1:18080/hybridflow-runner/container-profiles | grep -q saved-profile
        curl -fsS http://127.0.0.1:18080/hybridflow-runner/conversations/conv-1789362157662-8fd5 | grep -q "original prompt"
        grep -q "\"version\":2" files-migrations.json
    '
}

start
docker logs "$name" 2>&1 | awk '
    /worker state relocated/ { relocated = NR }
    /Claude managed settings installed/ { policy = NR }
    END { exit !(relocated && policy > relocated) }
'
check_state
docker exec "$name" sh -ec 'printf "first startup\n" > /state/restart-check.log'
docker stop "$name" >/dev/null
docker rm "$name" >/dev/null
start
check_state
docker exec "$name" grep -q "first startup" /state/restart-check.log
echo "Worker state migrated and persisted across container replacement."
