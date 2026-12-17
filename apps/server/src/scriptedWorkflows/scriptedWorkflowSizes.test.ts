import {
  MAX_SCRIPTED_WORKFLOW_AGENT_OUTPUT_BYTES,
  MAX_SCRIPTED_WORKFLOW_ANCESTORS,
  MAX_SCRIPTED_WORKFLOW_CHOICE_BYTES,
  MAX_SCRIPTED_WORKFLOW_DECLARATION_BYTES,
  MAX_SCRIPTED_WORKFLOW_EVENT_BYTES,
  MAX_SCRIPTED_WORKFLOW_HOLD_DETAIL_BYTES,
  MAX_SCRIPTED_WORKFLOW_KEY_BYTES,
  MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES,
  MAX_SCRIPTED_WORKFLOW_OUTPUT_ERRORS_BYTES,
  MAX_SCRIPTED_WORKFLOW_RELEASED_TURNS,
  MAX_SCRIPTED_WORKFLOW_REPLY_BYTES,
  MAX_SCRIPTED_WORKFLOW_REQUEST_BYTES,
  MAX_SCRIPTED_WORKFLOW_SNAPSHOT_BYTES,
  MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES,
  MAX_SCRIPTED_WORKFLOW_TAGS,
  MAX_SCRIPTED_WORKFLOW_TAG_BYTES,
  MAX_SCRIPTED_WORKFLOW_TITLE_BYTES,
  MAX_SCRIPTED_WORKFLOW_URL_BYTES,
  MAX_SCRIPTED_WORKFLOW_VALUE_BYTES,
  MAX_SCRIPTED_WORKFLOW_TRIGGER_ORIGIN_BYTES,
  SCRIPTED_WORKFLOW_EVENT_NAMES,
  ScriptedWorkflowAskRequest,
  ScriptedWorkflowKey,
  decodeScriptedWorkflowHostMessage,
  decodeScriptedWorkflowWorkerMessage,
  scriptedWorkflowJsonBytes,
} from "@octant/contracts/scripted-workflows";
import {
  decodeScriptedWorkflowRouteAnswer,
  SCRIPTED_WORKFLOW_ROUTE_ANSWER_BYTES,
  ScriptedWorkflowRouteQuestion,
} from "@octant/contracts/scripted-workflow-routes";
import { WorkflowQuestionPendingRequest } from "@octant/contracts/pending-requests";
import { Schema } from "effect";
import {
  MAX_WORKFLOWS_TOOL_ANSWER_BYTES,
  WORKFLOWS_TOOL_NAME,
} from "@octant/plugin-host/platform-tools";
import { afterEach, describe, expect, it } from "vitest";
import type { WindowId } from "@octant/contracts";
import { EventRegistry } from "../persistence/eventRegistry";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { PROJECT_ID, ScriptedTestHarness } from "./scriptedTestScript.test-support";
import { createScriptedWorkflowRouteHandler } from "./scriptedWorkflowRoutes";
import {
  ScriptedWorkflowService,
  type ScriptedWorkflowServiceOptions,
} from "./scriptedWorkflowService";
import type { ScriptedWorkflowDiscovery } from "./scriptedWorkflowDefinitions";
import { createScriptedWorkflowTools, scriptedWorkflowToolRefusal } from "./scriptedWorkflowTools";
import { registerScriptedWorkflowEvents } from "./scriptedWorkflowEventStore";
import {
  SCRIPTED_WORKFLOW_IPC_FRAME_BYTES,
  SCRIPTED_WORKFLOW_IPC_MESSAGE_BYTES,
  encodeScriptedWorkflowFrames,
} from "./scriptedWorkflowIpcFrames";

const KIB = 1_024;

/** What the journal stores: `append` decodes through the registry, then `JSON.stringify`s the payload. */
const registry = registerScriptedWorkflowEvents(new EventRegistry());

function storedBytes(eventName: string, payload: unknown): number {
  const decoded = registry.decode(eventName, 1, payload);
  const encoded = JSON.stringify(decoded);
  return new TextEncoder().encode(encoded).byteLength;
}

// Units that JSON encodes in 6, 2, 2, 2, 4, 3, 2 and 1 bytes.
const WORST_UNITS = ["\u0001", '"', "\\", "\n", "\u{1F600}", "漢", "é", "a"] as const;

/** A string whose JSON encoding, quotes included, is exactly `jsonBytes` bytes. */
function worstText(jsonBytes: number): string {
  let remaining = jsonBytes - 2;
  let text = "";
  for (let index = 0; remaining > 0; index += 1) {
    const unit = WORST_UNITS[index % WORST_UNITS.length] ?? "a";
    const width = scriptedWorkflowJsonBytes(unit) - 2;
    if (width > remaining) {
      text += "a";
      remaining -= 1;
    } else {
      text += unit;
      remaining -= width;
    }
  }
  expect(scriptedWorkflowJsonBytes(text)).toBe(jsonBytes);
  return text;
}

/** `wrap(worstText(...))` sized so the whole wrapped value is exactly `limit` JSON bytes. */
function exactly<T>(limit: number, wrap: (text: string) => T): T {
  const overhead = scriptedWorkflowJsonBytes(wrap("")) - 2;
  const value = wrap(worstText(limit - overhead));
  expect(scriptedWorkflowJsonBytes(value)).toBe(limit);
  return value;
}

const text = (limit: number) => worstText(limit);
const json = (limit: number) => exactly(limit, (s) => ({ text: s }));

/** A key at the byte limit whose JSON encoding is as large as it can be. */
const WORST_KEY = "\u0001".repeat(MAX_SCRIPTED_WORKFLOW_KEY_BYTES);

/** An id another part of the host makes: bounded like a key. */
const ID_TEXT = WORST_KEY;

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DIGEST = `sha256:${"f".repeat(64)}`;
const AT = "2099-12-31T23:59:59.999Z";
const DEVICE = { kind: "remote-device", deviceId: uuid(9) } as const;
const pullRequestNodeId = "p".repeat(256);
const historyIds = Array.from(
  { length: 50 },
  (_, index) => `sha256:${index.toString(16).padStart(64, "0")}`,
);
const observedHistory = {
  kind: "history",
  until: "merge-queue-removed",
  observedAt: AT,
  totalCount: Number.MAX_SAFE_INTEGER,
  ids: historyIds,
  eligibleIds: historyIds,
};

/** The snapshot with its facts sized so the whole snapshot is exactly at its bound. */
function fullSnapshot() {
  const base = {
    level: "full-access",
    defaultModel: { providerInstanceId: "p", model: "m" },
    models: {},
  };
  const overhead = scriptedWorkflowJsonBytes({ ...base, facts: { text: "" } }) - 2;
  const value = {
    ...base,
    facts: { text: worstText(MAX_SCRIPTED_WORKFLOW_SNAPSHOT_BYTES - overhead) },
  };
  expect(scriptedWorkflowJsonBytes(value)).toBe(MAX_SCRIPTED_WORKFLOW_SNAPSHOT_BYTES);
  return value;
}

const triggerOrigin = exactly(MAX_SCRIPTED_WORKFLOW_TRIGGER_ORIGIN_BYTES, (data) => ({
  kind: "trigger" as const,
  trigger: "integration-event" as const,
  event: { id: "delivery", label: "Webhook delivery", data, occurredAt: AT, routineOutput: false },
  omittedDataCharacters: 0,
}));

const claim = {
  runId: uuid(1),
  seq: 999_999,
  attempt: 999_999,
  slot: "continuation-999999",
  claim: 999_999,
};

const releasedTurns = Array.from({ length: MAX_SCRIPTED_WORKFLOW_RELEASED_TURNS }, (_, index) => ({
  mode: "work",
  requestId: uuid(index),
  turnId: uuid(index),
}));

// Keep each environment value within 4 KiB even before JSON escaping.
const commandEnv = Object.fromEntries(
  Array.from({ length: 23 }, (_, index) => [`FILTER_${index}`, text(4 * KIB)]),
);
const commandRequest = (bytes: number) =>
  exactly(bytes, (last) => ({ key: "tests", env: { ...commandEnv, LAST: last } }));
const commandIdentity = { runId: uuid(1), seq: 999_999, attempt: 999_999 };
const commandProgress = { ...commandIdentity, operationId: uuid(2) };
const commandDetail = text(48 * KIB);
const commandResult = {
  termination: "timed-out",
  exitCode: null,
  output: text(16 * KIB),
  truncated: true,
  durationMs: Number.MAX_SAFE_INTEGER,
  cleanupUncertain: true,
};

const LARGEST_EVENTS: ReadonlyArray<readonly [string, string, unknown]> = [
  [
    "definition enabled",
    SCRIPTED_WORKFLOW_EVENT_NAMES.definitionEnabled,
    {
      definitionId: uuid(1),
      projectId: uuid(2),
      name: "a".repeat(63),
      revisionId: uuid(3),
      sourceDigest: DIGEST,
      source: text(MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES),
      declaration: json(MAX_SCRIPTED_WORKFLOW_DECLARATION_BYTES),
      declarationDigest: DIGEST,
      commandsReviewed: true,
      snapshot: fullSnapshot(),
      factsDigest: DIGEST,
      approvalDigest: DIGEST,
      authorizationEpoch: Number.MAX_SAFE_INTEGER,
      principal: DEVICE,
    },
  ],
  [
    "definition disabled",
    SCRIPTED_WORKFLOW_EVENT_NAMES.definitionDisabled,
    { definitionId: uuid(1), authorizationEpoch: Number.MAX_SAFE_INTEGER },
  ],
  [
    "trigger configuration",
    SCRIPTED_WORKFLOW_EVENT_NAMES.triggersChanged,
    exactly(MAX_SCRIPTED_WORKFLOW_EVENT_BYTES - 1, (value) => ({
      triggerPlan: {
        generation: 1,
        timeZone: "America/New_York",
        anchorAt: AT,
        items: [{ trigger: { kind: "interval", minutes: 60 }, input: { value } }],
      },
    })),
  ],
  [
    "triggered run started",
    SCRIPTED_WORKFLOW_EVENT_NAMES.runStarted,
    {
      runId: uuid(1),
      projectId: uuid(2),
      definitionId: uuid(3),
      revisionId: uuid(4),
      authorizationEpoch: Number.MAX_SAFE_INTEGER,
      approvalDigest: DIGEST,
      workflow: "a".repeat(63),
      runLevel: "full-access",
      rootRunId: uuid(1),
      ancestors: [uuid(3)],
      origin: "trigger",
      triggerOrigin,
      input: json(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES),
      requestDigest: DIGEST,
      outsideContent: "trigger-input",
      triggerPullRequest: text(MAX_SCRIPTED_WORKFLOW_URL_BYTES),
      triggerLabel: text(MAX_SCRIPTED_WORKFLOW_TITLE_BYTES),
    },
  ],
  [
    "run started",
    SCRIPTED_WORKFLOW_EVENT_NAMES.runStarted,
    {
      runId: uuid(1),
      projectId: uuid(2),
      definitionId: uuid(3),
      revisionId: uuid(4),
      authorizationEpoch: Number.MAX_SAFE_INTEGER,
      approvalDigest: DIGEST,
      workflow: "a".repeat(63),
      runLevel: "full-access",
      ownerThreadId: uuid(5),
      rootRunId: uuid(6),
      parentRunId: uuid(7),
      parentSeq: 999_999,
      parentAttempt: 999_999,
      ancestors: Array.from({ length: MAX_SCRIPTED_WORKFLOW_ANCESTORS }, (_, i) => uuid(100 + i)),
      origin: "parent",
      by: { kind: "agent" },
      key: WORST_KEY,
      input: json(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES),
      requestDigest: DIGEST,
      outsideContent: "agent-settlement",
      attenuated: { snapshot: fullSnapshot(), factsDigest: DIGEST },
    },
  ],
  ["run admitted", SCRIPTED_WORKFLOW_EVENT_NAMES.runAdmitted, { runId: uuid(1) }],
  [
    "step requested",
    SCRIPTED_WORKFLOW_EVENT_NAMES.stepRequested,
    {
      runId: uuid(1),
      seq: 999_999,
      attempt: 999_999,
      kind: "agent",
      form: "try",
      name: "A".repeat(128),
      argsDigest: DIGEST,
      request: json(MAX_SCRIPTED_WORKFLOW_REQUEST_BYTES),
      deadline: AT,
      baseline: { latestFinishedTurnId: ID_TEXT, armedAt: AT },
    },
  ],
  [
    "command requested",
    SCRIPTED_WORKFLOW_EVENT_NAMES.stepRequested,
    {
      ...commandIdentity,
      kind: "command",
      form: "try",
      name: "A".repeat(128),
      argsDigest: DIGEST,
      request: commandRequest(MAX_SCRIPTED_WORKFLOW_REQUEST_BYTES),
    },
  ],
  [
    "command confirmation",
    SCRIPTED_WORKFLOW_EVENT_NAMES.commandProgress,
    {
      ...commandProgress,
      progress: { stage: "confirmation", bindingDigest: DIGEST, detail: commandDetail },
    },
  ],
  [
    "command ended",
    SCRIPTED_WORKFLOW_EVENT_NAMES.commandProgress,
    {
      ...commandProgress,
      progress: { stage: "ended", result: commandResult, outsideContent: true },
    },
  ],
  [
    "command settled",
    SCRIPTED_WORKFLOW_EVENT_NAMES.stepSettled,
    { ...commandIdentity, outcome: "done", value: commandResult },
  ],
  [
    "pull request wait armed",
    SCRIPTED_WORKFLOW_EVENT_NAMES.pullRequestWaitArmed,
    {
      runId: uuid(1),
      seq: 999_999,
      attempt: 999_999,
      pin: {
        host: "h".repeat(260),
        owner: "o".repeat(39),
        name: "n".repeat(100),
        number: Number.MAX_SAFE_INTEGER,
        nodeId: pullRequestNodeId,
      },
    },
  ],
  [
    "pull request wait observed",
    SCRIPTED_WORKFLOW_EVENT_NAMES.pullRequestWaitObserved,
    {
      runId: uuid(1),
      seq: 999_999,
      attempt: 999_999,
      observedAt: AT,
      nodeId: pullRequestNodeId,
      evidence: observedHistory,
    },
  ],
  [
    "launch claimed",
    SCRIPTED_WORKFLOW_EVENT_NAMES.launchClaimed,
    { ...claim, identity: { mode: "code", operationId: uuid(2), sessionId: uuid(3) } },
  ],
  [
    "launch refused",
    SCRIPTED_WORKFLOW_EVENT_NAMES.launchRefused,
    { ...claim, cause: "continuation-superseded", phase: "preparation", by: "receiver" },
  ],
  [
    "launch accepted",
    SCRIPTED_WORKFLOW_EVENT_NAMES.launchAccepted,
    {
      ...claim,
      receipt: { mode: "code", operationId: uuid(2), requestedSessionId: uuid(3) },
      acceptedAt: AT,
    },
  ],
  [
    "launch unsent",
    SCRIPTED_WORKFLOW_EVENT_NAMES.launchUnsent,
    {
      ...claim,
      proof: "absent",
      reason: "continuation-superseded",
      message: text(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
    },
  ],
  [
    "launch uncertain",
    SCRIPTED_WORKFLOW_EVENT_NAMES.launchUncertain,
    { ...claim, message: text(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES) },
  ],
  [
    "output accepted",
    SCRIPTED_WORKFLOW_EVENT_NAMES.outputAccepted,
    {
      ...claim,
      value: exactly(MAX_SCRIPTED_WORKFLOW_AGENT_OUTPUT_BYTES, (s) => ({ text: s })),
      outsideContent: true,
    },
  ],
  [
    "turn ended",
    SCRIPTED_WORKFLOW_EVENT_NAMES.turnEnded,
    {
      ...claim,
      outcome: "usage-limited",
      refusedBecause: "continuation-superseded",
      endedAt: AT,
      resetAt: AT,
      resetValid: true,
      outputErrors: text(MAX_SCRIPTED_WORKFLOW_OUTPUT_ERRORS_BYTES),
      holdDetail: text(MAX_SCRIPTED_WORKFLOW_HOLD_DETAIL_BYTES),
    },
  ],
  [
    "step settled",
    SCRIPTED_WORKFLOW_EVENT_NAMES.stepSettled,
    {
      runId: uuid(1),
      seq: 999_999,
      attempt: 999_999,
      outcome: "timed-out",
      failure: "unattended-refused",
      value: exactly(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES, (s) => ({ text: s })),
      reply: text(MAX_SCRIPTED_WORKFLOW_REPLY_BYTES),
      truncated: true,
      reason: text(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
      answer: {
        requestId: ID_TEXT,
        choice: text(MAX_SCRIPTED_WORKFLOW_CHOICE_BYTES),
        reason: text(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
        answeredAt: AT,
        by: DEVICE,
      },
      closedBy: "withdraw",
      signal: {
        signalId: WORST_KEY,
        waitId: ID_TEXT,
        valueDigest: DIGEST,
        receivedAt: AT,
        by: { kind: "agent" },
      },
      finishedAt: AT,
    },
  ],
  [
    "outside content marked",
    SCRIPTED_WORKFLOW_EVENT_NAMES.outsideContent,
    { runId: uuid(1), source: "agent-settlement" },
  ],
  [
    "labelled",
    SCRIPTED_WORKFLOW_EVENT_NAMES.labelled,
    {
      runId: uuid(1),
      title: text(MAX_SCRIPTED_WORKFLOW_TITLE_BYTES),
      subject: text(MAX_SCRIPTED_WORKFLOW_URL_BYTES),
      tags: Array.from({ length: MAX_SCRIPTED_WORKFLOW_TAGS }, () =>
        text(MAX_SCRIPTED_WORKFLOW_TAG_BYTES),
      ),
    },
  ],
  [
    "run paused",
    SCRIPTED_WORKFLOW_EVENT_NAMES.paused,
    {
      runId: uuid(1),
      reason: "continuation-superseded",
      seq: 999_999,
      attempt: 999_999,
      slot: "continuation-999999",
      message: text(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
      resetAt: AT,
      remainingMs: Number.MAX_SAFE_INTEGER,
    },
  ],
  [
    "continue scheduled",
    SCRIPTED_WORKFLOW_EVENT_NAMES.continueScheduled,
    { runId: uuid(1), pausedAt: 999_999, commandId: WORST_KEY, at: AT, cause: "default" },
  ],
  [
    "continued",
    SCRIPTED_WORKFLOW_EVENT_NAMES.continued,
    {
      runId: uuid(1),
      pausedAt: 999_999,
      commandId: WORST_KEY,
      cause: "usage-reset",
      action: "continuation-turn",
      seq: 999_999,
      attempt: 999_999,
      slot: "continuation-999999",
      deadline: AT,
    },
  ],
  [
    "reauthorized",
    SCRIPTED_WORKFLOW_EVENT_NAMES.reauthorized,
    {
      runId: uuid(1),
      answers: { definitionEpoch: Number.MAX_SAFE_INTEGER },
      commandId: WORST_KEY,
      principal: DEVICE,
      revisionId: uuid(2),
      authorizationEpoch: Number.MAX_SAFE_INTEGER,
      snapshot: fullSnapshot(),
      factsDigest: DIGEST,
      approvalDigest: DIGEST,
      deadline: AT,
    },
  ],
  [
    "attempt authorized",
    SCRIPTED_WORKFLOW_EVENT_NAMES.attemptAuthorized,
    {
      runId: uuid(1),
      pausedAt: 999_999,
      commandId: WORST_KEY,
      seq: 999_999,
      attempt: 999_999,
      kind: "run-again",
      deadline: AT,
    },
  ],
  [
    "cancel requested",
    SCRIPTED_WORKFLOW_EVENT_NAMES.cancelRequested,
    {
      runId: uuid(1),
      by: { kind: "agent" },
      commandId: WORST_KEY,
      cause: "run-failed",
      failure: {
        kind: "secret-in-control-value",
        message: text(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
        seq: 999_999,
      },
      reason: text(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
    },
  ],
  [
    "run ended",
    SCRIPTED_WORKFLOW_EVENT_NAMES.runEnded,
    {
      runId: uuid(1),
      outcome: "completed",
      value: exactly(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES, (s) => ({ text: s })),
      reason: text(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
    },
  ],
  [
    "thread link recorded",
    SCRIPTED_WORKFLOW_EVENT_NAMES.threadLinkRecorded,
    {
      workflowLinkedThreadId: uuid(1),
      runId: uuid(2),
      projectId: uuid(3),
      seq: 999_999,
      attempt: 999_999,
    },
  ],
  [
    "receipt recorded for a wait",
    SCRIPTED_WORKFLOW_EVENT_NAMES.receiptRecorded,
    {
      scope: ID_TEXT,
      id: WORST_KEY,
      kind: ID_TEXT,
      principal: DEVICE,
      target: { kind: "wait", runId: uuid(1), waitId: ID_TEXT },
      valueDigest: DIGEST,
      projectId: uuid(2),
      runId: uuid(1),
      definitionId: uuid(3),
      outcome: { aggregateType: ID_TEXT, aggregateId: ID_TEXT, aggregateVersion: 999_999 },
    },
  ],
  [
    "receipt recorded for a definition",
    SCRIPTED_WORKFLOW_EVENT_NAMES.receiptRecorded,
    {
      scope: `signal:${uuid(1)}`,
      id: WORST_KEY,
      kind: "enable",
      principal: DEVICE,
      target: { kind: "definition", definitionId: uuid(3) },
      valueDigest: DIGEST,
      projectId: uuid(2),
      outcome: {
        aggregateType: "scripted-workflow-definition",
        aggregateId: uuid(3),
        aggregateVersion: 1,
      },
    },
  ],
  [
    "turns released",
    SCRIPTED_WORKFLOW_EVENT_NAMES.turnReleased,
    { threadId: uuid(1), released: releasedTurns },
  ],
];

describe("the largest legal scripted-workflow event", () => {
  it("covers every event the journal registers", () => {
    const registered = registry.registrations().map((entry) => entry.eventName);
    const covered = new Set(LARGEST_EVENTS.map(([, eventName]) => eventName));
    expect(registered.filter((eventName) => !covered.has(eventName))).toEqual([]);
  });

  it.each(LARGEST_EVENTS)(
    "%s stays within the event limit after the real encoder",
    (_title, eventName, payload) => {
      expect(storedBytes(eventName, payload)).toBeLessThanOrEqual(
        MAX_SCRIPTED_WORKFLOW_EVENT_BYTES,
      );
    },
  );

  it("keeps the biggest event well inside the limit", () => {
    const sizes = LARGEST_EVENTS.map(([title, eventName, payload]) => ({
      title,
      bytes: storedBytes(eventName, payload),
    }));
    const largest = sizes.reduce((a, b) => (b.bytes > a.bytes ? b : a));
    expect(largest.bytes).toBeLessThan(MAX_SCRIPTED_WORKFLOW_EVENT_BYTES);
  });

  it("fits the command result inside a step value and refuses oversized requests and output", () => {
    expect(scriptedWorkflowJsonBytes({ ok: true, value: commandResult })).toBeLessThanOrEqual(
      MAX_SCRIPTED_WORKFLOW_VALUE_BYTES,
    );
    expect(() =>
      storedBytes(SCRIPTED_WORKFLOW_EVENT_NAMES.stepRequested, {
        ...commandIdentity,
        kind: "command",
        form: "try",
        name: "check",
        argsDigest: DIGEST,
        request: commandRequest(MAX_SCRIPTED_WORKFLOW_REQUEST_BYTES + 1),
      }),
    ).toThrow();
    expect(() =>
      storedBytes(SCRIPTED_WORKFLOW_EVENT_NAMES.commandProgress, {
        ...commandProgress,
        progress: {
          stage: "ended",
          result: { ...commandResult, output: text(16 * KIB + 1) },
          outsideContent: true,
        },
      }),
    ).toThrow();
  });

  it("carries the full command confirmation through both question surfaces without widening w.ask", () => {
    const question = {
      requestId: `scripted-workflow-command:${commandProgress.operationId}`,
      attempt: 1,
      step: "check",
      title: "Run this reviewed command?",
      detail: commandDetail,
      choices: [{ value: "Run" }, { value: "Skip" }],
    };
    const pending = {
      ...question,
      kind: "workflow-question",
      runId: uuid(1),
      workflow: "check-tests",
      projectId: uuid(3),
      mode: "code",
      requestedAt: AT,
    };
    expect(Schema.is(ScriptedWorkflowRouteQuestion)(question)).toBe(true);
    expect(Schema.is(WorkflowQuestionPendingRequest)(pending)).toBe(true);
    expect(Schema.is(ScriptedWorkflowAskRequest)(question)).toBe(false);
    const detail = text(48 * KIB + 1);
    expect(Schema.is(ScriptedWorkflowRouteQuestion)({ ...question, detail })).toBe(false);
    expect(Schema.is(WorkflowQuestionPendingRequest)({ ...pending, detail })).toBe(false);
    expect(() =>
      storedBytes(SCRIPTED_WORKFLOW_EVENT_NAMES.commandProgress, {
        ...commandProgress,
        progress: { stage: "confirmation", bindingDigest: DIGEST, detail },
      }),
    ).toThrow();
  });

  it("refuses pull request history larger than one observation window", () => {
    expect(() =>
      registry.decode(SCRIPTED_WORKFLOW_EVENT_NAMES.pullRequestWaitObserved, 1, {
        runId: uuid(1),
        seq: 1,
        attempt: 1,
        observedAt: AT,
        evidence: { ...observedHistory, ids: [...historyIds, DIGEST] },
      }),
    ).toThrow();
  });

  it("refuses a released-turn list longer than its bound", () => {
    const over = [...releasedTurns, releasedTurns[0]];
    expect(() =>
      registry.decode(SCRIPTED_WORKFLOW_EVENT_NAMES.turnReleased, 1, {
        threadId: uuid(1),
        released: over,
      }),
    ).toThrow();
  });

  it("refuses a value one byte over its bound", () => {
    const [, eventName, payload] = LARGEST_EVENTS.find(([title]) => title === "step settled") ?? [];
    expect(eventName).toBeDefined();
    const settled = payload as Record<string, unknown>;
    expect(() =>
      registry.decode(eventName as string, 1, {
        ...settled,
        reply: worstText(MAX_SCRIPTED_WORKFLOW_REPLY_BYTES + 1),
      }),
    ).toThrow();
    expect(() =>
      registry.decode(eventName as string, 1, {
        ...settled,
        value: exactly(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES + 1, (s) => ({ text: s })),
      }),
    ).toThrow();
  });
});

describe("the largest scripted-workflow IPC message", () => {
  const agentResult = {
    value: worstText(MAX_SCRIPTED_WORKFLOW_AGENT_OUTPUT_BYTES),
    reply: worstText(MAX_SCRIPTED_WORKFLOW_REPLY_BYTES),
    thread: { octantWorkflowThread: `${uuid(1)}:999999:999999` },
    truncated: true,
  };

  const MESSAGES: ReadonlyArray<readonly [string, "host" | "worker", unknown]> = [
    [
      "load at the source and input limits",
      "host",
      {
        type: "load",
        mode: "execute",
        source: worstText(MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES),
        input: worstText(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES),
        origin: { kind: "parent" },
      },
    ],
    ["recorded agent result", "host", { type: "recorded", seq: 999_999, result: agentResult }],
    [
      "recorded command result under .try",
      "host",
      { type: "recorded", seq: 999_999, result: { ok: true, value: commandResult } },
    ],
    [
      "recorded agent result under .try",
      "host",
      { type: "recorded", seq: 999_999, result: { ok: true, value: agentResult } },
    ],
    ["result answer", "host", { type: "result", seq: 999_999, result: agentResult }],
    [
      "args at the request limit",
      "worker",
      {
        type: "args",
        seq: 999_999,
        args: commandRequest(MAX_SCRIPTED_WORKFLOW_REQUEST_BYTES),
      },
    ],
    [
      "callback result at the value limit",
      "worker",
      {
        type: "callback-result",
        seq: 999_999,
        outcome: "done",
        value: worstText(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES),
      },
    ],
    [
      "finished at the value limit",
      "worker",
      {
        type: "finished",
        outcome: "completed",
        value: worstText(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES),
        reason: worstText(MAX_SCRIPTED_WORKFLOW_MESSAGE_BYTES),
      },
    ],
    ["log line at 1 KiB", "worker", { type: "log", line: worstText(KIB) }],
  ];

  it.each(MESSAGES)("%s is legal and framed within its limits", (_title, side, message) => {
    if (side === "host") decodeScriptedWorkflowHostMessage(message);
    else decodeScriptedWorkflowWorkerMessage(message);
    const encoded = encodeScriptedWorkflowFrames(message);
    expect(encoded.status).toBe("framed");
    if (encoded.status !== "framed") return;
    let total = 0;
    for (const line of encoded.lines) {
      const bytes = Buffer.byteLength(line);
      expect(bytes).toBeLessThanOrEqual(SCRIPTED_WORKFLOW_IPC_FRAME_BYTES);
      total += bytes - 2;
    }
    expect(total).toBeLessThanOrEqual(SCRIPTED_WORKFLOW_IPC_MESSAGE_BYTES);
  });
});

describe("ids and keys", () => {
  const decodeKey = Schema.decodeUnknownSync(ScriptedWorkflowKey);
  const exact = [
    "a".repeat(128),
    "é".repeat(64),
    `${"€".repeat(42)}ab`,
    "\u{1F600}".repeat(32),
    WORST_KEY,
  ];
  const over = ["a".repeat(129), `${"é".repeat(64)}a`, `${"\u{1F600}".repeat(32)}a`, ""];

  it("ids and keys over 128 bytes are refused", () => {
    for (const key of exact) {
      expect(new TextEncoder().encode(key).byteLength).toBe(128);
      expect(decodeKey(key)).toBe(key);
    }
    for (const key of over) expect(() => decodeKey(key), JSON.stringify(key.slice(0, 8))).toThrow();
  });

  const withKey = (eventName: string, field: string, key: string): unknown => {
    const entry = LARGEST_EVENTS.find(([, name]) => name === eventName);
    const payload = entry?.[2] as Record<string, unknown>;
    return { ...payload, [field]: key };
  };

  it.each([
    ["a continued command id", SCRIPTED_WORKFLOW_EVENT_NAMES.continued, "commandId"],
    ["a reauthorized command id", SCRIPTED_WORKFLOW_EVENT_NAMES.reauthorized, "commandId"],
    ["a receipt id", SCRIPTED_WORKFLOW_EVENT_NAMES.receiptRecorded, "id"],
    ["a receipt scope", SCRIPTED_WORKFLOW_EVENT_NAMES.receiptRecorded, "scope"],
    ["a receipt kind", SCRIPTED_WORKFLOW_EVENT_NAMES.receiptRecorded, "kind"],
  ])("%s takes exactly 128 bytes and refuses 129 or none", (_title, eventName, field) => {
    for (const key of exact)
      expect(() => registry.decode(eventName, 1, withKey(eventName, field, key))).not.toThrow();
    for (const key of over) {
      expect(() => registry.decode(eventName, 1, withKey(eventName, field, key))).toThrow();
    }
  });
});

// Each test journals records at their byte limits and reads the answers back.
// Alone, one took 6 to 7.5 s on a loaded machine and another timed out, past
// Vitest's 5 s default, so the block carries its own budget.
describe("the largest route answers", { timeout: 30_000 }, () => {
  const logLine = text(KIB);
  const harnesses: ScriptedTestHarness[] = [];
  afterEach(() => {
    for (const h of harnesses.splice(0)) h.close();
  });
  const windowId = "00000000-0000-4000-8000-0000000000f0" as WindowId;
  const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

  it("the largest definition, run, step and revision answers stay under 2 MiB", async () => {
    const h = new ScriptedTestHarness();
    harnesses.push(h);
    // Two revisions at the source and declaration bounds, so the revision answer holds both.
    const revision = {
      source: text(MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES),
      declaration: json(MAX_SCRIPTED_WORKFLOW_DECLARATION_BYTES),
    };
    const definitionId = h.enable("triage", "auto", revision);
    const runId = await h.start(definitionId);
    h.script(runId).step("fetch", json(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES - 64), "x", "call");
    await h.settle(runId);
    h.enable("triage", "auto", {
      source: `${text(MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES - 16)}b`,
      declaration: json(MAX_SCRIPTED_WORKFLOW_DECLARATION_BYTES),
    });
    const edited = text(MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES - 32);
    const current = h.store.projection.definition(definitionId);
    const currentRevision = current?.enabled;
    if (current === undefined || currentRevision === undefined) {
      throw new Error("the workflow is not enabled");
    }
    const facts = {
      hostId: () => "host-1",
      readProject: () => undefined,
      readProviderInstance: () => undefined,
      offeredModelIds: () => undefined,
      readThread: () => undefined,
    };
    const service = new ScriptedWorkflowService({
      store: h.store,
      driver: h.driver,
      definitions: {
        discover: async () => ({ status: "discovered", workflows: [] }),
        review: async () => ({
          status: "reviewed",
          name: "triage",
          file: { digest: `sha256:${"0".repeat(64)}`, bytes: MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES },
          source: edited,
          redactionChanged: true,
          callSites: { agent: 0, command: 0, ask: 0, wait: 0, start: 0 },
          declaration: {
            status: "described",
            declaration: json(MAX_SCRIPTED_WORKFLOW_DECLARATION_BYTES),
            digest: `sha256:${"0".repeat(64)}`,
          },
          facts: { status: "unreadable", source: "test" },
          state: "changed-since-review",
          enabled: {
            definitionId,
            revisionId: String(currentRevision.revisionId),
            sourceDigest: currentRevision.sourceDigest,
            declarationDigest: currentRevision.declarationDigest,
            epoch: current.epoch,
            active: current.active,
          },
        }),
        validate: async () => ({ status: "refused", reason: "no-folder" }),
        check: async () => ({ status: "refused", reason: "no-folder" }),
        enable: async () => ({ status: "refused", reason: "no-folder" }),
        disable: async () => ({ status: "refused", reason: "not-found" }),
        currentDigest: async () => ({ status: "file-missing" }),
      },
      facts,
      windowHoldsProject: () => true,
      switchedOn: () => true,
      // Far more than the log's share of an answer: the service keeps what fits.
      logLines: () => Array<string>(20_000).fill(logLine),
    });
    const windows = new WindowAuthorityStore();
    windows.register({ windowId, capability, now: 0 });
    const route = createScriptedWorkflowRouteHandler({
      windowAuthorityStore: windows,
      service: () => service,
      now: () => 1,
    });
    const read = async (
      path: string,
    ): Promise<{ readonly bytes: number; readonly body: unknown }> => {
      const response = await route(
        new Request(`http://127.0.0.1/api/workflows/${path}`, {
          headers: { "x-octant-window-capability": capability },
        }),
      );
      const raw = await response?.text();
      expect(response?.status, path).toBe(200);
      return { bytes: new TextEncoder().encode(raw).byteLength, body: JSON.parse(raw ?? "") };
    };

    // A run on its last page of steps, each at the longest legal name, with a signal wait open
    // under the longest legal name: its answer holds the steps, the wait and the log together.
    const waitingId = await h.start(h.enable("waiting"), "start-waiting");
    const waiter = h.script(waitingId);
    for (let seq = 1; seq < 50; seq += 1) {
      waiter.step(`${String(seq).padStart(3, "0")}${"s".repeat(125)}`, seq, null);
    }
    waiter.wait("w".repeat(128), { signal: true, timeout: "30 days" });
    await h.settle(waitingId);

    const definition = await read(`definition?projectId=${PROJECT_ID}&name=triage`);
    const run = await read(`run?runId=${runId}`);
    const step = await read(`step?runId=${runId}&seq=1`);
    const revisionAnswer = await read(`revision?runId=${runId}`);
    const waitingAnswer = await read(`run?runId=${waitingId}`);

    // Each is the answer the route sends for the largest legal values, and each decodes as its contract.
    expect(decodeScriptedWorkflowRouteAnswer.definition(definition.body)).toMatchObject({
      status: "found",
      diff: { status: "changed" },
    });
    expect(decodeScriptedWorkflowRouteAnswer.run(run.body)).toMatchObject({ status: "found" });
    expect(decodeScriptedWorkflowRouteAnswer.step(step.body)).toMatchObject({ status: "found" });
    expect(decodeScriptedWorkflowRouteAnswer.run(waitingAnswer.body)).toMatchObject({
      status: "found",
      steps: { items: expect.any(Array) },
      waits: [{ waitId: "50:1", kind: "signal", name: "w".repeat(128) }],
    });
    expect(decodeScriptedWorkflowRouteAnswer.revision(revisionAnswer.body)).toMatchObject({
      status: "found",
      currentRevision: { revisionId: expect.any(String) },
    });
    for (const answer of [definition, run, step, revisionAnswer, waitingAnswer]) {
      expect(answer.bytes).toBeGreaterThan(32 * KIB);
      expect(answer.bytes).toBeLessThan(SCRIPTED_WORKFLOW_ROUTE_ANSWER_BYTES);
    }
  });

  it("the largest run answer with an open question and step positions stays under 2 MiB", async () => {
    const h = new ScriptedTestHarness();
    harnesses.push(h);
    const facts = {
      hostId: () => "host-1",
      readProject: () => undefined,
      readProviderInstance: () => undefined,
      offeredModelIds: () => undefined,
      readThread: () => undefined,
    };
    const service = new ScriptedWorkflowService({
      store: h.store,
      driver: h.driver,
      definitions: {
        discover: async () => ({ status: "discovered", workflows: [] }),
        review: async () => ({ status: "no-folder" }),
        validate: async () => ({ status: "refused", reason: "no-folder" }),
        check: async () => ({ status: "refused", reason: "no-folder" }),
        enable: async () => ({ status: "refused", reason: "no-folder" }),
        disable: async () => ({ status: "refused", reason: "not-found" }),
        currentDigest: async () => ({ status: "file-missing" }),
      },
      facts,
      windowHoldsProject: () => true,
      switchedOn: () => true,
      logLines: () => Array<string>(20_000).fill(logLine),
    });
    const windows = new WindowAuthorityStore();
    windows.register({ windowId, capability, now: 0 });
    const route = createScriptedWorkflowRouteHandler({
      windowAuthorityStore: windows,
      service: () => service,
      now: () => 1,
    });

    // The longest legal question, open on a run whose page of steps is full of the longest names.
    const runId = await h.start(h.enable("asking"), "start-asking");
    const script = h.script(runId);
    for (let seq = 1; seq < 50; seq += 1) {
      script.step(`${String(seq).padStart(3, "0")}${"s".repeat(125)}`, seq, null);
    }
    const asked = script.ask("q".repeat(128), {
      title: text(MAX_SCRIPTED_WORKFLOW_TITLE_BYTES),
      detail: text(8 * KIB),
      choices: Array.from({ length: 8 }, (_, index) => ({
        value: `${index}${text(MAX_SCRIPTED_WORKFLOW_CHOICE_BYTES - 1)}`,
        label: text(MAX_SCRIPTED_WORKFLOW_CHOICE_BYTES),
        description: text(KIB),
        requireReason: true,
      })),
      links: Array.from({ length: 5 }, () => ({
        label: text(MAX_SCRIPTED_WORKFLOW_CHOICE_BYTES),
        url: `https://${text(MAX_SCRIPTED_WORKFLOW_URL_BYTES - 8)}`,
      })),
      timeout: "30 days",
    });
    expect(asked.type).not.toBe("stop");
    await h.settle(runId);

    const response = await route(
      new Request(`http://127.0.0.1/api/workflows/run?runId=${runId}`, {
        headers: { "x-octant-window-capability": capability },
      }),
    );
    const raw = (await response?.text()) ?? "";

    expect(response?.status).toBe(200);
    expect(new TextEncoder().encode(raw).byteLength).toBeLessThanOrEqual(
      SCRIPTED_WORKFLOW_ROUTE_ANSWER_BYTES,
    );
    const answer = decodeScriptedWorkflowRouteAnswer.run(JSON.parse(raw));
    expect(answer).toMatchObject({
      status: "found",
      run: { waiting: { on: "question" } },
      question: { attempt: 1 },
    });
  });
});

describe("the largest workflows tool answers", () => {
  const harnesses: ScriptedTestHarness[] = [];
  afterEach(() => {
    for (const h of harnesses.splice(0)) h.close();
  });
  const THREAD_ID = "a1000000-0000-4000-8000-000000000001";

  type Check = Awaited<ReturnType<ScriptedWorkflowServiceOptions["definitions"]["check"]>>;

  /** The tool as a provider calls it: the platform plugin over the server port and a real service. */
  function toolRig(
    options: {
      readonly discovered?: ScriptedWorkflowDiscovery;
      readonly check?: Check;
      readonly logLines?: () => ReadonlyArray<string>;
    } = {},
  ) {
    const h = new ScriptedTestHarness();
    harnesses.push(h);
    const service = new ScriptedWorkflowService({
      store: h.store,
      driver: h.driver,
      definitions: {
        discover: async () => options.discovered ?? { status: "discovered", workflows: [] },
        check: async () => options.check ?? { status: "refused", reason: "file-missing" },
        currentDigest: async () => ({ status: "read", digest: DIGEST }),
        review: async () => ({ status: "no-folder" }),
        validate: async () => ({ status: "refused", reason: "no-folder" }),
        enable: async () => ({ status: "refused", reason: "no-folder" }),
        disable: async () => ({ status: "refused", reason: "not-found" }),
      },
      facts: {
        hostId: () => "host-1",
        readProject: () => undefined,
        readProviderInstance: () => undefined,
        offeredModelIds: () => undefined,
        readThread: () => undefined,
      },
      windowHoldsProject: () => true,
      switchedOn: () => true,
      ...(options.logLines === undefined ? {} : { logLines: options.logLines }),
    });
    const tools = createScriptedWorkflowTools({
      source: { service, switchedOn: () => true, platformSupported: () => true },
      turn: {
        hostRun: false,
        caller: {
          threadId: THREAD_ID,
          projectId: PROJECT_ID,
          liveLevel: () => "full-access",
          inPlan: () => false,
          fullAccess: () => true,
          strict: () => false,
          threadExists: () => true,
          allowed: () => true,
        },
      },
      context: {
        mode: "code",
        inPlan: () => false,
        fullAccess: () => true,
        strict: () => false,
        allowed: () => true,
      },
      threadId: THREAD_ID,
      recordExternalContentIngestion: () => ({
        kind: "recorded",
        taint: { externalContentIngested: true, ingestedSources: [] },
      }),
      uuid: () => crypto.randomUUID(),
    });
    /** One call; the bytes are those of the whole encoded answer the provider receives. */
    const call = async (input: Record<string, unknown>) => {
      const outcome = await tools.execute({
        name: WORKFLOWS_TOOL_NAME,
        inputJson: JSON.stringify(input),
      });
      const encoded = JSON.stringify(outcome.result);
      expect(encoded).not.toContain("answer-too-large");
      const bytes = new TextEncoder().encode(encoded).byteLength;
      expect(bytes).toBeLessThanOrEqual(MAX_WORKFLOWS_TOOL_ANSWER_BYTES);
      const result: Record<string, unknown> = JSON.parse(encoded);
      return { result, isError: outcome.isError === true, bytes };
    };
    return { h, call };
  }

  const name63 = (index: number) => `${String(index).padStart(2, "0")}${"n".repeat(61)}`;
  const array = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
    Array.isArray(value) ? value : [];

  /** Every page of a list or runs call, following `next`. */
  async function pages(
    call: ReturnType<typeof toolRig>["call"],
    operation: "list" | "runs",
    key: "workflows" | "runs",
  ) {
    const all: Array<Record<string, unknown>> = [];
    const sizes: number[] = [];
    let cursor: string | undefined;
    do {
      const page = await call({ operation, ...(cursor === undefined ? {} : { cursor }) });
      expect(page.isError).toBe(false);
      all.push(...array(page.result[key]));
      sizes.push(page.bytes);
      cursor = typeof page.result["next"] === "string" ? page.result["next"] : undefined;
    } while (cursor !== undefined);
    return { all, sizes };
  }

  /** Every page of a step or result read, concatenated. */
  async function paged(call: ReturnType<typeof toolRig>["call"], input: Record<string, unknown>) {
    let text = "";
    let offset = 0;
    let count = 0;
    let length = -1;
    for (;;) {
      const page = await call({ ...input, offset });
      expect(page.isError).toBe(false);
      expect(page.result["offset"]).toBe(offset);
      text += String(page.result["text"]);
      length = Number(page.result["length"]);
      count += 1;
      if (typeof page.result["nextOffset"] !== "number") break;
      offset = page.result["nextOffset"];
    }
    expect(text.length).toBe(length);
    return { text, count };
  }

  it("keeps a definitions page of 63-character names with every file status within 32 KiB", async () => {
    const statuses = ["present", "missing", "link", "too-large", "unreadable", "invalid-text"];
    const names = Array.from({ length: 45 }, (_, index) => name63(index));
    const workflows: Array<
      Extract<ScriptedWorkflowDiscovery, { status: "discovered" }>["workflows"][number]
    > = [];
    names.forEach((name, index) => {
      const status = statuses[index % statuses.length];
      if (status === "present") {
        workflows.push({
          name,
          status: "read",
          digest: DIGEST,
          bytes: 10,
          state: "changed-since-review",
        });
      } else if (status === "link" || status === "too-large") workflows.push({ name, status });
      else if (status === "unreadable" || status === "invalid-text") {
        workflows.push({ name, status });
      }
    });
    const discovered: ScriptedWorkflowDiscovery = { status: "discovered", workflows };
    const { h, call } = toolRig({ discovered });
    for (const name of names) h.enable(name, "full-access");

    const { all, sizes } = await pages(call, "list", "workflows");

    expect(all).toHaveLength(45);
    expect(new Set(all.map((item) => item["file"]))).toEqual(
      new Set(["present", "missing", "link", "too-large", "unreadable", "invalid-text"]),
    );
    expect(sizes.length).toBeGreaterThan(1);
  });

  it("keeps a runs page of the longest workflow names and pause reasons within 32 KiB", async () => {
    const { h, call } = toolRig();
    for (let index = 0; index < 45; index += 1) {
      const runId = await h.start(h.enable(name63(index), "full-access"), `start-${index}`);
      h.store.appendRun(h.run(runId), [
        {
          name: "paused",
          payload: {
            reason: "continuation-superseded",
            message: "The continuation was superseded.",
          },
        },
      ]);
    }

    const { all, sizes } = await pages(call, "runs", "runs");

    expect(all).toHaveLength(45);
    expect(all.every((run) => asPause(run) === "continuation-superseded")).toBe(true);
    expect(sizes.length).toBeGreaterThan(1);
  });

  it("keeps a run with an escape-heavy label, twenty long step names, an open wait and a full log within 32 KiB", async () => {
    const { h, call } = toolRig({
      logLines: () => Array.from({ length: 100 }, () => worstText(256)),
    });
    const runId = await h.start(h.enable(name63(0), "full-access"), "start-big");
    const activationId = h.host.activations.current(runId);
    if (activationId === undefined) throw new Error("the run has no activation");
    h.driver.label(runId, activationId, {
      title: worstText(MAX_SCRIPTED_WORKFLOW_TITLE_BYTES),
      subject: `https://example.test/${"\u0001".repeat(300)}`,
      tags: Array.from({ length: MAX_SCRIPTED_WORKFLOW_TAGS }, () =>
        worstText(MAX_SCRIPTED_WORKFLOW_TAG_BYTES),
      ),
    });
    const script = h.script(runId);
    for (let seq = 1; seq <= 25; seq += 1) {
      script.step(`${String(seq).padStart(3, "0")}${"s".repeat(125)}`, seq, null);
    }
    script.wait("w".repeat(128), { signal: true, timeout: "30 days" });
    await h.settle(runId);

    const first = await call({ operation: "run", runId });
    expect(first.isError).toBe(false);
    expect(array(first.result["steps"])).toHaveLength(20);
    expect(array(first.result["waits"])).toHaveLength(1);
    expect(array(first.result["log"]).length).toBeGreaterThan(0);
    expect(first.result["run"]).toMatchObject({
      label: { title: expect.any(String), subject: expect.any(String), tags: expect.any(Array) },
    });
    expect(first.result).not.toHaveProperty("run.definitionId");
    const next = first.result["next"];
    if (typeof next !== "string") throw new Error("the steps did not continue");
    const last = await call({ operation: "run", runId, cursor: next });
    expect(last.isError).toBe(false);
    expect(array(last.result["waits"])).toHaveLength(1);
  });

  it("keeps a 64 KiB step value and run result of escape-heavy and non-ASCII text within 32 KiB a page and reassembles them", async () => {
    const { h, call } = toolRig();
    const value = json(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES - 64);
    const runId = await h.start(h.enable("pages", "full-access"), "start-pages");
    const script = h.script(runId);
    script.step("big", value, null);
    script.finish(value);
    await h.settle(runId);

    const step = await paged(call, { operation: "step", runId, seq: 1 });
    const result = await paged(call, { operation: "result", runId });

    expect(step.count).toBeGreaterThan(1);
    expect(result.count).toBeGreaterThan(1);
    expect(JSON.parse(step.text)).toMatchObject({ outcome: "done", value });
    expect(JSON.parse(result.text)).toMatchObject({ outcome: "completed", value });
  });

  it("keeps a validate answer with a 2 KiB escape-heavy diagnostic within 32 KiB", async () => {
    const message = worstText(2 * KIB);
    const { call } = toolRig({ check: { status: "refused", reason: "invalid", message } });

    const answer = await call({ operation: "validate", file: "triage" });

    expect(answer.result).toMatchObject({ valid: false, reason: "invalid", message });
  });

  it("keeps every refusal name within 32 KiB", () => {
    const names = [
      "host-scope",
      "workflows-off",
      "unsupported-platform",
      "runtime-unavailable",
      "plan-mode-read-only",
      "not-enabled",
      "level-exceeds-thread",
      "revoked",
      "revision-changed",
      "needs-review",
      "wait-not-open",
      "from-workflow-step",
      "key-reused",
      "signal-id-reused",
      "thread-gone",
      "not-held",
      "not-found",
      "not-owned-by-thread",
      "run-ended",
      "bad-cursor",
      "bad-offset",
      "no-value",
      "invalid-key",
      "invalid-input",
      "invalid-value",
      "invalid-signal-id",
      "value-too-large",
      "secret-in-key",
      "secret-in-control-value",
      "confirmation-declined",
      "confirmation-unavailable",
      "file-missing",
      "file-unreadable",
      "unauthorized",
      "conflict",
      "erasing",
      "project-unavailable",
      "folder-link",
      "folder-unreadable",
      "answer-too-large",
    ];
    for (const name of names) {
      const refusal = scriptedWorkflowToolRefusal(name);
      expect(refusal.error).toBe(name);
      expect(refusal.message.length).toBeGreaterThan(0);
      expect(scriptedWorkflowJsonBytes(refusal)).toBeLessThanOrEqual(
        MAX_WORKFLOWS_TOOL_ANSWER_BYTES,
      );
    }
  });
});

function asPause(run: Record<string, unknown>): unknown {
  const pause = run["pause"];
  return typeof pause === "object" && pause !== null && "reason" in pause
    ? pause.reason
    : undefined;
}

it("loads the largest trigger origin beside a full input and script in the worker", () => {
  const load = {
    type: "load",
    mode: "execute",
    source: "x".repeat(MAX_SCRIPTED_WORKFLOW_SOURCE_BYTES),
    input: json(MAX_SCRIPTED_WORKFLOW_VALUE_BYTES),
    origin: triggerOrigin,
  };
  expect(decodeScriptedWorkflowHostMessage(load)).toEqual(load);
  expect(encodeScriptedWorkflowFrames(load).status).toBe("framed");
  expect(scriptedWorkflowJsonBytes(load)).toBeLessThan(SCRIPTED_WORKFLOW_IPC_MESSAGE_BYTES);
});
