import { THREAD_PROTOCOL, THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  automationDispatchPromptText,
  automationFileContext,
  automationTurnExternalData,
  automationTurnTask,
} from "./automationFileContext";
import { automationPromptDigest } from "./automationAuthorityRevalidation";
import { automationMessageSender } from "./automationMessageSender";
import { automationFolderTurnId } from "./automationRunIdentity";
import {
  automationFollowUpTurnPrompt,
  automationThreadFinishedTargetReference,
  automationThreadFinishedTurnPrompt,
  type AutomationThreadRun,
  type ThreadId,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import {
  decodeStartFolderThreadTurnCommand,
  decodeFolderTurnRequestId,
  type FolderTurnRequestId,
  type FolderTurnState,
  type FolderExternalInputReceipt,
  type StartFolderThreadTurnCommand,
} from "@octant/contracts/folder-turns";
import { sameWorkExternalInput, folderExternalInputReceipt } from "../folder/workExternalInput";
import { FolderTurnServiceError, type FolderTurnStartOptions } from "../folder/folderTurnService";
import type {
  AutomationFolderDispatchPort,
  AutomationFirstTurnLaunchOutcome,
  AutomationThreadCreationOutcome,
} from "./automationModeDispatchPorts";
import { automationThreadTitle } from "./automationDispatchService";

export interface AutomationFolderThreadRouteService {
  readonly execute: (
    scopeId: WindowId,
    command: unknown,
  ) => Promise<{
    readonly kind: string;
    readonly thread?: { readonly id: ThreadId };
  }>;
  readonly bootstrap: (windowId: WindowId) => Promise<{
    readonly threads: ReadonlyArray<{
      readonly id: ThreadId;
      readonly workingDirectory?: string | undefined;
    }>;
  }>;
}

export interface AutomationFolderTurnService {
  readonly startFirstTurn: (
    scopeId: WindowId,
    command: unknown,
    options?: Pick<
      FolderTurnStartOptions,
      "accessCeiling" | "runLevel" | "externalData" | "admissionCurrent" | "routineRun" | "sender"
    >,
  ) => Promise<{
    readonly kind: string;
    readonly turn?: {
      readonly requestId: string;
      readonly status?: string;
      readonly externalInput?: FolderTurnState["externalInput"];
    };
    readonly message?: string;
  }>;
}

export interface CreateAutomationFolderDispatchPortOptions {
  readonly threads: AutomationFolderThreadRouteService;
  readonly turns: AutomationFolderTurnService;
  readonly clock: () => UtcTimestamp;
  readonly uuid: () => string;
  /** Existing host projection, required to prove input-backed acceptance before live source reads. */
  readonly readTurn?: (requestId: FolderTurnRequestId) => FolderTurnState | undefined;
  readonly prepareFileInput?: (
    run: AutomationThreadRun,
    signal: AbortSignal,
  ) => Promise<(() => boolean) | undefined>;
  readonly markFileInput?: (input: {
    readonly run: AutomationThreadRun;
    readonly threadId: ThreadId;
    readonly contentReference: string;
  }) => boolean;
  /**
   * Whether a run's Project on a server can be reached now. A folder thread
   * there is created on this host alone, so without asking first a server
   * that cannot be reached would show only as the turn's refused calls.
   */
  readonly reachServer?: (run: AutomationThreadRun) => Promise<AutomationServerReach>;
}

export type AutomationServerReach =
  | { readonly kind: "not-on-a-server" }
  | { readonly kind: "reachable" }
  | { readonly kind: "unreachable"; readonly message: string };

/**
 * Production Work adapter for Automation A4. Creates Project-bound threads
 * through the ordinary folder grant checks and starts/recovers the
 * first provider turn through {@link FolderTurnService.startFirstTurn}, which
 * owns request-id idempotency for the occurrence's first-turn identity.
 */
export function createAutomationFolderDispatchPort(
  options: CreateAutomationFolderDispatchPortOptions,
): AutomationFolderDispatchPort {
  return {
    available: true,
    unavailableReason: undefined,
    async createThread(input) {
      return createFolderThread(options, input);
    },
    async startOrRecoverFirstTurn(input) {
      return startOrRecover(options, input);
    },
  };
}

async function createFolderThread(
  options: CreateAutomationFolderDispatchPortOptions,
  input: {
    readonly run: AutomationThreadRun;
    readonly threadId: ThreadId;
    readonly title: string;
    readonly scopeId: WindowId;
  },
): Promise<AutomationThreadCreationOutcome> {
  const existing = await readThreadIfPresent(options.threads, input.scopeId, input.threadId);
  if (existing) {
    return { kind: "existing", threadId: input.threadId as never };
  }

  const snapshot = input.run.definitionSnapshot;
  if (snapshot.binding.kind !== THREAD_ROUTE.folder) {
    return {
      kind: "failed",
      reason: "thread-creation-failed",
      message: "Automation binding is missing.",
    };
  }
  const reach = await options.reachServer?.(input.run);
  if (reach?.kind === "unreachable") {
    return { kind: "failed", reason: "unavailable", message: reach.message };
  }
  const now = options.clock();
  const title = input.title.length > 0 ? input.title : automationThreadTitle(snapshot.displayName);

  try {
    const created = await options.threads.execute(input.scopeId, {
      kind: THREAD_COMMAND.folder.create,
      threadId: input.threadId,
      projectId: snapshot.projectId,
      title,
      providerInstanceId: snapshot.executionProfile.providerInstanceId,
      modelId: snapshot.executionProfile.modelId,
      hostId: LOCAL_HOST_ID,
      bindingRevisionId: snapshot.binding.bindingRevisionId,
      workingDirectory: ".",
    });
    if (created.kind === "thread-created" && created.thread !== undefined) {
      return {
        kind: "created",
        threadId: created.thread.id as never,
        createdAt: now,
      };
    }
    return {
      kind: "failed",
      reason: "thread-creation-failed",
      message: "The host did not confirm that the thread was created.",
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Thread creation failed.";
    if (/already exists/i.test(message)) {
      const raced = await readThreadIfPresent(options.threads, input.scopeId, input.threadId);
      if (raced) {
        return { kind: "existing", threadId: input.threadId as never };
      }
    }
    return {
      kind: "failed",
      reason: mapCreationFailure(error),
      message,
    };
  }
}

async function startOrRecover(
  options: CreateAutomationFolderDispatchPortOptions,
  input: {
    readonly run: AutomationThreadRun;
    readonly threadId: ThreadId;
    readonly firstTurnRequestId: string;
    readonly promptDigest: string;
    readonly scopeId: WindowId;
    readonly threadProfile?: { readonly providerInstanceId: string; readonly modelId: string };
  },
): Promise<AutomationFirstTurnLaunchOutcome> {
  const snapshot = input.run.definitionSnapshot;
  if (snapshot.binding.kind !== THREAD_ROUTE.folder) {
    return {
      kind: "failed",
      reason: "provider-launch-failed",
      message: "Automation binding is missing for the first turn.",
      sentNothing: true,
    };
  }
  // The outside content the thread records reading, and what of it the turn
  // carries beside its task (none when a webhook task's placeholders took it).
  const fileContext = automationFileContext(input.run);
  const externalData = automationTurnExternalData(input.run);
  // A follow-up goes back into a thread a person made, which may work in a
  // subfolder of the Project; its turn names that folder, as the person's own
  // next turn would.
  const followUp = snapshot.targetPolicy === "same-thread";
  const workingDirectory = followUp
    ? ((await readThreadWorkingDirectory(options.threads, input.scopeId, input.threadId)) ?? ".")
    : ".";
  const turnId = automationFolderTurnId(input.run);
  // A prompt the turn would refuse fails the run here, rather than throwing
  // past this port's failure path; nothing has been sent yet.
  let command: ReturnType<typeof decodeStartFolderThreadTurnCommand>;
  try {
    command = decodeStartFolderThreadTurnCommand({
      kind: THREAD_COMMAND.folder.startTurn,
      requestId: decodeFolderTurnRequestId(String(input.firstTurnRequestId)),
      threadId: input.threadId,
      turnId,
      prompt:
        input.run.occurrence.kind === "thread-finished"
          ? automationThreadFinishedTurnPrompt(
              snapshot.taskPrompt,
              automationThreadFinishedTargetReference(input.run.occurrence),
            )
          : followUp
            ? automationFollowUpTurnPrompt(automationTurnTask(input.run))
            : automationTurnTask(input.run),
      // A routine that starts each run fresh asks for a clean session in its
      // thread, with none of the thread's earlier conversation.
      ...(snapshot.sessionPolicy === "fresh-each-run" ? { freshContext: true } : {}),
      authority: {
        hostId: LOCAL_HOST_ID,
        projectId: snapshot.projectId,
        bindingRevisionId: snapshot.binding.bindingRevisionId,
        workingDirectory,
        confinementPosture: "project-root-confined" as const,
        providerInstanceId:
          input.threadProfile?.providerInstanceId ?? snapshot.executionProfile.providerInstanceId,
        modelId: input.threadProfile?.modelId ?? snapshot.executionProfile.modelId,
      },
    });
  } catch {
    return {
      kind: "failed",
      reason: "provider-launch-failed",
      message: "The automation's first turn could not be built. No task was sent.",
      sentNothing: true,
    };
  }

  try {
    const expectedInput =
      externalData === undefined ? undefined : folderExternalInputReceipt(externalData);
    if (fileContext !== undefined) {
      if (
        options.readTurn === undefined ||
        input.promptDigest !== automationPromptDigest(automationDispatchPromptText(input.run))
      )
        return { ...unconfirmedFileInput(), sentNothing: true };
      const retained = options.readTurn(command.requestId);
      if (retained !== undefined) {
        if (!matchesFileAcceptance(retained, command, expectedInput)) return unconfirmedFileInput();
        // This is the original acceptance, not a new delivery or a provider-completion claim.
        return {
          kind: "accepted",
          runtimeReceipt: `${THREAD_PROTOCOL.folderTurn}:${String(input.firstTurnRequestId)}`,
          acceptedAt: retained.acceptedAt,
        };
      }
    }
    const fileCurrent =
      fileContext === undefined ? undefined : await prepareFileAdmission(options, input.run);
    if (
      fileContext !== undefined &&
      (fileCurrent?.() !== true || options.markFileInput === undefined)
    )
      return {
        kind: "failed",
        reason: "provider-launch-failed",
        message: "File input delivery is unavailable or its retained admission changed.",
        sentNothing: true,
      };
    if (
      fileContext !== undefined &&
      options.markFileInput?.({
        run: input.run,
        threadId: input.threadId,
        contentReference: fileContext.referenceId,
      }) !== true
    )
      return {
        kind: "failed",
        reason: "provider-launch-failed",
        message: "The observed file context could not be recorded. No task was sent.",
        sentNothing: true,
      };
    const result = await options.turns.startFirstTurn(input.scopeId, command, {
      // The run this turn is for, handed over here and nowhere else, so only
      // this turn can report the run's result.
      routineRun: {
        automationId: input.run.automationId,
        runId: input.run.id,
        ...(snapshot.quietWhenNothingToDo === true ? { quietWhenNothingToDo: true } : {}),
      },
      sender: automationMessageSender(
        input.run,
        command.prompt,
        input.run.occurrence.kind === "thread-finished"
          ? snapshot.taskPrompt
          : automationTurnTask(input.run),
      ),
      ...(fileContext === undefined
        ? {}
        : {
            ...(externalData === undefined ? {} : { externalData }),
            admissionCurrent: () => fileCurrent?.() === true,
          }),
      // A routine runs at the level it was given, above its thread's own
      // included. With none, a run in an existing thread takes that thread's
      // level, which the person set themselves, and a new thread asks first
      // unless the routine's captured authority itself accepts edits.
      ...(snapshot.projectLevel === "opted-in"
        ? {}
        : snapshot.runLevel !== undefined
          ? { runLevel: snapshot.runLevel }
          : snapshot.targetPolicy === "same-thread"
            ? {}
            : {
                accessCeiling:
                  input.run.authoritySnapshot.effective.executionPolicy === "auto-accept-edits"
                    ? ("auto-accept-edits" as const)
                    : ("ask-first" as const),
              }),
    });
    if (
      fileContext !== undefined &&
      (result.kind === "accepted" || result.kind === "ambiguous") &&
      (result.turn?.requestId !== command.requestId ||
        !sameWorkExternalInput(result.turn?.externalInput, expectedInput) ||
        !matchesFileAcceptance(options.readTurn?.(command.requestId), command, expectedInput))
    )
      return unconfirmedFileInput();
    if (result.kind === "accepted") {
      return {
        kind: "accepted",
        runtimeReceipt: `${THREAD_PROTOCOL.folderTurn}:${String(input.firstTurnRequestId)}`,
        acceptedAt: options.clock(),
      };
    }
    if (result.kind === "ambiguous") {
      // Ambiguous recovery still proves the request id was claimed; treat as
      // accepted so the dispatcher can record the durable acceptance receipt.
      return {
        kind: "accepted",
        runtimeReceipt: `${THREAD_PROTOCOL.folderTurn}:${String(input.firstTurnRequestId)}`,
        acceptedAt: options.clock(),
      };
    }
    return {
      kind: "failed",
      reason: "provider-launch-failed",
      message: result.message ?? "The provider did not accept the automation’s first turn.",
    };
  } catch (error) {
    if (error instanceof FolderTurnServiceError) {
      if (error.failure.category === "unavailable" && /capacity/i.test(error.failure.message)) {
        return { kind: "waiting-capacity", message: error.failure.message };
      }
      return {
        kind: "failed",
        reason:
          error.failure.category === "interrupted" ? "recovery-failed" : "provider-launch-failed",
        message: error.failure.message,
      };
    }
    return {
      kind: "failed",
      reason: "recovery-failed",
      message: error instanceof Error ? error.message : "Provider turn recovery failed.",
    };
  }
}

function matchesFileAcceptance(
  retained: FolderTurnState | undefined,
  command: StartFolderThreadTurnCommand,
  expectedInput: FolderExternalInputReceipt | undefined,
): boolean {
  if (retained === undefined) return false;
  const expected = command.authority;
  return (
    retained.requestId === command.requestId &&
    retained.threadId === command.threadId &&
    retained.turnId === command.turnId &&
    retained.projectId === expected.projectId &&
    retained.prompt === command.prompt &&
    retained.delivery === undefined &&
    (retained.attachments?.length ?? 0) === 0 &&
    (retained.extensionSelections?.length ?? 0) === 0 &&
    retained.authority.hostId === expected.hostId &&
    retained.authority.projectId === expected.projectId &&
    retained.authority.bindingRevisionId === expected.bindingRevisionId &&
    retained.authority.workingDirectory === expected.workingDirectory &&
    retained.authority.confinementPosture === expected.confinementPosture &&
    retained.authority.providerInstanceId === expected.providerInstanceId &&
    retained.authority.modelId === expected.modelId &&
    sameWorkExternalInput(retained.externalInput, expectedInput)
  );
}

function unconfirmedFileInput(): Extract<AutomationFirstTurnLaunchOutcome, { kind: "failed" }> {
  return {
    kind: "failed",
    reason: "recovery-failed",
    message:
      "Open the existing thread to check whether it received the file. Do not send it again automatically.",
  };
}

/** One finite acquisition stage; a late filesystem result can never resume dispatch. */
async function prepareFileAdmission(
  options: CreateAutomationFolderDispatchPortOptions,
  run: AutomationThreadRun,
): Promise<(() => boolean) | undefined> {
  if (options.prepareFileInput === undefined) return undefined;
  const controller = new AbortController();
  const deadline = performance.now() + 10_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const prepared = Promise.resolve(options.prepareFileInput(run, controller.signal)).then(
      (proof) => {
        if (controller.signal.aborted || performance.now() >= deadline) {
          controller.abort();
          return undefined;
        }
        return proof === undefined ? undefined : () => !controller.signal.aborted && proof();
      },
    );
    return await Promise.race([
      prepared,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(undefined);
        }, 10_000);
      }),
    ]);
  } catch {
    controller.abort();
    return undefined;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function readThreadIfPresent(
  threads: AutomationFolderThreadRouteService,
  scopeId: WindowId,
  threadId: ThreadId,
): Promise<boolean> {
  try {
    const bootstrap = await threads.bootstrap(scopeId);
    return bootstrap.threads.some((thread) => String(thread.id) === String(threadId));
  } catch {
    return false;
  }
}

async function readThreadWorkingDirectory(
  threads: AutomationFolderThreadRouteService,
  scopeId: WindowId,
  threadId: ThreadId,
): Promise<string | undefined> {
  try {
    const bootstrap = await threads.bootstrap(scopeId);
    return bootstrap.threads.find((thread) => String(thread.id) === String(threadId))
      ?.workingDirectory;
  } catch {
    return undefined;
  }
}

function mapCreationFailure(
  error: unknown,
): "thread-creation-failed" | "unavailable" | "unauthorized" | "conflict" {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (message.includes("unauthorized") || message.includes("not authorized")) return "unauthorized";
  if (message.includes("conflict") || message.includes("already exists")) return "conflict";
  if (message.includes("unavailable") || message.includes("waiting")) return "unavailable";
  return "thread-creation-failed";
}
