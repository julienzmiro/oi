import { button, el } from "./ui.js";

const stamp = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return (
    Math.floor(seconds / 60) +
    ":" +
    String(seconds % 60).padStart(2, "0") +
    "." +
    Math.floor((ms % 1000) / 100)
  );
};

function once(video: HTMLVideoElement, name: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const stop = new AbortController();
    const end = (fn: () => void) => () => {
      stop.abort();
      fn();
    };
    const fail = end(() => reject(Error("Video unavailable")));
    video.addEventListener(name, end(resolve), { signal: stop.signal });
    video.addEventListener("error", fail, { signal: stop.signal });
    signal.addEventListener("abort", fail, { signal: stop.signal });
  });
}

// A second element reads the frames so the replay stays where it is.
async function draw(
  src: string,
  times: number[],
  frames: HTMLCanvasElement[],
  signal: AbortSignal,
) {
  const probe = document.createElement("video");
  probe.muted = true;
  try {
    const ready = once(probe, "loadeddata", signal);
    probe.src = src;
    await ready;
    for (const [i, ms] of times.entries()) {
      const done = once(probe, "seeked", signal);
      probe.currentTime = ms / 1000;
      await done;
      const canvas = frames[i]!;
      canvas.width = 360;
      canvas.height = Math.round(
        (360 * probe.videoHeight) / (probe.videoWidth || 1),
      );
      canvas.getContext("2d")!.drawImage(probe, 0, 0, 360, canvas.height);
    }
  } catch {
    // Closed, or the recording cannot be read. The replay still picks a frame.
  } finally {
    probe.removeAttribute("src");
    probe.load();
  }
}

// Choosing the moment a request's screenshot shows. Frames from around the
// request sit above the timeline. The replay shows the one that will be used,
// so scrubbing or stepping picks any moment between them. Returns its close.
export function framePicker(
  timeline: Element,
  v: HTMLVideoElement,
  on: {
    from: number;
    to: number;
    at: number;
    picked: boolean;
    use: (ms: number | undefined) => void;
  },
) {
  const controller = new AbortController();
  const { signal } = controller;
  const bar = document.createElement("div");
  bar.className = "frames";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Choose screenshot");
  timeline.before(bar);
  const close = () => {
    controller.abort();
    bar.remove();
  };
  const now = () => Math.round(v.currentTime * 1000);
  const seek = (ms: number) => {
    v.pause();
    v.currentTime = Math.max(0, ms) / 1000;
  };
  const strip = el("div", "", bar);
  strip.className = "strip";
  const span = Math.max(0, on.to - on.from);
  const count = Math.max(2, Math.min(12, Math.floor(span / 250) + 1));
  const times = Array.from({ length: count }, (_, i) =>
    Math.round(on.from + (span * i) / (count - 1)),
  );
  const frames = times.map((ms) => {
    const frame = el("button", "", strip);
    frame.className = "frame";
    frame.setAttribute("aria-label", "Frame at " + stamp(ms));
    frame.onclick = () => seek(ms);
    const canvas = el("canvas", "", frame);
    el("span", stamp(ms), frame);
    return canvas;
  });
  const row = el("div", "", bar);
  row.className = "row";
  const step = (label: string, name: string, by: number) => {
    const b = button(label, () => seek(now() + by), row, "oi-button quiet sm");
    b.setAttribute("aria-label", name);
  };
  step("‹ 0.1 s", "Back 0.1 seconds", -100);
  step("0.1 s ›", "Forward 0.1 seconds", 100);
  const time = el("span", "", row);
  time.className = "time oi-time";
  button(
    "Use this frame",
    () => {
      const ms = now();
      close();
      on.use(ms);
    },
    row,
    "oi-button sm",
  );
  if (on.picked)
    button(
      "Use automatic",
      () => {
        close();
        on.use(undefined);
      },
      row,
      "oi-button quiet sm",
    );
  button("Cancel", close, row, "oi-button quiet sm");
  const mark = () => {
    const ms = now();
    time.textContent = stamp(ms);
    let near = 0;
    for (const [i, t] of times.entries())
      if (Math.abs(t - ms) < Math.abs(times[near]! - ms)) near = i;
    for (const [i, canvas] of frames.entries())
      canvas.parentElement!.setAttribute("aria-current", String(i === near));
    // Keep the frame nearest the playhead in view as the strip scrolls.
    if (near !== shown) {
      shown = near;
      const frame = frames[near]!.parentElement!;
      strip.scrollLeft =
        frame.offsetLeft - (strip.clientWidth - frame.offsetWidth) / 2;
    }
  };
  let shown = -1;
  for (const name of ["timeupdate", "seeking", "seeked"])
    v.addEventListener(name, mark, { signal });
  seek(on.at);
  mark();
  // The picker opens below the replay, which may be scrolled out of view.
  bar.scrollIntoView({ block: "nearest" });
  void draw(v.src, times, frames, signal);
  return close;
}
