import { mobileRemoteFetch } from "../runtime/mobileRemoteFetch";
import { createMobileListenerFetch, type MobileReachMemory } from "../runtime/mobileListenerFetch";
import {
  mobilePinnedListenerTransport,
  mobileRelayedListenerTransport,
} from "../runtime/mobilePinnedListenerTransport";
import { createPhoneComputers, followConnectOnPhone } from "../connect/phoneComputers";
import { phoneConnect } from "../connect/phoneConnect";
import { createEntranceStore, type EntranceStore } from "../hosts/entranceStore";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import {
  createExpoSecureDeviceKeyStore,
  createInMemoryExpoSecureStringStorage,
  createPairingIdentifier,
  createRelayAdmissionSigner,
  createRemoteSessionBridge,
  KeptComputerConnections,
  type ListenerConnection,
  type MobileRemoteTransport,
  type RemoteSessionBridge,
  type RemoteSessionBridgeState,
} from "@octant/client-runtime";
import type { ConnectComputers } from "@octant/client-runtime/connect-computers";
import type { ConnectDevice } from "@octant/client-runtime/connect-device";
import { MOBILE_PRODUCT_NAME } from "../copy";
import { mobileBuildVersion } from "./mobileBuildVersion";
import { createStableTransports } from "./stableTransports";
import {
  createExpoSecureStringStorage,
  removeLegacyWebDeviceKeyCatalog,
} from "../hosts/expoSecureStorage";
import {
  createInMemoryMobileHostRegistryStorage,
  createMobileHostRegistry,
  type MobileHostRegistry,
  type MobileHostRegistration,
} from "../hosts/HostRegistry";
import { createGuestHubStore, reopenGuestHub, type GuestHubStore } from "../hosts/hubGuestFlow";
import {
  createFullAccessWarningStore,
  type FullAccessWarningStore,
} from "../hosts/fullAccessWarningStore";
import type { MobileMockScenario } from "../dev/mobileMockScenario";
import {
  createMobileHostSessionHub,
  type MobileHostHealth,
  type MobileHostSessionHub,
  type MobilePairingRefusals,
} from "./MobileHostSessionHub";
import {
  createMobileHostRemover,
  disconnectLiveMobileSession,
  refreshLiveMobileSession,
} from "./mobileSessionLifecycle";
import { createRelayAddressLookup } from "./relayAddressLookup";
import { forgetPhoneNotificationsForHost } from "../notifications/enablePhoneNotifications";
import { mobileLiveStatusPreferences } from "../notifications/liveStatusPreferences";
import { mobileNotificationPort } from "../notifications/mobileNotificationPort";
import { mobilePushRegistrationBook } from "../notifications/mobilePushRegistrationBook";
import { mobileShareStagingFs } from "../share/mobileShareStaging";
import { clearAllStagedShares } from "../share/shareStagingStore";
import { t } from "../language/translate";

export type MobileInboxHostFilter = "all" | string;

export interface MobileSessionContextValue {
  readonly environment:
    | { readonly kind: "live" }
    | {
        readonly kind: "mock";
        readonly scenarioId: MobileMockScenario["id"];
        readonly label: string;
        readonly offlineDemo: boolean;
        readonly updateRequests?: MobileMockScenario["updateRequests"];
        /** Leaves the offline demo for the entry choice, as its banner's Leave demo does. */
        readonly leaveDemo?: () => void;
      };
  readonly registry: MobileHostRegistry;
  /** The hub this phone joined as a guest, if any. */
  readonly guestHubStore: GuestHubStore;
  /** The hosts whose one-time Full access warning this phone has had accepted. */
  readonly fullAccessWarnings: FullAccessWarningStore;
  /** Where each paired computer's public entrance is. */
  readonly entrances: EntranceStore;
  /** This phone's sign-in to Octant Connect; absent in a sample workspace, which reaches nothing. */
  readonly connect?: ConnectDevice | undefined;
  /** The person's own computers by Octant Connect, and which of them this phone shows. */
  readonly computers?: ConnectComputers | undefined;
  readonly deviceKeyStore: ReturnType<typeof createExpoSecureDeviceKeyStore>;
  /** Primary bridge used by PairingPanel connect/resume flows. */
  readonly bridge: RemoteSessionBridge;
  readonly bridgeState: RemoteSessionBridgeState;
  readonly hosts: ReadonlyArray<MobileHostRegistration>;
  /** False until the first read of the stored host list has finished. */
  readonly hostsLoaded: boolean;
  /** Set when the stored host list could not be read; cleared by the next good read. */
  readonly hostsError: string | undefined;
  readonly health: ReadonlyArray<MobileHostHealth>;
  readonly transports: ReadonlyArray<MobileRemoteTransport>;
  readonly transport: MobileRemoteTransport | undefined;
  readonly transportForHost: (hostId: string) => MobileRemoteTransport | undefined;
  readonly refreshHosts: () => Promise<void>;
  readonly resumeHost: (origin: string) => void;
  readonly inboxHostFilter: MobileInboxHostFilter;
  readonly setInboxHostFilter: (filter: MobileInboxHostFilter) => void;
  readonly placementHostId: string | undefined;
  readonly setPlacementHostId: (hostId: string | undefined) => void;
  readonly hub: MobileHostSessionHub;
}

// Defined here because the shared copy file is owned elsewhere in this change.
const HOSTS_UNREADABLE = t("Couldn't read your paired computers. Pair again to continue.");

const MobileSessionContext = createContext<MobileSessionContextValue | undefined>(undefined);

function LiveMobileSessionProvider(props: {
  readonly children: ReactNode;
  readonly refusals: MobilePairingRefusals | undefined;
  readonly reach: MobileReachMemory | undefined;
}) {
  // Earlier web builds persisted device signing keys in localStorage; run the
  // one-time cleanup before switching this session's device-key store to
  // memory storage so upgrading users don't leave that key material behind.
  const secureStorage = useMemo(() => {
    removeLegacyWebDeviceKeyCatalog();
    return createExpoSecureStringStorage();
  }, []);
  const registryStorage = useMemo(() => createExpoSecureStringStorage({ persistWeb: true }), []);
  const deviceKeyStore = useMemo(
    () => createExpoSecureDeviceKeyStore({ storage: secureStorage }),
    [secureStorage],
  );
  const registry = useMemo(() => createMobileHostRegistry(registryStorage), [registryStorage]);
  const guestHubStore = useMemo(() => createGuestHubStore(registryStorage), [registryStorage]);
  const fullAccessWarnings = useMemo(
    () => createFullAccessWarningStore(registryStorage),
    [registryStorage],
  );
  const entrances = useMemo(() => createEntranceStore(registryStorage), [registryStorage]);
  const connect = useMemo(() => phoneConnect(), []);
  /** Tells the phone's present sign-in to Octant Connect from any other. */
  const connectSignIn = useCallback(async () => {
    const { signedIn } = await connect.status();
    return signedIn === undefined || signedIn.ended
      ? undefined
      : `${signedIn.address} ${signedIn.entryId}`;
  }, [connect]);
  const connections = useMemo(() => new KeptComputerConnections<ListenerConnection>(), []);
  const listenerFetch = useMemo(() => {
    const sign = createRelayAdmissionSigner(deviceKeyStore);
    const identify = createPairingIdentifier(deviceKeyStore);
    return createMobileListenerFetch({
      deviceKeyStore,
      pinnedTransport: mobilePinnedListenerTransport,
      platformFetch: mobileRemoteFetch,
      relay: {
        entranceFor: (origin) => entrances.read(origin),
        transport: mobileRelayedListenerTransport,
        connections,
        admit: (origin, payload) => sign({ origin, payload }),
        connect: {
          signedInAs: connectSignIn,
          open: async (origin, hostId) => {
            const pairing = await identify(origin);
            return pairing === undefined ? undefined : await connect.open({ hostId, ...pairing });
          },
        },
      },
      routesFor: (origin) => registry.routesFor(origin),
      reach: props.reach,
    });
  }, [connect, connectSignIn, connections, deviceKeyStore, registry, entrances, props.reach]);
  const hub = useMemo(
    () =>
      createMobileHostSessionHub({
        fetch: listenerFetch,
        onSessionEnded: (origin) => connections.forget(origin),
        refusals: props.refusals,
        webBuildVersion: mobileBuildVersion(),
        deviceKeyStore,
      }),
    [connections, deviceKeyStore, listenerFetch, props.refusals],
  );
  /** Pairing flows still use a dedicated bridge that writes into the shared key store. */
  const bridge = useMemo(
    () =>
      createRemoteSessionBridge({
        fetch: listenerFetch,
        webBuildVersion: mobileBuildVersion(),
        deviceKeyStore,
      }),
    [deviceKeyStore, listenerFetch],
  );
  // Each connected computer tells the phone where its hub's relay is.
  const relayLookup = useMemo(
    () =>
      createRelayAddressLookup({
        hub,
        entrances,
        rememberRoutes: (origin, routes) => registry.rememberRoutes(origin, routes),
      }),
    [hub, registry, entrances],
  );
  const lifetime = useRef(new AbortController());
  const [bridgeState, setBridgeState] = useState<RemoteSessionBridgeState>(bridge.getState);
  const [hosts, setHosts] = useState<ReadonlyArray<MobileHostRegistration>>([]);
  const [hostsLoaded, setHostsLoaded] = useState(false);
  const [hostsError, setHostsError] = useState<string | undefined>();
  const [health, setHealth] = useState<ReadonlyArray<MobileHostHealth>>([]);
  const [hubEpoch, setHubEpoch] = useState(0);
  const [inboxHostFilter, setInboxHostFilter] = useState<MobileInboxHostFilter>("all");
  const [placementHostId, setPlacementHostId] = useState<string | undefined>();

  useEffect(() => bridge.subscribe(setBridgeState), [bridge]);
  useEffect(() => hub.subscribe(() => setHubEpoch((value) => value + 1)), [hub]);
  useEffect(() => relayLookup.start(), [relayLookup]);

  useEffect(() => {
    const current = new AbortController();
    lifetime.current = current;
    hub.openSession();
    connections.resume();
    return () => {
      // A pending secure-storage read must not reconnect hosts after vault teardown.
      current.abort();
      disconnectLiveMobileSession({ bridge, connections, hub });
    };
  }, [bridge, connections, hub]);
  // Signing out, or in as someone else, ends what the last sign-in opened.
  useEffect(
    () =>
      connect.subscribe(() => {
        void connectSignIn().then(
          (signIn) => connections.signedInAs(signIn),
          () => connections.signedInAs(undefined),
        );
      }),
    [connect, connectSignIn, connections],
  );

  const refreshHosts = useCallback(async () => {
    const signal = lifetime.current.signal;
    let read: Awaited<ReturnType<typeof refreshLiveMobileSession>>;
    try {
      read = await refreshLiveMobileSession({ registry, hub, signal });
    } catch {
      if (signal.aborted) return;
      setHostsError(HOSTS_UNREADABLE);
      setHostsLoaded(true);
      return;
    }
    if (read === undefined || signal.aborted) return;
    setHostsLoaded(true);
    if (read.kind === "unreadable") {
      setHostsError(HOSTS_UNREADABLE);
      return;
    }
    setHostsError(undefined);
    const listed = read.hosts;
    setHosts(listed);
    setHealth(hub.health());
    setPlacementHostId((current) => {
      if (current !== undefined && listed.some((host) => host.hostId === current)) return current;
      return listed[0]?.hostId;
    });
  }, [hub, registry]);

  useEffect(() => {
    void refreshHosts();
  }, [refreshHosts]);

  // When the app opens, a hub this phone joined as a guest is asked for its
  // roster again, so a removed member disappears and a new one is asked to
  // admit the phone. It runs once; a hub that cannot be reached changes nothing.
  const removeHost = useMemo(
    () =>
      createMobileHostRemover({
        registry,
        hub,
        deviceKeyStore,
        entrances,
        onLastHostRemoved: () => clearAllStagedShares(mobileShareStagingFs),
      }),
    [deviceKeyStore, hub, registry, entrances],
  );
  const transportNow = useRef<(hostId: string) => MobileRemoteTransport | undefined>(
    () => undefined,
  );
  const computers = useMemo(
    () =>
      createPhoneComputers({
        connect,
        storage: registryStorage,
        deviceKeyStore,
        registry,
        hub,
        refreshHosts,
        onHostSaved: (hostId) => {
          const book = mobilePushRegistrationBook();
          if (book.markHostPaired !== undefined) book.markHostPaired(hostId);
          else book.clearHostRemoving?.(hostId);
        },
        removeHost: async (hostId) => {
          const book = mobilePushRegistrationBook();
          book.markHostRemoving?.(hostId);
          await forgetPhoneNotificationsForHost({
            hostId,
            permission: mobileNotificationPort,
            book,
            liveStatusPreferences: mobileLiveStatusPreferences(),
            liveStatusChoice: "forget",
            transport: transportNow.current(hostId),
            retryOnReconnect: false,
          }).catch(() => undefined);
          await removeHost(hostId);
        },
      }),
    [connect, deviceKeyStore, hub, refreshHosts, registry, registryStorage, removeHost],
  );
  useEffect(
    () =>
      followConnectOnPhone({
        connect,
        computers,
        foreground: {
          isActive: () => AppState.currentState === "active",
          subscribe: (listener) => {
            const subscription = AppState.addEventListener("change", listener);
            return () => subscription.remove();
          },
        },
      }),
    [computers, connect],
  );
  const guestHubReopened = useRef(false);
  useEffect(() => {
    if (guestHubReopened.current) return;
    guestHubReopened.current = true;
    const signal = lifetime.current.signal;
    void reopenGuestHub({
      store: guestHubStore,
      transport: mobilePinnedListenerTransport,
      deviceKeyStore,
      registry,
      removeHost,
    })
      .then((outcome) => {
        if (!signal.aborted && (outcome.status === "updated" || outcome.status === "removed")) {
          return refreshHosts();
        }
        return undefined;
      })
      .catch(() => undefined);
  }, [deviceKeyStore, guestHubStore, refreshHosts, registry, removeHost]);

  useEffect(() => {
    const next = hub.health();
    setHealth((previous) =>
      previous.length === next.length &&
      previous.every((entry, index) => {
        const candidate = next[index];
        return (
          candidate !== undefined &&
          entry.hostId === candidate.hostId &&
          entry.origin === candidate.origin &&
          entry.label === candidate.label &&
          entry.kind === candidate.kind &&
          entry.detail === candidate.detail
        );
      })
        ? previous
        : next,
    );
  }, [hub, hubEpoch]);

  const buildTransports = useRef(createStableTransports()).current;
  const transports = useMemo(() => {
    void hubEpoch;
    return buildTransports(hub.slots());
  }, [buildTransports, hub, hubEpoch]);

  const transport = useMemo(() => {
    if (inboxHostFilter !== "all") {
      return transports.find((entry) => entry.hostId === inboxHostFilter);
    }
    return transports[0];
  }, [inboxHostFilter, transports]);

  const transportForHost = useCallback(
    (hostId: string) => transports.find((entry) => entry.hostId === hostId),
    [transports],
  );
  transportNow.current = transportForHost;

  const resumeHost = useCallback(
    (origin: string) => {
      if (lifetime.current.signal.aborted) return;
      const supervisor = hub.supervisorForOrigin(origin);
      if (supervisor) supervisor.retryNow();
      else bridge.resume(origin);
    },
    [bridge, hub],
  );

  const environment = useMemo<MobileSessionContextValue["environment"]>(
    () => ({ kind: "live" }),
    [],
  );

  const value = useMemo<MobileSessionContextValue>(
    () => ({
      environment,
      registry,
      guestHubStore,
      fullAccessWarnings,
      entrances,
      connect,
      computers,
      deviceKeyStore,
      bridge,
      bridgeState,
      hosts,
      hostsLoaded,
      hostsError,
      health,
      transports,
      transport,
      transportForHost,
      refreshHosts,
      resumeHost,
      inboxHostFilter,
      setInboxHostFilter,
      placementHostId,
      setPlacementHostId,
      hub,
    }),
    [
      bridge,
      bridgeState,
      computers,
      connect,
      deviceKeyStore,
      environment,
      fullAccessWarnings,
      guestHubStore,
      health,
      hosts,
      hostsError,
      hostsLoaded,
      hub,
      inboxHostFilter,
      placementHostId,
      refreshHosts,
      registry,
      entrances,
      resumeHost,
      transport,
      transportForHost,
      transports,
    ],
  );

  return (
    <MobileSessionContext.Provider value={value}>{props.children}</MobileSessionContext.Provider>
  );
}

function MockMobileSessionProvider(props: {
  readonly children: ReactNode;
  readonly scenario: MobileMockScenario;
  readonly onLeaveDemo?: (() => void) | undefined;
}) {
  const storage = useMemo(() => createInMemoryExpoSecureStringStorage(), []);
  const deviceKeyStore = useMemo(() => createExpoSecureDeviceKeyStore({ storage }), [storage]);
  const registry = useMemo(
    () => createMobileHostRegistry(createInMemoryMobileHostRegistryStorage()),
    [],
  );
  const guestHubStore = useMemo(
    () => createGuestHubStore(createInMemoryMobileHostRegistryStorage()),
    [],
  );
  const fullAccessWarnings = useMemo(
    () => createFullAccessWarningStore(createInMemoryMobileHostRegistryStorage()),
    [],
  );
  const entrances = useMemo(
    () => createEntranceStore(createInMemoryMobileHostRegistryStorage()),
    [],
  );
  const bridge = useMemo(
    () =>
      createRemoteSessionBridge({
        fetch: async () => new Response(t("Mock mode does not connect to hosts."), { status: 503 }),
        webBuildVersion: `${MOBILE_PRODUCT_NAME}-mobile/mock`,
        deviceKeyStore,
      }),
    [deviceKeyStore],
  );
  const hub = useMemo(
    () =>
      createMobileHostSessionHub({
        fetch: async () => new Response(t("Mock mode does not connect to hosts."), { status: 503 }),
        webBuildVersion: `${MOBILE_PRODUCT_NAME}-mobile/mock`,
        deviceKeyStore,
      }),
    [deviceKeyStore],
  );
  const [inboxHostFilter, setInboxHostFilter] = useState<MobileInboxHostFilter>("all");
  const [placementHostId, setPlacementHostId] = useState<string | undefined>(
    props.scenario.hosts[0]?.hostId,
  );

  const transportForHost = useCallback(
    (hostId: string) => props.scenario.transports.find((entry) => entry.hostId === hostId),
    [props.scenario.transports],
  );
  const transport = useMemo(() => {
    if (inboxHostFilter !== "all") return transportForHost(inboxHostFilter);
    return props.scenario.transports[0];
  }, [inboxHostFilter, props.scenario.transports, transportForHost]);

  const mockEnvironment = useMemo<MobileSessionContextValue["environment"]>(
    () => ({
      kind: "mock",
      scenarioId: props.scenario.id,
      label: props.scenario.label,
      offlineDemo: props.scenario.offlineDemo === true,
      updateRequests: props.scenario.updateRequests,
      ...(props.onLeaveDemo === undefined ? {} : { leaveDemo: props.onLeaveDemo }),
    }),
    [props.onLeaveDemo, props.scenario],
  );
  const mockRefreshHosts = useCallback(async () => undefined, []);
  const { connection } = props.scenario;
  const health = useSyncExternalStore(
    connection?.subscribe ?? subscribeToStaticMock,
    connection?.health ?? (() => props.scenario.health),
    () => props.scenario.health,
  );
  const mockResumeHost = useCallback((origin: string) => connection?.resume(origin), [connection]);
  const mockBridgeState = useMemo(() => bridge.getState(), [bridge]);

  const value = useMemo<MobileSessionContextValue>(
    () => ({
      environment: mockEnvironment,
      registry,
      guestHubStore,
      fullAccessWarnings,
      entrances,
      deviceKeyStore,
      bridge,
      bridgeState: mockBridgeState,
      hosts: props.scenario.hosts,
      hostsLoaded: true,
      hostsError: undefined,
      health,
      transports: props.scenario.transports,
      transport,
      transportForHost,
      refreshHosts: mockRefreshHosts,
      resumeHost: mockResumeHost,
      inboxHostFilter,
      setInboxHostFilter,
      placementHostId,
      setPlacementHostId,
      hub,
    }),
    [
      bridge,
      deviceKeyStore,
      fullAccessWarnings,
      guestHubStore,
      hub,
      inboxHostFilter,
      mockBridgeState,
      mockEnvironment,
      mockRefreshHosts,
      mockResumeHost,
      placementHostId,
      health,
      props.scenario.hosts,
      props.scenario.transports,
      registry,
      entrances,
      transport,
      transportForHost,
    ],
  );

  return (
    <MobileSessionContext.Provider value={value}>{props.children}</MobileSessionContext.Provider>
  );
}

function subscribeToStaticMock() {
  return () => {};
}

export function MobileSessionProvider(props: {
  readonly children: ReactNode;
  readonly refusals?: MobilePairingRefusals;
  readonly reach?: MobileReachMemory;
  readonly mockScenario?: MobileMockScenario | undefined;
  readonly onLeaveDemo?: (() => void) | undefined;
}) {
  if (props.mockScenario !== undefined) {
    return (
      <MockMobileSessionProvider scenario={props.mockScenario} onLeaveDemo={props.onLeaveDemo}>
        {props.children}
      </MockMobileSessionProvider>
    );
  }
  return (
    <LiveMobileSessionProvider refusals={props.refusals} reach={props.reach}>
      {props.children}
    </LiveMobileSessionProvider>
  );
}

export function useMobileSession(): MobileSessionContextValue {
  const value = useContext(MobileSessionContext);
  if (value === undefined) {
    throw new Error("useMobileSession requires MobileSessionProvider.");
  }
  return value;
}
