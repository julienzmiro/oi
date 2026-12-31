import assert from "node:assert/strict";
import type { Page } from "playwright";
import type { CaptureEvent } from "./contracts.js";

export async function measureCheckpoints(page: Page) {
  const runs = await page.evaluate(async () => {
    const { local, CaptureWriter }: typeof import("./library.js") =
      await import(chrome.runtime.getURL("library.js"));
    const results = [];
    const encoder = new TextEncoder();
    for (const seconds of [300, 1800]) {
      const id = await local("", "new");
      const writer = new CaptureWriter(id, () => {});
      const times: number[] = [];
      let peak = 0,
        bytes = 0,
        eventBytes = 0,
        batches = 0,
        writes = 0;
      const original = IDBObjectStore.prototype.add;
      const put = IDBObjectStore.prototype.put;
      // Logical payload submitted to IndexedDB, excluding engine/index overhead.
      function count(value: unknown) {
        const size = encoder.encode(JSON.stringify(value)).length;
        bytes += size;
        writes++;
        if (value && typeof value === "object" && "body" in value) {
          if (value.body instanceof Blob) bytes += value.body.size;
          else if (Array.isArray(value.body)) {
            eventBytes += size;
            batches++;
          }
        }
      }
      const audio = new Uint8Array(2048);
      const video = new Uint8Array(16384);
      const sample = (ms: number) =>
        writer.sample({
          ms,
          x: 10,
          y: 12,
          w: 800,
          h: 600,
          page: "/fixture",
          kind: "tick",
          target: {
            role: "button",
            name: "Try",
            rect: { x: 0, y: 0, width: 80, height: 40 },
          },
        });
      try {
        IDBObjectStore.prototype.add = function (value) {
          count(value);
          return original.call(this, value);
        };
        IDBObjectStore.prototype.put = function (value) {
          count(value);
          return put.call(this, value);
        };
        for (let i = 0; i < seconds; i++) {
          for (let n = 0; n < 10; n++) sample(i * 1000 + n * 100);
          audio[0] = video[0] = i % 256;
          const start = performance.now();
          writer.append("audio", new Blob([audio]));
          writer.append("video", new Blob([video]));
          peak = Math.max(peak, writer.pending);
          await writer.drain();
          if (writer.failure) throw Error(writer.failure);
          times.push(performance.now() - start);
        }
        sample(seconds * 1000);
        await writer.finish("");
      } finally {
        IDBObjectStore.prototype.add = original;
        IDBObjectStore.prototype.put = put;
      }
      const events: CaptureEvent[] = await local(id, "events");
      if (
        events.length !== seconds * 10 + 1 ||
        !events.every((e, i) => e.ms === i * 100)
      )
        throw Error("Lost, duplicated or reordered events");
      if ((await local(id, "get")).events?.length)
        throw Error("History copied into metadata");
      for (const [file, size] of [
        ["audio.webm", audio.length],
        ["video.webm", video.length],
      ] as const) {
        const url = await local(id, "file", {}, file);
        try {
          const stored = new Uint8Array(await (await fetch(url)).arrayBuffer());
          if (stored.length !== seconds * size) throw Error("Missing media");
          for (let i = 0; i < seconds; i++)
            if (stored[i * size] !== i % 256) throw Error("Reordered media");
        } finally {
          URL.revokeObjectURL(url);
        }
      }
      times.sort((a, b) => a - b);
      results.push({
        seconds,
        peak,
        bytes,
        eventBytes,
        batches,
        writes,
        meanMs: times.reduce((a, b) => a + b, 0) / seconds,
        p95Ms: times[Math.floor(seconds * 0.95)],
      });
      await local(id, "delete");
    }
    return results;
  });
  const [short, long] = runs;
  for (const run of runs) {
    console.log("IndexedDB checkpoint measurements", run);
    assert.equal(run.batches, run.seconds + 1);
    assert.equal(run.peak, 2);
  }
  for (const field of ["eventBytes", "bytes", "writes"] as const) {
    const ratio = long[field] / short[field];
    assert(ratio > 5.8 && ratio < 6.3, field + " did not scale linearly");
  }
}

export async function injectQuota(control: Page) {
  await control.evaluate(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (value) {
      if (this.name === "chunks" && value.type === "events") {
        IDBObjectStore.prototype.add = add;
        throw new DOMException("Synthetic quota", "QuotaExceededError");
      }
      return add.call(this, value);
    };
  });
  await control
    .locator("#status")
    .getByText(/quota exceeded/i)
    .waitFor();
}

export async function verifyRecovery(page: Page, quota: boolean) {
  const warning = quota ? /quota exceeded/i : /Interrupted capture/;
  await page.getByText(warning).waitFor();
  await page.locator("section.review button.name").click();
  await page.locator("canvas").waitFor({ state: "attached" });
  await page
    .locator("video")
    .evaluate((node) => (node as HTMLVideoElement).play());
  await page.waitForFunction(
    () => document.querySelector("video")!.currentTime > 0.25,
  );
  const state = await page.evaluate(async () => {
    const { local } = await import(chrome.runtime.getURL("library.js"));
    const [review] = await local("", "list");
    const events: CaptureEvent[] = await local(review.id, "events");
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("oi");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const count = (type: string) =>
      new Promise<number>((resolve, reject) => {
        const req = db
          .transaction("chunks")
          .objectStore("chunks")
          .index("stream")
          .count([review.id, type]);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const video = await count("video"),
      batches = await count("events");
    db.close();
    return {
      video,
      batches,
      count: events.length,
      ordered: events.every((e, i) => !i || events[i - 1].ms <= e.ms),
    };
  });
  assert(state.video >= 2 && state.count > 0 && state.ordered);
  assert.equal(state.batches, state.video);
  await page.getByLabel("More actions").click();
  await page.getByText("Delete recording and review").click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete review" })
    .click();
  await checkDiscard(page);
  console.log(
    quota ? "Quota rollback" : "Interrupted capture",
    "reopened with playable media and ordered events",
    state,
  );
}

export async function checkDiscard(page: Page) {
  await page.getByRole("tab", { name: "Reviews", selected: true }).waitFor();
  const counts = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("oi");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const counts = await Promise.all(
      ["reviews", "chunks"].map(
        (name) =>
          new Promise<number>((resolve, reject) => {
            const req = db.transaction(name).objectStore(name).count();
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          }),
      ),
    );
    db.close();
    return counts;
  });
  assert.deepEqual(counts, [0, 0]);
}
