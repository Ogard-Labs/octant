import { isCanonicalLaunchSessionToken } from "@octant/contracts/launch-session";
import { decodeWindowId, type WindowId } from "@octant/contracts/shell";
import { useCallback, useEffect, useRef, useState } from "react";

export type LaunchSessionStatus = "idle" | "loading" | "ready" | "failed";

export interface LaunchSessionResult {
  readonly status: LaunchSessionStatus;
  readonly capability?: string;
  readonly windowId?: WindowId;
  readonly failureMessage?: string;
  /**
   * The page holds no session the host will honour, so only a fresh launch
   * from the desktop application or `octant web` can open one.
   */
  readonly launchRequired?: true;
  readonly authentication?: "launch-token" | "local-session";
  readonly renew?: () => Promise<void>;
}

export interface UseLaunchSessionOptions {
  readonly serverUrl?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly href?: string;
  /** Removes the launch token from the address bar; called as soon as it is read. */
  readonly onLaunchTokenRead?: () => void;
  readonly storage?: LaunchSessionStorage;
  /** Stable for one browser tab; copied session storage must not merge two tabs. */
  readonly clientContextId?: string;
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const STORAGE_KEY_PREFIX = "octant:launch-session:";
const LAUNCH_REQUEST_TIMEOUT_MS = 15_000;
const WINDOW_NAME_PREFIX = "octant-client-context:";
const launchExchanges = new Map<
  string,
  Promise<{ readonly status: number; readonly body: unknown }>
>();

export interface LaunchSessionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): LaunchSessionStorage | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}

function readStoredAuthority(
  storage: LaunchSessionStorage | undefined,
  serverUrl: string,
  clientContextId: string,
):
  | {
      capability: string;
      windowId: WindowId;
      authentication: "launch-token" | "local-session";
    }
  | undefined {
  if (storage === undefined) return undefined;
  try {
    const raw = storage.getItem(STORAGE_KEY_PREFIX + serverUrl);
    if (raw === null) return undefined;
    const parsed = JSON.parse(raw) as {
      capability?: string;
      windowId?: string;
      authentication?: string;
      clientContextId?: string;
    };
    const capability = parsed.capability;
    if (capability === undefined || !isCanonicalLaunchSessionToken(capability)) return undefined;
    if (typeof parsed.windowId !== "string") return undefined;
    if (parsed.clientContextId !== clientContextId) return undefined;
    try {
      return {
        capability,
        windowId: decodeWindowId(parsed.windowId),
        authentication:
          parsed.authentication === "local-session" ? "local-session" : "launch-token",
      };
    } catch {
      return undefined;
    }
  } catch {
    return undefined;
  }
}

function writeStoredAuthority(
  storage: LaunchSessionStorage | undefined,
  serverUrl: string,
  capability: string,
  windowId: WindowId,
  authentication: "launch-token" | "local-session",
  clientContextId: string,
): void {
  if (storage === undefined) return;
  try {
    storage.setItem(
      STORAGE_KEY_PREFIX + serverUrl,
      JSON.stringify({ capability, windowId, authentication, clientContextId }),
    );
  } catch {
    // best-effort persistence
  }
}

function clearStoredAuthority(storage: LaunchSessionStorage | undefined, serverUrl: string): void {
  try {
    storage?.removeItem(STORAGE_KEY_PREFIX + serverUrl);
  } catch {
    // best-effort cleanup
  }
}

const LAUNCH_REQUIRED: LaunchSessionResult = {
  status: "failed",
  launchRequired: true,
  failureMessage: "Open Octant from the desktop app or run `octant web`.",
};

function defaultClientContextId(): string {
  const current = window.name;
  if (current.startsWith(WINDOW_NAME_PREFIX)) {
    const value = current.slice(WINDOW_NAME_PREFIX.length);
    if (/^[0-9a-f-]{36}$/i.test(value)) return value;
  }
  const created = globalThis.crypto.randomUUID();
  window.name = `${WINDOW_NAME_PREFIX}${created}`;
  return created;
}

export function readLaunchTokenFromHref(href: string): string | undefined {
  const hashIndex = href.indexOf("#");
  if (hashIndex === -1) return undefined;
  const params = new URLSearchParams(href.slice(hashIndex + 1));
  const token = params.get("launchToken");
  if (token === null || !TOKEN_PATTERN.test(token)) return undefined;
  return token;
}

function exchangeLaunchToken(
  fetch: typeof globalThis.fetch,
  serverUrl: string,
  launchToken: string,
): Promise<{ readonly status: number; readonly body: unknown }> {
  const endpoint = new URL("/api/shell/launch-session", serverUrl);
  const key = `${endpoint.toString()}#${launchToken}`;
  return sharedExchange(key, fetch, endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ launchToken }),
  });
}

/**
 * Refreshes a window capability this tab already holds. The host never mints
 * one here: a page that holds none must be launched again.
 */
function refreshLocalSession(
  fetch: typeof globalThis.fetch,
  serverUrl: string,
  held: {
    readonly capability: string;
    readonly windowId: WindowId;
  },
): Promise<{ readonly status: number; readonly body: unknown }> {
  const endpoint = new URL("/api/shell/local-session", serverUrl);
  return sharedExchange(`${endpoint.toString()}#local:${held.capability}`, fetch, endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ windowId: String(held.windowId), capability: held.capability }),
  });
}

function decodeLocalSessionAuthority(
  value: unknown,
): { readonly windowId: WindowId; readonly capability: string } | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (!("capability" in value) || !isCanonicalLaunchSessionToken(value.capability)) {
    return undefined;
  }
  if (!("authentication" in value) || value.authentication !== "local-session") {
    return undefined;
  }
  if (!("windowId" in value) || typeof value.windowId !== "string") return undefined;
  try {
    return { windowId: decodeWindowId(value.windowId), capability: value.capability };
  } catch {
    return undefined;
  }
}

function sharedExchange(
  key: string,
  fetch: typeof globalThis.fetch,
  endpoint: URL,
  init: RequestInit,
): Promise<{ readonly status: number; readonly body: unknown }> {
  const existing = launchExchanges.get(key);
  if (existing !== undefined) return existing;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("Launch session request timed out."));
    }, LAUNCH_REQUEST_TIMEOUT_MS);
  });
  const request = fetch(endpoint, {
    ...init,
    signal: controller.signal,
    // A 302 from the judged URL onto another host would complete this
    // handshake against an address the launch parser never accepted.
    redirect: "error",
  }).then(async (response) => ({
    status: response.status,
    body: response.status === 200 ? await response.json() : undefined,
  }));
  const exchange = Promise.race([request, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
  launchExchanges.set(key, exchange);
  void exchange
    .finally(() => {
      queueMicrotask(() => {
        if (launchExchanges.get(key) === exchange) launchExchanges.delete(key);
      });
    })
    .catch(() => undefined);
  return exchange;
}

export function useLaunchSession(options: UseLaunchSessionOptions): LaunchSessionResult {
  const [result, setResult] = useState<LaunchSessionResult>({ status: "idle" });
  const [defaultContextId] = useState(defaultClientContextId);
  const clientContextId = options.clientContextId ?? defaultContextId;
  // Read once per link: the fragment is stripped right after, and a StrictMode
  // effect replay must still find the token it shares one exchange for.
  const [link, setLink] = useState(() => ({
    launchToken: readLaunchTokenFromHref(options.href ?? window.location.href),
  }));
  const renewalRef = useRef<Promise<void> | undefined>(undefined);

  const refresh = useCallback(
    async (
      fetch: typeof globalThis.fetch,
      serverUrl: string,
      storage: LaunchSessionStorage | undefined,
    ): Promise<LaunchSessionResult> => {
      const held = readStoredAuthority(storage, serverUrl, clientContextId);
      if (held === undefined) return LAUNCH_REQUIRED;
      const response = await refreshLocalSession(fetch, serverUrl, held);
      if (response.status === 401) {
        clearStoredAuthority(storage, serverUrl);
        return LAUNCH_REQUIRED;
      }
      if (response.status !== 200) {
        return { status: "failed", failureMessage: "Access to this computer is unavailable." };
      }
      const authority = decodeLocalSessionAuthority(response.body);
      if (authority === undefined) {
        return { status: "failed", failureMessage: "Response from this computer is invalid." };
      }
      writeStoredAuthority(
        storage,
        serverUrl,
        authority.capability,
        authority.windowId,
        held.authentication,
        clientContextId,
      );
      return {
        status: "ready",
        capability: authority.capability,
        windowId: authority.windowId,
        authentication: held.authentication,
      };
    },
    [clientContextId],
  );

  const renew = useCallback((): Promise<void> => {
    const existing = renewalRef.current;
    if (existing !== undefined) return existing;
    const serverUrl = options.serverUrl;
    if (serverUrl === undefined)
      return Promise.reject(new Error("This computer's Octant URL is unavailable."));
    const storage = options.storage ?? defaultStorage();
    const fetch = options.fetch ?? globalThis.fetch;
    const renewal = (async () => {
      const next = await refresh(fetch, serverUrl, storage);
      if (next.status !== "ready") {
        // Leaving the shell mounted would keep issuing requests the host now
        // refuses; the guidance page is the only useful state left.
        if (next.launchRequired === true) setResult(next);
        throw new Error(next.failureMessage ?? "Access to this computer is unavailable.");
      }
      setResult(next);
    })();
    renewalRef.current = renewal;
    void renewal
      .finally(() => {
        if (renewalRef.current === renewal) renewalRef.current = undefined;
      })
      .catch(() => undefined);
    return renewal;
  }, [options.fetch, options.serverUrl, options.storage, refresh]);

  // A link pasted into this tab changes only the fragment, so the page is not
  // loaded again: take its token here. A tab that already has its session keeps
  // it, and the token still leaves the address bar.
  const ready = result.status === "ready";
  const onLaunchTokenRead = useRef(options.onLaunchTokenRead);
  onLaunchTokenRead.current = options.onLaunchTokenRead;
  useEffect(() => {
    if (options.serverUrl === undefined) return;
    const takeLink = () => {
      const launchToken = readLaunchTokenFromHref(window.location.href);
      if (launchToken === undefined) return;
      if (ready) onLaunchTokenRead.current?.();
      else setLink({ launchToken });
    };
    window.addEventListener("hashchange", takeLink);
    return () => window.removeEventListener("hashchange", takeLink);
  }, [options.serverUrl, ready]);

  useEffect(() => {
    const { launchToken } = link;
    const serverUrl = options.serverUrl;
    const storage = options.storage ?? defaultStorage();
    if (serverUrl === undefined) {
      setResult({ status: "idle" });
      return;
    }
    const fetch = options.fetch ?? globalThis.fetch;
    let cancelled = false;
    if (launchToken === undefined) {
      setResult({ status: "loading" });
      void (async () => {
        try {
          const next = await refresh(fetch, serverUrl, storage);
          if (!cancelled) setResult(next);
        } catch {
          if (!cancelled) {
            setResult({
              status: "failed",
              failureMessage: "Octant could not establish access to this computer.",
            });
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    // The token is single-use and grants a session, so it leaves the address
    // bar (and with it history and anything copied from it) before the
    // exchange is even attempted.
    options.onLaunchTokenRead?.();
    setResult({ status: "loading" });
    void (async () => {
      try {
        const response = await exchangeLaunchToken(fetch, serverUrl, launchToken);
        if (cancelled) return;
        if (response.status !== 200) {
          setResult({
            status: "failed",
            failureMessage: "Octant launch session is invalid or expired.",
          });
          return;
        }
        const body = response.body as { windowId: string; capability: string };
        if (!isCanonicalLaunchSessionToken(body.capability)) {
          setResult({ status: "failed", failureMessage: "Octant launch session is invalid." });
          return;
        }
        let windowId: WindowId;
        try {
          windowId = decodeWindowId(body.windowId);
        } catch {
          setResult({ status: "failed", failureMessage: "Octant launch session is invalid." });
          return;
        }
        writeStoredAuthority(
          storage,
          serverUrl,
          body.capability,
          windowId,
          "launch-token",
          clientContextId,
        );
        setResult({
          status: "ready",
          capability: body.capability,
          windowId,
          authentication: "launch-token",
        });
      } catch {
        if (!cancelled) {
          setResult({
            status: "failed",
            failureMessage: "Octant could not reach its launch session service.",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [clientContextId, link, options.serverUrl, options.storage, refresh]);

  return result.status === "ready" ? { ...result, renew } : result;
}
