import { targeted } from "./target.js";
import { intent, motionKind, suggestions } from "./grouping.js";
export { targeted, motionKind, suggestions };
import {
  object,
  segmentsOf,
  type Segment,
  type CaptureEvent,
} from "./contracts.js";
export type { Segment };

async function runModel(
  input: Float32Array<ArrayBuffer> | string[],
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const worker = new Worker(new URL("./inference.js", import.meta.url), {
    type: "module",
  });
  let timer: number | undefined;
  let cancel: (() => void) | undefined;
  try {
    return await new Promise<unknown>((resolve, reject) => {
      cancel = () => reject(signal?.reason);
      signal?.addEventListener("abort", cancel, { once: true });
      timer = window.setTimeout(
        () =>
          reject(
            Error("On-device processing timed out. Try a shorter recording."),
          ),
        180000,
      );
      worker.onerror = () => reject(Error("On-device model failed to load."));
      worker.onmessage = ({ data }) =>
        data?.error
          ? reject(Error("On-device model unavailable."))
          : resolve(data);
      worker.postMessage(input, Array.isArray(input) ? [] : [input.buffer]);
    });
  } finally {
    if (cancel) signal?.removeEventListener("abort", cancel);
    window.clearTimeout(timer);
    worker.terminate();
  }
}

// Whisper can return usable text without a completed timestamp pair.
export function timedSpeech(result: unknown, duration: number): Segment[] {
  if (!object(result)) throw Error("Invalid speech result.");
  const limit = Math.round(duration * 1000);
  const segments: Segment[] = [];
  const clamp = (seconds: unknown, fallback: number) =>
    typeof seconds === "number" && Number.isFinite(seconds)
      ? Math.max(0, Math.min(limit, Math.round(seconds * 1000)))
      : fallback;
  if (Array.isArray(result.chunks))
    for (const chunk of result.chunks) {
      if (
        !object(chunk) ||
        typeof chunk.text !== "string" ||
        !chunk.text.trim()
      )
        continue;
      const [start, end] = Array.isArray(chunk.timestamp)
        ? chunk.timestamp
        : [];
      const startMs = clamp(start, segments.at(-1)?.endMs ?? 0);
      segments.push({
        startMs,
        endMs: Math.max(startMs, clamp(end, limit)),
        text: chunk.text.trim(),
      });
    }
  const full = typeof result.text === "string" ? result.text.trim() : "";
  if (!segments.length && full)
    segments.push({ startMs: 0, endMs: limit, text: full });
  return segmentsOf(segments);
}
export async function transcribe(
  audio: ArrayBuffer,
  signal?: AbortSignal,
): Promise<Segment[]> {
  const ctx = new OfflineAudioContext(1, 1, 16000);
  const samples = await ctx.decodeAudioData(audio);
  return timedSpeech(
    await runModel(samples.getChannelData(0).slice(), signal),
    samples.duration,
  );
}
export async function localSuggestions(
  segments: Segment[],
  events: CaptureEvent[],
  signal?: AbortSignal,
) {
  const uncertain = segments.filter((s) => intent(s.text) === "unknown");
  const selected = new Set<Segment>();
  const asides = new Set<Segment>();
  let fallback = false;
  if (uncertain.length) {
    try {
      const result = await runModel(
        uncertain.map((s) => s.text),
        signal,
      );
      if (
        !object(result) ||
        !Array.isArray(result.labels) ||
        result.labels.length !== uncertain.length ||
        !result.labels.every((v) => typeof v === "boolean") ||
        !Array.isArray(result.asides) ||
        result.asides.length !== uncertain.length
      )
        throw Error("Invalid feedback scores");
      result.labels.forEach((yes, i) => {
        if (yes) selected.add(uncertain[i]);
      });
      result.asides.forEach((yes, i) => {
        if (yes === true) asides.add(uncertain[i]);
      });
    } catch {
      signal?.throwIfAborted();
      fallback = true;
    }
  }
  return { items: suggestions(segments, events, selected, asides), fallback };
}
