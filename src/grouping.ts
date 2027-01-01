// Groups what was said into requests. Every line belongs to a request unless
// it is clearly noise, because a sentence too many is easier to delete than a
// missing one is to notice.
import type { CaptureEvent, Segment, Target } from "./contracts.js";
import { identity, targeted } from "./target.js";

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
// "Don't change the colour" limits a request and asks for nothing by itself.
const constraint =
  /\b(?:no need to|don't|do not) (?:change|remove|move|add)\b/i;

const plain = (text: string) => text.replaceAll("’", "'").trim();
const words = (line: string) => line.split(/\s+/).length;

export function intent(text: string) {
  const line = plain(text);
  if (cancel.test(line)) return "cancel";
  if (
    /^\[.*\]$|^\(.*\)$|^(?:thanks?|thank you|testing|hello)[.! ]*$/i.test(line)
  )
    return "ignore";
  if (action.test(line.replace(new RegExp(constraint, "gi"), "")))
    return "request";
  if (observation.test(line)) return "request";
  // A long line that starts with a click usually goes on to what was wrong.
  if (navigation.test(line) && words(line) <= 8) return "ignore";
  return "unknown";
}

// Goes on about what was said before, whatever the pointer is on.
const linking =
  /^(?:but|because|so that|since|which|otherwise|that (?:would|could|should))\b/i;
// Names nothing of its own: "I think it's too small", "can we make it blue".
// "It feels cramped here" points at something instead.
const referring =
  /^(?:(?:and|or|so|also|maybe|perhaps|honestly|i think|i guess|i feel like)[, ]+)*(?:it|they)\b|^(?:[\w']+ ){0,4}?(?:make|keep|move|change|align|remove|reduce|increase|put|get rid of) (?:it|them)\b/i;
const follows = (line: string) =>
  linking.test(line) || (referring.test(line) && !/\bhere\b/i.test(line));
// Starts like a continuation. Kept even when it sounds like narration.
const continuing =
  /^(?:and|or|like|just like|maybe|perhaps|i think|i guess|i mean|we (?:would|could)|something|a bit|kind of|sort of|for example|with|without|in the same|the same|similar)\b/i;
const opening = "^(?:(?:okay|ok|um+|uh+|all ?right|well|so|and|then)[,. ]+)*";
// Says that the reviewer goes on to something else.
const leaving = new RegExp(
  opening +
    "(?:now|next|finally|what else|(?:one|an)(?:other| more) thing|the (?:other|last|next|second|third) (?:thing|one)|(?:i(?:'m| am| will|'ll) |let's )?(?:scroll(?:ing)?|mov(?:e|ing) on|go(?:ing)? (?:on )?to))\\b",
  "i",
);
const pure =
  /^(?:(?:okay|ok|um+|uh+|all ?right|yeah|yes|no|cool|nice|great|good|well|so|now)[,.! …]*)+$/i;
const aside = new RegExp(
  opening + "(?:let's see|let me|what else|next|now|moving on)\\b",
  "i",
);
const praise =
  /\b(?:looks?|works?) (?:really |pretty )?(?:good|great|fine|nice)\b|\bi (?:really |quite )?like\b/i;
const reservation =
  /\b(?:but|except|though|although|not|if|when|would|more|better|only)\b|n't\b/i;
function noise(line: string) {
  return (
    pure.test(line) ||
    (aside.test(line) && words(line) <= 5) ||
    (praise.test(line) && !reservation.test(line))
  );
}
// "See how the row moves?" introduces the request said right after it.
const introduces = (text: string) =>
  /^(see|notice|watch|look)\b/i.test(text) && motion.test(text);
const correction =
  /^actually[,\s]+(?:instead\b|make (?:it|that)\b|change (?:it|that) to\b)/i;

// Where the pointer was for most of a line.
type Place = {
  ms: number;
  page: string;
  card?: string;
  target?: string;
  element?: Target;
  x: number;
  y: number;
};
function placeOf(events: CaptureEvent[], { startMs, endMs }: Segment) {
  const during = events.filter((e) => e.ms >= startMs && e.ms <= endMs);
  const last = events.findLast((e) => e.ms <= endMs);
  const seen = new Map<string, { count: number; place: Place }>();
  for (const e of during.length ? during : last ? [last] : []) {
    if (e.x < 0 || e.y < 0 || !e.w || !e.h) continue;
    const { parent, target } = e;
    // A region that fills much of the window says nothing about what is
    // meant, and a pointer resting on one is nowhere in particular.
    const fills = ({ rect }: Target) =>
      rect.width * rect.height >= (e.w * e.h) / 2;
    const card =
      parent && (parent.section || parent.test) && !fills(parent)
        ? identity(parent)
        : undefined;
    if (
      !card &&
      target &&
      (fills(target) || ["html", "body", "main"].includes(target.role))
    )
      continue;
    const place = {
      ms: e.ms,
      page: e.page,
      card,
      target: target ? identity(target) : undefined,
      element: target ?? undefined,
      x: e.x / e.w,
      y: e.y / e.h,
    };
    const key = JSON.stringify([e.page, card ?? place.target]);
    seen.set(key, { count: (seen.get(key)?.count ?? 0) + 1, place });
  }
  return [...seen.values()].sort((a, b) => b.count - a.count)[0]?.place;
}
const apart = (a: Target, b: Target) =>
  a.rect.x + a.rect.width <= b.rect.x ||
  b.rect.x + b.rect.width <= a.rect.x ||
  a.rect.y + a.rect.height <= b.rect.y ||
  b.rect.y + b.rect.height <= a.rect.y;
// Links of one list or tabs of one row, which are often meant together.
const peers = (a: Target, b: Target) =>
  a.role === b.role && JSON.stringify(a.trail) === JSON.stringify(b.trail);
// A change asked for on another element is about that element, however close
// it is. A remark is not: the pointer drifts while the reviewer explains.
function near(a: Place, b: Place, events: CaptureEvent[], asks: boolean) {
  if (a.page !== b.page) return false;
  if (a.card && b.card) return a.card === b.card;
  // From a card to an element outside it, however close.
  if ((a.card && b.target) || (b.card && a.target)) return false;
  if (a.target && a.target === b.target) return true;
  if (
    asks &&
    a.element &&
    b.element &&
    apart(a.element, b.element) &&
    !peers(a.element, b.element)
  )
    return false;
  return (
    Math.hypot(a.x - b.x, a.y - b.y) < 0.25 &&
    !events.some((e) => e.kind === "scroll" && e.ms > a.ms && e.ms < b.ms)
  );
}

type Line = { segment: Segment; asks: boolean; place?: Place };
const moving = ({ segment, asks }: Line) =>
  (asks || introduces(segment.text)) && motion.test(segment.text);
const longPause = 4000;

function group(
  segments: Segment[],
  events: CaptureEvent[],
  selected: Set<Segment>,
  asides: Set<Segment>,
) {
  const groups: Line[][] = [];
  // Said after the reviewer moved on and before they asked for anything. It
  // leads into the next request, or goes back to the last one.
  let held: Line[] = [];
  let left = false;
  let paused = false;
  const settle = (...lines: Line[]) => {
    groups.at(-1)?.push(...held, ...lines);
    held = [];
    left = paused = false;
  };
  for (const [index, segment] of segments.entries()) {
    const text = plain(segment.text);
    const previous = segments[index - 1];
    const gap = previous ? segment.startMs - previous.endMs : 0;
    let kind = intent(text);
    left ||= leaving.test(text);
    paused ||= gap > longPause;
    if (kind === "cancel") {
      // Takes back the last thing asked for, not everything joined to it.
      settle();
      const current = groups.at(-1);
      if (current) {
        current.splice(current.findLastIndex((l) => l.asks));
        if (!current.some((l) => l.asks)) groups.pop();
      }
      // "Scratch that, make it blue" also asks for something.
      kind = intent(text.replace(cancel, ""));
      if (kind !== "request") continue;
    }
    const asks = kind === "request" || selected.has(segment);
    if (
      !asks &&
      (kind === "ignore" ||
        noise(text) ||
        (asides.has(segment) &&
          !follows(text) &&
          !continuing.test(text) &&
          !constraint.test(text)))
    )
      continue;
    const line: Line = { segment, asks, place: placeOf(events, segment) };
    const current = groups.at(-1);
    if (!current) {
      held.push(line);
      if (asks) {
        groups.push([]);
        settle();
      }
      continue;
    }
    const last = held.at(-1) ?? current.at(-1)!;
    if (
      correction.test(text) &&
      last.asks &&
      last.segment === previous &&
      gap < 2500
    ) {
      current.pop();
      settle(line);
      continue;
    }
    const introduced =
      last.segment === previous &&
      gap < 1500 &&
      introduces(previous.text) &&
      motion.test(text);
    const { place } = line;
    const places = current.flatMap((l) => l.place ?? []);
    const away = (asking: boolean) =>
      !!place &&
      !!places.length &&
      !places.some((known) => near(known, place, events, asking));
    const elsewhere = away(asks);
    const movedOn =
      left ||
      (follows(text)
        ? paused && elsewhere
        : paused ||
          elsewhere ||
          // A motion request needs its own frames and clip.
          (moving(line) && !current.some(moving)));
    if (introduced ? !held.length : !movedOn) {
      // The pointer often reaches the next element before the sentence about
      // this one ends. That does not make it part of this request.
      if (away(true)) delete line.place;
      settle(line);
    } else if (asks) {
      groups.push([]);
      settle(line);
    } else held.push(line);
  }
  settle();
  return groups;
}

export function suggestions(
  segments: Segment[],
  events: CaptureEvent[],
  selected = new Set<Segment>(),
  asides = new Set<Segment>(),
) {
  return group(segments, events, selected, asides).map((lines) => {
    const kind = lines.some(moving) ? "motion" : "static";
    const text = lines.map((l) => l.segment.text).join(" ");
    // The element is the one pointed at while asking. The pointer wanders
    // during an explanation.
    const { startMs, endMs, text: quote } = lines.find((l) => l.asks)!.segment;
    return {
      ...targeted(
        {
          startMs,
          endMs,
          quote,
          request: quote,
          kind,
          hint: "",
          reference: "",
        },
        events,
      ),
      startMs: lines[0].segment.startMs,
      endMs: lines.at(-1)!.segment.endMs,
      quote: text,
      request: text,
    };
  });
}
