import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { synthetic } from "./picker.js";
import { z } from "zod";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import net from "node:net";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const root = fs.mkdtempSync("/private/tmp/oi-computer.");
const clients: Client[] = [];
async function launch(label: string) {
  const cwd = root + "/" + label;
  fs.mkdirSync(cwd, { recursive: true });
  const client = new Client({ name: "oi-test", version: "1" });
  clients.push(client);
  const received: string[] = [];
  client.setNotificationHandler(
    z.object({
      method: z.literal("notifications/claude/channel"),
      params: z.object({ content: z.string() }),
    }),
    (m) => {
      received.push(m.params.content);
    },
  );
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("channel.js", import.meta.url))],
      cwd,
    }),
  );
  for (let n = 0; n < 100; n++) {
    const socket = fs.readdirSync(cwd).find((s) => s.endsWith(".sock"));
    if (socket) return { path: cwd + "/" + socket, received, client };
    await delay(20);
  }
  throw Error("No channel registration");
}
async function trigger(path: string) {
  const socket = net.createConnection(path);
  socket.setTimeout(2000, () => socket.destroy(Error("Timeout")));
  let output = "";
  socket.on("data", (data) => (output += data));
  await once(socket, "end");
  return output;
}
try {
  const a = await launch("a"),
    b = await launch("b");
  assert.equal(await trigger(a.path), "Control only");
  assert.equal(await trigger(b.path), "Written to transport only");
  await delay(100);
  assert.deepEqual(b.received, [synthetic]);
  assert.deepEqual(a.received, []);
  await assert.rejects(trigger(b.path));
  await b.client.close();
  const next = await launch("b");
  assert.notEqual(next.path, b.path);
  await assert.rejects(trigger(b.path));
  assert.deepEqual(next.received, []);
  console.log(
    "MCP transport only: target, control, duplicate and stale socket checks passed",
  );
} finally {
  await Promise.all(clients.map((c) => c.close()));
  fs.rmSync(root, { recursive: true, force: true });
}
