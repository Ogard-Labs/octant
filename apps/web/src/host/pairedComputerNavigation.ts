import { createRemoteProductFetch, type RemoteSessionBridge } from "@octant/client-runtime";
import { createCodeClient, type CodeClient } from "@octant/client-runtime/code-client";
import {
  pairedComputerReadItems,
  type PairedComputerReadItem,
} from "@octant/client-runtime/paired-computer-reads";
import { createPendingRequestClient } from "@octant/client-runtime/pending-request-client";
import type { CodeNavigation } from "@octant/contracts/code";

// The paired Code surface already reads navigation every five seconds. Only
// the slower sidebar poll can reuse a read, and only for one surface interval.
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

interface PairedNavigation {
  readonly port: Source["port"];
  readonly code: CodeClient;
  readonly refresh: () => Promise<CodeNavigation>;
  readonly forSidebar: (hostId: string) => Promise<ReadonlyArray<PairedComputerReadItem>>;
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
  const code = createCodeClient({ ...port, threadEvents: "poll" });
  let surface: { readonly started: number; readonly read: Promise<CodeNavigation> } | undefined;
  function takeSurfaceRead() {
    const read = surface;
    surface = undefined;
    return read;
  }
  const reader: PairedNavigation = {
    port,
    code,
    refresh() {
      const read = code.navigation();
      surface = { started: Date.now(), read };
      void read.catch(() => {
        if (surface?.read === read) surface = undefined;
      });
      return read;
    },
    async forSidebar(hostId) {
      const latest = takeSurfaceRead();
      const age = latest && Date.now() - latest.started;
      // Joining navigation never suppresses the independent Inbox read.
      const [navigation, pendingRequests] = await Promise.all([
        latest && age !== undefined && age >= 0 && age <= SURFACE_INTERVAL_MS
          ? latest.read
          : code.navigation(),
        requests.list().catch(() => undefined),
      ]);
      // A command may have refreshed the surface while Inbox was slow. Use
      // its newer answer rather than republishing the pre-command list.
      const newer = takeSurfaceRead();
      return pairedComputerReadItems({
        hostId,
        navigation: newer ? await newer.read : navigation,
        pendingRequests,
      });
    },
  };
  if (session) readers.set(session, reader);
  return reader;
}
