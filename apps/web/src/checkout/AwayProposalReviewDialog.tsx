import {
  coordinatorProposalApprovalBlock,
  coordinatorProposalPlaceFacts,
  coordinatorProposalHasPrerequisites,
  coordinatorProposalLevel,
  coordinatorProposalModel,
  type CoordinatorProposalEntry,
} from "@octant/client-runtime/coordinator-proposal-approval";
import type { ThreadWithCheckout } from "@octant/contracts";
import { accessLevelName, type PickerGroup } from "@octant/domain";
import { useId, useRef } from "react";
import { modelDisplayName } from "../providers/providerModelLabel";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";

/**
 * The review of a proposal for another Project than the coordinator's own. The
 * window prepares nothing there and offers no other checkout, so it shows what
 * the coordinator asked for. The host takes that Project's own checkout, base
 * branch and remote once the person approves.
 */
export function AwayProposalReviewDialog(props: {
  readonly heading: string;
  /** The proposal as the host lists it now; absent once it is decided. */
  readonly entry: CoordinatorProposalEntry | undefined;
  /** What the person opened. A newer version closes the approval until they look again. */
  readonly reviewed: CoordinatorProposalEntry;
  readonly coordinator: ThreadWithCheckout | undefined;
  readonly projectName: string;
  /** The models this window knows, for a proposal that names its model by id alone. */
  readonly providerGroups?: ReadonlyArray<PickerGroup> | undefined;
  /** Why the window can decide nothing now: another decision runs, or its list is old. */
  readonly waitingFor: string | undefined;
  readonly unresolved: boolean;
  readonly onApprove: (entry: CoordinatorProposalEntry) => void;
  readonly onClose: () => void;
}) {
  const { entry, reviewed, coordinator } = props;
  const titleId = useId();
  const reasonId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const { proposal } = reviewed;
  const asked =
    coordinator === undefined ? undefined : coordinatorProposalModel(proposal, coordinator);
  const model =
    asked === undefined || asked.name !== String(asked.modelId)
      ? asked?.name
      : modelDisplayName(props.providerGroups ?? [], asked);
  const waits = coordinatorProposalHasPrerequisites(reviewed);
  const held =
    entry === undefined || entry.proposalVersion !== reviewed.proposalVersion
      ? "The proposal changed. Close this and open it again."
      : props.unresolved
        ? "An earlier approval is unresolved. Inspect its thread first."
        : coordinator === undefined
          ? "The coordinator's thread is not in this window's list."
          : (coordinatorProposalApprovalBlock(entry) ?? props.waitingFor);
  return (
    <OctantDialog
      className="code-project-planner__review"
      initialFocus={cancel}
      label={props.heading}
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <OctantDialogHeader title={props.heading} titleId={titleId} />
      <div className="code-project-planner">
        <h3>{proposal.title}</h3>
        <p className="oct-row-detail">
          {[
            `Project: ${props.projectName}`,
            ...coordinatorProposalPlaceFacts(proposal),
            ...(model === undefined ? [] : [`Model: ${model}`]),
            `Access: ${accessLevelName(coordinatorProposalLevel(reviewed))}`,
          ].join(" · ")}
        </p>
        <p className="code-project-planner__intent">{proposal.intent}</p>
        <p className="oct-row-detail">
          {waits
            ? `The worker starts in ${props.projectName} once the work it waits for is done, in a worktree of its own.`
            : `The worker starts in ${props.projectName} in a worktree of its own, with this request as its first message.`}
        </p>
      </div>
      <OctantDialogFooter {...(held === undefined ? {} : { reason: held, reasonId })}>
        <OctantButton onClick={props.onClose} ref={cancel} type="button" variant="secondary">
          Cancel
        </OctantButton>
        <OctantButton
          {...(held === undefined ? {} : { "aria-describedby": reasonId })}
          disabled={held !== undefined}
          onClick={() => {
            if (entry === undefined) return;
            props.onApprove(entry);
            props.onClose();
          }}
          type="button"
        >
          {waits ? "Approve" : "Approve and start"}
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
