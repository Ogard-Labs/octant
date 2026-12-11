import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ExtensionSnapshot } from "@octant/contracts/extension-rpc";
import { createContext, useContext, useEffect, useState } from "react";
import { documentIsVisible } from "../polling/documentVisibility";
import {
  FIRST_PARTY_PLUGINS_EFFECTIVE,
  firstPartyPluginsEffectiveFromSnapshot,
  type FirstPartyPluginComponentId,
} from "./firstPartyPluginCatalog";

type EffectiveMap = ReadonlyMap<FirstPartyPluginComponentId, boolean>;

/**
 * Which first-party plugins are on for this window. The shell provides the
 * host's answer; anything rendered outside it sees every plugin on.
 */
export const FirstPartyPluginsEffectiveContext = createContext<EffectiveMap>(
  FIRST_PARTY_PLUGINS_EFFECTIVE,
);

export function useFirstPartyPluginsEffective(): EffectiveMap {
  return useContext(FirstPartyPluginsEffectiveContext);
}

/**
 * Reads which first-party plugins are on from the host's extension snapshot.
 * It reads once, again whenever the host reports an extension change
 * (`changeRevision`), and when the window becomes visible; it never polls.
 * Until the first answer, and after a failed read, it keeps what it last
 * knew, starting with every plugin on, so a surface is not hidden only
 * because the snapshot is on its way. A read that changes nothing keeps the
 * same map, so consumers do not re-render.
 */
export function useHostFirstPartyPluginsEffective(
  client: ExtensionClient,
  changeRevision: number,
): EffectiveMap {
  return useHostExtensionSnapshotReading(
    client,
    changeRevision,
    FIRST_PARTY_PLUGINS_EFFECTIVE,
    firstPartyPluginsEffectiveFromSnapshot,
    settleEffective,
  );
}

interface InFlightExtensionSnapshot {
  readonly revision: number | undefined;
  readonly promise: Promise<ExtensionSnapshot>;
}

const inFlightExtensionSnapshots = new WeakMap<ExtensionClient, InFlightExtensionSnapshot>();

/**
 * Coalesces simultaneous `client.snapshot()` reads from sibling shell hooks
 * (first-party plugins, contributed themes, grounds/widgets, command skills)
 * within the same change revision without returning a pre-change read after
 * `changeRevision` advances.
 */
export function readSharedExtensionSnapshot(
  client: ExtensionClient,
  revision?: number,
): Promise<ExtensionSnapshot> {
  const existing = inFlightExtensionSnapshots.get(client);
  if (existing !== undefined && (revision === undefined || existing.revision === revision)) {
    return existing.promise;
  }
  const entry: InFlightExtensionSnapshot = {
    revision,
    promise: client.snapshot().finally(() => {
      if (inFlightExtensionSnapshots.get(client) === entry) {
        inFlightExtensionSnapshots.delete(client);
      }
    }),
  };
  inFlightExtensionSnapshots.set(client, entry);
  return entry.promise;
}

/**
 * One reading of the host's extension snapshot, kept current the same way for
 * every surface that derives something from it: read once, again on each
 * reported extension change and when the window becomes visible, never
 * polled. A failed read keeps the last answer, and `settle` keeps whatever a
 * read did not change, so consumers do not re-render. `read` and `settle`
 * must be stable across renders.
 */
export function useHostExtensionSnapshotReading<T>(
  client: ExtensionClient,
  changeRevision: number,
  initial: T,
  read: (snapshot: ExtensionSnapshot) => T,
  settle: (current: T, next: T) => T,
): T {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!documentIsVisible()) return;
      try {
        const next = read(await readSharedExtensionSnapshot(client, changeRevision));
        if (active) setValue((current) => settle(current, next));
      } catch {
        // Keep the last answer: an unreachable extension service is not a
        // switch turned off.
      }
    };
    void load();
    if (typeof document === "undefined") {
      return () => {
        active = false;
      };
    }
    const loadWhenVisible = () => void load();
    document.addEventListener("visibilitychange", loadWhenVisible);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", loadWhenVisible);
    };
  }, [client, changeRevision, read, settle]);
  return value;
}

/** Settles a reading that is replaced whole: what it held, while `same` finds nothing changed. */
export function keepWhileSame<T>(
  same: (current: T, next: T) => boolean,
): (current: T, next: T) => T {
  return (current, next) => (same(current, next) ? current : next);
}

const settleEffective = keepWhileSame((current: EffectiveMap, next: EffectiveMap) => {
  if (current.size !== next.size) return false;
  for (const [id, on] of next) if (current.get(id) !== on) return false;
  return true;
});
