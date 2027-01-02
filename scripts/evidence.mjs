import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { chromium } from "playwright";
import sharp from "sharp";

const root = process.cwd();
assert.equal(process.env.HOME, root);
assert.equal(process.env.OI_COMPUTER_ROOT, root);
assert.match(root, /\/oi-computer\.\w+$/);
const ext = root + "/dist";
const ctx = await chromium.launchPersistentContext(root + "/profile", {
  channel: "chromium",
  headless: true,
  args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext],
});
try {
  const worker =
    ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  const url = new URL("review.html", worker.url()).href;
  const pricing = await ctx.newPage();
  await pricing.setContent(fs.readFileSync("fixtures/pricing.html", "utf8"));
  await pricing.setViewportSize({ width: 1000, height: 680 });
  await pricing.evaluate(() => scrollTo(0, 100));
  const pro = pricing.getByRole("button", { name: "Choose plan" }).nth(1);
  const cards = pricing.locator("article");
  const bounds = () =>
    cards.evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().toJSON()),
    );
  const resting = await bounds();
  await pro.hover();
  assert.deepEqual(await bounds(), resting);
  await pricing.mouse.move(0, 0);
  assert.deepEqual(await bounds(), resting);
  // Simulate a layout shift only for the evidence comparison below.
  await pricing.addStyleTag({
    content: "main:has(article:hover) { transform: translateY(-14px); }",
  });
  const before = await pricing.screenshot();
  const solo = await pricing.locator("button").first().boundingBox();
  const initial = await pro.boundingBox();
  await pro.hover();
  const rect = await pro.boundingBox();
  assert.equal(initial.y - rect.y, 14);
  assert.equal(await pricing.evaluate(() => scrollY), 100);
  const after = await pricing.screenshot();
  await pricing.close();
  const result = spawnSync(
    ffmpeg.path,
    [
      "-loglevel",
      "error",
      "-f",
      "image2pipe",
      "-framerate",
      "20",
      "-i",
      "pipe:0",
      "-vf",
      "scale=1250:850",
      "-c:v",
      "libvpx",
      "-deadline",
      "realtime",
      "-b:v",
      "3M",
      "-g",
      "10",
      "-f",
      "webm",
      "pipe:1",
    ],
    {
      input: Buffer.concat(
        Array.from({ length: 50 }, (_, i) => (i < 20 ? before : after)),
      ),
      maxBuffer: 4000000,
    },
  );
  assert.equal(result.status, 0);
  const p = await ctx.newPage();
  p.setDefaultTimeout(16000);
  await p.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value) => {
          window.copied = value;
        },
      },
    });
  });
  await p.goto(url);
  const id = await p.evaluate(
    async ({ rect, data }) => {
      const { local } = await import("./library.js");
      const id = await local("", "new");
      const media = new Blob([Uint8Array.fromBase64(data)], {
        type: "video/webm",
      });
      const event = {
        ms: 1100,
        x: rect.x + rect.width / 2,
        y: rect.y + rect.height / 2,
        w: 1000,
        h: 680,
        page: "/pricing",
        kind: "click",
        target: { role: "button", section: "Pro", name: "Choose plan", rect },
      };
      await local(id, "video", { media, events: [event] });
      await local(id, "finish", { events: [] });
      return id;
    },
    { rect, data: result.stdout.toString("base64") },
  );
  const digest = () =>
    p.evaluate(async (id) => {
      const { local } = await import("./library.js");
      const src = await local(id, "file", {}, "video.webm");
      try {
        return Array.from(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              await (await fetch(src)).arrayBuffer(),
            ),
          ),
        );
      } finally {
        URL.revokeObjectURL(src);
      }
    }, id);
  const original = await digest();
  const chunks = () =>
    p.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const db = indexedDB.open("oi");
          db.onerror = reject;
          db.onsuccess = () => {
            const count = db.result
              .transaction("chunks")
              .objectStore("chunks")
              .count();
            count.onsuccess = () => resolve(count.result);
            count.onerror = reject;
            db.result.close();
          };
        }),
    );
  assert.equal(await chunks(), 2);
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  // The header button, and the text one click on it copies.
  const send = p.locator("#send");
  const copied = async () => {
    await p.evaluate(() => (window.copied = ""));
    await send.click();
    await p.waitForFunction(() => !!window.copied);
    return p.evaluate(() => window.copied);
  };
  async function open() {
    await p.reload();
    await p.getByRole("tab", { name: "Reviews" }).click();
    await p.locator("section.review button.name").first().click();
    await p.locator("#replay").waitFor();
  }
  async function seek(t) {
    await p.locator("#replay").evaluate(
      (v, t) =>
        new Promise((resolve) => {
          v.onseeked = () => resolve();
          v.currentTime = t;
        }),
      t,
    );
  }
  await open();
  await seek(1.1);
  await p.getByRole("slider", { name: "Recording position" }).press("Enter");
  await p.getByLabel("Request", { exact: true }).fill("Keep Pro steady");
  // Add screenshot is offered only without one, so a re-render removes first.
  const preview = async () => {
    const add = p.getByRole("button", { name: "Add screenshot", exact: true });
    const remove = p.getByRole("button", {
      name: "Remove screenshot",
      exact: true,
    });
    await add.or(remove).waitFor();
    if (await remove.isVisible()) await remove.click();
    await add.click();
  };
  const imgs = p.locator("section:visible img");
  await preview();
  await imgs.first().waitFor();
  const bytes = async (locator) =>
    Buffer.from(
      await locator.evaluate(async (m) =>
        new Uint8Array(await (await fetch(m.src)).arrayBuffer()).toBase64(),
      ),
      "base64",
    );
  const scale = 1.25;
  const x = Math.round((rect.x + rect.width / 2) * scale);
  const y = Math.round(rect.y * scale);
  async function pixels(src) {
    const { data, info } = await sharp(src)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.equal(info.width, 1250);
    return (x, y) =>
      data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3);
  }
  const annotated = await pixels(await bytes(imgs));
  // The yellow line is centred on the edge of the target.
  assert.deepEqual([...annotated(x, y)], [255, 225, 0]);
  assert.deepEqual(
    [...annotated(x + 10, Math.round((rect.y + rect.height / 2) * scale))],
    [255, 225, 0],
  );
  console.log("Scrolled Pro annotation and pointer verified at 1.25x");
  const old = await imgs.getAttribute("src");
  // Turn motion on while an earlier edit is being saved. "Changes saved" must
  // wait for it, or the reload below loses it.
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      IDBObjectStore.prototype.put = put;
      const request = put.apply(this, args);
      document
        .querySelector("section:not([hidden]) input[role=switch]")
        .click();
      return request;
    };
  });
  await p.getByLabel("Request", { exact: true }).fill("Keep Pro steady");
  await p.waitForFunction(() =>
    document.querySelector("section:not([hidden]) input[role=switch]:checked"),
  );
  assert.equal(await imgs.count(), 0);
  assert(
    await p.evaluate(
      (src) =>
        fetch(src).then(
          () => false,
          () => true,
        ),
      old,
    ),
  );
  await p.getByText("Changes saved", { exact: true }).waitFor();
  await open();
  assert.equal(await imgs.count(), 0);
  await preview();
  const clip = p.locator("section video");
  await clip.waitFor().catch(async (error) => {
    const said = await p.locator("body").innerText();
    throw Error("No motion clip. The page says: " + said, { cause: error });
  });
  const top = async (src) => {
    const pixel = await pixels(src);
    for (
      let i = Math.round(solo.y * scale) - 26;
      i < solo.y * scale + 15;
      i++
    ) {
      const [r, g, b] = pixel(Math.round((solo.x + solo.width / 2) * scale), i);
      if (r < 60 && g < 100 && b < 100) return i;
    }
    throw Error("Button missing");
  };
  const shift = async (a, b) => {
    const delta = (await top(a)) - (await top(b));
    assert(Math.abs(delta - 14 * scale) < 3, "Unexpected shift " + delta);
  };
  await shift(await bytes(imgs.first()), await bytes(imgs.last()));
  const decoded = spawnSync(
    ffmpeg.path,
    [
      "-i",
      "pipe:0",
      "-vf",
      "fps=10,scale=1250:850",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "pipe:1",
    ],
    { input: await bytes(clip), maxBuffer: 65000000 },
  );
  assert.equal(decoded.status, 0);
  assert(!decoded.stderr.toString().includes("Audio:"));
  const size = 1250 * 850 * 3;
  const count = decoded.stdout.length / size;
  assert(Math.abs(count - 12) <= 2, "clip duration " + count);
  const frame = (i) =>
    sharp(decoded.stdout.subarray(i * size, (i + 1) * size), {
      raw: { width: 1250, height: 850, channels: 3 },
    })
      .png()
      .toBuffer();
  await shift(await frame(1), await frame(7));
  console.log(
    "Before and hover PNGs and silent clip verified",
    count * 100,
    "ms",
  );
  await click("Remove screenshot");
  assert.equal(await clip.count(), 0);
  // Without a screenshot there is no motion to choose.
  await p
    .getByRole("switch", { name: "Include motion" })
    .waitFor({ state: "hidden" });
  await click("Add screenshot");
  await p.getByRole("switch", { name: "Include motion" }).uncheck();
  await preview();
  await imgs.waitFor();
  const none = p.getByRole("radio", { name: "Something else" });
  // The choices stay closed until the reviewer asks.
  assert.equal(
    await p.locator(".target .current").innerText(),
    "button “Choose plan” in Pro",
  );
  assert.equal(await p.locator(".target summary").count(), 0);
  assert(!(await none.isVisible()));
  // A request keeps its time. One added before the row moved shows that frame.
  await seek(0.25);
  await p.getByRole("slider", { name: "Recording position" }).press("Enter");
  await p.getByRole("heading", { name: "Request 2 of 2" }).waitFor();
  await imgs.waitFor();
  assert(Math.abs((await top(await bytes(imgs))) - solo.y * scale) < 3);
  assert.equal(
    await p.getByRole("button", { name: "Use playhead time" }).count(),
    0,
  );
  await click("Remove request");
  await p.getByRole("heading", { name: "Request 1 of 1" }).waitFor();
  await p.locator(".target .change").click();
  await none.check();
  assert.match(await copied(), /Target not identified/);
  assert.equal(await imgs.count(), 0);
  await preview();
  await p.getByText(/Target unconfirmed/).waitFor();
  assert(Math.abs((await top(await bytes(imgs))) - (solo.y - 14) * scale) < 3);
  await p.getByRole("switch", { name: "Include motion" }).check();
  await p.evaluate(() => (MediaRecorder.isTypeSupported = () => false));
  await preview();
  await p.getByText(/Screenshot unavailable/).waitFor();
  assert.equal(await imgs.count(), 0);
  assert((await copied()).includes("Keep Pro steady"));
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      IDBObjectStore.prototype.put = put;
      throw new DOMException("Full", "QuotaExceededError");
    };
  });
  // The failed save is reported and Save now retries it.
  await p.getByLabel("Request", { exact: true }).fill("Keep Pro steady");
  await p.locator("#status").filter({ hasText: "Storage is full." }).waitFor();
  await p.getByText("Not saved", { exact: true }).waitFor();
  assert(await none.isChecked());
  await click("Save now");
  await p.getByText("Changes saved", { exact: true }).waitFor();
  await open();
  // The choices start closed even with no target chosen.
  assert.equal(
    await p.locator(".target .current").innerText(),
    "No target selected",
  );
  assert(!(await none.isVisible()));
  await p.locator(".target .change").click();
  assert(await none.isChecked());
  assert.deepEqual(await digest(), original);
  // A truncated decoder input must leave the saved draft and copy usable.
  await p.locator("#replay").evaluate((v) => {
    v.src = URL.createObjectURL(new Blob(["cut"], { type: "video/webm" }));
  });
  await preview();
  await p.getByText(/Screenshot unavailable/).waitFor();
  // One click copies. No panel opens and the request stays in view.
  assert((await copied()).includes("Keep Pro steady"));
  await p.getByText("Copied", { exact: true }).waitFor();
  await p.getByRole("heading", { name: "Request 1 of 1" }).waitFor();
  assert.equal(await p.locator("#preview, #outgoing:visible").count(), 0);
  await open();
  await p.getByRole("switch", { name: "Include motion" }).uncheck();
  await preview();
  await imgs.waitFor();
  // The timeline has a pin per request. A pin opens its request at its time.
  const pin = (n) =>
    p.getByRole("button", { name: "Request " + n, exact: true });
  const shown = (text) => p.getByRole("heading", { name: text }).waitFor();
  const time = () => p.locator("#replay").evaluate((v) => v.currentTime);
  await seek(0);
  await pin(1).click();
  assert(Math.abs((await time()) - 1.1) < 0.01);
  // A free spot in the pin lane adds a request there and moves the replay.
  const lane = await p.locator(".pins").boundingBox();
  await p
    .locator(".pins")
    .click({ position: { x: lane.width * 0.9, y: lane.height / 2 } });
  await shown("Request 2 of 2");
  assert((await time()) > 1.5);
  // Outside a text field, K and J step between requests and Space plays
  // and pauses. Inside one they are typed.
  await p.keyboard.press("k");
  await shown("Request 2 of 2");
  await p.locator('textarea[aria-label="Request"]').nth(1).fill("");
  await p.locator(".stage").click({ position: { x: 3, y: 3 } });
  await p.keyboard.press("k");
  await shown("Request 1 of 2");
  assert(Math.abs((await time()) - 1.1) < 0.01);
  await p.keyboard.press("j");
  await shown("Request 2 of 2");
  await p.keyboard.press("Space");
  await p.waitForFunction(() => !document.querySelector("#replay").paused);
  await p.keyboard.press("Space");
  await p.waitForFunction(() => document.querySelector("#replay").paused);
  // The header button opens a blank request instead of copying.
  await pin(1).click();
  await shown("Request 1 of 2");
  await p.evaluate(() => (window.copied = ""));
  await send.click();
  // The problem sits beside the blank request, not in the bar, and goes
  // once the request is filled or removed.
  const blank = p
    .getByRole("alert")
    .filter({ hasText: "This request is blank" });
  await blank.waitFor();
  await shown("Request 2 of 2");
  assert.doesNotMatch(await p.locator("#status").innerText(), /blank/);
  assert.equal(await p.evaluate(() => window.copied), "");
  const second = p.locator('textarea[aria-label="Request"]').nth(1);
  await second.fill("Filled in");
  await blank.waitFor({ state: "hidden" });
  // A question or an observation gets a suggestion under the request. It
  // is sent as written all the same.
  const advice = p.locator("p.advice:visible");
  assert.equal(await advice.count(), 0);
  await second.fill("Why does this jump?");
  await advice
    .getByText(/^This reads as a question\. .*Say what should/)
    .waitFor();
  await send.click();
  await p.waitForFunction(() => window.copied.includes("Why does this jump?"));
  await p.evaluate(() => (window.copied = ""));
  await second.fill("The row looks off.");
  await advice.getByText(/^This reads as an observation\./).waitFor();
  await second.fill("Stop the row from jumping.");
  await advice.waitFor({ state: "hidden" });
  await second.fill("");
  await send.click();
  await blank.waitFor();
  await click("Remove request");
  await shown("Request 1 of 1");
  assert.equal(await blank.count(), 0);
  // Removing a request offers Undo, which puts the same saved request back
  // with its target and what was decided about its screenshot.
  const itemsNow = () =>
    p.evaluate(async () => {
      const { local } = await import("./library.js");
      const [row] = await local("", "list");
      return (await local(row.id, "get")).items;
    });
  const savedNote = p.getByText("Changes saved", { exact: true });
  const removedNote = p.getByText("Request removed.");
  await p.getByLabel("Request", { exact: true }).fill("Keep Pro steady");
  await savedNote.waitFor();
  const kept = await itemsNow();
  assert.equal(kept.length, 1);
  await imgs.first().waitFor();
  await click("Remove request");
  await shown("No requests");
  await removedNote.waitFor();
  await savedNote.waitFor();
  assert.deepEqual(await itemsNow(), []);
  await click("Undo");
  await shown("Request 1 of 1");
  assert(await removedNote.isHidden());
  await savedNote.waitFor();
  assert.deepEqual(await itemsNow(), kept);
  await imgs.first().waitFor();
  // A screenshot that was removed stays removed.
  await click("Remove screenshot");
  await click("Remove request");
  await click("Undo");
  await p.getByRole("button", { name: "Add screenshot" }).waitFor();
  assert.equal(await imgs.count(), 0);
  await click("Add screenshot");
  await imgs.first().waitFor();
  // The offer ends with the next edit.
  await p.getByRole("slider", { name: "Recording position" }).press("Enter");
  await shown("Request 2 of 2");
  await click("Remove request");
  await removedNote.waitFor();
  await p.getByLabel("Request", { exact: true }).fill("Keep Pro steady.");
  assert(await removedNote.isHidden());
  await savedNote.waitFor();
  assert.equal((await itemsNow()).length, 1);
  // Paused on a request, the replay outlines the chosen target, and
  // nothing when none is chosen, whatever was under the pointer.
  const outlined = (expected) =>
    p.waitForFunction((expected) => {
      const { outline } = document.querySelector(".screen canvas").dataset;
      if (!expected) return outline === "";
      const r = outline ? JSON.parse(outline) : {};
      return ["x", "y", "width", "height"].every((k) => r[k] === expected[k]);
    }, expected);
  await pin(1).click();
  assert(await p.locator("#replay").evaluate((v) => v.paused));
  await outlined(null);
  await p.locator(".target .change").click();
  // Pointing at a choice outlines it before it is chosen.
  const first = p.locator(".target label").first();
  await first.hover();
  await outlined(rect);
  await p.locator(".target .current").hover();
  await outlined(null);
  // A choice is one line, and words are asked for only in place of one.
  assert.equal(await p.locator(".target label small").count(), 0);
  const words = p.getByLabel("Describe the target");
  assert(await words.isVisible());
  await p.getByRole("radio").first().check();
  await outlined(rect);
  assert(await words.isHidden());
  await none.check();
  await outlined(null);
  // The words are sent in place of an element and go when one is chosen.
  await words.fill("the whole card");
  assert.match(
    await copied(),
    /Target described by reviewer — "the whole card"/,
  );
  await p.getByRole("radio").first().check();
  assert.doesNotMatch(await copied(), /the whole card/);
  await none.check();
  assert.equal(await words.inputValue(), "the whole card");
  await words.fill("");
  assert.match(await copied(), /Target not identified/);
  // Done closes the box and brings Change back.
  assert(await p.locator(".target .change").isHidden());
  await p.locator(".target").getByRole("button", { name: "Done" }).click();
  assert(await none.isHidden());
  assert(await p.locator(".target .change").isVisible());
  // The request field grows with its text.
  const field = p.getByLabel("Request", { exact: true });
  const height = () => field.evaluate((f) => f.getBoundingClientRect().height);
  const one = await height();
  await field.fill("Keep Pro steady. ".repeat(30));
  assert((await height()) > one * 2);
  assert.equal(await field.evaluate((f) => f.scrollHeight - f.clientHeight), 0);
  await field.fill("Keep Pro steady");
  assert.equal(await height(), one);
  // The time on a request replays from just before it.
  await seek(0);
  await p.getByRole("button", { name: /^Replay from / }).click();
  await p.waitForFunction(
    () => document.querySelector("#replay").currentTime > 0.6,
  );
  await p.locator("#replay").evaluate((v) => v.pause());
  // On the last request the arrow has nowhere to go and does not send.
  assert(
    await p
      .locator("aside")
      .getByRole("button", { name: "Next request", exact: true })
      .isDisabled(),
  );
  assert.equal(
    await p
      .locator("aside")
      .getByRole("button", { name: "Copy for AI", exact: true })
      .count(),
    0,
  );
  // A screenshot opens over the replay and closes again.
  await imgs.click();
  await p.locator(".enlarged img").waitFor();
  await p.keyboard.press("Escape");
  assert.equal(await p.locator(".enlarged").count(), 0);
  // Space opens it as Enter does, and does not play the replay.
  for (const key of ["Space", "Enter"]) {
    await imgs.focus();
    await p.keyboard.press(key);
    await p.locator(".enlarged img").waitFor();
    assert(await p.evaluate(() => document.querySelector("#replay").paused));
    await p.keyboard.press("Escape");
    assert.equal(await p.locator(".enlarged").count(), 0);
  }
  // A button reached by keyboard shows its hover look and no ring.
  await p.locator("#send").focus();
  await p.keyboard.press("Shift+Tab");
  await p.keyboard.press("Tab");
  assert.deepEqual(
    await p.locator("#send").evaluate((b) => {
      const s = getComputedStyle(b);
      return [b.matches(":focus-visible"), s.outlineStyle];
    }),
    [true, "none"],
  );
  // Escape closes the menu and returns to its button.
  const more = p.getByLabel("More actions");
  await more.click();
  const danger = p.locator("header .menu button.danger");
  await danger.waitFor();
  await danger.focus();
  await p.keyboard.press("Escape");
  await danger.waitFor({ state: "hidden" });
  assert(await more.evaluate((s) => s === document.activeElement));
  // The brand has no dark theme, so the page keeps its colours when the
  // system is dark.
  const paper = () =>
    p.evaluate(
      () => getComputedStyle(document.querySelector(".side")).backgroundColor,
    );
  assert.equal(await paper(), "rgb(255, 255, 255)");
  await p.emulateMedia({ colorScheme: "dark" });
  assert.equal(await paper(), "rgb(255, 255, 255)");
  await p.emulateMedia({ colorScheme: "light" });
  console.log("Timeline pins, lane request, blank check and replay verified");
  // A still of a spoken request shows the last moment on its target, or the
  // end of the span without one. Motion keeps the moment the pointer arrived.
  const times = await p.evaluate(async () => {
    const { locate } = await import("./evidence.js");
    const target = {
      role: "button",
      section: "Pro",
      name: "Choose plan",
      rect: { x: 0, y: 0, width: 80, height: 30 },
    };
    const events = [700, 1000, 1150, 1300, 1450, 3200].map((ms) => ({
      ms,
      x: 10,
      y: 10,
      w: 1000,
      h: 680,
      page: "/pricing",
      target: ms === 1450 ? null : target,
    }));
    const spoken = {
      kind: "static",
      startMs: 900,
      endMs: 3000,
      page: "/pricing",
      candidates: [target],
      selected: 0,
    };
    return [
      spoken,
      { ...spoken, kind: "motion" },
      { ...spoken, selected: null },
      { ...spoken, selected: null, kind: "motion" },
      { ...spoken, endMs: 900 },
    ].map((item) => locate(item, events).time);
  });
  assert.deepEqual(times, [1300, 1000, 3000, 900, 900]);
  console.log("Still and motion moments of a spoken request verified");
  // Edit screenshot lays frames from around the request above the timeline.
  // The chosen frame replaces the automatic one and survives a reopen.
  const shows = async (expected) => {
    for (let i = 0; i < 100; i++) {
      try {
        if ((await imgs.count()) === 1)
          if (Math.abs((await top(await bytes(imgs))) - expected) < 3) return;
      } catch {
        // The screenshot is being replaced.
      }
      await p.waitForTimeout(100);
    }
    throw Error("Screenshot did not change");
  };
  const frames = p.getByRole("group", { name: "Choose screenshot" });
  const moved = (solo.y - 14) * scale;
  await shows(moved);
  await click("Edit screenshot");
  await frames.waitFor();
  assert(Math.abs((await time()) - 1.1) < 0.01);
  // The recording is two and a half seconds, a frame every quarter second.
  assert.equal(
    await frames.getByRole("button", { name: /^Frame at / }).count(),
    10,
  );
  assert.equal(
    await p.getByRole("button", { name: "Use automatic" }).count(),
    0,
  );
  await click("Cancel");
  assert.equal(await frames.count(), 0);
  await shows(moved);
  await click("Edit screenshot");
  await frames.getByRole("button", { name: "Frame at 0:00.0" }).click();
  await p.waitForFunction(
    () => document.querySelector("#replay").currentTime === 0,
  );
  await click("Forward 0.1 seconds");
  await click("Use this frame");
  assert.equal(await frames.count(), 0);
  await shows(solo.y * scale);
  await p.getByText("Changes saved", { exact: true }).waitFor();
  await open();
  await shows(solo.y * scale);
  // The pin and the request keep their time.
  await pin(1).click();
  assert(Math.abs((await time()) - 1.1) < 0.01);
  await click("Edit screenshot");
  assert(Math.abs((await time()) - 0.1) < 0.01);
  // Another view closes the strip.
  await p.getByLabel("More actions").click();
  await click("Transcript");
  assert.equal(await frames.count(), 0);
  await click("Back to requests");
  await click("Edit screenshot");
  await click("Use automatic");
  await shows(moved);
  await p.getByText("Changes saved", { exact: true }).waitFor();
  console.log("Picked frame, reopen and return to automatic verified");
  assert.equal(await chunks(), 2);
  await p.getByLabel("More actions").click();
  await click("Delete recording and review");
  const question = p.getByRole("alertdialog");
  await question.getByRole("button", { name: "Delete review" }).click();
  await p.getByRole("tab", { name: "Reviews", selected: true }).waitFor();
  assert.equal(
    await p.evaluate(
      async () =>
        (await (await import("./library.js")).local("", "list")).length,
    ),
    0,
  );
  assert.equal(await chunks(), 0);
  // Bulk delete: three synthetic reviews and one from an unsupported version.
  await p.evaluate(async () => {
    const { local } = await import("./library.js");
    for (let i = 0; i < 3; i++)
      await local(await local("", "new"), "video", {
        media: new Blob(["synthetic"]),
        events: [],
      });
    await new Promise((resolve, reject) => {
      const db = indexedDB.open("oi");
      db.onerror = reject;
      db.onsuccess = () => {
        const tx = db.result.transaction("reviews", "readwrite");
        tx.objectStore("reviews").add({
          schemaVersion: 99,
          id: "unsupported",
          created: "2000-01-01T00:00:00.000Z",
        });
        tx.oncomplete = resolve;
        tx.onerror = reject;
        db.result.close();
      };
    });
  });
  const stored = () =>
    p.evaluate(
      async () =>
        (await (await import("./library.js")).local("", "list")).length,
    );
  await p.reload();
  await p.getByRole("tab", { name: "Reviews" }).click();
  const boxes = p.locator("section.review input[type=checkbox]:enabled");
  const all = p.getByRole("checkbox", { name: "Select all" });
  const bulk = p.getByRole("button", { name: /^Delete selected/ });
  await boxes.first().waitFor();
  // The unsupported review's checkbox is disabled. The bar with Select all and
  // Delete selected appears once a review is ticked.
  assert.equal(await p.locator("section").count(), 4);
  assert.equal(await boxes.count(), 3);
  assert.equal(
    await p.locator("section.review input[type=checkbox]:disabled").count(),
    1,
  );
  assert(await bulk.isHidden());
  assert.equal(await p.getByText("Stored in this browser.").count(), 0);
  assert.equal(await p.getByRole("heading", { name: "Reviews" }).count(), 0);
  await boxes.first().check();
  assert.equal(await bulk.textContent(), "Delete selected (1)");
  await all.check();
  assert.equal(await bulk.textContent(), "Delete selected (3)");
  await boxes.nth(1).uncheck();
  assert.equal(await bulk.textContent(), "Delete selected (2)");
  assert(await all.evaluate((box) => box.indeterminate && !box.checked));
  // The question names how many, and keeping them changes nothing.
  await bulk.click();
  assert.equal(
    await question.getByRole("heading").innerText(),
    "Delete 2 reviews?",
  );
  await question.getByRole("button", { name: "Keep them" }).click();
  await question.waitFor({ state: "detached" });
  assert.equal(await stored(), 4);
  assert.equal(await chunks(), 3);
  const reloaded = p.waitForEvent("load");
  await bulk.click();
  await question.getByRole("button", { name: "Delete 2 reviews" }).click();
  await reloaded;
  await boxes.first().waitFor();
  assert.equal(await stored(), 2);
  assert.equal(await chunks(), 1);
  assert.equal(await boxes.count(), 1);
  assert(await bulk.isHidden());
  console.log(
    "Reopen, exclusion, edits, fallback, original digest, deletion and bulk deletion verified",
  );
} finally {
  await ctx.close();
}
