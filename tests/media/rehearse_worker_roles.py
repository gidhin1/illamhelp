"""Run after make k8s-up in the disposable kind cluster named illamhelp-p15-fixture."""
import hashlib
import os
import subprocess
import time
import uuid


def kubectl(*args, data=None):
    return subprocess.check_output(
        ["kubectl", "--context", "kind-illamhelp-p15-fixture", "-n", "illamhelp", *args],
        text=True, input=data, timeout=150).strip()


def sql(statement):
    return kubectl("exec", "-i", "illamhelp-postgres-0", "--", "psql", "-XqAt",
                   "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "illamhelp", data=statement)


def until(check, seconds=90):
    deadline = time.monotonic() + seconds
    while not check():
        if time.monotonic() >= deadline:
            raise RuntimeError("Worker state did not converge before the deadline")
        time.sleep(1)


def run():
    if not os.environ.get("KUBECONFIG"):
        raise ValueError("Supply the disposable cluster's kubeconfig")
    name = "deployment/illamhelp-app-scanner"
    owner, media = uuid.uuid4(), uuid.uuid4()
    tombstone = hashlib.sha256(uuid.uuid4().bytes).hexdigest()
    assert kubectl("get", name, "-o", "jsonpath={.spec.replicas}") == "1"
    kubectl("scale", name, "--replicas=0")
    try:
        until(lambda: kubectl("get", "pod", "-l", "app.kubernetes.io/component=scanner", "-o", "name") == "")
        sql(f"""
            BEGIN;
            INSERT INTO users(id,username,role) VALUES ('{owner}','fixture_{owner.hex}','both');
            INSERT INTO media_assets(id, owner_user_id, profile_user_id, purpose, kind, state,
                content_type, file_size_bytes, checksum_sha256, bucket_name, object_key)
              VALUES ('{media}','{owner}','{owner}','profile','video','scanning',
                'video/mp4',4,repeat('a',64),'illamhelp-quarantine','{media}');
            INSERT INTO moderation_jobs(media_asset_id,stage) VALUES ('{media}','technical_validation');
            INSERT INTO account_deletions(subject_hash,user_id,identity_erased,first_pass_finished)
              VALUES ('{tombstone}','{uuid.uuid4()}',true,true);
            INSERT INTO account_deletion_targets(subject_hash,bucket,object_key)
              VALUES ('{tombstone}','illamhelp-quarantine','fixture/{media}');
            COMMIT;
        """)
        until(lambda: sql(f"SELECT completed_at IS NOT NULL FROM account_deletions WHERE subject_hash='{tombstone}'") == "t")
        time.sleep(6)
        assert sql(f"SELECT status FROM moderation_jobs WHERE media_asset_id='{media}'") == "pending"
        assert kubectl("get", "deployment/illamhelp-app-api", "-o", "jsonpath={.status.readyReplicas}") == "1"
        kubectl("scale", name, "--replicas=1")
        kubectl("rollout", "status", name, "--timeout=120s")
        until(lambda: sql(f"SELECT status FROM moderation_jobs WHERE media_asset_id='{media}' AND stage='technical_validation'") == "approved")
        print("Cleanup completed with the scanner stopped. The API remained ready, "
              "the media job stayed pending, and only the restarted scanner advanced it.")
    finally:
        kubectl("scale", name, "--replicas=1")
        sql(f"""DELETE FROM account_deletions WHERE subject_hash='{tombstone}';
                DELETE FROM notifications WHERE user_id='{owner}';
                DELETE FROM users WHERE id='{owner}';""")


if __name__ == "__main__":
    run()
