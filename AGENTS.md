# Working on Oi computer

Read what the task needs, not everything:

- [README](README.md): setup and how Oi is used.
- [Architecture](docs/architecture.md): scope, component boundaries, protocols and storage. Read the relevant section before changing how parts talk to each other or what is shared.
- [Connector guide](docs/connector.md): installing, sharing, sending and provider keys.
- [Development notes](docs/development.md): the test suites, the preview, releases and clean-install tests.
- [Design system](design/brand.md#for-the-in-app-design-system): before changing how a page looks or reads.

Changes are explained in their commit messages, so read `git log -- <file>` for a file's recent history.

## Starting work

- Follow the requested scope. For a request with several parts, verify each in turn.
- Inspect git status and history first. Preserve existing work. When committing is in scope, make small independently verified commits. Never push or publish unless requested. Changes reach `main` through a pull request: work on a branch, push it when asked and open the pull request. GitHub refuses a direct push to `main`. Leave the merge to the owner unless they ask for it.
- Explain each commit in its body: why the change was made, what changed and what was decided, which checks ran with their results, and which were skipped and why. A decision or a result that ends without a commit goes in the document it concerns.

## Reviews recorded on the preview

Chrome does not let Oi record its own pages, so the owner reviews them on the [localhost preview](docs/development.md#review-the-extensions-pages-with-oi), started with `npm run preview`. A review whose page is `http://localhost:6464/<state>/review.html` or `/<state>/popup.html` is a review of the extension itself.

- Read the address as a state and a page. The states are in `src/previewStates.ts`. `review.html` holds Reviews, Options, Getting started, the editor and the recording tab, and the target and screenshot say which.
- Change the real sources: `extension/` for markup, `design/` for the look, `src/` for behaviour. The targets carry the real ids and class names. Leave `src/preview.ts`, `src/previewStates.ts` and `scripts/preview.mjs` alone unless the request is about the preview itself or a page needs a new `chrome` fake.
- Some content is fake: the extension id, the connector version, the microphone name, the waiting agents and the pricing page in the replay and screenshots. For a request about such content, change how the page shows it, not the fake.
- The "Preview · state" line at the foot of a page and the grey frame around the popup belong to the preview, not to Oi.
- A change to an element shows in every state. Open the neighbouring states that show it differently before reporting.
- To check a change, use the preview that is running, or start one if the port is free. It builds changes under those three folders by itself. Do not rebuild the installed extension. Tell the owner to reload the page, then call `request_review` with the same preview address.

When you build something the owner will want to look at, consider whether the preview can show it. A condition a page shows differently needs a state in `src/previewStates.ts`. A new page or tab needs its link on the index in `scripts/preview.mjs`, and a new page also needs serving there. New content needs its data in the fixtures or the fake connector in `src/preview.ts`. After a change to a page, open it in the preview: a `chrome` call or a connector operation without a fake fails there and names itself. Say in your report what you added to the preview, or that nothing was needed.

## Development

Use Node 24, npm and the committed lockfile. Use npm ci for a clean install. Follow the existing strict TypeScript and native ES module conventions, including .js import suffixes. Prefer existing dependencies and small functions. Explain the need for new runtime dependencies and include lockfile changes. Validate external data at entry points and narrow unknown values before use.

Build the interface from the [design system](design/brand.md#for-the-in-app-design-system): the role tokens in `design/tokens.css`, the components in `design/components.css` and the icons, logo and spinner in `design/elements.js`. The build copies those three files into the extension. Add a component or an icon there before styling one page by hand, and keep the test-facing ids and class names on the markup.

Run `npm run check` for types. For implementation changes run `npm run verify` and the suites for the parts you changed. The default covers unit tests, offline Chrome capture and evidence without the connector. On Apple Silicon macOS use `npm run verify:release` for clean and same-path scenarios and `verify:connector`, `verify:live`, `verify:agents` or `verify:providers` for connector changes. Use `npm run browser` for standalone recovery, upgrades and processing retries. For on-device model changes run `npm run model` then `npm run verify:speech` on macOS. Use scripts/verify.mjs for disposable builds. `npm run build` writes into the unpacked extension. `npm run build:tools` also compiles tests and experiments. For documentation-only work check links and git diff --check. Report skipped checks and why.

## Protect user data

- Treat the installed extension directory, browser profile, .local library, Mac application support directory, Native Messaging registrations, agent configuration and Keychain as user state. Never reset, migrate or test against live data. Preserve extension identity and storage keys across upgrades.
- Use synthetic fixtures and fake credentials. Keep recordings, transcripts, secrets, pairing codes and personal paths out of commits, logs and screenshots. Never use a real agent session, provider account or user workspace for routine verification.
- Keep recording, processing and delivery independently controlled. Connecting does not grant consent to share evidence, upload media or send feedback. Share or send only on a button that names the destination. The README and the connector guide say who can read shared screenshots and for how long.
