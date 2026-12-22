import { useSyncExternalStore } from 'react';

let now = Date.now();
const listeners = new Set<() => void>();

const refresh = () => {
  now = Date.now();
  listeners.forEach((listener) => listener());
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Nobody was keeping time while no page used this.
  if (Date.now() - now > 1000) refresh();
  const timer = setInterval(refresh, 60_000);
  document.addEventListener('visibilitychange', refresh);
  return () => {
    listeners.delete(listener);
    clearInterval(timer);
    document.removeEventListener('visibilitychange', refresh);
  };
}

/** The current time, refreshed every minute and when the tab comes back, so "today" rolls over. */
export const useNow = () => useSyncExternalStore(subscribe, () => now);
