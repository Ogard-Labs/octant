import type { CodeOperationEvent } from "@octant/contracts/code-operation-events";
import { describe, expect, it } from "vitest";
import { codeOperationEventEndsOperation } from "./codeOperationEndPolicy";

const event = (fields: Record<string, unknown>) => fields as unknown as CodeOperationEvent;
const result = (kind: string, fields: Record<string, unknown> = {}) =>
  event({ kind: "operation-result", result: { kind, ...fields } });

describe("codeOperationEventEndsOperation", () => {
  it("goes on past the running result a turn's start answers with", () => {
    for (const running of [
      result("provider-turn-state", { state: "running" }),
      event({ kind: "operation-state", state: "running" }),
      result("operation-accepted"),
    ]) {
      expect(codeOperationEventEndsOperation(running)).toBe(false);
    }
  });

  it("ends at a settled state, whichever event carries it", () => {
    for (const state of ["waiting", "completed", "interrupted", "failed"]) {
      expect(
        codeOperationEventEndsOperation(event({ kind: "operation-state", state })),
        state,
      ).toBe(true);
      expect(codeOperationEventEndsOperation(result("provider-turn-state", { state })), state).toBe(
        true,
      );
    }
    expect(codeOperationEventEndsOperation(result("operation-failed"))).toBe(true);
    expect(codeOperationEventEndsOperation(result("git-observed"))).toBe(true);
  });

  it("goes on past what a turn writes and does", () => {
    for (const kind of [
      "conversation-turn-started",
      "provider-content",
      "tool-activity",
      "usage",
    ]) {
      expect(codeOperationEventEndsOperation(event({ kind })), kind).toBe(false);
    }
  });
});
