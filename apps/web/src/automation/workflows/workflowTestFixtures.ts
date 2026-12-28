import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  type WorkflowQuestionPendingRequest,
  WorkflowQuestionPendingRequest as WorkflowQuestionSchema,
} from "@octant/contracts/pending-requests";
import type { ScriptedWorkflowPauseReason } from "@octant/contracts/scripted-workflows";
import type {
  ScriptedWorkflowRouteButton,
  ScriptedWorkflowRouteDefinitionsAnswer,
  ScriptedWorkflowRouteRevisionAnswer,
  ScriptedWorkflowRouteRunSummary,
} from "@octant/contracts/scripted-workflow-routes";
import { scriptedWorkflowPauseButtons } from "@octant/domain/scripted-workflow-policy";
import { Schema } from "effect";
import type { WorkflowFoundDefinition, WorkflowFoundRun } from "./workflowLoads";

/**
 * Deterministic answers for the Workflows page's tests and visual scenes. Test
 * support only: shipped code never imports this file or the domain through it.
 * A paused fixture takes its buttons from the domain's own pause rule, so a
 * fixture cannot admit what the host would not.
 */

export const WORKFLOW_FIXTURE_NOW = "2026-12-14T12:00:00.000Z";

const IDS = {
  run: "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6e",
  project: "1c7a4b63-6e1f-4d9f-8e6f-2a3b4c5d6e7f",
  definition: "2d8b5c74-7f20-4ea0-9f70-3b4c5d6e7f80",
  revision: "3e9c6d85-8031-4fb1-a081-4c5d6e7f8091",
} as const;
const digest = (digit: string): `sha256:${string}` => `sha256:${digit.repeat(64)}`;
const STARTED_AT = "2026-12-14T10:00:00.000Z";
const THREAD_ID = "thread-fixture-1";

const SNAPSHOT = {
  level: "ask-first",
  defaultModel: { providerInstanceId: "provider-1", model: "model-1" },
  models: {},
  facts: { network: "off" },
} as const;

export function workflowRunSummaryFixture(
  overrides: Partial<ScriptedWorkflowRouteRunSummary> = {},
): ScriptedWorkflowRouteRunSummary {
  return {
    runId: IDS.run,
    workflow: "triage",
    definitionId: IDS.definition,
    revisionId: IDS.revision,
    status: "running",
    overlay: "none",
    level: "ask-first",
    origin: "person",
    projectId: IDS.project,
    startedAt: STARTED_AT,
    steps: 3,
    agentTurns: 1,
    admits: ["cancel"],
    label: null,
    ...overrides,
  };
}

function foundRun(
  run: ScriptedWorkflowRouteRunSummary,
  extra: Partial<Omit<WorkflowFoundRun, "status" | "run">> = {},
): WorkflowFoundRun {
  return {
    status: "found",
    run,
    steps: {
      items: [
        {
          seq: 1,
          kind: "step",
          form: "read",
          name: "read the files",
          attempts: 1,
          outcome: "done",
          requestedAt: STARTED_AT,
          settledAt: "2026-12-14T10:01:00.000Z",
        },
      ],
    },
    waits: [],
    log: [],
    ...extra,
  };
}

/** Each pause's own sentence, as the host's run driver writes it. */
const PAUSE_MESSAGES: Readonly<Record<ScriptedWorkflowPauseReason, string>> = {
  "step-failed": 'Step "draft the reply" failed.',
  "unknown-outcome": "The step's launch may have run; its outcome is unknown.",
  "cut-off": "A host restart cut off the step's turn; it may have done part of its work.",
  "usage-limited": "The step's turn stopped at a usage limit.",
  diverged: "The script finished before replaying every journaled step.",
  "authority-changed": "A fact the workflow was approved with no longer holds.",
  "thread-changed": "The step's thread changed since the workflow was approved.",
  "plan-mode": "The step's thread has Plan access.",
  "spend-ceiling": "The step's turn was refused.",
  limit: "The run reached its agent-turn limit.",
  "harness-paused": "The step's turn was refused.",
  "turn-refused": "The step's turn was refused.",
  "checkout-pending":
    "A checkout the step's thread creation made could not be removed. Continue tries again.",
  "continuation-superseded": "Another turn ran on the thread after the stopped one.",
  "worker-failed": "The worker exited.",
};

/**
 * A run paused for one reason, admitting what the host's rule admits for it.
 * `validReset` is a usage-limited pause with a reset the host can schedule;
 * `limitAtMaximum` is a limit pause whose setting cannot be raised further.
 */
export function workflowPausedRunFixture(
  reason: ScriptedWorkflowPauseReason,
  context: { readonly validReset?: boolean; readonly limitAtMaximum?: boolean } = {},
): WorkflowFoundRun {
  const buttons = scriptedWorkflowPauseButtons(reason, context);
  const admits: ReadonlyArray<ScriptedWorkflowRouteButton> = buttons.includes("cancel")
    ? buttons
    : [...buttons, "cancel"];
  const usageLimited = reason === "usage-limited";
  return foundRun(
    workflowRunSummaryFixture({
      status: "paused",
      admits,
      pause: {
        reason,
        version: 4,
        seq: 2,
        message: PAUSE_MESSAGES[reason],
        occurredAt: "2026-12-14T10:30:00.000Z",
        ...(usageLimited && context.validReset === true
          ? { resetAt: "2026-12-14T15:00:00.000Z" }
          : {}),
        ...(reason === "limit" ? { limit: "agent-turns" as const } : {}),
      },
    }),
  );
}

export function workflowRunFixture(
  state:
    | "running"
    | "waiting-turn"
    | "needs-you"
    | "suspended"
    | "revoked"
    | "signal-open"
    | "signal-expired"
    | "ended",
): WorkflowFoundRun {
  switch (state) {
    case "running":
      return foundRun(workflowRunSummaryFixture());
    case "waiting-turn":
      return foundRun(
        workflowRunSummaryFixture({
          waiting: { on: "turn", since: "2026-12-14T11:00:00.000Z", threadId: THREAD_ID },
        }),
        {
          steps: {
            items: [
              {
                seq: 2,
                kind: "agent",
                form: "turn",
                name: "draft the reply",
                attempts: 1,
                requestedAt: "2026-12-14T11:00:00.000Z",
                agent: {
                  position: "running",
                  since: "2026-12-14T11:00:00.000Z",
                  thread: { mode: THREAD_ROUTE.folder, threadId: THREAD_ID },
                },
              },
            ],
          },
        },
      );
    case "needs-you":
      return foundRun(
        workflowRunSummaryFixture({
          waiting: { on: "question", since: "2026-12-14T11:30:00.000Z" },
        }),
        {
          question: {
            requestId: "ask-1",
            attempt: 1,
            step: "approve",
            title: "Send the reply?",
            detail: "The draft is ready.",
            choices: [
              { value: "send", label: "Send" },
              { value: "hold", label: "Hold", requireReason: true },
            ],
          },
        },
      );
    case "suspended": {
      const paused = workflowPausedRunFixture("cut-off").run;
      return foundRun({ ...paused, overlay: "suspended" });
    }
    case "revoked":
      return foundRun(
        workflowRunSummaryFixture({ overlay: "revoked", admits: ["reauthorize", "cancel"] }),
      );
    case "signal-open":
      return foundRun(
        workflowRunSummaryFixture({
          waiting: {
            on: "signal",
            since: "2026-12-14T11:00:00.000Z",
            until: "2026-12-14T18:00:00.000Z",
          },
        }),
        {
          waits: [
            {
              waitId: "4:1",
              seq: 4,
              attempt: 1,
              name: "wait for the review",
              kind: "signal",
              deadline: "2026-12-14T18:00:00.000Z",
            },
          ],
        },
      );
    case "signal-expired":
      return foundRun(
        workflowRunSummaryFixture({
          waiting: {
            on: "signal",
            since: "2026-12-14T09:00:00.000Z",
            until: "2026-12-14T11:00:00.000Z",
          },
        }),
        {
          waits: [
            {
              waitId: "4:1",
              seq: 4,
              attempt: 1,
              name: "wait for the review",
              kind: "signal",
              deadline: "2026-12-14T11:00:00.000Z",
            },
          ],
        },
      );
    case "ended":
      return foundRun(
        workflowRunSummaryFixture({ status: "ended", outcome: "completed", admits: [] }),
      );
  }
}

export function workflowDefinitionsPageFixture(): ScriptedWorkflowRouteDefinitionsAnswer {
  const present = { status: "present", digest: digest("a"), bytes: 1_204 } as const;
  return {
    status: "page",
    items: [
      {
        name: "triage",
        file: present,
        state: "enabled",
        enabled: {
          definitionId: IDS.definition,
          revisionId: IDS.revision,
          level: "ask-first",
          epoch: 1,
          active: true,
        },
      },
      { name: "release-notes", file: present, state: "needs-review" },
      { name: "nightly", file: present, state: "changed-since-review" },
      { name: "broken", file: { status: "unreadable" } },
    ],
  };
}

export function workflowDefinitionFixture(
  state: "needs-review" | "changed-since-review" | "not-described" | "enabled",
): WorkflowFoundDefinition {
  const enabledRevision = {
    definitionId: IDS.definition,
    revisionId: IDS.revision,
    sourceDigest: digest("a"),
    declarationDigest: digest("b"),
    epoch: 1,
    active: true,
    source: 'export default workflow("triage", async () => {});\n',
    declaration: { name: "triage" },
    snapshot: SNAPSHOT,
  } as const;
  return {
    status: "found",
    name: "triage",
    file: { digest: digest("a"), bytes: 1_204 },
    source: 'export default workflow("triage", async () => {});\n',
    redactionChanged: false,
    callSites: [],
    state,
    refusesUnattended: [],
    declaration:
      state === "not-described"
        ? { status: "not-described", reason: "workflows-off" }
        : { status: "described", declaration: { name: "triage" }, digest: digest("b") },
    facts:
      state === "not-described"
        ? { status: "choices-needed" }
        : { status: "read", facts: { network: "off" }, factsDigest: digest("c") },
    ...(state === "enabled" || state === "changed-since-review"
      ? { enabled: enabledRevision }
      : {}),
    diff:
      state === "changed-since-review"
        ? {
            status: "changed",
            firstLine: 1,
            removed: ['export default workflow("triage", async () => {});'],
            added: ['export default workflow("triage", async (ctx) => {});'],
          }
        : { status: state === "enabled" ? "same" : "not-enabled" },
  };
}

export function workflowRevisionFixture(): ScriptedWorkflowRouteRevisionAnswer {
  return {
    status: "found",
    revisionId: IDS.revision,
    name: "triage",
    source: 'export default workflow("triage", async () => {});\n',
    declaration: { name: "triage" },
    approved: { snapshot: SNAPSHOT },
    current: { status: "read", facts: { network: "on" }, factsDigest: digest("d") },
    definitionActive: true,
  };
}

const decodeQuestion = Schema.decodeUnknownSync(WorkflowQuestionSchema);

export function workflowQuestionFixture(
  overrides: Partial<WorkflowQuestionPendingRequest> = {},
): WorkflowQuestionPendingRequest {
  return {
    ...decodeQuestion({
      kind: "workflow-question",
      requestId: "ask-1",
      runId: IDS.run,
      attempt: 1,
      workflow: "triage",
      projectId: IDS.project,
      mode: THREAD_ROUTE.folder,
      step: "approve",
      title: "Send the reply?",
      detail: "The draft is ready.",
      choices: [
        { value: "send", label: "Send" },
        { value: "hold", label: "Hold", requireReason: true },
      ],
      requestedAt: "2026-12-14T11:30:00.000Z",
    }),
    ...overrides,
  };
}
