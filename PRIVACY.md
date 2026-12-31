# Privacy

Oi computer has no account, no analytics and no server of its own. The maintainer receives nothing from it.

## What Oi records

When you choose **Start review**, Oi records the tab you started it on and your microphone until you stop. It also notes where the pointer is, which elements are under it, and the address of the page without its query string or fragment. Element names and text come from the page. What you type into a field is not noted as an element's text, but anything visible in the tab is in the video.

## Where it is kept

Recordings, transcripts, requests and screenshots stay in your Chrome profile. By default your speech is turned into text and requests on your computer, by models included with the extension.

They stay until you delete them. **Delete** in Reviews removes a review with its recording and screenshots. Removing the extension or clearing its data deletes them all.

## When something leaves Chrome

- **You copy or send a review.** **Copy for AI** puts your requests on the clipboard and **Send to** gives them to the coding agent you choose. With the connector, screenshots and short silent clips left on the review are shared too. Any agent on your Mac that uses the connector and has the review's reference can read them for up to 24 hours, or until you choose **Stop sharing**, delete the review or close Chrome. Your agent may pass what it reads to its own provider.
- **You choose a cloud provider in Options.** The default is local. If you choose OpenAI for transcription, Oi sends it the microphone audio each time you stop a recording. If you choose OpenAI or Anthropic for requests, Oi sends it the transcript and up to six screenshots of the tab. This uses your own API key, and the provider's own terms and privacy policy apply.

Something already copied, sent or uploaded cannot be recalled.

## The connector and your keys

The connector is an optional Mac program that links Chrome to your coding agents. It opens no network port. It contacts OpenAI or Anthropic only for the processing you chose, or when you test a key. API keys are kept in your macOS Keychain, not in the extension. Uninstalling the connector leaves them there, so choose **Remove key** in Options first if you want them gone.

## Chrome permissions

- **Access to the current tab, scripting and tab capture** record the tab you start Oi on and see what is under the pointer.
- **Tabs** lets Oi notice when the recorded tab changes page or closes, and mark the icon when an agent is waiting for a review of the page you are on. The addresses are not stored or sent for this.
- **Storage** keeps your settings.
- **Native messaging** is optional and reaches the connector.

## Questions

Open an [issue](https://github.com/julienzmiro/oi/issues) for a question about this page, or follow [the security policy](SECURITY.md) for anything sensitive. Changes to this page are in its Git history.
