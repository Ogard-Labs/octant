import type {
  ProjectId,
  WorkCoordinatorCommand,
  WorkCoordinatorWorkerLevel,
  ThreadWithFolderGrant,
  ThreadId,
} from "@octant/contracts";
import type { HostId } from "@octant/contracts/host";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import type { FolderTurnClient } from "@octant/client-runtime/folder-turn-client";
import { accessLevelName, type PickerGroup } from "@octant/domain";
import { threadActivityTime } from "@octant/domain/thread-completion-policy";
import { useContext, useEffect, useState } from "react";
import { CoordinatorWorkerCards } from "../checkout/CoordinatorWorkersPanel";
import { modelDisplayName } from "../providers/providerModelLabel";
import {
  ProjectDecisionsWaitingContext,
  ProjectOverviewInspector,
} from "../projects/ProjectOverviewInspector";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { onFirstPress } from "../ui/base/AskAnswer";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { RefreshCw } from "../ui/icons";
import { useWorkCoordinatorState } from "./useWorkCoordinatorState";
import { useProjectAccessLimit } from "../checkout/GuardrailLevelIndicator";
import {
  allowedApprovalLevels,
  approveWorkCoordinatorProposal,
  chosenApprovalLevel,
} from "./workCoordinatorApproval";
import { readWorkCoordinatorAttempt } from "./workCoordinatorProposalAttempt";
import { workCoordinatorWorkerRows } from "./workCoordinatorWorkerPanel";
import { absoluteTimeFormatter } from "../lib/relativeTime";

const COORDINATOR_RULE =
  "One thread may coordinate sibling workers in this Project. Below Full access, every proposed worker waits for your approval.";

export interface WorkProjectCoordinatorProps {
  readonly projectId: ProjectId;
  readonly client: Pick<
    FolderThreadClient,
    "readCoordinator" | "executeCoordinator" | "executeCoordinatorProposal"
  >;
  readonly turnClient?: Pick<FolderTurnClient, "startFirstTurn">;
  readonly hostId?: HostId;
  readonly threads: ReadonlyArray<ThreadWithFolderGrant>;
  readonly navigationRows?: ReadonlyArray<ThreadNavigationItem>;
  readonly providerGroups?: ReadonlyArray<PickerGroup>;
  readonly changeRevision?: number;
  readonly onOpenThread: (threadId: ThreadId, title?: string) => void;
  readonly onRefreshThreads?: () => void;
}

/**
 * Calm coordinator inspector for a folder Project overview. Folded while idle;
 * opens automatically while a proposed worker awaits your decision.
 */
export function WorkProjectCoordinator(props: WorkProjectCoordinatorProps) {
  const state = useWorkCoordinatorState({
    client: props.client,
    projectId: props.projectId,
    ...(props.changeRevision === undefined ? {} : { changeRevision: props.changeRevision }),
    ...(props.onRefreshThreads === undefined ? {} : { onRefreshThreads: props.onRefreshThreads }),
  });

  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string>();
  const accessLimit = useProjectAccessLimit(String(props.projectId));
  const [selectedLevels, setSelectedLevels] = useState<
    Readonly<Record<string, WorkCoordinatorWorkerLevel>>
  >({});

  const pendingCount =
    state.view?.proposals.filter((entry) => entry.proposal.status === "pending").length ?? 0;
  const anyPending = pendingCount > 0;

  useEffect(() => {
    if (anyPending) setOpen(true);
  }, [anyPending]);

  const sayWaiting = useContext(ProjectDecisionsWaitingContext);
  useEffect(() => {
    sayWaiting(pendingCount);
    return () => sayWaiting(0);
  }, [pendingCount, sayWaiting]);

  if (!state.supported) return null;

  const projectThreads = props.threads.filter(
    (thread) =>
      String(thread.projectId) === String(props.projectId) && thread.lifecycle === "active",
  );
  const projectConversationIds = new Set(
    (props.navigationRows ?? [])
      .filter((row) => row.projectConversation === true)
      .map((row) => row.threadId),
  );
  // Workers and the lasting Project conversation cannot be designated manually.
  const eligibleThreads = projectThreads.filter(
    (thread) =>
      thread.coordinatorThreadId === undefined && !projectConversationIds.has(String(thread.id)),
  );
  const selected =
    eligibleThreads.find((thread) => String(thread.id) === chosen) ?? eligibleThreads[0];

  const activeCoordinatorId =
    state.view?.designation.kind === "designated"
      ? state.view.designation.coordinatorThreadId
      : undefined;
  const activeCoordinator =
    activeCoordinatorId === undefined
      ? undefined
      : projectThreads.find((thread) => String(thread.id) === String(activeCoordinatorId));

  const groups = props.providerGroups ?? [];
  const workerNavRows: ReadonlyArray<ThreadNavigationItem> =
    props.navigationRows !== undefined
      ? props.navigationRows
      : projectThreads.map((thread) => ({
          threadId: String(thread.id),
          title: thread.title,
          projectId: String(thread.projectId),
          providerInstanceId: String(thread.providerInstanceId),
          modelId: String(thread.modelId),
          createdAt: thread.createdAt,
          updatedAt: threadActivityTime(thread),
          ...(thread.completedAt === undefined ? {} : { completedAt: thread.completedAt }),
          ...(thread.completionConfirmed === true ? { workDone: true } : {}),
          ...(thread.coordinatorThreadId === undefined
            ? {}
            : { coordinatorThreadId: String(thread.coordinatorThreadId) }),
        }));

  const workerRows =
    activeCoordinatorId === undefined
      ? []
      : workCoordinatorWorkerRows(workerNavRows, String(activeCoordinatorId), (row) =>
          row.modelId === undefined || row.providerInstanceId === undefined
            ? "Model unknown"
            : modelDisplayName(groups, {
                providerInstanceId: row.providerInstanceId,
                modelId: row.modelId,
              }),
        );

  const proposals = [...(state.view?.proposals ?? [])]
    .sort(
      (a, b) =>
        Number(b.proposal.status === "pending") - Number(a.proposal.status === "pending") ||
        b.proposal.proposedAt.localeCompare(a.proposal.proposedAt),
    )
    .slice(0, 50);

  const disabled = !state.current || state.busy;

  const summary = anyPending
    ? `${pendingCount} ${pendingCount === 1 ? "worker proposal awaits" : "worker proposals await"} your decision`
    : activeCoordinatorId !== undefined
      ? workerRows.length > 0
        ? `Coordinator: ${activeCoordinator?.title ?? "a thread in this Project"} · ${workerRows.length} ${workerRows.length === 1 ? "worker" : "workers"}`
        : `Coordinator: ${activeCoordinator?.title ?? "a thread in this Project"}`
      : "Choose a thread to coordinate workers in this Project";

  function executeDesignation(command: WorkCoordinatorCommand) {
    return state.mutate(async () => {
      if (props.client.executeCoordinator === undefined) {
        return {
          status: "refused",
          message: "This computer can't change which thread coordinates the workers.",
        };
      }
      return props.client.executeCoordinator(command);
    });
  }

  return (
    <ProjectOverviewInspector
      label="Coordinator and workers"
      onOpenChange={setOpen}
      open={open}
      summary={summary}
    >
      <section aria-label="Project coordinator" className="code-project-planner">
        <header className="code-project-overview__section-header">
          <h4>Coordinator</h4>
          <OctantButton
            aria-label="Refresh coordinator"
            onClick={state.refresh}
            size="icon-sm"
            title="Refresh coordinator"
            type="button"
            variant="ghost"
          >
            <RefreshCw aria-hidden="true" size={16} />
          </OctantButton>
        </header>
        <p className="oct-row-detail code-project-planner__help" title={COORDINATOR_RULE}>
          One thread coordinates workers in this Project; you approve proposed workers.
          <span className="sr-only"> {COORDINATOR_RULE}</span>
        </p>
        {!state.ready || state.failure !== undefined ? (
          <OctantAlert tone="warning">
            {!state.ready
              ? "Coordinator decisions need a connection to this computer. Reconnect and refresh before continuing."
              : state.failure}
          </OctantAlert>
        ) : null}
        {state.notice === undefined ? null : (
          <p role="status" className="oct-row-detail">
            {state.notice}
          </p>
        )}
        {state.view === undefined ? (
          <p role="status">Loading coordinator state…</p>
        ) : activeCoordinatorId === undefined ? (
          <div className="code-project-planner__controls">
            <OctantSelectField
              aria-label="Coordinator thread"
              disabled={disabled}
              onValueChange={setChosen}
              options={eligibleThreads.map((thread) => ({
                id: String(thread.id),
                label: thread.title,
              }))}
              placeholder={eligibleThreads.length === 0 ? "No threads yet" : "Choose a thread"}
              value={selected === undefined ? "" : String(selected.id)}
            />
            <OctantButton
              disabled={
                disabled || selected === undefined || props.client.executeCoordinator === undefined
              }
              onClick={() => {
                if (selected === undefined || state.view === undefined) return;
                void executeDesignation({
                  kind: "designate-work-coordinator-thread",
                  projectId: props.projectId,
                  threadId: selected.id,
                  expectedVersion: state.view.designationVersion,
                });
              }}
              type="button"
              variant="secondary"
            >
              Use this thread
            </OctantButton>
            {eligibleThreads.length === 0 ? (
              <p className="oct-meta">Create a thread in this Project first.</p>
            ) : null}
          </div>
        ) : (
          <div className="code-project-planner__controls">
            <span>{activeCoordinator?.title ?? "The chosen thread"}</span>
            <OctantButton
              onClick={() => props.onOpenThread(activeCoordinatorId, activeCoordinator?.title)}
              type="button"
              variant="ghost"
            >
              Open coordinator
            </OctantButton>
            <OctantButton
              aria-label="Stop using it as the coordinator"
              disabled={disabled || props.client.executeCoordinator === undefined}
              onClick={() => {
                if (state.view === undefined) return;
                void executeDesignation({
                  kind: "undesignate-work-coordinator-thread",
                  projectId: props.projectId,
                  expectedVersion: state.view.designationVersion,
                });
              }}
              type="button"
              variant="ghost"
            >
              Stop using it
            </OctantButton>
          </div>
        )}

        {workerRows.length > 0 ? (
          <div className="work-project-coordinator__workers">
            <h4>Workers</h4>
            <CoordinatorWorkerCards
              onOpenWorker={(threadId) => {
                const worker = projectThreads.find((t) => String(t.id) === threadId);
                props.onOpenThread(worker?.id ?? (threadId as ThreadId), worker?.title);
              }}
              rows={workerRows}
            />
          </div>
        ) : null}

        {proposals.length > 0 ? (
          <ul className="code-project-planner__proposals">
            {proposals.map((entry) => {
              const attempt = readWorkCoordinatorAttempt(entry);
              const proposed = entry.proposal.workerOptions?.access ?? "ask-first";
              const levelOptions = allowedApprovalLevels(proposed, accessLimit);
              const level = chosenApprovalLevel(
                entry,
                selectedLevels[String(entry.proposal.id)],
                accessLimit,
              );
              const coordinatorForProposal =
                projectThreads.find(
                  (thread) => String(thread.id) === String(entry.proposal.coordinatorThreadId),
                ) ?? activeCoordinator;
              const folder = entry.proposal.workerOptions?.workingDirectory;
              return (
                <li key={String(entry.proposal.id)}>
                  <h5>{entry.proposal.title}</h5>
                  <p className="oct-meta">
                    {entry.proposal.status === "confirmed"
                      ? "Approved"
                      : entry.proposal.status === "declined"
                        ? "Declined"
                        : "Awaiting your decision"}{" "}
                    · {accessLevelName(proposed)}
                    {folder !== undefined && String(folder) !== "."
                      ? ` · Folder: ${String(folder)}`
                      : ""}{" "}
                    ·{" "}
                    <time dateTime={entry.proposal.proposedAt}>
                      {absoluteTimeFormatter.format(entry.proposal.proposedAt)}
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
                      Review the current settings before approving again.
                    </p>
                  ) : null}
                  {entry.proposal.status === "pending" && attempt.status === "blocked" ? (
                    <OctantButton
                      onClick={() => props.onOpenThread(attempt.threadId, entry.proposal.title)}
                      type="button"
                      variant="ghost"
                    >
                      Inspect submitted thread
                    </OctantButton>
                  ) : null}
                  {entry.proposal.status === "confirmed" ? (
                    <OctantButton
                      onClick={() => {
                        if (entry.proposal.status === "confirmed") {
                          props.onOpenThread(entry.proposal.createdThreadId, entry.proposal.title);
                        }
                      }}
                      type="button"
                      variant="ghost"
                    >
                      Open worker
                    </OctantButton>
                  ) : entry.proposal.status !== "pending" ? null : (
                    <div className="code-project-planner__controls">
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
                      <OctantButton
                        disabled={
                          disabled ||
                          attempt.status !== "none" ||
                          coordinatorForProposal === undefined ||
                          props.client.executeCoordinatorProposal === undefined
                        }
                        onClick={onFirstPress(() => {
                          if (coordinatorForProposal === undefined) return;
                          void state.mutate(() =>
                            approveWorkCoordinatorProposal({
                              entry,
                              coordinatorThread: coordinatorForProposal,
                              level,
                              client: props.client,
                              ...(props.turnClient === undefined
                                ? {}
                                : { turnClient: props.turnClient }),
                              ...(props.hostId === undefined ? {} : { hostId: props.hostId }),
                            }),
                          );
                        })}
                        type="button"
                        variant="secondary"
                      >
                        Approve and start
                      </OctantButton>
                      <OctantButton
                        disabled={
                          disabled ||
                          attempt.status === "blocked" ||
                          props.client.executeCoordinatorProposal === undefined
                        }
                        onClick={onFirstPress(
                          () =>
                            void state.mutate(async () =>
                              props.client.executeCoordinatorProposal === undefined
                                ? {
                                    status: "refused",
                                    message: "Proposal decisions are unavailable.",
                                  }
                                : props.client.executeCoordinatorProposal({
                                    kind: "decline-work-coordinator-proposal",
                                    proposalId: entry.proposal.id,
                                    expectedVersion: entry.proposalVersion,
                                  }),
                            ),
                        )}
                        type="button"
                        variant="ghost"
                      >
                        Decline
                      </OctantButton>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : activeCoordinatorId !== undefined ? (
          <p className="oct-meta">
            Open the coordinator thread to ask it to break work across workers.
          </p>
        ) : null}
      </section>
    </ProjectOverviewInspector>
  );
}
