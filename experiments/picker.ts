import WebSocket from "ws";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { realpathSync } from "node:fs";
export const synthetic =
  "Synthetic review: make the middle Pro button smaller. Reply OK only.";
async function pick() {
  const home = realpathSync(process.env.CODEX_HOME!);
  if (!/^\/private\/tmp\/oi-computer\.\w+\/home$/.test(home))
    throw Error("Use disposable home");
  const base = home.slice(0, -4),
    path = base + "socket";
  const [control, target] = process.argv.slice(2);
  if (!control || !target || control === target)
    throw Error("Pass distinct test session UUIDs from /status for a and b.");
  const socket = new WebSocket("ws+unix://" + path + ":/");
  await once(socket, "open");
  const pending = new Map<number, (v: any) => void>();
  let seq = 0;
  function rpc(method: string, params: any) {
    const id = ++seq;
    return new Promise<any>((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error("Unconfirmed")), 5000);
      pending.set(id, (m) => {
        clearTimeout(timeout);
        pending.delete(id);
        m.error ? reject(Error(method)) : resolve(m.result);
      });
      socket.send(JSON.stringify({ id, method, params }) + "\n");
    });
  }
  socket.on("message", (line) => {
    const m = JSON.parse(line.toString());
    pending.get(m.id)?.(m);
  });
  const ui = createInterface({ input: process.stdin, output: process.stdout });
  try {
    await rpc("initialize", {
      clientInfo: { name: "oi", version: "1" },
    });
    socket.send('{"method":"initialized"}\n');
    async function discover() {
      const found = new Map<string, { cwd: string; status: string }>();
      let cursor = null;
      do {
        const page = await rpc("thread/loaded/list", { cursor, limit: 50 });
        for (const threadId of page.data) {
          if (threadId !== control && threadId !== target) continue;
          if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(threadId))
            continue;
          const { thread: t } = await rpc("thread/read", {
            threadId,
            includeTurns: false,
          });

          if (
            !t.parentThreadId &&
            ["cli", "vscode"].includes(t.source) &&
            ((t.cwd === base + "a" && threadId === control) ||
              (t.cwd === base + "b" && threadId === target)) &&
            t.id === threadId
          )
            found.set(threadId, { cwd: t.cwd, status: t.status?.type });
        }
        cursor = page.nextCursor;
      } while (cursor);
      return found;
    }
    const choices = await discover();
    console.table([...choices].map(([id, v]) => ({ id, ...v })));
    if (choices.size !== 2 || !choices.has(control) || !choices.has(target))
      throw Error("Test terminals unavailable");
    const id = await ui.question(
      "Enter disposable b UUID to queue synthetic review: ",
    );
    if (id !== target || (await discover()).get(id)?.cwd !== base + "b")
      throw Error("Unavailable");
    execFileSync(
      "codex",
      [
        "queue",
        "--remote",
        "unix://" + path,
        "--thread",
        id,
        "--message",
        synthetic,
      ],
      { timeout: 10000 },
    );
    console.log("Queue accepted. Check both terminals for receipt.");
  } finally {
    ui.close();
    socket.close();
  }
}
if (import.meta.main) await pick();
