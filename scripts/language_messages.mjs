// Build plain-text modules. Secrets, runtime inputs and reviewed material never enter the build log.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buffer } from "node:stream/consumers";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = "packages/shared-types/messages";
const output = "packages/shared-types/src/messages";
const login = "charts/illamhelp-local-infra/files/keycloak/themes/illamhelp/login";
const issuer = login + "/messages";
const issuerKeys = {
  doLogIn: ["identity", "signIn"], usernameOrEmail: ["identity", "username"], password: ["identity", "password"],
  doForgotPassword: ["identity", "reset"], doRegister: ["identity", "create"], languages: ["issuer", "languageMenu"],
  emailForgotTitle: ["issuer", "resetTitle"], emailInstruction: ["issuer", "resetInstructions"],
  // Keycloak also uses this button on password update and other forms.
  doSubmit: ["issuer", "continueAction"], backToLogin: ["issuer", "backToSignIn"],
  missingUsernameMessage: ["identity", "missingUser"], invalidUserMessage: ["identity", "invalidCredentials"],
  emailSentMessage: ["issuer", "checkEmail"],
  emailSendErrorMessage: ["issuer", "mailUnavailable"], updatePasswordTitle: ["issuer", "choosePassword"],
  passwordNew: ["issuer", "newPassword"], passwordConfirm: ["issuer", "confirmPassword"],
  notMatchPasswordMessage: ["issuer", "passwordMismatch"], logoutOtherSessions: ["issuer", "signOutOthers"],
  accountPasswordUpdatedMessage: ["issuer", "passwordChanged"],
  expiredActionMessage: ["issuer", "invalidLink"],
  expiredActionTokenNoSessionMessage: ["issuer", "invalidLink"],
  expiredActionTokenSessionExistsMessage: ["issuer", "invalidLink"]
};
export const locales = "en-IN hi-IN bn-IN mr-IN te-IN ta-IN gu-IN ur-IN kn-IN or-IN ml-IN".split(" ");
const invalid = (reason) => { throw new Error("Message catalogue rejected: " + reason); };
const object = value => value && typeof value === "object" && !Array.isArray(value);
const same = (left, right) => JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
const key = value => /^[a-z][A-Za-z0-9]*$/.test(value) && !["constructor", "prototype"].includes(value);
const slot = /\{([a-z][A-Za-z0-9]*)\}/g;
// Compare visible content only. Keep script joiners and the original spelling in delivery files.
const invisible = /[\p{Default_Ignorable_Code_Point}\p{Cf}\u2800]/gu;
const comparable = text => text.replace(invisible, "").normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();

function slots(text) {
  // A mark without a base is not a label. Reject isolated surrogates before writing UTF-8.
  if (typeof text !== "string" || !text.replace(invisible, "").replace(/\p{M}/gu, "").trim() ||
      text.trim() !== text ||
      /[<>\\\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]|\$\{|&(?:#\d+|lt|gt);|%(?:\d+\$)?[sd@]|\[\[|\]\]/u.test(text) ||
      /[{}]/.test(text.replace(slot, ""))) invalid("unsafe or empty text");
  return Array.from(text.matchAll(slot), match => match[1]);
}

// These names and commands are literal even when a translation reorders the sentence.
const protectedWords = new Set(["IllamHelp", "Google", "Facebook", "DELETE"]);
function literals(text) {
  // A hidden character cannot split a protected word or create a false word boundary.
  const words = text.match(/[\p{L}\p{M}\p{N}\p{Pc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]+/gu) ?? [];
  return words.filter(word => {
    if (protectedWords.has(word)) return true;
    if (protectedWords.has(word.replace(invisible, ""))) invalid("protected wording changed");
    return false;
  });
}

function categories(locale) {
  if (!locales.includes(locale) || !Intl.PluralRules.supportedLocalesOf(locale).length) invalid("unsupported locale");
  return new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
}

export function validate(reference, target, locale) {
  const forms = categories(locale);
  if (!object(target) || !same(Object.keys(reference), Object.keys(target))) invalid("namespaces");
  const names = new Set(["format", "cardinal", "interpolate"]);
  for (const [name, entries] of Object.entries(reference)) {
    // A feature must never overwrite the formatter, even on case-insensitive volumes.
    if (names.has(name.toLowerCase())) invalid("reserved or duplicate namespace");
    names.add(name.toLowerCase());
    const values = target[name];
    if (!key(name) || !object(entries) || !Object.keys(entries).length || !object(values) ||
        !same(Object.keys(entries), Object.keys(values))) invalid("missing or stale keys");
    for (const [id, original] of Object.entries(entries)) {
      if (!key(id)) invalid("key syntax");
      const translated = values[id];
      const plural = object(original);
      const referenceMessage = plural ? original.other : original;
      const args = slots(referenceMessage);
      if (plural && (!object(translated) || !same(Object.keys(translated), forms) || !args.includes("count"))) {
        invalid("incomplete plural");
      }
      for (const message of plural ? Object.values(translated) : [translated]) {
        if (!same(args, slots(message))) invalid("placeholder mismatch");
        if (!same(literals(referenceMessage), literals(message))) invalid("protected wording changed");
        if (locale !== "en-IN" && (plural ? Object.values(original) : [original])
          .some(value => comparable(value) === comparable(message))) {
          invalid("untranslated source");
        }
      }
    }
  }
}

export function pseudo(reference, direction) {
  function visit(value) {
    if (object(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, visit(v)]));
    return direction === "rtl" ? "اختبار ⟦" + value + "⟧" : "⟦" + value + " " + "ø".repeat(value.length) + "⟧";
  }
  return visit(reference);
}

function moduleSource(name, entries, locale) {
  const fields = [];
  const helpers = new Set();
  for (const [id, value] of Object.entries(entries)) {
    const plural = object(value);
    const names = [...new Set(slots(plural ? value.other : value))];
    const content = JSON.stringify(value);
    if (!names.length) {
      fields.push("  " + id + ": " + content);
      continue;
    }
    const helper = plural ? "cardinal" : "interpolate";
    helpers.add(helper);
    const signature = names.map(n => n + ": " + (n === "count" || n === "shown" ? "number" : "string")).join("; ");
    fields.push("  " + id + ": (args: { " + signature + " }) => " + helper +
      "(" + JSON.stringify(locale) + ", " + content + ", args)");
  }
  const banner = "// Generated by scripts/language_messages.mjs from " + locale + ".\n";
  const imports = helpers.size ? 'import { ' + [...helpers].join(", ") + ' } from "./format";\n' : "";
  const source = banner + imports + "export const " + name + " = {\n" + fields.join(",\n") + "\n} as const;\n";
  if (!["staffDashboard", "staffTools", "staffAudit", "staffVerification", "staffModeration", "staffSafety", "jobLists", "jobDetails", "jobCommon", "jobBooking", "jobNative"].includes(name)) {
    return source;
  }
  // Keep the original typed functions as well as the labels. Checking the
  // reference never evaluates a replaced formatter with private evidence.
  return source + (name === "staffTools" ? `export const staffLocale = "${locale}";\n` : name === "jobCommon" ? `export const jobLocale = "${locale}";\n` : "") + `
const packaged: Readonly<Record<string, unknown>> = Object.freeze({ ...${name} });
export function matchesPackagedText(resource: unknown): boolean {
  if (!resource || typeof resource !== "object") return false;
  const values = Object.entries(resource);
  return values.length === Object.keys(packaged).length &&
    values.every(([key, value]) => Object.prototype.hasOwnProperty.call(packaged, key) && packaged[key] === value);
}
`;

}

// Keep this check in the recovery module, independent of the active resource.
// Plain string equality works offline on Hermes and web. This binds
// controls to the packaged wording. Human approval is a separate release check.
function resourceGuard(name, entries) {
  const type = name[0].toUpperCase() + name.slice(1);
  const signInKeys = {
    identity: ["signIn", "username", "password", "create", "reset", "invalidCredentials"],
    staff: ["authenticator", "codeHint", "invalidCode", "invalidCredentials"],
    nativeIdentity: ["instructions", "restoreError", "hostedError"]
  };
  if (Object.hasOwn(signInKeys, name) && signInKeys[name].some(id => typeof entries[id] !== "string")) {
    invalid("missing sign-in instructions");
  }
  // The exact command must remain a standalone token in every script.
  if (name === "deletion" && (typeof entries.confirm !== "string" ||
      literals(entries.confirm).filter(word => word === "DELETE").length !== 1)) invalid("missing confirmation");
  if (name === "onboarding" &&
      ["readTerms", "readPrivacy", "accept", "finish"].some(id => typeof entries[id] !== "string")) {
    invalid("missing setup consent");
  }
  if (name === "registration" &&
      ["terms", "privacy", "accept", "title", "creating", "memberIdHint", "passwordHint"]
        .some(id => typeof entries[id] !== "string")) invalid("missing registration instructions");
  const checks = [];
  for (const [id, value] of Object.entries(entries)) {
    if (typeof value !== "string" || slots(value).length) invalid("sensitive text");
    checks.push("    copy." + id + " === " + JSON.stringify(value));
  }
  return [
    "",
    `type ${type}Text = typeof import("./${name}").${name};`,
    `export function read${type}(resource: ${type}Text | undefined): ${type}Text | null {`,
    "  if (!resource || typeof resource !== \"object\") return null;",
    "  const copy = { ...resource };",
    "  return Object.keys(copy).length === " + checks.length + " &&",
    checks.join(" &&\n") + " ? copy : null;",
    "}",
    ""
  ].join("\n");
}

export function compile(reference, target, locale) {
  validate(reference, target, locale);
  const guards = new Map();
  for (const name of ["deletion", "onboarding", "registration", "identity", "staff", "nativeIdentity"]) {
    const recovery = name + "Recovery";
    if (!!target[name] !== !!target[recovery]) invalid("incomplete " + name + " resources");
    if (target[name]) guards.set(recovery, resourceGuard(name, target[name]));
  }
  const files = new Map();
  for (const [name, entries] of Object.entries(target)) {
    const check = guards.get(name) ?? "";
    files.set(output + "/" + name + ".ts", moduleSource(name, entries, locale) + check);
  }
  const properties = Object.entries(issuerKeys).map(([remote, [group, id]]) => {
    const value = target[group]?.[id];
    if (typeof value !== "string") invalid("missing issuer instructions");
    if (slots(value).length) invalid("issuer placeholder");
    return remote + "=" + value.replaceAll("'", "''");
  });
  const mapped = Object.values(issuerKeys).filter(([group]) => group === "issuer").map(([, id]) => id);
  if (!same(new Set(mapped), Object.keys(target.issuer))) invalid("unmapped issuer keys");
  files.set(login + "/theme.properties", "parent=keycloak.v2\n");
  files.set(issuer + "/messages_" + locale.split("-")[0] + ".properties", properties.join("\n") + "\n");
  return files;
}

export function digest(reference) {
  return createHash("sha256").update(JSON.stringify(reference)).digest("hex");
}

export function checkLocale(reference, translation, tag) {
  if (!object(translation) || !same(Object.keys(translation), ["locale", "source", "messages"]) ||
      translation.locale !== tag || translation.source !== digest(reference)) {
    invalid("stale source or locale");
  }
  if (/[⟦⟧]/u.test(JSON.stringify(translation.messages))) invalid("synthetic resource");
  return compile(reference, translation.messages, tag);
}

function read(path) {
  const bytes = readFileSync(resolve(root, path));
  const text = bytes.toString("utf8");
  if (!bytes.equals(Buffer.from(text))) invalid("invalid resource encoding");
  return text;
}

function parseCatalogue(raw) {
  const data = JSON.parse(raw.toString("utf8"));
  // Canonical input also rejects duplicate keys before they can silently shadow a value.
  if (!raw.equals(Buffer.from(JSON.stringify(data, null, 2) + "\n"))) invalid("duplicate or noncanonical JSON");
  return data;
}

export function load(path) {
  return parseCatalogue(readFileSync(resolve(root, path)));
}

// Never resolve a draft path supplied by the caller or place a review in a delivery directory.
function reviewDirectory(create) {
  let folder = root;
  for (const segment of ["reports", "qa", "private", "language-coverage", "bundles"]) {
    folder = resolve(folder, segment);
    if (create && !lstatSync(folder, { throwIfNoEntry: false })) mkdirSync(folder, { mode: 0o700 });
    const stat = lstatSync(folder, { throwIfNoEntry: false });
    if (!stat?.isDirectory() || (segment === "bundles" && (stat.mode & 0o077))) invalid("unsafe or missing review directory");
  }
  return folder;
}

async function review(reference, modules, formatter, tag, expected) {
  if (!locales.includes(tag)) invalid("invalid tag");
  let messages = reference;
  let files = modules;
  if (tag !== "en-IN") {
    if (process.stdin.isTTY) invalid("supply a private catalogue on standard input");
    // A nonblocking pipe can pause between chunks. Validate the exact bytes only after EOF.
    const candidate = parseCatalogue(await buffer(process.stdin));
    files = checkLocale(reference, candidate, tag);
    messages = candidate.messages;
  }
  const bundle = {
    locale: tag, source: digest(reference), target: digest(messages),
    files: { ...Object.fromEntries(files), [output + "/format.ts"]: formatter }
  };
  const bytes = Buffer.from(JSON.stringify(bundle, null, 2) + "\n");
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (expected && expected !== hash) invalid("review inputs differ");
  const path = resolve(reviewDirectory(!expected), tag + "-" + hash + ".json");
  if (!expected && !lstatSync(path, { throwIfNoEntry: false })) {
    writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
  }
  // A second export may reuse identical evidence. Never replace or repair an earlier review.
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.nlink !== 1 || (stat.mode & 0o077) || stat.size !== bytes.length ||
      !readFileSync(path).equals(bytes)) invalid("unsafe, missing or changed review bundle");
  console.log(expected ? "Review bundle matches. No release approval." : hash);
}

async function main([mode = "--check", ...args]) {
  const modes = new Map([["--write", 0], ["--check", 0], ["--complete", 0], ["--fingerprint", 0],
    ["--expect", 1], ["--review", 1], ["--verify-review", 2]]);
  if (!modes.has(mode)) invalid("unknown mode");
  if (args.length !== modes.get(mode) ||
      (["--expect", "--verify-review"].includes(mode) && !/^[a-f0-9]{64}$/.test(args.at(-1)))) {
    invalid("invalid arguments");
  }
  const reference = load(source + "/en-IN.json");
  if (/[⟦⟧]/u.test(JSON.stringify(reference))) invalid("synthetic resource");
  const modules = compile(reference, reference, "en-IN");
  for (const direction of ["long", "rtl"]) compile(reference, pseudo(reference, direction), "en-IN");
  // Bind the validated inputs and delivery files to a separately retained review.
  // Client and issuer packaging still require their own verification.
  const formatter = read(output + "/format.ts");
  const inputs = [[source + "/en-IN.json", reference], [output + "/format.ts", formatter]];
  const available = readdirSync(resolve(root, source)).sort();
  for (const file of available) {
    if (file === "en-IN.json") continue;
    const tag = file.replace(/\.json$/, "");
    if (tag + ".json" !== file || !locales.includes(tag)) invalid("invalid tag");
    const translation = load(source + "/" + file);
    checkLocale(reference, translation, tag);
    inputs.push([source + "/" + file, translation]);
  }
  if (mode === "--complete" && available.length !== locales.length) invalid("missing launch languages");
  for (const folder of [output, login, issuer]) {
    for (const file of readdirSync(resolve(root, folder))) {
      if (folder === output && file === "format.ts") continue;
      if (folder === login && file === "messages") continue;
      if (!modules.has(folder + "/" + file)) invalid("stale generated resource");
    }
  }
  for (const [file, contents] of modules) {
    if (mode === "--write") writeFileSync(resolve(root, file), contents);
    else if (read(file) !== contents) invalid("generated resource drift");
  }
  if (mode === "--review" || mode === "--verify-review") return review(reference, modules, formatter, ...args);
  const fingerprint = digest([...inputs, ...modules]);
  if (mode === "--fingerprint") return console.log(fingerprint);
  if (mode === "--expect" && fingerprint !== args[0]) invalid("reviewed resources differ");
  console.log("Checked %d namespaces and %d of %d source catalogues. No release approval.",
    Object.keys(reference).length, available.length, locales.length);
}

// A caller can reach the same file through a different absolute path (e.g. macOS /tmp).
if (typeof import.meta.main !== "boolean") throw new Error("Message checks require Node.js 24.2 or newer.");
if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message?.startsWith("Message catalogue rejected:") ? e.message : "Message build failed. Check source and generated files.");
    process.exitCode = 1;
  }
}
