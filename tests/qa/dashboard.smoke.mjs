// Run explicitly with node tests/qa/dashboard.smoke.mjs. No QA files or network are needed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const html = await readFile(new URL("../../scripts/qa_dashboard.html", import.meta.url), "utf8");
assert.equal(html.split("__QA_DATA__").length, 2);
const template = data => html.replace("__QA_DATA__", () => JSON.stringify(data).replaceAll("<", "\\u003c"));
const project = "https://github.com/users/example/projects/2";
const first = {
  case:"TC-API-001-A", requirement:"API-001", gate:"GAT-001", stage:"Integration",
  technique:"Response", variant:"primary", result:"Pass", automated:true, attempts:2
};
const prior = {
  id:"baseline", build:"test", environment:"local", platform:"Web", variant:"primary", created:"2026-01-01T01:02:03Z",
  rows:[first], automation:{total:1, unmapped:0, failed:0, skipped:0}
};
const current = {
  ...prior, id:"current", platform:"API", build:"a".repeat(64),
  automation:{total:10,unmapped:7,failed:2,skipped:2,blocked:1},
  rows:[{...first,everFailed:true}, {...first,variant:"secondary", result:"Fail", attempts:1},
    ...Array.from({length:19}, (_,i) => ({
      ...first, case:"TC-API-002-" + String.fromCharCode(65+i), requirement:"API-002", gate:"GAT-002",
      result:["Excluded","Blocked"][i] || "Not run", automated:false, attempts:i < 2 ? 1 : 0,
    }))]
};
const defect = {
  key:"QA-2",case:first.case,run:"current",severity:"S1",priority:"P0",status:"Verified",
  platform:"API",url:"https://github.com/example/example/issues/2"
};
const gates = [
  {id:"GAT-001",owner:"QA",priority:"P0",status:"Open"},
  {id:"GAT-002",owner:"Engineering",priority:"P1",status:"Closed"}
];
const fixture = {
  generated:"2026-01-01T01:02:03Z",project,controls:26,gates,runs:[prior,current],
  defects:[defect, {...defect, key:"QA-1",status:"Closed",url:"javascript:alert(1)"}]
};

const browser = await chromium.launch({headless:true});
const errors = [];
try {
  for (const colorScheme of ["light","dark"]) {
    for (const width of [320,390,768,1024,1440]) {
      const page = await browser.newPage({viewport:{width,height:850},colorScheme,offline:true,reducedMotion:"reduce"});
      page.setDefaultTimeout(4000);
      page.on("pageerror", e => errors.push(e.message));
      page.on("request", request => errors.push(request.url()));
      const byId = id => page.locator("#" + id);
      const text = id => byId(id).innerText();
      const click = id => byId(id).click();
      const view = name => byId("views").getByRole("button", {name,exact:true}).click();
      const fit = async () => {
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),width,await text("title"));
        assert.deepEqual(await page.locator("td, button, a, .figure").evaluateAll(nodes =>
          nodes.filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.textContent)),[]);
      };
      await page.setContent(template(fixture));
      assert.equal(await byId("problem").isVisible(),false);
      assert.equal(await byId("run").inputValue(),"current");
      assert.equal(await page.locator("html").getAttribute("data-theme"),colorScheme);
      assert.equal(await text("percent"),"10%");
      assert.match(await text("scope"),/20 cases · 2 requirements · 21 variants/);
      assert.equal(await text("readiness"),"Review pending");
      assert.equal(await text("defect-count"),"1 unresolved defect");
      assert.equal(await text("gate-count"),"1 / 2 gates open");
      assert.equal(await text("auto-count"),"1 / 20 cases automated");
      assert.equal(await page.locator("#list tbody tr").count(),15);
      await fit();
      await click("next");
      assert.equal(await page.locator("#list tbody tr").count(),6);
      await byId("filter-query").fill("api-001");
      assert.match(await text("count"),/2 variants across 1 case/);
      await byId("filter-result").selectOption("Pass");
      assert.equal(await page.locator("#list tbody tr").count(),1);
      await byId("filter-variant").selectOption("secondary");
      assert.match(await text("list"),/No matching records/);
      await byId("results").getByRole("button",{name:/Fail/}).click();
      assert.equal(await byId("filter-result").inputValue(),"Fail");
      assert.match(await text("list"),/secondary/);
      await byId("list").getByRole("button",{name:first.case}).click();
      assert.equal(await page.locator("#list tbody tr").count(),3);
      await byId("filter-platform").selectOption("Web");
      assert.equal(await page.locator("#list tbody tr").count(),1);
      await view("History");
      assert.equal(await page.locator("#list tbody tr").count(),2);
      await fit();
      await byId("list").getByRole("button",{name:"baseline"}).click();
      assert.equal(await text("percent"),"100%");
      assert.equal(await text("readiness"),"Review pending");
      await byId("run").selectOption("current");
      await view("Requirements");
      assert.equal(await text("count"),"2 requirements");
      await fit();
      await byId("list").getByRole("button",{name:"API-001"}).click();
      assert.equal(await page.locator("#list tbody tr").count(),2);
      await click("auto-count");
      assert.match(await text("facts"),/7\s*unmapped attempts/);
      assert.match(await text("facts"),/1\s*blocked/);
      assert.equal(await page.locator("#list tbody tr").count(),2);
      await byId("filter-attempts").selectOption("Failed earlier");
      assert.equal(await page.locator("#list tbody tr").count(),1);
      assert.match(await text("list"),/2 attempts · Failed earlier/);
      await fit();
      await click("gate-count");
      assert.match(await text("facts"),/26\s*design controls/);
      await fit();
      await byId("list").getByRole("button",{name:"GAT-001"}).click();
      assert.match(await text("count"),/2 variants across 1 case/);
      await click("defect-count");
      assert.match(await text("facts"),/1\s*S1 unresolved/);
      assert.equal(await text("count"),"1 defect");
      await byId("filter-resolution").selectOption("");
      assert.equal(await text("count"),"2 defects");
      assert.equal(await page.locator("#list a").count(),1);
      await fit();
      await click("theme");
      assert.notEqual(await page.locator("html").getAttribute("data-theme"),colorScheme);
      await page.close();
    }
  }
  for (const runs of [[],[{...current,rows:[{...first,result:"Excluded"}]}]]) {
    const page = await browser.newPage({offline:true});
    const escape = "</script><img src=x onerror='alert(1)'>";
    await page.setContent(template({...fixture,project:"https://github.com.example.org",runs,
      gates:[{...gates[0],owner:escape}],defects:[]}));
    assert.equal(await page.locator("#percent").innerText(),"—");
    assert.equal(await page.locator("#readiness").innerText(),"Review pending");
    await page.locator("#gate-count").click();
    assert.equal(await page.locator("a,img").count(),0);
    assert.ok((await page.locator("#list").innerText()).includes(escape));
    await page.close();
  }
  assert.deepEqual(errors,[]);
  console.log("QA dashboard passed in Chromium at 320, 390, 768, 1024 and 1440 px in both themes.");
} finally {
  await browser.close();
}
