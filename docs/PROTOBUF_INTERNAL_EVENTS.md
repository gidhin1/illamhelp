# Committed internal events

PostgreSQL commits each media upload-ticket or completion event with its asset mutation. A job-row trigger records changes to search fields, eligibility and deletion, including cascading account deletion. A rolled-back transaction leaves neither a new revision nor a delivery. Job-head rows retain the opaque ID and latest revision after erasure.

| JetStream subject | Protobuf payload | Consumer effect |
| --- | --- | --- |
| `internal.jobs.changed` | `google.protobuf.StringValue` containing the job UUID | The durable `job-search` consumer reads current PostgreSQL state. It writes the public, posted projection or an `active:false` tombstone to every registered OpenSearch target using a strictly increasing external revision. |
| `internal.media.upload_ticket_issued`, `internal.media.upload_completed` | `MediaChanged` containing the media UUID | Available to internal subscribers. The existing moderation queue is created by the original SQL transaction. Replaying a signal creates no additional scan or member notification. |

The outbox UUID is the JetStream message ID. The `IllamHelp-Order` header carries the database allocation order. Compare it within an aggregate. Concurrent transactions on different resources can commit in a different order. Media subscribers that introduce side effects must commit their deduplication receipt with the effect before acknowledging. The search consumer can acknowledge a duplicate after OpenSearch confirms it already holds that revision or a newer one. [Media contract](../proto/internal/events/media_events.proto) · [Java client](https://github.com/nats-io/nats.java/releases/tag/2.27.0)

The relay and account cleanup share the same projection writer. A missing projection head leaves cleanup pending. During initialization, require HTTP 200 from the read alias HEAD check, including after index creation or a creation race. Retry unconfirmed initialization on the next attempt. Before each projection, require HTTP 200 and a non-empty set of concrete indices from the target alias GET. Each index must belong to the configured index family and explicitly register the target alias. Do not follow redirects.

Require HTTP 201 with a created result or 200 with an updated result for the requested concrete index, document ID and external revision. A 202, redirect, empty or mismatched response leaves the target unconfirmed. On a structured version conflict, read the current document metadata from that same index with `_source=false`. Require the same ID and an equal or newer revision. Allow the search identity to read document metadata for each registered write target, including the rebuild target. Verify this access before attaching an index. A failed read leaves the delivery pending for retry.

## Delivery and recovery

The existing API process runs the relay on a dedicated thread. Compose and Helm supply the existing JetStream service. Configure `NATS_URL`, `NATS_USER` and `NATS_PASSWORD` for the deployment. `OUTBOX_ENABLED=false` stops the relay on that instance while database writers continue recording changes. Instances with OpenSearch disabled can publish events. Only search-enabled instances consume the shared search subscription.

- One database statement leases up to 16 due rows for one minute. A prior unpublished event holds subsequent events for the same resource. Publish waits for the stream acknowledgement before updating the row with its lease token. A replacement lease fences the former owner.
- The publisher retries failed sends with exponential backoff. After eight failed sends the row remains `failed` for inspection. Broker connection failures before a claim leave its attempt count untouched. After repairing the cause, reset the specific row with the first statement below. The original message ID is preserved.
- A search message is acknowledged after every target accepts its revision. Transient failures request delayed redelivery. Malformed references and repeatedly failing projections are recorded in `job_search_delivery_failures` before acknowledgement. For a valid job ID, the second statement below requests a fresh read from authority. Keep the failure record until the repair has been verified.
- The file-backed stream keeps up to seven days of events with a 512 MiB limit and rejects new writes at capacity. Broker deduplication lasts ten minutes. The API prunes published SQL rows older than seven days in batches. Unpublished rows, failed deliveries and job revision fences survive that cleanup. After a search outage longer than stream retention, rebuild before directing reads to the recovered index.
- Inspect `illamhelp.outbox.oldest.pending.seconds`, the `illamhelp.outbox.delivery` counters and the durable consumer’s pending and unacknowledged counts. Check `failed` SQL rows and the consumer failure table even when pending age is zero. Account erasure removes owner-scoped SQL media events. A previously delivered media reference cannot recreate an asset. Event payloads and errors exclude job descriptions, addresses, media object keys, contact details and signed URLs.

Run the following in psql with the relevant UUID supplied through `-v event_id=...` or `-v job_id=...`.

```sql
UPDATE internal_event_outbox SET status='pending',attempt_count=0,last_error=NULL,
    available_at=now(),lease_token=NULL WHERE id=:'event_id'::uuid AND status='failed';

SELECT enqueue_job_search(job_id) FROM job_search_heads WHERE job_id=:'job_id'::uuid;
```

## Online search rebuild and rollback

Use the current deployment's PostgreSQL and OpenSearch connections. The search API initializes the read alias and a set of write targets on first use. The command below defaults to the `jobs` alias. Set `OPENSEARCH_INDEX_JOBS` for a different alias and configure `OPENSEARCH_URL` and its credentials for the operator. Supply a psql command after the target argument when using a container or Kubernetes. Choose a fresh, unused physical index name under the alias prefix.

```sh
python3 scripts/job-search-rebuild.py attach jobs-rehearsal
python3 scripts/job-search-rebuild.py replay jobs-rehearsal
python3 scripts/job-search-rebuild.py switch jobs-rehearsal
```

Attach creates an empty index with the current mapping and immediately registers it for live writes. Replay walks retained authority heads by immutable key in pages of 256. Each page enqueues references. Concurrent changes are covered by live delivery, including a new key behind the scan position. A restricted, closed or erased job resolves to a content-free tombstone. The replay producer waits when 2,048 pending rows accumulate. Repair a blocked aggregate if the backlog stops draining.

Switch checks the candidate against each authority head, compares the public document at matching revisions and scans the candidate for unknown IDs. It refreshes the target, then atomically moves the read alias. A lagging target fails the check. Keep the previous index registered through the rollback window. To roll back, run `switch` with its physical name, for example `jobs-initial`. This performs the same checks before moving reads back. Coordinate rebuilds with index retirement. Every registered target participates in live delivery and an unavailable target causes retries. PostgreSQL continues to authorize member-visible results throughout.

[Rebuild command](../scripts/job-search-rebuild.py) · [Relay and rebuild regression](../api-java/src/test/java/com/illamhelp/api/events/OutboxRelayIntegrationTest.java)
