(() => {
  if (window.__chessFeedbackContentScriptLoaded) return;
  window.__chessFeedbackContentScriptLoaded = true;

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'CF_DEBUG_EXTRACTION') {
      sendResponse({ ok: true, diagnostics: getDiagnostics() });
      return false;
    }

    if (message?.type !== 'CF_EXTRACT_GAME') return false;

    void extractGame()
      .then((result) => sendResponse(result))
      .catch((error) => {
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : 'Could not read this game.',
        });
      });

    return true;
  });

  syncFloatingButton();
  installNavigationWatcher();

  async function extractGame() {
    const metadata = getGameMetadata();

    const pgn = extractPgnFromPage();
    if (pgn) {
      return {
        ok: true,
        method: 'PGN data on page',
        pgn,
        moveCount: countMoveTokens(pgn),
        metadata: metadataWithPgnResult(metadata, pgn),
      };
    }

    const publicPgn = await findPublicPgn(metadata);
    if (publicPgn?.ok && publicPgn.pgn) {
      return {
        ok: true,
        method: publicPgn.method ?? 'Chess.com public archive',
        pgn: publicPgn.pgn,
        moveCount: countMoveTokens(publicPgn.pgn),
        metadata: metadataWithPgnResult(metadata, publicPgn.pgn),
      };
    }

    const moveText = extractMoveText();
    const moves = parseSanTokens(moveText);
    if (moves.length >= 2) {
      return {
        ok: true,
        method: 'visible move list',
        pgn: buildPgn(moves),
        moveCount: moves.length,
        metadata,
      };
    }

    return {
      ok: false,
      error:
        publicPgn?.error ??
        'Could not find the moves. Open the completed game analysis page, or open Share > PGN and try again.',
      diagnostics: getDiagnostics({ metadata, publicPgn }),
    };
  }

  async function findPublicPgn(metadata) {
    if (!metadata.gameId) return null;

    try {
      return chrome.runtime.sendMessage({ type: 'CF_FIND_PUBLIC_PGN', metadata });
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Could not query Chess.com archive.',
      };
    }
  }

  function getGameMetadata() {
    const gameId =
      location.href.match(/\/game\/(?:live|daily|computer|analysis)\/(\d+)/)?.[1] ??
      location.href.match(/\/game\/(\d+)/)?.[1] ??
      location.href.match(/[?&]game=(\d+)/)?.[1] ??
      null;

    const timestamp = detectGameTimestamp();

    return {
      completion: detectCompletionStatus(),
      gameId,
      timestamp,
      usernames: getCandidateUsernames(),
      url: location.href,
    };
  }

  function detectCompletionStatus() {
    const text = [
      document.title,
      ...Array.from(
        document.querySelectorAll('meta[name="description"], meta[property="og:description"]'),
      ).map((element) => element.getAttribute('content') ?? ''),
      document.body.innerText || '',
    ]
      .join(' ')
      .replace(/\s+/g, ' ')
      .toLowerCase();

    if (
      /\b(won|lost|drawn)\s+by\b/.test(text) ||
      /\b(checkmate|resignation|timeout|stalemate|agreement|insufficient material|game over)\b/.test(text) ||
      /\/review(?:$|[/?#])/.test(location.href)
    ) {
      return { state: 'complete', reason: 'completed game text detected' };
    }

    if (/\b(resign|offer draw|abort game|game in progress|your move|opponent'?s move)\b/.test(text)) {
      return { state: 'live', reason: 'live game controls detected' };
    }

    return { state: 'unknown', reason: 'completion state not visible' };
  }

  function metadataWithPgnResult(metadata, pgn) {
    const result = pgn.match(/\[Result\s+"([^"]+)"\]/)?.[1] ?? null;
    if (result && result !== '*') {
      return {
        ...metadata,
        completion: { state: 'complete', reason: `PGN result ${result}` },
      };
    }

    return metadata;
  }

  function getCandidateUsernames() {
    const candidates = [];
    const metaText = [
      document.title,
      ...Array.from(
        document.querySelectorAll(
          'meta[name="description"], meta[property="og:description"], meta[property="og:title"]',
        ),
      ).map((element) => element.getAttribute('content') ?? ''),
    ].join(' ');

    const versusMatch = metaText.match(
      /(?:Chess:\s*)?(?:GM|IM|FM|NM|CM|WGM|WIM|WFM|WCM)?\s*([A-Za-z0-9_-]{3,25})\s+(?:\(\d+\)\s+)?vs\s+(?:GM|IM|FM|NM|CM|WGM|WIM|WFM|WCM)?\s*([A-Za-z0-9_-]{3,25})/i,
    );

    if (versusMatch?.[1]) candidates.push(versusMatch[1]);
    if (versusMatch?.[2]) candidates.push(versusMatch[2]);

    document.querySelectorAll('a[href*="/member/"], a[href*="/players/"]').forEach((link) => {
      const href = link.getAttribute('href') ?? '';
      const username = href.match(/\/(?:member|players)\/([A-Za-z0-9_-]{3,25})/i)?.[1];
      if (username) candidates.push(username);
    });

    const bodyText = document.body.innerText || '';
    for (const match of bodyText.matchAll(/\b([A-Za-z0-9_-]{3,25})\s*\(\d{2,5}\)/g)) {
      candidates.push(match[1]);
    }

    return [...new Set(candidates.map((candidate) => candidate.replace(/^@/, '')))];
  }

  function detectGameTimestamp() {
    const candidates = [];
    document.querySelectorAll('time[datetime], [datetime], script').forEach((element) => {
      const datetime = element.getAttribute('datetime');
      if (datetime) candidates.push(datetime);
      if (element.tagName === 'SCRIPT' && element.textContent) {
        const timestamp = element.textContent.match(/"(?:end_time|endTime|start_time|startTime)"\s*:\s*(\d{10,13})/i)?.[1];
        if (timestamp) candidates.push(timestamp);
      }
    });

    for (const candidate of candidates) {
      const numeric = Number(candidate);
      const date = Number.isFinite(numeric)
        ? new Date(numeric > 9999999999 ? numeric : numeric * 1000)
        : new Date(candidate);

      if (!Number.isNaN(date.getTime())) {
        return date.toISOString();
      }
    }

    return new Date().toISOString();
  }

  function extractPgnFromPage() {
    const candidates = [];

    document.querySelectorAll('textarea, pre, code, [data-pgn]').forEach((element) => {
      const dataPgn = element.getAttribute('data-pgn');
      if (dataPgn) candidates.push(dataPgn);
      if ('value' in element && element.value) candidates.push(element.value);
      if (element.textContent) candidates.push(element.textContent);
    });

    document.querySelectorAll('script').forEach((script) => {
      const text = script.textContent ?? '';
      const jsonPgn = text.match(/"(?:pgn|initialPgn|gamePgn)"\s*:\s*"((?:\\.|[^"\\])+)"/i);
      if (jsonPgn?.[1]) {
        try {
          candidates.push(JSON.parse(`"${jsonPgn[1]}"`));
        } catch {
          candidates.push(jsonPgn[1].replace(/\\n/g, '\n').replace(/\\"/g, '"'));
        }
      }

      const bracketPgn = text.match(/\[Event\s+"[\s\S]+?\]\s*(?:\d+\.\s+[\s\S]+?)(?:1-0|0-1|1\/2-1\/2|\*)/);
      if (bracketPgn?.[0]) candidates.push(bracketPgn[0]);
    });

    return candidates.map(cleanPgn).find((candidate) => countMoveTokens(candidate) >= 2) ?? null;
  }

  function extractMoveText() {
    const selectors = [
      'wc-vertical-move-list',
      'vertical-move-list',
      '[class*="vertical-move-list"]',
      '[class*="move-list"]',
      '[class*="moves-list"]',
      '[class*="analysis-move"]',
      '[class*="moveList"]',
      '[data-ply]',
    ];

    const candidates = [];
    selectors.forEach((selector) => {
      document.querySelectorAll(selector).forEach((element) => {
        const text = element.innerText || element.textContent || '';
        if (text.trim()) candidates.push(text);
      });
    });

    document.querySelectorAll('[data-ply], button, [role="button"], span, div').forEach((element) => {
      const text = element.getAttribute('aria-label') || element.textContent || '';
      if (looksLikeMoveText(text)) candidates.push(text);
    });

    candidates.push(document.body.innerText || '');

    return candidates
      .map((text) => ({ text, score: countMoveTokens(text) }))
      .sort((a, b) => b.score - a.score)[0]?.text ?? '';
  }

  function parseSanTokens(text) {
    return normalizeChessText(text)
      .split(/\s+/)
      .flatMap((rawToken) => rawToken.split(/(?=\d+\.)/))
      .map(cleanMoveToken)
      .filter(Boolean)
      .filter(isSanToken);
  }

  function buildPgn(moves) {
    const headers = [
      ['Event', 'Chess.com game'],
      ['Site', location.href],
      ['Date', new Date().toISOString().slice(0, 10).replace(/-/g, '.')],
      ['Result', '*'],
    ];

    const moveText = [];
    for (let index = 0; index < moves.length; index += 2) {
      const number = index / 2 + 1;
      const white = moves[index];
      const black = moves[index + 1];
      moveText.push(`${number}. ${white}${black ? ` ${black}` : ''}`);
    }

    return `${headers.map(([key, value]) => `[${key} "${value}"]`).join('\n')}\n\n${moveText.join(' ')} *`;
  }

  function cleanPgn(text) {
    return text.replace(/\r/g, '').replace(/\u00a0/g, ' ').trim();
  }

  function normalizeChessText(text) {
    return cleanPgn(text)
      .replace(/[♔♚]/g, 'K')
      .replace(/[♕♛]/g, 'Q')
      .replace(/[♖♜]/g, 'R')
      .replace(/[♗♝]/g, 'B')
      .replace(/[♘♞]/g, 'N')
      .replace(/[–—]/g, '-')
      .replace(/\.\.\./g, '... ')
      .replace(/([+#?!])(?=\S)/g, '$1 ');
  }

  function cleanMoveToken(rawToken) {
    return rawToken
      .trim()
      .replace(/^\d+\.(\.\.)?/, '')
      .replace(/^[.]+/, '')
      .replace(/[!?]+$/g, '')
      .replace(/^\(|\)$/g, '')
      .replace(/,$/, '');
  }

  function isSanToken(token) {
    if (!token || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) return false;
    if (/^\d+$/.test(token) || /^\d+\.+$/.test(token)) return false;
    if (/^\d+:\d+/.test(token) || /^[+-]?\d+(\.\d+)?$/.test(token)) return false;
    if (/^(book|best|good|inaccuracy|mistake|blunder|missed)$/i.test(token)) return false;

    return /^(O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](=?[QRBN])?[+#]?|[a-h]x[a-h][1-8](=?[QRBN])?[+#]?)$/.test(
      token,
    );
  }

  function looksLikeMoveText(text) {
    return countMoveTokens(text) > 0;
  }

  function countMoveTokens(text) {
    return parseSanTokens(text).length;
  }

  function installFloatingButton() {
    if (document.querySelector('#chess-feedback-review-button')) return;

    const button = document.createElement('button');
    button.id = 'chess-feedback-review-button';
    button.type = 'button';
    button.textContent = 'Review locally';
    button.title = 'Open this game in Chess Feedback';
    button.style.cssText = [
      'position:fixed',
      'right:18px',
      'bottom:18px',
      'z-index:2147483647',
      'height:44px',
      'padding:0 15px',
      'border:0',
      'border-radius:8px',
      'color:#fffdf5',
      'background:#17221d',
      'box-shadow:0 12px 30px rgba(0,0,0,.28)',
      'font:800 14px Avenir Next,system-ui,sans-serif',
      'cursor:pointer',
    ].join(';');

    button.addEventListener('click', () => {
      void openReviewFromPage(button);
    });

    document.documentElement.append(button);
  }

  function removeFloatingButton() {
    document.querySelector('#chess-feedback-review-button')?.remove();
  }

  function syncFloatingButton() {
    if (isSupportedGamePage()) {
      installFloatingButton();
      updateFloatingButton();
      return;
    }

    removeFloatingButton();
  }

  function isSupportedGamePage() {
    return /\/game\/(?:(?:live|daily|computer|analysis)\/)?\d+/.test(location.pathname);
  }

  function installNavigationWatcher() {
    let lastUrl = location.href;

    const notifyIfChanged = () => {
      if (location.href === lastUrl) return;
      lastUrl = location.href;
      syncFloatingButton();
    };

    const originalPushState = history.pushState;
    const originalReplaceState = history.replaceState;

    history.pushState = function pushState(...args) {
      const result = originalPushState.apply(this, args);
      queueMicrotask(notifyIfChanged);
      return result;
    };

    history.replaceState = function replaceState(...args) {
      const result = originalReplaceState.apply(this, args);
      queueMicrotask(notifyIfChanged);
      return result;
    };

    window.addEventListener('popstate', notifyIfChanged);
    setInterval(notifyIfChanged, 1500);
  }

  async function openReviewFromPage(button) {
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = 'Reading game...';

    try {
      const result = await extractGame();
      if (!result.ok || !result.pgn) {
        throw new Error(result.error ?? 'Could not read this game.');
      }

      const payload = {
        completionState: result.metadata?.completion?.state,
        extractionMethod: result.method,
        pgn: result.pgn,
        source: location.href,
        sourceTitle: document.title,
      };

      const opened = await chrome.runtime.sendMessage({ type: 'CF_OPEN_REVIEW', payload });
      if (!opened?.ok) {
        throw new Error(opened?.error ?? 'Could not open review tab.');
      }

      button.textContent = 'Opened';
      setTimeout(() => {
        button.textContent = originalText;
        button.disabled = false;
      }, 1200);
    } catch (error) {
      button.textContent = error instanceof Error ? error.message : 'Could not read game';
      setTimeout(() => {
        button.textContent = originalText;
        button.disabled = false;
      }, 3200);
    }
  }

  function updateFloatingButton() {
    const button = document.querySelector('#chess-feedback-review-button');
    if (!button) return;

    const completion = detectCompletionStatus();
    button.textContent = completion.state === 'live' ? 'Review current' : 'Review locally';
    button.title =
      completion.state === 'live'
        ? 'This game still looks live; review the current moves anyway'
        : 'Open this game in Chess Feedback';
  }

  function getDiagnostics(extra = {}) {
    const selectorCounts = [
      'wc-vertical-move-list',
      'vertical-move-list',
      '[class*="vertical-move-list"]',
      '[class*="move-list"]',
      '[class*="moves-list"]',
      '[class*="analysis-move"]',
      '[class*="moveList"]',
      '[data-ply]',
      'textarea',
      '[data-pgn]',
    ].map((selector) => ({
      selector,
      count: document.querySelectorAll(selector).length,
    }));

    const bodyText = document.body.innerText || '';
    const moveText = extractMoveText();

    return {
      url: location.href,
      title: document.title,
      ...extra,
      bodyMoveTokens: countMoveTokens(bodyText),
      selectedMoveTokens: countMoveTokens(moveText),
      selectorCounts,
      selectedTextPreview: moveText.slice(0, 600),
    };
  }
})();
