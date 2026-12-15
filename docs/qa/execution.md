# Running, recording and closing a test cycle

[Master plan](../../TEST_PLAN.md) · [Data and variants](fixtures.md) · [Existing test commands](automation.md)

Use the [private QA workspace](workspace.md) for append-only cycle history, runner imports, independent retests and the offline dashboard. The underlying sheet format and recording rules below apply to both paths.

## Establish the baseline

Use Python 3.10 or later from the repository root. The catalogue commands read the local checkout and use the standard library. They never start the application or contact a provider.

```sh
python3 -B scripts/qa_catalogue.py --check
python3 -B -m unittest discover -s tests/qa -p 'test_*.py'
python3 -B scripts/qa_catalogue.py --prepare reports/qa/pilot-dry-run.csv
python3 -B scripts/qa_catalogue.py --report reports/qa/pilot-dry-run.csv
```

Choose a new run path for each release, rerun or dry run. Preparation refuses to replace a file. The generated UTF-8 sheet includes every case with its setup, steps, expected outcome and status **Not run**. The report checks the current design, requires each case to remain present, rejects duplicate case and variant pairs, checks recorded results for nonempty evidence and whole-second UTC timestamps ending in `Z`, and counts statuses. Fail, Blocked and Excluded rows also need an issue or approval reference. Exclusions require a reviewer. Archive the exact plan checkout and evaluate a historic sheet only against that checkout.

When changing requirements, update the affected cases, tests and evidence links. Run `python3 -B scripts/qa_catalogue.py --write` and review both CSV diffs, then repeat the checks. The tool compares literal Spring mappings, media RPCs, web handlers and screen files with the registers. Its source checks are scoped to this project's conventions. Reassess the parser on framework or routing changes. Generated reports cannot decide semantic adequacy, environment coverage, clause applicability or final approval.

## Select and execute

1. Name the release owner, test lead, subject experts and shifts. Freeze build, market, providers, languages, effective limits, supported devices, simulated clocks and stop conditions. Compare each BRD row and [case design](../../TEST_PLAN.md#case-catalogue) to the actual change and dependencies.
2. Fill the [coverage variants](templates/coverage-variants.csv) and [fixture manifest](templates/fixture-manifest.csv) before executing. Create one data partition per boundary or failure. Duplicate the corresponding execution row for each separate variant, keeping the first eight generated columns intact. Use a stable variant name such as `iphone-small-dark-large-offline-owner`. Avoid formulas and never paste untrusted content directly into spreadsheet cells.
3. Identify environment, exact artifact, UTC clock, role and configuration. Run the healthy control first, then each negative or fault variant from equivalent starting data. Run race trials with opposite arrival orders and synchronized contention. Inspect actor-visible and durable outcomes. Distinguish a legitimate denial from an unavailable dependency.
4. Record only observations in Actual. Use UTC such as `2026-12-15T10:30:00Z`. Link restricted redacted evidence, never raw personal data. Record independent reviewer for high-risk controls and every exclusion. Record partial outcomes separately. Never convert a failed observation into a pass after retry without retaining its history.
5. Validate the sheet and compare actual variants to the approved variant manifest. The tool cannot infer missing combinations. Attach the [control review](templates/control-review.csv), [measurements](templates/measurements.csv), [defect register](templates/defects.csv) and [gate decisions](templates/gate-decisions.csv). Record cleanup and publish a [completion report](templates/completion.md) to the authorized review group.

### Status and counting rules

| Result | Use when | Minimum evidence in addition to case identity |
|---|---|---|
| Not run | No defensible execution | Remains visible in the denominator until approved exclusion. |
| Pass | Every expected assertion for that variant succeeded | Variant, build, environment, tester, UTC, actual result and proof. A successful denial test is a pass when denial was expected. |
| Fail | Actual behavior contradicts the approved outcome | Same execution facts and linked defect. A known gap is still a failure when observed. |
| Blocked | An unresolved rule, missing environment, fixture, build, independent assessment or dependency prevents execution | Execution context, attempted check, missing proof, blocker reference, owner and expected resolution. |
| Excluded | Documented inapplicability or confirmed disabled scope | Execution context, absence or enforcement proof, signed approval reference, reviewer and expiry. Do not use for a skipped mandatory test. |

Count distinct requirements, cases and variants separately. For an agreed scope, planned applicable variants equal all frozen variants less signed exclusions. Execution coverage is `(Pass + Fail) / planned applicable variants`, counting each variant once for the selected build. Report failures, blocked and unexecuted separately. A pass fraction of executed variants alone cannot qualify a gate. A requirement passes only if its applicable cases and variants pass and required sign-offs exist. Mark an empty denominator as insufficient evidence. Report flaky attempts, automation skips, unresolved controls and risk by severity.

### Defects and incident handling

| Impact | Examples | Handling |
|---|---|---|
| Critical | Unlawful disclosure, lost committed action, double assignment, unsafe publication, erasure reversed, compromised staff boundary | Halt affected testing or intake immediately. Contain and notify the designated security, privacy and business leads. Preserve minimal evidence, start required clocks and open the incident workflow. |
| Major | Essential journey unavailable on a supported platform, incorrect state, permanent hidden applicant, failed recovery, unreachable complaint route | Block affected release. Assign owner and reproduction before continuing dependent checks. |
| Moderate | Degraded task with reliable safe workaround, inaccurate noncritical label, isolated usability issue | Correct and retest. Document impact, workaround, owner and due date for any risk acceptance. |
| Minor | Harmless cosmetic variance with no task or accessibility impact | Track, prioritize and inspect after correction. Escalate if repeated or accessibility is affected. |

These are QA impact levels. Activate the approved OPS-013 incident process separately. Define response and escalation times with duty owners before real users. A legal timer must never wait for an internal severity decision. Stop also on unexpected production connectivity, leaked test secrets, unavailable independent monitoring, exhaustion of the spend ceiling, contamination of test cohorts or loss of isolation.

Resume only after containment, authorized environment check, refreshed fixtures, preserved incident evidence and successful rerun of the failing case, a neighboring unaffected control and dependent client and service paths. Store failed run, remediation, new build and retest separately. Assess exposure through logs, cached data, signed links, backups and derived indexes. Confirm rollback does not reactivate erased identities or revoked permissions. Require the responsible lead to authorize resumption.

Restrict evidence by purpose and role, encrypt it and expire it on the approved schedule. A fixture cleanup record is required even when a job fails. A failed deletion, open legal hold or shared environment requires explicit disposition by its owner. No implicit purge of existing work is authorized.
