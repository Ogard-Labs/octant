import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  type Thread,
  decodeCodeOperationId,
  decodeProviderSessionId,
  decodeFolderTurnId,
  decodeFolderTurnRequestId,
  type ThreadWithoutFolder,
  type FolderlessThreadView,
  type CodeEvidenceReference,
  type CodeOperationCommand,
  type CodeOperationResult,
  type ThreadWithCheckout,
  type ThreadId,
  type SideTaskReportDeliveryMark,
  type SideTaskReportOwed,
  type ThreadDeliveryMark,
  type WindowId,
  type ThreadWithFolderGrant,
  type FolderTurnLookupResult,
  type FolderTurnState,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { CheckoutThreadServiceError } from "../checkout/checkoutThreadService";
import { FolderTurnServiceError } from "../folder/folderTurnService";
import {
  FolderlessThreadServiceError,
  type FolderlessThreadService,
} from "../folderless/folderlessThreadService";
import { sideTaskReportDeliveryPrompt } from "./sideTaskReportDeliveryPrompt";

/**
 * What the service asks a mode when owed side-task reports want a delivery
 * turn in the parent. `alreadyDelivered` answers whether a parent turn
 * already carries a report mark naming the id — coverage is per report,
 * because one turn may cover any subset of what is owed. `dispatch` admits
 * the one journaled delivery turn and answers whether it landed.
 */
/**
 * `refused` is only for a parent that no longer exists, so the report could
 * never land. Every other refusal names a standing a person can change: the
 * parent is busy, archived, marked Done or paused, its mode is off, or its
 * sign-in runs only turns a person sends. Those wait, so nothing is dropped.
 */
export interface SideTaskReportDeliveryModePort {
  readonly alreadyDelivered: (
    parentThreadId: string,
    reportId: string,
  ) => boolean | Promise<boolean>;
  readonly dispatch: (
    parentThreadId: string,
    reports: ReadonlyArray<SideTaskReportOwed>,
  ) => Promise<
    | { readonly kind: "dispatched" }
    | {
        readonly kind: "deferred";
        readonly detail: string;
        /**
         * The parent's own turn runs, its session is compacted, or it changed
         * a moment ago: what keeps the report out ends by itself.
         */
        readonly parentRunning?: true;
      }
    | { readonly kind: "refused"; readonly detail: string }
  >;
}

/**
 * Says whether a deferred report waits for the parent's own turn, which ends
 * and lets it in, or for a state a person has to change. Asked on both sides
 * of the try, since the turn that kept the report out may end during it.
 */
export function noteRunningParent(
  port: SideTaskReportDeliveryModePort,
  running: (parentThreadId: string) => boolean,
): SideTaskReportDeliveryModePort {
  return {
    alreadyDelivered: port.alreadyDelivered,
    dispatch: async (parentThreadId, reports) => {
      const before = running(parentThreadId);
      const result = await port.dispatch(parentThreadId, reports);
      return result.kind === "deferred" && (before || running(parentThreadId))
        ? { ...result, parentRunning: true }
        : result;
    },
  };
}

/** A deletion is final from its request on: no reopen brings the thread back. */
const threadIsGone = (thread: Pick<Thread, "lifecycle">): boolean =>
  thread.lifecycle === "deleting" || thread.lifecycle === "deleted";

const refusalDetail = (error: unknown): string =>
  error instanceof Error ? error.message : "The delivery could not be admitted.";

const reportMark = (reports: ReadonlyArray<SideTaskReportOwed>): SideTaskReportDeliveryMark => ({
  kind: "side-task-report",
  reportIds: reports.map((report) => report.reportId),
});

/**
 * The turn a mode journaled must carry a report mark naming every report the
 * batch asked for; a mark covering only some would settle reports the turn
 * never carried, so a partial answer refuses rather than claims delivery.
 */
function sideTaskReportReceipt(
  reports: ReadonlyArray<SideTaskReportOwed>,
  mark: ThreadDeliveryMark | undefined,
): { readonly kind: "dispatched" } | { readonly kind: "deferred"; readonly detail: string } {
  if (mark?.kind !== "side-task-report") {
    return {
      kind: "deferred",
      detail: "The parent did not journal a side-task report delivery mark.",
    };
  }
  const covered = new Set(mark.reportIds.map(String));
  if (reports.some((report) => !covered.has(String(report.reportId)))) {
    return {
      kind: "deferred",
      detail: "The parent's delivery mark covers only some of the requested reports.",
    };
  }
  return { kind: "dispatched" };
}

const markCovers = (mark: ThreadDeliveryMark | undefined, reportId: string): boolean =>
  mark?.kind === "side-task-report" && mark.reportIds.some((id) => String(id) === reportId);

/**
 * A Work parent takes the reports as one ordinary turn, under the host scope
 * a delivery owes its parent by. Work being off, the parent marked Done, or a
 * mid-turn parent is waited out rather than failed: the reports stay owed and
 * the parent's next commit or the retry cadence tries again.
 */
export function createWorkSideTaskReportDeliveryPort(input: {
  readonly uuid: () => string;
  readonly isEnabled: () => boolean;
  readonly readThread: (threadId: ThreadId) => ThreadWithFolderGrant | undefined;
  readonly listTurns: (threadId: ThreadId) => ReadonlyArray<FolderTurnState>;
  readonly startFirstTurn: (windowId: WindowId, input: unknown) => Promise<FolderTurnLookupResult>;
}): SideTaskReportDeliveryModePort {
  return {
    alreadyDelivered: (parentThreadId, reportId) =>
      input
        .listTurns(decodeThreadId(parentThreadId))
        .some((turn) => markCovers(turn.delivery, reportId)),
    dispatch: async (parentThreadId, reports) => {
      const first = reports[0];
      if (first === undefined || first.parentMode !== THREAD_ROUTE.folder) {
        return { kind: "refused", detail: "No side-task reports were supplied." };
      }
      const delivery = reportMark(reports);
      if (!input.isEnabled()) {
        return { kind: "deferred", detail: "Folder threads are turned off on this host." };
      }
      const thread = input.readThread(decodeThreadId(parentThreadId));
      if (thread === undefined || threadIsGone(thread)) {
        return { kind: "refused", detail: "The parent thread is gone." };
      }
      if (thread.bindingRevisionId === undefined) {
        return { kind: "deferred", detail: "The parent thread no longer has a linked folder." };
      }
      if (thread.completionConfirmed === true) {
        return { kind: "deferred", detail: "The parent thread is marked Done." };
      }
      try {
        const result = await input.startFirstTurn(ROUTINE_HOST_SCOPE_ID, {
          kind: THREAD_COMMAND.folder.startTurn,
          requestId: decodeFolderTurnRequestId(input.uuid()),
          threadId: thread.id,
          turnId: decodeFolderTurnId(input.uuid()),
          prompt: sideTaskReportDeliveryPrompt(reports),
          authority: {
            hostId: LOCAL_HOST_ID,
            projectId: thread.projectId,
            bindingRevisionId: thread.bindingRevisionId,
            workingDirectory: ".",
            confinementPosture: "project-root-confined",
            providerInstanceId: thread.providerInstanceId,
            modelId: thread.modelId,
          },
          delivery,
        });
        return result.kind === "accepted"
          ? sideTaskReportReceipt(reports, result.turn.delivery)
          : {
              kind: "deferred",
              detail:
                "message" in result && typeof result.message === "string"
                  ? result.message
                  : "The delivery was not admitted.",
            };
      } catch (error) {
        if (error instanceof FolderTurnServiceError && error.failure.category === "stale") {
          return {
            kind: "deferred",
            detail: "The parent thread is mid-turn.",
            parentRunning: true,
          };
        }
        if (input.readThread(thread.id)?.completionConfirmed === true) {
          return { kind: "deferred", detail: "The parent thread is marked Done." };
        }
        return { kind: "deferred", detail: refusalDetail(error) };
      }
    },
  };
}

/**
 * A Code parent takes the reports as one provider turn, staged as evidence and
 * admitted through the ordinary operation path so its replay and recovery
 * rules apply unchanged.
 */
export function createCodeSideTaskReportDeliveryPort(input: {
  readonly uuid: () => string;
  readonly readThread: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  /** Whether the thread's session is being compacted, which holds every new turn. */
  readonly compacting?: (threadId: ThreadId) => boolean;
  readonly busy: (threadId: ThreadId) => boolean;
  /** The report marks journaled on the thread's conversation turns. */
  readonly turnDeliveryMarks: (threadId: string) => ReadonlyArray<ThreadDeliveryMark>;
  readonly stageEvidence?: (
    windowId: WindowId,
    threadId: ThreadId,
    text: string,
  ) => Promise<CodeEvidenceReference> | CodeEvidenceReference;
  readonly executeOperation?: (
    windowId: WindowId,
    command: CodeOperationCommand,
  ) => Promise<CodeOperationResult> | CodeOperationResult;
}): SideTaskReportDeliveryModePort {
  return {
    alreadyDelivered: (parentThreadId, reportId) =>
      input.turnDeliveryMarks(parentThreadId).some((mark) => markCovers(mark, reportId)),
    dispatch: async (parentThreadId, reports) => {
      const first = reports[0];
      if (first === undefined || first.parentMode !== THREAD_ROUTE.checkout) {
        return { kind: "refused", detail: "No side-task reports were supplied." };
      }
      const delivery = reportMark(reports);
      const thread = input.readThread(decodeThreadId(parentThreadId));
      if (thread === undefined) {
        return { kind: "refused", detail: "The parent thread is gone." };
      }
      if (
        input.stageEvidence === undefined ||
        input.executeOperation === undefined ||
        input.busy(thread.id)
      ) {
        return { kind: "deferred", detail: "The parent cannot take a turn right now." };
      }
      if (input.compacting?.(thread.id) === true) {
        return { kind: "deferred", detail: "The parent thread's session is being compacted." };
      }
      try {
        const prompt = await input.stageEvidence(
          ROUTINE_HOST_SCOPE_ID,
          thread.id,
          sideTaskReportDeliveryPrompt(reports),
        );
        const result = await input.executeOperation(ROUTINE_HOST_SCOPE_ID, {
          kind: "start-provider-turn",
          operationId: decodeCodeOperationId(input.uuid()),
          threadId: thread.id,
          checkoutId: thread.checkoutId,
          sessionId: decodeProviderSessionId(input.uuid()),
          prompt,
          delivery,
        });
        return result.kind === "provider-turn-state" &&
          (result.state === "running" || result.state === "waiting" || result.state === "completed")
          ? sideTaskReportReceipt(reports, result.delivery)
          : {
              kind: "deferred",
              detail:
                result.kind === "provider-turn-state" && result.failure !== undefined
                  ? result.failure.message
                  : "The delivery was not admitted.",
            };
      } catch (error) {
        if (error instanceof CheckoutThreadServiceError && error.failure.category === "waiting") {
          return { kind: "deferred", detail: error.failure.message };
        }
        return { kind: "deferred", detail: refusalDetail(error) };
      }
    },
  };
}

/**
 * A Chat parent takes the reports as one host-composed turn, admitted through
 * the ordinary Chat command path like an agent-result delivery. The command
 * names the report ids; the service composes the prompt from the journaled
 * reports and journals the turn with the report mark.
 */
export function createFolderlessSideTaskReportDeliveryPort(input: {
  readonly readThread: (threadId: ThreadId) => ThreadWithoutFolder | undefined;
  readonly readThreadView: (threadId: ThreadId) => FolderlessThreadView | undefined;
  readonly [THREAD_ROUTE.text]: Pick<FolderlessThreadService, "read" | "execute">;
}): SideTaskReportDeliveryModePort {
  return {
    alreadyDelivered: (parentThreadId, reportId) => {
      const threadId = decodeThreadId(parentThreadId);
      return (input.readThreadView(threadId)?.turns ?? []).some((turn) =>
        markCovers(turn.delivery, reportId),
      );
    },
    dispatch: async (parentThreadId, reports) => {
      const first = reports[0];
      if (first === undefined || first.parentMode !== THREAD_ROUTE.text) {
        return { kind: "refused", detail: "No side-task reports were supplied." };
      }
      const threadId = decodeThreadId(parentThreadId);
      const parent = input.readThread(threadId);
      if (parent === undefined || threadIsGone(parent)) {
        return { kind: "refused", detail: "The parent thread is gone." };
      }
      try {
        const thread = input[THREAD_ROUTE.text].read(threadId).thread;
        const result = await input[THREAD_ROUTE.text].execute({
          kind: THREAD_COMMAND.text.deliverSideTaskReport,
          threadId: thread.id,
          expectedVersion: thread.version,
          reportIds: reports.map((report) => report.reportId),
        });
        return result.kind === "turn-created"
          ? sideTaskReportReceipt(reports, result.turn.delivery)
          : { kind: "deferred", detail: "The delivery was not admitted." };
      } catch (error) {
        // A thread changed under the delivery a moment ago clears by itself,
        // so the report still holds a settle meanwhile. `waiting` also covers a
        // model pool with no model to take the turn, which only the person can
        // change: whether a turn is running is asked of the thread itself.
        if (error instanceof FolderlessThreadServiceError && error.failure.category === "stale") {
          return {
            kind: "deferred",
            detail: "The parent thread changed. Trying again.",
            parentRunning: true,
          };
        }
        if (error instanceof FolderlessThreadServiceError && error.failure.category === "waiting") {
          return { kind: "deferred", detail: error.failure.message };
        }
        return {
          kind: "deferred",
          detail: error instanceof Error ? error.message : "The delivery could not be admitted.",
        };
      }
    },
  };
}
