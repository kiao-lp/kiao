#!/usr/bin/env python3
"""Select the catalogue's APM CLI for builds and locally hosted resource managers."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys


def installed_version(binary):
    if not binary:
        return None
    try:
        result = subprocess.run([binary, "--version"], capture_output=True, text=True, timeout=15)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if result.returncode == 0:
        match = re.search(r"^Agent Package Manager \(APM\) CLI version (\S+)$", result.stdout, re.M)
        if match:
            return match[1]
    return None


def local_binary(version, requirement):
    override = os.environ.get("KIAO_APM_BINARY")
    binary = shutil.which(override or "apm")
    installed = installed_version(binary)
    if installed == version:
        return Path(binary).absolute()
    if override:
        sys.exit(f"KIAO_APM_BINARY={override} reports {installed or 'no usable APM version'}. "
                 f"Install {requirement} there or unset KIAO_APM_BINARY to use KIAO's copy.")

    cache = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache").absolute() / "kiao" / "apm"
    cache.mkdir(parents=True, exist_ok=True)
    venv = cache / version
    binary = venv / "bin" / "apm"
    # Playwright shards and local stacks can request the same runtime simultaneously.
    with (cache / f"{version}.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if installed_version(binary) != version:
            subprocess.run([sys.executable, "-m", "venv", venv], stdout=sys.stderr, check=True)
            subprocess.run([venv / "bin" / "python", "-m", "pip", "install", "--disable-pip-version-check",
                            requirement], stdout=sys.stderr, check=True)
            if installed_version(binary) != version:
                sys.exit(f"{binary} did not report APM {version} after installation.")
    return binary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--requirement", action="store_true", help="print the pip requirement for deployment")
    args = parser.parse_args()
    catalogue = Path(__file__).resolve().parent.parent / "agentic-resources.json"
    version = json.loads(catalogue.read_text())["apmVersion"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        sys.exit(f"Expected an exact apmVersion in {catalogue}")
    requirement = f"apm-cli=={version}"
    print(requirement if args.requirement else local_binary(version, requirement))
