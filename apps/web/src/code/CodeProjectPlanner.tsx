import type { CodePlannerCommand, ProjectId } from "@octant/contracts";
import { useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { RefreshCw } from "../ui/icons";
import type { CodeOverviewProps } from "./CodeOverview";
import type { PlannerProposalReview } from "./plannerProposalCreation";
import { readPlannerAttempt } from "./plannerProposalAttempt";
import {
  PlannerProposalReviewDialog,
  usePlannerState,
  type PlannerState,
} from "./plannerProposalReview";

const PLANNER_RULE =
  "One Code thread may survey this Project and propose threads. Each proposal waits for your decision; designation grants no right to start work.";

const NO_PROPOSALS_HINT = "Open the designated planner to ask it to survey this Project.";

type PlannerProps = Extract<CodeOverviewProps, { readonly projectId: ProjectId }>;

/** The person reviews one Project's planner; every write retains its server version. */
export function CodeProjectPlanner(props: PlannerProps) {
  const planner = usePlannerState({
    controller: props.controller,
    projectId: props.projectId,
  });
  return <CodeProjectPlannerSection {...props} planner={planner} />;
}

/**
 * The planner section over state its caller reads. The Project page's Planner
 * and workers row reads it, because the row says how many proposals wait while
 * this section is shut. Under that row the section's heading is a level 4.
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
  // A proposal's title stands one level under the part's heading. Left at
  // level 3 under a level 4 "Planner", it read as a sibling of the row that
  // holds it.
  const ProposalHeading = headingLevel === 4 ? "h5" : "h3";
  const { ready, view, current, busy, notice, refresh, mutate } = plannerState;
  const failure = plannerState.failure;
  const [chosen, choose] = useState<string>();
  const [review, setReview] = useState<PlannerProposalReview>();
  const threads = (props.controller.bootstrap?.threads ?? []).filter(
    (thread) =>
      !props.controller.bootstrap?.projectConversationIds?.includes(thread.id) &&
      String(thread.projectId) === String(props.projectId) &&
      thread.lifecycle !== "archived",
  );
  const selected = threads.find((thread) => String(thread.id) === chosen) ?? threads[0];
  const designation = (command: CodePlannerCommand) =>
    mutate(async () => {
      if (client.executePlanner === undefined)
        return {
          status: "refused",
          message: "Planner designation is unavailable on this computer.",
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
    <section aria-label="Project planner" className="code-project-planner">
      <header className="code-project-overview__section-header">
        <Heading>Planner</Heading>
        <OctantButton
          aria-label="Refresh planner"
          onClick={refresh}
          size="icon-sm"
          title="Refresh planner"
          type="button"
          variant="ghost"
        >
          <RefreshCw aria-hidden="true" size={16} />
        </OctantButton>
      </header>
      {/* The one-line help sits in the card; the full rule is its tooltip and
          its accessible description. */}
      <p className="oct-row-detail code-project-planner__help" title={PLANNER_RULE}>
        One thread proposes threads; you decide each.
        <span className="sr-only"> {PLANNER_RULE}</span>
      </p>
      {!ready || failure !== undefined ? (
        <OctantAlert tone="warning">
          {!ready
            ? "Planner decisions need a connection to this computer. Reconnect and refresh before continuing."
            : failure}
        </OctantAlert>
      ) : null}
      {notice === undefined ? null : (
        <p role="status" className="oct-row-detail">
          {notice}
        </p>
      )}
      {view === undefined ? (
        <p role="status">Loading planner state…</p>
      ) : activePlanner === undefined ? (
        <div className="code-project-planner__controls">
          <OctantSelectField
            aria-label="Planner thread"
            value={selected === undefined ? "" : String(selected.id)}
            options={threads.map((thread) => ({ id: String(thread.id), label: thread.title }))}
            placeholder={threads.length === 0 ? "No Code threads yet" : "Choose a thread"}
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
            Designate planner
          </OctantButton>
          {threads.length === 0 ? (
            <p className="oct-meta">Create a Code thread in this Project first.</p>
          ) : null}
        </div>
      ) : (
        <div className="code-project-planner__controls">
          <span>{planner?.title ?? "Designated planner thread"}</span>
          <OctantButton
            type="button"
            variant="ghost"
            onClick={() => props.onOpenThread(activePlanner)}
          >
            Open planner
          </OctantButton>
          <OctantButton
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
            Remove designation
          </OctantButton>
        </div>
      )}
      <ul className="code-project-planner__proposals">
        {proposals.map((entry) => {
          const attempt = readPlannerAttempt(entry);
          return (
            <li key={String(entry.proposal.id)}>
              <ProposalHeading>{entry.proposal.title}</ProposalHeading>
              <p className="oct-meta">
                {entry.proposal.status === "confirmed"
                  ? "Approved"
                  : entry.proposal.status === "declined"
                    ? "Declined"
                    : "Awaiting your decision"}{" "}
                ·{" "}
                <time dateTime={entry.proposal.proposedAt}>
                  {new Date(entry.proposal.proposedAt).toLocaleString()}
                </time>
              </p>
              <p className="code-project-planner__intent">{entry.proposal.intent}</p>
              {entry.proposal.rationale === undefined ? null : (
                <p className="oct-row-detail">{entry.proposal.rationale}</p>
              )}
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
              ) : entry.proposal.status !== "pending" ? null : (
                <div className="code-project-planner__controls">
                  <OctantButton
                    type="button"
                    variant="secondary"
                    disabled={
                      disabled ||
                      attempt.status !== "none" ||
                      props.onCreateThread === undefined ||
                      client.executePlannerProposal === undefined
                    }
                    onClick={() => setReview(entry)}
                  >
                    Review and approve
                  </OctantButton>
                  <OctantButton
                    type="button"
                    variant="ghost"
                    disabled={
                      disabled ||
                      attempt.status === "blocked" ||
                      client.executePlannerProposal === undefined
                    }
                    onClick={() =>
                      void mutate(async () =>
                        client.executePlannerProposal === undefined
                          ? { status: "refused", message: "Proposal decisions are unavailable." }
                          : client.executePlannerProposal({
                              kind: "decline-planner-work-proposal",
                              proposalId: entry.proposal.id,
                              expectedVersion: entry.proposalVersion,
                            }),
                      )
                    }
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
        <p className="oct-row-detail" title={NO_PROPOSALS_HINT}>
          No proposals yet.
          <span className="sr-only"> {NO_PROPOSALS_HINT}</span>
        </p>
      ) : null}
      {(view?.proposals.length ?? 0) > 50 ? (
        <p className="oct-meta">Showing the first fifty proposals, with pending decisions first.</p>
      ) : null}
      <OctantDialogPresence>
        {review === undefined ? null : (
          <PlannerProposalReviewDialog
            {...props}
            heading="Review the planner's proposal"
            onClose={() => setReview(undefined)}
            planner={plannerState}
            review={review}
          />
        )}
      </OctantDialogPresence>
    </section>
  );
}
