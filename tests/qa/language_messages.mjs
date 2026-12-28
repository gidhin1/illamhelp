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
const login = "charts/illamhelp-local-infra/files/keycloak/themes/illamhelp/login";
const staffWorkspaces = ["staffDashboard", "staffTools", "staffAudit", "staffModeration", "staffVerification"];

function contract() {
  assert.equal(generated.get(login + "/theme.properties"), "parent=keycloak.v2\n");
  const issuer = generated.get(login + "/messages/messages_en.properties");
  assert.ok(issuer.includes("doLogIn=" + english.identity.signIn + "\n"));
  assert.ok(issuer.includes("usernameOrEmail=" + english.identity.username + "\n"));
  assert.ok(issuer.includes("languages=" + english.issuer.languageMenu + "\n"));
  assert.ok(issuer.includes("missingUsernameMessage=" + english.identity.missingUser + "\n"));
  for (const property of ["expiredActionMessage", "expiredActionTokenNoSessionMessage", "expiredActionTokenSessionExistsMessage"]) {
    assert.ok(issuer.includes(property + "=" + english.issuer.invalidLink + "\n"));
  }
  for (const key of Object.keys(english.issuer)) {
    const incomplete = structuredClone(english);
    delete incomplete.issuer[key];
    assert.throws(() => compile(incomplete, incomplete, "en-IN"), /missing issuer instructions/);
  }
  const unmapped = { ...english, issuer: { ...english.issuer, extra: "Unmapped" } };
  assert.throws(() => compile(unmapped, unmapped, "en-IN"), /issuer keys/);
  const broken = structuredClone(english);
  delete broken.issuer;
  assert.throws(() => compile(broken, broken, "en-IN"), /issuer/);
  for (const checkEmail of ["Account {username}", "Reset\\nextra=leaked", "Reset\nextra=leaked", "{0}", ""]) {
    const unsafe = { ...english, issuer: { ...english.issuer, checkEmail } };
    assert.throws(() => compile(unsafe, unsafe, "en-IN"), /rejected/);
  }
  const quoted = { ...english, issuer: { ...english.issuer, passwordMismatch: "Passwords don't match." } };
  assert.ok(compile(quoted, quoted, "en-IN").get(login + "/messages/messages_en.properties")
    .includes("notMatchPasswordMessage=Passwords don''t match.\n"));
  const source = digest(english);
  const fixture = pseudo(english, "rtl");
  compile(english, fixture, "ur-IN");
  assert.throws(() => checkLocale(english, { locale: "ur-IN", source, messages: fixture }, "ur-IN"), /synthetic/);
  const sample = { identity: { signIn: "Sign in", username: "Username", password: "Password", reset: "Reset", create: "Register",
    missingUser: "Enter a username", invalidCredentials: "Check your details" }, identityRecovery: { title: "Unavailable" },
    issuer: english.issuer };
  const messages = { identity: { signIn: "साइन इन करें", username: "उपयोगकर्ता नाम", password: "पासवर्ड",
    reset: "रीसेट करें", create: "खाता बनाएँ", missingUser: "उपयोगकर्ता नाम लिखें", invalidCredentials: "अपनी जानकारी जाँचें" },
    identityRecovery: { title: "उपलब्ध नहीं है" }, issuer: {
      languageMenu: "भाषाएँ", resetTitle: "पासवर्ड रीसेट करें", resetInstructions: "अपना नाम या ईमेल लिखें।",
      continueAction: "आगे बढ़ें", backToSignIn: "साइन इन पर लौटें", checkEmail: "अपना ईमेल देखें।",
      mailUnavailable: "बाद में फिर कोशिश करें।", choosePassword: "नया पासवर्ड चुनें", newPassword: "नया पासवर्ड",
      confirmPassword: "पासवर्ड की पुष्टि करें", passwordMismatch: "दोनों पासवर्ड एक जैसे होने चाहिए।",
      signOutOthers: "दूसरे डिवाइस से साइन आउट करें", passwordChanged: "पासवर्ड बदल गया है।",
      invalidLink: "यह लिंक अब काम नहीं करता। नया लिंक पाने के लिए ऐप पर लौटें।"
    } };
  const hi = checkLocale(sample, { locale: "hi-IN", source: digest(sample), messages }, "hi-IN");
  assert.throws(() => checkLocale(sample, { locale: "hi-IN", source: digest(sample), messages,
    unreviewed: "extra" }, "hi-IN"), /rejected/);
  validate({ demo: { brand: "Use Google with IllamHelp" } },
    { demo: { brand: "IllamHelp पर Google का उपयोग करें" } }, "hi-IN");
  assert.match(hi.get(login + "/messages/messages_hi.properties"), /languages=भाषाएँ/);
  assert.match(hi.get(login + "/messages/messages_hi.properties"), /emailForgotTitle=पासवर्ड रीसेट करें/);
  // Preserve conjunct controls, combining marks and valid supplementary characters in actual output.
  const joined = "क्\u200Dष क्\u200Cष 📩";
  const joinedCopy = { ...messages, identity: { ...messages.identity, signIn: joined } };
  const files = compile(sample, joinedCopy, "hi-IN");
  assert.ok(files.get(login + "/messages/messages_hi.properties").includes("doLogIn=" + joined + "\n"));
  assert.ok(files.get("packages/shared-types/src/messages/identity.ts").includes(JSON.stringify(joined)));
  for (const signIn of ["Sign in\u200B", "S\u200Dign in", "Sign\u00A0 in", "ＳＩＧＮ IN", "Sign\u2800 in"]) {
    const changed = { ...messages, identity: { ...messages.identity, signIn } };
    assert.throws(() => compile(sample, changed, "hi-IN"), /untranslated/);
  }
  const plural = { demo: { count: english.alertBadge.description } };
  assert.throws(() => validate(plural, { demo: { count: {
    one: "{count} सूचना", other: plural.demo.count.one + "\u2060"
  } } }, "hi-IN"), /untranslated/);
  for (const name of ["format", "interpolate", "cardinal", "alertbadge"]) {
    const broken = { ...english, [name]: { label: "Sample" } };
    assert.throws(() => compile(broken, broken, "en-IN"), /namespace/);
  }
  assert.throws(() => checkLocale(english, { locale: "ur-IN", source: "stale", messages: fixture }, "ur-IN"), /stale/);
  assert.throws(() => validate(english, english, "en_US"), /locale/);
  assert.throws(() => validate(english, english, "ur-IN"), /untranslated/);
  for (const key of ["readTerms", "readPrivacy", "accept", "finish"]) {
    const incomplete = structuredClone(english);
    delete incomplete.onboarding[key];
    assert.throws(() => compile(incomplete, incomplete, "en-IN"), /missing setup consent/);
  }
  for (const key of ["terms", "privacy", "accept", "title", "creating", "memberIdHint", "passwordHint"]) {
    const incomplete = structuredClone(english);
    delete incomplete.registration[key];
    assert.throws(() => compile(incomplete, incomplete, "en-IN"), /missing registration instructions/);
  }
  for (const [group, key] of [["identity", "password"], ["identity", "invalidCredentials"], ["staff", "authenticator"],
    ["staff", "invalidCode"], ["nativeIdentity", "restoreError"]]) {
    const incomplete = structuredClone(english);
    delete incomplete[group][key];
    assert.throws(() => compile(incomplete, incomplete, "en-IN"), /missing sign-in instructions/);
  }
  for (const name of ["onboarding", "onboardingRecovery", "deletion", "deletionRecovery",
    "registration", "registrationRecovery", "identity", "identityRecovery", "staff", "staffRecovery",
    "nativeIdentity", "nativeIdentityRecovery"]) {
    const unpaired = structuredClone(english);
    delete unpaired[name];
    assert.throws(() => compile(unpaired, unpaired, "en-IN"), /incomplete/);
  }
  for (const change of [
    m => delete m.deletionRecovery, m => m.deletion.confirm = "Type delete to confirm",
    m => m.deletion.confirm = "Use DELETE or DELETE", m => m.deletion.confirm = "Type XDELETE",
    m => m.deletion.confirm = "हटाएँDELETE", m => m.deletion.confirm = "DELETEنا",
    m => m.deletion.confirm = "A\u200DDELETE", m => m.deletion.confirm = "DELETE\u200Bنا",
    m => m.deletion.confirm = "Use DELETE or DE\u200CLETE", m => m.identity.google = "A\u2060Google",
    m => m.identity.google = "Sign in with a provider", m => m.identity.facebook = "Continue with Google",
    m => m.identity.choose = "Choose how to sign in to Illamhelp.",
    m => m.deletion.webTitle = "IllamHelp IllamHelp",
    m => delete m.staff, m => delete m.identity.password, m => m.identity.unused = "extra",
    m => m.alerts.unread = "{name}", m => m.alerts.unread = "{count} {count}",
    m => m.staffTools.visible = "{count} of {count}",
    m => delete m.jobRecovery, m => delete m.jobBooking.cancelPrompt,
    m => m.jobCommon.matchPlace = "{match} {address}", m => m.jobCommon.applyFor = "Apply",
    m => m.jobDetails.applicantTotal.one = "{count}", m => m.jobDetails.shortlistedTotal.other = "{shown}",
    m => m.staffModeration.queueCount.one = "Showing {shown} upload",
    m => m.staffVerification.showing.other = "Showing {displayed} of {count} requests",
    m => m.alerts.unread = "{count} {extra}", m => delete m.alertBadge.description.one,
    m => m.alertBadge.description.few = "{count}", m => m.identity.password = "<b>example</b>",
    m => m.identity.password = "Unclosed {example", m => m.identity.password = "%s",
    m => m.identity.password = "%1$s", m => m.identity.password = "Value %2$d", m => m.identity.password = "%@",
    m => m.identity.password = " ", m => m.identity.password = "name\u202E",
    m => m.deletion.webSummary = "\u200b\u200d", m => m.identity.signIn = "\u2060",
    m => m.identity.signIn = "\u0301\u2800\u200C", m => m.identity.signIn = "\u0600",
    m => m.identity.signIn = "Sign\u2028in", m => m.identity.signIn = "Sign\u2029in",
    m => m.identity.signIn = "Sign\uD800 in", m => m.deletion.review = "\uDC00"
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
    const name = "അനു علی 🪷 A$&{name}";
    assert.equal(interpolate("ur-IN", "⟦{name}⟧", { name }), "⟦\u2068" + name + "\u2069⟧");
    assert.equal(interpolate("en-IN", "{count} · {name}", { name, count: 21 }), "21 · \u2068" + name + "\u2069");
    assert.equal(interpolate("en-IN", "{name}", { name: "S\u202Eam" }), "\u2068Sam\u2069");
    assert.equal(interpolate("ml-IN", "{name}", { name: "ക്\u200Dഷ" }), "\u2068ക്\u200Dഷ\u2069");
    const unavailable = /^Error: MESSAGE_UNAVAILABLE$/;
    for (const value of ["\u202e", "\u200b\u200d", "\u2066 \u2069", "A\nB", "A\u2029B", "\ud800"]) {
      assert.throws(() => interpolate("ur-IN", "{name}", { name: value }), unavailable);
    }
    for (const template of [null, {}, "", "   ", "{Name}", "{name", "{{name}}", "{name}}"]) {
      assert.throws(() => interpolate("en-IN", template, { name }), unavailable);
    }
    assert.throws(() => interpolate("en-IN", "{name}", { name, extra: "hidden" }), unavailable);
    assert.throws(() => interpolate("en-IN", "{name}", Object.create({ name })), unavailable);
    for (const forms of [undefined, {}, { one: "{count}" }, { other: "x" }, { one: "one", other: "other" },
      { one: "{count}", other: "{count}", extra: "{count}" }, Object.create({ one: "{count}", other: "{count}" })]) {
      for (const count of [1, 2]) assert.throws(() => cardinal("en-IN", forms, { count }), unavailable);
    }
    assert.throws(() => alertBadge.description(Object.create({ count: 2 })), unavailable);
    for (const count of [-1, 0.5, NaN, Infinity, "1", undefined]) {
      assert.throws(() => alertBadge.description({ count }), /^Error: MESSAGE_UNAVAILABLE$/);
    }
    assert.throws(() => interpolate("en-IN", "{name}", { other: name }), /^Error: MESSAGE_UNAVAILABLE$/);
  });
}

function integers() {
  const samples = [...Array(201).keys(), 1_000_001, 1_234_567_890, Number.MAX_SAFE_INTEGER];
  const forms = { one: "one {count}", other: "other {count}" };
  const runtime = globalThis.Intl;
  for (const locale of locales) {
    assert.deepEqual(Intl.PluralRules.supportedLocalesOf([locale]), [locale]);
    assert.deepEqual(Intl.NumberFormat.supportedLocalesOf([locale]), [locale]);
    const rules = new Intl.PluralRules(locale);
    assert.deepEqual(rules.resolvedOptions().pluralCategories.sort(), ["one", "other"]);
    const numbers = new Intl.NumberFormat(locale, { useGrouping: false });
    const fixture = pseudo(english, "long");
    fixture.alertBadge.description = forms;
    fixture.alerts.unread = "read {count}";
    fixture.jobDetails.uploaded = forms;
    fixture.staffTools.visible = "total {count} / visible {shown}";
    fixture.staffVerification.showing = { one: "one {count} / {shown}", other: "other {count} / {shown}" };
    fixture.staffModeration.queueCount = { one: "one {shown} / {count}", other: "other {shown} / {count}" };
    fixture.jobDetails.applicantTotal = fixture.staffModeration.queueCount;
    fixture.jobDetails.shortlistedTotal = fixture.staffVerification.showing;
    exercise(compile(english, fixture, locale), get => {
      try {
        globalThis.Intl = undefined;
        const { alertBadge } = get("alertBadge");
        const { alerts } = get("alerts");
        const { visible } = get("staffTools").staffTools;
        const { showing } = get("staffVerification").staffVerification;
        const { applicantTotal, shortlistedTotal, uploaded } = get("jobDetails").jobDetails;
        const { queueCount } = get("staffModeration").staffModeration;
        const { cardinal, interpolate } = get("format");
        for (const count of samples) {
          const digits = numbers.format(count);
          assert.equal(alertBadge.description({ count }), rules.select(count) + " " + digits, locale);
          assert.equal(uploaded({ count }), rules.select(count) + " " + digits, locale);
          assert.equal(alerts.unread({ count }), "read " + digits, locale);
          // Plural selection follows the total, even when just one row is visible.
          for (const shown of [Math.min(count, 1), count]) {
            const rows = numbers.format(shown);
            assert.equal(visible({ shown, count }), "total " + digits + " / visible " + rows, locale);
            assert.equal(showing({ shown, count }), rules.select(count) + " " + digits + " / " + rows, locale);
            assert.equal(applicantTotal({ shown, count }), queueCount({ shown, count }), locale);
            assert.equal(shortlistedTotal({ shown, count }), showing({ shown, count }), locale);
            assert.equal(queueCount({ shown, count }), rules.select(count) + " " + rows + " / " + digits, locale);
          }
        }
        const invalid = [-1, 0.25, Infinity, NaN, 2 ** 53, "1", null, undefined];
        for (const count of invalid) {
          assert.throws(() => alertBadge.description({ count }), /^Error: MESSAGE_UNAVAILABLE$/);
          assert.throws(() => alerts.unread({ count }), /^Error: MESSAGE_UNAVAILABLE$/);
        }
        for (const render of [visible, showing, queueCount, applicantTotal, shortlistedTotal]) {
          for (const args of [
            { count: 2 }, { shown: 1 }, { count: 2, shown: 1, extra: "private-marker" },
            Object.assign(Object.create({ shown: 1 }), { count: 2 }),
            ...invalid.flatMap(value => [{ count: 2, shown: value }, { count: value, shown: 1 }])
          ]) assert.throws(() => render(args), /^Error: MESSAGE_UNAVAILABLE$/);
        }
        for (const bad of ["__proto__", "constructor", "en", "en-US", "mr-IN-u-nu-latn", "ar-IN", null]) {
          assert.throws(() => cardinal(bad, forms, { count: 1 }), /^Error: MESSAGE_UNAVAILABLE$/);
          assert.throws(() => interpolate(bad, "{count}", { count: 2 }), /^Error: MESSAGE_UNAVAILABLE$/);
        }
      } finally {
        globalThis.Intl = runtime;
      }
    });
  }
}

function sensitive() {
  exercise(generated, get => {
    for (const name of [...staffWorkspaces, "jobCommon", "jobLists", "jobDetails", "jobBooking", "jobNative"]) {
      const current = get(name)[name];
      const { matchesPackagedText } = get(name);
      assert.equal(matchesPackagedText(current), true);
      for (const invalid of [null, undefined, "", [], {}, { ...current, extra: "private-marker" }]) {
        assert.equal(matchesPackagedText(invalid), false);
      }
      for (const [key, message] of Object.entries(current)) {
        const incomplete = { ...current };
        delete incomplete[key];
        assert.equal(matchesPackagedText(incomplete), false);
        // A different formatter cannot inherit the trust of the generated one.
        const replacement = typeof message === "function" ? args => message(args) : "private-marker";
        assert.equal(matchesPackagedText({ ...current, [key]: replacement }), false);
      }
    }
  });
  for (const [name, reader, changed] of [
    ["deletion", "readDeletion", "webBookings"], ["onboarding", "readOnboarding", "accept"],
    ["registration", "readRegistration", "accept"], ["identity", "readIdentity", "password"],
    ["staff", "readStaff", "invalidCode"], ["nativeIdentity", "readNativeIdentity", "restoreError"]
  ]) exercise(generated, get => {
    const read = get(name + "Recovery")[reader];
    const current = get(name)[name];
    assert.deepEqual(read(current), english[name]);
    for (const missing of [null, undefined, "", true, [], {}, { ...current, extra: "test" }]) {
      assert.equal(read(missing), null);
    }
    for (const key of Object.keys(current)) {
      const incomplete = { ...current };
      delete incomplete[key];
      assert.equal(read(incomplete), null);
      for (const value of [null, " ", "private-marker", ["private-marker"]]) {
        assert.equal(read({ ...current, [key]: value }), null);
      }
    }
    // A stale, otherwise valid resource from another build must also be rejected.
    const old = structuredClone(english);
    old[name][changed] = "Previous terms.";
    exercise(compile(old, old, "en-IN"), prior => {
      assert.equal(read(prior(name)[name]), null);
    });
    assert.deepEqual(read(current), english[name]);
  });
}

function stress() {
  for (const direction of ["long", "rtl"]) {
    const fixture = pseudo(english, direction);
    exercise(compile(english, fixture, direction === "rtl" ? "ur-IN" : "en-IN"), get => {
      for (const name of ["identity", "nativeIdentity", "staff", "registration", "onboarding", "deletion"]) {
        const read = get(name + "Recovery")["read" + name[0].toUpperCase() + name.slice(1)];
        assert.deepEqual(read(get(name)[name]), fixture[name]);
        assert.equal(read(english[name]), null);
      }
      for (const namespace of Object.keys(english)) {
        assert.deepEqual(Object.keys(get(namespace)[namespace]), Object.keys(english[namespace]));
        if (staffWorkspaces.includes(namespace)) {
          assert.equal(get(namespace).matchesPackagedText(get(namespace)[namespace]), true);
          assert.equal(get(namespace).matchesPackagedText(english[namespace]), false);
        }
        for (const [key, value] of Object.entries(get(namespace)[namespace])) {
          const source = english[namespace][key];
          const template = typeof source === "string" ? source : source.other;
          const args = Object.fromEntries(Array.from(template.matchAll(/\{([a-z][A-Za-z0-9]*)\}/g),
            ([, name]) => [name, name === "count" ? 21 : name === "shown" ? 3 : "علی A-1"]));
          const text = typeof value === "string" ? value : value(args);
          assert.match(text, direction === "long" ? /ø+⟧$/ : /^اختبار ⟦/);
          assert.doesNotMatch(text, /[{}]/);
        }
      }
    });
  }
}

({ contract, format, integers, sensitive, pseudo: stress })[process.argv[2]]();
