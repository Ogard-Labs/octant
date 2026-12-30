import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ProjectId, ThreadId } from "@octant/contracts";
import type {
  CoordinatorDependencyEdge,
  CoordinatorDependencyNode,
  CoordinatorDoneWhenConditionEvidence,
  CoordinatorWaitingReason,
  CoordinatorWorkspaceGraphSnapshot,
} from "@octant/contracts/coordinator-delegation-graph";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  accessLevelName,
  layerCoordinatorDependencyGraph,
  WORKER_ROLE_NAMES,
} from "@octant/domain";
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { PendingRequestRow } from "../pendingRequests/PendingRequestRow";
import { pendingRequestKey } from "../pendingRequests/pendingRequests";
import {
  usePendingRequestRows,
  type PendingRequestRowsSource,
} from "../pendingRequests/usePendingRequestRows";
import { useMinuteTick } from "../polling/useMinuteTick";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import {
  Activity,
  CircleCheck,
  CircleDashed,
  CirclePause,
  CircleSlash,
  CircleX,
  Clock,
  EyeOff,
  GitPullRequest,
  Minus,
  RefreshCw,
  ReviewDiff,
  TriangleAlert,
} from "../ui/icons";
import type { CoordinatorWorkerRow } from "./coordinatorWorkerPanel";
import type { CoordinatorWorkerRequestSource } from "./CoordinatorWorkerRequests";
import type { CoordinatorConversationTargetInput } from "./coordinatorWorkersPanelStore";

const CODE_MODES = [THREAD_ROUTE.checkout] as const;
const EMPTY_EDGES: ReadonlyArray<CoordinatorDependencyEdge> = [];
const EMPTY_DONE_WHEN: ReadonlyArray<CoordinatorDoneWhenConditionEvidence> = [];

interface ConnectorSegment {
  readonly key: string;
  readonly d: string;
  readonly blocked: boolean;
}

function statusMeta(status: CoordinatorDependencyNode["status"]): {
  readonly label: string;
  readonly Icon: typeof Activity;
} {
  switch (status) {
    case "proposed":
      return { label: "Proposed", Icon: CircleDashed };
    case "held":
      return { label: "Held for review", Icon: CirclePause };
    case "queued":
      return { label: "Queued · no thread yet", Icon: Clock };
    case "working":
      return { label: "Working", Icon: Activity };
    case "needs-you":
      return { label: "Needs your input", Icon: TriangleAlert };
    case "blocked":
      return { label: "Blocked", Icon: CircleSlash };
    case "failed":
      return { label: "Failed", Icon: CircleX };
    case "cancelled":
      return { label: "Cancelled", Icon: Minus };
    case "finished":
      return { label: "Finished", Icon: CircleCheck };
    case "in-review":
      return { label: "In review", Icon: GitPullRequest };
    case "settled":
      return { label: "Completed", Icon: CircleCheck };
  }
}

function waitingReasonText(
  reason: CoordinatorWaitingReason | undefined,
  titleById: ReadonlyMap<string, string>,
): string | undefined {
  if (reason === undefined) return undefined;
  const names = (reason.prerequisiteIds ?? []).map((id) => titleById.get(id) ?? id);
  switch (reason.kind) {
    case "missing-prerequisites":
      return names.length > 0 ? `Waiting on prerequisites: ${names.join(", ")}` : reason.message;
    case "capacity-wait":
      return reason.message;
    case "prerequisite-failed":
      return names.length > 0
        ? `Blocked by failed prerequisite: ${names.join(", ")}`
        : reason.message;
    case "prerequisite-archived":
      return names.length > 0
        ? `Blocked by archived prerequisite: ${names.join(", ")} (cannot retry archived worker)`
        : reason.message;
    case "pending-request":
      return reason.message;
    case "held":
      return reason.message;
    case "awaiting-approval":
      return reason.message;
  }
}

function synthesizeFallbackNodes(
  rows: ReadonlyArray<CoordinatorWorkerRow>,
): ReadonlyArray<CoordinatorDependencyNode> {
  return rows.map((row) => ({
    assignmentId: row.threadId,
    kind: "worker",
    threadId: row.threadId as ThreadId,
    title: row.title,
    status:
      row.state === "working"
        ? "working"
        : row.state === "needs-you"
          ? "needs-you"
          : row.state === "failed"
            ? "failed"
            : row.state === "settled"
              ? "settled"
              : row.state === "in-review"
                ? "in-review"
                : "finished",
    destination: {
      projectId: "00000000-0000-4000-8000-000000000000" as ProjectId,
      projectName: "Project",
    },
    modelName: row.modelLabel,
    ...(row.updatedAt === undefined ? {} : { updatedAt: row.updatedAt as never }),
  }));
}

export interface CoordinatorDependencyGraphProps {
  readonly coordinatorThreadId: string;
  readonly snapshot?: CoordinatorWorkspaceGraphSnapshot;
  readonly loading: boolean;
  readonly stale: boolean;
  readonly error?: string;
  readonly rows: ReadonlyArray<CoordinatorWorkerRow>;
  readonly fullPane: boolean;
  readonly selectedNodeId?: string;
  readonly onSelectNode: (nodeId: string | undefined) => void;
  readonly onRefresh: () => void;
  readonly onOpenWorker: (threadId: string) => void;
  readonly onInspectPartialEdits?: (threadId: ThreadId) => void;
  readonly onFollowUpWorker?: (threadId: ThreadId, prompt: string) => Promise<void>;
  readonly onOpenPlanOrProposal?: (target: CoordinatorConversationTargetInput) => void;
  readonly onSelectPullRequest?: (row: CoordinatorWorkerRow) => void;
  readonly pendingRequestSource?: CoordinatorWorkerRequestSource;
  readonly client?: Pick<CheckoutThreadClient, "readCoordinatorGraph">;
}

/**
 * Live Worker Dependency Graph rendered from host-recorded assignment facts
 * only. Opening, navigating, or refreshing this view starts no work.
 */
export function CoordinatorDependencyGraph(props: CoordinatorDependencyGraphProps) {
  const { snapshot, rows, fullPane, selectedNodeId, onSelectNode } = props;
  const headingId = useId();
  const followUpLabelId = useId();
  const canvasRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [connectors, setConnectors] = useState<ReadonlyArray<ConnectorSegment>>([]);
  const [canvasSize, setCanvasSize] = useState<{ readonly width: number; readonly height: number }>(
    { width: 0, height: 0 },
  );
  const [followUpText, setFollowUpText] = useState("");
  const [followUpBusy, setFollowUpBusy] = useState(false);
  const [followUpStatus, setFollowUpStatus] = useState<string>();

  const nodes: ReadonlyArray<CoordinatorDependencyNode> = useMemo(
    () => (snapshot !== undefined ? snapshot.nodes : synthesizeFallbackNodes(rows)),
    [snapshot, rows],
  );
  const edges: ReadonlyArray<CoordinatorDependencyEdge> = snapshot?.edges ?? EMPTY_EDGES;
  const doneWhen: ReadonlyArray<CoordinatorDoneWhenConditionEvidence> =
    snapshot?.doneWhen ?? EMPTY_DONE_WHEN;

  const nodeById = useMemo(
    () => new Map(nodes.map((node) => [node.assignmentId, node] as const)),
    [nodes],
  );

  const assignmentIdByThreadId = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of nodes) {
      if (node.threadId !== undefined) map.set(String(node.threadId), node.assignmentId);
    }
    return map;
  }, [nodes]);

  const layers = useMemo(() => {
    const raw = layerCoordinatorDependencyGraph(nodes, edges);
    return raw.map((layer) => ({
      layerIndex: layer.layerIndex,
      nodes: layer.nodeIds
        .map((id) => nodeById.get(id))
        .filter((node): node is CoordinatorDependencyNode => node !== undefined),
    }));
  }, [nodes, edges, nodeById]);

  const orderedNodes = useMemo(() => layers.flatMap((layer) => layer.nodes), [layers]);

  const titleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of nodes) {
      map.set(node.assignmentId, node.title);
      if (node.threadId !== undefined) map.set(String(node.threadId), node.title);
      if (node.proposalId !== undefined) map.set(node.proposalId, node.title);
    }
    return map;
  }, [nodes]);

  const incomingByNode = useMemo(() => {
    const map = new Map<string, CoordinatorDependencyEdge[]>();
    for (const edge of edges) {
      const list = map.get(edge.toId) ?? [];
      list.push(edge);
      map.set(edge.toId, list);
    }
    return map;
  }, [edges]);

  const outgoingByNode = useMemo(() => {
    const map = new Map<string, CoordinatorDependencyEdge[]>();
    for (const edge of edges) {
      const list = map.get(edge.fromId) ?? [];
      list.push(edge);
      map.set(edge.fromId, list);
    }
    return map;
  }, [edges]);

  const selectedNode = useMemo(() => {
    if (selectedNodeId !== undefined) {
      const found = nodeById.get(selectedNodeId);
      if (found !== undefined) return found;
    }
    return orderedNodes[0];
  }, [selectedNodeId, nodeById, orderedNodes]);

  // Measure node boxes to draw clean directed SVG prerequisite links.
  useLayoutEffect(() => {
    const container = canvasRef.current;
    if (container === null || edges.length === 0) {
      setConnectors((current) => (current.length === 0 ? current : []));
      return;
    }
    const measure = () => {
      const hostRect = container.getBoundingClientRect();
      if (hostRect.width <= 0 || hostRect.height <= 0) {
        setConnectors((current) => (current.length === 0 ? current : []));
        return;
      }
      setCanvasSize((current) =>
        current.width === hostRect.width && current.height === hostRect.height
          ? current
          : { width: hostRect.width, height: hostRect.height },
      );
      const next: ConnectorSegment[] = [];
      for (const edge of edges) {
        const fromEl = nodeRefs.current.get(edge.fromId);
        const toEl = nodeRefs.current.get(edge.toId);
        if (fromEl === undefined || toEl === undefined) continue;
        const fromRect = fromEl.getBoundingClientRect();
        const toRect = toEl.getBoundingClientRect();
        const x1 = fromRect.left - hostRect.left + fromRect.width / 2;
        const y1 = fromRect.bottom - hostRect.top;
        const x2 = toRect.left - hostRect.left + toRect.width / 2;
        const y2 = toRect.top - hostRect.top;
        const midY = y1 + (y2 - y1) / 2;
        const fromNode = nodeById.get(edge.fromId);
        const toNode = nodeById.get(edge.toId);
        const blocked =
          fromNode?.status === "failed" ||
          toNode?.status === "blocked" ||
          toNode?.waitingReason?.kind === "prerequisite-failed" ||
          toNode?.waitingReason?.kind === "prerequisite-archived";
        next.push({
          key: `${edge.fromId}->${edge.toId}`,
          d: `M ${String(x1)} ${String(y1)} C ${String(x1)} ${String(midY)}, ${String(x2)} ${String(midY)}, ${String(x2)} ${String(y2)}`,
          blocked,
        });
      }
      setConnectors(next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [edges, layers, fullPane, nodeById]);

  const now = useMinuteTick().getTime();
  const pendingSource = useMemo<PendingRequestRowsSource | undefined>(
    () =>
      props.pendingRequestSource === undefined
        ? undefined
        : { ...props.pendingRequestSource, modes: CODE_MODES, now },
    [props.pendingRequestSource, now],
  );
  const pendingRowsState = usePendingRequestRows(pendingSource);
  const selectedPendingRequest = useMemo(() => {
    if (selectedNode?.threadId === undefined || pendingRowsState.rows === undefined) {
      return undefined;
    }
    const workerThreadId = String(selectedNode.threadId);
    const candidates = pendingRowsState.rows.filter(
      (entry) =>
        entry.request.mode === THREAD_ROUTE.checkout &&
        String(entry.request.threadId) === workerThreadId &&
        entry.request.kind !== "decision",
    );
    const expectedKey = selectedNode.pendingRequest?.requestKey;
    if (expectedKey !== undefined) {
      const exact = candidates.find((entry) => {
        const key = pendingRequestKey(entry.request);
        if (key === expectedKey || key.slice(0, 256) === expectedKey) return true;
        if (entry.request.kind === "approval" && "approvalId" in entry.request.answer) {
          const id = String(entry.request.answer.approvalId);
          return expectedKey === id || expectedKey === `approval:${id}`;
        }
        if (entry.request.kind === "question" && "requestId" in entry.request.answer) {
          const id = String(entry.request.answer.requestId);
          return expectedKey === id || expectedKey === `question:${id}`;
        }
        return false;
      });
      if (exact !== undefined) return exact;
      // Fail closed when a specific non-escalation requestKey was recorded and
      // does not match any live pending request on this worker thread.
      if (!expectedKey.startsWith("escalation:")) return undefined;
    }
    return candidates[0];
  }, [selectedNode, pendingRowsState.rows]);

  function handleNodeKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentId: string): void {
    const index = orderedNodes.findIndex((node) => node.assignmentId === currentId);
    if (index === -1) return;
    let nextIndex: number | undefined;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIndex = (index + 1) % orderedNodes.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIndex = (index - 1 + orderedNodes.length) % orderedNodes.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = orderedNodes.length - 1;
    }
    if (nextIndex === undefined) return;
    event.preventDefault();
    const nextNode = orderedNodes[nextIndex];
    if (nextNode === undefined) return;
    onSelectNode(nextNode.assignmentId);
    nodeRefs.current.get(nextNode.assignmentId)?.focus();
  }

  async function submitFollowUp(threadId: ThreadId): Promise<void> {
    const trimmed = followUpText.trim();
    if (trimmed.length === 0 || props.onFollowUpWorker === undefined) return;
    setFollowUpBusy(true);
    setFollowUpStatus(undefined);
    try {
      await props.onFollowUpWorker(threadId, trimmed);
      setFollowUpText("");
      setFollowUpStatus("Follow-up sent to the same worker, keeping earlier edits.");
      props.onRefresh();
    } catch (caught) {
      setFollowUpStatus(
        caught instanceof Error ? caught.message : "Could not send follow-up to this worker.",
      );
    } finally {
      setFollowUpBusy(false);
    }
  }

  const isStale = props.stale || snapshot?.stale === true;
  const staleMessage =
    props.error ??
    snapshot?.staleReason ??
    "Live worker status may be out of date. Refresh to read the latest state from this computer.";

  const selectedIncoming =
    selectedNode === undefined ? [] : (incomingByNode.get(selectedNode.assignmentId) ?? []);
  const selectedOutgoing =
    selectedNode === undefined ? [] : (outgoingByNode.get(selectedNode.assignmentId) ?? []);
  const selectedWaiting =
    selectedNode === undefined
      ? undefined
      : waitingReasonText(selectedNode.waitingReason, titleById);
  const selectedRestricted =
    selectedNode?.restricted === true || selectedNode?.destination.restricted === true;

  return (
    <div
      aria-labelledby={headingId}
      className="coordinator-graph"
      data-full-pane={fullPane ? "true" : undefined}
    >
      <div className="coordinator-graph__toolbar">
        <span className="coordinator-graph__toolbar-meta" id={headingId}>
          {`${String(nodes.length)} ${nodes.length === 1 ? "assignment" : "assignments"} · ${String(edges.length)} recorded ${edges.length === 1 ? "link" : "links"}`}
        </span>
        <OctantButton
          disabled={props.loading}
          onClick={props.onRefresh}
          size="sm"
          type="button"
          variant="ghost"
        >
          <RefreshCw aria-hidden="true" size={16} />
          Refresh
        </OctantButton>
      </div>

      {isStale ? (
        <OctantAlert layout="row" tone="warning">
          {staleMessage}
        </OctantAlert>
      ) : null}

      {props.loading && nodes.length === 0 ? (
        <p className="coordinator-workers-panel__empty" role="status">
          Loading dependency graph…
        </p>
      ) : nodes.length === 0 ? (
        <p className="coordinator-workers-panel__empty">
          No recorded assignments or dependencies yet.
        </p>
      ) : (
        <div className="coordinator-graph__layout" data-full-pane={fullPane ? "true" : undefined}>
          <div className="coordinator-graph__canvas-wrap">
            <div
              aria-label="Recorded dependency graph"
              className="coordinator-graph__canvas"
              ref={canvasRef}
              role="region"
            >
              {connectors.length > 0 && canvasSize.width > 0 && canvasSize.height > 0 ? (
                <svg
                  aria-hidden="true"
                  className="coordinator-graph__edges"
                  height={canvasSize.height}
                  viewBox={`0 0 ${String(canvasSize.width)} ${String(canvasSize.height)}`}
                  width={canvasSize.width}
                >
                  <defs>
                    <marker
                      id={`arrow-${props.coordinatorThreadId}`}
                      markerHeight="7"
                      markerWidth="7"
                      orient="auto"
                      refX="6"
                      refY="3.5"
                    >
                      <path className="coordinator-graph__arrow" d="M 0 0 L 7 3.5 L 0 7 z" />
                    </marker>
                    <marker
                      id={`arrow-blocked-${props.coordinatorThreadId}`}
                      markerHeight="7"
                      markerWidth="7"
                      orient="auto"
                      refX="6"
                      refY="3.5"
                    >
                      <path
                        className="coordinator-graph__arrow coordinator-graph__arrow--blocked"
                        d="M 0 0 L 7 3.5 L 0 7 z"
                      />
                    </marker>
                  </defs>
                  {connectors.map((segment) => (
                    <path
                      className={
                        segment.blocked
                          ? "coordinator-graph__edge coordinator-graph__edge--blocked"
                          : "coordinator-graph__edge"
                      }
                      d={segment.d}
                      key={segment.key}
                      markerEnd={
                        segment.blocked
                          ? `url(#arrow-blocked-${props.coordinatorThreadId})`
                          : `url(#arrow-${props.coordinatorThreadId})`
                      }
                    />
                  ))}
                </svg>
              ) : null}

              <ol aria-label="Dependency stages" className="coordinator-graph__layers">
                {layers.map((layer) => (
                  <li className="coordinator-graph__layer" key={layer.layerIndex}>
                    <p className="coordinator-graph__layer-label">
                      {layer.nodes.length > 1
                        ? `Stage ${String(layer.layerIndex + 1)} · Parallel`
                        : `Stage ${String(layer.layerIndex + 1)}`}
                    </p>
                    <ul className="coordinator-graph__layer-nodes">
                      {layer.nodes.map((node) => {
                        const selected = selectedNode?.assignmentId === node.assignmentId;
                        const { label, Icon } = statusMeta(node.status);
                        const incoming = incomingByNode.get(node.assignmentId) ?? [];
                        const outgoing = outgoingByNode.get(node.assignmentId) ?? [];
                        const prereqNames = incoming.map(
                          (edge) => titleById.get(edge.fromId) ?? edge.fromId,
                        );
                        const inlineWait = waitingReasonText(node.waitingReason, titleById);
                        const restricted =
                          node.restricted === true || node.destination.restricted === true;
                        const edgeAnnouncement =
                          prereqNames.length > 0 ? `, depends on ${prereqNames.join(", ")}` : "";
                        const dependentAnnouncement =
                          outgoing.length > 0
                            ? `, followed by ${outgoing
                                .map((edge) => titleById.get(edge.toId) ?? edge.toId)
                                .join(", ")}`
                            : "";
                        return (
                          <li className="coordinator-graph__node-item" key={node.assignmentId}>
                            <OctantButton
                              aria-label={`${node.title}, ${label}${edgeAnnouncement}${dependentAnnouncement}`}
                              aria-pressed={selected}
                              className="coordinator-graph__node"
                              data-selected={selected ? "true" : undefined}
                              data-status={node.status}
                              onClick={() => onSelectNode(node.assignmentId)}
                              onKeyDown={(event) => handleNodeKeyDown(event, node.assignmentId)}
                              ref={(element) => {
                                if (element === null) nodeRefs.current.delete(node.assignmentId);
                                else nodeRefs.current.set(node.assignmentId, element);
                              }}
                              type="button"
                              variant="bare"
                            >
                              <span className="coordinator-graph__node-head">
                                <Icon
                                  aria-hidden="true"
                                  className="coordinator-graph__icon"
                                  size={16}
                                />
                                <span className="coordinator-graph__node-title">{node.title}</span>
                              </span>
                              <span className="coordinator-graph__node-status">
                                {label}
                                {restricted ? " · Restricted" : ""}
                              </span>
                              {inlineWait === undefined ? null : (
                                <span className="coordinator-graph__node-wait">{inlineWait}</span>
                              )}
                              {prereqNames.length > 0 ? (
                                <span className="coordinator-graph__node-links">
                                  {`After: ${prereqNames.join(", ")}`}
                                </span>
                              ) : null}
                            </OctantButton>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                ))}
              </ol>
            </div>

            {edges.length > 0 ? (
              <ul aria-label="Recorded prerequisite links" className="sr-only">
                {edges.map((edge) => {
                  const fromName = titleById.get(edge.fromId) ?? edge.fromId;
                  const toName = titleById.get(edge.toId) ?? edge.toId;
                  return (
                    <li key={`${edge.fromId}->${edge.toId}`}>
                      {`${fromName} precedes ${toName}${edge.baseFromDependency === true ? " (branches from prerequisite)" : ""}`}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>

          <div className="coordinator-graph__side">
            {selectedNode === undefined ? null : (
              <section
                aria-label={`Selected assignment: ${selectedNode.title}`}
                className="coordinator-graph__inspector"
              >
                <div className="coordinator-graph__inspector-head">
                  <h3>{selectedNode.title}</h3>
                  <span className="coordinator-graph__node-status">
                    {statusMeta(selectedNode.status).label}
                  </span>
                </div>

                {selectedRestricted ? (
                  <p className="coordinator-graph__inspector-meta">
                    <EyeOff aria-hidden="true" size={16} /> Restricted destination. Details and
                    worker content are hidden from this viewer.
                  </p>
                ) : (
                  <>
                    {selectedNode.summary === undefined ? null : (
                      <p className="coordinator-graph__inspector-meta">{selectedNode.summary}</p>
                    )}
                    <p className="coordinator-graph__inspector-meta">
                      {[
                        `Project: ${selectedNode.destination.projectName}`,
                        selectedNode.destination.folder === undefined
                          ? undefined
                          : `Folder: ${selectedNode.destination.folder}`,
                        selectedNode.destination.branchBase === undefined
                          ? undefined
                          : `Base: ${selectedNode.destination.branchBase}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <p className="coordinator-graph__inspector-meta">
                      {[
                        selectedNode.role === undefined
                          ? undefined
                          : WORKER_ROLE_NAMES[selectedNode.role],
                        selectedNode.providerName !== undefined &&
                        selectedNode.modelName !== undefined
                          ? `${selectedNode.providerName} · ${selectedNode.modelName}`
                          : selectedNode.modelName,
                        selectedNode.accessLevel === undefined
                          ? undefined
                          : `${accessLevelName(selectedNode.accessLevel)}${selectedNode.strict === true ? " · Strict" : ""}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </>
                )}

                {selectedWaiting === undefined ? null : (
                  <p className="coordinator-graph__waiting-line" role="status">
                    {selectedWaiting}
                  </p>
                )}

                {selectedIncoming.length > 0 ? (
                  <div className="coordinator-graph__link-row">
                    <span className="coordinator-graph__link-label">Prerequisites:</span>
                    {selectedIncoming.map((edge) => {
                      const label = titleById.get(edge.fromId) ?? edge.fromId;
                      return (
                        <OctantButton
                          key={edge.fromId}
                          onClick={() => onSelectNode(edge.fromId)}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          {label}
                        </OctantButton>
                      );
                    })}
                  </div>
                ) : null}

                {selectedOutgoing.length > 0 ? (
                  <div className="coordinator-graph__link-row">
                    <span className="coordinator-graph__link-label">Unblocks:</span>
                    {selectedOutgoing.map((edge) => {
                      const label = titleById.get(edge.toId) ?? edge.toId;
                      return (
                        <OctantButton
                          key={edge.toId}
                          onClick={() => onSelectNode(edge.toId)}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          {label}
                        </OctantButton>
                      );
                    })}
                  </div>
                ) : null}

                {selectedNode.status === "queued" && selectedNode.threadId === undefined ? (
                  <p className="coordinator-graph__inspector-meta">
                    No worker thread exists yet. This computer will admit and start this assignment
                    when its prerequisites settle.
                  </p>
                ) : null}

                {selectedNode.waitingReason?.kind === "prerequisite-archived" ? (
                  <div className="coordinator-graph__actions">
                    <p className="coordinator-graph__inspector-meta">
                      The archived prerequisite no longer has an active worker to retry. Open the
                      plan to update or replace this step while unrelated work continues.
                    </p>
                    {props.onOpenPlanOrProposal === undefined ? null : (
                      <OctantButton
                        onClick={() => props.onOpenPlanOrProposal?.({ kind: "plan" })}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        Open plan
                      </OctantButton>
                    )}
                  </div>
                ) : null}

                <div className="coordinator-graph__actions">
                  {selectedNode.threadId !== undefined && !selectedRestricted ? (
                    <OctantButton
                      onClick={() => props.onOpenWorker(String(selectedNode.threadId))}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Open worker
                    </OctantButton>
                  ) : null}

                  {selectedNode.status === "failed" &&
                  selectedNode.hasPartialEdits === true &&
                  selectedNode.threadId !== undefined &&
                  !selectedRestricted ? (
                    <OctantButton
                      onClick={() => {
                        const workerId = selectedNode.threadId;
                        if (workerId === undefined) return;
                        if (props.onInspectPartialEdits !== undefined) {
                          props.onInspectPartialEdits(workerId);
                        } else {
                          props.onOpenWorker(String(workerId));
                        }
                      }}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      <ReviewDiff aria-hidden="true" size={16} />
                      Inspect partial edits
                    </OctantButton>
                  ) : null}

                  {selectedNode.fallbackReviewId !== undefined &&
                  props.onOpenPlanOrProposal !== undefined ? (
                    <OctantButton
                      onClick={() => {
                        const fallbackId = selectedNode.fallbackReviewId;
                        if (fallbackId !== undefined) {
                          props.onOpenPlanOrProposal?.({ kind: "fallback", fallbackId });
                        }
                      }}
                      size="sm"
                      type="button"
                      variant="solid"
                    >
                      Review replacement model
                    </OctantButton>
                  ) : null}

                  {(selectedNode.status === "proposed" || selectedNode.status === "held") &&
                  props.onOpenPlanOrProposal !== undefined ? (
                    <OctantButton
                      onClick={() =>
                        props.onOpenPlanOrProposal?.({
                          kind: "proposal",
                          ...(selectedNode.proposalId === undefined
                            ? {}
                            : { proposalId: selectedNode.proposalId }),
                        })
                      }
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Review proposal
                    </OctantButton>
                  ) : null}
                </div>

                {selectedNode.status === "failed" &&
                selectedNode.hasPartialEdits === true &&
                selectedNode.threadId !== undefined &&
                !selectedRestricted &&
                props.onFollowUpWorker !== undefined ? (
                  <div className="coordinator-graph__followup">
                    <label className="coordinator-graph__link-label" htmlFor={followUpLabelId}>
                      Follow up with this worker (preserves partial edits)
                    </label>
                    <div className="coordinator-graph__followup-row">
                      <OctantInput
                        disabled={followUpBusy}
                        id={followUpLabelId}
                        onChange={(event) => setFollowUpText(event.target.value)}
                        placeholder="Describe how to continue from the partial edits…"
                        value={followUpText}
                      />
                      <OctantButton
                        disabled={followUpBusy || followUpText.trim().length === 0}
                        onClick={() => {
                          const workerId = selectedNode.threadId;
                          if (workerId !== undefined) void submitFollowUp(workerId);
                        }}
                        size="sm"
                        type="button"
                        variant="solid"
                      >
                        Send follow-up
                      </OctantButton>
                    </div>
                    {followUpStatus === undefined ? null : (
                      <p className="coordinator-graph__inspector-meta" role="status">
                        {followUpStatus}
                      </p>
                    )}
                  </div>
                ) : null}

                {selectedNode.status === "needs-you" &&
                !selectedRestricted &&
                selectedPendingRequest !== undefined ? (
                  <div
                    aria-label="Original pending request"
                    className="coordinator-graph__pending-request"
                  >
                    <p className="coordinator-graph__link-label">
                      Pending request (answering settles only this decision)
                    </p>
                    <PendingRequestRow
                      embedded
                      key={pendingRequestKey(selectedPendingRequest.request)}
                      now={now}
                      onAnswer={pendingRowsState.answer}
                      onOpenThread={() => {
                        if (selectedNode.threadId !== undefined) {
                          props.onOpenWorker(String(selectedNode.threadId));
                        }
                      }}
                      request={selectedPendingRequest.request}
                      settled={selectedPendingRequest.unlisted}
                    />
                  </div>
                ) : null}
              </section>
            )}

            {doneWhen.length > 0 ? (
              <section aria-label="Completion conditions" className="coordinator-graph__done-when">
                <div className="coordinator-graph__inspector-head">
                  <h3>Done when</h3>
                  <span className="coordinator-graph__node-status">
                    Separate from recorded prerequisites
                  </span>
                </div>
                <ul className="coordinator-graph__done-when-list">
                  {doneWhen.map((condition) => {
                    const matchedThreadId = condition.workerThreadId;
                    const matchedAssignmentId =
                      matchedThreadId === undefined
                        ? undefined
                        : assignmentIdByThreadId.get(String(matchedThreadId));
                    const matchedRow =
                      matchedThreadId === undefined
                        ? undefined
                        : rows.find((candidate) => candidate.threadId === String(matchedThreadId));
                    const repoName =
                      condition.repositoryOwner !== undefined &&
                      condition.repositoryName !== undefined
                        ? `${condition.repositoryOwner}/${condition.repositoryName}`
                        : undefined;
                    const stateWord = condition.met
                      ? "Satisfied"
                      : condition.staleRevision === true
                        ? "Stale check — cannot clear"
                        : condition.kind === "pull-request-checks-green"
                          ? "Checks not passing"
                          : "Open";
                    return (
                      <li
                        className="coordinator-graph__done-when-item"
                        data-satisfied={condition.met ? "true" : undefined}
                        key={condition.itemKey}
                      >
                        <div className="coordinator-graph__inspector-head">
                          <span className="coordinator-graph__node-title">{condition.label}</span>
                          <span className="coordinator-graph__node-status">{stateWord}</span>
                        </div>
                        <p className="coordinator-graph__inspector-meta">
                          {condition.statusReason}
                        </p>
                        {repoName !== undefined ||
                        condition.pullRequestNumber !== undefined ||
                        condition.expectedHeadSha !== undefined ? (
                          <p className="coordinator-graph__inspector-meta">
                            {[
                              repoName,
                              condition.pullRequestNumber === undefined
                                ? undefined
                                : `PR #${String(condition.pullRequestNumber)}`,
                              condition.expectedHeadSha === undefined
                                ? undefined
                                : `Commit ${condition.expectedHeadSha.slice(0, 8)}`,
                              condition.observedHeadSha !== undefined &&
                              condition.expectedHeadSha !== undefined &&
                              condition.observedHeadSha !== condition.expectedHeadSha
                                ? `Check ran on ${condition.observedHeadSha.slice(0, 8)}`
                                : undefined,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        ) : null}
                        <div className="coordinator-graph__actions">
                          {matchedAssignmentId === undefined ? null : (
                            <OctantButton
                              onClick={() => onSelectNode(matchedAssignmentId)}
                              size="sm"
                              type="button"
                              variant="ghost"
                            >
                              Focus matching worker
                            </OctantButton>
                          )}
                          {matchedRow !== undefined &&
                          matchedRow.pullRequest !== undefined &&
                          props.onSelectPullRequest !== undefined ? (
                            <OctantButton
                              onClick={() => props.onSelectPullRequest?.(matchedRow)}
                              size="sm"
                              type="button"
                              variant="secondary"
                            >
                              <GitPullRequest aria-hidden="true" size={16} />
                              Open check evidence
                            </OctantButton>
                          ) : matchedThreadId !== undefined ? (
                            <OctantButton
                              onClick={() => props.onOpenWorker(String(matchedThreadId))}
                              size="sm"
                              type="button"
                              variant="secondary"
                            >
                              Open worker evidence
                            </OctantButton>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
