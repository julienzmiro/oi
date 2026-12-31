import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";

const mode = process.argv[2];
const base = process.cwd();
const temp = fs.mkdtempSync(
  path.join(
    process.platform === "darwin" ? "/private/tmp" : fs.realpathSync(tmpdir()),
    "oi-computer.",
  ),
);
const cwd = temp;
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  OI_COMPUTER_ROOT: cwd,
  TMPDIR: cwd,
  PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
};
let active;
async function run(command, ...args) {
  active = spawn(command, args, {
    cwd,
    env,
    stdio: "inherit",
    // The preview serves until it is stopped.
    timeout: mode === "preview" ? undefined : 180000,
  });
  const [code] = await once(active, "exit");
  active = undefined;
  assert.equal(code, 0, command + " failed");
}
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => {
    active?.kill();

    process.exitCode = 1;
  });

function inventory(target, folder) {
  const config = JSON.parse(
    fs.readFileSync(path.join(cwd, "tsconfig." + target + ".json"), "utf8"),
  );
  const expected = config.files.map(
    (file) => path.basename(file, ".ts") + ".js",
  );
  if (target === "extension")
    expected.push(
      "manifest.json",
      "LICENSE",
      "NOTICE",
      "review.html",
      "popup.html",
      "app.css",
      "tokens.css",
      "components.css",
      "elements.js",
      "icons/oi-128.png",
      ...["oi", "oi-recording"].flatMap((name) =>
        [16, 32, 48].map((size) => `icons/${name}-${size}.png`),
      ),
      "fonts/JetBrainsMono-OFL.txt",
      "fonts/Rubik-OFL.txt",
      "fonts/jetbrains-mono-latin.woff2",
      "fonts/rubik-latin.woff2",
    );
  const names = fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(folder, path.join(entry.parentPath, entry.name)),
    )
    .sort();
  assert.deepEqual(names, expected.sort(), target + " package contents");
  return names.map((name) => [
    name,
    createHash("sha256")
      .update(fs.readFileSync(path.join(folder, name)))
      .digest("hex"),
  ]);
}
function outputs() {
  return [inventory("extension", path.join(cwd, "dist"))];
}
async function verify() {
  for (const file of [
    "src",
    "experiments",
    "fixtures",
    "extension",
    "design",
    "package.json",
    "package-lock.json",
    "LICENSE",
    "NOTICE",
    ...fs
      .readdirSync(base)
      .filter((name) => /^tsconfig(\.\w+)?\.json$/.test(name)),
    "scripts",
  ])
    fs.cpSync(file, path.join(cwd, file), { recursive: true });
  fs.symlinkSync(
    path.join(base, "node_modules"),
    path.join(cwd, "node_modules"),
  );
  if (
    mode === "browser" ||
    mode === "speech" ||
    mode === "evidence" ||
    mode === "probe" ||
    mode === "standalone" ||
    mode === "screens" ||
    mode === "preview" ||
    ["connector", "live", "agents", "providers", "release"].includes(mode)
  ) {
    assert.equal(fs.realpathSync(cwd), temp);
    assert.equal(fs.statSync(temp).mode & 0o077, 0);
    env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(
      env.HOME,
      process.platform === "darwin"
        ? "Library/Caches/ms-playwright"
        : ".cache/ms-playwright",
    );
    env.HOME = cwd;
    if (mode === "speech") {
      for (const model of ["whisper-base.en", "all-MiniLM-L6-v2"]) {
        const sub = path.join(".local", "models", "Xenova", model);
        const lines = fs
          .readFileSync("scripts/" + model + ".sha256", "utf8")
          .trim()
          .split("\n");
        for (const line of lines) {
          const file = line.split(/\s+/)[1];
          assert(/^(onnx\/)?[a-z_]+\.(json|onnx)$/.test(file));
          fs.cpSync(path.join(sub, file), path.join(cwd, sub, file));
        }
      }
      await run("bash", "scripts/build.sh", "--tools");
      await run(process.execPath, "scripts/speech.mjs");
      await run(process.execPath, "build/tests/workflow-check.js");
      await run(process.execPath, "build/tests/pricing-test.js");
      return;
    }
    await run("bash", "scripts/build.sh", "--tools");
    outputs();
    // The one output kept from a disposable run: pictures for the reviewer.
    if (mode === "screens") {
      assert(process.argv[3], "Usage: verify.mjs screens <folder>");
      env.OI_COMPUTER_SCREENS = path.resolve(base, process.argv[3]);
    }
    // The preview watches the checkout and builds its changes here.
    if (mode === "preview") {
      env.OI_COMPUTER_SOURCE = base;
      env.OI_COMPUTER_PREVIEW_PORT = process.argv[3] ?? "";
    }
    if (mode === "browser")
      return run(process.execPath, "build/tests/browser.js");
    if (
      ["connector", "live", "agents", "providers", "release"].includes(mode)
    ) {
      assert.equal(process.platform, "darwin");
      assert.equal(process.arch, "arm64");
      fs.cpSync("mac", path.join(cwd, "mac"), { recursive: true });
      env.SWIFT_MODULE_CACHE_PATH = path.join(cwd, "swift-cache");
      if (mode === "connector") {
        fs.copyFileSync(
          "scripts/credential-identity.swift",
          path.join(cwd, "main.swift"),
        );
        await run(
          "swiftc",
          "-module-cache-path",
          env.SWIFT_MODULE_CACHE_PATH,
          "main.swift",
          "mac/credentials.swift",
          "-o",
          "identity",
        );
        await run(path.join(cwd, "identity"));
      }
      if (mode === "providers") {
        fs.copyFileSync(
          "scripts/fake-providers.swift",
          path.join(cwd, "mac/credentials.swift"),
        );
        fs.writeFileSync(path.join(cwd, "mac/transport.swift"), "");
      }
      await run("bash", "scripts/connector.sh");
    }
    if (mode === "release")
      await run(
        process.execPath,
        "scripts/live.mjs",
        "release",
        process.argv[3] ?? "clean",
      );
    else if (["agents", "providers"].includes(mode))
      await run(process.execPath, "scripts/live.mjs", mode);
    else await run(process.execPath, "scripts/" + mode + ".mjs");
    return;
  }
  if (mode === "bridge") {
    assert.equal(process.platform, "darwin");
    assert.equal(fs.realpathSync(cwd), temp);
    assert.equal(fs.statSync(temp).mode & 0o077, 0);
    env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(
      env.HOME,
      "Library/Caches/ms-playwright",
    );
    env.HOME = cwd;
    await run(process.execPath, "scripts/bridge.mjs");
    return;
  }
  if (mode === "unit" || mode === "offline") {
    await run("bash", "scripts/build.sh", "--tools");
    const first = outputs();
    if (mode === "offline") {
      for (const dir of ["dist", "build"])
        fs.rmSync(path.join(cwd, dir), { recursive: true, force: true });
      await run("bash", "scripts/build.sh", "--tools");
      assert.deepEqual(outputs(), first, "clean builds differ");
    }
    await run(process.execPath, "--test", "build/tests/test.js");
    return;
  }
  throw Error("Unknown verification mode");
}
try {
  await verify();
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
  assert(!fs.existsSync(temp));
}
