import { describe, expect, it } from "vitest";
import { locationAfterUnlock, rememberLocation } from "./unlockLocation";

const host = { hostId: "studio", keyId: "phone", hostKeyFingerprint: "computer" };

describe("the location kept through a lock", () => {
  it("keeps thread and review destinations without content or one-shot actions", () => {
    const identity = { hostId: host.hostId, threadId: "chat-id", mode: "chat", toolsOff: true };
    const row = { ...identity, title: "Private title", waitingAsk: { label: "Private question" } };
    const target = {
      projectId: "project",
      repositoryOwner: "owner",
      repositoryName: "repo",
      number: 1,
    };
    const saved = rememberLocation(
      {
        place: "inbox",
        pages: [
          {
            name: "thread",
            params: { row, review: { items: [row] }, focusMessage: { role: "assistant" } },
          },
          {
            name: "pullRequest",
            params: { hostId: host.hostId, target, row: { title: "Private PR" } },
          },
          { name: "pair", params: { entryMode: "scan" } },
        ],
      },
      [host],
    );
    if (!saved) throw new Error("Expected an unlock location");
    expect(locationAfterUnlock(saved, [host])).toEqual({
      place: "inbox",
      pages: [
        {
          name: "thread",
          params: {
            row: {
              ...identity,
              title: "Thread",
              status: "active",
              freshness: new Date(0).toISOString(),
            },
          },
        },
        { name: "pullRequest", params: { hostId: host.hostId, target } },
      ],
    });
    expect(locationAfterUnlock(saved, [])).toBeUndefined();
    expect(locationAfterUnlock(saved, [{ ...host, hostKeyFingerprint: "other" }])).toBeUndefined();
  });
});
