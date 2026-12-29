import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGENT_LOCAL_CLI_CALLER_ID,
  AGENT_MUTATION_RECEIPT_AGGREGATE,
  AGENT_MUTATION_RECEIPT_CAP_PER_CALLER,
  DEFAULT_AGENT_GRANT_LIMITS,
  type AgentAccessResult,
  type AgentGrantScope,
} from "@octant/contracts";
import {
  AGENT_MUTATION_RECEIPT_ACTIVE_TTL_MS,
  AGENT_MUTATION_RECEIPT_GRACE_TTL_MS,
} from "@octant/domain";
import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { AGENT_ACCESS_LOCAL_ACTOR, AgentAccessService } from "./agentAccessService";
import { AgentMutationReceiptService } from "./agentMutationReceiptService";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const codeProject = "20000000-0000-4000-8000-000000000001";
const workProject = "20000000-0000-4000-8000-000000000002";
const hostId = "30000000-0000-4000-8000-000000000001";
const origin = "https://192.168.1.20:8443";
const pin = `sha256-${"A".repeat(43)}`;

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function createdGrantId(result: AgentAccessResult): string {
  if (result.kind !== "grant") throw new Error(`Expected grant, got ${result.kind}`);
  return String(result.grant.grant.grantId);
}

function makeScope(overrides: Partial<AgentGrantScope> = {}): AgentGrantScope {
  return {
    projects: [codeProject as never, workProject as never],
    modes: ["chat", "work", "code"],
    highestLevel: "ask-first",
    threads: "own",
    tools: ["start_work", "send_message", "read_thread"],
    limits: { ...DEFAULT_AGENT_GRANT_LIMITS, runningTurns: 2, turnsPerDay: 5 },
    direct: false,
    ...overrides,
  };
}

function openFixture() {
  const directory = mkdtempSync(join(tmpdir(), "octant-mutation-receipts-"));
  directories.push(directory);
  const dbPath = join(directory, "store.sqlite3");
  const clock = { now: Date.parse("2026-11-11T10:00:00.000Z") };
  const open = () => {
    const connection = openSqlite(dbPath);
    applyMigrations(connection, MIGRATIONS, () => new Date(clock.now).toISOString());
    const runtime = createPhase1RuntimeRegistries();
    const journal = new Journal({
      connection,
      registry: runtime.events,
      projections: runtime.projections,
      clock: () => new Date(clock.now).toISOString(),
    });
    const access = new AgentAccessService({
      connection,
      journal,
      uuid: randomUUID,
      now: () => clock.now,
      listener: () => ({ origin, pin, hostId }),
      projectType: (id) => (id === codeProject ? "code" : id === workProject ? "work" : undefined),
    });
    const receipts = new AgentMutationReceiptService({
      connection,
      journal,
      access,
      uuid: randomUUID,
      now: () => clock.now,
    });
    return { connection, runtime, journal, access, receipts };
  };
  return { open, clock, dbPath };
}

function seedThreadCreated(
  connection: SqliteConnection,
  mode: "chat" | "work" | "code",
  threadId: string,
  at: string,
): void {
  const stream =
    mode === "chat" ? "thread.text" : mode === "work" ? "thread.folder" : "thread.checkout";
  connection
    .prepare(
      `INSERT INTO event_journal
         (event_id, stream, aggregate_id, aggregate_version, event_name, event_version,
          host_id, correlation_id, actor_kind, actor_id, occurred_at, payload_json)
       VALUES (?, ?, ?, 1, 'thread.created@1', 1, 'local', ?, 'system', ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      stream,
      threadId,
      randomUUID(),
      "00000000-0000-4000-8000-000000000000",
      at,
      JSON.stringify({ kind: "thread-created", thread: { id: threadId } }),
    );
}

function seedTurnAccepted(
  connection: SqliteConnection,
  mode: "chat" | "work" | "code",
  threadId: string,
  plannedTurnId: string,
  at: string,
): void {
  if (mode === "chat") {
    connection
      .prepare(
        `INSERT INTO event_journal
           (event_id, stream, aggregate_id, aggregate_version, event_name, event_version,
            host_id, correlation_id, actor_kind, actor_id, occurred_at, payload_json)
         VALUES (?, 'thread.text', ?, 2, 'thread.text.turn-created@1', 1, 'local', ?, 'system', ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        threadId,
        randomUUID(),
        "00000000-0000-4000-8000-000000000000",
        at,
        JSON.stringify({
          kind: "turn-created",
          turn: { id: randomUUID(), threadId, submissionId: plannedTurnId },
        }),
      );
    return;
  }
  if (mode === "work") {
    connection
      .prepare(
        `INSERT INTO event_journal
           (event_id, stream, aggregate_id, aggregate_version, event_name, event_version,
            host_id, correlation_id, actor_kind, actor_id, occurred_at, payload_json)
         VALUES (?, ?, ?, 1, 'thread.folder.turn-accepted@1', 1, 'local', ?, 'system', ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        THREAD_PROTOCOL.folderTurn,
        plannedTurnId,
        randomUUID(),
        "00000000-0000-4000-8000-000000000000",
        at,
        JSON.stringify({
          kind: "turn-accepted",
          requestId: plannedTurnId,
          threadId,
          turnId: plannedTurnId,
        }),
      );
    return;
  }
  connection
    .prepare(
      `INSERT INTO event_journal
         (event_id, stream, aggregate_id, aggregate_version, event_name, event_version,
          host_id, correlation_id, actor_kind, actor_id, occurred_at, payload_json)
       VALUES (?, ?, ?, 1, 'thread.checkout.operation-event-recorded@1', 1, 'local', ?, 'system', ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      THREAD_PROTOCOL.checkoutOperation,
      plannedTurnId,
      randomUUID(),
      "00000000-0000-4000-8000-000000000000",
      at,
      JSON.stringify({
        threadId,
        operationId: plannedTurnId,
        event: { kind: "conversation-turn-started" },
      }),
    );
}

describe("AgentMutationReceiptService", () => {
  it("atomically claims, settles, refunds on deterministic rejection, keeps charge on unconfirmed, and rebuilds identically from the journal", () => {
    const fixture = openFixture();
    const { connection, runtime, access, receipts } = fixture.open();
    try {
      const grantId = createdGrantId(
        access.execute(
          {
            kind: "create",
            draft: {
              name: "Budget bot",
              scope: makeScope({
                limits: { runningTurns: 1, turnsPerDay: 2, requestsPerMinute: 60 },
              }),
              days: 30,
            },
          },
          AGENT_ACCESS_LOCAL_ACTOR,
        ),
      );
      const callerId = `grant:${grantId}`;

      // Claim 1 reserves both runningTurns (1/1) and turnsPerDay (1/2).
      const thread1 = randomUUID();
      const turn1 = randomUUID();
      const c1 = receipts.claim({
        callerId,
        toolName: "start_work",
        keyDigest: sha256("key-claim-0001"),
        payloadDigest: sha256("payload-1"),
        threadId: thread1,
        plannedTurnId: turn1,
        mode: "code",
        projectId: codeProject,
      });
      expect(c1.kind).toBe("claimed");

      // Concurrent different key fails runningTurns limit without creating a receipt.
      const cBlocked = receipts.claim({
        callerId,
        toolName: "start_work",
        keyDigest: sha256("key-claim-blocked"),
        payloadDigest: sha256("payload-blocked"),
        threadId: randomUUID(),
        plannedTurnId: randomUUID(),
        mode: "code",
        projectId: codeProject,
      });
      expect(cBlocked).toMatchObject({
        kind: "refused",
        category: "rate-limited",
        refusalCode: "running-turns-limit",
      });

      // Same key with different payload returns conflict immediately without spending budget.
      const cConflict = receipts.claim({
        callerId,
        toolName: "start_work",
        keyDigest: sha256("key-claim-0001"),
        payloadDigest: sha256("different-payload"),
        threadId: randomUUID(),
        plannedTurnId: randomUUID(),
        mode: "code",
        projectId: codeProject,
      });
      expect(cConflict).toMatchObject({
        kind: "refused",
        category: "conflict",
        refusalCode: "idempotency-key-conflict",
      });

      // Deterministic rejection with budgetRefunded: true refunds BOTH concurrency hold and daily budget!
      const s1 = receipts.settle({
        callerId,
        toolName: "start_work",
        keyDigest: sha256("key-claim-0001"),
        outcome: "rejected",
        threadId: thread1,
        mode: "code",
        errorCategory: "invalid-argument",
        refusalCode: "checkout-branch-required",
        budgetRefunded: true,
      });
      expect(s1).toMatchObject({
        outcome: "rejected",
        refusalCode: "checkout-branch-required",
        budgetRefunded: true,
      });
      expect(access.list()[0]?.turnsToday).toBe(0);

      // Now we still have all 2/2 daily turns available.
      const thread2 = randomUUID();
      const turn2 = randomUUID();
      expect(
        receipts.claim({
          callerId,
          toolName: "start_work",
          keyDigest: sha256("key-claim-0002"),
          payloadDigest: sha256("payload-2"),
          threadId: thread2,
          plannedTurnId: turn2,
          mode: "code",
          projectId: codeProject,
        }).kind,
      ).toBe("claimed");
      receipts.settle({
        callerId,
        toolName: "start_work",
        keyDigest: sha256("key-claim-0002"),
        outcome: "unconfirmed",
        threadId: thread2,
        mode: "code",
        errorCategory: "unconfirmed",
        refusalCode: "dispatch-unconfirmed",
      });
      // Unconfirmed keeps the daily budget charged (1/2) while releasing the pending hold.
      expect(access.list()[0]?.turnsToday).toBe(1);

      // Claim 3 takes the 2nd daily turn and settles accepted.
      const thread3 = randomUUID();
      const turn3 = randomUUID();
      expect(
        receipts.claim({
          callerId,
          toolName: "start_work",
          keyDigest: sha256("key-claim-0003"),
          payloadDigest: sha256("payload-3"),
          threadId: thread3,
          plannedTurnId: turn3,
          mode: "code",
          projectId: codeProject,
        }).kind,
      ).toBe("claimed");
      receipts.settle({
        callerId,
        toolName: "start_work",
        keyDigest: sha256("key-claim-0003"),
        outcome: "accepted",
        threadId: thread3,
        mode: "code",
        turnId: turn3,
      });
      expect(access.list()[0]?.turnsToday).toBe(2);

      // Claim 4 hits daily budget limit (2/2) cleanly.
      expect(
        receipts.claim({
          callerId,
          toolName: "start_work",
          keyDigest: sha256("key-claim-0004"),
          payloadDigest: sha256("payload-4"),
          threadId: randomUUID(),
          plannedTurnId: randomUUID(),
          mode: "code",
          projectId: codeProject,
        }),
      ).toMatchObject({
        kind: "refused",
        category: "rate-limited",
        refusalCode: "turn-budget-exceeded",
      });

      // Full SQLite projection rebuild from event_journal produces identical rows.
      const beforeRows = connection
        .prepare("SELECT * FROM agent_mutation_receipts ORDER BY caller_id, tool_name, key_digest")
        .all();
      const agentAccessProjection = runtime.projections
        .all()
        .find((projection) => projection.name === "agent-access");
      if (agentAccessProjection === undefined) throw new Error("Missing agent-access projection.");
      agentAccessProjection.reset(connection);
      expect(connection.prepare("SELECT count(*) AS n FROM agent_mutation_receipts").get()).toEqual(
        { n: 0 },
      );
      const journalRows = connection
        .prepare("SELECT * FROM event_journal ORDER BY global_sequence ASC")
        .all() as ReadonlyArray<Record<string, unknown>>;
      for (const row of journalRows) {
        agentAccessProjection.apply(connection, {
          globalSequence: Number(row["global_sequence"]) as never,
          eventId: String(row["event_id"]) as never,
          aggregateType: String(row["stream"]) as never,
          aggregateId: String(row["aggregate_id"]) as never,
          aggregateVersion: Number(row["aggregate_version"]) as never,
          eventName: String(row["event_name"]) as never,
          eventVersion: Number(row["event_version"]) as never,
          hostId: String(row["host_id"]) as never,
          correlationId: String(row["correlation_id"]) as never,
          actor: {
            kind: String(row["actor_kind"]) as "system",
            actorId: String(row["actor_id"]) as never,
          },
          occurredAt: String(row["occurred_at"]) as never,
          payload: JSON.parse(String(row["payload_json"])),
        });
      }
      const afterRows = connection
        .prepare("SELECT * FROM agent_mutation_receipts ORDER BY caller_id, tool_name, key_digest")
        .all();
      expect(afterRows).toEqual(beforeRows);

      // Verify zero raw prompts, paths, or error text exist in the journal for agent-mutation-receipt.
      const receiptJournalRows = connection
        .prepare("SELECT payload_json FROM event_journal WHERE stream = ?")
        .all(AGENT_MUTATION_RECEIPT_AGGREGATE) as ReadonlyArray<{ readonly payload_json: string }>;
      expect(receiptJournalRows.length).toBeGreaterThan(0);
      for (const row of receiptJournalRows) {
        const parsed = JSON.parse(row.payload_json) as Record<string, unknown>;
        expect(parsed["prompt"]).toBeUndefined();
        expect(parsed["errorMessage"]).toBeUndefined();
        expect(parsed["folder"]).toBeUndefined();
        expect(parsed["idempotencyKey"]).toBeUndefined();
      }
    } finally {
      connection.close();
    }
  });

  it("executes every row of the deterministic crash recovery matrix across Chat, Work, and Code on restart", () => {
    const fixture = openFixture();
    const first = fixture.open();
    const grantId = createdGrantId(
      first.access.execute(
        {
          kind: "create",
          draft: {
            name: "Crash bot",
            scope: makeScope({
              limits: { runningTurns: 8, turnsPerDay: 10, requestsPerMinute: 60 },
            }),
            days: 30,
          },
        },
        AGENT_ACCESS_LOCAL_ACTOR,
      ),
    );
    const callerId = `grant:${grantId}`;
    const at = new Date(fixture.clock.now).toISOString();

    // Row 1: pending start_work, neither thread nor turn exists -> rejected + budgetRefunded
    const tBeforeCreate = randomUUID();
    const turnBeforeCreate = randomUUID();
    expect(
      first.receipts.claim({
        callerId,
        toolName: "start_work",
        keyDigest: sha256("crash-before-create"),
        payloadDigest: sha256("p1"),
        threadId: tBeforeCreate,
        plannedTurnId: turnBeforeCreate,
        mode: "chat",
      }).kind,
    ).toBe("claimed");

    // Row 2: pending start_work, thread exists, turn absent -> unconfirmed (budget kept)
    const tAfterCreate = randomUUID();
    const turnAfterCreate = randomUUID();
    expect(
      first.receipts.claim({
        callerId,
        toolName: "start_work",
        keyDigest: sha256("crash-after-create"),
        payloadDigest: sha256("p2"),
        threadId: tAfterCreate,
        plannedTurnId: turnAfterCreate,
        mode: "work",
        projectId: workProject,
      }).kind,
    ).toBe("claimed");
    seedThreadCreated(first.connection, "work", tAfterCreate, at);

    // Row 3a: pending start_work (Chat), turn exists -> accepted + attribution ensured
    const tChatAccepted = randomUUID();
    const turnChatAccepted = randomUUID();
    expect(
      first.receipts.claim({
        callerId,
        toolName: "start_work",
        keyDigest: sha256("crash-chat-accepted"),
        payloadDigest: sha256("p3"),
        threadId: tChatAccepted,
        plannedTurnId: turnChatAccepted,
        mode: "chat",
      }).kind,
    ).toBe("claimed");
    seedThreadCreated(first.connection, "chat", tChatAccepted, at);
    seedTurnAccepted(first.connection, "chat", tChatAccepted, turnChatAccepted, at);

    // Row 3b: pending send_message (Code), turn exists -> accepted + turn attribution ensured
    const tCodeAccepted = randomUUID();
    const turnCodeAccepted = randomUUID();
    seedThreadCreated(first.connection, "code", tCodeAccepted, at);
    expect(
      first.receipts.claim({
        callerId,
        toolName: "send_message",
        keyDigest: sha256("crash-code-accepted"),
        payloadDigest: sha256("p4"),
        threadId: tCodeAccepted,
        plannedTurnId: turnCodeAccepted,
        mode: "code",
        projectId: codeProject,
      }).kind,
    ).toBe("claimed");
    seedTurnAccepted(first.connection, "code", tCodeAccepted, turnCodeAccepted, at);

    // Row 4: pending send_message (Work), turn absent -> unconfirmed (budget kept)
    const tWorkSendMissing = randomUUID();
    const turnWorkSendMissing = randomUUID();
    seedThreadCreated(first.connection, "work", tWorkSendMissing, at);
    expect(
      first.receipts.claim({
        callerId,
        toolName: "send_message",
        keyDigest: sha256("crash-work-send-missing"),
        payloadDigest: sha256("p5"),
        threadId: tWorkSendMissing,
        plannedTurnId: turnWorkSendMissing,
        mode: "work",
        projectId: workProject,
      }).kind,
    ).toBe("claimed");

    first.connection.close();

    // Simulate host restart on the same SQLite store.
    const restarted = fixture.open();
    try {
      restarted.receipts.recoverPendingOnStartup();

      const r1 = restarted.receipts.read(callerId, "start_work", sha256("crash-before-create"));
      expect(r1).toMatchObject({
        outcome: "rejected",
        errorCategory: "unavailable",
        refusalCode: "interrupted-before-create",
        budgetRefunded: true,
      });

      const r2 = restarted.receipts.read(callerId, "start_work", sha256("crash-after-create"));
      expect(r2).toMatchObject({
        outcome: "unconfirmed",
        errorCategory: "unconfirmed",
        refusalCode: "dispatch-unconfirmed",
        budgetRefunded: false,
      });

      const r3a = restarted.receipts.read(callerId, "start_work", sha256("crash-chat-accepted"));
      expect(r3a).toMatchObject({
        outcome: "accepted",
        turnId: turnChatAccepted,
        budgetRefunded: false,
      });
      expect(restarted.access.threadOwner(tChatAccepted)?.grantId).toBe(grantId);
      expect(
        restarted.access
          .turnAttributions()
          .some((t) => t.threadId === tChatAccepted && String(t.turnKey) === turnChatAccepted),
      ).toBe(true);

      const r3b = restarted.receipts.read(callerId, "send_message", sha256("crash-code-accepted"));
      expect(r3b).toMatchObject({
        outcome: "accepted",
        turnId: turnCodeAccepted,
        budgetRefunded: false,
      });
      expect(
        restarted.access
          .turnAttributions()
          .some((t) => t.threadId === tCodeAccepted && String(t.turnKey) === turnCodeAccepted),
      ).toBe(true);

      const r4 = restarted.receipts.read(
        callerId,
        "send_message",
        sha256("crash-work-send-missing"),
      );
      expect(r4).toMatchObject({
        outcome: "unconfirmed",
        errorCategory: "unconfirmed",
        refusalCode: "dispatch-unconfirmed",
        budgetRefunded: false,
      });

      // 4 of 5 claims stayed charged (r1 refunded; r2, r3a, r3b, r4 stayed charged).
      expect(restarted.access.list()[0]?.turnsToday).toBe(4);
    } finally {
      restarted.connection.close();
    }
  });

  it("enforces cross-grant and local-cli isolation, expiry grace window, and non-evicting 512 capacity cap", () => {
    const fixture = openFixture();
    const { connection, access, receipts } = fixture.open();
    try {
      const grantA = createdGrantId(
        access.execute(
          {
            kind: "create",
            draft: {
              name: "Grant A",
              scope: makeScope({
                limits: { runningTurns: 8, turnsPerDay: 1_000, requestsPerMinute: 600 },
              }),
              days: 30,
            },
          },
          AGENT_ACCESS_LOCAL_ACTOR,
        ),
      );
      const grantB = createdGrantId(
        access.execute(
          {
            kind: "create",
            draft: {
              name: "Grant B",
              scope: makeScope({
                limits: { runningTurns: 8, turnsPerDay: 1_000, requestsPerMinute: 600 },
              }),
              days: 30,
            },
          },
          AGENT_ACCESS_LOCAL_ACTOR,
        ),
      );
      const keyDigest = sha256("shared-retry-key");

      // Same key across grant A, grant B, and local-cli never collides.
      for (const callerId of [`grant:${grantA}`, `grant:${grantB}`, AGENT_LOCAL_CLI_CALLER_ID]) {
        const threadId = randomUUID();
        const turnId = randomUUID();
        const claimed = receipts.claim({
          callerId,
          toolName: "start_work",
          keyDigest,
          payloadDigest: sha256(`payload-${callerId}`),
          threadId,
          plannedTurnId: turnId,
          mode: "chat",
        });
        expect(claimed.kind).toBe("claimed");
        receipts.settle({
          callerId,
          toolName: "start_work",
          keyDigest,
          outcome: "accepted",
          threadId,
          mode: "chat",
          turnId,
        });
      }

      // Advance past 24h active TTL but inside 7-day grace window -> idempotency-key-expired.
      fixture.clock.now += AGENT_MUTATION_RECEIPT_ACTIVE_TTL_MS + 1_000;
      expect(
        receipts.claim({
          callerId: `grant:${grantA}`,
          toolName: "start_work",
          keyDigest,
          payloadDigest: sha256(`payload-grant:${grantA}`),
          threadId: randomUUID(),
          plannedTurnId: randomUUID(),
          mode: "chat",
        }),
      ).toMatchObject({
        kind: "refused",
        category: "invalid-argument",
        refusalCode: "idempotency-key-expired",
      });

      // Advance past 7-day grace window -> settled terminal key is prunable and re-accepted fresh.
      fixture.clock.now += AGENT_MUTATION_RECEIPT_GRACE_TTL_MS;
      const reClaimed = receipts.claim({
        callerId: `grant:${grantA}`,
        toolName: "start_work",
        keyDigest,
        payloadDigest: sha256("fresh-after-grace"),
        threadId: randomUUID(),
        plannedTurnId: randomUUID(),
        mode: "chat",
      });
      expect(reClaimed.kind).toBe("claimed");
      if (reClaimed.kind !== "claimed") throw new Error("Expected claimed.");
      receipts.settle({
        callerId: `grant:${grantA}`,
        toolName: "start_work",
        keyDigest,
        outcome: "unconfirmed",
        threadId: reClaimed.receipt.threadId,
        mode: "chat",
        errorCategory: "unconfirmed",
        refusalCode: "dispatch-unconfirmed",
      });

      // Unconfirmed is NEVER pruned even far past 7-day grace window.
      fixture.clock.now +=
        AGENT_MUTATION_RECEIPT_ACTIVE_TTL_MS + AGENT_MUTATION_RECEIPT_GRACE_TTL_MS * 3;
      const retryUnconfirmed = receipts.claim({
        callerId: `grant:${grantA}`,
        toolName: "start_work",
        keyDigest,
        payloadDigest: sha256("fresh-after-grace"),
        threadId: randomUUID(),
        plannedTurnId: randomUUID(),
        mode: "chat",
      });
      expect(retryUnconfirmed).toMatchObject({
        kind: "existing",
        receipt: { outcome: "unconfirmed" },
      });

      // Fill local-cli up to 512 unexpired receipts (1 existing + 511 new).
      // First prune the earlier expired local-cli key by advancing time; it is already past grace.
      for (let i = 0; i < AGENT_MUTATION_RECEIPT_CAP_PER_CALLER; i += 1) {
        const kd = sha256(`cap-key-${i}`);
        const tid = randomUUID();
        const turnId = randomUUID();
        const c = receipts.claim({
          callerId: AGENT_LOCAL_CLI_CALLER_ID,
          toolName: "send_message",
          keyDigest: kd,
          payloadDigest: sha256(`cap-payload-${i}`),
          threadId: tid,
          plannedTurnId: turnId,
          mode: "chat",
        });
        expect(c.kind).toBe("claimed");
        receipts.settle({
          callerId: AGENT_LOCAL_CLI_CALLER_ID,
          toolName: "send_message",
          keyDigest: kd,
          outcome: i === 0 ? "unconfirmed" : "accepted",
          threadId: tid,
          mode: "chat",
          ...(i === 0
            ? {
                errorCategory: "unconfirmed" as const,
                refusalCode: "dispatch-unconfirmed" as const,
              }
            : { turnId }),
        });
      }

      // 513th claim fails closed with idempotency-capacity-exhausted (no eviction!).
      const overCap = receipts.claim({
        callerId: AGENT_LOCAL_CLI_CALLER_ID,
        toolName: "send_message",
        keyDigest: sha256("cap-key-overflow"),
        payloadDigest: sha256("cap-payload-overflow"),
        threadId: randomUUID(),
        plannedTurnId: randomUUID(),
        mode: "chat",
      });
      expect(overCap).toMatchObject({
        kind: "refused",
        category: "rate-limited",
        refusalCode: "idempotency-capacity-exhausted",
      });

      // Advance past 24h + 7d grace: the 511 accepted rows become prunable, while row 0 (unconfirmed) stays!
      fixture.clock.now +=
        AGENT_MUTATION_RECEIPT_ACTIVE_TTL_MS + AGENT_MUTATION_RECEIPT_GRACE_TTL_MS;
      const afterPrune = receipts.claim({
        callerId: AGENT_LOCAL_CLI_CALLER_ID,
        toolName: "send_message",
        keyDigest: sha256("cap-key-after-prune"),
        payloadDigest: sha256("cap-payload-after-prune"),
        threadId: randomUUID(),
        plannedTurnId: randomUUID(),
        mode: "chat",
      });
      expect(afterPrune.kind).toBe("claimed");
      // Row 0 (unconfirmed) MUST NOT have been pruned!
      expect(
        receipts.read(AGENT_LOCAL_CLI_CALLER_ID, "send_message", sha256("cap-key-0"))?.outcome,
      ).toBe("unconfirmed");
    } finally {
      connection.close();
    }
  });
});
