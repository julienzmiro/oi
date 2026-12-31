import {
  rate,
  speechWindows,
  sourceSpan,
  unread,
  type SpeechWindow,
} from "./pauses.js";
// Each job has a dedicated worker so cancellation releases model memory.
async function load(semantic: boolean) {
  const { env, pipeline } = await import(
    new URL("./transformers.min.js", import.meta.url).href
  );
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.localModelPath = new URL("./models/", import.meta.url).href;
  env.useBrowserCache = false;
  env.backends.onnx.wasm.wasmPaths = new URL("./", import.meta.url).href;
  env.backends.onnx.wasm.numThreads = 1;
  // Whisper runs at full precision. Its 8-bit weights returned nothing for
  // quiet narration over room noise.
  return semantic
    ? pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
        device: "wasm",
        dtype: "q8",
      })
    : pipeline("automatic-speech-recognition", "Xenova/whisper-base.en", {
        device: "wasm",
        dtype: "fp32",
      });
}

// Compare the meaning of each remark with design feedback and neutral narration.
// Never feed page text to the model or generate wording on the reviewer's behalf.
const feedback = [
  "The text is hard to read against this background.",
  "The button looks oversized and takes up too much space.",
  "There isn't enough room between these elements.",
  "Something feels off about the layout here.",
  "Could we give the title more breathing room?",
  "These controls look uneven and cluttered.",
  "I don't like the way this section looks.",
  "This label is confusing and needs better wording.",
  "We don't need this element anymore.",
  "I'd prefer the old design.",
  "The page flickers and shifts when the pointer enters.",
  "This interaction is broken and doesn't work as expected.",
  "The transition feels slow and distracting.",
];
const narration = [
  "I am scrolling down the page.",
  "Let's look at the next example.",
  "I am moving my mouse over a button.",
  "Now I'll click this link and open the menu.",
  "I can see the pricing cards here.",
  "This is the title and this is the text below it.",
  "I like how this looks. Everything works fine.",
  "The spacing looks good to me.",
  "Here is the hover animation.",
  "I'm thinking about what to say next.",
  "Hello, testing my microphone.",
  "Thanks, that's all for today.",
];
async function classify(texts: string[]) {
  const model = await load(true);
  const vectors: number[][] = [];
  const all = [...feedback, ...narration, ...texts];
  for (let i = 0; i < all.length; i += 8) {
    const batch = all.slice(i, i + 8).map((s) => s.slice(0, 512));
    const output = await model(batch, { pooling: "mean", normalize: true });
    vectors.push(...output.tolist());
  }
  const boundary = feedback.length + narration.length;
  const scores = vectors.slice(boundary).map((vector) => {
    const all = vectors
      .slice(0, boundary)
      .map((other) => other.reduce((sum, x, i) => sum + x * vector[i], 0));
    return {
      positive: Math.max(...all.slice(0, feedback.length)),
      negative: Math.max(...all.slice(feedback.length)),
    };
  });
  return {
    labels: scores.map(
      ({ positive, negative }) =>
        positive >= 0.38 && positive - negative >= 0.06,
    ),
    // Clearly narration. A line between the two is neither, and can still
    // continue the request said just before it.
    asides: scores.map(
      ({ positive, negative }) =>
        negative >= 0.44 && negative - positive >= 0.1,
    ),
  };
}
// Transcribe one window of whole utterances at a time and place each line
// back on the recording's clock.
async function transcribe(samples: Float32Array) {
  const model = await load(false);
  const chunks: { text: string; timestamp: [number, number] }[] = [];
  const read = async (window: SpeechWindow) => {
    const length = window.audio.length / rate;
    const result = await model(window.audio, { return_timestamps: true });
    const lines: { text: string; timestamp?: unknown[] }[] = result.chunks
      ?.length
      ? result.chunks
      : [{ text: result.text }];
    const spans: [number, number][] = [];
    let cursor = 0;
    for (const { text, timestamp } of lines) {
      if (!text.trim()) continue;
      const [from, to] = timestamp ?? [];
      const start = typeof from === "number" ? Math.min(from, length) : cursor;
      cursor =
        typeof to === "number" ? Math.min(Math.max(to, start), length) : length;
      spans.push([start, cursor]);
      chunks.push({
        text,
        timestamp: sourceSpan(window.parts, start, cursor),
      });
    }
    return spans;
  };
  for (const window of speechWindows(samples))
    for (const skipped of unread(window, await read(window)))
      await read(skipped);
  chunks.sort((a, b) => a.timestamp[0] - b.timestamp[0]);
  return { text: chunks.map((c) => c.text.trim()).join(" "), chunks };
}
self.onmessage = async ({ data }) => {
  try {
    if (Array.isArray(data)) {
      self.postMessage(await classify(data));
      return;
    }
    self.postMessage(await transcribe(data));
  } catch {
    self.postMessage({ error: "On-device model unavailable." });
  }
};
export {};
