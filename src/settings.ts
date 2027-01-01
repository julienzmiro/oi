import { confirmed, problem, sentence, el, button, icon } from "./ui.js";
import { processing } from "./client.js";
import { connectorCommands, localBuild } from "./agents.js";
import { models, cloud, capabilities } from "./models.js";
export const bundled = await fetch(
  chrome.runtime.getURL("models/Xenova/whisper-base.en/config.json"),
)
  .then((r) => r.ok)
  .catch(() => false);
export async function providers() {
  const prefs = await chrome.storage.local.get([
    "speech",
    "extraction",
    "speechConsent",
    "extractionConsent",
  ]);
  return {
    speech:
      prefs.speech === "OpenAI"
        ? prefs.speechConsent === prefs.speech
          ? prefs.speech
          : null
        : "Local",
    extraction:
      prefs.extraction === "OpenAI" || prefs.extraction === "Anthropic"
        ? prefs.extractionConsent === prefs.extraction
          ? prefs.extraction
          : null
        : "Local",
  } as const;
}
const { speech, extraction } = await providers();
function optionSection(parent: HTMLElement, title: string) {
  const section = el("div", "", parent);
  section.className = "option-group";
  el("h2", title, section);
  return section;
}

type Cloud = (typeof cloud)[number];
// Why a cloud provider cannot be chosen yet, shown beside its model.
const keyHints = {
  ready: "",
  checking: "checking key…",
  connector: "needs the connector",
  missing: "add a key below",
  locked: "allow Mac access below",
  unknown: "API key missing",
};
type KeyState = keyof typeof keyHints;
function providerSettings(parent: HTMLElement) {
  const advanced = optionSection(parent, "Processing");
  el(
    "p",
    "Pick the AI models that transcribe your audio and draft requests from it. A cloud provider can be chosen once its API key is saved under Provider API keys.",
    advanced,
  );
  const paused = el(
    "p",
    "Automatic processing is paused. Reselect each previous cloud provider or choose Local.",
    advanced,
  );
  paused.className = "oi-notice note";
  const privacy = el("p", "", advanced);
  privacy.className = "oi-notice note";
  privacy.setAttribute("role", "status");
  // A provider chosen earlier whose key has since gone stays selected, so
  // say why processing with it will fail instead of switching silently.
  const unusable = el("p", "", advanced);
  unusable.id = "provider-keys-needed";
  unusable.className = "oi-notice danger";
  unusable.setAttribute("role", "status");
  const keyStates: Record<Cloud, KeyState> = {
    OpenAI: "checking",
    Anthropic: "checking",
  };
  const choices: {
    select: HTMLSelectElement;
    name: Cloud;
    option: HTMLOptionElement;
    label: string;
  }[] = [];
  function updateKeys() {
    for (const { name, option, label } of choices) {
      const hint = keyHints[keyStates[name]];
      option.disabled = !!hint;
      option.textContent = hint ? `${label} (${hint})` : label;
    }
    const problems = cloud
      .filter((name) =>
        choices.some((c) => c.name === name && c.select.value === name),
      )
      .map((name) =>
        keyStates[name] === "missing"
          ? `${name} is selected but has no API key.`
          : keyStates[name] === "locked"
            ? `${name} is selected but its key needs Mac access.`
            : keyStates[name] === "connector"
              ? `${name} is selected but its key is out of reach without the connector.`
              : "",
      )
      .filter(Boolean);
    unusable.hidden = !problems.length;
    unusable.textContent = problems.length
      ? problems.join(" ") +
        " Processing with it fails until you fix this under Provider API keys or choose Local."
      : "";
  }
  function updateNotice(selected: Awaited<ReturnType<typeof providers>>) {
    paused.hidden = !!selected.speech && !!selected.extraction;
    const audio = selected.speech === "OpenAI";
    const provider = selected.extraction;
    const review = provider && provider !== "Local";
    privacy.hidden = !audio && !review;
    privacy.textContent =
      audio && provider === "OpenAI"
        ? "Your audio, review transcript and screenshots will be sent to OpenAI."
        : [
            audio && "Your audio will be sent to OpenAI.",
            review &&
              `Your review transcript and screenshots will be sent to ${provider}.`,
          ]
            .filter(Boolean)
            .join(" ");
  }
  for (const [field, current, options] of [
    ["speech", speech, capabilities.speech],
    ["extraction", extraction, capabilities.extraction],
  ] as const) {
    const label = el(
      "label",
      field === "speech" ? "Transcription" : "Requests",
      advanced,
    );
    label.className = "oi-label";
    label.htmlFor = field;
    const select = el("select", "", advanced);
    select.className = "oi-input";
    select.id = field;
    if (!current) {
      const prompt = el("option", "Choose a provider", select);
      prompt.disabled = prompt.selected = true;
    }
    for (const name of options) {
      const label =
        name +
        " · " +
        (field === "speech" && name !== "Anthropic"
          ? models[name].speech
          : models[name].extraction);
      const option = el("option", label, select);
      option.value = name;
      option.selected = current === name;
      if (name !== "Local") choices.push({ select, name, option, label });
    }
    select.onchange = async () => {
      await chrome.storage.local.set({
        [field]: select.value,
        [field + "Consent"]: select.value,
      });
      updateNotice(await providers());
      updateKeys();
      confirmed("Saved");
    };
  }
  advanced.append(privacy, unusable);
  updateNotice({ speech, extraction });
  updateKeys();
  const keys = optionSection(parent, "Provider API keys");
  el(
    "p",
    `Optional. A key lets you choose ${cloud.join(" or ")} models under Processing instead of Local. Keys are kept in your Mac Keychain by the connector.`,
    keys,
  );
  // Keys live in the Mac Keychain behind the connector, so without the
  // browser permission there is nothing to manage here yet.
  const empty = el("p", "To add a key, set up the connector above.", keys);
  empty.hidden = true;
  const checks = cloud.map((name) => {
    const group = el("fieldset", "", keys);
    const label = el("legend", name, group);
    const state = el("span", "", label);
    state.setAttribute("role", "status");
    // A key saved by another build of the connector stays in Keychain, but
    // macOS asks before this build may read it. Ask here, where the reason
    // is visible, instead of in the middle of processing.
    const locked = el(
      "p",
      `The connector on this Mac changed since this key was saved, so macOS needs your approval before it can read the key again. Allow key access opens a Mac prompt for your login password. Choose Always Allow there, or ${name} processing keeps failing.`,
      group,
    );
    const small = "oi-button sm";
    const allow = button("Allow key access", () => run("allow"), group, small);
    const save = button("Add key", () => run("save"), group, small);
    const test = button("Test connection", () => run("test"), group, small);
    const remove = button(
      "Remove key",
      () => run("remove"),
      group,
      "link oi-link danger",
    );
    const retry = button("Retry", () => run("status"), group, small);
    // What went wrong with this key, beside its buttons.
    const trouble = el("p", "", group);
    trouble.className = "trouble oi-error";
    trouble.setAttribute("role", "alert");
    let version = 0;
    function show(configured?: boolean, access = true) {
      save.hidden = configured === undefined;
      save.textContent = configured ? "Replace key" : "Add key";
      remove.hidden = !configured;
      test.hidden = !configured || !access;
      locked.hidden = allow.hidden = !configured || access;
      retry.hidden = true;
    }
    show();
    async function run(
      action: "status" | "save" | "test" | "remove" | "allow",
    ): Promise<void> {
      const current = ++version;
      group.disabled = true;
      if (action !== "status") trouble.textContent = "";
      state.textContent =
        action === "test"
          ? " · Testing…"
          : action === "allow"
            ? " · Waiting for the Mac prompt…"
            : " · Checking…";
      try {
        let result = await processing.settings(name, action);
        // Only a new connector process shows whether the approval lasts.
        if (action === "allow")
          result = await processing.settings(name, "status");
        if (current !== version) return;
        const { configured, access } = result;
        show(configured, access);
        keyStates[name] = !configured ? "missing" : access ? "ready" : "locked";
        updateKeys();
        state.textContent = !configured
          ? " · No key"
          : !access
            ? " · Mac access not allowed"
            : action === "test"
              ? " · ✓ Connection verified"
              : action === "allow"
                ? " · ✓ Allowed"
                : " · Key saved";
        if (action === "allow" && configured && !access)
          trouble.textContent = `Access to the ${name} key is still not allowed. Choose Allow key access again, then Always Allow in the Mac prompt.`;
      } catch (error) {
        if (current !== version) return;
        if (action !== "status") {
          trouble.textContent = sentence(error);
          return run("status");
        }
        show();
        state.textContent = " · Status unavailable";
        retry.hidden = false;
        keyStates[name] = "unknown";
        updateKeys();
      } finally {
        if (current === version) group.disabled = false;
      }
    }
    return (granted: boolean) => {
      if (!granted) {
        version++;
        show();
        group.disabled = false;
        state.textContent = "";
        keyStates[name] = "connector";
        updateKeys();
      } else if (!group.disabled) void run("status");
      group.hidden = !granted;
    };
  });
  return (granted: boolean) => {
    empty.hidden = granted;
    checks.forEach((check) => check(granted));
  };
}
async function microphoneSetting(parent: HTMLElement) {
  // Start review without a microphone grant lands here with the tab to
  // record. Granting access starts that review.
  const pending = /^#setup-(\d+)$/.exec(location.hash)?.[1];
  let started = false;
  function resume() {
    if (!pending || started) return;
    started = true;
    history.replaceState(null, "", "review.html#" + pending);
    location.reload();
  }
  if (pending)
    el(
      "p",
      "Allow microphone access to start your review. Recording begins on your page as soon as you allow it.",
      parent,
    ).className = "oi-notice note";
  const row = el("p", "", parent);
  row.className = "row";
  el("strong", "Microphone", row);
  const status = el("span", " · Checking…", row);
  status.setAttribute("role", "status");
  const permission = await navigator.permissions
    .query({ name: "microphone" as PermissionName })
    .catch(() => null);
  const allow = el("span", "", row);
  const revoke = button(
    "Revoke in Chrome",
    () => chrome.tabs.create({ url: "chrome://settings/content/microphone" }),
    row,
    "link oi-link",
  );
  function update() {
    const granted = permission?.state === "granted";
    status.textContent = granted
      ? " · Allowed"
      : permission?.state === "denied"
        ? " · Not allowed. Chrome is set to refuse the microphone. Change it in Chrome settings."
        : permission
          ? " · Not allowed"
          : " · Status unavailable";
    allow.hidden = granted;
    revoke.hidden = !granted;
    if (granted)
      void chrome.storage.local.set({ microphone: true }).then(resume);
  }
  button(
    "Allow microphone",
    async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      await chrome.storage.local.set({ microphone: true });
      status.textContent = " · Allowed";
      allow.hidden = true;
      revoke.hidden = false;
      resume();
    },
    allow,
    "oi-button primary",
  );
  if (permission)
    permission.onchange = () => {
      if (permission.state !== "granted")
        void chrome.storage.local.remove("microphone");
      update();
    };
  update();
}

export function setup(parent: HTMLElement) {
  const recording = optionSection(parent, "Recording");
  void microphoneSetting(recording);

  if (!bundled)
    el(
      "p",
      "Speech model not bundled. You can still add requests yourself.",
      recording,
    );

  const panel = optionSection(parent, "Connector");
  const heading = panel.querySelector("h2")!;
  heading.className = "connector-title";
  el("span", "Apple Silicon Mac", panel).className = "oi-tag";
  el(
    "p",
    "Recommended. The connector shares the screenshots you select with your coding agents and sends a review to an agent that is waiting for it. It also holds keys for cloud processing. Without it, recording and editing still work and Copy for AI copies your requests as text.",
    panel,
  );
  panel.classList.add("steps");

  const local = localBuild();
  const { get, oi } = connectorCommands(local);
  function commandField(parent: HTMLElement, name: string) {
    // A command sits on ink with its copy button.
    const field = el("div", "", parent);
    field.className = "oi-code oi-inverse";
    const code = el("code", "", field);
    const copy = button(
      "",
      async () => {
        await navigator.clipboard.writeText(code.textContent ?? "");
        confirmed(
          local
            ? "Command copied. Paste it in Terminal in your Oi checkout."
            : "Command copied. Paste it in Terminal.",
        );
      },
      field,
      "oi-button quiet icon sm",
    );
    copy.title = name;
    copy.setAttribute("aria-label", name);
    icon("copy", copy);
    return code;
  }

  const build = el("p", "", panel);
  build.className = "step";
  el("strong", local ? "Build the connector" : "Download the connector", build);
  el(
    "p",
    local
      ? "This is a local build of Oi. Run these commands in your Oi checkout. Building needs an Apple Silicon Mac with Apple's command line tools."
      : "On an Apple Silicon Mac with Homebrew, run this command in Terminal.",
    panel,
  );
  commandField(
    panel,
    local ? "Copy build command" : "Copy download command",
  ).textContent = get;
  if (local) {
    const released = el("p", "To use the released connector, run ", panel);
    released.className = "muted";
    el("code", connectorCommands(false).get, released);
    released.append(" instead and start the next command with ");
    el("code", "oi", released);
    released.append(". It does not include changes from your checkout.");
  }

  const install = el("p", "", panel);
  install.className = "step";
  el("strong", "Install the connector", install);
  const instructions = el("div", "", panel);
  instructions.id = "connector-setup";
  el(
    "p",
    "Run this command to connect it to Chrome and choose your agents.",
    instructions,
  );
  commandField(instructions, "Copy command").textContent =
    oi + " install " + chrome.runtime.id + " --apply";
  const title = el("p", "", panel);
  title.className = "step";
  el("strong", "Browser access to connector", title);
  const row = el("p", "", panel);
  row.className = "row";
  const status = el("span", "Checking…", row);
  status.setAttribute("role", "status");
  const access: chrome.permissions.Permissions = {
    permissions: ["nativeMessaging"],
  };
  const allow = button(
    "Allow connector",
    async () => {
      if (!(await chrome.permissions.request(access))) {
        status.textContent =
          "Not allowed. Recording and editing work without the connector.";
      }
    },
    row,
  );
  const revoke = button(
    "Revoke",
    () => chrome.permissions.remove(access),
    row,
    "link oi-link",
  );
  allow.hidden = revoke.hidden = true;

  const connection = el("p", "", panel);
  connection.className = "status-footer row";
  el("strong", "Connection", connection);
  const state = el("span", "", connection);
  state.id = "connector-state";
  state.setAttribute("role", "status");
  let generation = 0;
  // False until the connector was asked since the permission last changed.
  let checked = false;
  let requests = 0;
  // The check being waited for, or 0. A newer one replaces it.
  let pending = 0;
  // The last answer since the permission changed.
  let answer = "";
  async function check(quiet = false) {
    const current = (pending = ++requests);
    checked = true;
    if (!quiet) state.textContent = " · Checking…";
    const result: unknown = await chrome.runtime
      .sendMessage("connector-status")
      .catch(() => null);
    if (pending !== current) return;
    pending = 0;
    const next =
      typeof result === "string"
        ? result
        : "Reload the extension and check again.";
    // Leave an unchanged status alone, so it is not announced again.
    if (state.textContent !== " · " + next) state.textContent = " · " + next;
    // The keys are read through the connector, so a new answer changes them.
    if (answer && answer !== next) refreshKeys(allow.hidden);
    answer = next;
  }
  function showPermission(granted: boolean) {
    generation++;
    if (!parent.hidden || !granted) refreshKeys(granted);
    status.textContent = granted ? "Allowed" : "Not allowed";
    allow.hidden = granted;
    revoke.hidden = !granted;
    checked = false;
    pending = 0;
    answer = "";
    // Always a state, also before Chrome may reach the connector.
    state.textContent = granted
      ? " · Not checked yet"
      : " · Not connected. Allow the connector above first.";
    // Once allowed, verify the connector without another click. The check
    // starts it briefly and shares nothing.
    if (granted && !parent.hidden) void check();
  }
  chrome.permissions.onAdded.addListener(({ permissions }) => {
    if (permissions?.includes("nativeMessaging")) showPermission(true);
  });
  chrome.permissions.onRemoved.addListener(({ permissions }) => {
    if (permissions?.includes("nativeMessaging")) showPermission(false);
  });
  void chrome.permissions.contains(access).then(showPermission).catch(problem);
  // The connector is installed in Terminal, so look again on the way back.
  window.addEventListener("focus", () => {
    if (generation && allow.hidden && !parent.hidden && !pending)
      void check(true);
  });
  button("Check connector", () => check(), connection, "link oi-link");
  // The status closes the section, after the steps.
  panel.append(connection);
  const refreshKeys = providerSettings(parent);
  return () => {
    if (!generation) return;
    refreshKeys(allow.hidden);
    if (allow.hidden && !checked) void check();
  };
}
