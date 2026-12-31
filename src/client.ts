import { local } from "./library.js";
import {
  reviewOf,
  eventsOf,
  segmentsOf,
  verified,
  type ReviewItem,
  type Segment,
} from "./contracts.js";
export const recordings = {
  create: (origin: string): Promise<string> => local("", "new", { origin }),
  list: () => local("", "list"),
  // The length and small frame a library row shows, kept with the review.
  summarize: (id: string, lengthMs: number, thumb: Blob) =>
    local(id, "summary", { lengthMs, thumb }),
};
export function reviewContext(id: string) {
  return {
    id,
    get: async () => reviewOf(await local(id, "get"), id),
    events: async () => eventsOf(await local(id, "events")),
    file: (file: string): Promise<string> => local(id, "file", {}, file),
    remove: () => local(id, "delete"),
    save: (items: ReviewItem[]) => local(id, "save", items),
    suggest: (segments: Segment[], items: ReviewItem[]) =>
      local(id, "inference", { segments, items }),
  };
}
export type Context = ReturnType<typeof reviewContext>;
type Provider = "OpenAI" | "Anthropic";
async function providerJob(
  provider: Provider,
  action: string,
  fields: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  signal?.throwIfAborted();
  const unavailable = Error(
    "Check connector 1.3.0 or later and allow the connector in Options.",
  );
  if (!chrome.runtime.connectNative) throw unavailable;
  const port = chrome.runtime.connectNative("app.oi_computer.connector");
  let cancel: (() => void) | undefined;
  try {
    return await new Promise<unknown>((resolve, reject) => {
      cancel = () => reject(signal?.reason);
      signal?.addEventListener("abort", cancel, { once: true });
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        reject(unavailable);
      });
      port.onMessage.addListener((value: unknown) => {
        if (value && typeof value === "object" && "error" in value)
          reject(
            Error(
              provider +
                (value.error === "missing"
                  ? " key missing. Add it under Provider API keys."
                  : value.error === "access"
                    ? " key needs Mac access. Open Options and choose Allow access under Provider API keys."
                    : " operation cancelled or failed. Check Keychain access and provider settings before retrying."),
            ),
          );
        else resolve(value);
      });
      port.postMessage({
        op: "provider",
        version: 1,
        provider,
        action,
        ...fields,
      });
    });
  } finally {
    if (cancel) signal?.removeEventListener("abort", cancel);
    port.disconnect();
  }
}
export const processing = {
  transcribe: async (audio: Blob, signal?: AbortSignal) => {
    if (audio.size > 25000000)
      throw Error(
        "Audio exceeds 25 MB. Use local processing or a shorter recording.",
      );
    const reader = new FileReader();
    const data = await new Promise<string>((resolve, reject) => {
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = () => reject(Error("Could not read audio."));
      reader.readAsDataURL(audio);
    });
    return segmentsOf(
      await providerJob(
        "OpenAI",
        "transcribe",
        { consent: true, audio: data },
        signal,
      ),
    );
  },
  extract: async (
    provider: Provider,
    segments: Segment[],
    frames: string[],
    signal?: AbortSignal,
  ) =>
    verified(
      await providerJob(
        provider,
        "extract",
        {
          consent: true,
          segments: segments.map(({ startMs, endMs, text }) => ({
            startMs,
            endMs,
            text,
          })),
          frames,
        },
        signal,
      ),
      segments,
    ),
  settings: async (
    provider: Provider,
    action: "save" | "test" | "status" | "remove" | "allow",
  ) => {
    const result = await providerJob(provider, action, {});
    if (
      !result ||
      typeof result !== "object" ||
      !("configured" in result) ||
      typeof result.configured !== "boolean"
    )
      throw Error("Invalid provider status.");
    // Connectors before 1.7.0 do not report access and prompt during processing.
    return {
      configured: result.configured,
      access: !("access" in result) || result.access !== false,
    };
  },
};
