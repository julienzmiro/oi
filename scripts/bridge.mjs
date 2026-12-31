import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
const root = process.cwd();
assert.match(root, /^\/private\/tmp\/oi-computer\.\w+$/);
assert.equal(root, process.env.HOME);
assert.equal(root, process.env.OI_COMPUTER_ROOT);
const ext = root + "/probe";
for (const dir of [ext, "ipc", "agent"]) fs.mkdirSync(dir, { mode: 0o700 });
fs.copyFileSync("scripts/bridge-worker.mjs", ext + "/worker.js");
fs.writeFileSync(
  ext + "/manifest.json",
  JSON.stringify({
    manifest_version: 3,
    name: "Bridge",
    version: "1",
    permissions: ["nativeMessaging", "storage"],
    background: { service_worker: "worker.js" },
  }),
);
fs.writeFileSync(ext + "/review.html", "<!doctype html><title>Pricing</title>");
fs.writeFileSync(
  "host",
  '#!/bin/sh\ncd "' +
    root +
    '" || exit 1\nexec "' +
    process.execPath +
    '" scripts/bridge-process.mjs "$@"\n',
  { mode: 0o700 },
);
const files = {};
async function seed(p) {
  const pricing = await p.context().newPage();
  await pricing.setContent(fs.readFileSync("fixtures/pricing.html", "utf8"));
  const before = await pricing.screenshot();
  await pricing.locator('[data-testid="plan-pro"]').hover();
  const after = await pricing.screenshot();
  await pricing.close();
  assert(!before.equals(after));
  files["still.png"] = after;
  // Frequent keyframes force multiple transport chunks even on a static page.
  files["shift.webm"] = execFileSync(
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
      "-an",
      "-c:v",
      "libvpx",
      "-g",
      "2",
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
        Array.from({ length: 60 }, (_, i) => (i < 20 ? before : after)),
      ),
      maxBuffer: 4194304,
    },
  );
  assert(files["shift.webm"].length > 262144);
  const fixture = {};
  for (const [name, b] of Object.entries(files)) {
    const parts = [];
    for (let i = 0; i < b.length; i += 262144)
      parts.push(b.subarray(i, i + 262144).toString("base64"));
    fixture[name] = {
      size: b.length,
      digest: createHash("sha256").update(b).digest("hex"),
      parts,
    };
    console.log(name, b.length, parts.length);
  }
  await p.evaluate(
    (Pro) =>
      chrome.storage.local.set({
        Pro,
        Solo: { "still.png": Pro["still.png"] },
      }),
    fixture,
  );
}
const contexts = new Set(),
  clients = [],
  hosts = [];
let origin;
async function open(profile) {
  const dir = root + "/" + profile;
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: "chromium",
    headless: true,
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext],
  });
  contexts.add(ctx);
  ctx.on("close", () => contexts.delete(ctx));
  const worker =
    ctx.serviceWorkers()[0] ??
    (await ctx.waitForEvent("serviceworker", { timeout: 8000 }));
  const url = new URL(worker.url());
  origin ??= url.protocol + "//" + url.host + "/";
  assert.equal(origin, url.protocol + "//" + url.host + "/");
  fs.writeFileSync("origin", origin);
  const reg = dir + "/NativeMessagingHosts";
  fs.mkdirSync(reg, { recursive: true });
  fs.writeFileSync(
    reg + "/org.dot.bridge.json",
    JSON.stringify({
      name: "org.dot.bridge",
      description: "fixture",
      type: "stdio",
      path: root + "/host",
      allowed_origins: [origin],
    }),
  );
  return ctx;
}
async function page(ctx) {
  const p = await ctx.newPage();
  await p.goto(origin + "review.html");
  return p;
}
const command = (p, c) => p.evaluate((x) => chrome.runtime.sendMessage(x), c);
async function grant(p) {
  const g = await command(p, "grant");
  if (!g?.pid) throw Error(g?.error ?? "host failed");
  hosts.push(g.pid);
  return g;
}
async function client() {
  const c = new Client({ name: "test", version: "1" });
  clients.push(c);
  await c.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["scripts/bridge-process.mjs", "mcp"],
      env: { HOME: root, CODEX_HOME: root + "/agent" },
    }),
  );
  return c;
}
async function read(c, reference, file, itemId = "Pro", deny = false) {
  const start = Date.now();
  const r = await c.callTool(
    {
      name: file ? "get_evidence" : "get_review",
      arguments: file ? { reference, itemId, file } : { reference },
    },
    undefined,
    { timeout: 6500 },
  );
  const [part] = r.content;
  assert.equal(Boolean(r.isError), deny);
  assert.equal(r.content.length, 1);
  if (deny) assert.equal(part.text, "Unavailable or interrupted. Share again.");
  else if (file)
    assert(
      files[file].equals(
        Buffer.from(part.data ?? part.resource.blob, "base64"),
      ),
    );
  else assert.equal(part.text, "Pro: still.png, shift.webm");
  console.log(
    deny ? "denied" : "exact",
    file ?? "metadata",
    Date.now() - start,
    "ms",
  );
}
const denied = (c, r, f, i) => read(c, r, f, i, true);
async function all(c, r) {
  for (const f of [undefined, ...Object.keys(files)]) await read(c, r, f);
}
async function until(fn) {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await wait(30);
  }
  throw Error("condition timed out");
}
const gone = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return e.code === "ESRCH";
  }
};
try {
  let ctx = await open("primary");
  let p = await page(ctx);
  await seed(p);
  const early = await client();
  await denied(early, randomUUID());
  const first = await grant(p);
  await p.close();
  console.log("closed, idling");
  const start = Date.now();
  await wait(35000);
  console.log("idle ms", Date.now() - start);
  await all(early, first.reference);
  const late = await client();
  await all(late, first.reference);
  await denied(late, randomUUID());
  await denied(late, first.reference, "still.png", "Solo");
  const other = await open("other");
  const q = await page(other);
  const second = await grant(q);
  // Deliberately route the unrelated profile's valid token to the primary host.
  const route = (ref) =>
    "ipc/" + createHash("sha256").update(ref).digest("hex").slice(0, 32);
  const a = route(first.reference),
    b = route(second.reference);
  fs.renameSync(b, b + ".held");
  fs.renameSync(a, b);
  try {
    await denied(late, second.reference, "still.png");
  } finally {
    fs.renameSync(b, a);
    fs.renameSync(b + ".held", b);
  }
  await other.close();
  await until(() => gone(second.pid));
  p = await page(ctx);
  await command(p, "pause");
  const pending = denied(early, first.reference, "shift.webm");
  await until(() => command(p, "status"));
  await command(p, "stop");
  await pending;
  await until(() => gone(first.pid));
  await denied(late, first.reference);
  const expired = await grant(p);
  await read(late, expired.reference);
  await command(p, "expire");
  await denied(late, expired.reference);
  await command(p, "stop");
  await until(() => gone(expired.pid));
  const crash = await grant(p);
  await read(late, crash.reference);
  process.kill(crash.pid, "SIGKILL");
  await until(() => gone(crash.pid));
  await denied(late, crash.reference);
  const fresh = await grant(p);
  await read(late, fresh.reference, "still.png");
  await denied(late, crash.reference);
  await ctx.close();
  await until(() => gone(fresh.pid));
  await denied(late, fresh.reference);
  ctx = await open("primary");
  p = await page(ctx);
  await denied(late, fresh.reference);
  const restart = await grant(p);
  await denied(late, fresh.reference);
  await all(late, restart.reference);
  await ctx.close();
  await until(() => hosts.every(gone));
  for (const name of fs.readdirSync("ipc")) {
    assert.match(name, /^[a-f0-9]{32}$/);
    assert(fs.lstatSync("ipc/" + name).isSocket());
    fs.unlinkSync("ipc/" + name);
  }
  console.log("hosts gone, IPC clean");
} finally {
  await Promise.allSettled([...contexts, ...clients].map((x) => x.close()));
}
