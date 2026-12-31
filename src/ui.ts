export const main = document.querySelector("main")!,
  status = document.querySelector("#status")!;
// Three kinds of message share the bar above the page. A confirmation
// clears by itself, a problem stays until it is fixed or dismissed, and
// progress shows while the work runs and gives way to its result.
const known: Record<string, string> = {
  QuotaExceededError: "Storage is full.",
  NotAllowedError: "Chrome did not allow it.",
  NotFoundError: "No microphone was found.",
};
// An error as a sentence, without the name that String() puts in front.
export function sentence(e: unknown) {
  const text = (
    e instanceof Error
      ? (known[e.name] ?? e.message)
      : String(e).replace(/^(\w*Error): /, "")
  ).trim();
  if (!text) return "Something went wrong.";
  return /[.!?…]$/.test(text) ? text : text + ".";
}
let note: HTMLElement | undefined;
let noteTimer = 0;
function clearNote() {
  clearTimeout(noteTimer);
  note?.remove();
  note = undefined;
}
function transient(kind: "confirmation" | "progress", text: string) {
  clearNote();
  const row = (note = document.createElement("div"));
  // A confirmation is a toast at the foot of the page. Progress is a notice
  // in the bar, with the spinner.
  row.className = kind + (kind === "confirmation" ? " oi-toast" : " oi-notice");
  row.setAttribute("role", "status");
  if (kind === "confirmation") icon("check", row);
  else row.append(document.createElement("oi-spinner"));
  el("span", text, row);
  status.append(row);
  return row;
}
export function confirmed(text: string) {
  const row = transient("confirmation", text);
  const clear = () => {
    if (note === row) clearNote();
  };
  noteTimer = window.setTimeout(clear, 4000 + text.length * 50);
  // The next thing the reviewer does also clears it. A click and not the
  // press, so the page does not move under the pointer before it lands.
  for (const type of ["click", "keydown"])
    document.addEventListener(type, clear, { once: true, capture: true });
}
const problems = new Map<string, HTMLElement>();
// Returns what removes the problem once it is fixed.
export function problem(e: unknown) {
  const text = typeof e === "string" ? e : sentence(e);
  problems.get(text)?.remove();
  const row = document.createElement("div");
  row.className = "problem oi-notice danger";
  row.setAttribute("role", "alert");
  icon("alert", row);
  el("span", text, row);
  const clear = () => {
    row.remove();
    if (problems.get(text) === row) problems.delete(text);
  };
  const dismiss = el("button", "Dismiss", row);
  dismiss.className = "link oi-link";
  dismiss.onclick = clear;
  problems.set(text, row);
  status.prepend(row);
  return clear;
}
export function progress(text: string, cancel?: [string, () => void]) {
  const row = transient("progress", text);
  const label = row.querySelector("span")!;
  if (cancel) {
    const stop = el("button", cancel[0], row);
    // A link in the line, as Dismiss is on a problem.
    stop.className = "link oi-link";
    stop.onclick = () => {
      stop.disabled = true;
      cancel[1]();
    };
  }
  return {
    say: (next: string) => (label.textContent = next),
    done() {
      if (note === row) clearNote();
    },
  };
}
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
  parent: Element = main,
) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}
// Asked before something that cannot be undone, in place of the browser's
// confirm box. The title is the question and the red button repeats the
// action. Answers whether that button was chosen. Escape keeps.
export function ask(title: string, body: string, action: string, keep: string) {
  return new Promise<boolean>((resolve) => {
    const box = el("dialog", "", document.body);
    box.className = "oi-dialog";
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-labelledby", "question");
    el("h4", title, box).id = "question";
    el("p", body, box);
    const actions = el("div", "", box);
    actions.className = "oi-dialog-actions";
    const no = el("button", keep, actions);
    no.className = "oi-button quiet";
    no.onclick = () => box.close();
    const yes = el("button", action, actions);
    yes.className = "oi-button danger";
    yes.onclick = () => box.close("yes");
    box.onclose = () => {
      box.remove();
      resolve(box.returnValue === "yes");
    };
    // Keeping is the first button, so it has the focus.
    box.showModal();
  });
}
// Deleting reviews is asked in the same words wherever it starts.
export const askDelete = (count = 1) =>
  count === 1
    ? ask(
        "Delete this review?",
        "The recording and all screenshots are removed from this computer. This cannot be undone.",
        "Delete review",
        "Keep it",
      )
    : ask(
        "Delete " + count + " reviews?",
        "Their recordings and all screenshots are removed from this computer. This cannot be undone.",
        "Delete " + count + " reviews",
        "Keep them",
      );
// An icon from the design system, drawn by <oi-icon> in elements.js.
export function icon(name: string, parent?: Element) {
  const node = document.createElement("oi-icon");
  node.setAttribute("name", name);
  parent?.append(node);
  return node;
}
// A ⋯ button that opens a short list of actions. Returns the list to fill.
// Each item is a button with the class oi-menu-item.
export function menu(
  label: string,
  parent: Element,
  mark = "more",
  look = "oi-button quiet icon",
) {
  const box = el("details", "", parent);
  box.className = "menu";
  const opener = el("summary", "", box);
  opener.className = look;
  opener.setAttribute("aria-label", label);
  icon(mark, opener);
  const items = el("div", "", box);
  items.className = "oi-menu";
  items.onclick = () => (box.open = false);
  // Escape closes the menu and returns to the button that opened it.
  box.onkeydown = (event) => {
    if (event.key !== "Escape" || !box.open) return;
    event.stopPropagation();
    box.open = false;
    box.querySelector("summary")!.focus();
  };
  box.addEventListener("focusout", (event) => {
    if (!(
      event.relatedTarget instanceof Node && box.contains(event.relatedTarget)
    ))
      box.open = false;
  });
  return items;
}
// A white button with an ink outline unless the look says otherwise.
export function button(
  title: string,
  fn: () => unknown,
  parent: Element = main,
  look = "oi-button",
) {
  const b = el("button", title, parent);
  b.className = look;
  // A problem from this button goes when the button is used again.
  let fixed = () => {};
  // A second click waits for the first to finish. The button is marked busy
  // and not disabled, so it keeps its look and the focus meanwhile.
  b.onclick = async () => {
    if (b.getAttribute("aria-busy") === "true") return;
    b.setAttribute("aria-busy", "true");
    fixed();
    try {
      await fn();
    } catch (e) {
      fixed = problem(e);
    } finally {
      b.removeAttribute("aria-busy");
    }
  };
  return b;
}
// The tooltip is drawn from data-tip so it also opens on keyboard focus.
export function helpTip(help: string, parent: Element) {
  const tip = el("span", "?", parent);
  tip.className = "help oi-help";
  tip.tabIndex = 0;
  tip.setAttribute("role", "note");
  tip.setAttribute("aria-label", help);
  tip.dataset.tip = help;
  return tip;
}
export function input(
  label: string,
  value: string,
  parent: Element = main,
  help = "",
) {
  const title = el("div", label, parent);
  if (help) helpTip(help, title);
  const i = el("input", "", parent);
  i.value = value;
  return i;
}
export function back() {
  history.replaceState(null, "", "review.html#reviews");
  location.reload();
}
// The tabs look like a segmented control and can sit apart from their
// panels, in bar.
export function tabList(
  parent: Element,
  name: string,
  labels: string[],
  prefix = "",
  onSelect?: (index: number) => void,
  bar: Element = parent,
) {
  const tabs = el("div", "", bar);
  tabs.className = "oi-segmented";
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", name);
  const panels = labels.map((label, index) => {
    const tab = el("button", label, tabs);
    const panel = el("div", "", parent);
    tab.id = prefix + "tab-" + index;
    panel.id = prefix + "panel-" + index;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", panel.id);
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tab.id);
    panel.tabIndex = 0;
    tab.onclick = () => select(index);
    tab.onkeydown = (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
        return;
      event.preventDefault();
      const last = labels.length - 1;
      const step = event.key === "ArrowLeft" ? last : 1;
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? last
            : (index + step) % labels.length;
      select(next);
      panels[next].tab.focus();
    };
    return { tab, panel };
  });
  function select(index: number) {
    onSelect?.(index);
    panels.forEach(({ tab, panel }, i) => {
      panel.hidden = i !== index;
      tab.tabIndex = i === index ? 0 : -1;
      tab.setAttribute("aria-selected", String(i === index));
    });
  }
  return { panels, select };
}
