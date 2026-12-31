// Screenshots of every extension page from a disposable build and profile.
// The pages have one look: the brand has no dark theme. Nothing is asserted about the pages: the pictures are
// for a person to compare. Run through scripts/verify.mjs screens <folder>.
import { startReview } from "../build/tests/toolbar-test.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const root = process.cwd();
assert.equal(root, process.env.HOME);
assert.equal(root, process.env.OI_COMPUTER_ROOT);
assert.match(root, /\/oi-computer\.\w+$/);
const out = process.env.OI_COMPUTER_SCREENS;
assert(out && path.isAbsolute(out), "Name a folder for the screenshots");
fs.mkdirSync(out, { recursive: true });
const extension = root + "/dist";
const fixture = "https://fixture.invalid/pricing";

// A stand-in for the speech models: two spoken lines, slow enough for a
// picture of processing.
const model = extension + "/models/Xenova/whisper-base.en";
fs.mkdirSync(model, { recursive: true });
fs.writeFileSync(model + "/config.json", "{}");
fs.writeFileSync(
  extension + "/inference.js",
  `self.onmessage = ({ data }) =>
  setTimeout(
    () =>
      self.postMessage(
        Array.isArray(data)
          ? { labels: data.map(() => true) }
          : {
              chunks: [
                { timestamp: [0.9, 2.6], text: "Make this button a little smaller." },
                {
                  timestamp: [4.6, 9],
                  text: "See how the whole row moves? Keep the highlight, but stop that jump.",
                },
              ],
            },
      ),
    Array.isArray(data) ? 0 : 2500,
  );`,
);

const taken = [];
async function shot(page, name, fullPage = false) {
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(out, name + ".png"), fullPage });
  taken.push(name);
}
// A step that an earlier or later design does not have is skipped and named.
const skipped = [];
async function step(name, fn) {
  try {
    await fn();
  } catch (error) {
    skipped.push(name + ": " + String(error.message ?? error).split("\n")[0]);
  }
}

const ctx = await chromium.launchPersistentContext(root + "/profile", {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: [
    "--auto-accept-camera-and-microphone-capture",
    "--enable-unsafe-extension-debugging",
    "--use-fake-device-for-media-stream",
    "--disable-extensions-except=" + extension,
    "--load-extension=" + extension,
  ],
});
try {
  await ctx.setOffline(true);
  await ctx.route(/^https?:/, (route) =>
    route.request().url() === fixture
      ? route.fulfill({
          contentType: "text/html",
          body: fs.readFileSync("fixtures/pricing.html", "utf8"),
        })
      : route.abort(),
  );
  await ctx.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          if (window.refuse) throw Error("Refused");
        },
      },
    }),
  );
  const worker =
    ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).host;
  const url = new URL("review.html", worker.url()).href;
  const home = ctx.pages()[0];
  const welcome =
    ctx.pages().find((page) => page !== home) ??
    (await ctx.waitForEvent("page"));
  await welcome.waitForURL(url + "#guide");
  await welcome.getByRole("heading", { name: /first review/ }).waitFor();
  await welcome.waitForTimeout(500);
  await shot(welcome, "guide", true);
  await welcome.close();

  await home.goto(url);
  await home.getByRole("heading", { name: "Recording" }).waitFor();
  await home.waitForTimeout(500);
  await shot(home, "options", true);
  await home.getByRole("tab", { name: "Reviews" }).click();
  await shot(home, "library-empty", true);

  // The toolbar popup is not a page Playwright can reach, so its document
  // is opened in a tab of about its size.
  // On a web page, which a stubbed tab query stands for, and as it is here:
  // a tab that cannot be recorded.
  for (const name of ["popup", "popup-unrecordable"]) {
    const popup = await ctx.newPage();
    await popup.setViewportSize({ width: 260, height: 220 });
    if (name === "popup")
      await popup.addInitScript(() => {
        if (!globalThis.chrome?.tabs) return;
        chrome.tabs.query = async () => [
          { id: 1, url: "https://fixture.invalid/pricing" },
        ];
      });
    await popup.goto(new URL("popup.html", worker.url()).href);
    await popup.waitForFunction(() => document.body.dataset.agents);
    await popup.waitForTimeout(200);
    await shot(popup, name);
    await popup.close();
  }

  await worker.evaluate(() => chrome.storage.local.set({ microphone: true }));
  const page = await ctx.newPage();
  await page.goto(fixture);
  await page.bringToFront();
  const cdp = await ctx.browser().newBrowserCDPSession();
  const targetId = (
    await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] })
  ).targetInfos.find((t) => t.url === fixture).targetId;
  const next = ctx.waitForEvent("page", { timeout: 15000 });
  await startReview(cdp, id, targetId);
  const p = await next;
  p.setDefaultTimeout(20000);
  await p.getByText("Stop", { exact: true }).waitFor();
  await page.locator("button").nth(1).hover();
  await page.waitForTimeout(3300);
  await shot(p, "recording");
  await page.mouse.move(5, 5);
  await page.waitForTimeout(1100);
  await page.locator("article").nth(1).hover();
  await page.waitForTimeout(5500);
  await p.getByText("Stop", { exact: true }).click();
  await p.bringToFront();
  await step("processing", async () => {
    await p.getByText("Cancel", { exact: true }).waitFor({ timeout: 5000 });
    await shot(p, "processing");
  });
  await p.locator("#replay").waitFor();
  await p.locator("header").waitFor();
  await p.locator("section img, section video").first().waitFor();
  await p.waitForTimeout(500);
  await shot(p, "editor");
  await step("request-2", async () => {
    await p
      .getByRole("button", { name: "Request 2", exact: true })
      .click({ timeout: 3000 });
    await p.waitForTimeout(800);
    await shot(p, "editor-request-2");
    await p.locator(".target .change:visible").click({ timeout: 3000 });
    await shot(p, "editor-target-open");
  });
  await step("blank-request", async () => {
    await p
      .getByRole("slider", { name: "Recording position" })
      .press("Enter", { timeout: 3000 });
    await p.waitForTimeout(500);
    await p
      .locator("header")
      .getByRole("button", { name: /^(Send|Copy for AI)/ })
      .click({ timeout: 3000 });
    await p.waitForTimeout(300);
    await shot(p, "blank-request");
    await p
      .getByRole("button", { name: "Remove request" })
      .click({ timeout: 3000 });
    await p.waitForTimeout(300);
    await shot(p, "blank-request-removed");
  });
  await step("transcript", async () => {
    await p.getByLabel("More actions").click({ timeout: 3000 });
    await p
      .getByRole("button", { name: "Transcript", exact: true })
      .click({ timeout: 3000 });
    await shot(p, "transcript");
    await p
      .getByRole("button", { name: "Back to requests", exact: true })
      .click({ timeout: 3000 });
  });
  await step("frames", async () => {
    await p
      .getByRole("button", { name: "Request 1", exact: true })
      .click({ timeout: 3000 });
    await p
      .getByRole("button", { name: "Edit screenshot" })
      .click({ timeout: 3000 });
    await p.waitForTimeout(1500);
    await shot(p, "frames");
  });
  await step("menu", async () => {
    await p.getByLabel("More actions").click({ timeout: 3000 });
    await shot(p, "menu");
    await p.getByLabel("More actions").click({ timeout: 3000 });
  });
  const header = p.locator("header");
  await step("copied", async () => {
    await p.locator("#send").click({ timeout: 3000 });
    await p.waitForTimeout(300);
    await shot(p, "copied");
  });
  await step("copy-refused", async () => {
    await p.evaluate(() => (window.refuse = true));
    await p.locator("#send").click({ timeout: 3000 });
    await p.waitForTimeout(300);
    await shot(p, "copy-refused");
    await p.evaluate(() => (window.refuse = false));
    await p
      .getByRole("button", { name: "Back to requests" })
      .click({ timeout: 3000 });
  });
  // Agents are drawn from a stubbed list: no connector runs here.
  const waiting = (agents) =>
    p.evaluate((agents) => {
      window.realSend ??= chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = (m) =>
        m?.type === "agents" && m.action === "list"
          ? Promise.resolve(agents && { agents })
          : window.realSend(m);
      window.dispatchEvent(new Event("focus"));
    }, agents);
  const agent = (n, client, summary, workspace) => ({
    session: "00000000-0000-4000-8000-00000000000" + n,
    origin: "https://fixture.invalid",
    client,
    summary,
    workspace,
  });
  await step("send-to", async () => {
    await waiting([
      agent(
        1,
        "claude-code",
        "Tightened the pricing cards and fixed the hover jump",
        "fieldwork-site",
      ),
    ]);
    await header.locator("#send.send-to").waitFor({ timeout: 3000 });
    await shot(p, "send-to");
    await p.getByLabel("More actions").click({ timeout: 3000 });
    await shot(p, "send-to-menu");
    await p.getByLabel("More actions").click({ timeout: 3000 });
    await waiting([
      agent(1, "claude-code", "Tightened the pricing cards", "fieldwork-site"),
      agent(2, "codex-mcp-client", "New footer", "fieldwork-docs"),
    ]);
    await p.getByText(/^2 agents are waiting/).waitFor({ timeout: 3000 });
    await shot(p, "agents-several");
    await waiting(null);
  });
  await p.getByRole("button", { name: "All reviews" }).click();
  await p.getByRole("tab", { name: "Reviews" }).waitFor();
  await p.waitForTimeout(500);
  await shot(p, "library", true);
  await step("delete-question", async () => {
    await p
      .locator("section.review input[type=checkbox]:enabled")
      .first()
      .check({ timeout: 3000 });
    await shot(p, "library-selected", true);
    await p
      .getByRole("button", { name: /^Delete selected/ })
      .click({ timeout: 3000 });
    await shot(p, "delete-question");
    await p
      .getByRole("alertdialog")
      .getByRole("button", { name: /^Keep/ })
      .click({ timeout: 3000 });
  });
  console.log("Screenshots in " + out + ": " + taken.join(", "));
  if (skipped.length) console.log("Skipped: " + skipped.join("; "));
} finally {
  await ctx.close();
}
