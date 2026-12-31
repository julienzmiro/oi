import { agentName, agentsOf, waitingOn } from "./agents.js";
const review = chrome.runtime.getURL("review.html");
const activeTab = async () =>
  (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
// One bounded call, only with connector permission. Says whether an agent is
// waiting for a review of this page. Nothing is sent from here.
async function showWaiting() {
  try {
    if (
      !(await chrome.permissions.contains({ permissions: ["nativeMessaging"] }))
    )
      return;
    const tab = await activeTab();
    if (!/^https?:\/\//.test(tab?.url ?? "")) return;
    const agents = waitingOn(
      agentsOf(
        await chrome.runtime.sendMessage({ type: "agents", action: "list" }),
      ) ?? [],
      new URL(tab.url!).origin,
    );
    if (!agents.length) return;
    const note = document.querySelector<HTMLElement>("#waiting")!;
    note.textContent =
      agents.length === 1
        ? "Waiting for your review of this page: " + agentName(agents[0])
        : agents.length + " agents are waiting for a review of this page.";
    note.hidden = false;
  } catch {
    /* The popup stays as it is without a connector. */
  } finally {
    document.body.dataset.agents = "ready";
  }
}
void showWaiting();
const start = document.querySelector<HTMLButtonElement>("#start")!;
// Only web pages can be recorded. Say so before any click.
function unrecordable() {
  const hint = document.querySelector<HTMLElement>("#hint")!;
  hint.textContent =
    "This tab cannot be recorded. Open a web page to start a review.";
  hint.hidden = false;
  start.disabled = true;
}
const recordable = (tab?: chrome.tabs.Tab) =>
  !!tab?.id && /^https?:\/\//.test(tab.url ?? "");
// The popup opens with its first usable button focused, so Enter chooses it.
void activeTab().then((tab) => {
  if (!recordable(tab)) unrecordable();
  if (!document.querySelector("button:focus"))
    document.querySelector<HTMLButtonElement>("button:enabled")?.focus();
});
start.addEventListener("click", async () => {
  const tab = await activeTab();
  if (!recordable(tab)) return unrecordable();
  // Without a microphone grant, Options asks for it and then starts this
  // review. The click on the toolbar already granted access to the tab.
  const { microphone } = await chrome.storage.local.get("microphone");
  await chrome.tabs.create({
    url: review + (microphone ? "#" : "#setup-") + tab!.id,
  });
});
document
  .querySelector("#reviews")!
  .addEventListener("click", () =>
    chrome.tabs.create({ url: review + "#reviews" }),
  );
document
  .querySelector("#options")!
  .addEventListener("click", () => chrome.runtime.openOptionsPage());
// Up and Down move between the buttons that can be used, and 1, 2 and 3
// choose them in order. A number acts like a click, so a disabled Start
// review ignores it. Keys held with a modifier are left to Chrome.
const buttons = [...document.querySelectorAll("button")];
document.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const numbered = buttons[Number(event.key) - 1];
  if (numbered) {
    event.preventDefault();
    if (!event.repeat) numbered.click();
    return;
  }
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  event.preventDefault();
  const enabled = buttons.filter((button) => !button.disabled);
  const at = enabled.findIndex((button) => button === document.activeElement);
  const next =
    at < 0
      ? step > 0
        ? 0
        : enabled.length - 1
      : (at + step + enabled.length) % enabled.length;
  enabled[next]?.focus();
});
