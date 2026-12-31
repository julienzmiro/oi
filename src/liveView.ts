import { object } from "./contracts.js";
import { evidenceHandoff } from "./portable.js";
import { button, el, icon } from "./ui.js";

export async function liveRequest(
  review: string,
  action: string,
  params: Record<string, unknown> = {},
): Promise<unknown> {
  return chrome.runtime.sendMessage({
    type: "live",
    review,
    action,
    ...params,
  });
}
// Share a fixed selection and build the prompt that refers to it.
export async function createShare(review: string, items: unknown[]) {
  const result = await liveRequest(review, "create", { items });
  if (
    !object(result) ||
    typeof result.reference !== "string" ||
    typeof result.key !== "string" ||
    typeof result.expires !== "number"
  )
    throw Error();
  const prompt = evidenceHandoff(result.reference, result.expires);
  return { key: result.key, prompt, reference: result.reference };
}
export const shots = (count: number) =>
  count + (count === 1 ? " screenshot" : " screenshots");
// A share lasts a day at most, so it ends today or tomorrow.
function until(expires: number) {
  const end = new Date(expires);
  const time = end.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    time + (end.getDate() === new Date().getDate() ? " today" : " tomorrow")
  );
}
// The green banner under the header while this review shares screenshots,
// with the one way to stop. It is gone when nothing is shared, which is also how
// stopping is confirmed. Several shares of a review read as its latest and
// stop together. Returns what reads the shares again, with true right after
// a copy.
export function shareLine(
  review: string,
  parent: HTMLElement,
  stopped: () => void,
) {
  const row = el("p", "", parent);
  row.className = "sharing oi-notice success";
  row.setAttribute("role", "status");
  row.hidden = true;
  icon("check", row);
  const text = el("span", "", row);
  let timer = 0;
  let turn = 0;
  function render(list: unknown, copied: boolean) {
    clearTimeout(timer);
    const last: unknown = Array.isArray(list) ? list.at(-1) : undefined;
    const expires = object(last) ? last.expires : undefined;
    const items = object(last) ? last.items : undefined;
    row.hidden = typeof expires !== "number" || !Array.isArray(items);
    if (typeof expires !== "number" || !Array.isArray(items)) return;
    const count = shots(
      items.filter(
        (item: unknown) =>
          object(item) && Array.isArray(item.evidence) && item.evidence.length,
      ).length,
    );
    text.textContent =
      (copied ? "Copied with " + count + ". Shared" : count + " shared") +
      " with your agents until " +
      until(expires) +
      " while Chrome stays open.";
    // The share ends by itself at its expiry.
    timer = window.setTimeout(refresh, expires - Date.now() + 1000);
  }
  async function refresh(copied = false) {
    const mine = ++turn;
    const list = await liveRequest(review, "list").catch(() => null);
    // A later reading already answered.
    if (mine === turn && row.isConnected) render(list, copied);
  }
  button(
    "Stop sharing",
    async () => {
      const mine = ++turn;
      const list = await liveRequest(review, "stop");
      if (!Array.isArray(list))
        throw Error("Sharing was not stopped. Reload this review and retry.");
      if (mine !== turn || !row.isConnected) return;
      render(list, false);
      if (row.hidden) stopped();
    },
    row,
    "link oi-link",
  );
  return refresh;
}
