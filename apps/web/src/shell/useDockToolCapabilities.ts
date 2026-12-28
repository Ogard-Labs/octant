import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { PlanClient } from "@octant/client-runtime/plan-client";
import type { ShipClient } from "@octant/client-runtime/ship-client";
import { decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectId } from "@octant/contracts/projects";
import { useEffect, useState } from "react";
import { watchThreadCanvasCards } from "../canvas/watchThreadCanvasCards";
import {
  hasActionableDelivery,
  isAuthorizedCanvasDocument,
  isCurrentPlanArtifact,
  type DockToolCapabilities,
} from "./dockToolAvailability";

export interface UseDockToolCapabilitiesOptions {
  readonly enabled?: boolean;
  readonly agentRunClient?: AgentRunClient;
  readonly addAgentInvoked: boolean;
  readonly canvasClient?: CanvasClient;
  readonly hasAppleSimulator: boolean;
  readonly hasWrittenDocument: boolean;
  readonly mode: ThreadRoute;
  readonly planClient?: PlanClient;
  readonly projectId?: ProjectId;
  readonly shipClient?: ShipClient;
  readonly threadId?: string;
}

interface ThreadFlag {
  readonly threadId?: string;
  readonly value: boolean | "unknown";
}

const UNKNOWN_FLAG: ThreadFlag = { value: "unknown" };

export function useDockToolCapabilities(
  options: UseDockToolCapabilitiesOptions,
): DockToolCapabilities {
  const [plan, setPlan] = useState<ThreadFlag>(UNKNOWN_FLAG);
  const [canvas, setCanvas] = useState<ThreadFlag>(UNKNOWN_FLAG);
  const [childRuns, setChildRuns] = useState<ThreadFlag>(UNKNOWN_FLAG);
  const enabled = options.enabled !== false;
  const { agentRunClient, canvasClient, mode, planClient, projectId, threadId } = options;
  // Only folder and checkout threads carry a plan; the host refuses the read for a
  // Text thread, which showed as a 403 in the console on every Chat open.
  const planless = mode === THREAD_ROUTE.text;

  useEffect(() => {
    let alive = true;
    if (!enabled) {
      setPlan({ ...(threadId === undefined ? {} : { threadId }), value: "unknown" });
      return;
    }
    if (threadId === undefined || planClient === undefined || planless) {
      setPlan({ ...(threadId === undefined ? {} : { threadId }), value: false });
      return () => {
        alive = false;
      };
    }
    setPlan({ threadId, value: "unknown" });
    let updated = false;
    const unsubscribe = planClient.subscribeUpdates?.((projection) => {
      if (!alive || String(projection.plan.threadId) !== threadId) return;
      updated = true;
      setPlan({ threadId, value: isCurrentPlanArtifact(projection.plan) });
    });
    void planClient
      .read(threadId)
      .then((projection) => {
        if (alive && !updated) setPlan({ threadId, value: isCurrentPlanArtifact(projection.plan) });
      })
      .catch(() => {
        if (alive && !updated) setPlan({ threadId, value: false });
      });
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [enabled, planClient, planless, threadId]);

  // Delivery belongs to existing checkout threads. Its destinations belong to
  // the host client, so switching between those threads needs no second read.
  const shipClient =
    enabled && mode === THREAD_ROUTE.checkout && threadId !== undefined
      ? options.shipClient
      : undefined;
  const [delivery, setDelivery] = useState<{
    readonly client: ShipClient;
    readonly value: boolean;
  }>();
  useEffect(() => {
    if (shipClient === undefined) {
      setDelivery(undefined);
      return;
    }
    const controller = new AbortController();
    let updated = false;
    const unsubscribe = shipClient.subscribeTargetsChanged?.((targets) => {
      if (controller.signal.aborted) return;
      updated = true;
      setDelivery({ client: shipClient, value: hasActionableDelivery({ targets }) });
    });
    void shipClient
      .targets(controller.signal)
      .then((targets) => {
        if (!controller.signal.aborted && !updated)
          setDelivery({ client: shipClient, value: hasActionableDelivery({ targets }) });
      })
      .catch(() => {
        if (!controller.signal.aborted && !updated)
          setDelivery({ client: shipClient, value: false });
      });
    return () => {
      controller.abort();
      unsubscribe?.();
    };
  }, [shipClient]);

  useEffect(() => {
    if (!enabled || threadId === undefined || canvasClient === undefined) {
      setCanvas({
        ...(threadId === undefined ? {} : { threadId }),
        value: enabled ? false : "unknown",
      });
      return;
    }
    setCanvas({ threadId, value: "unknown" });
    return watchThreadCanvasCards(
      canvasClient,
      { mode, threadId, projectId: projectId ?? null },
      undefined,
      (cards) => setCanvas({ threadId, value: cards?.some(isAuthorizedCanvasDocument) ?? false }),
    );
  }, [canvasClient, enabled, mode, projectId, threadId]);

  useEffect(() => {
    let alive = true;
    if (!enabled) {
      setChildRuns({ ...(threadId === undefined ? {} : { threadId }), value: "unknown" });
      return;
    }
    if (threadId === undefined || agentRunClient === undefined) {
      setChildRuns({ ...(threadId === undefined ? {} : { threadId }), value: false });
      return () => {
        alive = false;
      };
    }
    setChildRuns({ threadId, value: "unknown" });
    let parentThreadId;
    try {
      parentThreadId = decodeAgentRunParentThreadId(threadId);
    } catch {
      setChildRuns({ threadId, value: false });
      return () => {
        alive = false;
      };
    }
    void agentRunClient
      .parentSummary(parentThreadId)
      .then((summary) => {
        if (alive) setChildRuns({ threadId, value: summary.entries.length > 0 });
      })
      .catch(() => {
        if (alive) setChildRuns({ threadId, value: false });
      });
    return () => {
      alive = false;
    };
  }, [agentRunClient, enabled, threadId]);

  if (threadId === undefined) {
    return {
      hasPlanArtifact: false,
      hasDelivery: false,
      hasCanvasDocument: false,
      hasWrittenDocument: false,
      hasAppleSimulator: false,
      hasChildRuns: false,
      addAgentInvoked: false,
      hasExistingThread: false,
    };
  }
  return {
    hasPlanArtifact: plan.threadId === threadId ? plan.value : "unknown",
    hasDelivery: !enabled
      ? "unknown"
      : shipClient === undefined
        ? false
        : delivery?.client === shipClient
          ? delivery.value
          : "unknown",
    hasCanvasDocument: canvas.threadId === threadId ? canvas.value : "unknown",
    hasWrittenDocument: options.hasWrittenDocument,
    hasAppleSimulator: options.hasAppleSimulator,
    hasChildRuns: childRuns.threadId === threadId ? childRuns.value : "unknown",
    addAgentInvoked: options.addAgentInvoked,
    hasExistingThread: true,
  };
}
