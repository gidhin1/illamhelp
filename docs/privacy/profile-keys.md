# Profile and safety report protection and recovery

[Privacy register](README.md) · [DAT-003](../brd/governance.md#information-lifecycle) · [Qualification cases](../qa/cases/governance.md) · [Local evidence](../qa/local-results.md)

## Scope and responsibility

[ProfileContacts](../../api-java/src/main/java/com/illamhelp/api/profiles/ProfileContacts.java) protects contact email, primary and alternate phone and full address. Each write uses an independent 96-bit nonce, AES-256-GCM and a 128-bit authentication tag. The authenticated context includes member UUID and field. Copying bytes to another member or field fails. The API validates the current row before any edit and decrypts only permitted fields on member reads. An absent or short key prevents startup. Authentication failure returns a generic 503 and leaves the row intact. Never replace an unreadable contact with an empty value.

[Safety reports](../../api-java/src/main/java/com/illamhelp/api/profiles/SafetyReports.java) use the same managed secret with a distinct derivation purpose. The encrypted subject and optional details bind to reporter, case UUID and field. The category, subject type, reporter, receipt ID and timestamp remain database metadata. The receipt read never decrypts case content. Staff routing checks participant conflicts against bounded batches of decrypted references inside the API. Only an explicitly assigned responder can open the reference and optional note. The lead sees routing metadata only. Case stage, assigned responder, escalation, revision, timestamps and outcome remain database metadata. A staff continuation uses authenticated encryption so a skipped report cannot expose its ID or time. Apply reporter deletions before releasing a restored snapshot. A third party’s report may reference a removed subject. Its evidence and erasure rules still need approval.

Public identity, city, service area, masks, sign-in data, verification evidence, object storage, exports, database metadata, logs and backups require separate controls. Encrypted fields still need restricted queries and encrypted disks, snapshots and connections. The local profile test cannot qualify these other systems.

The operator must provision independent high-entropy contact and backup secrets using approved managed custody. Use at least 32 random bytes encoded as a single line for each new secret. Never reuse a password, database key, deployment token or signing key. The existing Helm API runtime Secret supplies only the current contact credential as `PROFILE_PII_ENCRYPTION_KEY`. Restrict read access to the API service identity. Separate approval, key administration, backup access and restore execution. Retain opaque key IDs and decision references only. Verify access denials for web, admin UI, general workers, analysts and backup operators. Review managed key audit events for each grant, recovery and retirement.

## Planned rotation

1. Have the data protection and platform owners approve the scope, time budget, WAL and disk headroom and recovery point. Rehearse the exact build against a disposable restore. The command takes an exclusive writer lock over all profiles in one transaction. Batching bounds client memory. It does not bound transaction size or outage length.
2. Put the service into maintenance and stop every reader and writer, including job consumers and any process changing grants. Confirm that the backup is encrypted under separate custody and that restoration plus the current erasure and withdrawal lists have been tested. Never reset a live database.
3. Run the existing API image with a temporary maintenance identity limited to the intended database and SELECT and UPDATE on both profiles and safety_reports. Use the existing private deployment process. Set `DATABASE_URL` to a bare PostgreSQL JDBC host, port and database, `POSTGRES_USER` to this role and `PROFILE_ROTATION_DIR` to a restricted read-only mount. Include files `current`, `next`, `database-password` and `database-ca.pem`. Supply exact secret bytes with no line terminator. The command requires certificate and hostname verification. Override the image entrypoint for this one operation.

   ```sh
   java -Dloader.main=com.illamhelp.api.profiles.ProfileKeyRotation \
     -cp /app/api.jar org.springframework.boot.loader.launch.PropertiesLauncher \
     rotate-profile-contacts
   ```

4. [The command](../../api-java/src/main/java/com/illamhelp/api/profiles/ProfileKeyRotation.java) locks both tables without waiting. It refreshes profile edit tokens and reseals reports in the same transaction. Any failed authentication or partial batch must roll back. If completion is uncertain, keep services stopped. Reconcile the transaction with the database operator and test the expected key against an isolated copy under dual control before resuming. Never retry blindly or enable both keys in the API.
5. Compare the reported profile count with the profile inventory. Verify safety report counts independently. Update the existing API secret through its normal custodian and restart through the existing release process. Confirm an authorised read, denial after revocation, rejection of a stale edit token, and rejection of the retired key on an isolated copy. Revoke the temporary database role and remove the mount. Confirm active service credentials cannot retrieve the previous key. Resume after independent approval.
6. Resolve any permitted historical recovery obligation before destroying a retired key. Record the approved disposition, audit reference and recovery test. For key loss isolate affected reads and writes, escalate and recover only through authorised custody. A replacement random key cannot recover existing ciphertext.

## Recovery and release evidence

Restore inside an isolated boundary without public traffic or outbound delivery. Apply the independent post-snapshot deletion, restriction and hold decisions before any read or replay. Include identity records, evidence and derivatives, queues, indexes, caches, exports and the [evaluation withdrawal register](../qa/fixture-provenance.md). Fail closed when the current list is unavailable. Check surviving and erased subjects, current grants, expiry, old credentials, duplicate delivery and rollback. Destroy temporary copies under the approved procedure.

[Local rehearsal](../../tests/postgres/profile_rotation.mjs) uses disposable keys, a fresh PostgreSQL container, its own TLS certificate, an authenticated encrypted dump and one synthetic deletion. [Batch tests](../../api-java/src/test/java/com/illamhelp/api/profiles/ProfileKeyRotationTest.java) include a damaged item after 100 successful updates. For GAT-008 retain redacted evidence of managed key ownership, access denials, TLS and storage settings for every system, backup isolation, revocation and deletion after restore, measured recovery times, retention and independent approval. Keep the gate open until those checks pass.
