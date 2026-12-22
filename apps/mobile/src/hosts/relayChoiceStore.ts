import { decodeRelayAddress, type RelayAddress } from "@octant/contracts";
import { withPairedHostAwayRoute, type PairedHostRelayChoice } from "@octant/client-runtime";
import type { PairedHostAwayRoute } from "@octant/contracts/desktop-bridge";
import type { MobileHostRegistryStorage } from "./HostRegistry";

const STORE_KEY = "octant.mobile.relay-through-hub.v1";
const MAX_FALLBACK_RELAYS = 4;

function decodeFallbackList(
  value: unknown,
  primaryUrl: string | undefined,
): ReadonlyArray<RelayAddress> {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>(primaryUrl === undefined ? [] : [primaryUrl]);
  const list: RelayAddress[] = [];
  for (const item of value) {
    try {
      const decoded = decodeRelayAddress(item);
      if (seen.has(decoded.relayUrl)) continue;
      seen.add(decoded.relayUrl);
      list.push(decoded);
      if (list.length >= MAX_FALLBACK_RELAYS) break;
    } catch {
      // Ignore malformed standby entries.
    }
  }
  return list;
}

/**
 * This phone's own choice, per paired computer, of how to reach it when away:
 * its public entrance, whose address that computer told the phone on the
 * private network, or Octant Connect. Neither until the person picks one; the
 * computer's own person still decides whether this phone may come through.
 */
export interface RelayChoiceStore {
  readonly read: (origin: string) => Promise<PairedHostRelayChoice | undefined>;
  readonly setAwayRoute: (origin: string, route: PairedHostAwayRoute) => Promise<void>;
  readonly rememberAddress: (origin: string, address: RelayAddress | undefined) => Promise<void>;
  readonly forget: (origin: string) => Promise<void>;
  /** Hears of every kept change, so a shown choice follows an address learned later. */
  readonly subscribe: (listener: () => void) => () => void;
}

export function createRelayChoiceStore(storage: MobileHostRegistryStorage): RelayChoiceStore {
  // A record that cannot be read reads as no choice: the phone does not relay.
  const readAll = async (): Promise<Record<string, PairedHostRelayChoice>> => {
    try {
      const parsed: unknown = JSON.parse((await storage.getItem(STORE_KEY)) ?? "{}");
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
      const choices: Record<string, PairedHostRelayChoice> = {};
      for (const [origin, value] of Object.entries(parsed)) {
        if (typeof value !== "object" || value === null) continue;
        const { enabled, via, address, fallbacks } = value as Record<string, unknown>;
        if (typeof enabled !== "boolean") continue;
        let decoded: RelayAddress | undefined;
        try {
          decoded = address === undefined ? undefined : decodeRelayAddress(address);
        } catch {
          decoded = undefined;
        }
        const decodedFallbacks = decodeFallbackList(fallbacks, decoded?.relayUrl);
        choices[origin] = {
          enabled,
          ...(via === "connect" ? { via } : {}),
          ...(decoded === undefined ? {} : { address: decoded }),
          ...(decodedFallbacks.length === 0 ? {} : { fallbacks: decodedFallbacks }),
        };
      }
      return choices;
    } catch {
      return {};
    }
  };
  const write = async (
    origin: string,
    next: (current: PairedHostRelayChoice | undefined) => PairedHostRelayChoice | undefined,
  ): Promise<void> => {
    const all = await readAll();
    const updated = next(all[origin]);
    const { [origin]: _previous, ...rest } = all;
    await storage.setItem(
      STORE_KEY,
      JSON.stringify(updated === undefined ? rest : { ...rest, [origin]: updated }),
    );
  };
  // One change at a time: each reads every choice and writes them all back, so
  // two that overlapped could bring a forgotten computer's choice back.
  let last: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const change = (...args: Parameters<typeof write>): Promise<void> => {
    const run = last
      .then(() => write(...args))
      .then(() => {
        for (const listener of listeners) listener();
      });
    last = run.catch(() => undefined);
    return run;
  };
  return {
    read: async (origin) => (await readAll())[origin],
    setAwayRoute: (origin, route) =>
      change(origin, (current) => withPairedHostAwayRoute(current, route)),
    rememberAddress: (origin, address) =>
      change(origin, (current) => {
        const chosen = {
          enabled: current?.enabled === true,
          ...(current?.via === undefined ? {} : { via: current.via }),
        };
        if (address === undefined) return chosen;
        const priorFallbacks = current?.fallbacks ?? [];
        const previousPrimary =
          current?.address !== undefined && current.address.relayUrl !== address.relayUrl
            ? [current.address]
            : [];
        const nextFallbacks = decodeFallbackList(
          [...previousPrimary, ...priorFallbacks],
          address.relayUrl,
        );
        return {
          ...chosen,
          address,
          ...(nextFallbacks.length === 0 ? {} : { fallbacks: nextFallbacks }),
        };
      }),
    forget: (origin) => change(origin, () => undefined),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
