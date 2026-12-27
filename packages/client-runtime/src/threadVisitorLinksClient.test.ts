import { describe, expect, it, vi } from "vitest";
import { VisitorLinkId } from "@octant/contracts";
import { Schema } from "effect";
import { createMobileThreadVisitorLinksClient } from "./threadVisitorLinksClient";

const thread = { mode: "code", threadId: "11111111-1111-4111-8111-111111111111" } as const;
const linkId = Schema.decodeUnknownSync(VisitorLinkId)("a".repeat(22));

const client = (respond: () => Promise<Response>) => {
  const authenticatedFetch = vi.fn(respond);
  return {
    authenticatedFetch,
    links: createMobileThreadVisitorLinksClient({ hostId: "host", authenticatedFetch }),
  };
};

describe("one thread's visitor links on a phone", () => {
  it("reads only that thread's links", async () => {
    const view = {
      setup: "ready",
      published: true,
      links: [{ linkId, scope: "read", expiresAt: 10, opened: false }],
    };
    const { authenticatedFetch, links } = client(async () => Response.json(view));
    expect(await links.read(thread)).toEqual(view);
    expect(authenticatedFetch).toHaveBeenCalledWith({
      method: "GET",
      path: "/api/thread-visitor-links",
      query: `?mode=code&threadId=${thread.threadId}`,
    });
  });

  it("makes and stops a link, and reads a refusal as an answer", async () => {
    const shared = {
      status: "shared",
      linkId,
      url: "https://visit.example/v/x#secret",
      expiresAt: 10,
      published: true,
    };
    const make = client(async () => Response.json(shared));
    expect(await make.links.share({ ...thread, lifetimeMs: 3_600_000 })).toEqual(shared);
    const ended = { status: "refused", kind: "unknown-link" };
    const stop = client(async () => Response.json(ended));
    expect(await stop.links.stop({ ...thread, linkId })).toEqual(ended);
    expect(stop.authenticatedFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        path: "/api/thread-visitor-links/stop",
        body: JSON.stringify({ ...thread, linkId }),
      }),
    );
  });

  it.each([
    [404, "update-host"],
    [403, "not-allowed"],
    [500, "unconfirmed"],
  ] as const)("reads a %s as %s", async (status, answer) => {
    const { links } = client(async () => new Response("", { status }));
    expect(await links.read(thread)).toBe(answer);
  });

  it("never takes a lost reply for a stopped link", async () => {
    const { links } = client(async () => {
      throw new Error("offline");
    });
    expect(await links.stop({ ...thread, linkId })).toBe("unconfirmed");
  });
});
