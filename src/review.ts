import { problem } from "./ui.js";
import { record } from "./recorder.js";
import { home } from "./libraryView.js";
// One of the brand's three colours for the mark and either one of its patterns
// or none, both picked anew each time the page loads. The page behind it stays
// paper.
const pick = <T>(from: readonly T[]): T =>
  from[Math.floor(Math.random() * from.length)]!;
const faces = ["green", "pink", "yellow"] as const;
const patterns = [
  null,
  "stripes",
  "dots",
  "lines",
  "waves",
  "zigzag",
  "beans",
] as const;
const mark = document.querySelector("h1 oi-logo");
const pattern = pick(patterns);
mark?.setAttribute("face", pick(faces));
if (pattern) mark?.setAttribute("pattern", pattern);
const tabId = Number(location.hash.slice(1));
try {
  if (tabId) await record(tabId);
  else await home();
} catch (e) {
  problem(e);
}
