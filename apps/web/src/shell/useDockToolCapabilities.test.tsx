import { act, renderHook, waitFor } from "@testing-library/react";
import { decodeShipTarget, type ShipTarget } from "@octant/contracts";
import type { ShipClient } from "@octant/client-runtime/ship-client";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { createPlanClient } from "@octant/client-runtime/plan-client";
import { usePlanController } from "../plan/usePlanController";
import { describe, expect, it, vi } from "vitest";
import { useDockToolCapabilities } from "./useDockToolCapabilities";

describe("useDockToolCapabilities", () => {
  it("keeps the dock and another plan reader current after this window proposes and withdraws", async () => {
    const threadId = "10000000-0000-4000-8000-000000000001";
    let withdrawn = false;
    const planClient = createPlanClient({
      baseUrl: "http://127.0.0.1:14783",
      windowCapability: "test-capability",
      fetch: vi.fn(async (_input, init) => {
        if (init?.method === "GET") return Response.json({ plan: null, history: [] });
        const plan = {
          id: "20000000-0000-4000-8000-000000000001",
          threadId,
          revisionId: "30000000-0000-4000-8000-000000000001",
          title: "Check the proposal",
          status: withdrawn ? "withdrawn" : "proposed",
          steps: [
            {
              stepId: "40000000-0000-4000-8000-000000000001",
              position: 0,
              title: "Inspect",
              status: "pending",
            },
          ],
          proposedAt: "2026-10-19T20:00:00.000Z",
          updatedAt: "2026-10-19T20:00:00.000Z",
          version: withdrawn ? 2 : 1,
        };
        return Response.json({ plan, history: [] });
      }),
    });
    const { result } = renderHook(() => ({
      author: usePlanController({ client: planClient, enabled: true, threadId }),
      reader: usePlanController({ client: planClient, enabled: true, threadId }),
      dock: useDockToolCapabilities({
        planClient,
        threadId,
        mode: "code",
        addAgentInvoked: false,
        hasAppleSimulator: false,
        hasWrittenDocument: false,
      }),
    }));
    await waitFor(() => expect(result.current.author.status).toBe("ready"));
    expect(result.current.dock.hasPlanArtifact).toBe(false);
    await act(async () => {
      await result.current.author.propose("Check the proposal", [{ title: "Inspect" }]);
    });
    expect(result.current.dock.hasPlanArtifact).toBe(true);
    expect(result.current.reader.plan?.status).toBe("proposed");
    withdrawn = true;
    await act(async () => {
      await result.current.reader.withdraw();
    });
    expect(result.current.dock.hasPlanArtifact).toBe(false);
    expect(result.current.author.plan?.status).toBe("withdrawn");
  });

  it("defers auxiliary capability reads until the primary thread is display-ready", async () => {
    const planClient = { read: vi.fn(async () => ({ plan: null, history: [] })) };
    const shipClient = { targets: vi.fn(async () => []) };
    const canvasClient = { threadReferenceCards: vi.fn(async () => ({ cards: [] })) };
    const agentRunClient = { parentSummary: vi.fn(async () => ({ entries: [] })) };
    const { rerender } = renderHook(
      ({ enabled }) =>
        useDockToolCapabilities({
          enabled,
          addAgentInvoked: false,
          hasAppleSimulator: false,
          hasWrittenDocument: false,
          mode: "code",
          threadId: "10000000-0000-4000-8000-000000000001",
          planClient: planClient as never,
          shipClient: shipClient as never,
          canvasClient: canvasClient as never,
          agentRunClient: agentRunClient as never,
        }),
      { initialProps: { enabled: false } },
    );

    expect(planClient.read).not.toHaveBeenCalled();
    expect(shipClient.targets).not.toHaveBeenCalled();
    expect(canvasClient.threadReferenceCards).not.toHaveBeenCalled();
    expect(agentRunClient.parentSummary).not.toHaveBeenCalled();

    rerender({ enabled: true });
    await waitFor(() => expect(planClient.read).toHaveBeenCalledOnce());
    expect(shipClient.targets).toHaveBeenCalledOnce();
    expect(canvasClient.threadReferenceCards).toHaveBeenCalledOnce();
    expect(agentRunClient.parentSummary).toHaveBeenCalledOnce();
  });

  it("reads and follows Delivery only for existing checkout threads and keeps newer destination changes", async () => {
    const initial = Promise.withResolvers<ReadonlyArray<ShipTarget>>();
    const targets = vi.fn((_signal?: AbortSignal) => initial.promise);
    const unsubscribe = vi.fn();
    const subscribeTargetsChanged = vi.fn<NonNullable<ShipClient["subscribeTargetsChanged"]>>(
      () => unsubscribe,
    );
    const shipClient = { targets, execute: vi.fn(), subscribeTargetsChanged };
    const initialProps: { mode: ThreadRoute; threadId?: string } = {
      mode: "chat",
      threadId: "chat",
    };
    const { result, rerender } = renderHook(
      ({ mode, threadId }) =>
        useDockToolCapabilities({
          addAgentInvoked: false,
          hasAppleSimulator: false,
          hasWrittenDocument: false,
          mode,
          ...(threadId === undefined ? {} : { threadId }),
          shipClient,
        }),
      { initialProps },
    );
    rerender({ mode: "work", threadId: "work" });
    rerender({ mode: "code" });
    expect(targets).not.toHaveBeenCalled();
    expect(subscribeTargetsChanged).not.toHaveBeenCalled();

    rerender({ mode: "code", threadId: "first" });
    rerender({ mode: "code", threadId: "second" });
    expect(targets).toHaveBeenCalledOnce();
    expect(subscribeTargetsChanged).toHaveBeenCalledOnce();
    const target = decodeShipTarget({
      id: "00000000-0000-4000-8000-000000000702",
      extensionId: "ship-to-a-branch",
      displayName: "Public site",
      destination: {
        kind: "git-branch",
        remoteName: "origin",
        branch: "published",
        artifactDirectory: "dist",
      },
      enabled: true,
      version: 2,
      updatedAt: "2026-08-19T09:00:00.000Z",
    });
    act(() => subscribeTargetsChanged.mock.calls[0]?.[0]([target]));
    await act(async () => {
      initial.resolve([]);
    });
    expect(result.current.hasDelivery).toBe(true);

    rerender({ mode: "work", threadId: "work" });
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(targets.mock.calls[0]?.[0]?.aborted).toBe(true);
    expect(result.current.hasDelivery).toBe(false);
  });

  it("asks for no plan on a text thread, which cannot have one, and reads it on Work and Code", async () => {
    const planClient = { read: vi.fn(async () => ({ plan: null, history: [] })) };
    const { result, rerender } = renderHook(
      ({ mode, threadId }) =>
        useDockToolCapabilities({
          addAgentInvoked: false,
          hasAppleSimulator: false,
          hasWrittenDocument: false,
          mode,
          threadId,
          planClient: planClient as never,
        }),
      {
        initialProps: {
          mode: "chat" as ThreadRoute,
          threadId: "10000000-0000-4000-8000-000000000001",
        },
      },
    );

    expect(result.current.hasPlanArtifact).toBe(false);
    expect(planClient.read).not.toHaveBeenCalled();

    for (const [mode, threadId] of [
      ["work", "10000000-0000-4000-8000-000000000002"],
      ["code", "10000000-0000-4000-8000-000000000003"],
    ] as const) {
      rerender({ mode, threadId });
      await waitFor(() => expect(planClient.read).toHaveBeenLastCalledWith(threadId));
      await waitFor(() => expect(result.current.hasPlanArtifact).toBe(false));
    }
  });
});
