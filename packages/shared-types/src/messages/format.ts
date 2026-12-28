// Plain text only. Rendering, links and navigation stay under client control.
export type MessageArguments = Readonly<Record<string, string | number>>;

// CLDR cardinal rules for nonnegative whole counts only. Hermes can lack
// Intl.PluralRules. CI compares all eleven profiles with the build runtime.
const latin = "0123456789";
const counts = {
  "en-IN": { zeroIsOne: false, digits: latin },
  "hi-IN": { zeroIsOne: true, digits: latin },
  "bn-IN": { zeroIsOne: true, digits: "০১২৩৪৫৬৭৮৯" },
  "mr-IN": { zeroIsOne: false, digits: "०१२३४५६७८९" },
  "te-IN": { zeroIsOne: false, digits: latin },
  "ta-IN": { zeroIsOne: false, digits: latin },
  "gu-IN": { zeroIsOne: true, digits: latin },
  "ur-IN": { zeroIsOne: false, digits: "۰۱۲۳۴۵۶۷۸۹" },
  "kn-IN": { zeroIsOne: true, digits: latin },
  "or-IN": { zeroIsOne: false, digits: latin },
  "ml-IN": { zeroIsOne: false, digits: latin }
} as const;

function unavailable(): never {
  // Never include the key, rejected value, name or message in the diagnostic.
  throw new Error("MESSAGE_UNAVAILABLE");
}

function owns(value: unknown, key: string): boolean {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.prototype.hasOwnProperty.call(value, key);
}

function profile(locale: string) {
  if (typeof locale !== "string" || !owns(counts, locale)) return unavailable();
  return counts[locale as keyof typeof counts];
}

function integer(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return unavailable();
  return value;
}

function visible(value: unknown): value is string {
  // Preserve joiners inside real names. Never allow an empty isolate, an
  // unmatched surrogate or a paragraph break to escape the value's boundary.
  return typeof value === "string" && !/[\u0000-\u001F\u007F-\u009F\u2028\u2029\uD800-\uDFFF]/u.test(value) &&
    !!value.replace(/[\u00AD\u034F\u061C\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]/g, "").trim();
}

export function interpolate(locale: string, text: string, args: MessageArguments): string {
  const { digits } = profile(locale);
  const slot = /\{([a-z][A-Za-z0-9]*)\}/g;
  if (!visible(text) || /[{}]/.test(text.replace(slot, "")) ||
      !args || typeof args !== "object" || Array.isArray(args)) return unavailable();
  const used = new Set<string>();
  const result = text.replace(slot, (_, key: string) => {
    if (!owns(args, key)) return unavailable();
    used.add(key);
    const value = args[key];
    if (key === "count" || key === "shown") {
      const raw = String(integer(value));
      return digits === latin ? raw : raw.replace(/[0-9]/g, digit => digits[Number(digit)]);
    }
    if (!visible(value)) return unavailable();
    // Insert data once, including literal braces and replacement characters.
    return "\u2068" + value.replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "") + "\u2069";
  });
  if (used.size !== Object.keys(args).length) return unavailable();
  return result;
}

export function cardinal(
  locale: string, forms: Readonly<Record<string, string>>, args: MessageArguments & { count: number }
): string {
  const { zeroIsOne } = profile(locale);
  if (!owns(args, "count") || !owns(forms, "one") || !owns(forms, "other") ||
      Object.keys(forms).length !== 2) return unavailable();
  const count = integer(args.count);
  const text = count === 1 || (count === 0 && zeroIsOne) ? forms.one : forms.other;
  if (typeof text !== "string" || !text.includes("{count}")) return unavailable();
  return interpolate(locale, text, args);
}
