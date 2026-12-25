import type { ChatThreadView, ChatTurnId } from "@octant/contracts/chat";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { ComposerNoticeCard } from "../composer/ComposerNoticeCard";
import { useComposerControlRegistry } from "../composer/composerControlShortcuts";
import { useComposerSendKeys } from "../composer/composerSendKey";
import { applyComposerCaret } from "../composer/composerThreadDraftStore";
import { LoadEarlierMessages } from "../transcript/LoadEarlierMessages";
import { ThreadConnectionNotice } from "../transcript/ThreadConnectionNotice";
import { TranscriptWindow } from "../transcript/TranscriptWindow";
import { OctantBadge } from "../ui/base/OctantBadge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { ArrowUp, Lock, MessageCircle } from "../ui/icons";
import { resolvedContent } from "./chatReply";
import { chatTurnKey } from "./chatTranscriptWindow";
import type { ChatController } from "./useChatController";

interface ToolsOffConversationProps {
  readonly controller: ChatController;
  readonly view: ChatThreadView;
  readonly readOnly: boolean;
  readonly revealTurnId: ChatTurnId | undefined;
  readonly onTurnRevealed: (() => void) | undefined;
}

/** Only the text references the host committed belong in this conversation. */
export function ToolsOffConversation(props: ToolsOffConversationProps) {
  const { controller, view } = props;
  const { thread } = view;
  const disconnected = controller.status === "disconnected";
  const readOnly =
    props.readOnly ||
    controller.sendToolsOffTurn === undefined ||
    thread.lifecycle !== "active" ||
    thread.completedAt !== undefined ||
    thread.snooze !== undefined;
  const facts = (
    <>
      <OctantBadge>Tools off</OctantBadge>
      <Lock aria-hidden="true" className="text-muted-foreground" size={12} />
      <span className="oct-meta truncate" title={thread.modelId}>
        <span className="sr-only">Fixed model </span>
        {thread.modelId}
      </span>
    </>
  );

  return (
    <section aria-label="Chat workspace" className="chat-workspace">
      <h1 className="sr-only">{thread.title}</h1>
      <ThreadConnectionNotice connected={!disconnected} onRetry={controller.retry} />
      <div className="chat-workspace__conversation">
        <ToolsOffTranscript {...props} readOnly={readOnly} />
      </div>
      {readOnly ? (
        <div className="thread-column composer-row">
          <div className="composer-row__leading">{facts}</div>
          <span className="oct-meta">Read only</span>
        </div>
      ) : (
        <ToolsOffComposer controller={controller} view={view}>
          {facts}
        </ToolsOffComposer>
      )}
    </section>
  );
}

function ToolsOffTranscript(props: ToolsOffConversationProps) {
  const { controller, revealTurnId, onTurnRevealed } = props;
  const { transcriptWindow, revealTurn } = controller;
  const detached = transcriptWindow?.detached;
  const shown = detached?.view ?? props.view;
  const page = detached ?? transcriptWindow;
  const contents = useMemo(
    () => new Map(shown.contents.map((content) => [String(content.contentId), content])),
    [shown.contents],
  );
  useEffect(() => {
    if (revealTurnId !== undefined && transcriptWindow?.windowed) void revealTurn(revealTurnId);
  }, [revealTurnId, revealTurn, transcriptWindow?.windowed]);

  if (shown.turns.length === 0) {
    return (
      <section aria-label="Conversation" className="chat-transcript transcript-scroll">
        <div className="chat-transcript__empty">
          <MessageCircle aria-hidden="true" className="text-muted-foreground" size={16} />
          <h2>No messages yet</h2>
        </div>
      </section>
    );
  }

  return (
    <TranscriptWindow
      ariaLabel="Conversation"
      className="chat-transcript transcript-scroll"
      estimateSize={160}
      gap={20}
      followOutput={detached === undefined}
      itemKey={chatTurnKey}
      awaitingRefresh={transcriptWindow?.awaitingRefresh === true}
      items={shown.turns}
      itemTag="li"
      key={transcriptWindow?.shownRun}
      listClassName="chat-transcript__turns thread-column"
      listLabel="Chat transcript"
      listTag="ol"
      restoreKey={shown.thread.id}
      role="region"
      {...(revealTurnId === undefined ? {} : { revealKey: revealTurnId })}
      {...(onTurnRevealed === undefined ? {} : { onRevealed: onTurnRevealed })}
      lead={
        page !== undefined && (detached !== undefined || transcriptWindow?.offerEarlier) ? (
          <div className="thread-column">
            <LoadEarlierMessages
              onLoad={controller.loadEarlier}
              state={page.hasEarlier ? page.earlier : "none-left"}
            />
          </div>
        ) : null
      }
      trail={
        detached === undefined ? null : (
          <div className="chat-transcript__range-end thread-column">
            {detached.hasLater ? (
              <OctantButton
                disabled={detached.later === "loading"}
                onClick={controller.loadLater}
                size="sm"
                type="button"
                variant="ghost"
              >
                {detached.later === "failed"
                  ? "Retry loading later messages"
                  : "Load later messages"}
              </OctantButton>
            ) : null}
            <OctantButton onClick={controller.jumpToLatest} size="sm" type="button" variant="ghost">
              Jump to latest
            </OctantButton>
          </div>
        )
      }
      renderItem={(turn) => {
        const prompt = resolvedContent(contents, turn.userMessageRef, "user")?.body;
        const attempt = turn.attempts.at(-1);
        const reply = attempt?.responseRefs[0];
        const pending = attempt?.outcome === "queued" || attempt?.outcome === "streaming";
        return (
          <div className="chat-transcript__turn">
            <article aria-label="Your message" className="turn-user">
              <div className="bubble">
                <p>{prompt ?? "Message content is unavailable."}</p>
              </div>
            </article>
            <article aria-label="Assistant reply" className="turn-agent">
              {attempt?.outcome === "completed" && reply !== undefined ? (
                <p className="whitespace-pre-wrap wrap-anywhere">
                  {resolvedContent(contents, reply, "assistant")?.body ?? "Reply unavailable."}
                </p>
              ) : pending ? (
                <p className="oct-meta" role="status">
                  Waiting for a reply…
                </p>
              ) : (
                <p className="oct-meta" role="status">
                  {attempt?.outcome === "cancelled"
                    ? "The reply was cancelled."
                    : "No reply was received."}
                  {props.readOnly ||
                  prompt === undefined ||
                  controller.pendingDraft !== "" ? null : (
                    <OctantButton
                      onClick={() => controller.setPendingDraft(prompt, prompt.length)}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Copy to draft
                    </OctantButton>
                  )}
                </p>
              )}
            </article>
          </div>
        );
      }}
    />
  );
}

// The ordinary composer mounts the context meter, suggestions, subagents and
// attachment handlers. Use its visual primitives with a plain textarea here.
function ToolsOffComposer(props: {
  readonly controller: ChatController;
  readonly view: ChatThreadView;
  readonly children: ReactNode;
}) {
  const { controller, view } = props;
  const { pendingDraft, sendToolsOffTurn } = controller;
  const input = useRef<HTMLTextAreaElement>(null);
  const registry = useComposerControlRegistry(input);
  useEffect(
    () =>
      registry.register("type", (key) => {
        const field = input.current;
        if (!field || field.selectionStart !== field.selectionEnd) return false;
        field.focus({ preventScroll: true });
        if (document.activeElement !== field) return false;
        field.setRangeText(key, field.selectionStart, field.selectionEnd, "end");
        controller.setPendingDraft(field.value, field.selectionStart);
        return true;
      }),
    [registry, controller],
  );
  const initialCaret = useRef(controller.pendingDraftCaret);
  useLayoutEffect(() => {
    applyComposerCaret(input.current, initialCaret.current, input.current?.value.length ?? 0);
  }, []);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const noticeId = useId();
  const factsId = useId();
  const keys = useComposerSendKeys();
  const latest = view.turns.at(-1)?.attempts.at(-1);
  const waiting = latest?.outcome === "queued" || latest?.outcome === "streaming";
  const disabled = sending || waiting || controller.status !== "ready" || !pendingDraft.trim();

  async function send() {
    if (disabled || sendToolsOffTurn === undefined) return;
    setError(undefined);
    setSending(true);
    input.current?.focus();
    try {
      if (!(await sendToolsOffTurn())) {
        setError(controller.lastExecuteError.current ?? "Octant could not confirm delivery.");
      }
    } finally {
      setSending(false);
    }
  }

  const notices: ComposerNoticeItem[] = [];
  const failure = error ?? controller.errorMessage;
  if (failure && controller.status !== "disconnected") {
    notices.push({
      key: "delivery",
      tone: "danger",
      text: failure,
      action: (
        <OctantButton
          onClick={() => {
            setError(undefined);
            void controller.retry();
          }}
          size="sm"
          type="button"
          variant="outline"
        >
          Reload conversation
        </OctantButton>
      ),
    });
  }
  if (controller.draftPersistError) {
    notices.push({ key: "draft", tone: "warning", text: controller.draftPersistError });
  }
  return (
    <section
      aria-label="Chat composer"
      className="composer thread-composer chat-composer thread-column composer--carded composer--follow-up"
    >
      <div className="composer-frame">
        {sending && !waiting ? (
          <div className="composer-progress" role="status">
            <span className="composer-progress__line">Sending…</span>
          </div>
        ) : null}
        <ComposerNoticeCard idPrefix={noticeId} notices={notices} />
        <div className="thread-composer__surface" data-shape="box">
          <div className="composer-field">
            <div className="composer-field__prompt">
              <OctantTextarea
                aria-describedby={factsId}
                aria-label="Message"
                className="composer-input"
                onChange={({ currentTarget }) =>
                  controller.setPendingDraft(currentTarget.value, currentTarget.selectionStart)
                }
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onKeyDown={(event) => {
                  if (keys.intentOf(event, pendingDraft) === undefined) return;
                  event.preventDefault();
                  if (!event.repeat) void send();
                }}
                onPaste={(event) => {
                  if (event.clipboardData.files.length === 0) return;
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onSelect={({ currentTarget }) =>
                  controller.setPendingDraftCaret(currentTarget.selectionStart)
                }
                placeholder="Reply…"
                ref={input}
                rows={1}
                value={pendingDraft}
              />
            </div>
          </div>
          <div className="composer-row chat-composer__bar">
            <div className="composer-row__leading" id={factsId}>
              {props.children}
            </div>
            <div className="composer-actions chat-composer__actions">
              <div className="composer-field__actions">
                <OctantButton
                  aria-label="Send message"
                  disabled={disabled}
                  onClick={() => void send()}
                  size="icon"
                  type="button"
                >
                  <ArrowUp aria-hidden="true" size={16} />
                </OctantButton>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
