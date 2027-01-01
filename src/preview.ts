// The localhost preview of the extension's pages, served by
// scripts/preview.mjs so that Oi can record them. A page loads this file in
// place of its own script. It installs a fake Chrome and a fake connector
// for the state named in the address, loads the real service worker code
// and then the page's own script. Nothing here is packaged in the extension.
//
// Only Chrome and the connector are faked. Messages between a page and the
// worker run through the real code on both sides. A chrome call that is not
// faked here throws, so a page that starts using one fails loudly.
import { previewStates, previewPage, previewSpeech } from "./previewStates.js";
import type { CaptureEvent } from "./contracts.js";

const [, name = "", file = ""] = location.pathname.split("/");
const state = previewStates[name];
if (!state) throw Error("Unknown preview state: " + name);
const base = location.origin + "/" + name + "/";
const origin = new URL(previewPage).origin;
const key = (part: string) => "oi-preview:" + name + ":" + part;
// The worker checks the address a page had when it loaded.
const show = new URLSearchParams(location.search).get("show");
history.replaceState(null, "", location.pathname + location.hash);
const opened = location.href;
const app = async <T>(module: string) => (await import(base + module)) as T;
const soon = (ms = 120) => new Promise((done) => setTimeout(done, ms));

// What a visit changes is kept for the next one, apart for each state.
function kept<T>(part: string, initial: T) {
  const stored = localStorage.getItem(key(part));
  let value: T = stored === null ? initial : JSON.parse(stored);
  return {
    get: () => value,
    set(next: T) {
      value = next;
      localStorage.setItem(key(part), JSON.stringify(next));
    },
  };
}
// Each state has its own library. Reset on the index deletes it, which waits
// for every page that has it open, and the next page waits for that. So a
// page lets go of a library that is being deleted.
const open = indexedDB.open.bind(indexedDB);
indexedDB.open = (database, version) => {
  const request = open(key(database), version);
  request.addEventListener("success", () => {
    const library = request.result;
    library.addEventListener("versionchange", () => {
      library.close();
      note("This state was reset. Reload the page.", true);
    });
  });
  return request;
};

// The line at the foot of the page that says this is a preview. It also
// says what Chrome would have done where the preview cannot.
const chip = document.createElement("a");
chip.id = "oi-preview";
chip.href = "/";
chip.style.cssText =
  "position:fixed;left:8px;bottom:8px;z-index:9;max-width:60vw;padding:4px 8px;border:1px solid #d6d6d6;border-radius:999px;background:#fff;color:#555;font:11px/1.3 system-ui,sans-serif;text-decoration:none";
let noted = 0;
function note(text = "", stay = false) {
  clearTimeout(noted);
  chip.textContent = "Preview · " + name + (text && " · " + text);
  if (text && !stay) noted = window.setTimeout(note, 6000);
}
note();
document.body.append(chip);
// A page that does not start is empty, so say why where it can be read and
// recorded. A script that was refused, as by a content blocker, has no status.
let starting = "the preview";
function stopped(reason: unknown) {
  if (!starting) return;
  const at = starting;
  // The first reason stays. What follows it, such as the wait, is its result.
  starting = "";
  clearTimeout(slow);
  const line =
    reason instanceof Error &&
    /[\w.-]+\.js:\d+:\d+/.exec(reason.stack ?? "")?.[0];
  const refused = performance
    .getEntriesByType("resource")
    .filter(
      (entry) =>
        entry instanceof PerformanceResourceTiming &&
        /\.js$/.test(entry.name) &&
        (entry.responseStatus === 0 || entry.responseStatus >= 400),
    )
    .map((entry) => entry.name);
  chip.style.borderRadius = "8px";
  chip.style.font = "14px/1.4 system-ui,sans-serif";
  note(
    [
      "The page did not start. Stopped at " + at + ".",
      String(reason) + (line ? " (" + line + ")" : ""),
      refused.length && "Not loaded: " + refused.join(", "),
    ]
      .filter(Boolean)
      .join(" "),
    true,
  );
}
addEventListener("error", (event) => stopped(event.error ?? event.message));
addEventListener("unhandledrejection", (event) => stopped(event.reason));
const slow = setTimeout(() => stopped("No answer after 10 seconds."), 10000);
if (file === "popup.html") {
  // Chrome draws the popup as a small window. Stand in for its frame.
  const frame = document.createElement("style");
  frame.textContent =
    "html{min-height:100%;background:#dde1e6}body{margin:12px;border-radius:8px;overflow:hidden;box-shadow:0 6px 24px rgb(0 0 0/.22)}";
  document.head.append(frame);
}

function event<F extends (...args: any[]) => unknown>() {
  const listeners = new Set<F>();
  return {
    addListener: (fn: F) => void listeners.add(fn),
    removeListener: (fn: F) => void listeners.delete(fn),
    hasListener: (fn: F) => listeners.has(fn),
    hasListeners: () => listeners.size > 0,
    fire: (...args: Parameters<F>) => [...listeners].map((fn) => fn(...args)),
  } as chrome.events.Event<F> & {
    fire: (...args: Parameters<F>) => unknown[];
  };
}
function strict<T extends object>(path: string, target: T): T {
  return new Proxy(target, {
    get(inner, property, receiver) {
      if (
        typeof property === "symbol" ||
        property in inner ||
        property === "then" ||
        property === "toJSON"
      )
        return Reflect.get(inner, property, receiver);
      throw Error(
        `The preview has no ${path}.${property}. Add it to src/preview.ts.`,
      );
    },
  });
}
function area<A extends chrome.storage.StorageArea>(
  path: string,
  values: Record<string, unknown>,
  save: (values: Record<string, unknown>) => void = () => {},
) {
  const faked: Pick<chrome.storage.StorageArea, "get" | "set" | "remove"> = {
    async get(keys?: unknown) {
      const names =
        keys == null ? Object.keys(values) : [keys].flat().map(String);
      return Object.fromEntries(
        names.filter((k) => k in values).map((k) => [k, values[k]]),
      );
    },
    async set(items: Record<string, unknown>) {
      Object.assign(values, items);
      save(values);
    },
    async remove(keys: string | string[]) {
      for (const k of [keys].flat()) delete values[k];
      save(values);
    },
  };
  return strict(path, faked) as A;
}

// The connector: what answers Native Messaging. It never starts a process.
const allowed = kept("connector", state.connector !== "none");
let connector = state.connector === "none" ? "missing" : state.connector;
if (connector === "installing") {
  connector = "missing";
  addEventListener("blur", () => (connector = "installed"), { once: true });
}
const keys = { ...state.keys };
let waiting = [
  {
    session: "00000000-0000-4000-8000-000000000001",
    origin,
    client: "claude-code",
    summary: "Tightened the pricing cards and fixed the hover jump",
    workspace: "fieldwork-site",
  },
  {
    session: "00000000-0000-4000-8000-000000000002",
    origin,
    client: "codex-mcp-client",
    summary: "New footer",
    workspace: "fieldwork-docs",
  },
].slice(0, state.agents);
async function native(message: Record<string, unknown>) {
  await soon();
  if (connector === "missing")
    throw Error("Specified native messaging host not found.");
  const old = connector === "incompatible";
  if (message.op === "status")
    return {
      version: 1,
      status: old ? "incompatible" : "connected",
      release: old ? "1.2.0" : connector === "outdated" ? "1.9.0" : "1.10.0",
    };
  if (old) return { version: 1 };
  if (message.op === "sessions") return { version: 1, agents: waiting };
  if (message.op === "agentDeliver") {
    waiting = waiting.filter((agent) => agent.session !== message.session);
    return { version: 1, status: "delivered" };
  }
  throw Error("The preview connector has no " + String(message.op));
}
function provider(message: Record<string, unknown>) {
  const name = message.provider as keyof typeof keys;
  const status = () => ({
    configured: keys[name] !== "missing",
    access: keys[name] !== "locked",
  });
  switch (message.action) {
    case "status":
      return status();
    case "save":
    case "allow":
      keys[name] = "ready";
      return status();
    case "remove":
      keys[name] = "missing";
      return status();
  }
  if (keys[name] !== "ready")
    return { error: keys[name] === "missing" ? "missing" : "access" };
  if (message.action === "test") return status();
  if (message.action === "transcribe") return speech(60);
  if (message.action === "extract" && Array.isArray(message.segments))
    return message.segments.map((segment) => ({
      startMs: segment.startMs,
      endMs: segment.endMs,
      kind: "static",
      quote: segment.text,
      request: segment.text,
      hint: "",
      reference: "",
    }));
  return { error: "failed" };
}
function port() {
  const onMessage = event<(message: unknown) => void>();
  const onDisconnect = event<() => void>();
  let connected = true;
  const answer = (message: unknown, ms?: number) =>
    void soon(ms).then(() => connected && onMessage.fire(message));
  if (connector !== "installed")
    void soon().then(() => connected && onDisconnect.fire());
  return {
    name: "",
    onMessage,
    onDisconnect,
    disconnect: () => void (connected = false),
    postMessage(message: Record<string, unknown>) {
      if (connector !== "installed") return;
      if (message.op === "live") answer({ version: 1, op: "ready" });
      // A provider takes as long over a recording as the speech model does,
      // so the line that names it can be read.
      else if (message.op === "provider")
        answer(
          provider(message),
          message.action === "transcribe" || message.action === "extract"
            ? state.processingMs
            : undefined,
        );
    },
  } as unknown as chrome.runtime.Port;
}

// The fixture recording: what the tab capture, the microphone and the page
// probe deliver while the preview records.
type Fixture = { lengthMs: number; events: CaptureEvent[] };
let loaded: Promise<Fixture> | undefined;
const fixture = () =>
  (loaded ??= fetch("/preview/fixture.json").then((r) => r.json()));
const speech = (seconds: number) =>
  previewSpeech
    .filter(({ timestamp }) => timestamp[0] < seconds)
    .map(({ timestamp: [from, to], text }) => ({
      startMs: from * 1000,
      endMs: Math.min(to, seconds) * 1000,
      text,
    }));
const tape = document.createElement("video");
tape.muted = tape.loop = true;
async function captured() {
  // A file held whole, so the capture can loop it.
  if (!tape.src)
    tape.src = URL.createObjectURL(
      await (await fetch("/preview/video.webm")).blob(),
    );
  tape.currentTime = 0;
  await tape.play();
  const stream = (
    tape as HTMLVideoElement & { captureStream(): MediaStream }
  ).captureStream();
  return new MediaStream(stream.getVideoTracks());
}
// Silence written a tenth of a second at a time, so the recorder has audio
// to save. An AudioContext would stay suspended on a page nobody clicked.
declare const MediaStreamTrackGenerator: new (options: {
  kind: "audio";
}) => MediaStreamTrack & { writable: WritableStream<AudioData> };
function spoken() {
  const track = new MediaStreamTrackGenerator({ kind: "audio" });
  const writer = track.writable.getWriter();
  const sampleRate = 48000;
  const data = new Float32Array(sampleRate / 10);
  let timestamp = 0;
  const timer = setInterval(() => {
    void writer
      .write(
        new AudioData({
          format: "f32",
          sampleRate,
          numberOfFrames: data.length,
          numberOfChannels: 1,
          timestamp,
          data,
        }),
      )
      .catch(() => clearInterval(timer));
    timestamp += 100000;
  }, 100);
  Object.defineProperty(track, "label", { value: "MacBook Pro Microphone" });
  const stop = track.stop.bind(track);
  track.stop = () => {
    clearInterval(timer);
    stop();
  };
  return new MediaStream([track]);
}
const microphone = kept<PermissionState>("microphone", state.microphone);
const microphoneStatus = {
  get state() {
    return microphone.get();
  },
  onchange: null as (() => void) | null,
};
const query = navigator.permissions.query.bind(navigator.permissions);
navigator.permissions.query = async (descriptor) =>
  (descriptor.name as string) === "microphone"
    ? (microphoneStatus as unknown as PermissionStatus)
    : query(descriptor);
navigator.mediaDevices.getUserMedia = async (constraints) => {
  if (constraints?.video) return captured();
  if (microphone.get() === "denied")
    throw new DOMException("Permission denied", "NotAllowedError");
  if (microphone.get() !== "granted") {
    microphone.set("granted");
    microphoneStatus.onchange?.();
  }
  return spoken();
};

const id = "oipreviewoipreviewoipreviewoiprev";
const page = {
  id: 1,
  active: true,
  url: state.recordable ? previewPage : "chrome://newtab/",
} as chrome.tabs.Tab;
const own = { id: 2, active: true, url: opened } as chrome.tabs.Tab;
type Listener = (
  message: any,
  sender: chrome.runtime.MessageSender,
  reply: (value?: unknown) => void,
) => unknown;
const messages = event<Listener>();
// The probe's samples of the fixture page, in step with the fixture video.
let probing = 0;
let recording = false;
function probe(review: string) {
  clearInterval(probing);
  recording = true;
  let last = -1;
  probing = window.setInterval(async () => {
    const now = tape.currentTime * 1000;
    for (const { ms, ...sample } of (await fixture()).events)
      if (last <= now ? ms > last && ms <= now : ms > last || ms <= now)
        messages.fire(
          { id: review, event: { ...sample, time: Date.now() } },
          { id, tab: page, frameId: 0, origin },
          () => {},
        );
    last = now;
  }, 100);
}
// A full disk: the third second of video is refused, which leaves two saved.
if (state.full) {
  const add = IDBObjectStore.prototype.add;
  let pieces = 0;
  IDBObjectStore.prototype.add = function (...args) {
    if (recording && args[0]?.type === "video" && ++pieces > 2)
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    return add.apply(this, args);
  };
}

// Where Chrome would open a tab, the preview goes there in this one, so a
// recording of the preview follows it.
function go(url: string) {
  if (!url.startsWith(base)) return note("Chrome would open " + url);
  const here = location.href.split("#")[0];
  location.assign(url);
  if (url.split("#")[0] === here) location.reload();
}
const added = event<(change: chrome.permissions.Permissions) => void>();
const removed = event<(change: chrome.permissions.Permissions) => void>();
const access: chrome.permissions.Permissions = {
  permissions: ["nativeMessaging"],
};
function allow(next: boolean) {
  if (allowed.get() === next) return;
  allowed.set(next);
  (next ? added : removed).fire(access);
}
const done = async () => {};
const fake = {
  runtime: {
    id,
    lastError: undefined,
    getURL: (path: string) => new URL(path, base).href,
    getManifest: () => ({
      manifest_version: 3 as const,
      name: "Oi computer",
      version: "0",
      // The store adds this one. See localBuild in agents.ts.
      ...(state.local
        ? {}
        : { update_url: "https://clients2.google.com/service/update2/crx" }),
    }),
    getPlatformInfo: async () => state.platform as chrome.runtime.PlatformInfo,
    openOptionsPage: async () => go(base + "review.html"),
    onMessage: messages,
    onInstalled: event<(details: chrome.runtime.InstalledDetails) => void>(),
    // Every listener hears a message, as the worker and the open pages do.
    sendMessage: (message: unknown) =>
      new Promise<any>((resolve) => {
        let answered = false;
        const kept = messages.fire(
          structuredClone(message),
          { id, url: opened, origin: location.origin, tab: own, frameId: 0 },
          (value) => {
            if (answered) return;
            answered = true;
            resolve(value);
          },
        );
        if (!answered && !kept.includes(true)) resolve(undefined);
      }),
    sendNativeMessage: (_host: string, message: object) =>
      native(message as Record<string, unknown>),
    connectNative: (_host: string) => port(),
  },
  storage: {
    local: area<chrome.storage.LocalStorageArea>(
      "chrome.storage.local",
      kept("local", state.stored).get(),
      (values) => localStorage.setItem(key("local"), JSON.stringify(values)),
    ),
    // Gone on reload, so a recording that a reload ended does not block the
    // next one.
    session: area<chrome.storage.SessionStorageArea>(
      "chrome.storage.session",
      {},
    ),
  },
  permissions: {
    contains: async (wanted: chrome.permissions.Permissions) =>
      !wanted.permissions?.includes("nativeMessaging") || allowed.get(),
    request: async () => (allow(true), true),
    remove: async () => (allow(false), true),
    onAdded: added,
    onRemoved: removed,
  },
  tabs: {
    query: async () => [page],
    // The tab being recorded is always the fixture page.
    get: async (tab: number) =>
      tab === own.id ? own : { ...page, id: tab, url: previewPage },
    getCurrent: async () => own,
    create: async ({ url = "" }: { url?: string }) => (go(url), own),
    update: async () => own,
    onUpdated:
      event<(tab: number, change: chrome.tabs.OnUpdatedInfo) => void>(),
    onRemoved: event<(tab: number) => void>(),
  },
  action: {
    getUserSettings: async () => ({ isOnToolbar: state.pinned }),
    setIcon: done,
    setBadgeText: done,
    setPopup: done,
    setTitle: done,
    onClicked: event<() => void>(),
  },
  commands: {
    getAll: async () => [{ name: "_execute_action", shortcut: state.shortcut }],
  },
  scripting: {
    // Arguments come with the probe. Without them it is the cleanup.
    executeScript: async (injection: { target: unknown }) => {
      const args = "args" in injection ? injection.args : undefined;
      if (Array.isArray(args) && args.length) probe(String(args[0]));
      else {
        clearInterval(probing);
        tape.pause();
      }
      return [];
    },
  },
  tabCapture: { getMediaStreamId: async () => "preview" },
};
// What is faked must fit Chrome's own types for it.
type Faked<T> = {
  [N in keyof T]: N extends keyof typeof chrome
    ? Pick<(typeof chrome)[N], keyof T[N] & keyof (typeof chrome)[N]>
    : never;
};
const typed: Faked<typeof fake> = fake;
// Not under the name chrome: a browser extension can lock that one on every
// page. scripts/preview.mjs has each script of the page read this instead.
Object.defineProperty(globalThis, "oiPreviewChrome", {
  value: strict(
    "chrome",
    Object.fromEntries(
      Object.entries(typed).map(([space, members]) => [
        space,
        strict("chrome." + space, members),
      ]),
    ),
  ),
});

// A library to look at: three reviews of the fixture recording, one that was
// interrupted and one from a version this build cannot read.
async function seed() {
  const { local } = await app<typeof import("./library.js")>("library.js");
  const { localSuggestions } =
    await app<typeof import("./speech.js")>("speech.js");
  const { events, lengthMs } = await fixture();
  const [video, audio] = await Promise.all(
    ["video", "audio"].map(async (kind) =>
      (await fetch("/preview/" + kind + ".webm")).blob(),
    ),
  );
  const segments = speech(lengthMs / 1000);
  const hour = 3600000;
  const ages = new Map<string, number>();
  for (const [from, age, processed] of [
    [origin, 6 * 24 * hour, false],
    ["http://localhost:3000", 26 * hour, true],
    [origin, hour / 4, true],
  ] as const) {
    const review: string = await local("", "new", { origin: from });
    await local(review, "audio", { media: audio });
    await local(review, "video", { media: video, events });
    await local(review, "finish", { events: [] });
    if (processed)
      await local(review, "inference", {
        segments,
        items: (await localSuggestions(segments, events)).items,
      });
    ages.set(review, age);
  }
  // The interrupted one keeps what was committed before it stopped: it was
  // never finished, so its warning stays and it was not processed.
  const interrupted: string = await local("", "new", { origin });
  await local(interrupted, "audio", { media: audio });
  await local(interrupted, "video", { media: video, events });
  ages.set(interrupted, 3 * 24 * hour);
  // The library stamps a review when it is made, so the dates are set after.
  const request = indexedDB.open("oi");
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const at = (age: number) => new Date(Date.now() - age).toISOString();
  const change = database.transaction("reviews", "readwrite");
  const reviews = change.objectStore("reviews");
  for (const [review, age] of ages) {
    const get = reviews.get(review);
    get.onsuccess = () => reviews.put({ ...get.result, created: at(age) });
  }
  reviews.put({
    schemaVersion: 1,
    id: crypto.randomUUID(),
    created: at(40 * 24 * hour),
    items: [],
  });
  await new Promise<void>((resolve, reject) => {
    change.oncomplete = () => resolve();
    change.onabort = () => reject(change.error);
  });
  database.close();
}

starting = "worker.js";
await app("worker.js");
starting = "the library";
if (file === "review.html" && state.library && !kept("seeded", false).get()) {
  note("Preparing the library…", true);
  await seed();
  kept("seeded", false).set(true);
  note();
}
const script = file.replace(/\.html$/, ".js");
starting = script;
// The recording tab's script ends with the recording, so only a page that
// is still empty counts as stopped.
const drawn = new MutationObserver(() => {
  if (document.querySelector("main")?.childElementCount) started();
});
function started() {
  starting = "";
  clearTimeout(slow);
  drawn.disconnect();
}
drawn.observe(document.body, { childList: true, subtree: true });
await app(script);
started();
if (show === "editor")
  document.querySelector<HTMLElement>("section.review button.name")?.click();
