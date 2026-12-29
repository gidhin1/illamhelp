"""English reference checks use application sources and synthetic fixtures only."""
from pathlib import Path
import plistlib
import tempfile
import unittest

from scripts import language_inventory as inventory


class LanguageInventoryTest(unittest.TestCase):
    def test_screen_inventory(self):  # TC-LNG-001-A
        screens = inventory.screens()
        self.assertEqual(set(screens), {f"SCR-{i:03}" for i in range(1, 76)})
        sources, records = inventory.scan()
        catalogue = inventory.catalogue(screens, sources, records)
        messages = catalogue["messages"]
        self.assertEqual(len(messages), len({m["id"] for m in messages}))
        self.assertTrue(all(m["owner"] and m["trigger"] and m["capture"] for m in messages))
        self.assertTrue(all(m["disposition"] == "exclude" for m in messages if m["context"] == "protocol"))
        setup = [m for m in messages if m["context"].startswith((
            "onboarding.", "onboardingRecovery.", "registration.", "registrationRecovery.", "nativeWelcome.",
            "identity.", "identityRecovery.", "nativeIdentityRecovery.", "staff.", "staffRecovery.", "issuer.",
            "navigation.", "staffNavigation.", "staffAudit.", "staffDashboard.", "staffModeration.",
            "staffVerification.", "staffSafety.", "staffTools.", "staffToolsRecovery.", "job"))]
        self.assertTrue(all(m["risk"] == "critical" and m["disposition"] == "review" for m in setup))
        for message in setup:
            if message["context"].startswith("staff") and not message["context"].startswith(
                    ("staff.", "staffRecovery.", "staffNavigation.")):
                self.assertEqual(message["owner"], "Staff tools")
                self.assertEqual(tuple(message["screens"]), inventory.message_screens(message["context"]))
            if message["context"].startswith("job"):
                self.assertEqual(message["owner"], "Native apps" if message["context"].startswith("jobNative.")
                                 else "Shared clients")
                self.assertEqual(tuple(message["screens"]), inventory.message_screens(message["context"]))
        by_key = {m["context"]: m["screens"] for m in setup}
        self.assertEqual(len(setup), len(by_key))
        for key, expected in {
            "navigation.homeLink": ["SCR-001"],
            "navigation.skipToContent": ["SCR-001", "SCR-002"],
            "navigation.assignedJobs": ["SCR-002", "SCR-052"],
            "navigation.postedByMe": ["SCR-002", "SCR-013", "SCR-015", "SCR-017", "SCR-018", "SCR-053", "SCR-058"],
            "navigation.systemTheme": ["SCR-053"],
            "navigation.privacyPolicy": ["SCR-002", "SCR-035", "SCR-036", "SCR-037", "SCR-038", "SCR-069"],
            "jobCommon.applyFor": ["SCR-014", "SCR-074"],
            "jobCommon.applicationMessage": ["SCR-014", "SCR-019", "SCR-061", "SCR-074"],
            "jobCommon.withdrawalFinal": ["SCR-018", "SCR-060", "SCR-061"],
            "jobCommon.matchPlace": ["SCR-013", "SCR-057"],
            "jobCommon.reportOwner": ["SCR-019"],
            "jobCommon.reportApplication": ["SCR-020", "SCR-062"],
            "jobLists.discoverTitle": ["SCR-013"],
            "jobLists.trade": ["SCR-013", "SCR-057"],
            "jobLists.publicLocationHint": ["SCR-016", "SCR-058"],
            "jobLists.categoryMinimum": ["SCR-016", "SCR-058"],
            "jobLists.publicLocationMaximum": ["SCR-016", "SCR-058"],
            "jobLists.noAssigned": ["SCR-017"],
            "jobNative.outcomeDated": ["SCR-060"],
            "jobNative.cameraDenied": ["SCR-062"],
            "jobNative.camera": ["SCR-062", "SCR-071"],
            "jobNative.cancelApplication": ["SCR-061"],
            "jobDetails.appliedOn": ["SCR-020", "SCR-062"],
            "jobDetails.shareAddress": ["SCR-021", "SCR-062"],
            "jobDetails.viewAddress": ["SCR-021", "SCR-061"],
            "jobDetails.addressChanged": ["SCR-021", "SCR-061", "SCR-062"],
            "jobDetails.applicantTotal.one": ["SCR-020", "SCR-062"],
            "jobDetails.shortlistedTotal.other": ["SCR-020", "SCR-062"],
            "jobDetails.mediaPicker": ["SCR-022", "SCR-062", "SCR-071"],
            "jobDetails.mediaEmpty": ["SCR-022", "SCR-062", "SCR-072"],
            "jobDetails.uploaded.one": ["SCR-022", "SCR-062"],
            "jobDetails.uploaded.other": ["SCR-022", "SCR-062"],
            "jobBooking.postedSuccess": ["SCR-016", "SCR-058"],
            "jobBooking.revokePrompt": ["SCR-021", "SCR-062"],
            "jobBooking.paymentDone": ["SCR-021", "SCR-062"],
            "jobBooking.paymentReceived": ["SCR-021", "SCR-061", "SCR-062"],
            "staffNavigation.verificationShort": ["SCR-039"],
            "staffToolsRecovery.signOut": ["SCR-039"],
            "staffSafety.title": ["SCR-075"],
            "staffTools.notFound": ["SCR-048"],
            "staffTools.memberChanged": ["SCR-047"],
            "staffTools.visible": ["SCR-041", "SCR-047", "SCR-075"],
            "staffTools.queueFailed": ["SCR-042", "SCR-044", "SCR-075"],
            "staffTools.restart": ["SCR-042", "SCR-044", "SCR-047", "SCR-075"],
            "staffTools.rejectVerification": ["SCR-046"],
            "staffTools.previewFailed": ["SCR-074"],
            "staffAudit.sharedBy": ["SCR-047"],
            "staffDashboard.decisions.one": ["SCR-041"],
            "staffDashboard.decisions.other": ["SCR-041"],
            "staffModeration.queueCount.one": ["SCR-042"],
            "staffModeration.queueCount.other": ["SCR-042"],
            "staffModeration.detailUnconfirmed": ["SCR-042"],
            "staffModeration.detailAudio": ["SCR-043"],
            "staffModeration.detailPreviewAlt": ["SCR-043", "SCR-074"],
            "staffModeration.profileMedia": ["SCR-042", "SCR-043"],
            "staffModeration.contactDetails": ["SCR-042", "SCR-043", "SCR-046"],
            "staffModeration.detailReason": ["SCR-046"],
            "staffModeration.detailApproved": ["SCR-046"],
            "staffVerification.documents.one": ["SCR-044"],
            "staffVerification.documents.other": ["SCR-044"],
            "staffVerification.unconfirmed": ["SCR-044"],
            "staffVerification.utilityBill": ["SCR-044", "SCR-045"],
            "staffVerification.notesHint": ["SCR-045"],
            "staffVerification.previewDescription": ["SCR-045", "SCR-074"],
            "staffVerification.approveEffect": ["SCR-046"],
            "staffVerification.rejectedReceipt": ["SCR-046"],
            "identity.verificationError": ["SCR-006", "SCR-049"],
            "identity.expired": ["SCR-003", "SCR-006", "SCR-039", "SCR-040", "SCR-049"],
            "identity.requiredTitle": ["SCR-003"],
            "identity.google": ["SCR-006", "SCR-007", "SCR-049", "SCR-050"],
            "identity.password": ["SCR-006", "SCR-009", "SCR-040", "SCR-049"],
            "identity.reset": ["SCR-006", "SCR-009", "SCR-049"],
            "identity.invalidCredentials": ["SCR-006", "SCR-009", "SCR-049"],
            "identity.missingUser": ["SCR-006", "SCR-009", "SCR-040", "SCR-049"],
            "issuer.resetTitle": ["SCR-009", "SCR-049"],
            "issuer.checkEmail": ["SCR-009", "SCR-049"],
            "issuer.passwordMismatch": ["SCR-009", "SCR-049"],
            "issuer.invalidLink": ["SCR-009", "SCR-049"],
            "staff.requiredDetails": ["SCR-039"],
            "identity.missingPassword": ["SCR-006", "SCR-040", "SCR-049"],
            "identityRecovery.webDetails": ["SCR-003", "SCR-006", "SCR-007", "SCR-039", "SCR-040"],
            "nativeIdentityRecovery.retry": ["SCR-049", "SCR-050"],
            "staff.authenticator": ["SCR-040"],
            "staffRecovery.details": ["SCR-039", "SCR-040"],
            "registration.accept": ["SCR-007", "SCR-050"],
            "registration.memberIdHint": ["SCR-007", "SCR-050"],
            "registration.passwordHint": ["SCR-007", "SCR-050"],
            "registration.newTab": ["SCR-007"],
            "registrationRecovery.webDetails": ["SCR-007"],
            "registrationRecovery.nativeDetails": ["SCR-050"],
            "nativeWelcome.home": ["SCR-049", "SCR-050"],
            "nativeWelcome.openTerms": ["SCR-050"],
            "onboarding.accept": ["SCR-008", "SCR-051"],
            "onboarding.verifyEmail": ["SCR-008", "SCR-051"],
            "onboarding.expired": ["SCR-049"],
            "onboarding.acceptError": ["SCR-051"],
            "onboardingRecovery.nativeDetails": ["SCR-051"],
            "onboardingRecovery.webDetails": ["SCR-008"],
            "onboardingRecovery.reviewDeletion": ["SCR-008"],
        }.items():
            self.assertEqual(by_key[key], expected, key)
        job_messages = {".".join(key.split(".")[:2]) for key in by_key if key.startswith("job")}
        expected_jobs = {f"{name}.{key}" for name, groups in inventory.JOB_SCREEN_GROUPS.items()
                         for _, keys in groups for key in keys.split()}
        self.assertEqual(job_messages, expected_jobs)
        self.assertEqual(by_key["jobRecovery.message"],
                         [f"SCR-{i:03}" for i in (*range(13, 23), *range(57, 63))])
        with self.assertRaisesRegex(ValueError, "job message screen"):
            inventory.message_screens("jobDetails.unassignedControl")
        diagnostics = [m for m in messages if m["source"].endswith("/MemberOnboarding.java")]
        self.assertTrue(diagnostics and all(m["disposition"] == "exclude" for m in diagnostics))
        for unknown in ("web/src/app/forgotten/page.tsx", "mobile/src/screens/OtherScreen.tsx",
                        "admin/src/app/forgotten/page.tsx"):
            with self.assertRaisesRegex(ValueError, "Unmapped"):
                inventory.check(screens, sources | {unknown}, records)
        events = [r.kind for r in records if r.kind.startswith("inbox/")]
        self.assertIn("inbox/job_application_cancelled", events)
        for event in ("job_booking_paused", "job_booking_resumed", "verification_withdrawn"):
            self.assertEqual(events.count("inbox/" + event), 2, event)
        inbox = [m for m in messages if m["context"].startswith("inbox/")]
        self.assertTrue(all(m["screens"] == ["SCR-032", "SCR-066"] for m in inbox))
        for event, owner, worker in [("job_application_accepted", "Provider assigned", "Application accepted!"),
                                     ("job_assignment_revoked", "Job reopened", "Assignment revoked")]:
            recipients = {m["text"]: m["recipient"] for m in inbox if m["context"] == "inbox/" + event}
            self.assertEqual(recipients[owner], "owner")
            self.assertEqual(recipients[worker], "worker")
        self.assertTrue(any(m["context"] == "media outcome" and {"SCR-032", "SCR-066"} <= set(m["screens"])
                            for m in messages))
        self.assertEqual(2, sum(r.text in {"Job reopened", "Assignment revoked"}
                                for r in records if r.kind == "inbox/job_assignment_revoked"))
        with self.assertRaisesRegex(ValueError, "producer"):
            inventory.check(screens, sources, [r for r in records if r.kind != "inbox/job_payment_done"])
        sample = records[0]._replace(text="Changed source")
        with self.assertRaisesRegex(ValueError, "changed"):
            inventory.check(screens, sources, [sample, *records[1:]])

    def test_message_context(self):  # TC-LNG-001-B
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "Example.tsx"
            path.write_text('const label = <Text accessibilityLabel="Return home">'
                            '{`Welcome to IllamHelp, ${name}`}</Text>;', encoding="utf-8")
            label, body = inventory.client_records([str(path)])
        self.assertEqual(label.kind, "accessibilityLabel")
        self.assertEqual(body.text, "Welcome to IllamHelp, {0}")
        self.assertEqual(inventory.protected(body.text), ["IllamHelp", "{0}"])
        self.assertEqual(inventory.protected("Type DELETE to confirm"), ["DELETE"])
        counts = inventory.words([("high", body.text), ("critical", body.text),
                                  ("standard", "Save now"), ("standard", "Save now")])
        self.assertEqual(counts, {"critical": 2, "high": 0, "standard": 2})
        self.assertEqual(inventory.words([("critical", "IllamHelp {0} DELETE")])["critical"], 0)

    def test_shared_labels_and_protocol_exclusions(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            examples = {
                "Labels.tsx": '<Panel ariaLabel="Access history" titleId="dialog-id" eyebrow="Account" '
                              'pickerLabel="Choose photos" cameraLabel="Take a photo" '
                              'pickLabel={isPrivate ? "Add document" : "Add file"} uploadLabel="Upload" />;',
                "Table.ts": 'const columns = [{ header: "Actor → Target" }]; '
                            'const progress = busy ? "Uploading..." : "Below 50%";',
                "server/member-auth.ts": 'const query = {scope: "openid email profile"}; '
                                         'throw new Error("Internal identity failure");',
                "ui-errors.ts": 'const fallback = "Request failed"; '
                                'const pairs = [["Invalid credentials", "Check your details."]];',
                "admin/src/lib/api.ts": 'throw new Error("Missing media receipt"); '
                                        'throw new Error("New staff error");',
                "admin/src/components/session/SessionProvider.tsx":
                    'throw new Error("useSession must be used within SessionProvider"); '
                    '<Panel title="Missing media receipt" />;',
                "web/src/lib/api.ts": 'throw new Error("Invalid verification queue");',
            }
            for name, source in examples.items():
                (base / name).parent.mkdir(parents=True, exist_ok=True)
                (base / name).write_text(source, encoding="utf-8")
            records = inventory.client_records([str(base / name) for name in examples])
        self.assertEqual({r.text for r in records if r.kind == "protocol"},
                         {"openid email profile", "Internal identity failure", "Request failed", "Invalid credentials",
                          "Missing media receipt", "useSession must be used within SessionProvider"})
        self.assertEqual({r.text for r in records if r.kind != "protocol"},
                         {"Access history", "Account", "Choose photos", "Take a photo", "Add document",
                          "Add file", "Upload", "Actor → Target", "Uploading...", "Below 50%", "Check your details.",
                          "Missing media receipt", "New staff error", "Invalid verification queue"})

    def test_job_protocol_inputs_are_distinct_from_displayed_words(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            web = base / "web/src/app/(mui)/jobs/JobsWorkspace.tsx"
            native = base / "mobile/src/screens/JobsScreen.tsx"
            for path in (web, native):
                path.parent.mkdir(parents=True)
            web.write_text('<Panel reportLabel="Report job">{jobVisibilityLabel("public")}'
                           '{renderBooking(job, "owner")}</Panel>;', encoding="utf-8")
            native.write_text('<Text>{jobVisibilityLabel("connections_only")}{renderBooking(job, "provider")}'
                              '{renderBooking(job, "owner")}{renderBooking(job, "Unexpected role")}'
                              '{bookingConflict("assign", true, status, code, "assign")}'
                              '{jobVisibilityLabel("Unreviewed audience")}{"public"}</Text>;', encoding="utf-8")
            records = inventory.client_records([str(web), str(native)])
        self.assertCountEqual([r.text for r in records if r.kind == "protocol"],
                              ["public", "connections_only", "provider", "owner", "assign"])
        self.assertCountEqual([r.text for r in records if r.kind != "protocol"],
                              ["Report job", "owner", "Unexpected role", "Unreviewed audience", "public", "assign"])

    def test_extract_only_generated_permission_fields_when_present(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.assertEqual(inventory.generated_prompts(root), {"ios": None, "android": None})
            ios = root / "mobile/ios/IllamHelp/Info.plist"
            android = root / "mobile/android/app/src/main/AndroidManifest.xml"
            for path in (ios, android):
                path.parent.mkdir(parents=True)
            ios.write_bytes(plistlib.dumps({"NSCameraUsageDescription": "Use the camera", "other": "ignore"}))
            android.write_text('<manifest xmlns:android="http://schemas.android.com/apk/res/android">'
                               '<uses-permission android:name="android.permission.CAMERA"/>'
                               '<application android:name="ignore"/></manifest>', encoding="utf-8")
            self.assertEqual(inventory.generated_prompts(root),
                             {"ios": {"NSCameraUsageDescription": "Use the camera"},
                              "android": ["android.permission.CAMERA"]})

    def test_permission_scan_is_bounded_and_literal_only(self):
        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / "AndroidManifest.xml"
            root = '<manifest xmlns:android="http://schemas.android.com/apk/res/android">'
            literal = '<uses-permission android:name="android.permission.CAMERA"/>'
            manifest.write_text(root + "<!--" + literal + "-->" + literal + "</manifest>")
            self.assertEqual(inventory.android_permissions(manifest), ["android.permission.CAMERA"])
            for extra in ["<!DOCTYPE manifest>", '<uses-permission android:name="&unknown;"/>',
                          '<uses-permission android:name="${appId}.READ"/>', " " * (512 * 1024)]:
                manifest.write_text(root + extra + "</manifest>")
                with self.assertRaises(ValueError):
                    inventory.android_permissions(manifest)
