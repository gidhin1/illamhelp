"""TC-OPS-007-A. Exercise cached infrastructure images in disposable networkless containers."""
import json
import os
import secrets
import subprocess
import time
import unittest

from render import ROOT, render


def docker(*args, env=None, stdin=b""):
    # Ignore application variables and never load the project's .env.
    client = {k: os.environ[k] for k in ("PATH", "HOME", "DOCKER_HOST", "DOCKER_CONTEXT") if k in os.environ}
    result = subprocess.run(
        ["docker", *args], cwd=ROOT, env={**client, **(env or {})},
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

    def test_opensearch_health_without_application_credentials(self):
        key = "OPENSEARCH_INITIAL_ADMIN_PASSWORD"
        password = "T5!a" + secrets.token_hex(24)
        compose = self.compose("opensearch", {key: password})
        spec = next(obj for obj in self.infra if obj["kind"] == "StatefulSet"
                    and obj["metadata"]["name"] == "fixture-opensearch")["spec"]["template"]["spec"]
        container, = spec["containers"]
        self.assertEqual(container["image"], compose["image"])
        self.assertRegex(container["image"], r"@sha256:[a-f0-9]{64}$")
        probe = compose["healthcheck"]["test"][1].replace("$$", "$")
        self.assertTrue(password not in probe)
        self.assertEqual(["sh", "-ec", probe], container["readinessProbe"]["exec"]["command"])
        self.assertEqual({e["name"] for e in container["env"]}, set(compose["environment"]))
        cid = docker("run", "--pull=never", "--detach", "--network=none",
                     *(arg for name in compose["environment"] for arg in ("--env", name)),
                     container["image"], env=compose["environment"]).decode().strip()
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
