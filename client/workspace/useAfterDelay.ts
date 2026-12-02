import { useEffect, useState } from "react";

// How long a wait must last before it is worth announcing as "Loading…".
export const loadingIndicatorDelay = 600;

// True once `active` has stayed true for `delay` ms, so quick loads never flash a message.
export function useAfterDelay(active: boolean, delay = loadingIndicatorDelay) {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    setElapsed(false);
    if (!active) return;
    const timer = setTimeout(() => setElapsed(true), delay);
    return () => clearTimeout(timer);
  }, [active, delay]);
  return active && elapsed;
}
