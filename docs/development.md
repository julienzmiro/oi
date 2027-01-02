# Development and testing

Setup for users is in the [README](../README.md) and the [connector guide](connector.md). This page covers checks, test suites, [releases](#release) and clean-install rehearsals. [Agent instructions](../AGENTS.md) list which suites to run for which change.

## Build from source

You need Git and Node 24. Clone into a folder that will stay, because Chrome loads the extension from it each time it starts.

```sh
git clone https://github.com/julienzmiro/oi.git ~/src/oi
cd ~/src/oi
npm ci
npm run model   # one download of about 317 MB of speech models
npm run build
```

Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select `dist/`. To update, stop any recording, close Oi's review tabs, run `git pull` and the last three commands again, then reload Oi in `chrome://extensions`. Without `npm run model`, recording, replay and adding requests yourself still work. No model is downloaded in Chrome.

A source build has the same extension ID as the Chrome Web Store version, so one Chrome profile holds one or the other. Use a separate profile for development. Options shows the same Homebrew commands in both. To build and install the connector from your checkout instead, follow the [connector guide](connector.md#build-it-from-source).

A build from before 1.2 has an ID of its own. Reviews made with it do not appear after an update, so copy what you still need first. Then run `"$HOME/Library/Application Support/oi-computer-connector/oi" disconnect --apply` and the install command shown in Options.

## Checks

Use `npm run format:check` and `npm run lint` for formatting and runtime import checks. Experiments compile separately under `build/labs/`. Use Node 24 and run `npm ci`, then `npx playwright install chromium --no-shell`. Run `npm run verify` for formatting, lint, type checking, two matching disposable builds, package inventory, unit tests, offline capture, evidence rendering and target capture on the [plain-markup fixture](../fixtures/messy.html) (`npm run verify:probe`). This default starts no companion. Use `npm test` for unit tests.

On Apple Silicon macOS run `npm run verify:release` for the clean install and same-path upgrade scenarios. Chrome for Testing uses simulated media and an intercepted page. The upgrade fixture reloads the current browser library at the same extension path. A disposable manifest grants Native Messaging during connector checks. The suite verifies offline copying, subsequent installation, MCP reads after tab close, one confirmed send to a simulated waiting agent, revocation, sharing directly after capture, restart after disconnect and three recordings with original edits and media intact.

Run `npm run browser` for isolated browser storage, upgrade, recovery and retry checks. On macOS run `npm run model` followed by `npm run verify:speech` for offline tests with real local models, synthetic speech, indirect feedback, neutral narration and a simulated cloud failure. The tests use a disposable profile and require the Samantha system voice. No provider key or real agent is needed.

**CI.** Each pull request and each push to `main` runs two jobs. `browser` runs `verify` and `browser` on Linux. `connector` runs the five connector suites one after another on one Mac, because GitHub is often short of Macs and cancels a job that gets none. When that happens, the job has no steps and its page says it was not acquired by a runner: run it again. CI runs neither `verify:speech` nor the browser suites on macOS, so run those on a Mac before a release.

Run `npm run screens -- <folder>` for pictures of every extension page, taken from a disposable build and profile with a stubbed speech worker. It asserts nothing and is for comparing appearance by eye. Keep the folder out of commits.

The look of the extension comes from the [design system](../design/brand.md#for-the-in-app-design-system). The build copies `design/tokens.css`, `design/components.css` and `design/elements.js` into the extension, so change a colour, a component or an icon there. `extension/app.css` holds the fonts and what both pages share, and each page lays itself out in its own `<style>`.

`npm run build` compiles the extension. `npm run build:tools` additionally compiles development tests and experiments.

## Review the extension's pages with Oi

Chrome does not let an extension record its own pages, so Oi cannot review the popup or the review page where they run. Run `npm run preview` and open `http://localhost:6464/`, or name another port with `npm run preview -- <port>`. It makes a disposable build and serves the built pages as web pages, which Oi records like any other. The index lists every state and links to each page in it.

The address names the state and then the page: `/first-run/review.html#guide` is Getting started on a new install and `/agent-waiting/popup.html` is the popup while an agent waits. The states are in `src/previewStates.ts`. They cover a new install, waiting agents, each connector condition, provider keys, a build without the speech model, slow and failed processing, a refused microphone, a tab that cannot be recorded and a full disk. **Editor** opens the first review in the library. **Recording** records the fixture page until **Stop**, then processes and opens it, which is how to reach the processing states. What you change in a state is kept in the browser, apart for each state, until **Reset** on the index.

The pages are the files from `dist/` with two differences. The page's own script is loaded by `build/tests/preview.js`, compiled from `src/preview.ts`, after it makes a fake `chrome`. Each script that uses `chrome` is served with a first line that names the fake, because a browser extension can lock the page's own `chrome`. When a page does not start, the line at its foot says where it stopped and why. The service worker code runs in the page, so messages between a page and the worker go through the real code on both sides, and the library code is the real one. It keeps synthetic reviews under the localhost origin, apart from the extension's own library. Only two things are faked. Chrome is: storage, permissions, tabs, the toolbar, the microphone and the tab capture, which plays a recording of `fixtures/pricing.html` with samples from the real probe. The connector is: what answers Native Messaging, including waiting agents, a delivery, a share and provider keys. The speech models are replaced by a worker that returns the lines spoken in the fixture, as in `npm run screens`. Nothing reads the real microphone, starts a process or leaves the machine. **Copy for AI** does write to the clipboard.

A review recorded on a preview page names the state and the page in its address, and its targets carry the ids and class names of the real markup. Change `extension/` for markup, `design/` for the look and `src/` for behaviour. The preview builds a change under those three folders again and says so in the terminal. Reload the page to see it. Nothing else needs to be kept in step, because the preview has no pages of its own. An agent that finished a change can ask for a review of the preview address.

The preview is for the look, the words, the layout and how a page responds. It does not show Chrome's own permission prompts, the popup's real window, the toolbar icon or a real connector, and where Chrome would open one of its own pages the line at the foot of the page says so. Behaviour is still checked by the suites above.

A page that starts using a `chrome` call the preview does not fake fails with a message that names the call. Add it to `src/preview.ts`, where the fakes are checked against Chrome's types by `npm run check`. Restart the preview after changing `scripts/preview.mjs` or a fixture.

## Release

The extension and the connector have their own versions and are released separately. Only the maintainer can publish them. Chrome updates the extension by itself, but people update the connector in Terminal, so release the connector only when it changed.

### Prepare

1. Decide what to release. The extension needs a release when anything in its package changed. The connector needs one when `mac/` changed, and also when the provider models, prompts or schema in `src/models.ts` did, because they are compiled into it. `git log connector-v<last version>..main -- mac src/models.ts scripts/provider-models.mjs scripts/connector.sh` lists the candidates.
2. Raise the versions in a pull request: `version` in `extension/manifest.json` for the extension, `version` in `mac/connector.swift` for the connector. The store refuses a version it already has, and a released connector archive is never replaced.
3. Raise `minimumConnector` in `src/agents.ts` only when the extension needs something the new connector added. Options then asks everyone with an older one to update, so publish that connector before the extension. Otherwise leave it, and Options says nothing about the new version.
4. Run the suites for what changed, and always `npm run verify:speech` and `npm run browser` on a Mac, which CI does not do.
5. Merge, and wait for CI to pass on `main`. Then, with Node 24 and no uncommitted changes:

```sh
git switch main && git pull
npm ci
npm run model   # only if the speech models are not there yet
```

### Connector

`npm run package:connector` builds the last commit in an empty folder. It makes `release/oi-connector-<version>-arm64.tar.gz` and the Homebrew formula `release/oi.rb` that names its checksum. It needs an Apple Silicon Mac and stops when an archive of that version exists.

1. Build the archive and publish it. Say in the notes what changed and how to update.

   ```sh
   version=1.11.0   # the version in mac/connector.swift
   npm run package:connector
   gh release create "connector-v$version" "release/oi-connector-$version-arm64.tar.gz" \
     --target "$(git rev-parse HEAD)" --title "Connector $version" --notes-file notes.md
   ```

2. Download the archive from the release and compare `shasum -a 256` with `sha256` in `release/oi.rb`.
3. Commit `release/oi.rb` as `Formula/oi.rb` in the [tap](https://github.com/julienzmiro/homebrew-oi) and push. Do this after the archive is public, because the formula points to it. A new clone uses your global Git email, so set the one you want to be public first.
4. Run `brew update && brew upgrade oi`, then `oi install --apply`, and restart your agents. This replaces the connector installed on your Mac. **Check connector** in Options names the new version.
5. Tell people who use the connector to do the same, unless `minimumConnector` was raised. Anyone with a saved provider key also chooses **Allow key access** in Options, as the [connector guide](connector.md#optional-cloud-processing) explains.

### Extension

`npm run package` makes the ZIP for the Chrome Web Store, `release/oi-extension-<version>.zip`. It builds the last commit in an empty folder with the speech models from `npm run model`, so nothing left in `dist/` is included. It stops when there are uncommitted changes or when a ZIP of that version exists.

1. Run `npm run package`.
2. In the [developer dashboard](https://chrome.google.com/webstore/devconsole), open Oi computer, then **Package**, and choose **Upload new package**. The new version shows as **Draft** beside the published one.
3. If permissions or what Oi does with data changed, update **Privacy** in the dashboard and the [privacy page](../PRIVACY.md).
4. Under **Store listing**, choose **Submit for review**. Until the review passes and the version is published, people keep the one before.
5. Once it is published, Chrome updates people by itself, which can take a while.

## Test a fresh connector install

For a clean test without touching your normal setup, use a disposable macOS account with Chrome stable and a fresh unpacked extension. A separate Chrome profile alone still shares the host registration, the Keychain and the agent configuration.

To repeat the test in an existing test account, finish any recordings and close agent sessions. Under **Connector**, revoke browser permission if allowed. Remove only the test registrations you previously created, before uninstalling the connector.

```sh
connector="$HOME/Library/Application Support/oi-computer-connector/oi"
"$connector" unregister codex --apply
claude mcp remove oi --scope user
"$connector" uninstall --apply
```

Skip the corresponding agent command if you never registered it. Uninstall leaves reviews, browser storage and provider credentials intact. Use a fresh Chrome profile for a first-run extension experience.

Follow [Install](connector.md#install). With both boxes unchecked, the command from Options is `oi install EXTENSION_ID --apply`, or `./release/oi install EXTENSION_ID --apply` for [a connector built from source](connector.md#build-it-from-source). In an interactive terminal, press **1** to toggle Codex and **2** to toggle Claude Code. Press **Enter** to confirm. Leave both boxes empty for Chrome only. **q** cancels before installation. Preview without `--apply` to try choices without writing anything. The selection is made again when applying.

Explicit agent flags or `--chrome-only` skip the picker. With redirected input or output, no agent flags means Chrome only. The binary-only command `./release/oi install --apply` takes no extension ID and skips Chrome and agent registration.

### Rehearsal

1. Load an unpacked build in the test account, and record offline using the [walkthrough](../README.md#first-review). Save an edit and copy the review.
2. [Install and connect](connector.md#install) using the test extension ID. Decline the browser permission once, then retry and allow it. Check the connector and reopen the same edit. Use only synthetic material and a disposable workspace for [sharing screenshots](connector.md#copy-a-review-with-screenshots) and [sending to a waiting agent](connector.md#send-to-a-waiting-agent). Check the selected screenshots with the review tab closed. Reopen the review, confirm a single send, then stop sharing and check denial.
3. Disconnect, restart Chrome, reopen and copy the first review. Record a second review. Confirm two browser entries and replay both. Keep actual credential-access testing separate. Test new secure entry and cancellation with disposable credentials.
