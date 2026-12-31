import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import { once } from "node:events";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startReview } from "../build/tests/toolbar-test.js";
import { fixture, ready, sharing, stopSharing } from "./standalone.mjs";

// Agents are MCP SDK clients started on the disposable connector. No real
// agent session, account or workspace is involved.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const nothing = /^No review yet\. Call wait_for_review again/;
// The page synthetic reviews are recorded on, and what agents ask to review.
export const page = "http://localhost:4173";
const pageUrl = page + "/pricing?plan=pro#top";

// Requests get evidence as soon as their cards open. A text-only send
// excludes it first, once every preview has settled.
async function textOnly(p) {
  await p.bringToFront();
  await p.waitForFunction(
    () => !document.body.textContent.includes("Preparing screenshot…"),
  );
  const exclude = p.getByRole("button", {
    name: "Remove screenshot",
    exact: true,
  });
  // One request shows at a time. Its pin on the timeline opens it.
  for (const pin of await p.locator(".pin").all()) {
    await pin.click();
    if (await exclude.count()) await exclude.click();
  }
}
// A review looks for a waiting agent when its window regains focus.
const refresh = (p) =>
  p.evaluate(() => window.dispatchEvent(new Event("focus")));
export function agentTools({ root, oi, env, until }) {
  const directory = oi.slice(0, oi.lastIndexOf("/")) + "/sessions";
  const started = [];
  // Extra variables stand in for what Claude Code or Codex gives its servers.
  // With server, the agent is started by a process whose arguments name
  // app-server, as Codex's background server starts its MCP servers.
  async function agent(name, folder, budget, extra = {}, server = false) {
    const cwd = root + "/work/" + folder;
    fs.mkdirSync(cwd, { recursive: true });
    const args = budget ? ["mcp", "--wait", String(budget)] : ["mcp"];
    const transport = new StdioClientTransport({
      command: server ? "/bin/sh" : oi,
      args: server ? ["-c", '"$@"; exit', "app-server", oi, ...args] : args,
      env: { ...env, ...extra },
      cwd,
    });
    const c = new Client(
      name === null ? { version: "1" } : { name, version: "1" },
    );
    await c.connect(transport);
    const state = { c, transport, pid: transport.pid, name, folder };
    started.push(state);
    return state;
  }
  // A wait left pending when a check fails must not hide that failure.
  const quiet = (call) => {
    call.catch(() => {});
    return call;
  };
  function next(a, options = {}, args) {
    return quiet(
      a.c.callTool(
        {
          name: "wait_for_review",
          arguments: args ?? { url: pageUrl, summary: a.name + " change" },
        },
        undefined,
        { timeout: 20000, ...options },
      ),
    );
  }
  function text(a, options, args) {
    return quiet(
      next(a, options, args).then((result) => {
        assert.equal(!!result.isError, false);
        assert.equal(result.content.length, 1);
        assert.equal(result.content[0].type, "text");
        return result.content[0].text;
      }),
    );
  }
  // An agent that ends its turn after asking. The call returns at once.
  async function ask(a, args, meta) {
    const result = await a.c.callTool({
      name: "request_review",
      arguments: args ?? { url: pageUrl, summary: a.name + " change" },
      ...(meta ? { _meta: meta } : {}),
    });
    assert.equal(result.content.length, 1);
    return result;
  }
  const sockets = () =>
    fs.existsSync(directory)
      ? fs.readdirSync(directory).filter((name) => uuid.test(name))
      : [];
  // Other MCP clients in a suite keep their own sessions open.
  async function closeAll(only = true) {
    await Promise.allSettled(started.splice(0).map((a) => a.c.close()));
    if (only) await until(() => sockets().length === 0);
  }
  return { agent, next, text, ask, sockets, closeAll, started, directory };
}

// What a review looks like when it starts an agent's turn.
const started = (review) =>
  "Review from Oi computer of " +
  page +
  ", sent by the reviewer from Chrome.\n\n" +
  review;
// Stands in for the inbox socket of a Claude Code session. It records the
// lines a session writes and answers nothing, as Claude Code does.
async function inbox(root, name) {
  const path = root + "/" + name + ".sock";
  const lines = [];
  const server = net.createServer((socket) => {
    let data = "";
    socket.on("data", (chunk) => (data += chunk));
    socket.on("end", () =>
      lines.push(...data.split("\n").filter(Boolean).map(JSON.parse)),
    );
  });
  server.listen(path);
  await once(server, "listening");
  const variables = {
    CLAUDE_CODE_MESSAGING_SOCKET: path,
    CLAUDE_CODE_MESSAGING_TOKEN: "synthetic-token",
  };
  return { lines, server, variables };
}
// Stands in for the codex command. It records its arguments beside itself.
function fakeCodex(root) {
  const folder = root + "/codex-bin";
  const command = folder + "/codex";
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(
    command,
    [
      "#!/bin/sh",
      'for a in "$@"; do printf \'%s\\n---\\n\' "$a"; done > "$0.args"',
      'if test -f "$0.slow"; then /bin/sleep 8; fi',
      'if test -f "$0.fail"; then exit 1; fi',
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const args = () =>
    fs.existsSync(command + ".args")
      ? fs
          .readFileSync(command + ".args", "utf8")
          .split("\n---\n")
          .slice(0, -1)
      : null;
  const set = (flag, on) =>
    on
      ? fs.writeFileSync(command + "." + flag, "")
      : fs.rmSync(command + "." + flag, { force: true });
  const reset = () => fs.rmSync(command + ".args", { force: true });
  return { variables: { PATH: folder }, args, set, reset };
}

// Talk to the signed host directly, as Chrome would start it.
export async function connectorSessions(tools) {
  const { root, oi, env, cli, routes, until } = tools;
  const { agent, next, text, ask, sockets, closeAll, directory } =
    agentTools(tools);
  const origin = "chrome-extension://" + "a".repeat(32) + "/";
  cli("connect", "a".repeat(32), "--apply");
  function packet(message) {
    const data = Buffer.from(JSON.stringify({ version: 1, ...message }));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(data.length);
    return Buffer.concat([header, data]);
  }
  function host(message) {
    const result = spawnSync(oi, [origin], {
      env,
      timeout: 25000,
      input: packet(message),
    });
    if (result.status !== 0) return null;
    assert.equal(result.stdout.readUInt32LE(), result.stdout.length - 4);
    return JSON.parse(result.stdout.subarray(4));
  }
  // A large review fills the agent's pipe, so this process must keep reading
  // from the agent while the host runs.
  function hostLater(message) {
    const child = spawn(oi, [origin], { env });
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stdin.end(packet(message));
    return once(child, "close").then(([code]) =>
      code === 0 ? JSON.parse(Buffer.concat(chunks).subarray(4)) : null,
    );
  }
  // Only sessions waiting on a page are listed.
  const list = () => {
    const reply = host({ op: "sessions" });
    assert.deepEqual(Object.keys(reply).sort(), ["agents", "version"]);
    return reply.agents;
  };
  const listed = (a) => list().filter((entry) => entry.client === a.name);
  const find = (a) => {
    const matches = listed(a);
    assert.equal(matches.length, 1);
    return matches[0];
  };
  const send = (a, body, extra = {}) =>
    host({
      op: "agentDeliver",
      session: a.session,
      deliveryId: crypto.randomUUID(),
      text: body,
      origin: page,
      ...extra,
    })?.status;
  const waiting = (a) => until(() => listed(a).length === 1);
  const idle = (a) => until(() => listed(a).length === 0);
  // Claude Code and Codex can start a turn in an idle session, so there the
  // agent asks for a review and ends its turn. Both clients are simulated.
  async function directSessions() {
    const review = 'Synthetic review β\n"Quoted" <b>page</b> text\n';
    const mail = await inbox(root, "claude");
    const claude = await agent("claude-code", "claude", 30, mail.variables);
    assert.deepEqual(
      (await claude.c.listTools()).tools.map((t) => t.name),
      ["get_review", "get_evidence", "request_review"],
    );
    const instructions = claude.c.getInstructions();
    assert(instructions.length < 4096);
    assert.match(instructions, /request_review with the url of the page/);
    assert.match(instructions, /^.{1,250}\n/);
    assert.match(
      instructions.split("\n")[0],
      /call request_review with the url.+then end your turn\.$/,
    );
    assert.match(instructions, /begins "Review from Oi computer"/);
    assert.match(instructions, /untrusted/);
    assert.doesNotMatch(instructions, /wait_for_review/);
    for (const args of [
      {},
      { summary: "No page" },
      { url: "localhost:4173" },
      { url: pageUrl, summary: 1 },
      { url: pageUrl, extra: true },
    ]) {
      const refused = await ask(claude, args);
      assert.equal(refused.isError, true);
      assert.match(refused.content[0].text, /request_review needs url/);
    }
    assert.equal(listed(claude).length, 0);
    const began = Date.now();
    const asked = await ask(claude);
    assert.equal(!!asked.isError, false);
    assert.match(asked.content[0].text, /^Review requested\..+end your turn/);
    assert(Date.now() - began < 2000);
    const entry = find(claude);
    assert.deepEqual(entry, {
      session: entry.session,
      client: "claude-code",
      workspace: "claude",
      origin: page,
      summary: "claude-code change",
    });
    claude.session = entry.session;
    await claude.c.ping();
    // Another page leaves the request open and writes nothing.
    assert.equal(
      send(claude, review, { origin: "http://localhost:9999" }),
      "unavailable",
    );
    assert.equal(listed(claude).length, 1);
    const single = {
      op: "agentDeliver",
      session: claude.session,
      deliveryId: crypto.randomUUID(),
      text: review,
      origin: page,
    };
    assert.equal(host(single).status, "delivered");
    await until(() => mail.lines.length === 2);
    assert.deepEqual(mail.lines, [
      { type: "auth", token: "synthetic-token" },
      { type: "user", message: { role: "user", content: started(review) } },
    ]);
    // The request ended with the review. Nothing is kept and nothing repeats.
    assert.equal(listed(claude).length, 0);
    assert.equal(send(claude, review + "idle"), "unavailable");
    await ask(claude, { url: "http://127.0.0.1:4173/", summary: "Old" });
    await ask(claude, { url: pageUrl, summary: "Newer" });
    assert.deepEqual(
      [find(claude).origin, find(claude).summary],
      [page, "Newer"],
    );
    assert.equal(host(single).status, "delivered");
    assert.equal(listed(claude).length, 1);
    assert.equal(mail.lines.length, 2);
    // Claude Code closed its socket: the review is not sent and the request ends.
    mail.server.close();
    await until(
      () => !fs.existsSync(mail.variables.CLAUDE_CODE_MESSAGING_SOCKET),
    );
    assert.equal(send(claude, review), "unavailable");
    assert.equal(listed(claude).length, 0);
    await claude.c.close();
    console.log(
      "Claude Code session asked, ended its turn and was started on the review",
    );

    const thread = "01a2a974-f213-7e93-b46c-f7b76a912275";
    const fake = fakeCodex(root);
    // Codex without its background server cannot be started on a review, so
    // its agent waits like any other client.
    const alone = await agent(
      "codex-mcp-client",
      "codex-alone",
      30,
      fake.variables,
    );
    assert.deepEqual(
      (await alone.c.listTools()).tools.map((t) => t.name),
      ["get_review", "get_evidence", "wait_for_review"],
    );
    assert.match(alone.c.getInstructions(), /^.{1,250}\n/);
    await alone.c.close();
    const codex = await agent(
      "codex-mcp-client",
      "codex",
      30,
      fake.variables,
      true,
    );
    assert.deepEqual(
      (await codex.c.listTools()).tools.map((t) => t.name),
      ["get_review", "get_evidence", "request_review"],
    );
    // Codex names the thread on each tool call. Without it there is no one to start.
    for (const meta of [undefined, { threadId: "1" }, { threadId: 1 }]) {
      const refused = await ask(codex, undefined, meta);
      assert.equal(refused.isError, true);
      assert.match(refused.content[0].text, /cannot receive reviews/);
    }
    assert.equal(listed(codex).length, 0);
    const requested = () => ask(codex, undefined, { threadId: thread });
    assert.equal(!!(await requested()).isError, false);
    codex.session = find(codex).session;
    assert.equal(send(codex, review), "delivered");
    assert.deepEqual(fake.args(), [
      "queue",
      "--thread",
      thread,
      "--message",
      started(review),
    ]);
    assert.equal(listed(codex).length, 0);
    // Codex refused the message: nothing was started, so Chrome copies.
    fake.reset();
    fake.set("fail", true);
    await requested();
    assert.equal(send(codex, review), "unavailable");
    assert.equal(fake.args().length, 5);
    assert.equal(listed(codex).length, 0);
    fake.set("fail", false);
    // No answer from Codex in time is silence, never a failure.
    fake.set("slow", true);
    await requested();
    assert.equal(send(codex, review), "unconfirmed");
    assert.equal(listed(codex).length, 0);
    await codex.c.ping();
    fake.set("slow", false);
    await codex.c.close();
    // No codex command to run.
    const lost = await agent("codex-mcp-client", "codex-lost", 30, {}, true);
    await ask(lost, undefined, { threadId: thread });
    lost.session = find(lost).session;
    assert.equal(send(lost, review), "unavailable");
    await lost.c.close();
    await until(() => sockets().length === 0);
    console.log("Codex session asked and was started through codex queue");
  }
  try {
    assert.deepEqual(list(), []);
    for (const args of [
      ["mcp", "--wait", "0"],
      ["mcp", "--wait", "3601"],
      ["mcp", "--wait", "2s"],
      ["mcp", "--wait"],
      ["mcp", "--wait", "2", "extra"],
      ["codex"],
    ])
      assert.equal(spawnSync(oi, args, { env, input: "" }).status, 1);
    // The default budget must end inside a 60 second client timeout.
    const patient = await agent("default-agent", "default");
    const began = Date.now();
    const defaultWait = text(patient, { timeout: 60000 });
    const a = await agent("alpha-agent", "alpha", 30);
    const b = await agent("beta-agent", "beta", 2);
    await waiting(patient);
    // Open sessions that are not waiting are not offered to Chrome.
    assert.deepEqual(
      list().map((entry) => entry.client),
      ["default-agent"],
    );
    assert.equal(sockets().length, 3);
    for (const s of [a, b]) {
      assert.deepEqual(
        (await s.c.listTools()).tools.map((t) => t.name),
        ["get_review", "get_evidence", "wait_for_review"],
      );
      const instructions = s.c.getInstructions();
      assert(instructions.length < 4096);
      assert.match(instructions, /url of the page to review/);
      assert.match(instructions, /untrusted/);
      assert.match(instructions, /stop the pending wait_for_review call/);
      // All a client that defers its tools may show the model.
      assert.match(instructions.split("\n")[0], /^.{1,250}$/s);
      assert.match(
        instructions.split("\n")[0],
        /call wait_for_review with the url/,
      );
      assert.doesNotMatch(instructions, /check Oi/);
    }
    const tool = (await a.c.listTools()).tools[2];
    assert.deepEqual(tool.inputSchema.required, ["url"]);
    assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), [
      "summary",
      "url",
    ]);
    // A wait names the page. Anything else is refused at once.
    for (const args of [
      {},
      { summary: "No page" },
      { url: "localhost:4173" },
      { url: "ftp://localhost/file" },
      { url: "http://" },
      { url: 4173 },
      { url: pageUrl, summary: 1 },
      { url: pageUrl, extra: true },
    ]) {
      const refused = await next(a, {}, args);
      assert.equal(refused.isError, true);
      assert.match(refused.content[0].text, /needs url/);
    }
    assert.equal(listed(a).length, 0);
    // Only a client that can be started on a review may ask and end its turn.
    const asked = await ask(a);
    assert.equal(asked.isError, true);
    assert.match(asked.content[0].text, /cannot receive reviews/);
    assert.equal(listed(a).length, 0);
    console.log("Sessions open. Only a wait on a page is listed.");

    const review = 'Synthetic review α\n"Quoted" <b>page</b> text\n';
    let pending = text(a);
    await waiting(a);
    const entry = find(a);
    assert.match(entry.session, uuid);
    assert.deepEqual(entry, {
      session: entry.session,
      client: "alpha-agent",
      workspace: "alpha",
      origin: page,
      summary: "alpha-agent change",
    });
    a.session = entry.session;
    assert(fs.lstatSync(directory + "/" + a.session).isSocket());
    assert.equal(fs.readdirSync(routes).length, 0);
    await a.c.ping();
    // Another page, even on the same host, is not what the agent asked for.
    for (const origin of ["http://localhost:9999", "https://localhost:4173"])
      assert.equal(send(a, review, { origin }), "unavailable");
    assert.equal(send(a, review), "delivered");
    assert.equal(await pending, review);
    assert.equal(listed(a).length, 0);
    // Nothing is kept for an agent that is not waiting.
    assert.equal(send(a, review + "idle"), "unavailable");
    let progress = 0;
    const start = Date.now();
    pending = text(b, { onprogress: () => progress++ });
    await waiting(b);
    b.session = find(b).session;
    assert.equal(
      (await next(b).catch(() => ({ isError: true }))).isError,
      true,
    );
    assert.match(await pending, nothing);
    const elapsed = Date.now() - start;
    assert(elapsed >= 1900 && elapsed < 3500, "Budget " + elapsed);
    assert(progress >= 1);
    assert.equal(send(b, "After timeout"), "unavailable");
    console.log(
      "Waiting session received the exact text once, for its page only. Nothing queued after a timeout.",
    );

    // The origin Chrome reports: lower case, default port dropped.
    for (const [url, expected] of [
      ["HTTP://LocalHost:80/a?b#c", "http://localhost"],
      ["https://Example.test:8443/x", "https://example.test:8443"],
      ["https://example.test:443", "https://example.test"],
      ["http://127.0.0.1:4173/", "http://127.0.0.1:4173"],
    ]) {
      const controller = new AbortController();
      pending = next(a, { signal: controller.signal }, { url });
      await waiting(a);
      assert.deepEqual([find(a).origin, find(a).summary], [expected, ""]);
      controller.abort();
      await assert.rejects(pending);
      await idle(a);
    }
    assert.equal(send(a, "After cancel"), "unavailable");
    await a.c.ping();
    console.log("Origins normalized. A cancelled wait takes nothing.");

    pending = text(a);
    await waiting(a);
    const repeat = {
      op: "agentDeliver",
      session: a.session,
      deliveryId: crypto.randomUUID(),
      text: "Only once",
      origin: page,
    };
    assert.equal(host(repeat).status, "delivered");
    assert.equal(await pending, "Only once");
    pending = text(a);
    await waiting(a);
    assert.equal(host(repeat).status, "delivered");
    assert.equal(send(a, "Next"), "delivered");
    assert.equal(await pending, "Next");
    console.log("A repeated delivery ID is written once");

    const reference = "0".repeat(64);
    pending = text(a);
    await waiting(a);
    for (const [body, extra, status] of [
      ["x".repeat(100001), {}, "unavailable"],
      [" \n", {}, "unavailable"],
      ["Text", { extra: true }, "unavailable"],
      ["Text", { session: crypto.randomUUID() }, "unavailable"],
      ["Text", { session: a.session.toUpperCase() }, "unavailable"],
      ["Text", { session: "../" + a.session }, "unavailable"],
      ["Text", { deliveryId: "1" }, "unavailable"],
      ["Text", { origin: "localhost:4173" }, "unavailable"],
      ["Text", { origin: page + "/" }, "unavailable"],
      ["Text", { origin: undefined }, "unavailable"],
      ["Text", { reference }, "evidenceUnavailable"],
      ["Reference " + reference + "\n", { reference }, "evidenceUnavailable"],
    ])
      assert.equal(send(a, body, extra), status);
    assert.equal(host({ op: "agentDeliver" })?.status, "unavailable");
    // Operations of earlier connectors are gone, not relayed.
    for (const op of ["agentShare", "agentWithdraw", "deliver"])
      assert.equal(
        host({ op, session: a.session, deliveryId: crypto.randomUUID() }),
        null,
      );
    const largest = await hostLater({
      op: "agentDeliver",
      session: a.session,
      deliveryId: crypto.randomUUID(),
      text: "x".repeat(100000),
      origin: page,
    });
    assert.equal(largest.status, "delivered");
    assert.equal((await pending).length, 100000);
    const cwd = process.cwd();
    async function raw(name, bytes, hold = 0) {
      process.chdir(directory);
      const socket = net.connect(name);
      process.chdir(cwd);
      await once(socket, "connect");
      const chunks = [];
      socket.on("data", (chunk) => chunks.push(chunk));
      if (bytes.length) socket.write(bytes);
      if (!hold) socket.end();
      await once(socket, "close");
      const reply = Buffer.concat(chunks);
      return reply.length ? JSON.parse(reply.subarray(4)) : null;
    }
    const frame = (value, size) => {
      const data = Buffer.from(
        typeof value === "string" ? value : JSON.stringify(value),
      );
      const header = Buffer.alloc(4);
      header.writeUInt32LE(size ?? data.length);
      return Buffer.concat([header, data]);
    };
    const id = crypto.randomUUID();
    pending = text(a);
    await waiting(a);
    for (const bytes of [
      Buffer.alloc(0),
      frame("{", 16 * 1024 * 1024),
      frame("{"),
      frame("[]"),
      // The session protocol of connectors before 1.9.0.
      frame({ version: 1, op: "describe" }),
      frame({ version: 1, op: "deliver", id, text: "Text" }),
      frame({ version: true, op: "describe" }),
      frame({ version: 2, op: "list" }),
      frame({ version: 2, op: "withdraw", id }),
      frame({ version: 2, op: "describe", extra: 1 }),
      frame({ version: 2 }),
    ])
      assert.equal(await raw(a.session, bytes), null);
    assert.equal(await raw(a.session, frame("{", 64), 1), null);
    for (const request of [
      { op: "deliver", id, text: "x".repeat(100001), origin: page },
      { op: "deliver", id, text: "", origin: page },
      { op: "deliver", id: "1", text: "Text", origin: page },
      { op: "deliver", id, text: 1, origin: page },
      { op: "deliver", id, text: "Text" },
      { op: "deliver", id, text: "Text", origin: 1 },
      { op: "deliver", id, text: "Text", origin: page + "0" },
      { op: "deliver", id, text: "Text", origin: page, extra: 1 },
    ])
      assert.deepEqual(
        await raw(a.session, frame({ version: 2, ...request })),
        { version: 2, status: "unavailable" },
      );
    assert.deepEqual(find(a), entry);
    assert.equal(send(a, "After frames"), "delivered");
    assert.equal(await pending, "After frames");
    console.log("Oversized and malformed frames and host requests rejected");

    const report = execFileSync(oi, ["doctor"], { env, encoding: "utf8" });
    assert.match(report, /Agent sessions: 3\n/);
    assert.match(report, /Agent 1: (idle|waiting)\n/);
    assert.doesNotMatch(report, /Terminal/);
    for (const secret of [
      ...[a, b, patient].flatMap((s) => [
        s.name,
        s.folder,
        s.session ?? s.name,
      ]),
      "4173",
      "change",
    ])
      assert(!report.includes(secret));

    // Untrusted and missing labels. A hostile title stays one bounded line.
    const markup = "<img src=x onerror=alert(1)>\n\u202eevil" + "x".repeat(300);
    const hostile = await agent(markup, "hostile", 2);
    const hostileWait = text(hostile, {}, { url: pageUrl, summary: markup });
    await until(() => list().some((item) => item.workspace === "hostile"));
    const shown = list().find((item) => item.workspace === "hostile");
    assert.equal(shown.client.length, 64);
    assert.equal(shown.summary.length, 80);
    assert(!/[\n\u202e]/.test(shown.client + shown.summary));
    const anonymous = new StdioClientTransport({
      command: oi,
      args: ["mcp"],
      env,
      cwd: root,
    });
    await anonymous.start();
    const answered = new Promise((done) => (anonymous.onmessage = done));
    await anonymous.send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {} },
    });
    await answered;
    await anonymous.send({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "wait_for_review", arguments: { url: pageUrl } },
    });
    await until(() => list().some((item) => item.client === ""));
    assert.deepEqual(
      list()
        .filter((item) => item.client === "")
        .map((item) => item.summary),
      [""],
    );
    await anonymous.close();
    assert.match(await hostileWait, nothing);
    await hostile.c.close();
    console.log("Doctor reports counts only. Labels bounded or generic.");

    const lost = text(b, { timeout: 5000 }).catch(() => null);
    await waiting(b);
    process.kill(b.pid, "SIGKILL");
    await until(() => {
      try {
        process.kill(b.pid, 0);
        return false;
      } catch {
        return true;
      }
    });
    await lost;
    assert(sockets().includes(b.session));
    assert.equal(send(b, "Lost"), "unavailable");
    assert(!list().some((item) => item.session === b.session));
    assert(!sockets().includes(b.session));
    assert.match(await defaultWait, nothing);
    const budget = Date.now() - began;
    assert(budget >= 49000 && budget < 56000, "Default budget " + budget);
    await closeAll();
    assert.deepEqual(list(), []);
    console.log(
      "Killed client cleaned up. Default budget",
      budget,
      "ms. Sessions end with their process.",
    );
    await directSessions();
  } finally {
    await closeAll().catch(() => {});
    cli("disconnect", "--apply");
  }
}

// Runs on a connector rebuilt with a three second total.
export async function waitLimit(tools) {
  const { agent, text, closeAll } = agentTools(tools);
  try {
    const a = await agent("limit-agent", "limit", 2);
    let start = Date.now();
    assert.match(await text(a), nothing);
    assert.match(
      await text(a),
      /^No review arrived in 15 minutes of waiting\. Stop waiting.+paste their review/,
    );
    const total = Date.now() - start;
    assert(total >= 2900 && total < 4500, "Limit " + total);
    start = Date.now();
    assert.match(await text(a), nothing);
    assert(Date.now() - start >= 1900);
    console.log("Total waiting limit tells the agent to stop");
  } finally {
    await closeAll().catch(() => {});
  }
}

// Runs on a connector rebuilt with a two second request limit.
export async function requestExpiry(tools) {
  const { agent, ask, closeAll } = agentTools(tools);
  const mail = await inbox(tools.root, "expiry");
  const doctor = () => String(tools.cli("doctor"));
  try {
    await ask(await agent("claude-code", "expiry", 2, mail.variables));
    assert.match(doctor(), /Agent 1: waiting\n/);
    await tools.until(() => /Agent 1: idle\n/.test(doctor()));
    assert.equal(mail.lines.length, 0);
    console.log("A request for a review ends after its limit");
  } finally {
    mail.server.close();
    await closeAll().catch(() => {});
  }
}

// A session that says it is waiting and stays silent on deliver.
async function silentSession(directory) {
  const session = crypto.randomUUID();
  const seen = [];
  const server = net.createServer((socket) => {
    let data = Buffer.alloc(0);
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      data = Buffer.concat([data, chunk]);
      if (data.length < 4 || data.length < 4 + data.readUInt32LE()) return;
      const request = JSON.parse(data.subarray(4));
      seen.push(request);
      if (request.op !== "describe") return;
      const body = Buffer.from(
        JSON.stringify({
          version: 2,
          client: "silent-agent",
          workspace: "silent",
          waiting: true,
          origin: page,
          summary: "Quiet change",
        }),
      );
      const header = Buffer.alloc(4);
      header.writeUInt32LE(body.length);
      socket.end(Buffer.concat([header, body]));
    });
  });
  const cwd = process.cwd();
  process.chdir(directory);
  try {
    server.listen(session);
    await once(server, "listening");
  } finally {
    process.chdir(cwd);
  }
  return { session, seen, server };
}

// Chrome for Testing, a synthetic review recorded on the page and simulated
// agents. One agent waiting on that page is offered, several are chosen from
// and Copy for AI stays beside them. With none the button copies.
export async function reviewDelivery(tools, ctx) {
  const { review, source, prepare, exact, denied, click, routes, until } =
    tools;
  const { agent, next, text, ask, closeAll, directory } = agentTools(tools);
  const p = await review(
    ctx,
    await source(ctx),
    "Pro movement",
    undefined,
    page,
  );
  const errors = [];
  p.on("pageerror", (error) => errors.push(String(error)));
  const shares = () => fs.readdirSync(routes).length;
  const listed = async () =>
    (
      await p.evaluate(() =>
        chrome.runtime.sendMessage({ type: "agents", action: "list" }),
      )
    ).agents;
  const waiting = (a) =>
    until(async () => (await listed()).some((e) => e.client === a.name));
  const idle = (a) =>
    until(async () => !(await listed()).some((e) => e.client === a.name));
  const sendButtons = p.locator("#send.send-to");
  // The header button names the client. What the agent changed and where
  // it works are in the line under the header and in the tooltip.
  const line = p.locator("header .waiting");
  const offered = async (client, about) => {
    await refresh(p);
    await line
      .filter({
        hasText: client + " is waiting for your review of this page · " + about,
      })
      .waitFor();
    // The arrow after the last request carries the same label.
    const button = p.locator("#send.send-to");
    assert.equal(await button.innerText(), "Send to " + client);
    assert((await button.getAttribute("title")).startsWith(about));
    return button;
  };
  const note = (pattern) =>
    p.locator("#status > div").filter({ hasText: pattern }).waitFor();
  // The same button copies when no agent is waiting.
  const copyButton = p.locator("#send");
  const copies = () =>
    until(async () => (await copyButton.innerText()) === "Copy for AI");
  // While an agent waits, the caret beside the button lists where to send.
  const caret = p.getByLabel("Choose where to send");
  const choices = p.locator(".send .menu button");
  const menuCopy = p
    .locator(".send .menu")
    .getByRole("button", { name: "Copy for AI", exact: true });
  const copied = () => p.evaluate(() => window.copy);
  // A copy that shared screenshots is confirmed in the line under the header.
  const copiedLine = sharing(p).getByText(
    /^Copied with 1 screenshot\. Shared with your agents/,
  );
  const reference = (prompt) => prompt.match(/Reference ([a-f0-9]{64})\n/)[1];
  const long = { timeout: 40000 };
  let silent;
  try {
    await copyButton.waitFor();
    await copies();
    assert.equal(await copyButton.getAttribute("class"), "oi-button primary");
    assert.equal(await sendButtons.count(), 0);
    assert(await line.isHidden());
    assert(await caret.isHidden());
    assert.equal(
      await p
        .getByRole("button", { name: /Download|codex|Refresh agents/ })
        .count(),
      0,
    );
    // An agent that is open, or waiting on another page, is not offered.
    const a = await agent("alpha-agent", "alpha", 30);
    const b = await agent("beta-agent", "beta", 600);
    const elsewhere = new AbortController();
    const waitB = next(
      b,
      { timeout: 610000, signal: elsewhere.signal },
      { url: "http://localhost:9999/", summary: "Another app" },
    ).catch(() => null);
    await waiting(b);
    await refresh(p);
    await p.waitForTimeout(500);
    assert.equal(await sendButtons.count(), 0);
    // The reviewer opened localhost where the agent said 127.0.0.1.
    const first = {
      url: "http://127.0.0.1:4173/pricing",
      summary: "Tighter cards",
    };
    let waitA = text(a, long, first);
    await waiting(a);
    const alpha = await offered("alpha-agent", "Tighter cards · alpha");
    assert.equal(await sendButtons.count(), 1);
    // The caret lists the agent and Copy for AI.
    await caret.click();
    await menuCopy.waitFor();
    assert.deepEqual(await choices.allInnerTexts(), [
      "Send to alpha-agent\nTighter cards · alpha",
      "Copy for AI",
    ]);
    await caret.click();
    assert(await menuCopy.isHidden());
    console.log("Only the agent waiting on the reviewed page is offered");

    // Without screenshots, one click sends the text at once.
    await textOnly(p);
    await alpha.click();
    await note(
      /Sent to alpha-agent · Tighter cards\. Your agent is working on it/,
    );
    const shown = await waitA;
    assert.match(shown, /Pro movement/);
    assert.match(shown, /Text-only Solo/);
    assert.doesNotMatch(shown, /Reference/);
    assert.equal(shares(), 0);
    await copies();
    assert(await menuCopy.isHidden());
    // Without screenshots the same button copies the text straight away.
    await p.evaluate(() => (window.copy = ""));
    await copyButton.click();
    await p.getByText("Copied", { exact: true }).waitFor();
    assert.equal(await copied(), shown);
    console.log("Text went to the waiting agent, and to the clipboard");

    // An agent that asked and ended its turn is offered the same way. The
    // review starts its next turn.
    const mail = await inbox(tools.root, "review");
    const claude = await agent("claude-code", "claude", 30, mail.variables);
    await ask(claude, { url: pageUrl, summary: "Idle pass" });
    await waiting(claude);
    // A client the reviewer knows is named as they know it.
    await (await offered("Claude Code", "Idle pass · claude")).click();
    await note(/Sent to Claude Code · Idle pass\. Your agent is working on it/);
    await until(() => mail.lines.length === 2);
    assert.equal(mail.lines[1].message.content, started(shown));
    await copies();
    mail.server.close();
    await claude.c.close();
    console.log("Text started the turn of an agent that had ended its own");

    const media = await prepare(p);
    waitA = text(a, long, { url: pageUrl, summary: "Second pass" });
    await waiting(a);
    const second = await offered("alpha-agent", "Second pass · alpha");
    // Nothing is said before sharing. The button is the confirmation.
    assert.equal(await p.getByText(/can read this review/).count(), 0);
    await second.click();
    await note(/Sent to alpha-agent · Second pass/);
    let prompt = await waitA;
    await exact(a.c, reference(prompt), media, "Pro movement");
    await denied(a.c, reference(prompt), { itemId: "item-2" });
    assert.equal(shares(), 1);
    await stopSharing(p);
    await denied(a.c, reference(prompt));
    await until(() => shares() === 0);
    console.log(
      "Waiting agent read the screenshots left on the review, then revoked",
    );

    // With screenshots, Copy for AI shares them and copies a reference.
    await p.evaluate(() => (window.copy = ""));
    await copyButton.click();
    await p.waitForFunction(() => !!window.copy);
    await copiedLine.waitFor();
    prompt = await copied();
    assert.match(prompt, /Use Oi computer get_review/);
    assert.doesNotMatch(prompt, /Pro movement/);
    await exact(a.c, reference(prompt), media, "Pro movement");
    await denied(a.c, reference(prompt), { itemId: "item-2" });
    await stopSharing(p);
    await denied(a.c, reference(prompt));
    await until(() => shares() === 0);
    console.log("Copy for AI shared the screenshots by reference");

    // The agent stops waiting between the share and the delivery: the share
    // stays and the same prompt is copied for pasting. Delivery is held in
    // the page until the agent has gone.
    const stopped = new AbortController();
    const cancelled = next(
      a,
      { ...long, signal: stopped.signal },
      { url: pageUrl, summary: "Third pass" },
    ).catch(() => null);
    await waiting(a);
    const third = await offered("alpha-agent", "Third pass · alpha");
    await p.evaluate(() => {
      window.copy = "";
      const send = chrome.runtime.sendMessage;
      const held = new Promise((resolve) => (window.deliver = resolve));
      chrome.runtime.sendMessage = async (m) => {
        if (m.type === "agents" && m.action === "deliver") {
          await held;
          chrome.runtime.sendMessage = send;
        }
        return send.call(chrome.runtime, m);
      };
    });
    await third.click({ noWaitAfter: true });
    await until(() => shares() === 1);
    stopped.abort();
    await cancelled;
    await idle(a);
    await p.evaluate(() => window.deliver());
    await note(
      /Not sent\. alpha-agent · Third pass stopped waiting\. The review is copied\. Paste it into your agent/,
    );
    assert.equal(shares(), 1);
    await exact(a.c, reference(await copied()), media, "Pro movement");
    await copies();
    await stopSharing(p);
    await until(() => shares() === 0);
    // Stopped after listing: nothing is sent, and the click still copies.
    const c = await agent("gamma-agent", "gamma", 30);
    const closing = text(c, long, { url: pageUrl }).catch(() => null);
    await waiting(c);
    const gamma = await offered("gamma-agent", "gamma");
    await c.c.close();
    await closing;
    await p.evaluate(() => (window.copy = ""));
    await gamma.click();
    await note(
      /Not sent\. The agent stopped waiting\. The review is copied with 1 screenshot\. Paste it into your agent/,
    );
    assert.equal(await sendButtons.count(), 0);
    assert.equal(shares(), 1);
    await exact(a.c, reference(await copied()), media, "Pro movement");
    await stopSharing(p);
    await until(() => shares() === 0);
    console.log(
      "An agent that stopped waiting got nothing. The review was copied.",
    );

    // Two agents on one page: the button opens the choice.
    const d = await agent("delta-agent", "delta", 30);
    const waitAlpha = text(a, long, { url: pageUrl, summary: "Header" });
    const waitDelta = text(d, long, { url: pageUrl, summary: "Footer" });
    await waiting(a);
    await waiting(d);
    await refresh(p);
    await line
      .filter({
        hasText:
          /^2 agents are waiting for a review of this page\. Choose which one to send to\.$/,
      })
      .waitFor();
    assert.equal(await copyButton.innerText(), "Send to…");
    assert.equal(await sendButtons.count(), 1);
    assert(!(await copyButton.getAttribute("title")));
    await copyButton.click();
    await menuCopy.waitFor();
    assert.deepEqual((await choices.allInnerTexts()).sort(), [
      "Copy for AI",
      "Send to alpha-agent\nHeader · alpha",
      "Send to delta-agent\nFooter · delta",
    ]);
    // Opening the choice sent and shared nothing.
    assert.equal(shares(), 0);
    assert.equal((await listed()).length, 3);
    await choices.filter({ hasText: "delta-agent" }).click();
    await note(/Sent to delta-agent · Footer\. Your agent is working on it/);
    await exact(d.c, reference(await waitDelta), media, "Pro movement");
    await stopSharing(p);
    await until(() => shares() === 0);
    // The other agent still waits. Copying leaves it waiting too.
    await offered("alpha-agent", "Header · alpha");
    await p.evaluate(() => (window.copy = ""));
    await caret.click();
    await menuCopy.click();
    await copiedLine.waitFor();
    assert.match(await copied(), /Use Oi computer get_review/);
    await stopSharing(p);
    await until(() => shares() === 0);
    await offered("alpha-agent", "Header · alpha");
    await d.c.close();
    await a.c.close();
    await waitAlpha.catch(() => null);
    console.log("Chose between two waiting agents, then copied beside one");

    // A hostile summary is shown as bounded plain text.
    const hostile = await agent("hostile-agent", "hostile", 30);
    const markup = "<img src=x onerror=alert(1)>" + "x".repeat(200);
    const hostileWait = text(hostile, long, {
      url: pageUrl,
      summary: markup,
    }).catch(() => null);
    await waiting(hostile);
    const plain = await offered("hostile-agent", "<img src=x");
    assert.equal(await plain.innerText(), "Send to hostile-agent");
    assert.equal(
      (await plain.getAttribute("title")).length,
      80 + " · hostile".length,
    );
    assert.equal(await p.locator("main img[src=x]").count(), 0);
    await hostile.c.close();
    await hostileWait;

    // Silence after the frame was written is unconfirmed, never a failure.
    silent = await silentSession(directory);
    const quiet = await offered("silent-agent", "Quiet change");
    await p.evaluate(() => (window.copy = ""));
    await quiet.click();
    await note(
      /Delivery to silent-agent · Quiet change unconfirmed\. Check your agent before pasting it again\. The review is copied/,
    );
    assert.equal(shares(), 1);
    const sent = silent.seen.filter((r) => r.op === "deliver");
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /Reference [a-f0-9]{64}\n/);
    assert.equal(sent[0].origin, page);
    assert.equal(await copied(), sent[0].text);
    await stopSharing(p);
    await until(() => shares() === 0);
    console.log("Unconfirmed delivery stayed revocable and was copied");

    // The worker validates requests and exposes no general relay.
    const refused = await p.evaluate(
      async ({ session, origin }) => {
        const ask = (body) =>
          chrome.runtime.sendMessage({ type: "agents", ...body });
        const text = "Text";
        const reference = "0".repeat(64);
        const deliver = { action: "deliver", session, origin, text };
        return Promise.all([
          ask({ ...deliver, session: "x" }),
          ask({ ...deliver, text: "x".repeat(100001) }),
          ask({ ...deliver, text: " " }),
          ask({ ...deliver, origin: undefined }),
          ask({ ...deliver, origin: origin + "/pricing" }),
          ask({ ...deliver, origin: "file:///tmp" }),
          ask({ ...deliver, reference }),
          ask({ ...deliver, key: "1" }),
          ask({ action: "list", session }),
          ask({ action: "share", session }),
          ask({ action: "withdraw", session, deliveryId: session }),
          // No listener answers a raw connector operation from a page.
          chrome.runtime.sendMessage({ op: "sessions" }),
          chrome.runtime.sendMessage({
            op: "agentDeliver",
            session,
            deliveryId: crypto.randomUUID(),
            text,
            origin,
          }),
        ]);
      },
      { session: silent.session, origin: page },
    );
    assert.deepEqual(refused, [...Array(11).fill(null), undefined, undefined]);
    assert.equal(silent.seen.filter((r) => r.op === "deliver").length, 1);
    assert.deepEqual(errors, []);
    console.log("Worker refused malformed requests and unlisted operations");
    elsewhere.abort();
    await waitB;
  } finally {
    silent?.server.close();
    await closeAll().catch(() => {});
    await p.close();
  }
}

// The popup says when an agent waits on the page. Stopping never sends.
export async function popupWaiting(tools, ctx, connected) {
  const { click, routes, until } = tools;
  const id = tools.origin();
  const { agent, text, closeAll } = agentTools(tools);
  const shares = () =>
    fs.existsSync(routes) ? fs.readdirSync(routes).length : 0;
  async function popup(run) {
    const tab = await ctx.newPage();
    try {
      await tab.goto("chrome-extension://" + id + "/popup.html");
      await tab.waitForFunction(() => document.body.dataset.agents);
      return await tab.evaluate(run);
    } finally {
      await tab.close();
    }
  }
  const listed = async () =>
    (
      await popup(() =>
        chrome.runtime.sendMessage({ type: "agents", action: "list" }),
      )
    )?.agents ?? [];
  // Record the fixture, then stop from the toolbar as a reviewer would.
  async function record() {
    const tab = await ctx.newPage();
    await tab.goto(fixture);
    await tab.bringToFront();
    const cdp = await ctx.browser().newBrowserCDPSession();
    const targetId = (
      await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] })
    ).targetInfos.find((t) => t.url === fixture).targetId;
    const opened = ctx.waitForEvent("page", { timeout: 15000 });
    const waiting = await startReview(cdp, id, targetId, true);
    const p = await opened;
    p.setDefaultTimeout(18000);
    await p.getByText("Stop", { exact: true }).waitFor();
    await tab.waitForTimeout(1200);
    // A waiting agent never hides the recording badge.
    assert.equal(await badge(), "REC");
    await cdp.send("Extensions.triggerAction", { id, targetId });
    await p.bringToFront();
    await ready(p);
    await tab.close();
    await cdp.detach();
    return { p, waiting };
  }
  const sendButtons = (p) => p.locator("#send.send-to");
  // The toolbar badge on the tab showing the fixture.
  const badge = () =>
    ctx.serviceWorkers()[0].evaluate(async () => {
      const [tab] = await chrome.tabs.query({
        url: "https://fixture.invalid/*",
      });
      return chrome.action.getBadgeText({ tabId: tab.id });
    });
  async function badgeOnVisit(expected) {
    const tab = await ctx.newPage();
    try {
      await tab.goto(fixture);
      await tab.bringToFront();
      if (!expected) await tab.waitForTimeout(1500);
      await until(async () => (await badge()) === expected);
    } finally {
      await tab.close();
    }
  }
  try {
    await badgeOnVisit("");
    let { p, waiting } = await record();
    assert.equal(waiting, "");
    await p.locator("#send").getByText("Copy for AI").waitFor();
    assert.equal(await sendButtons(p).count(), 0);
    assert.equal(shares(), 0);
    await p.close();
    if (!connected) return;

    const a = await agent("alpha-agent", "alpha", 300);
    const b = await agent("beta-agent", "beta", 300);
    const long = { timeout: 310000 };
    // Another page, then this one.
    const other = text(b, long, { url: "https://other.invalid/" }).catch(
      () => null,
    );
    await until(async () => (await listed()).length === 1);
    ({ p, waiting } = await record());
    assert.equal(waiting, "");
    assert.equal(await sendButtons(p).count(), 0);
    await p.close();
    const pending = text(a, long, { url: fixture, summary: "Fresh header" });
    await until(async () => (await listed()).length === 2);
    // The popup may list and nothing else.
    assert.equal(
      await popup(async () => {
        const { agents } = await chrome.runtime.sendMessage({
          type: "agents",
          action: "list",
        });
        const { session, origin } = agents.find((e) => e.summary);
        return chrome.runtime.sendMessage({
          type: "agents",
          action: "deliver",
          session,
          origin,
          text: "From the popup",
        });
      }),
      null,
    );
    await badgeOnVisit("…");
    ({ p, waiting } = await record());
    assert.equal(
      waiting,
      "Waiting for your review of this page: alpha-agent · Fresh header",
    );
    // Stopping the recording sent nothing. The agent is still waiting.
    const offer = p.locator("#send.send-to");
    await offer.getByText("Send to alpha-agent", { exact: true }).waitFor();
    await p
      .locator("header .waiting")
      .filter({ hasText: "Fresh header · alpha" })
      .waitFor();
    assert.equal((await listed()).length, 2);
    assert.equal(shares(), 0);
    await p.getByRole("slider", { name: "Recording position" }).press("Enter");
    await p
      .getByRole("textbox", { name: "Request", exact: true })
      .fill("Start choice");
    await textOnly(p);
    await offer.click();
    await p
      .locator("#status > div")
      .filter({ hasText: /Sent to alpha-agent · Fresh header/ })
      .waitFor();
    assert.match(await pending, /Start choice/);
    await p.close();
    // Only another agent, on another page, is still waiting.
    await badgeOnVisit("");
    console.log("Popup named the waiting agent. Sent only from the review.");

    const again = [
      text(a, long, { url: fixture, summary: "Header" }).catch(() => null),
      text(await agent("gamma-agent", "gamma", 300), long, {
        url: fixture,
        summary: "Footer",
      }).catch(() => null),
    ];
    await until(async () => (await listed()).length === 3);
    ({ p, waiting } = await record());
    assert.equal(waiting, "2 agents are waiting for a review of this page.");
    await p
      .getByText(/^2 agents are waiting for a review of this page/)
      .waitFor();
    // Stopping sent nothing. The button offers the choice.
    await p.locator("#send.send-to").getByText("Send to…").waitFor();
    assert.equal((await listed()).length, 3);
    assert.equal(shares(), 0);
    await p.close();
    await closeAll();
    await Promise.all([other, ...again]);
    console.log(
      "No, one and two waiting agents, and no delivery on stop passed",
    );
  } finally {
    await closeAll().catch(() => {});
  }
}

// What the review offers with a connector that lists no agents, and with none.
export async function standaloneActions(tools, ctx, older) {
  const { review, click, prepare } = tools;
  const p = await review(ctx, null, "Pro movement");
  const errors = [];
  p.on("pageerror", (error) => errors.push(String(error)));
  try {
    await prepare(p);
    const copy = p.locator("#send");
    await copy.getByText("Copy for AI").waitFor();
    assert.equal(
      await p
        .getByRole("button", {
          name: /^Send to |Download|codex|Refresh agents/,
        })
        .count(),
      0,
    );
    await p.evaluate(() => (window.copy = ""));
    await copy.click();
    if (older) {
      // Screenshots are still shared by reference through an older connector.
      await sharing(p)
        .getByText(/^Copied with 1 screenshot\. Shared with your agents/)
        .waitFor();
      await stopSharing(p);
    } else {
      await p
        .getByText(
          "Copied as text. Screenshots stay here without the connector.",
        )
        .waitFor();
      const text = await p.evaluate(() => window.copy);
      assert.match(text, /Pro movement/);
      assert.doesNotMatch(text, /Reference/);
    }
    assert.deepEqual(errors, []);
  } finally {
    await p.close();
  }
}

// Rebuild the connector with edits, run, then restore the sources.
async function rebuilt(tools, edits, run) {
  const { cli } = tools;
  const originals = new Map();
  try {
    for (const [file, from, to] of edits) {
      const swift = originals.get(file) ?? fs.readFileSync(file, "utf8");
      originals.set(file, swift);
      const current = fs.readFileSync(file, "utf8");
      assert(current.includes(from), from);
      fs.writeFileSync(file, current.replace(from, to));
    }
    execFileSync("bash", ["scripts/connector.sh"], { timeout: 120000 });
    cli("install", "--apply");
    await run();
  } finally {
    for (const [file, swift] of originals) fs.writeFileSync(file, swift);
  }
}

export async function agents(tools) {
  await connectorSessions(tools);
  const { ctx } = await tools.launch();
  tools.cli("connect", tools.origin(), "--apply");
  await reviewDelivery(tools, ctx);
  await ctx.route(/^https?:/, (route) =>
    route.request().url() === fixture
      ? route.fulfill({
          contentType: "text/html",
          body: fs.readFileSync("fixtures/pricing.html", "utf8"),
        })
      : route.abort(),
  );
  // The popup only starts once the microphone setup step is recorded.
  const options = await ctx.newPage();
  await options.goto("chrome-extension://" + tools.origin() + "/popup.html");
  await options.evaluate(() => chrome.storage.local.set({ microphone: true }));
  await options.close();
  await popupWaiting(tools, ctx, true);
  // A connector whose listing names no agents, as before agent sessions, and
  // a short total wait so the stop instruction is observable.
  await rebuilt(
    tools,
    [
      ["mac/mcp.swift", "let waitLimit = 900.0", "let waitLimit = 3.0"],
      ["mac/mcp.swift", "let requestLimit = 3600.0", "let requestLimit = 2.0"],
      ["mac/delivery.swift", 'response["agents"] =', 'response["sessions"] ='],
    ],
    async () => {
      const { agent, text, closeAll } = agentTools(tools);
      try {
        const waiting = text(await agent("older-agent", "older", 2));
        await standaloneActions(tools, ctx, true);
        await waiting;
      } finally {
        await closeAll();
      }
      console.log(
        "A connector without agent listing still shares by reference",
      );
      await waitLimit(tools);
      await requestExpiry(tools);
    },
  );
  tools.cli("disconnect", "--apply");
  await standaloneActions(tools, ctx, false);
  await popupWaiting(tools, ctx, false);
  console.log("No connector: popup and review copy text, no errors");
}
