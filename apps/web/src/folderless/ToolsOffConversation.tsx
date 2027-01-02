import type { FolderlessThreadView, FolderlessTurnId } from "@octant/contracts/folderless-threads";
import { OCTANT_HARNESS_OFF_FIXED_MODEL_MESSAGE } from "@octant/domain/octant-harness-policy";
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
import { ComposerNoticePill } from "../composer/ComposerNoticePill";
import { useComposerControlRegistry } from "../composer/composerControlShortcuts";
import { draftKeepNotices } from "../composer/draftKeepNotices";
import { isQuietLine } from "../composer/noticeOrder";
import { useComposerSendKeys } from "../composer/composerSendKey";
import { applyComposerCaret } from "../composer/composerThreadDraftStore";
import { octantHarnessOffNotices } from "../providers/octantHarnessOffWords";
import { useThreadHarnessOff } from "../providers/useThreadHarnessOff";
import { useThreadNotices } from "../shell/threadNotices";
import { LoadEarlierMessages } from "../transcript/LoadEarlierMessages";
import { MessageArticle, SenderMessage } from "../transcript/SenderMessage";
import { useThreadConnectionNotice } from "../transcript/ThreadConnectionNotice";
import { TranscriptWindow } from "../transcript/TranscriptWindow";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { ArrowUp, Lock, MessageCircle } from "../ui/icons";
import { resolvedContent } from "./folderlessReply";
import { folderlessTurnKey } from "./folderlessTranscriptWindow";
import { useFolderlessTurnSender } from "./folderlessTurnSender";
import type { FolderlessThreadController } from "./useFolderlessThreadController";

interface ToolsOffConversationProps {
  readonly controller: FolderlessThreadController;
  readonly view: FolderlessThreadView;
  readonly readOnly: boolean;
  readonly revealTurnId: FolderlessTurnId | undefined;
  readonly onTurnRevealed: (() => void) | undefined;
}

/** Only the text references the host committed belong in this conversation. */
export function ToolsOffConversation(props: ToolsOffConversationProps) {
  const { controller, view } = props;
  const { thread } = view;
  const disconnected = controller.status === "disconnected";
  const connection = useThreadConnectionNotice({
    connected: !disconnected,
    onRetry: controller.retry,
  });
  const said = useThreadNotices(String(thread.id));
  const news = connection === undefined ? said : [connection, ...said];
  const readOnly =
    props.readOnly ||
    controller.sendToolsOffTurn === undefined ||
    thread.lifecycle !== "active" ||
    thread.completedAt !== undefined ||
    thread.snooze !== undefined;
  // Neither can be changed in this conversation, so both are words, not controls.
  const facts = (
    <>
      <div className="composer-row__where">
        <span className="composer-place">
          <Lock aria-hidden="true" size={16} />
          <span>Tools off</span>
        </span>
      </div>
      <div className="composer-row__how">
        <span className="composer-place" title={thread.modelId}>
          <span className="sr-only">Fixed model </span>
          <span className="composer-mark__name">{thread.modelId}</span>
        </span>
      </div>
    </>
  );

  return (
    <section aria-label="Thread workspace" className="conversation-workspace">
      <h1 className="sr-only">{thread.title}</h1>
      <div className="conversation-workspace__conversation">
        <ToolsOffTranscript {...props} readOnly={readOnly} />
      </div>
      {readOnly ? (
        <>
          <ComposerNoticePill alone idPrefix="tools-off-read-only" notices={news} />
          <p className="thread-column oct-meta py-2">{`Tools off · ${thread.modelId} · Read only`}</p>
        </>
      ) : (
        <ToolsOffComposer controller={controller} news={news} view={view}>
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
  const senderOf = useFolderlessTurnSender();
  const contents = useMemo(
    () => new Map(shown.contents.map((content) => [String(content.contentId), content])),
    [shown.contents],
  );
  useEffect(() => {
    if (revealTurnId !== undefined && transcriptWindow?.windowed) void revealTurn(revealTurnId);
  }, [revealTurnId, revealTurn, transcriptWindow?.windowed]);

  if (shown.turns.length === 0) {
    return (
      <section aria-label="Conversation" className="conversation-transcript transcript-scroll">
        <div className="conversation-transcript__empty">
          <MessageCircle aria-hidden="true" className="text-muted-foreground" size={16} />
          <h2>No messages yet</h2>
        </div>
      </section>
    );
  }

  return (
    <TranscriptWindow
      ariaLabel="Conversation"
      className="conversation-transcript transcript-scroll"
      estimateSize={160}
      gap={20}
      followOutput={detached === undefined}
      itemKey={folderlessTurnKey}
      awaitingRefresh={transcriptWindow?.awaitingRefresh === true}
      items={shown.turns}
      itemTag="li"
      key={transcriptWindow?.shownRun}
      listClassName="conversation-transcript__turns thread-column"
      listLabel="Thread transcript"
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
          <div className="conversation-transcript__range-end thread-column">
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
        const sender = senderOf(shown.thread, turn, prompt);
        const attempt = turn.attempts.at(-1);
        const reply = attempt?.responseRefs[0];
        const pending = attempt?.outcome === "queued" || attempt?.outcome === "streaming";
        return (
          <div className="conversation-transcript__turn">
            <MessageArticle
              className={sender === undefined ? "turn-user" : "turn-sender"}
              label="Your message"
              sender={sender}
            >
              {sender === undefined ? (
                <div className="bubble">
                  <p>{prompt ?? "Message content is unavailable."}</p>
                </div>
              ) : (
                <SenderMessage at={turn.createdAt} prompt={prompt} sender={sender} />
              )}
            </MessageArticle>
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
                  sender !== undefined ||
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
  readonly controller: FolderlessThreadController;
  /** The connection and what happened in the thread, for the pill or the quiet line. */
  readonly news: ReadonlyArray<ComposerNoticeItem>;
  readonly view: FolderlessThreadView;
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
  const harnessOff = useThreadHarnessOff(view.thread.providerInstanceId, true) !== undefined;
  const disabled =
    harnessOff || sending || waiting || controller.status !== "ready" || !pendingDraft.trim();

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

  const passing = sending && !waiting ? "Sending…" : props.news.find(isQuietLine)?.text;
  const notices = [
    ...octantHarnessOffNotices(harnessOff ? OCTANT_HARNESS_OFF_FIXED_MODEL_MESSAGE : undefined),
    ...props.news.filter((notice) => !isQuietLine(notice)),
  ];
  const failure = error ?? controller.errorMessage;
  if (failure && controller.status !== "disconnected") {
    notices.push({
      key: "delivery",
      tone: "danger",
      title: "Message not confirmed",
      text: failure,
      action: (
        <OctantButton
          onClick={() => {
            setError(undefined);
            void controller.retry();
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          Reload conversation
        </OctantButton>
      ),
    });
  }
  notices.push(
    ...draftKeepNotices({
      stagedDropped: false,
      persistError: controller.draftPersistError,
    }),
  );
  return (
    <section
      aria-label="Thread composer"
      className="composer thread-composer folderless-composer thread-column composer--carded composer--follow-up"
    >
      <div className="composer-frame">
        {passing === undefined ? null : (
          <div className="composer-progress" role="status">
            <span className="composer-progress__line">{passing}</span>
          </div>
        )}
        <ComposerNoticePill idPrefix={noticeId} notices={notices} />
        <div className="thread-composer__surface">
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
          <div aria-label="How the thread runs" className="composer-row" id={factsId} role="group">
            {props.children}
          </div>
        </div>
      </div>
    </section>
  );
}
