import { useLayoutEffect, useMemo, useReducer } from "react";
import type { RecentThreadView } from "./recentThreadViews";
import type { ThreadHookInput } from "./threadTypes";

/**
 * Read once on entry, before the first paint. Keep only the last committed
 * live view on exit. A poll or draft edit does not scan, reorder or replace
 * the pages the reader left.
 */
export function useRecentThread(
  { target, recent }: ThreadHookInput,
  live: RecentThreadView | undefined,
) {
  const views = recent?.views;
  const hostId = target?.hostId;
  const mode = target?.mode;
  const threadId = target?.threadId;
  const fingerprint = recent?.pairing.hostKeyFingerprint;
  const keyId = recent?.pairing.keyId;
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const visit = useMemo(() => {
    if (
      !views ||
      !hostId ||
      !threadId ||
      !mode ||
      !fingerprint ||
      !keyId ||
      recent?.pairing.hostId !== hostId
    )
      return undefined;
    const pairing = { hostId, hostKeyFingerprint: fingerprint, keyId };
    return {
      invalidated: false,
      read: () => views.read(pairing, { mode, threadId }),
      watch: (invalidate: () => void) => views.watch(hostId, mode, threadId, invalidate),
      latest: undefined as RecentThreadView | undefined,
      leave: (view: RecentThreadView) => views.keep(pairing, threadId, view),
    };
  }, [fingerprint, hostId, keyId, mode, threadId, views]);

  useLayoutEffect(() => {
    if (visit && !visit.invalidated && live) visit.latest = live;
  }, [live, visit]);
  useLayoutEffect(() => {
    if (!visit) return;
    const unsubscribe = visit.watch(() => {
      if (visit.invalidated) return;
      visit.invalidated = true;
      visit.latest = undefined;
      redraw();
    });
    return () => {
      unsubscribe();
      if (visit.latest) visit.leave(visit.latest);
    };
  }, [visit]);

  // A reconnect is another reuse. Recheck privacy, expiry and content before
  // displaying anything that was hidden by the offline page.
  const check = !live && !recent?.unreachable && visit && !visit.invalidated && !visit.latest;
  return useMemo(() => (check ? visit?.read() : undefined), [check, visit]);
}
