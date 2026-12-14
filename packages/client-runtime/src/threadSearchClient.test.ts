import { describe, expect, it, vi } from "vitest";
import { createThreadSearchClient } from "./threadSearchClient";

const answer = {
  query: "release",
  scope: "all",
  truncated: false,
  unavailable: [],
  hits: [
    {
      mode: "code",
      threadId: "87000000-0000-4000-8000-000000000001",
      operationId: "87000000-0000-4000-8000-000000000002",
      field: "tool",
      title: "CI",
      lifecycle: "active",
      projectId: "87000000-0000-4000-8000-000000000003",
      updatedAt: "2026-11-14T10:00:00.000Z",
      snippet: "release.yml",
    },
  ],
};

describe("search across modes client", () => {
  it("asks the host for the query and scope with the window capability and reads its hits", async () => {
    const fetch = vi.fn(async () => Response.json(answer));
    const client = createThreadSearchClient({
      baseUrl: "http://127.0.0.1:4100",
      fetch,
      windowCapability: "capability",
    });

    const read = await client.search("release notes", "code");

    expect(read).toEqual({ status: "ready", search: answer });
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:4100/api/search?q=release+notes&scope=code",
      { method: "GET", headers: { "x-octant-window-capability": "capability" } },
    );
  });

  it("narrows the search to the Projects it names and passes the cancel signal on", async () => {
    const fetch = vi.fn(async () => Response.json(answer));
    const client = createThreadSearchClient({ baseUrl: "http://127.0.0.1:4100", fetch });
    const controller = new AbortController();

    await client.search("release", "work", {
      projectIds: ["87000000-0000-4000-8000-000000000003", "87000000-0000-4000-8000-000000000004"],
      signal: controller.signal,
    });

    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:4100/api/search?q=release&scope=work&project=87000000-0000-4000-8000-000000000003&project=87000000-0000-4000-8000-000000000004",
      { method: "GET", headers: {}, signal: controller.signal },
    );
  });

  it("reads every match in one thread, and reads a host that refuses the thread key as unavailable", async () => {
    const fetch = vi.fn(async () => Response.json({ ...answer, scope: "code" }));
    const client = createThreadSearchClient({ baseUrl: "http://127.0.0.1:4100", fetch });

    const read = await client.findInThread?.(
      { mode: "code", threadId: "87000000-0000-4000-8000-000000000001" },
      "release",
    );

    expect(read).toMatchObject({ status: "ready", find: { hits: [{ field: "tool" }] } });
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:4100/api/search?q=release&thread=code%3A87000000-0000-4000-8000-000000000001",
      { method: "GET", headers: {} },
    );
    const older = createThreadSearchClient({
      baseUrl: "http://127.0.0.1:4100",
      fetch: async () => Response.json({ category: "invalid", message: "x" }, { status: 400 }),
    });
    expect(
      await older.findInThread?.(
        { mode: "code", threadId: "87000000-0000-4000-8000-000000000001" },
        "release",
      ),
    ).toEqual({ status: "unavailable" });
  });

  it("tells a refusal apart from a host that could not answer or answered something else", async () => {
    const read = (response: Response | Error) =>
      createThreadSearchClient({
        baseUrl: "http://127.0.0.1:4100",
        fetch: vi.fn(async () => {
          if (response instanceof Error) throw response;
          return response;
        }),
      }).search("release", "all");

    expect(await read(new Response(null, { status: 401 }))).toEqual({ status: "refused" });
    expect(await read(new Response(null, { status: 503 }))).toEqual({ status: "unavailable" });
    expect(await read(new Error("offline"))).toEqual({ status: "unavailable" });
    expect(await read(Response.json({ ...answer, hits: [{ mode: "chat" }] }))).toEqual({
      status: "unavailable",
    });
  });
});
