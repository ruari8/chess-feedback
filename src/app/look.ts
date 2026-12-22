import { createStore } from '../data/store';

export type Theme = {
  id: string;
  name: string;
  /** Pieces that go with it, unless others were picked. */
  pieces: string;
  /** Same as --ground, for the browser's own bars and the moment before the styles load. */
  ground: string;
};
export type PieceSet = { id: string; name: string };

/** Colours are in themes.css. */
export const themes: Theme[] = [
  { id: 'mamba', name: 'Mamba', pieces: 'club', ground: '#1c0e38' },
  { id: 'arcade', name: 'Arcade', pieces: 'pixel', ground: '#101437' },
  { id: 'tournament', name: 'Tournament', pieces: 'turned', ground: '#10281f' },
  { id: 'print', name: 'Print shop', pieces: 'cut', ground: '#fdeff3' },
  { id: 'sea', name: 'Deep sea', pieces: 'club', ground: '#04222e' },
  { id: 'grand-prix', name: 'Grand prix', pieces: 'apex', ground: '#062e28' },
  { id: 'soda', name: 'Soda pop', pieces: 'jelly', ground: '#082c80' },
  { id: 'blossom', name: 'Cherry blossom', pieces: 'lacquer', ground: '#fff6f8' },
  { id: 'cartridge', name: 'Cartridge', pieces: 'pocket', ground: '#ffdf68' },
];

/** Each has a folder in assets/pieces with 12 SVGs and a set.css. */
export const pieceSets: PieceSet[] = [
  { id: 'club', name: 'Club' },
  { id: 'pixel', name: 'Pixel' },
  { id: 'turned', name: 'Turned' },
  { id: 'cut', name: 'Cut paper' },
  { id: 'apex', name: 'Apex' },
  { id: 'jelly', name: 'Jelly' },
  { id: 'lacquer', name: 'Lacquer' },
  { id: 'pocket', name: 'Pocket' },
];

/** `pieces` is null to go with the theme. */
type Look = { theme: string; pieces: string | null };

/** index.html reads this too, so the page doesn't flash another theme while loading. */
const storageKey = 'chess-feedback:look';
const styles = import.meta.glob('../assets/pieces/*/set.css');

export const themeOf = (id: string) => themes.find((theme) => theme.id === id) ?? themes[0];
export const piecesOf = ({ theme, pieces }: Look) => pieceSets.find((set) => set.id === pieces)?.id ?? themeOf(theme).pieces;

export const look = createStore<Look>(read());

export function setLook(changes: Partial<Look>): void {
  look.set(changes);
  const { theme, pieces } = look.get();
  try {
    localStorage.setItem(storageKey, JSON.stringify({ theme, pieces, ground: themeOf(theme).ground }));
  } catch {
    // Private windows can refuse. It still applies until the page is closed.
  }
  void applyLook();
}

/** Loads the pieces before switching to them, so the board is never empty. */
export async function applyLook(): Promise<void> {
  const root = document.documentElement;
  const { ground, id } = themeOf(look.get().theme);
  root.dataset.theme = id;
  root.style.background = ground;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', ground);

  const pieces = piecesOf(look.get());
  await loadPieces(pieces).catch(() => undefined);
  if (pieces === piecesOf(look.get())) root.dataset.pieces = pieces;
}

export async function loadPieces(id: string): Promise<void> {
  await styles[`../assets/pieces/${id}/set.css`]?.();
}

/** Follows a change made in another tab. */
export function followLook(): void {
  window.addEventListener('storage', (event) => {
    if (event.key !== storageKey) return;
    look.set(read());
    void applyLook();
  });
}

function read(): Look {
  let saved: Partial<Look> | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Partial<Look> | null;
  } catch {
    // Unreadable or not allowed. Start from the default.
  }
  return { theme: themeOf(saved?.theme ?? '').id, pieces: pieceSets.find((set) => set.id === saved?.pieces)?.id ?? null };
}
