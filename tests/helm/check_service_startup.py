"""TC-OPS-006-A / TC-OPS-007-A. Exercise local infrastructure images in disposable networkless containers."""
from datetime import datetime, timedelta, timezone
import json
import os
import re
import secrets
import subprocess
import time
import unittest

from render import ROOT, render


def docker_environment():
    # Ignore application variables and never load the project's .env.
    return {k: os.environ[k] for k in ("PATH", "HOME", "DOCKER_HOST", "DOCKER_CONTEXT") if k in os.environ}


def docker(*args, env=None, stdin=b""):
    result = subprocess.run(
        ["docker", *args], cwd=ROOT, env={**docker_environment(), **(env or {})},
        capture_output=True, input=stdin, timeout=20,
    )
    if result.returncode:
        # Neither compose output nor server diagnostics belong in CI output.
        raise RuntimeError(f"Docker {args[0]} failed (exit {result.returncode})")
    return result.stdout


class ServiceStartup(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        endpoint = docker("context", "inspect", "--format", "{{(index .Endpoints \"docker\").Host}}")
        if not endpoint.startswith(b"unix://") or not os.environ.get("DOCKER_HOST", "unix://").startswith("unix://"):
            raise RuntimeError("Use a local Docker socket")
        cls.infra = render("illamhelp-local-infra", "fixture", "--set", "opensearch.enabled=true")

    def compose(self, role, values):
        return json.loads(docker(
            "compose", "--env-file", os.devnull, "-f", "infra/docker-compose.yml", "config", "--format", "json",
            env={"NATS_USER": "unused", "NATS_PASSWORD": "unused",
                 "REDIS_PASSWORD": "unused", **values},
        ))["services"][role]

    def test_curl_hook_reaches_all_three_loopback_endpoints(self):
        hook, = [obj["spec"] for obj in render("illamhelp-app", "fixture") if obj["kind"] == "Pod"]
        client, = hook["containers"]
        security = hook["securityContext"]
        self.assertRegex(client["image"], r"^curlimages/curl@sha256:[a-f0-9]{64}$")
        command, = client["args"]
        # Exercise the actual hook in its own network namespace. One listener
        # per service. Wait for the ports without consuming the test replies.
        hosts = ("fixture-api", "fixture-web", "fixture-admin")
        ports = [int(re.search(rf"http://{host}:(\d+)/", command)[1]) for host in hosts]
        self.assertEqual(len(set(ports)), 3)
        serve = r"""
            for port in "$@"; do
              printf 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nOK' |
                timeout 8 nc -l -p "$port" | awk 'NR == 1 { print $1, $2, $3 }' &
              for tries in $(seq 1 50); do
                grep -q "$(printf ':%04X ' "$port")" /proc/net/tcp && break
                sleep 0.05
              done
            done
        """
        result = docker("run", "--pull=never", "--rm", "--network=none", "--read-only", "--cap-drop=ALL",
                        "--security-opt=no-new-privileges", "--user",
                        f"{security['runAsUser']}:{security['runAsGroup']}",
                        *(flag for host in hosts for flag in ("--add-host", f"{host}:127.0.0.1")),
                        "--entrypoint", client["command"][0], client["image"], *client["command"][1:],
                        serve + "{ " + command + "; } >/dev/null\nwait", "hook", *map(str, ports))
        self.assertCountEqual(result.splitlines(), [b"GET /api/health HTTP/1.1", b"GET / HTTP/1.1",
                                                    b"GET / HTTP/1.1"])

    def test_clamav_seeds_an_empty_volume_and_scans_offline(self):
        compose = self.compose("clamav", {})
        manifest, = [obj for obj in self.infra if obj["kind"] == "StatefulSet"
                     and obj["metadata"]["name"] == "fixture-clamav"]
        spec = manifest["spec"]["template"]["spec"]
        init, = spec["initContainers"]
        daemon, = spec["containers"]
        image = daemon["image"]
        self.assertEqual(init["image"], image)
        self.assertEqual(compose["image"], image)
        settings = {env["name"]: env["value"] for env in daemon["env"]}
        self.assertEqual(compose["environment"], settings)
        self.assertRegex(image, r"^clamav/clamav-debian:stable@sha256:[a-f0-9]{64}$")

        # Use a disposable volume with copy-up disabled to reproduce a fresh PVC.
        volume = docker("volume", "create").decode().strip()
        self.addCleanup(docker, "volume", "rm", volume)
        mount = f"type=volume,source={volume},volume-nocopy,target="
        run = ("run", "--network=none", "--pull=never", "--security-opt=no-new-privileges")
        seed_path = init["volumeMounts"][0]["mountPath"]
        seed = (*run, "--rm", "--mount", mount + seed_path, "--read-only")
        group = spec["securityContext"]["fsGroup"]
        docker(*seed, "--entrypoint", "sh", image, "-ec", f"chgrp {group} /seed && chmod 770 /seed")
        user = init["securityContext"]
        restricted = (*seed, "--user", f"{user['runAsUser']}:{user['runAsGroup']}", "--cap-drop=ALL")
        for _ in range(2):
            docker(*restricted, "--entrypoint", init["command"][0], image, *init["command"][1:], *init["args"])

        # This harmless test signature exists only on the disposable volume.
        # An OK reply by itself cannot prove that the scanner examined the final bytes.
        tail = b"IllamHelpSyntheticUploadTail"
        docker(*restricted, "--entrypoint", "sh", image, "-ec", 'echo "$1" > /seed/probe.ndb',
               "probe", f"IllamHelpTail:0:*:{tail.hex()}")
        self.assertEqual(daemon["resources"]["limits"]["memory"], "3Gi")
        cid = docker(*run, "--detach", "--memory=3g", "--memory-swap=3g", "--cpus=1", "--mount",
                     mount + daemon["volumeMounts"][0]["mountPath"],
                     *(arg for key in settings for arg in ("--env", key)), image, env=settings).decode().strip()
        self.addCleanup(docker, "rm", "-f", "-v", cid)
        for _ in range(90):
            if docker("exec", cid, "sh", "-c", "clamdscan --ping 1 >/dev/null 2>&1 && echo ready || true").strip():
                break
            time.sleep(1)
        else:
            self.fail("ClamAV did not start with the bundled signatures")
        docker("exec", cid, *daemon["readinessProbe"]["exec"]["command"])
        docker("exec", cid, "sh", "-ec", compose["healthcheck"]["test"][1])
        self.assertEqual(docker("exec", "-i", cid, "nc", "-w", "3", "127.0.0.1", "3310",
                                stdin=b"nPING\n").strip(), b"PONG")
        active = docker("exec", cid, "clamconf").decode()
        for entry in ('StreamMaxLength = "104857600"', 'MaxFileSize = "104857600"',
                      'MaxScanSize = "419430400"', 'AlertExceedsMax = "yes"'):
            self.assertIn(entry, active.splitlines())
        self.check_signature_age(cid)
        self.check_upload_ceiling(cid, tail)
        # A concurrent reload allocates a second engine. Confirm completion,
        # then scan again to catch daemons that died under memory pressure.
        marker = b"Database correctly reloaded"
        previous = docker("logs", cid).count(marker)
        docker("exec", cid, "clamdscan", "--reload")
        for _ in range(60):
            if docker("logs", cid).count(marker) > previous:
                break
            time.sleep(1)
        else:
            self.fail("ClamAV did not complete the database reload")
        self.assertEqual(docker("inspect", "--format", "{{.State.OOMKilled}}", cid).strip(), b"false")
        self.assertIn(b"OK", docker("exec", "-i", cid, "clamdscan", "--no-summary", "-",
                                    stdin=b"IllamHelp synthetic clean upload\n"))

    def check_signature_age(self, cid):
        # Query the loaded engine rather than relying on file modification times.
        reply = docker("exec", "-i", cid, "nc", "-w", "3", "127.0.0.1", "3310", stdin=b"nVERSION\n")
        product, revision, stamp = reply.decode("ascii").strip().split("/")
        self.assertTrue(product.startswith("ClamAV ") and revision.isdigit())
        built = datetime.strptime(stamp, "%a %b %d %H:%M:%S %Y").replace(tzinfo=timezone.utc)
        age = datetime.now(timezone.utc) - built
        self.assertGreaterEqual(age, timedelta())
        print(f"ClamAV database {revision} is {age.total_seconds() / 3600:.2f} hours old")
        if "CLAMAV_MAX_SIGNATURE_AGE_HOURS" in os.environ:
            limit = int(os.environ["CLAMAV_MAX_SIGNATURE_AGE_HOURS"])
            self.assertGreater(limit, 0)
            self.assertLessEqual(age, timedelta(hours=limit), "Stale ClamAV database")

    def check_upload_ceiling(self, cid, tail):
        # Build one 100 MiB INSTREAM chunk inside the networkless container.
        # Optionally send a one-byte second chunk before the zero terminator.
        size = 100 * 1024 * 1024
        request = r"""
            {
              cat
              head -c "$1" /dev/zero
              printf '%s' "$2"
              if [ "$3" = over ]; then printf '\000\000\000\001x'; fi
              printf '\000\000\000\000'
            } | nc -w 15 127.0.0.1 3310
        """
        for mode, reply in (("exact", b"stream: IllamHelpTail.UNOFFICIAL FOUND\0"),
                            ("over", b"INSTREAM size limit exceeded. ERROR\0")):
            result = docker("exec", "-i", cid, "sh", "-ec", request, "probe", str(size - len(tail)),
                            tail.decode("ascii"), mode, stdin=b"zINSTREAM\0" + size.to_bytes(4, "big"))
            self.assertEqual(result, reply, mode)

    def test_opensearch_health_without_application_credentials(self):
        key = "OPENSEARCH_INITIAL_ADMIN_PASSWORD"
        password = "T5!a" + secrets.token_hex(24)
        compose = self.compose("opensearch", {key: password})
        spec = next(obj for obj in self.infra if obj["kind"] == "StatefulSet"
                    and obj["metadata"]["name"] == "fixture-opensearch")["spec"]["template"]["spec"]
        container, = spec["containers"]
        self.assertEqual(compose["pull_policy"], "build")
        self.assertEqual(compose["build"]["dockerfile"], "opensearch.Dockerfile")
        self.assertEqual(container["imagePullPolicy"], "Never")
        image = subprocess.check_output(
            ["bash", "scripts/build-search-image.sh"], cwd=ROOT, env=docker_environment(),
            text=True, timeout=600,
        ).strip()
        self.assertRegex(image, r"^illamhelp/opensearch:local-[a-f0-9]{16}$")
        self.assertEqual(container["image"], image)
        self.assertEqual(compose["image"], image)
        probe = compose["healthcheck"]["test"][1].replace("$$", "$")
        self.assertTrue(password not in probe)
        self.assertEqual(["sh", "-ec", probe], container["readinessProbe"]["exec"]["command"])
        self.assertEqual({e["name"] for e in container["env"]}, set(compose["environment"]))
        cid = docker("run", "--pull=never", "--detach", "--network=none",
                     *(arg for name in compose["environment"] for arg in ("--env", name)),
                     image, env=compose["environment"]).decode().strip()
        self.addCleanup(docker, "rm", "-f", "-v", cid)
        for _ in range(90):
            if docker("exec", cid, "sh", "-c", f"({probe}) && echo ready || true").strip() == b"ready":
                break
            time.sleep(1)
        else:
            self.fail("OpenSearch never passed its authenticated health check")
        docker("exec", cid, *container["readinessProbe"]["exec"]["command"])
        status = docker("exec", cid, "curl", "-qsS", "-o", "/dev/null", "-w", "%{http_code}",
                        "http://127.0.0.1:9200/_cluster/health")
        self.assertEqual(status, b"401")

    def start(self, role, keys):
        values = {key: "01 $'\"\\@#,=:{ !} ₹" + secrets.token_hex(16) for key in keys}
        compose = self.compose(role, values)
        # Compose escapes literal dollar signs when serialising a reusable configuration.
        self.assertTrue({k: v.replace("$$", "$") for k, v in compose["environment"].items()} == values)
        manifest = next(obj for obj in self.infra if obj["kind"] == "StatefulSet"
                        and obj["metadata"]["name"] == "fixture-" + role)
        spec = manifest["spec"]["template"]["spec"]
        container, = spec["containers"]
        self.assertEqual({e["name"] for e in container["env"]}, set(keys))
        self.assertTrue(container["args"] == compose["command"])
        self.assertEqual(container["image"], compose["image"])
        self.assertRegex(container["image"], r"@sha256:[a-f0-9]{64}$")
        self.assertTrue(container.get("command") is None and compose.get("entrypoint") is None)
        mount = next(vol for vol in compose["volumes"] if vol["target"] == "/bootstrap/start-broker.sh")
        script = ROOT / "charts/illamhelp-local-infra/files/start-broker.sh"
        self.assertEqual(mount["source"], str(script))
        self.assertTrue(mount["read_only"])
        name = next(v["configMap"]["name"] for v in spec["volumes"] if v["name"] == "bootstrap")
        config = next(obj for obj in self.infra if obj["kind"] == "ConfigMap" and obj["metadata"]["name"] == name)
        self.assertEqual(config["data"][script.name].strip(), script.read_text().strip())

        cid = docker("run", "--pull=never", "--detach", "--network=none", "--tmpfs", "/data",
                     "--mount", f"type=bind,source={script},target={mount['target']},readonly",
                     *(arg for key in keys for arg in ("--env", key)),
                     container["image"], *container["args"], env=values).decode().strip()
        self.addCleanup(docker, "rm", "-f", "-v", cid)
        probe = compose["healthcheck"]["test"][1].replace("$$", "$")
        for _ in range(40):
            if docker("exec", cid, "sh", "-c", f"({probe}) && echo ready || true").strip() == b"ready":
                break
            time.sleep(0.25)
        else:
            self.fail(f"{role} never became ready")
        if role == "redis":
            docker("exec", cid, *container["readinessProbe"]["exec"]["command"])
        argv = docker("exec", cid, "cat", "/proc/1/cmdline")
        for secret in values.values():
            self.assertFalse(secret.encode() in argv)
        return cid, values

    def test_redis(self):
        cid, _ = self.start("redis", ["REDIS_PASSWORD"])
        self.assertTrue(docker("exec", cid, "redis-cli", "ping").startswith(b"NOAUTH"))
        result = docker("exec", cid, "sh", "-ec", 'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli config get appendonly')
        self.assertEqual(result.splitlines(), [b"appendonly", b"yes"])
        self.assertNotEqual(docker("exec", cid, "awk", "/^Uid:/{print $2}", "/proc/1/status").strip(), b"0")

    def test_nats(self):
        cid, values = self.start("nats", ["NATS_USER", "NATS_PASSWORD"])

        def connect(auth):
            request = ("CONNECT " + json.dumps(auth, ensure_ascii=False) + "\r\nPING\r\n").encode()
            return docker("exec", "-i", cid, "nc", "-w", "1", "127.0.0.1", "4222", stdin=request)

        def assert_auth():
            self.assertTrue(b"Authorization Violation" in connect({}))
            self.assertTrue(b"PONG" in connect({"user": values["NATS_USER"], "pass": values["NATS_PASSWORD"]}))

        def load_time():
            report = json.loads(docker("exec", cid, "wget", "-qO-", "http://127.0.0.1:8222/varz"))
            self.assertTrue(report["jetstream"] and report["auth_required"])
            return report["config_load_time"]

        mode = docker("exec", cid, "sh", "-ec", "stat -c %a /dev/shm/illamhelp-nats.*")
        self.assertEqual(mode.strip(), b"600")
        assert_auth()
        previous = load_time()
        docker("exec", cid, "sh", "-ec", "kill -HUP 1")
        for _ in range(20):
            if load_time() != previous:
                break
            time.sleep(0.1)
        else:
            self.fail("NATS did not reload")
        assert_auth()


if __name__ == "__main__":
    unittest.main()
