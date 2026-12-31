import {
  reviewOf,
  checkVersion,
  schemaVersion,
  itemsOf,
  eventsOf,
  segmentsOf,
  type ReviewItem,
  type CaptureEvent,
} from "./contracts.js";
type RequestItem = ReviewItem;
const sourceKey = (item: RequestItem) =>
  JSON.stringify([item.startMs, item.quote.trim()]);

// Keep manual edits when processing again.
function mergeSuggestions(
  review: {
    items: RequestItem[];
    generated?: RequestItem[];
    removed?: string[];
  },
  incoming: RequestItem[],
) {
  const baseline = new Map(
    review.generated?.map((item) => [item.id, JSON.stringify(item)]),
  );
  const fixed = review.items.filter(
    (item) => baseline.get(item.id) !== JSON.stringify(item),
  );
  const blocked = new Set([...(review.removed ?? []), ...fixed.map(sourceKey)]);
  const generated = incoming.filter((item) => !blocked.has(sourceKey(item)));
  return { items: [...fixed, ...generated], generated };
}

function open(name: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("reviews", { keyPath: "id" });
      request.result
        .createObjectStore("chunks", { autoIncrement: true })
        .createIndex("stream", ["id", "type"]);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
const database = open("oi");
function get<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function local(
  id: string,
  op:
    | "list"
    | "new"
    | "audio"
    | "video"
    | "finish"
    | "file"
    | "events"
    | "get"
    | "delete"
    | "inference"
    | "summary"
    | "save",
  body: any = {},
  file = "",
): Promise<any> {
  const current = await database;
  if (op === "list") {
    const rows = await get(
      current.transaction("reviews").objectStore("reviews").getAll(),
    );
    return rows
      .map((row) => {
        try {
          const { id, created, page, origin, warning, items } = reviewOf(
            row,
            row.id,
          );
          return {
            id,
            created,
            page: page ?? items[0]?.page,
            origin,
            warning,
            requests: items.length,
            ...(typeof row.lengthMs === "number" &&
            Number.isFinite(row.lengthMs) &&
            row.lengthMs >= 0 &&
            row.thumb instanceof Blob
              ? { lengthMs: row.lengthMs as number, thumb: row.thumb as Blob }
              : {}),
          };
        } catch (error) {
          return {
            id: row.id,
            created: typeof row.created === "string" ? row.created : "",
            blocked: true,
            warning:
              error instanceof Error ? error.message : "Unreadable review",
          };
        }
      })
      .sort((a, b) => b.created.localeCompare(a.created));
  }
  const tx = current.transaction(
    ["reviews", "chunks"],
    ["get", "events", "file"].includes(op) ? "readonly" : "readwrite",
  );
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || Error("Storage failed"));
  });
  const reviews = tx.objectStore("reviews"),
    chunks = tx.objectStore("chunks"),
    index = chunks.index("stream");
  async function run() {
    if (op === "new") {
      const id = crypto.randomUUID();
      reviews.add({
        schemaVersion,
        id,
        created: new Date().toISOString(),
        warning:
          "Interrupted capture. Only committed media and interactions are available.",
        items: [],
        ...(typeof body.origin === "string" && body.origin.length <= 255
          ? { origin: body.origin }
          : {}),
      });
      return id;
    }
    const r = reviewOf(await get(reviews.get(id)), id);
    if (op === "file") {
      const parts = await get(index.getAll([id, file.split(".")[0]]));
      for (const part of parts) {
        checkVersion(part);
        if (!(part.body instanceof Blob)) throw Error("Invalid media chunk.");
      }
      if (!parts.length) throw Error("No media saved");
      return URL.createObjectURL(
        new Blob(
          parts.map((p) => p.body),
          { type: parts[0].body.type },
        ),
      );
    }
    if (op === "get") return r;
    function appendEvents(batch: unknown) {
      const events = eventsOf(batch);
      if (!events.length) return;
      // Equal index keys are ordered by the auto-incrementing primary key.
      chunks.add({ schemaVersion, id, type: "events", body: events });
      if (r.page === undefined) {
        r.page = events[0].page;
        if (op !== "finish") reviews.put(r);
      }
    }
    switch (op) {
      case "audio":
      case "video":
        if (!(body.media instanceof Blob) || !body.media.size)
          throw Error("Invalid media chunk.");
        chunks.add({ schemaVersion, id, type: op, body: body.media });
        if (op === "video") appendEvents(body.events);
        break;
      case "delete":
        for (const type of ["audio", "video", "events"]) {
          const cursor = index.openCursor([id, type]);
          await new Promise<void>((resolve, reject) => {
            cursor.onerror = () => reject(cursor.error);
            cursor.onsuccess = () => {
              const entry = cursor.result;
              if (!entry) return resolve();
              try {
                checkVersion(entry.value);
                entry.delete();
                entry.continue();
              } catch (error) {
                reject(error);
              }
            };
          });
        }
        reviews.delete(id);
        break;
      case "events": {
        const history = r.events ?? [];
        for (const batch of await get(index.getAll([id, "events"]))) {
          checkVersion(batch);
          for (const event of eventsOf(batch.body)) history.push(event);
        }
        return history;
      }
      case "inference":
        reviews.put({
          ...r,
          segments: segmentsOf(body.segments),
          ...(body.items.length
            ? mergeSuggestions(r, itemsOf(body.items))
            : {}),
        });
        break;
      case "summary":
        if (
          typeof body.lengthMs !== "number" ||
          !Number.isFinite(body.lengthMs) ||
          body.lengthMs < 0 ||
          !(body.thumb instanceof Blob)
        )
          throw Error("Invalid review summary.");
        reviews.put({ ...r, lengthMs: body.lengthMs, thumb: body.thumb });
        break;
      case "finish":
        appendEvents(body.events);
        reviews.put({ ...r, warning: String(body.warning ?? "") });
        break;
      case "save": {
        const items = itemsOf(body);
        const retained = new Map(
          items.map((item) => [item.id, sourceKey(item)]),
        );
        const removed = new Set<string>(r.removed);
        for (const item of r.items)
          if (item.quote && retained.get(item.id) !== sourceKey(item))
            removed.add(sourceKey(item));
        reviews.put({ ...r, items, removed: [...removed] });
        break;
      }
      default:
        throw Error("Unsupported storage operation");
    }
    return true;
  }
  try {
    return (await Promise.all([run(), done]))[0];
  } catch (error) {
    // A synchronous failure after the first add must roll back the whole batch.
    try {
      tx.abort();
    } catch {
      /* The database already aborted this transaction. */
    }
    await done.catch(() => {});
    throw error;
  }
}

// Serialize recorder callbacks. Snapshot events when video arrives, not when
// the transaction eventually runs. A failed write ends the playable prefix.
export class CaptureWriter {
  private tail = Promise.resolve();
  private events: CaptureEvent[] = [];
  private lastMs = 0;
  pending = 0;
  failure = "";
  constructor(
    private readonly id: string,
    private readonly failed: () => void,
  ) {}
  sample(event: CaptureEvent) {
    this.lastMs = Math.max(this.lastMs, event.ms);
    this.events.push({ ...event, ms: this.lastMs });
  }
  append(type: "audio" | "video", media: Blob) {
    if (this.failure || !media.size) return;
    const events = type === "video" ? this.events : [];
    if (type === "video") this.events = [];
    this.pending++;
    this.tail = this.tail.then(async () => {
      try {
        if (!this.failure) await local(this.id, type, { media, events });
      } catch (error) {
        this.failure =
          error instanceof DOMException && error.name === "QuotaExceededError"
            ? "Storage quota exceeded. Free space before recording again."
            : "Storage write failed. Check available space.";
        this.failed();
      } finally {
        this.pending--;
      }
    });
  }
  drain() {
    return this.tail;
  }
  async finish(reason: string) {
    await this.drain();
    const warning = [reason, this.failure].filter(Boolean).join(" ");
    await local(this.id, "finish", {
      events: this.failure ? [] : this.events,
      warning,
    });
    this.events = [];
    return warning;
  }
}
// What a review is called: where it was recorded, when, and how much is in
// it. Its first request is one of several and says little about the rest.
export function reviewName(review: Named) {
  return reviewParts(review).filter(Boolean).join(" · ");
}
type Named = {
  origin?: string;
  page?: string;
  created: string;
  requests: number;
};
// The same three, apart: the page, the date and the number of requests.
export function reviewParts(review: Named): [string, string, string] {
  let host = "";
  try {
    host = review.origin ? new URL(review.origin).host : "";
  } catch {
    /* A review from before origins were recorded. */
  }
  const when = new Date(review.created);
  return [
    host + (review.page ?? ""),
    Number.isNaN(when.getTime())
      ? review.created
      : when.toLocaleString(undefined, {
          dateStyle: "medium",
          timeStyle: "short",
        }),
    review.requests === 1
      ? "1 request"
      : (review.requests || "No") + " requests",
  ];
}
