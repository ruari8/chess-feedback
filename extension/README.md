# Chess Feedback Chrome Extension

This extension sends the current Chess.com game to the Chess Feedback review app.

## Install

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Choose this folder:

```text
chess-feedback/extension
```

The extension is not published in the Chrome Web Store yet. For now, clone the repo and install it with **Load unpacked**.

## Use

1. Run or deploy the review app.
2. Finish a game on Chess.com.
3. Click **Review locally** on the Chess.com page, or use the extension popup.

The popup has a **Review app URL** field. It defaults to `https://chess.ruari.dev` and falls back to `https://chess.46.224.210.96.sslip.io` if DNS is still propagating or Cloudflare returns a managed challenge. Use `http://127.0.0.1:5173` only for local development.

The **Chess.com username** field is optional. The extension first tries to infer usernames from the game page; the saved username is only a backup for public archive lookup.

Use **Open app only** to check that the configured URL is reachable.

## Extraction Strategy

The content script tries, in order:

1. PGN already present in page data, visible fields, or embedded script data.
2. The visible Chess.com move list.
3. Chess.com's public monthly archive, if a username is configured.
4. A helpful failure message asking you to open Analysis or Share > PGN before retrying.

This keeps the click flow simple while avoiding a dependency on a private Chess.com API.

If extraction fails, the popup shows diagnostics. Send or inspect that JSON to update selectors without guessing.
