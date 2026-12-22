import { useEffect, useRef } from 'react';

/** Page-wide keyboard shortcuts. Ignored while typing or with a modifier held. */
export function useKeys(keys: Record<string, () => void>): void {
  const latest = useRef(keys);
  useEffect(() => {
    latest.current = keys;
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select')) return;
      const action = latest.current[event.key];
      if (!action) return;
      // Enter and Space already press the focused button or link.
      if ((event.key === 'Enter' || event.key === ' ') && target?.closest('button, a, summary')) return;
      event.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
