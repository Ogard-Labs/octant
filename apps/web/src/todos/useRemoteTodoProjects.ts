import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type { RemoteSessionBridge } from "@octant/client-runtime";
import type { CheckoutThreadNavigation } from "@octant/contracts/checkout-threads";
import type { ProjectSummary } from "@octant/contracts/projects";
import { useEffect, useMemo, useRef, useState } from "react";
import { pairedComputerNavigation } from "../host/pairedComputerNavigation";
import { pairedComputerRefreshOwner, PAIRED_TODO_REFRESH_MS } from "../host/pairedComputerRefresh";
import type { Todo, TodoThreadLink } from "@octant/contracts/todos";
import { newestTodoThread } from "./todoThreadModel";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { buildFolderlessThreadNavigation } from "../shell/navigationModel";
import { documentIsVisible } from "../polling/documentVisibility";
import { samePollingData } from "../polling/samePollingData";
import { buildFolderThreadNavigation } from "../folder/useFolderThreadNavigation";

export interface RemoteTodoProject {
  readonly hostId: string;
  readonly hostName: string;
  readonly bridge: RemoteSessionBridge;
  readonly project: ProjectSummary;
}

interface RemoteTodoThreadRows {
  readonly hostId: string;
  readonly bridge: RemoteSessionBridge;
  readonly [THREAD_ROUTE.text]: ReadonlyArray<ThreadNavigationItem>;
  readonly [THREAD_ROUTE.checkout]: ReadonlyArray<ThreadNavigationItem>;
  readonly [THREAD_ROUTE.folder]: ReadonlyArray<ThreadNavigationItem>;
}

interface RemoteTodoProjects {
  readonly projects: ReadonlyArray<RemoteTodoProject>;
  readonly threadRows: ReadonlyArray<RemoteTodoThreadRows>;
}

function checkoutTodoThreadRows(
  navigation: CheckoutThreadNavigation,
  ids: ReadonlySet<string>,
): ReadonlyArray<ThreadNavigationItem> {
  const runtimeByThread = new Map(
    navigation.runtime.map((entry) => [String(entry.threadId), entry] as const),
  );
  return navigation.threads
    .filter((thread) => thread.lifecycle !== "archived" && ids.has(thread.id))
    .map((thread) => {
      const runtime = runtimeByThread.get(String(thread.id));
      // The whole list from a host that sends it, else the board's three.
      const pullRequests = runtime?.threadPullRequests ?? runtime?.pullRequestSummaries;
      return {
        threadId: String(thread.id),
        title: thread.title,
        ...(runtime?.awaitingInput === true
          ? { activity: "attention" as const }
          : runtime?.executing === true
            ? { activity: "working" as const }
            : {}),
        ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
        ...(thread.markedDoneAt === undefined ? {} : { markedDone: true as const }),
        ...(pullRequests === undefined ? {} : { pullRequests }),
      };
    });
}

const EMPTY_PROJECTS: readonly RemoteTodoProject[] = [];
const EMPTY_ROWS: readonly RemoteTodoThreadRows[] = [];
type ThreadLinks = Readonly<Record<TodoThreadLink["mode"], Set<string>>>;

async function linkedRows(
  clients: ReturnType<typeof pairedComputerNavigation>,
  mode: TodoThreadLink["mode"],
  links: ThreadLinks,
  signal: AbortSignal,
): Promise<readonly ThreadNavigationItem[]> {
  const ids = links[mode];
  if (ids.size === 0) return [];
  switch (mode) {
    case THREAD_ROUTE.text: {
      const { threads } = await clients[THREAD_ROUTE.text].navigation(signal);
      return buildFolderlessThreadNavigation(
        threads
          .filter((thread) => ids.has(thread.id))
          .map((thread) => ({
            threadId: thread.id,
            title: thread.title,
            readSequence: 0,
            executing: thread.executing,
            awaitingInput: thread.awaitingInput === true,
            completedAt: thread.completedAt,
          })),
      );
    }
    case THREAD_ROUTE.checkout:
      return checkoutTodoThreadRows(await clients.forTodos(), ids);
    case THREAD_ROUTE.folder: {
      const { threads, runtime } = await clients.folderThread.navigation();
      return buildFolderThreadNavigation(
        threads.filter((thread) => ids.has(thread.id)),
        runtime,
      );
    }
  }
}

const EMPTY_DATA: RemoteTodoProjects = { projects: EMPTY_PROJECTS, threadRows: EMPTY_ROWS };

interface Computer {
  readonly hostId: string;
  readonly hostName: string;
  readonly bridge: RemoteSessionBridge;
  readonly clients: ReturnType<typeof pairedComputerNavigation>;
  projects: readonly RemoteTodoProject[];
  listing: boolean;
  links: ThreadLinks | undefined;
  rows: RemoteTodoThreadRows | undefined;
  navigation: AbortController | undefined;
}

type RequestedThreads = ReadonlyMap<string, ThreadLinks>;

// Refresh each session independently. A to-do edit can change just one
// computer's links, and replacing one session must not interrupt the others.
function watchComputers(
  transports: HostFederationTransports,
  publish: (data: RemoteTodoProjects) => void,
) {
  let computers = new Map<string, Computer>();
  let requested: RequestedThreads = new Map();
  let projectHosts: ReadonlySet<string> | undefined;

  const current = (computer: Computer) => {
    if (computers.get(computer.hostId) !== computer) return false;
    if (computer.clients.isCurrent(transports.get(computer.hostId))) return true;
    // Authentication can renew during a read without replacing the bridge.
    sync(false);
    return false;
  };
  const update = () => {
    const ready = [...computers.values()].filter((computer) =>
      computer.clients.isCurrent(transports.get(computer.hostId)),
    );
    publish({
      projects: ready.flatMap((computer) => computer.projects),
      threadRows: ready.flatMap((computer) => computer.rows ?? []),
    });
  };

  const listProjects = async (computer: Computer) => {
    const { hostId, hostName, bridge, clients } = computer;
    computer.listing = true;
    const view = await clients.listProjects().catch(() => undefined);
    computer.listing = false;
    if (!current(computer)) return;
    const projects = (view?.active ?? [])
      .filter((project) => project.lifecycle === "active")
      .map((project) => ({ hostId, hostName, bridge, project }));
    if (samePollingData(projects, computer.projects)) return;
    computer.projects = projects;
    update();
  };

  const readThreads = async (computer: Computer, links: ThreadLinks) => {
    const { hostId, bridge, clients } = computer;
    const controller = new AbortController();
    computer.navigation = controller;
    const read = (mode: TodoThreadLink["mode"]) =>
      linkedRows(clients, mode, links, controller.signal).catch(() => []);
    const [textThreads, checkouts, folders] = await Promise.all([
      read(THREAD_ROUTE.text),
      read(THREAD_ROUTE.checkout),
      read(THREAD_ROUTE.folder),
    ]);
    if (controller.signal.aborted || !current(computer)) return;
    computer.navigation = undefined;
    const rows = {
      hostId,
      bridge,
      [THREAD_ROUTE.text]: textThreads,
      [THREAD_ROUTE.checkout]: checkouts,
      [THREAD_ROUTE.folder]: folders,
    };
    if (samePollingData(rows, computer.rows)) return;
    computer.rows = rows;
    update();
  };

  const sync = (tick: boolean) => {
    const visible = documentIsVisible();
    const previous = computers;
    computers = new Map();
    let changed = false;
    for (const slot of transports.list()) {
      const { hostId, displayName: hostName, bridge } = slot;
      if (slot.kind !== "remote" || !bridge || slot.state.kind !== "ready") continue;
      if (projectHosts && !projectHosts.has(hostId)) continue;
      const clients = pairedComputerNavigation(bridge);
      if (!clients.isCurrent(slot)) continue;
      const existing = previous.get(hostId);
      const computer: Computer =
        existing?.clients === clients &&
        existing.bridge === bridge &&
        existing.hostName === hostName
          ? existing
          : {
              hostId,
              hostName,
              bridge,
              clients,
              listing: false,
              projects: EMPTY_PROJECTS,
              links: undefined,
              rows: undefined,
              navigation: undefined,
            };
      computers.set(hostId, computer);
      const links = requested.get(hostId);
      const linksChanged = !samePollingData(computer.links, links);
      if (linksChanged) {
        computer.navigation?.abort();
        computer.navigation = undefined;
        computer.links = links;
        changed ||= computer.rows !== undefined;
        computer.rows = undefined;
      }
      if (!visible) continue;
      if ((tick || computer !== existing) && !computer.listing) void listProjects(computer);
      if ((tick || linksChanged) && links && !computer.navigation)
        void readThreads(computer, links);
    }
    for (const [id, computer] of previous) {
      const next = computers.get(id);
      if (next === computer) continue;
      // Another consumer may still be using the same reader after a rename.
      // Leaving the link picker can narrow this reader without ending the session.
      if (next?.clients !== computer.clients && !computer.clients.isCurrent(transports.get(id)))
        computer.clients.invalidate();
      computer.navigation?.abort();
      changed ||= computer.rows !== undefined || computer.projects.length > 0;
    }
    if (changed) update();
  };
  let ready = false;
  const subscription = pairedComputerRefreshOwner(transports).subscribe(
    {
      intervalMs: PAIRED_TODO_REFRESH_MS,
      order: 1,
      wantsHost: (hostId) => ready && (projectHosts === undefined || projectHosts.has(hostId)),
      sync: ({ tick }) => {
        if (!ready) return;
        sync(tick);
      },
    },
    { initialTick: false },
  );
  return {
    follow(links: RequestedThreads, hosts: ReadonlySet<string> | undefined) {
      ready = true;
      projectHosts = hosts;
      requested = links;
      subscription.sync();
    },
    close() {
      ready = false;
      subscription.unsubscribe();
      for (const computer of computers.values()) computer.navigation?.abort();
      computers.clear();
    },
  };
}

export function useRemoteTodoProjects(
  transports: HostFederationTransports | undefined,
  revision: number,
  /** Only the open page renders status for a to-do's newest linked thread. */
  visibleTodos: readonly Todo[] | undefined,
  /** Placement only needs linked hosts. An open picker needs all available Projects. */
  placementHosts?: ReadonlySet<string>,
): RemoteTodoProjects {
  const hosts = visibleTodos === undefined ? placementHosts : undefined;
  const activeTransports = hosts?.size === 0 ? undefined : transports;
  const links = useMemo(() => {
    const needed = new Map<string, ThreadLinks>();
    for (const todo of visibleTodos ?? []) {
      const link = newestTodoThread(todo);
      if (link === undefined) continue;
      const host = needed.get(link.hostId) ?? {
        [THREAD_ROUTE.text]: new Set<string>(),
        [THREAD_ROUTE.checkout]: new Set<string>(),
        [THREAD_ROUTE.folder]: new Set<string>(),
      };
      host[link.mode].add(link.threadId);
      needed.set(link.hostId, host);
    }
    return needed;
  }, [visibleTodos]);
  const [data, setData] = useState(EMPTY_DATA);
  const watcher = useRef<ReturnType<typeof watchComputers> | undefined>(undefined);
  useEffect(() => {
    setData(EMPTY_DATA);
    if (!activeTransports) return;
    const active = watchComputers(activeTransports, setData);
    watcher.current = active;
    return () => {
      active.close();
      watcher.current = undefined;
    };
  }, [activeTransports]);
  useEffect(() => {
    watcher.current?.follow(links, hosts);
  }, [activeTransports, links, hosts, revision]);
  return {
    projects: activeTransports === undefined ? EMPTY_PROJECTS : data.projects,
    threadRows: transports === undefined || links.size === 0 ? EMPTY_ROWS : data.threadRows,
  };
}
