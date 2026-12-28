import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeThreadWorkingDirectory,
  decodeThreadId,
  type ThreadId,
  decodeFolderTurnId,
  decodeFolderTurnRequestId,
  type CreateFolderThreadCommand,
  type ProjectAccessLimit,
  type WorkCoordinatorWorkerLevel,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import type { HostId } from "@octant/contracts/host";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import type { FolderTurnClient } from "@octant/client-runtime/folder-turn-client";
import { accessLevelName } from "@octant/domain/access-level-names";
import {
  levelWithinProjectLimit,
  permissionModeOfFolderThreadAccess,
} from "@octant/domain/guardrail-policy";
import {
  finishWorkCoordinatorAttempt,
  reserveWorkCoordinatorAttempt,
  workCoordinatorAttemptStorage,
  type WorkCoordinatorAttemptStorage,
  type WorkCoordinatorProposalEntry,
} from "./workCoordinatorProposalAttempt";

const LEVEL_RANK: Readonly<Record<WorkCoordinatorWorkerLevel, number>> = {
  "ask-first": 0,
  "auto-accept-edits": 1,
  auto: 2,
  "full-access": 3,
};

const LEVELS: ReadonlyArray<WorkCoordinatorWorkerLevel> = [
  "ask-first",
  "auto-accept-edits",
  "auto",
  "full-access",
];

/**
 * Levels a person may approve for a proposal: never above what was proposed,
 * nor above the Project's highest.
 */
export function allowedApprovalLevels(
  proposed: WorkCoordinatorWorkerLevel,
  accessLimit?: ProjectAccessLimit,
): ReadonlyArray<{ readonly id: WorkCoordinatorWorkerLevel; readonly label: string }> {
  const maxRank = LEVEL_RANK[proposed];
  return LEVELS.filter(
    (id) =>
      LEVEL_RANK[id] <= maxRank &&
      levelWithinProjectLimit(permissionModeOfFolderThreadAccess(id), accessLimit),
  ).map((id) => ({
    id,
    label: accessLevelName(id),
  }));
}

/**
 * The level an approval starts the worker at: the person's pick, else the one
 * proposed, else Ask first where the Project no longer allows that one.
 */
export function chosenApprovalLevel(
  entry: WorkCoordinatorProposalEntry,
  picked: WorkCoordinatorWorkerLevel | undefined,
  accessLimit: ProjectAccessLimit | undefined,
): WorkCoordinatorWorkerLevel {
  const proposed = entry.proposal.workerOptions?.access ?? "ask-first";
  const allowed = allowedApprovalLevels(proposed, accessLimit);
  return [picked, proposed].find((level) => allowed.some(({ id }) => id === level)) ?? "ask-first";
}

export type ApproveWorkCoordinatorProposalOutcome =
  | {
      readonly status: "confirmed";
      readonly thread: ThreadWithFolderGrant;
      readonly notice: string;
    }
  | { readonly status: "refused"; readonly message: string };

/**
 * Reserves one worker thread id in session storage, confirms the proposal on
 * this computer, and sends the worker's first message only after confirmation
 * succeeds.
 */
export async function approveWorkCoordinatorProposal(input: {
  readonly entry: WorkCoordinatorProposalEntry;
  readonly coordinatorThread: ThreadWithFolderGrant;
  readonly level: WorkCoordinatorWorkerLevel;
  readonly client: Pick<FolderThreadClient, "executeCoordinatorProposal">;
  readonly turnClient?: Pick<FolderTurnClient, "startFirstTurn">;
  readonly hostId?: HostId;
  readonly storage?: WorkCoordinatorAttemptStorage | undefined;
  readonly generateThreadId?: () => ThreadId;
}): Promise<ApproveWorkCoordinatorProposalOutcome> {
  const { entry, coordinatorThread, level, client } = input;
  if (client.executeCoordinatorProposal === undefined) {
    return { status: "refused", message: "Proposal decisions are unavailable on this computer." };
  }
  const bindingRevisionId = coordinatorThread.bindingRevisionId;
  if (bindingRevisionId === undefined) {
    return {
      status: "refused",
      message:
        "The coordinator thread has no active Project folder binding. Reopen the Project before approving.",
    };
  }
  const hostId = input.hostId;
  if (hostId === undefined) {
    return {
      status: "refused",
      message: "This computer is not connected yet. Reconnect and refresh before approving.",
    };
  }
  const threadId = input.generateThreadId?.() ?? decodeThreadId(globalThis.crypto.randomUUID());
  const storage = input.storage === undefined ? workCoordinatorAttemptStorage() : input.storage;
  const reservation = reserveWorkCoordinatorAttempt(entry, threadId, storage);
  if (reservation.status === "unavailable") {
    return {
      status: "refused",
      message:
        "This window cannot retain approval identity. Session storage is required before approving.",
    };
  }
  if (reservation.status === "blocked") {
    return {
      status: "refused",
      message:
        "An approval is already unresolved for this proposal. Inspect the submitted thread before trying again.",
    };
  }

  const workingDirectory =
    entry.proposal.workerOptions?.workingDirectory ??
    coordinatorThread.workingDirectory ??
    decodeThreadWorkingDirectory(".");
  const workingFolderId =
    entry.proposal.workerOptions?.workingFolderId ?? coordinatorThread.workingFolderId;

  const providerInstanceId =
    entry.proposal.workerOptions?.providerInstanceId ?? coordinatorThread.providerInstanceId;
  const modelId = entry.proposal.workerOptions?.modelId ?? coordinatorThread.modelId;

  const creation: CreateFolderThreadCommand = {
    kind: THREAD_COMMAND.folder.create,
    threadId,
    hostId,
    projectId: entry.proposal.projectId,
    title: entry.proposal.title,
    providerInstanceId,
    modelId,
    ...(entry.proposal.workerOptions?.modelOptionValues !== undefined &&
    entry.proposal.workerOptions.providerInstanceId !== undefined &&
    entry.proposal.workerOptions.modelId !== undefined
      ? { modelOptionValues: entry.proposal.workerOptions.modelOptionValues }
      : {}),
    bindingRevisionId,
    workingDirectory,
    ...(workingFolderId === undefined ? {} : { workingFolderId }),
    access: level,
    ...(coordinatorThread.fullAccessSandbox === true && level === "full-access"
      ? { fullAccessSandbox: true }
      : {}),
  };

  let outcome: Awaited<ReturnType<NonNullable<FolderThreadClient["executeCoordinatorProposal"]>>>;
  try {
    outcome = await client.executeCoordinatorProposal({
      kind: "confirm-work-coordinator-proposal",
      proposalId: entry.proposal.id,
      expectedVersion: entry.proposalVersion,
      creation,
    });
  } catch (error) {
    return {
      status: "refused",
      message:
        error instanceof Error && error.message.trim() !== ""
          ? `${error.message} Inspect the submitted thread before approving again.`
          : "The connection was interrupted before confirmation completed. Inspect the submitted thread before approving again.",
    };
  }

  if (outcome.status === "refused") {
    if (outcome.reason === "creation-not-started") {
      finishWorkCoordinatorAttempt(entry, storage);
      return {
        status: "refused",
        message: `${outcome.message} Creation did not start. Refresh before approving again.`,
      };
    }
    return { status: "refused", message: outcome.message };
  }

  if (
    outcome.status !== "confirmed" ||
    outcome.proposal.status !== "confirmed" ||
    !("kind" in outcome.creation) ||
    outcome.creation.kind !== "thread-created" ||
    String(outcome.creation.thread.id) !== String(threadId)
  ) {
    return {
      status: "refused",
      message:
        "This computer did not confirm the submitted worker identity. Inspect the thread before continuing.",
    };
  }

  finishWorkCoordinatorAttempt(entry, storage);

  const created = outcome.creation.thread;
  if (input.turnClient !== undefined && input.hostId !== undefined) {
    try {
      const started = await input.turnClient.startFirstTurn({
        kind: THREAD_COMMAND.folder.startTurn,
        requestId: decodeFolderTurnRequestId(globalThis.crypto.randomUUID()),
        threadId: created.id,
        turnId: decodeFolderTurnId(globalThis.crypto.randomUUID()),
        prompt: entry.proposal.intent,
        authority: {
          hostId: input.hostId,
          projectId: created.projectId,
          bindingRevisionId: created.bindingRevisionId ?? bindingRevisionId,
          ...(created.workingFolderId === undefined
            ? {}
            : { workingFolderId: created.workingFolderId }),
          workingDirectory: created.workingDirectory ?? decodeThreadWorkingDirectory("."),
          confinementPosture: "project-root-confined",
          providerInstanceId: created.providerInstanceId,
          modelId: created.modelId,
        },
      });
      if (started.kind === "accepted") {
        return {
          status: "confirmed",
          thread: created,
          notice: `Started worker “${created.title}”.`,
        };
      }
      return {
        status: "confirmed",
        thread: created,
        notice: `Created worker “${created.title}”, but its first message did not start. Open it to send the message.`,
      };
    } catch {
      return {
        status: "confirmed",
        thread: created,
        notice: `Created worker “${created.title}”, but its first message could not be sent. Open it to continue.`,
      };
    }
  }

  return {
    status: "confirmed",
    thread: created,
    notice: `Created worker “${created.title}”.`,
  };
}
