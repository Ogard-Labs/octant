import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { EventEnvelope } from "@octant/contracts";
import {
  SCRIPTED_WORKFLOW_AGGREGATE_TYPES,
  SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_EVENT_NAMES,
  SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RELEASED_TURN_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE,
  SCRIPTED_WORKFLOW_THREAD_LINK_AGGREGATE_TYPE,
  decodeScriptedWorkflowDefinitionDisabled,
  decodeScriptedWorkflowDefinitionEnabled,
  decodeScriptedWorkflowTriggersChanged,
  decodeScriptedWorkflowReceiptRecorded,
  decodeScriptedWorkflowRunEvent,
  decodeScriptedWorkflowThreadLinkRecorded,
  decodeScriptedWorkflowTurnReleased,
  type ScriptedWorkflowApprovalSnapshot,
  type ScriptedWorkflowDefinitionEnabled,
  type ScriptedWorkflowPrincipal,
  type ScriptedWorkflowReceiptRecorded,
  type ScriptedWorkflowReleasedTurn,
  type ScriptedWorkflowRunEvent,
  type ScriptedWorkflowThreadLinkRecorded,
} from "@octant/contracts/scripted-workflows";
import {
  foldScriptedWorkflowRun,
  type ScriptedWorkflowFoldedRun,
} from "@octant/domain/scripted-workflow-policy";
import type { Projection } from "../persistence/projection";
import type { SqliteConnection } from "../persistence/sqlitePort";

export interface ScriptedWorkflowDefinitionState {
  readonly definitionId: string;
  readonly enabled?: ScriptedWorkflowDefinitionEnabled;
  /** The current authorization epoch: a run whose own epoch differs is Revoked. */
  readonly epoch: number;
  readonly triggerPlan?: import("@octant/contracts/scripted-workflow-triggers").ScriptedWorkflowTriggerPlan;
  readonly active: boolean;
  readonly version: number;
}

/**
 * One enabled revision, kept for the runs that started on it: a run replays
 * its own revision's source, and is approved with its snapshot, after a newer
 * revision is enabled.
 */
export interface ScriptedWorkflowRevisionState {
  readonly commandsReviewed?: true;
  readonly definitionId: string;
  readonly projectId: string;
  readonly name: string;
  readonly source: string;
  readonly declaration: unknown;
  readonly declarationDigest: string;
  readonly snapshot: ScriptedWorkflowApprovalSnapshot;
  readonly principal: ScriptedWorkflowPrincipal;
}

export interface ScriptedWorkflowReceiptState {
  readonly payload: ScriptedWorkflowReceiptRecorded;
  readonly version: number;
}

interface RunEntry {
  readonly events: ScriptedWorkflowRunEvent[];
  /** The global sequence of `run-started`: root admission follows it. */
  readonly startSequence: number;
  folded?: ScriptedWorkflowFoldedRun | undefined;
}

/** Turn identities a claim holds, as `ownsTurn` looks them up. */
export type ScriptedWorkflowTurnIdentityKey =
  | `folder-request:${string}`
  | `folder-turn:${string}`
  | `checkout-operation:${string}`;

/**
 * Every workflow record, held in memory and rebuilt from the journal at each
 * host start: run histories (folded on read), definitions and their epochs,
 * thread links, receipts, released turns and the claimed turn identities.
 * Runs live only here, so a checkpoint never hides a run recovery owns.
 */
export class ScriptedWorkflowProjection implements Projection {
  readonly name = "scripted-workflows";
  readonly dependencies: ReadonlyArray<string> = [];
  readonly holdsStateInMemory = true as const;
  readonly aggregateTypes: ReadonlyArray<string> = SCRIPTED_WORKFLOW_AGGREGATE_TYPES;
  readonly #runs = new Map<string, RunEntry>();
  readonly #definitions = new Map<string, ScriptedWorkflowDefinitionState>();
  readonly #revisions = new Map<string, ScriptedWorkflowRevisionState>();
  /** The revision each Enable made, by the definition's version after it: a retried Enable finds its own. */
  readonly #revisionIdByVersion = new Map<string, string>();
  /** A definition's id by `${projectId}:${name}`, minted at its first Enable and kept across later ones. */
  readonly #definitionIdByName = new Map<string, string>();
  readonly #links = new Map<string, ScriptedWorkflowThreadLinkRecorded>();
  readonly #receipts = new Map<string, ScriptedWorkflowReceiptState>();
  /** Released turns by thread, with the record's aggregate version. */
  readonly #released = new Map<
    string,
    { readonly turns: ReadonlyArray<ScriptedWorkflowReleasedTurn>; readonly version: number }
  >();
  readonly #identities = new Map<ScriptedWorkflowTurnIdentityKey, string>();

  reset(_connection: SqliteConnection): void {
    this.#runs.clear();
    this.#definitions.clear();
    this.#revisions.clear();
    this.#revisionIdByVersion.clear();
    this.#definitionIdByName.clear();
    this.#links.clear();
    this.#receipts.clear();
    this.#released.clear();
    this.#identities.clear();
  }

  apply(_connection: SqliteConnection, event: EventEnvelope): void {
    this.#apply(event);
  }

  /**
   * Replaces one aggregate's state with the journal's: a writer that lost a
   * race to another process reads the aggregate again from the journal.
   */
  reloadAggregate(
    aggregateType: string,
    aggregateId: string,
    events: ReadonlyArray<EventEnvelope>,
  ): void {
    switch (aggregateType) {
      case SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE:
        this.forget({ runIds: [aggregateId] });
        break;
      case SCRIPTED_WORKFLOW_THREAD_LINK_AGGREGATE_TYPE:
        this.#links.delete(aggregateId);
        break;
      case SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE:
        this.#receipts.delete(aggregateId);
        break;
      case SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE:
        this.#definitions.delete(aggregateId);
        break;
      case SCRIPTED_WORKFLOW_RELEASED_TURN_AGGREGATE_TYPE:
        this.#released.delete(aggregateId);
        break;
      default:
        return;
    }
    for (const event of events) this.#apply(event);
  }

  #apply(event: EventEnvelope): void {
    if (event.eventVersion !== 1) return;
    switch (event.aggregateType) {
      case SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE:
        this.#applyRun(event);
        return;
      case SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE:
        this.#applyDefinition(event);
        return;
      case SCRIPTED_WORKFLOW_THREAD_LINK_AGGREGATE_TYPE: {
        if (event.eventName !== SCRIPTED_WORKFLOW_EVENT_NAMES.threadLinkRecorded) return;
        this.#links.set(
          String(event.aggregateId),
          decodeScriptedWorkflowThreadLinkRecorded(event.payload),
        );
        return;
      }
      case SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE: {
        if (event.eventName !== SCRIPTED_WORKFLOW_EVENT_NAMES.receiptRecorded) return;
        this.#receipts.set(String(event.aggregateId), {
          payload: decodeScriptedWorkflowReceiptRecorded(event.payload),
          version: event.aggregateVersion,
        });
        return;
      }
      case SCRIPTED_WORKFLOW_RELEASED_TURN_AGGREGATE_TYPE: {
        if (event.eventName !== SCRIPTED_WORKFLOW_EVENT_NAMES.turnReleased) return;
        const released = decodeScriptedWorkflowTurnReleased(event.payload);
        const prior = this.#released.get(released.threadId)?.turns ?? [];
        this.#released.set(released.threadId, {
          turns: [...prior, ...released.released],
          version: event.aggregateVersion,
        });
        return;
      }
      default:
        return;
    }
  }

  #applyRun(event: EventEnvelope): void {
    const decoded = decodeScriptedWorkflowRunEvent({
      eventName: event.eventName,
      payload: event.payload,
      aggregateVersion: event.aggregateVersion,
      occurredAt: event.occurredAt,
    });
    if (decoded === undefined) return;
    const runId = String(event.aggregateId);
    let entry = this.#runs.get(runId);
    if (entry === undefined) {
      if (decoded.name !== "run-started") return;
      entry = { events: [], startSequence: event.globalSequence };
      this.#runs.set(runId, entry);
    }
    entry.events.push(decoded);
    entry.folded = undefined;
    if (decoded.name === "launch-claimed") {
      const identity = decoded.payload.identity;
      if (identity.mode === THREAD_ROUTE.folder) {
        this.#identities.set(`folder-request:${identity.requestId}`, runId);
        this.#identities.set(`folder-turn:${identity.turnId}`, runId);
      } else if (identity.mode === THREAD_ROUTE.checkout) {
        this.#identities.set(`checkout-operation:${identity.operationId}`, runId);
      }
    }
  }

  #applyDefinition(event: EventEnvelope): void {
    const definitionId = String(event.aggregateId);
    const prior = this.#definitions.get(definitionId);
    if (event.eventName === SCRIPTED_WORKFLOW_EVENT_NAMES.definitionEnabled) {
      const enabled = decodeScriptedWorkflowDefinitionEnabled(event.payload);
      this.#revisions.set(enabled.revisionId, {
        definitionId,
        projectId: enabled.projectId,
        name: enabled.name,
        source: enabled.source,
        ...(enabled.commandsReviewed ? { commandsReviewed: true } : {}),
        declaration: enabled.declaration,
        declarationDigest: enabled.declarationDigest,
        snapshot: enabled.snapshot,
        principal: enabled.principal,
      });
      this.#revisionIdByVersion.set(
        `${definitionId}:${event.aggregateVersion}`,
        enabled.revisionId,
      );
      const nameKey = `${enabled.projectId}:${enabled.name}`;
      if (!this.#definitionIdByName.has(nameKey))
        this.#definitionIdByName.set(nameKey, definitionId);
      this.#definitions.set(definitionId, {
        definitionId,
        enabled,
        epoch: enabled.authorizationEpoch,
        ...(prior?.triggerPlan === undefined ? {} : { triggerPlan: prior.triggerPlan }),
        active: true,
        version: event.aggregateVersion,
      });
    } else if (
      event.eventName === SCRIPTED_WORKFLOW_EVENT_NAMES.triggersChanged &&
      prior !== undefined
    ) {
      const { triggerPlan } = decodeScriptedWorkflowTriggersChanged(event.payload);
      this.#definitions.set(definitionId, {
        ...prior,
        triggerPlan,
        version: event.aggregateVersion,
      });
    } else if (event.eventName === SCRIPTED_WORKFLOW_EVENT_NAMES.definitionDisabled) {
      const disabled = decodeScriptedWorkflowDefinitionDisabled(event.payload);
      this.#definitions.set(definitionId, {
        definitionId,
        ...(prior?.enabled === undefined ? {} : { enabled: prior.enabled }),
        epoch: disabled.authorizationEpoch,
        ...(prior?.triggerPlan === undefined ? {} : { triggerPlan: prior.triggerPlan }),
        active: false,
        version: event.aggregateVersion,
      });
    }
  }

  definitions(): ReadonlyArray<ScriptedWorkflowDefinitionState> {
    return [...this.#definitions.values()];
  }

  run(runId: string): ScriptedWorkflowFoldedRun | undefined {
    const entry = this.#runs.get(runId);
    if (entry === undefined) return undefined;
    entry.folded ??= foldScriptedWorkflowRun(entry.events);
    return entry.folded;
  }

  /** Run ids in the order the runs started. */
  runIds(): ReadonlyArray<string> {
    return [...this.#runs.entries()]
      .sort(([, a], [, b]) => a.startSequence - b.startSequence)
      .map(([runId]) => runId);
  }

  runEvents(runId: string): ReadonlyArray<ScriptedWorkflowRunEvent> {
    return this.#runs.get(runId)?.events ?? [];
  }

  definition(definitionId: string): ScriptedWorkflowDefinitionState | undefined {
    return this.#definitions.get(definitionId);
  }

  revision(revisionId: string): ScriptedWorkflowRevisionState | undefined {
    return this.#revisions.get(revisionId);
  }

  /** The definition a Project's workflow name was first enabled under. */
  definitionIdByName(projectId: string, name: string): string | undefined {
    return this.#definitionIdByName.get(`${projectId}:${name}`);
  }

  /** The names a Project has definitions under, whether or not their files still exist. */
  definitionNamesOf(projectId: string): ReadonlyArray<string> {
    const prefix = `${projectId}:`;
    return [...this.#definitionIdByName.keys()]
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length));
  }

  /** The revision the Enable that left the definition at `version` made. */
  revisionIdByVersion(definitionId: string, version: number): string | undefined {
    return this.#revisionIdByVersion.get(`${definitionId}:${version}`);
  }

  /**
   * What the run is approved with: the snapshot its latest reauthorization
   * recorded, else the one its own revision was enabled with. The current
   * revision's is never used: a newer Enable approves new starts only.
   */
  approvedSnapshotOf(run: ScriptedWorkflowFoldedRun): ScriptedWorkflowApprovalSnapshot | undefined {
    return run.approved.snapshot ?? this.#revisions.get(run.approved.revisionId)?.snapshot;
  }

  /** The person who approved the run: its latest reauthorization's, else its own revision's. */
  approvedPrincipalOf(run: ScriptedWorkflowFoldedRun): ScriptedWorkflowPrincipal | undefined {
    return run.approved.principal ?? this.#revisions.get(run.approved.revisionId)?.principal;
  }

  link(linkId: string): ScriptedWorkflowThreadLinkRecorded | undefined {
    return this.#links.get(linkId);
  }

  receipt(receiptId: string): ScriptedWorkflowReceiptState | undefined {
    return this.#receipts.get(receiptId);
  }

  ownerOf(key: ScriptedWorkflowTurnIdentityKey): string | undefined {
    const runId = this.#identities.get(key);
    return runId !== undefined && this.#runs.has(runId) ? runId : undefined;
  }

  /**
   * Turn identities a purge released on a surviving thread. The records are
   * rebuilt from the journal at every host start, with the rest of this
   * projection, before any continuation path asks.
   */
  releasedTurnsOn(threadId: string): ReadonlyArray<ScriptedWorkflowReleasedTurn> {
    return this.#released.get(threadId)?.turns ?? [];
  }

  /** The thread's released-turn record version: the aggregate is keyed by the thread id. */
  releasedVersion(threadId: string): number {
    return this.#released.get(threadId)?.version ?? 0;
  }

  /** Runs whose own `run-started` names this thread as their owner. */
  runsOwnedBy(threadId: string): ReadonlyArray<string> {
    return this.runIds().filter(
      (runId) => String(this.run(runId)?.started.ownerThreadId ?? "") === threadId,
    );
  }

  /** Thread links that name this thread. */
  linksTo(threadId: string): ReadonlyArray<ScriptedWorkflowThreadLinkRecorded> {
    return [...this.#links.values()].filter((link) => link.workflowLinkedThreadId === threadId);
  }

  /**
   * Drops records a purge erased from the journal, so reads after the purge
   * agree with a rebuild from the journal alone.
   */
  forget(scope: {
    readonly runIds?: ReadonlyArray<string>;
    readonly linkIds?: ReadonlyArray<string>;
    readonly receiptIds?: ReadonlyArray<string>;
    readonly releasedThreadIds?: ReadonlyArray<string>;
    readonly definitionIds?: ReadonlyArray<string>;
  }): void {
    for (const runId of scope.runIds ?? []) {
      this.#runs.delete(runId);
      for (const [key, owner] of this.#identities)
        if (owner === runId) this.#identities.delete(key);
    }
    for (const linkId of scope.linkIds ?? []) this.#links.delete(linkId);
    for (const receiptId of scope.receiptIds ?? []) this.#receipts.delete(receiptId);
    for (const threadId of scope.releasedThreadIds ?? []) this.#released.delete(threadId);
    for (const definitionId of scope.definitionIds ?? []) {
      this.#definitions.delete(definitionId);
      for (const [revisionId, revision] of this.#revisions)
        if (revision.definitionId === definitionId) this.#revisions.delete(revisionId);
      for (const key of this.#revisionIdByVersion.keys())
        if (key.startsWith(`${definitionId}:`)) this.#revisionIdByVersion.delete(key);
      for (const [key, id] of this.#definitionIdByName)
        if (id === definitionId) this.#definitionIdByName.delete(key);
    }
  }

  /** Forgets the workflow aggregates a purge erased from the journal, by type. */
  forgetAggregates(
    aggregates: ReadonlyArray<{ readonly aggregateType: string; readonly aggregateId: string }>,
  ): void {
    const ids = (aggregateType: string) =>
      aggregates
        .filter((aggregate) => aggregate.aggregateType === aggregateType)
        .map((aggregate) => aggregate.aggregateId);
    this.forget({
      runIds: ids(SCRIPTED_WORKFLOW_RUN_AGGREGATE_TYPE),
      linkIds: ids(SCRIPTED_WORKFLOW_THREAD_LINK_AGGREGATE_TYPE),
      receiptIds: ids(SCRIPTED_WORKFLOW_RECEIPT_AGGREGATE_TYPE),
      releasedThreadIds: ids(SCRIPTED_WORKFLOW_RELEASED_TURN_AGGREGATE_TYPE),
      definitionIds: ids(SCRIPTED_WORKFLOW_DEFINITION_AGGREGATE_TYPE),
    });
  }
}
