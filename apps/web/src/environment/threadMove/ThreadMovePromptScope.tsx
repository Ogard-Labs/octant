import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import { useHostFederationStack } from "../../host/useHostFederationLifecycle";
import {
  ambiguousMoveComputer,
  type MoveComputer,
  type ThreadMovePrompt,
} from "@octant/domain/thread-move-prompt";
import type { ThreadMoveEnvironment } from "./ThreadMoveControls";

interface MoveScope {
  readonly threadId: string;
  readonly environment: ThreadMoveEnvironment;
  readonly computers: readonly MoveComputer[];
}

/** Only the focused local thread can review its own move. Nested composers
 * (including helpers and new drafts) must name that same thread to use it. */
const Scope = createContext<MoveScope | undefined>(undefined);

export function ThreadMovePromptScope(props: {
  readonly threadId: string;
  readonly active: boolean | undefined;
  readonly environment: ThreadMoveEnvironment | undefined;
  readonly children: ReactNode;
}) {
  const { threadId, environment } = props;
  const stack = useHostFederationStack();
  const hosts = useSyncExternalStore(
    (notify) => stack?.lifecycle.subscribe(notify) ?? (() => {}),
    () => stack?.lifecycle.list(),
    () => undefined,
  );
  const allowed = environment?.transfer?.computers ?? [];
  // A paired computer can be offered for link review. Only a fresh inspection
  // by the source grants a move, even if the picker knew its exact name.
  const computers = [...allowed];
  for (const host of hosts ?? []) {
    if (
      host.kind === "remote" &&
      host.state === "ready" &&
      !allowed.some((item) => item.memberId === host.hostId)
    )
      computers.push({ memberId: host.hostId, name: host.displayName });
  }
  const value =
    props.active !== false && environment?.isThisComputer && environment.onReviewMove
      ? { threadId, environment, computers }
      : undefined;
  return <Scope value={value}>{props.children}</Scope>;
}

export function useThreadMovePrompt(threadId: string | undefined) {
  const scope = useContext(Scope);
  if (!scope || scope.threadId !== threadId) return;
  const { transfer, onReviewMove } = scope.environment;
  const { computers } = scope;
  return {
    computers,
    transfer,
    review(prompt: ThreadMovePrompt) {
      if (transfer?.openInline)
        return transfer.openInline(
          ambiguousMoveComputer(computers, prompt.target) ? undefined : prompt,
        );
      if (!transfer?.notice) void transfer?.run({ kind: "prompt", prompt });
      onReviewMove?.();
    },
  };
}
