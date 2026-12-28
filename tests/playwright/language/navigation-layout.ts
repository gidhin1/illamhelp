import { expect, type Locator } from "@playwright/test";

export function labelFor(sample: string) {
  return (text: string) => new RegExp(sample === "english" ? "^" + text + "$" :
    sample === "rtl" ? "^اختبار ⟦" + text + "⟧$" : "^⟦" + text + " ø+⟧$");
}

export async function checkBounds(nav: Locator) {
  const issues = await nav.evaluate(root => {
    const viewport = document.documentElement.clientWidth;
    const faults = new Set<string>();
    if (document.documentElement.scrollWidth > viewport + 1) faults.add("page too wide");
    const items = [root, ...root.querySelectorAll("a, button, span, bdi")];
    for (const [index, el] of items.entries()) {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      // A staff sidebar can contain an identifier. Report structure only.
      const label = `${el.tagName} at index ${index}`;
      if (rect.left < -1 || rect.right > viewport + 1) faults.add(label + " outside viewport");
      if (el.clientWidth && el.scrollWidth > el.clientWidth + 1) faults.add(label + " too wide");
      // The desktop rail may scroll, but individual controls must show the whole label.
      if (el !== root && el.clientHeight && el.scrollHeight > el.clientHeight + 1) faults.add(label + " too tall");
    }
    return [...faults];
  });
  expect(issues).toEqual([]);
}
