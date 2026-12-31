import { evidenceName, type ReviewItem } from "./contracts.js";
import type { EvidenceIndex } from "./evidence.js";
import { format, textHandoff } from "./portable.js";

// What leaves with a review. Every request goes, each with the screenshots
// shown on its card. Errors carry a sentence for the reviewer.
export const sharingFailed =
  "Sharing failed. Nothing was sent or copied. Check connector permission and version in Options, or remove a screenshot and retry.";
const blank = "Fill in or delete the blank request first.";

export const hasScreenshots = (items: ReviewItem[], index: EvidenceIndex) =>
  items.some((item) => index.items.get(item.id)?.assets.length);

// The text for a waiting agent when no request has a screenshot.
export function plainText(items: ReviewItem[], origin?: string) {
  if (!items.length) throw Error("Add a request first.");
  if (items.some((item) => !item.request.trim())) throw Error(blank);
  const text = textHandoff(items, origin);
  if (new TextEncoder().encode(text).length > 100000)
    throw Error("Shorten the review to 100000 bytes of text.");
  return text;
}

// The requests and encoded screenshots for a share.
export async function shareItems(
  items: ReviewItem[],
  index: EvidenceIndex,
  origin?: string,
) {
  if (!items.length) throw Error("Add a request first.");
  if (items.some((item) => !item.request.trim())) throw Error(blank);
  const files = items.flatMap((item) => index.items.get(item.id)?.assets ?? []);
  if (
    items.length > 32 ||
    files.some((f) => f.blob.size > 8 * 1024 * 1024) ||
    files.reduce((n, f) => n + f.blob.size, 0) > 24 * 1024 * 1024
  )
    throw Error(
      "Screenshots can be shared for up to 32 requests, 8 MiB per file and 24 MiB in total. Remove a screenshot and retry.",
    );
  const shared = [];
  for (const [i, item] of items.entries()) {
    const assets = [];
    for (const asset of index.items.get(item.id)?.assets ?? []) {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(asset.blob);
      });
      assets.push({ file: evidenceName("item-" + (i + 1), asset.label), data });
    }
    shared.push({ markdown: format([item], origin), assets });
  }
  return shared;
}
