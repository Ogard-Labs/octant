import { describe, expect, it, vi } from "vitest";
import {
  decodeUtcTimestamp,
  decodeWorkCoordinatorProposalId,
  decodeWorkThread,
  decodeWorkThreadCommandResult,
  decodeWorkThreadId,
  decodeProjectId,
  type WorkCoordinatorView,
  type WorkThreadCommand,
} from "@octant/contracts";
import { WorkThreadClientFailure, createWorkThreadClient } from "./workThreadClient";

const projectId = decodeProjectId("21000000-0000-4000-8000-000000000001");
const threadId = decodeWorkThreadId("21000000-0000-4000-8000-000000000002");
const baseUrl = "http://127.0.0.1:4317";
const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const now = "2026-07-26T21:00:00.000Z";

describe("createWorkThreadClient", () => {
  it("loads Work thread bootstrap from the authenticated route", async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ threads: [thread()] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const client = createWorkThreadClient({
      baseUrl,
      fetch,
      windowCapability: capability,
    });

    const bootstrap = await client.bootstrap();
    expect(bootstrap.threads).toEqual([thread()]);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/work/threads/bootstrap`,
      expect.objectContaining({
        method: "GET",
        headers: { "x-octant-window-capability": capability },
      }),
    );
  });

  it("searches Work message text through the authenticated route and refuses an answer it cannot read", async () => {
    const answer = {
      query: "brief",
      truncated: false,
      hits: [
        {
          threadId,
          turnId: "21000000-0000-4000-8000-000000000009",
          title: "Draft brief",
          lifecycle: "active",
          projectId,
          snippet: "the brief",
        },
      ],
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(answer))
      .mockResolvedValueOnce(Response.json({ query: "brief", hits: "none" }));
    const client = createWorkThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.searchTranscript("brief & notes")).resolves.toEqual(answer);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/work/transcript-search?q=brief+%26+notes`,
      expect.objectContaining({
        method: "GET",
        headers: { "x-octant-window-capability": capability },
      }),
    );
    await expect(client.searchTranscript("brief")).rejects.toBeInstanceOf(WorkThreadClientFailure);
  });

  it("reads a page of archived Work threads by cursor from the archive route", async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ threads: [thread()], nextCursor: "cursor-2" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const client = createWorkThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.archivedThreads?.({ before: "cursor-1", limit: 25 })).resolves.toEqual({
      threads: [thread()],
      nextCursor: "cursor-2",
    });
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/work/threads/archived?limit=25&before=cursor-1`,
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("loads projection-only Work navigation from the authenticated route", async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ threads: [thread()], runtime: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const client = createWorkThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.navigation()).resolves.toEqual({ threads: [thread()], runtime: [] });
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/work/navigation`,
      expect.objectContaining({
        method: "GET",
        headers: { "x-octant-window-capability": capability },
      }),
    );
  });

  it("posts Work thread commands to the authenticated route", async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(successResult()), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const client = createWorkThreadClient({
      baseUrl,
      fetch,
      windowCapability: capability,
    });

    await expect(client.execute(validCommand())).resolves.toEqual(successResult());
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/work/threads/commands`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        }),
        body: JSON.stringify(validCommand()),
      }),
    );
  });

  it("survives Electron replacing globalThis.fetch after client construction", async () => {
    const original = globalThis.fetch;
    const stale = vi.fn().mockRejectedValue(new TypeError("stale realm fetch"));
    const live = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ threads: [thread()] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    globalThis.fetch = stale;
    const client = createWorkThreadClient({
      baseUrl,
      fetch: globalThis.fetch,
      windowCapability: capability,
    });
    globalThis.fetch = live;

    const bootstrap = await client.bootstrap();
    expect(bootstrap.threads[0]?.id).toBe(threadId);
    expect(live).toHaveBeenCalled();
    expect(stale).not.toHaveBeenCalled();
    globalThis.fetch = original;
  });

  it("posts Work board queries to the authenticated route", async () => {
    const view = {
      version: 1 as const,
      query: { version: 1 as const, statuses: ["waiting" as const] },
      cards: [],
      generatedAt: now,
    };
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(view), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const client = createWorkThreadClient({
      baseUrl,
      fetch,
      windowCapability: capability,
    });

    await expect(client.queryBoard({ version: 1, statuses: ["waiting"] })).resolves.toEqual(view);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/work/board`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        }),
        body: JSON.stringify({ version: 1, statuses: ["waiting"] }),
      }),
    );
  });

  it("rejects an invalid board query before sending it", async () => {
    const fetch = vi.fn();
    const client = createWorkThreadClient({
      baseUrl,
      fetch,
      windowCapability: capability,
    });

    await expect(
      client.queryBoard({ version: 1, statuses: ["blocked"] } as never),
    ).rejects.toMatchObject({
      name: "WorkThreadClientFailure",
      message: "Work board query is invalid.",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("maps typed HTTP failures", async () => {
    const client = createWorkThreadClient({
      baseUrl,
      fetch: vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ message: "unauthorized" }), { status: 401 }),
        ),
      windowCapability: capability,
    });

    await expect(client.bootstrap()).rejects.toMatchObject({
      name: "WorkThreadClientFailure",
      status: 401,
      message: "unauthorized",
    } satisfies Partial<WorkThreadClientFailure>);
  });

  it("reads and executes Work coordinator designation and proposal commands", async () => {
    const proposalId = decodeWorkCoordinatorProposalId("21000000-0000-4000-8000-000000000099");
    const ts = decodeUtcTimestamp("2026-12-11T12:00:00.000Z");
    const view: WorkCoordinatorView = {
      designation: {
        kind: "designated",
        projectId,
        coordinatorThreadId: threadId,
        designatedAt: ts,
      },
      designationVersion: 1 as never,
      proposals: [],
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(view), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: "designated",
            designation: view.designation,
            designationVersion: 1,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: "declined",
            proposal: {
              id: proposalId,
              projectId,
              coordinatorThreadId: threadId,
              title: "Draft memo",
              intent: "Draft the memo",
              status: "declined",
              proposedAt: ts,
              resolvedAt: ts,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    const client = createWorkThreadClient({ baseUrl, fetch, windowCapability: capability });
    if (
      client.readCoordinator === undefined ||
      client.executeCoordinator === undefined ||
      client.executeCoordinatorProposal === undefined
    ) {
      throw new Error("expected coordinator methods on WorkThreadClient");
    }

    await expect(client.readCoordinator(projectId)).resolves.toEqual(view);
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      `${baseUrl}/api/work/coordinator/${projectId}`,
      expect.objectContaining({ method: "GET" }),
    );

    await expect(
      client.executeCoordinator({
        kind: "designate-work-coordinator-thread",
        projectId,
        threadId,
        expectedVersion: 0 as never,
      }),
    ).resolves.toMatchObject({ status: "designated" });
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      `${baseUrl}/api/work/coordinator/commands`,
      expect.objectContaining({ method: "POST" }),
    );

    await expect(
      client.executeCoordinatorProposal({
        kind: "decline-work-coordinator-proposal",
        proposalId,
        expectedVersion: 1 as never,
      }),
    ).resolves.toMatchObject({ status: "declined" });
    expect(fetch).toHaveBeenNthCalledWith(
      3,
      `${baseUrl}/api/work/coordinator/proposals/commands`,
      expect.objectContaining({ method: "POST" }),
    );
  });
});

function validCommand(): WorkThreadCommand {
  return {
    kind: "create-work-thread",
    threadId,
    projectId,
    title: "Draft brief",
    providerInstanceId: "21000000-0000-4000-8000-000000000003" as never,
    modelId: "model-a" as never,
    hostId: "local" as never,
    bindingRevisionId: "72000000-0000-4000-8000-000000000008" as never,
  };
}

function thread() {
  return decodeWorkThread({
    id: threadId,
    projectId,
    title: "Draft brief",
    lifecycle: "active",
    providerInstanceId: "21000000-0000-4000-8000-000000000003",
    modelId: "model-a",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function successResult() {
  return decodeWorkThreadCommandResult({
    kind: "thread-created",
    thread: thread(),
  });
}
