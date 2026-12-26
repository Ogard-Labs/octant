import { messageSenderFrom, messageSenderOf } from "@octant/client-runtime/message-sender-words";
import { noteTypedComposerText, typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import {
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Pencil,
  TriangleAlert,
  X,
} from "../ui/icons";
import type { ThreadMessageQueueHoldReason } from "@octant/contracts";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { useMessageSenderTitle } from "../transcript/messageSenders";
import { SenderMessage } from "../transcript/SenderMessage";
import type { ThreadMessageQueue as QueueState } from "./useThreadMessageQueue";
import "./thread-message-queue.css";
import { InCardFoot, useQueueInCard } from "../composer/cardFoot";
import { useKeyboardHome } from "../composer/useKeyboardHome";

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

/** The room between the pill and the popover above it, from the button inside the pill. */
const PILL_POPOVER_OFFSET = 13;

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
   * A card that asks the person stands above the composer. The queue is then
   * the card's last row and folds to its one line with Show, so the foot of the
   * thread is the card and the composer, not four blocks stacked.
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
  // With no card to be a row of, the queue is one pill above the box, and its
  // messages stand in the pill's popover.
  const inCard = useQueueInCard();
  const [opened, setOpened] = useState(false);
  const waiting = queue.snapshot?.items.length ?? 0;
  useEffect(() => {
    if (waiting === 0 || inCard) setOpened(false);
  }, [waiting, inCard]);
  const keyboard = useKeyboardHome(".thread-message-queue__open");
  const senderTitle = useMessageSenderTitle();
  const focusEdit = useRef(false);
  const editLast = useRef<() => boolean>(() => false);
  editLast.current = () => {
    if (queueControlsDisabled(queue, connectionLost)) return false;
    const item = queue.snapshot?.items.findLast(isEditable);
    if (item === undefined) return false;
    focusEdit.current = true;
    if (!inCard) setOpened(true);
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
  const count =
    snapshot === undefined || (!held && snapshot.items.length === 0)
      ? undefined
      : snapshot.items.length === 0
        ? "Queue held"
        : // The count reads "in queue" folded, open and stopped alike
          // (maintainer decision, 2026-12-21); only a hold that needs action
          // says "held".
          `${String(snapshot.items.length)} ${snapshot.items.length === 1 ? "message" : "messages"} ${held && !stoppedHold ? "held" : "in queue"}`;
  const why =
    reason === undefined ? null : (
      <>
        {interrupted ? <span className="sr-only">Interrupted. </span> : null}
        {reason}
        {dispatching && holdReason !== "delivery-unknown"
          ? " Waiting for delivery confirmation."
          : null}
      </>
    );
  const unconfirmed = (queue.uncertain || !queue.available) && !quiet;
  const pauses = !held && movable.length > 1;
  const next = snapshot?.items[0];
  const nextSender =
    next === undefined ? undefined : messageSenderOf(next.sender, next.payload?.prompt);
  // While a card waits above the composer, the queue's line is the card's
  // last row; alone, the queue is a pill above the composer's box. Each waiting
  // message has its controls: in the pill's popover its own row,
  // in the card a person's bubble, dashed while it waits. Under a header of
  // their own the controls read as a form to fill in, and under the bubble they
  // floated apart from the message.
  const list = (
    <ol hidden={inCard && folded}>
      {snapshot?.items.map((item, index) => {
        const position = movable.findIndex((candidate) => candidate.messageId === item.messageId);
        const editable = isEditable(item);
        const edit = editing?.id === item.messageId ? editing : undefined;
        // Only mark this edit stale when the edited item itself changed or
        // became non-editable (steering/dispatched). Unrelated queue changes
        // (another item added, reordered, or popped) rebase onto the current
        // snapshot version on save.
        const editStale = edit !== undefined && (!editable || edit.itemRevision !== item.revision);
        const editScope = `queue-edit:${item.messageId}`;
        const attachments = item.payload?.attachmentIds?.length ?? 0;
        const prompt = item.payload?.prompt;
        const sender = messageSenderOf(item.sender, prompt);
        const move = async (offset: number, button: HTMLElement) => {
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
          const keyboard = button.matches(":focus-visible");
          await queue.change({ kind: "reorder", messageIds: ordered });
          if (!keyboard) return;
          // The keyboard stays on the message it moves, so pressing again moves
          // it on; at an end, on the way back.
          requestAnimationFrame(() => {
            const row = button.closest("li");
            const next = button.matches(":disabled")
              ? row?.querySelector<HTMLElement>(".thread-message-queue__move:enabled")
              : button;
            next?.focus();
          });
        };
        return (
          <li key={item.messageId} aria-label={`Queued message ${index + 1}`}>
            {edit !== undefined ? (
              <div className="thread-message-queue__edit">
                {editStale && (
                  <p role="status">
                    The queue changed while you were editing. Cancel and reopen this edit to review
                    the current message.
                  </p>
                )}
                <OctantTextarea
                  aria-label={`Edit queued message ${index + 1}`}
                  ref={(element) => {
                    // The keyboard follows into the field, from the button and
                    // from the composer's chord alike.
                    if (element === null || !focusEdit.current) return;
                    focusEdit.current = false;
                    element.focus();
                    element.setSelectionRange(element.value.length, element.value.length);
                  }}
                  value={edit.prompt}
                  maxLength={200000}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Escape") {
                      // Leaves the edit; the messages stay open round it.
                      event.preventDefault();
                      event.stopPropagation();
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
              <div
                className="thread-message-queue__bubble"
                {...(sender === undefined ? {} : { "data-sender": sender.kind })}
              >
                {/* A message somebody else wrote is the one line it is
                    everywhere else, at the left edge. */}
                {sender === undefined ? (
                  <p>{prompt ?? "Message content is unavailable."}</p>
                ) : (
                  <SenderMessage at={item.createdAt} prompt={prompt} sender={sender} />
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
                          {item.status === "dispatching" ? "Starting" : "Accepted on this computer"}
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
                        onClick={(event) => void move(-1, event.currentTarget)}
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
                        onClick={(event) => void move(1, event.currentTarget)}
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
                    onClick={() => {
                      focusEdit.current = true;
                      setEditing({
                        id: item.messageId,
                        prompt: item.payload?.prompt ?? "",
                        itemRevision: item.revision,
                      });
                    }}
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
                    onClick={() => void queue.change({ kind: "remove", messageId: item.messageId })}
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
  );
  return (
    <InCardFoot slot="queue">
      <section
        aria-label="Message queue"
        className="thread-message-queue"
        data-connection={quiet ? "lost" : "ok"}
        {...keyboard}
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
        {inCard ? (
          <>
            {count === undefined ? null : (
              <div
                className="thread-message-queue__state"
                data-held={held && !stoppedHold}
                data-stopped={stoppedHold}
              >
                <p role="status">
                  <strong>{count}</strong> {why}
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
                    // Resume answers a stop at the 28px of every answer. Pause
                    // queue stands at Show's 28px, one row at one height; in a
                    // card with no Show it stays at 24px.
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
            {message === undefined ? null : (
              <p className="thread-message-queue__note" role="status">
                {message}
              </p>
            )}
            {unconfirmed ? (
              <OctantButton
                type="button"
                size="sm"
                variant="outline"
                disabled={queue.busy}
                onClick={() => void queue.retry()}
              >
                Check queue
              </OctantButton>
            ) : null}
            {list}
          </>
        ) : count === undefined && message === undefined ? null : (
          <QueuePill
            action={
              unconfirmed ? (
                <OctantButton
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={queue.busy}
                  onClick={() => void queue.retry()}
                >
                  Check queue
                </OctantButton>
              ) : held ? (
                dispatching || missingContent ? (
                  <OctantButton
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled}
                    onClick={() => void queue.refresh()}
                  >
                    Check queue
                  </OctantButton>
                ) : (
                  <OctantButton
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled}
                    onClick={() => void queue.change({ kind: "resume" })}
                  >
                    {stoppedHold ? "Resume" : "Resume queue"}
                  </OctantButton>
                )
              ) : null
            }
            count={count}
            next={
              nextSender === undefined
                ? next?.payload?.prompt
                : messageSenderFrom(nextSender, senderTitle(nextSender))
            }
            onOpenChange={setOpened}
            open={opened}
            said={message ?? why}
            waiting={waiting > 0}
            warning={(held && !stoppedHold) || unconfirmed}
          >
            {waiting === 0 ? null : list}
            {pauses ? (
              <div className="thread-message-queue__pause">
                <OctantButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() => void queue.change({ kind: "pause" })}
                >
                  Pause queue
                </OctantButton>
              </div>
            ) : null}
          </QueuePill>
        )}
      </section>
    </InCardFoot>
  );
}

/** Whether a waiting message has something to say under its text. */
function hasFacts(item: QueueItem, attachments: number): boolean {
  return (
    attachments > 0 ||
    item.status !== "queued" ||
    item.steering === true ||
    item.waitsForNextTurn === true
  );
}

/**
 * The waiting messages as one line above the box, in the pill everything there
 * wears: how many wait and how the first begins, or why they are held with the
 * one control that goes on. Its chevron opens every message in full with all it
 * offers, over the page, so the box never moves for a queue of any length.
 */
function QueuePill(props: {
  readonly count: string | undefined;
  /** Whether any message stands in the popover. */
  readonly waiting: boolean;
  /** Why they wait, or what the last change came to; it stands before `next`. */
  readonly said: ReactNode;
  readonly next: string | undefined;
  readonly warning: boolean;
  readonly action: ReactNode;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  const { said } = props;
  const hasSaid = said !== null && said !== undefined;
  const Icon = props.warning ? TriangleAlert : Clock;
  // Towards where the messages open, and back while they stand there.
  const Chevron = props.open ? ChevronDown : ChevronUp;
  return (
    <div
      className="thread-pill composer-notice thread-message-queue__pill"
      data-tone={props.warning ? "warning" : "info"}
    >
      <Icon aria-hidden="true" size={16} />
      <div className="thread-pill__words">
        <span role="status">
          {props.count === undefined ? null : (
            <strong className="thread-pill__title">{props.count}</strong>
          )}{" "}
          {said}
        </span>
        {hasSaid || props.next === undefined ? null : ` ${props.next}`}
      </div>
      {props.action}
      <OctantPopover
        align="end"
        className="thread-message-queue__popup"
        initialFocus="popup"
        onOpenChange={props.onOpenChange}
        open={props.open}
        side="top"
        sideOffset={PILL_POPOVER_OFFSET}
        title="Message queue"
        trigger={<Chevron aria-hidden="true" size={16} />}
        triggerClassName="composer-notice__more thread-message-queue__open"
        triggerLabel={
          !props.waiting
            ? "Show the whole message"
            : props.open
              ? "Hide queued messages"
              : "Show queued messages"
        }
        triggerVariant="ghost"
      >
        <div className="thread-message-queue thread-message-queue--popup">
          {hasSaid ? <p className="thread-message-queue__said">{said}</p> : null}
          {props.children}
        </div>
      </OctantPopover>
    </div>
  );
}
