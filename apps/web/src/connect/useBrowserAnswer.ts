import type { ConnectHostSignIn } from "@octant/contracts/octant-connect";
import { useCallback, useEffect, useRef } from "react";

/**
 * Tells when a sign-in the browser had is over. The browser answers this
 * computer's host, so no command here says how it went: the sign-in is only
 * there no longer, and `over` looks at what it left. Answers what to call when
 * the person stops one here, which is no failure.
 */
export function useBrowserAnswer(
  signIn: ConnectHostSignIn | undefined,
  over: (signIn: ConnectHostSignIn) => void,
): () => void {
  const last = useRef<ConnectHostSignIn>(undefined);
  const stopped = useRef<ConnectHostSignIn["requestId"]>(undefined);
  useEffect(() => {
    const before = last.current;
    last.current = signIn;
    if (before?.returns !== true || signIn !== undefined) return;
    if (before.requestId !== stopped.current) over(before);
  });
  return useCallback(() => {
    stopped.current = last.current?.requestId;
  }, []);
}
