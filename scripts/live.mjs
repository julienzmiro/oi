import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright";
import { openReview, stopSharing } from "./standalone.mjs";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = process.cwd();
assert.match(root, /^\/private\/tmp\/oi-computer\.\w+$/);
assert.equal(fs.realpathSync(root), root);
assert.equal(root, process.env.HOME);
assert.equal(root, process.env.OI_COMPUTER_ROOT);
const home = root + "/home",
  ext = root + "/dist",
  agent = root + "/agent";
const support = home + "/Library/Application Support";
const oi = support + "/oi-computer-connector/oi",
  routes = support + "/oi-computer-connector/routes";
const primary = support + "/Google/Chrome";
const env = {
  HOME: home,
  CODEX_HOME: agent,
  PATH: "/nonexistent",
  TMPDIR: root,
};
fs.mkdirSync(home);
fs.mkdirSync(agent);
const cli = (...args) =>
  execFileSync(args[0] === "install" ? "release/oi" : oi, args, { env });
const release = process.argv[2] === "release";
const config = agent + "/config.toml";
const unrelatedConfig = '[mcp_servers.other]\ncommand = "other"\n';
function install(extensionId) {
  fs.writeFileSync(config, unrelatedConfig);
  if (extensionId) {
    cli("install", extensionId, "--codex", "--apply");
    assert.match(fs.readFileSync(config, "utf8"), /mcp_servers\.oi\]/);
    return;
  }
  cli("install", "--apply");
  cli("register", "codex");
  assert.equal(fs.readFileSync(config, "utf8") === unrelatedConfig, true);
  for (let i = 0; i < 2; i++) cli("register", "codex", "--apply");
  const registered = fs.readFileSync(config, "utf8");
  assert(registered.startsWith(unrelatedConfig));
  assert.equal(registered.split("[mcp_servers.oi]").length, 2);
  assert(registered.includes("command = '" + oi + "'"));
}
if (!release) install();
const manifest = ext + "/manifest.json";
const original = fs.readFileSync(manifest, "utf8");
const granted = JSON.parse(original);
granted.permissions.push(...granted.optional_permissions);
delete granted.optional_permissions;
fs.writeFileSync(manifest, JSON.stringify(granted));
// Faults are injected only in the disposable test extension.
const workerFile = ext + "/live.js";
if (!release)
  fs.writeFileSync(
    workerFile,
    `
const originalConnect=chrome.runtime.connectNative.bind(chrome.runtime);
self.frames=0;
chrome.runtime.connectNative=name=>{
 const port=originalConnect(name);
 const post=port.postMessage.bind(port);
 port.postMessage=body=>{
  if(body.op==="live"){
    if(Object.keys(body).sort().join()!=="expires,op,reference,version")throw Error("Unexpected grant content");
  }else if(body.data){
    self.frames++;
    if(body.seq===1&&self.fault){
      self.paused=true;
      if(self.fault==="stall")return;
      if(self.fault==="digest")body.digest="0".repeat(64);
      else if(self.fault==="size")body.size=2**28;
      else body.seq=0;
    }
  }
  return post(body);
 };
 return port;
};
` + fs.readFileSync(workerFile, "utf8"),
  );

const clients = [],
  contexts = new Set();
async function client() {
  const c = new Client({ name: "isolated", version: "1" });
  clients.push(c);
  await c.connect(
    new StdioClientTransport({ command: oi, args: ["mcp"], env }),
  );
  assert.deepEqual(
    (await c.listTools()).tools.map((t) => t.name),
    ["get_review", "get_evidence", "wait_for_review"],
  );
  return c;
}
let origin;
async function launch(dir) {
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: "chromium",
    headless: true,
    env: { ...process.env, HOME: home, CODEX_HOME: agent },
    args: [
      ...(release || process.argv[2] === "agents"
        ? [
            "--auto-accept-camera-and-microphone-capture",
            "--enable-unsafe-extension-debugging",
            "--use-fake-device-for-media-stream",
          ]
        : []),
      "--disable-extensions-except=" + ext,
      "--load-extension=" + ext,
    ],
  });
  contexts.add(ctx);
  ctx.on("close", () => contexts.delete(ctx));
  await ctx.setOffline(true);
  await ctx.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copied = window.copy = text;
        },
      },
    }),
  );
  const worker =
    ctx.serviceWorkers()[0] ??
    (await ctx.waitForEvent("serviceworker", { timeout: 10000 }));
  const url = new URL(worker.url());
  origin ??= url.host;
  assert.equal(origin, url.host);
  return { ctx, worker };
}
const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
async function page(ctx) {
  const p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  await p.goto("chrome-extension://" + origin + "/review.html#reviews");
  return p;
}
async function source(ctx) {
  const pricing = await ctx.newPage();
  await pricing.setContent(fs.readFileSync("fixtures/pricing.html", "utf8"));
  const before = await pricing.screenshot();
  const middle = pricing.locator("button").nth(1);
  await middle.hover();
  const rect = await middle.boundingBox();
  const after = await pricing.screenshot();
  await pricing.close();
  const bytes = execFileSync(
    ffmpeg.path,
    [
      "-loglevel",
      "error",
      "-f",
      "image2pipe",
      "-framerate",
      "24",
      "-i",
      "pipe:0",
      "-vf",
      "noise=alls=26:allf=t",
      "-c:v",
      "libvpx",
      "-deadline",
      "realtime",
      "-b:v",
      "4M",
      "-f",
      "webm",
      "pipe:1",
    ],
    {
      input: Buffer.concat(
        Array.from({ length: 80 }, (_, i) => (i < 20 ? before : after)),
      ),
      maxBuffer: 8000000,
    },
  );
  return { rect, data: bytes.toString("base64") };
}
// With origin the review counts as recorded on that page.
async function review(ctx, fixture, name, audio, origin) {
  const p = await page(ctx);
  if (fixture)
    await p.evaluate(
      async ({ fixture: { rect, data }, name, audio, origin }) => {
        const { local } = await import("./library.js");
        const { targeted } = await import("./target.js");
        const id = await local("", "new", { origin });
        const events = [
          {
            ms: 1000,
            x: rect.x + 10,
            y: rect.y + 10,
            w: 1280,
            h: 720,
            page: "/pricing",
            target: {
              role: "button",
              name: "Choose plan",
              section: "Pro",
              rect,
            },
          },
        ];
        await local(id, "video", {
          media: new Blob([Uint8Array.fromBase64(data)], {
            type: "video/webm",
          }),
          events,
        });
        if (audio)
          await local(id, "audio", {
            media: new Blob([Uint8Array.fromBase64(audio)], {
              type: "audio/webm",
            }),
          });
        await local(id, "finish", { events: [] });
        const item = targeted(
          {
            kind: "motion",
            startMs: 1000,
            endMs: 2450,
            quote: "",
            request: name,
            hint: "",
            reference: "",
          },
          events,
          "manual",
        );
        await local(id, "save", [
          item,
          { ...item, id: crypto.randomUUID(), request: "Text-only Solo" },
        ]);
      },
      { fixture, name, audio, origin },
    );
  await p.reload();
  await p.getByRole("tab", { name: "Reviews" }).click();
  await openReview(p, name);
  await p.locator("#replay").waitFor();
  return p;
}
async function prepare(p) {
  await p.bringToFront();
  await click(p, "Request 1");
  const card = p.locator("section").first();
  // A screenshot removed earlier is added back. Otherwise it is automatic.
  const add = card.getByRole("button", { name: "Add screenshot", exact: true });
  await add
    .or(card.getByRole("button", { name: "Remove screenshot", exact: true }))
    .waitFor();
  if (await add.isVisible()) await add.click();
  await card.locator("video").waitFor();
  const media = await card
    .locator("img,video")
    .evaluateAll((nodes) =>
      Promise.all(
        nodes.map(async (n) =>
          new Uint8Array(await (await fetch(n.src)).arrayBuffer()).toBase64(),
        ),
      ),
    );
  assert.equal(media.length, 3);
  assert(media[2].length > 0);
  // Something must need several 256 KiB chunks. The screenshots always do. The
  // clip is encoded as it plays, so a busy machine can make it smaller.
  if (!release) assert(media.some((file) => file.length > 2 * 262144));
  // Only the first request keeps its screenshot. The others go as text.
  await p.waitForFunction(
    () => !document.body.textContent.includes("Preparing screenshot…"),
  );
  const remove = p.getByRole("button", {
    name: "Remove screenshot",
    exact: true,
  });
  for (const pin of (await p.locator(".pin").all()).slice(1)) {
    await pin.click();
    if (await remove.count()) await remove.click();
  }
  return media;
}
async function grant(p) {
  await p.evaluate(() => (window.copy = ""));
  // One click on the header button shares and copies the prompt.
  await p.locator("#send").click();
  await p.waitForFunction(
    () =>
      window.copy ||
      [...document.querySelectorAll("#status [role=alert]")].some((n) =>
        n.textContent.includes("failed"),
      ),
  );
  const reference = await p.evaluate(
    () => window.copy.match(/Reference ([a-f0-9]{64})/)?.[1],
  );
  assert(reference, "Grant unavailable");
  return reference;
}
async function call(c, reference, args = {}, deny = false) {
  const result = await c.callTool(
    {
      name: args.itemId ? "get_evidence" : "get_review",
      arguments: { reference, ...args },
    },
    undefined,
    { timeout: 11000 },
  );
  assert.equal(!!result.isError, deny);
  if (deny) {
    assert.equal(result.content.length, 1);
    assert.equal(result.content[0].type, "text");
    assert(!JSON.stringify(result).includes(reference));
  }
  return result.content;
}
const denied = (c, r, args) => call(c, r, args, true);
const clip = { itemId: "item-1", file: "item-1.webm" };
async function exact(c, r, media, name) {
  const start = Date.now();
  const [text] = await call(c, r);
  const { items } = JSON.parse(text.text);
  // Every request is listed. Only the first has screenshots to read.
  assert(items[0].markdown.includes(name));
  assert.equal(items[0].evidence.length, 3);
  assert(items.slice(1).every((item) => !item.evidence.length));
  const images = await call(c, r, { itemId: "item-1" });
  assert.equal(images.length, 2);
  for (const [i, part] of images.entries()) assert(part.data === media[i]);
  const [video] = await call(c, r, clip);
  assert(video.resource.blob === media[2]);
  console.log(
    "Exact metadata, two PNGs and WebM",
    Date.now() - start,
    "ms",
    media.map((b) => Buffer.byteLength(b, "base64")),
  );
}
const route = (r) =>
  routes + "/" + createHash("sha256").update(r).digest("hex");
async function until(fn) {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await wait(40);
  }
  throw Error("Condition timed out");
}
async function exercise() {
  if (release) {
    const { scenario } = await import("./release.mjs");
    return scenario({
      launch: () => launch(primary),
      install,
      cli,
      manifest,
      original,
      granted,
      ext,
      oi,
      review,
      prepare,
      grant,
      exact,
      client,
      denied,
      click,
      until,
      root,
      env,
      upgrade: process.argv[3] === "upgrade",
    });
  }

  if (process.argv[2] === "providers") {
    assert.equal(
      fs.readFileSync("mac/credentials.swift", "utf8"),
      fs.readFileSync("scripts/fake-providers.swift", "utf8"),
    );
    assert.equal(fs.statSync("mac/transport.swift").size, 0);
    const { providers } = await import("./providers.mjs");
    const model = ext + "/models/Xenova/whisper-base.en";
    fs.mkdirSync(model, { recursive: true });
    fs.writeFileSync(model + "/config.json", "{}");
    fs.writeFileSync(
      ext + "/inference.js",
      `self.onmessage=()=>self.postMessage({chunks:[{timestamp:[0.8,1.4],text:"Make Pro smaller."}]})`,
    );
    const audio = execFileSync(ffmpeg.path, [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "anullsrc",
      "-t",
      "2",
      "-c:a",
      "libopus",
      "-f",
      "webm",
      "pipe:1",
    ]);
    const { ctx } = await launch(primary);
    cli("connect", origin, "--apply");
    const p = await review(
      ctx,
      await source(ctx),
      "Pro movement",
      audio.toString("base64"),
    );
    return providers({ p, home, audio, click, until });
  }
  if (process.argv[2] === "agents") {
    const { agents } = await import("./agents.mjs");
    return agents({
      root,
      env,
      oi,
      cli,
      until,
      routes,
      launch: () => launch(primary),
      origin: () => origin,
      review,
      source,
      prepare,
      exact,
      denied,
      click,
    });
  }
  const early = await client();
  await denied(early, randomBytes(32).toString("hex"));
  let { ctx, worker } = await launch(primary);
  cli("connect", origin, "--apply");
  const fixture = await source(ctx);
  let p = await review(ctx, fixture, "Pro movement");
  const media = await prepare(p);
  // Preparing screenshots shares nothing.
  assert.equal(fs.readdirSync(routes).length, 0);
  const first = await grant(p);
  await p.close();
  console.log("Review closed. Waiting through worker idle.");
  await wait(35000);
  assert.equal(await worker.evaluate(() => self.frames), 0);
  await exact(early, first, media, "Pro movement");
  const late = await client();
  await exact(late, first, media, "Pro movement");
  await denied(late, randomBytes(32).toString("hex"));
  await denied(late, first, { itemId: "item-2" });
  await denied(late, first, { itemId: "item-1", file: "unsupported.mp4" });
  p = await review(ctx, null, "Pro movement");
  await click(p, "Request 1");
  await p
    .getByRole("textbox", { name: "Request", exact: true })
    .fill("Updated pricing");
  await p.getByText("Changes saved", { exact: true }).waitFor();
  const fresh = await prepare(p);
  let second = await grant(p);
  await exact(late, first, media, "Pro movement");
  await exact(late, second, fresh, "Updated pricing");
  const q = await review(ctx, fixture, "Separate review");
  const separate = await prepare(q);
  const third = await grant(q);
  // Stopping ends both shares of this review and leaves the other review's.
  await p.bringToFront();
  await stopSharing(p);
  await denied(late, first);
  await denied(late, second);
  await exact(late, third, separate, "Separate review");
  second = await grant(p);
  await exact(late, second, fresh, "Updated pricing");
  await q.bringToFront();
  const other = root + "/other";
  fs.cpSync(
    primary + "/NativeMessagingHosts",
    other + "/NativeMessagingHosts",
    { recursive: true },
  );
  const otherCtx = (await launch(other)).ctx;
  const otherPage = await review(otherCtx, fixture, "Other profile");
  const otherMedia = await prepare(otherPage);
  const unrelated = await grant(otherPage);
  await exact(early, unrelated, otherMedia, "Other profile");
  const a = route(third),
    b = route(unrelated);
  fs.renameSync(a, a + ".held");
  fs.renameSync(b, a);
  try {
    await denied(early, third);
  } finally {
    fs.renameSync(a, b);
    fs.renameSync(a + ".held", a);
  }
  await otherCtx.close();
  await denied(early, unrelated);
  await q.getByLabel("More actions").click();
  await click(q, "Delete recording and review");
  await q
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete review" })
    .click();
  await q.getByRole("tab", { name: "Reviews", selected: true }).waitFor();
  await denied(early, third);
  await exact(early, second, fresh, "Updated pricing");
  console.log(
    "Simultaneous reviews and profiles, edits, independent revocation and deletion passed",
  );
  await p.bringToFront();
  const fault = (type) =>
    worker.evaluate((type) => {
      self.paused = false;
      self.fault = type;
    }, type);
  await fault("stall");
  // A fault hits the second chunk. Screenshots always have one and a clip may not.
  const shots = { itemId: "item-1" };
  const pending = denied(late, second, shots);
  await until(() => worker.evaluate(() => self.paused));
  await stopSharing(p);
  await pending;
  await denied(early, second);
  for (const type of ["duplicate", "digest", "size", "stall"]) {
    await fault(type);
    const bad = await grant(p);
    await denied(early, bad, shots);
    await denied(early, bad);
  }
  await fault("");
  const expired = await grant(p);
  await worker.evaluate(() => {
    const now = Date.now;
    self.restore = now;
    Date.now = () => now() + 86400001;
  });
  await denied(late, expired);
  await worker.evaluate(() => (Date.now = self.restore));
  console.log("Interrupted, malformed, timeout and expiry denials passed");
  // A ninth share takes the place of the oldest instead of failing.
  const many = [];
  for (let i = 0; i < 9; i++) many.push(await grant(p));
  await denied(late, many[0]);
  await exact(late, many[1], fresh, "Updated pricing");
  await exact(late, many[8], fresh, "Updated pricing");
  await stopSharing(p);
  await denied(late, many[1]);
  await denied(late, many[8]);
  console.log("The oldest share made room for a ninth");
  const crash = await grant(p);
  const hosts = execFileSync(
    "pgrep",
    ["-f", "^" + oi + " chrome-extension://"],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n");
  assert.equal(hosts.length, 1);
  process.kill(Number(hosts[0]), "SIGKILL");
  await client();
  assert(!fs.existsSync(route(crash)));
  await denied(early, crash);
  const reconnected = await grant(p);
  await exact(early, reconnected, fresh, "Updated pricing");
  cli("disconnect", "--apply");
  cli("connect", origin, "--apply");
  await denied(late, reconnected);
  const final = await grant(p);
  await ctx.close();
  await denied(late, final);
  ctx = (await launch(primary)).ctx;
  await denied(late, final);
  p = await review(ctx, null, "Updated pricing");
  const reopened = await prepare(p);
  const restart = await grant(p);
  await denied(late, final);
  await exact(late, restart, reopened, "Updated pricing");
  await ctx.close();
  await until(
    () =>
      spawnSync("pgrep", ["-f", "^" + oi + " chrome-extension://"]).status ===
      1,
  );
  for (const name of fs.readdirSync(routes)) {
    assert.match(name, /^[a-f0-9]{64}$/);
    assert(fs.lstatSync(routes + "/" + name).isSocket());
  }
  // A fresh MCP launch must clean even routes left by forced host exits.
  await client();
  assert.equal(fs.readdirSync(routes).length, 0);
  console.log("No remaining hosts or routes");
  cli("unregister", "codex", "--apply");
  assert.equal(fs.readFileSync(config, "utf8") === unrelatedConfig, true);
  console.log(
    "Host crash, reconnect, Chrome exit and restart, config and cleanup passed",
  );
}
try {
  await exercise();
} finally {
  await Promise.allSettled([...contexts, ...clients].map((c) => c.close()));
}
