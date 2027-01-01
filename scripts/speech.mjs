// Real, local ONNX pipelines, synthetic voices and an offline disposable profile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { chromium } from "playwright";
const root = process.cwd();
assert.equal(root, process.env.OI_COMPUTER_ROOT);
assert.equal(root, process.env.HOME);
assert.match(root, /^\/private\/tmp\/oi-computer\.\w+$/);
const path = root + "/dist";
const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  args: ["--load-extension=" + path, "--disable-extensions-except=" + path],
});
try {
  await ctx.setOffline(true);
  const worker =
    ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  const p = ctx.pages()[0];
  await p.goto(new URL("review.html", worker.url()).href);
  for (const text of [
    "I want to change the hover animation so it doesn't jump like that.",
    "Change this hover animation so it doesn't jump.",
  ]) {
    execFileSync("say", ["-v", "Samantha", "-o", "voice.aiff", text]);
    const audio = execFileSync(ffmpeg.path, [
      "-loglevel",
      "error",
      "-i",
      "voice.aiff",
      "-af",
      "adelay=300,apad=pad_dur=0.6",
      "-c:a",
      "libopus",
      "-f",
      "webm",
      "pipe:1",
    ]);
    const result = await p.evaluate(async (input) => {
      const { transcribe, localSuggestions } = await import("./speech.js");
      const segments = await transcribe(Uint8Array.fromBase64(input).buffer);
      const { items } = await localSuggestions(segments, []);
      return (
        items.length === 1 &&
        items[0].kind === "motion" &&
        /hover/i.test(items[0].quote)
      );
    }, audio.toString("base64"));
    assert(result, "Expected one spoken hover request");
  }
  // Narration with uneven pauses, then the same as a quiet voice in a noisy
  // room. Stitched 30 second chunks lost the words at each seam.
  const narration = [
    ["Okay, so this is the pricing page.", "pricing", 1500],
    ["Make this button a little smaller.", "smaller", 4000],
    [
      "See how the whole row moves when I hover? Keep the highlight, but stop that jump.",
      "highlight",
      2500,
    ],
    [
      "The heading feels too heavy, I would drop it to a medium weight.",
      "medium",
      7000,
    ],
    [
      "There is not enough padding between the card title and the description.",
      "padding",
      1200,
    ],
    ["Now I am scrolling down to the footer.", "footer", 9000],
    [
      "These links are hard to read against the dark background.",
      "background",
      3000,
    ],
    [
      "Actually, change the border radius on the cards so it matches the buttons.",
      "radius",
      2000,
    ],
    [
      "The dropdown opens too slowly, the transition should be much shorter.",
      "slowly",
      12000,
    ],
    [
      "I think the sidebar icons are misaligned with their labels.",
      "icons",
      1800,
    ],
    [
      "Let's go back to the top and check the navigation bar.",
      "navigation",
      5000,
    ],
    [
      "The logo looks blurry on this screen, please use the vector version.",
      "blurry",
      2500,
    ],
    ["Remove the tooltip here, we do not need it anymore.", "anymore", 3500],
    [
      "And the checkbox label should say remember me instead of stay signed in.",
      "checkbox",
      0,
    ],
  ];
  execFileSync("say", [
    "-v",
    "Samantha",
    "-o",
    "voice.aiff",
    "[[slnc 3000]] " +
      narration
        .map(([line, , pause]) => line + " [[slnc " + pause + "]]")
        .join(" "),
  ]);
  for (const room of [
    "anull",
    "volume=0.3[v];anoisesrc=d=600:c=pink:a=0.02:s=1[n];[v][n]amix=inputs=2:duration=first:normalize=0",
  ]) {
    const audio = execFileSync(ffmpeg.path, [
      "-loglevel",
      "error",
      "-i",
      "voice.aiff",
      "-filter_complex",
      "[0:a]" + room,
      "-ac",
      "1",
      "-c:a",
      "libopus",
      "-f",
      "webm",
      "pipe:1",
    ]);
    const segments = await p.evaluate(async (input) => {
      const { transcribe } = await import("./speech.js");
      return transcribe(Uint8Array.fromBase64(input).buffer);
    }, audio.toString("base64"));
    const starts = narration.map(([, word]) => {
      const lines = segments.filter((s) => s.text.toLowerCase().includes(word));
      assert.equal(
        lines.length,
        1,
        "Expected one line with " + word + " in " + JSON.stringify(segments),
      );
      return lines[0].startMs;
    });
    assert.deepEqual(
      starts,
      starts.toSorted((a, b) => a - b),
    );
    assert(starts[0] > 2000, "The first line starts after the silence");
    assert(starts.at(-1) > 60000, "The narration spans several windows");
    // A line holding one sentence ends before the pause that follows it.
    for (const { text, startMs, endMs } of segments) {
      const said = narration.filter(([, word]) =>
        text.toLowerCase().includes(word),
      );
      assert(
        said.length !== 1 || endMs - startMs < 7000,
        "Expected a short line in " + JSON.stringify(segments),
      );
    }
  }
  const selected = await p.evaluate(async () => {
    const { localSuggestions } = await import("./speech.js");
    const segments = [
      "Those two cards could use some breathing space.",
      "The description is barely legible.",
      "The heading is enormous.",
      "This label doesn't explain anything.",
      "That transition feels really distracting.",
      "The whole page stutters on hover.",
      "These colors look great.",
      "Now we're on the pricing page.",
      "Here is the login button.",
      "Everything looks fine.",
      "I'll open the dropdown.",
    ].map((text, i) => ({ text, startMs: i * 1000, endMs: i * 1000 + 900 }));
    // The pointer is on another card for each of them.
    const events = segments.flatMap(({ startMs }, i) => {
      const card = {
        name: "Card " + i,
        role: "article",
        section: "Card " + i,
        rect: { x: 0, y: 0, width: 200, height: 200 },
      };
      return [100, 400, 700].map((ms) => ({
        ms: startMs + ms,
        x: 100,
        y: 100,
        w: 1000,
        h: 800,
        page: "/",
        kind: "tick",
        target: card,
        parent: card,
      }));
    });
    const { items, fallback } = await localSuggestions(segments, events);
    if (fallback) throw Error("Semantic model failed");
    // Lines that explain a request carry no request words of their own.
    const explained = [
      "Can we try to add the pattern inside the logo?",
      "I think we could show them random, just like we show random colors,",
      "like we show random combination of color and pattern on each load.",
      "Now we're on the pricing page.",
      "Here is the login button.",
    ].map((text, i) => ({ text, startMs: i * 4000, endMs: i * 4000 + 3600 }));
    const kept = await localSuggestions(explained, []);
    if (kept.fallback) throw Error("Semantic model failed");
    // An explanation stays with its request while the pointer wanders, and a
    // change asked for elsewhere starts the next one.
    const told = [
      ["The Pro card should be bigger.", 1],
      ["Okay, so…", 1],
      ["People don't notice it next to the others.", 1],
      ["It should still line up with the other two, though.", 2],
      ["These links are too small.", 3],
    ];
    const grouped = await localSuggestions(
      told.map(([text], i) => ({
        text,
        startMs: i * 1000,
        endMs: i * 1000 + 900,
      })),
      told.flatMap(([, card], i) =>
        events
          .slice(card * 3, card * 3 + 3)
          .map((e, n) => ({ ...e, ms: i * 1000 + 100 + n * 300 })),
      ),
    );
    if (grouped.fallback) throw Error("Semantic model failed");
    return {
      grouped: grouped.items.map((i) => i.request),
      starts: items.map((i) => i.startMs / 1000),
      ends: items.map((i) => i.endMs % 1000),
      kept: kept.items.map((i) => i.request),
      whole: explained
        .slice(0, 3)
        .map((s) => s.text)
        .join(" "),
    };
  });
  assert.deepEqual(selected.starts, [0, 1, 2, 3, 4, 5]);
  // Praise and narration after the last request stay out of it.
  assert.deepEqual(selected.ends, [900, 900, 900, 900, 900, 900]);
  assert.deepEqual(selected.kept, [selected.whole]);
  assert.deepEqual(selected.grouped, [
    "The Pro card should be bigger. People don't notice it next to the others. It should still line up with the other two, though.",
    "These links are too small.",
  ]);
  console.log(
    "Spoken hover requests, long quiet narration, explained requests and semantic fixtures passed",
  );
} finally {
  await ctx.close();
}
