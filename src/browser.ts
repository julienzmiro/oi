import { startReview } from "./toolbar-test.js";
import {
  measureCheckpoints,
  checkDiscard,
  injectQuota,
  verifyRecovery,
} from "./recovery-test.js";
import { chromium, type Page } from "playwright";
import fs from "node:fs";
import assert from "node:assert/strict";
const path = process.cwd() + "/dist";
assert.equal(process.cwd(), process.env.OI_COMPUTER_ROOT);
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const save = (file: string, value: unknown) =>
  fs.writeFileSync(file, JSON.stringify(value));
async function trackMedia(page: Page) {
  await page.evaluate(() => {
    const live = new Set<string>();
    const create = URL.createObjectURL.bind(URL),
      revoke = URL.revokeObjectURL.bind(URL);
    const report = () =>
      sessionStorage.setItem("activeMedia", String(live.size));
    URL.createObjectURL = (blob) => {
      const url = create(blob);
      live.add(url);
      report();
      return url;
    };
    URL.revokeObjectURL = (url) => {
      live.delete(url);
      report();
      revoke(url);
    };
    report();
  });
}
async function expectMedia(page: Page, count: number) {
  assert.equal(
    await page.evaluate(() => sessionStorage.getItem("activeMedia")),
    String(count),
  );
}
async function waitForVideo(control: Page) {
  const deadline = Date.now() + 10000;
  while (
    !(await control.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("oi");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const { local } = await import(chrome.runtime.getURL("library.js"));
      const [current] = await local("", "list");
      const chunks = db
        .transaction("chunks")
        .objectStore("chunks")
        .index("stream")
        .count([current.id, "video"]);
      db.close();
      return new Promise<boolean>((resolve, reject) => {
        chunks.onsuccess = () => resolve(chunks.result >= 2);
        chunks.onerror = () => reject(chunks.error);
      });
    }))
  ) {
    assert(Date.now() < deadline, "Expected two video chunks");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
async function checkProcessing(page: Page) {
  const rows = () =>
    page.evaluate(async () => {
      const { local } = await import(chrome.runtime.getURL("library.js"));
      return local("", "list");
    });
  const [original] = await rows();
  await page.evaluate(() =>
    chrome.storage.local.set({
      extraction: "OpenAI",
      extractionConsent: "OpenAI",
    }),
  );
  await page.reload();
  await page.getByRole("tab", { name: "Reviews" }).click();
  await page.locator("section.review button.name").click();
  await page.locator("canvas").waitFor({ state: "attached" });
  // One request shows at a time, so this reaches the hidden ones too.
  const fields = page.locator('textarea[aria-label="Request"]');
  await fields.first().fill("Keep my wording");
  await page.getByRole("slider", { name: "Recording position" }).press("Enter");
  await fields.nth(1).fill("Manual note");
  // Exercise the editor independently of native permissions. The providers
  // suite checks the real browser-to-connector boundary in a disposable home.
  await page.evaluate(async () => {
    const { processing } = await import(chrome.runtime.getURL("client.js"));
    let attempts = 0;
    processing.extract = async (
      provider: string,
      segments: unknown[],
      frames: string[],
    ) => {
      if (provider !== "OpenAI" || !segments.length || frames.length !== 1)
        throw Error("Wrong inputs");
      if (++attempts === 1) throw Error("Synthetic failure");
      const item = {
        startMs: 0,
        endMs: 1000,
        kind: "static",
        hint: "",
        reference: "",
        quote: "Make Pro smaller.",
        request: "Provider replacement",
      };
      return [item, { ...item, quote: "Pro", request: "New suggestion" }];
    };
  });
  const process = async () => {
    await page.getByLabel("More actions").click();
    await page.getByText("Process with selected providers").click();
  };
  await process();
  await page.getByText(/Synthetic failure/).waitFor();
  assert.equal(await fields.first().inputValue(), "Keep my wording");
  await process();
  await fields.nth(2).waitFor({ state: "attached" });
  assert.deepEqual(
    await fields.evaluateAll((nodes) =>
      nodes.map((n) => (n as HTMLInputElement).value),
    ),
    ["Keep my wording", "Manual note", "New suggestion"],
  );
  await page.locator("canvas").waitFor({ state: "attached" });
  await page.getByRole("button", { name: "Request 3", exact: true }).click();
  await page.getByRole("button", { name: "Remove request" }).click();
  const old = await page.locator("header").elementHandle();
  await process();
  await old!.waitForElementState("hidden");
  await page.locator("canvas").waitFor({ state: "attached" });
  assert.equal(await fields.count(), 2);
  assert.deepEqual(
    (await rows()).map((r: { id: string }) => r.id),
    [original.id],
  );

  console.log(
    "Provider reselection, automatic transcription and retries preserved edits and removals",
  );
}

async function reviewState(page: Page, original?: string) {
  return page.evaluate(async (original) => {
    const { local } = await import(chrome.runtime.getURL("library.js"));
    const entries = await local("", "list");
    const id = original ?? entries[0].id;
    const review = await local(id, "get");
    const media = [];
    for (const file of ["video.webm", "audio.webm"]) {
      const url = await local(id, "file", {}, file);
      try {
        const bytes = await (await fetch(url)).arrayBuffer();
        media.push([
          ...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        ]);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    return {
      id,
      count: entries.length,
      request: review.items[0]?.request,
      media,
    };
  }, original);
}
async function seedFutureRecord(page: Page) {
  const before = await reviewState(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("oi");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("reviews", "readwrite");
          tx.objectStore("reviews").add({
            id: "future",
            schemaVersion: 999,
            created: new Date().toISOString(),
          });
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
          db.close();
        };
      }),
  );
  return { ...before, count: 2 };
}

async function checkUpgrade(page: Page, id: string) {
  await page.getByText(/Unsupported record version/).waitFor();
  const results = await page.evaluate(async (id) => {
    const { local } = await import(chrome.runtime.getURL("library.js"));
    const original = await local(id, "get");
    const put = IDBObjectStore.prototype.put;
    let aborted = false;
    try {
      IDBObjectStore.prototype.put = function (value) {
        const request = put.call(this, value);
        this.transaction.abort();
        return request;
      };
      await local(id, "save", []);
    } catch {
      aborted = true;
    } finally {
      IDBObjectStore.prototype.put = put;
    }
    const unchanged =
      JSON.stringify(original) === JSON.stringify(await local(id, "get"));
    await local(id, "save", original.items);
    const upgraded = await local(id, "get");
    let refused = 0;
    for (const op of ["get", "save", "delete"]) {
      try {
        await local("future", op, []);
      } catch (e) {
        if (String(e).includes("Unsupported record version")) refused++;
      }
    }
    return { aborted, unchanged, refused, version: upgraded.schemaVersion };
  }, id);
  assert.deepEqual(results, {
    aborted: true,
    unchanged: true,
    refused: 3,
    version: 2,
  });
  console.log(
    "Interrupted save rolled back, retry succeeded, unknown version protected",
  );
}

async function standalone(
  mode: "manual" | "synthetic" | "recovery" = "manual",
) {
  const synthetic = mode === "synthetic";
  const extension = synthetic
    ? path + "-synthetic"
    : mode === "manual"
      ? path + "-upgrade"
      : path;
  if (mode === "manual") {
    fs.cpSync(path, extension, {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
    const manifest = extension + "/manifest.json";
    save(manifest, { ...read(manifest), version: "0.9" });
  }
  if (synthetic) {
    fs.cpSync(path, extension, { recursive: true });
    const model = extension + "/models/Xenova/whisper-base.en";
    fs.mkdirSync(model, { recursive: true });
    save(model + "/config.json", {});
    fs.writeFileSync(
      extension + "/inference.js",
      `
      self.onmessage = ({data}) => self.postMessage(data.length
        ? {chunks:[{timestamp:[0,1],text:"Make Pro smaller."}]}
        : {error:"Expected decoded microphone samples"});
    `,
    );
  }
  const profile = fs.mkdtempSync(
    (await import("node:os")).tmpdir() + "/oi-computer-",
  );
  const launch = () =>
    chromium.launchPersistentContext(profile, {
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
  let ctx = await launch();
  try {
    const worker =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const id = new URL(worker.url()).host;
    const options = await ctx.newPage();
    const url = "chrome-extension://" + id + "/review.html";
    await options.goto(url);
    if (!synthetic)
      await options.getByText(/Speech model not bundled/).waitFor();
    await options
      .getByRole("button", { name: "Allow microphone", exact: true })
      .click();
    await options.getByText("· Allowed", { exact: true }).waitFor();
    await options.waitForLoadState("load");
    if (synthetic) {
      await options.evaluate(() =>
        chrome.storage.local.set({
          speech: "OpenAI",
          extraction: "Anthropic",
          automatic: false,
        }),
      );
      await options.reload();
      await options.getByText(/Automatic processing is paused/).waitFor();
      // OpenAI has no key here, so it cannot be reselected.
      if (!(await options.locator("#speech option[value=OpenAI]").isDisabled()))
        throw Error("Cloud provider selectable without a key");
      await options.selectOption("#speech", "Local");
      await options.evaluate(async () => {
        const { providers } = await import(
          chrome.runtime.getURL("settings.js")
        );
        if ((await providers()).extraction !== null)
          throw Error("Legacy extraction authorized");
      });
      await options.selectOption("#extraction", "Local");
      await options
        .getByText(/Automatic processing is paused/)
        .waitFor({ state: "hidden" });
      // The stubbed transcription below stands in for OpenAI, which Options
      // will not offer without a key.
      await options.evaluate(() =>
        chrome.storage.local.set({ speech: "OpenAI", speechConsent: "OpenAI" }),
      );
    }
    if (mode === "recovery") await measureCheckpoints(options);
    await options.close();
    async function capture(
      action:
        | "stop"
        | "interrupt"
        | "quota"
        | "discard"
        | "refused"
        | "leave" = "stop",
    ) {
      const page = await ctx.newPage();
      await page.route("https://fixture.invalid/**", (r) =>
        r.fulfill({
          contentType: "text/html",
          body: `<button>Pro</button>
        <style>@keyframes pulse { to { opacity: .3 } }
        button { animation: pulse .5s infinite alternate }</style>`,
        }),
      );
      await page.goto("https://fixture.invalid/pricing?secret=yes");
      await page.bringToFront();
      const cdp = await ctx.browser()!.newBrowserCDPSession();
      const targetId = (
        await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] })
      ).targetInfos.find((t) => t.url === page.url())!.targetId;
      const next = ctx.waitForEvent("page");
      await startReview(cdp, id, targetId);
      const control = await next;
      control.setDefaultTimeout(20000);
      if (action === "refused") return control;
      await control.getByText("Stop", { exact: true }).waitFor();
      await trackMedia(control);
      await page.locator("button").hover();
      await waitForVideo(control);
      if (action === "interrupt") return control;
      if (action === "leave") {
        // Opening Oi on the tab is all the access there is. It lasts across
        // pages of one site and ends with the site.
        assert.equal(
          await control.evaluate(() =>
            chrome.permissions.contains({ permissions: ["tabs"] }),
          ),
          false,
        );
        await page.goto("https://fixture.invalid/account");
        await control.getByText(/Navigation · possible/).waitFor();
        await page.locator("button").hover();
        await waitForVideo(control);
        await control.getByText("Stop", { exact: true }).waitFor();
        await page.route("https://elsewhere.invalid/**", (r) =>
          r.fulfill({ contentType: "text/html", body: "<p>Another site" }),
        );
        await page.goto("https://elsewhere.invalid/private");
        await control
          .getByText(/Page access lost or origin changed|Origin changed/)
          .first()
          .waitFor();
        await control.locator("#replay").waitFor();
        const pages = await control.evaluate(async () => {
          const { local } = await import(chrome.runtime.getURL("library.js"));
          const [latest] = await local("", "list");
          const events = await local(latest.id, "events");
          return [...new Set(events.map((e: { page: string }) => e.page))];
        });
        assert.deepEqual(pages, ["/pricing", "/account"]);
        return control;
      }
      if (action === "quota") {
        await injectQuota(control);
        return control;
      }
      if (action === "discard") {
        // Discard asks first, in the words used for deleting a review.
        // Declined, the recording goes on.
        const question = control.getByRole("alertdialog");
        await control.getByText("Discard", { exact: true }).click();
        assert.equal(
          await question.getByRole("heading").innerText(),
          "Delete this review?",
        );
        await question.getByRole("button", { name: "Keep it" }).click();
        await question.waitFor({ state: "detached" });
        await control.getByText("Stop", { exact: true }).waitFor();
        const elapsed = control.getByLabel("Elapsed time");
        const before = await elapsed.innerText();
        await control.waitForFunction(
          (before) =>
            document.querySelector('[aria-label="Elapsed time"]')!
              .textContent !== before,
          before,
        );
        // One block: the page without its scheme and the microphone once.
        assert.match(
          await control.locator("#recorded").innerText(),
          /^Recording fixture\.invalid · \S/,
        );
        assert.equal(
          (await control.locator("main").innerText()).match(/microphone/gi)
            ?.length ?? 0,
          0,
        );
        // Stop is the only red control. Discard is not one.
        assert.deepEqual(
          await control.locator("button.danger").allInnerTexts(),
          ["Stop"],
        );
        // The recording tab has no wordmark.
        assert.equal(await control.locator("h1").count(), 0);
        await control.getByText("Discard", { exact: true }).click();
        await question.getByRole("button", { name: "Delete review" }).click();
        await checkDiscard(control);
        return control;
      }
      if (synthetic)
        await control.evaluate(async () => {
          const { processing } = await import(
            chrome.runtime.getURL("client.js")
          );
          processing.transcribe = async () => {
            document.body.dataset.transcribing = "true";
            await new Promise((resolve) =>
              window.addEventListener("finish-fixture", resolve, {
                once: true,
              }),
            );
            return [{ startMs: 0, endMs: 1000, text: "Make Pro smaller." }];
          };
        });
      await control.getByText("Stop", { exact: true }).click();
      if (synthetic) {
        // One line says what is running and carries the way to stop it.
        const line = control.locator("#status .progress");
        await line.getByText(/^Transcribing with OpenAI/).waitFor();
        await line
          .getByRole("button", { name: "Cancel", exact: true })
          .waitFor();
        assert.equal(await control.locator("#status > div").count(), 1);
        await control.locator("#replay").waitFor();
        await control.waitForFunction(() => document.body.dataset.transcribing);
        await control.evaluate(() =>
          window.dispatchEvent(new Event("finish-fixture")),
        );
        // The delete action is the last thing a review builds.
        await control
          .locator("header .menu button.danger")
          .waitFor({ state: "attached" });
        await control.evaluate(() =>
          chrome.storage.local.set({ speech: "Local" }),
        );
      }
      await control.locator("video").waitFor();
      await control.bringToFront();
      await control.locator("canvas").waitFor({ state: "attached" });
      await control
        .locator("video")
        .evaluate((v) => (v as HTMLVideoElement).play());
      await control.waitForFunction(
        () => document.querySelector("video")!.currentTime > 0.5,
        undefined,
        { polling: 100, timeout: 5000 },
      );
      return control;
    }
    if (mode === "recovery") {
      for (const action of ["interrupt", "quota"] as const) {
        const tab = await capture(action);
        await tab.close();
        await ctx.close();
        ctx = await launch();
        const page = ctx.pages()[0];
        page.setDefaultTimeout(10000);
        await page.goto(url + "#reviews");
        await verifyRecovery(page, action === "quota");
      }
      await capture("discard");
      console.log("Live discard removed review, media and interactions");
      await capture("leave");
      console.log(
        "Recording followed the site and stopped on leaving it, without the tabs permission",
      );
      // Chrome giving up once on the tab's video does not end the start.
      await ctx.addInitScript(() => {
        const media = navigator.mediaDevices;
        const real = media.getUserMedia.bind(media);
        let tries = 0;
        media.getUserMedia = async (constraints) => {
          if (constraints?.video && ++tries === 1)
            throw new DOMException(
              "Timeout starting video source",
              "AbortError",
            );
          if (constraints?.video)
            document.documentElement.dataset.tries = String(tries);
          return real(constraints);
        };
      });
      const retried = await capture("interrupt");
      assert.equal(
        await retried.evaluate(() => document.documentElement.dataset.tries),
        "2",
      );
      await retried.getByText("Stop", { exact: true }).click();
      await retried.locator("#replay").waitFor();
      console.log("Recording started on the second try at the tab's video");
      // A start that fails says so in sentences, with no error name and no
      // leftover of the step it failed at, and stays until dismissed.
      await ctx.addInitScript(() => {
        navigator.mediaDevices.getUserMedia = async () => {
          throw new DOMException("Synthetic refusal", "NotAllowedError");
        };
      });
      const failed = await capture("refused");
      const trouble = failed.locator("#status .problem");
      await trouble.waitFor();
      assert.equal(
        await trouble.locator("span").innerText(),
        "The recording could not start. Check microphone access and click the Oi computer icon on your page again. Chrome did not allow it.",
      );
      await failed.getByRole("button", { name: "Setup and retry" }).waitFor();
      await trouble.getByRole("button", { name: "Dismiss" }).click();
      assert.equal(await failed.locator("#status > div").count(), 0);
      console.log("Failed start reported as a dismissable problem");
      return;
    }
    await ctx.setOffline(true);
    const control = await capture();
    if (synthetic) {
      assert.equal(
        await control
          .getByRole("textbox", { name: "Request", exact: true })
          .inputValue(),
        "Make Pro smaller.",
      );
      await checkProcessing(control);
      return;
    }
    const player = await control.locator("video").elementHandle();
    const position = await player.evaluate((v) => {
      if (!(v instanceof HTMLVideoElement)) throw Error("Expected player");
      v.pause();
      return v.currentTime;
    });
    const requests = control.locator('textarea[aria-label="Request"]');
    for (const text of ["Resize Pro", "Keep spacing", "Align labels"]) {
      await control
        .getByRole("slider", { name: "Recording position" })
        .press("Enter");
      await requests.last().fill(text);
      assert(
        await player.evaluate(
          (v, time) =>
            v === document.querySelector("video") &&
            Math.abs((v as HTMLVideoElement).currentTime - time) < 0.01,
          position,
        ),
      );
      // Each request adds its own evidence preview to the two recordings.
      await control.waitForFunction(
        () => !document.body.textContent!.includes("Preparing screenshot…"),
      );
      await expectMedia(
        control,
        2 + (await control.locator("section img").count()),
      );
    }
    assert.deepEqual(
      await requests.evaluateAll((nodes) =>
        nodes.map((n) => (n as HTMLInputElement).value),
      ),
      ["Resize Pro", "Keep spacing", "Align labels"],
    );
    const remove = control.getByRole("button", { name: "Remove request" });
    await remove.click();
    await remove.click();
    await control.getByText("Changes saved", { exact: true }).waitFor();
    const saved = await seedFutureRecord(control);
    await ctx.close();
    assert.equal(extension, path + "-upgrade");
    fs.cpSync(path, extension, { recursive: true });
    ctx = await launch();
    const updated =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    assert.equal(new URL(updated.url()).host, id);
    assert.equal(
      await updated.evaluate(() => chrome.runtime.getManifest().version),
      read(path + "/manifest.json").version,
    );
    // The text one click copies is read from a stand-in clipboard.
    await ctx.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text: string) => {
            (window as unknown as { copied: string }).copied = text;
          },
        },
      }),
    );
    const library = ctx.pages()[0];
    library.setDefaultTimeout(8000);
    await library.goto(url + "#reviews");
    await library
      .getByRole("tab", { name: "Reviews", selected: true })
      .waitFor();
    await checkUpgrade(library, saved.id);
    assert.deepEqual(await reviewState(library, saved.id), saved);
    // The row is titled by its page. How long ago it was recorded follows
    // its facts, with the full date on hover.
    const row = library.locator('[id="review-' + saved.id + '"]');
    assert.equal(
      await row.locator("button.name").innerText(),
      "fixture.invalid/pricing",
    );
    assert.match(await row.locator(".when").innerText(), /· Just now$/);
    assert.match(
      (await row.locator(".when").getAttribute("title")) ?? "",
      /\d/,
    );
    // It shows a frame of the recording, its length and its number of
    // requests, keeps Delete in a menu, and opens on a click anywhere outside
    // a control.
    await row.locator("img.thumb[src^='blob:']").waitFor();
    assert(
      await row
        .locator("img.thumb")
        .evaluate((img: HTMLImageElement) =>
          img.decode().then(() => img.naturalWidth === 320),
        ),
    );
    assert.match(
      await row.locator(".facts").innerText(),
      /^\d+:\d\d · 1 request · Just now$/,
    );
    const rowDelete = row.getByRole("button", { name: "Delete" });
    assert(await rowDelete.isHidden());
    await row.locator("summary").click();
    assert(await rowDelete.isVisible());
    await library.keyboard.press("Escape");
    assert(await rowDelete.isHidden());
    assert(await row.isVisible());
    assert.equal(await library.getByText("Stored in this browser.").count(), 0);
    assert.equal(await row.getByRole("button", { name: "Open" }).count(), 0);
    assert(await library.getByText("Select all").isHidden());
    await row.locator(".facts").click();
    // The editor is headed as the row is: the page, and under it the length,
    // the number of requests and how long ago it was recorded.
    assert.equal(
      await library.locator("header .title strong").innerText(),
      "fixture.invalid/pricing",
    );
    await library
      .locator("header .title .facts")
      .filter({ hasText: /^\d+:\d\d · 1 request · (Just now|1 min ago)$/ })
      .waitFor();
    assert.match(
      (await library.locator("header .title .when").getAttribute("title")) ??
        "",
      /\d/,
    );
    // One click on the header button copies, with no panel in between.
    await library.locator("section img").first().waitFor({ state: "attached" });
    await library.locator("#send").click();
    const copied = library.getByText(
      "Copied as text. Screenshots stay here without the connector.",
    );
    await copied.waitFor();
    const output = await library.evaluate(
      () => (window as unknown as { copied: string }).copied,
    );
    assert.match(output, /Resize Pro/);
    assert.doesNotMatch(output, /secret/);
    assert.equal(await library.locator("#outgoing").isVisible(), false);
    // A confirmation clears by itself.
    await copied.waitFor({ state: "detached", timeout: 12000 });
    await library.getByLabel("More actions").click();
    await library.getByText("Delete recording and review").click();
    await library
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete review" })
      .click();
    await library
      .getByRole("tab", { name: "Reviews", selected: true })
      .waitFor();
    assert.equal(
      await library.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve) => {
          const req = indexedDB.open("oi");
          req.onsuccess = () => resolve(req.result);
        });
        return new Promise<number>((resolve) => {
          const req = db.transaction("chunks").objectStore("chunks").count();
          req.onsuccess = () => resolve(req.result);
        });
      }),
      0,
    );
    console.log(
      "Standalone capture, restart, copy preview and deletion passed",
    );
  } finally {
    await ctx.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}
await standalone();
await standalone("synthetic");
await standalone("recovery");
