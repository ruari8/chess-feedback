# Chess Feedback

[![CI](https://github.com/ruari8/chess-feedback/actions/workflows/ci.yml/badge.svg)](https://github.com/ruari8/chess-feedback/actions/workflows/ci.yml)

A local post-game review app for Chess.com games. It runs Stockfish in the browser, classifies moves, shows the engine line, and lets me step through what went wrong without paying for a Chess.com review subscription.

I built this for myself because I play too much chess and wanted the habit to at least produce some learning. It is small, but it is used regularly: finish a game, click the extension button, review the mistakes, try the better line, repeat.

Live app: [chess.ruari.dev](https://chess.ruari.dev)

## What It Does

- Reviews a pasted PGN or a Chess.com game URL.
- Runs Stockfish locally in the browser using threaded WASM when the page has the right COOP/COEP headers.
- Falls back to a single-thread Stockfish worker when threaded WASM is not available.
- Classifies each move as book, best, good, inaccuracy, mistake, blunder, or missed mate.
- Shows actual move and best-move arrows on a review board.
- Estimates per-side accuracy from centipawn loss.
- Includes an analysis sandbox so you can play the recommended move or try your own continuation.
- Ships with an unpacked Chrome extension that can pull the current Chess.com game into the review app.

The scoring is intentionally approximate. It is a practical learning tool, not a clone of Chess.com's private review model.

## Daily Workflow

1. Keep the review app running locally, or use the deployed app.
2. Install the Chrome extension from [`extension/`](./extension).
3. Finish a game on Chess.com.
4. Click the floating **Review locally** button on the game page, or open the extension popup and choose **Open review**.
5. The review app opens with the game loaded and starts analyzing.

The extension tries to read PGN data from the Chess.com page first. If that is not available, it falls back to the visible move list and then Chess.com's public archive. If Chess.com changes their UI and extraction fails, open the game's Analysis page or Share > PGN panel and click the extension again.

You can also paste a Chess.com game URL into the app. Enter your Chess.com username once, paste the URL, and click **Review**. The username is only used for public archive lookup.

## Local Development

Requirements:

- Node.js 20.19+, 22.13+, or 24+
- npm

Install and run:

```bash
npm ci
npm run dev
```

Open the local URL Vite prints, usually `http://localhost:5173`.

Useful commands:

```bash
npm run lint
npm test
npm run build
npm run preview
```

`npm test` runs the extension behavior checks. They cover the Chess.com extraction fallbacks, public archive matching, URL payload handoff, and configured review URL fallback behavior.

## Chrome Extension

The extension is not published in the Chrome Web Store. Install it locally:

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this folder:

```text
chess-feedback/extension
```

By default the extension opens `https://chess.ruari.dev`. For local development, open the extension popup and change **Review app URL** to `http://127.0.0.1:5173`.

The **Chess.com username** field is optional. The extension first tries to infer usernames from the game page; the saved username is only a backup for public archive lookup.

To create a zip for another machine:

```bash
npm run package:extension
```

Chrome's **Load unpacked** flow still uses the `extension/` folder during development. The zip is mainly for transport.

More extension-specific notes live in [`extension/README.md`](./extension/README.md).

## How Importing Works

Extension launches use a URL hash payload:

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

Because the PGN is in the hash fragment, it is available to the browser app without being sent to the static web server as part of the HTTP request. If you import by Chess.com game URL, the app or extension may call Chess.com's public archive API to find the PGN.

## Deployment

Build the app and serve the `dist/` directory:

```bash
npm run build
```

For the fastest Stockfish path, the server should send these headers:

```text
Cross-Origin-Embedder-Policy: require-corp
Cross-Origin-Opener-Policy: same-origin
```

If those headers are missing, the app still works through the slower single-thread worker.

The repo includes two Docker options:

- [`Dockerfile`](./Dockerfile), [`compose.yaml`](./compose.yaml), and [`deploy/nginx.conf`](./deploy/nginx.conf) for an nginx container on port `8080`.
- [`Dockerfile.caddy`](./Dockerfile.caddy), [`compose.caddy.yaml`](./compose.caddy.yaml), and [`deploy/Caddyfile`](./deploy/Caddyfile) for a Caddy deployment with automatic HTTPS.

Nginx:

```bash
docker compose up -d --build
```

Caddy:

```bash
cp .env.example .env
# edit .env with your domain and email
docker compose -f compose.caddy.yaml up -d --build
```

## Current Limits

- Review quality depends on the configured engine depth. The default is depth 8 because it is quick enough to use after normal games.
- Move classification and accuracy are heuristics based on Stockfish centipawn loss.
- The extension depends on Chess.com's page structure, so selectors may need updating if their UI changes.
- The extension is currently unpacked-only.

## License

MIT
