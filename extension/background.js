const defaultReviewUrl = 'https://chess.ruari.dev';
const fallbackReviewUrl = 'https://chess.46.224.210.96.sslip.io';

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'CF_FIND_PUBLIC_PGN') {
    void findPublicPgn(message.metadata)
      .then((result) => sendResponse(result))
      .catch((error) => {
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : 'Could not fetch public PGN.',
        });
      });

    return true;
  }

  if (message?.type !== 'CF_OPEN_REVIEW') return false;

  void openReview(message.payload, sender.tab?.url)
    .then((result) => sendResponse(result))
    .catch((error) => {
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : 'Could not open review.',
      });
    });

  return true;
});

async function openReview(payload, sourceUrl) {
  if (!payload?.pgn) {
    throw new Error('No game was extracted.');
  }

  const stored = await chrome.storage.sync.get({ reviewUrl: defaultReviewUrl });
  const reviewUrl = await resolveReviewUrl(stored.reviewUrl);
  const importPayload = {
    completionState: payload.completionState,
    extractionMethod: payload.extractionMethod,
    pgn: payload.pgn,
    source: payload.source ?? sourceUrl,
    sourceTitle: payload.sourceTitle,
    autoAnalyze: true,
  };

  await chrome.tabs.create({
    url: `${reviewUrl}/#import=${encodeBase64Url(JSON.stringify(importPayload))}`,
  });

  return { ok: true, reviewUrl };
}

async function findPublicPgn(metadata) {
  const gameId = metadata?.gameId;
  if (!gameId) {
    return { ok: false, error: 'No Chess.com game id was found on this page.' };
  }

  const stored = await chrome.storage.sync.get({ chessComUsername: '' });
  const usernames = unique([
    ...(Array.isArray(metadata?.usernames) ? metadata.usernames : []),
    stored.chessComUsername,
  ])
    .map(normalizeUsername)
    .filter(Boolean);

  if (usernames.length === 0) {
    return {
      ok: false,
      error:
        'No player username was found. Add your Chess.com username in the extension popup to enable API fallback.',
    };
  }

  const months = archiveMonths(metadata?.timestamp ? new Date(metadata.timestamp) : new Date());
  const errors = [];

  for (const username of usernames) {
    for (const month of months) {
      try {
        const archive = await fetchArchive(username, month.year, month.month);
        const game = archive.games?.find((candidate) => gameMatches(candidate, gameId));
        if (game?.pgn) {
          return {
            ok: true,
            method: `Chess.com public archive ${username} ${month.year}/${month.month}`,
            pgn: game.pgn,
            url: game.url,
          };
        }
      } catch (error) {
        errors.push(`${username}: ${error instanceof Error ? error.message : 'archive failed'}`);
      }
    }
  }

  return {
    ok: false,
    error: errors.length
      ? `The game was not found in the checked Chess.com archives. ${errors.join('; ')}`
      : 'The game was not found in the checked Chess.com archives yet. Try again in a minute or open Share > PGN.',
  };
}

async function fetchArchive(username, year, month) {
  const response = await fetch(
    `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/${year}/${month}`,
    {
      headers: {
        Accept: 'application/json',
      },
    },
  );

  if (response.status === 404) return { games: [] };
  if (!response.ok) {
    throw new Error(`Chess.com API returned ${response.status}.`);
  }

  return response.json();
}

function gameMatches(game, gameId) {
  const url = String(game.url ?? '');
  const pgn = String(game.pgn ?? '');

  return (
    url.includes(`/${gameId}`) ||
    pgn.includes(`[Link "https://www.chess.com/game/live/${gameId}"]`) ||
    pgn.includes(`[Link "https://www.chess.com/game/daily/${gameId}"]`) ||
    pgn.includes(`[Link "https://www.chess.com/game/${gameId}"]`)
  );
}

function archiveMonths(date) {
  const months = [];
  const cursor = new Date(date);

  for (let index = 0; index < 3; index += 1) {
    months.push({
      year: String(cursor.getUTCFullYear()),
      month: String(cursor.getUTCMonth() + 1).padStart(2, '0'),
    });
    cursor.setUTCMonth(cursor.getUTCMonth() - 1);
  }

  return months;
}

function normalizeReviewUrl(value) {
  const trimmed = String(value || defaultReviewUrl).trim() || defaultReviewUrl;
  return trimmed.replace(/\/+$/, '');
}

async function resolveReviewUrl(value) {
  const reviewUrl = normalizeReviewUrl(value);
  if (reviewUrl !== defaultReviewUrl) return reviewUrl;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 1500);
    const response = await fetch(defaultReviewUrl, {
      method: 'HEAD',
      cache: 'no-store',
      signal: controller.signal,
    }).finally(() => clearTimeout(timeoutId));
    if (response.ok) return defaultReviewUrl;
  } catch {
    return fallbackReviewUrl;
  }

  return fallbackReviewUrl;
}

function normalizeUsername(value) {
  return String(value ?? '').trim().replace(/^@/, '');
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function encodeBase64Url(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
