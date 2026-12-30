import { decodeZenThreadCatalogRef, type ZenThreadCatalogRef } from "@octant/contracts/zen";
import type { ActiveWorkRow } from "@octant/contracts/active-work";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { useContext, useSyncExternalStore } from "react";
import { ActiveWorkDigest } from "../activeWork/ActiveWorkDigest";
import {
  canOpenActiveWork,
  openActiveWork,
  type ActiveWorkOpeners,
} from "../activeWork/openActiveWork";
import { useActiveWorkHosts, type ActiveWorkHostsInput } from "../activeWork/useActiveWorkHosts";
import { askLine } from "../transcript/approvalAsk";

import { NavigatorStartContext } from "./navigatorStart";

export interface NavigatorActiveWorkProps {
  /** The computers the window reaches, as the Agents page reads them. */
  readonly hosts: Omit<ActiveWorkHostsInput, "pairedRevision">;
  readonly pairedRefreshTicks: {
    readonly subscribe: (onChange: () => void) => () => void;
    readonly read: () => unknown;
  };
  readonly openers: ActiveWorkOpeners;
  /** The threads the Inbox lists as waiting that their own row does not say wait. */
  readonly waiting?: ReadonlyArray<{
    readonly source: ThreadRoute;
    readonly threadId: string;
    readonly asks?: string | undefined;
  }>;
  /** The requests the Inbox lists, whose words say what a waiting row asks. */
  readonly requests?: ReadonlyArray<ThreadPendingRequest>;
  /** Called after a row opened its thread, so the surface showing Navigator can step aside. */
  readonly onOpened: () => void;
  readonly onShowAll: () => void;
  /**
   * Inside Zen: pins a waiting thread to the desk. The host checks the thread
   * against its own catalog again, so a row is only a suggestion of what to pin.
   */
  readonly desk?: {
    readonly onPin: (catalogRef: ZenThreadCatalogRef) => void;
    /** Threads already on the desk, which offer no pin. */
    readonly pinnedThreadIds: ReadonlySet<string>;
  };
}

/**
 * The desk's catalog reference for a row, when the desk can hold it: a thread
 * on this computer, not a subagent's run, and not on the desk already.
 */
export function deskCatalogRef(
  host: { readonly hostId: string },
  row: Pick<ActiveWorkRow, "mode" | "threadId" | "runId">,
  pinnedThreadIds: ReadonlySet<string>,
): ZenThreadCatalogRef | undefined {
  if (host.hostId !== String(LOCAL_HOST_ID) || row.runId !== undefined) return undefined;
  if (pinnedThreadIds.has(row.threadId)) return undefined;
  try {
    return decodeZenThreadCatalogRef(`${row.mode}:${row.threadId}`);
  } catch {
    return undefined;
  }
}

/**
 * What Navigator says before it is asked: the work that is waiting and the
 * work that is running, on every computer the window reaches.
 *
 * These are facts the window already reads for the Agents page, drawn by the
 * window beside the conversation. Navigator's model does not receive them: it
 * looks for itself through the host's thread tool when it is asked.
 */
export function NavigatorActiveWork(props: NavigatorActiveWorkProps) {
  const pairedRevision = useSyncExternalStore(
    props.pairedRefreshTicks.subscribe,
    props.pairedRefreshTicks.read,
  );
  const hosts = useActiveWorkHosts({ ...props.hosts, pairedRevision });
  const start = useContext(NavigatorStartContext);
  const desk = props.desk;
  return (
    <ActiveWorkDigest
      alsoWaiting={(host, row) =>
        host.hostId === String(LOCAL_HOST_ID) &&
        row.runId === undefined &&
        props.waiting?.some(
          (thread) => thread.source === row.mode && String(thread.threadId) === row.threadId,
        ) === true
      }
      asks={(host, row) => {
        if (host.hostId !== String(LOCAL_HOST_ID) || row.runId !== undefined) return undefined;
        const request = props.requests?.find(
          (candidate) => candidate.mode === row.mode && String(candidate.threadId) === row.threadId,
        );
        if (request !== undefined) return askLine(request);
        return props.waiting?.find(
          (thread) => thread.source === row.mode && String(thread.threadId) === row.threadId,
        )?.asks;
      }}
      whole={start}
      canOpen={canOpenActiveWork}
      hosts={hosts}
      onOpen={(host, row) => {
        openActiveWork(props.openers, host, row);
        props.onOpened();
      }}
      onShowAll={props.onShowAll}
      {...(desk === undefined
        ? {}
        : {
            isPinned: (host, row) =>
              host.hostId === String(LOCAL_HOST_ID) &&
              row.runId === undefined &&
              desk.pinnedThreadIds.has(row.threadId),
            canPin: (host, row) => deskCatalogRef(host, row, desk.pinnedThreadIds) !== undefined,
            onPin: (host, row) => {
              const catalogRef = deskCatalogRef(host, row, desk.pinnedThreadIds);
              if (catalogRef !== undefined) desk.onPin(catalogRef);
            },
          })}
    />
  );
}
