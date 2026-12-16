# Processor due diligence and exit

[Processing boundaries](processors.csv) · [Data protection requirements](../brd/governance.md) · [TC-DAT-006-A](../qa/cases/governance.md) · [Operational controls](../brd/service-quality.md)

**Release decision remains open.** The register identifies where to investigate. Every external role, destination, agreement and exit still requires verification against the actual deployment. Keep optional transfers off until cleared. Use synthetic records for rehearsals.

## Reading the register

Each ID denotes a processing boundary. The service field names software, a recipient or a potential supplier. Running an open-source component locally does not establish a relationship with its publisher. A hosted deployment can introduce a different operator. Evaluate each party's role for each purpose, including whether it acts under instructions or decides its own uses. Record independent recipients separately from contractual processors.

- `core` describes the application and its operating environment, `optional` a configurable path, `build` the delivery chain and `planned` an unqualified future capability. A declared option does not prove runtime activation.
- `internal` describes the local first-party boundary. Its host, operators and technical controls still need evidence. `unverified` flags an unresolved deployment, recipient or external arrangement. Neither status grants permission.
- `classes` contains space-separated data class IDs. Read them with the narrower field scope in `role`. For example, checking a contact grant at OPA requires identifiers and field names. No contact value is needed. A processing boundary can handle data only in transit.
- `source` identifies design or implementation evidence. `owner` proposes the accountable function. The remaining columns combine observed behavior and checks the owner must complete. A queue lifetime, token expiry or link deadline cannot determine the lifetime of the underlying data.

### Shared infrastructure

Redis stores [ranked UUID lists](../../api-java/src/main/java/com/illamhelp/api/common/RankedWindows.java) for the remaining [cursor lifetime](../../api-java/src/main/java/com/illamhelp/api/common/ScopedListCursor.java), [rate-limit counters](../../api-java/src/main/java/com/illamhelp/api/config/RedisRateLimitStore.java) and, when configured, [hosted web login and session state](../../web/src/lib/server/member-auth.ts). The session class covers the temporary PKCE verifier, nonce and bearer tokens. Check each key namespace and deployment independently.

[JetStream events](../PROTOBUF_INTERNAL_EVENTS.md) carry opaque job or media references. The [audit service](../../api-java/src/main/java/com/illamhelp/api/audit/AuditService.java) saves audit records through its database repository. Verify each subscription before expanding event content or exposing a new consumer.

## Evidence required before activation

Open a restricted review record for each environment, party, purpose and onward recipient. Split a grouped entry as soon as actual suppliers are selected. Link only non-sensitive evidence identifiers from project records. Never commit the contract, private contacts, exports, credentials or customer records.

| Review | Evidence and acceptance condition |
| --- | --- |
| Accountability | Identify the legal entity, named contract owner and backup, purpose, affected people, permitted fields, instructions, prohibited uses, agreement reference, reviewer, decision date and next review. Resolve training and secondary use explicitly. |
| Data path | Capture deployed configuration and redacted egress observations. List every storage, processing, support, remote administration, failover, archive and deletion location by country. Record every subprocessor, service, location, onward route, authorization and change-notice process. Reconcile all discrepancies before enabling traffic. |
| Transfer decision | Have privacy and counsel record the dated country and sector review against IND-002 and any applicable restrictions, including issuer-specific document rules and operational log requirements. Record the permitted route, conditions and refusal behavior for each hop. Escalate unknown destinations. A configured storage region string cannot establish residency. |
| Technical controls | Record tenant boundaries, eligible staff roles, encryption and key custody, access trails, egress controls, backup separation, deletion interfaces and scoped administrative access. Test isolation and denied requests in an authorized environment. |
| Incident duties | Obtain the provider and downstream reporting triggers, maximum notification delay, always-available contact, investigation support, evidence preservation, update cadence and closure report. Verify they support the separate IND-006 and IND-007 response paths. Rehearse late notice, unreachable contacts and downstream compromise. |
| Retention and exit | Match each class to its approved start event and disposal deadlines. Include logs, queues, exports, snapshots, subprocessors and backups. Agree export format, deletion method, exception handling, verification rights and responsibility after termination. |

Review again before a change of supplier, region, support access, SDK, tag, field, use or retention policy. Stop affected transfers if authority lapses. Preserve evidence under the scoped hold process in DAT-007.

## Exit rehearsal

Use the existing deployment process and a disposable tenant or project at the intended supplier. Create synthetic tenants A and B with colliding local record names and different contents. Schedule A for termination. Give B separate credentials. Record a test lead, restricted run ID, UTC timestamps, service ID, approved locations and supplier and subprocessor references.

1. **Inventory before shutdown.** Reconcile primary records, objects and versions, projections, pending work, logs, credentials, replicas and backup generations against a signed manifest. Note any authorized holds and owners. Pause new A writes and replication. Keep a time-limited export identity until handoff.
2. **Export and verify.** Export only authorized A records to the approved destination. Compare schema, counts, contents and checksums to the manifest and verify a controlled restore. Refuse a forbidden destination, unknown downstream region or B credential. Stop on a mismatch.
3. **Revoke and remove.** End integration grants, user sessions, service accounts, webhooks, API keys and recovery access. Rotate shared credentials without interrupting B. Request deletion at every tier, including derived and temporary copies. Repeat the request to confirm safe retries.
4. **Verify isolation.** Confirm retired credentials fail even after renewal and restore. Check A through storage and application paths, including expired signed links, stale indexes and queued retries. Prove B data and permissions are unchanged. Recheck that prohibited transfers still fail.
5. **Close with evidence.** Require scoped provider and downstream deletion receipts, independent checks and a reviewer decision. A missing receipt, a reachable copy or a successful retired credential leaves the exit open. Record any retained exception with authority, scope, access restrictions, owner, review and final purge dates. Suppress retained data on restore and verify final deletion. Destroy rehearsal exports and retire test identities.

Retain only the restricted evidence references, approved exception references, reconciliation totals, negative test outcomes, timestamps and reviewer decision in the run record. Track outstanding exceptions until verified disposal.

### Repeatable local check

```sh
python3 -B -m unittest discover -s tests/qa -p 'test_processor_exit.py' -v
```

The [synthetic rehearsal](../../tests/qa/test_processor_exit.py) uses two independent in-memory SQLite stores as processor and subprocessor. It compares tenant exports, rejects unknown or forbidden destinations, tests repeated deletion and access revocation, checks the surviving tenant and detects false, missing or mismatched attestations. The location labels and grants exist only in the fixture. This exercise cannot qualify an actual contract, network route, deployed authentication system, backup restore or provider deletion. Keep **TC-DAT-006-A and GAT-008** open until supplier-specific evidence is reviewed.
