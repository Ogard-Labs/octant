import type { WorkflowQuestionPendingRequest } from "@octant/contracts/pending-requests";
import { describe, expect, it, vi } from "vitest";
import { createWorkflowRunsAccess } from "./createWorkflowRunsAccess";
import { createLazyWorkflowRunsAccess } from "./workflowRunsAccess";
import { workflowQuestionFixture } from "./workflowTestFixtures";

type Client = Parameters<typeof createWorkflowRunsAccess>[0];

const TURN = { mode: "work", threadId: "thread-1", turnId: "turn-1" } as const;

function access(client: Partial<Client>, openRun = vi.fn()) {
  return createWorkflowRunsAccess(
    {
      turnOwner: vi.fn(async () => ({ status: "not-owned" as const })),
      command: vi.fn(async () => ({
        status: "done" as const,
        repeated: false,
        outcome: {
          aggregateType: "scripted-workflow-run",
          aggregateId: "run-1",
          aggregateVersion: 3,
        },
      })),
      ...client,
    },
    openRun,
  );
}

describe("the workflow runs access", () => {
  it("reads an owned turn and a released turn", async () => {
    const owned = access({
      turnOwner: async () => ({
        status: "owned",
        runId: "run-1",
        workflow: "triage",
        projectId: "project-1",
      }),
    });
    expect(await owned.readTurnOwner(TURN)).toEqual({
      status: "owned",
      runId: "run-1",
      workflow: "triage",
      projectId: "project-1",
    });
    expect(await access({}).readTurnOwner(TURN)).toEqual({ status: "not-owned" });
  });

  it("reads a refused or failed turn-owner read as unknown, and an unanswered question as not delivered", async () => {
    const refused = access({
      turnOwner: async () => ({ status: "refused", reason: "not-available" }),
    });
    expect(await refused.readTurnOwner(TURN)).toEqual({ status: "unknown" });
    const thrown = access({
      turnOwner: async () => {
        throw new Error("offline");
      },
      command: async () => {
        throw new Error("offline");
      },
    });
    expect(await thrown.readTurnOwner(TURN)).toEqual({ status: "unknown" });
    expect(
      await thrown.answerQuestion(workflowQuestionFixture(), { choice: "send", commandId: "c-1" }),
    ).toEqual({ status: "not-delivered" });
  });

  it("sends an answer with its command id and reads a refusal as refused with its reason", async () => {
    const command = vi.fn(async () => ({
      status: "refused" as const,
      reason: "request-closed",
      message: "That question is closed.",
    }));
    const question: WorkflowQuestionPendingRequest = workflowQuestionFixture();
    const result = await access({ command }).answerQuestion(question, {
      choice: "send",
      commandId: "c-1",
    });
    expect(command).toHaveBeenCalledExactlyOnceWith({
      kind: "answer",
      runId: question.runId,
      requestId: question.requestId,
      attempt: question.attempt,
      choice: "send",
      commandId: "c-1",
    });
    expect(result).toEqual({
      status: "refused",
      reason: "request-closed",
      message: "That question is closed.",
    });
    expect(await access({}).answerQuestion(question, { choice: "send", commandId: "c-2" })).toEqual(
      { status: "answered" },
    );
  });

  it("identifies the Inbox answer to a command confirmation", async () => {
    const command = vi
      .fn<Client["command"]>()
      .mockResolvedValue({ status: "refused", reason: "request-closed" });
    const question = workflowQuestionFixture({
      requestId: "scripted-workflow-command:2:1",
      title: "Run command tests?",
      choices: [{ value: "Run" }, { value: "Skip" }],
      detail: "bun run test",
    });
    await access({ command }).answerQuestion(question, {
      choice: "Skip",
      commandId: "c-1",
      commandConfirmation: true,
    });
    expect(command).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        commandConfirmation: true,
        choice: "Skip",
        requestId: question.requestId,
      }),
    );
  });

  it("passes openRun through", () => {
    const openRun = vi.fn();
    access({}, openRun).openRun({ runId: "run-1", projectId: "project-1" });
    expect(openRun).toHaveBeenCalledExactlyOnceWith({ runId: "run-1", projectId: "project-1" });
  });

  it("loads the workflow client on the first read, and reads a client that cannot load as unknown", async () => {
    const turnOwner = vi.fn(async () => ({ status: "not-owned" as const }));
    const loadClient = vi.fn(async () => ({ turnOwner, command: vi.fn() }));
    const lazy = createLazyWorkflowRunsAccess(loadClient, vi.fn());
    expect(loadClient).not.toHaveBeenCalled();
    expect(await lazy.readTurnOwner(TURN)).toEqual({ status: "not-owned" });
    expect(turnOwner).toHaveBeenCalledExactlyOnceWith(TURN, undefined);

    const unloadable = createLazyWorkflowRunsAccess(
      async () => Promise.reject(new Error("chunk failed to load")),
      vi.fn(),
    );
    expect(await unloadable.readTurnOwner(TURN)).toEqual({ status: "unknown" });
    expect(
      await unloadable.answerQuestion(workflowQuestionFixture(), {
        choice: "send",
        commandId: "c-3",
      }),
    ).toEqual({ status: "not-delivered" });
  });
});
