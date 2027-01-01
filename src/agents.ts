import { object } from "./contracts.js";

// Service worker side of agent sessions. Requests and replies are both
// validated here. Pages never reach Native Messaging directly.
// An agent is listed only while it waits for a review of a page.
export type Agent = {
  session: string;
  client: string;
  workspace: string;
  // The origin of the page the agent asked to have reviewed.
  origin: string;
  // The agent's own line on what it changed. May be empty.
  summary: string;
};
const host = "app.oi_computer.connector";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const bytes = (text: string) => new TextEncoder().encode(text).length;
// Labels come from another local process. Keep one bounded plain line.
function plain(value: unknown, limit = 64) {
  return typeof value === "string"
    ? value
        .slice(0, 1024)
        .replace(/[\p{Cc}\p{Cf}\p{Z}]+/gu, " ")
        .trim()
        .slice(0, limit)
    : "";
}
function origin(value: unknown) {
  if (typeof value !== "string" || value.length > 255) return "";
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && url.origin === value ? value : "";
  } catch {
    return "";
  }
}
function agent(value: unknown): Agent | undefined {
  if (
    !object(value) ||
    typeof value.session !== "string" ||
    !uuid.test(value.session) ||
    !origin(value.origin)
  )
    return;
  return {
    session: value.session,
    client: plain(value.client),
    workspace: plain(value.workspace),
    origin: origin(value.origin),
    summary: plain(value.summary, 80),
  };
}
export function agentsOf(value: unknown): Agent[] | null {
  if (!object(value) || !Array.isArray(value.agents)) return null;
  const agents: Agent[] = [];
  const seen = new Set<string>();
  for (const item of value.agents.slice(0, 32)) {
    const entry = agent(item);
    if (!entry || seen.has(entry.session)) continue;
    seen.add(entry.session);
    agents.push(entry);
  }
  return agents;
}
// One machine under its usual names. An agent may say localhost where the
// reviewer opened 127.0.0.1.
function pageKey(value: string) {
  try {
    const url = new URL(value);
    if (["127.0.0.1", "0.0.0.0", "[::1]"].includes(url.hostname))
      url.hostname = "localhost";
    return url.origin;
  } catch {
    return "";
  }
}
// The agents waiting for a review of the page at this origin.
export function waitingOn(agents: Agent[], page: string | undefined) {
  const key = page ? pageKey(page) : "";
  return key ? agents.filter((a) => pageKey(a.origin) === key) : [];
}
// The name a client gives itself, or the one its users know it by.
const clients: Record<string, string> = {
  "claude-code": "Claude Code",
  "codex-mcp-client": "Codex",
};
export const clientName = (a: Agent) =>
  clients[a.client] ?? (a.client || "Agent");
// What the agent said it changed, otherwise where it works.
export function agentName(a: Agent) {
  return [clientName(a), a.summary || a.workspace].filter(Boolean).join(" · ");
}
async function native(message: Record<string, unknown>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reply: unknown = await Promise.race([
      chrome.runtime.sendNativeMessage(host, { ...message, version: 1 }),
      new Promise((resolve) => (timer = setTimeout(resolve, ms, null))),
    ]);
    return object(reply) && reply.version === 1 ? reply : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
const allowed = () =>
  chrome.permissions
    .contains({ permissions: ["nativeMessaging"] })
    .catch(() => false);

// The oldest connector this extension works with. Chrome updates the
// extension by itself but not the connector, so raise this whenever the
// extension starts to need something a newer connector added.
export const minimumConnector = "1.10.0";
function olderThan(release: string, minimum: string) {
  const parts = release.split(".").map(Number);
  for (const [i, wanted] of minimum.split(".").map(Number).entries())
    if (parts[i] !== wanted) return parts[i] < wanted;
  return false;
}
// The Chrome Web Store adds an update address to the manifest. A build loaded
// from a checkout has none, and its connector is built there too.
export const localBuild = () => !chrome.runtime.getManifest().update_url;
export function connectorCommands(local: boolean) {
  return local
    ? {
        get: "npm run connector",
        update: "npm run connector",
        oi: "./release/oi",
      }
    : {
        get: "brew install julienzmiro/oi/oi",
        update: "brew upgrade oi",
        oi: "oi",
      };
}
// What Options says when the connector does not answer. Its install commands
// are above this line.
export function connectorUnavailable(local: boolean) {
  return (
    "Connector unavailable. Install it with the commands above, then check again. If it is already installed, run " +
    connectorCommands(local).oi +
    " doctor in " +
    (local ? "your Oi checkout." : "Terminal.")
  );
}
// What Options says about the connector's answer to a status request.
export function connectorState(response: unknown, local: boolean) {
  if (
    !object(response) ||
    typeof response.release !== "string" ||
    !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(response.release) ||
    !Number.isSafeInteger(response.version)
  )
    throw Error("Invalid connector response");
  if (response.version !== 1 || response.status === "incompatible")
    return "Incompatible connector. Upgrade the connector and extension, then check again.";
  if (response.status !== "connected")
    throw Error("Unexpected connector status");
  if (olderThan(response.release, minimumConnector)) {
    const { update, oi } = connectorCommands(local);
    return (
      "Update the connector. Version " +
      response.release +
      " is installed and Oi needs " +
      minimumConnector +
      " or later. In " +
      (local ? "your Oi checkout" : "Terminal") +
      " run " +
      update +
      ", then " +
      oi +
      " install --apply, and check again."
    );
  }
  return "Installed · version " + response.release + " · protocol 1";
}

// Null means no connector: no permission, none installed or no answer. A
// connector before 1.9.0 answers without agents this version can send to.
async function list() {
  if (!(await allowed())) return null;
  const reply = await native({ op: "sessions" }, 6000);
  return reply && { agents: agentsOf(reply) ?? [] };
}

async function deliver(request: Record<string, unknown>) {
  const { session, text, reference } = request;
  const page = origin(request.origin);
  if (
    typeof session !== "string" ||
    !uuid.test(session) ||
    !page ||
    typeof text !== "string" ||
    !text.trim() ||
    bytes(text) > 100000 ||
    Object.keys(request).length !== (reference === undefined ? 5 : 6)
  )
    throw Error();
  if (
    reference !== undefined &&
    (typeof reference !== "string" ||
      !/^[a-f0-9]{64}$/.test(reference) ||
      !text.includes("Reference " + reference + "\n"))
  )
    throw Error();
  if (!(await allowed())) return { status: "unavailable" };
  const reply = await native(
    {
      op: "agentDeliver",
      session,
      deliveryId: crypto.randomUUID(),
      text,
      origin: page,
      ...(reference === undefined ? {} : { reference }),
    },
    25000,
  );
  const known = ["delivered", "unavailable", "evidenceUnavailable"];
  // Silence after the request left is never read as a failure.
  return {
    status:
      reply && typeof reply.status === "string" && known.includes(reply.status)
        ? reply.status
        : "unconfirmed",
  };
}
export async function agentRequest(
  request: Record<string, unknown>,
  listOnly: boolean,
): Promise<unknown> {
  if (request.action === "list" && Object.keys(request).length === 2)
    return list();
  if (listOnly) throw Error();
  if (request.action === "deliver") return deliver(request);
  throw Error();
}
