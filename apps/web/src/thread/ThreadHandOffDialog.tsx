import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadHandOffClient } from "@octant/client-runtime/thread-hand-off-client";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ThreadHandOffOutcome } from "@octant/contracts/thread-hand-off";
import { useId, useRef, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { handOffThread, threadHandOffMessage } from "./threadHandOff";

/**
 * The one way a thread is handed off, from its own menu and from its row's
 * alike: a dialog that says what is written before anything is, confirms with
 * Write hand-off, and keeps a refusal beside the answer that caused it. A row
 * once wrote the document at once and said so in a notice, so the same item
 * did two different things in two places.
 */
export function ThreadHandOffDialog(props: {
  readonly client: ThreadHandOffClient;
  readonly mode: ThreadRoute;
  readonly threadId: string;
  /**
   * False when the thread is known to sit outside a Project: the dialog then
   * offers the move in place of a hand-off the host would refuse. Unknown is
   * true; the host's refusal then reads in the dialog.
   */
  readonly inProject?: boolean;
  /** Present when the window can move this thread into a Project. */
  readonly onMoveToProject?: () => void;
  readonly onCancel: () => void;
  readonly onHandedOff: (outcome: Extract<ThreadHandOffOutcome, { kind: "handed-off" }>) => void;
}) {
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  // Chat calls a thread a conversation; Code and Work call it a thread.
  const noun = props.mode === THREAD_ROUTE.text ? "conversation" : "thread";
  const title = `Write a hand-off for this ${noun}?` as const;
  const inProject = props.inProject !== false;
  if (!inProject && props.onMoveToProject !== undefined) {
    return (
      <HandOffNeedsProject
        noun={noun}
        title={title}
        onCancel={props.onCancel}
        onMove={props.onMoveToProject}
      />
    );
  }
  const write = () => {
    if (pending) return;
    setPending(true);
    setRefusal(undefined);
    void (async () => {
      try {
        const outcome = await handOffThread(props.client, {
          mode: props.mode,
          threadId: props.threadId,
        });
        if (outcome.kind === "handed-off") props.onHandedOff(outcome);
        else setRefusal(threadHandOffMessage(outcome));
      } finally {
        setPending(false);
      }
    })();
  };
  return (
    <OctantConfirmDialog
      title={title}
      confirmLabel={pending ? "Writing…" : "Write hand-off"}
      pending={pending}
      confirmDisabled={!inProject}
      {...(refusal === undefined
        ? {}
        : { details: <OctantAlert tone="danger">{refusal}</OctantAlert> })}
      onCancel={props.onCancel}
      onConfirm={write}
    >
      {inProject
        ? `This ${noun}'s model writes a hand-off document: what it is about, what was done and what is left. It is kept as an artifact of the ${noun} and opens beside it, for whoever picks the work up.`
        : `A hand-off document is kept in the ${noun}'s Project. Move the ${noun} into a Project first.`}
    </OctantConfirmDialog>
  );
}

/**
 * Hand off for a thread outside a Project: the one step that leads on is
 * moving it into one, so focus starts there rather than on Cancel. Write
 * hand-off is offered once the thread is in a Project.
 */
function HandOffNeedsProject(props: {
  readonly noun: string;
  readonly title: string;
  readonly onCancel: () => void;
  readonly onMove: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const move = useRef<HTMLButtonElement>(null);
  return (
    <OctantDialog
      open
      label={props.title}
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocus={move}
      onClose={props.onCancel}
    >
      <OctantDialogHeader
        description={`A hand-off document is kept in the ${props.noun}'s Project. Move the ${props.noun} into a Project first.`}
        descriptionId={descriptionId}
        title={props.title}
        titleId={titleId}
      />
      <OctantDialogFooter>
        {/* Two looks: the way out ordinary and the one step that leads on
            solid. Write hand-off cannot be taken here, and the sentence above
            says what comes first; held beside them it was a grey third look. */}
        <OctantButton onClick={props.onCancel} type="button" variant="secondary">
          Cancel
        </OctantButton>
        <OctantButton ref={move} onClick={props.onMove} type="button">
          Move to Project…
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
