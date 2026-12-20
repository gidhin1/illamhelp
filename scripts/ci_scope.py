"""Select work from the actual Git trees. Unknown inputs require the full suite."""
import json
import os
from pathlib import Path
import re
import subprocess


ROOT_DOCS = {"AGENTS.md", "BUSINESS_REQUIREMENTS.md", "DESIGN.md", "PRODUCT.md", "README.md", "TEST_PLAN.md"}
API = ("api", "api-speech", "api-visual")
IMAGES = (*API, "web", "admin")


def is_document(path):
    # The Java API contract test consumes this Markdown file as data.
    return path in ROOT_DOCS or (
        path.startswith("docs/") and path.endswith((".md", ".csv"))
        and path != "docs/qa/interface-shapes.md"
    )


def docs_only(paths):
    paths = list(paths)
    return bool(paths) and all(map(is_document, paths))


def images_for(paths):
    if not paths:
        return IMAGES
    selected = set()
    for path in paths:
        if path.endswith("/package.json"):
            return IMAGES
        if is_document(path) or path.startswith("mobile/"):
            continue
        if path.startswith(("web/", "admin/")):
            selected.add(path.split("/")[0])
        elif path.startswith(("api-java/", "infra/db/", "proto/")):
            selected.update(API)
        else:
            # Shared code, package inputs, fixtures, tooling and CI are cross-cutting.
            return IMAGES
    return tuple(name for name in IMAGES if name in selected)


def image_spec(name):
    app = "api" if name in API else name
    spec = {"name": name, "dockerfile": f"infra/docker/{app}.Dockerfile"}
    if name in API[1:]:
        spec["target"] = name.removeprefix("api-")
    return spec


def changed_paths(event, payload):
    if event == "pull_request":
        base = payload.get("pull_request", {}).get("base", {}).get("sha")
    elif event == "push" and not payload.get("forced"):
        base = payload.get("before")
    else:
        return []
    if not base or not re.fullmatch(r"[0-9a-f]{40}", base) or not base.strip("0"):
        return []
    # Compare the checked-out PR merge result with its actual base. Do not use
    # truncated webhook file lists or a rename destination alone.
    try:
        names = subprocess.check_output(
            ["git", "diff", "--name-only", "--no-renames", "-z", base, "HEAD", "--"]
        )
    except subprocess.CalledProcessError:
        print("Base unavailable. Running full checks.")
        return []
    return [os.fsdecode(name) for name in names.split(b"\0") if name]


def main():
    event = os.environ["GITHUB_EVENT_NAME"]
    paths = changed_paths(event, json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_bytes()))
    images = images_for(paths)
    plan = {
        "docs": str(docs_only(paths)).lower(),
        "api": str("api" in images).lower(),
        "images": json.dumps([image_spec(name) for name in images], separators=(",", ":")),
    }
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        for key, value in plan.items():
            print(f"{key}={value}", file=output)
    print(f"Changed paths: {len(paths)}. Validation scope: {plan}")


if __name__ == "__main__":
    main()
