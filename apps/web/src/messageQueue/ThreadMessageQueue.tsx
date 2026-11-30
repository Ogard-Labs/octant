import { noteTypedComposerText, typedClaimFor } from "@octant/client-runtime/typed-composer-text";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  CirclePause,
  CornerDownLeft,
  Pencil,
  X,
} from "../ui/icons";
import type { ThreadMessageQueueHoldReason, ThreadMessageQueueSnapshot } from "@octant/contracts";
import { useId, useState } from "react";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import type { ThreadMessageQueue as QueueState } from "./useThreadMessageQueue";
import "./thread-message-queue.css";

const holdMessage: Readonly<Record<ThreadMessageQueueHoldReason, string>> = {
  paused: "The queue is paused.",
  "host-restart": "Octant restarted. The queue continues when it safely can, or resume it now.",
  "delivery-unknown": "Octant is checking whether the message started. It will not be sent twice.",
  "binding-changed": "Thread settings changed. Restore them, or remove and requeue the message.",
  "authority-revoked": "This window no longer has permission to continue the queue.",
  cancelled: "The last turn was stopped. Review the queue before resuming.",
  failed: "The last turn failed. Review the queue before resuming.",
  "thread-unavailable": "This thread is unavailable.",
  "content-unavailable": "A queued message cannot be read. Remove it and write it again.",
  "admission-refused":
    "This computer refused to start the message. Check the thread before resuming.",
};

const QUEUE_UNAVAILABLE = "The message queue is unavailable. Your draft stays here.";

export function ThreadMessageQueue({
  queue,
  showUnavailable = false,
  connectionLost = false,
}: {
  readonly queue: QueueState;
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
    readonly version: ThreadMessageQueueSnapshot["version"];
  }>();
  const detailsId = useId();
  const [expanded, setExpanded] = useState(false);
  const snapshot = queue.snapshot;
  if (
    queue.available &&
    !queue.busy &&
    queue.message === undefined &&
    snapshot?.items.length === 0 &&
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
      (snapshot.items.length === 0 && !snapshot.paused && snapshot.holdReason === undefined))
  )
    return null;
  const message = queue.message ?? (queue.available || quiet ? undefined : QUEUE_UNAVAILABLE);
  const disabled = quiet || !queue.available || queue.busy || queue.uncertain;
  const queued = snapshot?.items.filter((item) => item.status === "queued") ?? [];
  // A message the running turn's runtime is still considering keeps its place.
  const movable = queued.filter((item) => item.steering !== true);
  const held = snapshot !== undefined && (snapshot.paused || snapshot.holdReason !== undefined);
  const showHoldChip = held && queued.length > 0;
  const resume = () =>
    void queue.change({
      kind: "resume",
    });
  const resumes = snapshot !== undefined && held;
  return (
    <section
      aria-label="Message queue"
      className="thread-message-queue"
      data-connection={quiet ? "lost" : "ok"}
    >
      <div className="thread-message-queue__heading">
        <OctantButton
          type="button"
          variant="ghost"
          size="sm"
          className="thread-message-queue__toggle"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => setExpanded((value) => !value)}
        >
          <ChevronRight aria-hidden="true" data-icon="inline-start" />
          {snapshot === undefined
            ? "Message queue"
            : `${queued.length} queued${snapshot.items.length > queued.length ? ` · ${snapshot.items.length - queued.length} active` : ""}`}
          {/* The hold mark beside the count already says a paused queue is paused. */}
          {snapshot?.paused === true && !showHoldChip ? " · Paused" : ""}
        </OctantButton>
        {showHoldChip ? (
          <span className="thread-message-queue__hold" role="status">
            <CirclePause aria-hidden="true" size={14} />
            Follow-up paused
          </span>
        ) : null}
        {snapshot !== undefined && (
          // One control for the queue's flow. A chip with its own Resume once
          // stood above a "Resume queue" button, two answers to one question.
          <OctantButton
            type="button"
            variant={resumes ? "secondary" : "ghost"}
            size="sm"
            className="thread-message-queue__flow"
            aria-label={resumes ? "Resume queue" : "Pause queue"}
            disabled={disabled}
            onClick={() => (resumes ? resume() : void queue.change({ kind: "pause" }))}
          >
            {resumes ? "Resume" : "Pause"}
          </OctantButton>
        )}
      </div>
      {snapshot?.holdReason !== undefined && (
        <p className="thread-message-queue__note" role="status">
          {showHoldChip ? "" : "Queue held. "}
          {holdMessage[snapshot.holdReason]}
        </p>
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
          className="thread-message-queue__check"
          disabled={queue.busy}
          onClick={() => void queue.retry()}
        >
          Check queue
        </OctantButton>
      )}
      <ol id={detailsId} hidden={!expanded}>
        {snapshot?.items.map((item, index) => {
          const position = movable.findIndex((candidate) => candidate.messageId === item.messageId);
          const editable =
            item.status === "queued" && item.steering !== true && item.payload !== undefined;
          const edit = editing?.id === item.messageId ? editing : undefined;
          const editScope = `queue-edit:${item.messageId}`;
          const attachments = item.payload?.attachmentIds?.length ?? 0;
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
            <li
              key={item.messageId}
              aria-label={`Queued message ${index + 1}`}
              className="thread-message-queue__item"
            >
              <span aria-hidden="true" className="thread-message-queue__position">
                {index + 1}
              </span>
              <div className="thread-message-queue__body">
                {edit !== undefined ? (
                  <div className="thread-message-queue__edit">
                    {edit.version !== snapshot.version && (
                      <p className="thread-message-queue__note" role="status">
                        The queue changed while you were editing. Cancel and reopen this edit to
                        review the current message.
                      </p>
                    )}
                    <OctantTextarea
                      aria-label={`Edit queued message ${index + 1}`}
                      value={edit.prompt}
                      maxLength={200000}
                      onChange={(event) => {
                        // The person's own edit of a queued message claims typing
                        // as a composer does; opening it writes nothing.
                        noteTypedComposerText(editScope, event.currentTarget.value);
                        setEditing({ ...edit, prompt: event.currentTarget.value });
                      }}
                    />
                    <div className="thread-message-queue__edit-answers">
                      <OctantButton
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label="Cancel edit"
                        onClick={() => setEditing(undefined)}
                      >
                        Cancel
                      </OctantButton>
                      <OctantButton
                        type="button"
                        size="sm"
                        aria-label="Save message"
                        disabled={disabled || edit.version !== snapshot.version}
                        onClick={async () => {
                          if (
                            (await queue.change({
                              kind: "edit",
                              messageId: item.messageId,
                              prompt: edit.prompt,
                              ...typedClaimFor(editScope, edit.prompt),
                              expectedVersion: edit.version,
                            })) === "accepted"
                          )
                            setEditing(undefined);
                        }}
                      >
                        Save
                      </OctantButton>
                    </div>
                  </div>
                ) : (
                  <p className="thread-message-queue__prompt">
                    {item.payload?.prompt ?? "Message content is unavailable."}
                  </p>
                )}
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
              </div>
              {/* Every action keeps its place in every state, so the row under
                  the pointer never rearranges; one that cannot act is dimmed. */}
              <div className="thread-message-queue__actions" hidden={edit !== undefined}>
                <OctantIconButton
                  type="button"
                  size="icon-sm"
                  label={`Edit queued message ${index + 1}`}
                  title="Edit"
                  disabled={disabled || !editable}
                  onClick={() =>
                    setEditing({
                      id: item.messageId,
                      prompt: item.payload?.prompt ?? "",
                      version: snapshot.version,
                    })
                  }
                >
                  <Pencil aria-hidden="true" />
                </OctantIconButton>
                <OctantIconButton
                  type="button"
                  size="icon-sm"
                  label={`Move queued message ${index + 1} up`}
                  title="Move up"
                  disabled={disabled || !editable || position <= 0}
                  onClick={() => move(-1)}
                >
                  <ArrowUp aria-hidden="true" />
                </OctantIconButton>
                <OctantIconButton
                  type="button"
                  size="icon-sm"
                  label={`Move queued message ${index + 1} down`}
                  title="Move down"
                  disabled={disabled || !editable || position >= movable.length - 1}
                  onClick={() => move(1)}
                >
                  <ArrowDown aria-hidden="true" />
                </OctantIconButton>
                {snapshot.scope.mode === "chat" ? null : (
                  // Chat never steers; in Work and Code the message goes first
                  // and may steer the running turn where its runtime steers.
                  <OctantIconButton
                    type="button"
                    size="icon-sm"
                    label={`Send queued message ${index + 1} now`}
                    title="Send now"
                    disabled={disabled || !editable || held}
                    onClick={() =>
                      void queue.change({ kind: "send-now", messageId: item.messageId })
                    }
                  >
                    <CornerDownLeft aria-hidden="true" />
                  </OctantIconButton>
                )}
                <OctantIconButton
                  type="button"
                  size="icon-sm"
                  label={`Remove queued message ${index + 1}`}
                  title="Remove"
                  disabled={disabled || item.status !== "queued" || item.steering === true}
                  onClick={() => void queue.change({ kind: "remove", messageId: item.messageId })}
                >
                  <X aria-hidden="true" />
                </OctantIconButton>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
