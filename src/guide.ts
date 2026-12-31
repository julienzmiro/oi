// The getting-started tab, selected once on install. It reads state and
// asks for the microphone. It never records or sends, and connector setup
// stays in Options. The last step is done once the library holds a review.
export function guide(
  panel: HTMLElement,
  openOptions: (title: string) => void,
  recorded: () => Promise<boolean>,
) {
  panel.className = "guide";
  panel.append(
    document
      .querySelector<HTMLTemplateElement>("#guide")!
      .content.cloneNode(true),
  );
  const find = <T extends HTMLElement>(id: string) =>
    panel.querySelector<T>("#" + id)!;
  function tag(id: string, text: string, done: boolean) {
    const node = find(id);
    node.textContent = text;
    node.classList.toggle("done", done);
    node.classList.toggle("green", done);
    node.hidden = false;
  }

  // Nothing is said until there is a review: the step is the invitation.
  void recorded().then(
    (yes) => yes && tag("recorded", "Recorded ✓", true),
    () => {},
  );

  async function pinned() {
    const { isOnToolbar } = await chrome.action.getUserSettings();
    tag("pinned", isOnToolbar ? "Pinned ✓" : "Not pinned yet", isOnToolbar);
  }
  void pinned();
  // Chrome reports no pin change to older versions, so check while shown.
  setInterval(() => document.hidden || panel.hidden || void pinned(), 1000);

  // One green button: the step that comes next. The connector's turns green
  // once the microphone is allowed and white again once the step is done.
  let heard = false;
  let connected = false;
  const next = () =>
    find("connector").classList.toggle("primary", heard && !connected);

  // Options reads the same stored flag to decide whether Start review needs
  // the microphone step first.
  function microphone() {
    const allow = find<HTMLButtonElement>("allow");
    function update(state?: PermissionState) {
      const granted = state === "granted";
      tag(
        "microphone",
        granted
          ? "Allowed ✓"
          : state === "denied"
            ? "Not allowed · Change it in Chrome settings"
            : "Not allowed yet",
        granted,
      );
      allow.hidden = granted;
      heard = granted;
      next();
      if (granted) void chrome.storage.local.set({ microphone: true });
    }
    allow.onclick = async () => {
      allow.disabled = true;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
        });
        stream.getTracks().forEach((track) => track.stop());
        update("granted");
      } catch {
        update("denied");
      } finally {
        allow.disabled = false;
      }
    };
    void navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((permission) => {
        permission.onchange = () => update(permission.state);
        update(permission.state);
      })
      .catch(() => update());
  }
  microphone();

  async function shortcut() {
    const commands = await chrome.commands.getAll();
    const keys = commands.find(
      (command) => command.name === "_execute_action",
    )?.shortcut;
    const text = find("shortcut");
    if (!keys) {
      text.textContent = "No keyboard shortcut is set. Choose one under ";
      return;
    }
    text.textContent = "";
    const key = document.createElement("kbd");
    key.className = "oi-kbd";
    key.textContent = keys;
    text.append(key, " opens the Oi menu and stops a recording. ");
  }
  void shortcut();
  find("shortcuts").onclick = () =>
    chrome.tabs.create({ url: "chrome://extensions/shortcuts" });

  find("connector").onclick = () => openOptions("Connector");
  // Chrome's permission is the last setup step in Options. Reading it starts
  // nothing. Options shows whether the connector itself answers.
  function access(granted: boolean) {
    connected = granted;
    next();
    tag(
      "access",
      granted ? "Allowed ✓" : "Recommended · Apple Silicon Mac",
      granted,
    );
  }
  const changed =
    (granted: boolean) => (permissions: { permissions?: string[] }) =>
      permissions.permissions?.includes("nativeMessaging") && access(granted);
  chrome.permissions.onAdded.addListener(changed(true));
  chrome.permissions.onRemoved.addListener(changed(false));
  void chrome.permissions
    .contains({ permissions: ["nativeMessaging"] })
    .then(access);
  void chrome.runtime.getPlatformInfo().then(({ os, arch }) => {
    find("unsupported").hidden = os === "mac" && arch === "arm64";
  });
}
