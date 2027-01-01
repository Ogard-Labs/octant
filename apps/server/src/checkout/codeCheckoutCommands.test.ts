import { randomUUID } from "node:crypto";
import {
  decodeCodeCheckoutId,
  decodeCodeOperationCommand,
  decodeCodeOperationId,
  decodeCodeRepositoryTestDefinition,
  decodeCodeRuntimeWork,
  decodeCodeTerminalId,
  decodeCodeTestRunId,
  decodeEventActor,
  decodeThreadId,
  decodeWindowId,
  type CodeOperationResult,
} from "@octant/contracts";
import { WINDOWS_SANDBOX_OPERATION_REFUSAL } from "@octant/domain/guardrail-policy";
import { describe, expect, it, vi } from "vitest";
import { createCodeCheckoutCommands } from "./codeCheckoutCommands";
import type { CodeOperationService } from "./codeOperationService";
import { CheckoutRuntimeWorkRecorder } from "./checkoutRuntimeWorkRecorder";

const windowId = decodeWindowId("93000000-0000-4000-8000-000000000001");
const threadId = decodeThreadId("93000000-0000-4000-8000-000000000002");
const checkoutId = decodeCodeCheckoutId("93000000-0000-4000-8000-000000000003");
const operationId = decodeCodeOperationId("93000000-0000-4000-8000-000000000004");
const terminalId = decodeCodeTerminalId("93000000-0000-4000-8000-000000000005");
const start = {
  kind: "start-terminal",
  threadId,
  checkoutId,
  operationId,
  terminalId,
  columns: 100,
  rows: 30,
  credentialRefs: [],
} as const;
const exited = {
  kind: "terminal-state",
  operationId,
  terminalId,
  state: "exited",
  exitCode: 0,
} as const;

function fixture() {
  const recorded = { status: "recorded" } as const;
  const runtimeWork = {
    open: vi.fn<CheckoutRuntimeWorkRecorder["open"]>().mockReturnValue(recorded),
    settle: vi.fn<CheckoutRuntimeWorkRecorder["settle"]>().mockReturnValue(recorded),
    settleOrphaned: vi
      .fn<CheckoutRuntimeWorkRecorder["settleOrphaned"]>()
      .mockReturnValue(recorded),
    describeRemoteStep: vi
      .fn<CheckoutRuntimeWorkRecorder["describeRemoteStep"]>()
      .mockReturnValue(recorded),
  };
  const readAccess = vi
    .fn<Parameters<typeof createCodeCheckoutCommands>[0]["readAccess"]>()
    .mockReturnValue({ access: { executionPolicy: "approval-gated" }, strict: false });
  const readRuntimeWorks = vi.fn(() => [
    {
      work: decodeCodeRuntimeWork({
        id: operationId,
        threadId,
        kind: "git",
        state: "ambiguous",
        updatedAt: "2026-08-31T10:00:00.000Z",
      }),
    },
  ]);
  const observeRuntimeWorkOutcome = vi.fn();
  const commands = createCodeCheckoutCommands({
    platform: "win32",
    readAccess,
    readRuntimeWorks,
    runtimeWork,
    observeRuntimeWorkOutcome,
  });
  const service = { execute: vi.fn<CodeOperationService["execute"]>() };
  function answerScoped(result: CodeOperationResult) {
    service.execute.mockImplementationOnce(async (_windowId, raw, call) => {
      const command = decodeCodeOperationCommand(raw);
      if (command.kind === "start-provider-turn") throw new Error("Expected a checkout command");
      commands.onScopedOperation(command, call);
      return result;
    });
  }
  return { commands, runtimeWork, service, readAccess, observeRuntimeWorkOutcome, answerScoped };
}

describe("Code checkout commands", () => {
  it("checks the live posture before dispatch and refuses missing authority on Windows", async () => {
    const { commands, runtimeWork, service, readAccess } = fixture();
    readAccess
      .mockReturnValueOnce({
        access: { executionPolicy: "full-access", fullAccessSandbox: true },
        strict: false,
      })
      .mockReturnValueOnce(undefined);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await expect(commands.execute(service, windowId, start)).rejects.toMatchObject({
        failure: { category: "unavailable", message: WINDOWS_SANDBOX_OPERATION_REFUSAL },
      });
    }
    expect(readAccess).toHaveBeenCalledWith(windowId, threadId);
    expect(service.execute).not.toHaveBeenCalled();
    expect(runtimeWork.open).not.toHaveBeenCalled();
    expect(runtimeWork.settle).not.toHaveBeenCalled();
  });

  it("opens work after scope, records the approval wait and continues the same work on retry", async () => {
    const { commands, runtimeWork, service } = fixture();
    const waiting: CodeOperationResult = {
      kind: "operation-failed",
      operationId,
      failure: { category: "waiting", message: "Approval required." },
    };
    const approval = vi
      .fn<() => CodeOperationResult>()
      .mockReturnValueOnce(waiting)
      .mockReturnValueOnce(exited);
    service.execute.mockImplementation(async (_windowId, _command, call) => {
      commands.onScopedOperation(start, call);
      return approval();
    });
    const options = { initiator: "user", admissionCurrent: () => true } as const;
    await expect(commands.execute(service, windowId, start, options)).resolves.toBe(waiting);
    await expect(commands.execute(service, windowId, start, options)).resolves.toBe(exited);
    expect(service.execute).toHaveBeenCalledWith(windowId, start, options);
    expect(service.execute).toHaveBeenCalledBefore(runtimeWork.open);
    expect(runtimeWork.open).toHaveBeenCalledBefore(approval);
    expect(approval).toHaveBeenCalledBefore(runtimeWork.settle);
    expect(runtimeWork.settle.mock.calls.map(([input]) => input)).toEqual([
      { id: terminalId, threadId, kind: "terminal", state: "waiting" },
      { id: terminalId, threadId, kind: "terminal", state: "completed" },
    ]);
  });

  it("ends the work an agent's tool started, and leaves no wait behind that nobody was asked about", async () => {
    const { commands, runtimeWork, service, answerScoped } = fixture();
    const gitOperationId = randomUUID();
    const push = decodeCodeOperationCommand({
      kind: "push-git",
      operationId,
      threadId,
      checkoutId,
      gitOperationId,
      remote: "origin",
      localRef: "refs/heads/feature",
      remoteRef: "refs/heads/feature",
      expectedHeadOid: "a".repeat(40),
      expectedStateToken: "b".repeat(64),
      confirmation: { remote: "origin", refspec: "refs/heads/feature:refs/heads/feature" },
      authorization: { kind: "full-access" },
    });
    const ended = { id: gitOperationId, threadId, kind: "git" } as const;
    answerScoped({
      kind: "git-mutation-state",
      operationId,
      gitOperationId: gitOperationId as never,
      mutation: "push",
      state: "completed",
    });
    answerScoped({
      kind: "operation-failed",
      operationId,
      failure: { category: "waiting", message: "Approval required." },
    });
    await commands.executeForAgent(service, windowId, push);
    await commands.executeForAgent(service, windowId, push);
    service.execute.mockRejectedValueOnce(new Error("Could not record the operation result"));
    await expect(commands.executeForAgent(service, windowId, push)).rejects.toThrow();
    expect(runtimeWork.settle.mock.calls.map(([input]) => input)).toEqual([
      { ...ended, state: "completed" },
      { ...ended, state: "failed" },
    ]);
  });

  it("keeps a refused retry and a replay from settling the original call's work", async () => {
    const { commands, runtimeWork, service } = fixture();
    const original = Promise.withResolvers<CodeOperationResult>();
    const refused: CodeOperationResult = {
      kind: "operation-failed",
      operationId,
      failure: { category: "unauthorized", message: "Access denied." },
    };
    service.execute
      .mockImplementationOnce((_windowId, _command, call) => {
        commands.onScopedOperation(start, call);
        return original.promise;
      })
      .mockResolvedValueOnce(refused)
      .mockResolvedValueOnce(exited);
    const options = { initiator: "user" } as const;
    const first = commands.execute(service, windowId, start, options);
    await expect(commands.execute(service, windowId, start, options)).resolves.toBe(refused);
    await expect(commands.execute(service, windowId, start, options)).resolves.toBe(exited);
    expect(runtimeWork.open).toHaveBeenCalledTimes(1);
    expect(runtimeWork.settle).not.toHaveBeenCalled();
    original.resolve(exited);
    await expect(first).resolves.toBe(exited);
    expect(runtimeWork.settle).toHaveBeenCalledExactlyOnceWith({
      id: terminalId,
      threadId,
      kind: "terminal",
      state: "completed",
    });
  });

  it("keeps a running terminal through a duplicate start and a refused attach until its owner observes the exit", async () => {
    const { commands, runtimeWork, service, answerScoped } = fixture();
    const append = vi.fn();
    const recorder = new CheckoutRuntimeWorkRecorder({
      journal: { append },
      readVersion: () => 0,
      uuid: randomUUID,
      clock: () => "2026-08-31T10:00:00.000Z",
      actor: decodeEventActor({ kind: "system", actorId: windowId }),
    });
    runtimeWork.open.mockImplementation((input) => recorder.open(input));
    runtimeWork.settle.mockImplementation((input) => recorder.settle(input));
    const duplicate = { ...start, operationId: decodeCodeOperationId(randomUUID()) };
    const attach = {
      kind: "attach-terminal",
      threadId,
      checkoutId,
      operationId: decodeCodeOperationId(randomUUID()),
      terminalId,
    } as const;
    const denied = { ...attach, operationId: decodeCodeOperationId(randomUUID()) };
    answerScoped({ kind: "terminal-state", operationId, terminalId, state: "running" });
    answerScoped({
      kind: "operation-failed",
      operationId: duplicate.operationId,
      failure: { category: "unavailable", message: "This terminal identifier is already in use." },
    });
    answerScoped({
      kind: "operation-failed",
      operationId: denied.operationId,
      failure: { category: "unauthorized", message: "Terminal belongs to another thread." },
    });
    answerScoped({ ...exited, operationId: attach.operationId });
    await commands.execute(service, windowId, start);
    await expect(commands.execute(service, windowId, duplicate)).resolves.toMatchObject({
      failure: { category: "unavailable" },
    });
    await expect(
      commands.execute(service, decodeWindowId(randomUUID()), denied),
    ).resolves.toMatchObject({
      failure: { category: "unauthorized" },
    });
    expect(runtimeWork.open).toHaveLastReturnedWith({ status: "unchanged" });
    expect(runtimeWork.settle).not.toHaveBeenCalled();
    expect(recorder.owns(terminalId)).toBe(true);
    expect(append).toHaveBeenCalledOnce();
    await commands.execute(service, windowId, attach);
    expect(runtimeWork.open).toHaveBeenCalledTimes(2);
    expect(runtimeWork.settle).toHaveBeenCalledExactlyOnceWith({
      id: terminalId,
      threadId,
      kind: "terminal",
      state: "completed",
    });
    expect(recorder.owns(terminalId)).toBe(false);
    expect(append).toHaveBeenCalledTimes(2);
  });

  it("settles a test run only when cancellation confirms that the requested run stopped", async () => {
    const { commands, runtimeWork, service, answerScoped } = fixture();
    const testRunId = decodeCodeTestRunId(randomUUID());
    const cancel = {
      kind: "cancel-repository-test",
      threadId,
      checkoutId,
      operationId,
      testRunId,
    } as const;
    const interrupted = {
      kind: "repository-test-state",
      operationId,
      testRunId,
      state: "interrupted",
      concerns: [],
    } as const;
    answerScoped({ ...interrupted, testRunId: decodeCodeTestRunId(randomUUID()) });
    answerScoped({
      kind: "operation-failed",
      operationId,
      failure: { category: "unavailable", message: "Repository test is unavailable." },
    });
    answerScoped(interrupted);
    await commands.execute(service, windowId, cancel);
    await commands.execute(service, windowId, cancel);
    expect(runtimeWork.settle).not.toHaveBeenCalled();
    await commands.execute(service, windowId, cancel);
    expect(runtimeWork.open).not.toHaveBeenCalled();
    expect(runtimeWork.settle).toHaveBeenCalledExactlyOnceWith({
      id: testRunId,
      threadId,
      kind: "test",
      state: "interrupted",
    });
  });

  it("fails work on a service error after admission and preserves the error", async () => {
    const { commands, runtimeWork, service } = fixture();
    const error = new Error("Could not record the operation result");
    service.execute.mockImplementation(async (_windowId, _command, call) => {
      commands.onScopedOperation(start, call);
      throw error;
    });
    await expect(commands.execute(service, windowId, start)).rejects.toBe(error);
    expect(runtimeWork.settle).toHaveBeenCalledExactlyOnceWith({
      id: terminalId,
      threadId,
      kind: "terminal",
      state: "failed",
    });
  });

  it("only reports a recovered push as settled once its Git work was recorded", () => {
    const { commands, runtimeWork, observeRuntimeWorkOutcome } = fixture();
    const steps = commands.unconfirmedSteps;
    const work = steps?.list(threadId)[0];
    if (steps === undefined || work === undefined) throw new Error("Expected an unconfirmed push");
    const failure = { status: "failed", kind: "journal-unavailable" } as const;
    runtimeWork.settleOrphaned.mockReturnValueOnce(failure);
    expect(steps.settle(work, "completed")).toBe("not-recorded");
    expect(observeRuntimeWorkOutcome).toHaveBeenCalledWith(failure);
    expect(steps.settle(work, "completed")).toBe("settled");
    expect(runtimeWork.settleOrphaned).toHaveBeenCalledWith({
      id: operationId,
      threadId,
      kind: "git",
      state: "completed",
    });
  });

  it("keeps a repository test and its approval wait intact across refused retries, replay and stale cancellations until observed stop", async () => {
    const { commands, runtimeWork, service } = fixture();
    const recordedEvents: Array<{
      readonly id: string;
      readonly kind: string;
      readonly state: string;
    }> = [];
    const recorder = new CheckoutRuntimeWorkRecorder({
      journal: {
        append: vi.fn((input) => {
          const events =
            typeof input === "object" &&
            input !== null &&
            "events" in input &&
            Array.isArray(input.events)
              ? input.events
              : [];
          for (const event of events) {
            const payload = (event as { readonly payload?: unknown }).payload as {
              readonly work: { readonly id: string; readonly kind: string; readonly state: string };
            };
            recordedEvents.push({
              id: String(payload.work.id),
              kind: payload.work.kind,
              state: payload.work.state,
            });
          }
          return { headSequence: recordedEvents.length, events: [] } as never;
        }),
      },
      readVersion: () => recordedEvents.length,
      uuid: randomUUID,
      clock: () => "2026-12-29T10:00:00.000Z",
      actor: decodeEventActor({ kind: "system", actorId: windowId }),
    });
    runtimeWork.open.mockImplementation((input) => recorder.open(input));
    runtimeWork.settle.mockImplementation((input) => recorder.settle(input));

    const testRunId = decodeCodeTestRunId(randomUUID());
    const definition = decodeCodeRepositoryTestDefinition({
      id: "abcdabcd-abcd-4bcd-8bcd-abcdabcdabcd",
      name: "test",
      source: {
        kind: "package-script",
        packagePath: "package.json",
        packageManager: "bun",
        script: "test",
      },
      argv: ["bun", "run", "test"],
      cwd: ".",
      environmentRefs: [],
      timeoutMs: 900_000,
      artifactPaths: [],
    });
    const runTest = {
      kind: "run-repository-test",
      threadId,
      checkoutId,
      operationId,
      testRunId,
      definition,
    } as const;
    const waiting: CodeOperationResult = {
      kind: "operation-failed",
      operationId,
      failure: { category: "waiting", message: "Approval required." },
    };
    const running: CodeOperationResult = {
      kind: "repository-test-state",
      operationId,
      testRunId,
      state: "running",
      concerns: [],
    };
    const refusedRetry: CodeOperationResult = {
      kind: "operation-failed",
      operationId,
      failure: { category: "unauthorized", message: "Approval does not belong to this window." },
    };
    const staleCancel = {
      kind: "cancel-repository-test",
      threadId,
      checkoutId,
      operationId: decodeCodeOperationId(randomUUID()),
      testRunId: decodeCodeTestRunId(randomUUID()),
    } as const;
    const exactCancel = {
      kind: "cancel-repository-test",
      threadId,
      checkoutId,
      operationId: decodeCodeOperationId(randomUUID()),
      testRunId,
    } as const;
    const interrupted: CodeOperationResult = {
      kind: "repository-test-state",
      operationId: exactCancel.operationId,
      testRunId,
      state: "interrupted",
      concerns: [],
    };

    // 1. Initial call opens work and pauses for approval.
    service.execute.mockImplementationOnce(async (_w, _c, call) => {
      commands.onScopedOperation(runTest, call);
      return waiting;
    });
    await expect(commands.execute(service, windowId, runTest)).resolves.toBe(waiting);
    expect(recordedEvents).toEqual([
      { id: String(testRunId), kind: "test", state: "running" },
      { id: String(testRunId), kind: "test", state: "waiting" },
    ]);

    // 2. Refused retry and exact replay before approval neither reopen nor settle the work.
    service.execute.mockResolvedValueOnce(refusedRetry).mockResolvedValueOnce(waiting);
    await expect(commands.execute(service, decodeWindowId(randomUUID()), runTest)).resolves.toBe(
      refusedRetry,
    );
    await expect(commands.execute(service, windowId, runTest)).resolves.toBe(waiting);
    expect(recordedEvents).toHaveLength(2);

    // 3. Approved retry transitions the test to running.
    service.execute.mockImplementationOnce(async (_w, _c, call) => {
      commands.onScopedOperation(runTest, call);
      return running;
    });
    await expect(commands.execute(service, windowId, runTest)).resolves.toBe(running);
    expect(recorder.owns(testRunId)).toBe(true);

    // 4. Stale cancellation naming another run and a refused cancel for this run leave it live.
    service.execute
      .mockImplementationOnce(async (_w, _c, call) => {
        commands.onScopedOperation(staleCancel, call);
        return {
          kind: "repository-test-state",
          operationId: staleCancel.operationId,
          testRunId: staleCancel.testRunId,
          state: "interrupted",
          concerns: [],
        };
      })
      .mockImplementationOnce(async (_w, _c, call) => {
        commands.onScopedOperation(exactCancel, call);
        return {
          kind: "operation-failed",
          operationId: exactCancel.operationId,
          failure: { category: "unauthorized", message: "Access denied." },
        };
      });
    await commands.execute(service, windowId, staleCancel);
    await commands.execute(service, decodeWindowId(randomUUID()), exactCancel);
    expect(recorder.owns(testRunId)).toBe(true);

    // 5. Observed stop for the exact test run settles it once.
    service.execute.mockImplementationOnce(async (_w, _c, call) => {
      commands.onScopedOperation(exactCancel, call);
      return interrupted;
    });
    await expect(commands.execute(service, windowId, exactCancel)).resolves.toBe(interrupted);
    expect(recorder.owns(testRunId)).toBe(false);
    expect(recordedEvents.at(-1)).toEqual({
      id: String(testRunId),
      kind: "test",
      state: "interrupted",
    });
  });
});
