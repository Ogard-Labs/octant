import { describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { loadMobileThreadToolCallRecords } from "./mobileToolCallRecordsClient";

describe("mobile tool-call records client", () => {
  it("loads persisted tool-call records for a turn", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: vi.fn(async () =>
        Response.json({
          kind: "records",
          records: [
            {
              toolCallId: "call-1",
              toolName: "read_file",
              input: { text: '{"path":"README.md"}', truncated: false },
              output: { text: "# Octant", truncated: false },
              recordedAt: "2026-12-12T10:00:00.000Z",
            },
          ],
        }),
      ) as MobileRemoteTransport["authenticatedFetch"],
    };

    const outcome = await loadMobileThreadToolCallRecords(transport, {
      mode: "work",
      threadId: "11111111-1111-4111-8111-111111111111",
      turnId: "turn-1",
    });

    expect(outcome.status).toBe("ready");
    if (outcome.status === "ready") {
      expect(outcome.records).toHaveLength(1);
      expect(outcome.records[0]?.toolName).toBe("read_file");
    }
  });

  it("falls back calmly to unavailable on unauthorized or offline responses", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: vi.fn(async () =>
        Response.json({ kind: "refused", reason: "unauthorized" }, { status: 401 }),
      ) as MobileRemoteTransport["authenticatedFetch"],
    };

    const outcome = await loadMobileThreadToolCallRecords(transport, {
      mode: "chat",
      threadId: "11111111-1111-4111-8111-111111111111",
      turnId: "turn-2",
    });

    expect(outcome.status).toBe("unavailable");
  });
});
