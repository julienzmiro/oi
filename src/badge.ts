import { waitingAgents, waitingOn } from "./agents.js";

// Marks the toolbar icon on a tab whose page an agent is waiting to have
// reviewed. It only tells the reviewer. Nothing is sent from here.
// There is no timer. The check runs when the reviewer switches tab or window
// or a page finishes loading, which covers coming back from the agent.
const mark = "…";
let timer = 0;
let running = false;
let again = false;
async function refresh() {
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    const tabs = (await chrome.tabs.query({ active: true })).filter(
      (tab) => tab.id !== undefined && /^https?:\/\//.test(tab.url ?? ""),
    );
    if (!tabs.length) return;
    // The recording badge is global and a tab's own text would hide it.
    const { owner } = await chrome.storage.session.get("owner");
    const agents = owner ? [] : ((await waitingAgents()) ?? []);
    for (const tab of tabs) {
      const waiting = waitingOn(agents, new URL(tab.url!).origin).length > 0;
      // Null returns the tab to the global badge.
      await chrome.action
        .setBadgeText({ tabId: tab.id, text: waiting ? mark : null } as {
          tabId: number;
          text: string;
        })
        .catch(() => undefined);
    }
  } finally {
    running = false;
    if (again) {
      again = false;
      schedule();
    }
  }
}
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => void refresh().catch(() => undefined), 300);
}
chrome.tabs.onActivated.addListener(schedule);
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (change.status === "complete" && tab.active) schedule();
});
chrome.windows.onFocusChanged.addListener((id) => {
  if (id !== chrome.windows.WINDOW_ID_NONE) schedule();
});
