import type { CodePlannerCommand, ProjectId } from "@octant/contracts";
import {
  coordinatorProposalApprovalBlock,
  coordinatorProposalPlaceFacts,
  coordinatorProposalResumable,
  declineCoordinatorProposalBatch,
  resumeCoordinatorProposal,
} from "@octant/client-runtime/coordinator-proposal-approval";
import { useState } from "react";
import { onFirstPress } from "../ui/base/AskAnswer";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { RefreshCw } from "../ui/icons";
import type { CodeOverviewProps } from "./CodeOverview";
import { approveAsProposed } from "./approveAsProposed";
import { proposalDestination } from "./proposalDestination";
import type { PlannerProposalReview } from "./plannerProposalCreation";
import { readPlannerAttempt } from "./plannerProposalAttempt";
import {
  PlannerProposalReviewDialog,
  usePlannerState,
  type PlannerState,
} from "./plannerProposalReview";

const BOARD_SURVEY_RULE =
  "Choose one thread to survey this Project's board. Its workers need your approval even when you choose Start without asking.";

type PlannerProps = Extract<CodeOverviewProps, { readonly projectId: ProjectId }>;

/** The person reviews one Project's designation and proposals. Every write retains its server version. */
export function CodeProjectPlanner(props: PlannerProps) {
  const planner = usePlannerState({
    controller: props.controller,
    projectId: props.projectId,
  });
  return <CodeProjectPlannerSection {...props} planner={planner} />;
}

/**
 * The Coordinator and workers row reads the same state so it can count pending
 * proposals while this section is closed.
 */
export function CodeProjectPlannerSection({
  planner: plannerState,
  headingLevel,
  ...props
}: PlannerProps & {
  readonly planner: PlannerState;
  readonly headingLevel?: 4;
}) {
  const { client } = props.controller;
  const Heading = headingLevel === 4 ? "h4" : "h2";
  // Keep a proposal's title one level below the Proposals heading in either view.
  const ProposalHeading = headingLevel === 4 ? "h5" : "h3";
  const { ready, view, current, busy, notice, refresh, mutate } = plannerState;
  const failure = plannerState.failure;
  const [chosen, choose] = useState<string>();
  const [review, setReview] = useState<PlannerProposalReview>();
  const threads = (props.controller.bootstrap?.threads ?? []).filter(
    (thread) =>
      !props.controller.bootstrap?.projectConversationIds?.includes(thread.id) &&
      thread.coordinatorThreadId === undefined &&
      String(thread.projectId) === String(props.projectId) &&
      thread.lifecycle !== "archived",
  );
  const selected = threads.find((thread) => String(thread.id) === chosen) ?? threads[0];
  const designation = (command: CodePlannerCommand) =>
    mutate(async () => {
      if (client.executePlanner === undefined)
        return {
          status: "refused",
          message: "This computer can't change which thread surveys the board.",
        };
      return client.executePlanner(command);
    });
  if (!plannerState.supported) return null;
  const disabled = !current || busy || props.creating === true;
  const activePlanner =
    view?.designation.kind === "designated" ? view.designation.plannerThreadId : undefined;
  const planner = threads.find((thread) => String(thread.id) === String(activePlanner));
  const proposals = [...(view?.proposals ?? [])]
    .sort(
      (a, b) =>
        Number(b.proposal.status === "pending") - Number(a.proposal.status === "pending") ||
        b.proposal.proposedAt.localeCompare(a.proposal.proposedAt),
    )
    .slice(0, 50);
  return (
    <section aria-label="Board survey and proposals" className="code-project-planner">
      <header className="code-project-overview__section-header">
        <Heading>Board survey</Heading>
        <OctantButton
          aria-label="Refresh board survey and proposals"
          onClick={refresh}
          size="icon-sm"
          title="Refresh board survey and proposals"
          type="button"
          variant="ghost"
        >
          <RefreshCw aria-hidden="true" size={16} />
        </OctantButton>
      </header>
      {/* The one-line help sits in the card; the full rule is its tooltip and
          its accessible description. */}
      <p className="oct-row-detail code-project-planner__help" title={BOARD_SURVEY_RULE}>
        The thread you choose here can survey the board, and always asks before it starts a worker.
        <span className="sr-only"> {BOARD_SURVEY_RULE}</span>
      </p>
      {!ready || failure !== undefined ? (
        <OctantAlert tone="warning">
          {!ready ? "Reconnect to this computer and refresh before making a decision." : failure}
        </OctantAlert>
      ) : null}
      {notice === undefined ? null : (
        <p role="status" className="oct-row-detail">
          {notice}
        </p>
      )}
      {view === undefined ? (
        <p role="status">Loading board survey and proposals…</p>
      ) : activePlanner === undefined ? (
        <div className="code-project-planner__controls">
          <OctantSelectField
            aria-label="Thread for board survey"
            value={selected === undefined ? "" : String(selected.id)}
            options={threads.map((thread) => ({ id: String(thread.id), label: thread.title }))}
            placeholder={threads.length === 0 ? "No eligible threads" : "Choose a thread"}
            onValueChange={choose}
            disabled={disabled}
          />
          <OctantButton
            type="button"
            variant="secondary"
            disabled={disabled || selected === undefined || client.executePlanner === undefined}
            onClick={() => {
              if (selected !== undefined)
                void designation({
                  kind: "designate-code-planner-thread",
                  projectId: props.projectId,
                  threadId: selected.id,
                  expectedVersion: view.designationVersion,
                });
            }}
          >
            Use this thread
          </OctantButton>
          {threads.length === 0 ? (
            <p className="oct-meta">Create a thread in this Project first.</p>
          ) : null}
        </div>
      ) : (
        <div className="code-project-planner__controls">
          <span>{planner?.title ?? "The chosen thread"}</span>
          <OctantButton
            type="button"
            variant="ghost"
            onClick={() => props.onOpenThread(activePlanner)}
          >
            Open coordinator
          </OctantButton>
          <OctantButton
            aria-label="Stop using it for the board survey"
            type="button"
            variant="ghost"
            disabled={disabled || client.executePlanner === undefined}
            onClick={() =>
              void designation({
                kind: "undesignate-code-planner-thread",
                projectId: props.projectId,
                expectedVersion: view.designationVersion,
              })
            }
          >
            Stop using it
          </OctantButton>
        </div>
      )}
      {proposals.length > 0 ? (
        <header className="code-project-overview__section-header">
          <Heading>Proposals</Heading>
          {(() => {
            const pendingEligible = proposals.filter(
              (entry) =>
                entry.proposal.status === "pending" && readPlannerAttempt(entry).status === "none",
            );
            return pendingEligible.length >= 2 && client.executePlannerProposal !== undefined ? (
              <OctantButton
                disabled={disabled}
                onClick={() =>
                  void mutate(async () => {
                    if (client.executePlannerProposal === undefined) {
                      return { status: "refused", message: "Proposal decisions are unavailable." };
                    }
                    const outcome = await declineCoordinatorProposalBatch({
                      port: { executePlannerProposal: client.executePlannerProposal },
                      entries: pendingEligible,
                    });
                    return outcome.failure !== undefined
                      ? {
                          status: "refused",
                          message: `Declined ${String(outcome.declined)} of ${String(pendingEligible.length)}: ${outcome.failure}`,
                        }
                      : { status: "declined" };
                  })
                }
                size="sm"
                type="button"
                variant="ghost"
              >
                {`Decline all (${String(pendingEligible.length)})`}
              </OctantButton>
            ) : null;
          })()}
        </header>
      ) : null}
      <ul className="code-project-planner__proposals">
        {proposals.map((entry) => {
          const attempt = readPlannerAttempt(entry);
          const destination = proposalDestination(
            entry,
            { projectId: props.projectId, projectName: props.projectName },
            props.projects,
          );
          const blocked =
            entry.proposal.status === "pending"
              ? coordinatorProposalApprovalBlock(entry)
              : undefined;
          const coordinator = props.controller.bootstrap?.threads.find(
            (thread) => String(thread.id) === String(entry.proposal.plannerThreadId),
          );
          const undecided =
            entry.proposal.status === "pending" ||
            // Its worker does not exist yet, so the person can still take it back.
            (entry.proposal.status === "queued" && entry.proposal.fromCoordinator === true);
          return (
            <li key={String(entry.proposal.id)}>
              <ProposalHeading>{entry.proposal.title}</ProposalHeading>
              <p className="oct-meta">
                {entry.proposal.status === "confirmed"
                  ? "Approved"
                  : entry.proposal.status === "queued"
                    ? "Queued for prerequisites"
                    : entry.proposal.status === "declined"
                      ? "Declined"
                      : entry.proposal.held !== undefined
                        ? "Held for review"
                        : "Awaiting your decision"}{" "}
                ·{" "}
                <time dateTime={entry.proposal.proposedAt}>
                  {new Date(entry.proposal.proposedAt).toLocaleString()}
                </time>
              </p>
              {destination.away ? (
                <p className="oct-row-detail">
                  {[
                    `Works in ${destination.name}`,
                    ...coordinatorProposalPlaceFacts(entry.proposal),
                  ].join(" · ")}
                </p>
              ) : null}
              <p className="code-project-planner__intent">{entry.proposal.intent}</p>
              {entry.proposal.rationale === undefined ? null : (
                <p className="oct-row-detail">{entry.proposal.rationale}</p>
              )}
              {blocked === undefined ? null : <p className="oct-row-detail">{blocked}</p>}
              {entry.proposal.status === "pending" && attempt.status !== "none" ? (
                <p className="oct-row-detail" role="status">
                  {attempt.status === "blocked"
                    ? "The submitted approval is unresolved. Inspect its thread; another approval or decline stays blocked until this computer records its outcome."
                    : "This window cannot retain approval identity. Session storage is required before approving."}
                </p>
              ) : null}
              {entry.proposal.status === "pending" &&
              entry.proposal.creationAttempt?.status === "failed" ? (
                <p className="oct-row-detail">
                  Creation did not start:{" "}
                  {entry.proposal.creationAttempt.message ??
                    "This computer refused before creation."}{" "}
                  Review the current settings before explicitly approving again.
                </p>
              ) : null}
              {entry.proposal.status === "pending" && attempt.status === "blocked" ? (
                <OctantButton
                  type="button"
                  variant="ghost"
                  onClick={() => props.onOpenThread(attempt.threadId)}
                >
                  Inspect submitted thread
                </OctantButton>
              ) : null}
              {entry.proposal.status === "confirmed" ? (
                <OctantButton
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    if (entry.proposal.status === "confirmed")
                      props.onOpenThread(entry.proposal.createdThreadId);
                  }}
                >
                  Open created thread
                </OctantButton>
              ) : !undecided ? null : (
                <div className="code-project-planner__controls">
                  {entry.proposal.status !== "pending" ? null : (
                    <OctantButton
                      type="button"
                      variant="secondary"
                      disabled={
                        disabled ||
                        blocked !== undefined ||
                        attempt.status !== "none" ||
                        (!destination.asProposed && props.onCreateThread === undefined) ||
                        client.executePlannerProposal === undefined
                      }
                      onClick={() => setReview(entry)}
                    >
                      Review and approve
                    </OctantButton>
                  )}
                  {client.executePlannerProposal !== undefined &&
                  coordinatorProposalResumable(entry) ? (
                    <OctantButton
                      type="button"
                      variant="ghost"
                      disabled={disabled}
                      onClick={onFirstPress(
                        () =>
                          void mutate(async () => {
                            const { executePlannerProposal } = client;
                            if (executePlannerProposal === undefined)
                              return {
                                status: "refused",
                                message: "Proposal decisions are unavailable.",
                              };
                            const outcome = await resumeCoordinatorProposal({
                              port: { executePlannerProposal },
                              entry,
                            });
                            return outcome.status === "refused"
                              ? outcome
                              : { status: "updated", message: `Resumed ${entry.proposal.title}.` };
                          }),
                      )}
                    >
                      Resume
                    </OctantButton>
                  ) : null}
                  {coordinator !== undefined &&
                  blocked !== undefined &&
                  entry.approvalBlocked === undefined ? (
                    <OctantButton
                      type="button"
                      variant="ghost"
                      onClick={() => props.onOpenThread(coordinator.id)}
                    >
                      Open coordinator
                    </OctantButton>
                  ) : null}
                  <OctantButton
                    type="button"
                    variant="ghost"
                    disabled={
                      disabled ||
                      attempt.status === "blocked" ||
                      client.executePlannerProposal === undefined
                    }
                    onClick={onFirstPress(
                      () =>
                        void mutate(async () =>
                          client.executePlannerProposal === undefined
                            ? { status: "refused", message: "Proposal decisions are unavailable." }
                            : client.executePlannerProposal({
                                kind: "decline-planner-work-proposal",
                                proposalId: entry.proposal.id,
                                expectedVersion: entry.proposalVersion,
                              }),
                        ),
                    )}
                  >
                    Decline proposal
                  </OctantButton>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {view !== undefined && proposals.length === 0 ? (
        <p className="oct-row-detail">
          No proposals yet.
          {activePlanner === undefined ? null : " Ask the coordinator to survey the board."}
        </p>
      ) : null}
      {(view?.proposals.length ?? 0) > 50 ? (
        <p className="oct-meta">Showing the first fifty proposals, with pending decisions first.</p>
      ) : null}
      <OctantDialogPresence>
        {review === undefined ? null : (
          <PlannerProposalReviewDialog
            {...props}
            heading="Review the coordinator's proposal"
            onApproveAsProposed={(entry) =>
              void mutate(
                async () =>
                  (
                    await approveAsProposed({
                      client,
                      coordinator: props.controller.bootstrap?.threads.find(
                        ({ id }) => String(id) === String(entry.proposal.plannerThreadId),
                      ),
                      entries: [entry],
                      branchPrefix: props.controller.bootstrap?.settings.worktrees?.branchPrefix,
                    })
                  ).answer,
              )
            }
            onClose={() => setReview(undefined)}
            planner={plannerState}
            review={review}
          />
        )}
      </OctantDialogPresence>
    </section>
  );
}
