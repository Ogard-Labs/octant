import type {
  ProviderNativeSession,
  ProviderNativeSessionsBound,
  ProviderNativeSessionsPage,
} from "@octant/provider-sdk";

/** How many sessions one page offers. */
export const MAX_OFFERED_NATIVE_SESSIONS = 50;

/** Every driver's offer order: newest first, by id within the same millisecond. */
export function compareNativeSessionsNewestFirst(
  left: ProviderNativeSessionsBound,
  right: ProviderNativeSessionsBound,
): number {
  return (
    right.lastModified - left.lastModified ||
    (left.nativeSessionId < right.nativeSessionId
      ? -1
      : left.nativeSessionId > right.nativeSessionId
        ? 1
        : 0)
  );
}

/** Whether a session belongs after the page that ended at `before`. */
export function isNativeSessionAfterBound(
  session: ProviderNativeSessionsBound,
  before: ProviderNativeSessionsBound | undefined,
): boolean {
  return before === undefined || compareNativeSessionsNewestFirst(session, before) > 0;
}

/**
 * The page after `before` from every session a driver read: `more` when
 * sessions remain past the page or the driver stopped reading early.
 */
export function nativeSessionsPage(
  sessions: ReadonlyArray<ProviderNativeSession>,
  before: ProviderNativeSessionsBound | undefined,
  stoppedEarly = false,
): ProviderNativeSessionsPage {
  const after = sessions
    .filter((session) => isNativeSessionAfterBound(session, before))
    .sort(compareNativeSessionsNewestFirst);
  return {
    sessions: after.slice(0, MAX_OFFERED_NATIVE_SESSIONS),
    more: stoppedEarly || after.length > MAX_OFFERED_NATIVE_SESSIONS,
  };
}
