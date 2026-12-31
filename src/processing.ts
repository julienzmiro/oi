import { main } from "./ui.js";
import { type Context, processing } from "./client.js";
import { type Segment } from "./contracts.js";
import { transcribe, localSuggestions, targeted } from "./speech.js";
import { resolve } from "./target.js";
async function framesAt(segments: Segment[], signal?: AbortSignal) {
  const v = document.createElement("video");
  v.src = main.querySelector<HTMLVideoElement>("#replay")!.src;
  const canvas = document.createElement("canvas");
  const frames: string[] = [];
  try {
    for (const segment of segments.slice(0, 6)) {
      signal?.throwIfAborted();
      await new Promise<void>((ok, fail) => {
        const cleanup = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
          v.onloadedmetadata = v.onseeked = v.onerror = null;
        };
        const abort = () => {
          cleanup();
          fail(
            signal?.reason ??
              Error("Frame unavailable. Replay the video and retry."),
          );
        };
        const timer = setTimeout(abort, 5000);
        signal?.addEventListener("abort", abort, { once: true });
        v.onerror = abort;
        v.onseeked = () => {
          cleanup();
          ok();
        };
        const seek = () => {
          v.currentTime = segment.startMs / 1000;
        };
        if (v.readyState >= HTMLMediaElement.HAVE_METADATA) seek();
        else v.onloadedmetadata = seek;
      });
      canvas.width = Math.min(1024, v.videoWidth);
      canvas.height = Math.round((v.videoHeight * canvas.width) / v.videoWidth);
      canvas.getContext("2d")!.drawImage(v, 0, 0, canvas.width, canvas.height);
      frames.push(canvas.toDataURL("image/jpeg", 0.8).split(",")[1]);
    }
    return frames;
  } finally {
    v.removeAttribute("src");
    v.load();
  }
}
export async function infer(
  ctx: Context,
  asr: "Local" | "OpenAI" = "Local",
  extract: "Local" | "OpenAI" | "Anthropic" = "Local",
  signal?: AbortSignal,
  say: (stage: string) => void = () => {},
) {
  // A provider that the recording is sent to is named. This device is not.
  const by = (name: string) => (name === "Local" ? "…" : " with " + name + "…");
  say("Transcribing" + by(asr));
  const url = await ctx.file("audio.webm");
  try {
    const audio = await (await fetch(url)).blob();
    const segments: Segment[] =
      asr === "Local"
        ? await transcribe(await audio.arrayBuffer(), signal)
        : await processing.transcribe(audio, signal);
    signal?.throwIfAborted();
    const events = await ctx.events();
    say("Drafting requests" + by(extract));
    const { items, fallback } =
      extract === "Local"
        ? await localSuggestions(segments, events, signal)
        : {
            fallback: false,
            items: resolve(
              await processing.extract(
                extract,
                segments,
                await framesAt(segments, signal),
                signal,
              ),
            ).map((i) => targeted(i, events)),
          };
    signal?.throwIfAborted();
    await ctx.suggest(segments, items);
    // What to tell the reviewer, and whether it is a problem to keep in view.
    return !segments.length
      ? {
          problem:
            "No speech recognized. Replay the audio or retry transcription.",
        }
      : fallback
        ? {
            problem:
              "Semantic analysis unavailable. Check the transcript and any rule-based suggestions.",
          }
        : {
            done: items.length
              ? "Check the suggested requests against the recording."
              : "Speech recognized. Choose a line in Transcript to turn it into a request.",
          };
  } finally {
    URL.revokeObjectURL(url);
  }
}
