import { randomUUID } from "node:crypto";
import {
  decodeCodeCheckoutId,
  decodeCodeOperationCommand,
  decodeCodeOperationId,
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
      failure: { category: "unauthorized", message: "Terminal belongs to another code thread." },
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
});
