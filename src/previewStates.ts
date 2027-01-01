// The states the localhost preview can show, one per first path segment:
// /first-run/review.html is the review page as a new install sees it. The
// preview runs the built pages and the service worker code against a fake
// Chrome and a fake connector (src/preview.ts). Everything a state changes
// is listed here, and scripts/preview.mjs reads the same list.
export type PreviewState = {
  // One line for the index page.
  about: string;
  // Chrome's answer for the microphone.
  microphone: "granted" | "prompt" | "denied";
  // Whether the Oi icon is pinned to the toolbar.
  pinned: boolean;
  // The keys that open the popup. Empty when none is set.
  shortcut: string;
  platform: { os: "mac" | "win" | "linux"; arch: "arm64" | "x86-64" };
  // none: Chrome has not been allowed to reach it. missing: allowed, but
  // nothing answers. incompatible: a connector with another protocol answers.
  // outdated: one older than the extension needs answers. installing:
  // nothing answers until the page loses focus, as when it is installed in
  // Terminal.
  connector:
    | "none"
    | "missing"
    | "incompatible"
    | "outdated"
    | "installing"
    | "installed";
  keys: Record<"OpenAI" | "Anthropic", "missing" | "ready" | "locked">;
  // What chrome.storage.local holds on a first visit.
  stored: Record<string, unknown>;
  // Agents waiting for a review of the recorded page.
  agents: number;
  // Reviews in the library on a first visit.
  library: boolean;
  // Whether the extension is loaded from a checkout, not from the store.
  local: boolean;
  // Whether the speech model is in the build.
  model: boolean;
  // What local transcription returns and how long it takes. A cloud provider
  // takes as long over each of its stages.
  speech: "requests" | "nothing" | "fails";
  processingMs: number;
  // Whether the popup opens over a page that can be recorded.
  recordable: boolean;
  // Whether saving a recording runs out of space.
  full: boolean;
};

const ready: PreviewState = {
  about: "Set up, with reviews in the library and the connector installed.",
  microphone: "granted",
  pinned: true,
  shortcut: "⌥O",
  platform: { os: "mac", arch: "arm64" },
  connector: "installed",
  keys: { OpenAI: "missing", Anthropic: "missing" },
  stored: { microphone: true, welcomed: true },
  agents: 0,
  library: true,
  local: false,
  model: true,
  speech: "requests",
  processingMs: 1500,
  recordable: true,
  full: false,
};
const state = (about: string, changes: Partial<PreviewState>) => ({
  ...ready,
  ...changes,
  about,
});

export const previewStates: Record<string, PreviewState> = {
  default: ready,
  "first-run": state(
    "A new install: nothing allowed, not pinned, no connector and no reviews.",
    {
      microphone: "prompt",
      pinned: false,
      connector: "none",
      stored: {},
      library: false,
    },
  ),
  "agent-waiting": state("One agent is waiting for a review of the page.", {
    agents: 1,
  }),
  "agents-waiting": state("Two agents are waiting for a review of the page.", {
    agents: 2,
  }),
  "no-connector": state(
    "Reviews in the library, without the connector: copies are text only.",
    { connector: "none" },
  ),
  "connector-missing": state(
    "Chrome may reach the connector, but none is installed.",
    { connector: "missing" },
  ),
  "connector-installing": state(
    "The connector is installed while you are away. Open Options, switch to another app and come back.",
    { connector: "installing" },
  ),
  "connector-incompatible": state(
    "A connector with another protocol answers.",
    { connector: "incompatible" },
  ),
  "connector-outdated": state(
    "The connector is older than the extension needs.",
    { connector: "outdated" },
  ),
  "local-build": state(
    "Loaded from a checkout, so Options shows the commands that build the connector.",
    { local: true, connector: "missing" },
  ),
  "local-build-outdated": state(
    "Loaded from a checkout, with a connector older than the extension needs.",
    { local: true, connector: "outdated" },
  ),
  "cloud-keys": state(
    "OpenAI is chosen for requests with a saved key. The Anthropic key needs Mac access.",
    {
      keys: { OpenAI: "ready", Anthropic: "locked" },
      stored: {
        ...ready.stored,
        extraction: "OpenAI",
        extractionConsent: "OpenAI",
      },
    },
  ),
  "no-model": state("A build without the speech model.", { model: false }),
  processing: state(
    "Processing takes 30 seconds. Open Recording and choose Stop.",
    { processingMs: 30000 },
  ),
  "no-speech": state(
    "Nothing is recognized in a new recording. Open Recording and choose Stop.",
    { speech: "nothing" },
  ),
  "processing-fails": state(
    "The speech model fails on a new recording. Open Recording and choose Stop.",
    { speech: "fails" },
  ),
  "microphone-denied": state("Chrome is set to refuse the microphone.", {
    microphone: "denied",
    stored: { welcomed: true },
  }),
  "unrecordable-tab": state(
    "The popup over a tab that cannot be recorded, such as a new tab.",
    { recordable: false },
  ),
  "storage-full": state(
    "Chrome runs out of space a few seconds into a recording. Open Recording.",
    { full: true },
  ),
  "other-platform": state("Windows on Intel, where there is no connector.", {
    platform: { os: "win", arch: "x86-64" },
    connector: "none",
    shortcut: "Alt+O",
  }),
};

// The page the fixture recording was made on, and that agents wait for.
export const previewPage = "https://fixture.invalid/pricing";
// What the reviewer says in the fixture recording, on its clock in seconds.
// The preview's speech worker returns these lines, and the fixture pointer
// is over the element each line is about while it is spoken.
export const previewSpeech = [
  { timestamp: [0.9, 2.6], text: "Make this button a little smaller." },
  // Goes on about the button, so both lines are one request.
  {
    timestamp: [2.7, 4.3],
    text: "It should still line up with the other two.",
  },
  {
    timestamp: [4.6, 9],
    text: "See how the whole row moves? Keep the highlight, but stop that jump.",
  },
  { timestamp: [10.4, 12.6], text: "The heading is too big on this page." },
] as const;
