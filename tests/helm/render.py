"""Render local chart resources with Helm's own YAML parser. No cluster or PyYAML needed."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
PARSER = """\
{{- $items := list -}}
{{- range $source := .Values.documents -}}
  {{- $doc := fromYaml $source -}}
  {{- if or (hasKey $doc "Error") (not $doc.apiVersion) (not $doc.kind) (not $doc.metadata.name) -}}
    {{- fail "Invalid Kubernetes manifest" -}}
  {{- end -}}
  {{- if eq $doc.kind "Secret" -}}
    {{- $doc = omit $doc "data" "stringData" -}}
  {{- end -}}
  {{- $items = append $items $doc -}}
{{- end -}}
{{ dict "apiVersion" "v1" "kind" "List" "items" $items | mustToJson }}
"""


def render(chart: str, release: str, *args: str) -> list[dict]:
    if chart not in ("illamhelp-app", "illamhelp-local-infra"):
        raise ValueError("Expected an IllamHelp chart")
    if release.startswith("-") or len(args) % 2:
        raise ValueError("Expected a release name and paired Helm overrides")
    for flag, value in zip(args[::2], args[1::2]):
        if flag in ("-f", "--values") and (ROOT / value).is_file():
            continue
        if flag not in ("--set", "--set-string", "--set-json", "--set-literal"):
            raise ValueError("Only local value files and set overrides are supported")
    with tempfile.TemporaryDirectory() as temp:
        def helm(name, path, *options, stdin=""):
            try:
                result = subprocess.run(
                    ["helm", "template", name, path, "--namespace", "illamhelp", *options],
                    cwd=ROOT, env={"PATH": os.environ["PATH"], "HOME": temp},
                    input=stdin, capture_output=True, text=True, timeout=30,
                )
            except subprocess.TimeoutExpired:
                raise RuntimeError(f"Helm timed out rendering {chart}") from None
            # Template errors can echo supplied credentials or entire manifests.
            if result.returncode:
                stage = "parse rendered manifests for" if stdin else "render"
                raise RuntimeError(f"Helm could not {stage} {chart} (exit {result.returncode})")
            return result.stdout

        output = helm(release, ROOT / "charts" / chart, *args)
        docs = [doc for doc in re.split(r"(?m)^---[ \t]*$", output) if doc.strip()]
        if not docs:
            raise RuntimeError(f"No resources rendered for {chart}")

        # Pass untrusted YAML as data on stdin. Never evaluate it as template code.
        parser = Path(temp)
        (parser / "Chart.yaml").write_text("apiVersion: v2\nname: parser\nversion: 0.1.0\n")
        (parser / "templates").mkdir()
        (parser / "templates" / "list.yaml").write_text(PARSER)
        parsed = helm("parser", parser, "-f", "-", stdin=json.dumps({"documents": docs}))
        # Skip Helm's document separator and source comment.
        data = "\n".join(line for line in parsed.splitlines() if not line.startswith(("#", "---")))
        return json.loads(data)["items"]
