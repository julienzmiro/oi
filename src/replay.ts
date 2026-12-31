import { main, problem, sentence, el } from "./ui.js";
import { type Context } from "./client.js";
import type { ReviewItem, Target } from "./contracts.js";
import { chosen, identity, placed } from "./target.js";
type Media = HTMLMediaElement | HTMLImageElement;
type Rect = { x: number; y: number; width: number; height: number };
const sources = new Map<Media, string>();
// What was pointed at is marked in yellow with an ink edge, so it shows on
// light and dark pages. The replay and the screenshots draw it alike.
// Draws in the page's own coordinates on a frame of the recording.
export function onPage(
  c: CanvasRenderingContext2D,
  page: { w: number; h: number },
) {
  const at = placed(c.canvas.width, c.canvas.height, page.w, page.h);
  c.translate(at.x, at.y);
  c.scale(at.scale, at.scale);
}
export function marker() {
  const token = (name: string) =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const strokes = [
    [token("--oi-ink"), 8],
    [token("--oi-accent-note"), 4],
  ] as const;
  return (c: CanvasRenderingContext2D, path: () => void) => {
    for (const [colour, width] of strokes) {
      c.strokeStyle = colour;
      c.lineWidth = width;
      c.beginPath();
      path();
      c.stroke();
    }
  };
}

export function releaseMedia(container: HTMLElement = main) {
  for (const [media, url] of sources) {
    if (container !== main && !container.contains(media)) continue;
    sources.delete(media);
    if (media instanceof HTMLMediaElement) media.pause();
    media.removeAttribute("src");
    if (media instanceof HTMLMediaElement) media.load();
    URL.revokeObjectURL(url);
  }
}
window.addEventListener("pagehide", () => releaseMedia());
export async function loadMedia(ctx: Context, media: Media, file: string) {
  const url: string = await ctx.file(file);
  if (!main.contains(media)) {
    URL.revokeObjectURL(url);
    return;
  }
  attachMedia(media, url);
}
export function attachMedia(media: Media, url: string) {
  sources.set(media, url);
  media.src = url;
}
// A MediaRecorder file reports no length until its end has been read once.
// A second element reads it so the replay itself stays where it is.
export function measure(src: string) {
  const probe = document.createElement("video");
  probe.muted = true;
  probe.preload = "metadata";
  return new Promise<number>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      const length = Number.isFinite(probe.duration) ? probe.duration : 0;
      probe.removeAttribute("src");
      probe.load();
      resolve(Math.round(length * 1000));
    };
    const timer = setTimeout(finish, 5000);
    probe.onerror = finish;
    probe.onloadedmetadata = () => {
      if (Number.isFinite(probe.duration)) finish();
      else probe.currentTime = 1e9;
    };
    probe.ondurationchange = () => {
      if (Number.isFinite(probe.duration)) finish();
    };
    probe.src = src;
  });
}
// A screenshot from the request column, shown at the size of the replay.
export function enlarge(src: string) {
  const screen = main.querySelector(".screen");
  if (!screen) return;
  screen.querySelector(".enlarged")?.remove();
  const close = el("button", "", screen);
  close.className = "enlarged";
  close.setAttribute("aria-label", "Close screenshot");
  el("img", "", close).src = src;
  close.onclick = () => close.remove();
  close.onkeydown = (event) => {
    if (event.key === "Escape") close.remove();
  };
  close.focus();
}
// While the replay is paused with a request open, the outline is the target
// chosen for that request and not whatever was under the pointer. A choice
// the reviewer is looking at in the list is outlined in its place.
export async function replay(
  ctx: Context,
  parent = main,
  focused: () => ReviewItem | undefined = () => undefined,
  previewed: () => Target | undefined = () => undefined,
) {
  const events = await ctx.events();
  const wrap = el("div", "", parent);
  wrap.className = "screen";
  const v = el("video", "", wrap);
  v.id = "replay";
  // The timeline below carries the controls.
  v.onclick = () => void (v.paused ? v.play() : v.pause());
  v.addEventListener("loadedmetadata", () =>
    wrap.style.setProperty("--ratio", v.videoWidth + " / " + v.videoHeight),
  );
  v.addEventListener("play", () => wrap.querySelector(".enlarged")?.remove());
  await loadMedia(ctx, v, "video.webm");
  if (!v.isConnected) return;
  const narration = el("audio", "", parent);
  try {
    await loadMedia(ctx, narration, "audio.webm");
  } catch (error) {
    narration.remove();
    problem("Audio unavailable. " + sentence(error));
  }
  if (narration.isConnected) {
    let silent = () => {};
    v.onplay = () => {
      narration.currentTime = v.currentTime;
      silent();
      void narration.play().catch(() => {
        silent = problem("Narration could not start. Pause and play again.");
      });
    };
    v.onpause = () => narration.pause();
    v.onseeked = () => {
      narration.currentTime = v.currentTime;
    };
  }
  const canvas = el("canvas", "", wrap);
  const mark = marker();
  // The chosen target as it was nearest this moment, within the reach a
  // request looks for its target in. Looked up again only when asked anew.
  let asked = "";
  let found: { rect: Rect; w: number; h: number } | undefined;
  function chosenAt(item: ReviewItem, now: number) {
    const picked = previewed() ?? chosen(item);
    const wanted = picked && identity(picked);
    const key = [item.id, wanted, item.page, Math.round(now)].join();
    if (key === asked) return found;
    asked = key;
    found = undefined;
    let best = Infinity;
    for (const e of events) {
      const away = Math.abs(e.ms - now);
      if (away > 2800 || away >= best || e.visual) continue;
      if (item.page && item.page !== e.page) continue;
      const match = [e.target, e.parent].find(
        (t) => t && identity(t) === wanted && t.rect.width && t.rect.height,
      );
      if (!match) continue;
      best = away;
      found = { rect: match.rect, w: e.w, h: e.h };
    }
    return found;
  }
  const draw = () => {
    if (!v.isConnected) return;
    const now = v.currentTime * 1000;
    const e = events.findLast((a) => a.ms <= now);
    if (e && v.videoWidth) {
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const c = canvas.getContext("2d")!;
      const item = v.paused ? focused() : undefined;
      const outline = item
        ? chosenAt(item, now)
        : e.target && { rect: e.target.rect, w: e.w, h: e.h };
      // What is outlined, for anyone reading the page and not the pixels.
      canvas.dataset.outline = outline ? JSON.stringify(outline.rect) : "";
      if (outline) {
        const { rect: r } = outline;
        c.save();
        onPage(c, outline);
        mark(c, () => c.rect(r.x, r.y, r.width, r.height));
        c.restore();
      }
      onPage(c, e);
      mark(c, () => c.arc(e.x, e.y, 8, 0, Math.PI * 2));
    }
    requestAnimationFrame(draw);
  };
  draw();
}
