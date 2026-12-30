import type {
  CoordinatorDependencyEdge,
  CoordinatorDependencyNode,
  CoordinatorDependencyNodeStatus,
  CoordinatorWaitingReason,
  CoordinatorWorkspaceGraphSnapshot,
  ProjectId,
  ProviderExecutionPolicy,
  ProviderInstanceId,
  ProviderModelId,
  ThreadId,
  CoordinatorWorkerRole,
  UtcTimestamp,
} from "@octant/contracts";

/**
 * Pure policies for the Coordinator Worker Dependency Graph
 * (docs/design/coordinator-threads.md):
 * - Builds directed prerequisite edges (`prerequisite -> dependent`) from
 *   host-recorded assignment facts ONLY (never inferred from names, launch
 *   order, timestamps, or ownership).
 * - Keeps stable `assignmentId` across proposed -> queued -> dispatched.
 * - Explicitly separates missing/failed/archived prerequisites from capacity waits.
 * - Preserves failed and cancelled branches while keeping unrelated paths visible.
 * - Redacts restricted destinations and worker content per viewer access.
 */

export interface RecordedWorkerGraphInput {
  readonly assignmentId: string;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly summary?: string | undefined;
  readonly status: Extract<
    CoordinatorDependencyNodeStatus,
    "working" | "needs-you" | "failed" | "finished" | "in-review" | "settled" | "cancelled"
  >;
  readonly archived?: boolean | undefined;
  readonly projectId: ProjectId;
  readonly projectName: string;
  readonly folder?: string | undefined;
  readonly checkout?: string | undefined;
  readonly branchBase?: string | undefined;
  readonly providerInstanceId?: ProviderInstanceId | undefined;
  readonly providerName?: string | undefined;
  readonly modelId?: ProviderModelId | undefined;
  readonly modelName?: string | undefined;
  readonly role?: CoordinatorWorkerRole | undefined;
  readonly selectionReason?: string | undefined;
  readonly accessLevel?: ProviderExecutionPolicy | undefined;
  /** Strict as the host resolves it for this worker now. Only a worker that exists has one. */
  readonly strict?: boolean | undefined;
  /** Host-recorded prerequisite assignment/thread ids ONLY. */
  readonly after?: ReadonlyArray<string> | undefined;
  readonly baseFromDependency?: true | undefined;
  readonly pendingRequest?: CoordinatorDependencyNode["pendingRequest"] | undefined;
  /**
   * Why no turn ever began on this worker, when the host made it and its
   * first turn did not start. Such a worker has done nothing, so it reads as
   * blocked with this reason and never as finished.
   */
  readonly firstTurnNotStarted?: string | undefined;
  readonly hasPartialEdits?: boolean | undefined;
  readonly changedFilesCount?: number | undefined;
  readonly fallbackReviewId?: string | undefined;
  readonly pullRequest?: CoordinatorDependencyNode["pullRequest"] | undefined;
  readonly createdAt?: UtcTimestamp | undefined;
  readonly updatedAt?: UtcTimestamp | undefined;
}

export interface RecordedStagedStartGraphInput {
  readonly stagedStartId: string;
  readonly assignmentId: string;
  readonly title: string;
  readonly summary?: string | undefined;
  readonly outcome?: "queued" | "dispatched" | "blocked" | "cancelled" | undefined;
  readonly workerThreadId?: ThreadId | undefined;
  readonly blockReason?: string | undefined;
  readonly capacityWaitReason?: string | undefined;
  readonly projectId: ProjectId;
  readonly projectName: string;
  readonly folder?: string | undefined;
  readonly branchBase?: string | undefined;
  readonly providerInstanceId?: ProviderInstanceId | undefined;
  readonly providerName?: string | undefined;
  readonly modelId?: ProviderModelId | undefined;
  readonly modelName?: string | undefined;
  readonly role?: CoordinatorWorkerRole | undefined;
  readonly selectionReason?: string | undefined;
  readonly accessLevel?: ProviderExecutionPolicy | undefined;
  /** Host-recorded `after` prerequisites ONLY. */
  readonly after: ReadonlyArray<string>;
  readonly baseFromDependency?: true | undefined;
  readonly queuedAt?: UtcTimestamp | undefined;
}

export interface RecordedProposalGraphInput {
  readonly proposalId: string;
  readonly assignmentId: string;
  readonly title: string;
  readonly summary?: string | undefined;
  readonly status: "pending" | "confirmed" | "queued" | "declined";
  readonly held?:
    | { readonly heldAt: UtcTimestamp; readonly reason?: string | undefined }
    | undefined;
  readonly createdThreadId?: ThreadId | undefined;
  readonly stagedStartId?: string | undefined;
  readonly projectId: ProjectId;
  readonly projectName: string;
  readonly folder?: string | undefined;
  readonly branchBase?: string | undefined;
  readonly providerInstanceId?: ProviderInstanceId | undefined;
  readonly providerName?: string | undefined;
  readonly modelId?: ProviderModelId | undefined;
  readonly modelName?: string | undefined;
  readonly role?: CoordinatorWorkerRole | undefined;
  readonly selectionReason?: string | undefined;
  readonly accessLevel?: ProviderExecutionPolicy | undefined;
  /** Host-recorded `after` prerequisites ONLY. */
  readonly after?: ReadonlyArray<string> | undefined;
  readonly baseFromDependency?: true | undefined;
  readonly proposedAt?: UtcTimestamp | undefined;
}

export interface BuiltCoordinatorDependencyGraph {
  readonly nodes: ReadonlyArray<CoordinatorDependencyNode>;
  readonly edges: ReadonlyArray<CoordinatorDependencyEdge>;
}

function clampGraphText(text: string, maxLength: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) return trimmed;
  if (maxLength <= 1) return trimmed.slice(0, maxLength).trim();
  const body = trimmed.slice(0, maxLength - 1).trimEnd();
  return body.length > 0 ? `${body}…` : trimmed.slice(0, maxLength).trim();
}

/**
 * Builds the coordinator's dependency graph strictly from host-recorded
 * proposals, staged starts, and dispatched workers.
 *
 * Identity stability: if a proposal transitioned to a queued staged start and
 * then to a dispatched worker, all three share `assignmentId` (or resolve via
 * `createdThreadId` / `workerThreadId`), producing ONE node in its latest
 * lifecycle phase while preserving all recorded prerequisite edges.
 */
export function buildCoordinatorDependencyGraph(input: {
  readonly workers: ReadonlyArray<RecordedWorkerGraphInput>;
  readonly stagedStarts: ReadonlyArray<RecordedStagedStartGraphInput>;
  readonly proposals: ReadonlyArray<RecordedProposalGraphInput>;
}): BuiltCoordinatorDependencyGraph {
  // Map any proposalId/stagedStartId/threadId to its durable canonical assignmentId.
  // Proposals and staged starts own the durable assignmentId so transitioning from
  // proposed -> queued -> dispatched worker keeps the exact same node identity
  // (preventing selection jumps when an immediate proposal creates a new threadId).
  const canonicalId = new Map<string, string>();
  for (const proposal of input.proposals) {
    const target = proposal.assignmentId;
    canonicalId.set(proposal.proposalId, target);
    canonicalId.set(proposal.assignmentId, target);
    if (proposal.stagedStartId !== undefined) {
      canonicalId.set(proposal.stagedStartId, target);
    }
    if (proposal.createdThreadId !== undefined) {
      canonicalId.set(String(proposal.createdThreadId), target);
    }
  }
  for (const staged of input.stagedStarts) {
    const target =
      canonicalId.get(staged.stagedStartId) ??
      canonicalId.get(staged.assignmentId) ??
      staged.assignmentId;
    canonicalId.set(staged.assignmentId, target);
    canonicalId.set(staged.stagedStartId, target);
    if (staged.workerThreadId !== undefined) {
      canonicalId.set(String(staged.workerThreadId), target);
    }
  }
  for (const worker of input.workers) {
    const target =
      canonicalId.get(String(worker.threadId)) ??
      canonicalId.get(worker.assignmentId) ??
      worker.assignmentId;
    canonicalId.set(String(worker.threadId), target);
    canonicalId.set(worker.assignmentId, target);
  }

  const resolveId = (raw: string): string => canonicalId.get(raw) ?? raw;

  // Collect recorded prerequisite facts keyed by canonical assignmentId.
  const recordedDeps = new Map<string, { readonly ids: Set<string>; baseFromDependency?: true }>();
  const addDeps = (
    nodeId: string,
    after: ReadonlyArray<string> | undefined,
    baseFromDependency?: true,
  ) => {
    if (after === undefined || after.length === 0) return;
    const entry = recordedDeps.get(nodeId) ?? { ids: new Set<string>() };
    for (const raw of after) {
      const resolved = resolveId(raw);
      if (resolved !== nodeId) entry.ids.add(resolved);
    }
    if (baseFromDependency === true) entry.baseFromDependency = true;
    recordedDeps.set(nodeId, entry);
  };

  const nodesById = new Map<string, CoordinatorDependencyNode>();
  const archivedWorkers = new Set<string>();
  const failedWorkers = new Set<string>();
  const settledNodes = new Set<string>();

  for (const worker of input.workers) {
    const id = resolveId(worker.assignmentId);
    addDeps(id, worker.after, worker.baseFromDependency);
    if (worker.archived === true && worker.status !== "settled") {
      archivedWorkers.add(id);
    }
    if (worker.status === "failed") {
      failedWorkers.add(id);
    }
    if (worker.status === "settled") {
      settledNodes.add(id);
    }
    // An idle worker with no turn reads as finished by its thread alone. One
    // whose first turn never began has finished nothing, and work queued
    // after it waits on it, so the node says what stopped it.
    const neverStarted = worker.firstTurnNotStarted !== undefined && worker.status === "finished";
    const waitingReason: CoordinatorWaitingReason | undefined =
      worker.pendingRequest !== undefined
        ? {
            kind: "pending-request",
            message: clampGraphText(worker.pendingRequest.summary, 400),
          }
        : neverStarted
          ? {
              // The kind the graph uses for a block that names no prerequisite.
              kind: "missing-prerequisites",
              message: clampGraphText(worker.firstTurnNotStarted ?? "", 400),
            }
          : undefined;
    nodesById.set(id, {
      assignmentId: id,
      kind: "worker",
      status: neverStarted ? "blocked" : worker.status,
      title: worker.title,
      ...(worker.summary === undefined ? {} : { summary: worker.summary }),
      threadId: worker.threadId,
      destination: {
        projectId: worker.projectId,
        projectName: worker.projectName,
        ...(worker.folder === undefined ? {} : { folder: worker.folder }),
        ...(worker.checkout === undefined ? {} : { checkout: worker.checkout }),
        ...(worker.branchBase === undefined ? {} : { branchBase: worker.branchBase }),
      },
      ...(worker.providerInstanceId === undefined
        ? {}
        : { providerInstanceId: worker.providerInstanceId }),
      ...(worker.providerName === undefined ? {} : { providerName: worker.providerName }),
      ...(worker.modelId === undefined ? {} : { modelId: worker.modelId }),
      ...(worker.modelName === undefined ? {} : { modelName: worker.modelName }),
      ...(worker.role === undefined ? {} : { role: worker.role }),
      ...(worker.selectionReason === undefined ? {} : { selectionReason: worker.selectionReason }),
      ...(worker.accessLevel === undefined ? {} : { accessLevel: worker.accessLevel }),
      ...(worker.strict === undefined ? {} : { strict: worker.strict }),
      ...(waitingReason === undefined ? {} : { waitingReason }),
      ...(worker.pendingRequest === undefined ? {} : { pendingRequest: worker.pendingRequest }),
      ...(worker.hasPartialEdits === undefined ? {} : { hasPartialEdits: worker.hasPartialEdits }),
      ...(worker.changedFilesCount === undefined
        ? {}
        : { changedFilesCount: worker.changedFilesCount }),
      ...(worker.fallbackReviewId === undefined
        ? {}
        : { fallbackReviewId: worker.fallbackReviewId }),
      ...(worker.pullRequest === undefined ? {} : { pullRequest: worker.pullRequest }),
      ...(worker.createdAt === undefined ? {} : { createdAt: worker.createdAt }),
      ...(worker.updatedAt === undefined ? {} : { updatedAt: worker.updatedAt }),
    });
  }

  for (const staged of input.stagedStarts) {
    const id = resolveId(staged.assignmentId);
    addDeps(id, staged.after, staged.baseFromDependency);
    const existing = nodesById.get(id);
    if (existing !== undefined) {
      // Already dispatched as a worker: keep the worker node and attach stagedStartId for lineage.
      nodesById.set(id, { ...existing, stagedStartId: staged.stagedStartId });
      continue;
    }
    const deps = staged.after.map(resolveId);
    const archivedDeps = deps.filter((depId) => archivedWorkers.has(depId));
    const failedDeps = deps.filter((depId) => failedWorkers.has(depId));
    const missingDeps = deps.filter((depId) => !settledNodes.has(depId));
    const outcome = staged.outcome ?? "queued";

    // A staged assignment that was already dispatched to a worker thread must
    // preserve a terminal worker state if that worker left the active roster
    // (archived or purged) — never regressing to `queued` or a capacity wait.
    if (outcome === "dispatched" || staged.workerThreadId !== undefined) {
      // A start recorded as blocked made its worker, and the first turn did
      // not begin. With the thread gone that record is all the host knows,
      // so the node keeps it and never reads as finished.
      const neverRan = outcome === "blocked";
      nodesById.set(id, {
        assignmentId: id,
        kind: "worker",
        status: neverRan ? "blocked" : "finished",
        title: staged.title,
        ...(staged.summary === undefined ? {} : { summary: staged.summary }),
        ...(staged.workerThreadId === undefined ? {} : { threadId: staged.workerThreadId }),
        stagedStartId: staged.stagedStartId,
        destination: {
          projectId: staged.projectId,
          projectName: staged.projectName,
          ...(staged.folder === undefined ? {} : { folder: staged.folder }),
          ...(staged.branchBase === undefined ? {} : { branchBase: staged.branchBase }),
        },
        ...(staged.providerInstanceId === undefined
          ? {}
          : { providerInstanceId: staged.providerInstanceId }),
        ...(staged.providerName === undefined ? {} : { providerName: staged.providerName }),
        ...(staged.modelId === undefined ? {} : { modelId: staged.modelId }),
        ...(staged.modelName === undefined ? {} : { modelName: staged.modelName }),
        ...(staged.role === undefined ? {} : { role: staged.role }),
        ...(staged.selectionReason === undefined
          ? {}
          : { selectionReason: staged.selectionReason }),
        ...(staged.accessLevel === undefined ? {} : { accessLevel: staged.accessLevel }),
        ...(neverRan && staged.blockReason !== undefined
          ? {
              waitingReason: {
                kind: "missing-prerequisites" as const,
                message: clampGraphText(staged.blockReason, 400),
              },
            }
          : {}),
        ...(staged.queuedAt === undefined
          ? {}
          : { createdAt: staged.queuedAt, updatedAt: staged.queuedAt }),
      });
      continue;
    }

    let status: CoordinatorDependencyNodeStatus;
    let waitingReason: CoordinatorWaitingReason | undefined;
    if (outcome === "cancelled") {
      status = "cancelled";
      waitingReason =
        staged.blockReason === undefined
          ? undefined
          : {
              kind: "missing-prerequisites",
              message: clampGraphText(staged.blockReason, 400),
            };
    } else if (outcome === "blocked" || archivedDeps.length > 0) {
      status = "blocked";
      if (archivedDeps.length > 0) {
        waitingReason = {
          kind: "prerequisite-archived",
          message: clampGraphText(
            staged.blockReason ??
              "A prerequisite worker was archived before settling. Open the plan to revise dependencies.",
            400,
          ),
          prerequisiteIds: archivedDeps,
        };
      } else if (failedDeps.length > 0) {
        waitingReason = {
          kind: "prerequisite-failed",
          message: clampGraphText(
            staged.blockReason ?? "Blocked because a prerequisite worker failed before settling.",
            400,
          ),
          prerequisiteIds: failedDeps,
        };
      } else {
        waitingReason = {
          kind: "missing-prerequisites",
          message: clampGraphText(staged.blockReason ?? "Blocked before starting.", 400),
          ...(missingDeps.length > 0 ? { prerequisiteIds: missingDeps } : {}),
        };
      }
    } else if (failedDeps.length > 0) {
      status = "blocked";
      waitingReason = {
        kind: "prerequisite-failed",
        message: "Waiting because a prerequisite worker failed.",
        prerequisiteIds: failedDeps,
      };
    } else if (missingDeps.length > 0) {
      status = "queued";
      waitingReason = {
        kind: "missing-prerequisites",
        message:
          missingDeps.length === 1
            ? "Waiting for 1 prerequisite assignment to settle."
            : `Waiting for ${String(missingDeps.length)} prerequisite assignments to settle.`,
        prerequisiteIds: missingDeps,
      };
    } else if (staged.capacityWaitReason !== undefined) {
      status = "queued";
      waitingReason = {
        kind: "capacity-wait",
        message: clampGraphText(staged.capacityWaitReason, 400),
      };
    } else {
      status = "queued";
      waitingReason = {
        kind: "capacity-wait",
        message: "Prerequisites satisfied; waiting for available worker capacity.",
      };
    }

    nodesById.set(id, {
      assignmentId: id,
      kind: "queued",
      status,
      title: staged.title,
      ...(staged.summary === undefined ? {} : { summary: staged.summary }),
      stagedStartId: staged.stagedStartId,
      destination: {
        projectId: staged.projectId,
        projectName: staged.projectName,
        ...(staged.folder === undefined ? {} : { folder: staged.folder }),
        ...(staged.branchBase === undefined ? {} : { branchBase: staged.branchBase }),
      },
      ...(staged.providerInstanceId === undefined
        ? {}
        : { providerInstanceId: staged.providerInstanceId }),
      ...(staged.providerName === undefined ? {} : { providerName: staged.providerName }),
      ...(staged.modelId === undefined ? {} : { modelId: staged.modelId }),
      ...(staged.modelName === undefined ? {} : { modelName: staged.modelName }),
      ...(staged.role === undefined ? {} : { role: staged.role }),
      ...(staged.selectionReason === undefined ? {} : { selectionReason: staged.selectionReason }),
      ...(staged.accessLevel === undefined ? {} : { accessLevel: staged.accessLevel }),
      ...(waitingReason === undefined ? {} : { waitingReason }),
      ...(staged.queuedAt === undefined
        ? {}
        : { createdAt: staged.queuedAt, updatedAt: staged.queuedAt }),
    });
  }

  for (const proposal of input.proposals) {
    const id = resolveId(proposal.assignmentId);
    addDeps(id, proposal.after, proposal.baseFromDependency);
    const existing = nodesById.get(id);
    if (existing !== undefined) {
      nodesById.set(id, { ...existing, proposalId: proposal.proposalId });
      continue;
    }
    if (proposal.status === "confirmed") {
      // Confirmed proposal whose created worker is no longer in the active roster
      // retains terminal worker state rather than regressing to `proposed`.
      nodesById.set(id, {
        assignmentId: id,
        kind: "worker",
        status: "finished",
        title: proposal.title,
        ...(proposal.summary === undefined ? {} : { summary: proposal.summary }),
        ...(proposal.createdThreadId === undefined ? {} : { threadId: proposal.createdThreadId }),
        proposalId: proposal.proposalId,
        destination: {
          projectId: proposal.projectId,
          projectName: proposal.projectName,
          ...(proposal.folder === undefined ? {} : { folder: proposal.folder }),
          ...(proposal.branchBase === undefined ? {} : { branchBase: proposal.branchBase }),
        },
        ...(proposal.providerInstanceId === undefined
          ? {}
          : { providerInstanceId: proposal.providerInstanceId }),
        ...(proposal.providerName === undefined ? {} : { providerName: proposal.providerName }),
        ...(proposal.modelId === undefined ? {} : { modelId: proposal.modelId }),
        ...(proposal.modelName === undefined ? {} : { modelName: proposal.modelName }),
        ...(proposal.role === undefined ? {} : { role: proposal.role }),
        ...(proposal.selectionReason === undefined
          ? {}
          : { selectionReason: proposal.selectionReason }),
        ...(proposal.accessLevel === undefined ? {} : { accessLevel: proposal.accessLevel }),
        ...(proposal.proposedAt === undefined
          ? {}
          : { createdAt: proposal.proposedAt, updatedAt: proposal.proposedAt }),
      });
      continue;
    }
    const deps = (proposal.after ?? []).map(resolveId);
    const missingDeps = deps.filter((depId) => !settledNodes.has(depId));
    const status: CoordinatorDependencyNodeStatus =
      proposal.status === "declined"
        ? "cancelled"
        : proposal.held !== undefined
          ? "held"
          : proposal.status === "queued"
            ? "queued"
            : "proposed";
    let waitingReason: CoordinatorWaitingReason | undefined;
    if (status === "held") {
      waitingReason = {
        kind: "held",
        message: clampGraphText(proposal.held?.reason ?? "Held for review before starting.", 400),
      };
    } else if (status === "proposed") {
      waitingReason =
        missingDeps.length > 0
          ? {
              kind: "awaiting-approval",
              message: `Awaiting approval; also depends on ${String(missingDeps.length)} ${missingDeps.length === 1 ? "prerequisite" : "prerequisites"}.`,
              prerequisiteIds: missingDeps,
            }
          : {
              kind: "awaiting-approval",
              message: "Awaiting approval before starting.",
            };
    } else if (status === "queued") {
      waitingReason = {
        kind: "missing-prerequisites",
        message:
          missingDeps.length === 1
            ? "Waiting for 1 prerequisite assignment to settle."
            : `Waiting for ${String(missingDeps.length)} prerequisite assignments to settle.`,
        ...(missingDeps.length > 0 ? { prerequisiteIds: missingDeps } : {}),
      };
    }
    nodesById.set(id, {
      assignmentId: id,
      kind: status === "queued" ? "queued" : "proposal",
      status,
      title: proposal.title,
      ...(proposal.summary === undefined ? {} : { summary: proposal.summary }),
      proposalId: proposal.proposalId,
      destination: {
        projectId: proposal.projectId,
        projectName: proposal.projectName,
        ...(proposal.folder === undefined ? {} : { folder: proposal.folder }),
        ...(proposal.branchBase === undefined ? {} : { branchBase: proposal.branchBase }),
      },
      ...(proposal.providerInstanceId === undefined
        ? {}
        : { providerInstanceId: proposal.providerInstanceId }),
      ...(proposal.providerName === undefined ? {} : { providerName: proposal.providerName }),
      ...(proposal.modelId === undefined ? {} : { modelId: proposal.modelId }),
      ...(proposal.modelName === undefined ? {} : { modelName: proposal.modelName }),
      ...(proposal.role === undefined ? {} : { role: proposal.role }),
      ...(proposal.selectionReason === undefined
        ? {}
        : { selectionReason: proposal.selectionReason }),
      ...(proposal.accessLevel === undefined ? {} : { accessLevel: proposal.accessLevel }),
      ...(waitingReason === undefined ? {} : { waitingReason }),
      ...(proposal.proposedAt === undefined
        ? {}
        : { createdAt: proposal.proposedAt, updatedAt: proposal.proposedAt }),
    });
  }

  // Emit directed prerequisite edges ONLY for recorded `after` dependencies
  // where both endpoints exist in the graph. Never infer edges from names,
  // timestamps, launch order, or ownership.
  const edges: CoordinatorDependencyEdge[] = [];
  const seenEdges = new Set<string>();
  for (const [toId, dep] of recordedDeps.entries()) {
    if (!nodesById.has(toId)) continue;
    for (const fromId of dep.ids) {
      if (!nodesById.has(fromId) || fromId === toId) continue;
      const edgeKey = `${fromId}->${toId}`;
      if (seenEdges.has(edgeKey)) continue;
      seenEdges.add(edgeKey);
      edges.push({
        fromId,
        toId,
        kind: "prerequisite",
        ...(dep.baseFromDependency === true ? { baseFromDependency: true as const } : {}),
      });
    }
  }

  const nodes = [...nodesById.values()].sort((left, right) => {
    const leftAt = left.createdAt ?? "";
    const rightAt = right.createdAt ?? "";
    if (leftAt !== rightAt) return leftAt.localeCompare(rightAt);
    return left.assignmentId.localeCompare(right.assignmentId);
  });

  return { nodes, edges };
}

export interface CoordinatorGraphLayer {
  readonly layerIndex: number;
  readonly nodeIds: ReadonlyArray<string>;
}

/**
 * Arranges graph nodes into topological layers so parallel assignments share a
 * row and joins stand clearly beneath all of their prerequisites. Safely cuts
 * cycles if corrupted input is encountered.
 */
export function layerCoordinatorDependencyGraph(
  nodes: ReadonlyArray<Pick<CoordinatorDependencyNode, "assignmentId">>,
  edges: ReadonlyArray<Pick<CoordinatorDependencyEdge, "fromId" | "toId">>,
): ReadonlyArray<CoordinatorGraphLayer> {
  if (nodes.length === 0) return [];
  const incoming = new Map<string, string[]>();
  const known = new Set(nodes.map((node) => node.assignmentId));
  for (const node of nodes) incoming.set(node.assignmentId, []);
  for (const edge of edges) {
    if (!known.has(edge.fromId) || !known.has(edge.toId) || edge.fromId === edge.toId) continue;
    incoming.get(edge.toId)?.push(edge.fromId);
  }
  const layerOf = new Map<string, number>();
  const visiting = new Set<string>();
  const resolveLayer = (id: string): number => {
    const cached = layerOf.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let maxParent = -1;
    for (const parentId of incoming.get(id) ?? []) {
      maxParent = Math.max(maxParent, resolveLayer(parentId));
    }
    visiting.delete(id);
    const layer = maxParent + 1;
    layerOf.set(id, layer);
    return layer;
  };
  for (const node of nodes) resolveLayer(node.assignmentId);
  const buckets = new Map<number, string[]>();
  for (const node of nodes) {
    const layer = layerOf.get(node.assignmentId) ?? 0;
    const list = buckets.get(layer) ?? [];
    list.push(node.assignmentId);
    buckets.set(layer, list);
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([layerIndex, nodeIds]) => ({ layerIndex, nodeIds }));
}

/**
 * Redacts destinations, worker titles, summaries, and pending request content
 * for any Project the current viewer cannot access, while keeping the
 * dependency structure and permitted branches intact.
 *
 * `hiddenWorkerThreadIds` names workers that now live in a Project the viewer
 * cannot access, whatever Project their records were saved under. A worker
 * moved after it started keeps the coordinator's Project on its automatic
 * start record, and may not be a node at all, so the host names it here.
 */
export function redactCoordinatorGraphForViewer(
  snapshot: CoordinatorWorkspaceGraphSnapshot,
  canViewProject: (projectId: ProjectId) => boolean,
  hiddenWorkerThreadIds?: ReadonlySet<string>,
): CoordinatorWorkspaceGraphSnapshot {
  const allowedNodeIds = new Set<string>();
  const restrictedWorkerIds = new Set<string>(hiddenWorkerThreadIds);
  const nodes = snapshot.nodes.map((node): CoordinatorDependencyNode => {
    if (canViewProject(node.destination.projectId)) {
      allowedNodeIds.add(node.assignmentId);
      if (node.threadId !== undefined) allowedNodeIds.add(String(node.threadId));
      return node;
    }
    restrictedWorkerIds.add(node.assignmentId);
    if (node.threadId !== undefined) restrictedWorkerIds.add(String(node.threadId));
    const waitingReason: CoordinatorWaitingReason | undefined =
      node.waitingReason === undefined
        ? undefined
        : {
            kind: node.waitingReason.kind,
            message: "Details hidden for a restricted destination.",
            ...(node.waitingReason.prerequisiteIds === undefined
              ? {}
              : { prerequisiteIds: node.waitingReason.prerequisiteIds }),
          };
    return {
      assignmentId: node.assignmentId,
      kind: node.kind,
      status: node.status,
      title: "Restricted assignment",
      restricted: true,
      destination: {
        projectId: node.destination.projectId,
        projectName: "Restricted destination",
        restricted: true,
      },
      ...(waitingReason === undefined ? {} : { waitingReason }),
    };
  });
  // A start record names the worker's model, provider, role and access
  // level, and a replacement offer names its title and both models. Neither
  // has a redacted form that says nothing, so both are left out whole for a
  // worker the viewer cannot reach. Its node stays, redacted, and keeps the
  // shape of the graph.
  const automaticRecords = snapshot.automaticRecords.filter(
    (record) =>
      canViewProject(record.destinationProjectId) &&
      !restrictedWorkerIds.has(String(record.workerThreadId)),
  );
  const fallbackReviews = snapshot.fallbackReviews.filter(
    (review) =>
      canViewProject(review.projectId) && !restrictedWorkerIds.has(String(review.workerThreadId)),
  );
  const homeVisible = canViewProject(snapshot.projectId);
  const doneWhen = !homeVisible
    ? []
    : snapshot.doneWhen.filter((condition) => {
        if (
          condition.workerThreadId !== undefined &&
          restrictedWorkerIds.has(String(condition.workerThreadId))
        ) {
          return false;
        }
        if (condition.kind === "thread-done") {
          const referencedId = condition.itemKey.startsWith("thread-done:")
            ? condition.itemKey.slice("thread-done:".length)
            : undefined;
          if (referencedId !== undefined && restrictedWorkerIds.has(referencedId)) {
            return false;
          }
        }
        return true;
      });
  return {
    ...snapshot,
    nodes,
    automaticRecords,
    fallbackReviews,
    doneWhen,
  };
}
