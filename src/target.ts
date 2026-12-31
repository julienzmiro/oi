import type {
  Instruction,
  Target,
  CaptureEvent,
  ReviewItem,
} from "./contracts.js";
type Choice = {
  target: Target;
  event: CaptureEvent;
  score: number;
  best: number;
};
export function rank(events: CaptureEvent[], i: Instruction) {
  const scores = new Map<string, Choice>();
  for (const e of events) {
    const delta = Math.max(i.startMs - e.ms, e.ms - i.endMs, 0);
    if (delta > 2800) continue;
    // A direct hover on the card is both the target and the container.
    // Score it once, retaining the same motion weight as a nested hover.
    const same =
      e.target &&
      e.parent &&
      e.target.role === e.parent.role &&
      e.target.test === e.parent.test &&
      e.target.name === e.parent.name &&
      e.target.rect.x === e.parent.rect.x &&
      e.target.rect.y === e.parent.rect.y &&
      e.target.rect.width === e.parent.rect.width &&
      e.target.rect.height === e.parent.rect.height;
    for (const t of same ? [e.target] : [e.target, e.parent]) {
      if (!t || !t.rect.width || ["html", "body", "main"].includes(t.role))
        continue;
      const key = JSON.stringify([e.page, identity(t)]);
      const words =
        (i.hint + " " + i.quote).toLowerCase().match(/[a-z]{3,}/g) || [];
      const match = words.some((w) =>
        [t.role, t.section, t.test].join(" ").toLowerCase().includes(w),
      );
      const weight =
        (1 +
          Number(e.kind === "tick") +
          (match ? 4 : 0) +
          (e.kind === "click" ? 8 : 0) +
          (i.kind === "motion"
            ? Number(same || t === e.parent) * 3
            : Number(t === e.target) * 2)) /
        (1 + delta / 700);
      const old = scores.get(key);
      scores.set(key, {
        score: (old?.score || 0) + weight,
        ...(old && old.best >= weight
          ? { best: old.best, event: old.event, target: old.target }
          : { best: weight, event: e, target: t }),
      });
    }
  }
  return [...scores.values()].sort((a, b) => b.score - a.score).slice(0, 5);
}
export function resolve(items: Instruction[]) {
  const kept: Instruction[] = [];
  for (const item of items)
    if (item.kind === "cancel") kept.pop();
    else kept.push(item);
  return kept;
}

// The same element across samples, whatever its position on screen.
export function identity(t: Target) {
  return JSON.stringify([
    t.test,
    t.role,
    t.tag,
    t.name,
    t.section,
    t.id,
    t.nth?.[0],
  ]);
}
// Cut at a word and marked as cut.
function short(s: string, max: number) {
  if (s.length <= max) return s;
  const head = s.slice(0, max - 1);
  const space = head.lastIndexOf(" ");
  return (
    (space > max / 2 ? head.slice(0, space) : head).replace(/…$/, "") + "…"
  );
}
// One line for people: role, name, section and position among lookalikes.
export function label(t: Target, max = 80) {
  return [
    t.role,
    t.name && "“" + short(t.name, max) + "”",
    t.section && t.section !== t.name && "in " + short(t.section, max),
    t.nth && "· " + t.nth[0] + " of " + t.nth[1],
  ]
    .filter(Boolean)
    .join(" ");
}
// Anchors a coding agent can search the source for.
export function anchors(t: Target): [string, string][] {
  return (
    [
      ["tag", t.tag],
      ["data-testid", t.test],
      ["id", t.id],
      ["class", t.classes?.join(" ")],
      ["name", t.field],
      ["href", t.href],
    ] satisfies [string, string | undefined][]
  ).filter((pair): pair is [string, string] => !!pair[1]);
}
export function chosen(item: Pick<ReviewItem, "candidates" | "selected">) {
  return item.selected === null ? undefined : item.candidates[item.selected];
}
const step = (item: Pick<ReviewItem, "kind">, t: Target) =>
  (item.kind === "motion" ? "Hover " : "Inspect ") + label(t);
// Keeps the generated reproduction step in line with the chosen element.
export function retarget(item: ReviewItem, selected: number | null) {
  const before = chosen(item);
  item.selected = selected;
  const after = chosen(item);
  const at = before ? item.reproduction.indexOf(step(item, before)) : -1;
  if (at >= 0)
    item.reproduction.splice(at, 1, ...(after ? [step(item, after)] : []));
}

export function makeItem(
  item: Instruction,
  choices: Choice[],
  source: "manual" | "speech" | "render",
  page: string,
  id: string = crypto.randomUUID(),
): ReviewItem {
  const candidates = choices.map((c) => c.target);
  const target = candidates[0];
  const ambiguous =
    choices.length > 1 && choices[1].score > choices[0].score * 0.8;
  const action = target ? step(item, target) : "";
  const render = source === "render";
  return {
    ...item,
    id,
    page,
    candidates,
    selected: target ? 0 : null,
    ambiguous,
    targetNote: "",
    evidence: [],
    reproduction: render
      ? ["Open " + page, ...(action ? [action] : [])]
      : source === "speech" && target
        ? [action]
        : [],
    clarification: render
      ? !target
        ? "Visual only. Which element should change?"
        : ambiguous
          ? "Which of the nearby controls did you mean?"
          : null
      : !target || ambiguous
        ? "Confirm the intended target"
        : "",
  };
}
export function targeted(
  item: Instruction,
  events: CaptureEvent[],
  source: "manual" | "speech" = "speech",
) {
  const choices = rank(events, item);
  const page =
    choices[0]?.event.page ||
    (source === "manual" &&
      events.findLast((e) => e.ms <= item.startMs)?.page) ||
    "";
  return makeItem(item, choices, source, page);
}

// Chrome records a tab into a frame of its own shape and centres the page in
// it, with black bars beside or above it when the shapes differ. This is
// where a page w by h lies in a frame W by H: its scale and its corner.
export function placed(W: number, H: number, w: number, h: number) {
  const scale = Math.min(W / w, H / h);
  return { scale, x: (W - w * scale) / 2, y: (H - h * scale) / 2 };
}
