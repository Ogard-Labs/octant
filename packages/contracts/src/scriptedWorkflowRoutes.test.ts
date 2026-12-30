import { describe, expect, it } from "vitest";
import {
  decodeScriptedWorkflowRouteAnswer,
  decodeScriptedWorkflowRouteQuery,
} from "./scriptedWorkflowRoutes";

const RUN = "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6e";

const summary = {
  runId: RUN,
  workflow: "triage",
  definitionId: "2d8b5c74-7f20-4ea0-9f70-3b4c5d6e7f80",
  revisionId: "3e9c6d85-8031-4fb1-a081-4c5d6e7f8091",
  status: "paused",
  overlay: "none",
  level: "ask-first",
  origin: "person",
  startedAt: "2026-12-14T10:00:00.000Z",
  steps: 3,
  label: null,
} as const;

const found = (run: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  status: "found",
  run,
  steps: { items: [] },
  waits: [],
  log: [],
  ...extra,
});

describe("workflow route contract", () => {
  it("decodes a run summary with its buttons, pause details and waiting state, and refuses a button the host never offers", () => {
    const run = {
      ...summary,
      pause: {
        reason: "usage-limited",
        version: 4,
        seq: 2,
        message: "The plan's limit was reached.",
        occurredAt: "2026-12-14T10:05:00.000Z",
        resetAt: "2026-12-14T15:00:00.000Z",
        limit: "agent-turns",
      },
      waiting: { on: "turn", threadId: "thread-1" },
      agentTurns: 2,
      projectId: "1c7a4b63-6e1f-4d9f-8e6f-2a3b4c5d6e7f",
      admits: ["continue", "continue-at-reset", "cancel"],
    };
    expect(decodeScriptedWorkflowRouteAnswer.run(found(run))).toMatchObject({
      status: "found",
      run: { admits: ["continue", "continue-at-reset", "cancel"], waiting: { on: "turn" } },
    });
    expect(() =>
      decodeScriptedWorkflowRouteAnswer.run(found({ ...run, admits: ["resume"] })),
    ).toThrow();
  });

  it("decodes when an ended run came to an end, and a run from a host that does not say", () => {
    const ended = { ...summary, status: "ended", outcome: "completed" };
    const page = (item: Record<string, unknown>) =>
      decodeScriptedWorkflowRouteAnswer.runs({ status: "page", items: [item] });
    expect(
      decodeScriptedWorkflowRouteAnswer.run(found({ ...ended, reason: "The script threw." })),
    ).toMatchObject({ run: { reason: "The script threw." } });
    expect(page({ ...ended, endedAt: "2026-12-14T10:07:00.000Z" })).toMatchObject({
      items: [{ endedAt: "2026-12-14T10:07:00.000Z" }],
    });
    expect(page(ended)).toEqual({ status: "page", items: [ended] });
  });

  it("still decodes a run summary from a host that sends no buttons or waiting state", () => {
    const run = { ...summary, pause: { reason: "cut-off", version: 1 } };
    const decoded = decodeScriptedWorkflowRouteAnswer.run(found(run));
    expect(decoded).toMatchObject({ status: "found", run: { pause: { reason: "cut-off" } } });
    expect(
      decodeScriptedWorkflowRouteAnswer.runs({ status: "page", items: [summary] }),
    ).toMatchObject({
      status: "page",
    });
  });

  it("decodes a turn-owner query for a folder turn and for a Code operation, and refuses one that names neither", () => {
    expect(
      decodeScriptedWorkflowRouteQuery.turnOwner({ mode: "work", threadId: "t", turnId: "u" }),
    ).toEqual({
      mode: "work",
      threadId: "t",
      turnId: "u",
    });
    expect(
      decodeScriptedWorkflowRouteQuery.turnOwner({ mode: "code", threadId: "t", operationId: "o" }),
    ).toMatchObject({ mode: "code", operationId: "o" });
    expect(() =>
      decodeScriptedWorkflowRouteQuery.turnOwner({ mode: "work", threadId: "t" }),
    ).toThrow();
    expect(() =>
      decodeScriptedWorkflowRouteQuery.turnOwner({
        mode: "work",
        threadId: "t",
        turnId: "u",
        operationId: "o",
      }),
    ).toThrow();
  });

  it("answers a turn-owner read as owned with its run or as not owned", () => {
    expect(
      decodeScriptedWorkflowRouteAnswer.turnOwner({
        status: "owned",
        runId: RUN,
        workflow: "triage",
        projectId: "p",
      }),
    ).toMatchObject({ status: "owned" });
    expect(decodeScriptedWorkflowRouteAnswer.turnOwner({ status: "not-owned" })).toEqual({
      status: "not-owned",
    });
  });

  it("a run answer carries its open question with its choices", () => {
    const question = {
      requestId: "ask-1",
      attempt: 1,
      step: "approve",
      title: "Ship it?",
      choices: [{ value: "yes" }, { value: "no", requireReason: true }],
    };
    expect(decodeScriptedWorkflowRouteAnswer.run(found(summary, { question }))).toMatchObject({
      question: {
        requestId: "ask-1",
        choices: [{ value: "yes" }, { value: "no", requireReason: true }],
      },
    });
  });
});
