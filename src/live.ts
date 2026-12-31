import { object, isEvidenceFile } from "./contracts.js";
import { local } from "./library.js";

const MiB = 1024 * 1024;
const chunk = 256 * 1024;
const day = 86400000;
type Item = { id: string; markdown: string; evidence: string[] };
type Grant = {
  port: chrome.runtime.Port;
  key: string;
  review: string;
  expires: number;
  items: Item[];
  files: Map<string, string>;
  size: number;
  timer: number;
  ready: boolean;
};
const grants = new Map<string, Grant>();
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
function revoke(g: Grant) {
  if (!grants.delete(g.key)) return;
  clearTimeout(g.timer);
  g.port.disconnect();
}
function active(g: Grant) {
  if (Date.now() >= g.expires) revoke(g);
  return grants.has(g.key);
}
function selection(data: unknown) {
  if (!Array.isArray(data) || !data.length || data.length > 32) throw Error();
  const items: Item[] = [];
  const files = new Map<string, string>();
  let size = 0;
  for (const [i, item] of data.entries()) {
    const id = "item-" + (i + 1);
    if (
      !object(item) ||
      typeof item.markdown !== "string" ||
      !item.markdown.trim() ||
      item.markdown.length > 16384 ||
      !Array.isArray(item.assets) ||
      item.assets.length > 3
    )
      throw Error();
    const evidence: string[] = [];
    for (const asset of item.assets) {
      if (
        !object(asset) ||
        !isEvidenceFile(asset.file, id) ||
        files.has(asset.file) ||
        typeof asset.data !== "string" ||
        !asset.data.length ||
        asset.data.length > 11 * MiB ||
        !asset.data.startsWith(
          asset.file.endsWith(".png") ? "iVBORw0KGgo" : "GkXf",
        )
      )
        throw Error();
      if (atob(asset.data).length > 8 * MiB) throw Error();
      size += asset.data.length;
      files.set(asset.file, asset.data);
      evidence.push(asset.file);
    }
    items.push({ id, markdown: item.markdown, evidence });
  }
  if (!size || size > 32 * MiB) throw Error();
  return { items, files, size };
}
function payload(g: Grant, request: Record<string, unknown>) {
  const { itemId, file } = request;
  if (
    request.tool === "get_review" &&
    itemId === undefined &&
    file === undefined
  )
    return { expires: g.expires, items: g.items };
  const item = g.items.find((i) => i.id === itemId);
  if (request.tool !== "get_evidence" || !item) return;
  const names = item.evidence.filter((name) =>
    file === undefined ? name.endsWith(".png") : name === file,
  );
  if (!names.length) return;
  return names.map((name) => ({ file: name, data: g.files.get(name) }));
}

function connect(g: Grant, reference: string) {
  const { port } = g;
  return new Promise<void>((resolve, reject) => {
    const startup = setTimeout(() => {
      revoke(g);
      reject(Error());
    }, 6000);
    let transfer:
      | { id: string; bytes: Uint8Array; digest: string; next: number }
      | undefined;
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      clearTimeout(startup);
      revoke(g);
      reject(Error());
    });
    port.onMessage.addListener(async (raw: unknown) => {
      try {
        if (!active(g) || !object(raw) || raw.version !== 1) throw Error();
        if (!g.ready) {
          if (raw.op !== "ready") throw Error();
          g.ready = true;
          clearTimeout(startup);
          resolve();
          return;
        }
        const { id, seq } = raw;
        if (
          typeof id !== "string" ||
          id.length > 64 ||
          !Number.isSafeInteger(seq) ||
          raw.reference !== reference
        )
          throw Error();
        if (seq === 0) {
          // A concurrent deletion in another review tab also invalidates the grant.
          await local(g.review, "get");
          if (!active(g)) throw Error();
          const value = payload(g, raw);
          if (!value) {
            port.postMessage({ version: 1, id, seq, error: true });
            return;
          }
          const bytes = new TextEncoder().encode(JSON.stringify(value));
          if (bytes.length > 16 * MiB) {
            port.postMessage({ version: 1, id, seq, error: true });
            return;
          }
          const digest = hex(
            new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
          );
          transfer = { id, bytes, digest, next: 0 };
        }
        if (
          !transfer ||
          id !== transfer.id ||
          seq !== transfer.next ||
          !active(g)
        )
          throw Error();
        const { bytes, digest } = transfer;
        const start = transfer.next * chunk;
        const part = bytes.subarray(start, start + chunk);
        transfer.next++;
        let binary = "";
        for (let i = 0; i < part.length; i += 8192)
          binary += String.fromCharCode(...part.subarray(i, i + 8192));
        port.postMessage({
          version: 1,
          id,
          seq,
          size: bytes.length,
          digest,
          data: btoa(binary),
        });
        if (transfer.next * chunk >= bytes.length) transfer = undefined;
      } catch {
        revoke(g);
        reject(Error());
      }
    });
    port.postMessage({ version: 1, op: "live", reference, expires: g.expires });
  });
}
async function handle(request: Record<string, unknown>) {
  const { review, action } = request;
  if (
    !["list", "create", "stop", "delete"].includes(String(action)) ||
    typeof review !== "string" ||
    !review ||
    review.length > 256
  )
    throw Error();
  for (const g of grants.values()) {
    if (!active(g) || g.review !== review) continue;
    // Stop ends the share it names, or without a key all of this review's.
    if (
      action === "delete" ||
      (action === "stop" &&
        (request.key === undefined || g.key === request.key))
    )
      revoke(g);
  }
  if (action === "create") {
    if (
      !(await chrome.permissions.contains({ permissions: ["nativeMessaging"] }))
    )
      throw Error();
    const data = selection(request.items);
    // The oldest shares make room for a new one. One still starting is left.
    const full = () =>
      grants.size >= 8 ||
      [...grants.values()].reduce((n, g) => n + g.size, data.size) > 64 * MiB;
    for (const g of [...grants.values()]) if (full() && g.ready) revoke(g);
    if (full()) throw Error();
    const reference = hex(crypto.getRandomValues(new Uint8Array(32)));
    const g: Grant = {
      ...data,
      key: crypto.randomUUID(),
      review,
      expires: Date.now() + day,
      port: chrome.runtime.connectNative("app.oi_computer.connector"),
      timer: 0,
      ready: false,
    };
    grants.set(g.key, g);
    g.timer = setTimeout(() => revoke(g), day);
    try {
      await connect(g, reference);
      await local(review, "get");
      if (!active(g)) throw Error();
      return { reference, expires: g.expires, key: g.key };
    } catch {
      revoke(g);
      throw Error();
    }
  }
  return [...grants.values()]
    .filter((g) => g.ready && g.review === review)
    .map((g) => ({ key: g.key, expires: g.expires, items: g.items }));
}
chrome.permissions.onRemoved.addListener(({ permissions }) => {
  if (permissions?.includes("nativeMessaging"))
    for (const g of grants.values()) revoke(g);
});
// Chrome retains the original #tabId sender URL after recording stops and
// replaceState changes the address to review.html.
export function isReviewSender(sender: chrome.runtime.MessageSender) {
  const page = chrome.runtime.getURL("review.html");
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(page))
    return false;
  return /^(?:#(?:reviews|guide|[1-9][0-9]*))?$/.test(
    sender.url.slice(page.length),
  );
}
chrome.runtime.onMessage.addListener((request: unknown, sender, reply) => {
  if (!isReviewSender(sender) || !object(request) || request.type !== "live")
    return;
  void handle(request).then(reply, () => reply(null));
  return true;
});
