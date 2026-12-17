// TC-DAT-003-A. Only creates and accesses its own loopback PostgreSQL fixture.
// No app credentials, live database configuration or user-supplied paths.
import { spawnSync } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const image = "postgres:18-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71";
const jars = readdirSync("api-java/target").filter(name => name.endsWith(".jar"));
if (jars.length !== 1) throw new Error("Package one API jar first.");
const directory = mkdtempSync(join(tmpdir(), "illamhelp-rotation-"));
const file = name => join(directory, name);
const secret = () => randomBytes(32).toString("hex");
const write = (name, content) => writeFileSync(file(name), content, { mode: 0o600 });
const current = secret(), next = secret(), password = secret();
const keep = randomUUID(), erased = randomUUID();
const field = "phone";
const contact = "+910000001234";
let container;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function run(program, args, options = {}) {
  const result = spawnSync(program, args, { timeout: 60_000, ...options });
  // Subprocess errors can include secrets. Keep all output private.
  check(result.status === 0, "Fixture command failed during " + program);
  return result.stdout;
}

function inside(args, input) {
  return run("docker", ["exec", "-i", container, ...args], { input });
}

function sql(query, db = "postgres") {
  return inside(["psql", "-XqAt", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-d", db], query)
    .toString().trim();
}

function seal(key, plaintext, aad) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  if (aad) cipher.setAAD(aad);
  return Buffer.concat([nonce, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

function open(key, sealed, aad) {
  const cipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12));
  if (aad) cipher.setAAD(aad);
  cipher.setAuthTag(sealed.subarray(-16));
  return Buffer.concat([cipher.update(sealed.subarray(12, -16)), cipher.final()]);
}

const contactKey = material => createHash("sha256").update("illamhelp/profile-contacts\0").update(material).digest();
const binding = id => Buffer.from(id + "\0" + field);

try {
  write("database-password", password);
  write("current", current);
  write("next", next);
  run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
    "-keyout", file("server.key"), "-out", file("database-ca.pem")]);
  container = run("docker", ["run", "--rm", "-d", "-p", "127.0.0.1::5432",
    "-e", "POSTGRES_PASSWORD", image], { env: { ...process.env, POSTGRES_PASSWORD: secret() } })
    .toString().trim();
  for (let n = 0; n < 60; n++) {
    const ready = spawnSync("docker", ["exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]);
    if (ready.status === 0) break;
    await wait(500);
  }
  for (const name of ["server.key", "database-ca.pem"]) {
    inside(["sh", "-c", "umask 077 && cat >/tmp/" + name + " && chown postgres /tmp/" + name],
      readFileSync(file(name)));
  }
  sql(`ALTER SYSTEM SET ssl='on';
       ALTER SYSTEM SET ssl_cert_file='/tmp/database-ca.pem';
       ALTER SYSTEM SET ssl_key_file='/tmp/server.key';
       SELECT pg_reload_conf();
       CREATE ROLE rotation LOGIN PASSWORD '${password}';
       CREATE DATABASE isolated;`);
  sql(readFileSync("infra/db/migrations/V0001__baseline.sql"));
  for (const id of [keep, erased]) {
    const bytes = seal(contactKey(current), Buffer.from(contact), binding(id)).toString("hex");
    sql(`INSERT INTO users(id, role, username) VALUES ('${id}', 'both', '${id}');
         INSERT INTO profiles(user_id, first_name, pii_phone_encrypted)
         VALUES ('${id}', 'Synthetic', decode('${bytes}', 'hex'));`);
  }

  // An independently protected dump predates deletion. Reconcile before releasing the restore.
  const archiveKey = randomBytes(32);
  const dump = inside(["pg_dump", "-U", "postgres", "-Fc", "-Z", "0", "postgres"]);
  check(!dump.includes(contact), "Unexpected plaintext contact in dump");
  const archive = seal(archiveKey, dump);
  dump.fill(0);
  sql(`DELETE FROM users WHERE id='${erased}';`);
  inside(["pg_restore", "-U", "postgres", "-d", "isolated", "--exit-on-error"], open(archiveKey, archive));
  const restored = query => sql(query, "isolated");
  check(restored("SELECT count(*) FROM profiles;") === "2", "Snapshot did not predate erasure");
  restored(`DELETE FROM users WHERE id='${erased}';
            GRANT SELECT, UPDATE ON profiles TO rotation;`);
  const snapshot = () => restored("SELECT edit_token, encode(pii_phone_encrypted,'hex') FROM profiles;");
  const initial = snapshot();
  const port = run("docker", ["port", container, "5432/tcp"]).toString().trim().split(":").at(-1);
  check(/^\d+$/.test(port), "Expected one loopback port");
  function rotate(shouldPass) {
    const result = spawnSync("java", ["-Dloader.main=com.illamhelp.api.profiles.ProfileKeyRotation",
      "-cp", "api-java/target/" + jars[0], "org.springframework.boot.loader.launch.PropertiesLauncher",
      "rotate-profile-contacts"], { timeout: 30_000, env: {
        PATH: process.env.PATH, POSTGRES_USER: "rotation", PROFILE_ROTATION_DIR: directory,
        DATABASE_URL: "jdbc:postgresql://127.0.0.1:" + port + "/isolated"
      } });
    const output = String(result.stdout) + String(result.stderr);
    for (const item of [current, next, password, contact, keep, erased]) {
      check(!output.includes(item), "Unexpected sensitive command output");
    }
    if (shouldPass) {
      check(result.status === 0 && output.includes("Profiles checked 1"), "Rotation did not commit one row");
    } else {
      check(result.status > 0 && output.includes("did not confirm a commit") && snapshot() === initial,
        "Expected a safe failure with unchanged records");
    }
  }
  const cert = readFileSync(file("database-ca.pem"));
  write("database-ca.pem", "");
  rotate(false);
  write("database-ca.pem", cert);
  write("current", secret());
  rotate(false);
  write("current", current);
  rotate(true);
  const [token, hex] = snapshot().split("|");
  check(token !== initial.split("|")[0], "Old profile edits still valid");
  const rotated = Buffer.from(hex, "hex");
  check(open(contactKey(next), rotated, binding(keep)).toString() === contact, "Invalid restored value");
  let denied = false;
  try { open(contactKey(current), rotated, binding(keep)); } catch { denied = true; }
  check(denied, "Retired key can decrypt");
  check(restored(`SELECT count(*) FROM users WHERE id='${erased}';`) === "0", "Erased member restored");
  console.log("PASS · TLS trust failure, lost key, encrypted dump, isolated restore, deletion, rotation and retired key");
} finally {
  try {
    if (container) run("docker", ["stop", "-t", "3", container]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
