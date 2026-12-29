"""Collect English source candidates for human review. Never execute application code."""
import argparse
import csv
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import tempfile
from typing import NamedTuple
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
LEDGER = ROOT / "docs/language/english-baseline.csv"
CHANNELS = ROOT / "docs/language/channels.csv"
FIELDS = ["source", "screens", "owner", "risk", "occurrences", "digest"]
RISKS = ("standard", "high", "critical")
INBOX_SCREENS = ("SCR-032", "SCR-066")
PROTECTED = re.compile(
    r"https?://[^\s<>]+|[\w.+-]+@[\w.-]+|\$\([A-Z_]+\)|\{(?:\d+|[a-z][A-Za-z0-9]*)\}|[₹%]|\b\w+_\w+\b|"
    r"\b(?:IllamHelp|DELETE|INR|OTP|PIN|MFA|ID|"
    r"JPEG|PNG|WebP|MP4|PDF|MB|GB|Android|Google|Facebook|iPhone|Apple|iOS|\d+(?:[.,]\d+)*)\b"
)


class Record(NamedTuple):
    file: str
    line: int
    kind: str
    text: str
    recipient: str | None = None


def protected(text):
    return PROTECTED.findall(text)


def distinct(entries):
    highest = {}
    for risk, text in entries:
        key = " ".join(text.split())
        highest[key] = max(highest.get(key, 0), RISKS.index(risk))
    return {text: RISKS[tier] for text, tier in highest.items()}


def words(entries):
    counts = dict.fromkeys(RISKS, 0)
    for text, risk in distinct(entries).items():
        counts[risk] += len(re.findall(r"[A-Za-z]+(?:[’'-][A-Za-z]+)*", PROTECTED.sub(" ", text)))
    return counts


def screens():
    result = {}
    for line in (ROOT / "docs/brd/screens.md").read_text(encoding="utf-8").splitlines():
        if not line.startswith("| SCR-"):
            continue
        key, _, context, actions, recovery = (c.strip() for c in line.strip("|").split("|"))
        paths = [unquote(p) for p in re.findall(r"\]\(\.\./\.\./(\S+?\.[tj]sx?)\)", context)]
        if key in result or not paths or not actions or not recovery or any(not (ROOT / p).is_file() for p in paths):
            raise ValueError(f"Missing or invalid screen source or state for {key}")
        result[key] = dict(context=context, sources=paths, actions=actions, recovery=recovery)
    return result


def client_records(files):
    output = subprocess.run(["node", "scripts/language_sources.cjs", *sorted(files)], cwd=ROOT, check=True,
                            text=True, encoding="utf-8", stdout=subprocess.PIPE)
    return [Record(*json.loads(line)) for line in output.stdout.splitlines()]


# These bounded patterns recognise the current Java producers. Opaque/dynamic values
# are kept out of the exported text. The enum check below catches missing producers.
JAVA = re.compile(r'//[^\n]*|/\*.*?\*/|""".*?"""|"(?:[^"\\\n]|\\.)*"', re.S)
ALERT = re.compile(r"\b(?:notificationService|notifications)\.create\((.*?)\);", re.S)


def event_types():
    sql = (ROOT / "infra/db/migrations/V0001__baseline.sql").read_text(encoding="utf-8")
    enum = sql.split("CREATE TYPE notification_type AS ENUM (", 1)[1].split(");", 1)[0]
    return set(re.findall(r"'([^']+)'", enum))


def inbox_recipient(event, call):
    # One event code can produce opposite member perspectives. Never infer the
    # recipient from the wording, which is exactly what the review may change.
    if event not in {"job_application_accepted", "job_assignment_revoked"}:
        return None
    argument = call.split('"' + event + '"', 1)[0].rstrip(", \n\t")
    if argument in {"seekerUserId", "actorUserId"}:
        return "owner"
    if '"provider_user_id"' in argument or '"assigned_provider_user_id"' in argument:
        return "worker"
    raise ValueError(f"Review recipient mapping for {event}")


def java_records(path, source, types):
    for match in JAVA.finditer(source):
        literal = match.group()
        if literal.startswith("/") or literal.startswith('"""'):
            if "INSERT INTO notifications " in literal and literal.startswith('"""'):
                events = dict(re.findall(r"(THEN|ELSE) '([^']+)'::notification_type", literal))
                for cell in re.finditer(r"(THEN|ELSE) '([^']+ [^']+)'", literal):
                    event = events[cell[1]]
                    yield Record(path, source.count("\n", 0, match.start() + cell.start()) + 1, "inbox/" + event, cell[2])
                # Direct recipient rows in the same bulk insert carry literal title and body.
                for direct in re.finditer(r"'(\w+)'::notification_type,\s*'([^']+)',\s*'([^']+)'", literal):
                    for index in (2, 3):
                        line = source.count("\n", 0, match.start() + direct.start(index)) + 1
                        yield Record(path, line, "inbox/" + direct[1], direct[index])
            continue
        text = literal[1:-1]
        if not re.search(r"[A-Za-z]", text):
            continue
        prefix = source[max(0, match.start() - 1500):match.start()].rsplit(";", 1)[-1]
        if path.endswith("/MediaService.java") and "static String rejectionMessage(" in source[:match.start()] and (
                "case " in prefix or "default ->" in prefix) and " " in text:
            kind = "media outcome"
        elif path.endswith("/DiscoverRanking.java") and text[:1].isupper():
            kind = "ranking reason"
        elif ("ApiException(" in prefix or "withDescription(" in prefix or path.endswith("/ApiExceptionHandler.java")) and " " in text:
            kind = "protocol"
        else:
            continue
        yield Record(path, source.count("\n", 0, match.start()) + 1, kind, text)

    for call in ALERT.finditer(source):
        literals = [m for m in JAVA.finditer(call[1]) if m.group().startswith('"')]
        events = [m.group()[1:-1] for m in literals if m.group()[1:-1] in types]
        labels = [m for m in literals if " " in m.group()]
        if not events or len(events) > 2 or not labels:
            raise ValueError(f"Review unrecognised inbox creation in {path}")
        # For paired decisions Java uses the same condition for type, title and body.
        # The rejected media body is supplied separately by MediaService.
        for i, label in enumerate(labels):
            line = source.count("\n", 0, call.start(1) + label.start()) + 1
            event = events[i % len(events)]
            yield Record(path, line, "inbox/" + event, label.group()[1:-1], inbox_recipient(event, call[1]))


def shared_records():
    # Use the compiler-checked source once. Every emitted feature gets a separate
    # scope and owner in the ledger, including plural variants and screen readers.
    source = ROOT / "packages/shared-types/messages/en-IN.json"
    for namespace, entries in json.loads(source.read_text(encoding="utf-8")).items():
        path = f"packages/shared-types/src/messages/{namespace}.ts"
        lines = (ROOT / path).read_text(encoding="utf-8").splitlines()
        for key, value in entries.items():
            number = next(i for i, line in enumerate(lines, 1) if line.startswith(f"  {key}:"))
            context = f"{namespace}.{key}"
            if isinstance(value, str):
                yield Record(path, number, context, value)
            else:
                for form, text in value.items():
                    yield Record(path, number, f"{context}.{form}", text)


def staff_tool_screens(namespace, key):
    """Map staff wording to the queue, review, confirmation or evidence surface where it appears."""
    if namespace == "staffAudit":
        return ("SCR-047",)
    if namespace == "staffDashboard":
        return ("SCR-041",)
    if namespace == "staffSafety":
        return ("SCR-075",)
    if namespace == "staffToolsRecovery":
        # The access gate replaces the protected work area, including any open dialog.
        return ("SCR-039",)
    if namespace == "staffModeration":
        if key.startswith("queue") or key == "detailUnconfirmed":
            return ("SCR-042",)
        if key in {"detailApproved", "detailRejected", "detailReturn", "detailDecisionFailed",
                   "detailRejectEffect", "detailApproveEffect", "detailReason"}:
            return ("SCR-046",)
        if key == "detailPreviewAlt":
            return ("SCR-043", "SCR-074")
        if key.startswith("detail"):
            return ("SCR-043",)
        if key in {"contactDetails", "privateInformation", "prohibitedContent", "unrelatedMedia"}:
            return ("SCR-042", "SCR-043", "SCR-046")
        # The queue and the selected upload's history share statuses and reasons.
        return ("SCR-042", "SCR-043")
    if namespace == "staffVerification":
        if key.startswith("assign"):
            return ("SCR-044",)
        if key in {"title", "filter", "all", "queue", "showing", "refresh", "find", "searchHint", "order",
                   "oldest", "newest", "loading", "empty", "emptySearch", "emptyStatus", "requests", "memberId",
                   "documents", "loadingMore", "loadMore", "unconfirmed"}:
            return ("SCR-044",)
        if key in {"pending", "underReview", "approved", "rejected", "unknownStatus", "governmentId",
                   "professionalCertificate", "businessLicence", "utilityBill", "identity", "passport", "otherDocument"}:
            return ("SCR-044", "SCR-045")
        if key in {"approvedReceipt", "rejectedReceipt", "returnToQueue", "rejectEffect", "approveEffect", "retry"}:
            return ("SCR-046",)
        if key == "previewDescription":
            return ("SCR-045", "SCR-074")
        return ("SCR-045",)
    if key == "description":
        return ("SCR-039", "SCR-040", "SCR-041", "SCR-042", "SCR-044", "SCR-047", "SCR-048", "SCR-075")
    if key in {"notFound", "checkAddress", "dashboard"}:
        return ("SCR-048",)
    if key in {"back", "cancel"}:
        return ("SCR-046", "SCR-075")
    if key in {"approveUpload", "rejectUpload", "approveVerification", "rejectVerification", "approve", "reject"}:
        return ("SCR-046",)
    if key in {"noPreview", "previewFailed", "playbackHint", "playbackConfirmation", "previewExpired"}:
        return ("SCR-074",)
    if key == "queueFailed":
        return ("SCR-042", "SCR-044", "SCR-075")
    if key == "memberChanged":
        return ("SCR-047",)
    if key in {"visible", "clear", "noMatches"}:
        return ("SCR-041", "SCR-047", "SCR-075")
    if key == "numberMissing":
        return ("SCR-041", "SCR-042", "SCR-043", "SCR-047")
    if key == "dateMissing":
        return ("SCR-041", "SCR-042", "SCR-044", "SCR-045", "SCR-047", "SCR-075")
    if key == "restart":
        return ("SCR-042", "SCR-044", "SCR-047", "SCR-075")
    if key in {"invalid", "expired", "denied", "staffAccess", "missing", "changed", "tooLarge", "slowDown"}:
        return ("SCR-041", "SCR-042", "SCR-043", "SCR-044", "SCR-045", "SCR-046", "SCR-047", "SCR-075")
    raise ValueError(f"Review staff tool screen for {namespace}.{key}")


# Group keys by the controls where a reviewer can see them. Keep worker lists,
# private applicant review, booking actions and media decisions separate.
WEB_JOB_LISTS = (13, 15, 17, 18)
NATIVE_JOB_LISTS = (57, 58, 59, 60)
JOB_LISTS = (*WEB_JOB_LISTS, *NATIVE_JOB_LISTS)
JOB_WORKSPACE = (*range(13, 23), *range(57, 63))
JOB_SCREEN_GROUPS = {
    "jobLists": [
        ((13,), "discoverTitle areaHint partial noMatches noMatchesHint"),
        ((13, 57), "discoverIntro keywords trade area sort newest recommended find browseNewest"),
        ((15,), "postedTitle noPosted noPostedHint yourPosts"),
        ((15, 58), "postedIntro manage"),
        ((15, 16, 58), "create"),
        ((16,), "postTitle categoryHint locationHint titleHint visibilityHint posting"),
        ((16, 58), "category location publicLocation publicLocationHint title description descriptionHint visibility post "
                   "categoryMinimum titleMinimum descriptionMinimum locationMinimum categoryMaximum titleMaximum "
                   "descriptionMaximum locationMaximum publicLocationMaximum"),
        ((17,), "assignedTitle assignedIntro noAssigned"),
        ((18,), "applicationsIntro noApplications"),
        ((17, 18), "emptyHint"),
        ((18, 60, 62), "unavailable"),
        ((13, 17, 18), "view"),
        (WEB_JOB_LISTS, "sections loadError showMedia hideMedia loadingMedia mediaError"),
        ((*WEB_JOB_LISTS, 61, 72), "noMedia"),
        (JOB_LISTS, "refresh loading moreError loadMore retryMore"),
    ],
    "jobDetails": [
        ((16, 19, 61, 62), "title"),
        ((19,), "manage ownerHint back reviewApplicants goToBooking manageMedia retry loading unavailable findOpen "
                 "about postedBy assignedProvider noProvider created updated description loadError "
                 "retryApplication yourApplication apply submittedOn withdrawn rejected cancelled accepted applicationUnknown"),
        ((19, 20, 21, 60, 61, 62), "updateError"),
        ((19, 61), "withdrawing"),
        ((19, 20), "blocked"),
        ((20,), "profileError services phone profileLoading applicantFilters shortlistEmpty applicantsEmpty "
                 "shortlistHint applicantsHint shortlistError assigning decisionHint listChanged applicantsError"),
        ((20, 62), "profileTitle notProvided hidden backToApplicants applicants applicantTotal shortlistedTotal "
                   "applicantsLoading allApplicants shortlist shortlistPrivacy assignedTo appliedOn viewProfile "
                   "removeShortlist addShortlist reviewAssignment rejectApplicant assignmentPrompt assign keepReviewing "
                   "refreshApplicants retryMore loadMore decisionReason decisionPlaceholder assigned rejectionSuccess "
                   "applicationChanged applicantUnavailable loadMoreError"),
        ((21,), "revokeUntil revokeEnded revokeChanged bookingChanged"),
        ((21, 61, 62), "booking updating keepBooking reviewCancel addressJob hideAddress addressLoading addressError addressChanged"),
        ((21, 61), "viewAddress addressDenied"),
        ((21, 62), "reviewRevoke reviewAddress addressRecipient addressPrivate addressShared addressPaused addressScope shareAddress stopAddress"),
        ((22, 62), "mediaApproved mediaRefreshing refreshMedia mediaLoadError chooseFiles invalidFile uploadError uploaded"),
        ((22, 62, 71), "mediaTitle mediaHint mediaPicker upload mediaReviewSignIn"),
        ((22, 61, 62, 72), "mediaLoading"),
        ((22, 62, 72), "mediaEmpty"),
    ],
    "jobBooking": [
        ((21, 62), "pausedOwner"),
        ((21, 61), "pausedWorker"),
        ((16, 58), "postedSuccess reviewApplicants view"),
        ((21, 61, 62), "start startHint paymentReceived paymentReceivedHint cancel cancelHint cancelPrompt "
                       "cancelReason acceptedStateHint inProgressStateHint completedStateHint paymentDoneStateHint "
                       "paymentReceivedStateHint closedStateHint cancelledStateHint"),
        ((21, 62), "postedState postedStateHint complete completeHint paymentDone paymentDoneHint close closeHint "
                   "revoke revokeHint revokePrompt revokeReason"),
        # A recovered post can already have progressed beyond its initial state.
        ((16, 21, 58, 61, 62), "acceptedState inProgressState completedState paymentDoneState "
                               "paymentReceivedState closedState cancelledState"),
    ],
    "jobNative": [
        ((57,), "discoverTitle findOpen areaHint partial noMatches"),
        ((58,), "categoryExample titleExample locationHint publicOption connectionsOption publicHint "
                "connectionsHint posting noPosted"),
        ((59,), "assignedIntro noAssigned"),
        ((60,), "applicationsIntro noApplications outcomeDated"),
        ((57, 59, 60), "viewDetails"),
        (NATIVE_JOB_LISTS, "loading listingMeta"),
        ((*NATIVE_JOB_LISTS, 61, 62), "loadError refreshing"),
        ((61,), "applicationError mediaError postedBy posted applying cancelApplication"),
        ((61, 62), "member memberId unassigned noProvider unavailable bookingChanged blocked reportMember "
                   "back refreshDetails loadingDetails"),
        ((62,), "applicantsExpired applicantsRestricted applicantsError revokeChanged revokeBefore revokeEnded "
                "chooseSized unsupportedType cameraDenied chooseSizedSingle manage status shortlistEmpty applicantsEmpty "
                "profileError shortlistError rejecting assigning location services phone"),
        ((62, 71), "camera"),
    ],
    "jobCommon": [
        ((13, 61), "applyJob"),
        ((14, 74), "applyFor applyGeneric cancel"),
        ((14, 19, 74), "submitting"),
        ((14, 19, 61, 74), "applicationMessage applicationHint applicationVerification tooShort tooLong submit applyError"),
        ((13, 19, 61), "submitted"),
        ((18, 19, 60, 61), "withdraw withdrawn applicationChanged"),
        ((18,), "withdrawError"),
        ((18, 60, 61), "withdrawalFinal"),
        ((16, 58), "postUnconfirmed"),
        ((*WEB_JOB_LISTS, 19, 61), "visibility"),
        ((*JOB_LISTS, 16, 19, 61), "public connections"),
        ((*JOB_LISTS, 19, 20, 21, 61, 62), "dateMissing"),
        ((*JOB_LISTS, 16, 19, 20, 61, 62), "unavailable"),
        ((*JOB_LISTS, 19, 20, 61, 62), "unknownStatus accepted"),
        ((*JOB_LISTS, 19, 61, 62), "posted inProgress completed paymentDone paymentReceived closed cancelled"),
        ((20,), "applied"),
        ((20, 62), "shortlisted statusRejected statusWithdrawn reportApplication"),
        ((18, 20, 60, 61, 62), "jobCancelled"),
        ((18, 60, 61), "applicationSubmitted applicationAccepted applicationRejected applicationWithdrawn"),
        ((15, 58), "applicants applicantsMissing"),
        ((13, 57), "exact keywords similar trade related postingDate within matchPlace"),
        (JOB_WORKSPACE, "invalid expired denied missing changed quota"),
        ((*JOB_LISTS, 20, 62), "restart"),
        ((14, 16, 18, 19, 20, 21, 22, 58, 60, 61, 62), "refresh conflict storage pending clearFailed"),
        ((21, 61, 62), "payment"),
        ((*WEB_JOB_LISTS, 22, 61, 62), "mediaRead"),
        ((22, 62), "tooLarge mediaWrite mediaVerify"),
        ((22,), "fileChanged fileFailed differentBrowser"),
        ((13, 17, 18, 19, 57, 59, 60, 61), "reportJob"),
        ((19,), "reportOwner reportWorker"),
    ],
    "jobRecovery": [(JOB_WORKSPACE, "title message retry")],
}


def job_message_screens(namespace, key):
    groups = [scope for scope, keys in JOB_SCREEN_GROUPS.get(namespace, []) if key in keys.split()]
    if len(groups) != 1:
        raise ValueError(f"Review job message screen for {namespace}.{key}")
    return tuple(f"SCR-{number:03}" for number in sorted(groups[0]))


def message_screens(context):
    """Narrow shared messages to the screens where a reviewer will find them."""
    namespace, _, message = context.partition(".")
    if namespace.startswith("job") and message:
        return job_message_screens(namespace, message.partition(".")[0])
    if namespace in {"staffTools", "staffToolsRecovery", "staffDashboard", "staffModeration",
                     "staffVerification", "staffAudit", "staffSafety"}:
        return staff_tool_screens(namespace, message.partition(".")[0])
    if context.startswith("navigation."):
        key = context.split(".", 1)[1]
        if key in {"appearance", "explore", "systemTheme", "darkTheme", "lightTheme"}:
            return ("SCR-053",)
        if key in {"menu", "guest", "theme"}:
            return ("SCR-002",)
        if key == "homeLink":
            return ("SCR-001",)
        if key in {"skipToContent", "navigation", "signIn", "create"}:
            return ("SCR-001", "SCR-002")
        if key in {"openMenu", "openProfile", "myJobs", "assignedJobs"}:
            return ("SCR-002", "SCR-052")
        if key in {"closeMenu", "posted", "assigned", "applications", "system", "dark", "light"}:
            return ("SCR-002", "SCR-053")
        if key in {"jobs", "myApplications", "postedByMe", "assignedToMe", "discover"}:
            # Web section links appear on all four lists. Native uses a separate
            # heading for each list, in addition to the main shell and drawer.
            native = {"jobs": (52, 53, *NATIVE_JOB_LISTS), "myApplications": (52, 53, 60),
                      "postedByMe": (53, 58), "assignedToMe": (53, 59), "discover": (53,)}
            shell = (1, 2) if key == "discover" else (2,)
            return tuple(f"SCR-{n:03}" for n in (*shell, *WEB_JOB_LISTS, *native[key]))
        if key in {"home", "privacy", "profile"}:
            return ("SCR-001", "SCR-002", "SCR-052")
        if key == "signOut":
            return ("SCR-001", "SCR-002", "SCR-053")
        if key in {"help", "faq", "terms", "privacyPolicy"}:
            legal = ("SCR-035", "SCR-036", "SCR-037", "SCR-038")
            native = ("SCR-052", "SCR-053") if key == "help" else ()
            return ("SCR-002", *legal, *native, "SCR-069")
        return ("SCR-001", "SCR-002", "SCR-052", "SCR-053")
    if context in {"identity.choose", "identity.instructions", "identity.interrupted", "identity.hostedCreate",
                   "identity.terms", "identity.privacy", "identity.help", "identity.faq"}:
        return ("SCR-006",)
    if context == "identity.signIn":
        return ("SCR-003", "SCR-006", "SCR-009", "SCR-039", "SCR-040", "SCR-049", "SCR-050")
    if context == "identity.create":
        return ("SCR-003", "SCR-006", "SCR-009", "SCR-049", "SCR-050")
    if context in {"identity.username", "identity.password", "identity.missingUser"}:
        return ("SCR-006", "SCR-009", "SCR-040", "SCR-049")
    if context in {"identity.google", "identity.facebook"}:
        return ("SCR-006", "SCR-007", "SCR-049", "SCR-050")
    if context in {"identity.reset", "identity.invalidCredentials"}:
        return ("SCR-006", "SCR-009", "SCR-049")
    if context in {"identity.withPassword", "identity.verificationError"}:
        return ("SCR-006", "SCR-049")
    if context == "identity.checking":
        return ("SCR-003", "SCR-049")
    if context in {"identity.requiredTitle", "identity.requiredDetails"}:
        return ("SCR-003",)
    if context == "identity.localSignOut":
        return ("SCR-003", "SCR-006", "SCR-033")
    if context in {"identity.unconfirmed", "identity.renewalError"}:
        return ("SCR-003", "SCR-006", "SCR-039", "SCR-040")
    if context == "identity.expired":
        return ("SCR-003", "SCR-006", "SCR-039", "SCR-040", "SCR-049")
    if context in {"identity.signingIn", "identity.signInError", "identity.missingPassword",
                   "identity.rateLimited", "identity.incomplete"}:
        return ("SCR-006", "SCR-040", "SCR-049")
    if context in {"staff.area", "staff.instructions", "staff.authenticator", "staff.codeHint",
                   "staff.invalidCredentials", "staff.invalidCode"}:
        return ("SCR-040",)
    if context in {"staff.required", "staff.requiredDetails", "staff.adminRequired", "staff.anotherAccount"}:
        return ("SCR-039",)
    if context == "identityRecovery.title":
        return ("SCR-003", "SCR-006", "SCR-039", "SCR-040")
    if context in {"nativeIdentityRecovery.title", "nativeIdentityRecovery.details", "nativeIdentityRecovery.retry"}:
        return ("SCR-049", "SCR-050")
    if context.startswith("nativeWelcome."):
        if context in {"nativeWelcome.home", "nativeWelcome.work", "nativeWelcome.description", "nativeWelcome.privacy"}:
            return ("SCR-049", "SCR-050")
        return ("SCR-050",)
    if context.startswith(("registration.", "registrationRecovery.")):
        if context in {"registration.newTab", "registration.help", "registrationRecovery.webDetails",
                       "registrationRecovery.reload"}:
            return ("SCR-007",)
        if context == "registrationRecovery.nativeDetails":
            return ("SCR-050",)
        return ("SCR-007", "SCR-050")
    if not context.startswith(("onboarding.", "onboardingRecovery.")):
        return ()
    if context == "onboarding.expired":
        # A native 401 closes setup before showing the message on sign-in.
        return ("SCR-049",)
    if context in {"onboarding.loading", "onboarding.loadError", "onboardingRecovery.webDetails",
                   "onboardingRecovery.reload", "onboardingRecovery.signOutError", "onboardingRecovery.reviewDeletion"}:
        return ("SCR-008",)
    if context in {"onboarding.firstNameError", "onboarding.usernameError", "onboarding.acceptError",
                   "onboarding.close", "onboardingRecovery.nativeDetails"}:
        return ("SCR-051",)
    return ("SCR-008", "SCR-051")


def scan():
    files = {"mobile/App.tsx"}
    for pattern in ("web/src/**/*", "admin/src/**/*", "mobile/src/**/*", "packages/*/src/**/*"):
        for path in ROOT.glob(pattern):
            if path.suffix in {".ts", ".tsx", ".js", ".jsx"} and not re.search(r"__tests__|\.(test|spec|d)\.", str(path)):
                files.add(path.relative_to(ROOT).as_posix())
    shared = list(shared_records())
    records = client_records(files - {r.file for r in shared}) + shared
    manifest = "mobile/app.json"
    records.append(Record(manifest, 1, "launcher", json.loads((ROOT / manifest).read_text())["expo"]["name"]))
    types = event_types()
    for path in sorted(ROOT.glob("api-java/src/main/java/**/*.java")):
        records.extend(java_records(path.relative_to(ROOT).as_posix(), path.read_text(encoding="utf-8"), types))
    required = {p for p in files if Path(p).stem in {"page", "not-found", "layout", "error", "loading"}
                or p.startswith("mobile/src/screens/") and Path(p).stem.endswith("Screen")}
    return required | {r.file for r in records}, records


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def read_rows(path, fields):
    with path.open(encoding="utf-8", newline="") as source:
        reader = csv.DictReader(source, strict=True)
        if reader.fieldnames != fields:
            raise ValueError(f"Unexpected inventory columns in {path.name}")
        rows = list(reader)
    if not rows or any(None in row or not all(v and v.strip() == v for v in row.values()) for row in rows):
        raise ValueError(f"Missing language review context in {path.name}")
    if len({row["source"] for row in rows}) != len(rows):
        raise ValueError(f"Repeated language source in {path.name}")
    return rows


def check(surfaces, files, records, refresh=False):
    published = {r.kind.removeprefix("inbox/") for r in records if r.kind.startswith("inbox/")}
    if published != event_types() - {"system_announcement"}:
        raise ValueError("Review missing or unexpected inbox producer")
    direct = {path for surface in surfaces.values() for path in surface["sources"]}
    rows = read_rows(LEDGER, FIELDS)
    ledger = {row["source"]: row for row in rows}
    if set(ledger) != files | direct:
        raise ValueError(f"Unmapped or stale English sources: {sorted(set(ledger) ^ (files | direct))}")
    channels = read_rows(CHANNELS, "source screens owner risk boundary review trigger".split())
    if {c["boundary"] for c in channels} != {"system", "hosted", "provider", "member", "device"}:
        raise ValueError("Missing non-static language boundary")
    for row in rows + channels:
        scope = row["screens"].split()
        if (not scope or set(scope) - surfaces.keys() or len(scope) != len(set(scope))
                or row["risk"] not in RISKS or row["owner"].lower() in {"tbd", "unassigned", "unknown", "-", "?"}):
            raise ValueError(f"Missing language review context for {row['source']}")
    for key, screen in surfaces.items():
        for path in screen["sources"]:
            if key not in ledger[path]["screens"].split():
                raise ValueError(f"Unmapped screen anchor for {key} in {path}")
    changed = []
    for path, row in ledger.items():
        context = {k: surfaces[k] for k in row["screens"].split()}
        content = []
        for record in records:
            if record.file != path:
                continue
            scope = message_screens(record.kind)
            if not set(scope) <= context.keys():
                raise ValueError(f"Missing message screen for {record.kind}")
            entry = (record.kind, record.text, record.recipient) if record.recipient else (record.kind, record.text)
            content.append((*entry, scope) if scope else entry)
        digest = fingerprint([path, content, context, row["owner"], row["risk"]])
        if row["digest"] != digest or row["occurrences"] != str(len(content)):
            changed.append(path)
            row.update(digest=digest, occurrences=str(len(content)))
    if changed and not refresh:
        raise ValueError(f"English reference changed. Review before refreshing: {changed}")
    if refresh:
        with LEDGER.open("w", encoding="utf-8", newline="") as out:
            writer = csv.DictWriter(out, fieldnames=FIELDS, lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)
    return ledger, channels


def catalogue(surfaces, files, records, refresh=False):
    ledger, channels = check(surfaces, files, records, refresh)
    messages = []
    repeated = {}
    for record in records:
        row = ledger[record.file]
        scope = list(message_screens(record.kind)) or row["screens"].split()
        if record.kind.startswith("inbox/"):
            scope = list(INBOX_SCREENS)
        elif record.kind == "media outcome":
            scope = sorted(set(scope).union(INBOX_SCREENS))
        key = fingerprint([record.file, record.kind, record.text])[:20]
        repeated[key] = repeated.get(key, 0) + 1
        reference = f"en-{key}-{repeated[key]}"
        messages.append(dict(id=reference, source=record.file, line=record.line, context=record.kind,
                             text=record.text, protected=protected(record.text), risk=row["risk"], owner=row["owner"],
                             screens=scope, recipient=record.recipient, trigger=row["digest"], capture=f"{reference}.png",
                             disposition="exclude" if record.kind == "protocol" else "review"))
    candidates = [m for m in messages if m["disposition"] == "review"]
    entries = [(m["risk"], m["text"]) for m in candidates]
    counts = words(entries)
    unique = distinct(entries)
    templates = dict.fromkeys(RISKS, 0)
    for text, risk in unique.items():
        if re.search(r"\{(?:\d+|[a-z][A-Za-z0-9]*)\}", text):
            templates[risk] += 1
    summary = dict(screens=len(surfaces), sources=len(ledger), channels=len(channels), candidates=len(candidates),
                   distinct=len(unique), excluded=len(messages)-len(candidates),
                   templates=templates, words=counts, total=sum(counts.values()))
    return dict(summary=summary, screens=surfaces, channels=channels, messages=messages)


def android_permissions(path):
    """Scan literal names in generated source only. Never resolve XML or load entities."""
    limit = 512 * 1024
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("Android manifest exceeds the source review limit")
    text = re.sub(r"<!--.*?-->", "", raw.decode("utf-8"), flags=re.S)
    if "<!" in text or "\0" in text or not re.search(
            r"""\bxmlns:android\s*=\s*(["'])http://schemas.android.com/apk/res/android\1""", text):
        raise ValueError("Review unsupported Android manifest declarations")
    tags = re.findall(r"<uses-permission(?:-sdk-23)?(?=\s)[^<>]*>", text)
    if len(tags) != text.count("<uses-permission"):
        raise ValueError("Review unsupported Android permission declarations")
    permissions = []
    for tag in tags:
        names = re.findall(r"""\sandroid:name\s*=\s*(["'])([A-Za-z_][\w.]+)\1""", tag, re.ASCII)
        if len(names) != 1 or "&" in tag:
            raise ValueError("Review nonliteral Android permission name")
        permissions.append(names[0][1])
    return sorted(permissions)


def generated_prompts(root):
    """Optional local build inputs. Avoid copying any other app configuration."""
    ios = root / "mobile/ios/IllamHelp/Info.plist"
    android = root / "mobile/android/app/src/main/AndroidManifest.xml"
    prompts = {"ios": None, "android": None}
    if ios.is_file():
        plist = plistlib.loads(ios.read_bytes())
        prompts["ios"] = {k: v for k, v in plist.items() if k.endswith("UsageDescription")}
    if android.is_file():
        prompts["android"] = android_permissions(android)
    return prompts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="Verify tracked sources and print counts (default)")
    mode.add_argument("--refresh", action="store_true", help="Recalculate counts and digests for reviewed source rows")
    mode.add_argument("--export", action="store_true", help="Write private candidate evidence to an ignored local file")
    args = parser.parse_args()
    data = catalogue(screens(), *scan(), refresh=args.refresh)
    if args.export:
        folder = ROOT / "reports/qa/private/language-coverage"
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        data["generated_inputs"] = generated_prompts(ROOT)
        with tempfile.NamedTemporaryFile("w", dir=folder, encoding="utf-8", delete=False) as target:
            json.dump(data, target, ensure_ascii=False, indent=2)
            target.write("\n")
        os.replace(target.name, folder / "english-candidates.json")
    print(json.dumps(data["summary"]))


if __name__ == "__main__":
    main()
