import { createRequire } from "node:module";
import { expect, it } from "vitest";

it("matches SVG elements with the selector and DOM libraries actually resolved by react-native-svg", () => {
  const require = createRequire(import.meta.url);
  const svg = createRequire(require.resolve("react-native-svg"));
  const selector = createRequire(svg.resolve("css-select"));
  const { Element } = selector("domhandler");
  const path = new Element("path", { id: "mark" }, []);
  const icon = new Element("svg", {}, [path]);
  path.parent = icon;

  const select = svg("css-select").default;
  expect(select("path#mark", icon, { xmlMode: true })).toEqual([path]);
  expect(select("path#other", icon, { xmlMode: true })).toEqual([]);
});
