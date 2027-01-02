import { startReview } from "../build/tests/toolbar-test.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "playwright";

const root = process.cwd();
assert.equal(root, process.env.HOME);
assert.equal(root, process.env.OI_COMPUTER_ROOT);
assert.match(root, /\/oi-computer\.\w+$/);
const extension = root + "/dist";
export const fixture = "https://fixture.invalid/pricing?private=not-for-export";
const click = (page, name) =>
  page.getByRole("button", { name, exact: true }).click();
// One request shows at a time, so these reach the hidden ones too.
const requests = (p) => p.locator('textarea[aria-label="Request"]');
// The library names a review by its page, date and number of requests, so a
// review is found here by its first request and opened by its row.
export async function openReview(p, request) {
  const id = await p.evaluate(async (request) => {
    const { local } = await import("./library.js");
    for (const row of await local("", "list")) {
      if (row.blocked) continue;
      const { items } = await local(row.id, "get");
      if (items[0]?.request.includes(request)) return row.id;
    }
  }, request);
  assert(id, "No review starts with " + request);
  const row = p.locator('[id="review-' + id + '"]');
  assert.doesNotMatch(await row.innerText(), new RegExp(request));
  await row.locator("button.name").click();
}
const showRequest = (p, number) =>
  p.getByRole("button", { name: "Request " + number, exact: true }).click();
// The last thing a review builds, so the page is complete once it exists.
export const ready = (p) =>
  p.locator("header .menu button.danger").waitFor({ state: "attached" });
// The line under the header while the review shares screenshots.
export const sharing = (p) => p.locator("header .sharing");
// Stop this review's shares from that line, which then goes and says no more.
export async function stopSharing(p) {
  const line = sharing(p);
  await line.getByText(/shared with your agents until/i).waitFor();
  await line.getByRole("button", { name: "Stop sharing", exact: true }).click();
  await line.waitFor({ state: "hidden" });
  assert.equal(await p.getByText(/Sharing stopped/).count(), 0);
  assert.equal(
    await p.locator("#send").evaluate((b) => b === document.activeElement),
    true,
  );
}
// What one click on the header button would copy as text.
const outgoing = (p) =>
  p.evaluate(async () => {
    const { local } = await import("./library.js");
    const { textHandoff } = await import("./portable.js");
    const [row] = await local("", "list");
    const review = await local(row.id, "get");
    return textHandoff(review.items, review.origin);
  });

// Open the fixture and start a recording of it from the toolbar. On a busy CI
// machine Chrome can time out on the tab's video in both of the recorder's own
// tries. That start leaves nothing behind, so make one more, as a reviewer
// would. Any other failure is reported at once.
export async function startRecording(ctx, id, read = false) {
  for (let last = false; ; last = true) {
    const page = await ctx.newPage();
    await page.goto(fixture);
    await page.bringToFront();
    const cdp = await ctx.browser().newBrowserCDPSession();
    const targetId = (
      await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] })
    ).targetInfos.find((t) => t.url === fixture).targetId;
    const next = ctx.waitForEvent("page", { timeout: 15000 });
    const waiting = await startReview(cdp, id, targetId, read);
    const p = await next;
    p.setDefaultTimeout(18000);
    const stop = p.getByText("Stop", { exact: true });
    let cause;
    try {
      // Long enough for both of the recorder's tries.
      await stop
        .or(p.locator("#status .problem"))
        .first()
        .waitFor({ timeout: 45000 });
      if (await stop.isVisible()) return { page, p, cdp, targetId, waiting };
    } catch (error) {
      cause = error;
    }
    // The page is synthetic, so quote it.
    const said = await p.locator("body").innerText().catch(String);
    if (last || !said.includes("Timeout starting video source"))
      throw Error("Recording did not start at " + p.url() + ": " + said, {
        cause,
      });
    console.log("Chrome timed out on the tab's video. Starting once more.");
    await cdp.detach();
    await p.close();
    await page.close();
  }
}

export async function capture(ctx, id) {
  const { page, p, cdp, targetId } = await startRecording(ctx, id);
  await page.evaluate(() => scrollBy(0, 100));
  await page.waitForTimeout(650);
  await page.locator("button").nth(1).hover();
  await page.waitForTimeout(1800);
  await cdp.send("Extensions.triggerAction", { id, targetId });
  await p.bringToFront();
  await p.locator("#replay").waitFor();
  await ready(p);
  // Exercise messaging before the recorder document is closed or reloaded.
  assert.deepEqual(
    await p.evaluate(() =>
      chrome.runtime.sendMessage({
        type: "live",
        action: "list",
        review: "fresh-recording",
      }),
    ),
    [],
  );
  await page.close();
  return p;
}

// With a connector, Copy for AI shares the screenshots by reference.
export async function edit(
  p,
  synthetic,
  title = "Pro spacing",
  connected = false,
) {
  const fields = requests(p);
  assert.equal(await fields.count(), Number(synthetic));
  if (synthetic)
    assert.equal(await fields.first().inputValue(), "Make Pro smaller.");
  await p.locator("#replay").evaluate(
    (v) =>
      new Promise((resolve) => {
        v.onseeked = () => resolve();
        v.currentTime = 1.1;
      }),
  );
  for (let i = Number(synthetic); i < 3; i++) {
    if (i === 2)
      await p.locator("#replay").evaluate(
        (v) =>
          new Promise((done) => {
            v.onseeked = () => done();
            v.currentTime = 0.25;
          }),
      );
    await p.getByRole("slider", { name: "Recording position" }).press("Enter");
    await fields
      .nth(i)
      .fill(
        [
          "Pro spacing",
          "Keep the label [Pro](extra.png)",
          "Omit this private-note",
        ][i],
      );
  }
  await showRequest(p, 1);
  // An open list of targets is one line a choice.
  const target = p.locator("section:visible .target");
  await target.locator(".change").click();
  assert.equal(await target.locator("label small").count(), 0);
  assert.equal(await target.locator("label[title]").count(), 0);
  await target.getByRole("button", { name: "Done" }).click();
  await fields
    .first()
    .fill(title + " · " + (synthetic ? "processed" : "manual"));
  await p.getByRole("switch", { name: "Include motion" }).check();
  await p.getByText("Changes saved", { exact: true }).waitFor();
  // Screenshots exist before copying, so what the button does is settled.
  const cards = p.locator("section");
  for (let i = 0; i < 3; i++) {
    await cards
      .nth(i)
      .locator(i ? "img" : "video")
      .waitFor({ state: "attached" });
  }
  // One click, with no panel in between.
  const expected = await outgoing(p);
  assert(expected.includes(title));
  // Only the requests, the address of their page without its query and what
  // identifies their targets leave the browser.
  assert(expected.includes('Page "https://fixture.invalid/pricing"\n'));
  assert.doesNotMatch(
    expected,
    /not-for-export|audio.webm|video.webm|chrome-extension:|capturedTarget|events.json/i,
  );
  assert.equal(await p.locator("#outgoing").inputValue(), "");
  await p.evaluate(() => (window.copied = ""));
  await p.locator("#send").click();
  // No button offers a download, and none appears while copying.
  assert.equal(
    await p.getByRole("button", { name: /Download|codex/ }).count(),
    0,
  );
  if (connected) {
    await sharing(p)
      .getByText(
        /^Copied with \d screenshots?\. Shared with your agents until .+ (today|tomorrow) while Chrome stays open\.$/,
      )
      .waitFor();
    const prompt = await p.evaluate(() => window.copied);
    assert.match(prompt, /Reference [a-f0-9]{64}\n/);
    assert(!prompt.includes(title));
    // Nothing says who can read it before the click. Leave nothing shared.
    assert.equal(await p.getByText(/can read this review/).count(), 0);
    await stopSharing(p);
  } else if (synthetic) {
    // Chrome refused the clipboard: the exact text is shown, selected,
    // with a way back to the requests.
    const shown = p.locator("#outgoing");
    await shown.waitFor();
    await p.getByText(/^Chrome did not allow copying/).waitFor();
    assert.equal(await shown.inputValue(), expected);
    assert.equal(
      await shown.evaluate((v) =>
        v.value.slice(v.selectionStart, v.selectionEnd),
      ),
      expected,
    );
    await click(p, "Back to requests");
    await shown.waitFor({ state: "hidden" });
  } else {
    await p
      .getByText("Copied as text. Screenshots stay here without the connector.")
      .waitFor();
    assert.equal(await p.evaluate(() => window.copied), expected);
    // Without the connector nothing is shared, so no line says so.
    assert(await sharing(p).isHidden());
  }
  return expected;
}

if (process.argv[1].endsWith("/standalone.mjs")) {
  let identity;
  for (const synthetic of [false, true]) {
    if (synthetic) {
      const model = extension + "/models/Xenova/whisper-base.en";
      fs.mkdirSync(model, { recursive: true });
      fs.writeFileSync(model + "/config.json", "{}");
      fs.writeFileSync(
        extension + "/inference.js",
        `self.onmessage=({data})=>self.postMessage(data.length?{chunks:[{timestamp:[0.8,1.4],text:"Make Pro smaller."}]}:{error:"Expected samples"})`,
      );
    }
    const ctx = await chromium.launchPersistentContext(root + "/profile", {
      channel: "chromium",
      headless: true,
      args: [
        "--auto-accept-camera-and-microphone-capture",
        "--enable-unsafe-extension-debugging",
        "--use-fake-device-for-media-stream",
        "--disable-extensions-except=" + extension,
        "--load-extension=" + extension,
      ],
    });
    try {
      const unexpected = [];
      ctx.on("request", (req) => {
        if (/^https?:/.test(req.url()) && req.url() !== fixture)
          unexpected.push(req.method());
      });
      await ctx.setOffline(true);
      await ctx.route(/^https?:/, (route) => {
        if (route.request().url() === fixture)
          return route.fulfill({
            contentType: "text/html",
            body: fs.readFileSync("fixtures/pricing.html", "utf8"),
          });
        unexpected.push(route.request().method());
        return route.abort();
      });
      await ctx.addInitScript(
        (deny) =>
          Object.defineProperty(navigator, "clipboard", {
            value: {
              writeText: async (text) => {
                if (deny) throw Error("Clipboard denied");
                window.copied = text;
              },
            },
          }),
        synthetic,
      );
      const worker =
        ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
      const id = new URL(worker.url()).host;
      identity ??= id;
      assert.equal(identity, id);
      // The Chrome Web Store item. Another ID would leave every library behind.
      assert.equal(id, "cnaciokgogcilbochoggbkcehobeooea");
      const home = ctx.pages()[0];
      const url = new URL("review.html", worker.url()).href;
      // The guide opens by itself on install and not on the later reload.
      const guide = new URL("review.html#guide", worker.url()).href;
      if (!synthetic) {
        const welcome =
          ctx.pages().find((page) => page !== home) ??
          (await ctx.waitForEvent("page"));
        await welcome.waitForURL(guide);
        await welcome.bringToFront();
        for (const title of [
          "Pin Oi to the toolbar",
          "Allow the microphone",
          "Connect your agent",
          "Record your first review",
        ])
          await welcome.getByRole("heading", { name: title }).waitFor();
        await welcome
          .locator("#pinned")
          .getByText(/pinned/i)
          .waitFor();
        await welcome
          .locator("#shortcut")
          .getByText(/Oi menu/)
          .waitFor();
        // Chrome assigns a suggested key only when nothing else holds it.
        const assigned = await welcome.locator("#shortcut kbd").textContent();
        assert.match(assigned, /^(⌥O|Alt\+O)$/);
        console.log("Shortcut assigned on a fresh install: " + assigned);
        // Connector setup stays in Options. The guide only reads the permission.
        await welcome
          .locator("#access")
          .getByText("Recommended · Apple Silicon Mac")
          .waitFor();
        assert.equal(
          await welcome
            .getByRole("tabpanel", { name: "Getting started" })
            .getByText("brew install julienzmiro/oi/oi")
            .count(),
          0,
        );
        // What the connector gives, and three steps to a first review.
        const intro = welcome.getByRole("tabpanel", {
          name: "Getting started",
        });
        await intro
          .getByText(/your agent sees the screenshot of each request/)
          .waitFor();
        await intro.getByText(/receive it straight from Chrome/).waitFor();
        assert.equal(await intro.locator("ol > li").count(), 3);
        // The mark heads the tabs at the least height the brand allows with
        // depth, and is named in full for a screen reader.
        assert.equal(
          await welcome.locator("h1").getAttribute("aria-label"),
          "Oi computer",
        );
        assert.equal(
          await welcome
            .locator("h1 oi-logo svg")
            .evaluate((mark) =>
              Math.round(mark.getBoundingClientRect().height),
            ),
          64,
        );
        const allow = welcome.getByRole("button", { name: "Allow microphone" });
        await allow.click();
        await welcome.getByText("Allowed ✓").waitFor();
        assert(await allow.isHidden());
        // The guide is a tab beside the others and its buttons lead to Options.
        const started = welcome.getByRole("tab", { name: "Getting started" });
        assert.equal(await started.getAttribute("aria-selected"), "true");
        assert.equal(
          await welcome.getByRole("heading", { level: 1 }).count(),
          1,
        );
        await welcome
          .getByRole("button", { name: "Open connector setup" })
          .click();
        await welcome
          .getByRole("tabpanel", { name: "Options" })
          .getByRole("heading", { name: "Connector", exact: true })
          .waitFor();
        assert.equal(await started.getAttribute("aria-selected"), "false");
        assert.equal(new URL(welcome.url()).hash, "");
        await started.click();
        await welcome
          .getByRole("heading", { name: "Record your first review" })
          .waitFor();
        assert.equal(welcome.url(), guide);
        // Leave the first Start review on its usual microphone step.
        await welcome.evaluate(() => chrome.storage.local.remove("microphone"));
        await welcome.close();
      }
      await home.goto(url);
      assert(!ctx.pages().some((page) => page.url() === guide));
      // On a tab that cannot be recorded the popup says so before a click.
      // Opened as a tab, the popup is itself such a tab.
      const popup = await ctx.newPage();
      await popup.goto(new URL("popup.html", worker.url()).href);
      await popup
        .getByText(
          "This tab cannot be recorded. Open a web page to start a review.",
        )
        .waitFor();
      assert(await popup.locator("#start").isDisabled());
      assert(await popup.locator("#reviews").isEnabled());
      // The first usable button is focused. Up and Down skip the disabled
      // Start review and wrap around.
      const focused = () => popup.evaluate(() => document.activeElement?.id);
      assert.equal(await focused(), "reviews");
      assert.equal(await popup.locator("#start kbd").textContent(), "1");
      for (const [key, id] of [
        ["ArrowDown", "options"],
        ["ArrowDown", "reviews"],
        ["ArrowUp", "options"],
      ]) {
        await popup.keyboard.press(key);
        assert.equal(await focused(), id);
      }
      // 1 does nothing while Start review is disabled. 2 opens Reviews.
      const before = ctx.pages().length;
      await popup.keyboard.press("1");
      const [library] = await Promise.all([
        ctx.waitForEvent("page"),
        popup.keyboard.press("2"),
      ]);
      await library.waitForURL(/review\.html#reviews$/);
      assert.equal(ctx.pages().length, before + 1);
      await library.close();
      await popup.close();
      assert(
        (await home.getByText("Connect Mac app", { exact: true }).count()) ===
          0,
      );
      if (!synthetic) {
        const options = home.getByRole("tab", { name: "Options" });
        const recordings = home.getByRole("tab", { name: "Reviews" });
        const setup = home.getByText(/Speech model not bundled/);
        await setup.waitFor();
        const panel = home.getByRole("tabpanel", { name: "Options" });
        assert.deepEqual(await panel.getByRole("heading").allTextContents(), [
          "Recording",
          "Connector",

          "Processing",
          "Provider API keys",
        ]);
        // The keys section says what a key is for and where it is kept.
        // Without connector access it also says how to add one.
        await panel
          .getByText(/Optional\. A key lets you choose OpenAI or Anthropic/)
          .waitFor();
        await panel.getByText(/Keys are kept in your Mac Keychain/).waitFor();
        await panel
          .getByText("To add a key, set up the connector above.")
          .waitFor();
        assert.equal(await panel.locator("fieldset:visible").count(), 0);
        assert.equal(
          await panel.getByText("Add an agent later via MCP").count(),
          0,
        );
        // Each Allow names what it allows. The connection row has a state
        // before Chrome may reach the connector, and its button is a link.
        assert.equal(
          await panel
            .getByRole("button", { name: "Allow", exact: true })
            .count(),
          0,
        );
        await panel.getByRole("button", { name: "Allow connector" }).waitFor();
        assert.match(
          await panel.locator("#connector-state").innerText(),
          /Not connected\. Allow the connector above first\./,
        );
        assert.match(
          await panel
            .getByRole("button", { name: "Check connector" })
            .getAttribute("class"),
          /\boi-link\b/,
        );
        assert.deepEqual(await panel.locator("label[for]").allInnerTexts(), [
          "Transcription",
          "Requests",
        ]);
        const command = panel.locator("#connector-setup code");
        assert(await command.isVisible());
        assert.equal(
          await panel
            .getByRole("button", { name: "Setup instructions" })
            .count(),
          0,
        );
        const group = panel.locator(
          '.option-group:has(h2:text-is("Connector"))',
        );
        assert.deepEqual(
          await group.locator("> .step strong").allInnerTexts(),
          [
            "Download the connector",
            "Install the connector",
            "Browser access to connector",
          ],
        );
        assert(
          await group
            .getByText("brew install julienzmiro/oi/oi", { exact: true })
            .isVisible(),
        );
        assert(
          await group
            .getByRole("button", { name: "Copy download command" })
            .isVisible(),
        );
        assert(
          await group
            .locator("> .status-footer:last-child")
            .getByRole("button", { name: "Check connector" })
            .isVisible(),
        );
        assert(
          await panel
            .getByRole("button", { name: "Copy command", exact: true })
            .isVisible(),
        );
        assert((await command.innerText()) === "oi install " + id + " --apply");
        assert.equal(await group.getByRole("checkbox").count(), 0);
        await group
          .locator("> .step:has-text('Browser access') + p")
          .getByRole("button", { name: "Allow connector" })
          .waitFor();
        assert.equal(await panel.getByRole("combobox").count(), 2);
        const notice = panel
          .locator(".option-group")
          .filter({ hasText: "Pick the AI models" })
          .getByRole("status", { includeHidden: true });
        assert.equal(await notice.count(), 2);
        for (const each of await notice.all()) assert(await each.isHidden());
        // Without a saved key a cloud provider cannot be chosen.
        await panel
          .locator("#speech option:disabled")
          .filter({ hasText: "needs the connector" })
          .waitFor({ state: "attached" });
        assert.deepEqual(
          await panel
            .locator("select option")
            .evaluateAll((nodes) =>
              nodes.map((n) => [n.value, n.disabled, n.selected]),
            ),
          [
            ["Local", false, true],
            ["OpenAI", true, false],
            ["Local", false, true],
            ["OpenAI", true, false],
            ["Anthropic", true, false],
          ],
        );
        await options.press("ArrowLeft");
        assert.equal(await recordings.getAttribute("aria-selected"), "true");
        assert.equal(await setup.isVisible(), false);
        await home.getByText(/Your first review will appear here/).waitFor();
        await recordings.press("ArrowRight");
        assert.equal(await options.getAttribute("aria-selected"), "true");
        await setup.waitFor();
        await home
          .getByRole("button", { name: "Allow microphone", exact: true })
          .click();
        await home.getByText("· Allowed", { exact: true }).waitFor();
      } else {
        await home.getByRole("tab", { name: "Reviews" }).click();
        await home.locator("section.review button.name").first().click();
        assert.equal(
          await requests(home).first().inputValue(),
          "Pro spacing · manual",
        );
        await home.goto(url);
      }
      const p = await capture(ctx, id);
      const transcript = p.getByRole("button", {
        name: "Transcript",
        exact: true,
      });
      const more = p.getByLabel("More actions");
      await more.waitFor();
      if (synthetic) {
        await more.click();
        await transcript.click();
        await p
          .locator("aside")
          .getByText("Make Pro smaller.", { exact: true })
          .waitFor();
        // The line is already a request: it says so and leads to it.
        const line = p.locator(".line");
        assert(
          await line.getByRole("button", { name: "Use as request" }).isHidden(),
        );
        await line.getByText("In the review as").waitFor();
        await line.getByRole("button", { name: "Request 1" }).click();
        await p.getByRole("heading", { name: "Request 1 of 1" }).waitFor();
        assert.equal(await requests(p).count(), 1);
      } else await p.getByText(/No transcript yet/).waitFor();
      await edit(p, synthetic);
      if (synthetic) {
        const previous = await p.locator("#replay").elementHandle();
        await p.getByLabel("More actions").click();
        await click(p, "Retry on-device processing");
        await previous.waitForElementState("hidden");
        await ready(p);
        assert.equal(
          await requests(p).first().inputValue(),
          "Pro spacing · processed",
        );
      }
      if (synthetic) {
        // One recognition pass with no speech, then one with only narration.
        for (const text of ["", "Now I am scrolling down."]) {
          await p.evaluate(async (text) => {
            const { local } = await import("./library.js");
            const { reviewContext } = await import("./client.js");
            const { openReview } = await import("./editor.js");
            const [row] = await local("", "list");
            await local(row.id, "save", []);
            await local(row.id, "inference", {
              segments: text ? [{ text, startMs: 500, endMs: 1300 }] : [],
              items: [],
            });
            await openReview(reviewContext(row.id));
          }, text);
          if (!text) await p.getByText(/No speech recognized/).waitFor();
          else {
            await p.getByText(text, { exact: true }).waitFor();
            await click(p, "Use as request");
            assert.equal(await requests(p).first().inputValue(), text);
            await p
              .getByText("Request added. Check its wording and target.")
              .waitFor();
            await p.reload();
            await p.getByRole("tab", { name: "Reviews" }).click();
            await openReview(p, text);
            assert.equal(await requests(p).first().inputValue(), text);
          }
        }
      }
      assert.deepEqual(unexpected, []);
      assert(
        await p.evaluate(
          async () =>
            !Object.keys(await chrome.storage.local.get(null)).some(
              (k) => k === "key" || k.startsWith("evidence-"),
            ),
        ),
      );
      console.log(
        synthetic ? "Restart + fixture processing" : "Manual without weights",
        "passed offline, no connector requests",
      );
    } finally {
      await ctx.close();
    }
  }
}
