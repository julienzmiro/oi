# Oi computer

Record one Chrome tab and your microphone while you talk through changes, check the requests Oi drafts from what you said, and copy them into your coding agent together with their screenshots.

[Connector guide](docs/connector.md) · [Development and testing](docs/development.md) · [Architecture](docs/architecture.md) · [Agent instructions](AGENTS.md)

## Before you install

Oi is an early version that you build from source. Check these first:

- **Your Mac and browser.** Oi is tested on Apple Silicon Macs with Google Chrome stable. The [connector](docs/connector.md) works only there. Arc, Brave, Edge, Chrome Beta and Intel Macs are not supported.
- **Your tools.** You need Git and Node 24. The connector needs [Homebrew](https://brew.sh).
- **A work Mac.** Your company may block Chrome's developer mode, unpacked extensions or programs built on the Mac. Ask IT if you are not sure.
- **A folder that will not move.** Clone into a permanent place, such as `~/src/oi`. Chrome loads the extension from this folder each time it starts.
- **Reviews you can afford to lose.** They exist only in your Chrome profile and there is no export. Removing the extension deletes them.
- **What leaves your Mac.** Recordings and transcripts stay in Chrome unless you act. **Copy for AI** and **Send to** hand your requests, and any screenshots left on them, to your coding agent. If you choose a cloud provider in Options, Oi also sends it the audio, or the transcript and up to six screenshots, each time you stop a recording.

## Quick start

Clone and build Oi, then load the result as an unpacked extension.

```sh
git clone https://github.com/julienzmiro/oi.git ~/src/oi
cd ~/src/oi
npm ci
npm run model   # one download of about 317 MB of speech models
npm run build
```

1. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select `dist/`. Pin **Oi computer**. The **Getting started** tab opens once after the first install and covers pinning, the microphone, the recommended connector and a first review. It stays beside **Reviews** and **Options**.
2. Open the page you want to review, click the extension and choose **Start review**. The first time, allow the microphone when asked. Recording starts on your page straight after.
3. Point and talk. Click the extension again to stop, check the requests, choose **Copy for AI** and paste into your agent.

Add the [connector](docs/connector.md) on Apple Silicon macOS so that Claude Code, Codex or another MCP client can read your screenshots and receive a review straight from Chrome. Without it, everything above still works offline, without an account, API key or Mac app, and copies your requests as text only.

### Update

Stop any recording and close Oi's review tabs. Then, in the same folder:

```sh
git pull
npm ci
npm run model
npm run build
```

Reload Oi in `chrome://extensions`. If you use the connector, [update it](docs/connector.md#install) too, then restart your agents.

**Updating from a version before 1.2?** The extension ID changes once, to the one Oi has in the Chrome Web Store. Reviews made before stay under the old ID and do not appear in the new version, so copy what you still need before you build. For the connector, run `"$HOME/Library/Application Support/oi-computer-connector/oi" disconnect --apply`, then the install command shown in Options.

## How it works

**Record in Chrome.** Recordings, transcripts and drafts stay in the current Chrome profile. Suggestions are generated on your device unless you choose a cloud provider.

**Copy for AI.** One button hands a review over. Without screenshots, or without the connector, it copies the requests as text to paste into any chat. With the connector and screenshots, it shares the screenshots left on the review and copies a short prompt to paste. Your agent then reads exactly those through the read-only Oi MCP tools. It copies at once, and the confirmation says whether screenshots went with it.

**Or skip the paste.** An agent that finished a change can ask for your review of that page. Claude Code and Codex then end their turn, so you can see it is yours, and other agents wait. When one agent is waiting on the page you recorded, the same button reads **Send to** that agent, for example **Send to Claude Code**, and the agent starts as soon as you choose it. The **▾** beside it lists the agent and **Copy for AI**, so you can still copy instead. When several agents wait, the button reads **Send to…** and opens that list for you to pick one. Stopping a recording never sends anything, listing agents shares nothing, and screenshot sharing, sending and optional cloud processing each happen only when you choose them.

Sending to a waiting agent has been tried by hand with a real agent session and is otherwise verified with simulated MCP clients. Sending to an agent that ended its turn is verified with simulated clients only.

## First review

For a practice run, start `npm run fixture` in a separate terminal and open the printed pricing URL. Any ordinary web page works too.

1. **Start.** Click the extension and choose **Start review**. From the keyboard, open the popup with its shortcut, then press **1** for **Start review**, **2** for **Reviews** or **3** for **Options**, or move with the up and down arrows and press Enter. **Start review** is focused when the popup opens, so Enter alone starts a review. On a tab that cannot be recorded, such as a Chrome page or the Web Store, **Start review** is disabled and the popup says to open a web page. On first use Options opens and asks for the microphone. Choose **Allow microphone** there, then allow it in Chrome and macOS. If access is blocked, check System Settings → Privacy & Security → Microphone and Chrome's microphone site settings. Recording then starts without another click.
2. **Record.** Wait for the **REC** badge. A recording tab opens beside your page with **Stop**, the elapsed time, the page and the microphone in use. Keep it open. On the fixture, point at the middle **Choose plan** button and say “Make this button a little smaller.” Move off the cards, scroll slightly, pause, then hover over Pro and say “See how the whole row moves? Keep the highlight, but stop that jump.”
3. **Stop.** Click the toolbar icon again or choose **Stop** in the recording tab. The suggested shortcut is Alt+O, which is ⌥O on a Mac. Check `chrome://extensions/shortcuts` for conflicts.
4. **Review.** The replay fills the page while suggestions run, with its timeline below and one request at a time in the column on the right. Whisper Base transcribes your narration on your device, one stretch of speech between pauses at a time, and MiniLM compares less direct remarks with feedback examples. A request keeps the lines you say right after it to explain it. Suggestions keep your spoken wording and can miss context, so check the text and target of each request.
   - The timeline has a track to seek on and, below it, a numbered pin for each request. Select a pin or use the arrows above the request to move between requests. A review opens on its first request, the replay moves to the request you open, and the time on a request replays from just before it. While the replay is paused on a request, the outline shows the target chosen for it. A red pin marks a blank request. With the focus outside a text field, **Space** plays and pauses and **J** and **K** step to the next and previous request.
   - Each request shows **Request**, **Target** and **Screenshot**. The request field grows with its text. **Remove request** sits beside the arrows and offers **Undo** until your next edit, which puts the request back in its place with its target and screenshot. Select a screenshot to see it at the size of the replay. With the keyboard, **Enter** or **Space** on a screenshot does the same and **Escape** closes it, as it closes the **⋯** menu. Oi also writes a reference to compare with, open questions and reproduction steps for the agent. They are sent with the request and are not shown on the review page. Put anything that must stay the same in the request itself. A request that reads as a question or an observation gets a line under it suggesting you say what should be different. It is sent as you wrote it either way.
   - **Target** shows the element Oi matched to your words, such as `button “Choose plan” in Pro`. Select **Change** to pick another nearby element. The choices open in a box and **Done** closes it. Each choice is one line, and pointing at one outlines it on the paused replay. Choose **Something else** to describe the target in your own words in place of an element. Long page text is cut at a word and ends in “…”.
   - **Transcript** in the **⋯** menu shows the transcript in the column, and opens by itself when no requests were found. The time on a line replays it, as on a request. **Use as request** turns a line into an editable request, and a line that is already one says **In the review as Request 2** and leads to it.
   - To add a request yourself, hover the pin row where it belongs and click the **+** that appears, or focus the track and press **Enter** to add one at the playhead.
   - If no speech was recognized, play the replay to check the microphone audio, then choose **Retry on-device processing** under **⋯**.
   - The extension's pages and the popup use the Oi colours and type and stay light when the system is dark. The replay and screenshots show the page as it was recorded.
   - Edits are saved as you type. If a save fails, the header says **Not saved** and offers **Save now**.
   - The header and **Reviews** name a review by its page, date and number of requests, such as `localhost:4173/pricing · 25 Dec 2026, 13:41 · 2 requests`. A row in **Reviews** also shows a frame from the recording and its length, and opens on a click anywhere outside its tick box and **Delete**. The frame and length are made from the saved video the first time the row is listed and are stored and deleted with the review.
5. **Copy for AI.** Choose **Copy for AI** in the header, or the arrow after the last request. It copies at once and says **Copied**. A blank request opens instead until you fill it in or remove it. Paste into an agent chat with the intended workspace open. The text asks the agent to implement clear requests, pause only changes that need clarification and report what it verified. Each request carries its page, target and where the target sits, without recording times. If Chrome refuses the clipboard, the text appears selected in the column for you to copy, with **Back to requests** beside it.
6. **With the connector.** Choose **Remove screenshot** on a request to keep its screenshot out. **Copy for AI** shares the rest and copies a prompt to paste into an agent that has Oi MCP, and says how many screenshots went with it. If one agent is waiting for a review of this page, the button reads **Send to _client_** and sends it there instead, with what the agent changed and where it works in a line under the header. The **▾** beside the button lists every waiting agent and **Copy for AI**. Nothing is shared or sent until you choose the button, and nothing asks again. Any agent with the connector on this Mac can read a share for 24 hours. Closing Chrome ends it. While a review is shared, a line under its header says so and until when, with **Stop sharing**. See the [connector guide](docs/connector.md#copy-a-review-with-screenshots).

Existing installations can reload Oi in `chrome://extensions` and close old review tabs. Keep the same unpacked directory to retain recordings. Skipping `npm run model` on a clean build leaves manual recording, replay and adding requests on the timeline available. No model download happens in Chrome. A build that already had the speech models downloads the full-precision Whisper weights once, about 291 MB, the next time `npm run build` runs.

## Screenshots

Each request gets an annotated screenshot when its card opens, and again after you change its target. For movement, switch on **Include motion** under **Screenshot** to get before and hover screenshots and a short silent clip. A request keeps the time it was spoken or added at. The screenshot of a spoken request shows the last moment the pointer was on its target while you spoke, or the end of the sentence if it never was. If a screenshot shows the wrong moment, choose **Edit screenshot**. Frames from around the request appear above the timeline, scrolled into view. Select one, or scrub the replay and step by a tenth of a second, then choose **Use this frame**. The request keeps its time and its pin, and **Use automatic** brings the original moment back. With **Include motion** on, the frame you pick is the hover screenshot and the clip is built around it. **Remove screenshot** keeps the request as text and **Add screenshot** brings it back. Screenshots cover up to eight requests per review.

Screenshots reach an agent through the [connector](docs/connector.md#copy-a-review-with-screenshots) and only when you choose **Copy for AI** or **Send to**. Without it, **Copy for AI** copies the text of the full draft and says that the screenshots stay in the browser. A share is a fixed selection. Any agent with the connector on this Mac that holds its reference can read it for 24 hours, and closing Chrome ends it sooner. To end it yourself, choose **Stop sharing** in the line under the review's header, which ends every share of that review. Inspect full-tab pixels for unrelated information before sharing. Stopping a share or deleting a review cannot recall what an agent already read.

## Recovering an interrupted recording

Use **Stop** to finish normally. Chrome saves audio and video in chunks, commits new interactions with each video chunk and flushes the remaining events on stop. If the recorder closes early, reopen extension Options and look for **Interrupted capture** in Reviews. Open the review and check the replay before editing or sharing. Only saved chunks can be recovered. The last seconds may be missing, and a recording interrupted before the first video chunk may have no playable replay.

If Chrome reports a storage failure, recording stops. Free space and reopen the saved review. **Discard** during capture asks first, then removes the draft, media and interaction batches. For an interrupted recording, use **Delete** in Reviews. To free space, tick a review, which shows **Select all** and **Delete selected** above the list, tick more or all, then choose **Delete selected**. One confirmation removes each selected review with its recording and screenshots and ends its live shares. A review saved by a newer version of Oi stays stored and opens once you update.

## Browser storage and upgrades

**Keep the original extension installed.** Uninstalling the extension, clearing its data or deleting the Chrome profile can lose browser recordings. A copied review is a handoff, not a restorable library. For an upgrade, keep the same Chrome profile. Stop recording and close review tabs before reloading. A newer version opens reviews saved by an earlier one. Going back to an earlier build is not supported: it cannot open reviews saved in a newer format.

For connector setup, cloud processing and sharing live screenshots, see the [connector guide](docs/connector.md). For checks and clean-install rehearsals, see [development and testing](docs/development.md).

## Privacy, security and contributing

The [privacy page](PRIVACY.md) says what Oi records and when anything leaves Chrome. Report a vulnerability as the [security policy](SECURITY.md) describes, not in a public issue. For bugs and changes see [contributing](CONTRIBUTING.md).

## License

Oi computer is licensed under the [Apache License 2.0](LICENSE). The [NOTICE](NOTICE) lists the fonts in this repository and the libraries and speech models that a build adds to the extension, with their licenses.
