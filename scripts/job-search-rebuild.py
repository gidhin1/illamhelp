"""Operate the active job search alias using the deployed API's existing outbox."""
import argparse
import base64
from http.client import HTTPConnection, HTTPSConnection
import json
import os
import re
import subprocess
import sys
import time
from urllib.parse import urlsplit
from uuid import UUID


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["attach", "replay", "switch"])
    parser.add_argument("target", help="Physical index under the configured search alias prefix")
    parser.add_argument("psql", nargs=argparse.REMAINDER, help="psql command and connection arguments")
    args = parser.parse_args()
    alias = os.environ.get("OPENSEARCH_INDEX_JOBS", "jobs")
    target = args.target
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", alias) or not re.fullmatch(re.escape(alias) + r"-[a-z0-9_-]+", target):
        parser.error("Use a physical index under the configured job alias.")
    targets = alias + "-targets"
    if target == targets:
        parser.error("The write-target alias cannot be a physical index.")
    endpoint = urlsplit(os.environ.get("OPENSEARCH_URL", "http://localhost:9200"))
    if (endpoint.scheme not in {"http", "https"} or not endpoint.hostname
            or endpoint.username is not None or endpoint.query or endpoint.fragment):
        parser.error("OPENSEARCH_URL must be an HTTP(S) endpoint with optional path prefix.")
    connection_type = HTTPSConnection if endpoint.scheme == "https" else HTTPConnection

    def request(method, path, data=None):
        headers = {"Content-Type": "application/json"}
        user = os.environ.get("OPENSEARCH_USERNAME")
        if user:
            credentials = (user + ":" + os.environ["OPENSEARCH_PASSWORD"]).encode()
            headers["Authorization"] = "Basic " + base64.b64encode(credentials).decode()
        body = None if data is None else json.dumps(data).encode()
        connection = connection_type(endpoint.hostname, endpoint.port, timeout=15)
        try:
            connection.request(method, endpoint.path.rstrip("/") + "/" + path, body, headers)
            with connection.getresponse() as response:
                if not 200 <= response.status < 300:
                    sys.exit(f"OpenSearch returned HTTP {response.status} for {method} {path}.")
                return json.load(response)
        finally:
            connection.close()

    def sql(statement):
        result = subprocess.run([*(args.psql or ["psql"]), "-XAt", "-v", "ON_ERROR_STOP=1"],
                                input=statement, text=True, check=True, stdout=subprocess.PIPE)
        return result.stdout.strip().splitlines()

    active, = request("GET", "_alias/" + alias)
    registered = request("GET", "_alias/" + targets)
    if args.action == "attach":
        if target not in registered:
            # Creating the fresh empty index and joining the live fan-out are atomic.
            mappings = request("GET", active + "/_mapping")[active]["mappings"]
            request("PUT", target, {"mappings": mappings, "aliases": {targets: {}},
                                    "settings": {"number_of_shards": 1, "number_of_replicas": 0}})
        return
    if target not in registered:
        parser.error("Attach the candidate before replay or cutover.")

    last = None
    total = 0
    while True:
        floor = "" if last is None else f"WHERE h.job_id > '{last}'::uuid"
        rows = sql(f"""SELECT jsonb_build_array(h.job_id,h.revision,h.document)
                       FROM job_search_projection h {floor} ORDER BY h.job_id LIMIT 256;""")
        if not rows:
            break
        expected = {}
        for row in rows:
            job, revision, document = json.loads(row)
            expected[str(UUID(job))] = (revision, document)
        last = next(reversed(expected))
        if args.action == "replay":
            # Apply backpressure to the snapshot producer using a bounded index scan.
            while int(sql("SELECT count(*) FROM (SELECT 1 FROM internal_event_outbox "
                          "WHERE status='pending' LIMIT 2048) backlog;")[0]) >= 2048:
                time.sleep(1)
            ids = ",".join(f"'{job}'::uuid" for job in expected)
            sql(f"SELECT enqueue_job_search(id) FROM unnest(ARRAY[{ids}]) id;")
        else:
            docs = request("POST", target + "/_mget", {"ids": list(expected)})["docs"]
            verified = set()
            for doc in docs:
                revision, document = expected[doc["_id"]]
                if (doc.get("found") and doc["_version"] >= revision and
                    (doc["_version"] > revision or doc["_source"] == document)):
                    verified.add(doc["_id"])
            if verified != expected.keys():
                sys.exit("Candidate is behind the authority. Drain or repair deliveries, then retry.")
        total += len(rows)
    if args.action == "switch":
        # The authority walk detects missing or stale documents. Check the reverse
        # direction too: an orphan in an old target must block rollback.
        request("POST", target + "/_refresh")
        page = request("POST", target + "/_search?scroll=1m",
                       {"size": 256, "sort": ["_doc"], "_source": False})
        scroll = page["_scroll_id"]
        try:
            while page["hits"]["hits"]:
                ids = {str(UUID(hit["_id"])) for hit in page["hits"]["hits"]}
                values = ",".join(f"'{job}'::uuid" for job in ids)
                known = sql(f"SELECT job_id FROM job_search_heads WHERE job_id IN ({values});")
                if ids != set(known):
                    sys.exit("Candidate contains an unknown job. Build a fresh candidate before switching.")
                page = request("POST", "_search/scroll", {"scroll": "1m", "scroll_id": scroll})
                scroll = page["_scroll_id"]
        finally:
            request("DELETE", "_search/scroll", {"scroll_id": [scroll]})
    if args.action == "switch" and target != active:
        request("POST", "_aliases", {"actions": [
            {"remove": {"index": active, "alias": alias, "must_exist": True}},
            {"add": {"index": target, "alias": alias}}]})
    print(f"{args.action} checked {total} job heads.")


if __name__ == "__main__":
    main()
