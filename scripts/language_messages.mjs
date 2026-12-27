// Build plain-text modules. Secrets, runtime inputs and reviewed material never enter the build log.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = "packages/shared-types/messages";
const output = "packages/shared-types/src/messages";
const issuer = "infra/keycloak/themes/illamhelp/login/messages";
const issuerKeys = {
  doLogIn: ["identity", "signIn"], usernameOrEmail: ["identity", "username"], password: ["identity", "password"],
  doForgotPassword: ["identity", "reset"], doRegister: ["identity", "create"], languages: ["issuer", "languageMenu"]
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
    const signature = names.map(n => n + ": " + (n === "count" ? "number" : "string")).join("; ");
    fields.push("  " + id + ": (args: { " + signature + " }) => " + helper +
      "(" + JSON.stringify(locale) + ", " + content + ", args)");
  }
  const banner = "// Generated by scripts/language_messages.mjs from " + locale + ".\n";
  const imports = helpers.size ? 'import { ' + [...helpers].join(", ") + ' } from "./format";\n' : "";
  return banner + imports + "export const " + name + " = {\n" + fields.join(",\n") + "\n} as const;\n";
}

// Keep this check in the recovery module, independent of the active resource.
// Plain string equality works offline on Hermes and web. This binds
// controls to the packaged wording. Human approval is a separate release check.
function deletionGuard(entries) {
  // The exact command must remain a standalone token in every script.
  if (typeof entries.confirm !== "string" ||
      literals(entries.confirm).filter(word => word === "DELETE").length !== 1) invalid("missing confirmation");
  const checks = [];
  for (const [id, value] of Object.entries(entries)) {
    if (typeof value !== "string" || slots(value).length) invalid("sensitive text");
    checks.push("    copy." + id + " === " + JSON.stringify(value));
  }
  return [
    "",
    'type DeletionText = typeof import("./deletion").deletion;',
    "export function readDeletion(resource: DeletionText | undefined): DeletionText | null {",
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
  if (!!target.deletion !== !!target.deletionRecovery) invalid("incomplete deletion resources");
  const files = new Map();
  for (const [name, entries] of Object.entries(target)) {
    const check = name === "deletionRecovery" ? deletionGuard(target.deletion) : "";
    files.set(output + "/" + name + ".ts", moduleSource(name, entries, locale) + check);
  }
  const properties = Object.entries(issuerKeys).map(([remote, [group, id]]) => {
    const value = target[group][id];
    if (slots(value).length) invalid("issuer placeholder");
    return remote + "=" + value.replaceAll("'", "''");
  });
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
  return readFileSync(resolve(root, path), "utf8");
}

export function load(path) {
  const raw = read(path);
  const data = JSON.parse(raw);
  // Canonical input also rejects duplicate keys before they can silently shadow a value.
  if (JSON.stringify(data, null, 2) + "\n" !== raw) invalid("duplicate or noncanonical JSON");
  return data;
}

function main([mode = "--check", ...args]) {
  if (!["--write", "--check", "--complete", "--fingerprint", "--expect"].includes(mode)) invalid("unknown mode");
  if (mode === "--expect" ? args.length !== 1 || !/^[a-f0-9]{64}$/.test(args[0]) : args.length !== 0) {
    invalid("invalid arguments");
  }
  const reference = load(source + "/en-IN.json");
  if (/[⟦⟧]/u.test(JSON.stringify(reference))) invalid("synthetic resource");
  const modules = compile(reference, reference, "en-IN");
  for (const direction of ["long", "rtl"]) compile(reference, pseudo(reference, direction), "en-IN");
  // Bind the validated inputs and delivery files to a separately retained review.
  // Client and issuer packaging still require their own verification.
  const inputs = [[source + "/en-IN.json", reference], [output + "/format.ts", read(output + "/format.ts")]];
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
  for (const folder of [output, issuer]) {
    for (const file of readdirSync(resolve(root, folder))) {
      if (folder === output && file === "format.ts") continue;
      if (!modules.has(folder + "/" + file)) invalid("stale generated resource");
    }
  }
  for (const [file, contents] of modules) {
    if (mode === "--write") writeFileSync(resolve(root, file), contents);
    else if (read(file) !== contents) invalid("generated resource drift");
  }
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
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message?.startsWith("Message catalogue rejected:") ? e.message : "Message build failed. Check source and generated files.");
    process.exitCode = 1;
  }
}
