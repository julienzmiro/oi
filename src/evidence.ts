import type { CaptureEvent, ReviewItem, FrameLabel } from "./contracts.js";
import { chosen, identity } from "./target.js";
import {
  attachMedia,
  enlarge,
  marker,
  onPage,
  releaseMedia,
} from "./replay.js";
import { button, el } from "./ui.js";

type Asset = {
  label: FrameLabel | "clip";
  startMs: number;
  endMs: number;
  blob: Blob;
};
type Entry = { assets: Asset[]; uncertain: boolean };
export type EvidenceIndex = { version: 1; items: Map<string, Entry> };
const maxBytes = 24 * 1024 * 1024;

export function locate(
  item: Pick<
    ReviewItem,
    | "kind"
    | "startMs"
    | "endMs"
    | "frameMs"
    | "page"
    | "candidates"
    | "selected"
  >,
  events: CaptureEvent[],
) {
  const picked = chosen(item);
  const key = picked && identity(picked);
  const match = (e: CaptureEvent) =>
    key && !e.visual && (!item.page || item.page === e.page)
      ? [e.target, e.parent].find(
          (t) => t && identity(t) === key && t.rect.width && t.rect.height,
        )
      : undefined;
  // A frame the reviewer picked stands for the whole span.
  const startMs = item.frameMs ?? item.startMs;
  const endMs = item.frameMs ?? item.endMs;
  const distance = (e: CaptureEvent) =>
    Math.max(startMs - e.ms, e.ms - endMs, 0);
  // A point chosen on the playhead must not snap back to a distant hover.
  const pointTime = startMs === endMs;
  // Motion starts when the pointer arrives. A still shows the last moment on
  // the target, once the page has reacted and the reviewer has described it.
  const late = item.kind !== "motion";
  let best = -1;
  for (const [i, e] of events.entries()) {
    if (distance(e) > (pointTime ? 250 : 2800) || !match(e)) continue;
    const gap = best < 0 ? -1 : distance(e) - distance(events[best]);
    if (gap < 0 || (late && gap === 0)) best = i;
  }
  const event = events[best];
  let first = best;
  while (
    first > 0 &&
    match(events[first - 1]) &&
    event.ms - events[first - 1].ms < 2000
  )
    first--;
  const time = pointTime ? startMs : (event?.ms ?? (late ? endMs : startMs));
  return {
    time,
    first: Math.min(time, events[first]?.ms ?? time),
    target: event && match(event),
    point:
      event ??
      events.findLast(
        (e) =>
          e.ms <= time &&
          time - e.ms < 500 &&
          (!item.page || item.page === e.page),
      ),
  };
}

function waitFor(video: HTMLVideoElement, name: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const done = () => {
      video.removeEventListener(name, ok);
      video.removeEventListener("error", fail);
      signal.removeEventListener("abort", fail);
    };
    function ok() {
      done();
      resolve();
    }
    function fail() {
      done();
      reject(Error("Video unavailable"));
    }
    video.addEventListener(name, ok);
    video.addEventListener("error", fail);
    signal.addEventListener("abort", fail);
  });
}

async function clip(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  end: number,
  signal: AbortSignal,
) {
  const mimeType = "video/webm;codecs=vp8";
  if (!MediaRecorder.isTypeSupported(mimeType))
    throw Error("Unsupported codec");
  const stream = canvas.captureStream(24);
  let recorder: MediaRecorder | undefined;
  let frame = 0;
  try {
    const rec = (recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 2500000,
    }));
    const ctx = canvas.getContext("2d")!;
    return await new Promise<Blob>((resolve, reject) => {
      const fail = () => reject(Error("Clip interrupted"));
      signal.throwIfAborted();
      signal.addEventListener("abort", fail, { once: true });
      rec.onerror = fail;
      rec.ondataavailable = (e) => (e.data.size ? resolve(e.data) : fail());
      function draw() {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        if (video.currentTime * 1000 >= end || video.ended) {
          rec.stop();
          return;
        }
        frame = requestAnimationFrame(draw);
      }
      rec.start();
      draw();
      void video.play().catch(fail);
    });
  } finally {
    cancelAnimationFrame(frame);
    video.pause();
    if (recorder?.state === "recording") recorder.stop();
    stream.getTracks().forEach((t) => t.stop());
  }
}

async function derive(
  item: ReviewItem,
  events: CaptureEvent[],
  src: string,
  signal: AbortSignal,
): Promise<Entry> {
  const v = document.createElement("video");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const mark = marker();
  const assets: Asset[] = [];
  const { time, first, target, point } = locate(item, events);
  v.muted = true;
  try {
    const ready = waitFor(v, "loadeddata", signal);
    v.src = src;
    await ready;
    const scale = Math.min(1, 1600 / v.videoWidth, 1000 / v.videoHeight);
    canvas.width = Math.round(v.videoWidth * scale);
    canvas.height = Math.round(v.videoHeight * scale);
    async function seek(ms: number) {
      if (ms > v.duration * 1000) throw Error("Outside recording");
      const done = waitFor(v, "seeked", signal);
      v.currentTime = ms / 1000;
      await done;
      if (Math.abs(v.currentTime * 1000 - ms) > 150)
        throw Error("Incomplete recording");
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    }
    async function still(name: FrameLabel, ms: number) {
      await seek(ms);
      if (point && name !== "before") {
        ctx.save();
        onPage(ctx, point);
        // The same mark as on the replay.
        const r = target?.rect;
        if (r) mark(ctx, () => ctx.rect(r.x, r.y, r.width, r.height));
        mark(ctx, () => ctx.arc(point.x, point.y, 8, 0, Math.PI * 2));
        ctx.restore();
      }
      const blob = await new Promise<Blob>((ok, fail) =>
        canvas.toBlob((b) => (b ? ok(b) : fail())),
      );
      assets.push({ label: name, startMs: ms, endMs: ms, blob });
    }
    if (item.kind === "motion") {
      const start = Math.max(0, first - 450);
      // A picked frame is shown as picked, without the wait for the page.
      const settle = item.frameMs === undefined ? 100 : 0;
      const hover = Math.min(time + settle, v.duration * 1000 - 1);
      if (hover <= start || hover < time - 1) throw Error("Incomplete motion");
      await still("before", start);
      await still("hover", hover);
      await seek(start);
      const end = Math.min(
        start + 4000,
        Math.max(hover + 650, item.endMs + 300),
        v.duration * 1000,
      );
      const blob = await clip(v, canvas, end, signal);
      if (v.currentTime * 1000 < hover) throw Error("Incomplete clip");
      assets.push({
        label: "clip",
        startMs: start,
        endMs: Math.round(v.currentTime * 1000),
        blob,
      });
    } else {
      // A span can end a moment after the last recorded frame.
      const last = v.duration * 1000 - 1;
      await still("still", Math.min(time, Math.max(item.startMs, last)));
    }
    return { assets, uncertain: !target };
  } finally {
    v.pause();
    v.removeAttribute("src");
    v.load();
    canvas.width = canvas.height = 0;
  }
}

// View-local only. No derived bytes or object URLs enter the draft.
// Each request gets a preview when its card opens and again after its target
// or kind changes. Nothing leaves the page before Copy for AI or Send to.
export function previews(events: CaptureEvent[], index: EvidenceIndex) {
  let queue = Promise.resolve();
  let pixels = 0;
  // The controls sit between the screenshot and its buttons. Removing it
  // reports true.
  // Edit screenshot reports the moment the screenshot shows.
  return (
    item: ReviewItem,
    card: HTMLElement,
    controls?: HTMLElement,
    onRemoved?: (removed: boolean) => void,
    onEdit?: (ms: number) => void,
  ) => {
    const panel = el("div", "", card);
    panel.className = "screenshot";
    el("h3", "Screenshot", panel);
    const output = el("div", "", panel);
    if (controls) panel.append(controls);
    // The buttons of the screenshot shown, under the controls.
    const actions = el("div", "", panel);
    actions.className = "row";
    let job: AbortController | undefined;
    let cost = 0;
    let excluded = false;
    let timer = 0;
    // Offered only while the request has no screenshot: removed or failed.
    const add = button(
      "Add screenshot",
      () => preview(false),
      panel,
      "link oi-link",
    );
    function clear() {
      clearTimeout(timer);
      job?.abort();
      job = undefined;
      pixels -= cost;
      cost = 0;
      index.items.delete(item.id);
      releaseMedia(output);
      output.replaceChildren();
      actions.replaceChildren();
    }
    function preview(auto: boolean) {
      clear();
      excluded = false;
      onRemoved?.(false);
      add.hidden = true;
      const controller = (job = new AbortController());
      const status = el("p", "Preparing screenshot…", output);
      const run = async () => {
        // Frames are drawn per animation frame, which a hidden tab pauses.
        while (auto && document.hidden && !controller.signal.aborted)
          await new Promise((resolve) =>
            document.addEventListener("visibilitychange", resolve, {
              once: true,
            }),
          );
        if (controller.signal.aborted || !output.isConnected) return;
        try {
          const source = document.querySelector<HTMLVideoElement>("#replay");
          if (!source?.src) throw Error("Recording unavailable");
          const entry = await derive(
            { ...item },
            events,
            source.src,
            AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
          );
          if (controller.signal.aborted || !output.isConnected) return;
          const bytes = [...index.items.values(), entry]
            .flatMap((e) => e.assets)
            .reduce((sum, a) => sum + a.blob.size, 0);
          const next =
            entry.assets.length *
            Math.min(1600000, source.videoWidth * source.videoHeight);
          if (
            bytes > maxBytes ||
            index.items.size >= 8 ||
            pixels + next > 16000000
          )
            throw Error("Preview limit", { cause: "limit" });
          cost = next;
          pixels += cost;
          index.items.set(item.id, entry);
          if (entry.uncertain)
            status.textContent =
              "Target unconfirmed. Check the frame before using it.";
          else status.remove();
          for (const asset of entry.assets) {
            // A single screenshot needs no caption. Motion names its parts.
            if (asset.label !== "still")
              el(
                "small",
                asset.label[0]!.toUpperCase() + asset.label.slice(1),
                output,
              );
            const media = el(
              asset.label === "clip" ? "video" : "img",
              "",
              output,
            );
            if (media instanceof HTMLVideoElement) media.controls = true;
            else {
              // The column is narrow, so a frame opens over the replay.
              media.tabIndex = 0;
              media.setAttribute("role", "button");
              media.setAttribute("aria-label", "Enlarge screenshot");
              media.onclick = () => enlarge(media.src);
              media.onkeydown = (event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                // Space would scroll the column.
                event.preventDefault();
                enlarge(media.src);
              };
            }
            attachMedia(media, URL.createObjectURL(asset.blob));
          }
          const row = actions;
          const shown =
            entry.assets.find((a) => a.label === "hover") ?? entry.assets[0]!;
          if (onEdit)
            button(
              "Edit screenshot",
              () => onEdit(shown.startMs),
              row,
              "link oi-link",
            );
          button(
            "Remove screenshot",
            () => {
              clear();
              excluded = true;
              onRemoved?.(true);
              add.hidden = false;
              el(
                "p",
                "Screenshot removed. This request is sent as text.",
                output,
              );
            },
            row,
            "link oi-link",
          );
        } catch (error) {
          if (!controller.signal.aborted) {
            const limit = error instanceof Error && error.cause === "limit";
            clear();
            add.hidden = false;
            el(
              "p",
              auto && limit
                ? "No screenshot. Screenshots cover up to eight requests. Remove another to add this one."
                : "Screenshot unavailable. Check the recording or remove another screenshot. You can still copy text.",
              output,
            );
          }
        }
      };
      queue = queue.then(run, run);
      return queue;
    }
    void preview(true);
    return {
      clear,
      // After a removed request is put back: what was decided still holds.
      restore() {
        if (!excluded) return void preview(true);
        add.hidden = false;
        el("p", "Screenshot removed. This request is sent as text.", output);
      },
      // Called after an edit to target or kind. Typing settles first.
      refresh() {
        if (excluded) return;
        clear();
        add.hidden = true;
        timer = setTimeout(() => void preview(true), 600);
      },
    };
  };
}
