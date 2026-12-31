// Disposable MV3 worker. Only the fixture page controls grants.
let live,
  offset = 0;
const chunk = 256 * 1024;
function stop() {
  const old = live;
  live = undefined;
  old?.port.disconnect();
}
chrome.runtime.onMessage.addListener((command, sender, reply) => {
  if (sender.url !== chrome.runtime.getURL("review.html")) return;
  if (command === "stop") stop();
  if (command === "expire") offset += 86400000;
  if (command === "pause" && live) live.pause = true;
  if (command !== "grant") {
    reply(live?.paused ?? false);
    return;
  }
  stop();
  const port = chrome.runtime.connectNative("org.dot.bridge");
  const g = (live = {
    port,
    reference: crypto.randomUUID(),
    expires: Date.now() + offset + 86400000,
  });
  port.onDisconnect.addListener(() => {
    if (live === g) live = undefined;
    if (!g.ready)
      reply({ error: chrome.runtime.lastError?.message ?? "disconnect" });
  });
  port.onMessage.addListener(async (m) => {
    if (live !== g || m.v !== 1) return;
    if (m.ready) {
      g.ready = true;
      reply({ reference: g.reference, pid: m.ready });
      return;
    }
    const { id, seq } = m;
    const send = (body) => port.postMessage({ v: 1, id, seq, ...body });
    const valid = () =>
      live === g &&
      Date.now() + offset < g.expires &&
      m.reference === g.reference;
    if (!valid()) return send({ error: true });
    if (m.tool === "get_review")
      return send({ text: "Pro: still.png, shift.webm" });
    if (
      m.tool !== "get_evidence" ||
      m.itemId !== "Pro" ||
      !["still.png", "shift.webm"].includes(m.file) ||
      !Number.isSafeInteger(seq) ||
      seq < 0
    )
      return send({ error: true });
    const item = (await chrome.storage.local.get("Pro")).Pro?.[m.file];
    if (live !== g) return;
    if (!valid() || !item || seq * chunk >= item.size)
      return send({ error: true });
    if (seq === 1 && g.pause) {
      g.paused = true;
      return;
    }
    send({ size: item.size, digest: item.digest, data: item.parts[seq] });
  });
  port.postMessage({ v: 1, reference: g.reference });
  return true;
});
