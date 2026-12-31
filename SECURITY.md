# Security

## Report a vulnerability

Please do not open a public issue. Use [Report a vulnerability](https://github.com/julienzmiro/oi/security/advisories/new) on GitHub, which only the maintainer can read.

Say what you found, how to reproduce it and which version you used. The extension's version is in `chrome://extensions` and the connector's is in Options, under **Connector**. Do not attach real recordings, transcripts or API keys.

Oi is maintained by one person in their spare time, so there is no guaranteed response time and no bounty. Fixes go into the latest version only.

## What is in scope

The extension, the connector and the scripts in this repository. These are known and documented:

- Any program running as your macOS user can already read your Chrome profile, and so your reviews.
- An agent with the connector on your Mac can read a shared review through its reference until the share ends. See [who can read a share](docs/connector.md#copy-a-review-with-screenshots).
- A review quotes text from the page and can include its screenshots. A hostile page could use them to try to instruct your agent.

A way to go beyond one of these is in scope.
