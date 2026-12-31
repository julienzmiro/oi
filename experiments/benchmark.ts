import { chromium } from "playwright";

import { execFileSync } from "node:child_process";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
const path = process.cwd() + "/dist";
const bytes = execFileSync(ffmpeg.path, [
  "-loglevel",
  "error",
  "-i",
  process.argv[2],
  "-c:a",
  "libopus",
  "-f",
  "webm",
  "pipe:1",
]);
const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  args: ["--load-extension=" + path, "--disable-extensions-except=" + path],
});
try {
  const worker =
    ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  const page = ctx.pages()[0];
  await page.goto(new URL("review.html", worker.url()).href);
  await ctx.setOffline(true);
  const cdp = await ctx.browser()!.newBrowserCDPSession();
  const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
  const ids = processInfo
    .filter((p) => p.type === "renderer")
    .map((p) => p.id)
    .join(",");
  const rss = () =>
    execFileSync("ps", ["-o", "rss=", "-p", ids], { encoding: "utf8" })
      .toString()
      .trim()
      .split(/\s+/)
      .reduce((n, v) => n + Number(v), 0);
  const before = rss();
  let peak = before;
  const timer = setInterval(() => (peak = Math.max(peak, rss())), 100);
  try {
    console.log(
      await page.evaluate(async (base64) => {
        const { suggestions, transcribe } = await import(
          chrome.runtime.getURL("speech.js")
        );
        const events = [
          {
            ms: 1000,
            target: { role: "button", section: "Pro", rect: { width: 1 } },
          },
          {
            ms: 5600,
            parent: { role: "article", section: "Pro", rect: { width: 1 } },
          },
        ];
        const results = [];
        for (let n = 0; n < 2; n++) {
          const start = performance.now();
          const segments = await transcribe(
            Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer,
          );
          const mid = performance.now();
          const items = suggestions(segments, events);
          results.push({
            segments,
            targets: items.map((x: any) => x.candidates[x.selected]?.role),
            speech: mid - start,
            extraction: performance.now() - mid,
          });
        }
        return JSON.stringify(results);
      }, bytes.toString("base64")),
    );
  } finally {
    clearInterval(timer);
    await page.waitForTimeout(1000);
    console.log({
      rendererBaselineKiB: before,
      rendererPeakKiB: peak,
      afterKiB: rss(),
    });
  }
} finally {
  await ctx.close();
}
