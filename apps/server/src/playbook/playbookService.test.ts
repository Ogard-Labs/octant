import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCoordinatorScopeOrigins } from "../coordinator/coordinatorScopeOrigins";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_PROVIDER_TOOL_RESULT_BYTES } from "@octant/contracts";
import { DEFAULT_PLAYBOOK_LIMITS } from "@octant/contracts/playbook";
import type {
  PlatformPlaybookOutcome,
  PlatformPlaybooksHostPort,
} from "@octant/plugin-host/ports/platform-tools";
import {
  composeBuiltinPlatformToolSet,
  PLAYBOOKS_TOOL_DEFINITION,
  PLAYBOOKS_TOOL_NAME,
} from "@octant/plugin-host/platform-tools";
import { Journal } from "../persistence/journal";
import { erasePurgedProjectData } from "../persistence/threadPurge";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { StructuredOutputStore } from "../structuredOutput/structuredOutputService";
import { JournalPlaybookStore } from "./journalPlaybookStore";
import { eventActorForPrincipal } from "../principalEventActor";
import { PlaybookService } from "./playbookService";

const directories: Array<string> = [];
const connections: Array<SqliteConnection> = [];

const ids = {
  project: "7e000000-0000-4000-8000-000000000001",
  coordinator: "7e000000-0000-4000-8000-000000000002",
  otherCoordinator: "7e000000-0000-4000-8000-000000000003",
  helper: "7e000000-0000-4000-8000-000000000004",
  othersHelper: "7e000000-0000-4000-8000-000000000005",
} as const;

afterEach(() => {
  for (const connection of connections.splice(0)) {
    try {
      connection.close();
    } catch {
      // Already closed by a restart.
    }
  }
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function storePath(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-playbook-service-"));
  directories.push(directory);
  return join(directory, "octant.sqlite3");
}

function openJournal(path: string) {
  const connection = openSqlite(path);
  connections.push(connection);
  applyMigrations(connection, MIGRATIONS, () => "2026-12-09T09:00:00.000Z");
  const runtime = createPhase1RuntimeRegistries();
  return {
    connection,
    journal: new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => new Date().toISOString(),
    }),
  };
}

const uuid = randomUUID;

function harness(
  path = storePath(),
  clock = { now: Date.parse("2026-12-09T10:00:00.000Z") },
  redact: (text: string) => string = (text) => text.replaceAll("sk-live-SECRET", "[redacted]"),
  limits = DEFAULT_PLAYBOOK_LIMITS,
) {
  const opened = openJournal(path);
  const outputs = new StructuredOutputStore({
    clock: () => new Date(clock.now).toISOString(),
  });
  const helpers = new Map<string, string>([
    [ids.helper, ids.coordinator],
    [ids.othersHelper, ids.otherCoordinator],
  ]);
  /** Where each helper's work came from; one it does not hold came from nowhere. */
  const helperOrigins = new Map<string, { readonly deviceId?: string }>();
  const service = new PlaybookService({
    store: new JournalPlaybookStore({ journal: opened.journal, uuid }),
    limits: () => limits,
    isOwnHelper: (helperRunId, threadId) => helpers.get(helperRunId) === threadId,
    helperOutput: (helperRunId) => {
      const entry = outputs.read(helperRunId);
      if (entry?.delegation === undefined) return undefined;
      return {
        delegation: entry.delegation,
        ...(entry.submittedAt === undefined ? {} : { accepted: { output: entry.output } }),
      };
    },
    redact,
    now: () => clock.now,
    uuid,
    scopeOrigins: createCoordinatorScopeOrigins(opened),
    helperOrigin: (helperRunId) => helperOrigins.get(helperRunId),
  });
  outputs.onAccepted((targetId, output) => service.onHelperOutputAccepted(targetId, output));
  const port = (threadId: string = ids.coordinator) =>
    service.portFor({ threadId, projectId: ids.project, stillCoordinator: () => true });
  /** The coordinator's port in a turn that came from there. */
  const portFrom = (scopeOrigin: { readonly deviceId?: string } | undefined) =>
    service.portFor({
      threadId: ids.coordinator,
      projectId: ids.project,
      stillCoordinator: () => true,
      scopeOrigin: () => scopeOrigin,
    });
  return {
    service,
    outputs,
    port,
    portFrom,
    helperOrigins,
    path,
    clock,
    connection: opened.connection,
  };
}

function ok(outcome: PlatformPlaybookOutcome): Readonly<Record<string, unknown>> {
  if (outcome.status !== "ok") throw new Error(`${outcome.error}: ${outcome.message}`);
  return outcome.result;
}

const reviewSteps = [
  {
    title: "Review",
    instructions: "Review the diff.",
    kind: "work",
    resultSchema: {
      type: "object",
      required: ["verdict"],
      properties: { verdict: { enum: ["ship", "hold"] } },
    },
  },
  {
    title: "Ship?",
    instructions: "Ask whether to ship.",
    kind: "ask",
    after: [1],
    question: { choices: ["Ship", "Hold"], timeoutSeconds: 60, agentsMayAnswer: false },
  },
];

async function startRun(
  port: PlatformPlaybooksHostPort,
  steps: ReadonlyArray<unknown> = reviewSteps,
) {
  ok(await port.save({ name: "Review and ship", steps, replace: true }));
  return String(ok(await port.run({ name: "Review and ship" })).playbookRunId);
}

function stepOf(service: PlaybookService, threadId: string, step: number) {
  return service.runsOf(threadId)[0]?.stepStates[step - 1];
}

describe("PlaybookService", () => {
  it("offers playbooks only to a current coordinator, never to a helper", async () => {
    const { service } = harness();
    const coordinating = new Set<string>([ids.coordinator]);
    const isCoordinator = (threadId: string) => coordinating.has(threadId);
    const forTurn = (threadId: string, mode: "code" | "chat" = "code") =>
      service.portForTurn({ mode, threadId, projectId: ids.project, isCoordinator });

    expect(forTurn(ids.helper)).toBeUndefined();
    expect(forTurn(ids.coordinator, "chat")).toBeUndefined();
    const port = forTurn(ids.coordinator);
    expect(port).toBeDefined();

    coordinating.delete(ids.coordinator);
    expect(await port?.list()).toMatchObject({ status: "refused", error: "not-a-coordinator" });
  });

  describe("where the wake for a changed run comes from", () => {
    const device = { deviceId: ids.project };
    const steps = [reviewSteps[0], { title: "Two", instructions: "Two.", kind: "work" }];
    const changedBy = async (
      starts: { readonly deviceId?: string } | undefined,
      act?: (h: ReturnType<typeof harness>, runId: string) => Promise<unknown>,
      helper?: { readonly deviceId?: string },
    ) => {
      const h = harness();
      if (helper !== undefined) h.helperOrigins.set(ids.helper, helper);
      const runId = await startRun(h.portFrom(starts), steps);
      h.outputs.expect(ids.helper, { type: "object" });
      ok(
        await h.portFrom(starts).begin({
          playbookRunId: runId,
          step: 1,
          helperRunId: ids.helper,
        }),
      );
      await act?.(h, runId);
      h.outputs.submit(ids.helper, '{"verdict":"ship"}');
      expect(h.service.changedThreads()).toEqual([ids.coordinator]);
      return h.service.changeOrigin(ids.coordinator);
    };

    it("copies the turn that started the run", async () => {
      expect(await changedBy({}, undefined, {})).toEqual({});
      expect(await changedBy(device, undefined, device)).toEqual(device);
      expect(await changedBy(undefined, undefined, {})).toBeUndefined();
    });

    it("holds no more than a later turn that drove it, or the helper that answered it", async () => {
      const drivenBy = (origin: { readonly deviceId?: string } | undefined) =>
        changedBy(
          {},
          async (h, playbookRunId) =>
            ok(await h.portFrom(origin).begin({ playbookRunId, step: 2 })),
          {},
        );
      expect(await drivenBy(device)).toEqual(device);
      expect(await drivenBy(undefined)).toBeUndefined();
      expect(await changedBy({}, undefined, device)).toEqual(device);
      expect(await changedBy({}, undefined, undefined)).toBeUndefined();
    });

    it("holds no more than the least of the runs it tells of, also after a restart", async () => {
      const first = harness();
      await startRun(first.portFrom({}), steps);
      expect(harness(first.path).service.changeOrigin(ids.coordinator)).toEqual({});
      await startRun(first.portFrom(undefined), steps);
      expect(harness(first.path).service.changeOrigin(ids.coordinator)).toBeUndefined();
    });
  });

  it("refuses to save a step schema with a keyword it cannot check", async () => {
    const { port } = harness();
    const outcome = await port().save({
      name: "Typed",
      replace: false,
      steps: [
        {
          title: "Typed",
          instructions: "Return an email.",
          kind: "work",
          resultSchema: { type: "string", format: "email", pattern: "@" },
        },
      ],
    });
    expect(outcome).toMatchObject({
      status: "refused",
      error: "unsupported-schema-keywords",
      details: ["format", "pattern"],
    });
  });

  it("redacts secrets from saved text and step results before they are journaled", async () => {
    const { port, service } = harness();
    const runId = await startRun(port(), [
      { title: "Fetch", instructions: "Use sk-live-SECRET to fetch.", kind: "work" },
    ]);
    expect(service.playbooksOf(ids.project)[0]?.steps[0]?.instructions).toBe(
      "Use [redacted] to fetch.",
    );
    ok(
      await port().complete({ playbookRunId: runId, step: 1, json: '{"token":"sk-live-SECRET"}' }),
    );
    expect(service.runsOf(ids.coordinator)[0]?.stepStates[0]?.result).toEqual({
      token: "[redacted]",
    });
  });

  it("redacts secrets in result keys and in a step's result schema", async () => {
    const { port, service } = harness();
    const runId = await startRun(port(), [
      {
        title: "Fetch",
        instructions: "Fetch it.",
        kind: "work",
        resultSchema: { type: "object", description: "Key sk-live-SECRET" },
      },
    ]);
    expect(service.playbooksOf(ids.project)[0]?.steps[0]?.resultSchema).toEqual({
      type: "object",
      description: "Key [redacted]",
    });
    ok(await port().complete({ playbookRunId: runId, step: 1, json: '{"sk-live-SECRET":true}' }));
    expect(service.runsOf(ids.coordinator)[0]?.stepStates[0]?.result).toEqual({
      "[redacted]": true,
    });
  });

  it("refuses a playbook with no steps or a name over its length, by name", async () => {
    const { port } = harness();
    expect(await port().save({ name: "Empty", steps: [], replace: true })).toMatchObject({
      status: "refused",
      error: "no-steps",
    });
    expect(
      await port().save({ name: "n".repeat(61), steps: reviewSteps, replace: true }),
    ).toMatchObject({ status: "refused", error: "invalid-name" });
  });

  it("answers a write with host facts only, never a helper's result, failure text or a title", async () => {
    const { port, outputs } = harness();
    const runId = await startRun(port(), [
      { title: "Survey title", instructions: "Survey.", kind: "work" },
      { title: "Change title", instructions: "Change.", kind: "work" },
    ]);
    outputs.expect(ids.helper, { type: "object" });
    ok(await port().begin({ playbookRunId: runId, step: 1, helperRunId: ids.helper }));
    outputs.submit(ids.helper, '{"notes":"Text a helper wrote"}');
    const receipt = JSON.stringify(ok(await port().begin({ playbookRunId: runId, step: 2 })));
    expect(receipt).toContain('"status":"done"');
    for (const agentText of ["Text a helper wrote", "Survey title", "Change title"]) {
      expect(receipt).not.toContain(agentText);
    }
  });

  it("reads a run with the steps it started with, after its playbook is replaced and then deleted", async () => {
    const { port } = harness();
    const runId = await startRun(port());
    ok(
      await port().save({
        name: "Review and ship",
        steps: [{ title: "Other", instructions: "Something else.", kind: "work" }],
        replace: true,
      }),
    );
    ok(await port().delete({ name: "Review and ship" }));
    const run = ok(await port().read({ playbookRunId: runId })).run as {
      readonly steps: ReadonlyArray<{ readonly definition?: unknown }>;
    };
    expect(run.steps.map((step) => step.definition)).toEqual(reviewSteps);
  });

  it("keeps a run read of the largest steps inside a tool result, and reads each step whole on its own", async () => {
    const { port } = harness();
    const large = Array.from({ length: 16 }, (_, index) => ({
      title: `Step ${String(index + 1)}`,
      instructions: "i".repeat(4_000),
      kind: "work",
      resultSchema: { type: "object", description: "d".repeat(8_000) },
    }));
    const runId = await startRun(port(), large);
    const whole = ok(await port().read({ playbookRunId: runId }));
    expect(JSON.stringify(whole).length).toBeLessThanOrEqual(MAX_PROVIDER_TOOL_RESULT_BYTES);
    expect(JSON.stringify(whole)).toContain("read { playbookRunId, step }");
    const one = ok(await port().read({ playbookRunId: runId, step: 16 })).step as {
      readonly definition?: unknown;
    };
    expect(one.definition).toEqual(large[15]);
  });

  it("reads a step's definition even when its result alone nearly fills a tool result", async () => {
    const { port } = harness(undefined, undefined, undefined, {
      ...DEFAULT_PLAYBOOK_LIMITS,
      resultBytes: 100_000,
    });
    const steps = [
      {
        title: "Gather",
        instructions: "i".repeat(4_000),
        kind: "work",
        resultSchema: { type: "object", description: "d".repeat(8_000) },
      },
    ];
    const runId = await startRun(port(), steps);
    ok(
      await port().complete({
        playbookRunId: runId,
        step: 1,
        json: JSON.stringify({ notes: "n".repeat(60_000) }),
      }),
    );
    const read = ok(await port().read({ playbookRunId: runId, step: 1 }));
    expect(Buffer.byteLength(JSON.stringify(read))).toBeLessThanOrEqual(
      MAX_PROVIDER_TOOL_RESULT_BYTES,
    );
    expect((read.step as { readonly definition?: unknown }).definition).toEqual(steps[0]);

    // Two and three bytes a character: few enough characters to pass a
    // character count, more bytes than one tool result holds.
    const wide = [{ ...steps[0], instructions: "ø".repeat(4_000) }];
    const wideRunId = await startRun(port(), wide);
    ok(
      await port().complete({
        playbookRunId: wideRunId,
        step: 1,
        json: JSON.stringify({ notes: "€".repeat(20_000) }),
      }),
    );
    for (const answer of [
      ok(await port().read({ playbookRunId: wideRunId, step: 1 })),
      ok(await port().read({ playbookRunId: wideRunId })),
    ]) {
      expect(Buffer.byteLength(JSON.stringify(answer))).toBeLessThanOrEqual(
        MAX_PROVIDER_TOOL_RESULT_BYTES,
      );
    }
  });

  it("stops a run whose automation turn was not accepted, and starts a fresh one when the dispatch is tried again", async () => {
    const { service, port } = harness();
    ok(await port().save({ name: "Review and ship", steps: reviewSteps, replace: true }));
    const startedBy = { automationId: uuid(), automationRunId: uuid() };
    const first = service.startForAutomation(
      ids.coordinator,
      ids.project,
      "Review and ship",
      startedBy,
    );
    expect(first).toMatchObject({ status: "started", steps: 2 });
    // Recovered before the turn was refused: the same run is answered again.
    expect(
      service.startForAutomation(ids.coordinator, ids.project, "Review and ship", startedBy),
    ).toEqual(first);

    service.stopForAutomation(ids.coordinator, startedBy.automationRunId);
    const stopped = service
      .runsOf(ids.coordinator)
      .find(
        (run) => first.status === "started" && String(run.playbookRunId) === first.playbookRunId,
      );
    expect(stopped?.settled).toMatchObject({
      status: "stopped",
      reason: "stopped-automation-turn-not-accepted",
    });

    const again = service.startForAutomation(
      ids.coordinator,
      ids.project,
      "Review and ship",
      startedBy,
    );
    expect(again).toMatchObject({ status: "started" });
    expect(again).not.toEqual(first);
    expect(service.liveRunsOf(ids.coordinator)).toHaveLength(1);
  });

  it("refuses a result that misfits its step without quoting the step's schema", async () => {
    const { port } = harness();
    const runId = await startRun(port(), [
      {
        title: "Pick",
        instructions: "Pick a mode.",
        kind: "work",
        resultSchema: {
          type: "object",
          required: ["hiddenField"],
          properties: { hiddenField: { const: "schema-only-value" } },
        },
      },
    ]);
    const refusal = await port().complete({
      playbookRunId: runId,
      step: 1,
      json: '{"hiddenField":"other"}',
    });
    expect(refusal).toMatchObject({ status: "refused", error: "result-mismatch" });
    expect(JSON.stringify(refusal)).not.toMatch(/hiddenField|schema-only-value/);
    expect(JSON.stringify(refusal)).toContain("playbookRunId");
  });

  it("records a helper's accepted output as the step's result as soon as it is accepted, and a restarted host still has it", async () => {
    const first = harness();
    const runId = await startRun(first.port());
    first.outputs.expect(ids.helper, { type: "object" });
    ok(await first.port().begin({ playbookRunId: runId, step: 1, helperRunId: ids.helper }));

    expect(first.outputs.submit(ids.helper, '{"verdict":"ship"}').status).toBe("accepted");
    expect(stepOf(first.service, ids.coordinator, 1)).toMatchObject({
      status: "done",
      resultSource: "helper",
      helperRunId: ids.helper,
      result: { verdict: "ship" },
    });
    first.connection.close();

    const restarted = harness(first.path);
    expect(stepOf(restarted.service, ids.coordinator, 1)).toMatchObject({
      status: "done",
      result: { verdict: "ship" },
    });
    // The restart queues the coordinator with a live run for one wake.
    expect(restarted.service.changedThreads()).toEqual([ids.coordinator]);
  });

  it("records a helper output that does not fit the step as a failure with its field errors", async () => {
    const { port, outputs, service } = harness();
    const runId = await startRun(port());
    outputs.expect(ids.helper, { type: "object" });
    ok(await port().begin({ playbookRunId: runId, step: 1, helperRunId: ids.helper }));
    outputs.submit(ids.helper, '{"verdict":"maybe"}');
    expect(stepOf(service, ids.coordinator, 1)).toMatchObject({
      status: "failed",
      failure: { reason: "result-mismatch" },
    });
  });

  it("keeps an output the helper gave before begin bound it", async () => {
    const { port, outputs, service } = harness();
    const runId = await startRun(port());
    outputs.expect(ids.helper, { type: "object" });
    outputs.submit(ids.helper, '{"verdict":"hold"}');
    ok(await port().begin({ playbookRunId: runId, step: 1, helperRunId: ids.helper }));
    expect(stepOf(service, ids.coordinator, 1)).toMatchObject({
      status: "done",
      result: { verdict: "hold" },
    });
  });

  it("binds a helper to one step at a time and never reuses an output an earlier step recorded", async () => {
    const steps = [
      { title: "One", instructions: "One.", kind: "work" },
      { title: "Two", instructions: "Two.", kind: "work" },
      { title: "Three", instructions: "Three.", kind: "work" },
    ];
    const { port, outputs, service, clock } = harness();
    const runId = await startRun(port(), steps);
    outputs.expect(ids.helper, { type: "object" });
    ok(await port().begin({ playbookRunId: runId, step: 1, helperRunId: ids.helper }));
    expect(
      await port().begin({ playbookRunId: runId, step: 2, helperRunId: ids.helper }),
    ).toMatchObject({ status: "refused", error: "helper-busy" });

    outputs.submit(ids.helper, '{"n":1}');
    clock.now += 1_000;
    ok(await port().begin({ playbookRunId: runId, step: 2, helperRunId: ids.helper }));
    expect(stepOf(service, ids.coordinator, 2)?.status).toBe("running");

    // A follow-up clears the old output; the helper's next answer is step 2's.
    outputs.resetForGeneration(ids.helper, 2);
    outputs.submit(ids.helper, '{"n":2}');
    expect(stepOf(service, ids.coordinator, 2)).toMatchObject({ status: "done", result: { n: 2 } });
    expect(stepOf(service, ids.coordinator, 3)?.status).toBe("pending");
  });

  it("refuses to bind another thread's helper to a step", async () => {
    const { port, outputs, service } = harness();
    const runId = await startRun(port());
    expect(
      await port().begin({ playbookRunId: runId, step: 1, helperRunId: ids.othersHelper }),
    ).toMatchObject({ status: "refused", error: "not-own-helper" });
    outputs.expect(ids.othersHelper, { type: "object" });
    outputs.submit(ids.othersHelper, '{"verdict":"ship"}');
    expect(stepOf(service, ids.coordinator, 1)?.status).toBe("pending");
  });

  it("starting a run records only the playbook and its run, and the tool takes no level", async () => {
    const { port, service, connection } = harness();
    const runId = await startRun(port());
    expect(service.runsOf(ids.coordinator)[0]?.stepStates.map((state) => state.status)).toEqual([
      "pending",
      "pending",
    ]);
    // Nothing else reaches the journal: no thread, turn or agent run starts.
    const recorded = connection
      .prepare("SELECT stream AS type, event_name AS name FROM event_journal")
      .all() as ReadonlyArray<{ type: string; name: string }>;
    expect(recorded.map((event) => event.name)).toEqual([
      "playbook.saved@1",
      "playbook.run-started@1",
    ]);
    expect(recorded.find((event) => event.name === "playbook.run-started@1")?.type).toBe(
      "playbook-run",
    );
    expect(runId).not.toBe("");
    const properties = Object.keys(
      (PLAYBOOKS_TOOL_DEFINITION.inputSchema as { properties: Record<string, unknown> }).properties,
    );
    for (const forbidden of [
      "level",
      "executionPolicy",
      "model",
      "modelId",
      "providerInstanceId",
    ]) {
      expect(properties).not.toContain(forbidden);
    }
  });

  it("takes a helper's output for a new step only from a delegation no earlier step was bound to", async () => {
    const steps = [
      { title: "One", instructions: "One.", kind: "work" },
      { title: "Two", instructions: "Two.", kind: "work" },
    ];
    // An output the helper gave an unrelated delegation is not the step's once
    // the coordinator delegates the step to it with a follow-up.
    const first = harness();
    first.outputs.expect(ids.helper, { type: "object" });
    first.outputs.submit(ids.helper, '{"survey":"unrelated"}');
    const surveyRun = await startRun(first.port(), steps);
    first.outputs.resetForGeneration(ids.helper, 2);
    ok(await first.port().begin({ playbookRunId: surveyRun, step: 1, helperRunId: ids.helper }));
    expect(stepOf(first.service, ids.coordinator, 1)?.status).toBe("running");
    first.outputs.submit(ids.helper, '{"n":1}');
    expect(stepOf(first.service, ids.coordinator, 1)).toMatchObject({
      status: "done",
      result: { n: 1 },
    });

    // A step the coordinator failed while its helper still worked keeps the
    // late output away from the next step bound to the same delegation.
    const second = harness();
    const runId = await startRun(second.port(), steps);
    second.outputs.expect(ids.helper, { type: "object" });
    ok(await second.port().begin({ playbookRunId: runId, step: 1, helperRunId: ids.helper }));
    ok(await second.port().fail({ playbookRunId: runId, step: 1, reason: "Gave up." }));
    second.outputs.submit(ids.helper, '{"late":true}');
    expect(stepOf(second.service, ids.coordinator, 1)).toMatchObject({
      status: "failed",
      failure: { reason: "reported" },
    });
    ok(await second.port().begin({ playbookRunId: runId, step: 2, helperRunId: ids.helper }));
    expect(stepOf(second.service, ids.coordinator, 2)?.status).toBe("running");
  });

  it("lets a failed step finish: a helper's corrected output settles a misfit, and the coordinator may complete it", async () => {
    const { port, outputs, service } = harness();
    const runId = await startRun(port());
    outputs.expect(ids.helper, { type: "object" });
    ok(await port().begin({ playbookRunId: runId, step: 1, helperRunId: ids.helper }));
    outputs.submit(ids.helper, '{"verdict":"maybe"}');
    expect(stepOf(service, ids.coordinator, 1)?.status).toBe("failed");
    outputs.resetForGeneration(ids.helper, 2);
    outputs.submit(ids.helper, '{"verdict":"ship"}');
    expect(stepOf(service, ids.coordinator, 1)).toMatchObject({
      status: "done",
      result: { verdict: "ship" },
    });

    const other = await startRun(port());
    ok(await port().begin({ playbookRunId: other, step: 1 }));
    ok(await port().fail({ playbookRunId: other, step: 1, reason: "Tests failed." }));
    ok(await port().complete({ playbookRunId: other, step: 1, json: '{"verdict":"hold"}' }));
    const run = service.runsOf(ids.coordinator).find((entry) => entry.playbookRunId === other);
    expect(run?.stepStates[0]).toMatchObject({ status: "done", result: { verdict: "hold" } });
  });

  it("frees a helper whose output misfit a step to be bound again, and a second misfit replaces the first one's errors", async () => {
    // One retry, so the failed step may be begun again.
    const steps = [
      { ...reviewSteps[0], retries: 1 },
      { title: "Two", instructions: "Two.", kind: "work" },
    ];
    const { port, outputs, service, clock } = harness();
    const runId = await startRun(port(), steps);
    outputs.expect(ids.helper, { type: "object" });
    ok(await port().begin({ playbookRunId: runId, step: 1, helperRunId: ids.helper }));
    outputs.submit(ids.helper, '{"verdict":"maybe"}');
    const firstErrors = stepOf(service, ids.coordinator, 1)?.failure?.errors;

    clock.now += 1_000;
    outputs.resetForGeneration(ids.helper, 2);
    outputs.submit(ids.helper, '{"risk":"low"}');
    expect(stepOf(service, ids.coordinator, 1)?.status).toBe("failed");
    expect(stepOf(service, ids.coordinator, 1)?.failure?.errors).not.toEqual(firstErrors);

    // Beginning the failed step again with the same helper is not refused as busy.
    clock.now += 1_000;
    outputs.resetForGeneration(ids.helper, 3);
    ok(await port().begin({ playbookRunId: runId, step: 1, helperRunId: ids.helper }));
    outputs.submit(ids.helper, '{"verdict":"ship"}');
    expect(stepOf(service, ids.coordinator, 1)).toMatchObject({ status: "done" });
  });

  it("gives a helper bound to a new step after a misfit its next output for that step", async () => {
    const steps = [reviewSteps[0], { title: "Two", instructions: "Two.", kind: "work" }];
    const { port, outputs, service, clock } = harness();
    const first = await startRun(port(), steps);
    const second = String(ok(await port().run({ name: "Review and ship" })).playbookRunId);
    outputs.expect(ids.helper, { type: "object" });
    ok(await port().begin({ playbookRunId: first, step: 1, helperRunId: ids.helper }));
    outputs.submit(ids.helper, '{"verdict":"maybe"}');

    clock.now += 1_000;
    outputs.resetForGeneration(ids.helper, 2);
    ok(await port().begin({ playbookRunId: second, step: 1, helperRunId: ids.helper }));
    outputs.submit(ids.helper, '{"verdict":"ship"}');
    const byId = (id: string) =>
      service.runsOf(ids.coordinator).find((run) => run.playbookRunId === id);
    expect(byId(second)?.stepStates[0]).toMatchObject({ status: "done" });
    expect(byId(first)?.stepStates[0]?.status).toBe("failed");

    // Done with the second run's step, the helper's next output is no longer
    // the first run's misfit step's either.
    clock.now += 1_000;
    outputs.resetForGeneration(ids.helper, 3);
    outputs.submit(ids.helper, '{"verdict":"hold"}');
    expect(byId(first)?.stepStates[0]?.status).toBe("failed");
  });

  it("lists a settled run as one line and a live run with its steps", async () => {
    const { port } = harness();
    const settled = await startRun(port());
    ok(await port().stop({ playbookRunId: settled }));
    const live = String(ok(await port().run({ name: "Review and ship" })).playbookRunId);
    const runs = ok(await port().list()).runs as ReadonlyArray<Record<string, unknown>>;
    const byId = (id: string) => runs.find((run) => run.playbookRunId === id);
    expect(Object.keys(byId(settled) ?? {}).toSorted()).toEqual([
      "live",
      "name",
      "playbookRunId",
      "reason",
      "settledAt",
      "status",
    ]);
    expect(byId(live)).toMatchObject({ live: true, steps: expect.any(Array) });
    // Read by id still returns a settled run's steps.
    expect(ok(await port().read({ playbookRunId: settled })).run).toMatchObject({
      steps: expect.any(Array),
    });
  });

  it("a Project erase removes its playbooks, and a restarted host does not bring them back", async () => {
    const { port, service, connection, path } = harness();
    await startRun(port());
    erasePurgedProjectData({ connection, projectId: ids.project, canvasIds: [] });
    service.forgetProject(ids.project);
    expect(service.playbooksOf(ids.project)).toEqual([]);
    expect(harness(path).service.playbooksOf(ids.project)).toEqual([]);
  });

  it("refuses a name that redaction makes longer than its limit", async () => {
    const { port } = harness(undefined, undefined, (text) =>
      text.replaceAll("sk-live-SECRET", "[a secret was removed here]"),
    );
    const name = `${"n".repeat(50)}sk-live-SECRET`;
    expect(await port().save({ name, steps: reviewSteps, replace: false })).toMatchObject({
      status: "refused",
      error: "invalid-name",
    });
  });

  it("each run operation acts only on the run it names", async () => {
    const { port, service } = harness();
    const first = await startRun(port());
    const second = String(ok(await port().run({ name: "Review and ship" })).playbookRunId);
    ok(await port().begin({ playbookRunId: second, step: 1 }));
    const byId = (id: string) =>
      service.runsOf(ids.coordinator).find((run) => run.playbookRunId === id);
    expect(byId(first)?.stepStates[0]?.status).toBe("pending");
    expect(byId(second)?.stepStates[0]?.status).toBe("running");

    ok(await port().stop({ playbookRunId: first }));
    expect(byId(first)?.settled?.reason).toBe("stopped-by-agent");
    expect(byId(second)?.settled).toBeUndefined();
    // Another coordinator cannot act on this thread's run.
    expect(await port(ids.otherCoordinator).stop({ playbookRunId: second })).toMatchObject({
      status: "refused",
      error: "unknown-run",
    });
  });

  it("an ask step waits at Full access for a choice and a reason, and records them as the step's result", async () => {
    const { port, service } = harness();
    const runId = await startRun(port());
    ok(await port().complete({ playbookRunId: runId, step: 1, json: '{"verdict":"ship"}' }));
    const answerAtFullAccess = composeBuiltinPlatformToolSet({
      port: {
        turn: {
          mode: "code",
          inPlan: () => false,
          fullAccess: () => true,
          strict: () => false,
          allowed: () => true,
        },
        playbooks: port(),
      },
    });
    const asked = await answerAtFullAccess.execute({
      name: PLAYBOOKS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "ask", playbookRunId: runId, step: 2 }),
    });
    expect(asked.isError).toBe(false);
    expect(stepOf(service, ids.coordinator, 2)).toMatchObject({
      status: "waiting-for-person",
      deadline: "2026-12-09T10:01:00.000Z",
    });

    ok(
      service.actAsPerson(
        ids.coordinator,
        runId,
        {
          kind: "answer",
          step: 2,
          choice: "Ship",
          reason: "Checks are green.",
        },
        eventActorForPrincipal(undefined),
      ),
    );
    expect(stepOf(service, ids.coordinator, 2)).toMatchObject({
      status: "done",
      result: { choice: "Ship", reason: "Checks are green." },
      resultSource: "person",
    });
    expect(service.runsOf(ids.coordinator)[0]?.settled?.reason).toBe("all-steps-done");
  });

  it("an agent answers an ask step only at Full access and only when the step's author allowed agents", async () => {
    const { port, service } = harness();
    const tool = (fullAccess: boolean) =>
      composeBuiltinPlatformToolSet({
        port: {
          turn: {
            mode: "code",
            inPlan: () => false,
            fullAccess: () => fullAccess,
            strict: () => false,
            allowed: () => true,
          },
          playbooks: port(),
        },
      });
    const answer = (fullAccess: boolean, runId: string) =>
      tool(fullAccess).execute({
        name: PLAYBOOKS_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "answer",
          playbookRunId: runId,
          step: 1,
          choice: "Yes",
        }),
      });
    const askStep = (agentsMayAnswer: boolean) => [
      {
        title: "Go?",
        instructions: "Ask to go.",
        kind: "ask",
        question: { choices: ["Yes", "No"], agentsMayAnswer },
      },
    ];

    const personOnly = await startRun(port(), askStep(false));
    ok(await port().ask({ playbookRunId: personOnly, step: 1 }));
    expect((await answer(false, personOnly)).result).toMatchObject({ error: "person-only-step" });
    expect((await answer(true, personOnly)).result).toMatchObject({ error: "person-only-step" });

    const allowed = await startRun(port(), askStep(true));
    ok(await port().ask({ playbookRunId: allowed, step: 1 }));
    expect((await answer(false, allowed)).result).toMatchObject({ error: "person-only-step" });
    expect((await answer(true, allowed)).isError).toBe(false);
    const run = service.runsOf(ids.coordinator).find((entry) => entry.playbookRunId === allowed);
    expect(run?.stepStates[0]).toMatchObject({ status: "done", resultSource: "agent" });
  });

  it("an ask step past its deadline, or withdrawn, is recorded unanswered, and a restart keeps the deadline", async () => {
    const first = harness();
    const runId = await startRun(first.port());
    ok(await first.port().complete({ playbookRunId: runId, step: 1, json: '{"verdict":"ship"}' }));
    ok(await first.port().ask({ playbookRunId: runId, step: 2 }));
    first.service.checkDeadlines();
    expect(stepOf(first.service, ids.coordinator, 2)?.status).toBe("waiting-for-person");
    first.connection.close();

    // The host was down past the deadline; the start-up check records it.
    const restarted = harness(first.path, { now: Date.parse("2026-12-09T10:05:00.000Z") });
    expect(stepOf(restarted.service, ids.coordinator, 2)?.deadline).toBe(
      "2026-12-09T10:01:00.000Z",
    );
    restarted.service.start();
    restarted.service.stop();
    expect(stepOf(restarted.service, ids.coordinator, 2)).toMatchObject({
      status: "unanswered",
      unanswered: "timed-out",
    });

    const other = harness();
    const second = await startRun(other.port());
    ok(await other.port().complete({ playbookRunId: second, step: 1, json: '{"verdict":"hold"}' }));
    ok(await other.port().ask({ playbookRunId: second, step: 2 }));
    ok(
      other.service.actAsPerson(
        ids.coordinator,
        second,
        { kind: "withdraw", step: 2 },
        eventActorForPrincipal(undefined),
      ),
    );
    expect(stepOf(other.service, ids.coordinator, 2)).toMatchObject({
      status: "unanswered",
      unanswered: "withdrawn",
    });
  });

  it("a step past its timeout is recorded as timed out, also across a restart, and a later output from its helper is not recorded", async () => {
    const first = harness();
    const runId = await startRun(first.port(), [
      { title: "Build", instructions: "Build it.", kind: "work", timeoutSeconds: 60, retries: 1 },
      { title: "Test", instructions: "Test it.", kind: "work", after: [1] },
    ]);
    first.outputs.expect(ids.helper, { type: "object" });
    ok(await first.port().begin({ playbookRunId: runId, step: 1, helperRunId: ids.helper }));
    expect(stepOf(first.service, ids.coordinator, 1)?.deadline).toBe("2026-12-09T10:01:00.000Z");
    first.service.changedThreads();
    first.connection.close();

    // The host was down past the deadline; the start-up check records it.
    const restarted = harness(first.path, { now: Date.parse("2026-12-09T10:05:00.000Z") });
    restarted.service.start();
    restarted.service.stop();
    expect(stepOf(restarted.service, ids.coordinator, 1)).toMatchObject({
      status: "failed",
      failure: { reason: "timed-out" },
    });
    expect(restarted.service.changedThreads()).toEqual([ids.coordinator]);

    restarted.outputs.expect(ids.helper, { type: "object" });
    expect(restarted.outputs.submit(ids.helper, '{"late":true}').status).toBe("accepted");
    expect(stepOf(restarted.service, ids.coordinator, 1)).toMatchObject({ status: "failed" });

    // One retry is left: the coordinator may begin the step again.
    ok(await restarted.port().begin({ playbookRunId: runId, step: 1 }));
    expect(stepOf(restarted.service, ids.coordinator, 1)).toMatchObject({
      status: "running",
      attempt: 2,
    });
  });
});
