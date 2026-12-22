// Plain text only. Rendering, links and navigation stay under client control.
export type MessageArguments = Readonly<Record<string, string | number>>;

function unavailable(): never {
  // Never include the key, rejected value, name or message in the diagnostic.
  throw new Error("MESSAGE_UNAVAILABLE");
}

export function interpolate(locale: string, text: string, args: MessageArguments): string {
  if (!text || !args) return unavailable();
  return text.replace(/\{([a-z][A-Za-z0-9]*)\}/g, (_, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(args, key)) return unavailable();
    const value = args[key];
    if (key === "count") {
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return unavailable();
      // Ungrouped en-IN integers use ASCII digits on every target, including Hermes.
      if (locale === "en-IN") return String(value);
      if (typeof Intl === "undefined" || !Intl.NumberFormat?.supportedLocalesOf?.(locale).length) return unavailable();
      return new Intl.NumberFormat(locale, { useGrouping: false }).format(value);
    }
    if (typeof value !== "string" || !value.trim()) return unavailable();
    // Isolate mixed-direction names. A callback preserves literal $ and braces in member input.
    return "\u2068" + value.replace(/[\u202A-\u202E\u2066-\u2069]/g, "") + "\u2069";
  });
}

export function cardinal(
  locale: string, forms: Readonly<Record<string, string>>, args: MessageArguments & { count: number }
): string {
  if (!args || !Number.isSafeInteger(args.count) || args.count < 0) return unavailable();
  // Hermes can lack PluralRules. This rule is exact only for English integer cardinals.
  if (locale === "en-IN") return interpolate(locale, args.count === 1 ? forms.one : forms.other, args);
  if (typeof Intl === "undefined" || !Intl.PluralRules?.supportedLocalesOf?.(locale).length) return unavailable();
  const category = new Intl.PluralRules(locale).select(args.count);
  return interpolate(locale, forms[category], args);
}
