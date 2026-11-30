-- Run once against an empty benchmark cluster. Registered member sessions live in the generator pod.
BEGIN;
CREATE TEMP TABLE workload(n int, action text, actor uuid, target uuid, peer uuid);
-- The runner inserts the planned write targets here.
-- WRITE_FIXTURES

INSERT INTO users(id,username,role)
SELECT md5('load-worker-'||i)::uuid,'load_worker_'||i,'both' FROM generate_series(1,200) i;
INSERT INTO profiles(user_id,first_name,city,service_categories)
SELECT id,'Fixture worker',CASE WHEN (substring(username FROM '[0-9]+$')::int % 100) < :hot THEN 'Pune' ELSE 'Kochi' END,
       ARRAY['plumbing'] FROM users WHERE username LIKE 'load\_worker\_%';

WITH distribution AS (
  SELECT n,row_number() OVER (ORDER BY md5(:'seed'||'market'||n)) AS place_order
  FROM generate_series(1,:inventory) n
), markets AS (
  SELECT n, CASE WHEN place_order <= :inventory * :hot / 100 THEN 'Pune' ELSE 'Kochi' END area
  FROM distribution
), ranked AS (
  SELECT *, row_number() OVER (PARTITION BY area ORDER BY md5(:'seed'||'active'||n)) AS active_order,
         count(*) OVER (PARTITION BY area) AS market_size FROM markets
)
INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text,location_label,status,created_at)
SELECT md5('load-inventory-'||n)::uuid, md5('load-worker-'||(1+n%200))::uuid, 'Repair sink '||n,
       'plumbing','Fixture repair',area,area,
       (CASE WHEN active_order <= market_size*:active/100 THEN 'posted' ELSE 'closed' END)::job_status,
       now() - n * interval '1 minute' FROM ranked;

INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text)
SELECT target, CASE WHEN action='booking' THEN actor ELSE peer END,'Scheduled fixture','fixture','Fixture','Fixture'
FROM workload WHERE action IN ('apply','booking');
INSERT INTO connections(id,user_a_id,user_b_id,requested_by_user_id,status,decided_at)
SELECT md5('load-edge-'||n)::uuid,least(actor,peer),greatest(actor,peer),peer,'accepted',now()
FROM workload WHERE action='contact';
INSERT INTO pii_access_requests(id,requester_user_id,owner_user_id,connection_id,requested_fields,purpose)
SELECT target,peer,actor,md5('load-edge-'||n)::uuid,ARRAY['email'],'Arrange fixture booking'
FROM workload WHERE action='contact';

INSERT INTO jobs(id,seeker_user_id,title,category,description,location_text)
VALUES (:'media_job',md5('load-worker-1')::uuid,'Video fixture','fixture','Fixture','Fixture');
INSERT INTO media_assets(owner_user_id,job_id,purpose,kind,state,content_type,file_size_bytes,checksum_sha256,bucket_name,object_key)
VALUES (md5('load-worker-1')::uuid,:'media_job','job','video','approved','video/mp4',:video_bytes,:'video_hash',
        'illamhelp-quarantine','capacity/job.mp4');
COMMIT;
ANALYZE jobs;
ANALYZE people_worker_postings;
ANALYZE job_discover_postings;
