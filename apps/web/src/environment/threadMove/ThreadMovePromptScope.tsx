import { createContext, useContext, type ReactNode } from "react";
import type { ThreadMovePrompt } from "@octant/domain/thread-move-prompt";
import type { ThreadMoveEnvironment } from "./ThreadMoveControls";

interface MoveScope {
  readonly threadId: string;
  readonly environment: ThreadMoveEnvironment;
}

/** Only the focused local thread can open its own Environment. Nested composers
 * (including helpers and new drafts) must name that same thread to use it. */
const Scope = createContext<MoveScope | undefined>(undefined);

export function ThreadMovePromptScope(props: {
  readonly threadId: string;
  readonly active: boolean | undefined;
  readonly environment: ThreadMoveEnvironment | undefined;
  readonly children: ReactNode;
}) {
  const { threadId, environment } = props;
  const value =
    props.active !== false && environment?.isThisComputer && environment.onReviewMove
      ? { threadId, environment }
      : undefined;
  return <Scope value={value}>{props.children}</Scope>;
}

export function useThreadMovePrompt(threadId: string | undefined) {
  const scope = useContext(Scope);
  if (!scope || scope.threadId !== threadId) return;
  const { transfer, onReviewMove } = scope.environment;
  return {
    computers: transfer?.computers ?? [],
    review(prompt: ThreadMovePrompt) {
      if (!transfer?.notice) void transfer?.run({ kind: "prompt", prompt });
      onReviewMove?.();
    },
  };
}
