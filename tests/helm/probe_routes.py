"""TC-OPS-006-A. Synthetic peers in a dedicated local kind cluster, never an application deployment."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import secrets
import subprocess
import time
from urllib.parse import urlparse

from check_workloads import ANDROID_LINKS, API_KEYS, BASE_KEYS, LOGIN_KEYS, LOGIN_ROUTES, SEARCH_KEYS, pods
from render import render

INSTANCE = "app.kubernetes.io/instance"
ROLE = "app.kubernetes.io/component"
APP = "members"
INFRA = "dependencies"
# Reuse the local member image base. Never pull or run with a service-account token.
IMAGE = "node:24-trixie-slim"
LISTEN = """
for (const port of process.argv.slice(1)) {
  require("node:net").createServer(socket => socket.end("ready")).listen(Number(port), "0.0.0.0");
}
"""
CONNECT = """
const net = require("node:net");
const checks = JSON.parse(process.argv[1]);
Promise.all(checks.map(([host, port]) => new Promise(resolve => {
  const socket = net.connect(port, host);
  function finish(ok) { socket.destroy(); resolve(ok); }
  socket.setTimeout(1600, () => finish(false));
  socket.once("error", () => finish(false));
  socket.once("end", () => finish(false));
  socket.once("data", value => finish(value.toString() === "ready"));
}))).then(values => console.log(JSON.stringify(values)));
"""
INSPECT = """
const fs = require("node:fs");
const status = fs.readFileSync("/proc/self/status", "utf8");
const root = fs.readFileSync("/proc/self/mountinfo", "utf8").split("\\n")
  .map(line => line.split(" ")).find(fields => fields[4] === "/");
if (process.getuid() === 0 || !root[5].split(",").includes("ro") ||
    !/^CapEff:\\s+0+$/m.test(status) || !/^Seccomp:\\s+2$/m.test(status) ||
    !/^NoNewPrivs:\\s+1$/m.test(status) ||
    fs.existsSync("/var/run/secrets/kubernetes.io/serviceaccount/token")) process.exit(1);
const found = Object.keys(process.env).filter(key => process.env[key] === "synthetic").sort();
if (JSON.stringify(found) !== process.argv[1]) process.exit(2);
"""
# Each probe addresses a listening socket on a synthetic peer. Keep positive
# and negative controls on the same service where the chart has distinct ports.
CHECKS = {
    "api": (["postgres", "redis", "keycloak", "nats", "minio", "opensearch", "opa"], ["clamav", "minio-console"]),
    "scanner": (["clamav", "minio", "postgres", "keycloak"], ["redis", "nats", "opensearch"]),
    "cleanup": (["keycloak", "postgres", "minio", "opensearch"], ["redis", "opa", "clamav"]),
    "envoy": (["api", "api-grpc", "scanner", "web", "keycloak"], ["postgres", "admin", "scanner-http"]),
    "web": (["api", "envoy", "keycloak", "redis"], ["postgres", "scanner", "api-grpc"]),
    "test": (["api", "web", "admin"], ["scanner", "redis", "api-grpc"]),
    "admin": ([], ["api", "minio", "redis"]),
    "other": (["postgres"], ["web", "api", "scanner", "cleanup", "admin", "envoy"]),
    "controller": (["web", "api", "admin", "envoy"], ["api-grpc", "scanner", "cleanup"]),
    "unrelated": (["postgres"], ["api", "web", "admin", "envoy"]),
}
PORTS = {"api": 4000, "api-grpc": 9090, "scanner": 9090, "scanner-http": 4000, "cleanup": 4000,
         "web": 3000, "admin": 3003, "envoy": 9091, "postgres": 5432, "redis": 6379, "keycloak": 8080,
         "minio": 9000, "minio-console": 9001, "opensearch": 9200, "opa": 8181, "clamav": 3310, "nats": 4222}


def run():
    config = os.environ.get("KUBECONFIG", "")
    if not Path(config).is_file() or os.pathsep in config:
        raise SystemExit("Set KUBECONFIG to one disposable kind configuration file.")
    context = subprocess.check_output(["kubectl", "config", "current-context"], text=True).strip()
    if not context.startswith("kind-illamhelp-ops-"):
        raise SystemExit("Use a dedicated illamhelp-ops-* kind cluster.")

    def kube(*args, resources=None):
        data = None if resources is None else json.dumps({"apiVersion": "v1", "kind": "List", "items": resources})
        return subprocess.run(["kubectl", "--context", context, "--request-timeout=30s", *args],
                              input=data, text=True, check=True, capture_output=True, timeout=45).stdout

    server = kube("config", "view", "--minify", "-o", "jsonpath={.clusters[0].cluster.server}")
    if urlparse(server).hostname != "127.0.0.1":
        raise SystemExit("Expected a loopback kind endpoint.")
    suffix = secrets.token_hex(4)
    namespace = "routes-" + suffix
    ingress = "ingress-" + suffix
    manifests = render("illamhelp-app", APP, "--set",
                       f"networkPolicy.enabled=true,networkPolicy.infraRelease={INFRA},"
                       "web.memberAuthSecretName=member-login,envoy.memberHttps.tlsSecretName=member-tls,"
                       "config.openSearchEnabled=true,config.clamavHost=dependencies-clamav",
                       "--set-string", r"networkPolicy.ingressNamespaceLabels.kubernetes\.io/metadata\.name=" + ingress)
    policies = [item for item in manifests if item["kind"] == "NetworkPolicy"]
    if not policies:
        raise SystemExit("No policies rendered.")
    # Copy the chart's security and environment declarations, never application
    # images or credential values. Include forbidden keys as negative controls.
    profiles = {pod["metadata"]["labels"][ROLE]: pod["spec"] for pod in pods(manifests)}
    expected_keys = {
        "api": API_KEYS | SEARCH_KEYS | {"KEYCLOAK_CLIENT_SECRET"},
        "scanner": BASE_KEYS, "cleanup": BASE_KEYS | SEARCH_KEYS | {"KEYCLOAK_SERVICE_SECRET"},
        "web": LOGIN_KEYS | LOGIN_ROUTES | {ANDROID_LINKS},
        "test": set(), "admin": set(), "envoy": set()
    }
    targets = {key: key.split("-")[0] for key in PORTS}
    peers = set(targets.values()) | set(CHECKS)
    namespaces = {role: ingress if role in ("controller", "unrelated") else namespace for role in peers}
    resources = []
    for ns in (namespace, ingress):
        resources.append({"apiVersion": "v1", "kind": "Namespace", "metadata": {
            "name": ns, "labels": {"pod-security.kubernetes.io/enforce": "restricted"}}})
    api_keys = expected_keys["api"] | {"MINIO_ROOT_PASSWORD", "KEYCLOAK_ADMIN_PASSWORD", "UNRELATED"}
    for name, keys in [("illamhelp-api-runtime", api_keys), ("member-login", expected_keys["web"] | {"UNRELATED"})]:
        resources.append({"apiVersion": "v1", "kind": "Secret", "metadata": {"name": name, "namespace": namespace},
                          "stringData": {key: "synthetic" for key in keys}})
    for doc in manifests:
        if doc["kind"] == "ConfigMap" and doc["metadata"]["name"] == APP + "-config":
            doc["metadata"]["namespace"] = namespace
            resources.append(doc)
    for role in sorted(peers):
        ports = [str(port) for key, port in PORTS.items() if targets[key] == role] or ["8000"]
        labels = {INSTANCE: APP if role in profiles else INFRA, ROLE: role}
        if role == "other":
            labels = {INSTANCE: "other-release", ROLE: "test"}
        if role == "controller":
            labels = {"app.kubernetes.io/name": "ingress-nginx", ROLE: role}
        resources.append({
            "apiVersion": "v1", "kind": "Pod",
            "metadata": {"name": role, "namespace": namespaces[role], "labels": labels},
            "spec": {"automountServiceAccountToken": False, "enableServiceLinks": False,
                     "securityContext": {"runAsNonRoot": True, "runAsUser": 10001,
                                         "seccompProfile": {"type": "RuntimeDefault"}},
                     "containers": [{"name": "peer", "image": IMAGE, "imagePullPolicy": "Never",
                                     "command": ["node", "-e", LISTEN, *ports],
                                     "securityContext": {"allowPrivilegeEscalation": False,
                                                         "readOnlyRootFilesystem": True, "capabilities": {"drop": ["ALL"]}},
                                     "resources": {"limits": {"cpu": "250m", "memory": "128Mi"},
                                                   "requests": {"cpu": "10m", "memory": "32Mi"}}}]}
        })
        if role in profiles:
            spec = resources[-1]["spec"]
            profile = profiles[role]
            for key in ("automountServiceAccountToken", "securityContext"):
                spec[key] = profile[key]
            source = profile["containers"][0]
            for key in ("securityContext", "env", "envFrom"):
                if key in source:
                    spec["containers"][0][key] = source[key]
    print(f"Disposable probe namespaces {namespace} and {ingress}", flush=True)
    kube("create", "-f", "-", resources=resources)
    hosts = {}
    for ns in (namespace, ingress):
        kube("wait", "-n", ns, "--for=condition=Ready", "pods", "--all", "--timeout=30s")
        for pod in json.loads(kube("get", "pods", "-n", ns, "-o", "json"))["items"]:
            hosts[pod["metadata"]["name"]] = pod["status"]["podIP"]

    for role, keys in expected_keys.items():
        kube("exec", "-n", namespace, role, "--", "node", "-e", INSPECT,
             json.dumps(sorted(keys), separators=(",", ":")))
    print("Seven workload security contexts and synthetic credential projections verified", flush=True)

    def probe(src):
        yes, no = CHECKS[src]
        targets_and_ports = [[hosts[targets[key]], PORTS[key]] for key in yes + no]
        reply = kube("exec", "-n", namespaces[src], src, "--", "node", "-e", CONNECT,
                     json.dumps(targets_and_ports))
        return json.loads(reply)

    def verify(restricted):
        with ThreadPoolExecutor(max_workers=4) as pool:
            for src, result in zip(CHECKS, pool.map(probe, CHECKS)):
                yes, no = CHECKS[src]
                expected = [True] * len(yes) + [not restricted] * len(no)
                if result != expected:
                    raise RuntimeError(f"Unexpected connectivity from {src} for {yes + no}: {result}")
        print("Restricted paths verified" if restricted else "All positive and negative controls reachable", flush=True)

    verify(False)
    kube("create", "-n", namespace, "-f", "-", resources=policies)
    time.sleep(3)
    verify(True)
    kube("exec", "-n", namespace, "api", "--", "node", "-e",
         "require('node:dns').resolve4('kubernetes.default.svc.cluster.local', err => process.exit(err ? 1 : 0))")
    print(f"{sum(len(x) for x, _ in CHECKS.values())} allowed, {sum(len(x) for _, x in CHECKS.values())} denied. DNS passed.")
    # The operator removes this dedicated kind cluster, including both namespaces.


if __name__ == "__main__":
    run()
