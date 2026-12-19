# Reddit Fact Check

A Chrome extension that adds a **Fact-check** button to Reddit posts and comments. Click it and Claude searches the web, then highlights the text:

| Color | Meaning |
|---|---|
| Green | Factual |
| Yellow | Somewhat factual (partly true, exaggerated, unconfirmed, or missing context) |
| Red | Not factual |
| Gray | Opinion, or can't be checked |

Click the colored label for a short explanation and links to the sources.

Built with Claude by a non-programmer (me), start to finish. It is free to use, but it needs your own Anthropic API key, which is pay-as-you-go (roughly a few cents per check).

> **It is AI and can be wrong.** Treat the colors as triage and check the linked sources before relying on a verdict. It only reads the text of a post or comment, not images, videos or linked pages.

## Install (Chrome on a computer)

1. Get an API key at [console.anthropic.com](https://console.anthropic.com), add a little credit, and make sure web search is enabled for your organization.
2. Download this repo (Code → Download ZIP) and unzip it somewhere permanent. Chrome runs the extension from that folder.
3. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose the folder that contains `manifest.json`.
4. Click the extension icon, paste your API key, pick a model, click **Save**, then **Test connection**. You should see `Works. Test verdict: not_factual`.
5. Open a Reddit post (new or old Reddit), refresh, and click **Fact-check**.

To update: replace the files, click the reload arrow on the extension card, and refresh Reddit. Your key and settings are kept.

## How it works

- `content.js` runs on reddit.com. It finds posts and comments (`shreddit-post` / `shreddit-comment` on new Reddit, `.thing` on old Reddit), adds the button, and shows the colored result and details panel.
- `background.js` is the service worker. It calls the Anthropic Messages API directly with the web search tool, using your key. The system prompt is at the top of this file. It caches results in `chrome.storage.local`, and keeps only source URLs that actually appeared in the search results.
- `options.html` / `options.js` is the settings page (API key, model, auto-check, test connection, clear saved results).
- `manifest.json` is Manifest V3. Permissions are `storage` and host access to `api.anthropic.com` plus reddit.com.

## Privacy

- Your API key is stored only in your browser (`chrome.storage.local`).
- When you check something, the text of that comment or post, plus the post title and the parent comment for context, is sent to Anthropic's API. No other server is involved. There is no analytics or tracking.
- Auto-check is off by default, so you only pay for what you click.

## Known limits

- Verdicts are a model's judgment from web search results. Breaking news, contested topics and politically loaded claims are the weakest areas.
- The prompt rules (for example, hedged headlines should not be green, and "experts say" is judged by the actual evidence) are tuned by hand and not rigorously tested.
- Reddit changes its page markup now and then, which can break button placement.
