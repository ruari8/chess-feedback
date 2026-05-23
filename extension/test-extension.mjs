import { readFileSync } from 'node:fs';
import vm from 'node:vm';

await testContentScriptVisibleMoveFallback();
await testContentScriptPrefersPublicArchive();
await testContentScriptMetadataUsernames();
await testContentScriptVisiblePlayerUsernames();
await testContentScriptCompletionMetadata();
await testFloatingButtonOnlyOnGamePages();
await testBackgroundArchiveMatch();
await testDefaultReviewUrlFallback();
await testDefaultReviewUrlNonOkFallback();

console.log('extension behavior tests ok');

async function testContentScriptVisibleMoveFallback() {
  const code = readFileSync('extension/content-script.js', 'utf8');
  let listener;
  const fakeButton = {
    style: { cssText: '' },
    addEventListener() {},
    disabled: false,
    textContent: '',
  };

  const context = {
    console,
    TextEncoder,
    btoa: (value) => Buffer.from(value, 'binary').toString('base64'),
    addEventListener() {},
    setInterval() {},
    setTimeout,
    location: { href: 'https://www.chess.com/game/live/123456789' },
    history: {
      pushState() {},
      replaceState() {},
    },
    window: null,
    document: {
      title: 'Chess.com game',
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => fakeButton,
      documentElement: { append() {} },
      body: { innerText: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6' },
    },
    chrome: {
      runtime: {
        onMessage: { addListener(fn) { listener = fn; } },
        sendMessage: async (message) => {
          if (message.type === 'CF_FIND_PUBLIC_PGN') {
            return { ok: false, error: 'archive miss' };
          }
          return { ok: true };
        },
      },
    },
  };

  context.window = context;
  vm.runInNewContext(code, context);

  const response = await sendContentMessage(listener, { type: 'CF_EXTRACT_GAME' });

  assert(response?.ok, 'content script should extract visible moves');
  assert(
    response.pgn.includes('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6'),
    'visible moves should be converted to PGN',
  );
}

async function testContentScriptPrefersPublicArchive() {
  const code = readFileSync('extension/content-script.js', 'utf8');
  let listener;
  const fakeButton = {
    style: { cssText: '' },
    addEventListener() {},
    disabled: false,
    textContent: '',
  };

  const context = {
    console,
    TextEncoder,
    btoa: (value) => Buffer.from(value, 'binary').toString('base64'),
    addEventListener() {},
    queueMicrotask,
    setInterval() {},
    setTimeout,
    location: {
      href: 'https://www.chess.com/game/169131353648',
      pathname: '/game/169131353648',
    },
    history: {
      pushState() {},
      replaceState() {},
    },
    window: null,
    document: {
      title: 'Chess.com game',
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => fakeButton,
      documentElement: { append() {} },
      body: { innerText: '1. e4 e5 2. f3 f6 3. xe5 d6' },
    },
    chrome: {
      runtime: {
        onMessage: { addListener(fn) { listener = fn; } },
        sendMessage: async (message) => {
          if (message.type === 'CF_FIND_PUBLIC_PGN') {
            return {
              ok: true,
              method: 'Chess.com public archive ruari8 2026/05',
              pgn: '[Event "Live Chess"]\n[Link "https://www.chess.com/game/live/169131353648"]\n\n1. e4 e5 2. Nf3 Nf6 3. Nxe5 d6 *',
            };
          }
          return { ok: true };
        },
      },
    },
  };

  context.window = context;
  vm.runInNewContext(code, context);

  const response = await sendContentMessage(listener, { type: 'CF_EXTRACT_GAME' });

  assert(response?.ok, 'content script should extract public archive PGN');
  assert(response.method.includes('public archive'), 'public archive should be preferred over visible move text');
  assert(response.pgn.includes('Nxe5'), 'archive PGN should preserve piece letters from Chess.com');
}

async function testBackgroundArchiveMatch() {
  const code = readFileSync('extension/background.js', 'utf8');
  let listener;
  let createdUrl = '';

  const context = {
    console,
    TextEncoder,
    btoa: (value) => Buffer.from(value, 'binary').toString('base64'),
    fetch: async (url) => ({
      ok: true,
      status: 200,
      json: async () => ({
        games: [
          {
            url: 'https://www.chess.com/game/live/123456789',
            pgn: '[Event "Live Chess"]\n[Link "https://www.chess.com/game/live/123456789"]\n\n1. e4 e5 *',
          },
        ],
        requestedUrl: url,
      }),
    }),
    chrome: {
      runtime: { onMessage: { addListener(fn) { listener = fn; } } },
      storage: {
        sync: {
          get: async (defaults) => ({
            ...defaults,
            reviewUrl: 'https://review.example.com/',
            chessComUsername: 'demo-user',
          }),
        },
      },
      tabs: {
        create: async ({ url }) => {
          createdUrl = url;
        },
      },
    },
  };

  vm.runInNewContext(code, context);

  const archiveResponse = await sendBackgroundMessage(listener, {
    type: 'CF_FIND_PUBLIC_PGN',
    metadata: {
      gameId: '123456789',
      timestamp: '2026-05-23T10:00:00.000Z',
      usernames: ['page-player'],
    },
  });

  assert(archiveResponse?.ok, 'background should find public archive PGN');
  assert(archiveResponse.pgn.includes('1. e4 e5'), 'archive response should include PGN');

  const openResponse = await sendBackgroundMessage(
    listener,
    {
      type: 'CF_OPEN_REVIEW',
      payload: {
        completionState: 'complete',
        extractionMethod: archiveResponse.method,
        pgn: archiveResponse.pgn,
        source: 'https://www.chess.com/game/live/123456789',
        sourceTitle: 'Chess.com game',
      },
    },
    { tab: { url: 'https://www.chess.com/game/live/123456789' } },
  );

  assert(openResponse?.ok, 'background should open review URL');
  assert(
    createdUrl.startsWith('https://review.example.com/#import='),
    'review URL should use stored app URL and import hash',
  );
  const importedPayload = JSON.parse(
    Buffer.from(createdUrl.split('#import=')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(
      'utf8',
    ),
  );
  assert(importedPayload.extractionMethod, 'review import should include extraction method');
  assert(importedPayload.completionState === 'complete', 'review import should include completion state');
}

async function testDefaultReviewUrlFallback() {
  const code = readFileSync('extension/background.js', 'utf8');
  let listener;
  let createdUrl = '';

  const context = {
    console,
    TextEncoder,
    AbortController,
    setTimeout,
    clearTimeout,
    btoa: (value) => Buffer.from(value, 'binary').toString('base64'),
    fetch: async () => {
      throw new Error('DNS unavailable');
    },
    chrome: {
      runtime: { onMessage: { addListener(fn) { listener = fn; } } },
      storage: {
        sync: {
          get: async (defaults) => defaults,
        },
      },
      tabs: {
        create: async ({ url }) => {
          createdUrl = url;
        },
      },
    },
  };

  vm.runInNewContext(code, context);

  const openResponse = await sendBackgroundMessage(
    listener,
    {
      type: 'CF_OPEN_REVIEW',
      payload: {
        completionState: 'complete',
        extractionMethod: 'test',
        pgn: '[Event "Live Chess"]\n\n1. e4 e5 *',
        source: 'https://www.chess.com/game/live/123456789',
        sourceTitle: 'Chess.com game',
      },
    },
    { tab: { url: 'https://www.chess.com/game/live/123456789' } },
  );

  assert(openResponse?.ok, 'background should open review URL when default domain is unavailable');
  assert(
    createdUrl.startsWith('https://chess.46.224.210.96.sslip.io/#import='),
    'default review URL should fall back to secure VPS hostname when chess.ruari.dev is unavailable',
  );
}

async function testDefaultReviewUrlNonOkFallback() {
  const code = readFileSync('extension/background.js', 'utf8');
  let listener;
  let createdUrl = '';

  const context = {
    console,
    TextEncoder,
    AbortController,
    setTimeout,
    clearTimeout,
    btoa: (value) => Buffer.from(value, 'binary').toString('base64'),
    fetch: async () => ({ ok: false, status: 403 }),
    chrome: {
      runtime: { onMessage: { addListener(fn) { listener = fn; } } },
      storage: {
        sync: {
          get: async (defaults) => defaults,
        },
      },
      tabs: {
        create: async ({ url }) => {
          createdUrl = url;
        },
      },
    },
  };

  vm.runInNewContext(code, context);

  const openResponse = await sendBackgroundMessage(
    listener,
    {
      type: 'CF_OPEN_REVIEW',
      payload: {
        completionState: 'complete',
        extractionMethod: 'test',
        pgn: '[Event "Live Chess"]\n\n1. e4 e5 *',
        source: 'https://www.chess.com/game/live/123456789',
        sourceTitle: 'Chess.com game',
      },
    },
    { tab: { url: 'https://www.chess.com/game/live/123456789' } },
  );

  assert(openResponse?.ok, 'background should open fallback review URL after a non-OK default response');
  assert(
    createdUrl.startsWith('https://chess.46.224.210.96.sslip.io/#import='),
    'default review URL should fall back when chess.ruari.dev returns a Cloudflare challenge',
  );
}

async function testContentScriptMetadataUsernames() {
  const code = readFileSync('extension/content-script.js', 'utf8');
  let listener;
  let archiveMetadata;
  const metaElements = [
    {
      getAttribute(name) {
        return name === 'content'
          ? 'GM HVillagra (3027) vs GM Hikaru (3286). HVillagra won by resignation.'
          : null;
      },
    },
  ];

  const context = {
    console,
    TextEncoder,
    btoa: (value) => Buffer.from(value, 'binary').toString('base64'),
    addEventListener() {},
    setInterval() {},
    setTimeout,
    location: {
      href: 'https://www.chess.com/game/live/123456789',
      pathname: '/game/live/123456789',
    },
    history: {
      pushState() {},
      replaceState() {},
    },
    window: null,
    document: {
      title: 'Chess: GM HVillagra vs GM Hikaru - Chess.com',
      querySelector: () => null,
      querySelectorAll: (selector) => {
        if (selector.includes('meta[name="description"]')) return metaElements;
        return [];
      },
      createElement: () => ({
        style: { cssText: '' },
        addEventListener() {},
        disabled: false,
        textContent: '',
      }),
      documentElement: { append() {} },
      body: { innerText: '' },
    },
    chrome: {
      runtime: {
        onMessage: { addListener(fn) { listener = fn; } },
        sendMessage: async (message) => {
          if (message.type === 'CF_FIND_PUBLIC_PGN') {
            archiveMetadata = message.metadata;
            return { ok: false, error: 'archive miss' };
          }
          return { ok: true };
        },
      },
    },
  };

  context.window = context;
  vm.runInNewContext(code, context);
  await sendContentMessage(listener, { type: 'CF_EXTRACT_GAME' });

  assert(
    archiveMetadata?.usernames?.includes('HVillagra') &&
      archiveMetadata?.usernames?.includes('Hikaru'),
    'content script should infer usernames from Chess.com game metadata',
  );
}

async function testContentScriptVisiblePlayerUsernames() {
  const code = readFileSync('extension/content-script.js', 'utf8');
  let listener;
  let archiveMetadata;

  const context = createExtractionContext({
    bodyText: 'playing_chess_R (306) ruari8 (294) 1. e4 e5',
    title: 'Chess.com game',
    onMessage(fn) {
      listener = fn;
    },
  });

  context.chrome.runtime.sendMessage = async (message) => {
    if (message.type === 'CF_FIND_PUBLIC_PGN') {
      archiveMetadata = message.metadata;
      return { ok: false, error: 'archive miss' };
    }
    return { ok: true };
  };

  vm.runInNewContext(code, context);
  await sendContentMessage(listener, { type: 'CF_EXTRACT_GAME' });

  assert(
    archiveMetadata?.usernames?.includes('playing_chess_R') &&
      archiveMetadata?.usernames?.includes('ruari8'),
    'content script should infer usernames from visible player labels',
  );
}

async function testContentScriptCompletionMetadata() {
  const code = readFileSync('extension/content-script.js', 'utf8');
  let listener;
  const metaElements = [
    {
      getAttribute(name) {
        return name === 'content'
          ? 'GM HVillagra (3027) vs GM Hikaru (3286). HVillagra won by resignation.'
          : null;
      },
    },
  ];

  const context = createExtractionContext({
    bodyText: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6',
    metaElements,
    title: 'Chess: GM HVillagra vs GM Hikaru - Chess.com',
    onMessage(fn) {
      listener = fn;
    },
  });

  vm.runInNewContext(code, context);
  const response = await sendContentMessage(listener, { type: 'CF_EXTRACT_GAME' });

  assert(response?.metadata?.completion?.state === 'complete', 'completed games should be marked complete');
}

async function testFloatingButtonOnlyOnGamePages() {
  const gamePage = createContentScriptContext('https://www.chess.com/game/live/123456789');
  vm.runInNewContext(readFileSync('extension/content-script.js', 'utf8'), gamePage.context);
  assert(gamePage.appended.length === 1, 'game pages should get the floating review button');

  const plainGamePage = createContentScriptContext('https://www.chess.com/game/123456789');
  vm.runInNewContext(readFileSync('extension/content-script.js', 'utf8'), plainGamePage.context);
  assert(plainGamePage.appended.length === 1, 'plain Chess.com game URLs should get the floating review button');

  const homePage = createContentScriptContext('https://www.chess.com/home');
  vm.runInNewContext(readFileSync('extension/content-script.js', 'utf8'), homePage.context);
  assert(homePage.appended.length === 0, 'non-game pages should not get the floating review button');
}

function createContentScriptContext(href) {
  const appended = [];
  const fakeButton = {
    style: { cssText: '' },
    addEventListener() {},
    disabled: false,
    remove() {},
    textContent: '',
  };
  const url = new URL(href);

  const context = {
    console,
    TextEncoder,
    btoa: (value) => Buffer.from(value, 'binary').toString('base64'),
    addEventListener() {},
    queueMicrotask,
    setInterval() {},
    setTimeout,
    location: {
      href,
      pathname: url.pathname,
    },
    history: {
      pushState() {},
      replaceState() {},
    },
    window: null,
    document: {
      title: 'Chess.com',
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => fakeButton,
      documentElement: {
        append(element) {
          appended.push(element);
        },
      },
      body: { innerText: '' },
    },
    chrome: {
      runtime: {
        onMessage: { addListener() {} },
        sendMessage: async () => ({ ok: true }),
      },
    },
  };
  context.window = context;
  return { context, appended };
}

function createExtractionContext({ bodyText, metaElements = [], title, onMessage }) {
  const fakeButton = {
    style: { cssText: '' },
    addEventListener() {},
    disabled: false,
    textContent: '',
  };

  const context = {
    console,
    TextEncoder,
    btoa: (value) => Buffer.from(value, 'binary').toString('base64'),
    addEventListener() {},
    setInterval() {},
    setTimeout,
    location: {
      href: 'https://www.chess.com/game/live/123456789',
      pathname: '/game/live/123456789',
    },
    history: {
      pushState() {},
      replaceState() {},
    },
    window: null,
    document: {
      title,
      querySelector: () => null,
      querySelectorAll: (selector) => {
        if (selector.includes('meta[name="description"]')) return metaElements;
        return [];
      },
      createElement: () => fakeButton,
      documentElement: { append() {} },
      body: { innerText: bodyText },
    },
    chrome: {
      runtime: {
        onMessage: { addListener: onMessage },
        sendMessage: async () => ({ ok: false, error: 'archive miss' }),
      },
    },
  };
  context.window = context;
  return context;
}

function sendContentMessage(listener, message) {
  return new Promise((resolve) => {
    listener(message, {}, resolve);
  });
}

function sendBackgroundMessage(listener, message, sender = {}) {
  return new Promise((resolve) => {
    listener(message, sender, resolve);
  });
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}
