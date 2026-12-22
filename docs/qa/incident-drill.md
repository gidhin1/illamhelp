# Incident response rehearsal

[Operations tests](cases/service-quality.md) · [Monitoring inventory](../../infra/kubernetes.md#operator-evidence) · [Private QA records](workspace.md)

Use this playbook for TC-OPS-008-B and TC-OPS-013-A. Run it in a disposable environment with synthetic identities, objects, jobs and an isolated receiver. Stop if any endpoint, destination or credential belongs to a live service. Keep the exercise log in the private QA workspace. The examples below are proposals for rehearsal. The business owner still needs to approve the severity criteria, roster, escalation times and communication channels.

## First response

1. Record the first observation in UTC, the affected journeys, the affected market or service, the build and a restricted evidence reference. Check the last successful observation. A missing sample can mean the monitor failed. Check from a second path before describing an outage.
2. The duty lead commands the response. The deputy takes over when the lead is unavailable. Record the handover without resetting timers. Assign a technical lead, a scribe, a support liaison and a business recovery owner. Include Security and Privacy immediately for suspected exposure, fraud or safety impact.
3. Classify by the highest applicable impact below. If severity increases, retain the earlier deadlines or apply the tighter ones from original detection, whichever is sooner. Treat uncertain impact conservatively until scoped. Record subsequent decisions and their reasons.
4. Page the assigned responder. In the missed-acknowledgement exercise, withhold the primary reply and notify the backup at the deadline. Escalate again to the duty manager if the backup misses the same interval. Delivery alone does not establish ownership. Capture a distinct acknowledgement tied to this incident.
5. Report affected journeys, containment, safe member action and next update time to the simulated stakeholder group. Repeat at the update interval until recovery. Use a safety-approved support message if member action is needed. Do not include private identifiers or raw media. During this exercise send no external notice.

## Exercise timings

All durations are in minutes. The first update is due within one interval of detection. The alert receiver uses the two-minute escalation case. The wider tabletop tests all four rows.

| Impact | Exercise trigger | Escalate after | Update interval | Stakeholders |
|---|---|---:|---:|---|
| SEV-1 | Suspected private-data exposure, immediate harm or loss of every serving replica | 2 | 10 | Duty manager, Security, Privacy, business lead and Support |
| SEV-2 | A core journey is unavailable across markets or a critical queue cannot accept work | 5 | 15 | Platform, service owner, duty manager and Support |
| SEV-3 | One market or one traffic class is impaired while other essential journeys remain usable | 10 | 30 | Service owner, market operations and Support |
| SEV-4 | An isolated dependency warning with verified redundancy and no member impact | 30 | 60 | On-call engineer and dependency owner |

## Five exercises

| Inject and starting severity | Contain and preserve | Evidence required before reopening |
|---|---|---|
| Private media visible to the wrong viewer · SEV-1 | Security stops new grants on the affected path. Preserve access decisions, timestamps and restricted object references. Engage the Privacy lead for the [separate reporting drill](../privacy/drills.md). | Verify denial with the affected viewer and a stranger, expected owner access and the remaining lifetime of previously issued links. Check the exposure window and all required mock reporting receipts. |
| Sign-in and renewal fail across markets · SEV-2 | Identity checks issuer health and dependency deadlines. Keep authorization closed when uncertain. Preserve logout capacity. Record sanitized failure counts and issuer changes. | Prove fresh sign-in, one renewal across concurrent attempts, logout and denial after revocation with fixture accounts. Confirm both replicas serve traffic. |
| One market cannot accept applications · SEV-3 | API compares refusals per lane and protocol with connection headroom. Stop competing load before adding replicas. Preserve booking, contact and sign-out capacity. | Repeat the original command safely. Check one application and one notice, other lanes still available, stable counters and a recovery receipt. |
| Event stream full and delivery stopped · SEV-2 | Messaging records stream capacity, oldest outbox age, lease state and pending IDs in restricted evidence. Preserve committed rows. Do not purge or replay an unbounded backlog. | Restore headroom, resume bounded relay delivery and verify receipts, duplicate suppression, convergence and no recovery of erased content. |
| Standby object storage unavailable · SEV-4 | Storage stops using the unhealthy target. Demonstrate that the active path still works. Escalate to SEV-2 for broad upload failure or SEV-1 for exposure. Never make a bucket public to recover access. | Restore the isolated target, check checksums, a quarantined upload and denial to another member. Verify pending work drains without duplicate decisions and access controls match the active path. |

If a recent application change caused the incident, freeze further promotion. Confirm target, release history, compatible dependencies and authorization before using the [existing rollback process](../../infra/kubernetes.md#validation-and-rollback). Retest the affected journey and an unaffected control. Stop if the rollback would lose committed data or reinstate an unsafe permission. Preserve evidence and escalate to the incident commander.

## Exercise log and closure

Run the [incident checker](../../tests/overload/incident_drill.py) without arguments for an in-memory exercise. To verify a private copy, supply **both** the incident and reporting ledgers. Each export requires a new filename. The tools work offline.

```sh
umask 077
mkdir -p reports/qa/private
run=$(mktemp -d reports/qa/private/incident.XXXXXXXX)
python3 -B tests/overload/incident_drill.py --example "$run/incident.csv"
python3 -B tests/overload/reporting_drill.py --example "$run/reporting.csv"
python3 -B tests/overload/incident_drill.py "$run/incident.csv" "$run/reporting.csv"
python3 -B tests/overload/reporting_drill.py --extended "$run/extension.csv"
python3 -B tests/overload/incident_drill.py "$run/incident.csv" "$run/extension.csv"
```

Use synthetic role and action aliases only, starting with a lowercase letter and containing up to 48 lowercase letters, digits or hyphens. Keep each incident and recovery reference distinct. Use `mock-` followed by 1–64 lowercase letters, digits or hyphens. Keep real identities, addresses, payloads and supporting documents out of both files. Preserve actual delivery evidence and custody records separately in restricted storage.

Each scenario records elapsed whole minutes from its own start. Use the [reporting drill](../privacy/drills.md#parallel-incident-and-breach-clocks) start for the exposure. The containment times must agree. Service updates continue through verified recovery. Keep the incident open while reporting and follow-up are underway. The exposure requires the matching privacy clearance and cannot close before the reporting case. The other four scenarios assume no exposure. Stop and reclassify if that changes.

Require business recovery approval separately from privacy review. Missing custody, overdue updates, failed receipts or unresolved decisions keep the case open. The checker verifies the synthetic timeline and cannot establish delivery, authenticate a signature or authorize reopening. Record corrective tasks and due times in the private project, then repeat with the primary unavailable. Revisit the playbook after incidents and before the next release exercise.
