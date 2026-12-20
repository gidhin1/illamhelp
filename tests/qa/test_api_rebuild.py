"""Keep the release comparison strict even if the application libraries match."""
from contextlib import redirect_stdout
import hashlib
import io
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from check_api_rebuild import check_contracts, compare, main


class ApiRebuildTest(unittest.TestCase):
    def setUp(self):
        scratch = TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.directory = Path(scratch.name)
        self.inputs = {
            Path("api-java/src/main/protobuf/media/example.proto"): b"fixture",
            Path("proto/internal/events/example.proto"): b"event",
        }

    def compare(self, first, second):
        with redirect_stdout(io.StringIO()):
            return compare(first, second)

    def archive(self, name, *, code=b"first", dependency=b"library", proto=True, comment=b""):
        path = self.directory / name
        with ZipFile(path, "w") as jar:
            jar.writestr("BOOT-INF/classes/Example.class", code)
            jar.writestr("BOOT-INF/lib/example.jar", dependency)
            if proto:
                jar.writestr("BOOT-INF/classes/media/example.proto", b"fixture")
            jar.writestr("BOOT-INF/classes/example.proto", b"event")
            jar.comment = comment
        return path

    def test_match_and_archive_drift(self):  # TC-QAQ-005-P01
        reference = self.archive("reference.jar")
        self.assertEqual(self.compare(reference, reference), hashlib.sha256(reference.read_bytes()).hexdigest())
        with self.assertRaisesRegex(SystemExit, "archive metadata"):
            self.compare(reference, self.archive("metadata.jar", comment=b"different"))

    def test_stale_classes_missing_resource_and_changed_dependency(self):  # TC-QAQ-005-P01
        clean = self.archive("clean.jar")
        with self.assertRaisesRegex(SystemExit, "1 changed, 1 missing and 0 extra"):
            self.compare(self.archive("incremental.jar", code=b"stale", proto=False), clean)
        with self.assertRaisesRegex(SystemExit, "1 changed, 0 missing and 0 extra"):
            self.compare(clean, self.archive("dependency.jar", dependency=b"changed"))

    def test_contracts_match_source_even_when_both_packages_agree(self):  # TC-QAQ-005-P01
        jar = self.archive("equal.jar")
        check_contracts(jar, self.inputs)
        with self.assertRaisesRegex(SystemExit, "media/example.proto"):
            check_contracts(self.archive("missing.jar", proto=False), self.inputs)
        with self.assertRaisesRegex(SystemExit, "classes/example.proto"):
            check_contracts(jar, {**self.inputs, Path("proto/internal/events/example.proto"): b"edited"})
        with self.assertRaisesRegex(SystemExit, "No Protobuf contracts"):
            check_contracts(jar, {})

    def test_ci_exports_only_a_verified_digest(self):  # TC-QAQ-005-P01
        reference = self.archive("tested.jar")
        output = self.directory / "output"
        args = ["check_api_rebuild.py", "--tested-jar", str(reference), "--github-output", str(output)]
        with patch("sys.argv", args), patch("check_api_rebuild.snapshot", return_value=self.inputs), \
                patch("check_api_rebuild.rebuild") as rebuild, redirect_stdout(io.StringIO()):
            rebuild.return_value = self.archive("stale.jar", code=b"changed")
            with self.assertRaisesRegex(SystemExit, "API JAR mismatch"):
                main()
            self.assertFalse(output.exists())
            with patch("check_api_rebuild.snapshot", return_value={**self.inputs,
                    Path("proto/internal/events/example.proto"): b"stale"}):
                rebuild.return_value = reference
                with self.assertRaisesRegex(SystemExit, "packaged Protobuf contract"):
                    main()
            self.assertFalse(output.exists())
            rebuild.return_value = reference
            main()
            self.assertEqual(output.read_text(), f"sha256={hashlib.sha256(reference.read_bytes()).hexdigest()}\n")
