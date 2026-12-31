import { object, type ReviewItem } from "./contracts.js";
import {
  hasScreenshots,
  plainText,
  shareItems,
  sharingFailed,
} from "./selection.js";
import type { EvidenceIndex } from "./evidence.js";
import { createShare, liveRequest, shots } from "./liveView.js";
import { textHandoff } from "./portable.js";
import { askDelete, confirmed, problem, sentence, back } from "./ui.js";
import { type Context } from "./client.js";
import { agentName, agentsOf, waitingOn, type Agent } from "./agents.js";
// End live shares before the stored review and media go.
export async function erase(ctx: Context) {
  await liveRequest(ctx.id, "delete");
  await ctx.remove();
}
export async function discard(ctx: Context) {
  if (await askDelete()) {
    await erase(ctx);
    back();
  }
}

async function agentCall(action: string, params: Record<string, unknown> = {}) {
  return chrome.runtime.sendMessage({ type: "agents", action, ...params });
}
// The one handoff. With no agent asking it copies: the text, or with
// screenshots and the connector a prompt that refers to a share of them.
// With exactly one agent waiting for a review of the page this review was
// recorded on it sends there, so there is nothing to pick. Listing shares
// nothing. The button names where the review goes and is the confirmation,
// and anything that is not delivered is copied instead.
export function handoff(
  ctx: Context,
  items: ReviewItem[],
  index: EvidenceIndex,
  page: string | undefined,
  view: {
    // False once the review was closed or rebuilt.
    alive: () => boolean;
    // Null without a connector. Otherwise the agents waiting on this page.
    agents: (agents: Agent[] | null) => void;
    // Put the text on the clipboard, or show it selected when Chrome refuses.
    offer: (text: string, shared: boolean) => Promise<boolean>;
    // Screenshots were shared, so the line that says so reads them again.
    // True when the prompt was also copied, which that line then confirms.
    shared: (copied: boolean) => unknown;
  },
) {
  let busy = false;
  let latest: Promise<Agent[] | null> = Promise.resolve(null);
  const load = () =>
    (latest = agentCall("list")
      .catch(() => null)
      .then((reply) => {
        const agents = agentsOf(reply);
        return agents && waitingOn(agents, page);
      }));
  // One line in the bar for the last attempt. A problem goes with the next.
  let failed = () => {};
  function say(text: string, done = false) {
    failed();
    failed = () => {};
    if (done) confirmed(text);
    else failed = problem(text);
  }
  const manual = "Copy the selected text and paste it into your agent.";
  // Copies, and answers what happened. Says nothing itself except a failure.
  async function copyOut() {
    const count = items.filter(
      (item) => index.items.get(item.id)?.assets.length,
    ).length;
    try {
      if (!items.length) throw Error("Add a request first.");
      if (!count || (await latest) === null)
        return {
          count,
          shared: false,
          done: await view.offer(textHandoff(items, page), false),
        };
      const selection = await shareItems(items, index, page);
      // Never copy a reduced prompt when sharing fails.
      const share = await createShare(ctx.id, selection).catch(() => {
        throw Error(sharingFailed);
      });
      return {
        count,
        shared: true,
        done: await view.offer(share.prompt, true),
      };
    } catch (error) {
      say(sentence(error));
    }
  }
  async function copy() {
    if (busy) return;
    busy = true;
    try {
      failed();
      const result = await copyOut();
      // The line under the header confirms a copy that shared screenshots.
      if (result?.shared) await view.shared(result.done);
      else if (result?.done)
        say(
          result.count
            ? "Copied as text. Screenshots stay here without the connector."
            : "Copied",
          true,
        );
    } finally {
      busy = false;
    }
  }
  async function dispatch(
    agent: Agent,
    text: string,
    share?: { key: string; reference: string },
  ) {
    const name = agentName(agent);
    // A thrown call is ambiguous. A null reply means the worker refused it.
    const result: unknown = await agentCall("deliver", {
      session: agent.session,
      origin: agent.origin,
      text,
      ...(share ? { reference: share.reference } : {}),
    }).catch(() => ({ status: "unconfirmed" }));
    const status =
      object(result) && typeof result.status === "string"
        ? result.status
        : "unavailable";
    if (!view.alive()) return;
    if (status === "delivered")
      say("Sent to " + name + ". Your agent is working on it.", true);
    else if (status === "evidenceUnavailable") {
      if (share)
        await liveRequest(ctx.id, "stop", { key: share.key }).catch(() => null);
      say(
        "Not sent. The shared screenshots could not be verified. Check the connector in Options. Nothing is shared.",
      );
    } else {
      // An approved share stays active, so the same prompt works pasted.
      const copied = await view.offer(text, !!share);
      say(
        (status === "unconfirmed"
          ? "Delivery to " +
            name +
            " unconfirmed. Check your agent before pasting it again. "
          : "Not sent. " + name + " stopped waiting. ") +
          (copied ? "The review is copied. Paste it into your agent." : manual),
      );
    }
    view.agents(await load());
  }
  async function send(session: string) {
    if (busy) return;
    busy = true;
    try {
      failed();
      if (!items.length) return say("Add a request first.");
      // The list may be stale. Check again before sending.
      const current = await load();
      if (!view.alive()) return;
      view.agents(current);
      const agent = current?.find((a) => a.session === session);
      if (!agent) {
        const result = await copyOut();
        if (result?.shared) await view.shared(false);
        if (result)
          say(
            "Not sent. The agent stopped waiting. " +
              (result.done
                ? "The review is copied" +
                  (result.shared ? " with " + shots(result.count) : "") +
                  ". Paste it into your agent."
                : manual),
          );
        return;
      }
      if (!hasScreenshots(items, index)) {
        let text;
        try {
          text = plainText(items, page);
        } catch (error) {
          return say(sentence(error));
        }
        return await dispatch(agent, text);
      }
      let selection;
      try {
        selection = await shareItems(items, index, page);
      } catch (error) {
        return say(sentence(error));
      }
      // Never send a reduced prompt when sharing fails.
      const share = await createShare(ctx.id, selection).catch(() => null);
      if (!share) return say(sharingFailed);
      await dispatch(agent, share.prompt, share);
    } finally {
      busy = false;
    }
  }
  const refresh = async () => {
    if (busy) return;
    const agents = await load();
    if (view.alive() && !busy) view.agents(agents);
  };
  // Back from the terminal: the agent may have started or stopped waiting.
  const focused = () => {
    if (!view.alive()) return window.removeEventListener("focus", focused);
    void refresh();
  };
  window.addEventListener("focus", focused);
  void refresh();
  return { refresh, copy, send };
}
