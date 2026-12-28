import { useCallback, useState, type ReactNode } from "react";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import type { MovedThreadReference } from "@octant/contracts";
import type { MoveComputer, ThreadMovePrompt } from "@octant/domain/thread-move-prompt";
import type { ThreadNotice } from "../inbox/thread/ResumeBar";
import { useRemoteSessionStanding } from "../inbox/useRemoteSessionStanding";
import type { ScreenHeaderAction } from "../navigation/ScreenHeader";
import { ShareAsLinkSheet } from "../threadShare/ShareAsLinkSheet";
import { THREAD_SHARE_COPY } from "../threadShare/threadShareCopy";
import { VisitorShareSheet } from "../threadShare/VisitorShareSheet";
import { EarlierConversationSheet } from "./EarlierConversationSheet";
import { MOVE_COPY } from "./moveCopy";
import { moveHoldsThread, type MoveState } from "./moveState";
import { MoveThreadSheet } from "./MoveThreadSheet";
import { useThreadMove } from "./useThreadMove";
import { tShared } from "../language/translate";

export interface ThreadMoveAndShareInput {
  /** The thread's computer, while this phone acts there as its person at Full; else nothing is offered. */
  readonly transport: MobileRemoteTransport | undefined;
  readonly thread: MovedThreadReference | undefined;
  readonly title: string;
  readonly host: string | undefined;
  readonly offlineDemo: boolean;
  /** This phone's connection to one of its computers, while it is up. */
  readonly connectedTo: (hostId: string) => MobileRemoteTransport | undefined;
  readonly onOpenThread: (row: MobileInboxRow) => void;
  readonly onOpenCanvas: (canvasId: string) => void;
}

export interface ThreadMoveAndShare {
  readonly actions: ReadonlyArray<ScreenHeaderAction>;
  readonly computers?: ReadonlyArray<MoveComputer>;
  readonly reviewPrompt?: (prompt: ThreadMovePrompt) => void;
  /** Stands above the composer while a move holds the thread. */
  readonly notice: ThreadNotice | undefined;
  /** Why the thread takes no message, while a move holds it. */
  readonly heldReason: string | undefined;
  readonly sheets: ReactNode;
}

type OpenSheet = "move" | "link" | "visitor" | "earlier";

/**
 * Moving and sharing one open thread: the choices for its menu, the notice
 * while a move holds it, and the sheets behind them.
 */
export function useThreadMoveAndShare(input: ThreadMoveAndShareInput): ThreadMoveAndShare {
  const { transport, thread, title, connectedTo, onOpenThread, onOpenCanvas } = input;
  const host = input.host ?? MOVE_COPY.someComputer;
  const subject = thread === undefined ? undefined : `${transport?.hostId}:${thread.threadId}`;
  const [opened, setOpened] = useState<{ readonly subject: string; readonly sheet: OpenSheet }>();
  const move = useThreadMove(transport, thread?.threadId);
  const { state } = move;
  const { result, history } = state;
  const open = (sheet: OpenSheet) => () => {
    if (subject !== undefined) setOpened({ subject, sheet });
    // What another device changed since the thread opened shows at once.
    if (sheet === "move" && !moveHoldsThread(state)) void move.run({ kind: "inspect" });
  };
  const close = useCallback(() => setOpened(undefined), []);
  const shown = opened !== undefined && opened.subject === subject ? opened.sheet : undefined;

  const destinationId =
    result !== undefined && "destination" in result ? result.destination : undefined;
  const destination = destinationId === undefined ? undefined : connectedTo(destinationId);
  const standing = useRemoteSessionStanding(destination, input.offlineDemo);

  if (transport === undefined || thread === undefined)
    return { actions: [], notice: undefined, heldReason: undefined, sheets: null };

  const openThere =
    result?.status === "complete" && destination !== undefined
      ? () => {
          close();
          onOpenThread({
            hostId: result.destination,
            mode: thread.mode,
            threadId: result.destinationThreadId,
            title,
            status: "active",
            freshness: new Date().toISOString(),
          });
        }
      : undefined;
  const actions: ScreenHeaderAction[] = [
    {
      label: MOVE_COPY.action,
      icon: "swap-horizontal-outline",
      testID: "mobile-move-open",
      onPress: open("move"),
    },
    {
      label: THREAD_SHARE_COPY.linkAction,
      icon: "link-outline",
      testID: "mobile-share-as-link-open",
      onPress: open("link"),
    },
    {
      label: THREAD_SHARE_COPY.visitorAction,
      icon: "globe-outline",
      testID: "mobile-share-visitor-open",
      onPress: open("visitor"),
    },
    ...(history === undefined || history.length === 0
      ? []
      : [
          {
            label: MOVE_COPY.earlier,
            icon: "time-outline" as const,
            testID: "mobile-earlier-conversation-open",
            onPress: open("earlier"),
          },
        ]),
  ];
  return {
    actions,
    computers: state.computers ?? [],
    reviewPrompt: (prompt) => {
      if (subject === undefined || moveHoldsThread(state)) return;
      setOpened({ subject, sheet: "move" });
      void move.run({ kind: "prompt", prompt });
    },
    notice: moveNotice(state, open("move"), openThere),
    heldReason: moveHoldsThread(state)
      ? result?.status === "complete" && !state.uncertain
        ? MOVE_COPY.heldMoved(result.continuedOn ?? result.name)
        : MOVE_COPY.heldMoving
      : undefined,
    sheets: (
      <>
        <MoveThreadSheet
          destination={{ transport: destination, standing }}
          host={host}
          move={move}
          onClose={close}
          onOpenThere={openThere}
          thread={thread}
          transport={transport}
          visible={shown === "move"}
        />
        <ShareAsLinkSheet
          host={host}
          onClose={close}
          onReady={(canvasId) => {
            close();
            onOpenCanvas(canvasId);
          }}
          thread={thread}
          transport={transport}
          visible={shown === "link"}
        />
        <VisitorShareSheet
          host={host}
          onClose={close}
          thread={thread}
          title={title}
          transport={transport}
          visible={shown === "visitor"}
        />
        {history === undefined ? null : (
          <EarlierConversationSheet
            history={history}
            host={host}
            note={tShared(state.note)}
            onClose={close}
            visible={shown === "earlier"}
          />
        )}
      </>
    ),
  };
}

function moveNotice(
  state: MoveState,
  onView: () => void,
  onOpenThere: (() => void) | undefined,
): ThreadNotice | undefined {
  const { result } = state;
  const view = { label: MOVE_COPY.viewMove, onPress: onView };
  const icon = "swap-horizontal-outline";
  if (state.uncertain)
    return {
      icon,
      label: MOVE_COPY.uncertainNotice,
      detail: MOVE_COPY.uncertainDetail,
      action: view,
    };
  if (result?.status === "pending")
    return {
      icon,
      label: MOVE_COPY.movingNotice(result.name),
      detail: MOVE_COPY.movingDetail,
      action: view,
    };
  if (result?.status !== "complete") return undefined;
  return {
    icon,
    label:
      result.continuedOn === undefined
        ? MOVE_COPY.moved(result.name)
        : MOVE_COPY.continuedOn(result.continuedOn),
    detail: MOVE_COPY.readOnly,
    action: onOpenThere === undefined ? view : { label: MOVE_COPY.openThere, onPress: onOpenThere },
  };
}
