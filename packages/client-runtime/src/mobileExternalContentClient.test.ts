import { describe, expect, it } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  clearMobileThreadExternalContent,
  readMobileThreadExternalContent,
} from "./mobileExternalContentClient";

const threadId = "10000000-0000-4000-8000-000000000001";

describe("mobileExternalContentClient", () => {
  it("reads and clears thread outside-content taint through /api/thread-external-content", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ path, body }) => {
        expect(path).toBe("/api/thread-external-content");
        const parsed = JSON.parse(String(body)) as Record<string, unknown>;
        sent.push(parsed);
        if (parsed.kind === "read") {
          return Response.json({
            threadId,
            externalContentIngested: true,
            version: 3,
            ingestionCount: 2,
            sources: [
              {
                sourceLabel: "github.com",
                ingestionCount: 2,
                firstIngestedAt: "2026-12-10T09:00:00.000Z",
                lastIngestedAt: "2026-12-10T09:05:00.000Z",
              },
            ],
          });
        }
        return Response.json({
          kind: "cleared",
          state: {
            threadId,
            externalContentIngested: false,
            version: 4,
            ingestionCount: 0,
            sources: [],
          },
        });
      },
    };

    const state = await readMobileThreadExternalContent({ transport, mode: "code", threadId });
    expect(state?.externalContentIngested).toBe(true);
    expect(state?.sources[0]?.sourceLabel).toBe("github.com");

    const cleared = await clearMobileThreadExternalContent({
      transport,
      mode: "code",
      threadId,
      expectedVersion: 3,
    });
    expect(cleared.kind).toBe("cleared");
    expect(sent[1]).toEqual({
      kind: "clear",
      mode: "code",
      threadId,
      expectedVersion: 3,
    });
  });

  it("maps 403 clear refusals to unauthorized", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async () => new Response("forbidden", { status: 403 }),
    };
    const result = await clearMobileThreadExternalContent({
      transport,
      mode: "work",
      threadId,
      expectedVersion: 1,
    });
    expect(result).toEqual({ kind: "refused", reason: "unauthorized" });
  });
});
