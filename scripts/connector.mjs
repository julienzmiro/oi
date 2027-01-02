import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync, execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { setTimeout as wait } from "node:timers/promises";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = process.cwd();
assert.match(root, /^\/private\/tmp\/oi-computer\.\w+$/);
assert.equal(process.env.HOME, root);
assert.equal(process.env.OI_COMPUTER_ROOT, root);
assert.equal(fs.realpathSync(root), root);
const home = root + "/home";
const support = home + "/Library/Application Support";
const profile = support + "/Google/Chrome";
const registrations = profile + "/NativeMessagingHosts";
const manifest = registrations + "/app.oi_computer.connector.json";
const folder = support + "/oi-computer-connector";
const oi = folder + "/oi";
const stage = root + "/release/oi";
const ext = root + "/dist";
const extensionManifest = ext + "/manifest.json";
const current = fs.readFileSync(extensionManifest, "utf8");
const env = { HOME: home, PATH: "/nonexistent", TMPDIR: root };
assert(!fs.existsSync(home));
fs.mkdirSync(registrations, { recursive: true });
const untouched = [
  registrations + "/other.json",
  home + "/.local/bin/oi",
  home + "/.codex/config.toml",
  support + "/oi-computer/preferences",
];
for (const name of untouched) {
  fs.mkdirSync(name.slice(0, name.lastIndexOf("/")), { recursive: true });
  fs.writeFileSync(name, "unchanged");
}
const cli = (command, args = [], ok = true) => {
  const result = spawnSync(
    command === "install" ? stage : oi,
    [command, ...args],
    { env, encoding: "utf8", timeout: 8000 },
  );
  assert.equal(result.status, ok ? 0 : 1, command + " " + result.stderr);
  return result.stdout + result.stderr;
};
const apply = (cmd, ...args) => cli(cmd, [...args, "--apply"]);
const read = () => JSON.parse(fs.readFileSync(manifest, "utf8"));
const write = (value) => fs.writeFileSync(manifest, JSON.stringify(value));
assert.match(cli("install"), /Preview/);
assert.match(
  cli("install", ["a".repeat(32), "--codex", "--claude-code"]),
  /Claude Code/,
);
cli("install", ["bad", "--apply"], false);
cli("install", ["a".repeat(32), "--unknown", "--apply"], false);
const previewId = "a".repeat(32);
cli("install", [previewId, "--chrome-only", "--codex", "--apply"], false);
assert.doesNotMatch(
  cli("install", [previewId]),
  /enable the Oi computer MCP|Register Oi computer for/,
);
// Supply a real terminal on both sides of the prompt with a disposable HOME.
function terminalInstall(input, ...flags) {
  return execFileSync(
    "/usr/bin/python3",
    [
      "-c",
      `
import os, pty, subprocess, sys, termios, threading
master, slave = pty.openpty()
original = termios.tcgetattr(slave)
output = []
# Read while the command runs. It blocks once the terminal buffer fills.
def drain():
    while True:
        try: data = os.read(master, 8192)
        except OSError: break
        if not data: break
        output.append(data)
reader = threading.Thread(target=drain, daemon=True)
reader.start()
p = subprocess.Popen(sys.argv[2:], stdin=slave, stdout=slave, stderr=slave)
os.write(master, sys.argv[1].encode())
try:
    assert p.wait(timeout=5) == 0
finally:
    if p.poll() is None: p.kill()
restored = termios.tcgetattr(slave)
# macOS marks pending input for reprocessing when canonical mode resumes.
restored[3] &= ~termios.PENDIN
assert restored == original
os.close(slave)
reader.join(5)
print(b"".join(output).decode())
`,
      input + "\n",
      stage,
      "install",
      previewId,
      ...flags,
    ],
    { env, encoding: "utf8", timeout: 10000 },
  );
}
assert.match(terminalInstall("q", "--apply"), /Cancelled/);
assert.doesNotMatch(
  terminalInstall("12", "--chrome-only"),
  /enable the Oi computer MCP|Register Oi computer for/,
);
assert.doesNotMatch(
  terminalInstall("12", "--codex"),
  /enable the Oi computer MCP|for Claude Code/,
);
assert.doesNotMatch(terminalInstall(""), /Register Oi computer for/);
const both = terminalInstall("12");
assert(both.includes("Where do you want to enable the Oi computer MCP?"));
for (const row of [
  "1) [ ] In Codex",
  "2) [ ] In Claude Code",
  "1) [x] In Codex",
  "2) [x] In Claude Code",
])
  assert(both.includes(row));
for (const [choice, names] of [
  ["1", ["Codex"]],
  ["2", ["Claude Code"]],
  ["12", ["Codex", "Claude Code"]],
  ["121", ["Claude Code"]],
  ["invalid1221", []],
]) {
  const output = terminalInstall(choice);
  assert.deepEqual(
    [...output.matchAll(/Register Oi computer for (.+?) across/g)].map(
      (m) => m[1],
    ),
    names,
  );
}
assert(!fs.existsSync(folder));
assert(!fs.existsSync(manifest));
assert.equal(fs.readFileSync(untouched[2], "utf8"), "unchanged");
// A background child can be suspended by macOS when it touches the terminal.
fs.writeFileSync(
  root + "/claude",
  `#!/usr/bin/python3
import os, termios
assert os.isatty(0)
assert os.getpgrp() == os.getpgid(os.getppid())
termios.tcsetattr(0, termios.TCSANOW, termios.tcgetattr(0))
print("Claude terminal access passed")
`,
  { mode: 0o700 },
);
env.PATH = root;
assert.match(terminalInstall("12", "--apply"), /Claude terminal access passed/);
env.PATH = "/nonexistent";
assert.match(fs.readFileSync(untouched[2], "utf8"), /mcp_servers\.oi\]/);
assert.equal(read().path, oi);
apply("unregister", "codex");
apply("uninstall");
console.log(
  "Interactive install, preview, cancellation and explicit flags passed",
);
apply("install");
apply("install");
execFileSync("codesign", ["--verify", "--strict", oi]);
assert.match(cli("status"), /Disconnected/);
console.log("Two installs, signature and empty PATH passed");
// Agent setup writes the wait budget beside a longer Codex tool timeout.
{
  const config = untouched[2];
  // A server whose name only starts with oi is somebody else's.
  const before =
    '[mcp_servers.other]\ncommand = "other"\n' +
    '[mcp_servers.oi-other]\ncommand = "other"\n[mcp_servers.oidc]\n';
  const after = '\n[profiles.fixture]\nmodel = "synthetic"\n';
  const command = "command = '" + oi + "'\n";
  const budget = 'args = ["mcp", "--wait", "840"]\ntool_timeout_sec = 900\n';
  const block =
    "\n# oi MCP\n[mcp_servers.oi]\n" + command + budget + "# end oi MCP\n";
  const text = () => fs.readFileSync(config, "utf8");
  fs.writeFileSync(config, before);
  assert.match(cli("register", ["codex"]), /Register Oi computer for/);
  assert.equal(text(), before);
  apply("register", "codex");
  assert.equal(text(), before + block);
  assert.match(apply("register", "codex"), /No change needed/);
  fs.writeFileSync(config, before + block + after);
  // Start a client exactly as the written configuration describes it.
  const written = text().slice(before.length, -after.length);
  const executable = written.match(/^command = '(.+)'$/m)[1];
  const args = JSON.parse(written.match(/^args = (\[.+\])$/m)[1]);
  const timeout = Number(written.match(/^tool_timeout_sec = (\d+)$/m)[1]);
  assert.deepEqual(args, ["mcp", "--wait", "840"]);
  assert(Number(args[2]) < timeout);
  const client = new Client({ name: "configured", version: "1" });
  await client.connect(
    new StdioClientTransport({ command: executable, args, env, cwd: root }),
  );
  const controller = new AbortController();
  let total,
    settled = false;
  const pending = client
    .callTool(
      {
        name: "wait_for_review",
        arguments: { url: "http://localhost:4173/" },
      },
      undefined,
      {
        timeout: timeout * 1000,
        signal: controller.signal,
        onprogress: (progress) => (total = progress.total),
      },
    )
    .catch(() => {})
    .finally(() => (settled = true));
  // Still waiting past the 50 second default, with the configured total.
  await wait(52000);
  assert.equal(settled, false);
  assert.equal(total, 840);
  controller.abort();
  await pending;
  await client.close();
  assert.match(cli("unregister", ["codex"]), /Remove Oi computer for/);
  apply("unregister", "codex");
  assert.equal(text(), before + after);
  assert.match(apply("unregister", "codex"), /No change needed/);
  for (const conflict of [
    before + '[mcp_servers.oi]\ncommand = "custom"\n',
    before + '[mcp_servers."oi"]\ncommand = "custom"\n',
    before + "[mcp_servers.oi.env]\n",
    before + "mcp_servers.oi",
    before + block + block,
    before + block.replace("840", "60"),
    before + block.replace(oi, "/other/oi"),
    before + block + '[mcp_servers.oi.env]\nKEY = "value"\n',
  ])
    for (const change of ["register", "unregister"]) {
      fs.writeFileSync(config, conflict);
      assert.match(cli(change, ["codex", "--apply"], false), /Conflicting/);
      assert.equal(text(), conflict);
    }
  fs.writeFileSync(config, "unchanged");
  console.log(
    "Codex registration, upgrade, conflicts, removal and the configured wait passed",
  );
}
function host(message, origin, ok) {
  const data = Buffer.from(JSON.stringify(message));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(data.length);
  const result = spawnSync(oi, [origin], {
    env,
    timeout: 7000,
    input: Buffer.concat([header, data]),
  });
  assert.equal(result.status, ok ? 0 : 1);
  if (!ok) {
    assert.equal(result.stdout.length, 0);
    return;
  }
  assert.equal(result.stdout.readUInt32LE(), result.stdout.length - 4);
  return JSON.parse(result.stdout.subarray(4));
}
function verifyFrames() {
  const origin = read().allowed_origins[0];
  const request = { op: "status", version: 1 };
  assert.equal(host(request, origin, true).status, "connected");
  assert.equal(
    host({ ...request, version: 2 }, origin, true).status,
    "incompatible",
  );
  host(request, "chrome-extension://" + "b".repeat(32) + "/", false);
  host({ ...request, version: true }, origin, false);
  host({ ...request, op: "share" }, origin, false);
  host({ ...request, extra: true }, origin, false);
  host({ ...request, extra: "x".repeat(2048) }, origin, false);
  console.log("Origin and framing checks passed");
}
function noHost() {
  const result = spawnSync("pgrep", ["-f", "^" + oi + "( |$)"]);
  assert.equal(result.status, 1, "Unexpected idle host");
}

let id, ctx, page;
async function launch() {
  ctx = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    env: { ...process.env, HOME: home, PATH: env.PATH },
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext],
  });
  await ctx.setOffline(true);
  const worker =
    ctx.serviceWorkers()[0] ??
    (await ctx.waitForEvent("serviceworker", { timeout: 10000 }));
  const url = new URL("review.html", worker.url());
  id ??= url.host;
  assert.equal(url.host, id);
  page = ctx.pages()[0];
  page.setDefaultTimeout(9000);
  await page.goto(url.href);
}
const click = (name) => page.getByRole("button", { name, exact: true }).click();
async function check(pattern, button = "Check connector") {
  await click(button);
  await page
    .locator('.option-group:has(h2:text-is("Connector")) [role=status]')
    .filter({ hasText: pattern })
    .waitFor();
}
const signature = () =>
  page.evaluate(async () => {
    const { local } = await import("./library.js");
    const [row] = await local("", "list");
    const src = await local(row.id, "file", {}, "video.webm");
    try {
      return {
        id: row.id,
        request: row.request,
        digest: Array.from(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              await (await fetch(src)).arrayBuffer(),
            ),
          ),
        ),
        pref: (await chrome.storage.local.get("keep")).keep,
      };
    } finally {
      URL.revokeObjectURL(src);
    }
  });
const video = execFileSync(ffmpeg.path, [
  "-loglevel",
  "error",
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=320x180:rate=10",
  "-t",
  "1",
  "-c:v",
  "libvpx",
  "-f",
  "webm",
  "pipe:1",
]);
try {
  const old = JSON.parse(current);
  delete old.optional_permissions;
  old.version = "1.0";
  fs.writeFileSync(extensionManifest, JSON.stringify(old));
  await launch();
  await page.evaluate(async (data) => {
    const { local } = await import("./library.js");
    const { targeted } = await import("./target.js");
    const id = await local("", "new");
    await local(id, "video", {
      media: new Blob([Uint8Array.fromBase64(data)], { type: "video/webm" }),
      events: [],
    });
    await local(id, "finish", { events: [] });
    await local(id, "save", [
      targeted(
        {
          startMs: 0,
          endMs: 0,
          request: "Synthetic pricing edit",
          kind: "static",
          quote: "",
          hint: "",
          reference: "",
        },
        [],
        "manual",
      ),
    ]);
    await chrome.storage.local.set({ keep: "fixture" });
  }, video.toString("base64"));
  const before = await signature();
  await ctx.close();
  fs.writeFileSync(extensionManifest, current);
  cli("connect", ["bad", "--apply"], false);
  const flags = ["--codex", "--claude-code"];
  cli("connect", [id, "--unknown", "--apply"], false);
  cli("connect", [id, "--codex", "--codex", "--apply"], false);
  assert.match(cli("connect", [id, ...flags]), /Claude Code/);
  assert.equal(fs.readFileSync(untouched[2], "utf8"), "unchanged");
  assert(!fs.existsSync(manifest));
  write({ name: "other" });
  cli("install", [id, "--apply"], false);
  cli("connect", [id, "--apply"], false);
  assert.equal(read().name, "other");
  fs.unlinkSync(manifest);
  assert.match(
    cli("connect", [id, "--claude-code", "--apply"], false),
    /Chrome registration succeeded/,
  );
  assert.equal(read().path, oi);
  assert.equal(fs.readFileSync(untouched[2], "utf8"), "unchanged");
  env.PATH = root;
  fs.writeFileSync(
    root + "/claude",
    '#!/bin/sh\nprintf "%s\\n" "$@" > "$HOME/claude-args"\n',
    { mode: 0o700 },
  );
  fs.writeFileSync(untouched[2], "[mcp_servers.oi]");
  assert.match(
    cli("install", [id, ...flags, "--apply"], false),
    /Check MCP setup for Codex/,
  );
  const expectedArgs = [
    "mcp",
    "add",
    "--transport",
    "stdio",
    "--scope",
    "user",
    "oi",
    "--",
    oi,
    "mcp",
    "--wait",
    "840",
  ];
  assert.deepEqual(
    fs
      .readFileSync(home + "/claude-args", "utf8")
      .trim()
      .split("\n"),
    expectedArgs,
  );
  assert.equal(fs.readFileSync(untouched[2], "utf8"), "[mcp_servers.oi]");
  fs.writeFileSync(untouched[2], "unchanged");
  // Repeating the install with an existing Claude Code entry succeeds. The
  // entry is reported in one line and never replaced.
  const simple = fs.readFileSync(root + "/claude", "utf8");
  fs.writeFileSync(
    root + "/claude",
    `#!/bin/sh
entry="$HOME/claude-entry"
if [ "$2" = add ]; then
  if [ -e "$entry" ]; then
    echo "MCP server oi already exists in user config" >&2
    exit 1
  fi
  printf "%s\\n" "$@" > "$entry"
elif [ "$*" = "mcp remove oi --scope user" ]; then
  /bin/rm "$entry"
else
  exit 2
fi
`,
    { mode: 0o700 },
  );
  const entry = home + "/claude-entry";
  fs.writeFileSync(entry, "existing");
  const repeated = apply("connect", id, "--claude-code");
  assert.match(repeated, /Claude Code already has Oi\./);
  assert.match(repeated, /Restart Claude Code to load the tools/);
  assert.doesNotMatch(repeated, /already exists|claude mcp remove|Check MCP/);
  assert.equal(fs.readFileSync(entry, "utf8"), "existing");
  execFileSync(root + "/claude", ["mcp", "remove", "oi", "--scope", "user"], {
    env,
  });
  assert.doesNotMatch(
    apply("connect", id, "--claude-code"),
    /already has|claude mcp remove/,
  );
  assert.deepEqual(
    fs.readFileSync(entry, "utf8").trim().split("\n"),
    expectedArgs,
  );
  fs.writeFileSync(root + "/claude", simple, { mode: 0o700 });
  apply("install", id, ...flags);
  // The entry for other clients is printed ready to paste and parses as JSON.
  const others = apply("install", id).split("\n");
  const snippet = others.indexOf(
    "Other MCP clients: add this to the client's MCP settings, then restart it.",
  );
  assert(snippet >= 0);
  assert.deepEqual(JSON.parse("{" + others[snippet + 1] + "}"), {
    oi: { command: oi, args: ["mcp"] },
  });
  assert.match(fs.readFileSync(untouched[2], "utf8"), /mcp_servers\.oi\]/);
  apply("unregister", "codex");
  env.PATH = "/nonexistent";
  apply("connect", id);
  assert.deepEqual(read().allowed_origins, ["chrome-extension://" + id + "/"]);
  assert.equal(read().path, oi);
  assert.match(cli("doctor"), /verified/);
  await launch();
  assert.equal(
    await page.evaluate(() => chrome.runtime.getManifest().version),
    JSON.parse(fs.readFileSync(extensionManifest, "utf8")).version,
  );
  assert.deepEqual(await signature(), before);
  const connectionStatus = () =>
    page.locator(
      '.option-group:has(h2:text-is("Connector")) > p #connector-state[role=status]',
    );
  await connectionStatus().waitFor({ state: "attached" });
  // The connection row says where it stands before Chrome may ask.
  assert.match(
    await connectionStatus().innerText(),
    /Not connected\. Allow the connector above first\./,
  );
  await check(/Choose Allow connector to continue/);
  console.log(
    "Upgrade preserved extension identity, media and edits. Permission gated.",
  );
  verifyFrames();
  // Exercise both denial handling and Chrome's real optional request. Headless
  // Chrome cannot click the browser-owned confirmation.
  await page.evaluate(() => {
    const ask = chrome.permissions.request.bind(chrome.permissions);
    chrome.permissions.request = async (options) => {
      chrome.permissions.request = ask;
      return false;
    };
  });
  await check(/Not allowed\. Recording and editing/, "Allow connector");
  await page.getByText(/Choose Allow connector to continue/).waitFor();
  await click("Allow connector");
  await wait(500);
  assert(
    (await page
      .getByRole("button", { name: "Allow connector" })
      .getAttribute("aria-busy")) === "true" ||
      (await page.evaluate(() =>
        chrome.permissions.contains({ permissions: ["nativeMessaging"] }),
      )) ||
      (await page.getByText(/Not allowed\. Recording and editing/).isVisible()),
  );
  await ctx.close();
  // Headless positive control only. Never write to the unpacked installation.
  const granted = JSON.parse(current);
  granted.permissions.push(...granted.optional_permissions);
  delete granted.optional_permissions;
  fs.writeFileSync(extensionManifest, JSON.stringify(granted));
  await launch();
  await check(/Installed/);
  await ctx.close();
  await launch();
  await check(/Installed/);
  assert.deepEqual(await signature(), before);
  const original = read();
  fs.writeFileSync(manifest, "{");
  cli("doctor", [], false);
  cli("disconnect", ["--apply"], false);
  assert.equal(fs.readFileSync(manifest, "utf8"), "{");
  await check(/unavailable/);
  write(original);
  cli("connect", ["b".repeat(32), "--apply"], false);
  assert.deepEqual(read(), original);
  write({ ...original, path: root + "/missing" });
  cli("doctor", [], false);
  await check(/unavailable/);
  apply("connect", id);
  // Coming back from Terminal checks again without a click or a reload.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await connectionStatus().filter({ hasText: "Installed" }).waitFor();
  await check(/Installed/);
  console.log("Restart and path repair passed");
  noHost();
  const swift = fs.readFileSync("mac/connector.swift", "utf8");
  const [line, release] = swift.match(/^let version = "(.+)"$/m);
  const rebuild = (version, protocol) => {
    fs.writeFileSync(
      "mac/connector.swift",
      swift
        .replace(line, 'let version = "' + version + '"')
        .replace("protocolVersion = 1", "protocolVersion = " + protocol),
    );
    execFileSync("bash", ["scripts/connector.sh"], { timeout: 60000 });
    apply("install");
    execFileSync("codesign", ["--verify", "--strict", oi]);
    assert.deepEqual(read(), original);
  };
  rebuild("1.1.1", 2);
  await check(/Incompatible/);
  rebuild("1.9.9", 1);
  await check(/Update the connector\. Version 1\.9\.9 is installed/);
  rebuild(release, 1);
  await check("Installed · version " + release);
  assert(cli("doctor").includes(release));
  await wait(200);
  noHost();
  console.log(
    "Incompatible protocol, binary upgrade and on-demand exit passed",
  );
  await ctx.close();
  fs.writeFileSync(extensionManifest, current);
  await launch();
  const retained = await page.evaluate(() =>
    chrome.permissions.contains({ permissions: ["nativeMessaging"] }),
  );
  console.log("Optional permission retained from test build:", retained);
  await check(retained ? /Installed/ : /Choose Allow connector to continue/);
  cli("disconnect");
  assert.deepEqual(read(), original);
  apply("disconnect");
  assert(!fs.existsSync(manifest));
  await check(retained ? /unavailable/ : /Choose Allow connector to continue/);
  if (retained) {
    await click("Revoke");
    await page.getByRole("button", { name: "Allow connector" }).waitFor();
    assert.match(
      await connectionStatus().innerText(),
      /Not connected\. Allow the connector above first\./,
    );
  }
  await check(/Choose Allow connector to continue/);
  assert.match(cli("status"), /Disconnected/);
  apply("uninstall");
  assert(!fs.existsSync(folder));
  await ctx.close();
  await launch();
  assert.deepEqual(await signature(), before);
  for (const file of untouched)
    assert.equal(fs.readFileSync(file, "utf8"), "unchanged");
  assert(!fs.existsSync(home + "/Library/LaunchAgents"));
  console.log("Disconnect, uninstall and preservation passed");
} finally {
  await ctx?.close();
}
