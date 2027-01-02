import { Effect, Queue, Stream } from "effect";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  decodeAggregateVersion,
  decodeContextCompactionId,
  decodeContextEntry,
  decodeContextSubjectRef,
  decodeModelContextLimits,
  decodeProviderInstance,
  decodeProviderInstanceId,
  decodeProviderModel,
  decodeProviderModelId,
  decodeProviderServiceLimits,
  decodeProviderSessionId,
  decodeWindowId,
  type ContextCompactionRefusalReason,
  type CommittedAppend,
  type ContextSubjectRef,
  type WindowId,
  type ProjectProviderPolicy,
  type ProviderInstance,
  type ProviderModel,
} from "@octant/contracts";
import type {
  ProviderAcquireInput,
  ProviderDriver,
  ProviderSessionCompaction,
  ProviderSessionResume,
} from "@octant/provider-sdk/driver";
import { PROJECT_MODEL_REFUSAL, type ThreadModelRefusal } from "../threadModelRule";
import { isProviderAllowedByProjectPolicy } from "@octant/domain";
import { deriveCatalogEpoch } from "./capabilityCatalog";
import { ContextHarnessService, type SessionConversationMessage } from "./contextHarnessService";
import { SUMMARY_PROMPT_FRAMING } from "./contextSummaryGenerator";
import { automaticCompactionId } from "./automaticCompaction";
import { makeProviderCapacityScheduler } from "./contextRuntime";
import {
  SessionCompactionService,
  type SessionCompactionOptions,
  type SessionCompactionStart,
  type SessionCompactionThread,
  type SessionCompactionTurnRefusal,
} from "./sessionCompaction";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { verifyDatabase } from "../persistence/recovery";
import { openSqlite } from "../persistence/sqlitePort";
import { erasePurgedThread } from "../persistence/threadPurge";
import { SpendCeilingService } from "../spendCeilingService";
import { threadsFinishedBy } from "../threadArchiveWatch";

const now = "2026-07-18T21:00:00.000Z";
const providerInstanceId = decodeProviderInstanceId("82000000-0000-4000-8000-000000000001");
const modelId = decodeProviderModelId("model-a");
const threadId = "82000000-0000-4000-8000-000000000002";
const subject = decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: threadId });
const compactionId = decodeContextCompactionId("82000000-0000-4000-8000-000000000003");
const workSubject = decodeContextSubjectRef({
  aggregateType: "thread.folder",
  aggregateId: threadId,
});
const activeScope = {
  mode: { referenceId: "mode:chat", revision: 1 },
  project: { referenceId: "project:none", revision: 1 },
  host: { referenceId: "host:local", revision: 1 },
  model: { referenceId: "model:model-a", revision: 1 },
} as const;

/**
 * Two finished exchanges the stored plan carried, and the latest prompt, which
 * the plan sent as its current request and so has no conversation entry.
 */
const conversation: ReadonlyArray<SessionConversationMessage> = [
  message("m1", "user", "turn-1", "How do I rotate the signing key?"),
  message("m2", "assistant", "turn-1", "Generate a new key, publish it, then retire the old."),
  message("m3", "user", "turn-2", "And the cache?"),
  message("m4", "assistant", "turn-2", "Invalidate it after the new key is published."),
  message("m5", "user", "turn-3", "Summarize the plan."),
];

const directories: Array<string> = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("compacting a session on request", () => {
  it("leaves headroom in the summary request, so a nearly full window stays sendable", async () => {
    const world = createWorld();
    planSession(world);
    const budget = world.harness.inspect(subject).next.plan.safeInputBudget;
    const { fixedTokens, perItemTokens } = SUMMARY_PROMPT_FRAMING;
    // Each earlier message sized so all four would fill the whole budget, but
    // only two fit the share a summary request may take.
    const size = Math.floor((budget - fixedTokens) / 3) - perItemTokens;
    expect(fixedTokens + 3 * (size + perItemTokens)).toBeGreaterThan(budget * 0.85);
    expect(fixedTokens + 2 * (size + perItemTokens)).toBeLessThanOrEqual(budget * 0.85);
    world.harness.planTurn({
      subject,
      displayLabel: "Signing keys",
      requestShape: "chat-turn",
      modelLimitObservations: [modelLimits()],
      serviceLimits: serviceLimits(),
      entries: [
        currentRequest(10),
        conversationEntry("m1", size),
        conversationEntry("m2", size),
        conversationEntry("m3", size),
        conversationEntry("m4", size),
      ],
      reserves: { response: 200, reasoning: 50, framing: 50, variance: 50, safety: 50 },
      watchHeadroomTokens: 100,
      capabilityCatalog: {
        entries: [],
        epoch: deriveCatalogEpoch({
          entries: [],
          activeFacts: { providerInstanceId, activeScope },
          invalidationFacts: [],
        }),
      },
      capabilityRequest: {
        providerInstanceId,
        activeScope,
        nativeToolSearch: "unsupported",
        taskKeywords: [],
        explicitSelections: [],
      },
    });
    world.service.start(command(), "local-window");
    await world.service.settled();
    expect(world.provider.materials).toHaveLength(2);
    world.close();
  });

  it("journals a compaction a paired device asked for with the device as actor, and a local window's as it always was", async () => {
    const deviceId = "71000000-0000-4000-8000-0000000000d7";
    const device = { kind: "remote-device", actorId: deviceId, deviceId } as never;
    const requestedBy = async (actor?: never) => {
      const world = createWorld();
      planSession(world);
      world.service.start(command(), "local-window", undefined, undefined, actor);
      await world.service.settled();
      const requested = world.fixture.journal
        .replay({ afterSequence: 0 as never, limit: 1_000 } as never)
        .filter((event) => event.eventName.includes("compaction-requested"))
        .map((event) => event.actor);
      world.close();
      return requested;
    };

    expect(await requestedBy(device)).toEqual([device]);
    expect((await requestedBy()).map((actor) => actor.kind)).toEqual(["system"]);
  });

  it("summarizes the conversation before the recent tail and journals a receipt", async () => {
    const world = createWorld();
    planSession(world);
    const before = world.harness.inspect(subject).next.plan.plannedInputTokens;

    const started = world.service.start(command(), "local-window");
    expect(started).toEqual({
      kind: "compaction-started",
      compactionId,
      executor: { kind: "host", providerInstanceId, modelId },
    });
    expect(world.service.inspect(subject, undefined, "local-window").compaction).toEqual({
      status: "refused",
      reason: "compaction-running",
    });
    await world.service.settled();

    const record = world.harness.latestCompaction(subject);
    if (record?.status !== "completed") throw new Error("The compaction completed");
    expect(record.receipt).toMatchObject({
      compactionId,
      trigger: "requested",
      executor: { kind: "host", providerInstanceId, modelId },
      tokensBefore: { kind: "known", tokens: before },
      summary: { visibility: "stored", summaryTokens: { tokens: 12 }, throughTurnId: "turn-2" },
      usage: { kind: "reported", inputTokens: 40, outputTokens: 12 },
    });
    expect(record.receipt.tokensAfter).toMatchObject({ kind: "known" });
    const after =
      record.receipt.tokensAfter.kind === "known" ? record.receipt.tokensAfter.tokens : 0;
    expect(after).toBeLessThan(before);
    expect(record.receipt.tokensFreed).toMatchObject({ kind: "estimated", tokens: before - after });

    const snapshot = world.harness.inspect(subject);
    expect(snapshot.latestCompaction).toEqual(record);
    expect(world.service.state(subject, "local-window").completedCompactions).toEqual([
      record.receipt,
    ]);
    expect(
      snapshot.next.manifest.entries
        .filter((entry) => entry.source.kind === "message" && entry.category === "conversation")
        .map((entry) => entry.state),
    ).toEqual(["summarized", "summarized", "summarized", "summarized"]);
    // The summary request is not a turn: the thread's own usage stays its last turn's.
    expect(snapshot.latestUsage).toBeUndefined();
    const summaryId = snapshot.summaries.at(-1)?.id;
    if (summaryId === undefined) throw new Error("The summary was journaled");
    expect(world.harness.summaryContent(summaryId)).toBe("The signing key rotates first.");
    expect(world.provider.materials).toEqual([
      "User: How do I rotate the signing key?",
      "Assistant: Generate a new key, publish it, then retire the old.",
      "User: And the cache?",
      "Assistant: Invalidate it after the new key is published.",
    ]);
    // A summary request is text in, text out: it offers the model no tool,
    // and the session it starts names none.
    expect(world.provider.sentTools).toEqual([]);
    expect(world.provider.started).not.toHaveProperty("tools");
    world.close();
  });

  it("charges the summary at the cost its usage report carried, the provider's own first", async () => {
    for (const [cost, expected] of [
      [{ estimatedCostUsd: 0.5 }, { cost_usd_micros: 500_000, cost_kind: "api-estimate" }],
      [
        { costUsd: 0.25, estimatedCostUsd: 0.5 },
        { cost_usd_micros: 250_000, cost_kind: "provider-recorded" },
      ],
    ] as const) {
      const world = createWorld({ cost });
      planSession(world);
      world.service.start(command(), "local-window");
      await world.service.settled();
      expect(compactionCosts(world.fixture.connection)).toEqual([expected]);
      world.close();
    }
  });

  it("enriches host compaction materials through conversationForCompaction while keeping the sources fixed at request time", async () => {
    const world = createWorld();
    planSession(world);
    world.state.conversationForCompaction = async () => [
      ...world.state.conversation.map((message, index) =>
        index === 0
          ? {
              ...message,
              content: [
                'The person attached a file, "rotate.yaml" (application/yaml). Its text follows.',
                "```",
                "keyRotationDays: 30",
                "```",
                message.content,
              ].join("\n"),
            }
          : message,
      ),
      {
        source: { kind: "message", referenceId: "later-turn-user" },
        role: "user",
        exchangeKey: "turn-99",
        content: "Added after compaction was requested",
      },
    ];
    expect(world.service.start(command(), "local-window")).toMatchObject({
      kind: "compaction-started",
    });
    await world.service.settled();

    expect(world.provider.prompt).toContain("rotate.yaml");
    expect(world.provider.prompt).toContain("keyRotationDays: 30");
    expect(world.provider.prompt).not.toContain("Added after compaction");
    world.close();
  });

  it("reads a fresh plan, not the last compaction's figure, once a turn replanned after it", async () => {
    const world = createWorld();
    planSession(world);
    world.service.start(command(), "local-window");
    await world.service.settled();
    planSession(world);
    expect(world.service.windowFill(subject)?.tokens).toBe(
      world.harness.inspect(subject).next.plan.plannedInputTokens,
    );
    world.close();
  });

  it("records a compaction a rule the person set started, and why, on its receipt", async () => {
    const world = createWorld();
    planSession(world);
    const fill = world.service.windowFill(subject);
    expect(fill).toMatchObject({ keeper: "octant" });
    expect(fill?.tokens).toBe(world.harness.inspect(subject).next.plan.plannedInputTokens);

    const cause = { kind: "window-fill", filledPercent: 91, thresholdPercent: 85 } as const;
    expect(world.service.start(command(), "host-policy", undefined, cause)).toMatchObject({
      kind: "compaction-started",
    });
    expect(world.harness.latestCompaction(subject)).toMatchObject({ status: "running", cause });
    await world.service.settled();

    const record = world.harness.latestCompaction(subject);
    if (record?.status !== "completed") throw new Error("The compaction completed");
    expect(record.receipt).toMatchObject({ trigger: "requested", cause });
    const requestedBy = world.fixture.connection
      .prepare(
        "SELECT json_extract(payload_json, '$.requestedBy') AS by FROM event_journal WHERE event_name = ?",
      )
      .all("context.compaction-requested@1") as ReadonlyArray<{ readonly by: string }>;
    expect(requestedBy.map((row) => row.by)).toEqual(["host-policy"]);
    world.close();
  });

  it("tells a settled compaction's reader when it was asked for", async () => {
    const world = createWorld();
    planSession(world);
    world.service.start(command(), "host-policy", undefined, {
      kind: "window-fill",
      filledPercent: 91,
      thresholdPercent: 85,
    });
    const running = world.harness.latestCompaction(subject);
    if (running?.status !== "running") throw new Error("The compaction is running");
    await world.service.settled();

    expect(world.harness.completedCompactions(subject)).toMatchObject([
      { requestedAt: running.requestedAt },
    ]);
    world.close();
  });

  it("refuses a rule on a checkout thread with no open window before journaling anything", () => {
    const world = createWorld();
    const codeSubject = decodeContextSubjectRef({
      aggregateType: "thread.checkout",
      aggregateId: "82000000-0000-4000-8000-0000000000c1",
    });
    expect(world.service.start(command(codeSubject), "host-policy")).toEqual({
      kind: "compaction-refused",
      reason: "no-session",
    });
    // A window that has closed since its turn could not resume the session.
    expect(
      world.service.start(command(codeSubject), "host-policy", decodeWindowId(CLOSED_WINDOW)),
    ).toEqual({ kind: "compaction-refused", reason: "no-session" });
    expect(world.harness.latestCompaction(codeSubject)).toBeUndefined();
    world.close();
  });

  it("answers a repeated compaction id with the compaction it already started", async () => {
    const world = createWorld();
    planSession(world);

    world.service.start(command(), "local-window");
    const head = world.fixture.journal.headSequence();
    expect(world.service.start(command(), "local-window")).toMatchObject({ compactionId });
    expect(world.fixture.journal.headSequence()).toBe(head);
    await world.service.settled();

    const settledHead = world.fixture.journal.headSequence();
    expect(world.service.start(command(), "local-window")).toMatchObject({ compactionId });
    expect(world.fixture.journal.headSequence()).toBe(settledHead);
    expect(world.provider.sends).toBe(1);
    world.close();
  });

  it("keeps a completed compaction's receipt across a restart", async () => {
    const world = createWorld();
    planSession(world);
    world.service.start(command(), "local-window");
    await world.service.settled();
    const record = world.harness.latestCompaction(subject);
    const sequence = world.harness.inspect(subject).sequence;
    world.fixture.connection.close();

    const restarted = createFixture(world.path);
    expect(restarted.harness.closeInterruptedCompactions()).toBe(0);
    expect(restarted.harness.compaction(subject, compactionId)).toEqual(record);
    const restored = restarted.harness.inspect(subject);
    expect(restored.latestCompaction).toEqual(record);
    // The restored sequence includes the compaction's own events, so a window
    // that accepted the live snapshot does not see the restart as a regression.
    expect(restored.sequence).toBe(sequence);
    restarted.connection.close();
  });

  it("tells the thread's live stream how each compaction ended", async () => {
    const world = createWorld();
    planSession(world);
    world.service.start(command(), "local-window");
    await world.service.settled();
    const completed = world.harness.latestCompaction(subject);
    expect(completed?.status).toBe("completed");

    const failing = createWorld({ outputTokens: 400 });
    planSession(failing);
    failing.service.start(command(), "local-window");
    await failing.service.settled();
    const failed = failing.harness.latestCompaction(subject);
    expect(failed?.status).toBe("failed");

    expect(world.announced).toEqual([{ threadId, compaction: completed }]);
    expect(failing.announced).toEqual([{ threadId, compaction: failed }]);
    world.close();
    failing.close();
  });

  it("fails a summary that is not smaller than what it replaces and leaves the plan alone", async () => {
    const world = createWorld({ outputTokens: 400 });
    planSession(world);
    const plan = world.harness.inspect(subject).next.plan.id;

    world.service.start(command(), "local-window");
    await world.service.settled();

    expect(world.harness.latestCompaction(subject)).toMatchObject({
      status: "failed",
      reason: "summary-not-smaller",
      sessionMayHaveChanged: false,
    });
    expect(world.harness.inspect(subject).next.plan.id).toBe(plan);
    world.close();
  });

  it("fails rather than undo a turn planned while the summary was being written", async () => {
    const world = createWorld({ onSend: () => planSession(world) });
    planSession(world);

    world.service.start(command(), "local-window");
    await world.service.settled();

    expect(world.harness.latestCompaction(subject)).toMatchObject({
      status: "failed",
      reason: "context-changed",
    });
    expect(
      world.harness
        .inspect(subject)
        .next.manifest.entries.some((entry) => entry.state === "summarized"),
    ).toBe(false);
    world.close();
  });

  it("fails rather than undo a turn planned before the summary request was sent", async () => {
    const world = createWorld();
    planSession(world);

    world.service.start(command(), "local-window");
    // The request is journaled and the summary not yet asked for.
    planSession(world);
    await world.service.settled();

    expect(world.harness.latestCompaction(subject)).toMatchObject({
      status: "failed",
      reason: "context-changed",
    });
    expect(world.provider.sends).toBe(0);
    expect(
      world.harness
        .inspect(subject)
        .next.manifest.entries.some((entry) => entry.state === "summarized"),
    ).toBe(false);
    world.close();
  });

  it("records what the provider reported when the compaction fails after the summary returned", async () => {
    const world = createWorld({
      onSend: () => {
        world.state.readThrows = true;
      },
    });
    planSession(world);

    world.service.start(command(), "local-window");
    await world.service.settled();

    expect(world.harness.latestCompaction(subject)).toMatchObject({
      status: "failed",
      reason: "summary-failed",
    });
    expect(reportedCompactionUsage(world.fixture.connection)).toEqual([
      { input_tokens: 40, output_tokens: 12 },
    ]);
    world.close();
  });

  it("fails as timed out when the provider never answers", async () => {
    const world = createWorld({ wedge: true });
    planSession(world);

    world.service.start(command(), "local-window");
    await world.service.settled();

    expect(world.harness.latestCompaction(subject)).toMatchObject({
      status: "failed",
      reason: "timed-out",
    });
    world.close();
  });

  it("fails as summary-failed when the provider request fails", async () => {
    const world = createWorld({ failAcquire: true });
    planSession(world);

    world.service.start(command(), "local-window");
    await world.service.settled();

    expect(world.harness.latestCompaction(subject)).toMatchObject({
      status: "failed",
      reason: "summary-failed",
    });
    world.close();
  });

  it("fails as subject-unavailable when the thread's mode is disabled mid-compaction", async () => {
    const world = createWorld({
      onSend: () => {
        world.state.modeEnabled = false;
      },
    });
    planSession(world);

    world.service.start(command(), "local-window");
    await world.service.settled();

    expect(world.harness.latestCompaction(subject)).toMatchObject({
      status: "failed",
      reason: "subject-unavailable",
    });
    world.close();
  });

  it("ends a compaction whose thread is deleted mid-compaction, and its purge erases the request", async () => {
    const world = createWorld({
      onSend: () => {
        world.state.thread = undefined;
      },
    });
    planSession(world);

    world.service.start(command(), "local-window");
    await world.service.settled();
    // An ordinary delete does not purge, so the request cannot wait for one.
    expect(world.harness.latestCompaction(subject)).toMatchObject({
      status: "failed",
      reason: "subject-unavailable",
      sessionMayHaveChanged: false,
    });
    expect(
      world.harness
        .inspect(subject)
        .next.manifest.entries.some((entry) => entry.state === "summarized"),
    ).toBe(false);
    expect(reportedCompactionUsage(world.fixture.connection)).toEqual([
      { input_tokens: 40, output_tokens: 12 },
    ]);
    expect(world.harness.closeInterruptedCompactions()).toBe(0);

    erasePurgedThread({
      connection: world.fixture.connection,
      mode: "chat",
      threadId: threadId as never,
    });
    expect(world.harness.latestCompaction(subject)).toBeUndefined();
    expect(world.harness.compaction(subject, compactionId)).toBeUndefined();
    expect(reportedCompactionUsage(world.fixture.connection)).toEqual([
      { input_tokens: 40, output_tokens: 12 },
    ]);
    world.close();
  });

  it("keeps reported usage when the thread is purged before the summary request ends", async () => {
    const world = createWorld({
      onSend: () => {
        erasePurgedThread({
          connection: world.fixture.connection,
          mode: "chat",
          threadId: threadId as never,
        });
      },
    });
    planSession(world);

    world.service.start(command(), "local-window");
    await world.service.settled();

    expect(world.harness.compaction(subject, compactionId)).toBeUndefined();
    expect(reportedCompactionUsage(world.fixture.connection)).toEqual([
      { input_tokens: 40, output_tokens: 12 },
    ]);
    world.close();
  });

  it("fails when the thread moves to another model while the summary is being written", async () => {
    const world = createWorld({
      onSend: () => {
        if (world.state.thread !== undefined) {
          world.state.thread = { ...world.state.thread, modelId: decodeProviderModelId("model-b") };
        }
      },
    });
    planSession(world);

    world.service.start(command(), "local-window");
    await world.service.settled();

    expect(world.harness.latestCompaction(subject)).toMatchObject({
      status: "failed",
      reason: "context-changed",
    });
    expect(
      world.harness
        .inspect(subject)
        .next.manifest.entries.some((entry) => entry.state === "summarized"),
    ).toBe(false);
    world.close();
  });

  it("offers no compaction when the provider cannot be constructed", () => {
    const world = createWorld();
    planSession(world);
    world.state.driverThrows = true;

    expect(world.service.inspect(subject, undefined, "local-window").compaction).toEqual({
      status: "refused",
      reason: "provider-unavailable",
    });
    const head = world.fixture.journal.headSequence();
    expect(refusalOf(() => world.service.start(command(), "local-window"))).toBe(
      "provider-unavailable",
    );
    expect(world.fixture.journal.headSequence()).toBe(head);
    expect(world.harness.latestCompaction(subject)).toBeUndefined();
    world.close();
  });

  it("erases a completed compaction and its summary text when the thread is purged", async () => {
    const world = createWorld();
    planSession(world);
    world.service.start(command(), "local-window");
    await world.service.settled();
    const summaryId = world.harness.inspect(subject).summaries.at(-1)?.id;
    if (summaryId === undefined) throw new Error("The summary was journaled");

    erasePurgedThread({
      connection: world.fixture.connection,
      mode: "chat",
      threadId: threadId as never,
    });
    // Deleting the compaction must not leave a version gap or a checkpoint
    // past the journal head: either one makes the store read as corrupt.
    expect(
      verifyDatabase({
        connection: world.fixture.connection,
        journal: world.fixture.journal,
        projections: world.fixture.projections,
      }).issues,
    ).toEqual([]);
    world.fixture.connection.close();

    const restarted = createFixture(world.path);
    expect(restarted.harness.latestCompaction(subject)).toBeUndefined();
    expect(restarted.harness.summaryContent(summaryId)).toBeUndefined();
    planSession({ ...world, harness: restarted.harness });
    expect(restarted.harness.inspect(subject).latestCompaction).toBeUndefined();
    restarted.connection.close();
  });

  it("closes a compaction a previous host left running as interrupted on the next start", () => {
    const fixture = createFixture();
    fixture.harness.requestCompaction({
      subject,
      compactionId,
      executor: { kind: "host", providerInstanceId, modelId },
    });
    fixture.connection.close();

    const restarted = createFixture(fixture.path);
    expect(restarted.harness.closeInterruptedCompactions()).toBe(1);
    expect(restarted.harness.latestCompaction(subject)).toMatchObject({
      status: "failed",
      reason: "interrupted",
      sessionMayHaveChanged: false,
    });
    expect(restarted.harness.closeInterruptedCompactions()).toBe(0);
    restarted.connection.close();
  });

  it.each<{
    readonly name: string;
    readonly reason: ContextCompactionRefusalReason;
    readonly arrange: (world: World) => void;
    readonly principal?: "local-window" | "remote-device";
    readonly target?: ContextSubjectRef;
  }>([
    {
      name: "a paired device",
      reason: "remote-client",
      arrange: planSession,
      principal: "remote-device",
    },
    {
      name: "a thread whose mode is disabled",
      reason: "mode-disabled",
      arrange: (world) => {
        planSession(world);
        world.state.modeEnabled = false;
      },
    },
    {
      name: "a thread whose runtime owns its conversation",
      reason: "runtime-cannot-compact",
      arrange: (world) => {
        planSession(world);
        world.state.ownership = "provider";
      },
    },
    {
      name: "a signed-out thread whose runtime owns its conversation",
      reason: "runtime-cannot-compact",
      arrange: (world) => {
        planSession(world);
        world.state.ownership = "provider";
        world.state.providerAvailable = false;
      },
    },
    {
      name: "a Code thread",
      reason: "runtime-cannot-compact",
      arrange: planSession,
      target: decodeContextSubjectRef({ aggregateType: "thread.checkout", aggregateId: threadId }),
    },
    { name: "a thread that has sent nothing", reason: "no-session", arrange: () => undefined },
    {
      name: "a thread that moved to another model",
      reason: "no-session",
      arrange: (world) => {
        planSession(world);
        if (world.state.thread !== undefined) {
          world.state.thread = { ...world.state.thread, modelId: decodeProviderModelId("model-b") };
        }
      },
    },
    {
      name: "a thread whose Project is archived, as its turns are refused",
      reason: "project-unavailable",
      arrange: (world) => {
        planSession(world);
        world.state.standing = "project-unavailable";
      },
    },
    {
      name: "a thread whose folder binding moved, so no turn can carry its session on",
      reason: "no-session",
      arrange: (world) => {
        planSession(world);
        world.state.standing = "binding-changed";
      },
    },
    {
      name: "a thread whose saved model options its model no longer offers",
      reason: "model-options-unsupported",
      arrange: (world) => {
        planSession(world);
        if (world.state.thread !== undefined) {
          world.state.thread = { ...world.state.thread, modelOptionValues: { effort: "max" } };
        }
      },
    },
    {
      name: "a thread whose harness session the advisor paused",
      reason: "thread-paused",
      arrange: (world) => {
        planSession(world);
        world.state.harnessPaused = true;
      },
    },
    {
      name: "a host draining before an update",
      reason: "host-draining",
      arrange: (world) => {
        planSession(world);
        world.state.harnessDraining = true;
      },
    },
    {
      name: "a thread with a turn running",
      reason: "turn-running",
      arrange: (world) => {
        planSession(world);
        world.state.turnRunning = true;
      },
    },
    {
      name: "a thread whose provider is unavailable",
      reason: "provider-unavailable",
      arrange: (world) => {
        planSession(world);
        world.state.providerAvailable = false;
      },
    },
    {
      name: "a thread with only its latest exchange",
      reason: "nothing-to-compact",
      arrange: (world) => {
        planSession(world);
        world.state.conversation = conversation.slice(-1);
      },
    },
    {
      name: "a thread whose spend ceiling cannot cover the summary",
      reason: "spend-ceiling-reached",
      arrange: (world) => {
        planSession(world);
        const set = world.spend.execute("local-window", {
          kind: "set-spend-ceiling",
          scope: { kind: "thread", threadType: "thread.text", threadId },
          expectedVersion: decodeAggregateVersion(0),
          policy: { tokenBudget: 100 },
          window: { kind: "lifetime" },
        });
        expect(set.kind).toBe("set");
      },
    },
  ])("refuses to compact $name before anything is journaled or sent", (scenario) => {
    const world = createWorld();
    scenario.arrange(world);
    const target = scenario.target ?? subject;
    const principal = scenario.principal ?? "local-window";
    const head = world.fixture.journal.headSequence();

    expect(refusalOf(() => world.service.start(command(target), principal))).toBe(scenario.reason);
    expect(world.fixture.journal.headSequence()).toBe(head);
    expect(world.provider.sends).toBe(0);
    expect(world.harness.latestCompaction(target)).toBeUndefined();
    if (scenario.target === undefined && scenario.reason !== "no-session") {
      // The admission check and the inspector's offer are the same decision.
      expect(world.service.inspect(target, undefined, principal).compaction).toEqual({
        status: "refused",
        reason: scenario.reason,
      });
    }
    world.close();
  });

  describe("a folder thread's Project provider policy", () => {
    const otherProvider = decodeProviderInstanceId("82000000-0000-4000-8000-0000000000ff");
    const folderThread: SessionCompactionThread = {
      mode: "work",
      projectId: "82000000-0000-4000-8000-0000000000aa",
      providerInstanceId,
      modelId,
    };

    it.each<{ readonly name: string; readonly policy: ProjectProviderPolicy }>([
      {
        name: "an allow-list that leaves it out",
        policy: { mode: "whitelist", providerInstanceIds: [otherProvider] },
      },
      {
        name: "an EU or zero-retention policy it does not meet",
        policy: { mode: "eu-zdr", providerInstanceIds: [] },
      },
    ])(
      "refuses to compact when $name before anything is journaled, reserved, or sent",
      ({ policy }) => {
        const world = createWorld();
        planSession(world, workSubject);
        world.state.thread = folderThread;
        world.state.providerPolicy = policy;
        const head = world.fixture.journal.headSequence();

        // The window is never offered a compaction the command would refuse.
        expect(world.service.inspect(workSubject, undefined, "local-window").compaction).toEqual({
          status: "refused",
          reason: "provider-unavailable",
        });
        expect(refusalOf(() => world.service.start(command(workSubject), "local-window"))).toBe(
          "provider-unavailable",
        );
        expect(world.fixture.journal.headSequence()).toBe(head);
        expect(world.harness.latestCompaction(workSubject)).toBeUndefined();
        expect(world.reads.spendAdmissions).toBe(0);
        expect(world.capacity.snapshot(providerInstanceId)).toEqual({
          allocated: { requests: 0, tokens: 0, concurrency: 0 },
          queue: [],
        });
        // The provider's driver is never even built, so it cannot be asked.
        expect(world.reads.drivers).toBe(0);
        expect(world.provider.sends).toBe(0);
        world.close();
      },
    );

    it("refuses to compact while a Project in the coordinator's scope refuses the model, and compacts once none does", async () => {
      const world = createWorld();
      planSession(world, workSubject);
      world.state.thread = folderThread;
      world.state.spanRefusal = {
        message: "Project 2 refuses it.",
        assignment: "Project 2 refuses it.",
      };
      expect(refusalOf(() => world.service.start(command(workSubject), "local-window"))).toBe(
        "provider-unavailable",
      );
      expect(world.reads.drivers).toBe(0);
      expect(world.provider.sends).toBe(0);
      world.state.spanRefusal = undefined;
      world.service.start(command(workSubject), "local-window");
      await world.service.settled();
      expect(world.provider.sends).toBe(1);
      world.close();
    });

    it.each<{
      readonly name: string;
      readonly policy: ProjectProviderPolicy | undefined;
      readonly dataTags?: ReadonlyArray<"eu" | "zdr">;
    }>([
      { name: "a Project that set no policy", policy: undefined },
      {
        name: "an allow-list that names it",
        policy: { mode: "whitelist", providerInstanceIds: [providerInstanceId] },
      },
      {
        name: "an EU policy it meets",
        policy: { mode: "eu-zdr", providerInstanceIds: [] },
        dataTags: ["eu"],
      },
    ])("compacts as before under $name", async ({ policy, dataTags }) => {
      const world = createWorld();
      planSession(world, workSubject);
      world.state.thread = folderThread;
      world.state.providerPolicy = policy;
      world.state.provider = providerInstance(dataTags === undefined ? {} : { dataTags });

      expect(world.service.inspect(workSubject, undefined, "local-window").compaction).toEqual({
        status: "available",
      });
      world.service.start(command(workSubject), "local-window");
      await world.service.settled();

      expect(world.harness.latestCompaction(workSubject)).toMatchObject({ status: "completed" });
      expect(world.provider.sends).toBe(1);
      world.close();
    });
  });

  it.each<{
    readonly name: string;
    readonly arrange: (world: World) => void;
    readonly principal?: "local-window" | "remote-device";
    readonly readsConversation: boolean;
  }>([
    {
      name: "a paired device",
      arrange: () => undefined,
      principal: "remote-device",
      readsConversation: false,
    },
    {
      name: "a thread whose mode is disabled",
      arrange: (world) => {
        world.state.modeEnabled = false;
      },
      readsConversation: false,
    },
    {
      name: "a thread whose runtime owns its conversation",
      arrange: (world) => {
        world.state.ownership = "provider";
      },
      readsConversation: false,
    },
    {
      name: "a thread with a turn running",
      arrange: (world) => {
        world.state.turnRunning = true;
      },
      readsConversation: true,
    },
  ])(
    "inspects $name without building a provider driver or reading the spend ceiling",
    ({ arrange, principal, readsConversation }) => {
      const world = createWorld();
      planSession(world);
      arrange(world);

      const { compaction } = world.service.inspect(subject, undefined, principal ?? "local-window");

      expect(compaction?.status).toBe("refused");
      expect(world.reads.drivers).toBe(0);
      expect(world.reads.spendSnapshots).toBe(0);
      expect(world.reads.conversations > 0).toBe(readsConversation);
      world.close();
    },
  );

  it("offers compaction to the window when nothing stands in the way", () => {
    const world = createWorld();
    planSession(world);
    expect(world.service.inspect(subject, undefined, "local-window").compaction).toEqual({
      status: "available",
    });
    world.close();
  });

  it("refuses a compaction the ceiling cannot pay for before reserving provider capacity", () => {
    const world = createWorld();
    planSession(world);
    world.spend.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "thread.text", threadId },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 100 },
      window: { kind: "lifetime" },
    });

    expect(refusalOf(() => world.service.start(command(), "local-window"))).toBe(
      "spend-ceiling-reached",
    );
    expect(world.capacity.snapshot(providerInstanceId)).toEqual({
      allocated: { requests: 0, tokens: 0, concurrency: 0 },
      queue: [],
    });
    world.close();
  });
});

describe("compacting a host-planned thread in the background", () => {
  const cause = { kind: "window-fill", filledPercent: 91, thresholdPercent: 85 } as const;
  const nextRequest = (world: World, model = modelId) =>
    world.harness.usePreparedCompaction(subject, {
      conversation: () => world.state.conversation,
      providerInstanceId,
      modelId: model,
    });
  const summarizedStates = (world: World) =>
    world.harness
      .inspect(subject)
      .next.manifest.entries.filter(
        (entry) => entry.source.kind === "message" && entry.category === "conversation",
      )
      .map((entry) => entry.state);

  it("uses a summary prepared after the turn when the next request still starts with the same conversation", async () => {
    const world = createWorld();
    planSession(world);
    expect(world.service.prepare(command(), cause)).toEqual({ kind: "preparing" });
    await world.service.settled();
    // Nothing was journaled while it was written, so nothing held the thread.
    expect(world.harness.latestCompaction(subject)).toBeUndefined();

    // The next turn ran meanwhile: its reply and a new prompt come after the
    // summarized part, and its plan rebuilt every entry with a fresh id.
    world.state.conversation = [
      ...conversation,
      message("m6", "assistant", "turn-3", "Rotate, publish, invalidate."),
      message("m7", "user", "turn-4", "Thanks."),
    ];
    planSession(world);
    const used = nextRequest(world);
    if (used.kind !== "committed" || used.record.status !== "completed") {
      throw new Error("The prepared summary was committed");
    }
    expect(used.record.receipt).toMatchObject({
      compactionId,
      trigger: "requested",
      background: true,
      cause,
      executor: { kind: "host", providerInstanceId, modelId },
      summary: { visibility: "stored", summaryTokens: { tokens: 12 }, throughTurnId: "turn-2" },
      usage: { kind: "reported", inputTokens: 40, outputTokens: 12 },
    });
    // Requested and completed in the same step: it held the thread for no time.
    const requestedAt = world.fixture.connection
      .prepare(
        "SELECT json_extract(payload_json, '$.requestedAt') AS at, json_extract(payload_json, '$.requestedBy') AS by FROM event_journal WHERE event_name = ?",
      )
      .all("context.compaction-requested@1") as ReadonlyArray<{
      readonly at: string;
      readonly by: string;
    }>;
    expect(requestedAt).toEqual([{ at: used.record.receipt.completedAt, by: "host-policy" }]);
    expect(summarizedStates(world)).toEqual([
      "summarized",
      "summarized",
      "summarized",
      "summarized",
    ]);
    expect(world.announced).toEqual([{ threadId, compaction: used.record }]);
    // Used once: the next request finds nothing.
    expect(nextRequest(world)).toEqual({ kind: "none" });
    world.close();
  });

  it("discards a prepared summary when a pin, rewind or model change touches the summarized part", async () => {
    const changes: ReadonlyArray<{
      readonly name: string;
      readonly change: (world: World) => void;
      readonly model?: typeof modelId;
    }> = [
      {
        name: "pin",
        change: (world) => {
          const current = world.harness.inspect(subject).next.manifest;
          const pinned = current.entries.find(
            (entry) => entry.source.kind === "message" && entry.source.referenceId === "m2",
          );
          if (pinned === undefined) throw new Error("The entry is planned");
          world.harness.execute({
            kind: "update-context-overrides",
            subject,
            expectedManifestId: current.id,
            overrides: { pinnedEntryIds: [pinned.id], excludedEntryIds: [] },
          });
        },
      },
      {
        name: "rewind",
        change: (world) => {
          world.state.conversation = [
            ...conversation.slice(0, 2),
            message("m8", "user", "turn-2b", "Actually, skip the cache."),
          ];
        },
      },
      {
        name: "model",
        change: (world) => {
          world.state.thread = {
            mode: "chat",
            providerInstanceId,
            modelId: decodeProviderModelId("model-b"),
          };
        },
        model: decodeProviderModelId("model-b"),
      },
      {
        name: "switch off",
        change: (world) => {
          world.state.background = false;
        },
      },
    ];
    for (const { name, change, model } of changes) {
      const world = createWorld();
      planSession(world);
      world.service.prepare(command(), cause);
      await world.service.settled();
      change(world);
      expect({ name, used: nextRequest(world, model) }).toEqual({
        name,
        used: { kind: "discarded" },
      });
      expect(world.harness.latestCompaction(subject)).toBeUndefined();
      expect(summarizedStates(world).includes("summarized")).toBe(false);
      // The summary request was still paid for, and the ledger says so.
      expect(reportedCompactionUsage(world.fixture.connection)).toEqual([
        { input_tokens: 40, output_tokens: 12 },
      ]);
      world.close();
    }
  });

  it("prepares no second background summary after one went unused until the thread compacts again", async () => {
    const compactionNamed = (suffix: string) => ({
      ...command(),
      compactionId: decodeContextCompactionId(`82000000-0000-4000-8000-0000000000${suffix}`),
    });
    const fillAgain = (filled: World) => {
      filled.state.conversation = [
        ...conversation,
        message("m6", "assistant", "turn-3", "Rotate, publish, invalidate."),
        message("m7", "user", "turn-4", "And the staging keys?"),
        message("m8", "assistant", "turn-4", "Same steps, separate vault."),
        message("m9", "user", "turn-5", "Thanks."),
      ];
      planSession(filled);
    };
    const world = createWorld();
    planSession(world);
    world.service.prepare(command(), cause);
    await world.service.settled();
    // The person switches the model and sends: the summary is thrown away.
    const otherModel = decodeProviderModelId("model-b");
    world.state.thread = { mode: "chat", providerInstanceId, modelId: otherModel };
    expect(nextRequest(world, otherModel)).toEqual({ kind: "discarded" });
    // Back on the first model, the next turn still ends above the share. A
    // second summary would let every such turn pay for one more.
    world.state.thread = { mode: "chat", providerInstanceId, modelId };
    planSession(world);
    expect(world.service.prepare(compactionNamed("a1"), cause)).toEqual({
      kind: "unused-since-compaction",
    });
    await world.service.settled();
    expect(world.provider.sends).toBe(1);
    // The rule compacts in the foreground instead, and that ends the crossing.
    world.service.start(compactionNamed("a2"), "host-policy", undefined, cause);
    await world.service.settled();
    expect(world.harness.latestCompaction(subject)).toMatchObject({ status: "completed" });
    // The window fills again over later turns: that crossing may prepare one.
    fillAgain(world);
    expect(world.service.prepare(compactionNamed("a3"), cause)).toEqual({ kind: "preparing" });
    await world.service.settled();
    world.close();

    // A summary a later compaction made useless leaves that compaction's
    // crossing free to prepare one.
    const overtaken = createWorld();
    planSession(overtaken);
    overtaken.service.prepare(command(), cause);
    await overtaken.service.settled();
    // The person compacts by hand while the summary waits.
    overtaken.service.start(compactionNamed("b1"), "local-window");
    await overtaken.service.settled();
    expect(nextRequest(overtaken)).toEqual({ kind: "discarded" });
    fillAgain(overtaken);
    expect(overtaken.service.prepare(compactionNamed("b2"), cause)).toEqual({
      kind: "preparing",
    });
    await overtaken.service.settled();
    overtaken.close();

    // A summary that came back no smaller than what it summarized was paid
    // for and never held. A foreground compaction that fails as well has not
    // compacted the thread, so it prepares nothing more.
    const failing = createWorld({ outputTokens: 400 });
    planSession(failing);
    failing.service.prepare(command(), cause);
    await failing.service.settled();
    expect(nextRequest(failing)).toEqual({ kind: "none" });
    expect(failing.service.prepare(compactionNamed("c1"), cause)).toEqual({
      kind: "unused-since-compaction",
    });
    failing.service.start(compactionNamed("c2"), "host-policy", undefined, cause);
    await failing.service.settled();
    expect(failing.harness.latestCompaction(subject)).toMatchObject({ status: "failed" });
    expect(failing.service.prepare(compactionNamed("c3"), cause)).toEqual({
      kind: "unused-since-compaction",
    });
    await failing.service.settled();
    failing.close();
  });

  it("never holds a message for a summary that is still being prepared", async () => {
    const seen: Array<unknown> = [];
    const world: World = createWorld({
      onSend: () => {
        // A message arrives while the summary is still being written.
        seen.push(nextRequest(world));
        seen.push(world.service.state(subject, "local-window").compaction);
        seen.push(world.harness.compactionRunning(subject));
      },
    });
    planSession(world);
    world.service.prepare(command(), cause);
    // A second crossing while one is under way prepares nothing more.
    expect(world.service.prepare(command(), cause)).toEqual({ kind: "already-prepared" });
    await world.service.settled();
    expect(seen).toEqual([{ kind: "preparing" }, { status: "available" }, false]);
    expect(world.provider.sends).toBe(1);
    // Once written, it is still there for the request after.
    expect(nextRequest(world)).toMatchObject({ kind: "committed" });
    world.close();
  });

  it("drops a prepared summary when its thread is done or archived", async () => {
    const workSubject = decodeContextSubjectRef({
      aggregateType: "thread.folder",
      aggregateId: "82000000-0000-4000-8000-0000000000f1",
    });
    const append = (ref: ContextSubjectRef, eventName: string, payload: unknown): CommittedAppend =>
      ({
        events: [{ ...ref, eventName, payload }],
      }) as unknown as CommittedAppend;
    const archived = append(subject, "thread.updated@1", {
      kind: "thread-updated",
      thread: { id: threadId, lifecycle: "archived" },
    });
    const finish = (world: World, committed: CommittedAppend) => {
      for (const finished of threadsFinishedBy(committed)) {
        world.harness.discardPreparation(finished);
      }
    };

    // Archived once the summary waits for the next request: it is gone at
    // once, and the request it cost stays on the ledger.
    const held = createWorld();
    planSession(held);
    held.service.prepare(command(), cause);
    await held.service.settled();
    finish(held, archived);
    expect(nextRequest(held)).toEqual({ kind: "none" });
    expect(reportedCompactionUsage(held.fixture.connection)).toEqual([
      { input_tokens: 40, output_tokens: 12 },
    ]);
    held.close();

    // Archived while it is still being written: it is never held.
    const writing: World = createWorld({ onSend: () => finish(writing, archived) });
    planSession(writing);
    writing.service.prepare(command(), cause);
    await writing.service.settled();
    expect(nextRequest(writing)).toEqual({ kind: "none" });
    expect(reportedCompactionUsage(writing.fixture.connection)).toEqual([
      { input_tokens: 40, output_tokens: 12 },
    ]);
    writing.close();

    // A folder thread marked Done frees its slot the same way.
    const done = createWorld();
    expect(done.harness.beginPreparation(workSubject)).toBe(true);
    finish(
      done,
      append(workSubject, "thread.completion-confirmed@1", {
        kind: "thread-completion-confirmed",
        thread: { id: workSubject.aggregateId, lifecycle: "active" },
      }),
    );
    expect(done.harness.beginPreparation(workSubject)).toBe(true);
    done.close();
  });

  it("reserves a background preparation against the spend ceiling and prepares nothing when the ceiling refuses", async () => {
    const paid = createWorld();
    planSession(paid);
    paid.service.prepare(command(), cause);
    expect(paid.reads.spendAdmissions).toBe(1);
    await paid.service.settled();
    paid.close();

    const world = createWorld();
    planSession(world);
    world.spend.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "thread.text", threadId },
      expectedVersion: decodeAggregateVersion(0),
      policy: { tokenBudget: 100 },
      window: { kind: "lifetime" },
    });
    expect(world.service.prepare(command(), cause)).toEqual({
      kind: "compaction-refused",
      reason: "spend-ceiling-reached",
    });
    await world.service.settled();
    expect(world.provider.sends).toBe(0);
    expect(world.capacity.snapshot(providerInstanceId)).toEqual({
      allocated: { requests: 0, tokens: 0, concurrency: 0 },
      queue: [],
    });
    expect(nextRequest(world)).toEqual({ kind: "none" });
    world.close();
  });
});

describe("compacting a session a runtime keeps", () => {
  describe("when the person returns after the prompt cache expired", () => {
    const codeSubject = decodeContextSubjectRef({
      aggregateType: "thread.checkout",
      aggregateId: threadId,
    });
    const lastTurnEnded = "2026-07-18T18:00:00.000Z";
    // Two hours after a subscription turn: its one-hour cache expired an hour ago.
    const returnedAt = Date.parse(lastTurnEnded) + 2 * 60 * 60_000;
    function returnWorld(rule: "when-you-return" | "before-cache-expiry" | "never") {
      const world = createRuntimeWorld(
        { answer: { kind: "compacted", tokensBefore: 160_000, tokensAfter: 40_000 } },
        "thread.checkout",
        () => conversation,
        {
          claudeQuietCompaction: () => rule,
          promptCacheAfterLastTurn: () => ({
            endedAt: lastTurnEnded,
            cache: { providerInstanceId, minutes: 60 },
          }),
          clock: () => returnedAt,
        },
      );
      world.state.occupancy = { tokens: 160_000, observedAt: lastTurnEnded };
      return world;
    }

    it("offers to compact a large thread whose cache has probably expired", () => {
      const world = returnWorld("when-you-return");
      expect(world.service.state(codeSubject, "local-window").returnOffer).toEqual({
        cacheExpiresAt: "2026-07-18T19:00:00.000Z",
      });
      // Not while a turn runs, when compacting would be refused anyway.
      world.state.turnRunning = true;
      expect(world.service.state(codeSubject, "local-window").returnOffer).toBeUndefined();
      world.close();
    });

    it("offers nothing under another rule, for a small thread, or after a compaction", async () => {
      const other = returnWorld("before-cache-expiry");
      expect(other.service.state(codeSubject, "local-window").returnOffer).toBeUndefined();
      other.close();
      const world = returnWorld("when-you-return");
      world.state.occupancy = { tokens: 40_000, observedAt: lastTurnEnded };
      expect(world.service.state(codeSubject, "local-window").returnOffer).toBeUndefined();
      world.state.occupancy = { tokens: 160_000, observedAt: lastTurnEnded };
      world.service.start(command(codeSubject), "local-window", windowId);
      await world.service.settled();
      expect(world.service.state(codeSubject, "local-window").returnOffer).toBeUndefined();
      world.close();
    });

    it("records the compaction the person chose when they returned, with how long ago the cache expired", async () => {
      const world = returnWorld("when-you-return");
      expect(
        world.service.start(
          { ...command(codeSubject), occasion: "returned" },
          "local-window",
          windowId,
        ),
      ).toMatchObject({ kind: "compaction-started", compactionId });
      await world.service.settled();
      const record = world.harness.latestCompaction(codeSubject);
      if (record?.status !== "completed") throw new Error("The compaction completed");
      expect(record.receipt).toMatchObject({
        trigger: "requested",
        cause: { kind: "returned", cacheExpiredMinutes: 60 },
      });
      world.close();
    });

    it("compacts as an ordinary request when the offer the person answered no longer holds", async () => {
      const world = returnWorld("never");
      world.service.start(
        { ...command(codeSubject), occasion: "returned" },
        "local-window",
        windowId,
      );
      await world.service.settled();
      const record = world.harness.latestCompaction(codeSubject);
      if (record?.status !== "completed") throw new Error("The compaction completed");
      expect(record.receipt.cause).toBeUndefined();
      world.close();
    });
  });

  it("asks the runtime to compact the resumed session and journals the receipt it reports", async () => {
    const world = createRuntimeWorld({
      answer: { kind: "compacted", tokensBefore: 900, tokensAfter: 300 },
      usage: { inputTokens: 50, outputTokens: 20 },
    });
    planSession(world);

    expect(world.service.inspect(subject, undefined, "local-window").compaction).toEqual({
      status: "available",
    });
    expect(world.service.start(command(), "local-window", windowId)).toEqual({
      kind: "compaction-started",
      compactionId,
      executor: { kind: "runtime", driverKind: "codex", providerInstanceId, modelId },
    });
    await world.service.settled();

    const record = world.harness.latestCompaction(subject);
    if (record?.status !== "completed") throw new Error("The compaction completed");
    expect(record.receipt).toMatchObject({
      compactionId,
      trigger: "requested",
      executor: { kind: "runtime", driverKind: "codex", providerInstanceId, modelId },
      tokensBefore: { kind: "known", tokens: 900, accuracy: "provider-reported" },
      tokensAfter: { kind: "known", tokens: 300, accuracy: "provider-reported" },
      tokensFreed: { kind: "measured", tokens: 600, accuracy: "provider-reported" },
      summary: { visibility: "runtime-only" },
      usage: { kind: "reported", inputTokens: 50, outputTokens: 20 },
    });
    // The session the thread's next turn resumes, opened by the window that
    // asked, with no tool, and stopped once the runtime answered.
    expect(world.opened).toEqual([windowId]);
    expect(world.runtime.acquired).toEqual([runtimeSession.acquire]);
    expect(world.runtime.resumed).toEqual([runtimeSession.resume]);
    expect(world.runtime.compactions).toEqual([String(compactionId)]);
    expect(world.runtime.stops).toBeGreaterThan(0);
    // Its spend is in the ledger, and it is not the thread's latest turn.
    expect(reportedCompactionUsage(world.fixture.connection)).toEqual([
      { input_tokens: 50, output_tokens: 20 },
    ]);
    expect(world.harness.inspect(subject).latestUsage).toBeUndefined();
    expect(world.announced).toEqual([{ threadId, compaction: record }]);
    world.close();
  });

  it("writes a handover summary with the thread's own provider before a limit rule compacts it", async () => {
    const world = createRuntimeWorld({
      answer: { kind: "compacted", tokensBefore: 900, tokensAfter: 300 },
      usage: { inputTokens: 50, outputTokens: 20 },
      handover: "Rotate the signing key before the release.",
    });
    planSession(world);
    const cause = {
      kind: "limit-near",
      window: "five_hour",
      usedPercent: 91,
      thresholdPercent: 90,
    } as const;
    world.service.start(command(), "host-policy", windowId, cause);
    await world.service.settled();

    const record = world.harness.latestCompaction(subject);
    if (record?.status !== "completed") throw new Error("The compaction completed");
    expect(record.receipt.cause).toEqual(cause);
    expect(record.receipt.handover).toBeDefined();
    // The summary read the conversation the host holds, before the runtime compacted.
    expect(world.runtime.handoverPrompts).toHaveLength(1);
    expect(world.runtime.handoverPrompts[0]).toContain("User: ");
    expect(world.runtime.compactions).toEqual([String(compactionId)]);
    expect(world.harness.handoverSummary(subject, () => conversation)).toEqual({
      content: "Rotate the signing key before the release.",
      completedAt: String(record.receipt.completedAt),
    });
    // Rewound past the last message it read, the summary covers dropped turns.
    expect(world.harness.handoverSummary(subject, () => conversation.slice(0, -1))).toBeUndefined();
    // What the summary spent is part of what the compaction spent.
    expect(record.receipt.usage).toMatchObject({ inputTokens: 80, outputTokens: 30 });
    world.close();
  });

  it("adds up what a handover summary and the compaction cost, and takes no half-named charge for the whole", async () => {
    for (const [usageCost, handoverCost, expected] of [
      [
        { estimatedCostUsd: 0.5 },
        { estimatedCostUsd: 0.25 },
        { cost_usd_micros: 750_000, cost_kind: "api-estimate" },
      ],
      [
        { costUsd: 0.5, estimatedCostUsd: 0.5 },
        { estimatedCostUsd: 0.25 },
        { cost_usd_micros: 750_000, cost_kind: "api-estimate" },
      ],
    ] as const) {
      const world = createRuntimeWorld({
        answer: { kind: "compacted", tokensBefore: 900, tokensAfter: 300 },
        usage: { inputTokens: 50, outputTokens: 20, ...usageCost },
        handover: "Rotate the signing key before the release.",
        handoverCost,
      });
      planSession(world);
      world.service.start(command(), "host-policy", windowId, {
        kind: "limit-near",
        window: "five_hour",
        usedPercent: 91,
        thresholdPercent: 90,
      });
      await world.service.settled();
      expect(compactionCosts(world.fixture.connection)).toEqual([expected]);
      world.close();
    }
  });

  it("writes no handover summary for a compaction another rule or the person started", async () => {
    const world = createRuntimeWorld({
      answer: { kind: "compacted", tokensBefore: 900, tokensAfter: 300 },
      handover: "Unused.",
    });
    planSession(world);
    world.service.start(command(), "local-window", windowId);
    await world.service.settled();
    expect(world.runtime.handoverPrompts).toHaveLength(0);
    expect(world.harness.handoverSummary(subject, () => conversation)).toBeUndefined();
    world.close();
  });

  it("refuses a limit rule whose handover the spend ceiling cannot also pay for", () => {
    const world = createRuntimeWorld({ answer: { kind: "compacted" }, handover: "Unused." });
    planSession(world);
    const budget = world.harness.inspect(subject).next.plan.safeInputBudget;
    world.spend.execute("local-window", {
      kind: "set-spend-ceiling",
      scope: { kind: "thread", threadType: "thread.text", threadId },
      expectedVersion: decodeAggregateVersion(0),
      // Room for the compaction alone, not for the summary beside it.
      policy: { tokenBudget: budget + 1_000 },
      window: { kind: "lifetime" },
    });
    const limit = {
      kind: "limit-near",
      window: "five_hour",
      usedPercent: 91,
      thresholdPercent: 90,
    } as const;
    expect(refusalOf(() => world.service.start(command(), "host-policy", windowId, limit))).toBe(
      "spend-ceiling-reached",
    );
    expect(world.harness.latestCompaction(subject)).toBeUndefined();
    expect(world.service.start(command(), "local-window", windowId)).toMatchObject({
      kind: "compaction-started",
    });
    world.close();
  });

  it("waits for the next usage report when the runtime reports no figures", async () => {
    const world = createRuntimeWorld({ answer: { kind: "compacted" } });
    planSession(world);
    const planned = world.harness.inspect(subject).next.plan.plannedInputTokens;

    world.service.start(command(), "local-window", windowId);
    await world.service.settled();

    expect(world.harness.latestCompaction(subject)).toMatchObject({
      status: "completed",
      receipt: {
        // No report said how full the window was, so the plan's own estimate stands.
        tokensBefore: { kind: "known", tokens: planned, accuracy: "conservative-heuristic" },
        tokensAfter: { kind: "pending" },
        tokensFreed: { kind: "unknown", reason: "awaiting-next-report" },
        usage: { kind: "unreported" },
      },
    });
    world.close();
  });

  it.each<{
    readonly name: string;
    readonly runtime: FakeRuntimeOptions;
    readonly reason: string;
    readonly sessionMayHaveChanged: boolean;
    readonly asked: boolean;
  }>([
    {
      name: "a failure the runtime attests changed nothing",
      runtime: {
        answer: {
          kind: "failed",
          message: "Codex could not compact.",
          sessionMayHaveChanged: false,
        },
      },
      reason: "runtime-failed",
      sessionMayHaveChanged: false,
      asked: true,
    },
    {
      name: "a failure the runtime cannot vouch for",
      runtime: {
        answer: { kind: "failed", message: "Claude did not finish.", sessionMayHaveChanged: true },
      },
      reason: "runtime-failed",
      sessionMayHaveChanged: true,
      asked: true,
    },
    {
      name: "a refusal the adapter decided before asking",
      runtime: { answer: { kind: "refused", reason: "nothing-to-compact" } },
      reason: "runtime-failed",
      sessionMayHaveChanged: false,
      asked: true,
    },
    {
      name: "a connection that loses the request",
      runtime: { compactFails: true },
      reason: "runtime-failed",
      sessionMayHaveChanged: true,
      asked: true,
    },
    {
      name: "a runtime that never answers",
      runtime: { hang: true },
      reason: "timed-out",
      sessionMayHaveChanged: true,
      asked: true,
    },
    {
      name: "a session that cannot be resumed",
      runtime: { resumeFails: true },
      reason: "subject-unavailable",
      sessionMayHaveChanged: false,
      asked: false,
    },
  ])(
    "records $name as failed, saying whether the session may have changed",
    async ({ runtime, reason, sessionMayHaveChanged, asked }) => {
      const world = createRuntimeWorld(runtime);
      planSession(world);

      world.service.start(command(), "local-window", windowId);
      await world.service.settled();

      expect(world.harness.latestCompaction(subject)).toMatchObject({
        status: "failed",
        reason,
        sessionMayHaveChanged,
        executor: { kind: "runtime" },
      });
      expect(world.runtime.compactions.length > 0).toBe(asked);
      // Whatever happened, the session is not left open: a runtime that stops
      // answering is ended by stopping its session, as its interrupt needs a turn.
      if (world.runtime.resumed.length > 0) expect(world.runtime.stops).toBeGreaterThan(0);
      // A failed request holds the thread's turns no longer.
      expect(world.harness.compactionRunning(subject)).toBe(false);
      world.close();
    },
  );

  it("interrupts a compaction that outlives its bound before it stops the session", async () => {
    // A runtime that runs its compaction as a turn keeps running it after the
    // session is stopped here; a later turn would queue behind it.
    const world = createRuntimeWorld({ hang: true, interruptible: true });
    planSession(world);

    world.service.start(command(), "local-window", windowId);
    await world.service.settled();

    expect(world.harness.latestCompaction(subject)).toMatchObject({
      status: "failed",
      reason: "timed-out",
      sessionMayHaveChanged: true,
    });
    expect(world.runtime.endings[0]).toBe("interrupt");
    expect(world.runtime.endings).toContain("stop");
    world.close();
  });

  it("stops a timed-out compaction whose runtime refuses an interrupt with no turn", async () => {
    const world = createRuntimeWorld({ hang: true });
    planSession(world);

    world.service.start(command(), "local-window", windowId);
    await world.service.settled();

    expect(world.harness.latestCompaction(subject)).toMatchObject({ reason: "timed-out" });
    expect(world.runtime.endings.slice(0, 2)).toEqual(["interrupt", "stop"]);
    world.close();
  });

  it("keeps a compaction the runtime finished after the thread's mode was turned off", async () => {
    const world = createRuntimeWorld({
      answer: { kind: "compacted", tokensBefore: 900, tokensAfter: 300 },
      onCompact: () => {
        world.state.modeEnabled = false;
      },
    });
    planSession(world);

    world.service.start(command(), "local-window", windowId);
    await world.service.settled();

    expect(world.harness.latestCompaction(subject)?.status).toBe("completed");
    world.close();
  });

  it("records an outcome nobody can vouch for, after the mode was turned off, as the thread's absence", async () => {
    const world = createRuntimeWorld({
      answer: { kind: "failed", message: "Claude did not finish.", sessionMayHaveChanged: true },
      onCompact: () => {
        world.state.modeEnabled = false;
      },
    });
    planSession(world);

    world.service.start(command(), "local-window", windowId);
    await world.service.settled();

    expect(world.harness.latestCompaction(subject)).toMatchObject({
      status: "failed",
      reason: "subject-unavailable",
      sessionMayHaveChanged: true,
    });
    world.close();
  });

  it("ends a runtime compaction whose thread was deleted, and keeps what it spent", async () => {
    const world = createRuntimeWorld({
      answer: { kind: "compacted", tokensBefore: 900, tokensAfter: 300 },
      usage: { inputTokens: 50, outputTokens: 20 },
      onCompact: () => {
        world.state.thread = undefined;
      },
    });
    planSession(world);

    world.service.start(command(), "local-window", windowId);
    await world.service.settled();

    expect(world.harness.latestCompaction(subject)).toMatchObject({
      status: "failed",
      reason: "subject-unavailable",
      sessionMayHaveChanged: true,
    });
    expect(reportedCompactionUsage(world.fixture.connection)).toEqual([
      { input_tokens: 50, output_tokens: 20 },
    ]);
    world.close();
  });

  it("answers a repeated compaction id with the compaction it already asked for", async () => {
    const world = createRuntimeWorld({ answer: { kind: "compacted" } });
    planSession(world);

    world.service.start(command(), "local-window", windowId);
    const head = world.fixture.journal.headSequence();
    expect(world.service.start(command(), "local-window", windowId)).toMatchObject({
      compactionId,
      executor: { kind: "runtime" },
    });
    expect(world.fixture.journal.headSequence()).toBe(head);
    await world.service.settled();
    const settledHead = world.fixture.journal.headSequence();
    expect(world.service.start(command(), "local-window", windowId)).toMatchObject({
      compactionId,
    });
    expect(world.fixture.journal.headSequence()).toBe(settledHead);
    expect(world.runtime.compactions).toHaveLength(1);
    world.close();
  });

  it("refuses another compaction, and holds the thread's turns, while the runtime compacts", async () => {
    const world = createRuntimeWorld({ hang: true });
    planSession(world);

    world.service.start(command(), "local-window", windowId);
    // The request is journaled before the runtime is asked, so the thread's
    // own turn admission sees it at once.
    expect(world.harness.compactionRunning(subject)).toBe(true);
    expect(world.service.inspect(subject, undefined, "local-window").compaction).toEqual({
      status: "refused",
      reason: "compaction-running",
    });
    const another = decodeContextCompactionId("82000000-0000-4000-8000-0000000000c1");
    const head = world.fixture.journal.headSequence();
    expect(
      refusalOf(() =>
        world.service.start(
          { kind: "compact-session", subject, compactionId: another },
          "local-window",
          windowId,
        ),
      ),
    ).toBe("compaction-running");
    expect(world.fixture.journal.headSequence()).toBe(head);
    await world.service.settled();
    world.close();
  });

  it("keeps a runtime receipt across a restart, and closes one left running as possibly changed", async () => {
    const world = createRuntimeWorld({ answer: { kind: "compacted", tokensBefore: 900 } });
    planSession(world);
    world.service.start(command(), "local-window", windowId);
    await world.service.settled();
    const record = world.harness.latestCompaction(subject);
    world.fixture.connection.close();
    const restarted = createFixture(world.path);
    expect(restarted.harness.compaction(subject, compactionId)).toEqual(record);
    restarted.connection.close();

    const hung = createRuntimeWorld({ hang: true });
    planSession(hung);
    hung.service.start(command(), "local-window", windowId);
    hung.fixture.connection.close();
    const recovered = createFixture(hung.path);
    expect(recovered.harness.closeInterruptedCompactions()).toBe(1);
    expect(recovered.harness.compaction(subject, compactionId)).toMatchObject({
      status: "failed",
      reason: "interrupted",
      sessionMayHaveChanged: true,
    });
    recovered.connection.close();
    // The process that went away cannot record anything more.
    await hung.service.settled();
  });

  it.each<{
    readonly name: string;
    readonly reason: ContextCompactionRefusalReason;
    readonly arrange: (world: RuntimeWorld) => void;
    readonly principal?: "local-window" | "remote-device";
  }>([
    {
      name: "a paired device",
      reason: "remote-client",
      arrange: () => undefined,
      principal: "remote-device",
    },
    {
      name: "a thread whose mode is disabled",
      reason: "mode-disabled",
      arrange: (world) => {
        world.state.modeEnabled = false;
      },
    },
    {
      name: "a runtime that cannot compact",
      reason: "runtime-cannot-compact",
      arrange: (world) => {
        world.state.support = "unsupported";
      },
    },
    {
      name: "a runtime too old to compact",
      reason: "runtime-version-unsupported",
      arrange: (world) => {
        world.state.support = "unavailable";
      },
    },
    {
      name: "a runtime the host has not reached yet",
      reason: "provider-unavailable",
      arrange: (world) => {
        world.state.support = undefined;
      },
    },
    {
      name: "a thread with no session to resume",
      reason: "no-session",
      arrange: (world) => {
        world.state.hasSession = false;
      },
    },
    {
      name: "a thread with a turn running",
      reason: "turn-running",
      arrange: (world) => {
        world.state.turnRunning = true;
      },
    },
    {
      name: "a signed-out runtime",
      reason: "provider-unavailable",
      arrange: (world) => {
        world.state.providerAvailable = false;
      },
    },
    {
      name: "a thread whose spend ceiling cannot cover the request",
      reason: "spend-ceiling-reached",
      arrange: (world) => {
        world.spend.execute("local-window", {
          kind: "set-spend-ceiling",
          scope: { kind: "thread", threadType: "thread.text", threadId },
          expectedVersion: decodeAggregateVersion(0),
          policy: { tokenBudget: 100 },
          window: { kind: "lifetime" },
        });
      },
    },
  ])("refuses to compact $name before anything is journaled or asked", (scenario) => {
    const world = createRuntimeWorld({ answer: { kind: "compacted" } });
    planSession(world);
    scenario.arrange(world);
    const principal = scenario.principal ?? "local-window";
    const head = world.fixture.journal.headSequence();

    expect(refusalOf(() => world.service.start(command(), principal, windowId))).toBe(
      scenario.reason,
    );
    expect(world.fixture.journal.headSequence()).toBe(head);
    expect(world.runtime.acquired).toEqual([]);
    expect(world.harness.latestCompaction(subject)).toBeUndefined();
    expect(world.service.inspect(subject, undefined, principal).compaction).toEqual({
      status: "refused",
      reason: scenario.reason,
    });
    world.close();
  });

  describe("a checkout thread", () => {
    const codeSubject = decodeContextSubjectRef({
      aggregateType: "thread.checkout",
      aggregateId: threadId,
    });

    it("compacts a session the host never planned, measured by its latest usage report", async () => {
      const world = createRuntimeWorld(
        {
          answer: { kind: "compacted", tokensAfter: 300 },
          usage: { inputTokens: 50, outputTokens: 20 },
        },
        "thread.checkout",
      );
      world.state.thread = { mode: "code", projectId, providerInstanceId, modelId };

      expect(world.service.start(command(codeSubject), "local-window", windowId)).toMatchObject({
        kind: "compaction-started",
        executor: { kind: "runtime", driverKind: "codex" },
      });
      await world.service.settled();

      expect(world.harness.latestCompaction(codeSubject)).toMatchObject({
        status: "completed",
        receipt: {
          tokensBefore: { kind: "known", tokens: 1_200, accuracy: "provider-reported" },
          tokensAfter: { kind: "known", tokens: 300 },
          tokensFreed: { kind: "measured", tokens: 900 },
          usage: { kind: "reported", inputTokens: 50, outputTokens: 20 },
        },
      });
      expect(world.opened).toEqual([windowId]);
      // A checkout turn takes no provider slot and keeps no ledger row; the
      // compaction keeps to the same accounting and carries its figures on
      // the receipt.
      expect(world.capacity.snapshot(providerInstanceId)).toEqual({
        allocated: { requests: 0, tokens: 0, concurrency: 0 },
        queue: [],
      });
      expect(reportedCompactionUsage(world.fixture.connection)).toEqual([]);
      world.close();
    });

    it("takes the window a compaction since the latest usage report left as its starting point", async () => {
      const world = createRuntimeWorld(
        { answer: { kind: "compacted", tokensAfter: 300 } },
        "thread.checkout",
      );
      world.state.thread = { mode: "code", projectId, providerInstanceId, modelId };
      world.service.start(command(codeSubject), "local-window", windowId);
      await world.service.settled();

      const again = decodeContextCompactionId("82000000-0000-4000-8000-0000000000c2");
      world.service.start(
        { kind: "compact-session", subject: codeSubject, compactionId: again },
        "local-window",
        windowId,
      );
      await world.service.settled();

      // The usage report predates the first compaction; the window that
      // compaction reported is what the second one starts from.
      expect(world.harness.compaction(codeSubject, again)).toMatchObject({
        status: "completed",
        receipt: {
          tokensBefore: { kind: "known", tokens: 300, accuracy: "provider-reported" },
          tokensFreed: { kind: "measured", tokens: 0 },
        },
      });
      world.close();
    });

    it("writes a handover summary for a checkout thread the limit rule compacts", async () => {
      const world = createRuntimeWorld(
        { answer: { kind: "compacted" }, handover: "Finish the index next." },
        "thread.checkout",
      );
      world.state.thread = { mode: "code", projectId, providerInstanceId, modelId };
      world.service.start(command(codeSubject), "host-policy", windowId, {
        kind: "limit-near",
        window: "seven_day",
        usedPercent: 92,
        thresholdPercent: 90,
      });
      await world.service.settled();
      expect(world.runtime.handoverPrompts).toHaveLength(1);
      // The summary's scratch folder is gone once its request ended.
      expect(world.released).toEqual([String(codeSubject.aggregateId)]);
      expect(world.harness.handoverSummary(codeSubject, () => conversation)).toMatchObject({
        content: "Finish the index next.",
      });
      world.close();
    });

    it("still compacts a checkout thread whose conversation cannot be read for a handover", async () => {
      const world = createRuntimeWorld(
        { answer: { kind: "compacted" }, handover: "Unused." },
        "thread.checkout",
        () => {
          throw new Error("The store refuses a scan this long.");
        },
      );
      world.state.thread = { mode: "code", projectId, providerInstanceId, modelId };
      world.service.start(command(codeSubject), "host-policy", windowId, {
        kind: "limit-near",
        window: "seven_day",
        usedPercent: 92,
        thresholdPercent: 90,
      });
      await world.service.settled();
      expect(world.runtime.handoverPrompts).toHaveLength(0);
      expect(world.harness.latestCompaction(codeSubject)?.status).toBe("completed");
      world.close();
    });

    it("compacts no session that may not be opened now, and says so before anything is journaled", () => {
      const world = createRuntimeWorld(
        { answer: { kind: "compacted" } },
        "thread.checkout",
        undefined,
        { sessionsWithheld: () => true },
      );
      world.state.thread = { mode: "code", projectId, providerInstanceId, modelId };
      const head = world.fixture.journal.headSequence();

      expect(world.service.state(codeSubject, "local-window").compaction).toEqual({
        status: "refused",
        reason: "provider-unavailable",
      });
      expect(
        refusalOf(() => world.service.start(command(codeSubject), "local-window", windowId)),
      ).toBe("provider-unavailable");
      expect(world.opened).toEqual([]);
      expect(world.fixture.journal.headSequence()).toBe(head);
      world.close();
    });

    it("reads a checkout thread's window from its model when no report names one", () => {
      const world = createRuntimeWorld({ answer: { kind: "compacted" } }, "thread.checkout");
      world.state.thread = { mode: "code", projectId, providerInstanceId, modelId };
      world.state.model = decodeProviderModel({
        id: String(modelId),
        displayName: "Model",
        source: "manual",
        verification: "unverified",
        reasoning: "supported",
        inputModalities: ["text"],
        options: [],
        contextLimit: 200_000,
      });
      expect(world.service.windowFill(codeSubject)).toMatchObject({
        tokens: 1_200,
        contextWindow: 200_000,
      });
      world.close();
    });

    it("calls an older usage report only an upper bound once a compaction left no figure", async () => {
      const world = createRuntimeWorld({ answer: { kind: "compacted" } }, "thread.checkout");
      world.state.thread = { mode: "code", projectId, providerInstanceId, modelId };
      world.service.start(command(codeSubject), "local-window", windowId);
      await world.service.settled();

      const again = decodeContextCompactionId("82000000-0000-4000-8000-0000000000c2");
      world.service.start(
        { kind: "compact-session", subject: codeSubject, compactionId: again },
        "local-window",
        windowId,
      );
      await world.service.settled();

      expect(world.harness.latestCompaction(codeSubject)).toMatchObject({
        receipt: {
          compactionId: again,
          tokensBefore: { kind: "known", tokens: 1_200, accuracy: "conservative-heuristic" },
        },
      });
      world.close();
    });

    it("refuses a session that never reported an exchange", () => {
      const world = createRuntimeWorld({ answer: { kind: "compacted" } }, "thread.checkout");
      world.state.thread = { mode: "code", projectId, providerInstanceId, modelId };
      world.state.occupancy = undefined;

      expect(
        refusalOf(() => world.service.start(command(codeSubject), "local-window", windowId)),
      ).toBe("no-session");
      expect(world.runtime.acquired).toEqual([]);
      world.close();
    });

    it("tells a window whether its checkout thread compacts, who would compact it, and how the latest one went", async () => {
      const world = createRuntimeWorld({ hang: true }, "thread.checkout");
      world.state.thread = { mode: "code", projectId, providerInstanceId, modelId };

      expect(world.service.state(codeSubject, "local-window")).toEqual({
        subject: codeSubject,
        compaction: { status: "available" },
        executor: { kind: "runtime", driverKind: "codex", providerInstanceId, modelId },
      });
      // A paired device is refused, and is not told who would compact.
      expect(world.service.state(codeSubject, "remote-device")).toEqual({
        subject: codeSubject,
        compaction: { status: "refused", reason: "remote-client" },
      });

      world.service.start(command(codeSubject), "local-window", windowId);
      expect(world.service.state(codeSubject, "local-window")).toMatchObject({
        compaction: { status: "refused", reason: "compaction-running" },
        latestCompaction: { status: "running", executor: { kind: "runtime" } },
      });
      expect(world.service.state(codeSubject, "local-window")).not.toHaveProperty("executor");

      await world.service.settled();
      expect(world.service.state(codeSubject, "local-window").latestCompaction).toMatchObject({
        status: "failed",
        reason: "timed-out",
        sessionMayHaveChanged: true,
      });
      world.close();
    });

    it("refuses where Code has no compaction support", () => {
      const world = createWorld();
      expect(refusalOf(() => world.service.start(command(codeSubject), "local-window"))).toBe(
        "runtime-cannot-compact",
      );
      expect(world.service.state(codeSubject, "local-window").compaction).toEqual({
        status: "refused",
        reason: "runtime-cannot-compact",
      });
      world.close();
    });
  });
});

describe("journaling a runtime's own compactions", () => {
  const executor = {
    kind: "runtime",
    driverKind: "codex",
    providerInstanceId,
    modelId,
  } as const;
  const sighting = {
    position: 1,
    tokensBefore: { kind: "known", tokens: 900, accuracy: "provider-reported" },
    tokensAfter: 300,
  } as const;
  const compactionEvents = (fixture: ReturnType<typeof createFixture>) =>
    fixture.connection
      .prepare(
        `SELECT event_name FROM event_journal
         WHERE stream = 'context-ledger' AND event_name LIKE 'context.compaction-%'`,
      )
      .all() as ReadonlyArray<{ readonly event_name: string }>;

  it("journals one receipt per compaction, under an id a restarted host derives again", () => {
    const fixture = createFixture();
    planSession(fixture);
    const record = { subject, turnKey: "attempt-1", sighting, executor } as const;

    expect(fixture.harness.recordAutomaticCompaction(record)).toBe("recorded");
    const latest = fixture.harness.latestCompaction(subject);
    expect(latest).toEqual({
      status: "completed",
      receipt: {
        compactionId: automaticCompactionId(subject, "attempt-1", 1),
        subject,
        executor,
        trigger: "automatic",
        tokensBefore: sighting.tokensBefore,
        tokensAfter: { kind: "known", tokens: 300, accuracy: "provider-reported" },
        tokensFreed: { kind: "measured", tokens: 600, accuracy: "provider-reported" },
        summary: { visibility: "runtime-only" },
        usage: { kind: "unreported" },
        completedAt: now,
      },
    });
    // No command asked for it, so there is no request to pair it with.
    expect(compactionEvents(fixture).map((row) => row.event_name)).toEqual([
      "context.compaction-completed@1",
    ]);
    // The same notification seen again within the turn changes nothing.
    expect(fixture.harness.recordAutomaticCompaction(record)).toBe("already-recorded");
    fixture.connection.close();

    // Nor does a recovery that replays the turn's stream on the next start.
    const restarted = createFixture(fixture.path);
    expect(restarted.harness.closeInterruptedCompactions()).toBe(0);
    expect(restarted.harness.recordAutomaticCompaction(record)).toBe("already-recorded");
    expect(restarted.harness.latestCompaction(subject)).toEqual(latest);
    // The turn's second compaction, and another turn's first, are their own.
    expect(
      restarted.harness.recordAutomaticCompaction({
        ...record,
        sighting: { ...sighting, position: 2 },
      }),
    ).toBe("recorded");
    expect(restarted.harness.recordAutomaticCompaction({ ...record, turnKey: "attempt-2" })).toBe(
      "recorded",
    );
    expect(compactionEvents(restarted)).toHaveLength(3);
    restarted.connection.close();
  });

  it("reads the window before from what the host knows when the runtime gave no figure", () => {
    const fixture = createFixture();
    const codeSubject = decodeContextSubjectRef({
      aggregateType: "thread.checkout",
      aggregateId: "82000000-0000-4000-8000-000000000099",
    });
    const unmeasured = { position: 1 } as const;
    // A checkout thread has no plan; without a journaled report there is no figure.
    expect(
      fixture.harness.recordAutomaticCompaction({
        subject: codeSubject,
        turnKey: "operation-1",
        sighting: unmeasured,
        executor,
      }),
    ).toBe("unmeasured");
    expect(compactionEvents(fixture)).toEqual([]);
    expect(
      fixture.harness.recordAutomaticCompaction({
        subject: codeSubject,
        turnKey: "operation-1",
        sighting: unmeasured,
        executor,
        priorOccupancy: { tokens: 700, observedAt: "2026-07-18T20:00:00.000Z" },
      }),
    ).toBe("recorded");
    const code = fixture.harness.latestCompaction(codeSubject);
    expect(code?.status === "completed" && code.receipt).toMatchObject({
      tokensBefore: { kind: "known", tokens: 700, accuracy: "provider-reported" },
      tokensAfter: { kind: "pending" },
      tokensFreed: { kind: "unknown", reason: "awaiting-next-report" },
    });
    // That compaction came after the report, so a later one reads the report
    // only as an upper bound.
    expect(
      fixture.harness.recordAutomaticCompaction({
        subject: codeSubject,
        turnKey: "operation-2",
        sighting: unmeasured,
        executor,
        priorOccupancy: { tokens: 700, observedAt: "2026-07-18T20:00:00.000Z" },
      }),
    ).toBe("recorded");
    expect(fixture.harness.latestCompaction(codeSubject)).toMatchObject({
      receipt: { tokensBefore: { tokens: 700, accuracy: "conservative-heuristic" } },
    });

    // A planned thread with no report falls back to the plan's own estimate.
    planSession(fixture);
    expect(
      fixture.harness.recordAutomaticCompaction({
        subject,
        turnKey: "attempt-1",
        sighting: unmeasured,
        executor,
      }),
    ).toBe("recorded");
    expect(fixture.harness.latestCompaction(subject)).toMatchObject({
      receipt: {
        tokensBefore: {
          kind: "known",
          tokens: fixture.harness.inspect(subject).next.plan.plannedInputTokens,
          accuracy: "conservative-heuristic",
        },
      },
    });
    fixture.connection.close();
  });

  it("tells a later turn the session was compacted after a report, by journal order", () => {
    const fixture = createFixture();
    planSession(fixture);
    // Every event here carries the same clock reading; only the journal
    // says which came first.
    const report = fixture.journal.headSequence();
    expect(fixture.harness.sessionCompactedAfter(subject, report)).toBe(false);
    fixture.harness.requestCompaction({
      subject,
      compactionId,
      executor: { kind: "host", providerInstanceId, modelId },
    });
    fixture.harness.failCompaction(subject, compactionId, "summary-failed");
    // A request that ended without touching the session changed nothing.
    expect(fixture.harness.sessionCompactedAfter(subject, report)).toBe(false);
    fixture.harness.recordAutomaticCompaction({
      subject,
      turnKey: "attempt-1",
      sighting,
      executor,
    });
    expect(fixture.harness.sessionCompactedAfter(subject, report)).toBe(true);
    // A report journaled after the compaction already describes the
    // compacted window.
    expect(fixture.harness.sessionCompactedAfter(subject, fixture.journal.headSequence())).toBe(
      false,
    );
    fixture.connection.close();
  });

  it("erases a runtime's own compaction when the thread is purged", () => {
    const fixture = createFixture();
    planSession(fixture);
    fixture.harness.recordAutomaticCompaction({
      subject,
      turnKey: "attempt-1",
      sighting,
      executor,
    });

    erasePurgedThread({
      connection: fixture.connection,
      mode: "chat",
      threadId: threadId as never,
    });
    expect(
      verifyDatabase({
        connection: fixture.connection,
        journal: fixture.journal,
        projections: fixture.projections,
      }).issues,
    ).toEqual([]);
    expect(compactionEvents(fixture)).toEqual([]);
    fixture.connection.close();

    const restarted = createFixture(fixture.path);
    expect(restarted.harness.latestCompaction(subject)).toBeUndefined();
    expect(restarted.harness.sessionCompactedAfter(subject, 0)).toBe(false);
    restarted.connection.close();
  });
});

let fixtureSequence = 0;

function createFixture(existingPath?: string) {
  const path =
    existingPath ??
    (() => {
      const directory = mkdtempSync(join(tmpdir(), "octant-session-compaction-"));
      directories.push(directory);
      return join(directory, "octant.sqlite3");
    })();
  const connection = openSqlite(path);
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  let counter = fixtureSequence++ * 1_000 + 10;
  const uuid = () => `82000000-0000-4000-8000-${String(counter++).padStart(12, "0")}`;
  const harness = new ContextHarnessService({
    persistence: {
      connection,
      journal,
      status: () => ({ state: "current", integrity: "ok" }) as const,
    },
    uuid,
    clock: () => now,
  });
  return { path, connection, journal, projections: runtime.projections, harness, uuid };
}

interface WorldState {
  thread: SessionCompactionThread | undefined;
  /** What the thread kind's own turn decision says of the thread. */
  standing: SessionCompactionTurnRefusal | undefined;
  harnessPaused: boolean;
  /** The rule of the Project the thread is in. */
  providerPolicy: ProjectProviderPolicy | undefined;
  /** The refusal of another Project in its coordinator's scope. */
  spanRefusal: ThreadModelRefusal | undefined;
  harnessDraining: boolean;
  turnRunning: boolean;
  modeEnabled: boolean;
  providerAvailable: boolean;
  driverThrows: boolean;
  ownership: "host" | "provider";
  conversation: ReadonlyArray<SessionConversationMessage>;
  conversationForCompaction?: () => Promise<ReadonlyArray<SessionConversationMessage>>;
  /** The provider's stored facts, as the Project's provider policy reads them. */
  provider: ProviderInstance;
  /** Makes the thread read throw, as the host's storage can. */
  readThrows: boolean;
  /** The person's background compaction switch. */
  background: boolean;
}

type World = ReturnType<typeof createWorld>;

function providerInstance(overrides: { readonly dataTags?: ReadonlyArray<"eu" | "zdr"> } = {}) {
  return decodeProviderInstance({
    id: providerInstanceId,
    displayName: "Test endpoint",
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://example.invalid/v1/",
      authentication: "bearer",
      protocol: "responses",
      manualModelIds: ["model-a"],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    ...(overrides.dataTags === undefined ? {} : { dataTags: overrides.dataTags }),
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

const CLOSED_WINDOW = "83000000-0000-4000-8000-0000000000c2";

function createWorld(providerOptions: FakeProviderOptions = {}) {
  const fixture = createFixture();
  const provider = fakeProvider(providerOptions);
  const state: WorldState = {
    thread: { mode: "chat", providerInstanceId, modelId },
    standing: undefined,
    harnessPaused: false,
    providerPolicy: undefined,
    spanRefusal: undefined,
    harnessDraining: false,
    turnRunning: false,
    modeEnabled: true,
    providerAvailable: true,
    driverThrows: false,
    ownership: "host",
    conversation,
    provider: providerInstance(),
    readThrows: false,
    background: true,
  };
  const reads = { drivers: 0, conversations: 0, spendAdmissions: 0, spendSnapshots: 0 };
  const announced: Array<{ readonly threadId: string; readonly compaction: unknown }> = [];
  const capacity = makeProviderCapacityScheduler({
    now: () => Date.parse(now),
    random: () => 0,
    maxRetryJitterMs: 1_000,
    ambiguousReservationTtlMs: 60_000,
  });
  const spend = new SpendCeilingService({
    connection: fixture.connection,
    journal: fixture.journal,
    clock: () => now,
    uuid: fixture.uuid,
    threadExists: () => true,
    projectExists: () => true,
  });
  const threadsFor = () => ({
    read: () => {
      if (state.readThrows) throw new Error("The thread store is unavailable.");
      return state.thread;
    },
    turnRunning: () => state.turnRunning,
    turnRefusal: () => state.standing,
    conversation: () => {
      reads.conversations += 1;
      return state.conversation;
    },
    conversationForCompaction: async () =>
      state.conversationForCompaction === undefined
        ? state.conversation
        : await state.conversationForCompaction(),
    scratchRoot: async () => "/tmp/octant-session-compaction/thread",
    settled: (threadId: string, compaction: unknown) => {
      announced.push({ threadId, compaction });
    },
  });
  const service = new SessionCompactionService({
    harness: fixture.harness,
    threads: { "thread.text": threadsFor(), "thread.folder": threadsFor() },
    modeEnabled: () => state.modeEnabled,
    windowOpen: (windowId) => String(windowId) !== CLOSED_WINDOW,
    conversationOwner: () => (state.ownership === "provider" ? "runtime" : "host"),
    providerFacts: () => ({ provider: state.provider }),
    modelRule: () =>
      isProviderAllowedByProjectPolicy(
        state.providerPolicy === undefined ? {} : { providerPolicy: state.providerPolicy },
        state.provider,
      )
        ? state.spanRefusal
        : { message: PROJECT_MODEL_REFUSAL },
    harnessAdmission: () =>
      state.harnessDraining ? "draining" : state.harnessPaused ? "paused" : "admitted",
    availableDriver: () => {
      reads.drivers += 1;
      if (state.driverThrows) throw new Error("Provider driver is not effective.");
      if (!state.providerAvailable) return undefined;
      return state.ownership === "provider"
        ? { ...provider.driver, conversationOwnership: "provider" }
        : provider.driver;
    },
    capacity,
    spendCeiling: {
      admit: (input) => {
        reads.spendAdmissions += 1;
        return spend.admit(input);
      },
      settle: (input) => spend.settle(input),
      snapshot: (input) => {
        reads.spendSnapshots += 1;
        return spend.snapshot(input);
      },
    },
    backgroundCompaction: () => state.background,
    uuid: fixture.uuid,
    summaryTimeoutMs: 100,
    summaryShutdownTimeoutMs: 50,
  });
  return {
    fixture,
    path: fixture.path,
    harness: fixture.harness,
    provider,
    state,
    reads,
    announced,
    capacity,
    spend,
    service,
    close: () => fixture.connection.close(),
  };
}

function planSession(
  world: { readonly harness: ContextHarnessService },
  target: ContextSubjectRef = subject,
): void {
  world.harness.planTurn({
    subject: target,
    displayLabel: "Signing keys",
    requestShape: "chat-turn",
    modelLimitObservations: [modelLimits()],
    serviceLimits: serviceLimits(),
    entries: [
      currentRequest(100),
      conversationEntry("m1", 100),
      conversationEntry("m2", 100),
      conversationEntry("m3", 100),
      conversationEntry("m4", 100),
    ],
    reserves: { response: 200, reasoning: 50, framing: 50, variance: 50, safety: 50 },
    watchHeadroomTokens: 100,
    capabilityCatalog: {
      entries: [],
      epoch: deriveCatalogEpoch({
        entries: [],
        activeFacts: { providerInstanceId, activeScope },
        invalidationFacts: [],
      }),
    },
    capabilityRequest: {
      providerInstanceId,
      activeScope,
      nativeToolSearch: "unsupported",
      taskKeywords: [],
      explicitSelections: [],
    },
  });
}

function command(target: ContextSubjectRef = subject) {
  return { kind: "compact-session", subject: target, compactionId } as const;
}

/** A usage report's own cost fields, as the harness and some providers send them. */
interface ReportedCost {
  readonly costUsd?: number;
  readonly estimatedCostUsd?: number | null;
}

/** What the compactions cost, as the ledger holds it. */
function compactionCosts(connection: ReturnType<typeof createFixture>["connection"]) {
  return connection
    .prepare(
      `SELECT cost_usd_micros, cost_kind FROM usage_record_projection
       WHERE request_shape = 'context-compaction' ORDER BY last_sequence ASC`,
    )
    .all();
}

function reportedCompactionUsage(
  connection: ReturnType<typeof createFixture>["connection"],
): ReadonlyArray<{ readonly input_tokens: number; readonly output_tokens: number }> {
  return connection
    .prepare(
      `SELECT input_tokens, output_tokens FROM usage_record_projection
       WHERE request_shape = 'context-compaction' ORDER BY last_sequence ASC`,
    )
    .all() as ReadonlyArray<{ readonly input_tokens: number; readonly output_tokens: number }>;
}

function refusalOf(
  start: () => SessionCompactionStart,
): ContextCompactionRefusalReason | undefined {
  const result = start();
  return result.kind === "compaction-refused" ? result.reason : undefined;
}

function message(
  referenceId: string,
  role: "user" | "assistant",
  exchangeKey: string,
  content: string,
): SessionConversationMessage {
  return { source: { kind: "message", referenceId }, role, exchangeKey, content };
}

let entrySequence = 0;

function conversationEntry(referenceId: string, tokens: number) {
  return decodeContextEntry({
    id: `82000000-0000-4000-8000-${String(500 + entrySequence++).padStart(12, "0")}`,
    source: { kind: "message", referenceId },
    category: "conversation",
    label: "Earlier conversation",
    eligibility: { providerInstanceId, status: "eligible", reason: "selected-provider" },
    posture: "compressible",
    retention: "active",
    priority: 10,
    originalSize: tokens,
    includedSize: tokens,
    tokens: { kind: "known", tokens, accuracy: "exact-tokenizer" },
    state: "included",
    introducedAtTurn: 1,
    reuseCount: 0,
    preview: { redacted: true, label: "History hidden" },
  });
}

function currentRequest(tokens: number) {
  return decodeContextEntry({
    id: `82000000-0000-4000-8000-${String(500 + entrySequence++).padStart(12, "0")}`,
    source: { kind: "message", referenceId: "m5" },
    category: "current-request",
    label: "Current request",
    eligibility: { providerInstanceId, status: "eligible", reason: "selected-provider" },
    posture: "required",
    retention: "active",
    priority: 100,
    originalSize: tokens,
    includedSize: tokens,
    tokens: { kind: "known", tokens, accuracy: "exact-tokenizer" },
    state: "included",
    introducedAtTurn: 1,
    reuseCount: 0,
    preview: { redacted: true, label: "Request hidden" },
  });
}

function modelLimits() {
  return decodeModelContextLimits({
    providerInstanceId,
    modelId,
    contextWindow: 1_000,
    maxOutput: 200,
    extendedContext: { kind: "unavailable" },
    reasoning: "included",
    compaction: "manual",
    tokenizer: { kind: "exact", id: "fixture" },
    source: "runtime-reported",
    confidence: "high",
    conflicts: [],
    verifiedAt: now,
  });
}

function serviceLimits() {
  return decodeProviderServiceLimits({
    providerInstanceId,
    scope: "provider-instance",
    requests: { status: "unavailable" },
    tokens: { status: "unavailable" },
    concurrency: { status: "available", limit: 2, remaining: 2 },
    retry: { status: "inactive" },
    quota: "unknown",
    source: "runtime-reported",
    confidence: "medium",
    updatedAt: now,
  });
}

interface FakeProviderOptions {
  readonly outputTokens?: number;
  /** What the usage report says the request cost. */
  readonly cost?: ReportedCost;
  /** Accepts the prompt and never answers. */
  readonly wedge?: boolean;
  readonly failAcquire?: boolean;
  /** Runs when the summary prompt is sent, before the provider answers. */
  readonly onSend?: () => void;
}

/** A summary provider that answers one prompt with a fixed summary and usage report. */
function fakeProvider(options: FakeProviderOptions) {
  const recorded = {
    sends: 0,
    prompt: "",
    materials: [] as ReadonlyArray<string>,
    started: undefined as object | undefined,
    sentTools: undefined as ReadonlyArray<unknown> | undefined,
  };
  const queue = Effect.runSync(Queue.unbounded<never>());
  const connection = {
    subscribe: Effect.succeed(Stream.fromQueue(queue)),
    start: (input: { readonly sessionId: string }) => {
      recorded.started = input;
      return Effect.succeed({ sessionId: input.sessionId });
    },
    send: (input: {
      readonly sessionId: string;
      readonly prompt: string;
      readonly tools: ReadonlyArray<unknown>;
    }) =>
      Effect.suspend(() => {
        recorded.sends += 1;
        recorded.prompt = input.prompt;
        recorded.sentTools = input.tools;
        recorded.materials = input.prompt
          .split("\n")
          .filter((line) => /^(User|Assistant): /.test(line));
        options.onSend?.();
        if (options.wedge === true) return Effect.void;
        return Effect.gen(function* () {
          yield* Queue.offer(queue, {
            kind: "text-delta",
            sessionId: input.sessionId,
            text: "The signing key rotates first.",
          } as never);
          yield* Queue.offer(queue, {
            kind: "usage",
            sessionId: input.sessionId,
            inputTokens: 40,
            outputTokens: options.outputTokens ?? 12,
            ...options.cost,
          } as never);
          yield* Queue.offer(queue, { kind: "completed", sessionId: input.sessionId } as never);
        });
      }),
    interrupt: () => Effect.void,
    stop: () => Effect.void,
    answerApproval: () => Effect.void,
    answerUserInput: () => Effect.void,
    answerTool: () => Effect.void,
  };
  const driver = {
    acquire: () =>
      options.failAcquire === true
        ? Effect.fail({ _tag: "ProviderFailure", message: "Connection refused." })
        : Effect.succeed(connection),
  } as unknown as ProviderDriver;
  return {
    driver,
    get sends() {
      return recorded.sends;
    },
    get prompt() {
      return recorded.prompt;
    },
    get materials() {
      return recorded.materials;
    },
    get started() {
      return recorded.started;
    },
    get sentTools() {
      return recorded.sentTools;
    },
  };
}

const windowId = "82000000-0000-4000-8000-0000000000e1" as WindowId;
const projectId = "82000000-0000-4000-8000-0000000000aa";
const runtimeSession = {
  acquire: {
    instanceId: providerInstanceId,
    projectRoot: "/tmp/octant-session-compaction",
    mode: "chat",
  },
  resume: {
    sessionId: decodeProviderSessionId("82000000-0000-4000-8000-0000000000e2"),
    resumeCursor: { driverKind: "codex", value: "thread-1" },
    executionPolicy: "approval-gated",
    modelId,
    tools: [],
  },
} as const satisfies {
  readonly acquire: ProviderAcquireInput;
  readonly resume: ProviderSessionResume;
};

interface RuntimeWorldState {
  thread: SessionCompactionThread | undefined;
  turnRunning: boolean;
  modeEnabled: boolean;
  providerAvailable: boolean;
  support: "supported" | "unsupported" | "unavailable" | undefined;
  hasSession: boolean;
  occupancy: { readonly tokens: number; readonly observedAt: string } | undefined;
  model?: ProviderModel;
}

type RuntimeWorld = ReturnType<typeof createRuntimeWorld>;

function codexInstance() {
  return decodeProviderInstance({
    id: providerInstanceId,
    displayName: "Codex",
    driverKind: "codex",
    configuration: { kind: "codex-cli", binaryPath: "/missing/codex" },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

/** A thread whose runtime keeps its session, on a fake runtime connection. */
function createRuntimeWorld(
  runtimeOptions: FakeRuntimeOptions = {},
  kind: "thread.text" | "thread.checkout" = "thread.text",
  readConversation: () => ReadonlyArray<SessionConversationMessage> = () => conversation,
  serviceOptions: Partial<SessionCompactionOptions> = {},
) {
  const fixture = createFixture();
  const runtime = fakeRuntime(runtimeOptions);
  const state: RuntimeWorldState = {
    thread: { mode: "chat", providerInstanceId, modelId },
    turnRunning: false,
    modeEnabled: true,
    providerAvailable: true,
    support: "supported",
    hasSession: true,
    // Reported before anything in these tests compacts the session.
    occupancy: { tokens: 1_200, observedAt: "2026-07-18T20:00:00.000Z" },
  };
  const released: Array<string> = [];
  const opened: Array<WindowId | undefined> = [];
  const announced: Array<{ readonly threadId: string; readonly compaction: unknown }> = [];
  const capacity = makeProviderCapacityScheduler({
    now: () => Date.parse(now),
    random: () => 0,
    maxRetryJitterMs: 1_000,
    ambiguousReservationTtlMs: 60_000,
  });
  const spend = new SpendCeilingService({
    connection: fixture.connection,
    journal: fixture.journal,
    clock: () => now,
    uuid: fixture.uuid,
    threadExists: () => true,
    projectExists: () => true,
  });
  const service = new SessionCompactionService({
    harness: fixture.harness,
    threads: {
      [kind]: {
        read: () => state.thread,
        turnRunning: () => state.turnRunning,
        settled: (threadId: string, compaction: unknown) => {
          announced.push({ threadId, compaction });
        },
        conversation: readConversation,
        scratchRoot: async () => "/tmp/octant-scratch",
        releaseScratchRoot: async (threadId: string) => {
          released.push(threadId);
        },
        runtimeSessions: {
          exists: () => state.hasSession,
          ...(kind === "thread.checkout" ? { occupancy: () => state.occupancy } : {}),
          open: async (_threadId: string, window: WindowId | undefined) => {
            opened.push(window);
            return runtimeSession;
          },
        },
      },
    },
    modeEnabled: () => state.modeEnabled,
    conversationOwner: () => "runtime",
    runtimeCompaction: () => state.support,
    modelRule: () => undefined,
    providerFacts: () => ({
      provider: codexInstance(),
      ...(state.model === undefined ? {} : { model: state.model }),
    }),
    availableDriver: () => (state.providerAvailable ? runtime.driver : undefined),
    capacity,
    spendCeiling: spend,
    uuid: fixture.uuid,
    runtimeTimeoutMs: 50,
    runtimeShutdownTimeoutMs: 50,
    runtimeSettleGraceMs: 50,
    ...serviceOptions,
  });
  return {
    fixture,
    path: fixture.path,
    harness: fixture.harness,
    runtime,
    state,
    released,
    opened,
    announced,
    capacity,
    spend,
    service,
    close: () => fixture.connection.close(),
  };
}

interface FakeRuntimeOptions {
  /** How the runtime answers; a plain compaction when absent. */
  readonly answer?: ProviderSessionCompaction;
  /** Takes the request and never answers. */
  readonly hang?: boolean;
  /**
   * Ends a running compaction when interrupted, as Codex does with the turn it
   * runs one as. Otherwise an interrupt with no turn in flight is refused.
   */
  readonly interruptible?: boolean;
  readonly resumeFails?: boolean;
  /** The connection fails the request instead of answering it. */
  readonly compactFails?: boolean;
  /** Reported on the session before the run that carried the compaction closes. */
  readonly usage?: { readonly inputTokens: number; readonly outputTokens: number } & ReportedCost;
  /** Runs when the runtime is asked, before it answers. */
  readonly onCompact?: () => void;
  /** What the runtime answers when the host asks it for a handover summary. */
  readonly handover?: string;
  /** What that request's usage report says it cost. */
  readonly handoverCost?: ReportedCost;
}

/** A runtime connection whose session compacts the way its options say. */
function fakeRuntime(options: FakeRuntimeOptions) {
  const recorded = {
    acquired: [] as Array<unknown>,
    resumed: [] as Array<unknown>,
    compactions: [] as Array<string>,
    stops: 0,
    /** Interrupts and stops, in the order they reached the session. */
    endings: [] as Array<"interrupt" | "stop">,
  };
  const queue = Effect.runSync(Queue.unbounded<never>());
  const handoverPrompts: Array<string> = [];
  const connection = {
    subscribe: Effect.succeed(Stream.fromQueue(queue)),
    // Only a handover summary starts a session of its own.
    start: (input: { readonly sessionId: string }) =>
      options.handover === undefined
        ? Effect.fail({ category: "protocol", message: "A compaction never starts a session." })
        : Effect.succeed({ sessionId: input.sessionId }),
    resume: (input: ProviderSessionResume) =>
      Effect.suspend(() => {
        recorded.resumed.push(input);
        return options.resumeFails === true
          ? Effect.fail({ category: "unavailable", message: "The session is gone." })
          : Effect.succeed({ sessionId: input.sessionId, resumeCursor: input.resumeCursor });
      }),
    send: (input: { readonly sessionId: string; readonly prompt: string }) =>
      Effect.gen(function* () {
        if (options.handover === undefined) return;
        handoverPrompts.push(input.prompt);
        yield* Queue.offer(queue, {
          kind: "text-delta",
          sessionId: input.sessionId,
          text: options.handover,
        } as never);
        yield* Queue.offer(queue, {
          kind: "usage",
          sessionId: input.sessionId,
          inputTokens: 30,
          outputTokens: 10,
          ...options.handoverCost,
        } as never);
        yield* Queue.offer(queue, { kind: "completed", sessionId: input.sessionId } as never);
      }),
    compact: (input: { readonly sessionId: string; readonly compactionId: string }) =>
      Effect.suspend(() => {
        recorded.compactions.push(input.compactionId);
        options.onCompact?.();
        if (options.compactFails === true) {
          return Effect.fail({ category: "protocol", message: "The runtime went away." });
        }
        if (options.hang === true) return Effect.never;
        return Effect.gen(function* () {
          if (options.usage !== undefined) {
            yield* Queue.offer(queue, {
              kind: "usage",
              sessionId: input.sessionId,
              ...options.usage,
            } as never);
          }
          yield* Queue.offer(queue, { kind: "completed", sessionId: input.sessionId } as never);
          return options.answer ?? ({ kind: "compacted" } as const);
        });
      }),
    interrupt: (sessionId: string) =>
      Effect.suspend(() => {
        recorded.endings.push("interrupt");
        if (options.interruptible !== true || recorded.compactions.length === 0) {
          return Effect.fail({ category: "protocol", message: "No turn is running." });
        }
        return Queue.offer(queue, { kind: "interrupted", sessionId } as never);
      }),
    stop: () =>
      Effect.sync(() => {
        recorded.stops += 1;
        recorded.endings.push("stop");
      }),
    answerApproval: () => Effect.void,
    answerUserInput: () => Effect.void,
    answerTool: () => Effect.void,
  };
  const driver = {
    conversationOwnership: "provider",
    acquire: (input: ProviderAcquireInput) =>
      Effect.sync(() => {
        recorded.acquired.push(input);
        return connection;
      }),
  } as unknown as ProviderDriver;
  return {
    driver,
    handoverPrompts,
    acquired: recorded.acquired,
    resumed: recorded.resumed,
    compactions: recorded.compactions,
    endings: recorded.endings,
    get stops() {
      return recorded.stops;
    },
  };
}
