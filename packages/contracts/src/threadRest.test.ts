import { THREAD_COMMAND } from "./threadProtocol";
import { Schema, Struct } from "effect";
import { decodeHostAnswer } from "./hostAnswer";
import { ThreadSnooze } from "./threadRest";
import { CheckoutThreadNavigationRuntime } from "./checkoutThreads";
import { describe, expect, it } from "vitest";
import { decodeFolderlessNavigationRow } from "./folderlessThreads";
import {
  decodeCheckoutThreadNavigationRuntime,
  decodeCheckoutThreadCommand,
} from "./checkoutThreads";
import { decodeFolderThreadNavigationRuntime } from "./folderThreads";

const threadId = "00000000-0000-4000-8000-000000000001";
const at = "2026-12-07T12:00:00.000Z";
const textThreadRow = {
  id: threadId,
  title: "Research",
  providerInstanceId: "00000000-0000-4000-8000-000000000002",
  updatedAt: at,
  lastSequence: 3,
  followUpOpen: false,
  executing: false,
};

it("keeps the last conversation time when present and still reads older snoozes", () => {
  const snooze = { at, until: "2026-12-08T12:00:00.000Z" };
  const lastActivityAt = "2026-12-07T11:30:00.000Z";
  expect(decodeFolderlessNavigationRow({ ...textThreadRow, snooze }).snooze).toEqual(snooze);
  expect(
    decodeFolderlessNavigationRow({ ...textThreadRow, snooze: { ...snooze, lastActivityAt } })
      .snooze,
  ).toEqual({ ...snooze, lastActivityAt });
});

describe("a navigation row's stopped turn", () => {
  it("decodes a navigation row from a host that reports no failure", () => {
    expect(decodeFolderlessNavigationRow(textThreadRow)).not.toHaveProperty("latestTurnFailed");
    expect(decodeFolderThreadNavigationRuntime({ threadId, executing: false })).not.toHaveProperty(
      "latestTurnFailed",
    );
    expect(
      decodeCheckoutThreadNavigationRuntime({ threadId, executing: false }),
    ).not.toHaveProperty("latestTurnFailed");
  });

  it("decodes a failed latest turn and a usage-limit stop on every mode's row", () => {
    expect(
      decodeFolderlessNavigationRow({ ...textThreadRow, latestTurnFailed: true, limited: {} }),
    ).toMatchObject({ latestTurnFailed: true, limited: {} });
    expect(
      decodeFolderThreadNavigationRuntime({
        threadId,
        executing: false,
        latestTurnFailed: true,
        stoppedTurnId: "00000000-0000-4000-8000-000000000003",
      }),
    ).toMatchObject({
      latestTurnFailed: true,
      stoppedTurnId: "00000000-0000-4000-8000-000000000003",
    });
    expect(
      decodeCheckoutThreadNavigationRuntime({
        threadId,
        executing: false,
        limited: { resetsAt: at },
      }),
    ).toMatchObject({ limited: { resetsAt: at } });
    expect(() =>
      decodeCheckoutThreadNavigationRuntime({
        threadId,
        executing: false,
        latestTurnFailed: false,
      }),
    ).toThrow();
  });
});

describe("a worker waiting for its coordinator", () => {
  const row = { threadId, executing: false, waitingSince: at };

  it("says who the wait is for, and says nothing on a row from an older host", () => {
    expect(decodeCheckoutThreadNavigationRuntime({ ...row, waitingForCoordinator: true })).toEqual({
      ...row,
      waitingForCoordinator: true,
    });
    expect(decodeCheckoutThreadNavigationRuntime(row)).toEqual(row);
    expect(() =>
      decodeCheckoutThreadNavigationRuntime({ ...row, waitingForCoordinator: false }),
    ).toThrow();
  });

  it("lets a previous client read the wait without knowing who it is for", () => {
    const previous = Schema.Struct(
      Struct.omit(CheckoutThreadNavigationRuntime.fields, [
        "waitingForCoordinator",
        "waitingForAgents",
      ]),
    );
    expect(
      decodeHostAnswer(previous)({ ...row, waitingForCoordinator: true, waitingForAgents: true }),
    ).toEqual(row);
  });
});

describe("a Code check snooze", () => {
  const target = {
    projectId: threadId,
    forge: "gitlab",
    host: "git.example.com:8443",
    repositoryOwner: "org/group",
    repositoryName: "repo",
    number: 123,
    headSha: "a".repeat(40),
  };
  const command = {
    kind: THREAD_COMMAND.checkout.snoozeUntilChecks,
    threadId,
    expectedVersion: 1,
    target,
  };

  it("accepts an exact request and head but never a client generation, outcome or deadline", () => {
    expect(decodeCheckoutThreadCommand(command)).toEqual(command);
    for (const extra of [{ generation: threadId }, { until: at }, { outcome: "passed" }]) {
      expect(() => decodeCheckoutThreadCommand({ ...command, ...extra })).toThrow();
    }
    for (const invalid of [
      { forge: "github" },
      { host: "user@host.com" },
      { headSha: "aaa" },
      { number: 0 },
    ]) {
      expect(() =>
        decodeCheckoutThreadCommand({ ...command, target: { ...target, ...invalid } }),
      ).toThrow();
    }
  });

  it("lets a previous client read the ordinary snooze and Wake without knowing check waits", () => {
    const previous = Schema.Struct({
      snooze: Schema.Struct(Struct.omit(ThreadSnooze.fields, ["checkWaitGeneration"])),
      runtime: Schema.Struct(
        Struct.omit(CheckoutThreadNavigationRuntime.fields, ["checkWait", "checkWaitSupported"]),
      ),
    });
    const snooze = { at, until: "9999-12-31T23:59:59.999Z" };
    const runtime = { threadId, executing: false };
    expect(
      decodeHostAnswer(previous)({
        snooze: { ...snooze, checkWaitGeneration: threadId },
        runtime: {
          ...runtime,
          checkWaitSupported: true,
          checkWait: { generation: threadId, target, outcome: "waiting" },
        },
      }),
    ).toEqual({ snooze, runtime });
    const wake = { kind: THREAD_COMMAND.checkout.wake, threadId, expectedVersion: 2 };
    expect(decodeCheckoutThreadCommand(wake)).toEqual(wake);
  });

  it("leaves support absent on older hosts and exposes only the display state", () => {
    const legacy = { threadId, executing: false };
    expect(decodeCheckoutThreadNavigationRuntime(legacy)).toEqual(legacy);
    const row = {
      ...legacy,
      checkWaitSupported: true,
      checkWait: { generation: threadId, target, outcome: "head-changed" },
    };
    expect(decodeCheckoutThreadNavigationRuntime(row)).toEqual(row);
  });
});
