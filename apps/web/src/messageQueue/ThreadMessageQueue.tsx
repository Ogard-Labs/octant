import {
  messageSenderFrom,
  messageSenderOf,
  messageSenderText,
  messageSenderThreadId,
} from "@octant/client-runtime/message-sender-words";
import { noteTypedComposerText, typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import { ArrowUp, ChevronDown, ChevronRight, ChevronUp, Pencil, X } from "../ui/icons";
import type { ThreadMessageQueueHoldReason } from "@octant/contracts";
import type { MessageSender } from "@octant/contracts/message-sender";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { LazyThreadReferenceChip } from "../threadReferences/LazyThreadReferenceChip";
import { useThreadReferences } from "../threadReferences/useThreadReferences";
import { listedMessageThread, useMessageSenderTitle } from "../transcript/messageSenders";
import type { ThreadMessageQueue as QueueState } from "./useThreadMessageQueue";
import "./thread-message-queue.css";
import { InCardFoot } from "../composer/cardFoot";

const OptionalQuestion = lazy(() => import("./OptionalQuestion"));

const holdMessage: Readonly<Record<ThreadMessageQueueHoldReason, string>> = {
  paused: "The queue is paused.",
  "host-restart":
    "Octant restarted. The queue continues when it safely can, or choose Resume queue.",
  "delivery-unknown": "Octant is checking whether the message started. It will not be sent twice.",
  "binding-changed":
    "Settings changed since these were written. Change them back and choose Resume queue, or remove the messages and send them again.",
  "authority-revoked": "This window no longer has permission to continue the queue.",
  cancelled: "Nothing is sent until you resume.",
  failed: "The last turn failed. Check the messages, then choose Resume queue.",
  "thread-unavailable": "This thread is unavailable.",
  "content-unavailable": "A queued message cannot be read. Remove it and write it again.",
  "admission-refused":
    "This computer refused to start the message. Check the thread, then choose Resume queue.",
};

const QUEUE_UNAVAILABLE = "The message queue is unavailable. Your draft stays here.";

type QueueItem = NonNullable<QueueState["snapshot"]>["items"][number];

/** Whether a queue's controls answer now; the same test its buttons use. */
function queueControlsDisabled(queue: QueueState, connectionLost: boolean): boolean {
  const quiet = connectionLost && !queue.uncertain;
  return quiet || !queue.available || queue.busy || queue.uncertain;
}

function isEditable(item: QueueItem): boolean {
  return item.status === "queued" && item.steering !== true && item.payload !== undefined;
}

/**
 * Who sent a waiting message that is not the person's, over its words. The
 * name opens the thread it came from, where this window lists it.
 */
function QueuedFrom(props: { readonly sender: MessageSender }) {
  const { sender } = props;
  const title = useMessageSenderTitle()(sender);
  const threadId = messageSenderThreadId(sender);
  const references = useThreadReferences();
  const listed = listedMessageThread(references, { kind: sender.kind, threadId });
  // An agent on another computer names its own thread, so that id never opens one here.
  const claimed =
    sender.kind === "computer" && threadId !== undefined && references.find(threadId) !== undefined;
  if (sender.kind === "wake" || threadId === undefined || listed === undefined || claimed)
    return <p className="oct-meta">{messageSenderFrom(sender, title)}</p>;
  return (
    <p className="oct-meta">
      Message from <LazyThreadReferenceChip look="link" threadId={threadId} title={title} />
    </p>
  );
}

/**
 * The first queued message its Send now button could send, for the chord that
 * sends it from the composer.
 */
export function queuedMessageToSendNow(
  queue: QueueState,
  connectionLost = false,
): string | undefined {
  const snapshot = queue.snapshot;
  if (snapshot === undefined) return undefined;
  if (snapshot.paused || snapshot.holdReason !== undefined) return undefined;
  if (queueControlsDisabled(queue, connectionLost)) return undefined;
  return snapshot.items.find(isEditable)?.messageId;
}

export function ThreadMessageQueue({
  queue,
  showUnavailable = false,
  connectionLost = false,
  interrupted = false,
  stopped = false,
  onRegisterEditLast,
  foldUnderCard = false,
}: {
  readonly queue: QueueState;
  /**
   * A card that asks the person stands above the composer. The queue then
   * folds to its one line with Show, so the foot of the thread is the card
   * and the composer, not four blocks stacked.
   */
  readonly foldUnderCard?: boolean;
  readonly interrupted?: boolean;
  /**
   * The person stopped the last turn, or it still runs here and its end has
   * not arrived. The host may hold the queue as failed then; a stop the person
   * asked for is not a failure, so the queue only says it waits.
   */
  readonly stopped?: boolean;
  /**
   * Hands the host a way to open Edit on the last editable queued message, for
   * the composer's chord; it answers whether one opened.
   */
  readonly onRegisterEditLast?: ((editLast: (() => boolean) | undefined) => void) | undefined;
  readonly showUnavailable?: boolean;
  /**
   * The thread already says its host connection is lost. The queue then only
   * dims and disables its controls: repeating the loss here made one condition
   * read as several. A queue change still waiting on confirmation is the
   * queue's own news and keeps speaking.
   */
  readonly connectionLost?: boolean;
}) {
  const [editing, setEditing] = useState<{
    readonly id: string;
    readonly prompt: string;
    readonly itemRevision: number;
  }>();
  const [unfolded, setUnfolded] = useState(false);
  useEffect(() => {
    if (!foldUnderCard) setUnfolded(false);
  }, [foldUnderCard]);
  const focusEdit = useRef(false);
  const editLast = useRef<() => boolean>(() => false);
  editLast.current = () => {
    if (queueControlsDisabled(queue, connectionLost)) return false;
    const item = queue.snapshot?.items.findLast(isEditable);
    if (item === undefined) return false;
    focusEdit.current = true;
    setEditing({
      id: item.messageId,
      prompt: item.payload?.prompt ?? "",
      itemRevision: item.revision,
    });
    return true;
  };
  useEffect(() => {
    if (onRegisterEditLast === undefined) return;
    onRegisterEditLast(() => editLast.current());
    return () => onRegisterEditLast(undefined);
  }, [onRegisterEditLast]);
  const snapshot = queue.snapshot;
  if (
    queue.available &&
    !queue.busy &&
    queue.message === undefined &&
    snapshot?.items.length === 0 &&
    snapshot.question === undefined &&
    !snapshot.paused &&
    snapshot.holdReason === undefined &&
    !queue.uncertain
  )
    return null;
  const quiet = connectionLost && !queue.uncertain;
  if (!showUnavailable && snapshot === undefined) return null;
  // Nothing queued and nothing held leaves nothing to dim.
  if (
    quiet &&
    (snapshot === undefined ||
      (snapshot.items.length === 0 &&
        snapshot.question === undefined &&
        !snapshot.paused &&
        snapshot.holdReason === undefined))
  )
    return null;
  const message = queue.message ?? (queue.available || quiet ? undefined : QUEUE_UNAVAILABLE);
  const disabled = queueControlsDisabled(queue, connectionLost);
  const queued = snapshot?.items.filter((item) => item.status === "queued") ?? [];
  // A message the running turn's runtime is still considering keeps its place.
  const movable = queued.filter((item) => item.steering !== true);
  const held = snapshot !== undefined && (snapshot.paused || snapshot.holdReason !== undefined);
  const dispatching = snapshot?.items.some((item) => item.status === "dispatching") === true;
  const holdReason = snapshot?.holdReason ?? (snapshot?.paused === true ? "paused" : undefined);
  // The host must read every item before resuming. Removing an unreadable
  // message leaves the hold in place until the person chooses to resume.
  const missingContent = snapshot?.items.some((item) => item.payload === undefined) === true;
  const stoppedHold = holdReason === "cancelled" || (stopped && holdReason === "failed");
  const foldable =
    foldUnderCard && !held && editing === undefined && (snapshot?.items.length ?? 0) > 0;
  const folded = foldable && !unfolded;
  const reason =
    holdReason === "content-unavailable" && !missingContent
      ? "A message was unreadable. Check the others, then choose Resume queue."
      : holdReason === undefined
        ? undefined
        : stoppedHold
          ? holdMessage.cancelled
          : holdMessage[holdReason];
  // While a card waits above the composer, the queue's line is the card's
  // last row; alone, the queue stays above the composer's box.
  return (
    <InCardFoot slot="queue">
      <section
        aria-label="Message queue"
        className="thread-message-queue"
        data-connection={quiet ? "lost" : "ok"}
      >
        {snapshot?.question === undefined ? null : (
          <Suspense fallback={null}>
            <OptionalQuestion
              key={snapshot.question.id}
              offer={snapshot.question}
              mode={snapshot.scope.mode}
              disabled={disabled}
              change={queue.change}
            />
          </Suspense>
        )}
        {snapshot !== undefined && (held || snapshot.items.length > 0) && (
          <div
            className="thread-message-queue__state"
            data-held={held && !stoppedHold}
            data-stopped={stoppedHold}
          >
            <p role="status">
              <strong>
                {/* The count reads "in queue" folded, open and stopped alike
                    (maintainer decision, 2026-12-21); only a hold that needs
                    action says "held". */}
                {snapshot.items.length === 0
                  ? "Queue held"
                  : `${snapshot.items.length} ${snapshot.items.length === 1 ? "message" : "messages"} ${held && !stoppedHold ? "held" : "in queue"}`}
              </strong>{" "}
              {reason !== undefined && (
                <>
                  {interrupted ? <span className="sr-only">Interrupted. </span> : null}
                  {reason}
                  {dispatching && holdReason !== "delivery-unknown"
                    ? " Waiting for delivery confirmation."
                    : null}
                </>
              )}
            </p>
            {held && (dispatching || missingContent) ? (
              queue.available &&
              !queue.uncertain && (
                <OctantButton
                  type="button"
                  variant="solid"
                  size="sm"
                  disabled={disabled}
                  onClick={() => void queue.refresh()}
                >
                  Check queue
                </OctantButton>
              )
            ) : held || movable.length > 1 ? (
              <OctantButton
                type="button"
                variant={stoppedHold ? "outline" : held ? "solid" : "ghost"}
                // Resume answers a stop at the 28px of every answer. In the
                // card's line Pause queue stands at Show's 28px, one row at one
                // height; above the composer, with no card, it stays at 24px.
                size={held || foldUnderCard ? "default" : "sm"}
                disabled={disabled}
                onClick={() => void queue.change({ kind: held ? "resume" : "pause" })}
              >
                {stoppedHold ? "Resume" : held ? "Resume queue" : "Pause queue"}
              </OctantButton>
            ) : null}
            {foldable ? (
              // The card's quiet disclosure at the 28px of its answers, its
              // chevron turning as every disclosure's does (maintainer
              // decision, 2026-12-21): bare grey text at 24px read as a label.
              <OctantButton
                aria-expanded={!folded}
                aria-label={folded ? "Show queued messages" : "Hide queued messages"}
                type="button"
                variant="ghost"
                onClick={() => setUnfolded(folded)}
              >
                <ChevronRight
                  aria-hidden="true"
                  className="shrink-0 [[aria-expanded=true]>&]:rotate-90"
                  data-icon="inline-start"
                />
                {folded ? "Show" : "Hide"}
              </OctantButton>
            ) : null}
          </div>
        )}
        {message !== undefined && (
          <p className="thread-message-queue__note" role="status">
            {message}
          </p>
        )}
        {(queue.uncertain || !queue.available) && !quiet && (
          <OctantButton
            type="button"
            size="sm"
            variant="outline"
            disabled={queue.busy}
            onClick={() => void queue.retry()}
          >
            Check queue
          </OctantButton>
        )}
        {/* Each waiting message stands where it will be sent: a person's bubble
          at the end of the thread, dashed while it waits, its controls inside
          it. Listed in a panel with a header they read as a form to fill in;
          under the bubble the controls floated apart from the message. */}
        <ol hidden={folded}>
          {snapshot?.items.map((item, index) => {
            const position = movable.findIndex(
              (candidate) => candidate.messageId === item.messageId,
            );
            const editable = isEditable(item);
            const edit = editing?.id === item.messageId ? editing : undefined;
            // Only mark this edit stale when the edited item itself changed or
            // became non-editable (steering/dispatched). Unrelated queue changes
            // (another item added, reordered, or popped) rebase onto the current
            // snapshot version on save.
            const editStale =
              edit !== undefined && (!editable || edit.itemRevision !== item.revision);
            const editScope = `queue-edit:${item.messageId}`;
            const attachments = item.payload?.attachmentIds?.length ?? 0;
            const prompt = item.payload?.prompt;
            const sender = messageSenderOf(item.sender, prompt);
            const words = sender === undefined ? prompt : messageSenderText(sender, prompt);
            const move = (offset: number) => {
              const ids = movable.map((entry) => entry.messageId);
              const other = ids[position + offset];
              if (other === undefined) return;
              ids[position + offset] = item.messageId;
              ids[position] = other;
              let queuedIndex = 0;
              const ordered = snapshot.items.map((entry) =>
                entry.status === "queued" && entry.steering !== true
                  ? (ids[queuedIndex++] ?? entry.messageId)
                  : entry.messageId,
              );
              void queue.change({ kind: "reorder", messageIds: ordered });
            };
            return (
              <li key={item.messageId} aria-label={`Queued message ${index + 1}`}>
                {edit !== undefined ? (
                  <div className="thread-message-queue__edit">
                    {editStale && (
                      <p role="status">
                        The queue changed while you were editing. Cancel and reopen this edit to
                        review the current message.
                      </p>
                    )}
                    <OctantTextarea
                      aria-label={`Edit queued message ${index + 1}`}
                      ref={(element) => {
                        // Opened from the composer's chord: the keyboard follows.
                        if (element === null || !focusEdit.current) return;
                        focusEdit.current = false;
                        element.focus();
                      }}
                      value={edit.prompt}
                      maxLength={200000}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) return;
                        if (event.key === "Escape") {
                          event.preventDefault();
                          setEditing(undefined);
                          return;
                        }
                        if (
                          event.key === "Enter" &&
                          (event.metaKey || event.ctrlKey) &&
                          !disabled &&
                          !editStale
                        ) {
                          event.preventDefault();
                          void queue
                            .change({
                              kind: "edit",
                              messageId: item.messageId,
                              prompt: edit.prompt,
                              ...typedClaimFor(editScope, edit.prompt),
                              expectedVersion: snapshot.version,
                            })
                            .then((outcome) => {
                              if (outcome === "accepted") setEditing(undefined);
                            });
                        }
                      }}
                      onChange={(event) => {
                        // The person's own edit of a queued message claims typing
                        // as a composer does; opening it writes nothing.
                        noteTypedComposerText(editScope, event.currentTarget.value);
                        setEditing({ ...edit, prompt: event.currentTarget.value });
                      }}
                    />
                    <div className="thread-message-queue__actions">
                      <OctantButton
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditing(undefined)}
                      >
                        Cancel edit
                      </OctantButton>
                      <OctantButton
                        type="button"
                        size="sm"
                        disabled={disabled || editStale}
                        onClick={async () => {
                          if (
                            (await queue.change({
                              kind: "edit",
                              messageId: item.messageId,
                              prompt: edit.prompt,
                              ...typedClaimFor(editScope, edit.prompt),
                              expectedVersion: snapshot.version,
                            })) === "accepted"
                          )
                            setEditing(undefined);
                        }}
                      >
                        Save message
                      </OctantButton>
                    </div>
                  </div>
                ) : (
                  <div className="thread-message-queue__bubble">
                    {sender === undefined ? null : <QueuedFrom sender={sender} />}
                    {sender?.textNotKept === true ? null : (
                      <p>{words ?? "Message content is unavailable."}</p>
                    )}
                    {/* A row under the text only when it has words to say: what
                        the message waits on, and Send now. */}
                    {!hasFacts(item, attachments) && (held || item.steering === true) ? null : (
                      <div className="thread-message-queue__actions">
                        <p className="thread-message-queue__facts">
                          {attachments > 0 && (
                            <span>
                              {attachments} {attachments === 1 ? "attachment" : "attachments"}
                            </span>
                          )}
                          {item.status !== "queued" && (
                            <span role="status">
                              {item.status === "dispatching"
                                ? "Starting"
                                : "Accepted on this computer"}
                            </span>
                          )}
                          {item.status === "queued" && item.steering === true && (
                            <span role="status">Sending into the running turn</span>
                          )}
                          {item.status === "queued" && item.waitsForNextTurn === true && (
                            <span>Waits for the next turn</span>
                          )}
                        </p>
                        {held || item.steering === true ? null : (
                          // The message goes first and may steer the running turn
                          // where its runtime steers (maintainer decision,
                          // 2026-12-13, for Chat). One already going into the
                          // running turn offers no Send now: the two read as
                          // contradicting each other.
                          <OctantButton
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-label={`Send queued message ${index + 1} now`}
                            disabled={disabled || !editable}
                            onClick={() =>
                              void queue.change({ kind: "send-now", messageId: item.messageId })
                            }
                          >
                            <ArrowUp aria-hidden="true" />
                            Send now
                          </OctantButton>
                        )}
                      </div>
                    )}
                    {/* Beside the bubble's first line at its leading edge, shown
                        on hover and keyboard focus over room kept for them:
                        inside the bubble they gave a one-line message a second
                        line, and under it they read as the next message's. */}
                    <div className="thread-message-queue__tools">
                      {/* One waiting message has no order to change. */}
                      {snapshot.items.length > 1 && (
                        <>
                          <OctantButton
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Move queued message ${index + 1} up`}
                            className="thread-message-queue__move"
                            title="Move up"
                            disabled={disabled || !editable || position <= 0}
                            onClick={() => move(-1)}
                          >
                            <ChevronUp aria-hidden="true" />
                          </OctantButton>
                          <OctantButton
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Move queued message ${index + 1} down`}
                            className="thread-message-queue__move"
                            title="Move down"
                            disabled={disabled || !editable || position >= movable.length - 1}
                            onClick={() => move(1)}
                          >
                            <ChevronDown aria-hidden="true" />
                          </OctantButton>
                        </>
                      )}
                      <OctantButton
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Edit queued message ${index + 1}`}
                        title="Edit"
                        disabled={disabled || !editable}
                        onClick={() =>
                          setEditing({
                            id: item.messageId,
                            prompt: item.payload?.prompt ?? "",
                            itemRevision: item.revision,
                          })
                        }
                      >
                        <Pencil aria-hidden="true" />
                      </OctantButton>
                      <OctantButton
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Remove queued message ${index + 1}`}
                        title="Remove"
                        disabled={disabled || item.status !== "queued" || item.steering === true}
                        onClick={() =>
                          void queue.change({ kind: "remove", messageId: item.messageId })
                        }
                      >
                        <X aria-hidden="true" />
                      </OctantButton>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </InCardFoot>
  );
}

type QueuedItem = NonNullable<QueueState["snapshot"]>["items"][number];

/** Whether a waiting message has something to say under its text. */
function hasFacts(item: QueuedItem, attachments: number): boolean {
  return (
    attachments > 0 ||
    item.status !== "queued" ||
    item.steering === true ||
    item.waitsForNextTurn === true
  );
}
