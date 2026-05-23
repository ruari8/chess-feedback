const defaultReviewUrl = 'https://chess.ruari.dev';
const fallbackReviewUrl = 'https://chess.46.224.210.96.sslip.io';
const reviewUrlInput = document.querySelector('#review-url');
const usernameInput = document.querySelector('#username');
const reviewButton = document.querySelector('#review-button');
const openAppButton = document.querySelector('#open-app-button');
const statusText = document.querySelector('#status');
const debugOutput = document.querySelector('#debug-output');

void init();

async function init() {
  const stored = await chrome.storage.sync.get({ reviewUrl: defaultReviewUrl, chessComUsername: '' });
  reviewUrlInput.value = stored.reviewUrl;
  usernameInput.value = stored.chessComUsername;

  reviewUrlInput.addEventListener('change', () => {
    void chrome.storage.sync.set({ reviewUrl: normalizeReviewUrl(reviewUrlInput.value) });
  });

  usernameInput.addEventListener('change', () => {
    void chrome.storage.sync.set({ chessComUsername: normalizeUsername(usernameInput.value) });
  });

  reviewButton.addEventListener('click', () => {
    void openReview();
  });

  openAppButton.addEventListener('click', () => {
    void openApp();
  });
}

async function openApp() {
  const storedReviewUrl = normalizeReviewUrl(reviewUrlInput.value);
  await chrome.storage.sync.set({ reviewUrl: storedReviewUrl });
  const reviewUrl = await resolveReviewUrl(storedReviewUrl);
  void chrome.tabs.create({ url: reviewUrl });
}

async function openReview() {
  setBusy(true, 'Reading the current Chess.com game...');

  try {
    const storedReviewUrl = normalizeReviewUrl(reviewUrlInput.value);
    const chessComUsername = normalizeUsername(usernameInput.value);
    await chrome.storage.sync.set({ reviewUrl: storedReviewUrl, chessComUsername });
    const reviewUrl = await resolveReviewUrl(storedReviewUrl);

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url) {
      throw new Error('No active tab was found.');
    }

    if (!/^https:\/\/(www\.)?chess\.com\//.test(tab.url)) {
      throw new Error('Open the completed game on Chess.com first.');
    }

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content-script.js'],
    });

    const result = await chrome.tabs.sendMessage(tab.id, { type: 'CF_EXTRACT_GAME' });

    if (!result?.ok || !result.pgn) {
      await showDiagnostics(tab.id, result?.diagnostics);
      throw new Error(result?.error ?? 'Could not read this game.');
    }

    const payload = {
      completionState: result.metadata?.completion?.state,
      extractionMethod: result.method,
      pgn: result.pgn,
      source: tab.url,
      sourceTitle: tab.title,
      autoAnalyze: true,
    };

    await chrome.tabs.create({
      url: `${reviewUrl}/#import=${encodeBase64Url(JSON.stringify(payload))}`,
    });

    const completionLabel =
      result.metadata?.completion?.state === 'live' ? 'current game' : 'game';
    setBusy(false, `Opened ${completionLabel} review from ${result.method}.`);
  } catch (error) {
    setBusy(false, error instanceof Error ? error.message : 'Could not open review.', true);
  }
}

function setBusy(isBusy, message, isError = false) {
  reviewButton.disabled = isBusy;
  openAppButton.disabled = isBusy;
  statusText.textContent = message;
  statusText.classList.toggle('error', isError);
}

async function showDiagnostics(tabId, existingDiagnostics) {
  let diagnostics = existingDiagnostics;

  if (!diagnostics) {
    try {
      const response = await chrome.tabs.sendMessage(tabId, { type: 'CF_DEBUG_EXTRACTION' });
      diagnostics = response?.diagnostics;
    } catch {
      diagnostics = null;
    }
  }

  if (!diagnostics) return;
  debugOutput.hidden = false;
  debugOutput.value = JSON.stringify(diagnostics, null, 2);
}

function normalizeReviewUrl(value) {
  const trimmed = value.trim() || defaultReviewUrl;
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
  return value.trim().replace(/^@/, '');
}

function encodeBase64Url(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
