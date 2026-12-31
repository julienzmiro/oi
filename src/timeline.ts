import { button, el, icon } from "./ui.js";

export const clock = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
};
type Pin = { ms: number; blank: boolean };
const gap = 26;

// The replay controls: a track to seek on, above a lane with one numbered pin
// per request. Hovering a free spot in the lane offers a new request there,
// and Enter on the track adds one at the playhead.
export function timeline(
  parent: Element,
  v: HTMLVideoElement,
  on: {
    extent: () => number;
    select: (index: number) => void;
    add: (ms?: number) => unknown;
  },
) {
  const bar = el("div", "", parent);
  bar.className = "timeline";
  const play = button(
    "",
    () => (v.paused ? v.play() : v.pause()),
    bar,
    "oi-button icon",
  );
  const mark = icon("play", play);
  const time = el("span", "", bar);
  time.className = "time oi-time";
  const track = el("div", "", bar);
  track.className = "track";
  track.tabIndex = 0;
  track.setAttribute("role", "slider");
  track.setAttribute("aria-label", "Recording position");
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-keyshortcuts", "Enter");
  track.setAttribute("aria-description", "Enter adds a request here");
  const fill = el("div", "", track);
  fill.className = "fill";
  const head = el("div", "", track);
  head.className = "head";
  const lane = el("div", "", bar);
  lane.className = "pins";
  lane.title = "Add a request here";
  const ghost = el("span", "+", lane);
  ghost.className = "ghost oi-pin sm";
  ghost.hidden = true;
  ghost.setAttribute("aria-hidden", "true");
  let pins: Pin[] = [];
  let current = -1;
  const length = () =>
    Math.max(
      Number.isFinite(v.duration) ? v.duration * 1000 : 0,
      on.extent(),
      v.currentTime * 1000,
      ...pins.map((p) => p.ms),
      1,
    );
  function paint() {
    const total = length();
    const now = v.currentTime * 1000;
    const share = Math.min(1, now / total) * 100 + "%";
    fill.style.width = head.style.left = share;
    time.textContent = clock(now) + " / " + clock(total);
    track.setAttribute("aria-valuemax", String(Math.round(total / 1000)));
    track.setAttribute("aria-valuenow", String(Math.round(now / 1000)));
    track.setAttribute("aria-valuetext", time.textContent);
    const state = v.paused ? "play" : "pause";
    if (mark.getAttribute("name") !== state) mark.setAttribute("name", state);
    play.setAttribute("aria-label", v.paused ? "Play" : "Pause");
  }
  for (const name of [
    "timeupdate",
    "seeking",
    "durationchange",
    "play",
    "pause",
    "loadedmetadata",
  ])
    v.addEventListener(name, paint);
  const tick = () => {
    if (!bar.isConnected) return;
    if (!v.paused) paint();
    requestAnimationFrame(tick);
  };
  tick();
  const seek = (ms: number) => {
    v.currentTime = Math.max(0, ms) / 1000;
    paint();
  };
  const at = (event: MouseEvent, node: Element) => {
    const box = node.getBoundingClientRect();
    const share = (event.clientX - box.left) / (box.width || 1);
    return Math.round(Math.min(1, Math.max(0, share)) * length());
  };
  track.onpointerdown = (event) => {
    track.setPointerCapture(event.pointerId);
    seek(at(event, track));
  };
  track.onpointermove = (event) => {
    if (track.hasPointerCapture(event.pointerId)) seek(at(event, track));
  };
  track.onkeydown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) void on.add();
      return;
    }
    const step = event.shiftKey ? 5000 : 1000;
    const now = v.currentTime * 1000;
    const next =
      event.key === "ArrowLeft"
        ? now - step
        : event.key === "ArrowRight"
          ? Math.min(now + step, length())
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? length()
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    seek(next);
  };
  lane.onpointermove = (event) => {
    ghost.hidden = event.target !== lane;
    ghost.style.left = event.clientX - lane.getBoundingClientRect().left + "px";
  };
  lane.onpointerleave = () => (ghost.hidden = true);
  lane.onclick = (event) => {
    if (event.target !== lane) return;
    ghost.hidden = true;
    void on.add(at(event, lane));
  };
  // Pins keep their order in the review. Close ones are nudged apart.
  function layout() {
    const buttons = [...lane.querySelectorAll("button")];
    while (buttons.length > pins.length) buttons.pop()!.remove();
    while (buttons.length < pins.length) {
      const index = buttons.length;
      const pin = el("button", String(index + 1), lane);
      pin.className = "pin oi-pin sm";
      pin.onclick = () => on.select(index);
      buttons.push(pin);
    }
    const width = lane.clientWidth;
    const total = length();
    let edge = -Infinity;
    for (const index of pins.map((_, i) => i).sort(byTime)) {
      const { ms, blank } = pins[index]!;
      const pin = buttons[index]!;
      edge = Math.max((ms / total) * width, edge + gap);
      pin.style.left = edge + "px";
      pin.setAttribute("aria-label", "Request " + (index + 1));
      pin.title = "Request " + (index + 1) + (blank ? " · blank" : "");
      pin.toggleAttribute("data-blank", blank);
      pin.setAttribute("aria-current", String(index === current));
      pin.classList.toggle("current", index === current);
    }
    paint();
  }
  const byTime = (a: number, b: number) => pins[a]!.ms - pins[b]!.ms || a - b;
  new ResizeObserver(layout).observe(lane);
  v.addEventListener("durationchange", layout);
  paint();
  return {
    layout,
    render(next: Pin[], selected: number) {
      pins = next;
      current = selected;
      layout();
    },
  };
}
