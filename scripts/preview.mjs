// Serves the built extension pages on localhost so that Oi can record them:
// Chrome does not let an extension record its own pages. The pages are the
// ones in dist/, unchanged, with one script swapped for build/tests/preview.js,
// which fakes Chrome and the connector for the state named first in the
// address. Run through scripts/verify.mjs preview, in a disposable build.
// A change under src, extension or design in the checkout is built again.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { chromium } from "playwright";

const root = process.cwd();
assert.equal(process.env.HOME, root);
assert.equal(process.env.OI_COMPUTER_ROOT, root);
assert.match(root, /\/oi-computer\.\w+$/);
const source = process.env.OI_COMPUTER_SOURCE;
assert(source && path.isAbsolute(source), "Name the checkout to watch");
const port = Number(process.env.OI_COMPUTER_PREVIEW_PORT || 6464);
assert(Number.isInteger(port) && port > 0, "The port must be a number");
const dist = path.join(root, "dist");
const tools = path.join(root, "build/tests");
const load = () => import(tools + "/previewStates.js?" + Date.now());
let { previewStates, previewPage, previewSpeech } = await load();

// The recording every review in the preview is made of: the pricing fixture
// with the pointer on the element each spoken line is about. The samples
// come from the real probe, so they have the shape a recording has.
async function fixture() {
  const { isEvent } = await import(dist + "/contracts.js");
  // Seconds from and to, and what the pointer is over. Null is the margin.
  const steps = [
    [0, 0.6, null],
    [0.6, 3.6, "article:nth-of-type(2) button"],
    [3.6, 4.2, null],
    [4.2, 9.6, "article:nth-of-type(2)"],
    [9.6, 13.4, "h1"],
  ];
  const browser = await chromium.launch({
    channel: "chromium",
    headless: true,
  });
  const events = [];
  const frames = [];
  try {
    const page = await browser.newPage({
      offline: true,
      viewport: { width: 1000, height: 680 },
      deviceScaleFactor: 2,
    });
    await page.route(new URL(previewPage).origin + "/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: fs.readFileSync("fixtures/pricing.html", "utf8"),
      }),
    );
    await page.goto(previewPage);
    await page.addScriptTag({
      type: "module",
      content:
        "window.samples = [];" +
        "window.chrome = { runtime: { sendMessage: async (m) => { window.samples.push(JSON.parse(JSON.stringify(m.event))); } } };" +
        fs.readFileSync("dist/probe.js", "utf8").replace(/^export /m, "") +
        ';probe("preview");',
    });
    for (const [from, to, selector] of steps) {
      if (selector) await page.locator(selector).hover();
      else await page.mouse.move(12, 400);
      await page.waitForTimeout(400);
      const { time, ...sample } = await page.evaluate(() =>
        window.samples.at(-1),
      );
      for (let ms = from * 1000; ms < to * 1000; ms += 150) {
        const event = {
          ...sample,
          ms,
          kind: ms === from * 1000 ? "pointermove" : "tick",
        };
        assert(isEvent(event), "The probe returned an invalid sample");
        events.push(event);
      }
      const shot = await page.screenshot();
      for (let i = Math.round(from * 10); i < Math.round(to * 10); i++)
        frames.push(shot);
    }
  } finally {
    await browser.close();
  }
  const seconds = String(steps.at(-1)[1]);
  const encode = (args, input) => {
    const result = spawnSync(
      ffmpeg.path,
      ["-loglevel", "error", ...args, "-f", "webm", "pipe:1"],
      { input, maxBuffer: 64000000 },
    );
    assert.equal(result.status, 0, String(result.stderr));
    return result.stdout;
  };
  return {
    "fixture.json": Buffer.from(
      JSON.stringify({ lengthMs: Number(seconds) * 1000, events }),
    ),
    "video.webm": encode(
      [
        ...["-f", "image2pipe", "-framerate", "10", "-i", "pipe:0"],
        ...["-c:v", "libvpx", "-deadline", "realtime", "-b:v", "3M"],
        ...["-g", "10", "-pix_fmt", "yuv420p"],
      ],
      Buffer.concat(frames),
    ),
    "audio.webm": encode([
      ...["-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono"],
      ...["-t", seconds, "-c:a", "libopus"],
    ]),
  };
}

// Stands in for the speech models, as scripts/screens.mjs does: it answers
// with the lines spoken in the fixture, as far as the recording goes.
const worker = (state) => `const lines = ${JSON.stringify(
  state.speech === "requests" ? previewSpeech : [],
)};
self.onmessage = ({ data }) =>
  setTimeout(
    () =>
      self.postMessage(
        ${state.speech === "fails"} ? { error: "preview" }
        : Array.isArray(data) ? { labels: data.map(() => true) }
        : { chunks: lines.filter((line) => line.timestamp[0] < data.length / 16000) },
      ),
    Array.isArray(data) ? 0 : ${Number(state.processingMs)},
  );
`;

const escape = (text) =>
  text.replace(/[&<>"]/g, (c) => "&#" + c.charCodeAt(0) + ";");
function index() {
  const rows = Object.entries(previewStates).map(([name, state]) => {
    const links = [
      ["Popup", "popup.html"],
      ["Reviews", "review.html#reviews"],
      ["Options", "review.html"],
      ["Getting started", "review.html#guide"],
      state.library && ["Editor", "review.html?show=editor#reviews"],
      ["Recording", "review.html#1"],
      state.microphone !== "granted" && [
        "Start without microphone",
        "review.html#setup-1",
      ],
    ].filter(Boolean);
    return `<tr><th><code>${escape(name)}</code><p>${escape(state.about)}</p></th><td>${links
      .map(([label, to]) => `<a href="/${escape(name)}/${to}">${label}</a>`)
      .join(
        " ",
      )}</td><td><button data-state="${escape(name)}">Reset</button></td></tr>`;
  });
  return `<!doctype html><meta charset="utf-8" /><title>Oi computer preview</title>
<link rel="icon" href="/favicon.ico" />
<style>
  body { max-width: 880px; margin: 32px auto; padding: 0 16px; font: 15px/1.5 system-ui, sans-serif; color: #1b1b1b; }
  h1 { font-size: 20px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 12px 8px 12px 0; border-top: 1px solid #e3e3e3; text-align: left; vertical-align: top; }
  th { width: 40%; font-weight: 400; }
  td:last-child { padding-right: 0; text-align: right; }
  th p, .muted { margin: 2px 0 0; color: #666; font-size: 13px; }
  td a { display: inline-block; margin: 0 10px 4px 0; }
  button { font: inherit; font-size: 13px; }
</style>
<h1>Oi computer preview</h1>
<p>The extension's pages as web pages, so that Oi can record them. Each row is a state and each link is a page in that state. The data is synthetic, and nothing is recorded from the microphone or sent anywhere. A page's source is <code>extension/</code> for its markup, <code>design/</code> for its look and <code>src/</code> for its behaviour.</p>
<p class="muted">What you change in a state is kept in this browser until you choose Reset. Reload a page after the terminal says it was built again.</p>
<table>${rows.join("")}</table>
<script>
  for (const button of document.querySelectorAll("button"))
    button.onclick = () => {
      const prefix = "oi-preview:" + button.dataset.state + ":";
      for (const key of Object.keys(localStorage))
        if (key.startsWith(prefix)) localStorage.removeItem(key);
      indexedDB.deleteDatabase(prefix + "oi");
      button.textContent = "Reset ✓";
    };
</script>`;
}

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};
console.log("Recording the fixture page…");
const assets = await fixture();
const server = http.createServer((request, response) => {
  const send = (status, type, body, headers = {}) => {
    response.writeHead(status, {
      "Content-Type": type,
      "Cache-Control": "no-store",
      ...headers,
    });
    response.end(body);
  };
  const missing = () => send(404, types[".txt"], "Not in the preview.");
  try {
    const url = new URL(request.url, "http://localhost");
    if (!["GET", "HEAD"].includes(request.method)) return missing();
    if (url.pathname === "/") return send(200, types[".html"], index());
    if (url.pathname === "/favicon.ico")
      return send(
        200,
        types[".png"],
        fs.readFileSync(path.join(dist, "icons/oi-32.png")),
      );
    const [first, ...rest] = decodeURIComponent(url.pathname)
      .split("/")
      .slice(1);
    const name = rest.join("/");
    const type = types[path.extname(name)] ?? "application/octet-stream";
    if (first === "preview") {
      if (Object.hasOwn(assets, name))
        return send(
          200,
          name.endsWith(".webm") ? name.slice(0, 5) + "/webm" : type,
          assets[name],
        );
      if (!["preview.js", "previewStates.js"].includes(name)) return missing();
      return send(200, type, fs.readFileSync(path.join(tools, name)));
    }
    if (!Object.hasOwn(previewStates, first)) return missing();
    const state = previewStates[first];
    if (name === "inference.js") return send(200, type, worker(state));
    if (name === "models/Xenova/whisper-base.en/config.json")
      return state.model ? send(200, type, "{}") : missing();
    const target = path.join(dist, name);
    if (
      !target.startsWith(dist + path.sep) ||
      !fs.statSync(target, { throwIfNoEntry: false })?.isFile()
    )
      return missing();
    if (!["review.html", "popup.html"].includes(name)) {
      const body = fs.readFileSync(target);
      // The fake Chrome is handed to each module that uses it, because a page
      // cannot always replace its own chrome. On the first line, so the line
      // numbers in an error stay those of the built file.
      if (
        name.endsWith(".js") &&
        !name.includes("/") &&
        /\bchrome\./.test(body)
      )
        return send(
          200,
          type,
          "const chrome = globalThis.oiPreviewChrome; " + body,
        );
      return send(200, type, body);
    }
    // The page's own script is loaded by the preview, after the fakes.
    const own = `src="${name.replace(".html", ".js")}"`;
    const html = fs.readFileSync(target, "utf8");
    assert(html.includes(own), name + " no longer loads " + own);
    const { content_security_policy: policy } = JSON.parse(
      fs.readFileSync(path.join(dist, "manifest.json"), "utf8"),
    );
    send(200, type, html.replace(own, 'src="/preview/preview.js"'), {
      "Content-Security-Policy": policy.extension_pages,
    });
  } catch (error) {
    send(500, types[".txt"], String(error));
  }
});
server.on("error", (error) => {
  console.error(
    error.code === "EADDRINUSE"
      ? `Port ${port} is in use. Run npm run preview -- <port>.`
      : error,
  );
  process.exit(1);
});
server.listen(port, "127.0.0.1", () =>
  console.log(`Oi computer preview: http://localhost:${port}/`),
);

let building = false;
let again = false;
async function rebuild() {
  if (building) return void (again = true);
  building = true;
  try {
    for (const folder of ["src", "extension", "design"])
      fs.cpSync(path.join(source, folder), path.join(root, folder), {
        recursive: true,
      });
    const build = spawn("bash", ["scripts/build.sh", "--tools"], {
      stdio: "inherit",
    });
    const [code] = await once(build, "exit");
    if (code === 0)
      ({ previewStates, previewPage, previewSpeech } = await load());
    console.log(
      code === 0
        ? "Built again. Reload the page."
        : "The build failed. The preview shows the last one that passed.",
    );
  } catch (error) {
    console.error(error);
  } finally {
    building = false;
    if (again) {
      again = false;
      void rebuild();
    }
  }
}
let timer;
for (const folder of ["src", "extension", "design"])
  fs.watch(path.join(source, folder), { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(rebuild, 200);
  });
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => process.exit(0));
