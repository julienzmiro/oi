# Contributing

Oi is an early project maintained by one person. Bug reports are welcome. Open an issue before a large change, so that you do not spend time on something that will not be merged.

- **Reporting a bug.** Say what you did, what you expected and what happened, with your macOS, Chrome and Oi versions. Do not attach real recordings, transcripts or keys. For a vulnerability, follow the [security policy](SECURITY.md) instead.
- **Changing code.** Follow [development and testing](docs/development.md) to set up and run the checks, and the [agent instructions](AGENTS.md) for conventions, which apply to people too. Run `npm run verify` and the suites for the parts you changed, and say in the pull request which ones you ran.
- **Changing what is stored.** People's reviews exist only in their browsers. A new `schemaVersion` needs an upgrade step and a saved example in the tests. See [browser storage](docs/architecture.md#browser-storage).

Contributions are accepted under the [Apache License 2.0](LICENSE).
