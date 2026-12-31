// The toolbar icon is the green tile, and the ink tile with the closed red O
// while a recording runs. It cannot animate, so the two are still pictures.
const tile = (name: string) =>
  Object.fromEntries(
    [16, 32, 48].map((size) => [size, "icons/" + name + "-" + size + ".png"]),
  );
export async function showRecording(active: boolean) {
  await Promise.all([
    chrome.action.setIcon({ path: tile(active ? "oi-recording" : "oi") }),
    chrome.action.setBadgeText({ text: active ? "REC" : "" }),
    chrome.action.setPopup({ popup: active ? "" : "popup.html" }),
    chrome.action.setTitle({
      title: active ? "Stop recording" : "Oi computer",
    }),
  ]);
}
