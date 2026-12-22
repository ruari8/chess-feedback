import { importGame, library, loadLibrary, syncGames } from '../data/library';
import { clearImportedGameHash, readImportedGame } from '../data/importPayload';
import { reviewNow, warmUp } from '../data/reviewer';
import { loadCards } from '../training/cards';
import { loadPlan } from '../training/plan';
import { loadPuzzles } from '../training/puzzles';
import { navigate } from './router';

/** Loads saved data, opens a game handed over by the extension, and checks Chess.com for new ones. */
export function boot(): void {
  const imported = readImportedGame();
  if (imported) {
    clearImportedGameHash();
    warmUp();
  }

  void Promise.all([loadPlan(), loadCards(), loadPuzzles()])
    .catch((error: unknown) => console.error('Saved training data could not be read.', error))
    .then(() => loadLibrary())
    .catch((error: unknown) => {
      console.error('Saved games could not be read.', error);
      library.set({ ready: true });
    })
    .then(async () => {
      if (imported) {
        try {
          const id = await importGame(imported.pgn, imported.source);
          navigate(`/game/${encodeURIComponent(id)}`, { replace: true });
          reviewNow(id);
        } catch (error) {
          library.set({ syncError: error instanceof Error ? error.message : 'The game from the extension could not be read.' });
        }
      }
      void syncGames();
    });

  // You finish a game in another tab and come back: it should already be here.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void syncGames();
  });
}
