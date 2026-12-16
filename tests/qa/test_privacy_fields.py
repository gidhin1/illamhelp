"""Check DAT-001 source coverage with synthetic metadata and no live services."""
import csv
from pathlib import Path
import shutil
import unittest
from tempfile import TemporaryDirectory

from scripts.privacy_fields import inventory


ROOT = Path(__file__).resolve().parents[2]
SQL = "infra/db/migrations/V0001__baseline.sql"
DOCS = "docs/brd/contracts.md"
JAVA = "api-java/src/main/java/com/illamhelp/api/auth/AuthController.java"
RPC = "api-java/src/main/protobuf/media/media.proto"
EVENT = "proto/internal/events/media_events.proto"


class PrivacyFieldsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.root = Path(temp.name)
        for directory in ("api-java/src/main/java", "api-java/src/main/protobuf", "proto/internal/events",
                          "infra/db/migrations"):
            shutil.copytree(ROOT / directory, cls.root / directory)
        (cls.root / DOCS).parent.mkdir(parents=True)
        shutil.copyfile(ROOT / DOCS, cls.root / DOCS)

    def mutate(self, name, before, after):
        path = self.root / name
        text = path.read_text(encoding="utf-8")
        self.assertIn(before, text)
        self.addCleanup(path.write_text, text, encoding="utf-8")
        path.write_text(text.replace(before, after, 1), encoding="utf-8")

    def test_current_inventory(self):
        fields = inventory(self.root)
        with (ROOT / "docs/privacy/fields.csv").open(encoding="utf-8", newline="") as stream:
            rows = [(row["surface"], row["record"], row["field"]) for row in csv.DictReader(stream)]
        self.assertCountEqual(fields, rows)
        self.assertIn(("sql", "jobs", "discover_words"), fields)
        self.assertIn(("view", "people_public_members", "places"), fields)
        self.assertIn(("sql", "people_name_postings", "term"), fields)
        self.assertIn(("rpc", "UploadTicket", "required_headers"), fields)

    def test_sensitive_classes_survive_reclassification(self):
        # A valid class ID alone cannot catch a downgrade to a less restricted class.
        with (ROOT / "docs/privacy/fields.csv").open(encoding="utf-8", newline="") as stream:
            classes = {(r["surface"], r["record"], r["field"]): r["class_id"] for r in csv.DictReader(stream)}
        for surface, record, expected, names in (
            ("http", "AuthController.LoginRequest", "credential", "password otp"),
            ("http", "AuthController.RegisterRequest", "credential", "password"),
            ("http", "AuthController.RefreshRequest", "session", "refreshToken"),
            ("http", "KeycloakAuthService.AuthSession", "session", "accessToken refreshToken"),
            ("http", "ProfilesService.ProfileContact", "contact", "email phone alternatePhone fullAddress"),
            ("sql", "profiles", "contact", "pii_email_encrypted pii_phone_encrypted "
             "pii_alternate_phone_encrypted pii_full_address_encrypted"),
            ("sql", "users", "contact", "email_masked phone_masked"),
            ("sql", "jobs", "location", "location_text location_latitude location_longitude"),
            ("sql", "verification_requests", "verification", "document_media_ids notes reviewer_notes"),
            ("sql", "account_deletions", "erasure", "subject_hash"),
            ("rpc", "UploadTicket", "signed-link", "upload_url required_headers"),
            ("rpc", "ModerationMedia", "signed-link", "preview_url"),
            ("rpc", "DownloadableMedia", "signed-link", "download_url"),
            ("rpc", "GetModerationDetailsRequest", "verification", "verification_request_id"),
            ("event", "ConsentAccessCheckedEvent", "audit", "actor_user_id owner_user_id field allowed"),
        ):
            for field in names.split():
                with self.subTest(record=record, field=field):
                    self.assertEqual(classes[surface, record, field], expected)

    def test_undocumented_column(self):
        self.mutate(SQL, "CREATE TABLE users (", "CREATE TABLE users (private_note text,")
        with self.assertRaisesRegex(ValueError, "SQL field drift for users"):
            inventory(self.root)

    def test_changed_view(self):
        self.mutate(SQL, "SELECT d.*, u.username", "SELECT d.*, u.phone_masked, u.username")
        self.assertIn(("view", "people_public_members", "phone_masked"), inventory(self.root))

    def test_duplicate_sql_column(self):
        self.mutate(SQL, "CREATE TABLE users (", "CREATE TABLE users (username text,")
        with self.assertRaisesRegex(ValueError, "Duplicate.*users"):
            inventory(self.root)

    def test_undocumented_java_field(self):
        self.mutate(JAVA, "record LoginRequest(", "record LoginRequest(String extra,")
        with self.assertRaisesRegex(ValueError, "HTTP field drift for AuthController.LoginRequest"):
            inventory(self.root)

    def test_new_controller_record(self):
        self.mutate(JAVA, "public record LoginRequest", "public record Extra(String name) {} public record LoginRequest")
        with self.assertRaisesRegex(ValueError, "Undocumented controller record"):
            inventory(self.root)

    def test_rpc_register_drift(self):
        self.mutate(RPC, "message UploadTicket {", "message UploadTicket { string extra = 77;")
        with self.assertRaisesRegex(ValueError, "RPC field drift for UploadTicket"):
            inventory(self.root)

    def test_added_event_is_inventoried(self):
        self.mutate(EVENT, "message MediaChanged", "message Extra {string field = 1;} message MediaChanged")
        self.assertIn(("event", "Extra", "field"), inventory(self.root))

    def test_unsupported_proto_syntax(self):
        self.mutate(EVENT, "message MediaChanged {", "message MediaChanged { oneof value { string field = 2; }")
        with self.assertRaisesRegex(ValueError, "Unsupported nested protobuf"):
            inventory(self.root)

    def test_duplicate_proto_number(self):
        self.mutate(EVENT, "message MediaChanged {", "message MediaChanged { string field = 1;")
        with self.assertRaisesRegex(ValueError, "duplicate protobuf"):
            inventory(self.root)
