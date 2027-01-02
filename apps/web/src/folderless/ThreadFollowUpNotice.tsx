import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { ThreadFollowUp, ThreadFollowUpCommand } from "@octant/contracts/folderless-threads";
import type { AggregateVersion } from "@octant/contracts/events";
import { OctantButton } from "../ui/base/OctantButton";

type CompleteFollowUpCommand = Extract<
  ThreadFollowUpCommand,
  { kind: typeof THREAD_COMMAND.text.completeFollowUp }
>;

export interface ThreadFollowUpNoticeProps {
  /** Authoritative, decoded follow-up aggregate version supplied by the caller. */
  readonly version: AggregateVersion;
  /** Authoritative, decoded follow-up state. Rendering it never acknowledges it. */
  readonly followUp?: ThreadFollowUp | undefined;
  readonly onComplete?: ((command: CompleteFollowUpCommand) => void) | undefined;
}

/** A follow-up the thread asked for, over the composer until the person completes it. */
export function ThreadFollowUpNotice({ followUp, onComplete, version }: ThreadFollowUpNoticeProps) {
  if (followUp?.state !== "open") return null;
  return (
    <section aria-label="Follow-up" className="thread-follow-up-notice">
      <p aria-label="Follow-up required" role="status">
        <span aria-hidden="true">◆</span> Follow-up required: {followUp.reason}
      </p>
      {onComplete === undefined ? null : (
        <OctantButton
          onClick={() =>
            onComplete({
              kind: THREAD_COMMAND.text.completeFollowUp,
              threadId: followUp.threadId,
              expectedVersion: version,
              acknowledgedThroughSequence: followUp.triggerSequence,
            })
          }
          type="button"
          variant="ghost"
        >
          Complete follow-up
        </OctantButton>
      )}
    </section>
  );
}
