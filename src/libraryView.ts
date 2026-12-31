import {
  main,
  tabList,
  el,
  button,
  menu,
  back,
  problem,
  sentence,
  askDelete,
} from "./ui.js";
import { recordings, reviewContext, type Context } from "./client.js";
import { measure } from "./replay.js";
import { clock } from "./timeline.js";
import { ago } from "./ago.js";
import { reviewName, reviewParts } from "./library.js";
import { setup } from "./settings.js";
import { guide } from "./guide.js";
import { openReview } from "./editor.js";
import { discard, erase } from "./deliveryView.js";
// The tab shown for each address. Start review without a microphone grant
// arrives with its own hash and lands on Options.
const hashes = ["#reviews", "", "#guide"];
export async function home() {
  const { panels, select } = tabList(
    main,
    "Oi computer",
    ["Reviews", "Options", "Getting started"],
    "",
    onSelect,
    // On the line of the mark, at its right.
    document.querySelector(".masthead") ?? main,
  );
  const options = panels[1].panel;
  const refreshKeys = setup(options);
  let guided = false;
  function onSelect(index: number) {
    history.replaceState(null, "", "review.html" + hashes[index]);
    if (index === 1 && options.hidden) refreshKeys();
    // The guide is built on first use, so it checks nothing until opened.
    if (index !== 2 || guided) return;
    guided = true;
    guide(
      panels[2].panel,
      (title) => {
        select(1);
        [...options.querySelectorAll("h2")]
          .find((heading) => heading.textContent === title)
          ?.scrollIntoView({ behavior: "smooth" });
      },
      async () => (await recordings.list()).length > 0,
    );
  }
  const start = hashes.indexOf(location.hash);
  select(start < 0 ? 1 : start);
  const list = panels[0].panel;
  const local = await recordings.list();
  if (!local.length) {
    const empty = el("div", "", list);
    empty.className = "oi-empty";
    empty.append(document.createElement("oi-logo"));
    el("h4", "Nothing to review yet.", empty);
    el(
      "p",
      "Open a page, click the Oi icon and say what's wrong. Your first review will appear here.",
      empty,
    );
  }
  // Unreadable reviews stay stored and cannot be selected.
  const rows = new Map<string, { row: HTMLElement; box: HTMLInputElement }>();
  // Shown once a review is ticked.
  const bar = el("div", "", list);
  bar.className = "row bulk";
  const allLabel = el("label", "", bar);
  allLabel.className = "oi-option";
  const all = el("input", "", allLabel);
  all.className = "oi-check";
  all.type = "checkbox";
  allLabel.append("Select all");
  const remove = el("button", "", bar);
  remove.className = "oi-button danger sm";
  // The rows share one white panel.
  const table = el("div", "", list);
  table.className = "oi-rows";
  table.hidden = !local.length;
  const chosen = () =>
    [...rows].filter(([, r]) => r.box.checked).map(([id]) => id);
  function update() {
    const count = chosen().length;
    bar.hidden = !count;
    all.checked = count > 0 && count === rows.size;
    all.indeterminate = count > 0 && count < rows.size;
    remove.textContent = "Delete selected (" + count + ")";
  }
  all.onchange = () => {
    for (const r of rows.values()) r.box.checked = all.checked;
    update();
  };
  remove.onclick = async () => {
    const ids = chosen();
    if (!ids.length || !(await askDelete(ids.length))) return;
    remove.disabled = true;
    let done = 0;
    try {
      for (const id of ids) {
        await erase(reviewContext(id));
        rows.get(id)?.row.remove();
        rows.delete(id);
        done++;
      }
      back();
    } catch (e) {
      problem(
        "Deleted " + done + " of " + ids.length + " reviews. " + sentence(e),
      );
      update();
    }
  };
  const pending: { id: string; show: (ms: number, thumb: Blob) => void }[] = [];
  for (const m of local) {
    const row = el("section", "", table);
    row.id = "review-" + m.id;
    row.className = "review oi-row";
    const name = m.blocked
      ? m.created || "Unreadable review"
      : reviewName({ ...m, requests: m.requests ?? 0 });
    if (m.blocked) {
      // Its tick box is there but cannot be ticked, and the mark stands in
      // for a frame.
      const off = el("input", "", row);
      off.className = "oi-check";
      off.type = "checkbox";
      off.disabled = true;
      off.setAttribute("aria-label", "Cannot select " + name);
      const mark = el("img", "", row);
      mark.className = "thumb oi-thumb";
      mark.alt = "";
      const about = el("div", "", row);
      about.className = "about oi-row-text";
      el("strong", name, about);
      if (m.warning) el("p", m.warning, about);
      continue;
    }
    const box = el("input", "", row);
    box.className = "oi-check";
    box.type = "checkbox";
    box.setAttribute("aria-label", "Select " + name);
    box.onchange = update;
    rows.set(m.id, { row, box });
    // Until a frame is read, and for a review without one, it shows the mark.
    const thumb = el("img", "", row);
    thumb.className = "thumb oi-thumb";
    thumb.alt = "";
    const about = el("div", "", row);
    about.className = "about oi-row-text";
    const open = async () => {
      // A capture interrupted before anything was committed has no replay to
      // open. The list stays, with the reason above it.
      const ctx = reviewContext(m.id);
      URL.revokeObjectURL(await ctx.file("video.webm"));
      history.replaceState(null, "", "review.html");
      await openReview(ctx);
    };
    // The page is the title. The length, the number of requests and how
    // long ago it was recorded sit under it, with the full date on hover.
    const [place, when, count] = reviewParts({
      ...m,
      requests: m.requests ?? 0,
    });
    const top = el("div", "", about);
    top.className = "top oi-row-title";
    button(place || when, open, top, "name");
    const facts = el("div", "", about);
    facts.className = "facts oi-row-meta";
    const amount = el("span", count, facts);
    // A date that cannot be read is shown as it was stored.
    const date = el("time", " · " + (ago(m.created) || when), facts);
    date.className = "when";
    date.dateTime = m.created;
    date.title = when;
    const show = (ms: number, frame: Blob) => {
      amount.textContent = clock(ms) + " · " + count;
      thumb.src = URL.createObjectURL(frame);
    };
    if (m.thumb) show(m.lengthMs, m.thumb);
    else pending.push({ id: m.id, show });
    if (m.warning) el("p", m.warning, about);
    button(
      "Delete",
      () => discard(reviewContext(m.id)),
      menu("More actions for " + name, row, "more", "oi-button quiet icon sm"),
      "oi-menu-item danger",
    );
    // The whole row opens the review. Its own controls keep their meaning.
    row.onclick = (e) => {
      if (!(e.target as Element).closest("input,button,a,details"))
        open().catch(problem);
    };
  }
  update();
  // A review listed for the first time gets its length and frame from its
  // video, one at a time, and keeps them for the next visit.
  for (const { id, show } of pending) {
    const made = await summary(reviewContext(id)).catch(() => null);
    if (!made) continue;
    show(made.lengthMs, made.thumb);
    await recordings.summarize(id, made.lengthMs, made.thumb).catch(() => {});
  }
}
// The length of a recording and a small frame from its first second.
async function summary(ctx: Context) {
  const url = await ctx.file("video.webm");
  try {
    const lengthMs = await measure(url);
    const v = document.createElement("video");
    v.muted = true;
    v.preload = "auto";
    const when = (name: string) =>
      new Promise<void>((resolve, reject) => {
        v.addEventListener(name, () => resolve(), { once: true });
        v.addEventListener("error", () => reject(Error()), { once: true });
        setTimeout(() => reject(Error()), 5000);
      });
    const loaded = when("loadeddata");
    v.src = url;
    await loaded;
    const seeked = when("seeked");
    v.currentTime = Math.min(1, lengthMs / 2000);
    await seeked;
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = Math.round((320 * v.videoHeight) / (v.videoWidth || 1));
    canvas.getContext("2d")!.drawImage(v, 0, 0, canvas.width, canvas.height);
    v.removeAttribute("src");
    v.load();
    const thumb = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.7),
    );
    if (!thumb) throw Error();
    return { lengthMs, thumb };
  } finally {
    URL.revokeObjectURL(url);
  }
}
