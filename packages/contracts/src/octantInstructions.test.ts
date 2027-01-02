import { describe, expect, it } from "vitest";
import {
  PERSON_INSTRUCTIONS_MAX_CHARACTERS,
  PROJECT_INSTRUCTIONS_MAX_CHARACTERS,
  decodeHarnessInstructionsChanged,
  decodeOctantInstructionsCommand,
  decodeOrchestrationInstructionsChanged,
  decodePersonInstructionsChanged,
  decodeProjectInstructionsChanged,
} from "./octantInstructions";

const projectId = "00000000-0000-4000-8000-0000000000a1";

describe("Octant instructions contracts", () => {
  it("decodes a change to the person's instructions and to a Project's, with the whole text", () => {
    expect(decodePersonInstructionsChanged({ instructions: "Use Work for research." })).toEqual({
      instructions: "Use Work for research.",
    });
    expect(
      decodeProjectInstructionsChanged({ projectId, instructions: "Ship from main only." }),
    ).toEqual({ projectId, instructions: "Ship from main only." });
  });

  it("carries orchestration on its own event, held to 4,000 characters, never in the person's", () => {
    expect(decodeOrchestrationInstructionsChanged({ orchestration: "Split." })).toEqual({
      orchestration: "Split.",
    });
    expect(() =>
      decodeOrchestrationInstructionsChanged({ orchestration: "a".repeat(4_001) }),
    ).toThrow();
    expect(() =>
      decodePersonInstructionsChanged({ instructions: "", orchestration: "Split." }),
    ).toThrow();
  });

  it("carries the text for Octant Harness on its own event, held to 4,000 characters", () => {
    expect(decodeHarnessInstructionsChanged({ instructions: "Keep answers short." })).toEqual({
      instructions: "Keep answers short.",
    });
    expect(() => decodeHarnessInstructionsChanged({ instructions: "a".repeat(4_001) })).toThrow();
    expect(decodeOctantInstructionsCommand({ kind: "read-harness-instructions" })).toEqual({
      kind: "read-harness-instructions",
    });
    expect(() =>
      decodeOctantInstructionsCommand({ kind: "change-harness-instructions", instructions: "x" }),
    ).toThrow();
  });

  it("accepts a cleared text, which turns it off", () => {
    expect(decodePersonInstructionsChanged({ instructions: "" }).instructions).toBe("");
  });

  it("holds the person's text to 8,000 characters and a Project's to 4,000", () => {
    expect(PERSON_INSTRUCTIONS_MAX_CHARACTERS).toBe(8_000);
    expect(PROJECT_INSTRUCTIONS_MAX_CHARACTERS).toBe(4_000);
    expect(() =>
      decodePersonInstructionsChanged({ instructions: "a".repeat(8_000) }),
    ).not.toThrow();
    expect(() => decodePersonInstructionsChanged({ instructions: "a".repeat(8_001) })).toThrow();
    expect(() =>
      decodeProjectInstructionsChanged({ projectId, instructions: "a".repeat(4_001) }),
    ).toThrow();
  });

  it("refuses a change that names no version it read, or carries anything else", () => {
    expect(() =>
      decodeOctantInstructionsCommand({ kind: "change-person-instructions", instructions: "x" }),
    ).toThrow();
    expect(() =>
      decodeOctantInstructionsCommand({
        kind: "change-person-instructions",
        expectedVersion: 0,
        instructions: "x",
        actor: "agent",
      }),
    ).toThrow();
  });
});
