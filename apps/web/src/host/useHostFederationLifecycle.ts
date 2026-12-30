import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  createClientHostRegistry,
  type ClientHostRegistry,
  type ClientHostRegistryStorage,
} from "@octant/client-runtime/host-federation-registry";
import {
  createHostFederationTransports,
  type HostFederationTransports,
} from "@octant/client-runtime/host-federation-transports";
import {
  createHostFederationLifecycle,
  type HostFederationLifecycle,
} from "@octant/client-runtime/host-federation-lifecycle";
import {
  createHostReadModelCache,
  type HostReadModelCache,
} from "@octant/client-runtime/host-federation-merged-reads";
import {
  createDefaultDeviceKeyStore,
  type RemoteDeviceKeyStore,
} from "@octant/client-runtime/remote-pairing-client";
import type { OctantHostBridge } from "../shell/hostBridge";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { createBrowserHostRegistryStorage } from "./browserHostRegistryStorage";
import { createPairedComputerFetch } from "./pairedComputerFetch";

/** How often a desktop window asks its paired computers again how they are reached. */
const LEARN_REFRESH_MS = 5 * 60 * 1_000;
/** The least time between two rounds of asking paired computers where their relay is. */
const RELAY_LEARN_SPACING_MS = 30_000;

/**
 * Boot the shared Post-preview B6 lifecycle stack for Settings / shell chrome.
 * Safe when IndexedDB / localStorage are unavailable — falls back to empty
 * in-memory device keys and an empty durable registry.
 */
export interface HostFederationStack {
  readonly lifecycle: HostFederationLifecycle;
  readonly transports: HostFederationTransports;
  /** The paired hosts' records, with each one's device key id and listener trust. */
  readonly registry: ClientHostRegistry;
  /** The device keys the paired sessions sign with. */
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  /** Where the window keeps those records, and what goes with them. */
  readonly storage: ClientHostRegistryStorage;
  /** Each paired computer's last reading of its threads and asks, kept stale when it stops answering. */
  readonly cache: HostReadModelCache;
  /** Optional loopback hub administration bridge, injected by desktop windows or tests. */
  readonly hubAdministrationRequest?: OctantHostBridge["hubAdministrationRequest"];
}

export function useHostFederationLifecycle(
  hostBridge?: Pick<
    OctantHostBridge,
    | "forgetRemoteServerPages"
    | "forgetPairedComputer"
    | "requestPairedComputer"
    | "answerPairedComputerRelaySigning"
  >,
  pairedOnly = false,
): HostFederationStack | undefined {
  const [stack, setStack] = useState<HostFederationStack | undefined>();
  // Read when a host is cleared, not when the stack is built, so a bridge that
  // arrives later is still used.
  const forgetPages = useRef(hostBridge?.forgetRemoteServerPages);
  forgetPages.current = hostBridge?.forgetRemoteServerPages;
  const forgetComputer = useRef(hostBridge?.forgetPairedComputer);
  forgetComputer.current = hostBridge?.forgetPairedComputer;
  const requestComputer = useRef(hostBridge?.requestPairedComputer);
  requestComputer.current = hostBridge?.requestPairedComputer;

  const built = useMemo(() => {
    if (typeof window === "undefined") return undefined;
    try {
      const deviceKeyStore = createDefaultDeviceKeyStore();
      const storage = createBrowserHostRegistryStorage();
      const saved = createClientHostRegistry(storage);
      // A computer only a group introduced is never listed or resumed, also
      // before it is forgotten below. Other windows' registrations stay.
      const registry: ClientHostRegistry = {
        ...saved,
        list: async () =>
          (await saved.list()).filter(
            (host) => host.through !== "hub" && (!pairedOnly || host.kind === "remote"),
          ),
      };
      const transports = createHostFederationTransports({
        registry,
        deviceKeyStore,
        // In the desktop app this window's page policy reaches loopback only, so
        // a paired computer is reached through the main process; anywhere else
        // the page's own fetch is the transport.
        fetch: (input, init) => {
          const request = requestComputer.current;
          return request === undefined
            ? globalThis.fetch(input, init)
            : createPairedComputerFetch({ requestPairedComputer: request })(input, init);
        },
      });
      const cache = createHostReadModelCache();
      const lifecycle = createHostFederationLifecycle({
        registry,
        transports,
        deviceKeyStore,
        cache,
        onHostCleared: async (hostId, origin) => {
          const outcome = await forgetPages.current?.(hostId);
          // The desktop's pin goes with the host, so a computer removed from
          // here cannot be reached again until it is paired again.
          const pin = origin === undefined ? undefined : await forgetComputer.current?.(origin);
          if (outcome?.status === "incomplete") {
            throw new Error(
              outcome.message ??
                "Removed, but Octant couldn't clear everything its pages stored on this computer.",
            );
          }
          if (pin?.status === "forgotten" && pin.warning !== undefined) {
            throw new Error(pin.warning);
          }
        },
      });
      return {
        lifecycle,
        saved,
        transports,
        registry,
        deviceKeyStore,
        storage,
        cache,
      };
    } catch {
      return undefined;
    }
  }, [pairedOnly]);

  useEffect(() => {
    if (built === undefined) return;
    let cancelled = false;
    const { saved, ...stackOnly } = built;
    // Groups of computers are gone: what only one introduced leaves with it.
    const forgetGroup = async (): Promise<void> => {
      // The window's own group key can be left without any of its computers.
      if (
        !(await saved.list()).some((host) => host.through === "hub") &&
        (await built.storage.getItem("octant.client.hub-window-identity.v1")) === null
      )
        return;
      const { forgetGroupComputers } =
        await import("@octant/client-runtime/group-introduced-computers");
      await forgetGroupComputers({
        registry: saved,
        storage: built.storage,
        deviceKeyStore: built.deviceKeyStore,
        removeHost: built.lifecycle.removeLocal,
      });
    };
    // In the desktop app each paired computer tells main where its relay is,
    // answering only at home, and which private addresses it serves; main
    // keeps both from those answers, so the window keeps nothing. A browser
    // never relays, keeps one origin, and never asks.
    let learnedAt = 0;
    const learnRelays = async (): Promise<void> => {
      if (requestComputer.current === undefined) return;
      // A computer that connects later is asked too, at most twice a minute.
      if (Date.now() - learnedAt < RELAY_LEARN_SPACING_MS) return;
      learnedAt = Date.now();
      // Loaded only in the desktop app, which alone relays: the main chunk has
      // no room for the relay client (scripts/initial-renderer-budget.json).
      const { learnPairedComputerAnswers } = await import("./learnPairedComputerAnswers");
      if (cancelled) return;
      await learnPairedComputerAnswers(built.transports).catch(() => undefined);
    };
    void built.lifecycle.sync().then(() => {
      if (cancelled) return;
      setStack(stackOnly);
      void forgetGroup().catch(() => undefined);
      void learnRelays();
    });
    const stopRefresh = scheduleVisibleInterval(() => void learnRelays(), LEARN_REFRESH_MS);
    const stopLearning = built.transports.subscribe(() => void learnRelays());
    return () => {
      cancelled = true;
      stopRefresh();
      stopLearning();
    };
  }, [built]);

  // The window answers main's request to sign a relay admission, and to name
  // the pairing Octant Connect should look for, and only those: the signer
  // refuses any text but the exact admission for the computer its key is
  // paired with.
  const answerRelaySigning = hostBridge?.answerPairedComputerRelaySigning;
  useEffect(() => {
    if (built === undefined || answerRelaySigning === undefined) return;
    let stop: (() => void) | undefined;
    let ended = false;
    void import("@octant/client-runtime/paired-host-relay").then(
      ({ createPairingIdentifier, createRelayAdmissionSigner }) => {
        if (ended) return;
        stop = answerRelaySigning(
          createRelayAdmissionSigner(built.deviceKeyStore),
          createPairingIdentifier(built.deviceKeyStore),
        );
      },
    );
    return () => {
      ended = true;
      stop?.();
    };
  }, [built, answerRelaySigning]);

  return stack;
}

/**
 * The window's federation stack, for the Settings section that pairs a
 * computer into it. Undefined until the stack has read the registry once.
 */
export const HostFederationStackContext = createContext<HostFederationStack | undefined>(undefined);

export function useHostFederationStack(): HostFederationStack | undefined {
  return useContext(HostFederationStackContext);
}
