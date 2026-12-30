import { decodeZenThreadCatalogRef, type ZenThreadCatalogRef } from "@octant/contracts/zen";
import type { ActiveWorkRow } from "@octant/contracts/active-work";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { useContext, useSyncExternalStore } from "react";
import { ActiveWorkDigest } from "../activeWork/ActiveWorkDigest";
import type { ActiveWorkWaiting } from "../activeWork/activeWorkRows";
import {
  canOpenActiveWork,
  openActiveWork,
  type ActiveWorkOpeners,
} from "../activeWork/openActiveWork";
import { useActiveWorkHosts, type ActiveWorkHostsInput } from "../activeWork/useActiveWorkHosts";
import { NavigatorStartContext } from "./navigatorStart";

export interface NavigatorActiveWorkProps {
  /** The computers the window reaches, as the Agents page reads them. */
  readonly hosts: Omit<ActiveWorkHostsInput, "pairedRevision">;
  readonly pairedRefreshTicks: {
    readonly subscribe: (onChange: () => void) => () => void;
    readonly read: () => unknown;
  };
  readonly openers: ActiveWorkOpeners;
  /** What the Inbox lists as waiting, so the two never disagree. */
  readonly inbox: ActiveWorkWaiting;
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
      inbox={props.inbox}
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
