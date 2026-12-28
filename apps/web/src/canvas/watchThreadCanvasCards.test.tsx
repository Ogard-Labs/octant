import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import { decodeCanvasOriginThreadId } from "@octant/contracts/canvas-cards";
import { decodeProjectId } from "@octant/contracts/projects";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useDockToolCapabilities } from "../shell/useDockToolCapabilities";
import { useThreadCanvasCards } from "./useThreadCanvasCards";

const threadId = decodeCanvasOriginThreadId("11111111-1111-4111-8111-111111111111");
const projectId = decodeProjectId("22222222-2222-4222-8222-222222222222");
const dock = {
  addAgentInvoked: false,
  hasAppleSimulator: false,
  hasWrittenDocument: false,
  threadId,
};
const ready = { cards: [{ status: "ready" }] };
const denied = { cards: [{ status: "unauthorized" }] };

it.each(["chat", "work", "code"] as const)(
  "shares one %s read and ignores a late opening response after a turn settles",
  async (mode) => {
    const opening = Promise.withResolvers<typeof denied>();
    const threadReferenceCards = vi
      .fn()
      .mockReturnValueOnce(opening.promise)
      .mockResolvedValue(ready);
    const client = { threadReferenceCards } as unknown as CanvasClient;
    const onCardsObserved = vi.fn();
    const { result, rerender } = renderHook(
      (refreshKey) => ({
        transcript: useThreadCanvasCards({
          client,
          mode,
          threadId,
          projectId,
          refreshKey,
          onCardsObserved,
        }),
        dock: useDockToolCapabilities({ ...dock, mode, canvasClient: client, projectId }),
      }),
      { initialProps: 3 },
    );
    expect(threadReferenceCards).toHaveBeenCalledOnce();
    expect(threadReferenceCards).toHaveBeenCalledWith({ mode, threadId, projectId });
    expect(result.current.dock.hasCanvasDocument).toBe("unknown");
    rerender(4);
    await waitFor(() => expect(result.current.dock.hasCanvasDocument).toBe(true));
    await act(async () => opening.resolve(denied));
    expect(result.current.transcript.cards).toEqual(ready.cards);
    expect(result.current.dock.hasCanvasDocument).toBe(true);
    expect(onCardsObserved).toHaveBeenCalledExactlyOnceWith(ready.cards);
    expect(threadReferenceCards).toHaveBeenCalledTimes(2);
  },
);

it("shares a completed dock read with the arriving transcript until the last reader leaves", async () => {
  const threadReferenceCards = vi.fn().mockResolvedValueOnce(denied).mockResolvedValue(ready);
  const client = { threadReferenceCards } as unknown as CanvasClient;
  const first = renderHook(() =>
    useDockToolCapabilities({ ...dock, mode: "chat", canvasClient: client }),
  );
  await waitFor(() => expect(first.result.current.hasCanvasDocument).toBe(false));
  const readTranscript = () =>
    useThreadCanvasCards({ client, mode: "chat", threadId, projectId: null, refreshKey: 7 });
  const second = renderHook(readTranscript);
  first.unmount();
  expect(second.result.current.cards).toEqual(denied.cards);
  expect(threadReferenceCards).toHaveBeenCalledOnce();
  second.unmount();
  const reopened = renderHook(readTranscript);
  await waitFor(() => expect(reopened.result.current.cards).toEqual(ready.cards));
  expect(threadReferenceCards).toHaveBeenCalledTimes(2);
});

it("retries a failed read on the next subscription and updates both surfaces", async () => {
  const threadReferenceCards = vi
    .fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValue(ready);
  const client = { threadReferenceCards } as unknown as CanvasClient;
  const transcript = renderHook(() =>
    useThreadCanvasCards({ client, mode: "work", threadId, projectId }),
  );
  await waitFor(() =>
    expect(transcript.result.current.error).toBe("Artifact references are unavailable."),
  );
  const tools = renderHook(() =>
    useDockToolCapabilities({ ...dock, mode: "work", canvasClient: client, projectId }),
  );
  await waitFor(() => expect(tools.result.current.hasCanvasDocument).toBe(true));
  expect(transcript.result.current).toEqual({ ...ready, error: null });
  expect(threadReferenceCards).toHaveBeenCalledTimes(2);
});

it("clears an old host or Project's cards even if the next read fails", async () => {
  const threadReferenceCards = vi
    .fn()
    .mockResolvedValueOnce(ready)
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce(ready)
    .mockRejectedValueOnce(new Error("Offline"));
  const client = { threadReferenceCards } as unknown as CanvasClient;
  const other = { threadReferenceCards } as unknown as CanvasClient;
  const anotherProject = decodeProjectId("33333333-3333-4333-8333-333333333333");
  const { result, rerender } = renderHook(
    (props) => useThreadCanvasCards({ ...props, mode: "work", threadId }),
    { initialProps: { client, projectId } },
  );
  await waitFor(() => expect(result.current.cards).toEqual(ready.cards));
  rerender({ client: other, projectId });
  await waitFor(() => expect(result.current.error).not.toBeNull());
  expect(result.current.cards).toEqual([]);
  rerender({ client, projectId });
  await waitFor(() => expect(result.current.cards).toEqual(ready.cards));
  rerender({ client, projectId: anotherProject });
  await waitFor(() => expect(result.current.error).not.toBeNull());
  expect(result.current.cards).toEqual([]);
});

it("never shares across clients, modes, projects or threads", async () => {
  const threadReferenceCards = vi.fn().mockResolvedValue(ready);
  const client = { threadReferenceCards } as unknown as CanvasClient;
  const other = { threadReferenceCards } as unknown as CanvasClient;
  const anotherId = decodeCanvasOriginThreadId("33333333-3333-4333-8333-333333333333");
  const scope = { client, mode: "code", projectId, threadId } as const;
  const { result } = renderHook(() => [
    useThreadCanvasCards(scope),
    useThreadCanvasCards({ ...scope, client: other }),
    useThreadCanvasCards({ ...scope, mode: "work" }),
    useThreadCanvasCards({ ...scope, projectId: null }),
    useThreadCanvasCards({ ...scope, threadId: anotherId }),
  ]);
  await waitFor(() => expect(result.current.every((entry) => entry.cards.length === 1)).toBe(true));
  expect(threadReferenceCards).toHaveBeenCalledTimes(5);
});
