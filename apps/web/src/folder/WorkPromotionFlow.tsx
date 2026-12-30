import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { WorkPromotionProposal, ProjectId } from "@octant/contracts";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import { useState } from "react";
import type { WorkPromotionController } from "./useWorkPromotionController";
import { ProjectOverviewInspector } from "../projects/ProjectOverviewInspector";
import { SurfaceSection } from "../surface/SurfaceHeader";
import { onFirstPress } from "../ui/base/AskAnswer";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantAlert } from "../ui/base/OctantAlert";

export interface WorkPromotionFlowProps {
  readonly controller: WorkPromotionController;
  readonly originProjectName: string;
  readonly targetCodeProjectLabels: ReadonlyArray<{
    readonly id: ProjectId;
    readonly name: string;
  }>;
  readonly providerChoices: ReadonlyArray<{
    readonly instanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
    readonly label: string;
  }>;
  readonly onOpenLinkedCheckoutThread?: (
    threadId: ThreadId,
    title: string,
    projectId: ProjectId,
  ) => void;
}

export function WorkPromotionFlow(props: WorkPromotionFlowProps) {
  const [summary, setSummary] = useState("Continue in a linked thread after approval.");
  const [artifactIndex, setArtifactIndex] = useState("0");
  const [targetIndex, setTargetIndex] = useState("0");
  const [providerIndex, setProviderIndex] = useState("0");
  const [localError, setLocalError] = useState<string | undefined>(undefined);
  const [approvedLinks, setApprovedLinks] = useState<
    ReadonlyArray<{
      readonly proposalId: string;
      readonly threadId: ThreadId;
      readonly title: string;
      readonly projectId: ProjectId;
    }>
  >([]);
  const errorMessage = localError ?? props.controller.errorMessage;
  // Every Code model this host reports may be unusable for Code. Approving with
  // no choice would create a linked checkout thread with no model, so the flow says
  // so and refuses instead of presenting an empty picker and a dead button.
  const selectedArtifact = props.controller.availableArtifactRefs[Number(artifactIndex)];
  const selectedTarget = props.targetCodeProjectLabels[Number(targetIndex)];
  const noArtifacts = props.controller.availableArtifactRefs.length === 0;
  const noTargets = props.targetCodeProjectLabels.length === 0;
  const noUsableCodeModel = props.providerChoices.length === 0;

  return (
    <div className="work-promotion">
      {errorMessage !== undefined ? (
        <OctantAlert className="oct-meta work-promotion__error" tone="danger">
          {errorMessage}
        </OctantAlert>
      ) : null}
      {props.controller.pendingProposals.length === 0 ? null : (
        <SurfaceSection className="work-promotion__pending" label="Waiting for your decision">
          <ul className="surface-list">
            {props.controller.pendingProposals.map((proposal) => (
              <li className="surface-row" key={String(proposal.proposalId)}>
                <div className="surface-row__copy">
                  <span className="oct-row-label">{proposal.selectedContext.summary}</span>
                  <span className="oct-row-detail">
                    Destination Project:{" "}
                    {props.targetCodeProjectLabels.find(
                      (project) => String(project.id) === String(proposal.targetCodeProjectId),
                    )?.name ?? "Unknown"}
                  </span>
                </div>
                <div className="work-promotion__actions surface-row__control">
                  {noUsableCodeModel ? null : (
                    <label className="work-promotion__provider">
                      <span className="sr-only">Provider for approval</span>
                      <OctantSelectField
                        aria-label="Provider for approval"
                        onValueChange={setProviderIndex}
                        options={props.providerChoices.map((choice, index) => ({
                          id: String(index),
                          label: choice.label,
                        }))}
                        value={providerIndex}
                      />
                    </label>
                  )}
                  {noUsableCodeModel ? (
                    <p className="work-promotion__unavailable">
                      Choose a provider with a model that can use tools before approving this
                      request.
                    </p>
                  ) : null}
                  <OctantButton
                    className="project-button"
                    disabled={noUsableCodeModel}
                    type="button"
                    variant="secondary"
                    onClick={onFirstPress(() => {
                      const choice = props.providerChoices[Number(providerIndex)];
                      if (choice === undefined) return;
                      const deliveryTarget = props.controller.deliveryTargetsByProject.get(
                        String(proposal.targetCodeProjectId),
                      );
                      if (deliveryTarget === undefined) {
                        setLocalError("Choose a Project with an available Git branch and remote.");
                        return;
                      }
                      setLocalError(undefined);
                      void props.controller
                        .approve({
                          proposal,
                          providerInstanceId: choice.instanceId,
                          modelId: choice.modelId,
                          deliveryTarget,
                        })
                        .then((approved) => {
                          const linkedCheckoutThreadId = approved?.linkedCheckoutThreadId;
                          if (
                            approved !== undefined &&
                            linkedCheckoutThreadId !== undefined &&
                            props.onOpenLinkedCheckoutThread !== undefined
                          ) {
                            setApprovedLinks((current) => [
                              ...current,
                              {
                                proposalId: String(approved.proposalId),
                                threadId: linkedCheckoutThreadId,
                                title: approved.selectedContext.summary,
                                projectId: approved.targetCodeProjectId,
                              },
                            ]);
                          }
                        });
                    })}
                  >
                    Approve
                  </OctantButton>
                  <OctantButton
                    className="project-button project-button--quiet"
                    type="button"
                    variant="ghost"
                    onClick={onFirstPress(() => {
                      setLocalError(undefined);
                      void props.controller.dismiss(proposal);
                    })}
                  >
                    Dismiss
                  </OctantButton>
                </div>
              </li>
            ))}
          </ul>
        </SurfaceSection>
      )}
      {approvedLinks.length > 0 ? (
        <SurfaceSection className="work-promotion__approved" label="Approved threads">
          <ul className="surface-list">
            {approvedLinks.map((entry) => (
              <li className="surface-row" key={entry.proposalId}>
                <span className="oct-row-label">{entry.title}</span>
                {props.onOpenLinkedCheckoutThread !== undefined ? (
                  <OctantButton
                    className="project-button"
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      props.onOpenLinkedCheckoutThread?.(
                        entry.threadId,
                        entry.title,
                        entry.projectId,
                      )
                    }
                  >
                    Open linked thread
                  </OctantButton>
                ) : null}
              </li>
            ))}
          </ul>
        </SurfaceSection>
      ) : null}
      <ProjectOverviewInspector
        label="Continue in another Project"
        summary="Propose a thread there that starts from an artifact made here"
      >
        <p className="project-overview-inspector__note">
          You can approve or dismiss the proposed thread. It starts with Ask first access and cannot
          access this Project's files.
        </p>
        <form
          className="work-promotion__propose"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (
              selectedTarget === undefined ||
              selectedArtifact === undefined ||
              selectedArtifact.trim() === "" ||
              props.controller.proposing
            )
              return;
            setLocalError(undefined);
            void props.controller
              .propose({
                targetCodeProjectId: selectedTarget.id,
                summary,
                artifactRefs: [selectedArtifact],
              })
              .then((proposal) => {
                if (proposal !== undefined) setSummary("");
              });
          }}
        >
          <label className="work-promotion__field">
            <span className="oct-row-detail">Selected context summary</span>
            <OctantTextarea
              rows={2}
              value={summary}
              onChange={(event) => setSummary(event.currentTarget.value)}
            />
          </label>
          <div className="work-promotion__selection-fields">
            <label className="work-promotion__field">
              <span className="oct-row-detail">Selected artifact</span>
              {noArtifacts ? (
                <OctantEmpty
                  layout="line"
                  detail="Ask a thread in this Project to write one, then propose."
                  title="No artifact to hand over yet"
                  tone="lane"
                />
              ) : (
                <OctantSelectField
                  aria-label="Selected artifact"
                  onValueChange={setArtifactIndex}
                  options={props.controller.availableArtifactRefs.map((ref, index) => ({
                    id: String(index),
                    label: ref,
                  }))}
                  value={artifactIndex}
                />
              )}
            </label>
            <label className="work-promotion__field">
              <span className="oct-row-detail">Destination Project</span>
              {noTargets ? (
                <OctantEmpty
                  layout="line"
                  detail="Add a destination Project from the sidebar, then propose."
                  title="No active destination Project"
                  tone="lane"
                />
              ) : (
                <OctantSelectField
                  aria-label="Destination Project"
                  onValueChange={setTargetIndex}
                  options={props.targetCodeProjectLabels.map((project, index) => ({
                    id: String(index),
                    label: project.name,
                  }))}
                  value={targetIndex}
                />
              )}
            </label>
          </div>
          {noArtifacts || noTargets ? null : (
            <OctantButton
              className="project-button"
              disabled={props.controller.proposing || (selectedArtifact ?? "").trim() === ""}
              type="submit"
              variant="secondary"
            >
              Propose a linked thread
            </OctantButton>
          )}
        </form>
      </ProjectOverviewInspector>
    </div>
  );
}

export type { WorkPromotionProposal };
