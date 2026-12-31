import { agentRequest } from "./agents.js";
import "./badge.js";
import { object } from "./contracts.js";
import { isReviewSender } from "./live.js";
import { showRecording } from "./action.js";

// Show the getting-started tab once. Reloads and upgrades report "update",
// but an extension loaded from the command line installs on every launch.
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== "install") return;
  if ((await chrome.storage.local.get("welcomed")).welcomed) return;
  await chrome.storage.local.set({ welcomed: true });
  await chrome.tabs.create({ url: chrome.runtime.getURL("review.html#guide") });
});
chrome.action.onClicked.addListener(async () => {
  const { owner } = await chrome.storage.session.get("owner");
  if (owner) {
    try {
      await chrome.tabs.get(Number(owner));
      if (await chrome.runtime.sendMessage({ stop: true })) return;
    } catch {}
    await chrome.storage.session.remove("owner");
  }
  await showRecording(false);
});
chrome.tabs.onRemoved.addListener(async (id) => {
  if ((await chrome.storage.session.get("owner")).owner === id) {
    await chrome.storage.session.remove("owner");
    await showRecording(false);
  }
});

async function connectorStatus() {
  const permission = await chrome.permissions.contains({
    permissions: ["nativeMessaging"],
  });
  if (!permission) return "Not allowed. Choose Allow connector to continue.";
  const response: unknown = await Promise.race([
    chrome.runtime.sendNativeMessage("app.oi_computer.connector", {
      op: "status",
      version: 1,
    }),
    new Promise((_, reject) =>
      setTimeout(() => reject(Error("Timeout")), 6000),
    ),
  ]);
  if (
    !response ||
    typeof response !== "object" ||
    !("version" in response) ||
    !("status" in response) ||
    !("release" in response) ||
    typeof response.release !== "string" ||
    !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(response.release) ||
    !Number.isSafeInteger(response.version)
  )
    throw Error("Invalid connector response");
  if (response.version !== 1 || response.status === "incompatible")
    return "Incompatible connector. Upgrade the connector and extension, then check again.";
  if (response.status !== "connected")
    throw Error("Unexpected connector status");
  return "Installed · version " + response.release + " · protocol 1";
}
chrome.runtime.onMessage.addListener((request: unknown, sender, reply) => {
  if (!isReviewSender(sender) || request !== "connector-status") return;
  void connectorStatus().then(reply, () =>
    reply(
      "Connector unavailable. Run oi doctor and repeat connect for this extension, then check again.",
    ),
  );
  return true;
});

// Agent sessions. Only review pages may deliver. Both directions are
// validated in agents.ts. There is no general native-message relay, and no
// other native operation is reachable here.
chrome.runtime.onMessage.addListener((request: unknown, sender, reply) => {
  if (!object(request) || request.type !== "agents") return;
  // The toolbar popup may list waiting agents and nothing else.
  const popup =
    sender.id === chrome.runtime.id &&
    sender.url === chrome.runtime.getURL("popup.html");
  if (!popup && !isReviewSender(sender)) return;
  void agentRequest(request, popup).then(reply, () => reply(null));
  return true;
});
