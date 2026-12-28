import { THREAD_PROTOCOL } from "./threadProtocol";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import {
  DEFAULT_REVIEW_FLOWS_BOUNDS,
  DEFAULT_REVIEW_FLOWS_USE_IN,
  EMPTY_REVIEW_FLOWS_DOCUMENT,
  MAX_REVIEW_FLOWS_PROJECT_CHOICES,
  MAX_REVIEW_FLOW_NAME_LENGTH,
  MAX_REVIEW_FLOW_NOTE_LENGTH,
  MAX_REVIEW_FLOW_WHEN_LENGTH,
  REVIEW_FLOWS_AGGREGATE_TYPE,
  REVIEW_FLOWS_CHANGED,
  ReviewFlowsByProject,
  decodeChangeReviewFlows,
  decodeReviewFlowsChanged,
  decodeReviewFlowsDocument,
  decodeReviewFlowsResult,
} from "./reviewFlows";

const security = {
  name: "Security",
  when: "For rights, money or data.",
  steps: [
    [{ kind: "role-check", name: "Design review", modelRole: "design-review" }],
    [{ kind: "build", modelRole: "default" }],
    [
      { kind: "role-check", name: "Diff review", modelRole: "slow", note: "Read the whole diff." },
      { kind: "role-check", name: "Second review", modelRole: "second-review" },
    ],
    [{ kind: "lead-check", name: "Fact check" }],
  ],
};
const document = {
  flows: [
    {
      name: "Normal",
      when: "Most changes.",
      default: true,
      steps: [[{ kind: "build", modelRole: "default" }]],
    },
    security,
  ],
  otherChecks: [
    { name: "Need check", when: "When it is unclear it is needed.", modelRole: "need-check" },
  ],
  bounds: { flows: 20, fixesAfterFailedCheck: 0 },
  useFlowsIn: THREAD_PROTOCOL.everyCheckoutThread,
};
const withName = (name: string) => ({ ...document, flows: [{ ...security, name }] });
const withStage = (stage: unknown) => ({
  ...document,
  flows: [{ ...security, steps: [[stage], [{ kind: "build", modelRole: "default" }]] }],
});

describe("review flows contracts", () => {
  it("decodes a document with its flows, other checks, bounds and Use flows in", () => {
    expect(decodeReviewFlowsDocument(document)).toEqual(document);
    expect(decodeReviewFlowsChanged({ document })).toEqual({ document });
  });

  it("reads a host with nothing stored as an empty document, with every bound and Use flows in absent", () => {
    expect(decodeReviewFlowsDocument(EMPTY_REVIEW_FLOWS_DOCUMENT)).toEqual({
      flows: [],
      otherChecks: [],
    });
    expect(DEFAULT_REVIEW_FLOWS_BOUNDS).toEqual({
      flows: 12,
      stepsPerFlow: 8,
      stagesPerStep: 3,
      otherChecks: 8,
      blockCharacters: 6_000,
      fixesAfterFailedCheck: 1,
    });
    expect(DEFAULT_REVIEW_FLOWS_USE_IN).toBe("coordinator-threads");
  });

  it("journals one event of one aggregate type", () => {
    expect(REVIEW_FLOWS_CHANGED).toBe("review-flows.changed@1");
    expect(REVIEW_FLOWS_AGGREGATE_TYPE).toBe("review-flows");
  });

  it("holds a stored name to 40 characters, a when line to 120 and a note to 160", () => {
    expect(MAX_REVIEW_FLOW_NAME_LENGTH).toBe(40);
    expect(MAX_REVIEW_FLOW_WHEN_LENGTH).toBe(120);
    expect(MAX_REVIEW_FLOW_NOTE_LENGTH).toBe(160);
    expect(() => decodeReviewFlowsDocument(withName("a".repeat(40)))).not.toThrow();
    expect(() => decodeReviewFlowsDocument(withName("a".repeat(41)))).toThrow();
    expect(() => decodeReviewFlowsDocument(withName(""))).toThrow();
    expect(() => decodeReviewFlowsDocument(withName(" Security"))).toThrow();
    expect(() => decodeReviewFlowsDocument(withName("Two\nlines"))).toThrow();
    expect(() =>
      decodeReviewFlowsDocument({
        ...document,
        flows: [{ ...security, when: "a".repeat(121) }],
      }),
    ).toThrow();
    expect(() =>
      decodeReviewFlowsDocument(
        withStage({ kind: "lead-check", name: "Fact check", note: "a".repeat(160) }),
      ),
    ).not.toThrow();
    expect(() =>
      decodeReviewFlowsDocument(
        withStage({ kind: "lead-check", name: "Fact check", note: "a".repeat(161) }),
      ),
    ).toThrow();
    expect(() =>
      decodeReviewFlowsDocument({
        ...document,
        otherChecks: [{ name: "a".repeat(41), when: "", modelRole: "slow" }],
      }),
    ).toThrow();
  });

  it("stores a Build stage only on Quick edit, Builder or Hard problems", () => {
    for (const modelRole of ["quick", "default", "deep"]) {
      expect(() =>
        decodeReviewFlowsDocument(withStage({ kind: "build", modelRole })),
      ).not.toThrow();
    }
    expect(() =>
      decodeReviewFlowsDocument(withStage({ kind: "build", modelRole: "slow" })),
    ).toThrow();
  });

  it("refuses a stage of another kind, a role id no model role could have, and an unknown field", () => {
    expect(() =>
      decodeReviewFlowsDocument(withStage({ kind: "gate", name: "Must pass" })),
    ).toThrow();
    expect(() =>
      decodeReviewFlowsDocument(
        withStage({ kind: "role-check", name: "Diff review", modelRole: "Not An Id" }),
      ),
    ).toThrow();
    expect(() => decodeReviewFlowsDocument({ ...document, models: ["one"] })).toThrow();
    expect(() => decodeReviewFlowsDocument({ ...document, useFlowsIn: "every-thread" })).toThrow();
  });

  it("gives a bound no ceiling, and refuses one that is not a whole number in range", () => {
    const withBounds = (bounds: unknown) => ({ ...document, bounds });
    expect(() =>
      decodeReviewFlowsDocument(withBounds({ flows: 1_000_000, blockCharacters: 9_000_000 })),
    ).not.toThrow();
    expect(() => decodeReviewFlowsDocument(withBounds({ fixesAfterFailedCheck: 0 }))).not.toThrow();
    for (const bounds of [
      { flows: 0 },
      { stepsPerFlow: 0 },
      { stagesPerStep: 0 },
      { otherChecks: 0 },
      { blockCharacters: 0 },
      { fixesAfterFailedCheck: -1 },
      { flows: 1.5 },
      { gates: 1 },
    ]) {
      expect(() => decodeReviewFlowsDocument(withBounds(bounds))).toThrow();
    }
  });

  it("stores a Project's Review flows choice only as Off, for at most 256 Projects", () => {
    const decode = Schema.decodeUnknownSync(ReviewFlowsByProject, STRICT_DECODE_OPTIONS);
    const project = (index: number) =>
      `40000000-0000-4000-8000-${index.toString().padStart(12, "0")}`;
    expect(decode({ [project(1)]: "off" })).toEqual({ [project(1)]: "off" });
    expect(decode({})).toEqual({});
    expect(() => decode({ [project(1)]: "settings" })).toThrow();
    expect(() => decode({ "not-a-project": "off" })).toThrow();
    const choices = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, index) => [project(index), "off"]));
    expect(Object.keys(decode(choices(MAX_REVIEW_FLOWS_PROJECT_CHOICES)))).toHaveLength(256);
    expect(() => decode(choices(MAX_REVIEW_FLOWS_PROJECT_CHOICES + 1))).toThrow();
  });

  it("carries a save's text unchecked so the server can name the field, and requires the version it read", () => {
    expect(() =>
      decodeChangeReviewFlows({ expectedVersion: 3, document: withName("a".repeat(41)) }),
    ).not.toThrow();
    expect(() =>
      decodeChangeReviewFlows({
        expectedVersion: 3,
        document: withStage({ kind: "build", modelRole: "slow" }),
      }),
    ).not.toThrow();
    expect(() => decodeChangeReviewFlows({ document })).toThrow();
    expect(() =>
      decodeChangeReviewFlows({ expectedVersion: 0, document, actor: "agent" }),
    ).toThrow();
    expect(() =>
      decodeChangeReviewFlows({ expectedVersion: 0, document: { ...document, flows: "none" } }),
    ).toThrow();
  });

  it("answers with the view or a refusal that names its reason, its place and its bound", () => {
    expect(
      decodeReviewFlowsResult({ kind: "review-flows", document, version: 4, canChange: false }),
    ).toMatchObject({ version: 4, canChange: false });
    expect(
      decodeReviewFlowsResult({
        kind: "review-flows-refused",
        reason: "bound-exceeded",
        message: "The limit is 3 stages in a step.",
        bound: "stagesPerStep",
        at: { kind: "step", flow: 1, step: 2 },
      }),
    ).toMatchObject({ bound: "stagesPerStep", at: { kind: "step", flow: 1, step: 2 } });
    expect(
      decodeReviewFlowsResult({
        kind: "review-flows-refused",
        reason: "name-taken",
        message: 'Another flow is named "Normal".',
        at: { kind: "flow", flow: 1, field: "name" },
      }),
    ).toMatchObject({ reason: "name-taken" });
    expect(() =>
      decodeReviewFlowsResult({
        kind: "review-flows-refused",
        reason: "not-allowed",
        message: "No.",
      }),
    ).toThrow();
  });
});
