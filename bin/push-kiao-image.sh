#!/bin/bash
set -euo pipefail

usage() {
    cat <<'USAGE'
Usage: ./bin/push-kiao-image.sh --repository ghcr.io/<owner>/kiao
                                [--image kiao:latest] [--tag TAG ...]

Pushes an existing local image to GitHub Container Registry.
The host pushes a tag based on the Git revision and image ID, then latest.
Authenticate on the host with docker login ghcr.io -u <github-login>.
In a KIAO profile the default is latest. Grant and prepare each tag on the worker first.

  --repository NAME  Destination without a tag, in lowercase (required).
  --image NAME       Local image to publish (default: kiao:latest).
  --tag TAG          Replace the defaults. Repeat to push several tags in order.
  -h, --help         Show this help.
USAGE
}

fail() {
    echo "ERROR: $*" >&2
    exit 1
}

REPOSITORY=""
LOCAL_IMAGE=""
TAGS=()

while [ "$#" -gt 0 ]; do
    case "$1" in
        --repository|--image|--tag)
            if [ "$#" -lt 2 ] || [ -z "$2" ] || [[ "$2" == --* ]]; then
                fail "$1 requires a value. See --help."
            fi
            case "$1" in
                --repository) REPOSITORY="$2" ;;
                --image) LOCAL_IMAGE="$2" ;;
                --tag)
                    [[ "$2" =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$ ]] || fail "Invalid Docker tag: $2"
                    TAGS+=("$2")
                    ;;
            esac
            shift 2
            ;;
        -h|--help) usage; exit 0 ;;
        *) fail "Unknown argument: $1. See --help." ;;
    esac
done

if [[ ! "$REPOSITORY" =~ ^ghcr\.io/[a-z0-9][a-z0-9-]*/[a-z0-9]+([._-]+[a-z0-9]+)*$ ]]; then
    fail "--repository must be ghcr.io/<owner>/<image> in lowercase, without a tag."
fi

if [ -n "${KIAO_CHANNEL_SOCKET:-}" ]; then
    [ -z "$LOCAL_IMAGE" ] || fail 'Execution profiles push the image already tagged for the GHCR destination.'
    command -v curl >/dev/null 2>&1 || fail 'curl is required to request a delegated GHCR push.'
    # Profiles can only request exact, pre-authorized tags on the worker.
    if [ "${#TAGS[@]}" -eq 0 ]; then TAGS=(latest); fi
    for tag in "${TAGS[@]}"; do
        echo "Pushing $REPOSITORY:$tag"
        request="$(printf '{"transport":"ghcr-push","destination":"https://ghcr.io","resource":"/%s:%s","operation":"PUSH"}' "${REPOSITORY#ghcr.io/}" "$tag")"
        curl --silent --show-error --fail --unix-socket "$KIAO_CHANNEL_SOCKET" \
            --header 'Content-Type: application/json' --data "$request" http://localhost/delegate >/dev/null ||
            fail "Could not publish $REPOSITORY:$tag. Check the profile grant, the local destination tag and the GHCR credential."
        echo "Published $REPOSITORY:$tag"
    done
    exit 0
fi

LOCAL_IMAGE="${LOCAL_IMAGE:-kiao:latest}"
command -v docker >/dev/null 2>&1 || fail "Docker is required."
# Resolve the ID and revision together, even when publishing a previously loaded archive.
format='{{.Id}} {{with index .Config "Labels"}}{{index . "org.opencontainers.image.revision"}}{{end}}'
if ! metadata="$(docker image inspect --format "$format" "$LOCAL_IMAGE")"; then
    fail "Cannot inspect local image $LOCAL_IMAGE. Check Docker and build or load the image first."
fi
read -r IMAGE_ID revision <<< "$metadata"
[[ "$IMAGE_ID" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "Invalid Docker image ID for $LOCAL_IMAGE."

if [ "${#TAGS[@]}" -eq 0 ]; then
    # Different preinstalled tools can produce multiple images from the same Git revision.
    hash="${IMAGE_ID#sha256:}"
    version="image-${hash:0:12}"
    if [[ "$revision" =~ ^[0-9a-f]{40}([0-9a-f]{24})?$ ]]; then
        version="git-${revision:0:12}-${hash:0:12}"
    fi
    TAGS=("$version" latest)
fi

for tag in "${TAGS[@]}"; do
    docker image tag "$IMAGE_ID" "$REPOSITORY:$tag"
done

for tag in "${TAGS[@]}"; do
    echo "Pushing $REPOSITORY:$tag"
    docker image push "$REPOSITORY:$tag"
done

echo "Published $IMAGE_ID"
echo "Check package visibility in GitHub's package settings before sharing the image."
