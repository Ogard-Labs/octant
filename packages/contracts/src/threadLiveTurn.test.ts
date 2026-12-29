import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { decodeFolderlessNavigationRow } from "./folderlessThreads";
import { decodeCheckoutThreadNavigationRuntime } from "./checkoutThreads";
import { MAX_LIVE_STEP_ARGUMENT_LENGTH, ThreadLiveStep } from "./threadLiveTurn";
import { decodeFolderThreadNavigationRuntime } from "./folderThreads";

const threadId = "00000000-0000-4000-8000-000000000001";
const startedAt = "2026-10-06T12:00:00.000Z";

describe("a navigation row's live turn", () => {
  it("decodes a Code and a Work row with and without the live facts", () => {
    expect(decodeCheckoutThreadNavigationRuntime({ threadId, executing: true })).not.toHaveProperty(
      "turnStartedAt",
    );
    expect(
      decodeCheckoutThreadNavigationRuntime({
        threadId,
        executing: true,
        turnStartedAt: startedAt,
        liveStep: { kind: "tool", tool: "Command", argument: "bun run test" },
      }),
    ).toMatchObject({ turnStartedAt: startedAt, liveStep: { argument: "bun run test" } });
    expect(
      decodeFolderThreadNavigationRuntime({
        threadId,
        executing: false,
        liveStep: { kind: "waiting", reason: "approval" },
      }),
    ).toMatchObject({ liveStep: { kind: "waiting", reason: "approval" } });
  });

  it("decodes a Chat row that carries a live turn", () => {
    const row = decodeFolderlessNavigationRow({
      id: threadId,
      title: "Running",
      providerInstanceId: "00000000-0000-4000-8000-000000000002",
      updatedAt: startedAt,
      lastSequence: 3,
      followUpOpen: false,
      executing: true,
      turnStartedAt: startedAt,
      liveStep: { kind: "tool", tool: "Web search" },
    });
    expect(row.liveStep).toEqual({ kind: "tool", tool: "Web search" });
  });

  it("refuses a step that is too long, empty, or carries anything else", () => {
    const decode = Schema.decodeUnknownResult(ThreadLiveStep, { onExcessProperty: "error" });
    expect(
      decode({ kind: "tool", tool: "x".repeat(MAX_LIVE_STEP_ARGUMENT_LENGTH + 80) })._tag,
    ).toBe("Failure");
    expect(
      decode({
        kind: "tool",
        tool: "Command",
        argument: "x".repeat(MAX_LIVE_STEP_ARGUMENT_LENGTH + 1),
      })._tag,
    ).toBe("Failure");
    expect(decode({ kind: "tool", tool: "  " })._tag).toBe("Failure");
    expect(decode({ kind: "waiting", reason: "approval", output: "secret" })._tag).toBe("Failure");
  });

  it("decodes a host-derived coordinator progress line on Code and Work rows", () => {
    const progress = {
      text: "Installer review is waiting on checks",
      updatedAt: startedAt,
      kind: "waiting" as const,
    };
    expect(
      decodeCheckoutThreadNavigationRuntime({
        threadId,
        executing: false,
        coordinatorProgress: progress,
      }),
    ).toMatchObject({ coordinatorProgress: progress });
    expect(
      decodeFolderThreadNavigationRuntime({
        threadId,
        executing: false,
        coordinatorProgress: progress,
      }),
    ).toMatchObject({ coordinatorProgress: progress });
  });

  it("decodes routineBackgroundOnly and notableLastSequence on Code and Work rows", () => {
    expect(
      decodeCheckoutThreadNavigationRuntime({
        threadId,
        executing: false,
        routineBackgroundOnly: true,
        notableLastSequence: 5,
      }),
    ).toMatchObject({ routineBackgroundOnly: true, notableLastSequence: 5 });
    expect(
      decodeFolderThreadNavigationRuntime({
        threadId,
        executing: false,
        routineBackgroundOnly: true,
        notableLastSequence: 5,
      }),
    ).toMatchObject({ routineBackgroundOnly: true, notableLastSequence: 5 });
  });
});
