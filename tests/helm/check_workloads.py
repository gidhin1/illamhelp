"""TC-OPS-006-A / TC-OPS-007-B. Check rendered boundaries, independently of a cluster."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from render import ROOT, render


APP = "members"
INFRA = "dependencies"
ROLE = "app.kubernetes.io/component"
RELEASE = "app.kubernetes.io/instance"
ROLES = {"api", "scanner", "cleanup", "web", "admin", "envoy", "test"}
RESTRICTED = ("--set", f"networkPolicy.enabled=true,networkPolicy.infraRelease={INFRA}")
HOSTED = ("--set", "web.memberAuthSecretName=member-login,envoy.memberHttps.tlsSecretName=member-tls")
BASE_KEYS = {"DATABASE_URL", "POSTGRES_USER", "POSTGRES_PASSWORD", "PROFILE_PII_ENCRYPTION_KEY",
             "MEDIA_ACCESS_KEY", "MEDIA_SECRET_KEY"}
API_KEYS = BASE_KEYS | {"KEYCLOAK_SERVICE_SECRET", "REDIS_URL", "NATS_URL", "NATS_USER", "NATS_PASSWORD"}
SEARCH_KEYS = {"OPENSEARCH_USERNAME", "OPENSEARCH_PASSWORD"}
LOGIN_KEYS = {"WEB_AUTH_CLIENT_SECRET", "WEB_AUTH_ORIGIN", "WEB_AUTH_ISSUER", "WEB_AUTH_REDIS_URL"}
ANDROID_LINKS = "ANDROID_APP_LINK_SHA256_CERT_FINGERPRINTS"
LOGIN_ROUTES = {"WEB_AUTH_INTERNAL_ISSUER", "WEB_AUTH_API_URL", "WEB_AUTH_MEDIA_URL"}


def app(*args):
    return render("illamhelp-app", APP, *args)


def manifests(documents, kind):
    return [doc for doc in documents if doc["kind"] == kind]


def pods(documents):
    for doc in documents:
        if doc["kind"] in ("Deployment", "StatefulSet"):
            yield doc["spec"]["template"]
        elif doc["kind"] == "Pod":
            yield doc


class WorkloadTest(unittest.TestCase):
    def test_pod_restrictions_and_key_projection(self):
        for flags, hosted, search in [
            ((), False, False),
            (HOSTED, True, False),
            ((*RESTRICTED, *HOSTED, "--set-string", "config.openSearchEnabled=true",
              "--values", "charts/illamhelp-app/values-visual.yaml"), True, True),
        ]:
            documents = app(*flags)
            expected = {
                "api": API_KEYS, "scanner": BASE_KEYS, "cleanup": BASE_KEYS | {"KEYCLOAK_SERVICE_SECRET"},
                "web": LOGIN_KEYS if hosted else set(), "admin": set(), "envoy": set(), "test": set()
            }
            if search:
                for role in ("api", "cleanup"):
                    expected[role] = expected[role] | SEARCH_KEYS
            if hosted and "networkPolicy.enabled=true" in ",".join(flags):
                expected["web"] = LOGIN_KEYS | LOGIN_ROUTES
            remaining = set(ROLES)
            for pod in pods(documents):
                role = pod["metadata"]["labels"][ROLE]
                remaining.remove(role)
                spec = pod["spec"]
                self.assertIs(spec["automountServiceAccountToken"], False)
                self.assertEqual(spec["securityContext"]["seccompProfile"]["type"], "RuntimeDefault")
                self.assertFalse(spec.get("initContainers"))
                self.assertEqual(len(spec["containers"]), 1)
                container = spec["containers"][0]
                security = container["securityContext"]
                self.assertIs(security["allowPrivilegeEscalation"], False)
                self.assertIs(security["readOnlyRootFilesystem"], True)
                self.assertIs(security["runAsNonRoot"], True)
                self.assertGreater(security["runAsUser"], 0)
                self.assertEqual(security["capabilities"], {"drop": ["ALL"]})
                for source in container.get("envFrom", []):
                    self.assertEqual(set(source), {"configMapRef"})
                volumes = spec.get("volumes", [])
                self.assertFalse(any("projected" in vol for vol in volumes))
                secrets = [vol["secret"] for vol in volumes if "secret" in vol]
                tls = {"secretName": "member-tls", "items": [
                    {"key": key, "path": key} for key in ("tls.crt", "tls.key")
                ]}
                self.assertEqual(secrets, [tls] if role == "envoy" and hosted else [])
                keys = {}
                for entry in container.get("env", []):
                    if "valueFrom" not in entry:
                        continue
                    ref = entry["valueFrom"]["secretKeyRef"]
                    name = entry["name"]
                    self.assertEqual(ref["key"], name)
                    self.assertNotIn(name, keys)
                    self.assertEqual(ref["name"], "member-login" if role == "web" else "illamhelp-api-runtime")
                    keys[name] = not ref.get("optional", False)
                self.assertEqual({name for name, required in keys.items() if required}, expected[role], role)
                # Optional keys also grant access when present in the source Secret.
                optional = {key for key, required in keys.items() if not required}
                if role == "web" and hosted:
                    self.assertEqual(optional, (LOGIN_ROUTES - expected["web"]) |
                                     {"WEB_AUTH_GOOGLE", "WEB_AUTH_FACEBOOK", "WEB_AUTH_PASSWORD_RESET", ANDROID_LINKS})
                else:
                    self.assertNotIn(ANDROID_LINKS, keys)
                    self.assertEqual("KEYCLOAK_CLIENT_SECRET" in optional, role == "api")
                    for key in optional - {"KEYCLOAK_CLIENT_SECRET"}:
                        self.assertNotRegex(key, "SECRET|PASSWORD|TOKEN|ACCESS_KEY|ENCRYPTION_KEY|URL|ADMIN")
                    self.assertFalse(optional & (API_KEYS | SEARCH_KEYS | LOGIN_KEYS))
            self.assertFalse(remaining)

    def test_opensearch_is_optional_and_local_only(self):
        def search_pods(*flags):
            return [pod for pod in pods(render("illamhelp-local-infra", INFRA, *flags))
                    if pod["metadata"]["labels"].get(ROLE) == "opensearch"]

        self.assertFalse(search_pods())
        search, = search_pods("--set", "opensearch.enabled=true")
        container, = search["spec"]["containers"]
        self.assertEqual(container["imagePullPolicy"], "Never")
        self.assertRegex(container["image"], r"^illamhelp/opensearch:local-[a-f0-9]{16}$")

    def test_clamav_seeds_only_missing_databases(self):
        docs = render("illamhelp-local-infra", INFRA)
        spec, = [pod["spec"] for pod in pods(docs) if pod["metadata"]["labels"][ROLE] == "clamav"]
        seed, = spec["initContainers"]
        daemon, = spec["containers"]
        self.assertEqual(seed["image"], daemon["image"])
        self.assertEqual(seed["volumeMounts"], [{"name": "data", "mountPath": "/seed"}])
        self.assertEqual(daemon["volumeMounts"], [{"name": "data", "mountPath": "/var/lib/clamav"}])
        self.assertEqual(daemon["readinessProbe"]["exec"]["command"], ["clamdscan", "--ping", "3"])
        self.assertEqual({env["name"]: env["value"] for env in daemon["env"]}, {
            "CLAMD_CONF_StreamMaxLength": "100M", "CLAMD_CONF_MaxFileSize": "100M",
            "CLAMD_CONF_MaxScanSize": "400M", "CLAMD_CONF_AlertExceedsMax": "yes",
        })
        self.assertEqual(spec["securityContext"]["fsGroup"], 1000)
        self.assertEqual(daemon["resources"]["limits"]["memory"], "3Gi")
        self.assertEqual(daemon["resources"]["requests"]["memory"], "1536Mi")
        self.assertEqual(seed["securityContext"], {
            "runAsNonRoot": True, "runAsUser": 1000, "runAsGroup": 1000, "readOnlyRootFilesystem": True,
            "allowPrivilegeEscalation": False, "capabilities": {"drop": ["ALL"]},
        })
        self.assertEqual(seed["command"], ["sh", "-ec"])
        script, = seed["args"]
        # Substitute local paths for the two container directories, without a cluster.
        with tempfile.TemporaryDirectory() as folder:
            bundle = Path(folder, "bundle")
            target = Path(folder, "seed")
            bundle.mkdir()
            target.mkdir()
            script = script.replace("/var/lib/clamav", "./bundle").replace("/seed/", "../seed/")
            for name in ("bytecode", "daily", "main"):
                (bundle / f"{name}.cvd").write_text("bundled")
                (bundle / f"{name}-1.cvd.sign").write_text("signature")
            (target / "daily.cld").write_text("updated")
            (target / "main.cvd").write_text("newer")
            for _ in range(2):
                subprocess.run(["sh", "-ec", script], cwd=folder, check=True)
            self.assertEqual({p.name: p.read_text() for p in target.iterdir()}, {
                "daily.cld": "updated", "main.cvd": "newer",
                "bytecode.cvd": "bundled", "bytecode-1.cvd.sign": "signature",
            })

    def test_dependency_and_bootstrap_credentials(self):
        # Compare the complete set, including optional inputs. Only the two
        # provisioning jobs should see individual keys of the runtime Secret.
        storage = {"MINIO_ROOT_USER", "MINIO_ROOT_PASSWORD"}
        admin = {"KEYCLOAK_ADMIN", "KEYCLOAK_ADMIN_PASSWORD"}
        web = {"WEB_AUTH_ORIGIN", "WEB_AUTH_CLIENT_SECRET", "KEYCLOAK_SMTP_CONFIG", "ANDROID_AUTH_REDIRECT_URI"}
        runtime = {"KEYCLOAK_SERVICE_SECRET", "MEDIA_ACCESS_KEY", "MEDIA_SECRET_KEY"}
        for hosted in (False, True):
            flags = ["--set", "opensearch.enabled=true,mailpit.enabled=true,"
                     "secrets.name=provisioning,runtimeSecretName=runtime"]
            if hosted:
                flags.extend(["--set", "keycloak.memberWebSecretName=member-login"])
            expected = {
                "postgres": {"POSTGRES_DB", "POSTGRES_USER", "POSTGRES_PASSWORD"},
                "redis": {"REDIS_PASSWORD"}, "nats": {"NATS_USER", "NATS_PASSWORD"},
                "minio": storage, "keycloak": admin, "opensearch": {"OPENSEARCH_INITIAL_ADMIN_PASSWORD"},
                "mailpit": set(), "opa": set(), "clamav": set(),
                "minio-init": storage | {"MEDIA_ACCESS_KEY", "MEDIA_SECRET_KEY"},
                "keycloak-bootstrap": admin | {"KEYCLOAK_SERVICE_SECRET"} | (web if hosted else set()),
            }
            for item in render("illamhelp-local-infra", INFRA, *flags):
                if item["kind"] not in ("StatefulSet", "Deployment", "Job"):
                    continue
                template = item["spec"]["template"]
                role = template["metadata"]["labels"][ROLE]
                spec = template["spec"]
                self.assertIs(spec["automountServiceAccountToken"], False, role)
                refs = []
                for container in spec.get("initContainers", []) + spec["containers"]:
                    self.assertFalse(any("secretRef" in entry for entry in container.get("envFrom", [])), role)
                    for entry in container.get("env", []):
                        ref = entry.get("valueFrom", {}).get("secretKeyRef")
                        if ref:
                            refs.append((ref["name"], ref["key"]))
                for volume in spec.get("volumes", []):
                    self.assertNotIn("projected", volume)
                    if "secret" in volume:
                        source = volume["secret"]
                        for entry in source["items"]:
                            refs.append((source["secretName"], entry["key"]))
                keys = expected.pop(role)
                self.assertEqual(set(refs), {
                    ("runtime" if key in runtime else "member-login" if key in web else "provisioning", key)
                    for key in keys
                }, role)
            self.assertFalse(expected)

    def test_issuer_login_resources_match_compose_and_chart(self):  # TC-LNG-004-A
        base = ROOT / "charts/illamhelp-local-infra/files/keycloak/themes/illamhelp/login"
        destination = "/opt/keycloak/themes/illamhelp/login"
        files = {"theme.properties": "theme.properties", "messages_en.properties": "messages/messages_en.properties"}
        # Read only the Compose model. No Docker daemon, populated environment or live realm is needed.
        result = subprocess.run(
            ["docker", "compose", "--env-file", "/dev/null", "-f", "infra/docker-compose.yml",
             "config", "--no-interpolate", "--format", "json"],
            cwd=ROOT, check=True, capture_output=True, timeout=30,
        )
        service = json.loads(result.stdout)["services"]["keycloak"]
        mounted = [v for v in service["volumes"] if v["target"].startswith("/opt/keycloak/themes/")]
        self.assertEqual(len(mounted), len(files))
        for rel in files.values():
            volume, = (v for v in mounted if v["target"] == f"{destination}/{rel}")
            self.assertEqual(volume["type"], "bind")
            self.assertEqual((ROOT / "infra" / volume["source"]).resolve(), base / rel)
            self.assertIs(volume["read_only"], True)
            self.assertIs(volume["bind"]["create_host_path"], False)

        for enabled in ("false", "true"):
            docs = render("illamhelp-local-infra", INFRA, "--set", "keycloak.persistence.enabled=" + enabled)
            pod, = (p for p in pods(docs) if p["metadata"]["labels"][ROLE] == "keycloak")
            self.assertRegex(pod["metadata"]["annotations"]["checksum/keycloak-theme"], r"^[0-9a-f]{64}$")
            spec = pod["spec"]
            mounts = spec["containers"][0]["volumeMounts"]
            mount, = (m for m in mounts if m["mountPath"] == destination)
            self.assertIs(mount["readOnly"], True)
            self.assertEqual(any(m["mountPath"] == "/opt/keycloak/data" for m in mounts), enabled == "true")
            volume, = (v for v in spec["volumes"] if v["name"] == mount["name"])
            resource = volume["configMap"]
            self.assertEqual({i["key"]: i["path"] for i in resource["items"]}, files)
            config, = (d for d in manifests(docs, "ConfigMap") if d["metadata"]["name"] == resource["name"])
            self.assertEqual(set(config["data"]), set(files))
            for key, rel in files.items():
                self.assertTrue(config["data"][key].encode() == (base / rel).read_bytes(), key)
            job, = (j for j in manifests(docs, "Job") if j["metadata"]["labels"][ROLE] == "keycloak-bootstrap")
            setup = job["spec"]["template"]["spec"]["containers"][0]["args"][0]
            self.assertIn("-s loginTheme=illamhelp", setup)

    def test_bootstrap_validates_member_settings_before_connecting(self):
        resources = render("illamhelp-local-infra", INFRA, "--set", "keycloak.memberWebSecretName=member-login")
        job, = (job for job in manifests(resources, "Job") if job["metadata"]["labels"][ROLE] == "keycloak-bootstrap")
        setup = job["spec"]["template"]["spec"]["containers"][0]["args"][0]
        guard, marker, _ = setup.partition("KC_URL=")
        self.assertTrue(marker)
        # Run only the initial validation, without a cluster, secret files or the identity CLI.
        self.assertNotIn("kcadm.sh", guard)
        web = {"WEB_AUTH_ORIGIN": "https://member.example.test", "WEB_AUTH_CLIENT_SECRET": "fixture"}
        android = {"ANDROID_AUTH_REDIRECT_URI": "https://member.example.test/auth/android/callback"}
        smtp = {"KEYCLOAK_SMTP_CONFIG": json.dumps({"host": "relay.example.test", "from": "sender@example.test"})}
        for settings, success in (
            (web, True), (android, True), (web | android, True), (web | smtp, True),
            (smtp, True), (android | smtp, True), (web | android | smtp, True),
            (smtp | {"WEB_AUTH_CLIENT_SECRET": "fixture"}, False), ({"KEYCLOAK_SMTP_CONFIG": " "}, False),
            (web | {"KEYCLOAK_SMTP_CONFIG": '{"host":"relay.example.test"}'}, False),
            ({}, False), ({"WEB_AUTH_ORIGIN": "https://member.example.test"}, False),
            (android | {"WEB_AUTH_CLIENT_SECRET": "fixture"}, False), ({"KEYCLOAK_SMTP_CONFIG": "{}"}, False),
            (web | {"ANDROID_AUTH_REDIRECT_URI": "http://member.example.test/auth/android/callback"}, False)
        ):
            result = subprocess.run(["/bin/bash", "-c", guard], env=settings, capture_output=True, timeout=5)
            self.assertEqual(result.returncode == 0, success, sorted(settings))

    def test_private_mail_capture_and_independent_smtp(self):
        result = subprocess.run(
            ["docker", "compose", "--env-file", "/dev/null", "-f", "infra/docker-compose.yml",
             "config", "--no-interpolate", "--format", "json"],
            cwd=ROOT, check=True, capture_output=True, timeout=30,
        )
        services = json.loads(result.stdout)["services"]
        mailbox = services["mailpit"]
        self.assertEqual(mailbox["network_mode"], "service:keycloak")
        self.assertEqual(mailbox["environment"], {"MP_SMTP_BIND_ADDR": "127.0.0.1:1025"})
        self.assertFalse(mailbox.get("ports"))
        self.assertEqual({(port["host_ip"], int(port["published"]), port["target"])
                          for port in services["keycloak"]["ports"]},
                         {("127.0.0.1", 8080, 8080), ("127.0.0.1", 8025, 8025)})

        resources = render("illamhelp-local-infra", INFRA, "--set", "mailpit.enabled=true")
        mail, = (pod for pod in pods(resources) if pod["metadata"]["labels"][ROLE] == "mailpit")
        self.assertEqual(mail["spec"]["containers"][0]["image"], mailbox["image"])
        service, = (s for s in manifests(resources, "Service") if s["metadata"]["name"] == INFRA + "-mailpit")
        self.assertEqual(service["spec"].get("type", "ClusterIP"), "ClusterIP")
        self.assertEqual({port["port"] for port in service["spec"]["ports"]}, {1025, 8025})
        job, = (j for j in manifests(resources, "Job") if j["metadata"]["labels"][ROLE] == "keycloak-bootstrap")
        setup = job["spec"]["template"]["spec"]["containers"][0]["args"][0]
        guard = setup.split("KC_URL=", 1)[0]
        conflict = subprocess.run(["/bin/bash", "-c", guard], env={"KEYCLOAK_SMTP_CONFIG": "external"},
                                  capture_output=True, timeout=5)
        self.assertNotEqual(conflict.returncode, 0)

        # Exercise the rendered SMTP choice and the real setup script without contacting Keycloak.
        script = (ROOT / "charts/illamhelp-local-infra/files/configure-member-clients.sh").read_text()
        stub = 'record_settings() { printf "%s\\n" "$@"; }\n'
        local = {"host": INFRA + "-mailpit", "from": "noreply@example.test", "port": "1025",
                 "auth": "false", "ssl": "false", "starttls": "false"}
        relay = {"host": "relay.example.test", "from": "sender@example.test"}
        for prefix, env, expected in ((guard, {}, local), ("", {"KEYCLOAK_SMTP_CONFIG": json.dumps(relay)}, relay)):
            result = subprocess.run(["/bin/bash", "-s"], env=env, text=True, check=True, timeout=5,
                                    input=prefix + stub + script.replace("kc=/opt/keycloak/bin/kcadm.sh", "kc=record_settings"),
                                    capture_output=True)
            *command, settings = result.stdout.splitlines()
            self.assertEqual(command, ["update", "realms/illamhelp", "-s"])
            self.assertTrue(settings.startswith("smtpServer="))
            self.assertEqual(json.loads(settings.removeprefix("smtpServer=")), expected)

    def test_member_provisioning_uses_exact_callbacks(self):
        resources = render("illamhelp-local-infra", INFRA, "--set", "keycloak.memberWebSecretName=member-login")
        job, = (j for j in manifests(resources, "Job") if j["metadata"]["labels"][ROLE] == "keycloak-bootstrap")
        setup = job["spec"]["template"]["spec"]["containers"][0]["args"][0]
        script = (ROOT / "charts/illamhelp-local-infra/files/configure-member-clients.sh").read_text()
        self.assertEqual(setup.count(script.rstrip().replace("\n", "\n  ")), 1)

        # Feed the same script through stdin with an in-memory stand-in for the authenticated CLI.
        stub = r"""
        capture_client() {
          case "$1:$2" in
            get:*|create:clients/fixture/protocol-mappers/models) ;;
            create:clients) printf '%s\n' "$@" >&2; echo fixture ;;
            *) return 1 ;;
          esac
        }
        """
        self.assertIn("kc=/opt/keycloak/bin/kcadm.sh", script)
        android = "https://app.example.test/auth/android/callback"
        settings = {"WEB_AUTH_ORIGIN": "https://member.example.test/", "WEB_AUTH_CLIENT_SECRET": "fixture",
                    "ANDROID_AUTH_REDIRECT_URI": android}
        result = subprocess.run(["/bin/bash", "-s"], env=settings, text=True, check=True, timeout=5,
                                input=stub + script.replace("kc=/opt/keycloak/bin/kcadm.sh", "kc=capture_client"),
                                capture_output=True)
        web, native = result.stderr.split("create\nclients\n")[1:]
        for client, role, callback, public in [
            (web, "web", "https://member.example.test/auth/oidc/callback", False),
            (native, "android", android, True),
        ]:
            args = client.splitlines()
            self.assertIn("clientId=illamhelp-member-" + role, args)
            self.assertIn("publicClient=" + str(public).lower(), args)
            self.assertIn("standardFlowEnabled=true", args)
            self.assertIn("directAccessGrantsEnabled=false", args)
            self.assertEqual([a for a in args if a.startswith("redirectUris=")], [f'redirectUris=["{callback}"]'])
            self.assertIn('attributes={"pkce.code.challenge.method":"S256"}', args)
            self.assertEqual([a for a in args if a.startswith("secret=")], [] if public else ["secret=fixture"])

    def test_default_and_invalid_configurations(self):
        self.assertFalse(manifests(app(), "NetworkPolicy"))
        for flag in ("networkPolicy.enabled=tru", "networkPolicy.enabld=true",
                     "ingress.enabled=maybe", "config.openSearchEnabled=on", "config.clamavPort=65536",
                     "api.httpPort=null", "api.grpcPort=null", "web.port=null", "admin.port=null", "envoy.port=null",
                     "web.memberAuthSecretName=false", "envoy.memberHttps.tlsSecretName=true",
                     "envoy.memberHttps.port=null", "api.httpPort=9090",
                     "envoy.memberHttps.port=9091,envoy.memberHttps.tlsSecretName=member-tls",
                     "networkPolicy.enabled=true,networkPolicy.infraRelease=members",
                     "networkPolicy.enabled=true,networkPolicy.ingressPodLabels=null",
                     "networkPolicy.enabled=true,networkPolicy.dnsNamespaceLabels=null",
                     "web.memberAuthSecretName=illamhelp-api-runtime",
                     "envoy.memberHttps.tlsSecretName=illamhelp-api-runtime",
                     "envoy.memberHttps.tlsSecretName=shared,web.memberAuthSecretName=shared"):
            with self.subTest(flag=flag), self.assertRaises(RuntimeError):
                app("--set", flag)

        for flag in ("runtimeSecretName=illamhelp-secrets", "runtimeSecretName=null",
                     "keycloak.memberWebSecretName=true", "keycloak.memberWebSecretName=illamhelp-api-runtime",
                     "keycloak.memberWebSecretName=illamhelp-secrets"):
            with self.subTest(flag=flag), self.assertRaises(RuntimeError):
                render("illamhelp-local-infra", INFRA, "--set", flag)

    def test_inline_secret_validation(self):
        values = {key: "synthetic" for key in API_KEYS}
        def inline(keys, search=False):
            return app("--set", "secrets.create=true", "--set-json", "secrets.values=" + json.dumps(keys),
                       "--set-string", "config.openSearchEnabled=" + str(search).lower())
        self.assertEqual(len(manifests(inline(values), "Secret")), 1)
        scoped = values | {"OPENSEARCH_USERNAME": "index-runtime", "OPENSEARCH_PASSWORD": "synthetic"}
        self.assertEqual(len(manifests(inline(scoped, True), "Secret")), 1)
        for bad, search in [
            (values | {"DATABASE_URL": ""}, False), (values | {"KEYCLOAK_ADMIN": "blocked"}, False),
            (values | {"MINIO_ROOT_PASSWORD": "blocked"}, False), (values, True),
            (scoped | {"OPENSEARCH_USERNAME": "admin"}, True)
        ]:
            with self.assertRaises(RuntimeError):
                inline(bad, search)

    def check_routes(self, documents, internal, dependencies, public):
        # Require exact rules on each side, not just connectivity between a few pairs.
        expected_in = {role: set() for role in ROLES}
        expected_out = {role: set() for role in ROLES}
        for src, dst, port in internal:
            expected_in[dst].add((APP, src, port, "TCP"))
            expected_out[src].add((APP, dst, port, "TCP"))
        for dst, port in public.items():
            expected_in[dst].add(("ingress-nginx", "controller", port, "TCP"))
        for src, destinations in dependencies.items():
            for service, port in destinations.items():
                expected_out[src].add((INFRA, service, port, "TCP"))
        for rules in expected_out.values():
            if rules:
                rules.update({("kube-system", "kube-dns", 53, protocol) for protocol in ("TCP", "UDP")})

        def edges(rules, direction):
            actual = set()
            for rule in rules:
                self.assertEqual(set(rule), {direction, "ports"})
                self.assertTrue(rule["ports"])
                self.assertEqual(len(rule[direction]), 1)
                peer = rule[direction][0]
                if "namespaceSelector" in peer:
                    ns = "ingress-nginx" if direction == "from" else "kube-system"
                    labels = ({"app.kubernetes.io/name": "ingress-nginx", ROLE: "controller"}
                              if direction == "from" else {"k8s-app": "kube-dns"})
                    self.assertEqual(peer, {"namespaceSelector": {"matchLabels": {"kubernetes.io/metadata.name": ns}},
                                            "podSelector": {"matchLabels": labels}})
                    component = "controller" if direction == "from" else "kube-dns"
                else:
                    labels = peer["podSelector"]["matchLabels"]
                    ns, component = labels[RELEASE], labels[ROLE]
                    self.assertEqual(peer, {"podSelector": {"matchLabels": {RELEASE: ns, ROLE: component}}})
                for port in rule["ports"]:
                    self.assertEqual(set(port), {"protocol", "port"})
                    actual.add((ns, component, port["port"], port["protocol"]))
            return actual

        policies = manifests(documents, "NetworkPolicy")
        self.assertEqual(len(policies), len(ROLES) + 1)
        remaining = set(ROLES) | {None}
        for policy in policies:
            spec = policy["spec"]
            role = spec["podSelector"]["matchLabels"].get(ROLE)
            remaining.remove(role)
            self.assertEqual(set(spec["policyTypes"]), {"Ingress", "Egress"})
            selector = {RELEASE: APP}
            if role:
                selector[ROLE] = role
            self.assertEqual(spec["podSelector"], {"matchLabels": selector})
            self.assertEqual(edges(spec.get("ingress", []), "from"), expected_in.get(role, set()), role)
            self.assertEqual(edges(spec.get("egress", []), "to"), expected_out.get(role, set()), role)
        self.assertFalse(remaining)

        infra = render("illamhelp-local-infra", INFRA, "--set", "opensearch.enabled=true")
        for release, rendered in ((APP, documents), (INFRA, infra)):
            actual_pods = list(pods(rendered))
            for workload in actual_pods:
                self.assertEqual(workload["metadata"]["labels"][RELEASE], release)
            # A permitted peer must also match a real Service and container port.
            for dst, role, port, _ in set.union(*expected_out.values()):
                if dst != release:
                    continue
                selector = {ROLE: role, RELEASE: dst}
                services = [s for s in manifests(rendered, "Service") if s["spec"]["selector"] == selector]
                self.assertTrue(any(p["port"] == port for s in services for p in s["spec"]["ports"]), role)
                self.assertTrue(any(p["containerPort"] == port for pod in actual_pods
                                    if selector.items() <= pod["metadata"]["labels"].items()
                                    for c in pod["spec"]["containers"] for p in c.get("ports", [])), role)

    def test_base_routes(self):
        documents = app(*RESTRICTED)
        servers = {"postgres": 5432, "minio": 9000, "keycloak": 8080}
        self.check_routes(documents, {
            ("test", "api", 4000), ("test", "web", 3000), ("test", "admin", 3003),
            ("envoy", "api", 9090), ("envoy", "scanner", 9090)
        }, {"api": servers | {"nats": 4222, "redis": 6379, "opa": 8181}, "cleanup": servers, "scanner": servers},
            {"web": 3000, "admin": 3003, "envoy": 9091, "api": 4000})

    def test_hosted_routes_without_public_ingress(self):
        documents = app(*RESTRICTED, *HOSTED, "--set",
                        "config.clamavHost=dependencies-clamav,config.openSearchEnabled=true,ingress.enabled=false,"
                        "api.httpPort=4011,api.grpcPort=9100,web.port=3200,admin.port=3203,envoy.port=9101")
        servers = {"postgres": 5432, "minio": 9000, "keycloak": 8080}
        self.check_routes(documents, {
            ("test", "api", 4011), ("test", "web", 3200), ("test", "admin", 3203),
            ("envoy", "api", 9100), ("envoy", "scanner", 9100), ("envoy", "api", 4011),
            ("envoy", "web", 3200), ("envoy", "envoy", 9101), ("web", "api", 4011), ("web", "envoy", 9101)
        }, {"api": servers | {"nats": 4222, "redis": 6379, "opa": 8181, "opensearch": 9200},
            "cleanup": servers | {"opensearch": 9200}, "scanner": servers | {"clamav": 3310},
            "web": {"keycloak": 8080, "redis": 6379}, "envoy": {"keycloak": 8080}}, {})


if __name__ == "__main__":
    unittest.main()
