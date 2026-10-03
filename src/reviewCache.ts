import type { ReviewMove } from './chessReview';
import { engineVersion } from './engine';

const prefix = 'chess-feedback:review:';
const indexKey = 'chess-feedback:review-index';
const maxSaved = 20;

/** Saved reviews are keyed by the move list, depth and engine, so a re-run is instant. */
export function reviewCacheKey(moves: string[], depth: number): string {
  return `${engineVersion}:${depth}:${moves.length}:${hash(moves.join(' '))}`;
}

export function loadReview(key: string): ReviewMove[] | null {
  try {
    const raw = window.localStorage.getItem(prefix + key);
    return raw ? (JSON.parse(raw) as ReviewMove[]) : null;
  } catch {
    return null;
  }
}

export function saveReview(key: string, moves: ReviewMove[]): void {
  try {
    const index = readIndex().filter((existing) => existing !== key);
    index.unshift(key);
    index.splice(maxSaved).forEach((stale) => window.localStorage.removeItem(prefix + stale));
    window.localStorage.setItem(prefix + key, JSON.stringify(moves));
    window.localStorage.setItem(indexKey, JSON.stringify(index));
  } catch {
    // Storage full or blocked: the review still works, it just isn't saved.
  }
}

function readIndex(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(indexKey) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function hash(value: string): string {
  let h = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    h ^= value.charCodeAt(index);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
