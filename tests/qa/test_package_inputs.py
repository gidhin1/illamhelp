"""Use the pinned pnpm resolver with synthetic offline registry data and no install scripts."""
import base64
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = json.loads((ROOT / "package.json").read_text())
WORKSPACE = ROOT / "pnpm-workspace.yaml"
NOW = datetime(2026, 12, 17, 12, tzinfo=timezone.utc)
NOW_MS = int(NOW.timestamp() * 1000)
PIN = "pnpm@10.26.1"


class PackageInputsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # CI installs the project's pnpm via action-setup. Corepack selects it on developer machines.
        use_path = os.environ.get("GITHUB_ACTIONS") or not shutil.which("corepack")
        cls.command = ["pnpm"] if use_path else ["corepack", "pnpm"]
        cls.env = {k: os.environ[k] for k in ("PATH", "HOME", "COREPACK_HOME", "TMPDIR") if k in os.environ}
        cls.env.update(COREPACK_ENABLE_NETWORK="0", CI="true", NO_COLOR="1",
                       NPM_CONFIG_USERCONFIG=os.devnull, NPM_CONFIG_GLOBALCONFIG=os.devnull)
        actual = subprocess.check_output([*cls.command, "--version"], cwd=ROOT, env=cls.env, text=True, timeout=20)
        if MANIFEST["packageManager"] != PIN or "pnpm@" + actual.strip() != PIN:
            raise AssertionError("Review the pinned pnpm version and offline metadata format before changing the resolver")

    def workspace(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        shutil.copyfile(WORKSPACE, root / WORKSPACE.name)
        (root / ".npmrc").write_text(
            f"cache-dir={root}/cache\nstore-dir={root}/store\nregistry=https://registry.npmjs.org/\nupdate-notifier=false\n")
        return root

    def resolve(self, root, *, frozen=False, error=None):
        env = self.env.copy()
        if not frozen:
            # Change the resolver clock in the child process only.
            clock = root / "clock.cjs"
            clock.write_text(f"Date.now = () => {NOW_MS}\n")
            env["NODE_OPTIONS"] = f'--require="{clock}"'
        result = subprocess.run([*self.command, "install", "--offline", "--lockfile-only", "--ignore-scripts",
                                 "--frozen-lockfile" if frozen else "--no-frozen-lockfile"],
                                env=env, cwd=root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                text=True, timeout=45)
        codes = re.findall(r"ERR_PNPM_[A-Z0-9_]+", result.stdout)
        if error:
            self.assertNotEqual(result.returncode, 0, f"Expected {error}")
            self.assertIn("ERR_PNPM_" + error, codes, "Unexpected failure in the disposable workspace")
        else:
            self.assertEqual(result.returncode, 0, codes)
            self.assertTrue((root / "pnpm-lock.yaml").is_file())

    def candidate(self, name, version, age, error=None, *, downgrade=False):
        root = self.workspace()
        (root / "package.json").write_text(json.dumps({
            "name": "policy-fixture", "private": True, "packageManager": PIN, "dependencies": {name: version}}))
        # pnpm 10 uses full registry metadata to evaluate age and publisher trust.
        cache = root / "cache/metadata-ff-v1.3/registry.npmjs.org"
        cache.mkdir(parents=True)
        meta = {"name": name, "dist-tags": {"latest": version}, "versions": {}, "time": {}, "cachedAt": NOW_MS}
        versions = [(version, age)]
        if downgrade:
            versions.insert(0, ("1.4.4", timedelta(days=30)))
        for selected, elapsed in versions:
            meta["time"][selected] = (NOW - elapsed).isoformat(timespec="milliseconds").replace("+00:00", "Z")
            digest = base64.b64encode(hashlib.sha512(selected.encode()).digest()).decode()
            meta["versions"][selected] = {
                "name": name, "version": selected, "_npmUser": {"trustedPublisher": selected != version},
                "dist": {"integrity": "sha512-" + digest, "tarball": f"https://registry.npmjs.org/{name}/-/{name}-{selected}.tgz"}}
        (cache / (name + ".json")).write_text(json.dumps(meta))
        self.resolve(root, error=error)
        if not error:
            self.assertIn(f"{name}@{version}:", (root / "pnpm-lock.yaml").read_text())

    def test_resolver_age_and_single_exception(self):  # TC-QAQ-005-B
        for key, expected in (("minimumReleaseAge", 10080), ("minimumReleaseAgeExclude", ["node-forge@1.5.0"]),
                              ("trustPolicy", "no-downgrade")):
            observed = subprocess.check_output([*self.command, "config", "get", key, "--json"], env=self.env,
                                               cwd=ROOT, text=True, timeout=20)
            self.assertEqual(json.loads(observed), expected)
        wait = timedelta(minutes=10080)
        self.candidate("example", "1.0.0", timedelta(minutes=10079), "NO_MATURE_MATCHING_VERSION")
        self.candidate("example", "1.0.0", wait - timedelta(milliseconds=1), "NO_MATURE_MATCHING_VERSION")
        self.candidate("example", "1.0.0", wait)
        self.assertEqual(MANIFEST["pnpm"]["overrides"]["node-forge"], "1.5.0")
        self.candidate("node-forge", "1.5.0", timedelta(minutes=1))
        self.candidate("node-forge", "1.5.1", timedelta(minutes=1), "NO_MATURE_MATCHING_VERSION")
        self.candidate("node-forge", "1.5.0", timedelta(minutes=1), "TRUST_DOWNGRADE", downgrade=True)
        self.candidate("minimatch", "11.0.10", timedelta(minutes=1), "NO_MATURE_MATCHING_VERSION")
        self.candidate("minimatch", "11.0.11", timedelta(minutes=1), "NO_MATURE_MATCHING_VERSION")

    def test_frozen_inputs_reject_manifest_override_and_patch_drift(self):  # TC-QAQ-005-B
        root = self.workspace()
        lock = ROOT / "pnpm-lock.yaml"
        shutil.copyfile(lock, root / lock.name)
        shutil.copytree(ROOT / "patches", root / "patches")
        for source in [ROOT / "package.json", *ROOT.glob("packages/*/package.json"),
                       *(ROOT / app / "package.json" for app in ("web", "admin", "mobile"))]:
            dest = root / source.relative_to(ROOT)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, dest)
        self.resolve(root, frozen=True)
        self.assertEqual(hashlib.sha256((root / lock.name).read_bytes()).digest(), hashlib.sha256(lock.read_bytes()).digest(),
                         "Frozen resolution changed the lock")
        for group, key, error in (("devDependencies", "@playwright/test", "OUTDATED_LOCKFILE"),
                                  ("pnpm", "overrides", "LOCKFILE_CONFIG_MISMATCH")):
            changed = json.loads((ROOT / "package.json").read_text())
            if group == "pnpm":
                changed[group][key]["node-forge"] = "0.0.1"
            else:
                changed[group][key] = "0.0.1"
            (root / "package.json").write_text(json.dumps(changed))
            self.resolve(root, frozen=True, error=error)
        shutil.copyfile(ROOT / "package.json", root / "package.json")
        patch = root / MANIFEST["pnpm"]["patchedDependencies"]["metro@0.82.5"]
        patch.write_bytes(patch.read_bytes() + b"\n")
        self.resolve(root, frozen=True, error="LOCKFILE_CONFIG_MISMATCH")

    def test_installed_patches_match_locked_content(self):  # TC-QAQ-005-B
        patches = MANIFEST["pnpm"]["patchedDependencies"]
        self.assertEqual(set(patches), {"@expo/cli@0.24.24", "metro@0.82.5", "query-string@7.1.3"})
        self.assertEqual(set(patches.values()), {str(p.relative_to(ROOT)) for p in (ROOT / "patches").glob("*.patch")})
        for key, path in patches.items():
            checksum = hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
            self.assertIn(f"    hash: {checksum}\n    path: {path}\n", (ROOT / "pnpm-lock.yaml").read_text())
            slug = key.replace("/", "+") + "_patch_hash=" + checksum
            package = Path("node_modules/.pnpm") / slug / "node_modules" / key.rsplit("@", 1)[0]
            self.assertTrue((ROOT / package).is_dir(), f"Run the frozen install for {key}")
            subprocess.run(["git", "apply", "--check", "--reverse", f"--directory={package}", path],
                           check=True, cwd=ROOT, timeout=10)
