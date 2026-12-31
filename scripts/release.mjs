import assert from "node:assert/strict";
import fs from "node:fs";
import { capture, edit, fixture, stopSharing } from "./standalone.mjs";
import { agentTools } from "./agents.mjs";

async function signature(p, id) {
  return p.evaluate(async (id) => {
    const { local } = await import("./library.js");
    const entries = await local("", "list");
    id ??= entries[0].id;
    const review = await local(id, "get");
    const media = [];
    for (const file of ["audio.webm", "video.webm"]) {
      const url = await local(id, "file", {}, file);
      try {
        const bytes = await (await fetch(url)).arrayBuffer();
        if (!bytes.byteLength) throw Error("Missing original media");
        media.push(
          new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex(),
        );
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    return { id, items: review.items, media };
  }, id);
}

export async function scenario({
  launch,
  install,
  cli,
  manifest,
  original,
  granted,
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
  upgrade,
}) {
  const initial = JSON.parse(original);
  if (upgrade) {
    initial.version = "1.0";
    delete initial.optional_permissions;
  }
  fs.writeFileSync(manifest, JSON.stringify(initial));
  let id;
  const unexpected = [];
  async function start() {
    const { ctx, worker } = await launch();
    await ctx.exposeFunction("unexpectedJob", () =>
      unexpected.push("provider"),
    );
    await ctx.addInitScript(() => {
      if (!chrome.runtime?.connectNative) return;
      const connect = chrome.runtime.connectNative.bind(chrome.runtime);
      chrome.runtime.connectNative = (name) => {
        const port = connect(name);
        const send = port.postMessage.bind(port);
        port.postMessage = (message) => {
          if (message.op === "provider") {
            window.unexpectedJob();
            port.disconnect();
            throw Error("Unexpected automatic provider request");
          }
          send(message);
        };
        return port;
      };
    });
    id ??= new URL(worker.url()).host;
    assert.equal(new URL(worker.url()).host, id);
    ctx.on("request", (req) => {
      if (/^https?:/.test(req.url()) && req.url() !== fixture)
        unexpected.push(req.method());
    });
    await ctx.route(/^https?:/, (route) =>
      route.request().url() === fixture
        ? route.fulfill({
            contentType: "text/html",
            body: fs.readFileSync("fixtures/pricing.html", "utf8"),
          })
        : route.abort(),
    );
    return ctx;
  }
  assert(!fs.existsSync(oi));
  let ctx = await start();
  const home = ctx.pages()[0];
  await home.goto("chrome-extension://" + id + "/review.html");
  await click(home, "Allow microphone");
  await home.getByText("· Allowed", { exact: true }).waitFor();
  let p = await capture(ctx, id);
  const text = await edit(p, false);
  const before = await signature(p);
  assert.equal(await p.evaluate(() => window.copied), text);
  assert.deepEqual(await signature(p), before);
  assert(!fs.existsSync(oi));
  await ctx.close();

  fs.writeFileSync(manifest, JSON.stringify(granted));
  install(id);
  const {
    agent,
    text: nextReview,
    closeAll,
  } = agentTools({ root, oi, env, until });
  try {
    ctx = await start();
    const reopen = async () => {
      const page = await review(ctx, null, "Pro spacing");
      assert.deepEqual(await signature(page, before.id), before);
      return page;
    };
    p = await reopen();
    const media = await prepare(p);
    const ref = await grant(p);
    await p.close();
    const mcp = await client();
    await exact(mcp, ref, media, "Pro spacing");
    await denied(mcp, ref, { itemId: "item-2" });
    p = await reopen();
    await stopSharing(p);
    await denied(mcp, ref);
    // One agent waiting on the recorded page is offered. Idle, it is not.
    const session = await agent("release-agent", "release", 120);
    const sessions = (page) =>
      page.evaluate(async () => {
        const reply = await chrome.runtime.sendMessage({
          type: "agents",
          action: "list",
        });
        return reply.agents.filter((a) => a.client === "release-agent");
      });
    const offer = p.locator("#send.send-to");
    const again = await prepare(p);
    assert.deepEqual(await sessions(p), []);
    assert.equal(await offer.count(), 0);
    const pending = nextReview(
      session,
      { timeout: 130000 },
      { url: fixture, summary: "Release change" },
    );
    await until(async () => (await sessions(p)).length === 1);
    // One click on the header button, which names the agent.
    await p.evaluate(() => window.dispatchEvent(new Event("focus")));
    await p
      .locator("header .waiting")
      .filter({ hasText: "Release change · release" })
      .waitFor();
    assert.equal(await offer.innerText(), "Send to release-agent");
    await offer.click();
    await p
      .locator("#status > div")
      .filter({ hasText: /Sent to release-agent · Release change/ })
      .waitFor();
    const shared = (await pending).match(/Reference ([a-f0-9]{64})\n/)[1];
    await exact(session.c, shared, again, "Pro spacing");
    await denied(session.c, shared, { itemId: "item-2" });
    await stopSharing(p);
    await denied(session.c, shared);
    assert.deepEqual(await sessions(p), []);
    await offer.waitFor({ state: "detached" });
    console.log("Sent to the agent waiting on the page, then revoked");
    // Share from the recorder document itself, before navigating to the library.
    const fresh = await capture(ctx, id);
    await edit(fresh, false, "Fresh capture", true);
    const freshId = (await signature(fresh)).id;
    assert.notEqual(freshId, before.id);
    const freshRef = await grant(fresh);
    await stopSharing(fresh);
    await denied(mcp, freshRef);
    await closeAll(false);
    console.log("Shared and revoked directly after recording");
    cli("disconnect", "--apply");
    await ctx.close();
    fs.writeFileSync(manifest, original);
    ctx = await start();
    p = await reopen();
    await p.locator("#send").click();
    await p.waitForFunction(() => !!window.copy);
    assert((await p.evaluate(() => window.copy)) === text);
    const second = await capture(ctx, id);
    const ids = await second.evaluate(async () => {
      const { local } = await import("./library.js");
      return (await local("", "list")).map((r) => r.id);
    });
    assert.equal(ids.length, 3);
    assert.equal(new Set(ids).size, 3);
    assert(ids.includes(before.id));
    assert(ids.includes(freshId));
    await signature(
      second,
      ids.find((x) => x !== before.id && x !== freshId),
    );
    assert.deepEqual(await signature(second, before.id), before);
    assert.deepEqual(unexpected, []);
    await ctx.close();
    cli("unregister", "codex", "--apply");
    cli("uninstall", "--apply");
    assert(!fs.existsSync(oi));
    console.log(
      upgrade ? "Same-path upgrade" : "Clean install",
      "passed. Three reviews, stable identity, edits and original audio/video digests, one approved send, revoked MCP access.",
    );
  } finally {
    await closeAll(false).catch(() => {});
  }
}
