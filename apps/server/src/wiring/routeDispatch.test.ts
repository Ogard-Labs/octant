import { describe, expect, it, vi } from "vitest";
import { createPrefixRouteDispatcher, routeSegmentOf } from "./routeDispatch";

describe("createPrefixRouteDispatcher", () => {
  it("extracts the API segment for API paths and keeps non-API paths verbatim", () => {
    expect(routeSegmentOf("/api/chat/threads/123")).toBe("chat");
    expect(routeSegmentOf("/api/fleet-activity")).toBe("fleet-activity");
    expect(routeSegmentOf("/health")).toBe("/health");
    expect(routeSegmentOf("/")).toBe("/");
  });

  it("invokes only handlers registered for the matching segment in registration order", async () => {
    const calls: string[] = [];
    const dispatch = createPrefixRouteDispatcher([
      {
        segments: ["chat"],
        handle: vi.fn(async () => {
          calls.push("chat");
          return new Response("chat");
        }),
      },
      {
        segments: ["theme"],
        handle: vi.fn(async () => {
          calls.push("theme-first");
          return undefined;
        }),
      },
      {
        segments: ["theme"],
        handle: vi.fn(async () => {
          calls.push("theme-second");
          return new Response("theme");
        }),
      },
    ]);

    const response = await dispatch(new Request("http://127.0.0.1/api/theme/settings"));
    expect(await response?.text()).toBe("theme");
    expect(calls).toEqual(["theme-first", "theme-second"]);
  });

  it("falls back to remaining handlers when a route's segment was not declared", async () => {
    const calls: string[] = [];
    const dispatch = createPrefixRouteDispatcher([
      {
        segments: ["other"],
        handle: async (request) => {
          calls.push("fallback-owner");
          return new URL(request.url).pathname === "/api/undeclared/item"
            ? new Response("found")
            : undefined;
        },
      },
      {
        segments: ["chat"],
        handle: async () => {
          calls.push("chat");
          return undefined;
        },
      },
    ]);

    const response = await dispatch(new Request("http://127.0.0.1/api/undeclared/item"));
    expect(await response?.text()).toBe("found");
    expect(calls).toEqual(["fallback-owner"]);
  });
});
