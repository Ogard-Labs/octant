import type { ProviderNativeSessionsBound } from "@octant/provider-sdk";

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
