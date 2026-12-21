import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { decodeThreadFolderProposal } from "@octant/contracts/thread-folders";
import { defaultThreadFolderState } from "@octant/domain/thread-folder-policy";
import { useThreadFolders } from "./useThreadFolders";

const proposal = decodeThreadFolderProposal({
  mode: "work",
  proposalId: "11111111-1111-4111-8111-111111111111",
  summary: "Organize the plan",
  groups: [{ groupId: "plans", folderName: "Plans", threadIds: ["shared"] }],
  createdAt: "2026-08-14T12:00:00.000Z",
});

describe("thread folder scope", () => {
  it("keeps this list's proposals when only the proposal refresh fails", async () => {
    let reads = 0;
    const fetchPort = vi.fn<typeof globalThis.fetch>(async (input) => {
      if (new URL(String(input)).pathname.endsWith("/proposals")) {
        return ++reads === 1
          ? Response.json({ proposals: [proposal] })
          : Response.json({}, { status: 503 });
      }
      return Response.json(defaultThreadFolderState("work"));
    });
    const { result, rerender } = renderHook(
      (refreshToken: number) =>
        useThreadFolders({
          enabled: true,
          mode: "work",
          baseUrl: "http://localhost:1234",
          windowCapability: "test-window",
          fetchPort,
          refreshToken,
        }),
      { initialProps: 0 },
    );
    await act(() => vi.dynamicImportSettled());
    await waitFor(() => expect(result.current?.proposals).toEqual([proposal]));
    const initial = result.current?.state;
    rerender(1);
    expect(result.current?.state).toBe(initial);
    await waitFor(() => expect(result.current?.state).not.toBe(initial));
    expect(result.current?.proposals).toEqual([proposal]);
  });

  it("withholds commands until the new catalog arrives and ignores a late approval and Undo", async () => {
    const work = defaultThreadFolderState("work");
    const code = defaultThreadFolderState("code");
    const readCode = Promise.withResolvers<Response>();
    const approval = Promise.withResolvers<Response>();
    const writes: unknown[] = [];
    const fetchPort = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = new URL(String(input));
      if (init?.method === "POST") {
        writes.push(JSON.parse(String(init.body)));
        if (url.pathname.endsWith("/decide")) return approval.promise;
        return Response.json(code);
      }
      const isCode = url.searchParams.get("mode") === "code";
      if (url.pathname.endsWith("/proposals")) {
        return isCode
          ? Response.json({}, { status: 503 })
          : Response.json({ proposals: [proposal] });
      }
      return isCode ? readCode.promise : Response.json(work);
    });
    const { result, rerender } = renderHook(
      (mode: "work" | "code") =>
        useThreadFolders({
          enabled: true,
          mode,
          baseUrl: "http://localhost:1234",
          windowCapability: "test-window",
          fetchPort,
        }),
      { initialProps: "work" as "work" | "code" },
    );
    await act(() => vi.dynamicImportSettled());
    await waitFor(() => expect(result.current?.proposals).toEqual([proposal]));
    const previous = result.current;
    if (previous === undefined) throw new Error("Expected Work folders");
    const pending = previous.approveProposal(proposal, proposal.groups);
    expect(writes).toHaveLength(1);
    rerender("code");
    expect(result.current).toBeUndefined();
    await previous.unassignThread("shared");
    expect(writes).toHaveLength(1);
    readCode.resolve(Response.json(code));
    await waitFor(() => expect(result.current?.state.mode).toBe("code"));
    await act(async () => {
      approval.resolve(
        Response.json({
          status: "approved",
          proposalId: proposal.proposalId,
          summary: proposal.summary,
          state: work,
          undoToken: "22222222-2222-4222-8222-222222222222",
        }),
      );
      await pending;
    });
    expect(result.current?.state.mode).toBe("code");
    expect(result.current?.proposals).toEqual([]);
    expect(result.current?.undoNotice).toBeUndefined();
    await act(async () => {
      await result.current?.undoLastProposal();
      await result.current?.unassignThread("shared");
    });
    expect(writes.slice(1)).toEqual([
      { kind: "unassign-thread", mode: "code", threadId: "shared" },
    ]);
  });
});
