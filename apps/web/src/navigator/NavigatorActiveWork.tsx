import { useSyncExternalStore } from "react";
import { ActiveWorkDigest } from "../activeWork/ActiveWorkDigest";
import {
  canOpenActiveWork,
  openActiveWork,
  type ActiveWorkOpeners,
} from "../activeWork/openActiveWork";
import { useActiveWorkHosts, type ActiveWorkHostsInput } from "../activeWork/useActiveWorkHosts";

export interface NavigatorActiveWorkProps {
  /** The computers the window reaches, as the Agents page reads them. */
  readonly hosts: Omit<ActiveWorkHostsInput, "pairedRevision">;
  readonly pairedRefreshTicks: {
    readonly subscribe: (onChange: () => void) => () => void;
    readonly read: () => unknown;
  };
  readonly openers: ActiveWorkOpeners;
  /** Called after a row opened its thread, so the surface showing Navigator can step aside. */
  readonly onOpened: () => void;
  readonly onShowAll: () => void;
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
  return (
    <ActiveWorkDigest
      canOpen={canOpenActiveWork}
      hosts={hosts}
      onOpen={(host, row) => {
        openActiveWork(props.openers, host, row);
        props.onOpened();
      }}
      onShowAll={props.onShowAll}
    />
  );
}
