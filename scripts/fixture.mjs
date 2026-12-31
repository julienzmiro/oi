import http from "node:http";
import fs from "node:fs";
import { once } from "node:events";

export async function serveFixture() {
  const html = fs.readFileSync(
    new URL("../fixtures/pricing.html", import.meta.url),
  );
  const server = http.createServer((req, res) => {
    if (
      req.method !== "GET" ||
      !["/pricing", "/pricing/annual"].includes(req.url)
    ) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: "http://127.0.0.1:" + server.address().port + "/pricing",
    close: () => server.close(),
  };
}
if (import.meta.main) console.log((await serveFixture()).url);
