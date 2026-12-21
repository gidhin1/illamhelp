"""TC-STD-007-A and TC-QAQ-004-A. Run the real workflow shells against local doubles."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import textwrap
import unittest


ROOT = Path(__file__).resolve().parents[2]
FLOW = (ROOT / ".github/workflows/images.yml").read_text()
CAPTURE = "Capture the local image identity"
SCAN = "Scan image and record the local inventory"
VERIFY = "Verify inventory and source before any registry access"


class ImageEvidenceTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        self.env.update(PATH=f"{self.root}:{os.environ['PATH']}", RUNNER_TEMP=directory.name,
                        GITHUB_OUTPUT=str(self.root / "outputs"), TRIVY_PIN="v0.76.2", PUBLISH="false",
                        APP_NAME="api-visual", API_JAR_SHA256="c" * 64, IMAGE_ID="sha256:" + "b" * 64)

        def git(*args):
            return subprocess.check_output(["git", *args], env=self.env, cwd=self.root, text=True).strip()

        git("init", "-q")
        for path in ("scripts/ci_scope.py", "scripts/image_evidence.py", ".github/workflows/images.yml",
                     ".dockerignore", "infra/docker/api.Dockerfile", "infra/docker/web.Dockerfile",
                     "api-java/pom.xml", "pnpm-lock.yaml", "pnpm-workspace.yaml", "package.json", "web/package.json"):
            target = self.root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            if path.startswith("scripts/"):
                shutil.copyfile(ROOT / path, target)
            else:
                target.write_text("fixture")
        git("add", ".")
        git("-c", "user.name=QA", "-c", "user.email=fixture@example.test", "-c", "commit.gpgSign=false",
            "commit", "-qm", "fixture")
        self.env["GITHUB_SHA"] = git("rev-parse", "HEAD")
        for name, source in {
            "docker": """#!/bin/bash
[[ "$1 $2 $3" == "image inspect --format" && "$5" == "illamhelp/$APP_NAME:$GITHUB_SHA" ]] || exit 4
if [[ "$4" == '{{.Id}}' ]]; then echo "$IMAGE_ID"
else echo "$DOCKER_ID $LABEL https://github.com/gidhin1/illamhelp"; fi
""",
            "trivy": """#!/bin/bash
echo "$*" >> commands
echo private-fixture-report
echo private-fixture-diagnostic >&2
if [[ "$*" == *"--scanners vuln"* ]]; then exit "$SCAN_EXIT"; fi
[[ "$*" == *"--format cyclonedx"* ]] || exit 4
cp fixture.json "$RUNNER_TEMP/image-evidence/image.cdx.json" || exit 4
exit "$INVENTORY_EXIT"
""",
        }.items():
            path = self.root / name
            path.write_text(source)
            path.chmod(0o700)
        self.env.update(DOCKER_ID=self.env["IMAGE_ID"], LABEL=self.env["GITHUB_SHA"],
                        SCAN_EXIT="0", INVENTORY_EXIT="0")
        self.folder = self.root / "image-evidence"

    def step(self, name, ok=True, **overrides):
        shell = textwrap.dedent(FLOW.split("      - name: " + name, 1)[1]
                                .split("run: |", 1)[1].split("      - name:", 1)[0])
        result = subprocess.run(["bash", "-eo", "pipefail", "-c", shell], cwd=self.root,
                                env=dict(self.env, **overrides), capture_output=True, text=True)
        self.assertEqual(result.returncode == 0, ok, (name, result.stderr))
        self.assertNotIn("private-fixture", result.stdout + result.stderr)
        return result.stderr

    def record(self, ok=True):
        image = f"illamhelp/{self.env['APP_NAME']}:{self.env['GITHUB_SHA']}"
        bom = {"bomFormat": "CycloneDX",
               "metadata": {"component": {"type": "container", "name": image,
                             "properties": [{"name": "aquasecurity:trivy:ImageID", "value": self.env["IMAGE_ID"]}]},
                            "tools": {"components": [{"name": "trivy", "version": "0.76.2"}]}},
               "components": [{"type": "library", "name": "private-fixture", "version": "1"}]}
        (self.root / "fixture.json").write_text(json.dumps(bom))
        self.step(CAPTURE, APP_IMAGE=image)
        errors = self.step(SCAN, ok)
        outputs = dict(line.split("=", 1) for line in (self.root / "outputs").read_text().splitlines())
        if ok:
            self.assertEqual(outputs["image_id"], self.env["IMAGE_ID"])
            self.env["EXPECTED"] = outputs["digest"]
        else:
            self.assertNotIn("digest", outputs)
            self.assertFalse((self.folder / "record.json").exists())
        return errors

    def test_exact_api_artifact_and_label_binding(self):
        self.record()
        self.step(VERIFY)
        data = (self.folder / "record.json").read_bytes()
        self.assertEqual(hashlib.sha256(data).hexdigest(), self.env["EXPECTED"])
        self.assertEqual(json.loads(data)["tested_api_sha256"], "c" * 64)
        self.assertEqual(json.loads(data)["build"]["target"], "visual")
        self.assertEqual(json.loads(data)["cyclonedx"]["libraries_without_licenses"], 1)
        self.assertEqual((self.folder / "record.json").stat().st_mode & 0o077, 0)
        for key, value in [("EXPECTED", ""), ("DOCKER_ID", "sha256:" + "a" * 64),
                           ("LABEL", "unknown"), ("GITHUB_SHA", "f" * 40), ("TRIVY_PIN", "v0.1"),
                           ("API_JAR_SHA256", ""), ("API_JAR_SHA256", "d" * 64)]:
            with self.subTest(key=key):
                self.step(VERIFY, False, **{key: value})

    def test_changed_inventory_and_replaced_record(self):
        self.record()
        report = self.folder / "image.cdx.json"
        raw = report.read_bytes()
        for replacement in [b"invalid", raw + b"\n", raw.replace(b"private-fixture", b"another"),
                            raw.replace(b"api-visual", b"web"), raw.replace(b"sha256:", b"wrong:")]:
            report.write_bytes(replacement)
            self.step(VERIFY, False)
        report.write_bytes(raw)
        (self.folder / "record.json").write_text("{}")
        self.step(VERIFY, False)

    def test_publication_and_ui_inputs(self):
        self.env.update(APP_NAME="web", PUBLISH="true", API_JAR_SHA256="")
        self.record()
        self.step(VERIFY)
        self.assertNotIn("tested_api_sha256", json.loads((self.folder / "record.json").read_bytes()))
        self.assertIn("--ignore-unfixed=false", (self.root / "commands").read_text())
        (self.root / "pnpm-lock.yaml").write_text("different")
        self.step(VERIFY, False)

    def test_input_changed_before_scanning_is_rejected_even_if_hidden_from_status(self):
        subprocess.run(["git", "update-index", "--assume-unchanged", "api-java/pom.xml"],
                       check=True, cwd=self.root, env=self.env)
        (self.root / "api-java/pom.xml").write_text("uncommitted")
        self.record(False)

    def test_failed_scan_cannot_produce_a_record(self):
        self.env["SCAN_EXIT"] = "1"
        self.assertEqual(self.record(False).strip(), "Image vulnerability scan failed (status 1).")
        cmd, = (self.root / "commands").read_text().splitlines()
        self.assertIn("--severity CRITICAL,HIGH --exit-code 42", cmd)
        self.assertIn("--image-src docker", cmd)

    def test_findings_block_publication_before_inventory(self):
        self.env.update(SCAN_EXIT="42", PUBLISH="true")
        self.assertEqual(self.record(False).strip(), "Image blocked by high or critical vulnerability findings.")
        cmd, = (self.root / "commands").read_text().splitlines()
        self.assertIn("--ignore-unfixed=false", cmd)
        self.assertIn("--exit-code 42", cmd)

    def test_failed_inventory_blocks_even_if_scanner_wrote_a_valid_report(self):
        self.env["INVENTORY_EXIT"] = "2"
        self.assertEqual(self.record(False).strip(), "Image inventory generation failed (status 2).")
        self.assertTrue((self.folder / "image.cdx.json").is_file())

    def test_publication_order_and_privacy(self):
        steps = ["scripts/check_release_exceptions.py", "Build image", CAPTURE, SCAN, VERIFY,
                 "Publish image to GHCR", "docker login", 'docker tag "$VERIFIED_IMAGE"', "docker push"]
        positions = [FLOW.index(x) for x in steps]
        self.assertEqual(positions, sorted(positions))
        self.assertIn('if: inputs.publish\n        run: python3 -B scripts/check_release_exceptions.py', FLOW)
        self.assertIn("VERIFIED_IMAGE: $" + "{{ steps.built.outputs.image_id }}", FLOW)
        self.assertIn("EXPECTED: $" + "{{ steps.inventory.outputs.digest }}", FLOW)
        self.assertNotIn("upload-artifact@", FLOW)
