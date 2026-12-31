// Split 16 kHz narration at its pauses so each model window holds whole
// utterances. Stitching fixed 30 second chunks lost the words at every seam.
export const rate = 16000;
const frame = 480;
const limit = 28 * rate;
export type Part = { from: number; at: number; length: number };
export type SpeechWindow = { audio: Float32Array; parts: Part[] };

function levels(samples: Float32Array) {
  const level = new Float32Array(Math.floor(samples.length / frame));
  for (let i = 0; i < level.length; i++) {
    let sum = 0;
    for (let j = i * frame; j < (i + 1) * frame; j++)
      sum += samples[j] * samples[j];
    level[i] = 10 * Math.log10(sum / frame + 1e-12);
  }
  return level;
}

// Sample ranges louder than the room, padded so quiet word edges survive.
function regions(level: Float32Array) {
  const sorted = Float32Array.from(level).sort();
  const at = (q: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? -120;
  const loud = at(0.98);
  const threshold = Math.max(at(0.1) + 8, loud - 30, -70);
  // In frames of 30 ms: the pause that ends a region, the half second kept
  // on each side so Whisper still hears a pause and breaks the line there,
  // and the shortest sound kept, which drops clicks and key presses.
  const hang = 17;
  const pad = 17;
  const least = 3;
  const found: [number, number][] = [];
  let start = -1;
  let last = -1;
  let active = 0;
  const close = () => {
    if (start >= 0 && active >= least) {
      const from = Math.max(0, start - pad) * frame;
      const to = Math.min(level.length, last + 1 + pad) * frame;
      const previous = found.at(-1);
      if (previous && from <= previous[1]) previous[1] = to;
      else found.push([from, to]);
    }
    start = -1;
    active = 0;
  };
  for (let i = 0; i < level.length; i++) {
    if (level[i] > threshold) {
      if (start < 0) start = i;
      last = i;
      active++;
    } else if (start >= 0 && i - last > hang) close();
  }
  close();
  return { found, loud };
}

// Cut a span longer than one window at its quietest recent moment.
function pieces(span: [number, number], level: Float32Array) {
  const out: [number, number][] = [];
  let [from, to] = span;
  while (to - from > limit) {
    let cut = from + limit;
    let low = Infinity;
    const end = Math.floor(cut / frame);
    for (let f = end - Math.floor((5 * rate) / frame); f < end; f++)
      if (level[f] < low) {
        low = level[f];
        cut = f * frame;
      }
    out.push([from, cut]);
    from = cut;
  }
  out.push([from, to]);
  return out;
}

// Pack speech into windows of at most 28 seconds with long pauses shortened.
// Each part remembers where it came from so times map back to the recording.
export function speechWindows(samples: Float32Array): SpeechWindow[] {
  const level = levels(samples);
  const { found, loud } = regions(level);
  // Quiet narration over steady noise can hide from the level test.
  // Transcribe everything then, unless the recording is silent.
  const spans: [number, number][] =
    found.length || loud < -65 ? found : [[0, samples.length]];
  const groups: Part[][] = [];
  let length = 0;
  for (const [from, to] of spans.flatMap((span) => pieces(span, level))) {
    if (!groups.length || length + to - from > limit) {
      groups.push([]);
      length = 0;
    }
    groups.at(-1)!.push({ from, at: length, length: to - from });
    length += to - from;
  }
  return groups.map((parts) => {
    const end = parts.at(-1)!;
    const audio = new Float32Array(end.at + end.length);
    for (const p of parts)
      audio.set(samples.subarray(p.from, p.from + p.length), p.at);
    return { audio, parts };
  });
}

// A span of seconds in a packed window to seconds in the recording. Whisper
// puts the boundary between two lines anywhere in the second around a pause,
// so a line ends before a pause it only just crosses and starts after it.
export function sourceSpan(
  parts: Part[],
  start: number,
  stop: number,
): [number, number] {
  const a = Math.round(start * rate);
  const b = Math.round(stop * rate);
  const early = 0.6 * rate;
  const late = rate;
  let first = parts[0];
  let last = parts[0];
  for (const p of parts) {
    if (p.at <= a + early) first = p;
    if (p.at + late < b) last = p;
  }
  // A short line right after a pause stays in its own part.
  if (last.at < first.at) last = first;
  const inside = (p: Part, t: number) =>
    p.from + Math.min(p.length, Math.max(0, t - p.at));
  const from = a - first.at < late ? first.from : inside(first, a);
  return [from / rate, Math.max(from, inside(last, b)) / rate];
}

// Utterances that got no line, each as its own window. With its padding an
// utterance of half a second lasts 1.5 seconds.
// Whisper sometimes skips one when several share a window.
export function unread(
  { audio, parts }: SpeechWindow,
  spans: [number, number][],
): SpeechWindow[] {
  if (parts.length < 2) return [];
  const covered = (p: Part) =>
    spans.reduce(
      (sum, [a, b]) =>
        sum +
        Math.max(
          0,
          Math.min(b * rate, p.at + p.length) - Math.max(a * rate, p.at),
        ),
      0,
    );
  return parts
    .filter((p) => p.length >= 1.5 * rate && covered(p) < p.length / 2)
    .map((p) => ({
      audio: audio.slice(p.at, p.at + p.length),
      parts: [{ from: p.from, at: 0, length: p.length }],
    }));
}
