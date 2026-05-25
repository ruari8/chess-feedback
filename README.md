# Chess Feedback

A personal Chess.com review system. The web app runs Stockfish in the browser and the Chrome extension can grab the current Chess.com game and open the review automatically.

## Recommended Workflow

1. Keep the review app running locally or deploy it to your VPS.
2. Install the Chrome extension from `/extension`.
3. Finish a game on Chess.com.
4. Click the floating **Review locally** button on the Chess.com page, or click the extension icon and choose **Open review**.
5. The review app opens with the game already loaded and starts analyzing.

The extension tries to read PGN data from the Chess.com page first. If that is not available, it falls back to the visible move list, then Chess.com's public archive. If Chess.com changes their UI and extraction fails, open the game's Analysis page or Share > PGN panel and click the extension again.

The app also accepts a Chess.com game URL directly. Enter your Chess.com username in the app once, paste a game URL into the input box, and click **Review**.

## Run

```bash
npm install
npm run dev
```

Open the local URL Vite prints, usually `http://localhost:5173`.

The app uses threaded Stockfish WASM when the browser exposes `SharedArrayBuffer`; otherwise it falls back to a single-thread Stockfish worker. The Vite dev and preview servers are configured with the headers needed for the threaded path.

## Chrome Extension

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select the `extension` folder inside this repo:

```text
chess-feedback/extension
```

By default the extension opens `https://chess.ruari.dev`. For local development, open the extension popup and change **Review app URL** to `http://127.0.0.1:5173`.

The **Chess.com username** field is optional. The extension first tries to infer usernames from the game page; the saved username is only a backup for public archive lookup.

If extraction fails, the popup shows a debug box with what it saw on the Chess.com page. That is the fastest way to tune the extractor if Chess.com changes its markup.

To create a zip you can move to another machine:

```bash
npm run package:extension
```

Chrome's **Load unpacked** still wants the `/extension` folder during local development; the zip is mainly for transport/backups.

The extension is not published in the Chrome Web Store yet. For now, clone this repo and use **Load unpacked**.

## Build

```bash
npm run build
npm run lint
npm run check:extension
npm run preview
```

For a VPS, build with `npm run build` and serve the `dist` directory. The server should send these headers for the fastest threaded Stockfish path:

```text
Cross-Origin-Embedder-Policy: require-corp
Cross-Origin-Opener-Policy: same-origin
```

If those headers are missing, the app still falls back to a slower single-thread Stockfish worker.

## Deployed URL

The intended always-on review app URL is:

```text
https://chess.ruari.dev
```

The Chrome extension is configured to use that URL by default. If DNS is still propagating or Cloudflare returns a managed challenge to the extension's health check, it falls back to this temporary HTTPS hostname that resolves to the VPS:

```text
https://chess.46.224.210.96.sslip.io
```

The normal flow is: finish a Chess.com game, click **Review locally**, and the deployed review app opens with the game imported.

## VPS Docker Deploy

The simplest internal VPS setup is Docker plus nginx:

```bash
docker compose up -d --build
```

That serves the app on port `8080` inside the VPS:

```text
http://YOUR_VPS_IP:8080
```

Point your real domain or reverse proxy at that container. The included nginx config already sends the Stockfish headers.

Useful files:

- `Dockerfile`: builds the React app and serves `dist` through nginx.
- `compose.yaml`: runs the container on port `8080`.
- `deploy/nginx.conf`: static app config with COOP/COEP headers.

For a public domain with automatic HTTPS, use the Caddy compose file:

```bash
cp .env.example .env
# edit .env with your domain and email
docker compose -f compose.caddy.yaml up -d --build
```

Point your domain's DNS A record at the VPS first. HTTPS is better for the fast threaded Stockfish path; the app still works without it via the single-thread fallback.

Useful Caddy files:

- `Dockerfile.caddy`: builds the app and serves it with Caddy.
- `compose.caddy.yaml`: exposes ports 80 and 443.
- `deploy/Caddyfile`: static app config with HTTPS-friendly COOP/COEP headers.

## Imported Games

The app supports extension launches using a URL hash payload:

```text
/#import=<base64url-json>
```

The payload shape is:

```json
{
  "pgn": "1. e4 e5 ...",
  "source": "https://www.chess.com/game/live/...",
  "autoAnalyze": true
}
```

## Notes

- Default depth is 8, which keeps review speed reasonable on a laptop. Increase it for stronger but slower analysis.
- Full-game review is local: PGNs and engine analysis do not leave the browser.
- The accuracy number is an approximation from centipawn loss, not a clone of Chess.com's private formula.

## License

MIT
