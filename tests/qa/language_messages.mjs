import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { checkLocale, compile, digest, load, locales, pseudo, validate } from "../../scripts/language_messages.mjs";

const require = createRequire(import.meta.url);
const ts = require(require.resolve("typescript", { paths: ["./web"] }));
const english = load("packages/shared-types/messages/en-IN.json");
const generated = compile(english, english, "en-IN");

function contract() {
  const issuer = generated.get("infra/keycloak/themes/illamhelp/login/messages/messages_en.properties");
  assert.ok(issuer.includes("doLogIn=" + english.identity.signIn + "\n"));
  assert.ok(issuer.includes("usernameOrEmail=" + english.identity.username + "\n"));
  assert.ok(issuer.includes("languages=" + english.issuer.languageMenu + "\n"));
  const source = digest(english);
  const fixture = pseudo(english, "rtl");
  compile(english, fixture, "ur-IN");
  assert.throws(() => checkLocale(english, { locale: "ur-IN", source, messages: fixture }, "ur-IN"), /synthetic/);
  const sample = { identity: { signIn: "Sign in", username: "Username", password: "Password", reset: "Reset", create: "Register" },
    issuer: { languageMenu: "Languages" } };
  const messages = { identity: { signIn: "साइन इन करें", username: "उपयोगकर्ता नाम", password: "पासवर्ड",
    reset: "रीसेट करें", create: "खाता बनाएँ" }, issuer: { languageMenu: "भाषाएँ" } };
  const hi = checkLocale(sample, { locale: "hi-IN", source: digest(sample), messages }, "hi-IN");
  assert.throws(() => checkLocale(sample, { locale: "hi-IN", source: digest(sample), messages,
    unreviewed: "extra" }, "hi-IN"), /rejected/);
  validate({ demo: { brand: "Use Google with IllamHelp" } },
    { demo: { brand: "IllamHelp पर Google का उपयोग करें" } }, "hi-IN");
  assert.match(hi.get("infra/keycloak/themes/illamhelp/login/messages/messages_hi.properties"), /languages=भाषाएँ/);
  for (const name of ["format", "interpolate", "cardinal", "alertbadge"]) {
    const broken = { ...english, [name]: { label: "Sample" } };
    assert.throws(() => compile(broken, broken, "en-IN"), /namespace/);
  }
  assert.throws(() => checkLocale(english, { locale: "ur-IN", source: "stale", messages: fixture }, "ur-IN"), /stale/);
  assert.throws(() => validate(english, english, "en_US"), /locale/);
  assert.throws(() => validate(english, english, "ur-IN"), /untranslated/);
  for (const change of [
    m => delete m.deletionRecovery, m => m.deletion.confirm = "Type delete to confirm",
    m => m.deletion.confirm = "Use DELETE or DELETE", m => m.deletion.confirm = "Type XDELETE",
    m => m.deletion.confirm = "हटाएँDELETE", m => m.deletion.confirm = "DELETEنا",
    m => m.identity.google = "Sign in with a provider", m => m.identity.facebook = "Continue with Google",
    m => m.identity.choose = "Choose how to sign in to Illamhelp.",
    m => m.deletion.webTitle = "IllamHelp IllamHelp",
    m => delete m.staff, m => delete m.identity.password, m => m.identity.unused = "extra",
    m => m.alerts.unread = "{name}", m => m.alerts.unread = "{count} {count}",
    m => m.alerts.unread = "{count} {extra}", m => delete m.alertBadge.description.one,
    m => m.alertBadge.description.few = "{count}", m => m.identity.password = "<b>example</b>",
    m => m.identity.password = "Unclosed {example", m => m.identity.password = "%s",
    m => m.identity.password = "%1$s", m => m.identity.password = "Value %2$d", m => m.identity.password = "%@",
    m => m.identity.password = " ", m => m.identity.password = "name\u202E",
    m => m.deletion.webSummary = "\u200b\u200d", m => m.identity.signIn = "\u2060"
  ]) {
    const broken = structuredClone(english);
    change(broken);
    assert.throws(() => compile(english, broken, "en-IN"), /rejected/);
  }
  const valid = { test: { mixed: "{name} has {count} requests" } };
  validate(valid, { test: { mixed: "{count} · {name}" } }, "ur-IN");
  for (const tag of locales) {
    const forms = Object.fromEntries(new Intl.PluralRules(tag).resolvedOptions().pluralCategories.map(
      category => [category, "{count} · " + category]
    ));
    validate({ demo: { plural: english.alertBadge.description } }, { demo: { plural: forms } }, tag);
  }
}

// Only compile our validated fixture modules. Never load user-supplied scripts or dynamic markup.
function exercise(modules, check) {
  const folder = mkdtempSync(join(tmpdir(), "illamhelp-messages-"));
  try {
    const format = readFileSync("packages/shared-types/src/messages/format.ts", "utf8");
    for (const [path, source] of [...modules, ["format.ts", format]]) {
      if (!path.endsWith(".ts")) continue;
      const compiled = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        reportDiagnostics: true
      });
      assert.deepEqual(compiled.diagnostics, []);
      writeFileSync(join(folder, basename(path, ".ts") + ".js"), compiled.outputText);
    }
    check(name => require(join(folder, name + ".js")));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function format() {
  exercise(generated, get => {
    const { alerts } = get("alerts");
    const { alertBadge } = get("alertBadge");
    for (const count of [0, 1, 2, 21, 1_000_001]) {
      assert.equal(alerts.unread({ count }), count + " unread");
      assert.equal(alertBadge.description({ count }), count + (count === 1 ? " unread alert" : " unread alerts"));
    }
    const { interpolate, cardinal } = get("format");
    const plurals = Intl.PluralRules;
    try {
      Intl.PluralRules = undefined;
      assert.equal(alertBadge.description({ count: 1 }), "1 unread alert");
      assert.equal(alertBadge.description({ count: 21 }), "21 unread alerts");
      assert.throws(() => cardinal("ur-IN", { other: "x" }, { count: 2 }), /^Error: MESSAGE_UNAVAILABLE$/);
    } finally {
      Intl.PluralRules = plurals;
    }
    const name = "അനു علی A$&{name}";
    assert.equal(interpolate("ur-IN", "⟦{name}⟧", { name }), "⟦\u2068" + name + "\u2069⟧");
    assert.equal(interpolate("en-IN", "{count} · {name}", { name, count: 21 }), "21 · \u2068" + name + "\u2069");
    assert.equal(interpolate("en-IN", "{name}", { name: "S\u202Eam" }), "\u2068Sam\u2069");
    for (const count of [-1, 0.5, NaN, Infinity, "1", undefined]) {
      assert.throws(() => alertBadge.description({ count }), /^Error: MESSAGE_UNAVAILABLE$/);
    }
    assert.throws(() => interpolate("en-IN", "{name}", { other: name }), /^Error: MESSAGE_UNAVAILABLE$/);
    assert.throws(() => cardinal("en-IN", { other: "x" }, { count: 1 }), /^Error: MESSAGE_UNAVAILABLE$/);
  });
}

function deletion() {
  exercise(generated, get => {
    const { readDeletion } = get("deletionRecovery");
    const { deletion } = get("deletion");
    assert.deepEqual(readDeletion(deletion), english.deletion);
    for (const missing of [null, undefined, "", true, [], {}, { ...deletion, extra: "test" }]) {
      assert.equal(readDeletion(missing), null);
    }
    for (const key of Object.keys(deletion)) {
      const incomplete = { ...deletion };
      delete incomplete[key];
      assert.equal(readDeletion(incomplete), null);
      for (const value of [null, " ", "private-marker", ["private-marker"]]) {
        assert.equal(readDeletion({ ...deletion, [key]: value }), null);
      }
    }
    // A stale, otherwise valid resource from another build must also be rejected.
    const old = structuredClone(english);
    old.deletion.webBookings = "Previous terms.";
    exercise(compile(old, old, "en-IN"), prior => {
      assert.equal(readDeletion(prior("deletion").deletion), null);
    });
    assert.deepEqual(readDeletion(deletion), english.deletion);
  });
}

function stress() {
  for (const direction of ["long", "rtl"]) {
    const fixture = pseudo(english, direction);
    exercise(compile(english, fixture, "en-IN"), get => {
      assert.deepEqual(get("deletionRecovery").readDeletion(get("deletion").deletion), fixture.deletion);
      for (const namespace of Object.keys(english)) {
        assert.deepEqual(Object.keys(get(namespace)[namespace]), Object.keys(english[namespace]));
        for (const value of Object.values(get(namespace)[namespace])) {
          const text = typeof value === "string" ? value : value({ count: 21 });
          assert.match(text, direction === "long" ? /ø+⟧$/ : /^اختبار ⟦/);
          assert.doesNotMatch(text, /[{}]/);
        }
      }
    });
  }
}

({ contract, format, deletion, pseudo: stress })[process.argv[2]]();
