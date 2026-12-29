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
  /**
   * Pause optional capability reads while the workspace is covered or the
   * window is hidden, preserving already-resolved flags for the same subject
   * so mounted tools stay intact and resume once on return.
   */
  readonly paused?: boolean;
  readonly agentRunClient?: AgentRunClient;
  readonly addAgentInvoked: boolean;
  readonly canvasClient?: CanvasClient;
  readonly hasAppleSimulator: boolean;
  readonly hasWrittenDocument: boolean;
  /** Owning host id so colliding thread IDs on distinct computers never share replies. */
  readonly hostId?: string;
  readonly mode: ThreadRoute;
  readonly planClient?: PlanClient;
  readonly projectId?: ProjectId;
  readonly shipClient?: ShipClient;
  readonly threadId?: string;
}

interface SubjectFlag {
  readonly subjectKey?: string;
  readonly value: boolean | "unknown";
}

const UNKNOWN_FLAG: SubjectFlag = { value: "unknown" };

function capabilitySubjectKey(
  hostId: string | undefined,
  mode: ThreadRoute,
  threadId: string | undefined,
): string | undefined {
  return threadId === undefined ? undefined : `${hostId ?? "local"}:${mode}:${threadId}`;
}

export function useDockToolCapabilities(
  options: UseDockToolCapabilitiesOptions,
): DockToolCapabilities {
  const [plan, setPlan] = useState<SubjectFlag>(UNKNOWN_FLAG);
  const [canvas, setCanvas] = useState<SubjectFlag>(UNKNOWN_FLAG);
  const [childRuns, setChildRuns] = useState<SubjectFlag>(UNKNOWN_FLAG);
  const enabled = options.enabled !== false;
  const paused = options.paused === true;
  const { agentRunClient, canvasClient, hostId, mode, planClient, projectId, threadId } = options;
  const subjectKey = capabilitySubjectKey(hostId, mode, threadId);
  // Only folder and checkout threads carry a plan; the host refuses the read for a
  // Text thread, which showed as a 403 in the console on every Chat open.
  const planless = mode === THREAD_ROUTE.text;

  useEffect(() => {
    let alive = true;
    if (!enabled) {
      setPlan({ ...(subjectKey === undefined ? {} : { subjectKey }), value: "unknown" });
      return;
    }
    if (
      subjectKey === undefined ||
      threadId === undefined ||
      planClient === undefined ||
      planless
    ) {
      setPlan({ ...(subjectKey === undefined ? {} : { subjectKey }), value: false });
      return () => {
        alive = false;
      };
    }
    if (paused) {
      // Keep resolved capability for the same subject; clear immediately if the subject changed.
      setPlan((current) =>
        current.subjectKey === subjectKey ? current : { subjectKey, value: "unknown" },
      );
      return () => {
        alive = false;
      };
    }
    setPlan((current) =>
      current.subjectKey === subjectKey ? current : { subjectKey, value: "unknown" },
    );
    let updated = false;
    const unsubscribe = planClient.subscribeUpdates?.((projection) => {
      if (!alive || String(projection.plan.threadId) !== threadId) return;
      updated = true;
      setPlan({ subjectKey, value: isCurrentPlanArtifact(projection.plan) });
    });
    void planClient
      .read(threadId)
      .then((projection) => {
        if (alive && !updated)
          setPlan({ subjectKey, value: isCurrentPlanArtifact(projection.plan) });
      })
      .catch(() => {
        if (alive && !updated) setPlan({ subjectKey, value: false });
      });
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [enabled, paused, planClient, planless, subjectKey, threadId]);

  // Delivery belongs to existing checkout threads. Its destinations belong to
  // the host client, so switching between those threads on the same host needs no second read.
  const deliveryHostKey = hostId ?? "local";
  const shipClient =
    enabled && mode === THREAD_ROUTE.checkout && threadId !== undefined
      ? options.shipClient
      : undefined;
  const [delivery, setDelivery] = useState<{
    readonly client: ShipClient;
    readonly hostKey: string;
    readonly value: boolean;
  }>();
  useEffect(() => {
    if (shipClient === undefined) {
      setDelivery(undefined);
      return;
    }
    if (paused) {
      setDelivery((current) =>
        current !== undefined &&
        current.client === shipClient &&
        current.hostKey === deliveryHostKey
          ? current
          : undefined,
      );
      return;
    }
    const controller = new AbortController();
    let updated = false;
    const unsubscribe = shipClient.subscribeTargetsChanged?.((targets) => {
      if (controller.signal.aborted) return;
      updated = true;
      setDelivery({
        client: shipClient,
        hostKey: deliveryHostKey,
        value: hasActionableDelivery({ targets }),
      });
    });
    void shipClient
      .targets(controller.signal)
      .then((targets) => {
        if (!controller.signal.aborted && !updated)
          setDelivery({
            client: shipClient,
            hostKey: deliveryHostKey,
            value: hasActionableDelivery({ targets }),
          });
      })
      .catch(() => {
        if (!controller.signal.aborted && !updated)
          setDelivery({ client: shipClient, hostKey: deliveryHostKey, value: false });
      });
    return () => {
      controller.abort();
      unsubscribe?.();
    };
  }, [deliveryHostKey, paused, shipClient]);

  useEffect(() => {
    if (
      !enabled ||
      subjectKey === undefined ||
      threadId === undefined ||
      canvasClient === undefined
    ) {
      setCanvas({
        ...(subjectKey === undefined ? {} : { subjectKey }),
        value: enabled ? false : "unknown",
      });
      return;
    }
    if (paused) {
      setCanvas((current) =>
        current.subjectKey === subjectKey ? current : { subjectKey, value: "unknown" },
      );
      return;
    }
    setCanvas((current) =>
      current.subjectKey === subjectKey ? current : { subjectKey, value: "unknown" },
    );
    return watchThreadCanvasCards(
      canvasClient,
      { mode, threadId, projectId: projectId ?? null },
      undefined,
      (cards) => setCanvas({ subjectKey, value: cards?.some(isAuthorizedCanvasDocument) ?? false }),
    );
  }, [canvasClient, enabled, mode, paused, projectId, subjectKey, threadId]);

  useEffect(() => {
    let alive = true;
    if (!enabled) {
      setChildRuns({ ...(subjectKey === undefined ? {} : { subjectKey }), value: "unknown" });
      return;
    }
    if (subjectKey === undefined || threadId === undefined || agentRunClient === undefined) {
      setChildRuns({ ...(subjectKey === undefined ? {} : { subjectKey }), value: false });
      return () => {
        alive = false;
      };
    }
    if (paused) {
      setChildRuns((current) =>
        current.subjectKey === subjectKey ? current : { subjectKey, value: "unknown" },
      );
      return () => {
        alive = false;
      };
    }
    setChildRuns((current) =>
      current.subjectKey === subjectKey ? current : { subjectKey, value: "unknown" },
    );
    let parentThreadId;
    try {
      parentThreadId = decodeAgentRunParentThreadId(threadId);
    } catch {
      setChildRuns({ subjectKey, value: false });
      return () => {
        alive = false;
      };
    }
    void agentRunClient
      .parentSummary(parentThreadId)
      .then((summary) => {
        if (alive) setChildRuns({ subjectKey, value: summary.entries.length > 0 });
      })
      .catch(() => {
        if (alive) setChildRuns({ subjectKey, value: false });
      });
    return () => {
      alive = false;
    };
  }, [agentRunClient, enabled, paused, subjectKey, threadId]);

  if (threadId === undefined || subjectKey === undefined) {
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
    hasPlanArtifact: plan.subjectKey === subjectKey ? plan.value : "unknown",
    hasDelivery: !enabled
      ? "unknown"
      : shipClient === undefined
        ? false
        : delivery?.client === shipClient && delivery.hostKey === deliveryHostKey
          ? delivery.value
          : "unknown",
    hasCanvasDocument: canvas.subjectKey === subjectKey ? canvas.value : "unknown",
    hasWrittenDocument: options.hasWrittenDocument,
    hasAppleSimulator: options.hasAppleSimulator,
    hasChildRuns: childRuns.subjectKey === subjectKey ? childRuns.value : "unknown",
    addAgentInvoked: options.addAgentInvoked,
    hasExistingThread: true,
  };
}
