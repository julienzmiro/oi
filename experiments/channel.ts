import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { synthetic } from "./picker.js";
import net from "node:net";
import { realpathSync } from "node:fs";
const cwd = realpathSync(".");
if (!/^\/private\/tmp\/oi-computer\.\w+\/[ab]$/.test(cwd))
  throw Error("Disposable workspace required");
const server = new Server(
  { name: "oi", version: "1" },
  { capabilities: { experimental: { "claude/channel": {} } } },
);
const listener = net.createServer((socket) => {
  if (!cwd.endsWith("/b")) return socket.end("Control only");
  listener.close();
  server
    .notification({
      method: "notifications/claude/channel",
      params: { content: synthetic },
    })
    .then(
      () => socket.end("Written to transport only"),
      () => socket.end("Unconfirmed"),
    );
});
server.oninitialized = () =>
  listener.listen(cwd + "/" + crypto.randomUUID() + ".sock");
server.onclose = () => listener.close();
await server.connect(new StdioServerTransport());
