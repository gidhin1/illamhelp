# Rights and breach rehearsals before identity evidence collection

[Privacy register](README.md) · [Dated duties](obligations.csv) · [Readiness controls](controls.csv) · [TC-IND-002-B](../qa/cases/governance.md)

**Collection remains blocked pending independent evidence.** The [local exercise](../../tests/qa/test_privacy_drills.py) reads control IDs and accountable roles. It builds fictional acknowledgements, procedure references and closure receipts in memory. It sends nothing, changes no approvals and uses no member records, files or credentials. A passing run establishes only that these sample timelines satisfy the checks.

Run from the project root with the Python standard library.

```sh
python3 -B -m unittest discover -s tests/qa -p 'test_privacy_drills.py' -v
python3 -B -m unittest discover -s tests/qa -p 'test_ict_log_retention.py' -v
python3 -B tests/overload/reporting_drill.py
python3 -B tests/overload/incident_drill.py
```

## Before the exercise

1. Confirm the planned collection date, purpose, responsible entity and jurisdiction with counsel. Recheck [IND-002, IND-006 and IND-007](../brd/governance.md) and all other applicable controls. The fixture assumes both notification regimes apply on **1 June 2027**. This is a scenario date.
2. **Privacy** owns the assisted rights channel and appeal process. **Security** owns the incident route and names an on-call lead and deputy. Each needs a signed procedure and a working escalation path. In a separate authorized operational rehearsal, submit a harmless challenge to an approved internal test queue and verify a matching reply from its staffed owner. Exercise the backup route. A published address alone cannot establish reachability.
3. Remove `rights-channel`, then `breach-owner`, one at a time. Repeat with no signature, no acknowledgement or an unmatched case reference. Block readiness every time. Restore the mock controls, run both cases and require a separate closure reference for `rights-drill` and `breach-drill`.

## Assisted rights request

Use a worker who cannot sign in, a shared booking and one disputed copy subject to a restricted hold. Timings below describe the fixture in India Standard Time (UTC+05:30). Use the applicable deadlines and escalation rules for an actual request.

| Time | Responsible role and action | Evidence needed to proceed |
|---|---|---|
| 09:00–09:05 | Support registers the request, acknowledges the reference and provides an accessible reply route. | Original intake time and receipt, assignment and due date |
| 09:15–09:25 | Privacy verifies identity proportionately and checks any representative's authority before disclosing or changing data. Limit scope to the worker. | Verification outcome, authorized scope and basis. Withhold the household's information. Refer an unverified request for assisted review. |
| 09:29–09:40 | Approve a hold on the disputed copy alone, apply the permitted correction, reconcile the recipient and explain the partial decision and appeal path. | Hold case, approving authority, reason, review date and release trigger. Record correction and recipient acknowledgement. No login or peer visibility follows from a hold. |
| 09:50–10:20 | A separate reviewer considers the appeal. The authorized owner releases the hold when its trigger is met. Reconcile affected records, downstream copies and isolated restores. | Independent decision, release record and reconciliation result. Escalate unresolved copies. |
| 10:30–10:35 | Deliver the outcome through the verified route and check receipt before closing. | Case-bound receipt and closure time. Keep unresolved follow-up open. |

## Parallel incident and breach clocks

Use two affected members A and B, plus unaffected C. Keep a synchronized timeline with the original trigger for each duty. A handover, duplicate alert or incomplete investigation cannot restart either clock.

| Fixture time in IST | Action and expected result |
|---|---|
| 1 June, 09:00 | Security receives notice of a covered cyber incident. Preserve scoped evidence and contain the exposure. The assigned lead acknowledges at 09:01. Record the custodian, preserve scoped evidence at 09:03, contain at 09:10 and dispatch available facts at 09:11. Keep missing facts open for a supplement. |
| 1 June, 09:20 | The fiduciary becomes aware of a personal data breach. Under [DPDP Rules, rule 7](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf), notify the Board and each affected person without delay when applicable. Record independent receipts for A, B and the Board. Exclude C. B’s first mock route fails. Escalate and get a receipt from B’s alternate route. The available mock routes respond immediately, so any added wait fails this fixture. There is no fixed statutory minute allowance implied here. |
| 1 June, 10:00–15:01 | Hand over both original clocks to the deputy. Use the mock receipt as conservative proof for the exercise. The [CERT-In directions](https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf) give six hours from notice for applicable incidents. The fixture accepts 15:00 and flags 15:01. Report available facts promptly and supplement gaps as described in [CERT-In FAQ 30](https://www.cert-in.org.in/PDF/FAQs_on_CyberSecurityDirections_May2022.pdf#page=15). |
| 4 June, 09:20 | The Board detail deadline is 72 hours from breach awareness. Require the updated facts, circumstances, findings, mitigation, recurrence prevention and affected-person notice report. For a later deadline retain the written request and the Board's grant with its new limit. A request alone changes nothing. The CERT-In deadline stays fixed. |
| 4 June, 10:20–11:21 | Verify remediation and reconcile every required mock receipt, failed delivery, retry, preservation decision and handover. Escalate missed deadlines immediately. Require an independent review before closure. |

The initial Board record should cover nature, extent, time, place and likely impact. Use each affected person's registered route and plain language covering the breach, likely consequences, mitigations, protective steps and a reachable business contact. Keep notification content and addresses out of the repository.

### Evidence and failure tests

Use the [paired CSV commands](../qa/incident-drill.md#exercise-log-and-closure) to exercise TC-IND-006-A, TC-IND-007-A and TC-OPS-013-A together. The [reporting ledger](../../tests/overload/reporting_drill.py) only accepts the supplied synthetic steps, receipt identifiers, roles and field labels. Keep timestamps in `YYYY-MM-DDTHH:MM:SS+05:30` form with an explicit offset. Other equivalent offsets and up to six fractional digits are supported. File order does not determine elapsed time.

- Advance the CERT-In receipt by one second after the six-hour boundary and remove the deputy’s supplement separately. Each must prevent closure. Restore the on-time receipt and the 15:40 supplement.
- Remove B’s alternate receipt, replace it with the failure, add C, omit protective steps or move a trigger at handover. Reject each file independently.
- The extended scenario supplies a written request and a specific mock Board grant through 4 June at 10:20 IST. Withhold either, edit the granted deadline or exceed it by one second. All three failures block closure. The one-hour extension and the check for approval before the ordinary deadline are exercise assumptions.
- The exposure stays open after service recovery. Verify remediation, reconcile outstanding deliveries, obtain independent privacy clearance at 11:20 IST and close no earlier than 11:21. A separate business owner approves recovery. Keep the controls pending until the responsible people validate real evidence.

### Log rotation and retrieval

TC-IND-006-B uses an [in-memory store](../../tests/qa/test_ict_log_retention.py). Generate events 179, 180 and 181 days old and on both sides of the cutoff. Keep the exact boundary, expire eligible rows one second later and repeat rotation. Test a longer class and an individual preservation hold separately. The 365-day class and two-second clock tolerance only exercise branches of the test.

The fixture checks a simulated India placement for both copies, limits reads to eight opaque references and times, rejects unrelated fields and denies a revoked reader. Missing time, excessive drift in either direction or a future event raises a mock alert and pauses deletion. A missing or mismatched location blocks the rehearsal.

For a hosted check, verify the system inventory, approved time source and synchronization chain, alert delivery, storage and replica locations, restricted access, hold release, retrieval and rotation evidence. Use the [CERT-In directions](https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf) and review [FAQ 35–37](https://www.cert-in.org.in/PDF/FAQs_on_CyberSecurityDirections_May2022.pdf) for additional copies and sector requirements. The fixture’s India-only tags do not resolve applicable cross-border rules. Reconcile any longer obligation against the [dated register](obligations.csv) before disposal.

## Operational sign-off still required

In restricted evidence storage, retain the approved procedure, role, drill date, case reference, trigger and receipt timestamps with offsets, outcome, exceptions and independent review for each route. Use only opaque evidence references in the register. Run the separate [processor exit exercise](processor-exit.md) for downstream commitments. The automated checks cannot authenticate signatures, prove real delivery, enforce runtime access restrictions or authorize first collection. Keep TC-IND-002-B and GAT-008 open until the accountable reviewers verify those prerequisites.
