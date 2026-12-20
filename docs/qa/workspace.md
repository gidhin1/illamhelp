# Private QA workspace

[QA overview](https://github.com/users/gidhin1/projects/2/views/2) · [Bug tracker](https://github.com/users/gidhin1/projects/2/views/6) · [Production gates](https://github.com/users/gidhin1/projects/1/views/10) · [Test plan](../../TEST_PLAN.md)

Keep the BRD and [test catalogue](traceability.csv) as the design record. The local workspace stores run history and generates a dashboard. The private QA project holds short summaries and links to confirmed issues. Repository readers can see repository issues. A filtered board view does not restrict access. Keep sensitive incidents in the restricted response process.

While the repository is public, record evidence and retests locally. Keep both Projects private. The QA tool requires a private repository for `setup`, `publish` and `sync-defect`. Do not copy defect reports into public issues. See [CI scope and visibility](automation.md#ci-scope-and-visibility).

## Start a cycle

Run from the repository root on macOS or Linux with Python 3.10 or later. The examples use a clean checkout and assume the application under test matches the selected commit. For signed builds record the actual artifact identity. Use short, nonpersonal labels for the environment, variant and role. Give each build and platform its own run ID.

```sh
python3 -B scripts/qa_catalogue.py --check
python3 -B scripts/qa.py start web-check --build "$(git rev-parse HEAD)" --environment local --platform Web --variant desktop-light
python3 -B scripts/qa.py reference web-check
python3 -B scripts/qa.py dashboard
```

Open `reports/qa/private/dashboard.html` locally. Choose a run, filter by result, requirement, gate, stage or source and select a case to compare runs. The dashboard is an offline snapshot. Regenerate it after updates. The starting denominator includes every test design. Approved variant and exclusion decisions still require the [execution procedure](execution.md). The gate list is an evidence review queue. Sign-off remains in the [gate register](templates/gate-decisions.csv).

Supported platforms are Web, Admin, Android, iPhone, API, Shared and Cross-platform. A new run creates a frozen catalogue and `reports/qa/cycles/<run>/run.csv`. These private outputs are excluded from Git and the Docker build context. Use approved encrypted storage, access restrictions, retention and backups. File permissions alone do not encrypt evidence. The run history is local to this checkout. Do not put production data, secrets or working download links in any input.

## Record observations

Use a copy of the CSV for bulk entry. Keep all cases and the original eight design columns. Maintain the build, environment and variant labels. Follow the [required evidence fields](execution.md#status-and-counting-rules). Import the completed copy with `python3 -B scripts/qa.py sheet web-check PATH_TO_COPY`. Each change appends an observation. Never reset a failed attempt by editing history. If the catalogue changes, start a fresh cycle. Use the original checkout to interpret archived runs.

For a single observation, supply a redacted summary, a restricted evidence reference and a tester alias. Example commands below illustrate the workflow. Run them only for an observed failure. Use a unique local triage reference until an issue is confirmed.

```sh
python3 -B scripts/qa.py record web-check TC-APP-003-A Fail --actual "$REDACTED_SUMMARY" --tester "$TESTER" --evidence "$PROOF_REF" --issue "$TRIAGE_REF"
python3 -B scripts/qa.py history web-check
python3 -B scripts/qa.py regression web-check --since main
```

The proposed regression list in the run directory includes failed, blocked and repeatedly attempted cases, related requirements and known affected areas. The Git comparison covers tracked paths. Add new paths to the index before comparison. Unknown changes or catalogue drift select the full suite. Review the list and run the tests independently.

## Import automated results

Use `collect RUN FORMAT PATH...` with Vitest JSON, Playwright JSON or JUnit XML from Surefire, Android or an iPhone test runner exporting JUnit. Preserve the original restricted report. Use one platform and variant per run. Native binary result bundles require a JUnit export. An isolated shared-client example follows.

```sh
umask 077
mkdir -p reports/qa/private
python3 -B scripts/qa.py start shared-check --build "$(git rev-parse HEAD)" --environment local --platform Shared --variant shared-types
corepack pnpm exec vitest run packages/shared-types/test/qa-journeys.test.ts --retry=0 --reporter=json --outputFile=reports/qa/private/shared.json
python3 -B scripts/qa.py collect shared-check vitest reports/qa/private/shared.json
python3 -B scripts/qa.py signals shared-check
python3 -B scripts/qa.py dashboard
```

A test title needs one unambiguous current case ID for direct credit. Suite names and file proximity are insufficient. Skipped tests provide no pass. Separate conflicting identities into different runs. Runner attempts are counted independently. Identical reports are idempotent. `signals` groups repeated failures and interruptions by fingerprint on the same platform. A failure may indicate a test or environment problem. Reproduce it before filing a defect.

When the repository is private and workspace tests run on a main push, same-repository PR or manual check, the [existing CI workflow](../../.github/workflows/ci.yml) processes Maven and shared Vitest reports. It retains the sanitized `qa-summary-RUN-ATTEMPT` artifact for seven days. Download only from the trusted private workflow for the correct commit. The JSON is unsigned. Verify provenance in GitHub before importing. Do not send the artifact to an external dashboard.

```sh
gh run download "$RUN_ID" --repo gidhin1/illamhelp --name "qa-summary-$RUN_ID-$ATTEMPT" --dir "reports/qa/private/$RUN_ID-$ATTEMPT"
python3 -B scripts/qa.py receive "reports/qa/private/$RUN_ID-$ATTEMPT/ci-summary.json"
python3 -B scripts/qa.py dashboard
```

The collection timestamp identifies the CI attempt. Importing retains its build and catalogue identity. Automated publication and issue creation are deliberately separate from the runner. No write token for Projects is stored in CI.

## Confirm, fix and retest a defect

Use S1 critical, S2 major, S3 moderate or S4 minor per the [impact table](execution.md#defects-and-incident-handling). Assign P0 immediate, P1 high, P2 normal or P3 low scheduling priority separately. For a critical incident stop the affected activity and follow containment and notification procedures immediately.

```sh
python3 -B scripts/qa.py publish web-check
KEY=$(python3 -B scripts/qa.py confirm web-check TC-APP-003-A --severity S2 --priority P0 --symptom oldest-unreachable)
python3 -B scripts/qa.py sync-defect "$KEY"
python3 -B scripts/qa.py move "$KEY" "In Progress"
python3 -B scripts/qa.py move "$KEY" "In Review"
python3 -B scripts/qa.py move "$KEY" "Ready for Retest" --fix "$FIX_SHA" --implementer "$AUTHOR" --pr "$PR_NUMBER"
python3 -B scripts/qa.py sync-defect "$KEY"
```

A confirmed defect needs a failed observation. Keep the symptom slug stable across runs. The key includes the case, platform, variant and symptom. The local defect register stores its history and fix references. Use the [defect template](templates/defects.csv) in restricted storage for incident detail, deadlines, ownership and independent closure evidence. Use one authoritative workspace for issue sync. The CLI checks both open and closed issues for matches. It cannot coordinate simultaneous first writes from disconnected machines.

Alternatively submit the [issue form](../../.github/ISSUE_TEMPLATE/qa-defect.yml) once available on the default branch. Copy the run reference from `reference`. Keep the generated field headings intact. Triage the report, reproduce it and append `--issue NUMBER` to the matching confirmation command. The issue must carry the `qa-defect` label. Use plain PR links instead of auto-closing keywords. Reconcile manually closed or conflicting issues before sync.

Create a new run for the fix with its full commit SHA, the same platform, environment and affected variant. Record the retest after the fix is ready. Exercise neighboring and dependent paths too. After a clean pass, record a reviewer distinct from the implementer. These aliases are operator declarations. The tool does not authenticate identities.

```sh
python3 -B scripts/qa.py move "$KEY" Verified --retest web-retest --reviewer "$REVIEWER"
python3 -B scripts/qa.py move "$KEY" Closed
python3 -B scripts/qa.py sync-defect "$KEY"
```

A failed retest uses `move "$KEY" Reopened --retest web-retest` instead. Preserve earlier failures. A changed retest needs fresh verification. Run `sync-defect` after transitions to update the board and reconcile the linked issue. A passing CI run alone cannot close an issue.

## Publication and verification

The local GitHub CLI must have access to the private repository and both private projects. `setup` is for maintaining the existing board metadata. `publish RUN` updates the selected run summary, the 16 QA gate cards and only the QA evidence field on the production cards. Each gate reflects the last selected run. Inspect prior run cards and restricted evidence separately. Publication never approves release. Run cards use an opaque reference. The review owner must resolve skipped checks, unrun variants, defects and independent decisions.

```sh
python3 -B -m unittest discover -s tests/qa -p 'test_*.py'
node tests/qa/dashboard.smoke.mjs
```

The browser smoke check needs the repository's Playwright Chromium installation. It uses synthetic fixtures and runs offline. No GitHub writes are part of these checks.
