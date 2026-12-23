import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type { RemoteSessionBridge } from "@octant/client-runtime";
import type { CodeNavigation } from "@octant/contracts/code";
import type { ProjectSummary } from "@octant/contracts/projects";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { RemoteProductClients } from "../remote/remoteProductClients";
import type { Todo, TodoThreadLink } from "@octant/contracts/todos";
import { newestTodoThread } from "./todoThreadModel";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import { buildChatThreadNavigation } from "../shell/navigationModel";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { buildWorkThreadNavigation } from "../work/useWorkThreadNavigation";

export interface RemoteTodoProject {
  readonly hostId: string;
  readonly hostName: string;
  readonly bridge: RemoteSessionBridge;
  readonly project: ProjectSummary;
}

interface RemoteTodoThreadRows {
  readonly hostId: string;
  readonly bridge: RemoteSessionBridge;
  readonly chat: ReadonlyArray<ChatThreadNavigationItem>;
  readonly code: ReadonlyArray<ChatThreadNavigationItem>;
  readonly work: ReadonlyArray<ChatThreadNavigationItem>;
}

interface RemoteTodoProjects {
  readonly projects: ReadonlyArray<RemoteTodoProject>;
  readonly threadRows: ReadonlyArray<RemoteTodoThreadRows>;
}

function codeTodoThreadRows(
  navigation: CodeNavigation,
  ids: ReadonlySet<string>,
): ReadonlyArray<ChatThreadNavigationItem> {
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
  clients: RemoteProductClients,
  mode: TodoThreadLink["mode"],
  links: ThreadLinks,
  signal: AbortSignal,
): Promise<readonly ChatThreadNavigationItem[]> {
  const ids = links[mode];
  if (ids.size === 0) return [];
  switch (mode) {
    case "chat": {
      const { threads } = await clients.chat.navigation(signal);
      return buildChatThreadNavigation(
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
    case "code":
      return codeTodoThreadRows(await clients.code.navigation(), ids);
    case "work": {
      const { threads, runtime } = await clients.workThread.navigation();
      return buildWorkThreadNavigation(
        threads.filter((thread) => ids.has(thread.id)),
        runtime,
      );
    }
  }
}

export function useRemoteTodoProjects(
  transports: HostFederationTransports | undefined,
  revision: number,
  /** Only the open page renders status for a to-do's newest linked thread. */
  visibleTodos: readonly Todo[] | undefined,
): RemoteTodoProjects {
  const [clients] = useState(() => new WeakMap<RemoteSessionBridge, RemoteProductClients>());
  const links = useMemo(() => {
    const needed = new Map<string, ThreadLinks>();
    for (const todo of visibleTodos ?? []) {
      const link = newestTodoThread(todo);
      if (link === undefined) continue;
      const host = needed.get(link.hostId) ?? {
        chat: new Set<string>(),
        code: new Set<string>(),
        work: new Set<string>(),
      };
      host[link.mode].add(link.threadId);
      needed.set(link.hostId, host);
    }
    return needed;
  }, [visibleTodos]);
  const [projects, setProjects] = useState(EMPTY_PROJECTS);
  const [threadRows, setThreadRows] = useState(EMPTY_ROWS);
  useEffect(() => {
    if (transports === undefined) setProjects(EMPTY_PROJECTS);
    if (transports === undefined || links.size === 0) setThreadRows(EMPTY_ROWS);
  }, [transports, links]);
  const refresh = useCallback(
    async (signal: AbortSignal) => {
      const ready = (transports?.list() ?? []).flatMap((slot) =>
        slot.kind === "remote" && slot.bridge !== undefined && slot.state.kind === "ready"
          ? [{ hostId: String(slot.hostId), hostName: slot.displayName, bridge: slot.bridge }]
          : [],
      );
      const readyBridges = new Map(ready.map((slot) => [slot.hostId, slot.bridge] as const));
      const valid = (row: RemoteTodoProject | RemoteTodoThreadRows) =>
        readyBridges.get(row.hostId) === row.bridge;
      setProjects((current) => (current.every(valid) ? current : current.filter(valid)));
      setThreadRows((current) => (current.every(valid) ? current : current.filter(valid)));
      if (ready.length === 0) return;
      let createRemoteProductClients:
        | (typeof import("../remote/remoteProductClients"))["createRemoteProductClients"]
        | undefined;
      try {
        ({ createRemoteProductClients } = await import("../remote/remoteProductClients"));
      } catch {
        return;
      }
      if (signal.aborted) return;
      // Keep each bridge's incremental navigation cursors across visible refreshes.
      // The list readers reset them when the underlying paired session changes.
      const readyWithClients = ready.map((slot) => {
        let product = clients.get(slot.bridge);
        if (product === undefined) {
          product = createRemoteProductClients(slot.bridge);
          clients.set(slot.bridge, product);
        }
        return { ...slot, clients: product };
      });
      const [projectResults, navigationResults] = await Promise.all([
        Promise.allSettled(
          readyWithClients.map(async (slot) => {
            const view = await slot.clients.project.bootstrap();
            return view.active
              .filter((project) => project.lifecycle === "active")
              .map((project) => ({
                hostId: slot.hostId,
                hostName: slot.hostName,
                bridge: slot.bridge,
                project,
              }));
          }),
        ),
        Promise.allSettled(
          readyWithClients.map(async (slot) => {
            const needed = links.get(slot.hostId);
            if (needed === undefined) return undefined;
            const [chat, code, work] = await Promise.allSettled([
              linkedRows(slot.clients, "chat", needed, signal),
              linkedRows(slot.clients, "code", needed, signal),
              linkedRows(slot.clients, "work", needed, signal),
            ]);
            return {
              hostId: slot.hostId,
              bridge: slot.bridge,
              chat: chat.status === "fulfilled" ? chat.value : [],
              code: code.status === "fulfilled" ? code.value : [],
              work: work.status === "fulfilled" ? work.value : [],
            };
          }),
        ),
      ]);
      if (!signal.aborted) {
        setProjects(
          projectResults.flatMap((result) => (result.status === "fulfilled" ? result.value : [])),
        );
        setThreadRows(
          navigationResults.flatMap((result) =>
            result.status === "fulfilled" && result.value !== undefined ? [result.value] : [],
          ),
        );
      }
    },
    [clients, links, transports],
  );
  useVisibleRefresh(transports === undefined ? undefined : refresh, revision, 30_000);
  return {
    projects: transports === undefined ? EMPTY_PROJECTS : projects,
    threadRows: transports === undefined || links.size === 0 ? EMPTY_ROWS : threadRows,
  };
}
