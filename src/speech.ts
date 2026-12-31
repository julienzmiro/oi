import { targeted } from "./target.js";
export { targeted };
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
const motion =
  /\b(hover(?:ing|s)?|jump(?:s|ing|y)?|shift(?:s|ing)?|moves|moving|animation|transition|flicker(?:s|ing)?|jitter(?:s|y)?|bounce(?:s)?)\b/i;
export function motionKind(text: string) {
  return motion.test(text) ? "motion" : "static";
}
const cancel =
  /\b(leave (that|this) (one )?alone|never ?mind|cancel that|scratch that|ignore (that|my last request))\b/i;
const navigation =
  /^(?:okay[,.]? |now |so )*(?:i(?:'m| am| will|'ll) |let's )?(?:scroll(?:ing)?|click(?:ing)?|mov(?:e|ing) on|go(?:ing)? (?:to|on to) the next|hover(?:ing)? over)\b/i;
const action =
  /\b(make|keep|stop|fix|change|remove|add|increase|decrease|replace|move(?!\s+on\b)|reduce|prevent|resize|align|should|avoid|get rid of|go back to the (?:old|previous)|bring back)\b/i;
const observation =
  /\b(too (?:big|small|large|tight|wide|narrow|dark|light|slow|fast|much|little|close|far|busy|long|short)|cramped|crowded|misaligned|hard to (?:read|see|find)|not (?:really )?sure about|doesn't (?:work|line up)|jumps?|flickers?|shifts?|would (?:like|prefer)|i'd (?:like|prefer))\b/i;
function intent(text: string) {
  const line = text.replaceAll("’", "'").trim();
  if (cancel.test(line)) return "cancel";
  if (
    /^\[.*\]$|^\(.*\)$|^(?:thanks?|thank you|testing|hello)[.! ]*$/i.test(line)
  )
    return "ignore";
  if (
    action.test(line) &&
    !/\b(?:no need to|don't|do not) (?:change|remove|move|add)\b/i.test(line)
  )
    return "request";
  if (observation.test(line)) return "request";
  if (navigation.test(line) || /\b(?:don't|do not) change\b/i.test(line))
    return "ignore";
  return "unknown";
}
// A line that goes on about the request said just before it: it starts by
// linking back to it, or at least is not filler, approval or narration.
const linking =
  /^(?:and|or|but|so that|because|since|like|just like|maybe|perhaps|i think|i guess|i mean|it (?:would|could|should)|we (?:would|could)|that (?:would|could)|something|a bit|kind of|sort of|for example|with|without|in the same|the same|similar)\b/i;
const filler =
  /^(?:(?:okay|ok|um+|uh+|all ?right|yeah|yes|no|cool|nice|great|good|well|so|now)[,.! ]*)+$|^(?:(?:okay|ok|um+|uh+|all ?right|well|so|now)[,. ]+)*(?:let's see|let me|what else|next|moving on)\b|^(?:and |then |and then )?(?:now|next)\b|\b(?:looks?|works?) (?:really |pretty )?(?:good|great|fine|nice)\b|\bi (?:really |quite )?like\b/i;
function continues(segment: Segment, asides: Set<Segment>) {
  const line = segment.text.replaceAll("’", "'").trim();
  if (intent(line) !== "unknown" || filler.test(line)) return false;
  return linking.test(line) || !asides.has(segment);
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

export function suggestions(
  segments: Segment[],
  events: CaptureEvent[],
  selected = new Set<Segment>(),
  asides = new Set<Segment>(),
) {
  const items: ReturnType<typeof targeted>[] = [];
  for (const [index, segment] of segments.entries()) {
    const { text, startMs, endMs } = segment;
    const kind = intent(text);
    if (kind === "cancel") {
      items.pop();
      continue;
    }
    const previous = segments[index - 1];
    if (kind !== "request" && !selected.has(segment)) {
      // The reviewer often explains a request in the lines after it. Those
      // carry no request words of their own, so keep them with the request
      // while they follow it without a long pause.
      const last = items.at(-1);
      if (
        last &&
        previous &&
        last.endMs === previous.endMs &&
        startMs - previous.endMs < 2500 &&
        continues(segment, asides)
      )
        items[items.length - 1] = targeted(
          {
            startMs: last.startMs,
            endMs,
            quote: last.quote + " " + text,
            request: last.request + " " + text,
            kind: last.kind,
            hint: "",
            reference: "",
          },
          events,
        );
      continue;
    }
    const next = segments[index + 1];
    const context = (s: Segment) =>
      /^(see|notice|watch|look)\b/i.test(s.text) && motion.test(s.text);
    if (
      context(segment) &&
      next &&
      next.startMs - endMs < 1500 &&
      motion.test(next.text) &&
      intent(next.text) === "request"
    )
      continue;
    const includeContext =
      motion.test(text) &&
      previous &&
      startMs - previous.endMs < 1500 &&
      context(previous);
    if (
      /^actually[,\s]+(?:instead\b|make (?:it|that)\b|change (?:it|that) to\b)/i.test(
        text,
      ) &&
      previous &&
      startMs - previous.endMs < 2500 &&
      items.at(-1)?.endMs === previous.endMs
    )
      items.pop();
    items.push(
      targeted(
        {
          startMs: includeContext ? previous.startMs : startMs,
          endMs,
          quote: includeContext ? previous.text + " " + text : text,
          request: text,
          kind: motionKind(text),
          hint: "",
          reference: "",
        },
        events,
      ),
    );
  }
  return items;
}
