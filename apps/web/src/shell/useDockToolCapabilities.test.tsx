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

  it("rejects out-of-order capability replies across panes and colliding thread IDs on distinct computers", async () => {
    const sharedThreadId = "10000000-0000-4000-8000-000000000099";
    const hostAPlan = Promise.withResolvers<{
      readonly plan: { readonly status: "proposed" } | null;
      readonly history: [];
    }>();
    const hostBPlan = Promise.withResolvers<{
      readonly plan: { readonly status: "proposed" } | null;
      readonly history: [];
    }>();
    const hostARuns = Promise.withResolvers<{ readonly entries: ReadonlyArray<unknown> }>();
    const hostBRuns = Promise.withResolvers<{ readonly entries: ReadonlyArray<unknown> }>();

    const hostAClients = {
      planClient: { read: vi.fn(() => hostAPlan.promise) },
      agentRunClient: { parentSummary: vi.fn(() => hostARuns.promise) },
    };
    const hostBClients = {
      planClient: { read: vi.fn(() => hostBPlan.promise) },
      agentRunClient: { parentSummary: vi.fn(() => hostBRuns.promise) },
    };

    const { result, rerender } = renderHook(
      ({ hostId, clients }: { hostId: string; clients: typeof hostAClients }) =>
        useDockToolCapabilities({
          addAgentInvoked: false,
          hasAppleSimulator: false,
          hasWrittenDocument: false,
          hostId,
          mode: "code",
          threadId: sharedThreadId,
          planClient: clients.planClient as never,
          agentRunClient: clients.agentRunClient as never,
        }),
      { initialProps: { hostId: "host-a", clients: hostAClients } },
    );

    expect(hostAClients.planClient.read).toHaveBeenCalledOnce();
    expect(hostAClients.agentRunClient.parentSummary).toHaveBeenCalledOnce();

    // Switch to another computer carrying the exact same thread ID before host A replies.
    rerender({ hostId: "host-b", clients: hostBClients });
    expect(result.current.hasPlanArtifact).toBe("unknown");
    expect(result.current.hasChildRuns).toBe("unknown");

    // Host B replies first (no plan, no child runs).
    await act(async () => {
      hostBPlan.resolve({ plan: null, history: [] });
      hostBRuns.resolve({ entries: [] });
    });
    expect(result.current.hasPlanArtifact).toBe(false);
    expect(result.current.hasChildRuns).toBe(false);

    // Host A's older reply now arrives late claiming plan + child runs: must be rejected!
    await act(async () => {
      hostAPlan.resolve({ plan: { status: "proposed" }, history: [] });
      hostARuns.resolve({ entries: [{ runId: "run-1" }] });
    });
    expect(result.current.hasPlanArtifact).toBe(false);
    expect(result.current.hasChildRuns).toBe(false);
  });

  it("pauses optional capability reads while covered or hidden and resumes once on return", async () => {
    const threadA = "10000000-0000-4000-8000-000000000011";
    const threadB = "10000000-0000-4000-8000-000000000022";
    const planClient = { read: vi.fn(async () => ({ plan: { status: "proposed" }, history: [] })) };
    const shipClient = { targets: vi.fn(async () => []) };
    const canvasClient = { threadReferenceCards: vi.fn(async () => ({ cards: [] })) };
    const agentRunClient = { parentSummary: vi.fn(async () => ({ entries: [] })) };

    const { result, rerender } = renderHook(
      ({ paused, threadId }: { paused: boolean; threadId: string }) =>
        useDockToolCapabilities({
          paused,
          addAgentInvoked: false,
          hasAppleSimulator: false,
          hasWrittenDocument: false,
          hostId: "local",
          mode: "code",
          threadId,
          planClient: planClient as never,
          shipClient: shipClient as never,
          canvasClient: canvasClient as never,
          agentRunClient: agentRunClient as never,
        }),
      { initialProps: { paused: false, threadId: threadA } },
    );

    await waitFor(() => expect(result.current.hasPlanArtifact).toBe(true));
    expect(planClient.read).toHaveBeenCalledTimes(1);
    expect(shipClient.targets).toHaveBeenCalledTimes(1);
    expect(canvasClient.threadReferenceCards).toHaveBeenCalledTimes(1);
    expect(agentRunClient.parentSummary).toHaveBeenCalledTimes(1);

    // Covering/hiding pauses optional reads while preserving resolved flags for the same thread.
    rerender({ paused: true, threadId: threadA });
    expect(result.current.hasPlanArtifact).toBe(true);
    expect(planClient.read).toHaveBeenCalledTimes(1);
    expect(shipClient.targets).toHaveBeenCalledTimes(1);
    expect(canvasClient.threadReferenceCards).toHaveBeenCalledTimes(1);
    expect(agentRunClient.parentSummary).toHaveBeenCalledTimes(1);

    // Switching threads while paused clears stale capabilities without issuing reads until visible.
    rerender({ paused: true, threadId: threadB });
    expect(result.current.hasPlanArtifact).toBe("unknown");
    expect(planClient.read).toHaveBeenCalledTimes(1);
    expect(agentRunClient.parentSummary).toHaveBeenCalledTimes(1);

    // Uncovering/returning resumes optional reads exactly once for the new subject.
    rerender({ paused: false, threadId: threadB });
    await waitFor(() => expect(planClient.read).toHaveBeenCalledTimes(2));
    expect(planClient.read).toHaveBeenLastCalledWith(threadB);
    expect(shipClient.targets).toHaveBeenCalledTimes(2);
    expect(canvasClient.threadReferenceCards).toHaveBeenCalledTimes(2);
    expect(agentRunClient.parentSummary).toHaveBeenCalledTimes(2);
  });
});
