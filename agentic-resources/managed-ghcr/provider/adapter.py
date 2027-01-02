"""Push a prepared tag using the trusted service's Docker credential helper."""
import re
from subprocess import run as command

IMAGE = re.compile(r"ghcr\.io/[a-z0-9._-]+(?:/[a-z0-9._-]+)+:[A-Za-z0-9_.-]{1,128}")
DIGEST = re.compile(r"digest: (sha256:[a-f0-9]{64})\b")


def run(action, config, server):
    image = config["image"]
    if action != "push" or not IMAGE.fullmatch(image):
        raise ValueError("expected an exact GHCR tag")
    with server.effect_lock:
        inspect = command(["docker", "image", "inspect", "--format", "{{.Id}}", image],
                          capture_output=True, text=True, check=True, timeout=5).stdout.strip()
        if inspect != config["imageId"]:
            raise ValueError("incorrect prepared image")
        output = command(["docker", "push", image], capture_output=True,
                         text=True, check=True, timeout=config.get("timeout", 9)).stdout
        digest = DIGEST.findall(output)
        if len(digest) != 1:
            raise ValueError("missing registry digest")
        return {"digest": digest[0]}
