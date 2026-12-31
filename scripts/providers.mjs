import assert from "node:assert/strict";
import fs from "node:fs";
import { OpenAITemplate, AnthropicTemplate } from "../src/models.ts";

export async function providers({ p, home, audio, click, until }) {
  const log = home + "/calls";
  const calls = () =>
    fs.existsSync(log)
      ? fs
          .readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((s) => JSON.parse(s))
      : [];
  let leaked = false,
    delivery = false;
  await p.exposeFunction("observeDelivery", () => {
    delivery = true;
  });
  await p.addInitScript(() => {
    if (!chrome.runtime?.sendMessage) return;
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (...args) => {
      if (args[0]?.op === "deliver") window.observeDelivery();
      return send(...args);
    };
  });
  p.on("console", (msg) => {
    if (msg.text().includes("fixture-secret")) leaked = true;
  });
  const check = async () => {
    const safe = await p.evaluate(async () => {
      const { local } = await import("./library.js");
      const rows = await local("", "list");
      const state = [
        document.body.innerText,
        await chrome.storage.local.get(),
        await local(rows[0].id, "get"),
        localStorage,
        sessionStorage,
      ];
      return (
        rows.length === 1 && !JSON.stringify(state).includes("fixture-secret")
      );
    });
    assert(safe && !leaked && !delivery);
  };
  const status = p.locator("#status");
  const requests = p.getByRole("textbox", { name: "Request", exact: true });
  const edit = "Keep this private wording";
  await requests.first().fill(edit);
  await click(p, "All reviews");
  await p.getByRole("tab", { name: "Options" }).click();
  const selects = p.locator("select");
  assert.deepEqual(
    await selects.evaluateAll((nodes) => nodes.map((n) => n.value)),
    ["Local", "Local"],
  );
  // With connector access the keys section keeps its explanation and drops
  // the pointer to connector setup.
  await p.getByText(/Keys are kept in your Mac Keychain/).waitFor();
  await p
    .getByText("To add a key, set up the connector above.")
    .waitFor({ state: "hidden" });
  const group = (name) => p.locator("fieldset").filter({ hasText: name });
  const choice = (field, name) => p.locator(`#${field} option[value=${name}]`);
  const needed = p.locator("#provider-keys-needed");
  const privacy = p
    .locator(".option-group")
    .filter({ hasText: "Pick the AI models" })
    .getByRole("status", { includeHidden: true })
    .first();
  const operate = async (name, action, expected) => {
    const target = group(name);
    const button = target.getByRole("button", { name: action, exact: true });
    await button.click();
    await until(() => target.isEnabled());
    await target.locator("legend").filter({ hasText: expected }).waitFor();
    await check();
  };
  for (const name of ["OpenAI", "Anthropic"]) {
    await group(name).locator("legend").filter({ hasText: "No key" }).waitFor();
    // No key yet: the provider is listed but cannot be chosen.
    assert(await choice("extraction", name).isDisabled());
    assert.match(
      await choice("extraction", name).textContent(),
      /\(add a key below\)$/,
    );
    assert.deepEqual(await group(name).getByRole("button").allTextContents(), [
      "Add key",
    ]);
    await operate(name, "Add key", "Key saved");
    assert(await choice("extraction", name).isEnabled());
    assert.doesNotMatch(await choice("extraction", name).textContent(), /\(/);
    await operate(name, "Replace key", "Key saved");
    assert.equal(fs.readFileSync(home + "/" + name)[0], 2);
    assert.equal(calls().length, name === "OpenAI" ? 0 : 1);
    await operate(name, "Test connection", "Connection verified");
    assert.deepEqual(calls().at(-1), {
      url: "https://api." + name.toLowerCase() + ".com/v1/models",
      method: "GET",
      body: "",
      type: "",
    });
  }
  const rejected = await p.evaluate(async () => {
    const job = {
      op: "provider",
      version: 1,
      action: "transcribe",
      provider: "OpenAI",
      audio: "AQ==",
      consent: true,
    };
    for (const change of [
      { consent: false },
      { consent: 1 },
      { version: true },
      { extra: "forbidden" },
      { provider: "Anthropic" },
      { action: "read" },
    ]) {
      const reply = await chrome.runtime.sendNativeMessage(
        "app.oi_computer.connector",
        { ...job, ...change },
      );
      if (JSON.stringify(reply) !== JSON.stringify({ error: "failed" }))
        return false;
    }
    return true;
  });
  assert(rejected);
  assert.equal(calls().length, 2);
  assert(await privacy.isHidden());
  await selects.nth(1).selectOption("Anthropic");
  await privacy
    .filter({
      hasText:
        "Your review transcript and screenshots will be sent to Anthropic.",
    })
    .waitFor();
  await selects.nth(0).selectOption("OpenAI");
  await privacy
    .filter({ hasText: "Your audio will be sent to OpenAI." })
    .waitFor();
  assert.match(await privacy.innerText(), /Anthropic/);
  await selects.nth(1).selectOption("OpenAI");
  await privacy
    .filter({
      hasText:
        "Your audio, review transcript and screenshots will be sent to OpenAI.",
    })
    .waitFor();
  await selects.nth(1).selectOption("Local");
  await privacy
    .filter({ hasText: /^Your audio will be sent to OpenAI\.$/ })
    .waitFor();
  // Removing the key of the selected provider keeps the choice and says why
  // processing with it will fail.
  assert(await needed.isHidden());
  await operate("OpenAI", "Remove key", "No key");
  await needed
    .filter({ hasText: "OpenAI is selected but has no API key." })
    .waitFor();
  assert(await choice("speech", "OpenAI").isDisabled());
  assert.equal(await selects.nth(0).inputValue(), "OpenAI");
  const open = async (s, e) => {
    // A provider whose key is missing or blocked stays selected but cannot
    // be picked again.
    for (const [i, value] of [s, e].entries())
      if ((await selects.nth(i).inputValue()) !== value)
        await selects.nth(i).selectOption(value);
    await p.waitForFunction(
      async ([s, e]) => {
        const prefs = await chrome.storage.local.get();
        return prefs.speech === s && prefs.extraction === e;
      },
      [s, e],
    );
    await p.reload();
    await p.getByRole("tab", { name: "Reviews" }).click();
    await p.locator("section.review button.name").first().click();
    await p.locator("#replay").waitFor();
  };
  await open("OpenAI", "Local");
  const process = async (local = false) => {
    await p.getByLabel("More actions").click();
    await click(
      p,
      local ? "Retry on-device processing" : "Process with selected providers",
    );
  };
  await requests.first().fill(edit);
  assert.equal(calls().length, 2);
  await process();
  await status.filter({ hasText: "key missing" }).waitFor();
  assert.equal(calls().length, 2);
  await click(p, "All reviews");
  await p.getByRole("tab", { name: "Options" }).click();
  await operate("OpenAI", "Add key", "Key saved");
  // A key this connector build may not read: Options says so and offers the
  // prompt, processing fails without one and nothing reaches the provider.
  fs.writeFileSync(home + "/locked", "");
  await needed.waitFor({ state: "hidden" });
  await operate("OpenAI", "Replace key", "Mac access not allowed");
  await needed
    .filter({ hasText: "OpenAI is selected but its key needs Mac access." })
    .waitFor();
  assert.match(
    await choice("speech", "OpenAI").textContent(),
    /\(allow Mac access below\)$/,
  );
  assert.deepEqual(
    await group("OpenAI").getByRole("button").allTextContents(),
    ["Allow key access", "Replace key", "Remove key"],
  );
  await open("OpenAI", "Anthropic");
  await requests.first().fill(edit);
  await process();
  await status.filter({ hasText: "key needs Mac access" }).waitFor();
  assert.equal(calls().length, 2);
  await click(p, "All reviews");
  await p.getByRole("tab", { name: "Options" }).click();
  await group("OpenAI")
    .locator("legend")
    .filter({ hasText: "Mac access not allowed" })
    .waitFor();
  await operate("OpenAI", "Allow key access", "✓ Allowed");
  assert(!fs.existsSync(home + "/locked"));
  assert.deepEqual(
    await group("OpenAI").getByRole("button").allTextContents(),
    ["Replace key", "Test connection", "Remove key"],
  );
  await open("OpenAI", "Anthropic");
  await requests.first().fill(edit);
  for (const fault of ["fail", "echo", "extractFail", "slow"]) {
    fs.writeFileSync(home + "/" + fault, "");
    const count = calls().length;
    await process();
    await until(
      () => calls().length === count + (fault === "extractFail" ? 2 : 1),
    );
    if (fault === "slow") await click(p, "Cancel");
    // The message itself: a confirmation is a toast outside the bar's box.
    await status
      .locator("> div")
      .filter({
        hasText:
          fault === "slow"
            ? "Processing cancelled"
            : "operation cancelled or failed",
      })
      .waitFor();
    await until(() => requests.first().isEnabled());
    fs.unlinkSync(home + "/" + fault);
    assert.equal(await requests.first().inputValue(), edit);
    await check();
  }
  console.log(
    "Credential lifecycle, denied consent, missing key, blocked key, provider failure, echo rejection and cancellation passed",
  );
  for (const s of ["OpenAI", "Local"])
    for (const e of ["Anthropic", "OpenAI", "Local"]) {
      if (s !== "OpenAI" || e !== "Anthropic") {
        await click(p, "All reviews");
        await p.getByRole("tab", { name: "Options" }).click();
        await open(s, e);
      }
      const count = calls().length;
      const old = await p.locator("#replay").elementHandle();
      await process(s === "Local" && e === "Local");
      await old
        .waitForElementState("hidden", { timeout: 12000 })
        .catch(async () => {
          throw Error(
            "No refresh: " +
              (await status.innerText()).replace(
                /fixture-secret.*/g,
                "redacted",
              ),
          );
        });
      await p.locator("#replay").waitFor();
      // The requests are built after the replay. The delete action is last.
      await p
        .locator("header .menu button.danger")
        .waitFor({ state: "attached" });
      const sent = calls().slice(count);
      assert.equal(sent.length, Number(s !== "Local") + Number(e !== "Local"));
      if (s === "OpenAI") {
        const c = sent.shift();
        assert.equal(c.url, "https://api.openai.com/v1/audio/transcriptions");
        assert.equal(c.method, "POST");
        const form = await new Response(Buffer.from(c.body, "base64"), {
          headers: { "Content-Type": c.type },
        }).formData();
        assert.deepEqual(
          [...form.keys()],
          ["model", "response_format", "file"],
        );
        assert.equal(form.get("model"), "whisper-1");
        assert.equal(form.get("response_format"), "verbose_json");
        assert(audio.equals(Buffer.from(await form.get("file").arrayBuffer())));
      }
      if (e !== "Local") {
        const c = sent.shift(),
          oa = e === "OpenAI";
        assert.equal(
          c.url,
          oa
            ? "https://api.openai.com/v1/chat/completions"
            : "https://api.anthropic.com/v1/messages",
        );
        assert.equal(c.method, "POST");
        assert.equal(c.type, "application/json");
        const body = JSON.parse(Buffer.from(c.body, "base64"));
        const user = body.messages.pop();
        assert.deepEqual(body, oa ? OpenAITemplate : AnthropicTemplate);
        assert.deepEqual(Object.keys(user).sort(), ["content", "role"]);
        assert.equal(user.role, "user");
        assert.equal(user.content.length, 2);
        const [text, image] = user.content;
        assert.deepEqual(Object.keys(text).sort(), ["text", "type"]);
        assert.equal(text.type, "text");
        assert.deepEqual(JSON.parse(text.text), [
          { startMs: 800, endMs: 1400, text: "Make Pro smaller." },
        ]);
        const data = oa ? image.image_url.url.split(",")[1] : image.source.data;
        assert(data.startsWith("/9j/"));
        assert.deepEqual(
          image,
          oa
            ? {
                type: "image_url",
                image_url: { url: "data:image/jpeg;base64," + data },
              }
            : {
                type: "image",
                source: { type: "base64", media_type: "image/jpeg", data },
              },
        );
      }
      assert(
        (
          await requests.evaluateAll((nodes) => nodes.map((n) => n.value))
        ).includes(edit),
      );
      await check();
      console.log(s, e, "exact inputs and edits passed");
    }
  assert(
    !fs.existsSync(
      home + "/Library/Application Support/oi-computer-connector/.cli",
    ),
  );
}
