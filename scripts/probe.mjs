import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "playwright";

// Checks what the page probe captures on markup unlike the pricing fixture.
const root = process.cwd();
assert.equal(process.env.HOME, root);
assert.equal(process.env.OI_COMPUTER_ROOT, root);
assert.match(root, /\/oi-computer\.\w+$/);
const { isEvent } = await import(root + "/dist/contracts.js");
const { label, identity, rank, makeItem } = await import(
  root + "/dist/target.js"
);
const { format } = await import(root + "/dist/portable.js");
const browser = await chromium.launch({ channel: "chromium", headless: true });
try {
  const page = await browser.newPage({ offline: true });
  // A synthetic origin gives links a base without touching the network.
  await page.route("https://fieldwork.invalid/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: fs.readFileSync("fixtures/messy.html", "utf8"),
    }),
  );
  await page.goto("https://fieldwork.invalid/account");
  await page.addScriptTag({
    type: "module",
    content:
      "window.samples = [];" +
      "window.chrome = { runtime: { sendMessage: async (m) => { window.samples.push(JSON.parse(JSON.stringify(m.event))); } } };" +
      fs.readFileSync("dist/probe.js", "utf8").replace(/^export /m, "") +
      ';probe("probe-check");',
  });
  const all = [];
  async function over(selector) {
    await page.evaluate(() => (window.samples.length = 0));
    await page.locator(selector).hover();
    await page.waitForTimeout(250);
    const { time, ...event } = await page.evaluate(() => window.samples.at(-1));
    // Spaced apart so each hover is ranked on its own.
    const sample = { ...event, ms: all.length * 3000 };
    assert(isEvent(sample), selector + " produced an invalid event");
    all.push(sample);
    return sample;
  }
  const pick = ({ rect, ...rest }) => rest;

  // Unsemantic markup still yields a name, a tag and classes to search for.
  let { target, parent } = await over(".btn");
  assert.deepEqual(pick(target), {
    name: "Buy",
    role: "button",
    tag: "div",
    classes: ["btn", "btn-primary"],
    trail: ["div#app"],
  });
  assert.equal(parent, null);
  assert.equal(label(target), "button “Buy”");

  // Repeated controls are told apart by position.
  const rows = [];
  for (const n of [0, 1, 2])
    rows.push((await over(`tr:nth-child(${n + 2}) .row-action`)).target);
  assert.deepEqual(
    rows.map((t) => label(t)),
    [1, 2, 3].map((n) => `button “Edit” in Invoices · ${n} of 3`),
  );
  assert.equal(new Set(rows.map(identity)).size, 3);
  assert.deepEqual(rows[1].classes, ["row-action"]);
  assert.deepEqual(rows[1].trail, [
    "div#app",
    'section "Invoices"',
    "table#invoices",
  ]);

  // Icon-only controls take their name from title, labelledby or alt.
  ({ target } = await over("button[title]"));
  assert.equal(label(target), "button “Close”");
  ({ target } = await over("#radix-12345"));
  assert.equal(target.name, "Open menu");
  assert.equal(target.id, undefined);
  ({ target } = await over("img"));
  assert.equal(label(target), "img “Fieldwork logo”");

  // Links keep a path without its query. Generated class names are dropped.
  ({ target } = await over(".nav-link"));
  assert.equal(target.href, "/account/settings");
  assert.deepEqual(target.classes, ["nav-link"]);

  // Fields are named by their label or placeholder, never by their value.
  ({ target } = await over("#email"));
  assert.deepEqual(pick(target), {
    name: "Email address",
    role: "input",
    id: "email",
    field: "email",
    trail: ["div#app", "form#profile"],
  });
  ({ target } = await over("[name=display]"));
  assert.equal(target.name, "Display name");
  ({ target } = await over("[name=search]"));
  assert.equal(target.name, "Search invoices");
  ({ target } = await over("textarea"));
  assert.deepEqual([target.name, target.text], ["", undefined]);
  ({ target } = await over(".editor p"));
  assert.deepEqual([target.name, target.text], ["", undefined]);

  // Open shadow roots are entered, and the trail leads back out.
  ({ target } = await over("user-card .follow"));
  assert.equal(label(target), "button “Follow”");
  assert.deepEqual(target.trail, ["div#app", "user-card"]);

  // A region without a name of its own is not named after the first heading
  // inside it. Long text is cut at a word and marked as cut.
  ({ target, parent } = await over(".pitch"));
  assert.deepEqual(target.trail, ["div#app", "section", 'article "Solo"']);
  assert.equal(target.section, "Solo");
  assert.equal(
    target.name,
    "Everything one person needs to send invoices, track time and keep clients…",
  );
  assert.equal(
    target.text,
    "Everything one person needs to send invoices, track time and keep clients informed without opening a spreadsheet or…",
  );
  assert.equal(label(parent), "article “Solo”");
  const plans = await page.evaluate(() => {
    window.samples.length = 0;
    const box = document.querySelector(".plans").getBoundingClientRect();
    return { x: box.left + 4, y: box.top + 4 };
  });
  await page.mouse.move(plans.x, plans.y);
  await page.waitForTimeout(250);
  const gap = await page.evaluate(() => window.samples.at(-1));
  assert.equal(gap.target.role, "section");
  assert.equal(gap.target.name, "");
  assert.equal(gap.target.section, undefined);
  assert.match(gap.target.text, /^Solo Everything one person .*…$/);

  assert.doesNotMatch(JSON.stringify(all), /not-for-export/);

  // The same samples become a request an agent can act on.
  const at = all.indexOf(all.find((e) => e.target === rows[1]));
  const instruction = {
    kind: "static",
    quote: "Make this smaller",
    request: "Make this smaller",
    hint: "",
    reference: "",
    startMs: at * 3000,
    endMs: at * 3000,
  };
  const item = makeItem(
    instruction,
    rank(all, instruction),
    "speech",
    "/account",
  );
  assert.equal(label(item.candidates[0]), label(rows[1]));
  assert.match(
    format([item]),
    /Target "button “Edit” in Invoices · 2 of 3" · class "row-action"\nWithin "div#app > section \\"Invoices\\" > table#invoices"/,
  );
  console.log(
    "Probe named",
    all.length,
    "elements across plain markup, repeats, icons, fields and shadow DOM",
  );
} finally {
  await browser.close();
}
