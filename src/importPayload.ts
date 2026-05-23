export type ImportedGamePayload = {
  pgn: string;
  source?: string;
  sourceTitle?: string;
  extractionMethod?: string;
  completionState?: 'complete' | 'live' | 'unknown';
  autoAnalyze?: boolean;
};

const importKey = 'import=';

export function readImportedGame(): ImportedGamePayload | null {
  const hash = window.location.hash.startsWith('#')
    ? window.location.hash.slice(1)
    : window.location.hash;

  const params = new URLSearchParams(hash);
  const encoded = params.get('import');
  if (!encoded) return null;

  try {
    return JSON.parse(decodeBase64Url(encoded)) as ImportedGamePayload;
  } catch {
    return null;
  }
}

export function clearImportedGameHash(): void {
  if (!window.location.hash.includes(importKey)) return;
  window.history.replaceState(null, document.title, window.location.pathname);
}

function decodeBase64Url(value: string): string {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const bytes = Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
