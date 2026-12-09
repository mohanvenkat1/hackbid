import { useEffect, useState } from 'react';

/**
 * Computes remaining seconds from server-synced endsAt + serverNow offset.
 */
export function useServerCountdown({ endsAt, isPaused, remainingMsOnPause, serverOffsetMs }) {
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    const compute = () => {
      if (isPaused) {
        setSecondsLeft(Math.max(0, Math.ceil((remainingMsOnPause || 0) / 1000)));
        return;
      }
      if (!endsAt) {
        setSecondsLeft(0);
        return;
      }
      const targetMs = new Date(endsAt).getTime();
      const estimatedServerNow = Date.now() + (serverOffsetMs || 0);
      const diffMs = Math.max(0, targetMs - estimatedServerNow);
      setSecondsLeft(Math.ceil(diffMs / 1000));
    };

    compute();
    if (isPaused || !endsAt) return undefined;

    const id = setInterval(compute, 200);
    return () => clearInterval(id);
  }, [endsAt, isPaused, remainingMsOnPause, serverOffsetMs]);

  return secondsLeft;
}
