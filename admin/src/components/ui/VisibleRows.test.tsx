// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VisibleRows } from "./VisibleRows";

const rows = ["Pump", "വീട്", "Switch", "Light", "Water pump"].map(label => ({
  label, internal: "private evidence"
}));

describe("staff list filters", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  function render(count: number, page = 1) {
    act(() => root.render(
      <VisibleRows key={page} rows={rows.slice(0, count)} label="Filter this page"
        hint="Name" fields={row => [row.label]}>
        {items => items.map(item => <p data-row key={item.label}>{item.label}</p>)}
      </VisibleRows>
    ));
  }

  it("keeps the search hint available after typing", () => {
    render(5);
    filter("pump");
    const id = host.querySelector("input")!.getAttribute("aria-describedby")!;
    expect(document.getElementById(id)?.textContent).toBe("Name");
  });

  function filter(term: string) {
    const input = host.querySelector("input")!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setValue.call(input, term);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("TC-UXQ-004-A offers a labelled search only from the fifth visible row", () => {
    render(4);
    expect(host.querySelector("input")).toBeNull();
    expect(host.querySelectorAll("[data-row]")).toHaveLength(4);
    render(5);
    const input = host.querySelector("input[type=search]");
    expect(input?.id).toBeTruthy();
    expect(host.querySelector("label")?.htmlFor).toBe(input?.id);
    expect(host.textContent).toContain("5 of 5 shown");
    expect(host.querySelector("button")?.disabled).toBe(true);
  });

  it("preserves order, matches only displayed fields, and returns focus on clear", () => {
    render(5);
    filter(" PUMP ");
    expect(Array.from(host.querySelectorAll("[data-row]"), row => row.textContent)).toEqual(["Pump", "Water pump"]);
    expect(host.textContent).toContain("2 of 5 shown");
    filter("വീട്");
    expect(host.textContent).toContain("1 of 5 shown");
    filter("private");
    expect(host.textContent).toContain("0 of 5 shown");
    expect(host.textContent).toContain("No matches");
    act(() => host.querySelector("button")!.click());
    expect(document.activeElement).toBe(host.querySelector("input"));
    expect(host.textContent).toContain("5 of 5 shown");
  });

  it("drops the term on page change or when the list shrinks below the threshold", () => {
    render(5);
    filter("switch");
    render(5, 2);
    expect(host.querySelector("input")?.value).toBe("");
    filter("switch");
    render(4, 2);
    render(5, 2);
    expect(host.querySelector("input")?.value).toBe("");
  });
});
