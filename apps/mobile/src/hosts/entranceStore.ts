import { decodeRelayAddress, type RelayAddress } from "@octant/contracts";
import type { PairedHostEntrance } from "@octant/client-runtime";
import type { MobileHostRegistryStorage } from "./HostRegistry";

const STORE_KEY = "octant.mobile.relay-through-hub.v1";
const MAX_FALLBACKS = 4;

/**
 * Where each paired computer's public entrance is, as that computer told the
 * phone on the private network. The phone tries it by itself when the computer
 * is out of reach; the computer's own person decides whether it may come in.
 */
export interface EntranceStore {
  readonly read: (origin: string) => Promise<PairedHostEntrance | undefined>;
  readonly rememberAddress: (origin: string, address: RelayAddress | undefined) => Promise<void>;
  readonly forget: (origin: string) => Promise<void>;
}

export function createEntranceStore(storage: MobileHostRegistryStorage): EntranceStore {
  // A record that cannot be read names no entrance until the computer says it again.
  const readAll = async (): Promise<Record<string, PairedHostEntrance>> => {
    try {
      const parsed: unknown = JSON.parse((await storage.getItem(STORE_KEY)) ?? "{}");
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
      return Object.fromEntries(
        Object.entries(parsed).flatMap(([origin, value]) => {
          const entrance = readEntrance(value);
          return entrance === undefined ? [] : [[origin, entrance]];
        }),
      );
    } catch {
      return {};
    }
  };
  // One change at a time: each reads every entrance and writes them all back,
  // so two that overlapped could bring a forgotten computer's back.
  let last: Promise<unknown> = Promise.resolve();
  const change = (
    origin: string,
    next: (current: PairedHostEntrance | undefined) => PairedHostEntrance | undefined,
  ): Promise<void> => {
    const run = last.then(async () => {
      const { [origin]: current, ...rest } = await readAll();
      const updated = next(current);
      await storage.setItem(
        STORE_KEY,
        JSON.stringify(updated === undefined ? rest : { ...rest, [origin]: updated }),
      );
    });
    last = run.catch(() => undefined);
    return run;
  };
  return {
    read: async (origin) => (await readAll())[origin],
    rememberAddress: (origin, address) =>
      change(origin, (current) =>
        address === undefined
          ? undefined
          : entranceOf(address, [current?.address, ...(current?.fallbacks ?? [])]),
      ),
    forget: (origin) => change(origin, () => undefined),
  };
}

function entranceOf(
  address: RelayAddress,
  others: ReadonlyArray<RelayAddress | undefined>,
): PairedHostEntrance {
  const seen = new Set([address.relayUrl]);
  const fallbacks = others.flatMap((other) => {
    if (other === undefined || seen.has(other.relayUrl) || seen.size > MAX_FALLBACKS) return [];
    seen.add(other.relayUrl);
    return [other];
  });
  return { address, ...(fallbacks.length === 0 ? {} : { fallbacks }) };
}

function readEntrance(value: unknown): PairedHostEntrance | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { address, fallbacks } = value as Record<string, unknown>;
  const primary = readAddress(address);
  if (primary === undefined) return undefined;
  return entranceOf(primary, Array.isArray(fallbacks) ? fallbacks.map(readAddress) : []);
}

function readAddress(value: unknown): RelayAddress | undefined {
  try {
    return decodeRelayAddress(value);
  } catch {
    return undefined;
  }
}
