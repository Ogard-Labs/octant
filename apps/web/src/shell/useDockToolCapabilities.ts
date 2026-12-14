import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { PlanClient } from "@octant/client-runtime/plan-client";
import type { ShipClient } from "@octant/client-runtime/ship-client";
import { decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import type { OctantMode } from "@octant/contracts/modes";
import type { ProjectId } from "@octant/contracts/projects";
import { useEffect, useState } from "react";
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
  readonly mode: OctantMode;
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
  const { agentRunClient, canvasClient, mode, planClient, projectId, shipClient, threadId } =
    options;
  // Only Work and Code threads carry a plan; the host refuses the read for a
  // Chat thread, which showed as a 403 in the console on every Chat open.
  const planless = mode === "chat";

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

  const [deliveryState, setDeliveryState] = useState<{
    readonly client: typeof shipClient;
    readonly value: boolean | "unknown";
  }>(() => ({ client: shipClient, value: "unknown" }));
  useEffect(() => {
    let alive = true;
    if (!enabled) {
      setDeliveryState({ client: shipClient, value: "unknown" });
      return;
    }
    if (shipClient === undefined) {
      setDeliveryState({ client: undefined, value: false });
      return;
    }
    // `shipClient.targets()` is host/project-scoped, not per-thread; avoid
    // re-fetching on every thread switch once loaded for this client.
    setDeliveryState((current) =>
      current.client === shipClient && current.value !== "unknown"
        ? current
        : { client: shipClient, value: "unknown" },
    );
    const unsubscribe = shipClient.subscribeTargetsChanged?.((targets) => {
      if (alive) {
        setDeliveryState({ client: shipClient, value: hasActionableDelivery({ targets }) });
      }
    });
    void shipClient
      .targets()
      .then((targets) => {
        if (alive)
          setDeliveryState({ client: shipClient, value: hasActionableDelivery({ targets }) });
      })
      .catch(() => {
        if (alive) setDeliveryState({ client: shipClient, value: false });
      });
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [enabled, shipClient]);
  const delivery: ThreadFlag = !enabled
    ? { ...(threadId === undefined ? {} : { threadId }), value: "unknown" }
    : threadId === undefined || shipClient === undefined
      ? { ...(threadId === undefined ? {} : { threadId }), value: false }
      : {
          threadId,
          value: deliveryState.client === shipClient ? deliveryState.value : "unknown",
        };

  useEffect(() => {
    let alive = true;
    if (!enabled) {
      setCanvas({ ...(threadId === undefined ? {} : { threadId }), value: "unknown" });
      return;
    }
    if (threadId === undefined || canvasClient === undefined) {
      setCanvas({ ...(threadId === undefined ? {} : { threadId }), value: false });
      return () => {
        alive = false;
      };
    }
    setCanvas({ threadId, value: "unknown" });
    void canvasClient
      .threadReferenceCards({
        mode,
        threadId,
        projectId: projectId ?? null,
      })
      .then((outcome) => {
        if (alive) {
          setCanvas({ threadId, value: outcome.cards.some(isAuthorizedCanvasDocument) });
        }
      })
      .catch(() => {
        if (alive) setCanvas({ threadId, value: false });
      });
    return () => {
      alive = false;
    };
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
    hasDelivery: delivery.threadId === threadId ? delivery.value : "unknown",
    hasCanvasDocument: canvas.threadId === threadId ? canvas.value : "unknown",
    hasWrittenDocument: options.hasWrittenDocument,
    hasAppleSimulator: options.hasAppleSimulator,
    hasChildRuns: childRuns.threadId === threadId ? childRuns.value : "unknown",
    addAgentInvoked: options.addAgentInvoked,
    hasExistingThread: true,
  };
}
