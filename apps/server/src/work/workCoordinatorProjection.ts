import {
  WORK_COORDINATOR_AGGREGATE_TYPE,
  WORK_COORDINATOR_EVENT_NAMES,
  WORK_COORDINATOR_PROPOSAL_AGGREGATE_TYPE,
  decodeAggregateVersion,
  decodeWorkCoordinatorDesignationUpdated,
  decodeWorkCoordinatorProposalUpdated,
  type AggregateVersion,
  type ProjectId,
  type WorkCoordinatorDesignation,
  type WorkCoordinatorDesignationUpdated,
  type WorkCoordinatorProposal,
  type WorkCoordinatorProposalId,
  type WorkCoordinatorProposalUpdated,
  type WorkThreadId,
} from "@octant/contracts";
import { hydrateJournalProjection } from "../persistence/journalHydration";

export interface ProjectedWorkCoordinatorDesignation {
  readonly designation: WorkCoordinatorDesignation;
  readonly version: AggregateVersion;
}

export interface ProjectedWorkCoordinatorProposal {
  readonly proposal: WorkCoordinatorProposal;
  readonly proposalVersion: AggregateVersion;
}

/**
 * Rebuildable in-memory projection for Work Project coordinator designations
 * and worker proposals. Replays `work-coordinator` and
 * `work-coordinator-proposal` aggregates idempotently from the authoritative
 * journal.
 */
export class WorkCoordinatorProjection {
  readonly #designations = new Map<string, ProjectedWorkCoordinatorDesignation>();
  readonly #proposals = new Map<string, ProjectedWorkCoordinatorProposal>();

  clear(): void {
    this.#designations.clear();
    this.#proposals.clear();
  }

  applyDesignation(event: WorkCoordinatorDesignationUpdated, aggregateVersion: number): void {
    const decoded = decodeWorkCoordinatorDesignationUpdated(event).designation;
    const key = String(decoded.projectId);
    const version = decodeAggregateVersion(aggregateVersion);
    const existing = this.#designations.get(key);
    if (existing !== undefined && version <= existing.version) return;
    this.#designations.set(key, { designation: decoded, version });
  }

  applyProposal(event: WorkCoordinatorProposalUpdated, aggregateVersion: number): void {
    const decoded = decodeWorkCoordinatorProposalUpdated(event).proposal;
    const key = String(decoded.id);
    const version = decodeAggregateVersion(aggregateVersion);
    const existing = this.#proposals.get(key);
    if (existing !== undefined && version <= existing.proposalVersion) return;
    this.#proposals.set(key, { proposal: decoded, proposalVersion: version });
  }

  readDesignation(projectId: ProjectId): WorkCoordinatorDesignation | undefined {
    return this.#designations.get(String(projectId))?.designation;
  }

  readDesignationVersion(projectId: ProjectId): AggregateVersion {
    return this.#designations.get(String(projectId))?.version ?? decodeAggregateVersion(0);
  }

  readProposal(
    proposalId: WorkCoordinatorProposalId,
  ): ProjectedWorkCoordinatorProposal | undefined {
    return this.#proposals.get(String(proposalId));
  }

  listProposalsForProject(projectId: ProjectId): ReadonlyArray<ProjectedWorkCoordinatorProposal> {
    const target = String(projectId);
    return [...this.#proposals.values()]
      .filter((entry) => String(entry.proposal.projectId) === target)
      .sort(
        (left, right) =>
          right.proposal.proposedAt.localeCompare(left.proposal.proposedAt) ||
          String(left.proposal.id).localeCompare(String(right.proposal.id)),
      );
  }

  countPendingProposals(projectId: ProjectId): number {
    const target = String(projectId);
    let pending = 0;
    for (const entry of this.#proposals.values()) {
      if (String(entry.proposal.projectId) === target && entry.proposal.status === "pending") {
        pending += 1;
      }
    }
    return pending;
  }

  designatedThreadIds(): ReadonlyArray<WorkThreadId> {
    const ids: WorkThreadId[] = [];
    for (const entry of this.#designations.values()) {
      if (entry.designation.kind === "designated") {
        ids.push(entry.designation.coordinatorThreadId);
      }
    }
    return ids;
  }
}

export function hydrateWorkCoordinatorProjectionFromJournal(input: {
  readonly replay: (cursor: {
    afterSequence: number;
    limit: number;
    aggregateType?: string;
  }) => ReadonlyArray<{
    readonly globalSequence: number;
    readonly aggregateType?: string;
    readonly aggregateId?: string;
    readonly aggregateVersion?: number;
    readonly eventName: string;
    readonly eventVersion: number;
    readonly payload: unknown;
  }>;
  readonly projection: WorkCoordinatorProjection;
  readonly maxScan?: number;
}): "ok" | "snapshot-required" {
  input.projection.clear();
  try {
    const designationStatus = hydrateJournalProjection({
      replay: input.replay,
      aggregateType: WORK_COORDINATOR_AGGREGATE_TYPE,
      ...(input.maxScan === undefined ? {} : { maxScan: input.maxScan }),
      apply: (envelope) => {
        if (
          (envelope.aggregateType !== undefined &&
            envelope.aggregateType !== WORK_COORDINATOR_AGGREGATE_TYPE) ||
          envelope.eventVersion !== 1 ||
          envelope.eventName !== WORK_COORDINATOR_EVENT_NAMES.designationUpdated
        ) {
          return;
        }
        const decoded = decodeWorkCoordinatorDesignationUpdated(envelope.payload);
        const version = input.projection.readDesignationVersion(decoded.designation.projectId) + 1;
        input.projection.applyDesignation(decoded, version);
      },
    });
    if (designationStatus !== "ok") {
      input.projection.clear();
      return designationStatus;
    }
    const proposalStatus = hydrateJournalProjection({
      replay: input.replay,
      aggregateType: WORK_COORDINATOR_PROPOSAL_AGGREGATE_TYPE,
      ...(input.maxScan === undefined ? {} : { maxScan: input.maxScan }),
      apply: (envelope) => {
        if (
          (envelope.aggregateType !== undefined &&
            envelope.aggregateType !== WORK_COORDINATOR_PROPOSAL_AGGREGATE_TYPE) ||
          envelope.eventVersion !== 1 ||
          envelope.eventName !== WORK_COORDINATOR_EVENT_NAMES.proposalUpdated
        ) {
          return;
        }
        const decoded = decodeWorkCoordinatorProposalUpdated(envelope.payload);
        const current = input.projection.readProposal(decoded.proposal.id)?.proposalVersion ?? 0;
        input.projection.applyProposal(decoded, current + 1);
      },
    });
    if (proposalStatus !== "ok") {
      input.projection.clear();
      return proposalStatus;
    }
    return "ok";
  } catch (error) {
    input.projection.clear();
    throw error;
  }
}
