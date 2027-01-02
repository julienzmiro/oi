import { shareLine } from "./liveView.js";
import { previews, type EvidenceIndex } from "./evidence.js";
import { framePicker } from "./frames.js";
import {
  main,
  confirmed,
  problem,
  progress,
  sentence,
  el,
  button,
  menu,
  back,
  helpTip,
  icon,
} from "./ui.js";
import { type Context } from "./client.js";
import { providers, bundled } from "./settings.js";
import { targeted, motionKind } from "./speech.js";
import { chosen, label, retarget } from "./target.js";
import type { ReviewItem, Target } from "./contracts.js";
import { infer } from "./processing.js";
import { discard, handoff } from "./deliveryView.js";
import { clientName, type Agent } from "./agents.js";
import { measure, releaseMedia, replay } from "./replay.js";
import { reviewParts } from "./library.js";
import { ago } from "./ago.js";
import { rewording } from "./portable.js";
import { clock, timeline } from "./timeline.js";
// Ends the key handling of the review that was open before.
let keys = new AbortController();
// One line with Cancel while it runs, replaced by the result.
// Answers whether new suggestions were saved. A failure is thrown.
let unprocessed = () => {};
async function generateSuggestions(ctx: Context, local = false) {
  unprocessed();
  const { speech, extraction } = local
    ? ({ speech: "Local", extraction: "Local" } as const)
    : await providers();
  if (!speech || !extraction) {
    unprocessed = problem(
      "Reselect your providers in Options → Processing to generate suggestions.",
    );
    return false;
  }
  if (speech === "Local" && !bundled) {
    unprocessed = problem(
      "Local speech model unavailable. You can still add requests yourself.",
    );
    return false;
  }
  const controller = new AbortController();
  const cancelled =
    "Processing cancelled. Data already sent cannot be recalled.";
  const line = progress("Processing…", [
    "Cancel",
    () => controller.abort(Error(cancelled)),
  ]);
  try {
    const result = await infer(
      ctx,
      speech,
      extraction,
      controller.signal,
      line.say,
    );
    if (result.done) confirmed(result.done);
    else unprocessed = problem(result.problem);
    return true;
  } catch (error) {
    if (!controller.signal.aborted) throw error;
    confirmed(cancelled);
    return false;
  } finally {
    line.done();
  }
}

function requestField(value: string, card: HTMLElement) {
  el("h3", "Request", card);
  const field = el("textarea", "", card);
  field.className = "request oi-input";
  field.rows = 1;
  field.value = value;
  return field;
}
// One line until the reviewer selects Change. The choices then open in a
// box that Done closes: the captured elements, one line each, then the
// reviewer's own words in place of an element.
function targetField(
  a: ReviewItem,
  card: HTMLElement,
  changed: () => void,
  preview: (target?: Target) => void,
) {
  el("h3", "Target", card);
  const field = el("div", "", card);
  field.className = "target";
  const line = el("div", "", field);
  line.className = "row";
  const chip = el("span", "", line);
  chip.className = "oi-chip";
  icon("target", chip);
  const current = el("span", "", chip);
  current.className = "current";
  // Under the chip, so a long target keeps the width of the column.
  const change = el(
    "button",
    a.candidates.length ? "Change" : "Describe",
    field,
  );
  change.className = "change oi-link";
  const choices = el("div", "", field);
  choices.className = "choices";
  choices.hidden = true;
  const open = (to: boolean) => {
    choices.hidden = !to;
    change.hidden = to;
    change.setAttribute("aria-expanded", String(to));
    if (!to) preview();
  };
  change.onclick = () => {
    open(true);
    (
      choices.querySelector<HTMLElement>("input:checked") ??
      choices.querySelector<HTMLElement>("input:not([hidden])")
    )?.focus();
  };
  const note = document.createElement("input");
  const show = () => {
    const t = chosen(a);
    current.textContent = t
      ? label(t, 40)
      : a.targetNote.trim()
        ? "“" + a.targetNote.trim() + "”"
        : "No target selected";
    // The words stand in for an element, so they show when none is chosen.
    note.hidden = !!t;
  };
  if (a.ambiguous)
    el("p", "Pick the element this request is about.", choices).className =
      "muted";
  const group = el("div", "", choices);
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", "Target");
  const option = (text: string, index: number | null) => {
    const row = el("label", "", group);
    row.className = "oi-option";
    const radio = el("input", "", row);
    radio.className = "oi-radio";
    radio.type = "radio";
    radio.name = "target-" + a.id;
    radio.checked = a.selected === index;
    // The input event reaches the copy preview after this handler, change does not.
    radio.oninput = () => {
      retarget(a, index);
      // Words written in place of an element go when an element is chosen.
      a.targetNote = index === null ? note.value : "";
      show();
      changed();
      if (index === null) note.focus();
    };
    row.append(text);
    // Looking at a choice outlines it on the paused replay.
    const look = index === null ? undefined : a.candidates[index];
    row.onpointerenter = radio.onfocus = () => preview(look);
    row.onpointerleave = radio.onblur = () => preview();
  };
  a.candidates.forEach((t, i) => option(label(t, 40), i));
  if (a.candidates.length) option("Something else", null);
  choices.append(note);
  const foot = el("div", "", choices);
  foot.className = "foot";
  const done = el("button", "Done", foot);
  done.className = "oi-button sm";
  done.onclick = () => {
    open(false);
    change.focus();
  };
  note.className = "oi-input";
  note.value = a.targetNote;
  note.setAttribute("aria-label", "Describe the target");
  note.placeholder = "Describe the target in your own words";
  note.oninput = () => {
    a.targetNote = note.value;
    show();
  };
  show();
}

// A grey shape that stands in for content, sized like what it stands for.
function bone(parent: Element, width: string, height: number, gap = false) {
  const shape = el("span", "", parent);
  shape.className = gap ? "oi-skeleton gap" : "oi-skeleton";
  shape.style.width = width;
  shape.style.height = height + "px";
}
// While a new recording is processed the header keeps its height and the
// panel its place: the back button, the title, the line under it and the
// buttons, then a request. Answers the way to take the shapes away.
function pending(header: HTMLElement, side: HTMLElement) {
  const bar = el("div", "", header);
  bone(bar, "40px", 40);
  const titled = el("div", "", bar);
  bone(titled, "min(280px, 60%)", 14);
  bone(titled, "min(180px, 40%)", 10);
  bone(bar, "132px", 40);
  bone(bar, "40px", 40);
  const request = el("div", "", side);
  bone(request, "140px", 20);
  bone(request, "35%", 12);
  bone(request, "90%", 14);
  bone(request, "70px", 14, true);
  bone(request, "100%", 72);
  bone(request, "60px", 14, true);
  bone(request, "55%", 26);
  bone(request, "100px", 14, true);
  bone(request, "100%", 200);
  for (const part of [bar, request]) {
    part.className = "pending";
    part.setAttribute("aria-hidden", "true");
  }
  return () => {
    bar.remove();
    request.remove();
  };
}

export async function openReview(
  ctx: Context,
  generate = false,
): Promise<void> {
  releaseMedia();
  main.oninput = main.onclick = null;
  main.replaceChildren();
  // The replay fills the page and the column beside it shows one thing at a
  // time: a request, the transcript, the shares or text to copy by hand.
  document.body.classList.add("reviewing");
  const header = el("header");
  const stage = el("div");
  stage.className = "stage";
  const side = el("aside");
  side.className = "side";
  // The request whose target the paused replay outlines. Set once loaded.
  let focused: () => ReviewItem | undefined = () => undefined;
  // A choice of target the reviewer is pointing at in the open request.
  let looking: Target | undefined;
  await replay(
    ctx,
    stage,
    () => focused(),
    () => looking,
  );
  const video = () => main.querySelector<HTMLVideoElement>("#replay")!;
  let extent = 0;
  let measured = 0;
  // Writes the line under the title, once the header is built.
  let describe = () => {};
  // Wired once the requests are loaded. Until then the strip only plays.
  let select: (index: number, seek?: boolean) => void = () => undefined;
  let addAt: (ms?: number) => Promise<void> = async () => undefined;
  const strip = timeline(stage, video(), {
    extent: () => Math.max(extent, measured),
    select: (index) => select(index),
    add: (ms) => addAt(ms),
  });
  if (video().src)
    void measure(video().src).then((ms) => {
      measured = ms;
      strip.layout();
      describe();
    });
  if (generate) {
    const ready = pending(header, side);
    try {
      await generateSuggestions(ctx);
    } catch (error) {
      unprocessed = problem("Recording saved. " + sentence(error));
    }
    ready();
  }
  const { speech, extraction } = await providers();
  const cloud =
    speech && extraction && (speech !== "Local" || extraction !== "Local");
  const r = await ctx.get();
  const events = await ctx.events();
  extent = Math.max(
    events.at(-1)?.ms ?? 0,
    r.segments?.at(-1)?.endMs ?? 0,
    ...r.items.map((a) => a.endMs),
  );

  // Edits are saved as you go. A failed save offers Save now.
  let timer = 0;
  let dirty = false;
  let unsaved = () => {};
  const flush = async () => {
    clearTimeout(timer);
    if (!dirty) return;
    dirty = false;
    try {
      await ctx.save(r.items);
    } catch (error) {
      dirty = true;
      saved.textContent = "Not saved";
      saveNow.hidden = false;
      throw error;
    }
    saveNow.hidden = true;
    unsaved();
    // An edit made during the save waits for its own.
    if (!dirty) saved.textContent = "Changes saved";
  };
  // Set while a removed request can still be put back.
  let forget = () => {};
  const touch = () => {
    forget();
    dirty = true;
    saved.textContent = "";
    clearTimeout(timer);
    timer = setTimeout(
      () =>
        void flush().then(unsaved, (error) => {
          unsaved();
          unsaved = problem(error);
        }),
      600,
    );
  };
  // A left caret that goes back to the library.
  const leave = button(
    "",
    async () => {
      await flush();
      back();
    },
    header,
    "oi-button quiet icon",
  );
  leave.title = "All reviews";
  leave.setAttribute("aria-label", leave.title);
  icon("chevron-left", leave);
  // The page is the title. The length, the number of requests and how long
  // ago it was recorded sit under it, as on a row of the Reviews tab.
  const titled = el("div", "", header);
  titled.className = "title";
  const title = el("strong", "", titled);
  const details = el("div", "", titled);
  details.className = "facts oi-row-meta";
  const amount = el("span", "", details);
  const date = el("time", "", details);
  date.className = "when";
  const saved = el("span", "", header);
  saved.className = "muted";
  saved.setAttribute("role", "status");
  const saveNow = button("Save now", flush, header, "oi-button sm");
  saveNow.hidden = true;
  // The one handoff. It names where the review goes and acts at once. While
  // agents wait, the caret beside it lists each of them and Copy for AI.
  const sendBox = el("div", "", header);
  sendBox.className = "send";
  // The one green button of the review.
  const sendButton = button("", () => send(), sendBox, "oi-button primary");
  sendButton.id = "send";
  const sendIcon = icon("copy", sendButton);
  // A text node, so the button is the one element with this text.
  const sendLabel = document.createTextNode("Copy for AI");
  sendButton.append(sendLabel);
  const places = menu(
    "Choose where to send",
    sendBox,
    "chevron-down",
    "oi-button icon",
  );
  const placesBox = places.parentElement as HTMLDetailsElement;
  placesBox.hidden = true;
  const menuItems = menu("More actions", header);
  // Who is waiting for this review, under the header. A long summary or
  // workspace belongs here and not on the button.
  const waiting = el("p", "", header);
  waiting.className = "waiting";
  waiting.setAttribute("role", "status");
  waiting.hidden = true;
  // Stopping removes the line, so focus returns to the button beside it.
  const shares = shareLine(ctx.id, header, () => sendButton.focus());

  const panels = {
    requests: el("div", "", side),
    transcript: el("div", "", side),
    manual: el("div", "", side),
  };
  let view: keyof typeof panels = "requests";
  // The frame strip belongs to the open request, so any other view closes it.
  let closeFrames = () => {};
  function show(next: keyof typeof panels) {
    closeFrames();
    view = next;
    for (const [name, panel] of Object.entries(panels))
      panel.hidden = name !== next;
  }
  const heading = (panel: HTMLElement, text: string) => {
    const row = el("div", "", panel);
    row.className = "row heading";
    el("h2", text, row);
    button(
      "Back to requests",
      () => show("requests"),
      row,
      "oi-button quiet sm",
    );
  };

  // One request at a time. The arrows step through them and on to sending.
  const pager = el("div", "", panels.requests);
  pager.className = "row heading";
  const previous = el("button", "", pager);
  previous.className = "oi-button quiet icon sm";
  previous.setAttribute("aria-label", "Previous request");
  icon("chevron-left", previous);
  const count = el("h2", "", pager);
  count.setAttribute("aria-live", "polite");
  const next = el("button", "", pager);
  next.className = "oi-button quiet icon sm";
  next.setAttribute("aria-label", "Next request");
  icon("chevron-right", next);
  // Removing the open request offers Undo until the next edit.
  const remove = button(
    "",
    () => removeCurrent(),
    pager,
    "oi-button quiet danger icon sm remove",
  );
  remove.setAttribute("aria-label", "Remove request");
  remove.title = "Remove request";
  icon("trash", remove);
  const removed = el("div", "", panels.requests);
  removed.className = "row muted";
  removed.setAttribute("role", "status");
  removed.hidden = true;
  el("span", "Request removed.", removed);
  const undo = el("button", "Undo", removed);
  undo.className = "oi-button quiet sm";
  const empty = el("p", "", panels.requests);
  empty.className = "muted";
  const cards = el("div", "", panels.requests);
  cards.addEventListener("input", touch);
  const fields = new Map<ReviewItem, HTMLTextAreaElement>();
  const evidenceOf = new Map<
    ReviewItem,
    { clear(): void; refresh(): void; restore(): void }
  >();
  function removeCurrent() {
    const a = r.items[current];
    if (!a) return;
    const at = current;
    const card = cardOf.get(a)!;
    const evidence = evidenceOf.get(a)!;
    closeFrames();
    r.items.splice(at, 1);
    evidence.clear();
    card.remove();
    touch();
    select(Math.min(at, r.items.length - 1), false);
    // The card is kept as it was, so Undo brings back the same request in
    // its place, with its target and what was decided about its screenshot.
    removed.hidden = false;
    forget = () => {
      forget = () => {};
      removed.hidden = true;
      fields.delete(a);
      blanks.delete(a);
      cardOf.delete(a);
      evidenceOf.delete(a);
      releaseMedia(card);
    };
    undo.onclick = () => {
      forget = () => {};
      removed.hidden = true;
      r.items.splice(Math.min(at, r.items.length), 0, a);
      cards.append(card);
      evidence.restore();
      touch();
      select(r.items.indexOf(a), false);
    };
  }
  // Said beside a blank request once sending was tried, until it is filled.
  const blanks = new Map<ReviewItem, HTMLElement>();
  const cardOf = new Map<ReviewItem, HTMLElement>();
  let current = -1;
  select = (index, seek = true) => {
    current = Math.max(-1, Math.min(index, r.items.length - 1));
    looking = undefined;
    if (current < 0 && r.items.length) current = 0;
    r.items.forEach((a, i) => (cardOf.get(a)!.hidden = i !== current));
    main.querySelector(".enlarged")?.remove();
    const a = r.items[current];
    if (a && seek) video().currentTime = a.startMs / 1000;
    show("requests");
    update();
  };
  previous.onclick = () => select(current - 1);
  next.onclick = () => select(current + 1);
  // The agents waiting on this page. The button sends to a single one and
  // opens the choice for several.
  let agents: Agent[] = [];
  // A blank request is the one thing to fix before sending.
  async function send(to?: Agent | "copy") {
    const index = update();
    if (index >= 0) {
      select(index, false);
      blanks.get(r.items[index]!)!.hidden = false;
      fields.get(r.items[index]!)?.focus();
    } else if (to === "copy" || (!to && !agents.length)) await delivery.copy();
    else if (to ?? agents.length === 1)
      await delivery.send((to ?? agents[0]!).session);
    else {
      placesBox.open = true;
      // The button is disabled while this runs and would drop the focus.
      setTimeout(() => places.querySelector("button")?.focus());
    }
  }

  // The time of a transcript line or a request. Selecting it replays from
  // just before.
  function timeLink(parent: Element, startMs: number, endMs: number) {
    const range =
      clock(startMs) +
      (clock(endMs) === clock(startMs) ? "" : "–" + clock(endMs));
    const jump = button(
      range,
      async () => {
        const v = video();
        v.currentTime = Math.max(0, startMs / 1000 - 0.5);
        v.scrollIntoView({ block: "nearest" });
        await v.play();
      },
      parent,
    );
    jump.className = "link oi-link";
    jump.title = "Replay from here";
    jump.setAttribute("aria-label", "Replay from " + range);
  }
  const lines: {
    segment: { startMs: number; text: string };
    use: HTMLElement;
    used: HTMLElement;
    link: HTMLButtonElement;
  }[] = [];
  heading(panels.transcript, "Transcript");
  if (!r.segments?.length) {
    el(
      "p",
      r.segments
        ? "No speech recognized. Play the replay to check the audio and try processing again."
        : "No transcript yet. Process the recording or add a request on the timeline.",
      panels.transcript,
    );
  } else {
    for (const segment of r.segments) {
      const row = el("div", "", panels.transcript);
      row.className = "line";
      el("p", segment.text, row);
      const actions = el("div", "", row);
      actions.className = "row";
      timeLink(actions, segment.startMs, segment.endMs);
      const use = button(
        "Use as request",
        async () => {
          await appendRequest(
            targeted(
              {
                startMs: segment.startMs,
                endMs: segment.endMs,
                quote: segment.text,
                request: segment.text,
                kind: motionKind(segment.text),
                hint: "",
                reference: "",
              },
              events,
            ),
            true,
          );
          confirmed("Request added. Check its wording and target.");
        },
        actions,
        "oi-button quiet sm",
      );
      // A line that is already a request says so and leads to it.
      const used = el("span", "In the review as ", actions);
      used.className = "muted";
      const link = el("button", "", used);
      link.className = "link oi-link";
      lines.push({ segment, use, used, link });
    }
  }

  const index: EvidenceIndex = { version: 1, items: new Map() };
  const previewItem = previews(events, index);
  const renderCard = (a: ReviewItem) => {
    const card = el("section", "", cards);
    card.hidden = true;
    cardOf.set(a, card);
    if (!a.request?.trim() && a.quote?.trim() && !a.requestEdited) {
      a.request = a.quote.trim();
      el(
        "p",
        "Filled from your spoken quote. Check the wording before sharing.",
        card,
      );
    }
    // A request keeps the time it was spoken or added at. The time replays it.
    const timing = el("p", "", card);
    timing.className = "muted";
    if (a.page) timing.append(a.page + " · ");
    timeLink(timing, a.startMs, a.endMs);
    // What was said, under the time it was said at.
    if (a.quote) el("p", "“" + a.quote + "”", card).className = "oi-quote";
    let evidence = { clear() {}, refresh() {}, restore() {} };
    const changed = () => {
      evidence.refresh();
      touch();
    };
    // The reference, open questions and reproduction steps of a request are
    // written for the agent and sent with it. They are not shown or edited.
    const i = requestField(a.request || "", card);
    i.setAttribute("aria-label", "Request");
    fields.set(a, i);
    i.placeholder = "Describe the change and what must stay the same";
    if (a.quote?.trim()) {
      // A link under the field. Its tooltip says what it resets to.
      const reset = button(
        "Reset",
        () => {
          i.value = a.quote;
          i.dispatchEvent(new Event("input", { bubbles: true }));
        },
        card,
        "reset link oi-link",
      );
      reset.title = "Reset to the original review quote";
      reset.setAttribute("aria-label", reset.title);
    }
    const blank = el(
      "p",
      "This request is blank. Enter the change you want or remove the request.",
      card,
    );
    blank.className = "trouble oi-error";
    blank.setAttribute("role", "alert");
    blank.hidden = true;
    blanks.set(a, blank);
    // A suggestion only. The request is sent as the reviewer wrote it.
    const advice = el("p", "", card);
    advice.className = "muted advice";
    const reword = () => {
      advice.textContent = rewording(i.value);
      advice.hidden = !advice.textContent;
    };
    reword();
    i.oninput = () => {
      a.requestEdited = true;
      a.request = i.value;
      reword();
    };
    targetField(a, card, changed, (target) => {
      looking = target;
    });
    // The switch decides what the screenshot shows, so it sits with it.
    const toggle = document.createElement("div");
    toggle.className = "motion";
    const label = el("label", "", toggle);
    label.className = "oi-option";
    const motion = el("input", "", label);
    motion.className = "oi-switch";
    motion.type = "checkbox";
    motion.setAttribute("role", "switch");
    motion.checked = a.kind === "motion";
    motion.onchange = () => {
      a.kind = motion.checked ? "motion" : "static";
      changed();
    };
    label.append("Include motion");
    helpTip(
      "For a change that happens over time, such as a jump on hover. Adds a frame from just before the pointer reached the target, a frame during the hover and a short silent clip, in place of the single screenshot.",
      toggle,
    );
    evidence = previewItem(
      a,
      card,
      toggle,
      (removed) => {
        toggle.hidden = removed;
        if (removed) closeFrames();
      },
      (at) => {
        closeFrames();
        main.querySelector(".enlarged")?.remove();
        closeFrames = framePicker(stage.querySelector(".timeline")!, video(), {
          from: Math.max(0, Math.min(a.startMs, at) - 2000),
          to: Math.min(
            Math.max(extent, measured, at),
            Math.max(a.endMs, at) + 2000,
          ),
          at,
          picked: a.frameMs !== undefined,
          use(ms) {
            if (ms === undefined) delete a.frameMs;
            else a.frameMs = ms;
            changed();
          },
        });
      },
    );

    evidenceOf.set(a, evidence);
  };
  for (const a of r.items) renderCard(a);
  const appendRequest = async (item: ReviewItem, seek: boolean) => {
    r.items.push(item);
    renderCard(item);
    select(r.items.length - 1, seek);
    fields.get(item)?.focus();
    await ctx.save(r.items);
  };
  addAt = async (ms) => {
    const v = video();
    v.pause();
    const time = ms ?? Math.round(v.currentTime * 1000);
    await appendRequest(
      targeted(
        {
          startMs: time,
          endMs: time,
          kind: "static" as const,
          hint: "",
          reference: "",
          quote: "",
          request: "",
        },
        events,
        "manual",
      ),
      ms !== undefined,
    );
  };

  // Shown only when Chrome refuses the clipboard: the text, selected.
  heading(panels.manual, "Copy the review");
  const refused = el("p", "", panels.manual);
  refused.className = "muted";
  const outgoing = el("textarea", "", panels.manual);
  outgoing.className = "oi-input";
  outgoing.readOnly = true;
  outgoing.id = "outgoing";
  outgoing.rows = 16;
  outgoing.setAttribute("aria-label", "Text to copy");
  async function offer(text: string, shared: boolean) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      outgoing.value = text;
      refused.textContent =
        "Chrome did not allow copying. The text is selected. Copy it and paste it into your agent." +
        (shared ? " Keep Chrome open while your agent reads it." : "");
      show("manual");
      outgoing.focus();
      outgoing.select();
      outgoing.scrollTop = 0;
      return false;
    }
  }
  const update = () => {
    const blank = r.items.findIndex((a) => !a.request?.trim());
    const none = r.segments?.length
      ? "Choose a transcript line or add a request on the timeline."
      : "Add a request on the timeline or process the recording again.";
    empty.textContent = r.items.length ? "" : none;
    for (const [a, field] of fields) {
      field.setAttribute("aria-invalid", String(!a.request?.trim()));
      if (a.request?.trim()) blanks.get(a)!.hidden = true;
    }
    describe = () => {
      const [place, when, count] = reviewParts({
        origin: r.origin,
        page: r.page ?? r.items[0]?.page,
        created: r.created,
        requests: r.items.length,
      });
      title.textContent = place || when;
      title.title = title.textContent;
      amount.textContent = (measured ? clock(measured) + " · " : "") + count;
      // A date that cannot be read is shown as it was stored.
      date.textContent = " · " + (ago(r.created) || when);
      date.dateTime = r.created;
      date.title = when;
    };
    describe();
    remove.disabled = !r.items.length;
    for (const { segment, use, used, link } of lines) {
      // A request can hold several lines.
      const at = r.items.findIndex(
        (i) =>
          i.startMs <= segment.startMs &&
          i.endMs >= segment.startMs &&
          i.quote.includes(segment.text),
      );
      use.hidden = at >= 0;
      used.hidden = at < 0;
      link.textContent = "Request " + (at + 1);
      link.onclick = () => select(at);
    }
    count.textContent = r.items.length
      ? "Request " + (current + 1) + " of " + r.items.length
      : "No requests";
    previous.disabled = current <= 0;
    next.disabled = current >= r.items.length - 1;
    strip.render(
      r.items.map((a) => ({ ms: a.startMs, blank: !a.request?.trim() })),
      current,
    );
    return blank;
  };
  main.oninput = update;
  main.onclick = update;
  button("Transcript", () => show("transcript"), menuItems, "oi-menu-item");
  const about = (a: Agent) =>
    [a.summary, a.workspace].filter(Boolean).join(" · ");
  // What the caret lists. Kept while unchanged so an open list stays open.
  let listed = "";
  const delivery = handoff(ctx, r.items, index, r.origin, {
    alive: () => header.isConnected,
    offer,
    shared: shares,
    agents(found) {
      agents = found ?? [];
      const one = agents.length === 1 ? agents[0] : undefined;
      sendLabel.data = one
        ? "Send to " + clientName(one)
        : agents.length
          ? "Send to…"
          : "Copy for AI";
      sendIcon.setAttribute("name", agents.length ? "send" : "copy");
      sendButton.classList.toggle("send-to", !!agents.length);
      sendButton.title = one ? about(one) : "";
      waiting.textContent = one
        ? clientName(one) +
          " is waiting for your review of this page" +
          (about(one) ? " · " + about(one) : "")
        : agents.length
          ? agents.length +
            " agents are waiting for a review of this page. Choose which one to send to."
          : "";
      waiting.hidden = !waiting.textContent;
      const list = JSON.stringify(agents);
      if (list !== listed) {
        listed = list;
        placesBox.open = false;
        places.replaceChildren();
        for (const a of agents) {
          const item = button(
            "Send to " + clientName(a),
            () => send(a),
            places,
            "oi-menu-item",
          );
          if (about(a)) el("small", about(a), item);
        }
        button("Copy for AI", () => send("copy"), places, "oi-menu-item");
      }
      placesBox.hidden = !agents.length;
      // A share may have started, ended or expired since the last look.
      void shares();
      update();
    },
  });

  const retry = async (local = false) => {
    main.inert = true;
    try {
      clearTimeout(timer);
      dirty = false;
      await ctx.save(r.items);
      if (await generateSuggestions(ctx, local)) await openReview(ctx);
    } finally {
      main.inert = false;
    }
  };
  if (bundled)
    button(
      "Retry on-device processing",
      () => retry(true),
      menuItems,
      "oi-menu-item",
    );
  if (cloud)
    button(
      "Process with selected providers",
      () => retry(),
      menuItems,
      "oi-menu-item",
    );
  button(
    "Delete recording and review",
    () => discard(ctx),
    menuItems,
    "oi-menu-item danger",
  );

  focused = () => (view === "requests" ? r.items[current] : undefined);
  // Outside text fields, Space plays and pauses and J and K step between
  // requests.
  keys.abort();
  keys = new AbortController();
  document.addEventListener(
    "keydown",
    (event) => {
      if (!header.isConnected) return keys.abort();
      const on = event.target instanceof Element ? event.target : null;
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        on?.closest("input, textarea, select, [contenteditable]")
      )
        return;
      const key = event.key.toLowerCase();
      if (key === " ") {
        // Space on a control belongs to that control.
        if (on?.closest("button, summary, [role=button], [role=slider]"))
          return;
        event.preventDefault();
        const v = video();
        void (v.paused ? v.play() : v.pause());
      } else if (key === "j" && current < r.items.length - 1)
        select(current + 1);
      else if (key === "k" && current > 0) select(current - 1);
    },
    { signal: keys.signal },
  );
  // The review opens on its first request, with the replay at that moment.
  // The transcript opens by itself when there is nothing to edit yet.
  select(0);
  if (!r.items.length) show("transcript");
}
