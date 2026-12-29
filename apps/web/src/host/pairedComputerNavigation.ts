import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createRemoteProductFetch, type RemoteSessionBridge } from "@octant/client-runtime";
import {
  createFolderlessThreadClient,
  type FolderlessThreadClient,
} from "@octant/client-runtime/folderless-thread-client";
import {
  createCheckoutThreadClient,
  type CheckoutThreadClient,
} from "@octant/client-runtime/checkout-thread-client";
import type { FederatedHostTransportSlot } from "@octant/client-runtime/host-federation-transports";
import {
  createPendingRequestClient,
  PendingRequestClientFailure,
} from "@octant/client-runtime/pending-request-client";
import { createProjectClient, type ProjectClient } from "@octant/client-runtime/project-client";
import {
  createFolderThreadClient,
  type FolderThreadClient,
} from "@octant/client-runtime/folder-thread-client";
import type { PendingRequestList } from "@octant/contracts/pending-requests";
import type { CheckoutThreadNavigation } from "@octant/contracts/checkout-threads";

// The paired Code surface already reads navigation every five seconds. The
// sidebar and To-dos can each join a read once within one surface interval.
// A command refresh always requests a new answer.
const SURFACE_INTERVAL_MS = 5_000;

function createSource(bridge: RemoteSessionBridge) {
  // The remote session owns the destination. The URL only shapes the path,
  // and no window capability leaves this computer.
  const port = {
    baseUrl: "http://127.0.0.1",
    fetch: createRemoteProductFetch({ bridge }),
    windowCapability: "",
  };
  // Older computers refuse the workflow questions query. Keep that knowledge
  // across session renewal but keep each navigation cursor session-local.
  const requests = createPendingRequestClient(port);
  const readers = new WeakMap<object, PairedNavigation>();
  return { port, requests, readers };
}

type Source = ReturnType<typeof createSource>;
const sources = new WeakMap<RemoteSessionBridge, Source>();

export interface PairedNavigation {
  readonly port: Source["port"];
  readonly invalidate: () => void;
  readonly isCurrent: (slot: FederatedHostTransportSlot | undefined) => boolean;
  readonly [THREAD_ROUTE.checkout]: CheckoutThreadClient;
  readonly [THREAD_ROUTE.text]: Pick<FolderlessThreadClient, "navigation">;
  readonly folderThread: Pick<FolderThreadClient, "navigation">;
  readonly project: ProjectClient;
  readonly listProjects: ProjectClient["bootstrap"];
  readonly forTodos: () => Promise<CheckoutThreadNavigation>;
  readonly refresh: () => Promise<CheckoutThreadNavigation>;
  readonly forSidebar: () => Promise<{
    readonly navigation: CheckoutThreadNavigation;
    readonly pendingRequests: PendingRequestList | undefined;
    readonly requestStatus: "ready" | "denied" | "unavailable";
  }>;
}

export function pairedComputerNavigation(bridge: RemoteSessionBridge): PairedNavigation {
  let source = sources.get(bridge);
  if (!source) {
    source = createSource(bridge);
    sources.set(bridge, source);
  }
  const { port, requests, readers } = source;
  const session = bridge.connection()?.session();
  const existing = session && readers.get(session);
  if (existing) return existing;
  let checkoutClient: CheckoutThreadClient | undefined;
  let textClient: FolderlessThreadClient | undefined;
  let folderClient: FolderThreadClient | undefined;
  let project: ProjectClient | undefined;
  let projectRead: ReturnType<ProjectClient["bootstrap"]> | undefined;
  // A read-only computer can list threads without sharing requests. A
  // refusal clears earlier requests. The next poll checks permission again.
  async function readRequests() {
    try {
      return { status: "ready", list: await requests.list() } as const;
    } catch (error) {
      if (
        error instanceof PendingRequestClientFailure &&
        (error.status === 401 || error.status === 403 || error.code === "unauthorized")
      ) {
        return { status: "denied" } as const;
      }
      return { status: "unavailable" } as const;
    }
  }

  type Consumer = "sidebar" | "todos";
  interface NavigationRead {
    readonly generation: number;
    readonly started: number;
    readonly read: Promise<CheckoutThreadNavigation>;
    readonly usedBy: Set<Consumer>;
  }
  let nextGeneration = 0;
  let latest: NavigationRead | undefined;
  let lastSettled:
    | {
        readonly entry: NavigationRead;
        readonly value: CheckoutThreadNavigation;
      }
    | undefined;

  function readFor(consumer?: Consumer): NavigationRead {
    if (consumer && latest && !latest.usedBy.has(consumer)) {
      const age = Date.now() - latest.started;
      if (age >= 0 && age <= SURFACE_INTERVAL_MS) {
        latest.usedBy.add(consumer);
        return latest;
      }
    }
    const read = reader[THREAD_ROUTE.checkout].navigation();
    const entry: NavigationRead = {
      generation: (nextGeneration += 1),
      started: Date.now(),
      read,
      usedBy: new Set(consumer ? [consumer] : []),
    };
    latest = entry;
    void read.then(
      (value) => {
        if (lastSettled === undefined || entry.generation > lastSettled.entry.generation) {
          lastSettled = { entry, value };
        }
      },
      () => {
        if (latest === entry) latest = undefined;
      },
    );
    return entry;
  }

  /**
   * Follow overlapping refreshes in monotonic generation order so an older
   * response (or older rejection) can never overtake a newer command refresh.
   */
  async function followLatest(
    initial: NavigationRead,
    consumer?: Consumer,
    resolved?: CheckoutThreadNavigation,
  ): Promise<{ readonly entry: NavigationRead; readonly navigation: CheckoutThreadNavigation }> {
    let current = initial;
    let value: CheckoutThreadNavigation | undefined = resolved;
    for (;;) {
      if (value === undefined) {
        try {
          value = await current.read;
        } catch (error) {
          if (latest !== undefined && latest.generation > current.generation) {
            current = latest;
            if (consumer !== undefined) current.usedBy.add(consumer);
            continue;
          }
          if (lastSettled !== undefined && lastSettled.entry.generation > current.generation) {
            return { entry: lastSettled.entry, navigation: lastSettled.value };
          }
          throw error;
        }
      }
      if (latest !== undefined && latest.generation > current.generation) {
        current = latest;
        if (consumer !== undefined) current.usedBy.add(consumer);
        value = undefined;
        continue;
      }
      if (lastSettled !== undefined && lastSettled.entry.generation > current.generation) {
        return { entry: lastSettled.entry, navigation: lastSettled.value };
      }
      return { entry: current, navigation: value };
    }
  }

  const reader: PairedNavigation = {
    port,
    // A ready transport can resume with the same session object. Never let
    // it join a Project or navigation read from before the disconnect.
    invalidate() {
      if (session && readers.get(session) === reader) readers.delete(session);
    },
    isCurrent: (slot) =>
      slot?.state.kind === "ready" &&
      slot.bridge === bridge &&
      session !== undefined &&
      readers.get(session) === reader &&
      bridge.connection()?.session() === session,
    get [THREAD_ROUTE.checkout]() {
      return (checkoutClient ??= createCheckoutThreadClient({ ...port, threadEvents: "poll" }));
    },
    get [THREAD_ROUTE.text]() {
      return (textClient ??= createFolderlessThreadClient(port));
    },
    get folderThread() {
      return (folderClient ??= createFolderThreadClient(port));
    },
    get project() {
      return (project ??= createProjectClient(port));
    },
    listProjects() {
      // Only concurrent list consumers join. A post-command bootstrap stays fresh.
      projectRead ??= reader.project.bootstrap().finally(() => {
        projectRead = undefined;
      });
      return projectRead;
    },
    async refresh() {
      return (await followLatest(readFor())).navigation;
    },
    async forTodos() {
      return (await followLatest(readFor("todos"), "todos")).navigation;
    },
    async forSidebar() {
      // Joining navigation never suppresses the independent Inbox read.
      const initial = readFor("sidebar");
      const pendingPromise = readRequests();
      let settled: {
        readonly entry: NavigationRead;
        readonly navigation: CheckoutThreadNavigation;
      };
      try {
        settled = await followLatest(initial, "sidebar");
      } catch (error) {
        await pendingPromise;
        throw error;
      }
      const pendingRequests = await pendingPromise;
      // A command may have refreshed the surface while Inbox was slow. Use
      // its newest answer rather than republishing a pre-command list.
      const { navigation } = await followLatest(settled.entry, "sidebar", settled.navigation);
      return {
        navigation,
        pendingRequests: pendingRequests.status === "ready" ? pendingRequests.list : undefined,
        requestStatus: pendingRequests.status,
      };
    },
  };
  if (session) readers.set(session, reader);
  return reader;
}
