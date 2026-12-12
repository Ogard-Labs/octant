import type { MovedThreadReference } from "@octant/contracts";
import { Suspense, type ComponentProps, type ReactNode } from "react";
import { RetryOnLoadFailure, retryableLazy } from "../../code/RetryOnLoadFailure";
import { FrozenBarScope } from "../../composer/frozenBarScope";
import type { ThreadMoveFrozenBar as FrozenBar } from "./ThreadMoveFrozenBar";
import type { ThreadMoveTombstone as Tombstone } from "./ThreadMoveTombstone";
import type { ThreadMoveClient } from "./threadMoveClient";
import { holdsThread } from "./threadMoveHolds";
import { useThreadMove } from "./useThreadMove";

// Most threads never move, so the tombstone and the frozen bar load the first
// time a pane shows one rather than with the window.
const ThreadMoveTombstone = retryableLazy<ComponentProps<typeof Tombstone>>(() =>
  import("./ThreadMoveTombstone").then((module) => ({ default: module.ThreadMoveTombstone })),
);
const ThreadMoveFrozenBar = retryableLazy<ComponentProps<typeof FrozenBar>>(() =>
  import("./ThreadMoveFrozenBar").then((module) => ({ default: module.ThreadMoveFrozenBar })),
);

/**
 * One thread pane, as a move leaves it. A thread that moved away shows its
 * tombstone in place of the pane; a thread a move holds keeps its transcript
 * readable and gives its composer's place to the frozen bar. Without the move
 * routes (another host's thread, or a remote client) the pane is unchanged.
 */
export function ThreadMoveHold(props: {
  readonly thread: MovedThreadReference;
  readonly client: ThreadMoveClient | undefined;
  /** This computer's name, for the tombstone's route line. */
  readonly hostName: string;
  readonly children: ReactNode;
}) {
  if (props.client === undefined) return <>{props.children}</>;
  return <ReadThreadMoveHold {...props} client={props.client} />;
}

function ReadThreadMoveHold(props: {
  readonly thread: MovedThreadReference;
  readonly client: ThreadMoveClient;
  readonly hostName: string;
  readonly children: ReactNode;
}) {
  const move = useThreadMove(props.client, props.thread);
  const status = move.status;
  if (status?.departed !== undefined) {
    const Loaded = ThreadMoveTombstone.current();
    return (
      <RetryOnLoadFailure onRetry={ThreadMoveTombstone.retry} what="This moved thread">
        <Suspense fallback={null}>
          <Loaded
            client={props.client}
            departed={status.departed}
            hostName={props.hostName}
            onChanged={move.refresh}
          />
        </Suspense>
      </RetryOnLoadFailure>
    );
  }
  const Bar = ThreadMoveFrozenBar.current();
  const bar =
    status !== undefined && holdsThread(status) ? (
      <RetryOnLoadFailure onRetry={ThreadMoveFrozenBar.retry} what="The move's controls">
        <Suspense fallback={null}>
          <Bar
            client={props.client}
            onChanged={move.refresh}
            status={status}
            thread={props.thread}
          />
        </Suspense>
      </RetryOnLoadFailure>
    ) : undefined;
  return <FrozenBarScope.Provider value={bar}>{props.children}</FrozenBarScope.Provider>;
}
