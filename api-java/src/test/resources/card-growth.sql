-- Synthetic Pune cohort for browser, query plan and HTTP checks. The browser uses an empty cohort prefix.
BEGIN;
CREATE TEMP TABLE cohort ON COMMIT DROP AS
SELECT n, lpad(n::text,4,'0') serial, md5(:'cohort'||'worker-'||n)::uuid worker,
       CASE WHEN n <= 36 THEN 'Pune' ELSE 'Mumbai' END city,
       CASE WHEN n=1 THEN 'Plumbing' WHEN n<=11 THEN 'Painting' WHEN n<=36 THEN 'Electrical'
            ELSE (ARRAY['Plumbing','Painting','Electrical'])[1+n%3] END trade
FROM generate_series(:start_at, :total) n;
INSERT INTO users(id, role, username)
SELECT worker, 'both', 'cardworker'||:'cohort'||serial FROM cohort;
INSERT INTO profiles(user_id, first_name, city, service_categories)
SELECT worker, 'Worker '||serial, city, ARRAY[trade] FROM cohort;
INSERT INTO jobs(id, seeker_user_id, category, title, description, location_text, location_label, created_at)
SELECT md5(:'cohort'||'job-'||n)::uuid, worker, trade, 'Repair '||serial, 'Repair in the kitchen',
       'Private fixture address', city, timestamptz '2026-01-01T00:00:00Z' + n*interval '1 second'
FROM cohort;
COMMIT;
ANALYZE jobs;
ANALYZE job_discover_postings;
ANALYZE people_worker_postings;
ANALYZE connection_search_documents;
ANALYZE users;
ANALYZE profiles;
ANALYZE connections;
ANALYZE account_deletions;
