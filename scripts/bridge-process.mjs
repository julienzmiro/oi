import fs from "node:fs";
import net from "node:net";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
const root = process.cwd() + "/ipc";
const stat = fs.lstatSync(root);
assert(
  stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o077),
);
const hash = (b) => createHash("sha256").update(b).digest("hex");
const route = (r) => root + "/" + hash(r).slice(0, 32);
const version = { name: "bridge", version: "0" };
const reference = z.uuid();
const evidence = z.object({
  reference,
  itemId: z.string().max(32),
  file: z.enum(["still.png", "shift.webm"]),
});
const limit = 4 * 1024 * 1024;
if (process.argv[2] === "mcp") {
  const server = new McpServer(version);
  for (const tool of ["get_review", "get_evidence"]) {
    server.registerTool(
      tool,
      { inputSchema: tool === "get_review" ? { reference } : evidence.shape },
      (args) =>
        new Promise((resolve) => {
          const s = net.connect(route(args.reference));
          const fail = () => {
            s.destroy();
            resolve({
              isError: true,
              content: [
                {
                  type: "text",
                  text: "Unavailable or interrupted. Share again.",
                },
              ],
            });
          };
          const timer = setTimeout(fail, 5000);
          s.on("close", () => clearTimeout(timer)).on("error", fail);
          let buf = "";
          s.on("data", (b) => {
            buf += b;
            if (buf.length > limit * 1.4) fail();
          });
          s.on("end", () => {
            try {
              const result = JSON.parse(buf);
              if (result.text === "Pro: still.png, shift.webm")
                return resolve({
                  content: [{ type: "text", text: result.text }],
                });
              const bytes = Buffer.from(result.data, "base64");
              assert(bytes.length <= limit && hash(bytes) === result.digest);
              resolve({
                content: [
                  args.file === "still.png"
                    ? {
                        type: "image",
                        mimeType: "image/png",
                        data: result.data,
                      }
                    : {
                        type: "resource",
                        resource: {
                          uri: "fixture:shift.webm",
                          mimeType: "video/webm",
                          blob: result.data,
                        },
                      },
                ],
              });
            } catch {
              fail();
            }
          });
          s.write(JSON.stringify({ tool, ...args }) + "\n");
        }),
    );
  }
  await server.connect(new StdioServerTransport());
} else {
  assert.equal(process.argv[2], fs.readFileSync("origin", "utf8"));
  host();
}
function host() {
  function send(body) {
    const b = Buffer.from(JSON.stringify({ v: 1, ...body }));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(b.length);
    process.stdout.write(Buffer.concat([header, b]));
  }
  let grant,
    active,
    frames = Buffer.alloc(0);
  const server = net.createServer((s) => {
    s.on("error", () => s.destroy());
    if (active) return s.destroy();
    const a = (active = { s, parts: [] });
    const timer = setTimeout(() => s.destroy(), 4000);
    s.once("close", () => {
      clearTimeout(timer);
      if (active === a) active = undefined;
    });
    let line = "";
    s.on("data", (b) => {
      line += b;
      if (line.length > 1024 || a.req) return s.destroy();
      if (!line.endsWith("\n")) return;
      try {
        const request = JSON.parse(line);
        assert(request.reference === grant);
        const args =
          request.tool === "get_review"
            ? { reference: grant }
            : evidence.parse(request);
        assert(["get_review", "get_evidence"].includes(request.tool));
        a.req = { ...args, tool: request.tool, id: randomUUID(), seq: 0 };
        send(a.req);
      } catch {
        s.destroy();
      }
    });
  });
  function receive(m) {
    assert(m.v === 1);
    if (!grant) {
      grant = reference.parse(m.reference);
      assert.deepEqual(Object.keys(m).sort(), ["reference", "v"]);
      server.listen(route(grant), () => send({ ready: process.pid }));
      return;
    }
    const a = active;
    assert(a?.req && a.req.id === m.id, "unsolicited native response");
    const { req, s, parts } = a;
    if (m.error || req.seq !== m.seq) return s.destroy();
    if (req.tool === "get_review")
      return s.end(JSON.stringify({ text: m.text }));
    if (!parts.length) {
      a.size = m.size;
      a.digest = m.digest;
    }
    const chunk = 256 * 1024;
    const b = Buffer.from(m.data, "base64");
    assert(
      Number.isSafeInteger(m.size) &&
        m.size > 0 &&
        m.size <= limit &&
        m.size === a.size &&
        m.digest === a.digest,
    );
    assert(b.length === Math.min(chunk, m.size - chunk * req.seq));
    parts.push(b);
    if (++req.seq * chunk < m.size) return send(req);
    const bytes = Buffer.concat(parts);
    assert(hash(bytes) === m.digest);
    s.end(JSON.stringify({ data: bytes.toString("base64"), digest: m.digest }));
  }
  process.stdin
    .on("end", () => process.exit())
    .on("data", (b) => {
      frames = Buffer.concat([frames, b]);
      while (frames.length >= 4) {
        const n = frames.readUInt32LE();
        assert(n <= 400000);
        if (frames.length < n + 4) return;
        receive(JSON.parse(frames.subarray(4, n + 4)));
        frames = frames.subarray(n + 4);
      }
    });
}
