import { showRecording } from "./action.js";
import {
  askDelete,
  confirmed,
  problem,
  progress,
  sentence,
  button,
  back,
  el,
  icon,
} from "./ui.js";
import { recordings, reviewContext, type Context } from "./client.js";
import { object, isEvent } from "./contracts.js";
import { openReview } from "./editor.js";
import { CaptureWriter } from "./library.js";
import { probe } from "./probe.js";
export async function record(tabId: number) {
  // The recording tab carries no wordmark. Its title names it.
  document.querySelector(".masthead")?.remove();
  const selfId = (await chrome.tabs.getCurrent())!.id!;
  let id = "";
  let ctx: Context;
  const cleanup: (() => void)[] = [];
  function listen<T extends (...args: any[]) => unknown>(
    event: { addListener(fn: T): void; removeListener(fn: T): void },
    fn: T,
  ) {
    event.addListener(fn);
    cleanup.push(() => event.removeListener(fn));
  }

  const streams: MediaStream[] = [],
    recorders: MediaRecorder[] = [];
  const leave = () => {
    // An unloading page cannot finish a checkpoint. Keep the last committed pair.
    for (const recorder of recorders) recorder.ondataavailable = null;
    for (const dispose of cleanup.splice(0)) dispose();
    for (const stream of streams)
      for (const track of stream.getTracks()) track.stop();
  };
  window.addEventListener("pagehide", leave, { once: true });
  cleanup.push(() => window.removeEventListener("pagehide", leave));
  let writer: CaptureWriter;
  let stopped = false,
    start = 0;
  let gap = "";
  // The line that says a recording is starting or running, and a warning
  // shown during it. Both give way to the result of stopping.
  let line = progress("Starting…");
  let warned = () => {};
  const target = { tabId };
  const inject = () =>
    chrome.scripting.executeScript({ target, func: probe, args: [id] });
  async function stop(reason = "", remove = false) {
    if (stopped) return;
    stopped = true;
    line.done();
    warned();
    for (const dispose of cleanup.splice(0)) dispose();
    try {
      const done = recorders.map(
        (r) =>
          new Promise<void>((resolve) => {
            if (r.state === "inactive") return resolve();
            r.onstop = () => resolve();
            r.stop();
          }),
      );
      streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
      await showRecording(false);
      await chrome.storage.session.remove("owner");
      await chrome.scripting
        .executeScript({
          target,
          func: () => (window as any).oiComputerCleanup?.(),
        })
        .catch(() => {});
      await chrome.tabs.update(selfId, { active: true });
      history.replaceState(null, "", "review.html");
      await Promise.all(done);
      await writer?.drain();
      if (remove) {
        await ctx.remove();
        return back();
      }
      if (id && start) {
        const warning = await writer.finish(
          [reason, gap].filter(Boolean).join(" "),
        );
        if (warning) problem(warning);
        else confirmed("Stopped");
        await openReview(ctx, !writer.failure);
      } else {
        if (id) await ctx.remove();
        problem(reason || "Recording could not start.");
        button("Setup and retry", () => chrome.runtime.openOptionsPage());
      }
    } catch (e) {
      problem(
        "Capture interrupted. Check available storage. Open Reviews to recover committed data. " +
          sentence(e),
      );
      button("All reviews", back);
    }
  }
  try {
    if (await chrome.storage.session.get("owner").then((data) => data.owner))
      return back();
    await chrome.storage.session.set({ owner: selfId });
    const tab = await chrome.tabs.get(tabId);
    const origin = new URL(tab.url!).origin;
    // The page as the reviewer knows it, without its scheme.
    const host = new URL(origin).host;
    id = await recordings.create(origin);
    ctx = reviewContext(id);
    writer = new CaptureWriter(id, () => void stop("Capture interrupted."));
    const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    streams.push(mic);
    const captureTab = async () => {
      // An ID works for one attempt.
      const streamId = await chrome.tabCapture.getMediaStreamId({
        targetTabId: tabId,
      });
      return navigator.mediaDevices.getUserMedia({
        video: {
          mandatory: {
            chromeMediaSource: "tab",
            chromeMediaSourceId: streamId,
          },
        } as MediaTrackConstraints,
      });
    };
    // On a busy computer Chrome can give up waiting for the tab's first frame,
    // which it reports as an AbortError. Nothing is recorded yet, so try again.
    const video = await captureTab().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError")
        return captureTab();
      throw error;
    });
    streams.push(video);
    listen(chrome.runtime.onMessage, (m, s, reply) => {
      if (!object(m)) return;
      if (m.stop && s.id === chrome.runtime.id && !s.tab && !stopped) {
        reply(true);
        void stop();
        return;
      }
      if (
        !stopped &&
        m.id === id &&
        s.tab?.id === tabId &&
        s.frameId === 0 &&
        s.origin === origin &&
        start
      ) {
        if (!object(m.event) || typeof m.event.time !== "number") return;
        const { time, ...e } = m.event;
        const sample = { ...e, ms: Math.max(0, time - start) };
        if (isEvent(sample)) writer.sample(sample);
      }
    });
    listen(chrome.tabs.onUpdated, (tid, change) => {
      if (tid !== tabId || stopped) return;
      if (change.status === "loading" && !change.url)
        chrome.tabs.get(tabId).then((t) => {
          if (!t.url || new URL(t.url).origin !== origin)
            void stop("Page access lost or origin changed.");
        });
      if (change.url && new URL(change.url).origin !== origin)
        void stop("Origin changed. Check the end of the recording.");
      else if (change.status === "loading") {
        gap = "Navigation · possible interaction gap";
        warned();
        warned = problem(gap);
      } else if (change.status === "complete")
        inject().catch(() => stop("Page access lost."));
    });
    listen(chrome.tabs.onRemoved, (tid) => {
      if (tid === tabId) void stop("Tab closed.");
    });
    for (const s of streams) {
      const type = s === mic ? "audio" : "video";
      const r = new MediaRecorder(s, { mimeType: type + "/webm" });
      r.ondataavailable = (e) => writer.append(type, e.data);
      r.onerror = () => stop("Recorder error");
      s.getTracks().forEach(
        (t) => (t.onended = () => stop("Capture interrupted")),
      );
      recorders.push(r);
    }
    start = Date.now();
    recorders.forEach((r) => r.start(1000));
    await inject();
    await chrome.tabs.update(tabId, { active: true });
    await showRecording(true);
    document.title = "● Recording · " + host;
    line.done();
    // One block: the recording bar with the elapsed time and Stop, what is
    // recorded and what to do. Stop is the only red control.
    const block = el("section");
    block.className = "recording";
    const row = el("div", "", block);
    row.className = "row";
    const bar = el("div", "", row);
    bar.className = "oi-recbar oi-inverse";
    el("span", "", bar).className = "oi-recdot";
    // Elapsed time only. A level meter needs an AudioContext on the
    // microphone, which disturbed capture on a real input device, and the
    // size of the saved audio does not tell speech from room noise.
    const clock = el("strong", "0:00", bar);
    clock.className = "time";
    button("Stop", () => stop(), bar, "oi-button danger pill stop").prepend(
      icon("stop"),
    );
    clock.setAttribute("aria-label", "Elapsed time");
    // Asked in the words used for deleting a review. It is the same act.
    button(
      "Discard",
      async () => {
        if (await askDelete()) await stop("", true);
      },
      row,
      "oi-button quiet",
    );
    const device = mic
      .getAudioTracks()[0]
      ?.label.replace(/^Default - /, "")
      .trim();
    el("p", "Recording " + host + " · " + (device || "Microphone"), block).id =
      "recorded";
    el(
      "p",
      "Go back to your page, point at what you want changed and say it out loud. Keep this tab open. Click the Oi computer icon or Stop here when you are done.",
      block,
    ).className = "muted";
    const tick = setInterval(() => {
      const seconds = Math.floor((Date.now() - start) / 1000);
      clock.textContent =
        Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
      document.title = "● " + clock.textContent + " · " + host;
    }, 250);
    cleanup.push(() => {
      clearInterval(tick);
      block.remove();
      // A question about discarding is moot once the recording has stopped.
      document.querySelector("dialog")?.close();
      // The review opens in this tab, which is no longer recording.
      document.title = "Oi computer";
    });
  } catch (e) {
    await stop(
      "The recording could not start. Check microphone access and click the Oi computer icon on your page again. " +
        sentence(e),
    );
  }
}
