import { useEffect, useRef, useState } from 'react';

/** Counts down in tenths. Mount a new one per puzzle to reset it. */
export function ShotClock({ seconds, running, onExpire }: { seconds: number; running: boolean; onExpire: () => void }) {
  const [left, setLeft] = useState(seconds);
  const expire = useRef(onExpire);
  useEffect(() => {
    expire.current = onExpire;
  });

  useEffect(() => {
    if (!running) return;
    let last = performance.now();
    let remaining = left;
    const timer = setInterval(() => {
      const now = performance.now();
      remaining = Math.max(0, remaining - (now - last) / 1000);
      last = now;
      setLeft(remaining);
      if (remaining === 0) {
        clearInterval(timer);
        expire.current();
      }
    }, 100);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `left` is only the starting point when it resumes
  }, [running]);

  return (
    <div className={`shot-clock numeric ${left <= 5 ? 'low' : ''}`} role="timer" aria-label={`${Math.ceil(left)} seconds left`}>
      {left > 5 ? Math.ceil(left) : left.toFixed(1)}
    </div>
  );
}
