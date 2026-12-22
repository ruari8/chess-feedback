# Chess Feedback

[![CI](https://github.com/ruari8/chess-feedback/actions/workflows/ci.yml/badge.svg)](https://github.com/ruari8/chess-feedback/actions/workflows/ci.yml)

Game review and training for Chess.com players, free and entirely in the browser. It reviews your games with Stockfish, explains each mistake in plain words, and turns those mistakes into puzzles that keep coming back until you stop making them.

I built this for myself because I was stuck around 1100, playing plenty and not improving, and didn't want to pay for a subscription to find out why.

Live app: [chess.ruari.dev](https://chess.ruari.dev)

## What It Does

**Today** is a short daily plan: go through a game, fix some of your own mistakes, solve some puzzles. Each day is a square on a chessboard, and it turns gold when all three are done. Below it, the app says what is costing you the most games.

**Game review**

- Pulls in your Chess.com games by username, or takes a PGN, a game link or the extension.
- Runs a pool of Stockfish 19 (lite NNUE) workers, so a game takes a few seconds on a fast laptop.
- Classifies every move from the drop in winning chances, using Chess.com's published thresholds and Lichess' win-probability and accuracy formulas.
- Explains moves in words: what was hanging, which fork or pin was missed, what the reply is and why the better move works. This comes from a rule-based tactics reader over the engine's lines ([`src/chess/coach.ts`](./src/chess/coach.ts)), not a language model.
- Marks sacrifices that work as brilliant and only-moves as great. It also checks your own moves for sacrifices the engine's first choice hides, and lets you hunt for the ones you missed.
- Lets you retry a mistake, play out your own line with live analysis, or show what the other side is threatening.
- Shows what each player has captured and who is ahead on points, including while you try out your own lines.
- Names the opening, shows who left theory and where, and lists the alternatives.

**Puzzles**

- **Your mistakes:** positions from your games on a spaced schedule of 1, 3, 7, 16 and 35 days. Failed puzzles join them.
- **Mixed:** rated, near your level, leaning on the patterns your games show you miss.
- **Shot clock:** 24 seconds each, three misses.
- **The set:** the same 30 puzzles, repeated until they're automatic.
- **Patterns:** 20 themes, each with what to look for.

**Progress** tracks ratings, accuracy, the causes of your mistakes, how they relate to time spent and stage of the game, and your score in each opening.

**Looks:** five themes (Mamba, Arcade, Print shop, Grand prix, Cherry blossom), each with its own pieces, plus a Classic set. Mix them however you like in Settings, with a board to see how they look together.

Everything is stored in the browser's IndexedDB. There is no account and no server. Use **Settings > Download backup** to move it to another machine.

The scoring is a practical approximation, not a clone of Chess.com's private review model.

## Daily Workflow

1. Finish a game on Chess.com.
2. Open the app, where new games show up on their own. Or install the extension from [`extension/`](./extension) and click **Review locally** on the game page to go straight to that game.
3. Do the three things on the Today page.

The extension tries to read PGN data from the Chess.com page first. If that is not available, it falls back to the visible move list and then Chess.com's public archive. If Chess.com changes their UI and extraction fails, open the game's Analysis page or Share > PGN panel and click the extension again.

Your username is only used to read Chess.com's public game archive.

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

`npm test` runs the unit tests (tactics, explanations, classification, engine queue, openings, training schedule, puzzle data) and the extension behavior checks. The extension checks cover the Chess.com extraction fallbacks, public archive matching, URL payload handoff, and configured review URL fallback behavior.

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

[chess.ruari.dev](https://chess.ruari.dev) deploys itself from `main`; see [`deploy/README.md`](./deploy/README.md).

To host your own copy, build the app and serve the `dist/` directory:

```bash
npm run build
```

The app uses real paths such as `/game/123`, so the server has to fall back to `index.html` for unknown ones. The configs in [`deploy/`](./deploy) do that. No special headers are needed.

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

- Reviews search to depth 16 or 250,000 positions per move, whichever comes first. That's far beyond human play but can miss very deep ideas.
- Explanations cover tactics, material, mate and king safety well. Slow positional mistakes get a more general comment.
- Opening names and theory come from the Lichess openings list, so "theory" means named opening lines, not a full games database.
- The extension depends on Chess.com's page structure, so selectors may need updating if their UI changes.
- The extension is currently unpacked-only.

## Data and Licences

- Stockfish.js 19 (`public/engine/`) is GPLv3; see `public/engine/COPYING.txt`.
- Opening names come from [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0). Rebuild `public/openings.json` from `data/openings/*.tsv` with `node scripts/build-openings.mjs`.
- Puzzles come from the [Lichess puzzle database](https://database.lichess.org/#puzzles) (CC0). Rebuild `public/puzzle-data/` with `node scripts/build-puzzles.mjs <lichess_db_puzzle.csv>`.
- Club is recoloured from the rhosgfx set (CC0). Classic, Pixel, Cut paper, Apex and Lacquer were drawn for this app (MIT). The typeface is Archivo (OFL).

## License

MIT
