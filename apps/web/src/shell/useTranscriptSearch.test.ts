import type { ThreadSearchClient } from "@octant/client-runtime/thread-search-client";
import { decodeThreadSearch } from "@octant/contracts/thread-transcript-search";
import { describe, expect, it, vi } from "vitest";
import { searchThreadsInScope } from "./useTranscriptSearch";

const projectId = "00000000-0000-4000-8000-000000000001";
const operationId = "00000000-0000-4000-8000-000000000002";
const shared = {
  threadId: "00000000-0000-4000-8000-000000000003",
  title: "Release",
  lifecycle: "active",
  field: "title",
  snippet: "Release",
  updatedAt: "2026-12-01T12:00:00.000Z",
};

function searchClient() {
  // Always send the complete answer, even when asked for just one kind.
  const search = vi.fn<ThreadSearchClient["search"]>().mockResolvedValue({
    status: "ready",
    search: decodeThreadSearch({
      query: "release",
      scope: "all",
      hits: [
        { ...shared, mode: "chat" },
        { ...shared, mode: "work", projectId },
        { ...shared, mode: "code", projectId, field: "tool", operationId },
      ],
      truncated: true,
      unavailable: [],
    }),
  });
  return { search };
}

describe("searchThreadsInScope", () => {
  it("keeps one ranked host answer and each hit's route when all kinds are enabled", async () => {
    const client = searchClient();
    const signal = new AbortController().signal;
    const result = await searchThreadsInScope(client, {
      query: "release",
      modes: ["chat", "work", "code"],
      signal,
    });

    expect(client.search).toHaveBeenCalledOnce();
    expect(client.search).toHaveBeenCalledWith("release", "all", { signal });
    expect(result.truncated).toBe(true);
    expect(result.hits).toMatchObject([
      { mode: "chat" },
      { mode: "work", projectId },
      { mode: "code", projectId, field: "tool", turnId: operationId },
    ]);
  });

  it("requests only enabled kinds and ignores hits outside each requested kind", async () => {
    const client = searchClient();
    const signal = new AbortController().signal;
    const result = await searchThreadsInScope(client, {
      query: "release",
      modes: ["code", "work"],
      projectIds: [projectId],
      signal,
    });

    expect(client.search.mock.calls).toEqual([
      ["release", "code", { projectIds: [projectId], signal }],
      ["release", "work", { projectIds: [projectId], signal }],
    ]);
    expect(result.hits).toMatchObject([
      { mode: "work", projectId },
      { mode: "code", projectId, turnId: operationId },
    ]);
  });
});
