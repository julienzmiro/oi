# Chrome library and optional CLI

This page explains how the parts of Oi fit together and which decisions to keep. The [README](../README.md) covers using it.

## Scope

- **One browser library.** The extension owns every recording and its editable review. The library, replay and editor are the same with or without the connector, and installing or removing the connector leaves them intact.
- **Useful alone.** A developer can record, review and copy a review as text without an account, provider key, terminal or connector.
- **One tab, one page origin.** A recording covers one Chrome tab and stops when the page moves to another origin. Canvases and frames are recorded as pixels, without details of the elements inside.
- **The reviewer decides.** Stopping never sends anything. The button that names the destination is the confirmation. Only the reviewer's requests define tasks, and page content is untrusted evidence. In a prompt, everything that came from the page is inside quotes, including the steps, and characters nobody can see are removed.
- **Left out on purpose.** Starting conversations from Chrome, guessing the project, sending to an agent that did not ask, downloading a review as files, letting an agent list the library, team accounts, hosted libraries and a second graphical app.

## Boundaries

| Owner | Responsibilities | Lifetime |
| --- | --- | --- |
| Chrome review UI and browser library | Capture, edit, process locally, render evidence, show the screenshots that would be shared, copy, grant and revoke access | Recordings persist in the originating Chrome profile |
| Extension service worker | Own the Native Messaging port and route approved requests independently of the review tab | Active work or live shares only |
| CLI installer | Install one stable executable, register the browser host and configure selected agent integrations | Runs on explicit setup, repair, upgrade or removal |
| Native Messaging host | Validate browser requests, expose active shares over local IPC, list agents waiting for a review, hand a confirmed review to one of them and handle approved provider jobs | Chrome starts it on demand |
| MCP server | Translate read-only tool calls into requests for approved content. Announce itself as an agent session and say which page its agent wants reviewed. Hand a delivered review to the agent: start its next turn in Claude Code and Codex, or return it from a pending wait elsewhere | Agent launches it over stdio. The session ends with the process |

One distribution can run several processes. Keep Native Messaging framed JSON and MCP stdio separate. Chrome invokes the registered executable with the calling extension origin as an argument. Use a dedicated entry point or dispatch that invocation explicitly. A host manifest cannot supply arbitrary CLI subcommands. Keep stdout reserved for each protocol.

## Three handoffs behind one button

**Copy for AI** is the one way to hand a review over. What it copies depends on the review, and one more handoff skips the paste.

1. **Text.** A review without screenshots, or a browser without the connector, copies the portable text prompt. No connector calls or share creation.
2. **Reference.** With screenshots and the connector, **Copy for AI** is the single confirmation and there is no dialog. Every request is shared, each with the screenshots left on its card. Nothing is said before sharing. The README and the connector guide say who can read a share and for how long, and a line under the header says how many screenshots went with it and until when, with **Stop sharing**, for as long as the review is shared. The service worker opens a port and issues an expiring reference, and Chrome copies a prompt with that reference and the tool instructions. The user pastes it into an MCP-enabled agent. With no screenshot left on the review the button copies the text. A share that fails or exceeds its limits is reported as a problem and nothing is copied. When Chrome refuses the clipboard the text is shown selected in the column.
3. **Waiting agent.** Every `oi mcp` process announces a session after `initialize` on a UUID-named socket in a private `sessions` directory beside `routes`. The routes directory keeps holding one entry per active share and nothing else. After its agent asked for a review with `request_review`, or while it is in `wait_for_review`, the session reports a bounded client label, the workspace folder name, the origin of the page the agent named and its one-line summary. Listing shares nothing. When exactly one session waits on the origin a review was recorded on, the header button names its client and the line under the header says what it changed and where it works. On that one named button the host hands the prompt to that session. The session starts the agent's next turn on it, or the pending wait returns it. The host reports delivered, unavailable or unconfirmed. For evidence, establish and verify the approved share first.

Recording and the popup read the address of one tab through `activeTab`, which opening Oi on it grants until the tab leaves the site. The `tabs` permission is not needed and Chrome would describe it as reading the browsing history, so do not add it for a convenience. A badge that marked pages an agent waits on was removed for that reason before the first store release.

Nothing is queued. A session whose agent neither asked nor waits, or named another page, is not offered. The sessions waiting on the page are listed beside the send button with **Copy for AI**: one is sent to with one click, and several are chosen from. A prompt that was not delivered is copied instead, and an approved share stays active so the pasted prompt works. Never send a reduced prompt silently if sharing fails.

## How an agent session works

```text
Chrome review -> service worker -> Chrome-started host
                                        |
                              session socket (framed JSON)
                                        |
Agent <- stdio MCP <- one poll loop over stdin and the session socket
```

- The MCP server is single-threaded. One poll loop reads stdin and accepts session connections, so a pending wait still answers `ping`, sees `notifications/cancelled` and stdin EOF, and accepts deliveries. Stdout carries MCP only.
- The session protocol is versioned framed JSON with `describe` and `deliver`. Text is bounded at 100000 bytes. Delivery IDs are deduplicated. `describe` reports whether a request is open or a wait is pending and, while it is, the origin and summary the agent gave. `deliver` names that origin and is refused unless a request or a wait on it is open. Version 2 began with connector 1.9.0, and a session started by an earlier connector is not listed. Nothing is written to disk. A killed process leaves a socket that the next listing or session start removes under the directory lock.
- A wait never outlives its budget. The default is 50 seconds and `oi mcp --wait SECONDS` raises it when setup also controls the client timeout. On expiry the tool answers that nothing arrived and tells the agent to call again, or to stop after 15 minutes of waiting. A delivery that arrives after a wait was cancelled or expired is refused and never written to a client that stopped listening.
- A session offers one of two tools. `request_review` returns at once and the agent ends its turn, where the client can start a turn in an idle session. `wait_for_review` holds the turn open everywhere else. Both take the same arguments and the host and extension treat them alike.
- Claude Code gives its servers `CLAUDE_CODE_MESSAGING_SOCKET` and `CLAUDE_CODE_MESSAGING_TOKEN`. The session writes an auth line and one `{"type":"user","message":{"role":"user","content":…}}` line to that socket, which starts a turn in the idle session. The socket answers nothing, so delivered means written. The line format is read from Claude Code's debug log, not its published docs.
- Codex is recognised by the client name `codex-mcp-client` and a parent process whose arguments name `app-server`, which is Codex's background server. A Codex run with `--no-daemon` starts the session itself, accepts a queued message and never shows it, so its agent gets `wait_for_review`. Codex names its thread as `_meta.threadId` on each tool call. The session runs `codex queue --thread ID --message TEXT` with `codex` from its `PATH`, none of its own streams and a five second limit. Exit 0 is delivered, another exit is unavailable and no exit in time is unconfirmed. The review is briefly visible in that command's arguments to other processes on the Mac.
- The first line of the instructions says when to call the tool and stays under 250 characters. Codex gives its model no more than that for a server whose tools it has deferred.
- A request ends with a delivery attempt, a newer request, the session or after one hour. The review reaches the agent behind a line that begins “Review from Oi computer” and names the page.
- `wait_for_review` takes the address of the page to review and an optional summary. The server reduces the address to its origin as Chrome reports it. The tool returns only what Chrome delivered to that session during the wait: the text prompt, or the evidence prompt whose reference works with the unchanged `get_review` and `get_evidence`. No tool lists the library.
- Session labels, summaries and origins come from another local process with the user's privileges. Bound them and render them as plain text. Keep labels, summaries, pages, workspaces, references and review text out of logs and `oi doctor`.

## How a live read works

```text
Agent -> stdio MCP -> local socket -> Chrome-started host
                                           |
                                   Native Messaging port
                                           |
                              extension service worker
                                           |
                             profile library and evidence
```

The response follows the reverse path. Chrome initiates the port. MCP cannot start Chrome or open that port itself. No loopback listener, persistent daemon or second media library is needed.

- Prepare the approved evidence in Chrome before the review tab can close. Store immutable versions or invalidate affected grants before changing their contents. A service worker must be able to read prepared bytes without a visible document. Keep rendering that needs DOM or video elements in an appropriate extension document.
- References are opaque and `get_review` and `get_evidence` are read-only. A private socket directory for each user maps the digest of a random reference to its host endpoint while the share lasts. Publish no plaintext references or media in routing files. Validate ownership, bound socket paths and clean stale entries. Separate hosts for simultaneous profiles must never fall back to the latest active review.
- Treat the reference as a bearer grant. Anyone holding it with access to the local integration may retrieve its approved content. Selecting a chat controls delivery, not who can reuse a copied reference. Chrome checks the grant, expiry, item and media identity on every read and during transfer. No library listing, arbitrary filesystem reads or implicit access to adjacent items. Treat page labels as data.
- A share lasts at most 24 hours. Stop sharing, deletion, expiry, connector disconnect or loss of the live port ends access. Cancel outstanding reads, discard partial results and release resources. Never restore access silently after restart. A closed review tab alone must leave access working. Previously returned content cannot be recalled.
- Return actionable unavailable, expired, unsupported-media and interrupted results. A client that cannot consume clips reads the frames, which are the default. Keep whole clips bounded at the MCP boundary too. Native chunking alone does not guarantee client support.

## Transport and lifecycle

Use [Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) with exact allowed extension origins. The registration names the one extension ID given at install. Tests use disposable registrations. The same extension ID can occur in different profiles. Restrict host calls to trusted extension contexts and a small validated operation set. Evaluate optional permission at connection time and verify that upgrading preserves existing installations.

Use one-shot calls for small status checks. Use a port for transfers and active shares. Chrome documents a 64 MiB maximum toward the host and 1 MB toward Chrome per JSON message. Media travels in raw chunks of 256 KiB. Include version, request ID, sequence, declared size and final integrity check. Bound total bytes, concurrency and timeouts. Use acknowledgements for backpressure. Reject malformed, duplicate, reordered and truncated transfers. Keep diagnostics free of content and identifiers.

An open port [keeps the MV3 worker alive](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle). Closing the last share releases the bridge when idle. An agent process may stay open independently. No live agent needs to be running at installation.

## Installation and delivery

The connector is one self-contained macOS executable, installed with Homebrew or built from source. It runs outside a shell and needs no Node installation. The installer copies it to a stable path, so a new build does not change what Chrome and the agents have registered. The extension ID is fixed: `key` in `extension/manifest.json` is the public key of the Chrome Web Store item, so a source build in any folder has the store's ID and its library. Never change it. The store package leaves it out.

Offer setup from Chrome. Show the configuration changes before applying them. Install per user, preserve unrelated MCP entries and support repair and removal. Check compatibility on connection. A missing or incompatible connector leaves the standalone workflow usable.

The extension and the connector are updated apart. The protocol number changes only when the two can no longer talk. For anything less, `minimumConnector` in `src/agents.ts` names the oldest connector the extension works with, and Options asks for an update below it. Raise it in the same change that starts to need a newer connector. The connector does not check the extension's version.

The host and each session exchange framed JSON over private Unix sockets. Recheck that the session still waits on the same page before a confirmed send. Preserve delivery IDs and distinguish delivered, unavailable and unconfirmed. Delivered means the agent received the prompt, not that edits succeeded. Never retry an ambiguous send automatically. Copy the prompt and suggest checking the agent first.

## Provider boundary

Keep local processing independent. For cloud jobs show the provider and actual outgoing inputs per stage. Secure credential entry can use an OS prompt initiated from Chrome. The connector stores and uses the key through the OS store and returns status or results only. No secret in extension storage, command arguments, MCP or logs. Connecting, recording, processing, evidence sharing and delivery each have separate authorization.

## Local speech and feedback

The extension only loads packaged models. A dedicated worker runs Whisper Base English at full precision on 16 kHz samples and returns timed segments plus the full text. It finds speech by level, keeps half a second around each stretch, packs the stretches into windows of at most 28 seconds and maps each line back to the recording. A window never cuts through an utterance unless speech runs unbroken past 28 seconds, and then it is cut at the quietest moment of the last five seconds. A stretch of speech that comes back without a line is transcribed again alone. When the level test finds no speech in a recording that is not silent, the whole recording is transcribed. Missing timestamps use the available audio bounds. Full text with no usable chunks becomes one line spanning the recording. The review distinguishes an absent transcript from a completed empty result.

Local extraction retains explicit requests, handles simple cancellation and correction, and sends uncertain remarks to a separate local MiniLM worker. It compares normalized sentence embeddings against feedback and narration examples. Both a minimum similarity and a lead over narration are required. `src/grouping.ts` then gives every line to a request and leaves out only filler, navigation, plain approval, clear narration and cancelled lines. A line that asks for a change starts a new request when the reviewer moved on: the pointer spent most of the line in another card or on another element, more than four seconds passed, or the line says so ("next", "another thing"). A motion request after a still one also starts a new one, because a request has one kind of evidence. Neighbors in one list or row count as one place until the pointer is far away. A line that links back ("but", "because") or names nothing of its own ("it is too small", "make it blue") needs both a pause and another place, and where the pointer was during it does not count as part of the request. A remark said after moving on waits for the next request and returns to the last one when none follows. The target is matched on the line that asks, not on the whole span. A cancellation takes back the last thing asked for and what followed it. Two changes about the same element said back to back become one request. Cloud extraction gets the same rule in its prompt, and nothing checks that it used every line. This is an English classifier, not a generative model. It keeps the original words for review. Cancellation terminates the worker. On model failure the user can inspect the transcript and select missed lines manually.

## Browser storage

Only the `oi` IndexedDB library participates in recording, listing and replay. A review also keeps the origin it was recorded on. It matches an agent waiting on that page and leads the page address of each request in a prompt or share, so an agent that was pasted a review can ask for the next one. Query strings and fragments are still left out. The Mac companion, Node server and disk snapshot store have been retired. See [browser storage and upgrades](../README.md#browser-storage-and-upgrades).

Every saved review and every media or interaction batch carries a `schemaVersion`. `currentRecord` in `src/contracts.ts` brings an older record to the current shape when it is read, one version at a time, and the result is stored with the next write to that record. A record that cannot be upgraded, or that a newer version saved, stays untouched and is listed as unreadable. A change to what is stored raises `schemaVersion`, adds the upgrade step from the version before and adds a saved example to `src/test.ts`. The earlier examples stay as they are.
