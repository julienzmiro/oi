// Runtime-neutral records. Node and the extension validate the same wire shapes.
// What the page offered about one element. Names and text are page content,
// never a field's value. Everything but the rect is stable between samples.
export type Target = {
  name: string;
  role: string;
  tag?: string;
  test?: string;
  section?: string;
  id?: string;
  classes?: string[];
  href?: string;
  field?: string;
  text?: string;
  trail?: string[];
  // Position among elements that otherwise look the same, as [index, count].
  nth?: [number, number];
  rect: { x: number; y: number; width: number; height: number };
};
export type CaptureEvent = {
  ms: number;
  x: number;
  y: number;
  w: number;
  h: number;
  page: string;
  kind?: string;
  visual?: boolean;
  target?: Target | null;
  parent?: Target | null;
};
type Interval = { startMs: number; endMs: number };
export type Segment = Interval & { text: string };
export type Instruction = Interval & {
  kind: "static" | "motion" | "cancel";
  quote: string;
  request: string;
  hint: string;
  reference: string;
};
export type Evidence = { id: string; evidence: string[] };
export type ReviewItem = Instruction &
  Evidence & {
    page: string;
    // Ranked elements near the pointer. The reviewer picks one or none.
    candidates: Target[];
    selected: number | null;
    ambiguous: boolean;
    targetNote: string;
    reproduction: string[];
    clarification: string | null;
    requestEdited?: boolean;
    // The moment the reviewer picked for the screenshot, when not automatic.
    frameMs?: number;
    viewport?: { width: number; height: number };
  };
export type Review = {
  simulation?: boolean;
  schemaVersion: number;
  id: string;
  created: string;
  items: ReviewItem[];
  events?: CaptureEvent[];
  segments?: Segment[];
  warning?: string;
  page?: string;
  // Where the recording was made. Matches a waiting agent and leads the page
  // address in a prompt or share.
  origin?: string;
  generated?: ReviewItem[];
  removed?: string[];
  // For the library row: how long the recording is and a small frame of it.
  // Derived from the saved video and deleted with the review.
  lengthMs?: number;
  // A Blob in the browser. This file names no browser types.
  thumb?: unknown;
};

export function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
const text = (value: unknown): value is string => typeof value === "string";
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(text);
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
function interval(v: Record<string, unknown>) {
  return (
    finite(v.startMs) &&
    v.startMs >= 0 &&
    finite(v.endMs) &&
    v.endMs >= v.startMs
  );
}
function target(v: unknown): v is Target {
  return (
    object(v) &&
    text(v.name) &&
    text(v.role) &&
    ["tag", "test", "section", "id", "href", "field", "text"].every(
      (k) => v[k] === undefined || text(v[k]),
    ) &&
    (v.classes === undefined || strings(v.classes)) &&
    (v.trail === undefined || strings(v.trail)) &&
    (v.nth === undefined ||
      (Array.isArray(v.nth) &&
        v.nth.length === 2 &&
        v.nth.every((n) => Number.isInteger(n) && n > 0))) &&
    object(v.rect) &&
    finite(v.rect.x) &&
    finite(v.rect.y) &&
    finite(v.rect.width) &&
    v.rect.width >= 0 &&
    finite(v.rect.height) &&
    v.rect.height >= 0
  );
}
export function isEvent(v: unknown): v is CaptureEvent {
  return (
    object(v) &&
    finite(v.ms) &&
    v.ms >= 0 &&
    finite(v.x) &&
    finite(v.y) &&
    finite(v.w) &&
    v.w > 0 &&
    finite(v.h) &&
    v.h > 0 &&
    text(v.page) &&
    (v.kind === undefined || text(v.kind)) &&
    (v.visual === undefined || typeof v.visual === "boolean") &&
    (v.target == null || target(v.target)) &&
    (v.parent == null || target(v.parent))
  );
}
export function eventsOf(data: unknown): CaptureEvent[] {
  if (!Array.isArray(data) || !data.every(isEvent))
    throw Error("Invalid interaction history.");
  return data;
}
export function segmentsOf(data: unknown): Segment[] {
  if (
    !Array.isArray(data) ||
    !data.every((v) => object(v) && interval(v) && text(v.text))
  )
    throw Error("Invalid transcript. Retry processing.");
  return data;
}
function instruction(v: unknown): v is Instruction & Record<string, unknown> {
  return (
    object(v) &&
    interval(v) &&
    (v.kind === "static" || v.kind === "motion" || v.kind === "cancel") &&
    text(v.request) &&
    text(v.quote) &&
    text(v.hint) &&
    text(v.reference)
  );
}
export function verified(
  data: unknown,
  segments: Segment[],
  limitToTranscript = true,
): Instruction[] {
  const normalize = (s: string) => s.trim().replace(/\s+/g, " ");
  const spoken = normalize(segments.map((s) => s.text).join(" "));
  const end = (segments.at(-1)?.endMs ?? 0) + 500;
  if (
    !Array.isArray(data) ||
    !data.every(
      (v) =>
        instruction(v) &&
        v.quote.trim() &&
        spoken.includes(normalize(v.quote)) &&
        (!limitToTranscript || v.endMs <= end),
    )
  )
    throw Error(
      "Could not verify quote or timing against transcript. Draft unchanged. Retry or enter feedback manually.",
    );
  return data;
}
export type FrameLabel = "before" | "hover" | "still";
export function evidenceName(id: string, label: FrameLabel | "clip") {
  if (!/^item-\d+$/.test(id)) throw Error("Invalid evidence item.");
  return id + (label === "clip" ? ".webm" : "-" + label + ".png");
}
export function isEvidenceFile(file: unknown, id?: string): file is string {
  if (!text(file)) return false;
  const match = /^(item-\d+)(?:-(before|hover|still)\.png|\.webm)$/.exec(file);
  return !!match && (!id || match[1] === id);
}
export function itemsOf(value: unknown): ReviewItem[] {
  if (
    !Array.isArray(value) ||
    !value.every(
      (v) =>
        object(v) &&
        instruction(v) &&
        text(v.id) &&
        text(v.page) &&
        Array.isArray(v.candidates) &&
        v.candidates.every(target) &&
        (v.selected === null ||
          (Number.isInteger(v.selected) &&
            (v.selected as number) >= 0 &&
            (v.selected as number) < v.candidates.length)) &&
        typeof v.ambiguous === "boolean" &&
        text(v.targetNote) &&
        strings(v.reproduction) &&
        strings(v.evidence) &&
        v.evidence.every((f) => isEvidenceFile(f, String(v.id))) &&
        (v.frameMs === undefined || (finite(v.frameMs) && v.frameMs >= 0)) &&
        (v.clarification === null || text(v.clarification)),
    )
  )
    throw Error("Invalid review requests. Original data was kept.");
  return value;
}
export function reviewOf(stored: unknown, id: string): Review {
  const value = currentRecord(stored);
  if (
    !text(id) ||
    !id ||
    value.id !== id ||
    !text(value.created) ||
    (value.warning !== undefined && !text(value.warning)) ||
    (value.page !== undefined && !text(value.page)) ||
    (value.origin !== undefined && !text(value.origin)) ||
    (value.removed !== undefined && !strings(value.removed))
  )
    throw Error("Invalid saved review. Original data was kept.");
  itemsOf(value.items);
  if (value.generated !== undefined) itemsOf(value.generated);
  if (value.events !== undefined) eventsOf(value.events);
  if (value.segments !== undefined) segmentsOf(value.segments);
  return value as unknown as Review;
}

// Version 2 stores captured elements on each request instead of a label.
export const schemaVersion = 2;
type StoredRecord = Record<string, unknown>;
type Upgrades = Record<number, (record: StoredRecord) => StoredRecord>;
// To change what is stored, raise schemaVersion and add the step from the
// version before it, keyed by that version. A step gets a saved review, or a
// media or interaction batch, which has a type. It must not change its input.
// Version 1 was never released and has no step.
const upgrades: Upgrades = {};
// A saved record in the current shape. Upgrading happens on reading and is
// only stored with the next write, so a failed step loses nothing.
export function currentRecord(
  value: unknown,
  steps = upgrades,
  latest = schemaVersion,
): StoredRecord {
  const unsupported = "Unsupported record version. ";
  if (!object(value) || !Number.isInteger(value.schemaVersion))
    throw Error(unsupported + "Original data was kept.");
  let version = value.schemaVersion as number;
  if (version > latest)
    throw Error(unsupported + "A newer Oi saved this. Update Oi to open it.");
  let record = value;
  for (; version < latest; version++) {
    const step = Object.hasOwn(steps, version) ? steps[version] : undefined;
    if (!step) throw Error(unsupported + "Original data was kept.");
    record = { ...step(record), schemaVersion: version + 1 };
  }
  return record;
}
