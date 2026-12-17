import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  MAX_SCRIPTED_WORKFLOW_KEY_BYTES,
  SCRIPTED_WORKFLOW_EVENT_NAMES,
  ScriptedWorkflowKey,
  ScriptedWorkflowLaunchRefused,
  decodeScriptedWorkflowAskRequest,
  decodeScriptedWorkflowReceiptRecorded,
  decodeScriptedWorkflowRunEvent,
  decodeScriptedWorkflowRunStarted,
  decodeScriptedWorkflowSignalWaitRequest,
  decodeScriptedWorkflowStartRequest,
  decodeScriptedWorkflowThreadWaitRequest,
} from "./scriptedWorkflows";
import type { UtcTimestamp } from "./events";

const decode = Schema.decodeUnknownSync(ScriptedWorkflowKey);

describe("scripted workflow contracts", () => {
  it("accepts a command id of exactly 128 bytes and refuses a longer or empty one", () => {
    expect(MAX_SCRIPTED_WORKFLOW_KEY_BYTES).toBe(128);
    const exact = [
      "a".repeat(128),
      "\u00e9".repeat(64),
      `${"\u20ac".repeat(42)}ab`,
      "\u{1F600}".repeat(32),
    ];
    for (const id of exact) {
      expect(new TextEncoder().encode(id).byteLength).toBe(128);
      expect(decode(id)).toBe(id);
    }
    for (const id of [
      "a".repeat(129),
      "\u00e9".repeat(64) + "a",
      "\u{1F600}".repeat(32) + "a",
      "",
    ]) {
      expect(() => decode(id), JSON.stringify(id.slice(0, 8))).toThrow();
    }
  });

  describe("the fields a question, a wait and a child run add", () => {
    const RUN = "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6e";
    const PROJECT = "1c7a4b63-6e1f-4d9f-8e6f-2a3b4c5d6e7f";
    const DEFINITION = "2d8b5c74-7f20-4ea0-9f70-3b4c5d6e7f80";
    const REVISION = "3e9c6d85-8031-4fb1-a081-4c5d6e7f8091";
    const DIGEST = `sha256:${"a".repeat(64)}`;
    const NOW = "2026-12-14T10:00:00.000Z" as UtcTimestamp;
    const runStarted = {
      runId: RUN,
      projectId: PROJECT,
      definitionId: DEFINITION,
      revisionId: REVISION,
      authorizationEpoch: 1,
      approvalDigest: DIGEST,
      workflow: "child",
      runLevel: "ask-first",
      rootRunId: RUN,
      ancestors: [],
      origin: "parent",
      input: {},
      requestDigest: DIGEST,
    };
    const snapshot = {
      level: "ask-first",
      defaultModel: { providerInstanceId: "p", model: "m" },
      models: {},
      facts: {},
    };

    it("keeps a child run's attenuated approval and decodes a run without one", () => {
      expect(decodeScriptedWorkflowRunStarted(runStarted).attenuated).toBeUndefined();
      const child = decodeScriptedWorkflowRunStarted({
        ...runStarted,
        attenuated: { snapshot, factsDigest: DIGEST },
      });
      expect(child.attenuated?.snapshot.level).toBe("ask-first");
      expect(child.attenuated?.factsDigest).toBe(DIGEST);
      expect(() =>
        decodeScriptedWorkflowRunStarted({ ...runStarted, attenuated: { snapshot } }),
      ).toThrow();
    });

    it("keeps the baseline a retried thread wait is armed with", () => {
      const event = decodeScriptedWorkflowRunEvent({
        eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.attemptAuthorized,
        payload: {
          runId: RUN,
          pausedAt: 4,
          commandId: "retry-1",
          seq: 2,
          attempt: 2,
          kind: "retry",
          baseline: { latestFinishedTurnId: "turn-9", armedAt: NOW },
        },
        aggregateVersion: 5,
        occurredAt: NOW,
      });
      expect(event?.name).toBe("attempt-authorized");
      expect(event?.name === "attempt-authorized" && event.payload.baseline?.armedAt).toBe(NOW);
    });

    it("records a receipt for an agent's signal as well as for a person's command", () => {
      const receipt = {
        scope: `signal:${RUN}`,
        id: "signal-1",
        kind: "signal",
        target: { kind: "wait", runId: RUN, waitId: "1:1" },
        valueDigest: DIGEST,
        projectId: PROJECT,
        outcome: { aggregateType: "scripted-workflow-run", aggregateId: RUN, aggregateVersion: 3 },
      };
      expect(
        decodeScriptedWorkflowReceiptRecorded({ ...receipt, principal: { kind: "agent" } }),
      ).toMatchObject({ principal: { kind: "agent" } });
      expect(
        decodeScriptedWorkflowReceiptRecorded({ ...receipt, principal: { kind: "local-user" } })
          .principal.kind,
      ).toBe("local-user");
      expect(() =>
        decodeScriptedWorkflowReceiptRecorded({ ...receipt, principal: { kind: "robot" } }),
      ).toThrow();
    });

    it("a launch refusal recorded at the creation phase decodes and round-trips", () => {
      const refused = {
        runId: RUN,
        seq: 2,
        attempt: 1,
        slot: "first",
        claim: 1,
        cause: "revoked",
        phase: "creation",
        by: "fence",
      };
      const event = decodeScriptedWorkflowRunEvent({
        eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.launchRefused,
        payload: refused,
        aggregateVersion: 3,
        occurredAt: NOW,
      });
      expect(event?.name === "launch-refused" && event.payload.phase).toBe("creation");
      const decoded = Schema.decodeUnknownSync(ScriptedWorkflowLaunchRefused)(refused);
      expect(Schema.encodeSync(ScriptedWorkflowLaunchRefused)(decoded)).toEqual(refused);
      expect(() =>
        Schema.decodeUnknownSync(ScriptedWorkflowLaunchRefused)({ ...refused, phase: "dispatch" }),
      ).toThrow();
    });

    it("an unsent launch can name a person's stop as its reason", () => {
      const event = decodeScriptedWorkflowRunEvent({
        eventName: SCRIPTED_WORKFLOW_EVENT_NAMES.launchUnsent,
        payload: {
          runId: RUN,
          seq: 2,
          attempt: 1,
          slot: "first",
          claim: 1,
          proof: "answer",
          reason: "stopped",
        },
        aggregateVersion: 3,
        occurredAt: NOW,
      });
      expect(event?.name === "launch-unsent" && event.payload.reason).toBe("stopped");
    });

    it("decodes the journaled requests of a question, both waits and a start", () => {
      expect(
        decodeScriptedWorkflowAskRequest({
          title: "Ship it?",
          choices: [{ value: "yes" }, { value: "no", requireReason: true }],
          timeoutMs: 60_000,
        }).choices,
      ).toHaveLength(2);
      expect(() => decodeScriptedWorkflowAskRequest({ title: "Ship it?", choices: [] })).toThrow();
      expect(() =>
        decodeScriptedWorkflowAskRequest({
          title: "Ship it?",
          choices: Array.from({ length: 9 }, (_, i) => ({ value: `c${i}` })),
        }),
      ).toThrow();
      expect(decodeScriptedWorkflowSignalWaitRequest({ signal: true })).toEqual({ signal: true });
      expect(() => decodeScriptedWorkflowSignalWaitRequest({ signal: false })).toThrow();
      const thread = { octantWorkflowThread: `${RUN}:1:1` };
      expect(decodeScriptedWorkflowThreadWaitRequest({ thread, until: "done" }).until).toBe("done");
      expect(() => decodeScriptedWorkflowThreadWaitRequest({ thread, until: "idle" })).toThrow();
      expect(
        decodeScriptedWorkflowStartRequest({ workflow: "child", input: { a: 1 } }).workflow,
      ).toBe("child");
      expect(() =>
        decodeScriptedWorkflowStartRequest({ workflow: "Bad Name", input: {} }),
      ).toThrow();
    });
  });
});
