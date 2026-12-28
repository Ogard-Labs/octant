import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderUsageLimit, UtcTimestamp } from "@octant/contracts";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  storedUsageLimitDefaultRecords,
  UsageLimitDefaults,
  usageLimitStopOf,
  type UsageLimitDefaultsOptions,
  type UsageLimitStop,
} from "./usageLimitDefaults";

const NOW = new Date("2026-07-19T12:00:00.000Z");
const AHEAD = "2026-07-19T13:00:00.000Z" as UtcTimestamp;
const PASSED = "2026-07-19T11:00:00.000Z" as UtcTimestamp;
const THREAD = "40000000-0000-4000-8000-000000000001";
const TURN = "40000000-0000-4000-8000-000000000002";

const stop = (usageLimit: ProviderUsageLimit, turnId = TURN): UsageLimitStop => ({
  mode: "work",
  threadId: THREAD,
  turnId,
  usageLimit,
});

function defaults(overrides: Partial<UsageLimitDefaultsOptions> = {}) {
  const scheduleResume = vi.fn(async () => undefined);
  const snoozeAtReset = vi.fn(async () => undefined);
  const service = new UsageLimitDefaults({
    settings: () => ({ resumeAtReset: true, snoozeUntilReset: true }),
    providerInstanceOf: () => "provider-1",
    refusesHostContinuations: () => false,
    leftToAccountHandoff: () => false,
    clock: () => NOW,
    scheduleResume,
    snoozeAtReset,
    ...overrides,
  });
  return { service, scheduleResume, snoozeAtReset };
}

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function database(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-usage-limit-defaults-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => NOW.toISOString());
  return connection;
}

/** One host process on `connection`: what it remembers lives in the host's own table. */
function hostOn(connection: SqliteConnection) {
  const records = storedUsageLimitDefaultRecords(connection, () => NOW.toISOString());
  const scheduleResume = vi.fn(async () => undefined);
  const service = new UsageLimitDefaults({
    settings: () => ({ resumeAtReset: true, snoozeUntilReset: false }),
    providerInstanceOf: () => "provider-1",
    refusesHostContinuations: () => false,
    leftToAccountHandoff: () => false,
    clock: () => NOW,
    scheduleResume,
    snoozeAtReset: async () => undefined,
    records,
  });
  return { service, scheduleResume };
}

describe("usage-limit defaults across a host restart", () => {
  it("keeps a cancelled default cancelled after a restart", async () => {
    const connection = database();
    const before = hostOn(connection);
    await before.service.arm(stop({ kind: "exhausted", resetsAt: AHEAD }));
    expect(before.scheduleResume).toHaveBeenCalledTimes(1);

    // The person cancelled it; after a restart the same stop is journaled again.
    const after = hostOn(connection);
    await after.service.arm(stop({ kind: "exhausted", resetsAt: AHEAD }));
    expect(after.scheduleResume).not.toHaveBeenCalled();
  });

  it("forgets the oldest armed stops past its bound, as the memory it replaces did", () => {
    const connection = database();
    const armed = storedUsageLimitDefaultRecords(connection, () => NOW.toISOString(), 3);
    for (const key of ["a", "b", "c", "d"]) armed.note(key);
    armed.note("b");
    armed.note("e");
    expect(["a", "b", "c", "d", "e"].filter((key) => armed.has(key))).toEqual(["b", "d", "e"]);
  });
});

describe("usage-limit defaults", () => {
  it("arm nothing while both settings are off, as they are by default", async () => {
    const { service, scheduleResume, snoozeAtReset } = defaults({
      settings: () => ({ resumeAtReset: false, snoozeUntilReset: false }),
    });
    await service.arm(stop({ kind: "exhausted", resetsAt: AHEAD }));
    expect(scheduleResume).not.toHaveBeenCalled();
    expect(snoozeAtReset).not.toHaveBeenCalled();
  });

  it("arm the resume and the snooze for a turn stopped with a reset ahead", async () => {
    const { service, scheduleResume, snoozeAtReset } = defaults();
    const armed = await service.arm(stop({ kind: "temporary", resetsAt: AHEAD }));
    expect(armed).toEqual({ resumed: true, snoozed: true });
    expect(scheduleResume).toHaveBeenCalledTimes(1);
    expect(snoozeAtReset).toHaveBeenCalledTimes(1);
  });

  it("arm only the setting that is on", async () => {
    const { service, scheduleResume, snoozeAtReset } = defaults({
      settings: () => ({ resumeAtReset: false, snoozeUntilReset: true }),
    });
    await service.arm(stop({ kind: "exhausted", resetsAt: AHEAD }));
    expect(scheduleResume).not.toHaveBeenCalled();
    expect(snoozeAtReset).toHaveBeenCalledTimes(1);
  });

  it("never arm for a billing stop, an unknown reset or a reset already passed", async () => {
    const { service, scheduleResume, snoozeAtReset } = defaults();
    await service.arm(stop({ kind: "billing", resetsAt: AHEAD }));
    await service.arm(stop({ kind: "exhausted" }));
    await service.arm(stop({ kind: "exhausted", resetsAt: PASSED }));
    expect(scheduleResume).not.toHaveBeenCalled();
    expect(snoozeAtReset).not.toHaveBeenCalled();
  });

  it("arm once more for the turn a default resume started, when it stops at the limit too", async () => {
    const { service, scheduleResume, snoozeAtReset } = defaults();
    await service.arm(stop({ kind: "exhausted", resetsAt: AHEAD }));
    // The resume the scheduler starts is a new turn of the host's own.
    const resumedTurn = "40000000-0000-4000-8000-000000000009";
    const later = "2026-07-19T18:00:00.000Z" as UtcTimestamp;
    expect(await service.arm(stop({ kind: "exhausted", resetsAt: later }, resumedTurn))).toEqual({
      resumed: true,
      snoozed: true,
    });
    expect(scheduleResume).toHaveBeenCalledTimes(2);
    expect(snoozeAtReset).toHaveBeenCalledTimes(2);
  });

  it("never arm a resume on an account that refuses the host's continuations, but still snooze", async () => {
    const { service, scheduleResume, snoozeAtReset } = defaults({
      refusesHostContinuations: () => true,
    });
    const armed = await service.arm(stop({ kind: "exhausted", resetsAt: AHEAD }));
    expect(armed).toEqual({ resumed: false, snoozed: true });
    expect(scheduleResume).not.toHaveBeenCalled();
    expect(snoozeAtReset).toHaveBeenCalledTimes(1);
  });

  it("creates no record and arms nothing for a turn a workflow owns, with both defaults on", async () => {
    const records = { has: vi.fn(() => false), note: vi.fn() };
    const { service, scheduleResume, snoozeAtReset } = defaults({
      ownedTurn: (candidate) => candidate.turnId === TURN,
      records,
    });
    expect(await service.arm(stop({ kind: "exhausted", resetsAt: AHEAD }))).toEqual({
      resumed: false,
      snoozed: false,
    });
    expect(records.note).not.toHaveBeenCalled();
    expect(scheduleResume).not.toHaveBeenCalled();
    expect(snoozeAtReset).not.toHaveBeenCalled();
  });

  it("leave a stop to the thread's account handoff, arming neither the resume nor the snooze", async () => {
    const { service, scheduleResume, snoozeAtReset } = defaults({
      leftToAccountHandoff: (candidate) => candidate.turnId === TURN,
    });
    expect(await service.arm(stop({ kind: "exhausted", resetsAt: AHEAD }))).toEqual({
      resumed: false,
      snoozed: false,
    });
    expect(scheduleResume).not.toHaveBeenCalled();
    expect(snoozeAtReset).not.toHaveBeenCalled();
  });

  it("a cancelled default stays cancelled: the same stop is armed once", async () => {
    const { service, scheduleResume } = defaults({
      settings: () => ({ resumeAtReset: true, snoozeUntilReset: false }),
    });
    const limited = stop({ kind: "exhausted", resetsAt: AHEAD });
    await service.arm(limited);
    // The person cancels; the stop is journaled again (another projection
    // update of the same waiting turn).
    await service.arm(limited);
    expect(scheduleResume).toHaveBeenCalledTimes(1);
  });

  it("does not re-arm a cancelled default when the same turn is journaled again with another reset", async () => {
    const { service, scheduleResume } = defaults({
      settings: () => ({ resumeAtReset: true, snoozeUntilReset: false }),
    });
    await service.arm(stop({ kind: "exhausted", resetsAt: AHEAD }));
    await service.arm(
      stop({ kind: "exhausted", resetsAt: "2026-07-19T14:00:00.000Z" as UtcTimestamp }),
    );
    expect(scheduleResume).toHaveBeenCalledTimes(1);
  });

  it("tries the command once more when it lost a version race, and no more", async () => {
    const stale = Object.assign(new Error("Thread changed."), {
      failure: { category: "stale" },
    });
    const onError = vi.fn();
    const scheduleResume = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(stale)
      .mockResolvedValueOnce(undefined);
    const { service } = defaults({
      settings: () => ({ resumeAtReset: true, snoozeUntilReset: false }),
      scheduleResume,
      isStale: (error) => error === stale,
      onError,
    });
    expect(await service.arm(stop({ kind: "exhausted", resetsAt: AHEAD }))).toEqual({
      resumed: true,
      snoozed: false,
    });
    expect(scheduleResume).toHaveBeenCalledTimes(2);

    const alwaysStale = vi.fn<() => Promise<void>>().mockRejectedValue(stale);
    const second = defaults({
      settings: () => ({ resumeAtReset: true, snoozeUntilReset: false }),
      scheduleResume: alwaysStale,
      isStale: (error) => error === stale,
      onError,
    });
    expect(await second.service.arm(stop({ kind: "exhausted", resetsAt: AHEAD }))).toEqual({
      resumed: false,
      snoozed: false,
    });
    expect(alwaysStale).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("arms the resume for each folderless attempt that stops at the limit, whoever started it", async () => {
    const scheduleResume = vi.fn(async () => undefined);
    const service = new UsageLimitDefaults({
      settings: () => ({ resumeAtReset: true, snoozeUntilReset: false }),
      providerInstanceOf: () => "provider-1",
      refusesHostContinuations: () => false,
      leftToAccountHandoff: () => false,
      clock: () => NOW,
      scheduleResume,
      snoozeAtReset: async () => undefined,
    });
    const chatStop = (attemptId: string): UsageLimitStop => ({
      mode: "chat",
      threadId: THREAD,
      turnId: TURN,
      attemptId,
      usageLimit: { kind: "exhausted", resetsAt: AHEAD },
    });
    await service.arm(chatStop("attempt-1"));
    await service.arm(chatStop("attempt-2"));
    expect(scheduleResume).toHaveBeenCalledTimes(2);
  });

  it("reads a checkout turn that stopped at a usage limit while running as a stop", () => {
    const limit = { kind: "exhausted", resetsAt: AHEAD } as const;
    const envelope = (event: Record<string, unknown>) =>
      ({
        eventName: "thread.checkout.operation-event-recorded@1",
        payload: {
          threadId: THREAD,
          operationId: TURN,
          cursor: 4,
          occurredAt: NOW.toISOString(),
          event,
        },
      }) as never;
    const failure = { category: "failed", message: "Limit.", usageLimit: limit };

    expect(
      usageLimitStopOf(envelope({ kind: "operation-state", state: "waiting", failure })),
    ).toEqual({ mode: "code", threadId: THREAD, turnId: TURN, usageLimit: limit });
    expect(
      usageLimitStopOf(envelope({ kind: "operation-state", state: "waiting" })),
    ).toBeUndefined();
    expect(
      usageLimitStopOf(envelope({ kind: "operation-state", state: "interrupted", failure })),
    ).toBeUndefined();
  });

  it("reads a waiting usage-limited folder turn update as a stop, and nothing else", () => {
    const envelope = (status: string, usageLimit?: ProviderUsageLimit) =>
      ({
        eventName: "thread.folder.turn-updated@1",
        payload: {
          kind: "turn-updated",
          requestId: "40000000-0000-4000-8000-000000000003",
          threadId: THREAD,
          turnId: TURN,
          status,
          ...(usageLimit === undefined
            ? {}
            : { failure: { category: "rate-limited", message: "Limit.", usageLimit } }),
          updatedAt: NOW.toISOString(),
        },
      }) as never;
    expect(usageLimitStopOf(envelope("waiting", { kind: "exhausted", resetsAt: AHEAD }))).toEqual(
      stop({ kind: "exhausted", resetsAt: AHEAD }),
    );
    expect(usageLimitStopOf(envelope("completed"))).toBeUndefined();
    expect(usageLimitStopOf(envelope("waiting"))).toBeUndefined();
  });
});
