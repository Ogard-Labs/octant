import type { RemoteSessionBridge } from "@octant/client-runtime";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { useMemo } from "react";
import { ActiveWorkView } from "../activeWork/ActiveWorkView";
import type { ActiveWorkHost } from "../activeWork/useActiveWork";
import { pairedActiveWorkClient } from "../activeWork/useActiveWorkHosts";

export interface RemoteActiveWorkProps {
  readonly bridge: RemoteSessionBridge;
  readonly hostId: string;
  readonly hostName: string;
  readonly connected: boolean;
  /** What the browser's own session says of the host. */
  readonly reach: ActiveWorkHost["reach"];
  /** When the session was last ready, for a host that stopped answering. */
  readonly lastReadyAt?: string;
  /**
   * Bumps when the list should be read again: the shell's feed notices for a
   * person-paired browser, or its five-second tick while the panel is open.
   */
  readonly revision: number;
  readonly onOpen: (thread: { readonly mode: ThreadRoute; readonly threadId: string }) => void;
}

/**
 * The host's active work in a paired browser, over the browser's own session.
 * The browser holds one session to one host, so it lists that host alone.
 */
export function RemoteActiveWork(props: RemoteActiveWorkProps) {
  const { bridge, connected, hostId, hostName, lastReadyAt, reach, revision } = props;
  const hosts = useMemo(
    () => [
      {
        hostId,
        name: hostName,
        reach,
        ...(lastReadyAt === undefined ? {} : { lastReadyAt }),
        get client() {
          return pairedActiveWorkClient(bridge);
        },
        revision,
      },
    ],
    [bridge, hostId, hostName, lastReadyAt, reach, revision],
  );
  return (
    <ActiveWorkView
      canOpen={() => connected}
      hosts={hosts}
      onOpen={(_host, row) => props.onOpen({ mode: row.mode, threadId: row.threadId })}
    />
  );
}
