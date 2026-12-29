-- Current pre-production schema. Edit directly and verify on a fresh database.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TYPE user_role AS ENUM ('both', 'seeker', 'provider', 'admin', 'support', 'pending_email');
CREATE TYPE job_status AS ENUM (
  'posted',
  'accepted',
  'in_progress',
  'completed',
  'payment_done',
  'payment_received',
  'closed',
  'cancelled'
);
CREATE TYPE job_visibility AS ENUM ('public', 'connections_only');
CREATE TYPE application_status AS ENUM ('applied', 'shortlisted', 'accepted', 'rejected', 'withdrawn', 'cancelled');
CREATE TYPE connection_status AS ENUM ('pending', 'accepted', 'declined', 'blocked');
CREATE TYPE pii_request_status AS ENUM ('pending', 'approved', 'rejected', 'cancelled', 'closed');
CREATE TYPE pii_grant_status AS ENUM ('active', 'revoked');
CREATE TYPE media_kind AS ENUM ('image', 'video');
CREATE TYPE media_purpose AS ENUM ('profile', 'job', 'verification_document');
CREATE TYPE media_state AS ENUM (
  'uploaded',
  'scanning',
  'ai_reviewed',
  'human_review_pending',
  'approved',
  'rejected',
  'appeal_pending',
  'appeal_resolved'
);
CREATE TYPE moderation_stage AS ENUM ('technical_validation', 'ai_review', 'human_review');
CREATE TYPE moderation_status AS ENUM ('pending', 'running', 'approved', 'rejected', 'error');
CREATE TYPE verification_status AS ENUM ('pending', 'under_review', 'approved', 'rejected');
CREATE TYPE notification_type AS ENUM (
  'job_application_received',
  'job_application_accepted',
  'job_application_rejected',
  'job_application_cancelled',
  'job_assignment_revoked',
  'job_payment_done',
  'job_payment_received',
  'job_booking_closed',
  'job_booking_started',
  'job_booking_completed',
  'job_booking_cancelled',
  'job_booking_paused',
  'job_booking_resumed',
  'connection_request_received',
  'connection_request_accepted',
  'connection_request_declined',
  'verification_approved',
  'verification_rejected',
  'verification_withdrawn',
  'consent_request_received',
  'consent_request_declined',
  'consent_request_withdrawn',
  'consent_grant_received',
  'consent_grant_revoked',
  'media_approved',
  'media_rejected',
  'system_announcement'
);

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role user_role NOT NULL,
  username TEXT NOT NULL,
  email_masked TEXT,
  phone_masked TEXT,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE policy_acceptances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL CHECK (document_type IN ('privacy_policy', 'terms')),
  version TEXT NOT NULL,
  accepted_at TIMESTAMPTZ NOT NULL,
  source TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, document_type, version)
);

CREATE TABLE profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL,
  last_name TEXT,
  city TEXT,
  area TEXT,
  service_categories TEXT[] NOT NULL DEFAULT '{}',
  rating_average NUMERIC(3, 2) CONSTRAINT no_unearned_average CHECK (rating_average IS NULL),
  rating_count INTEGER NOT NULL DEFAULT 0 CONSTRAINT no_unearned_count CHECK (rating_count = 0),
  pii_email_encrypted BYTEA,
  pii_phone_encrypted BYTEA,
  pii_alternate_phone_encrypted BYTEA,
  pii_full_address_encrypted BYTEA,
  edit_token UUID NOT NULL DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE command_receipts (
  actor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation TEXT NOT NULL,
  command_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  resource_id UUID,
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (actor_id, operation, command_key)
);
CREATE INDEX command_receipts_expiry_idx ON command_receipts(expires_at);

CREATE TABLE invitation_pressure (
  recipient_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  window_start TIMESTAMPTZ NOT NULL,
  received INTEGER NOT NULL
);

CREATE TABLE jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seeker_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  location_text TEXT NOT NULL,
  location_label VARCHAR(160),
  search_vector tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('simple', title), 'A') ||
  setweight(to_tsvector('simple', category), 'A') ||
  setweight(to_tsvector('simple', coalesce(location_label, '')), 'B') ||
  setweight(to_tsvector('simple', description), 'C')
) STORED,
  location_latitude DOUBLE PRECISION,
  location_longitude DOUBLE PRECISION,
  budget_min NUMERIC(10, 2),
  budget_max NUMERIC(10, 2),
  status job_status NOT NULL DEFAULT 'posted',
  visibility job_visibility NOT NULL DEFAULT 'public',
  assigned_provider_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  accepted_application_id UUID,
  address_shared BOOLEAN NOT NULL DEFAULT FALSE,
  address_revision UUID NOT NULL DEFAULT gen_random_uuid(),
  CONSTRAINT jobs_address_active CHECK (NOT address_shared OR
    (status IN ('accepted', 'in_progress') AND assigned_provider_user_id IS NOT NULL AND accepted_application_id IS NOT NULL)),
  shortlist_changed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT jobs_location_pair
    CHECK ((location_latitude IS NULL) = (location_longitude IS NULL)),
  CONSTRAINT jobs_location_latitude_range CHECK (location_latitude BETWEEN -90 AND 90),
  CONSTRAINT jobs_location_longitude_range CHECK (location_longitude BETWEEN -180 AND 180),
  CONSTRAINT jobs_budget_range CHECK (
    (budget_min IS NULL OR (budget_min >= 0 AND budget_min <> 'NaN'::numeric))
    AND (budget_max IS NULL OR (budget_max >= 0 AND budget_max <> 'NaN'::numeric))
    AND (budget_min IS NULL OR budget_max IS NULL OR budget_min <= budget_max)
  ),
  CONSTRAINT jobs_assigned_provider_distinct_chk
    CHECK (assigned_provider_user_id IS NULL OR assigned_provider_user_id <> seeker_user_id)
);

CREATE TABLE job_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Freeze roster intake independently of tied or backdated creation timestamps.
  intake_order BIGINT GENERATED ALWAYS AS IDENTITY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  provider_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status application_status NOT NULL DEFAULT 'applied',
  message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (job_id, provider_user_id)
);

-- Invalidate the owner's filtered cursor even when a previously delivered row changes.
-- Neither the public job time nor the applicant's submission time tracks private marks.
CREATE FUNCTION invalidate_shortlist() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'shortlisted' OR NEW.status = 'shortlisted' THEN
    UPDATE jobs SET shortlist_changed_at = clock_timestamp()
      WHERE id = OLD.job_id AND status = 'posted';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER application_shortlist_changed AFTER UPDATE OF status OR DELETE ON job_applications
  FOR EACH ROW EXECUTE FUNCTION invalidate_shortlist();

ALTER TABLE jobs
  ADD CONSTRAINT jobs_accepted_application_id_fk
  FOREIGN KEY (accepted_application_id) REFERENCES job_applications(id) ON DELETE SET NULL;

ALTER TABLE jobs ADD CONSTRAINT jobs_booking_state_consistency_chk CHECK (
  (status IN ('accepted', 'in_progress', 'completed', 'payment_done', 'payment_received')
    AND assigned_provider_user_id IS NOT NULL AND accepted_application_id IS NOT NULL)
  OR (status = 'posted' AND assigned_provider_user_id IS NULL AND accepted_application_id IS NULL)
  OR status IN ('closed', 'cancelled')
);

CREATE TABLE connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invitation_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  user_a_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status connection_status NOT NULL DEFAULT 'pending',
  blocked_by_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT connections_blocked_by_participant_chk CHECK (
    blocked_by_user_id IS NULL OR (status = 'blocked' AND blocked_by_user_id IN (user_a_id, user_b_id))
  ),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ,
  CONSTRAINT connections_distinct_users CHECK (user_a_id <> user_b_id),
  CONSTRAINT connections_requested_by_participant_chk
    CHECK (requested_by_user_id = user_a_id OR requested_by_user_id = user_b_id),
  CONSTRAINT connections_decided_at_consistency_chk
    CHECK (
      (status = 'pending' AND decided_at IS NULL)
      OR (status <> 'pending' AND decided_at IS NOT NULL)
    ),
  UNIQUE (user_a_id, user_b_id)
);

-- An old invitation may still be the subject of a confidential report. Never
-- use this association to authorize a connection action or resolve member input.
CREATE TABLE retired_invitation_references (
  invitation_id UUID PRIMARY KEY,
  connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE
);
CREATE INDEX retired_invitation_connection_idx ON retired_invitation_references(connection_id);

CREATE FUNCTION remember_invitation_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO retired_invitation_references(invitation_id, connection_id)
    VALUES (OLD.invitation_id, OLD.id);
  RETURN NULL;
END
$$;

CREATE TRIGGER invitation_replaced AFTER UPDATE OF invitation_id ON connections
  FOR EACH ROW WHEN (OLD.invitation_id IS DISTINCT FROM NEW.invitation_id)
  EXECUTE FUNCTION remember_invitation_reference();

-- Permission belongs to one accepted application and one exact address.
CREATE FUNCTION expire_job_address() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status NOT IN ('accepted','in_progress') OR
     (NEW.accepted_application_id, NEW.assigned_provider_user_id, NEW.seeker_user_id, NEW.location_text)
       IS DISTINCT FROM
     (OLD.accepted_application_id, OLD.assigned_provider_user_id, OLD.seeker_user_id, OLD.location_text) THEN
    NEW.address_shared := false;
    NEW.address_revision := gen_random_uuid();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER expire_job_address BEFORE UPDATE OF status, accepted_application_id, assigned_provider_user_id,
    seeker_user_id, location_text ON jobs FOR EACH ROW EXECUTE FUNCTION expire_job_address();

-- Both ways of blocking must serialize with address approval, including a pair with no connection yet.
CREATE FUNCTION lock_job_address_pair(a uuid, b uuid) RETURNS void LANGUAGE sql VOLATILE STRICT AS $$
  SELECT pg_advisory_xact_lock(hashtextextended(least(a,b)::text || greatest(a,b)::text, 4104))
$$;
CREATE INDEX idx_jobs_shared_address ON jobs(assigned_provider_user_id, seeker_user_id) WHERE address_shared;
CREATE FUNCTION stop_sharing_job_addresses() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'connections' THEN
    PERFORM lock_job_address_pair(NEW.user_a_id, NEW.user_b_id);
    UPDATE jobs SET address_shared=false, address_revision=gen_random_uuid() WHERE address_shared
      AND (seeker_user_id,assigned_provider_user_id) IN ((NEW.user_a_id, NEW.user_b_id), (NEW.user_b_id, NEW.user_a_id));
  ELSE
    UPDATE jobs SET address_shared=false, address_revision=gen_random_uuid()
      WHERE assigned_provider_user_id=NEW.id AND address_shared;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stop_addresses_on_block AFTER INSERT OR UPDATE OF status ON connections
  FOR EACH ROW WHEN (NEW.status='blocked') EXECUTE FUNCTION stop_sharing_job_addresses();
CREATE TRIGGER stop_addresses_on_withdrawal AFTER UPDATE OF verified ON users
  FOR EACH ROW WHEN (OLD.verified AND NOT NEW.verified) EXECUTE FUNCTION stop_sharing_job_addresses();

-- Reporter-supplied references are unverified. No foreign key or join to a reported person.
CREATE TABLE safety_reports (
  id UUID PRIMARY KEY,
  reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_type TEXT NOT NULL CHECK (subject_type IN ('member', 'job', 'media', 'interaction')),
  subject_encrypted BYTEA NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('harassment', 'fraud', 'privacy', 'threat', 'other')),
  details_encrypted BYTEA,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  case_status TEXT NOT NULL DEFAULT 'received' CHECK (case_status IN ('received','in_review','escalated','closed')),
  case_revision UUID NOT NULL DEFAULT gen_random_uuid(),
  responder_id UUID REFERENCES users(id) ON DELETE SET NULL CHECK (responder_id <> reporter_id),
  escalated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  opened_at TIMESTAMPTZ,
  disposition TEXT CHECK (disposition IN ('resolved','referred','duplicate','insufficient_information')),
  case_updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((case_status = 'closed') = (disposition IS NOT NULL)),
  CHECK (responder_id IS NULL OR case_status IN ('in_review','escalated')),
  CHECK (responder_id IS NULL OR responder_id IS DISTINCT FROM escalated_by),
  CHECK (opened_at IS NULL OR responder_id IS NOT NULL)
);
CREATE INDEX safety_lead_queue ON safety_reports ((reason NOT IN ('threat','privacy')), created_at, id)
  WHERE case_status <> 'closed';
CREATE INDEX safety_responder_queue ON safety_reports (responder_id, (reason NOT IN ('threat','privacy')), created_at, id)
  WHERE case_status <> 'closed';
CREATE INDEX idx_safety_reports_reporter_time ON safety_reports (reporter_id, created_at DESC, id DESC);

CREATE TABLE pii_access_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  requested_fields TEXT[] NOT NULL,
  purpose TEXT NOT NULL,
  status pii_request_status NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  CONSTRAINT pii_access_requests_distinct_users CHECK (requester_user_id <> owner_user_id),
  CONSTRAINT pii_access_requests_non_empty_fields_chk CHECK (cardinality(requested_fields) > 0),
  CONSTRAINT pii_access_requests_resolved_at_consistency_chk
    CHECK (
      (status = 'pending' AND resolved_at IS NULL)
      OR (status <> 'pending' AND resolved_at IS NOT NULL)
    )
);

CREATE TABLE pii_consent_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  access_request_id UUID REFERENCES pii_access_requests(id) ON DELETE SET NULL,
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  grantee_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  granted_fields TEXT[] NOT NULL,
  status pii_grant_status NOT NULL DEFAULT 'active',
  purpose TEXT NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoke_reason TEXT, -- Owner-entered note only. Automatic revocations have no member note.
  CONSTRAINT pii_consent_grants_distinct_users CHECK (owner_user_id <> grantee_user_id),
  CONSTRAINT pii_consent_grants_non_empty_fields_chk CHECK (cardinality(granted_fields) > 0),
  CONSTRAINT pii_consent_grants_expiry_after_granted_chk
    CHECK (expires_at IS NULL OR expires_at > granted_at),
  CONSTRAINT pii_consent_grants_revoked_after_granted_chk
    CHECK (revoked_at IS NULL OR revoked_at >= granted_at),
  CONSTRAINT pii_consent_grants_revocation_consistency_chk
    CHECK (
      (status = 'active' AND revoked_at IS NULL AND revoke_reason IS NULL)
      OR (status = 'revoked' AND revoked_at IS NOT NULL)
    )
);

CREATE TABLE media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  job_id UUID REFERENCES jobs(id) ON DELETE SET NULL,
  purpose media_purpose NOT NULL,
  kind media_kind NOT NULL,
  bucket_name TEXT NOT NULL,
  object_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL,
  checksum_sha256 TEXT NOT NULL,
  state media_state NOT NULL DEFAULT 'uploaded',
  completion_etag TEXT,
  contact_second INTEGER CHECK (contact_second >= 0),
  screened_sha256 TEXT,
  screened_etag TEXT,
  review_bucket TEXT,
  review_key TEXT,
  review_version TEXT,
  review_sha256 TEXT,
  review_content_type TEXT,
  review_size_bytes BIGINT,
  CONSTRAINT chk_review_copy CHECK (
    num_nonnulls(screened_sha256, screened_etag, review_bucket, review_key, review_version,
      review_sha256, review_content_type, review_size_bytes) = 0 OR (
      num_nonnulls(screened_sha256, screened_etag, review_bucket, review_key, review_version,
        review_sha256, review_content_type, review_size_bytes) = 8
      AND completion_etag IS NOT NULL AND screened_etag = completion_etag AND screened_sha256 = checksum_sha256
      AND screened_sha256 ~ '^[a-f0-9]{64}$' AND review_sha256 ~ '^[a-f0-9]{64}$'
      AND review_bucket <> bucket_name AND review_key LIKE 'review/%'
      AND review_version NOT IN ('', 'null') AND review_size_bytes > 0
      AND review_content_type = CASE WHEN kind = 'image' THEN 'image/jpeg' ELSE 'video/mp4' END
    )
  ),
  upload_cleanup_after TIMESTAMPTZ NOT NULL DEFAULT now() + interval '24 hours',
  upload_cleanup_token UUID,
  ai_scores JSONB,
  moderation_reason_codes TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_media_assets_profile_binding CHECK (
    (purpose = 'profile'::media_purpose AND profile_user_id IS NOT NULL AND job_id IS NULL)
    OR (purpose = 'verification_document'::media_purpose AND profile_user_id IS NOT NULL AND job_id IS NULL)
    OR (purpose = 'job'::media_purpose AND job_id IS NOT NULL)
  )
);

CREATE INDEX media_outstanding_by_owner ON media_assets (owner_user_id) WHERE state = 'uploaded';
CREATE INDEX media_review_backlog_by_owner ON media_assets (owner_user_id, (purpose = 'verification_document'))
  WHERE state IN ('uploaded','scanning','ai_reviewed','human_review_pending','appeal_pending');
CREATE INDEX media_abandoned_due ON media_assets (upload_cleanup_after, id) WHERE state = 'uploaded';

-- Survives loss of the worker or deletion of the source before the copy is bound.
CREATE TABLE media_copy_staging (
  object_key TEXT PRIMARY KEY CHECK (object_key LIKE 'review/%'),
  bucket_name TEXT NOT NULL,
  cleanup_after TIMESTAMPTZ NOT NULL DEFAULT now() + interval '15 minutes',
  abandoned BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX media_copy_staging_due ON media_copy_staging (cleanup_after, object_key);

CREATE TABLE moderation_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  media_asset_id UUID NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  stage moderation_stage NOT NULL,
  status moderation_status NOT NULL DEFAULT 'pending',
  screening_lease_token UUID,
  screening_lease_until TIMESTAMPTZ,
  screening_attempts INTEGER NOT NULL DEFAULT 0,
  screening_available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  assigned_moderator_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reason_code TEXT,
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE TABLE audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  purpose TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE internal_event_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_name TEXT NOT NULL,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  payload_protobuf BYTEA NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  headers JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  delivery_order BIGINT GENERATED ALWAYS AS IDENTITY,
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease_token UUID,
  aggregate_key TEXT GENERATED ALWAYS AS (coalesce(payload_json->>'jobId',payload_json->>'mediaId')) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ,
  CONSTRAINT internal_event_outbox_status_chk CHECK (status IN ('pending', 'published', 'failed'))
);

-- Serialize revisions on the authoritative job row. The head survives erasure and
-- contains only a random resource ID and a counter. Replays carry no job content.
CREATE TABLE job_search_heads (
  job_id UUID PRIMARY KEY,
  revision BIGINT NOT NULL CHECK (revision > 0)
);

-- The relay and the cutover verifier use the same reviewed list of public fields.
CREATE VIEW job_search_projection AS
SELECT h.job_id,h.revision,CASE WHEN j.id IS NULL THEN '{"active":false}'::jsonb
  ELSE jsonb_build_object('active',true,'status','posted','title',j.title,
    'location_label',coalesce(j.location_label,''),'category_normalized',lower(btrim(j.category)),
    'created_at',to_char(j.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) END AS document
FROM job_search_heads h LEFT JOIN jobs j ON j.id=h.job_id AND j.status='posted' AND j.visibility='public';

CREATE FUNCTION enqueue_job_search(job UUID) RETURNS void LANGUAGE sql AS $$
  INSERT INTO internal_event_outbox(event_name, payload_json, payload_protobuf)
  VALUES ('internal.jobs.changed', jsonb_build_object('jobId',job),
          decode('0a24','hex') || convert_to(job::text,'UTF8')); -- protobuf StringValue, 36-byte UUID
$$;

CREATE FUNCTION job_search_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE job UUID := coalesce(NEW.id, OLD.id);
BEGIN
  INSERT INTO job_search_heads VALUES (job,1)
  ON CONFLICT (job_id) DO UPDATE SET revision=job_search_heads.revision+1;
  PERFORM enqueue_job_search(job);
  RETURN NULL;
END $$;
CREATE TRIGGER job_search_change AFTER INSERT OR DELETE OR UPDATE OF
  title,category,location_label,visibility,status,created_at ON jobs
  FOR EACH ROW EXECUTE FUNCTION job_search_changed();

CREATE TABLE job_search_delivery_failures (
  stream_sequence BIGINT PRIMARY KEY,
  job_id UUID,
  reason TEXT NOT NULL,
  failed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A successful staff login never confers a review duty.
CREATE TABLE staff_review_grants (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  duty TEXT NOT NULL CHECK (duty IN ('moderation', 'verification', 'assignment', 'badge', 'safety_lead', 'safety')),
  PRIMARY KEY (user_id, duty)
);

CREATE TABLE verification_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  document_media_ids UUID[] NOT NULL DEFAULT '{}',
  document_type TEXT NOT NULL,
  notes TEXT,
  status verification_status NOT NULL DEFAULT 'pending',
  assigned_verifier_user_id UUID REFERENCES users(id) ON DELETE SET NULL CHECK (assigned_verifier_user_id <> user_id),
  assignment_id UUID NOT NULL DEFAULT gen_random_uuid(),
  reviewer_user_id UUID REFERENCES users(id),
  reviewer_notes TEXT,
  reviewed_at TIMESTAMPTZ,
  approved_evidence_sha256 TEXT CHECK (approved_evidence_sha256 ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX verification_assignee_queue ON verification_requests (assigned_verifier_user_id, created_at, id);

-- Serialize grants with role changes. A duty is revoked and reissued, never transferred.
CREATE FUNCTION check_review_grant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Revoke and reissue staff duties instead of changing them';
  END IF;
  PERFORM 1 FROM users WHERE id = NEW.user_id AND role IN ('admin', 'support') FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A staff account is required';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER check_review_grant BEFORE INSERT OR UPDATE ON staff_review_grants
  FOR EACH ROW EXECUTE FUNCTION check_review_grant();

CREATE FUNCTION revoke_review_duties() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM staff_review_grants WHERE user_id = OLD.id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER withdraw_review_duties AFTER UPDATE OF role ON users
  FOR EACH ROW WHEN (OLD.role IS DISTINCT FROM NEW.role) EXECUTE FUNCTION revoke_review_duties();

-- Regranting a duty must never revive an old case assignment or a stale decision.
CREATE FUNCTION clear_verification_assignments() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE verification_requests SET assigned_verifier_user_id = NULL,
    assignment_id = gen_random_uuid(), updated_at = now()
  WHERE assigned_verifier_user_id = OLD.user_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER withdraw_verification_assignments AFTER DELETE ON staff_review_grants
  FOR EACH ROW WHEN (OLD.duty = 'verification') EXECUTE FUNCTION clear_verification_assignments();

-- FK deletion and duty withdrawal both invalidate the open attestation and all pending actions.
CREATE FUNCTION invalidate_safety_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.case_revision := gen_random_uuid();
  NEW.opened_at := NULL;
  NEW.case_updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER change_safety_assignment BEFORE UPDATE OF responder_id ON safety_reports
  FOR EACH ROW WHEN (OLD.responder_id IS DISTINCT FROM NEW.responder_id)
  EXECUTE FUNCTION invalidate_safety_assignment();

CREATE FUNCTION clear_safety_assignments() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE safety_reports SET responder_id = NULL WHERE responder_id = OLD.user_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER withdraw_safety_assignments AFTER DELETE ON staff_review_grants
  FOR EACH ROW WHEN (OLD.duty = 'safety') EXECUTE FUNCTION clear_safety_assignments();

-- Match the ordered, private proof checked by VerificationEvidence at staff review.
-- No object keys or document details are copied into jobs, member responses or alerts.
CREATE FUNCTION verification_document_proof(m media_assets) RETURNS jsonb
LANGUAGE sql STABLE STRICT AS $$
  SELECT jsonb_build_array(m.id, m.owner_user_id, m.bucket_name, m.object_key, m.screened_sha256,
    m.screened_etag, m.review_bucket, m.review_key, m.review_version, m.review_sha256,
    m.review_content_type, m.review_size_bytes)
$$;

CREATE FUNCTION worker_booking_eligible(worker UUID) RETURNS boolean
LANGUAGE sql STABLE STRICT AS $$
  SELECT EXISTS (
    SELECT 1 FROM users u
    JOIN LATERAL (
      SELECT * FROM verification_requests WHERE user_id = u.id
      ORDER BY created_at DESC, id DESC LIMIT 1
    ) v ON true
    WHERE u.id = worker AND u.verified AND u.role IN ('both', 'provider', 'seeker')
      AND v.status = 'approved' AND v.document_type = 'government_id'
      AND v.reviewer_user_id <> worker AND v.reviewed_at IS NOT NULL
      AND cardinality(v.document_media_ids) > 0 AND v.approved_evidence_sha256 IS NOT NULL
      AND (
        SELECT count(DISTINCT m.id) = cardinality(v.document_media_ids)
          AND encode(digest(jsonb_agg(verification_document_proof(m) ORDER BY d.ord)::text, 'sha256'), 'hex')
              = v.approved_evidence_sha256
        FROM unnest(v.document_media_ids) WITH ORDINALITY AS d(id, ord)
        JOIN media_assets m ON m.id = d.id
        WHERE m.owner_user_id = worker AND m.profile_user_id = worker
          AND m.purpose = 'verification_document' AND m.state = 'approved'
          AND m.screened_sha256 = m.checksum_sha256 AND m.screened_etag = m.completion_etag
      )
  )
$$;

CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  type notification_type NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}',
  read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE connection_search_documents (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT,
  location_label TEXT,
  places TEXT[] NOT NULL,
  service_categories TEXT[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION refresh_connection_search_document(target_user_id UUID) RETURNS VOID AS $$
BEGIN
  -- Serialize a username edit with a concurrent edit of the same member's profile.
  PERFORM id FROM users WHERE id = target_user_id FOR NO KEY UPDATE;

  INSERT INTO connection_search_documents (
    user_id, display_name, location_label, places, service_categories
  )
  SELECT u.id, coalesce(nullif(trim(p.first_name), ''), u.username),
         nullif(trim(concat_ws(' ', p.area, p.city)), ''),
         array_remove(ARRAY[people_place(p.area), people_place(p.city)], NULL),
         coalesce(p.service_categories, '{}'::text[])
  FROM users u
  LEFT JOIN profiles p ON p.user_id = u.id
  WHERE u.id = target_user_id AND u.role <> 'pending_email'
  ON CONFLICT (user_id) DO UPDATE SET
    display_name = EXCLUDED.display_name,
    location_label = EXCLUDED.location_label,
    places = EXCLUDED.places,
    service_categories = EXCLUDED.service_categories,
    updated_at = now();
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION refresh_connection_search_for_user_change() RETURNS TRIGGER AS $$
BEGIN
  PERFORM refresh_connection_search_document(COALESCE(NEW.id, OLD.id));
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION refresh_connection_search_for_profile_change() RETURNS TRIGGER AS $$
BEGIN
  PERFORM refresh_connection_search_document(COALESCE(NEW.user_id, OLD.user_id));
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_connection_search_users
  AFTER INSERT OR UPDATE OF username, role ON users
  FOR EACH ROW EXECUTE FUNCTION refresh_connection_search_for_user_change();
CREATE TRIGGER trg_connection_search_profiles
  AFTER INSERT OR UPDATE OF first_name, last_name, city, area, service_categories OR DELETE ON profiles
  FOR EACH ROW EXECUTE FUNCTION refresh_connection_search_for_profile_change();

-- A change in recipients invalidates outstanding reviews in the same transaction.
-- Profile edits compare and rotate this token under the same row lock.
CREATE FUNCTION invalidate_sharing_review() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP <> 'DELETE' THEN
    UPDATE profiles SET edit_token = gen_random_uuid() WHERE user_id = NEW.owner_user_id;
  END IF;
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND OLD.owner_user_id <> NEW.owner_user_id) THEN
    UPDATE profiles SET edit_token = gen_random_uuid() WHERE user_id = OLD.owner_user_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_profile_sharing_review
  AFTER INSERT OR UPDATE OR DELETE ON pii_consent_grants
  FOR EACH ROW EXECUTE FUNCTION invalidate_sharing_review();

CREATE UNIQUE INDEX users_username_unique_idx ON users (LOWER(username));
CREATE INDEX idx_users_verified ON users (verified) WHERE verified = TRUE;
CREATE INDEX idx_policy_acceptances_user_accepted_at_desc ON policy_acceptances (user_id, accepted_at DESC);
CREATE INDEX idx_jobs_search_vector ON jobs USING GIN (search_vector);
-- Pre-launch demo grid. Pilot coordinates come from tests/postgres/seed_search_pilot.py
-- and DiscoverRankingHttpTest. Additional points are illustrative regional anchors
-- for catalogue and fixture cities. Validate the coverage and centres before launch.
-- Every job in an area uses the same point, independent of private job data.
CREATE TABLE public_areas (
  canonical text PRIMARY KEY,
  label text NOT NULL UNIQUE,
  latitude float8 NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude float8 NOT NULL CHECK (longitude BETWEEN -180 AND 180)
);
INSERT INTO public_areas(canonical, label, latitude, longitude)
SELECT lower(label), label, lat, lon FROM (VALUES
  ('Pune', 18.52, 73.86), ('Kochi', 9.93, 76.27), ('Bengaluru', 12.97, 77.59),
  ('Chennai', 13.08, 80.27), ('Thrissur', 10.52, 76.21), ('Kozhikode', 11.25, 75.78),
  ('Kannur', 11.87, 75.37), ('Palakkad', 10.79, 76.65), ('Alappuzha', 9.49, 76.33),
  ('Kollam', 8.89, 76.60), ('Kottayam', 9.59, 76.52), ('Manjeri', 11.12, 76.12),
  ('Kasargod', 12.50, 74.99), ('Wayanad', 11.61, 76.08), ('Delhi', 28.6, 77.2),
  ('Mumbai', 19.1, 72.9), ('Kolkata', 22.6, 88.4), ('Jaipur', 26.9, 75.8),
  ('Aurangabad, Bihar', 24.8, 84.4), ('Chhatrapati Sambhajinagar', 19.9, 75.3),
  ('Hyderabad', 17.4, 78.5), ('Ahmedabad', 23.0, 72.6), ('Guwahati', 26.2, 91.7)
) areas(label, lat, lon);

-- The same catalog resolves member input and public job labels. Qualified entries
-- may share an alias. An ambiguous bare place never acquires a state's identity.
CREATE TABLE discover_aliases (
  kind text NOT NULL CHECK (kind IN ('area','trade')),
  alias text NOT NULL,
  canonical text NOT NULL,
  PRIMARY KEY (kind, alias, canonical)
);
INSERT INTO discover_aliases(kind,alias,canonical)
SELECT 'area', canonical, canonical FROM public_areas;
INSERT INTO discover_aliases(kind,alias,canonical)
SELECT kind, unnest(aliases), canonical FROM (VALUES
  ('area','pune',ARRAY['poona','पुणे','പുണെ']),
  ('area','kochi',ARRAY['cochin','കൊച്ചി']),
  ('area','bengaluru',ARRAY['bangalore','ಬೆಂಗಳೂರು']),
  ('area','mumbai',ARRAY['bombay','मुंबई']),
  ('area','chennai',ARRAY['madras','சென்னை']),
  ('area','kolkata',ARRAY['calcutta','কলকাতা']),
  ('area','aurangabad, bihar',ARRAY['aurangabad']),
  ('area','chhatrapati sambhajinagar',ARRAY['aurangabad','aurangabad, maharashtra']),
  ('trade','plumbing',ARRAY['plumbing','plumber','plambar','प्लंबर','പ്ലംബർ']),
  ('trade','electrical',ARRAY['electrical','electrician','इलेक्ट्रीशियन','ഇലക്ട്രീഷ്യൻ']),
  ('trade','carpentry',ARRAY['carpentry','carpenter','बढ़ई','തച്ചൻ']),
  ('trade','cleaning',ARRAY['cleaning','cleaner','सफाई','ശുചീകരണം'])
) catalog(kind,canonical,aliases);

CREATE FUNCTION discover_normalize(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT lower(btrim(regexp_replace(normalize(value, NFKC), '[[:space:]]+', ' ', 'g')))
$$;

-- Publishing requires a unique, whole-input alias. Search spelling corrections
-- and the private location_text field never decide which area to publish.
CREATE FUNCTION public_area_key(input text) RETURNS text
LANGUAGE sql STABLE STRICT PARALLEL SAFE AS $$
  SELECT min(canonical) FROM discover_aliases
  WHERE kind='area' AND alias=discover_normalize(input) HAVING count(*)=1
$$;

-- Only expand a typo when the best alias is sufficiently similar and has a
-- clear lead over other canonical targets. Never fuzzy-match short prefixes.
CREATE FUNCTION discover_matches(wanted_kind text, input text, fuzzy boolean)
RETURNS text[] LANGUAGE sql STABLE STRICT AS $$
  WITH scores AS (
    SELECT canonical, max(CASE WHEN a.alias = input THEN 1.0
                               ELSE similarity(a.alias, input) END) AS score
    FROM discover_aliases a WHERE (wanted_kind = 'any' OR a.kind = wanted_kind)
      AND (a.alias = input OR (fuzzy AND length(input) >= 5 AND similarity(a.alias, input) >= 0.5))
    GROUP BY canonical
  )
  SELECT array_agg(canonical ORDER BY canonical) FROM scores
  WHERE score >= (SELECT CASE WHEN max(score) = 1 THEN 1 ELSE max(score) - 0.08 END FROM scores)
$$;

CREATE FUNCTION discover_query_term(wanted_kind text, input text, fuzzy boolean DEFAULT true) RETURNS text
LANGUAGE plpgsql STABLE STRICT AS $$
DECLARE
  term text := discover_normalize(input);
  matches text[] := discover_matches(wanted_kind, term, fuzzy);
BEGIN
  IF cardinality(matches) > 1 THEN
    RAISE EXCEPTION 'Ambiguous search term' USING ERRCODE = 'IH001', DETAIL = array_to_string(matches, ' / ');
  END IF;
  RETURN coalesce(matches[1], term);
END $$;

CREATE FUNCTION discover_keywords(input text, fuzzy boolean DEFAULT true) RETURNS text[] LANGUAGE sql STABLE STRICT AS $$
  WITH phrase AS (SELECT discover_normalize(input) supplied, discover_query_term('any',input,fuzzy) resolved)
  SELECT tsvector_to_array(to_tsvector('simple', CASE
    WHEN resolved <> supplied OR EXISTS (SELECT 1 FROM discover_aliases WHERE alias=supplied)
      THEN resolved
    ELSE (SELECT string_agg(discover_query_term('any',word,fuzzy),' ')
          FROM regexp_split_to_table(supplied,'[[:space:]]+') word)
    END)) FROM phrase
$$;

ALTER TABLE jobs ADD COLUMN discover_trade text, ADD COLUMN discover_area text,
  ADD COLUMN discover_words text[] NOT NULL DEFAULT '{}';
CREATE FUNCTION set_discover_fields() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  trade text[] := discover_matches('trade', discover_normalize(NEW.category), false);
BEGIN
  NEW.discover_trade := CASE WHEN cardinality(trade)=1 THEN trade[1] ELSE discover_normalize(NEW.category) END;
  SELECT canonical, label INTO NEW.discover_area, NEW.location_label
  FROM public_areas WHERE canonical=public_area_key(NEW.location_label);
  -- A title can name a trade even when its category is different. Keep the literal
  -- public words alongside their unambiguous catalog forms for cross-script lookup.
  WITH document AS (
    SELECT discover_normalize(concat_ws(' ', NEW.title, NEW.category, NEW.location_label,
                                        NEW.discover_trade, NEW.discover_area)) AS body
  ), words AS (
    SELECT DISTINCT word FROM document, regexp_split_to_table(body,'[[:space:]]+') word
    UNION SELECT unnest(tsvector_to_array(to_tsvector('simple',body))) FROM document
  ), variants AS (
    SELECT a.alias,min(a.canonical) AS canonical FROM words JOIN discover_aliases a ON a.alias=words.word
    GROUP BY a.alias HAVING count(DISTINCT a.canonical)=1
  )
  SELECT tsvector_to_array(to_tsvector('simple',concat_ws(' ',body,(SELECT string_agg(canonical,' ') FROM variants))))
    INTO NEW.discover_words FROM document;
  RETURN NEW;
END $$;
CREATE TRIGGER jobs_discover_fields BEFORE INSERT OR UPDATE OF title, category, location_label ON jobs
FOR EACH ROW EXECUTE FUNCTION set_discover_fields();

-- A national term head can seek directly to a page without sorting every hit
-- for a common word. Only open jobs have postings. No private address/description.
CREATE TABLE job_discover_postings (
  kind text NOT NULL CHECK (kind IN ('word','poster')), term text NOT NULL, created_at timestamptz NOT NULL,
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  PRIMARY KEY (kind, term, created_at, job_id)
);
CREATE INDEX idx_discover_postings_job ON job_discover_postings(job_id);
CREATE FUNCTION refresh_discover_terms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF (OLD.status,OLD.discover_words,OLD.created_at,OLD.seeker_user_id) IS NOT DISTINCT FROM
       (NEW.status,NEW.discover_words,NEW.created_at,NEW.seeker_user_id) THEN RETURN NULL; END IF;
    DELETE FROM job_discover_postings WHERE job_id=NEW.id;
  END IF;
  IF NEW.status='posted' THEN
    INSERT INTO job_discover_postings SELECT 'word', word, NEW.created_at, NEW.id FROM unnest(NEW.discover_words) word;
    INSERT INTO job_discover_postings VALUES ('poster', NEW.seeker_user_id::text, NEW.created_at, NEW.id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER jobs_discover_postings AFTER INSERT OR UPDATE OF title, category, location_label, status, created_at, seeker_user_id ON jobs
FOR EACH ROW EXECUTE FUNCTION refresh_discover_terms();

CREATE INDEX idx_jobs_open_newest ON jobs (created_at DESC, id DESC) WHERE status = 'posted';
CREATE INDEX idx_jobs_open_area_newest ON jobs (discover_area, created_at DESC, id DESC)
  WHERE status = 'posted' AND discover_area IS NOT NULL;
CREATE INDEX idx_jobs_open_trade_newest ON jobs (discover_trade, created_at DESC, id DESC)
  WHERE status = 'posted';
CREATE INDEX idx_jobs_open_area_trade_newest ON jobs
  (discover_area, discover_trade, created_at DESC, id DESC)
  WHERE status = 'posted' AND discover_area IS NOT NULL;
CREATE INDEX idx_discover_neighbors_a ON connections(user_a_id, decided_at DESC, user_b_id) WHERE status='accepted';
CREATE INDEX idx_discover_neighbors_b ON connections(user_b_id, decided_at DESC, user_a_id) WHERE status='accepted';
CREATE INDEX idx_jobs_poster_newest ON jobs (seeker_user_id, created_at DESC, id DESC);
CREATE INDEX idx_applications_provider_newest ON job_applications (provider_user_id, created_at DESC, id DESC);

CREATE INDEX idx_jobs_assigned_provider_created_at_desc ON jobs (assigned_provider_user_id, created_at DESC, id DESC)
  WHERE assigned_provider_user_id IS NOT NULL;
CREATE INDEX idx_jobs_status_updated_at_desc ON jobs (status, updated_at DESC);
CREATE INDEX idx_jobs_visibility_status_created_at_desc ON jobs (visibility, status, created_at DESC, id DESC);
CREATE INDEX idx_jobs_title_trgm ON jobs USING GIN (lower(title) gin_trgm_ops);
CREATE INDEX idx_jobs_description_trgm ON jobs USING GIN (lower(description) gin_trgm_ops);
CREATE INDEX idx_jobs_category_trgm ON jobs USING GIN (lower(category) gin_trgm_ops);
CREATE INDEX idx_jobs_location_label_trgm ON jobs USING GIN (lower(location_label) gin_trgm_ops);
CREATE INDEX idx_job_applications_job_newest ON job_applications (job_id, created_at DESC, id DESC);
CREATE INDEX idx_job_applications_job_intake ON job_applications (job_id, intake_order DESC);
CREATE INDEX idx_job_applications_job_status_created_at_desc ON job_applications (job_id, status, created_at DESC, id DESC);
CREATE INDEX idx_connections_users ON connections (user_a_id, user_b_id);
CREATE INDEX idx_connections_user_a_requested_at_desc ON connections (user_a_id, requested_at DESC, id DESC);
CREATE INDEX idx_connections_user_b_requested_at_desc ON connections (user_b_id, requested_at DESC, id DESC);
CREATE INDEX idx_pii_access_requests_pending_connection ON pii_access_requests (connection_id) WHERE status = 'pending';
CREATE INDEX idx_pii_access_requests_owner ON pii_access_requests (owner_user_id, status);
CREATE INDEX idx_pii_access_requests_requester_created_at_desc ON pii_access_requests (requester_user_id, created_at DESC, id DESC);
CREATE INDEX idx_pii_access_requests_owner_created_at_desc ON pii_access_requests (owner_user_id, created_at DESC, id DESC);
CREATE INDEX idx_pii_access_requests_requested_fields_gin ON pii_access_requests USING GIN (requested_fields);
CREATE INDEX idx_pii_consent_grants_owner_grantee ON pii_consent_grants (owner_user_id, grantee_user_id, status);
CREATE INDEX idx_pii_consent_grants_access_request_id ON pii_consent_grants (access_request_id);
CREATE INDEX idx_pii_consent_grants_owner_granted_at_desc ON pii_consent_grants (owner_user_id, granted_at DESC, id DESC);
CREATE INDEX idx_pii_owner_review ON pii_consent_grants (owner_user_id, id) WHERE status = 'active';
CREATE INDEX idx_pii_consent_grants_grantee_granted_at_desc ON pii_consent_grants (grantee_user_id, granted_at DESC, id DESC);
CREATE INDEX idx_pii_consent_grants_active_owner_grantee_granted_at_desc
  ON pii_consent_grants (owner_user_id, grantee_user_id, granted_at DESC)
  WHERE status = 'active';
CREATE UNIQUE INDEX idx_pii_consent_grants_one_active_per_connection
  ON pii_consent_grants (owner_user_id, grantee_user_id, connection_id)
  WHERE status = 'active';
CREATE INDEX idx_pii_consent_grants_granted_fields_gin ON pii_consent_grants USING GIN (granted_fields);
CREATE INDEX idx_media_assets_owner_state ON media_assets (owner_user_id, state);
CREATE INDEX idx_media_assets_owner_created_at_desc ON media_assets (owner_user_id, created_at DESC, id DESC);
CREATE INDEX idx_media_assets_approved_owner_created_at_desc
  ON media_assets (owner_user_id, created_at DESC, id DESC) WHERE state = 'approved';
CREATE INDEX idx_media_assets_purpose_profile_state_created
  ON media_assets (purpose, profile_user_id, state, created_at DESC, id DESC);
CREATE INDEX idx_media_assets_purpose_job_state_created
  ON media_assets (purpose, job_id, state, created_at DESC, id DESC);
CREATE INDEX idx_moderation_jobs_media_stage ON moderation_jobs (media_asset_id, stage, status);
CREATE INDEX idx_moderation_jobs_pending_queue
  ON moderation_jobs (stage, created_at ASC, id) WHERE status = 'pending';
CREATE INDEX idx_audit_events_actor_created_at ON audit_events (actor_user_id, created_at DESC, id DESC);
CREATE INDEX idx_audit_events_target_created_at ON audit_events (target_user_id, created_at DESC, id DESC);
CREATE INDEX idx_audit_events_event_type_created_at ON audit_events (event_type, created_at DESC);
CREATE INDEX idx_outbox_due ON internal_event_outbox (available_at, delivery_order) WHERE status='pending';
CREATE INDEX idx_outbox_aggregate ON internal_event_outbox (aggregate_key,delivery_order) WHERE status <> 'published';
CREATE INDEX idx_outbox_age ON internal_event_outbox (created_at) WHERE status='pending';
CREATE INDEX idx_outbox_retention ON internal_event_outbox (published_at) WHERE status='published';
CREATE INDEX idx_internal_event_outbox_event_name_created_at ON internal_event_outbox (event_name, created_at DESC);
CREATE INDEX idx_verification_requests_user_id ON verification_requests (user_id, created_at DESC, id DESC);
CREATE INDEX idx_verification_requests_status ON verification_requests (status);
CREATE INDEX idx_verification_requests_created_at ON verification_requests (created_at DESC, id DESC);
CREATE INDEX idx_verification_requests_status_created_at_desc
  ON verification_requests (status, created_at DESC, id DESC);
CREATE UNIQUE INDEX idx_verification_requests_one_active_per_user
  ON verification_requests (user_id) WHERE status IN ('pending', 'under_review');
CREATE INDEX idx_notifications_user_id_created ON notifications (user_id, created_at DESC, id DESC);
CREATE INDEX idx_notifications_user_unread ON notifications (user_id) WHERE read = FALSE;
CREATE INDEX idx_notifications_user_unread_created_at_desc
  ON notifications (user_id, created_at DESC, id DESC) WHERE read = FALSE;
CREATE TABLE account_deletions (
  subject_hash TEXT PRIMARY KEY,
  user_id UUID,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  available_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  identity_erased BOOLEAN NOT NULL DEFAULT FALSE,
  cursor_bucket TEXT,
  cursor_key TEXT,
  first_pass_finished BOOLEAN NOT NULL DEFAULT FALSE,
  lease_token UUID,
  lease_until TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);

CREATE INDEX account_deletions_queue_idx ON account_deletions (available_at)
  WHERE completed_at IS NULL;

CREATE TABLE account_deletion_targets (
  subject_hash TEXT NOT NULL REFERENCES account_deletions(subject_hash) ON DELETE CASCADE,
  bucket TEXT NOT NULL,
  object_key TEXT NOT NULL,
  PRIMARY KEY (subject_hash, bucket, object_key)
);

-- Empty buckets identify search projections. Page storage first even for large job histories.
CREATE INDEX account_deletion_sweep_idx ON account_deletion_targets
  (subject_hash, (bucket = ''), bucket, object_key);

-- The poster and assigned provider are handled by the calling query.
CREATE FUNCTION job_audience_allows(poster uuid, viewer uuid, audience job_visibility)
RETURNS boolean LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM connections c WHERE c.status = 'blocked'
      AND ((c.user_a_id = poster AND c.user_b_id = viewer)
        OR (c.user_a_id = viewer AND c.user_b_id = poster))
  ) AND (audience = 'public' OR EXISTS (
    SELECT 1 FROM connections c WHERE c.status = 'accepted'
      AND ((c.user_a_id = poster AND c.user_b_id = viewer)
        OR (c.user_a_id = viewer AND c.user_b_id = poster))
  ))
$$;

-- Directory sources contain only the member's public profile fields.
CREATE FUNCTION people_place(input text) RETURNS text LANGUAGE sql STABLE STRICT AS $$
  SELECT CASE WHEN cardinality(keys) = 1 THEN keys[1] ELSE nullif(discover_normalize(input),'') END
  FROM (SELECT discover_matches('area', discover_normalize(input), false) keys) m
$$;

CREATE TABLE people_name_postings (
  source text NOT NULL, place text NOT NULL, term text COLLATE "C" NOT NULL,
  user_id uuid NOT NULL REFERENCES connection_search_documents(user_id) ON DELETE CASCADE,
  PRIMARY KEY (source, place, term, user_id)
);
CREATE INDEX people_name_member ON people_name_postings(user_id);

CREATE TABLE people_worker_postings (
  source text NOT NULL, term text NOT NULL, place text NOT NULL,
  user_id uuid NOT NULL REFERENCES connection_search_documents(user_id) ON DELETE CASCADE,
  PRIMARY KEY (source, term, place, user_id)
);
CREATE INDEX people_postings_member ON people_worker_postings(user_id);
CREATE FUNCTION refresh_people_postings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM people_name_postings WHERE user_id=NEW.user_id;
  INSERT INTO people_name_postings
  SELECT DISTINCT entry.source,place,entry.term,NEW.user_id
  FROM (SELECT discover_normalize(NEW.display_name) name) normalized
  CROSS JOIN LATERAL (
    SELECT 'full' source,name term UNION ALL
    SELECT 'token',word FROM unnest(string_to_array(name,' ')) word WHERE word<>name UNION ALL
    SELECT 'gram',gram FROM unnest(show_trgm(name)) gram
  ) entry CROSS JOIN unnest(NEW.places || ARRAY['']) place
  WHERE entry.term<>'';
  DELETE FROM people_worker_postings WHERE user_id = NEW.user_id;
  INSERT INTO people_worker_postings
  SELECT DISTINCT entry.source, entry.term, place, NEW.user_id
  FROM unnest(NEW.service_categories) service
  CROSS JOIN LATERAL (SELECT discover_normalize(service) raw) s
  CROSS JOIN LATERAL (
    SELECT 'exact' source, s.raw term UNION ALL
    SELECT 'related',a.alias FROM discover_aliases a
      WHERE a.kind='trade' AND a.canonical=ANY(discover_matches('trade',s.raw,false))
        AND NOT EXISTS (SELECT FROM unnest(NEW.service_categories) offered WHERE discover_normalize(offered)=a.alias)
    UNION ALL
    SELECT 'area',''
  ) entry
  CROSS JOIN unnest(NEW.places || ARRAY['']) place
  WHERE s.raw <> '';
  RETURN NULL;
END $$;
CREATE TRIGGER people_service_postings AFTER INSERT OR UPDATE OF display_name, places, service_categories
  ON connection_search_documents FOR EACH ROW EXECUTE FUNCTION refresh_people_postings();

CREATE VIEW people_public_members AS
  SELECT d.*, u.username FROM connection_search_documents d JOIN users u ON u.id=d.user_id
  WHERE u.role IN ('both','seeker','provider') AND NOT EXISTS
    (SELECT FROM account_deletions a WHERE a.subject_hash=encode(digest(u.id::text,'sha256'),'hex'));

CREATE FUNCTION people_visible(actor uuid) RETURNS TABLE (
  user_id uuid, username text, display_name text, location_label text, places text[], service_categories text[],
  action text, invitation uuid, last_decline timestamptz
) LANGUAGE sql STABLE AS $$
  SELECT d.user_id,d.username,d.display_name,d.location_label,d.places,d.service_categories,
    CASE WHEN c.status='accepted' THEN 'connected' WHEN c.status='pending' AND c.requested_by_user_id=actor
      THEN 'requested' WHEN c.status='pending' THEN 'respond' ELSE 'connect' END,
    CASE WHEN c.status='pending' AND c.requested_by_user_id<>actor THEN c.invitation_id END,
    CASE WHEN c.status='declined' THEN coalesce(c.decided_at,c.requested_at) END
  FROM people_public_members d LEFT JOIN connections c
    ON c.user_a_id=least(actor,d.user_id) AND c.user_b_id=greatest(actor,d.user_id)
  WHERE d.user_id<>actor AND c.status IS DISTINCT FROM 'blocked'::connection_status
$$;

CREATE FUNCTION people_lookup(actor uuid, term text, place text)
RETURNS TABLE (candidate uuid, priority int, tie uuid) LANGUAGE sql STABLE AS $$
  WITH prefix_hits AS MATERIALIZED (
    SELECT hit.user_id FROM (VALUES ('full'),('token')) kinds(kind)
    CROSS JOIN LATERAL (
      SELECT p.user_id FROM people_name_postings p WHERE (p.source,p.place)=(kind,$3)
        AND p.term>=$2 AND p.term<$2||chr(1114111)
      ORDER BY p.term,p.user_id LIMIT 240
    ) hit
  ), spelling_hits AS MATERIALIZED (
    SELECT hit.user_id FROM (
      SELECT gram FROM unnest(show_trgm(term)) gram WHERE length(term)>=4 ORDER BY gram LIMIT 6
    ) grams CROSS JOIN LATERAL (
      SELECT p.user_id FROM people_name_postings p WHERE (p.source,p.place,p.term)=('gram',$3,gram)
      ORDER BY p.user_id LIMIT 60
    ) hit
  ), candidates AS MATERIALIZED (
    SELECT id, min(tier) tier FROM (
      SELECT u.id,0 tier FROM users u WHERE lower(u.username)=term UNION ALL
      SELECT h.user_id,2 FROM prefix_hits h UNION ALL SELECT h.user_id,3 FROM spelling_hits h
    ) pool GROUP BY id
  ), graded AS MATERIALIZED (
    SELECT c.id, CASE WHEN c.tier=2 AND discover_normalize(v.display_name)=term THEN 1 ELSE c.tier END tier,
      CASE WHEN c.tier=3 THEN similarity(discover_normalize(v.display_name),term) ELSE 1 END fit
    FROM candidates c CROSS JOIN LATERAL (SELECT display_name FROM people_visible(actor) v WHERE v.user_id=c.id LIMIT 1) v
    WHERE term<>''
  ), bounded AS (
    SELECT id,tier FROM graded WHERE tier=0 UNION ALL
    (SELECT id,tier FROM graded WHERE tier IN (1,2) ORDER BY tier,id LIMIT 120) UNION ALL
    (SELECT id,tier FROM graded WHERE tier=3 AND fit>=0.5 ORDER BY fit DESC,id LIMIT 60)
  )
  SELECT id,tier,md5(id::text)::uuid FROM bounded
$$;

-- Probe a bounded range on either side of a daily pivot, then recheck the viewer's relationship.
CREATE FUNCTION people_worker_source(actor uuid, kind text, keyword text, locality text, pivot uuid, cap int)
RETURNS SETOF uuid LANGUAGE sql STABLE AS $$
  WITH ring AS MATERIALIZED (
    (SELECT user_id,0 part FROM people_worker_postings WHERE (source,term,place)=(kind,keyword,locality)
      AND user_id>=pivot ORDER BY user_id LIMIT cap*4)
    UNION ALL
    (SELECT user_id,1 part FROM people_worker_postings WHERE (source,term,place)=(kind,keyword,locality)
      AND user_id<pivot ORDER BY user_id LIMIT cap*4)
  )
  SELECT ring.user_id FROM ring CROSS JOIN LATERAL (
    SELECT action,last_decline FROM people_visible(actor) v WHERE v.user_id=ring.user_id LIMIT 1
  ) v WHERE v.action='connect' AND (v.last_decline IS NULL OR v.last_decline<=now()-interval '30 days')
  ORDER BY part,ring.user_id LIMIT cap
$$;

CREATE FUNCTION people_workers(actor uuid, raw text, place text, wider text, day_key text)
RETURNS TABLE (candidate uuid, priority int, tie uuid) LANGUAGE sql STABLE AS $$
  WITH places AS (SELECT place loc, 2 fit UNION ALL SELECT wider,1 WHERE wider<>'' AND wider<>place),
  sources AS (
    SELECT 'exact' kind,raw term,2 fit,120 cap WHERE raw<>'' UNION ALL
    SELECT 'related',raw,1,60 WHERE raw<>'' UNION ALL
    SELECT 'area','',0,120 WHERE raw='' AND place<>''
  ), hits AS (
    SELECT s.kind,s.cap,p.fit locality,id,
      -(65*s.fit + CASE WHEN place='' THEN 0 ELSE 35*p.fit END) score,
      md5(actor::text||day_key||id::text)::uuid t
    FROM sources s CROSS JOIN places p
    CROSS JOIN LATERAL people_worker_source(actor,s.kind,s.term,p.loc,md5(actor::text||day_key)::uuid,s.cap) id
  ), capped AS (
    SELECT *,row_number() OVER(PARTITION BY kind ORDER BY score,t) n FROM
      (SELECT DISTINCT ON(kind,id) * FROM hits ORDER BY kind,id,score) unique_hits
  )
  SELECT id,min(score),t FROM capped WHERE n<=cap GROUP BY id,t
$$;

CREATE INDEX people_relationship_a_page ON connections(user_a_id,status,requested_at DESC,id DESC);
CREATE INDEX people_relationship_b_page ON connections(user_b_id,status,requested_at DESC,id DESC);
CREATE INDEX people_sent_page ON connections(requested_by_user_id,requested_at DESC,id DESC) WHERE status='pending';
CREATE INDEX people_incoming_page ON connections(
  (CASE WHEN requested_by_user_id=user_a_id THEN user_b_id ELSE user_a_id END),requested_at DESC,id DESC
) WHERE status='pending';

CREATE INDEX idx_moderation_human_queue ON moderation_jobs (created_at DESC, id DESC)
  WHERE stage = 'human_review';
CREATE INDEX idx_moderation_human_status_queue ON moderation_jobs (status, created_at DESC, id DESC)
  WHERE stage = 'human_review';
CREATE INDEX idx_moderation_scanner_errors ON moderation_jobs (created_at DESC, id DESC)
  WHERE status = 'error' AND reason_code = 'scanner_unavailable';

-- Discover and general search share a spherical Earth model and an inclusive radius.
-- STRICT excludes unknown positions even though PostgreSQL's least() ignores nulls.
CREATE FUNCTION job_distance_km(job_lat float8, job_lon float8, center_lat float8, center_lon float8)
RETURNS float8 LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT 2 * 6371.0 * asin(sqrt(least(1.0,
    power(sin(radians(job_lat - center_lat) / 2), 2)
    + cos(radians(center_lat)) * cos(radians(job_lat))
      * power(sin(radians(job_lon - center_lon) / 2), 2))))
$$;

-- One micrometre covers floating-point roundoff at the boundary, including the latitude prefilter.
CREATE FUNCTION job_radius_limit_km(radius_km float8)
RETURNS float8 LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT radius_km + 1e-9
$$;

-- The first event to end sharing determines the member and staff history label.
CREATE FUNCTION effective_grant_status(g pii_consent_grants) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN g.expires_at <= current_timestamp
                   AND (g.revoked_at IS NULL OR g.expires_at <= g.revoked_at)
              THEN 'expired' ELSE g.status::text END
$$;
