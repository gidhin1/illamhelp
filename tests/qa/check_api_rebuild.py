"""TC-QAQ-005-P01. Check packaged contracts and compare clean, incremental or tested builds."""
import argparse
import hashlib
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[2]
INPUTS = ("api-java/pom.xml", "api-java/src", "infra/db/migrations", "proto/internal/events")
PROTO_ROOTS = (Path("api-java/src/main/protobuf"), Path("proto/internal/events"))


def snapshot():
    """Freeze only Maven's API inputs, without target files or deployment settings."""
    files = {}
    for name in INPUTS:
        source = ROOT / name
        if not source.exists():
            raise SystemExit(f"Missing API build input: {name}")
        for path in [source, *sorted(source.rglob("*"))]:
            if path.is_symlink():
                raise SystemExit(f"Unexpected symlink in build inputs: {path.relative_to(ROOT)}")
            if path.is_file():
                files[path.relative_to(ROOT)] = path.read_bytes()
    manifest = hashlib.sha256()
    for name, data in files.items():
        manifest.update(name.as_posix().encode() + b"\0" + hashlib.sha256(data).digest())
    print("API input manifest SHA-256", manifest.hexdigest(), flush=True)
    return files


def rebuild(directory, files):
    for name, data in files.items():
        dest = directory / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
    return package(directory)


def package(directory):
    try:
        subprocess.run(["mvn", "-B", "-o", "-q", "-f", "api-java/pom.xml", "-DskipTests", "package"],
                       cwd=directory, check=True)
    except subprocess.CalledProcessError as error:
        raise SystemExit("Offline rebuild failed. Check the Maven output and local dependency cache.") from error
    jars = list((directory / "api-java/target").glob("*.jar"))
    if len(jars) != 1:
        raise SystemExit(f"Expected one runnable JAR, found {len(jars)}")
    return jars[0]


def check_contracts(jar_path, files):
    """Even identical builds can both omit a contract or package stale content."""
    with ZipFile(jar_path) as jar:
        for root in PROTO_ROOTS:
            sources = [name for name in files if name.is_relative_to(root) and name.suffix == ".proto"]
            if not sources:
                raise SystemExit(f"No Protobuf contracts found under {root}")
            for name in sources:
                entry = "BOOT-INF/classes/" + name.relative_to(root).as_posix()
                if entry not in jar.namelist() or jar.read(entry) != files[name]:
                    raise SystemExit(f"Missing or changed packaged Protobuf contract: {entry}")


def digest(stream):
    result = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        result.update(chunk)
    return result.hexdigest()


def inspect(label, path):
    with path.open("rb") as stream:
        checksum = digest(stream)
    print(label, "JAR SHA-256", checksum, flush=True)
    libraries = hashlib.sha256()
    entries = {}
    with ZipFile(path) as jar:
        for name in sorted(jar.namelist()):
            if name in entries:
                raise SystemExit("Duplicate entry in the API JAR")
            if name.endswith("/"):
                continue
            with jar.open(name) as stream:
                entries[name] = digest(stream)
            if name.startswith("BOOT-INF/lib/") and name.endswith(".jar"):
                libraries.update(name.encode() + b"\0" + entries[name].encode())
    print(label, "dependency manifest SHA-256", libraries.hexdigest(), flush=True)
    return checksum, entries


def compare(first, second):
    baseline, original = inspect("Reference", first)
    candidate, rebuilt = inspect("Rebuilt", second)
    if baseline == candidate:
        return baseline
    changed = sum(original[name] != rebuilt[name] for name in original.keys() & rebuilt.keys())
    missing = len(rebuilt.keys() - original.keys())
    extra = len(original.keys() - rebuilt.keys())
    if not (changed or missing or extra):
        raise SystemExit("API JARs differ in archive metadata, compression or ordering")
    raise SystemExit(f"API JAR mismatch. Reference has {changed} changed, {missing} missing and {extra} extra files. "
                     "Check stale compiler outputs, build inputs and the JDK. Verify again from a clean checkout.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tested-jar", type=Path,
                        help="Compare the JAR from pnpm test to one fresh build instead of building twice")
    parser.add_argument("--github-output", type=Path, help="Record the verified digest for downstream CI steps")
    args = parser.parse_args()
    if args.github_output and not args.tested_jar:
        parser.error("CI output requires a tested JAR")
    if args.tested_jar and not args.tested_jar.is_file():
        parser.error("Expected an existing tested JAR")
    files = snapshot()
    with tempfile.TemporaryDirectory(prefix="illamhelp-rebuild-") as temp:
        first = args.tested_jar or rebuild(Path(temp) / "first", files)
        workspace = Path(temp) / "second"
        clean = rebuild(workspace, files)
        verified = compare(first, clean)
        check_contracts(clean, files)
        if not args.tested_jar:
            # Only move outputs in our own scratch build. Keep the protoc cache
            # and source mtimes intact so Maven exercises incremental packaging.
            (clean.parent / "classes").rename(workspace / "previous-classes")
            clean.rename(workspace / "previous.jar")
            compare(first, package(workspace))
    if args.github_output:
        with args.github_output.open("a", encoding="utf-8") as output:
            output.write(f"sha256={verified}\n")
    print("API JARs match byte for byte.")


if __name__ == "__main__":
    main()
