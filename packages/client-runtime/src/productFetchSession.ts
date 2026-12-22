import type { RemoteSessionBridge } from "./remoteSessionBridge";

// A browser can keep a client while its bridge replaces a session. Give
// readers an identity to compare without retaining the session's credentials.
const bridges = new WeakMap<typeof globalThis.fetch, RemoteSessionBridge>();
const sessions = new WeakMap<object, object>();

export function registerProductFetch(fetch: typeof globalThis.fetch, bridge: RemoteSessionBridge) {
  bridges.set(fetch, bridge);
}

/** Renew before a reader selects a baseline or a command checks its reviewed session. */
export function renewProductSessionIfSpent(fetch: typeof globalThis.fetch | undefined) {
  return fetch && bridges.get(fetch)?.connection()?.renewIfSpent();
}

export function productFetchSession(
  fetch: typeof globalThis.fetch | undefined,
): object | undefined {
  const session = fetch && bridges.get(fetch)?.connection()?.session();
  if (session === undefined) return undefined;
  let identity = sessions.get(session);
  if (identity === undefined) {
    identity = {};
    sessions.set(session, identity);
  }
  return identity;
}
