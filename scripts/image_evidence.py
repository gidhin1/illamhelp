"""Bind a local image and its Trivy CycloneDX inventory to one CI checkout."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

from ci_scope import API, IMAGES, image_spec


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def inventory(data, reference, image_id, scanner):
    bom = json.loads(data)
    require(bom["bomFormat"] == "CycloneDX", "Expected a CycloneDX inventory")
    root = bom["metadata"]["component"]
    require(root["type"] == "container" and root["name"] == reference, "Wrong container reference")
    ids = [p["value"] for p in root["properties"] if p["name"] == "aquasecurity:trivy:ImageID"]
    require(ids == [image_id], "Inventory does not identify the checked local image")
    tools = bom["metadata"]["tools"]["components"]
    versions = [tool["version"] for tool in tools if tool["name"] == "trivy"]
    require(versions == [scanner.removeprefix("v")], "Unexpected Trivy version")
    components = bom["components"]
    require(isinstance(components, list) and components, "Empty image inventory")
    libraries = [c for c in components if c["type"] == "library"]
    require(libraries and all(c.get("name") and c.get("version") for c in libraries),
            "Missing package list or package identity")
    return {"sha256": sha(data), "components": len(components), "libraries": len(libraries),
            "libraries_without_licenses": sum(not c.get("licenses") for c in libraries)}


def output(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.DEVNULL).strip()


def checked_input(name, revision):
    path = Path(name)
    require(path.is_file() and not path.is_symlink() and not any(p.is_symlink() for p in path.parents),
            "Expected a regular build input")
    data = path.read_bytes()
    source = subprocess.check_output(["git", "--no-replace-objects", "cat-file", "blob", f"{revision}:{name}"],
                                     stderr=subprocess.DEVNULL)
    require(data == source, "Changed build input")
    return sha(data)


def describe(app, revision, image_id, scanner, jar, sbom):
    require(re.fullmatch("[0-9a-f]{40}", revision) and
            output("git", "--no-replace-objects", "rev-parse", "HEAD") == revision,
            "Check out the expected source commit")
    require(re.fullmatch("sha256:[0-9a-f]{64}", image_id), "Invalid Docker image ID")
    reference = f"illamhelp/{app}:{revision}"
    fmt = ('{{.Id}} {{index .Config.Labels "org.opencontainers.image.revision"}} '
           '{{index .Config.Labels "org.opencontainers.image.source"}}')
    expected = f"{image_id} {revision} https://github.com/gidhin1/illamhelp"
    require(output("docker", "image", "inspect", "--format", fmt, reference) == expected,
            "Local image or source identity changed after build")
    spec = image_spec(app)
    inputs = [spec["dockerfile"], ".dockerignore", ".github/workflows/images.yml",
              "scripts/ci_scope.py", "scripts/image_evidence.py"]
    inputs.extend(["api-java/pom.xml"] if app in API else
                  ["pnpm-lock.yaml", "pnpm-workspace.yaml", "package.json", f"{app}/package.json"])
    record = {"revision": revision, "source": "https://github.com/gidhin1/illamhelp",
              "build": spec, "local_image_id": image_id,
              "inputs": {name: checked_input(name, revision) for name in inputs},
              "trivy": scanner, "cyclonedx": inventory(sbom, reference, image_id, scanner)}
    if app in API:
        require(re.fullmatch("[0-9a-f]{64}", jar), "Missing tested API digest")
        record["tested_api_sha256"] = jar
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("record", "verify"))
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--app", choices=IMAGES, required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--image-id", required=True)
    parser.add_argument("--trivy", required=True)
    parser.add_argument("--api-sha256", default="")
    parser.add_argument("--expected", help="Record digest retained separately by the producing job")
    args = parser.parse_args()
    path = args.directory / "record.json"
    report = args.directory / "image.cdx.json"
    require(not report.is_symlink() and report.is_file(), "Missing image inventory")
    record = describe(args.app, args.revision, args.image_id, args.trivy, args.api_sha256, report.read_bytes())
    payload = (json.dumps(record, sort_keys=True, indent=2) + "\n").encode()
    if args.operation == "record":
        with path.open("xb") as file:
            file.write(payload)
        print(sha(payload))
    else:
        require(path.is_file() and not path.is_symlink() and path.read_bytes() == payload
                and sha(payload) == args.expected, "Build evidence mismatch")
        stats = record["cyclonedx"]
        print(f"Verified {stats['libraries']} packages, {stats['libraries_without_licenses']} without license metadata")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except (OSError, subprocess.CalledProcessError, ValueError, KeyError, TypeError, AttributeError):
        # Fail without echoing image metadata, local paths or command output.
        raise SystemExit("Image evidence failed. Check the source, local image ID, inventory and record digest.") from None
