"""TC-DAT-006-A. Local exit exercise using synthetic rows and fictional locations."""
import sqlite3
import unittest


class MockCustodian:
    """Each custodian has its own grants, data and processing location."""

    def __init__(self):
        self.location = "allowed"
        self.database = sqlite3.connect(":memory:")
        self.database.executescript("""
            CREATE TABLE credentials (principal TEXT PRIMARY KEY, tenant TEXT);
            CREATE TABLE records (tenant TEXT, ref TEXT, value TEXT, PRIMARY KEY (tenant, ref));
            INSERT INTO credentials VALUES ('retiring', 'A'), ('other', 'B');
            INSERT INTO records VALUES ('A', 'shared', 'A-only'), ('A', 'second', 'A-second'),
                                       ('B', 'shared', 'B-only');
        """)

    def export(self, principal, tenant, destination):
        if self.location != "allowed" or destination != "allowed":
            raise PermissionError("Unapproved transfer")
        if not self.database.execute(
            "SELECT 1 FROM credentials WHERE principal=? AND tenant=?", (principal, tenant)
        ).fetchone():
            raise PermissionError("No active tenant grant")
        return self.database.execute(
            "SELECT ref, value FROM records WHERE tenant=? ORDER BY ref", (tenant,)
        ).fetchall()

    def terminate(self, tenant):
        with self.database:
            self.database.execute("DELETE FROM credentials WHERE tenant=?", (tenant,))
            self.database.execute("DELETE FROM records WHERE tenant=?", (tenant,))


class ProcessorExitTest(unittest.TestCase):
    def setUp(self):
        self.custodians = {"processor": MockCustodian(), "subprocessor": MockCustodian()}
        for custodian in self.custodians.values():
            self.addCleanup(custodian.database.close)

    def export_before_exit(self):
        expected = [("second", "A-second"), ("shared", "A-only")]
        for custodian in self.custodians.values():
            exported = custodian.export("retiring", "A", "allowed")
            if exported != expected:
                raise ValueError("Export differs from inventory")

    def reconcile_exit(self, attestations):
        if set(attestations) != set(self.custodians):
            raise ValueError("Missing or unknown attestation")
        for name, custodian in self.custodians.items():
            if attestations[name] != ("A", "deleted"):
                raise ValueError("Wrong scope or unresolved status")
            for table in ("records", "credentials"):
                if custodian.database.execute(f"SELECT 1 FROM {table} WHERE tenant='A'").fetchone():
                    raise ValueError("Residual records or access")

    def test_two_tenant_export_deletion_and_revocation(self):
        self.export_before_exit()
        for custodian in self.custodians.values():
            with self.assertRaises(PermissionError):
                custodian.export("other", "A", "allowed")
            custodian.terminate("A")
            custodian.terminate("A")  # Duplicate termination notice
            with self.assertRaises(PermissionError):
                custodian.export("retiring", "A", "allowed")
            self.assertEqual(custodian.export("other", "B", "allowed"), [("shared", "B-only")])
            with self.assertRaises(PermissionError):
                custodian.export("other", "B", "outside")
        self.reconcile_exit({"processor": ("A", "deleted"), "subprocessor": ("A", "deleted")})

    def test_disallowed_transfer_or_unapproved_subprocessor_location(self):
        for custodian in self.custodians.values():
            for destination in ("outside", ""):
                with self.assertRaises(PermissionError):
                    custodian.export("retiring", "A", destination)
        self.custodians["subprocessor"].location = "outside"
        with self.assertRaises(PermissionError):
            self.export_before_exit()

    def test_mismatched_downstream_export_blocks_exit(self):
        self.custodians["subprocessor"].database.execute(
            "UPDATE records SET value='unexpected' WHERE tenant='A' AND ref='shared'"
        )
        with self.assertRaisesRegex(ValueError, "inventory"):
            self.export_before_exit()

    def test_incomplete_deletion_or_missing_receipt_cannot_close(self):
        self.custodians["processor"].terminate("A")
        receipts = {"processor": ("A", "deleted"), "subprocessor": ("A", "deleted")}
        with self.assertRaisesRegex(ValueError, "Residual"):
            self.reconcile_exit(receipts)
        self.custodians["subprocessor"].terminate("A")
        for wrong in (("B", "deleted"), ("A", "pending")):
            with self.assertRaisesRegex(ValueError, "scope"):
                self.reconcile_exit({**receipts, "subprocessor": wrong})
        with self.assertRaisesRegex(ValueError, "Missing"):
            self.reconcile_exit({"processor": receipts["processor"]})
