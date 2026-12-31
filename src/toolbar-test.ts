import type { CDPSession } from "playwright";
import { setTimeout as delay } from "node:timers/promises";

// Playwright omits extension popups from context.pages(). With read, wait
// for the popup's agent check and return its waiting line, "" when hidden.
export async function startReview(
  cdp: CDPSession,
  id: string,
  targetId: string,
  read = false,
) {
  await cdp.send("Extensions.triggerAction", { id, targetId });
  for (let attempt = 0; attempt < 100; attempt++) {
    const popup = (await cdp.send("Target.getTargets")).targetInfos.find(
      (target) => target.url === "chrome-extension://" + id + "/popup.html",
    );
    if (popup) {
      const { sessionId } = await cdp.send("Target.attachToTarget", {
        targetId: popup.targetId,
      });
      const answer = read
        ? new Promise<string>((resolve, reject) => {
            const timer = setTimeout(
              () => reject(Error("Toolbar popup did not answer")),
              10000,
            );
            cdp.on("Target.receivedMessageFromTarget", function heard(event) {
              if (event.sessionId !== sessionId) return;
              const message = JSON.parse(event.message);
              if (message.id !== 1) return;
              clearTimeout(timer);
              cdp.off("Target.receivedMessageFromTarget", heard);
              resolve(String(message.result?.result?.value ?? ""));
            });
          })
        : undefined;
      await cdp.send("Target.sendMessageToTarget", {
        sessionId,
        message: JSON.stringify({
          id: 1,
          method: "Runtime.evaluate",
          params: read
            ? {
                awaitPromise: true,
                returnByValue: true,
                expression: `(async () => {
          while (!document.body?.dataset.agents) await new Promise((done) => setTimeout(done, 20));
          const note = document.querySelector('#waiting');
          setTimeout(() => document.querySelector('#start').click(), 50);
          return note.hidden ? '' : note.textContent;
        })()`,
              }
            : {
                // Starts with the 1 key, as the read path starts with a click.
                expression: `{
          const start = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }));
          if (document.readyState === 'complete') start();
          else window.addEventListener('load', start);
        }`,
              },
        }),
      });
      return answer;
    }
    await delay(50);
  }
  throw Error("Toolbar popup did not open");
}
