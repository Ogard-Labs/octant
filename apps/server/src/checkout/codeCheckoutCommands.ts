import {
  CodeGitOperationId,
  decodeCheckoutThreadFailure,
  decodeCodeOperationId,
  type CodeOperationCommand,
  type CodeOperationResult,
  type CheckoutRuntimeWork,
  type ThreadWithCheckout,
  type ThreadId,
  type WindowId,
} from "@octant/contracts";
import { hostSandboxRefusal } from "@octant/domain/guardrail-policy";
import { Schema } from "effect";
import type {
  CodeOperationExecuteOptions,
  CodeOperationService,
  CodeOperationServiceOptions,
} from "./codeOperationService";
import {
  checkoutRuntimeWorkObserved,
  checkoutRuntimeWorkStarted,
  checkoutRuntimeWorkStateFrom,
  type CheckoutRuntimeWorkRecorder,
  type CheckoutRuntimeWorkRecordOutcome,
} from "./checkoutRuntimeWorkRecorder";
import { CheckoutThreadServiceError } from "./checkoutThreadService";

const decodeCodeGitOperationId = Schema.decodeUnknownSync(CodeGitOperationId);

// Only starting a provider turn takes admission and owns a launch. Even a
// reply or stop on an existing turn goes through the host operation gate.
type CheckoutCommand = Exclude<CodeOperationCommand, { readonly kind: "start-provider-turn" }>;

interface CheckoutCommandOptions {
  readonly platform: NodeJS.Platform | undefined;
  readonly readAccess: (
    windowId: WindowId,
    threadId: ThreadId,
  ) =>
    | {
        readonly access: Pick<
          ThreadWithCheckout,
          "executionPolicy" | "fullAccessSandbox" | "strict"
        >;
        readonly strict: boolean;
      }
    | undefined;
  readonly readRuntimeWorks: (
    threadId: ThreadId,
  ) => ReadonlyArray<{ readonly work: CheckoutRuntimeWork }>;
  readonly runtimeWork: Pick<
    CheckoutRuntimeWorkRecorder,
    "open" | "settle" | "settleOrphaned" | "describeRemoteStep"
  >;
  readonly observeRuntimeWorkOutcome: (outcome: CheckoutRuntimeWorkRecordOutcome) => void;
}

export function createCodeCheckoutCommands(options: CheckoutCommandOptions) {
  const { runtimeWork, observeRuntimeWorkOutcome, readRuntimeWorks } = options;
  // The service passes this call's options back only after scope and replay,
  // before approval or effects. A refused or replayed retry can name the same
  // work as an earlier call, but must never settle that call's open record.
  const scoped = new WeakMap<CodeOperationExecuteOptions, "owner" | "observer">();

  function onScopedOperation(
    command: CheckoutCommand,
    call: CodeOperationExecuteOptions | undefined,
  ) {
    const started = checkoutRuntimeWorkStarted(command);
    if (started === undefined) {
      if (call !== undefined) scoped.set(call, "observer");
      return;
    }
    const opened = runtimeWork.open({ ...started, threadId: command.threadId });
    // An unchanged opening belongs to a previous start. The service can
    // still refuse this call because that terminal or test is already live.
    if (call !== undefined && opened.status === "recorded") scoped.set(call, "owner");
    observeRuntimeWorkOutcome(opened);
  }

  async function execute(
    service: Pick<CodeOperationService, "execute">,
    windowId: WindowId,
    command: CheckoutCommand,
    executeOptions?: CodeOperationExecuteOptions,
  ): Promise<CodeOperationResult> {
    // Use the posture the live turn keeps, and fail closed when Strict is unknown.
    const posture = options.readAccess(windowId, command.threadId);
    const sandboxRefusal = hostSandboxRefusal({
      platform: options.platform ?? process.platform,
      access: posture?.access ?? { executionPolicy: "plan" },
      strict: posture?.strict ?? true,
    });
    if (sandboxRefusal !== undefined)
      throw new CheckoutThreadServiceError(
        decodeCheckoutThreadFailure({ category: "unavailable", message: sandboxRefusal }),
      );

    return recorded(service, windowId, command, executeOptions);
  }

  /**
   * A command one of Octant's own tools sends for an agent. Its work ends with
   * the answer the agent gets. The tool asked the person before it sent this,
   * so an answer that still waits for them leaves no card, and the work failed.
   */
  function executeForAgent(
    service: Pick<CodeOperationService, "execute">,
    windowId: WindowId,
    command: CodeOperationCommand,
    executeOptions?: CodeOperationExecuteOptions,
  ): Promise<CodeOperationResult> {
    return recorded(service, windowId, command, executeOptions, { waiting: "failed" });
  }

  /** Runs a command and ends the record its work opened, or that it looked at. */
  async function recorded(
    service: Pick<CodeOperationService, "execute">,
    windowId: WindowId,
    command: CodeOperationCommand,
    executeOptions: CodeOperationExecuteOptions | undefined,
    ends: { readonly waiting: "waiting" | "failed" } = { waiting: "waiting" },
  ): Promise<CodeOperationResult> {
    const observed = checkoutRuntimeWorkObserved(command);
    if (observed === undefined) return service.execute(windowId, command, executeOptions);

    // Callers can reuse the same options across concurrent submissions.
    const call = { ...executeOptions };
    const settle = (result?: CodeOperationResult) => {
      const role = scoped.get(call);
      if (role === undefined) return;
      // A refused attach, write, stop or cancellation says nothing about
      // the running work. Only a snapshot of that unit can end its record.
      if (role === "observer") {
        if (result?.kind === "terminal-state" && observed.kind === "terminal") {
          if (result.terminalId !== observed.id || result.state === "unavailable") return;
        } else if (result?.kind === "repository-test-state" && observed.kind === "test") {
          if (result.testRunId !== observed.id || result.state !== "interrupted") return;
        } else return;
      }
      const state = result === undefined ? "failed" : checkoutRuntimeWorkStateFrom(command, result);
      if (state === undefined) return;
      observeRuntimeWorkOutcome(
        runtimeWork.settle({
          ...observed,
          threadId: command.threadId,
          state: state === "waiting" ? ends.waiting : state,
        }),
      );
    };
    try {
      const result = await service.execute(windowId, command, call);
      settle(result);
      return result;
    } catch (error) {
      settle();
      throw error;
    }
  }

  const unconfirmedSteps: CodeOperationServiceOptions["unconfirmedSteps"] =
    readRuntimeWorks === undefined
      ? undefined
      : {
          list: (threadId) =>
            readRuntimeWorks(threadId)
              .map((entry) => entry.work)
              .filter((work) => work.state === "ambiguous"),
          settle: (work, state) => {
            const outcome = runtimeWork.settleOrphaned({
              // A push is recorded under its Git operation, a pull request
              // step under its own operation.
              id:
                work.kind === "git"
                  ? decodeCodeGitOperationId(String(work.id))
                  : decodeCodeOperationId(String(work.id)),
              threadId: work.threadId,
              kind: work.kind,
              state,
            });
            observeRuntimeWorkOutcome(outcome);
            return outcome.status === "recorded" || outcome.status === "unchanged"
              ? "settled"
              : "not-recorded";
          },
          describe: (threadId, work, remoteStep) =>
            observeRuntimeWorkOutcome(
              runtimeWork.describeRemoteStep({ ...work, threadId, remoteStep }),
            ),
        };

  return { onScopedOperation, execute, executeForAgent, unconfirmedSteps };
}
