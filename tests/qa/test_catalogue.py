"""Regressions for test-design integrity. No services or member data required."""
import csv
import io
import re
import unittest
from collections import Counter, defaultdict
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory

from scripts import qa_catalogue as qa


class DesignTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.requirements = qa.read_rows([qa.ROOT / "BUSINESS_REQUIREMENTS.md", *qa.BRD.glob("*.md")])
        cls.cases = qa.read_rows((qa.QA / "cases").glob("*.md"), cases=True)

    def test_complete_mapping(self):
        qa.validate(self.requirements, self.cases)
        rows = list(qa.trace(self.requirements, self.cases))[1:]
        self.assertEqual({r[0] for r in rows}, self.requirements.keys())
        self.assertEqual({r[4] for r in rows}, self.cases.keys())
        for name, data in [("traceability.csv", qa.trace(self.requirements, self.cases)),
                           ("standards.csv", qa.reverse(self.requirements, self.cases))]:
            self.assertEqual((qa.QA / name).read_text(encoding="utf-8"), qa.as_csv(data))

    def test_design_counts_match_the_registers(self):
        by_annex = defaultdict(Counter)
        for key, row in self.requirements.items():
            if key[:3] not in {"BUS", "DEC", "FUT", "GAT", "UAT"}:
                by_annex[Path(row.source.split("#")[0]).name][row.cells[1]] += 1
        totals = sum(by_annex.values(), Counter())
        register = (qa.BRD / "acceptance.md").read_text().replace("**", "")
        for name, counts in [*by_annex.items(), ("Detailed rows", totals)]:
            marker = f"]({name}) |" if name in by_annex else f"| {name} |"
            values = [counts[state] for state in qa.STATES] + [sum(counts.values())]
            self.assertIn(marker + "".join(f" {n} |" for n in values), register)

        plan = (qa.ROOT / "TEST_PLAN.md").read_text()
        case_counts = Counter(row.source.split("#")[0] for row in self.cases.values())
        for source, count in case_counts.items():
            self.assertIn(f"]({source}) | {count} |", plan)
        self.assertIn(f"{len(self.cases)} test designs to {len(self.requirements)} BRD identifiers, "
                      f"including {sum(totals.values())} detailed rows", plan)

    def test_launch_language_matrix_matches_review_roles(self):
        annex = (qa.BRD / "languages.md").read_text()
        locales = re.findall(r"^\| ([^|]+) \| `([a-z]+-IN)` \| [^|]+ \| ([^|]+) \|$", annex, re.M)
        with (qa.ROOT / "docs/language/review-roles.csv").open(encoding="utf-8") as stream:
            roster = [(row["language"], row["locale"]) for row in csv.DictReader(stream)]
        self.assertEqual(len(locales), 11)
        self.assertCountEqual([(name, code) for name, code, _ in locales], roster)
        for name, code, direction in locales:
            self.assertEqual(direction, "Right to left" if code == "ur-IN" else "Left to right", name)

    def test_language_checks_and_release_gates(self):
        named = qa.named_assertions(self.cases)
        for requirement, gate, filename, automated in [
                ("LNG-001", "GAT-009", "test_language_inventory.py", "AB"),
                ("LNG-002", "GAT-008", "test_notice_languages.py", "AB"),
                ("LNG-003", "GAT-009", "test_language_review.py", "ABC"),
                ("LNG-004", "GAT-010", "test_language_messages.py", "ABCE")]:
            self.assertTrue(self.requirements[gate].cells[1].startswith("P0"))
            for key, row in self.cases.items():
                if key.startswith(f"TC-{requirement}-"):
                    self.assertEqual(row.cells[7], gate, key)
            for suffix in automated:
                self.assertIn(f"tests/qa/{filename}#L", named[f"TC-{requirement}-{suffix}"])
        for source in ("navigation.spec.ts", "staff-navigation.spec.ts", "NavBar.test.tsx",
                       "navigation-messages.test.mjs"):
            self.assertIn(f"/{source}#L", named["TC-LNG-004-C"])
        self.assertEqual(self.cases["TC-LNG-004-D"].cells[1], "Acceptance")
        self.assertIn("LNG-004", self.cases["TC-GAT-010-A"].cells[3])
        self.assertIn("UXQ-010", self.cases["TC-LNG-001-D"].cells[3])
        self.assertEqual(self.cases["TC-UXQ-010-P01"].cells[7], "GAT-012")
        self.assertEqual(self.cases["TC-UXQ-010-A"].cells[7], "GAT-015")

    def test_alert_delivery_table_covers_each_published_type_once(self):
        schema = (qa.ROOT / "infra/db/migrations/V0001__baseline.sql").read_text()
        enum = schema.split("CREATE TYPE notification_type AS ENUM (", 1)[1].split(");", 1)[0]
        types = re.findall(r"'(\w+)'", enum)
        types.remove("system_announcement")  # Reserved, no publisher.
        ledger = (qa.BRD / "alert-delivery.md").read_text()
        entries = [line.strip("|").split("|") for line in ledger.splitlines() if line.startswith("| `")]
        self.assertCountEqual([cells[0].strip(" `") for cells in entries], types)
        for cells in entries:
            self.assertEqual(len(cells), 6)
            self.assertTrue(all(field.strip() for field in cells))

    def test_verification_barrier_covers_http_and_media(self):
        named = qa.named_assertions(self.cases)
        for source in ("RegistrationRecoveryHttpTest.java", "media/MediaRecoveryGrpcTest.java",
                       "web/registration-language.spec.ts", "mobile/mobile-smoke.spec.ts"):
            self.assertIn(source + "#L", named["TC-IDN-007-A"])
        self.assertIn("RegistrationRecoveryHttpTest.java#L", named["TC-INT-001-H70"])
        self.assertIn("member_verification.mjs#L", named["TC-IDN-007-B"])
        for case in ("TC-JOB-004-A", "TC-JOB-004-B"):
            self.assertIn("BookingVerificationHttpTest.java#L", named[case])
        for case in ("TC-CON-002-A", "TC-CON-002-B"):
            self.assertIn("ConsentCommandHttpTest.java#L", named[case])
        self.assertIn("MemberMutationContractHttpTest.java#L", named["TC-VER-010-A"])
        for case in ("TC-APP-008-A", "TC-APP-008-B", "TC-VER-008-A"):
            self.assertIn("BookingVerificationHttpTest.java#L", named[case])
        self.assertIn("test_member_return.py#L", named["TC-IDN-007-B"])

    def test_member_ids_and_service_listings_have_cross_client_checks(self):
        named = qa.named_assertions(self.cases)
        for source in ("RegistrationRecoveryHttpTest.java", "ConnectionRecoveryHttpTest.java",
                       "shared-types/test/registration.test.ts", "web/src/app/auth/onboarding/page.test.tsx",
                       "web/src/lib/server/contact-proxy.test.ts", "mobile/tests/onboarding-messages.test.mjs"):
            self.assertIn(source + "#L", named["TC-IDN-004-A"])
        for source in ("RegistrationRecoveryHttpTest.java", "ProfileSharingHttpTest.java",
                       "PeopleSearchHttpTest.java", "DiscoverRankingHttpTest.java",
                       "shared-types/test/profile-edit.test.ts", "mobile/mobile-smoke.spec.ts", "web/smoke-suite.spec.ts"):
            self.assertIn(source + "#L", named["TC-PRF-008-A"])

    def test_recovery_links_component_http_and_ui_checks(self):
        named = qa.named_assertions(self.cases)
        for source in ("web/src/lib/api.test.ts", "admin/src/lib/api.test.ts", "mobile/src/api.test.ts",
                       "admin/admin-e2e.spec.ts", "web/full-flow.spec.ts", "mobile/mobile-full-flow.spec.ts",
                       "MemberMutationContractHttpTest.java", "StaffPagingHttpTest.java"):
            self.assertIn(source + "#L", named["TC-REL-004-A"])
        self.assertIn("media-client/test/index.test.ts#L", named["TC-INT-005-X"])
        self.assertIn("ApiBoundaryHttpTest.java#L", named["TC-INT-005-X"])
        self.assertIn("/VersionErasureTest.java#L", named["TC-ACC-005-A"])
        self.assertIn("/DeletionCheckpointIntegrationTest.java#L", named["TC-ACC-005-A"])
        self.assertIn("/DeletionUploadWindowIntegrationTest.java#L", named["TC-ACC-005-B"])
        self.assertIn("/DeletionCheckpointIntegrationTest.java#L", named["TC-ACC-005-B"])
        for case in ("TC-ACC-005-B", "TC-REL-004-A", "TC-REL-007-A"):
            self.assertIn("/JobsSearchServiceTest.java#L", named[case])
        self.assertIn("/MediaDerivativeEncoderTest.java#L", named["TC-MOD-007-A"])
        self.assertIn("/MediaLifecycleIntegrationTest.java#L", named["TC-MOD-007-A"])
        self.assertIn("mobile/tests/upload-recovery.test.mjs#L", named["TC-MOD-011-A"])
        self.assertIn("web/src/components/media/MediaUploadRetry.test.tsx#L", named["TC-MOD-011-A"])

    def test_browser_assertions_preserve_all_variants(self):
        named = qa.named_assertions(self.cases)
        self.assertIn("/web/full-flow.spec.ts#L", named["TC-CON-009-A"])
        self.assertIn("/mobile/mobile-full-flow.spec.ts#L", named["TC-CON-009-A"])
        self.assertIn("/ProfileSharingHttpTest.java#L", named["TC-INT-006-H65"])
        self.assertIn("/ProfileKeyRotationTest.java#L", named["TC-DAT-003-A"])
        self.assertIn("/session-renewal.test.ts#L", named["TC-SES-006-A"])
        self.assertIn("/web_cache.py#L", named["TC-SES-007-A"])
        self.assertIn("/staff_renewal.mjs#L", named["TC-SES-002-B"])
        self.assertIn("/member_recovery.mjs#L", named["TC-LNG-004-A"])
        self.assertIn("/test_member_return.py#L", named["TC-LNG-004-A"])
        self.assertIn("/AuthRecoveryHttpTest.java#L", named["TC-SES-002-B"])
        self.assertIn("/AuthTests.java#L", named["TC-SES-002-B"])
        self.assertIn("/CardQueryBudgetHttpTest.java#L", named["TC-NFR-007-A"])
        self.assertIn("/test_card_growth.py#L", named["TC-NFR-007-A"])
        self.assertIn("/web/card-growth.spec.ts#L", named["TC-NFR-007-A"])
        self.assertEqual(named["TC-NFR-007-A"].count("mobile/tests/card-growth.test.mjs#L"), 2)
        self.assertIn("/SessionProvider.test.tsx#L", named["TC-SES-002-B"])
        self.assertIn("admin/src/lib/api.test.ts#L", named["TC-SES-002-B"])
        self.assertIn("/staff_renewal.mjs#L", named["TC-REL-004-A"])
        self.assertIn("/test_fixture_provenance.py#L", named["TC-DAT-008-A"])
        self.assertIn("/DataQualityHttpTest.java#L", named["TC-DAT-009-P01"])
        self.assertIn("/web/applicant-review.spec.ts#L", named["TC-APP-003-A"])
        self.assertIn("/mobile/applicant-review.spec.ts#L", named["TC-APP-003-A"])
        self.assertIn("/web/analytics.spec.ts#L", named["TC-ANA-003-A"])
        self.assertIn("/web/analytics.spec.ts#L", named["TC-ANA-005-A"])
        self.assertIn("/web/analytics.spec.ts#L", named["TC-ANA-005-B"])
        with self.assertRaisesRegex(ValueError, "Unknown browser case"):
            qa.named_assertions({key: row for key, row in self.cases.items() if key != "TC-ANA-003-A"})

    def test_multiline_components_link_the_title_line(self):
        named = qa.named_assertions(self.cases)
        for case, filename, title in [
                ("TC-SES-007-A", "mobile/tests/session-isolation.test.mjs", "stops on %s"),
                ("TC-ADM-002-A", "admin/src/components/session/session-storage.test.ts", "cannot replay"),
                ("TC-DAT-005-A", "mobile/src/analytics.test.ts", "scope every delayed")]:
            number, = [n for n, line in enumerate((qa.ROOT / filename).read_text().splitlines(), 1)
                       if case in line and title in line]
            self.assertIn(f"{filename}#L{number}", named[case].split())

    def test_reverse_sets(self):
        for ref, _, _, reqs, gates, count, ids in list(qa.reverse(self.requirements, self.cases))[1:]:
            selected = {k for k, row in self.cases.items() if ref in row.cells[6].split()}
            self.assertEqual(set(ids.split()), selected)
            self.assertEqual(count, len(selected))
            self.assertEqual(set(reqs.split()), {key[3:10] for key in selected})
            self.assertEqual(set(gates.split()), {self.cases[key].cells[7] for key in selected})

    def test_recovery_inventory_counts_match_the_listed_operations(self):
        text = (qa.QA / "mutation-recovery.md").read_text()
        actions = re.findall(r"^\| `[A-Z]+ /api/", text, re.M)
        self.assertIn(f"{len(actions)} active HTTP operations", text)
        self.assertIn(f"{len(actions)} HTTP operations", (qa.BRD / "service-quality.md").read_text())
        self.assertIn(f"{len(actions)} HTTP actions", (qa.QA / "cases/service-quality.md").read_text())

    def test_mutations_must_have_one_recovery_entry(self):
        writes = {"POST /api/example", "MediaService.CompleteUpload"}
        entry = "| `POST /api/example` | Actor | Read back |"
        with self.assertRaisesRegex(ValueError, "Recovery entry drift"):
            qa.validate_recovery(writes, entry)
        with self.assertRaisesRegex(ValueError, "Duplicate recovery entry"):
            qa.validate_recovery(writes, entry + "\n" + entry)

    def test_reject_missing_direct_case(self):
        subset = {k: v for k, v in self.cases.items() if not k.startswith("TC-IDN-001-")}
        with self.assertRaisesRegex(ValueError, "No direct case.*IDN-001"):
            qa.validate(self.requirements, subset)

    def test_reject_reference_typos(self):
        for column, value in [(1, "Unchecked"), (6, "STD-995"), (7, "GAT-000")]:
            with self.subTest(value=value):
                cases = self.cases.copy()
                row = cases["TC-IDN-001-A"]
                cells = list(row.cells)
                cells[column] = value
                cases[cells[0]] = qa.Row(row.source, tuple(cells))
                with self.assertRaises(ValueError):
                    qa.validate(self.requirements, cases)

    def test_detect_disappeared_http_case(self):
        with self.assertRaisesRegex(ValueError, "target drift"):
            qa.check_contract({k: v for k, v in self.cases.items() if not k.endswith("-H01")})

    def test_summary_and_cell_safety(self):
        self.assertEqual(qa.plain("Read [account](../web/(mui)/page.tsx)."), "Read account.")
        with self.assertRaises(ValueError):
            qa.as_csv([["example", "  =1+2"]])


class RunSheetTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "sample.csv"
        self.cases = {"TC-ALT-001-A": qa.Row("test", (
            "TC-ALT-001-A", "Component", "Fixture", "Synthetic subject",
            "Open", "Visible", "STD-001", "GAT-009"))}
        self.header, self.record = list(qa.run_sheet(self.cases))

    def validate(self, records):
        with self.path.open("w", newline="", encoding="utf-8") as stream:
            csv.writer(stream).writerows([self.header, *records])
        out = io.StringIO()
        with redirect_stdout(out):
            qa.report(self.path, self.cases)
        return out.getvalue()

    def result(self, **changes):
        data = dict(zip(self.header, self.record))
        data.update(Variant="dark", Build="build-test", Environment="fixture", Tester="tester",
                    UTC="2026-12-15T00:00:00Z", Result="Pass", Actual="Visible", Evidence="internal-proof")
        data.update(changes)
        return list(data.values())

    def test_not_run_is_distinct(self):
        self.assertIn("'Not run': 1", self.validate([self.record]))

    def test_independent_variants(self):
        self.assertIn("'Pass': 2", self.validate([self.result(), self.result(Variant="light")]))
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            self.validate([self.result(), self.result()])

    def test_incomplete_unsupported_or_edited_results(self):
        for fields in [{"UTC": "local"}, {"Evidence": ""}, {"Result": "Skipped"}, {"Expected": "Different"},
                       {"Result": "Excluded", "Issue or approval": "authority"}, {"Result": "Fail"},
                       {"Result": "Blocked", "Actual": ""}]:
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                self.validate([self.result(**fields)])

    def test_missing_record(self):
        with self.assertRaisesRegex(ValueError, "Missing run rows"):
            self.validate([])


if __name__ == "__main__":
    unittest.main()
