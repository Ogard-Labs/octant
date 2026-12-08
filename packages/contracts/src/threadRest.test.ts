import { describe, expect, it } from "vitest";
import { decodeChatNavigationThread } from "./chat";
import { decodeCodeNavigationRuntime } from "./code";
import { decodeWorkThreadNavigationRuntime } from "./workThreads";

const threadId = "00000000-0000-4000-8000-000000000001";
const at = "2026-12-07T12:00:00.000Z";
const chatRow = {
  id: threadId,
  title: "Research",
  providerInstanceId: "00000000-0000-4000-8000-000000000002",
  updatedAt: at,
  lastSequence: 3,
  followUpOpen: false,
  executing: false,
};

describe("a navigation row's stopped turn", () => {
  it("decodes a navigation row from a host that reports no failure", () => {
    expect(decodeChatNavigationThread(chatRow)).not.toHaveProperty("latestTurnFailed");
    expect(decodeWorkThreadNavigationRuntime({ threadId, executing: false })).not.toHaveProperty(
      "latestTurnFailed",
    );
    expect(decodeCodeNavigationRuntime({ threadId, executing: false })).not.toHaveProperty(
      "latestTurnFailed",
    );
  });

  it("decodes a failed latest turn and a usage-limit stop on every mode's row", () => {
    expect(
      decodeChatNavigationThread({ ...chatRow, latestTurnFailed: true, limited: {} }),
    ).toMatchObject({ latestTurnFailed: true, limited: {} });
    expect(
      decodeWorkThreadNavigationRuntime({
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
      decodeCodeNavigationRuntime({
        threadId,
        executing: false,
        limited: { resetsAt: at },
      }),
    ).toMatchObject({ limited: { resetsAt: at } });
    expect(() =>
      decodeCodeNavigationRuntime({ threadId, executing: false, latestTurnFailed: false }),
    ).toThrow();
  });
});
