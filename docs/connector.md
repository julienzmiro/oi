# Local connector

The connector is optional. It shares the screenshots you approve with your coding agents, sends a review to an agent that is waiting for it and holds provider keys for cloud processing. Recording, editing and **Copy for AI** as text work without it. See the [README](../README.md) for the extension itself and [development](development.md) for tests.

It supports Apple Silicon macOS 13 or later and the current user's default Google Chrome stable data directory. It is tested on macOS 15. Checking connectivity needs no agent configuration, Keychain access, login item or background service. Live sharing requires separate approval. Intel Macs, other platforms and other browser channels are unsupported.

## Install

You need [Homebrew](https://brew.sh). Options shows these steps under **Connector**, with your extension ID filled in.

1. Download the connector: `brew install julienzmiro/oi/oi`. The full name tells Homebrew that you trust this one formula. If it still refuses, run `brew trust --formula julienzmiro/oi/oi` and try again.
2. Copy the `oi install EXTENSION_ID --apply` command from Options and run it. It copies the connector to a stable place, registers it with Chrome and asks which agents to set up. Adding flags, as in `oi install EXTENSION_ID --codex --claude-code --apply`, skips the question. Remove the final `--apply` to preview first. Claude Code requires `claude` on PATH. Unselected clients keep their registrations. The command ends by telling you to restart each agent it registered so that it loads the tools. In Claude Code, check the connection with `/mcp` afterwards. If an agent fails, Chrome stays registered and the other selected agent is still attempted.
3. In Options choose **Allow connector** and review Chrome's optional Native Messaging permission. **Connection**, at the foot of the section, says **Not connected** until then. Once allowed it checks the connector by itself and again each time Options opens or you return to it from another window, so installing the connector needs no page reload. **Check connector** repeats it. A successful result shows the connector release and protocol. If the connector is older than the extension needs, it says **Update the connector** with both versions. Declining leaves offline features available.

Run `oi doctor` for installation and registration diagnostics. The CLI checks the file on disk. Chrome checks actual host startup. A single origin is registered at `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/app.oi_computer.connector.json`. Profiles with the same extension ID share this registration. Connecting grants no media access.

The program is ad hoc signed, not signed with an Apple Developer ID or notarized. Homebrew does not mark it as a browser download, so macOS does not stop it. A company-managed Mac may still refuse it.

**Update.** Run `brew upgrade oi`, then `oi install --apply`. The second command replaces the installed copy and keeps your Chrome and agent registrations. Then restart your agents. macOS asks for your login password before a new version may read a saved provider key.

### Build it from source

Options shows the Homebrew commands in every build of the extension, including one loaded from a checkout. The released connector works with such an extension, but has none of the changes in your checkout. That includes the provider prompts in `src/models.ts`, which are compiled into the connector.

To use a connector built from your checkout, you need an Apple Silicon Mac, Node 24 and Apple's command line tools. [Build the extension](development.md#build-from-source) first, then run these in the checkout, with the extension ID from the command in Options:

```sh
npm run connector   # builds release/oi
./release/oi install EXTENSION_ID --apply
```

Then allow browser access in Options if it asks, and choose **Check connector**. Afterwards:

- **Commands.** Where Options or this guide says `oi`, run `./release/oi` in the checkout, as in `./release/oi doctor`.
- **Update.** After changing or pulling code, run `npm run connector`, then `./release/oi install --apply`, in place of the `brew upgrade oi` steps. Then restart your agents.
- **One connector at a time.** Both kinds install to the same place, so the last `install` you ran decides which one Chrome and your agents use. Running the Homebrew `oi install` replaces yours. The version number does not show the difference.

The rest of this guide uses the installed copy:

```sh
connector="$HOME/Library/Application Support/oi-computer-connector/oi"
```

## Optional cloud processing

In Options, go to **Provider API keys**. Opening Options checks local key status automatically. **Add key** or **Replace key** opens a secure Mac field. **Test connection** contacts the provider’s models endpoint without sending review data. **Remove key** requires Mac confirmation.

Browser recordings default to local processing. Choose **Transcription** and **Requests** separately in Processing. A cloud provider can be chosen once its key is saved and readable. Until then its option is disabled and says what is missing. If the key of a selected provider is removed or blocked, the choice stays and Processing says why it will fail. Selecting a cloud provider authorizes automatic transfers on stop and on provider retries. API charges may apply. OpenAI transcription sends microphone audio. Drafting requests with OpenAI or Anthropic sends the transcript and up to six full-tab screenshots. After upgrading, reselect each previous cloud provider or choose Local to resume automatic processing. Cancel stops further processing but cannot recall data already sent. Discard skips processing. Adding requests yourself and explicit local retries remain available. Retrying saves your edits first and refreshes untouched suggestions in the original review. Manual requests and edits stay in place. Suggestions matching a removed quote and start time stay removed. Sending feedback requires a separate destination and confirmation.

OpenAI audio is limited to 25 MB. A cloud request must fit within 36 MB including base64 encoding. **Cancel** on the processing banner stops further stages and discards pending results. It cannot recall uploads. Failed jobs require an explicit retry.

The connector uses the Keychain generic password service `app.oi_computer.provider` and accounts `OpenAI` and `Anthropic`. The connector is a separate ad hoc signed executable, so macOS ties a saved key to the build that saved it. After a rebuild or upgrade the key is still in Keychain, but macOS asks for your login password before the new build may read it.

That prompt only appears from Options. Opening Options checks without prompting whether each saved key is readable. A key macOS will not release shows **Mac access not allowed** and **Allow key access**, which opens the macOS prompt. Choose **Always Allow** there. Plain **Allow** in that prompt covers a single connector run, so Options reports access as still not allowed. Processing and **Test connection** never prompt. With such a key they stop before contacting the provider and point to Options. **Replace key** keeps the existing Keychain entry and does not restore access by itself.

Run `npm run verify:providers` to check the six stage combinations in a disposable browser with synthetic audio and video. The test replaces both Keychain and HTTP adapters before compilation. Real prompts, Keychain permissions and provider accounts require separate verification.

## Copy a review with screenshots

1. If you skipped agent setup or need to retry, repeat the install command and choose the agent in Terminal, or register your client by hand as follows. Register once per client across projects. Registration alone shares nothing.
   - **Claude Code** — Run `claude mcp add --transport stdio --scope user oi -- "$HOME/Library/Application Support/oi-computer-connector/oi" mcp --wait 840` in Terminal. Open Claude Code and check the connection with `/mcp`. When Claude Code already has an `oi` entry, the installer says so and leaves it alone, with the wait it was added with. To replace it, run `claude mcp remove oi --scope user` and repeat the install. Claude Code documents a 30 minute limit for a call that sends neither a response nor progress and a higher overall default. If you set `MCP_TOOL_TIMEOUT` below 15 minutes, use a smaller `--wait`.
   - **Codex** — Set `connector="$HOME/Library/Application Support/oi-computer-connector/oi"`. Run `"$connector" register codex` to preview the change. Run `"$connector" register codex --apply` only if you want to add the read-only `oi` server to the current Codex configuration. This adds a block to `config.toml` under `CODEX_HOME` or the default `~/.codex` with `args = ["mcp", "--wait", "840"]` and `tool_timeout_sec = 900`, so a wait always ends before Codex stops listening. Any other `oi` entry stops the operation. Restart Codex to load the tools. Registration neither starts a conversation nor gives the agent access to any reviews.
   - **Other MCP clients** — Add a stdio server that runs the connector with the single argument `mcp`. The install command ends with that entry, `"oi": { "command": "…/oi", "args": ["mcp"] }` with the installed path, ready to paste into the client's MCP settings. In most clients it goes inside `mcpServers`. Restart the client afterwards. A client that runs Claude Code or Codex sessions, such as Conductor, uses their registration and needs no entry of its own. Each `wait_for_review` call then ends after 50 seconds, inside a 60 second tool timeout. Pass `mcp --wait SECONDS` (1 to 3600) only together with a longer tool timeout in that client. The wait must end first, or a review could be written to a client that stopped listening.
2. Open a browser review. Each request shows its screenshot. Choose **Remove screenshot** on any request that should stay text. Check the full-tab pixels for unrelated material there. Choose **Copy for AI** in the header. It shares every request with the screenshots left on it, copies the prompt and says how many screenshots went with it. There is no panel, no notice and no further confirmation. A motion request shares two frames and a silent clip. With no screenshot left on the review the button copies the text and shares nothing. If sharing fails or the review exceeds the limits below, Chrome says so and nothing is copied. If the clipboard is unavailable, the prompt appears selected in the column for you to copy.
3. Paste the prompt into the agent you chose. The read-only `get_review` tool takes the reference. `get_evidence` takes the same reference and a listed item ID, returning approved PNGs by default. Specify one listed filename to read a single PNG or silent WebM. Keep Chrome open in the originating profile. Closing the review tab is fine.
4. While a review is shared, a line under its header says how many screenshots are shared and until when, whenever you open it. Choose **Stop sharing** there to end every share of that review. The line then goes, and that is the confirmation. A review copied more than once has several shares. The line describes the latest. Edits leave existing grants fixed. Deleting the review, losing the host connection, closing Chrome or reaching 24 hours ends access. After an interruption, copy or send the review again. A review without screenshots is copied as text and creates no grant.

**Who can read a share.** Any agent with the connector on this Mac can read a share through its reference for 24 hours. Closing Chrome ends it, and so does **Stop sharing** in the line under the review's header. Chrome says none of this before sharing: the button is the only confirmation. Anyone holding the reference with access to the connector on this Mac can reuse it. Treat the copied prompt as private. An agent may send retrieved material to its provider. Revocation cannot recall copies. The worker retains approved screenshots and clips in memory and the connector routes requests through private Unix sockets. No companion HTTP server or disk copy of them is needed. Each share allows 32 requests, 8 MiB per file and 24 MiB total. Up to eight grants may coexist within a 64 MiB encoded-media budget per profile. A new share that would exceed either ends the oldest shares to make room, so a prompt copied that long ago may stop working before its 24 hours.

To remove the Codex entry, preview `"$connector" unregister codex`, repeat with `--apply` and restart Codex. Do this before uninstalling. Disconnecting Chrome and unregistering an agent are separate actions.

Run `npm run verify:live` to exercise the signed host and independent MCP SDK clients offline with synthetic reviews, disposable registration and agent configuration. The test uses a permission-granted fixture manifest. It never starts a real Codex session.

## Send to a waiting agent

An agent that finished a change can wait for your review instead of you pasting it. The agent names the address of the page it wants reviewed and gives a one-line summary of what it changed. Restart agents that were open before an upgrade so they load the new tool.

How the agent waits depends on the client.

- **Claude Code and Codex.** The agent calls `request_review`, tells you the change is ready and ends its turn, so the terminal shows that it is your turn. **Send to** starts its next turn on the review. This needs Claude Code 2.1.224 or later, or a Codex that has `codex queue`, runs with its background server and has `codex` on the `PATH` it gives its servers. The request stays open for an hour, until you send a review or until the agent asks again.
- **Other MCP clients.** The agent calls `wait_for_review` and its turn stays open until the review arrives or the wait ends. An older Claude Code does the same, and so does a Codex started with `--no-daemon`, which `codex queue` cannot reach.

- **In the popup.** Click the Oi computer icon on that page and the popup says **Waiting for your review of this page: _client · summary_** above **Start review**. It only tells you. Stopping a recording never sends.
- **In the review.** The review looks for waiting agents when it opens and when its window regains focus. When one agent is waiting on the page the review was recorded on, the header button reads **Send to _client_**, for example **Send to Claude Code**, and looks unlike any other button. What the agent changed and where it works are in a line under the header and in the button's tooltip. Choosing it sends the review, with the screenshots left on it or as text when there are none. There is no further confirmation and the agent starts on the review at once.
- **Choosing where it goes.** While any agent waits on that page, a **▾** beside the button lists each of them as **Send to _client_**, with what it changed and where it works, and **Copy for AI** last. Use it to copy instead of sending. With several agents waiting, the button reads **Send to…** and opens the same list, and the review goes to the one you choose. Opening the list shares and sends nothing. The agents you did not choose keep waiting.
- **Otherwise copy.** With no agent waiting on that page there is nothing to send to, the button is **Copy for AI** and there is no **▾**.

Pages match by origin: scheme, host and port. One address therefore covers every page of that site, and a change that spans several pages needs no more than one. `localhost`, `127.0.0.1`, `0.0.0.0` and `[::1]` count as the same host. A review recorded before this version has no recorded page and is copied.

In Claude Code the review appears under “Another Claude session sent a message”, because that is how Claude Code labels anything it did not get from your keyboard. In Codex it appears as an ordinary prompt. Both begin “Review from Oi computer”. Chrome reports a review as sent once the client accepted it. Claude Code gives no answer and Codex only says the message was queued, so check the agent if nothing happens. A Claude Code session in plan or bypass-permissions mode has not been tried. A Codex with a non-default `CODEX_HOME` cannot be reached and the review is copied.

Codex with many MCP servers shows its model only the first line of each server's instructions until it loads that server's tools. If the agent never asks for a review, tell it once to use Oi for reviews.

A review is never held for later. If the agent stopped waiting before you chose the button, or the client would not take the review, Chrome says so and copies the review for you to paste, sharing its screenshots as **Copy for AI** would. Screenshots already shared for it stay shared until you choose **Stop sharing**. If the connector gets no answer, Chrome reports the delivery as unconfirmed and copies the prompt too. Check the agent before pasting it again. There is no automatic retry. A wait ends after its budget and the agent is told to stop after 15 minutes without a review, so a long review usually ends in a paste.

To avoid a prompt per review, allow the tools `get_review`, `get_evidence` and `request_review` or `wait_for_review` in your agent's own permission settings. Oi never edits them. Run `npm run verify:agents` on Apple Silicon macOS to exercise the connector, review and popup with simulated MCP clients. No real agent session is used.

Connectors before 1.9.0 also queued reviews for agents that were not waiting, listed every open session and could start a turn in an `oi codex` terminal. Those paths are gone. An agent started by an earlier connector is not offered until it restarts.

## Repair, upgrade and remove

For a missing or incorrect host path, repeat connect with the original ID and `--apply`. For a missing binary or incompatible version, update as under [Install](#install), or build the new release, then check again. The installation path is stable. Conflicting registrations and unrecognized installation files require inspection before replacement. To switch extension IDs, run `"$connector" disconnect --apply` first.

- `"$connector" disconnect --apply` removes the host registration. Choose **Remove browser permission** separately in Options to withdraw the extension permission.
- `"$connector" uninstall --apply` removes the registration, installed executable and receipt. It leaves unrelated files, the staged build, browser reviews, and provider credentials intact. If you used Homebrew, run `brew uninstall oi` afterwards. To remove a credential, use **Remove key** before disconnecting.

Run `npm run verify:connector` for the disposable installation, same-path extension upgrade, host protocol, repair and removal suite. The headless test exercises the optional permission request and simulates denial. A temporary manifest supplies permission for the positive host tests. To verify the visible prompt manually, use a disposable user and browser profile, upgrade the unpacked extension from 1.0 at the same path, decline **Allow connector**, retry and accept, then check again after restarting Chrome.
