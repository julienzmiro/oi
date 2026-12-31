import { startReview } from "./toolbar-test.js";
import { chromium } from "playwright";
import fs from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import os from "node:os";
const tmp = fs.mkdtempSync(os.tmpdir() + "/oi-computer-voice-");
const path = process.cwd() + "/dist";
execFileSync("say", [
  "-v",
  "Samantha",
  "-o",
  tmp + "/voice.aiff",
  "Make this button a little smaller. [[slnc 1800]] See how the whole row moves? Keep the highlight, but stop that jump.",
]);
execFileSync(ffmpeg.path, [
  "-loglevel",
  "error",
  "-i",
  tmp + "/voice.aiff",
  "-af",
  "adelay=900,apad=pad_dur=4",
  "-ar",
  "48000",
  tmp + "/voice.wav",
]);
const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  args: [
    "--load-extension=" + path,
    "--disable-extensions-except=" + path,
    "--enable-unsafe-extension-debugging",
    "--auto-accept-camera-and-microphone-capture",
    "--use-fake-device-for-media-stream",
    "--use-file-for-fake-audio-capture=" + tmp + "/voice.wav",
  ],
});
try {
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
  const copy = async () => {
    await control.evaluate(
      () => ((window as unknown as { copied: string }).copied = ""),
    );
    await control.locator("#send").click();
    await control.waitForFunction(
      () => !!(window as unknown as { copied: string }).copied,
    );
    return control.evaluate(
      () => (window as unknown as { copied: string }).copied,
    );
  };
  const worker =
    ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  const id = new URL(worker.url()).host;
  await worker.evaluate(() => chrome.storage.local.set({ microphone: true }));
  // The first launch opens the getting-started tab in front of the fixture.
  const welcome =
    ctx.pages().find((p) => p.url().endsWith("/review.html#guide")) ??
    (await ctx.waitForEvent("page"));
  await welcome.close();
  const page = ctx.pages()[0];
  await page.route("https://fixture.invalid/**", (r) =>
    r.fulfill({ path: "fixtures/pricing.html", contentType: "text/html" }),
  );
  await page.goto("https://fixture.invalid/pricing");
  const cdp = await ctx.browser()!.newBrowserCDPSession();
  const targetId = (
    await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] })
  ).targetInfos.find((t) => t.url === page.url())!.targetId;
  const next = ctx.waitForEvent("page");
  await startReview(cdp, id, targetId);
  const control = await next;
  await control.getByText("Stop", { exact: true }).waitFor();
  await ctx.setOffline(true);
  const start = Date.now();
  await page.locator("button").nth(1).hover();
  await page.waitForTimeout(3300);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(1100);
  await page.locator("article").nth(1).hover();
  await page.waitForTimeout(5500);
  await control.getByText("Stop", { exact: true }).click();
  await control
    .getByText("Check the suggested requests against the recording.")
    .waitFor();
  const preview = await copy();
  console.log("Offline speech and preview ready in", Date.now() - start, "ms");
  assert.equal(await control.locator("section").count(), 2);
  assert.match(preview, /button “Choose plan” in Pro · 2 of 3/);
  assert.match(preview, /keep the highlight/i);
  assert.match(preview, /whole row moves/i);
  assert.match(preview, /Hover article “Pro”/);
  assert.match(preview, /data-testid "plan-pro"/);
  // No time span, and the region around the cards is not named after the
  // first card.
  assert.equal(preview.match(/^## /gm)?.length, 2);
  assert.doesNotMatch(preview, /\d ms\b/);
  assert.doesNotMatch(preview, /main \\"/);
  assert.match(
    preview,
    /Within "main > article\[data-testid=\\"plan-pro\\"\] \\"Pro\\""/,
  );
  await worker.evaluate(() =>
    chrome.storage.local.set({
      extraction: "OpenAI",
      extractionConsent: "OpenAI",
    }),
  );
  await control.reload();
  await control.getByRole("tab", { name: "Reviews" }).click();
  await control.locator("section.review button.name").click();
  await control.locator("video").waitFor();
  await control.evaluate(async () => {
    const { processing } = await import(chrome.runtime.getURL("client.js"));
    processing.extract = async (
      provider: string,
      segments: unknown[],
      frames: string[],
    ) => {
      if (
        provider !== "OpenAI" ||
        !segments.length ||
        !frames.length ||
        frames.length > 6
      )
        throw Error("Unexpected extraction inputs");
      throw Error("Synthetic provider failure");
    };
  });
  await control.getByLabel("More actions").click();
  await control.getByText("Process with selected providers").click();
  await control
    .getByText(/Synthetic provider failure/)
    .waitFor({ timeout: 12000 });
  assert.equal(await copy(), preview);
  console.log("Mixed processing and recovery passed");
} finally {
  await ctx.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
