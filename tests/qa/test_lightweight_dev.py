"""Local launchers must never reset a simulator or provision a developer's database."""

import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from scripts import dev_simulators as sim


ROOT = Path(__file__).resolve().parents[2]
PHONE = dict(name="Test iPhone", udid="target", state="Booted",
             deviceTypeIdentifier="com.apple.CoreSimulator.SimDeviceType.iPhone-17")


class PairedDevices(unittest.TestCase):
    def setUp(self):
        environment = patch.dict(os.environ, {}, clear=True)
        environment.start()
        self.addCleanup(environment.stop)

    def test_pressure_recovers_or_aborts_before_launch(self):
        with patch.object(sim.time, "sleep"), patch.object(sim, "output", side_effect=["2", "1"]):
            sim.wait_for_memory()
        with patch.object(sim.time, "sleep"), patch.object(sim, "output", return_value="2"), \
                patch.object(sim.subprocess, "Popen") as launch, \
                patch.object(sim, "emulators", return_value=[]):
            with self.assertRaisesRegex(SystemExit, "pressure"):
                sim.boot_android("adb", "emulator")
            launch.assert_not_called()

    def test_iphone_selection_refuses_extra_devices_and_wrong_target(self):
        ipad = dict(PHONE, deviceTypeIdentifier="com.apple.CoreSimulator.SimDeviceType.iPad-Pro")
        for devices in [[ipad], [PHONE, ipad], [PHONE, dict(PHONE, udid="second")]]:
            with patch.object(sim, "output", return_value=json.dumps({"devices": {"iOS": devices}})):
                with self.assertRaisesRegex(SystemExit, "Another Apple simulator"):
                    sim.iphone()
        with patch.object(sim, "output", return_value=json.dumps({"devices": {"iOS": [PHONE]}})):
            self.assertEqual(sim.iphone(), PHONE)
            os.environ["IOS_UDID"] = "other"
            with self.assertRaises(SystemExit):
                sim.iphone()

    def test_reuses_android_and_ignores_physical_devices(self):
        listing = "List of devices attached\nphysical-id\tdevice\nemulator-5556\tdevice"
        with patch.object(sim, "output", side_effect=["Pixel", listing, listing, "1"]) as run, \
                patch.object(sim.subprocess, "Popen") as launch:
            sim.boot_android("adb", "emulator")
            launch.assert_not_called()
            run.assert_called_with("adb", "-s", "emulator-5556", "shell", "getprop", "sys.boot_completed")

    def test_new_avd_is_read_only_and_must_finish_booting(self):
        with patch.object(sim, "output", side_effect=["Pixel", "0", "1", "Pixel\nOK"]), \
                patch.object(sim, "emulators", side_effect=[[], [("emulator-5554", "device")],
                                                            [("emulator-5554", "device")]]), \
                patch.object(sim, "wait_for_memory"), patch.object(sim.time, "sleep") as sleep, \
                patch.object(sim.subprocess, "Popen") as launch:
            launch.return_value.poll.return_value = None
            sim.boot_android("adb", "emulator")
            args = launch.call_args.args[0]
            self.assertIn("-read-only", args)
            self.assertIn("-no-snapshot", args)
            self.assertNotIn("-wipe-data", args)
            self.assertNotIn("-no-window", args)
            sleep.assert_called_once()

    def test_unknown_or_ambiguous_avd_does_not_start_another(self):
        with patch.object(sim, "output", return_value="One\nTwo"), patch.object(sim, "emulators", return_value=[]), \
                patch.object(sim.subprocess, "Popen") as launch:
            for choice in ["", "Missing"]:
                os.environ["ANDROID_AVD"] = choice
                with self.assertRaisesRegex(SystemExit, "ANDROID_AVD"):
                    sim.boot_android("adb", "emulator")
            launch.assert_not_called()

    def test_port_and_local_health_checks(self):
        with patch.object(os, "access", return_value=True), patch.object(sim.socket, "socket") as sock, \
                patch.object(sim, "output") as run:
            sim.check_metro(False)
            run.assert_not_called()
            sock.return_value.__enter__.return_value.setsockopt.assert_called_once_with(
                sim.socket.SOL_SOCKET, sim.socket.SO_REUSEADDR, 1)
            for reply in ["invalid", "[]", '{"service":"other","status":"ok"}',
                          '{"service":"illamhelp-api","status":"error"}']:
                run.return_value = reply
                with self.assertRaisesRegex(SystemExit, "backend-lite"):
                    sim.check_metro(True)
            run.return_value = '{"service":"illamhelp-api","status":"ok","dependencyStatus":"UP"}'
            sim.check_metro(True)
            self.assertEqual(run.call_args.args[-1], "http://127.0.0.1:4000/api/health")
            sock.return_value.__enter__.return_value.bind.side_effect = OSError()
            with self.assertRaisesRegex(SystemExit, "8081"):
                sim.check_metro(False)

    def test_visibility_failure_prevents_metro(self):
        with patch.object(sim.sys, "platform", "darwin"), patch.object(sim.sys, "argv", ["dev", "--ui"]), \
                patch.object(sim, "iphone", return_value=PHONE), patch.object(sim, "boot_android"), \
                patch.object(sim, "check_metro"), patch.object(sim, "output", return_value="/Xcode/Developer"), \
                patch.object(sim.subprocess, "run", side_effect=[None, subprocess.CalledProcessError(1, "swift")]) as run:
            with self.assertRaises(subprocess.CalledProcessError):
                sim.main()
            self.assertIn("bootstatus", run.call_args_list[0].args[0])
            self.assertIn("scripts/simulator_windows.swift", run.call_args.args[0])
            self.assertTrue(run.call_args.kwargs["check"])


class LiteServices(unittest.TestCase):
    def test_compose_only_resumes_local_services_and_preserves_inbox(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "scripts").mkdir()
            (root / "Makefile").write_bytes((ROOT / "Makefile").read_bytes())
            docker = root / "docker"
            docker.write_text("""#!/bin/bash
if [[ $1 == context ]]; then echo "$ENDPOINT"; exit 0; fi
[[ -z "$POSTGRES_PASSWORD$KEYCLOAK_REALM" ]] || exit 2
echo "$*" >> calls
if [[ -f failure ]]; then exit 1; fi
""")
            preflight = root / "scripts/preflight.sh"
            preflight.write_text("#!/bin/bash\necho preflight >> calls\n")
            docker.chmod(0o700)
            preflight.chmod(0o700)
            (root / "scripts/run-api.py").write_text(
                'import sys\nwith open("calls", "a") as log:\n'
                '    print("api",sys.argv[1],file=log)\n')

            def run(target, **settings):
                env = dict(PATH=f"{root}:{os.environ['PATH']}", ENDPOINT="unix:///local",
                           POSTGRES_PASSWORD="foreign", KEYCLOAK_REALM="foreign")
                return subprocess.run(["make", target], cwd=root, env={**env, **settings}, capture_output=True)

            self.assertNotEqual(run("dev-lite-stop", ENDPOINT="ssh://other").returncode, 0)
            self.assertNotEqual(run("backend-lite", DOCKER_HOST="tcp://other").returncode, 0)
            self.assertFalse((root / "calls").exists())
            (root / "failure").touch()
            self.assertNotEqual(run("backend-lite").returncode, 0)
            self.assertNotIn("api ", (root / "calls").read_text())
            (root / "failure").rename(root / "recovered")
            self.assertEqual(run("backend-lite").returncode, 0)
            self.assertEqual(run("dev-lite-stop").returncode, 0)
            calls = (root / "calls").read_text().splitlines()
            self.assertEqual(len(calls), 7)
            self.assertIn(" start --wait ", calls[3])
            self.assertIn("clamav", calls[3])
            self.assertEqual(calls[4], "api --lite")
            self.assertIn(" stop ", calls[5])
            self.assertNotIn("clamav", calls[5])
            self.assertTrue(calls[6].endswith("stop --timeout 30 clamav"))
            for call in (calls[3], calls[5], calls[6]):
                self.assertIn("--project-name illamhelp-lite ", call)
                self.assertIn("-f infra/docker-compose.lite.yml", call)
            for service in ["mailpit", "keycloak"]:
                self.assertIn(service, calls[3])
                self.assertNotIn(service, calls[5])
            self.assertNotIn("opensearch", " ".join(calls))

    def test_prepare_refuses_even_stopped_containers_or_detached_volumes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "Makefile").write_bytes((ROOT / "Makefile").read_bytes())
            (root / "scripts").mkdir()
            preflight = root / "scripts/preflight.sh"
            preflight.write_text("#!/bin/bash\nexit 0\n")
            preflight.chmod(0o700)
            docker = root / "docker"
            docker.write_text("""#!/bin/bash
case "$1" in
    context) echo unix:///local ;;
    ps) [[ "$*" == 'ps -aq --filter label=com.docker.compose.project=illamhelp-lite' ]] || exit 1
        echo "$CONTAINER" ;;
    volume) [[ "$*" == 'volume ls -q --filter name=illamhelp-lite_' ]] || exit 1
        echo "$VOLUME" ;;
    *) touch unexpected ;;
esac
""")
            docker.chmod(0o700)
            for resource in ("CONTAINER", "VOLUME"):
                result = subprocess.run(["make", "prepare-lite"], cwd=root, capture_output=True,
                                        env={"PATH": f"{root}:{os.environ['PATH']}", resource: "existing"})
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(b"Existing lightweight data", result.stdout)
                self.assertFalse((root / "unexpected").exists())

    def test_bootstrap_rejects_wrong_keycloak_before_exec(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            docker = root / "docker"
            docker.write_text("""#!/bin/bash
case "$1" in
    context) echo unix:///local ;;
    inspect) if [[ $6 == illamhelp-lite-keycloak ]]; then printf '%064d\\n' 1
             else echo "illamhelp keycloak"; fi ;;
    *) touch unexpected ;;
esac
""")
            docker.chmod(0o700)
            result = subprocess.run(["bash", ROOT / "scripts/keycloak-dev-bootstrap.sh", "--lite"],
                                    env={"PATH": f"{root}:{os.environ['PATH']}"}, cwd=root, capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"Expected the lightweight Keycloak container", result.stderr)
            self.assertFalse((root / "unexpected").exists())

    def test_lite_api_pins_local_services_even_after_a_staging_session(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "scripts").mkdir()
            launcher = root / "scripts/run-api.py"
            launcher.write_bytes((ROOT / "scripts/run-api.py").read_bytes())
            settings = root / "api-java/src/main/resources/application.yml"
            settings.parent.mkdir(parents=True)
            settings.write_bytes((ROOT / settings.relative_to(root)).read_bytes())
            (root / ".env").write_text("POSTGRES_DB=localdb\nREDIS_PASSWORD=example\n"
                                       "DATABASE_URL=jdbc:postgresql://example.invalid/main\n"
                                       "KEYCLOAK_SERVICE_SECRET=local-fixture\n")
            docker = root / "docker"
            docker.write_text("""#!/bin/bash
if [[ $1 == context ]]; then echo "${ENDPOINT:-unix:///local}"; exit 0; fi
[[ $1 == inspect && $6 == illamhelp-lite-* ]] || exit 1
service=${6#illamhelp-lite-}
printf '%s %s ' "${PROJECT:-illamhelp-lite}" "$service"
if [[ $service == minio ]]; then echo "$MEDIA_PORT"; else
    [[ $5 =~ ([0-9]+)/tcp ]] || exit 1
    echo "127.0.0.1:${BASH_REMATCH[1]}"
fi
""")
            docker.chmod(0o700)
            env = dict(PATH=f"{root}:{os.environ['PATH']}", MEDIA_PORT="127.0.0.1:9100",
                       DATABASE_URL="other", SPRING_APPLICATION_JSON="staging", NATS_URL="nats://staging",
                       SPRING_DATASOURCE_URL="staging", KEYCLOAK_SERVICE_SECRET="other")
            cmd = ["python3", "-B", launcher, "--lite", "python3", "-B", "-c", """
import os
assert "SPRING_APPLICATION_JSON" not in os.environ and "SPRING_DATASOURCE_URL" not in os.environ
assert os.environ["KEYCLOAK_SERVICE_SECRET"] == "local-fixture"
assert os.environ["DATABASE_URL"] == "jdbc:postgresql://127.0.0.1:5432/localdb"
assert os.environ["MINIO_ENDPOINT"] == "http://127.0.0.1:9100"
assert os.environ["NATS_URL"] == "nats://127.0.0.1:4222"
assert os.environ["OPENSEARCH_ENABLED"] == "false" and os.environ["JOB_SEARCH_PROVIDER"] == "postgresql"
"""]
            subprocess.run(cmd, env=env, cwd=root, check=True, timeout=10)
            unsafe = subprocess.run(cmd, env={**env, "MEDIA_PORT": "0.0.0.0:9100"}, cwd=root,
                                    capture_output=True, timeout=10)
            self.assertNotEqual(unsafe.returncode, 0)
            self.assertIn(b"loopback", unsafe.stderr)
            for override, reason in [({"ENDPOINT": "ssh://remote"}, b"local Docker"),
                                     ({"PROJECT": "illamhelp"}, b"Unexpected project")]:
                unsafe = subprocess.run(cmd, env={**env, **override}, cwd=root, capture_output=True, timeout=10)
                self.assertNotEqual(unsafe.returncode, 0)
                self.assertIn(reason, unsafe.stderr)

    def test_mobile_targets_never_run_docker_or_native_builds(self):
        for target, mode in [("dev-mobile-ui", "--ui"), ("dev-mobile-live", "--live")]:
            result = subprocess.run(["make", "--no-print-directory", "-n", target], cwd=ROOT,
                                    text=True, check=True, capture_output=True)
            self.assertEqual(result.stdout.splitlines(), [
                f"python3 scripts/dev_simulators.py {mode}",
                "cd mobile && NODE_ENV=development node ../scripts/dev_metro.cjs",
            ])

    def test_mobile_server_ignores_staging_env_and_keeps_native_sockets_on_loopback(self):
        with tempfile.TemporaryDirectory() as folder:
            modules = Path(folder) / "node_modules"
            for name in ["expo", "@expo/cli", "metro"]:
                (modules / name).mkdir(parents=True)
                (modules / name / "index.js").touch()
            ws = modules / "@expo/cli/node_modules/ws"
            ws.mkdir(parents=True)
            (ws / "index.js").write_text("""
const { EventEmitter } = require('node:events');
exports.WebSocketServer = class extends EventEmitter {
  constructor(options) { super(); this.options = options; }
};
""")
            (modules / "metro/index.js").write_text("""
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { WebSocketServer } = require('@expo/cli/node_modules/ws');
exports.loadConfig = options => options;
exports.runServer = (config, server) => {
  assert.equal(config.maxWorkers, 1);
  assert.equal(config.port, 8081);
  assert.equal(server.host, '127.0.0.1');
  assert.equal(process.env.EXPO_PUBLIC_API_BASE_URL, undefined);
  assert.equal(process.env.EXPO_NO_DOTENV, '1');
  const [probe] = server.unstable_extraMiddleware;
  let result;
  probe({url:'/status'}, {end: text => result = text});
  assert.equal(result, 'packager-status:running');
  probe({url:'/index.bundle'}, {}, () => result = 'next');
  assert.equal(result, 'next');
  const endpoints = server.websocketEndpoints;
  assert.deepEqual(Object.keys(endpoints).sort(), ['/inspector/device', '/message']);
  for (const [path, endpoint] of Object.entries(endpoints)) {
    assert.ok(endpoint instanceof WebSocketServer);
    assert.equal(endpoint.options.noServer, true);
    assert.equal(endpoint.options.clientTracking, false);
    assert.ok(endpoint.options.maxPayload > 0 && endpoint.options.maxPayload <= 64 * 1024);
    const clients = ['ios', 'android'].map(platform => {
      const socket = new EventEmitter();
      socket.terminate = () => socket.closed = true;
      endpoint.emit('connection', socket, {url: path + '?platform=' + platform});
      return socket;
    });
    assert.equal(clients[0].emit('message', 'ignored'), false);
    assert.ok(clients.every(socket => !socket.closed));
    clients[0].emit('error', new Error('bad frame'));
    assert.ok(clients[0].closed);
    assert.ok(!clients[1].closed);
  }
};
""")
            env = dict(os.environ, EXPO_PUBLIC_API_BASE_URL="https://example.invalid", RCT_METRO_PORT="9001")
            result = subprocess.run(["node", ROOT / "scripts/dev_metro.cjs"], cwd=folder, env=env,
                                    timeout=10, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
