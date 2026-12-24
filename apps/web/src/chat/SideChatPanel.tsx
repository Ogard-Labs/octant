import type { ThreadMentionClient } from "@octant/client-runtime";
import type {
  ChatThreadId,
  MentionableThreadId,
  SideChatSidecar,
  ThreadMentionRequestId,
} from "@octant/contracts";
import { MessagesSquare, RefreshCw } from "../ui/icons";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useDockBarPlacement } from "../shell/dockBarControls";
import { ToolUnavailable, toolCannotOpen } from "../shell/ToolUnavailable";
import { OctantEmpty } from "../ui/base/OctantEmpty";

export interface SideChatPanelProps {
  /** The workspace thread this Side Chat asks about, if one is open. */
  readonly sourceThreadId?: MentionableThreadId;
  readonly sourceTitle?: string;
  readonly client?: ThreadMentionClient;
  /**
   * Renders the sidecar's ordinary Chat surface. The panel owns only the
   * sidecar's identity and lifecycle; the caller owns the Chat controller, so
   * the sidecar is a real Chat thread rather than a second chat implementation.
   */
  readonly renderSidecar: (
    sidecarThreadId: ChatThreadId,
    sidecar: SideChatSidecar,
    /**
     * What this Side Chat can read. The caller draws it only while the
     * conversation has no message: once there is one, the answers show what it
     * could read, and the notice would be a permanent line said twice.
     */
    notice: ReactNode,
  ) => ReactNode;
  /** Called with the host's sidecar so the shell can persist the tab identity. */
  readonly onSidecarOpened?: (sidecar: SideChatSidecar) => void;
  readonly requestId?: () => ThreadMentionRequestId;
}

type SideChatState =
  | { readonly kind: "idle" }
  | { readonly kind: "opening" }
  | { readonly kind: "open"; readonly sidecar: SideChatSidecar }
  | { readonly kind: "unavailable" };

/**
 * Side Chat tab surface.
 *
 * Side Chat is the dedicated ask-about lane for one source thread: a persisted
 * Chat-mode sidecar the host gets-or-creates. It is not a second orchestration
 * surface — it cannot steer, approve, or append to the source thread, and it
 * holds no Work or Code filesystem, shell, Git, or worktree authority even
 * when the source thread is Work or Code. The host lets it read the source's
 * conversation, state, and files through re-authorized read-only reads. Sidecar identity is entirely the
 * host's: this panel asks for it and renders whatever it is told, including
 * "unavailable" when the Open check fails.
 */
export function SideChatPanel(props: SideChatPanelProps) {
  const [state, setState] = useState<SideChatState>({ kind: "idle" });
  const [retryToken, setRetryToken] = useState(0);
  const requestIdRef = useRef(props.requestId ?? defaultRequestId);
  requestIdRef.current = props.requestId ?? defaultRequestId;
  const onSidecarOpenedRef = useRef(props.onSidecarOpened);
  onSidecarOpenedRef.current = props.onSidecarOpened;
  const client = props.client;
  const sourceThreadId = props.sourceThreadId;

  useEffect(() => {
    if (client === undefined || sourceThreadId === undefined) {
      setState({ kind: "idle" });
      return;
    }
    let cancelled = false;
    setState({ kind: "opening" });
    void (async () => {
      try {
        const opened = await client.openSideChat(requestIdRef.current(), sourceThreadId);
        if (cancelled) return;
        setState({ kind: "open", sidecar: opened.sidecar });
        onSidecarOpenedRef.current?.(opened.sidecar);
      } catch {
        if (!cancelled) {
          setState({ kind: "unavailable" });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, retryToken, sourceThreadId]);

  // Where a tile, the single row or the bottom panel's bar names the tool, the
  // header keeps what only this tool knows, what the chat is about, in the one
  // 32px row the thread menu stands in.
  const hosted = useDockBarPlacement() !== undefined;
  return (
    <section
      aria-label="Side Chat"
      className="side-chat"
      data-bar-hosted={hosted ? "true" : undefined}
    >
      {/* With no chat to be about anything, the pane is its state alone. */}
      {client === undefined || state.kind === "idle" || state.kind === "unavailable" ? null : (
        <header className="side-chat__header">
          <p className="side-chat__title">
            {hosted ? null : <MessagesSquare aria-hidden="true" size={16} />}
            <span>
              {hosted
                ? props.sourceTitle === undefined
                  ? "About this thread"
                  : `About ${props.sourceTitle}`
                : props.sourceTitle === undefined
                  ? "Side Chat"
                  : `Side Chat about ${props.sourceTitle}`}
            </span>
          </p>
        </header>
      )}
      {renderBody(state, props, () => setRetryToken((current) => current + 1))}
    </section>
  );
}

/**
 * What this Side Chat can read, said per source mode once the host has named
 * the source. A Chat thread has no files or checkout, so claiming them there
 * would promise answers the Side Chat cannot give.
 */
function sideChatNotice(sourceMode: SideChatSidecar["sourceMode"]): string {
  const limits = "It can read them but can\u2019t change, steer, or approve anything.";
  if (sourceMode === "code") {
    return `Ask about this thread: its conversation, changes, files, and agent results. ${limits}`;
  }
  if (sourceMode === "work") {
    return `Ask about this thread: its conversation, folder, files, and agent results. ${limits}`;
  }
  if (sourceMode === "chat") {
    return `Ask about this thread: its conversation and agent results. ${limits}`;
  }
  return `Ask about this thread. ${limits}`;
}

function renderBody(state: SideChatState, props: SideChatPanelProps, retry: () => void): ReactNode {
  if (props.client === undefined) {
    return (
      <ToolUnavailable
        reason="Side Chat is not available on this computer."
        title={toolCannotOpen("side-chat")}
        tool="side-chat"
      />
    );
  }
  if (state.kind === "idle") {
    return (
      <ToolUnavailable
        reason="Open a thread to ask about it here."
        title="Side Chat needs a thread"
        tool="side-chat"
      />
    );
  }
  if (state.kind === "opening") {
    return <OctantEmpty state="loading" title="Opening Side Chat" />;
  }
  if (state.kind === "unavailable") {
    return (
      <ToolUnavailable
        action={{ label: "Try again", onClick: retry, glyph: RefreshCw }}
        reason="This computer did not open a Side Chat for this thread."
        failed
        title={toolCannotOpen("side-chat")}
        tool="side-chat"
      />
    );
  }
  return props.renderSidecar(
    state.sidecar.sidecarThreadId,
    state.sidecar,
    <p className="side-chat__notice">{sideChatNotice(state.sidecar.sourceMode)}</p>,
  );
}

function defaultRequestId(): ThreadMentionRequestId {
  return crypto.randomUUID() as ThreadMentionRequestId;
}
