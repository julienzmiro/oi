// Isolated component walkthroughs, not measurements of human reviewer effort.
import { chromium } from "playwright";
import { suggestions } from "./speech.js";
import { chosen, label } from "./target.js";
import assert from "node:assert/strict";
const path = process.cwd() + "/dist";
const cases: [string, number, string, RegExp | null][] = [
  [
    "Check connector",
    0,
    "Make this button smaller.",
    /button “Check connector”/,
  ],
  [
    "Allow microphone",
    0,
    "Change this label to Enable microphone.",
    /button “Allow microphone”/,
  ],
  ["Recording", 0, "Make this heading larger.", /h2 “Recording”/],
  [
    "Processing",
    0,
    "Increase the spacing above this heading.",
    /h2 “Processing”/,
  ],
  [
    "Test connection",
    0,
    "Change the text on this button.",
    /button “Test connection” in OpenAI/,
  ],
  [
    "Test connection",
    1,
    "Add a success icon here.",
    /button “Test connection” in Anthropic/,
  ],
  [
    "Replace key",
    1,
    "Make this button easier to find.",
    /button “Replace key” in Anthropic/,
  ],
  [
    "Remove key",
    0,
    "Make this button red but keep the label.",
    /button “Remove key” in OpenAI/,
  ],
  [
    "Replace key",
    0,
    "Make this label shorter.",
    /button “Replace key” in OpenAI/,
  ],
  ["Processing", 0, "I will move on to the next example.", null],
];
const named = (item: Parameters<typeof chosen>[0]) => {
  const t = chosen(item);
  return t ? label(t) : "no target";
};
const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  args: ["--load-extension=" + path, "--disable-extensions-except=" + path],
});
try {
  const worker =
    ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  await worker.evaluate(async () => {
    (self as any).samples = [];
    chrome.runtime.onMessage.addListener((m) => {
      if (m.id === "workflow-check") (self as any).samples.push(m.event);
    });
  });
  const page = ctx.pages()[0];
  await ctx.setOffline(true);
  // Simulate saved keys only in this offline walkthrough.
  await page.addInitScript(() => {
    Object.assign(chrome.permissions, { contains: async () => true });
  });
  await page.goto(new URL("review.html#reviews", worker.url()).href);
  await page.evaluate(async () => {
    const { processing } = await import(chrome.runtime.getURL("client.js"));
    processing.settings = async () => ({ configured: true, access: true });
  });
  await page.getByRole("tab", { name: "Options" }).click();
  await page.evaluate(async () => {
    const { probe } = await import(chrome.runtime.getURL("probe.js"));
    probe("workflow-check");
  });
  let passed = 0;
  for (const [label, n, text, expected] of cases) {
    await page.getByText(label, { exact: true }).nth(n).hover();
    await page.waitForTimeout(380);
    const events = await worker.evaluate(() =>
      (self as any).samples.splice(0).slice(-2),
    );
    assert.ok(events.length);
    const items = suggestions(
      [{ text, startMs: 0, endMs: 300 }],
      events.map((e: any, i: number) => ({ ...e, ms: i * 150 })),
    );
    const ok = expected
      ? items.length === 1 &&
        expected.test(named(items[0])) &&
        items[0].request === text
      : items.length === 0;
    if (ok) passed++;
    console.log(
      ok ? "PASS" : "FAIL",
      label,
      n,
      items[0] ? named(items[0]) : "no request",
    );
  }
  assert.equal(passed, cases.length);
} finally {
  await ctx.close();
}
