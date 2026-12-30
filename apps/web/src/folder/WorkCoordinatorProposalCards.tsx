import type {
  ProjectId,
  WorkCoordinatorWorkerLevel,
  ThreadWithFolderGrant,
  ThreadId,
} from "@octant/contracts";
import type { HostId } from "@octant/contracts/host";
import { accessLevelName } from "@octant/domain/access-level-names";
import { projectAccessLimitName } from "@octant/domain/guardrail-policy";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import type { FolderTurnClient } from "@octant/client-runtime/folder-turn-client";
import { useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { useWorkCoordinatorState } from "./useWorkCoordinatorState";
import { useProjectAccessLimit } from "../checkout/GuardrailLevelIndicator";
import {
  allowedApprovalLevels,
  approveWorkCoordinatorProposal,
  chosenApprovalLevel,
} from "./workCoordinatorApproval";
import {
  readWorkCoordinatorAttempt,
  type WorkCoordinatorProposalEntry,
} from "./workCoordinatorProposalAttempt";

export interface WorkCoordinatorProposalCardsProps {
  readonly projectId: ProjectId;
  readonly coordinatorThread: ThreadWithFolderGrant;
  readonly client: Pick<
    FolderThreadClient,
    "readCoordinator" | "executeCoordinator" | "executeCoordinatorProposal"
  >;
  readonly turnClient?: Pick<FolderTurnClient, "startFirstTurn">;
  readonly hostId?: HostId;
  readonly changeRevision?: number;
  readonly onOpenThread: (threadId: ThreadId, title?: string) => void;
  readonly onRefreshThreads?: () => void;
}

/**
 * Pending worker proposals from a Work coordinator, shown in the card stack
 * above the coordinator's composer. Decisions go through the versioned Work
 * coordinator proposal routes so deciding here or in the Project overview
 * settles the same proposal.
 */
export function WorkCoordinatorProposalCards(props: WorkCoordinatorProposalCardsProps) {
  const state = useWorkCoordinatorState({
    client: props.client,
    projectId: props.projectId,
    ...(props.changeRevision === undefined ? {} : { changeRevision: props.changeRevision }),
    ...(props.onRefreshThreads === undefined ? {} : { onRefreshThreads: props.onRefreshThreads }),
  });
  const accessLimit = useProjectAccessLimit(String(props.projectId));
  const [selectedLevels, setSelectedLevels] = useState<
    Readonly<Record<string, WorkCoordinatorWorkerLevel>>
  >({});
  const [startedWorker, setStartedWorker] = useState<{
    readonly id: ThreadId;
    readonly title: string;
  }>();

  if (!state.supported) return null;

  const proposals = (state.view?.proposals ?? []).filter(
    (entry) =>
      entry.proposal.status === "pending" &&
      String(entry.proposal.coordinatorThreadId) === String(props.coordinatorThread.id),
  );

  if (proposals.length === 0 && startedWorker === undefined && state.notice === undefined) {
    return null;
  }

  const disabled = !state.current || state.busy;

  function proposalDetail(entry: WorkCoordinatorProposalEntry): string {
    const parts = [accessLevelName(chosenApprovalLevel(entry, undefined, accessLimit))];
    const folder = entry.proposal.workerOptions?.workingDirectory;
    if (folder !== undefined && String(folder) !== ".") {
      parts.push(`Folder: ${String(folder)}`);
    }
    return parts.join(" · ");
  }

  return (
    <>
      {!state.ready || state.failure !== undefined ? (
        <OctantAlert tone="warning">
          {!state.ready
            ? "Proposal decisions need a connection to this computer. Reconnect before deciding."
            : state.failure}
        </OctantAlert>
      ) : null}
      {state.notice === undefined ? null : (
        <p role="status" className="oct-row-detail">
          {state.notice}
          {startedWorker === undefined ? null : (
            <>
              {" "}
              <AskAnswer
                onClick={() => props.onOpenThread(startedWorker.id, startedWorker.title)}
                tone="quiet"
              >
                Open worker
              </AskAnswer>
            </>
          )}
        </p>
      )}
      {proposals.length > 0 ? (
        <section aria-label="Delegation preview" className="delegation-preview">
          <OctantCollapsible
            summary={
              <span className="delegation-preview__summary">
                <span className="delegation-preview__title">
                  {`Delegation preview · ${String(proposals.length)} ${proposals.length === 1 ? "proposed assignment" : "proposed assignments"}`}
                </span>
                <span className="delegation-preview__summary-meta">
                  Inspect folders and starting access before approving
                </span>
              </span>
            }
            summaryClassName="delegation-preview__trigger"
          >
            <div className="delegation-preview__body">
              <ul aria-label="Proposed assignments" className="delegation-preview__list">
                {proposals.map((entry) => {
                  const chosen = chosenApprovalLevel(
                    entry,
                    selectedLevels[String(entry.proposal.id)],
                    accessLimit,
                  );
                  const folder = entry.proposal.workerOptions?.workingDirectory;
                  return (
                    <li className="delegation-preview__row" key={String(entry.proposal.id)}>
                      <div className="delegation-preview__row-head">
                        <span className="delegation-preview__row-title">
                          {entry.proposal.title}
                        </span>
                        <span className="delegation-preview__row-state">
                          {accessLevelName(chosen)}
                        </span>
                      </div>
                      <p className="delegation-preview__meta">
                        {folder !== undefined && String(folder) !== "."
                          ? `Approved folder: ${String(folder)}`
                          : "Project root folder"}
                        {accessLimit === undefined
                          ? ""
                          : ` · Project limit: ${projectAccessLimitName(accessLimit)}`}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </div>
          </OctantCollapsible>
        </section>
      ) : null}
      {proposals.map((entry) => {
        const attempt = readWorkCoordinatorAttempt(entry);
        const proposed = entry.proposal.workerOptions?.access ?? "ask-first";
        const levelOptions = allowedApprovalLevels(proposed, accessLimit);
        const level = chosenApprovalLevel(
          entry,
          selectedLevels[String(entry.proposal.id)],
          accessLimit,
        );
        return (
          <OctantApprovalCard
            actions={
              <>
                <AskAnswer
                  disabled={
                    disabled ||
                    attempt.status === "blocked" ||
                    props.client.executeCoordinatorProposal === undefined
                  }
                  onClick={() =>
                    void state.mutate(async () =>
                      props.client.executeCoordinatorProposal === undefined
                        ? { status: "refused", message: "Proposal decisions are unavailable." }
                        : props.client.executeCoordinatorProposal({
                            kind: "decline-work-coordinator-proposal",
                            proposalId: entry.proposal.id,
                            expectedVersion: entry.proposalVersion,
                          }),
                    )
                  }
                  tone="way-out"
                >
                  Decline
                </AskAnswer>
                {attempt.status === "blocked" ? (
                  <AskAnswer
                    onClick={() => props.onOpenThread(attempt.threadId, entry.proposal.title)}
                    tone="quiet"
                  >
                    Inspect submitted thread
                  </AskAnswer>
                ) : null}
                <AskAnswer
                  disabled={
                    disabled ||
                    attempt.status !== "none" ||
                    props.client.executeCoordinatorProposal === undefined
                  }
                  onClick={() =>
                    void state.mutate(async () => {
                      const result = await approveWorkCoordinatorProposal({
                        entry,
                        coordinatorThread: props.coordinatorThread,
                        level,
                        client: props.client,
                        ...(props.turnClient === undefined ? {} : { turnClient: props.turnClient }),
                        ...(props.hostId === undefined ? {} : { hostId: props.hostId }),
                      });
                      if (result.status === "confirmed") {
                        setStartedWorker({ id: result.thread.id, title: result.thread.title });
                      }
                      return result;
                    })
                  }
                  tone="proceed"
                >
                  Approve and start
                </AskAnswer>
              </>
            }
            context={
              <>
                <p className="oct-row-detail">{proposalDetail(entry)}</p>
                <AskWell label="What the worker would do" text={entry.proposal.intent} />
                {entry.proposal.rationale === undefined ? null : (
                  <p className="oct-row-detail">{entry.proposal.rationale}</p>
                )}
              </>
            }
            detail="A worker the coordinator proposed"
            key={String(entry.proposal.id)}
            kind="proposal"
            label={`Proposed worker: ${entry.proposal.title}`}
            summary={entry.proposal.title}
          >
            {levelOptions.length > 1 ? (
              <OctantSelectField
                aria-label={`Access for ${entry.proposal.title}`}
                disabled={disabled || attempt.status !== "none"}
                onValueChange={(next) => {
                  const found = levelOptions.find((option) => option.id === next);
                  if (found !== undefined) {
                    setSelectedLevels((current) => ({
                      ...current,
                      [String(entry.proposal.id)]: found.id,
                    }));
                  }
                }}
                options={levelOptions}
                value={level}
              />
            ) : null}
            {attempt.status === "none" ? null : (
              <p className="oct-row-detail" role="status">
                {attempt.status === "blocked"
                  ? "The submitted approval is unresolved. Inspect its thread; another approval or decline stays blocked until this computer records its outcome."
                  : "This window cannot retain approval identity. Session storage is required before approving."}
              </p>
            )}
            {entry.proposal.creationAttempt?.status === "failed" ? (
              <p className="oct-row-detail">
                Creation did not start:{" "}
                {entry.proposal.creationAttempt.message ?? "This computer refused before creation."}{" "}
                Review the current settings before approving again.
              </p>
            ) : null}
          </OctantApprovalCard>
        );
      })}
    </>
  );
}
