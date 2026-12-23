import type {
  ProjectId,
  WorkCoordinatorWorkerLevel,
  WorkThread,
  WorkThreadId,
} from "@octant/contracts";
import type { HostId } from "@octant/contracts/host";
import { accessLevelName } from "@octant/domain/access-level-names";
import type { WorkThreadClient } from "@octant/client-runtime/work-thread-client";
import type { WorkTurnClient } from "@octant/client-runtime/work-turn-client";
import { useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { useWorkCoordinatorState } from "./useWorkCoordinatorState";
import { allowedApprovalLevels, approveWorkCoordinatorProposal } from "./workCoordinatorApproval";
import {
  readWorkCoordinatorAttempt,
  type WorkCoordinatorProposalEntry,
} from "./workCoordinatorProposalAttempt";

export interface WorkCoordinatorProposalCardsProps {
  readonly projectId: ProjectId;
  readonly coordinatorThread: WorkThread;
  readonly client: Pick<
    WorkThreadClient,
    "readCoordinator" | "executeCoordinator" | "executeCoordinatorProposal"
  >;
  readonly turnClient?: Pick<WorkTurnClient, "startFirstTurn">;
  readonly hostId?: HostId;
  readonly changeRevision?: number;
  readonly onOpenThread: (threadId: WorkThreadId, title?: string) => void;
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
  const [selectedLevels, setSelectedLevels] = useState<
    Readonly<Record<string, WorkCoordinatorWorkerLevel>>
  >({});
  const [startedWorker, setStartedWorker] = useState<{
    readonly id: WorkThreadId;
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

  function chosenLevel(entry: WorkCoordinatorProposalEntry): WorkCoordinatorWorkerLevel {
    const proposed = entry.proposal.workerOptions?.access ?? "ask-first";
    const picked = selectedLevels[String(entry.proposal.id)];
    const allowed = allowedApprovalLevels(proposed);
    return picked !== undefined && allowed.some((option) => option.id === picked)
      ? picked
      : proposed;
  }

  function proposalDetail(entry: WorkCoordinatorProposalEntry): string {
    const parts = [accessLevelName(entry.proposal.workerOptions?.access ?? "ask-first")];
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
      {proposals.map((entry) => {
        const attempt = readWorkCoordinatorAttempt(entry);
        const proposed = entry.proposal.workerOptions?.access ?? "ask-first";
        const levelOptions = allowedApprovalLevels(proposed);
        const level = chosenLevel(entry);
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
