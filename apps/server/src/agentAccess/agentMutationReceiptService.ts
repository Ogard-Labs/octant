import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  AGENT_LOCAL_CLI_CALLER_ID,
  AGENT_MUTATION_RECEIPT_AGGREGATE,
  AGENT_MUTATION_RECEIPT_CAP_PER_CALLER,
  AGENT_MUTATION_RECEIPT_EVENT_NAMES,
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventId,
  EventName,
  UtcTimestamp,
  decodeAgentMutationCallerId,
  type AgentGrant,
  type AgentGrantMode,
  type AgentMcpErrorCategory,
  type AgentMutationCallerId,
  type AgentMutationOutcome,
  type AgentMutationReceipt,
  type AgentMutationRefusalCode,
  type AgentMutationTool,
  type EventActor,
} from "@octant/contracts";
import {
  AGENT_MUTATION_RECEIPT_ACTIVE_TTL_MS,
  evaluateAgentMutationReceiptRetention,
  recoverPendingAgentMutationReceipt,
  renderAgentMutationRefusal,
} from "@octant/domain";
import type { AgentMutationReceiptPort } from "@octant/cli/agent-tools";
import { Schema } from "effect";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import {
  countAgentMutationChargedTurnsSince,
  countAgentMutationReceiptsForCaller,
  countPrunableAgentMutationReceipts,
  hasAgentTurnAttribution,
  listPendingAgentMutationReceipts,
  readAgentMutationReceipt,
  readPendingAgentMutationThreadIds,
} from "../persistence/agentAccessProjection";
import type { Journal } from "../persistence/journal";
import { readProjects } from "../persistence/projectProjection";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { THREAD_STREAM_BY_ROUTE } from "../persistence/threadIdentity";
import type { AgentAccessService } from "./agentAccessService";

const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeEventName = Schema.decodeUnknownSync(EventName);

/**
 * Deterministic UUID for the `local-cli` mutation receipt journal stream so it
 * is strictly isolated from every grant's UUID stream.
 */
const LOCAL_CLI_AGGREGATE_ID = decodeAggregateId("a6e70000-0000-4000-8000-000000000001");
const ROLLING_DAY_MS = 24 * 60 * 60 * 1_000;

export interface AgentMutationReceiptServiceOptions {
  readonly connection: SqliteConnection;
  readonly journal: Pick<Journal, "append" | "transaction">;
  readonly access: Pick<
    AgentAccessService,
    | "read"
    | "readActive"
    | "nonIdempotentTurnsCount"
    | "nonIdempotentTurnStarts"
    | "threadOwner"
    | "noteTurnThread"
    | "recordThreadStarted"
    | "recordTurnSent"
  > &
    Partial<Pick<AgentAccessService, "markTurnAdmissionChanged">>;
  readonly uuid: () => string;
  readonly now?: () => number;
  /** Optional check whether a loopback CLI window authority is still live. */
  readonly isLocalWindowAlive?: (windowId: string) => boolean;
}

export interface ClaimAgentMutationInput {
  readonly callerId: string;
  readonly toolName: AgentMutationTool;
  readonly keyDigest: string;
  readonly payloadDigest: string;
  readonly threadId: string;
  readonly plannedTurnId: string;
  readonly mode: AgentGrantMode;
  readonly projectId?: string;
  readonly canonicalFolderRootDigest?: string;
  readonly plannedProjectId?: string;
  readonly liveRunningThreadIds?: ReadonlyArray<string>;
  readonly ownerWindowId?: string;
}

export type ClaimAgentMutationResult =
  | { readonly kind: "claimed"; readonly receipt: AgentMutationReceipt }
  | { readonly kind: "existing"; readonly receipt: AgentMutationReceipt }
  | {
      readonly kind: "refused";
      readonly category: AgentMcpErrorCategory;
      readonly refusalCode: AgentMutationRefusalCode;
      readonly message: string;
    };

export interface SettleAgentMutationInput {
  readonly callerId: string;
  readonly toolName: AgentMutationTool;
  readonly keyDigest: string;
  readonly outcome: AgentMutationOutcome;
  readonly threadId: string;
  readonly mode: AgentGrantMode;
  readonly turnId?: string;
  readonly createdProjectId?: string;
  readonly errorCategory?: AgentMcpErrorCategory;
  readonly refusalCode?: AgentMutationRefusalCode;
  readonly budgetRefunded?: true;
}

interface InFlightEntry {
  readonly promise: Promise<AgentMutationReceipt | undefined>;
  readonly resolve: (receipt: AgentMutationReceipt | undefined) => void;
  readonly ownerWindowId?: string;
}

/**
 * Durable caller retry-key ledger (`agent-mutation-receipt`) shared by granted
 * external MCP callers (`grant:<grantId>`) and local stdio CLI callers
 * (`local-cli`). Enforces atomic claim + turn-budget reservation, strict
 * non-eviction of `pending` and `unconfirmed` receipts, in-process coalescing,
 * and deterministic crash recovery against the authoritative thread journal.
 */
export class AgentMutationReceiptService {
  readonly #options: AgentMutationReceiptServiceOptions;
  readonly #now: () => number;
  readonly #inFlight = new Map<string, InFlightEntry>();

  constructor(options: AgentMutationReceiptServiceOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  read(
    callerId: string,
    toolName: AgentMutationTool,
    keyDigest: string,
  ): AgentMutationReceipt | undefined {
    return readAgentMutationReceipt(this.#options.connection, callerId, toolName, keyDigest);
  }

  /**
   * Reconciles every orphaned `pending` receipt left behind by an earlier host
   * process by inspecting the authoritative thread journal without ever
   * starting a provider turn or re-executing a command.
   */
  recoverPendingOnStartup(): void {
    const pending = listPendingAgentMutationReceipts(this.#options.connection);
    for (const receipt of pending) {
      const key = flightKey(receipt.callerId, receipt.toolName, receipt.keyDigest);
      if (this.#inFlight.has(key)) continue;
      this.#options.journal.transaction(() => {
        const current = readAgentMutationReceipt(
          this.#options.connection,
          receipt.callerId,
          receipt.toolName,
          receipt.keyDigest,
        );
        if (current !== undefined && current.outcome === "pending") {
          this.#recoverPendingLocked(current);
        }
      });
    }
  }

  /**
   * Atomically checks for an existing receipt (or conflicts / expiry), enforces
   * the non-evicting 512 per-caller cap, checks and reserves grant turn budgets
   * (`runningTurns` and `turnsPerDay`), and appends `mutation-claimed@1`.
   */
  claim(input: ClaimAgentMutationInput): ClaimAgentMutationResult {
    const callerId = decodeAgentMutationCallerId(input.callerId);
    const key = flightKey(callerId, input.toolName, input.keyDigest);
    return this.#options.journal.transaction((): ClaimAgentMutationResult => {
      const now = this.#now();
      const nowIso = iso(now);
      let existing = readAgentMutationReceipt(
        this.#options.connection,
        callerId,
        input.toolName,
        input.keyDigest,
      );

      let replacingPrunableExisting = false;
      if (existing !== undefined) {
        const retention = evaluateAgentMutationReceiptRetention({
          outcome: existing.outcome,
          expiresAtMs: Date.parse(existing.expiresAt),
          nowMs: now,
        });
        if (retention === "prunable") {
          replacingPrunableExisting = true;
          existing = undefined;
        } else {
          // Never mutate or recover an existing non-pruned receipt on payload mismatch.
          if (existing.payloadDigest !== input.payloadDigest) {
            return refused("conflict", "idempotency-key-conflict");
          }
          // If an orphaned `pending` receipt exists with no live in-process
          // execution (e.g. crashed process or crossed expiresAt), recover it
          // deterministically against the thread journal rather than deleting it.
          if (existing.outcome === "pending" && !this.#isLiveInFlight(key)) {
            existing = this.#recoverPendingLocked(existing);
            const postRecoveryRetention = evaluateAgentMutationReceiptRetention({
              outcome: existing.outcome,
              expiresAtMs: Date.parse(existing.expiresAt),
              nowMs: now,
            });
            if (postRecoveryRetention === "expired-grace" || postRecoveryRetention === "prunable") {
              return refused("invalid-argument", "idempotency-key-expired");
            }
          } else if (retention === "expired-grace") {
            return refused("invalid-argument", "idempotency-key-expired");
          }
          return { kind: "existing", receipt: existing };
        }
      }

      // Enforce per-caller cap (512): read-only check before appending so
      // projection replay applies the exact same oldest-terminal-first prune
      // when `agent-access.mutation-claimed@1` is committed.
      if (!replacingPrunableExisting) {
        const total = countAgentMutationReceiptsForCaller(this.#options.connection, callerId);
        if (total >= AGENT_MUTATION_RECEIPT_CAP_PER_CALLER) {
          const needed = total - AGENT_MUTATION_RECEIPT_CAP_PER_CALLER + 1;
          const prunable = countPrunableAgentMutationReceipts(
            this.#options.connection,
            callerId,
            nowIso,
          );
          if (prunable < needed) {
            return refused("rate-limited", "idempotency-capacity-exhausted");
          }
        }
      }

      // Grant-scoped callers check active grant standing and reserve both
      // runningTurns and turnsPerDay atomically inside this transaction.
      let budgetChargedDay: string | undefined;
      const grantId = grantIdOfCaller(callerId);
      if (grantId !== undefined) {
        const grant = this.#options.access.readActive(grantId);
        if (grant === undefined) {
          return refused("forbidden", "forbidden");
        }
        const pendingThreads = readPendingAgentMutationThreadIds(
          this.#options.connection,
          callerId,
        );
        const pendingSet = new Set(pendingThreads);
        const liveNotPending = new Set(
          (input.liveRunningThreadIds ?? []).filter((id) => !pendingSet.has(id)),
        );
        const totalRunning =
          pendingThreads.length +
          liveNotPending.size +
          this.#options.access.nonIdempotentTurnStarts(grantId);
        if (totalRunning >= grant.scope.limits.runningTurns) {
          return refused("rate-limited", "running-turns-limit");
        }
        const chargedInWindow =
          this.#options.access.nonIdempotentTurnsCount(grantId) +
          countAgentMutationChargedTurnsSince(
            this.#options.connection,
            callerId,
            iso(now - ROLLING_DAY_MS),
          );
        if (chargedInWindow >= grant.scope.limits.turnsPerDay) {
          return refused("rate-limited", "turn-budget-exceeded");
        }
        budgetChargedDay = utcDay(now);
      }

      const claimedAt = iso(now);
      const expiresAt = iso(now + AGENT_MUTATION_RECEIPT_ACTIVE_TTL_MS);
      this.#append(callerId, AGENT_MUTATION_RECEIPT_EVENT_NAMES.claimed, {
        callerId,
        toolName: input.toolName,
        keyDigest: input.keyDigest,
        payloadDigest: input.payloadDigest,
        threadId: input.threadId,
        plannedTurnId: input.plannedTurnId,
        mode: input.mode,
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.canonicalFolderRootDigest === undefined
          ? {}
          : { canonicalFolderRootDigest: input.canonicalFolderRootDigest }),
        ...(input.plannedProjectId === undefined
          ? {}
          : { plannedProjectId: input.plannedProjectId }),
        ...(budgetChargedDay === undefined ? {} : { budgetChargedDay }),
        claimedAt,
        expiresAt,
      });

      const receipt = readAgentMutationReceipt(
        this.#options.connection,
        callerId,
        input.toolName,
        input.keyDigest,
      );
      if (receipt === undefined) {
        throw new Error("Durable mutation receipt was not projected after claim append.");
      }
      if (!this.#inFlight.has(key)) {
        this.#registerInFlight(key, input.ownerWindowId);
      }
      return { kind: "claimed", receipt };
    });
  }

  /**
   * Settles a `pending` receipt in one atomic journal + SQLite transaction,
   * ensuring thread/turn attribution on `accepted` and releasing any in-process
   * duplicate waiters.
   */
  settle(input: SettleAgentMutationInput): AgentMutationReceipt | undefined {
    const callerId = decodeAgentMutationCallerId(input.callerId);
    const key = flightKey(callerId, input.toolName, input.keyDigest);
    const settled = this.#options.journal.transaction(() => {
      const current = readAgentMutationReceipt(
        this.#options.connection,
        callerId,
        input.toolName,
        input.keyDigest,
      );
      if (current === undefined) return undefined;
      if (current.outcome !== "pending") return current;
      if (input.outcome === "unconfirmed" || input.budgetRefunded === true) {
        const journalState = this.#inspectThreadJournal(
          current.mode,
          current.threadId,
          current.plannedTurnId,
        );
        if (journalState.turnExists) {
          return this.#settleLocked(current, {
            callerId: current.callerId,
            toolName: current.toolName,
            keyDigest: current.keyDigest,
            outcome: "accepted",
            threadId: current.threadId,
            mode: current.mode,
            turnId: current.plannedTurnId,
            ...(input.createdProjectId === undefined
              ? {}
              : { createdProjectId: input.createdProjectId }),
          });
        }
        if (
          input.outcome === "unconfirmed" &&
          current.toolName === "start_work" &&
          journalState.threadExists
        ) {
          return this.#settleLocked(current, input, { ensureCreatedThreadOwnership: true });
        }
      }
      return this.#settleLocked(current, input);
    });
    const entry = this.#inFlight.get(key);
    if (entry !== undefined) {
      this.#inFlight.delete(key);
      entry.resolve(settled);
    }
    return settled;
  }

  /**
   * Resolves a duplicate retry that observed a `pending` receipt: awaits the
   * in-process execution if alive, or runs deterministic crash recovery
   * against the authoritative thread journal if orphaned.
   */
  async resolvePending(input: {
    readonly callerId: string;
    readonly toolName: AgentMutationTool;
    readonly keyDigest: string;
    readonly signal?: AbortSignal;
  }): Promise<AgentMutationReceipt | undefined> {
    const callerId = decodeAgentMutationCallerId(input.callerId);
    const key = flightKey(callerId, input.toolName, input.keyDigest);
    const entry = this.#inFlight.get(key);
    if (entry !== undefined && this.#isLiveInFlight(key)) {
      const awaited = await awaitWithSignal(entry.promise, input.signal);
      if (awaited !== undefined) return awaited;
      // Caller signal aborted while original is still running.
      if (input.signal?.aborted === true) {
        return readAgentMutationReceipt(
          this.#options.connection,
          callerId,
          input.toolName,
          input.keyDigest,
        );
      }
    }
    return this.#options.journal.transaction(() => {
      const current = readAgentMutationReceipt(
        this.#options.connection,
        callerId,
        input.toolName,
        input.keyDigest,
      );
      if (current === undefined || current.outcome !== "pending") return current;
      return this.#recoverPendingLocked(current);
    });
  }

  /**
   * Tracks an in-process execution for `(callerId, toolName, keyDigest)` so
   * concurrent retries attach to the running work instead of dispatching a
   * second turn, and guarantees settlement/recovery on exit.
   */
  async trackInFlight<T>(
    callerId: string,
    toolName: AgentMutationTool,
    keyDigest: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const normalized = decodeAgentMutationCallerId(callerId);
    const key = flightKey(normalized, toolName, keyDigest);
    const entry = this.#inFlight.get(key) ?? this.#registerInFlight(key);
    try {
      return await work();
    } finally {
      const current = readAgentMutationReceipt(
        this.#options.connection,
        normalized,
        toolName,
        keyDigest,
      );
      let finalReceipt = current;
      if (current !== undefined && current.outcome === "pending") {
        finalReceipt = this.#options.journal.transaction(() => {
          const latest = readAgentMutationReceipt(
            this.#options.connection,
            normalized,
            toolName,
            keyDigest,
          );
          return latest !== undefined && latest.outcome === "pending"
            ? this.#recoverPendingLocked(latest)
            : latest;
        });
      }
      if (this.#inFlight.get(key) === entry) {
        this.#inFlight.delete(key);
        entry.resolve(finalReceipt);
      }
    }
  }

  /**
   * Builds the narrow `AgentMutationReceiptPort` bound to a specific grant for
   * in-process `callAgentTool` execution on `POST /api/agent-access/mcp`.
   */
  portForGrant(grant: AgentGrant): AgentMutationReceiptPort {
    const callerId = `grant:${String(grant.grantId)}`;
    return {
      peek: async (toolName, keyDigest) => {
        const existing = this.read(callerId, toolName, keyDigest);
        if (existing === undefined) return undefined;
        const retention = evaluateAgentMutationReceiptRetention({
          outcome: existing.outcome,
          expiresAtMs: Date.parse(existing.expiresAt),
          nowMs: this.#now(),
        });
        return retention === "prunable" ? undefined : existing;
      },
      claim: async (input) =>
        this.claim({
          callerId,
          toolName: input.toolName,
          keyDigest: input.keyDigest,
          payloadDigest: input.payloadDigest,
          threadId: input.threadId,
          plannedTurnId: input.plannedTurnId,
          mode: input.mode,
          ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
          ...(input.canonicalFolderRootDigest === undefined
            ? {}
            : { canonicalFolderRootDigest: input.canonicalFolderRootDigest }),
          ...(input.plannedProjectId === undefined
            ? {}
            : { plannedProjectId: input.plannedProjectId }),
          ...(input.liveRunningThreadIds === undefined
            ? {}
            : { liveRunningThreadIds: input.liveRunningThreadIds }),
        }),
      settle: async (input) =>
        this.settle({
          callerId,
          toolName: input.toolName,
          keyDigest: input.keyDigest,
          outcome: input.outcome,
          threadId: input.threadId,
          mode: input.mode,
          ...(input.turnId === undefined ? {} : { turnId: input.turnId }),
          ...(input.createdProjectId === undefined
            ? {}
            : { createdProjectId: input.createdProjectId }),
          ...(input.errorCategory === undefined ? {} : { errorCategory: input.errorCategory }),
          ...(input.refusalCode === undefined ? {} : { refusalCode: input.refusalCode }),
          ...(input.budgetRefunded === true ? { budgetRefunded: true } : {}),
        }),
      resolvePending: async (input) =>
        this.resolvePending({
          callerId,
          toolName: input.toolName,
          keyDigest: input.keyDigest,
          ...(input.signal === undefined ? {} : { signal: input.signal }),
        }),
      trackInFlight: (toolName, keyDigest, work) =>
        this.trackInFlight(callerId, toolName, keyDigest, work),
    };
  }

  // ── Internal helpers ──────────────────────────────────────────────────────

  #registerInFlight(key: string, ownerWindowId?: string): InFlightEntry {
    const deferred = Promise.withResolvers<AgentMutationReceipt | undefined>();
    const entry: InFlightEntry = {
      promise: deferred.promise,
      resolve: deferred.resolve,
      ...(ownerWindowId === undefined ? {} : { ownerWindowId }),
    };
    this.#inFlight.set(key, entry);
    return entry;
  }

  #isLiveInFlight(key: string): boolean {
    const entry = this.#inFlight.get(key);
    if (entry === undefined) return false;
    if (entry.ownerWindowId === undefined) return true;
    if (this.#options.isLocalWindowAlive === undefined) return true;
    const alive = this.#options.isLocalWindowAlive(entry.ownerWindowId);
    if (!alive) {
      this.#inFlight.delete(key);
      entry.resolve(undefined);
    }
    return alive;
  }

  #recoverPendingLocked(receipt: AgentMutationReceipt): AgentMutationReceipt {
    const journalState = this.#inspectThreadJournal(
      receipt.mode,
      receipt.threadId,
      receipt.plannedTurnId,
    );
    const decision = recoverPendingAgentMutationReceipt({
      toolName: receipt.toolName,
      threadExistsInJournal: journalState.threadExists,
      turnExistsInJournal: journalState.turnExists,
    });
    const createdProjectId =
      receipt.createdProjectId ??
      (receipt.canonicalFolderRootDigest !== undefined
        ? this.#resolveProjectIdByDigest(
            receipt.plannedProjectId === undefined ? undefined : String(receipt.plannedProjectId),
            receipt.canonicalFolderRootDigest,
          )
        : undefined);
    if (decision.outcome === "accepted") {
      return this.#settleLocked(receipt, {
        callerId: receipt.callerId,
        toolName: receipt.toolName,
        keyDigest: receipt.keyDigest,
        outcome: "accepted",
        threadId: receipt.threadId,
        mode: receipt.mode,
        turnId: receipt.plannedTurnId,
        ...(createdProjectId === undefined ? {} : { createdProjectId }),
      });
    }
    if (decision.outcome === "rejected") {
      return this.#settleLocked(receipt, {
        callerId: receipt.callerId,
        toolName: receipt.toolName,
        keyDigest: receipt.keyDigest,
        outcome: "rejected",
        threadId: receipt.threadId,
        mode: receipt.mode,
        ...(createdProjectId === undefined ? {} : { createdProjectId }),
        errorCategory: decision.errorCategory,
        refusalCode: decision.refusalCode,
        ...(decision.budgetRefunded ? { budgetRefunded: true as const } : {}),
      });
    }
    return this.#settleLocked(
      receipt,
      {
        callerId: receipt.callerId,
        toolName: receipt.toolName,
        keyDigest: receipt.keyDigest,
        outcome: "unconfirmed",
        threadId: receipt.threadId,
        mode: receipt.mode,
        ...(createdProjectId === undefined ? {} : { createdProjectId }),
        errorCategory: decision.errorCategory,
        refusalCode: decision.refusalCode,
      },
      {
        ensureCreatedThreadOwnership:
          receipt.toolName === "start_work" && journalState.threadExists,
      },
    );
  }

  #settleLocked(
    current: AgentMutationReceipt,
    input: SettleAgentMutationInput,
    options: { readonly ensureCreatedThreadOwnership?: boolean } = {},
  ): AgentMutationReceipt {
    const settledAt = iso(this.#now());
    this.#append(current.callerId, AGENT_MUTATION_RECEIPT_EVENT_NAMES.settled, {
      callerId: current.callerId,
      toolName: current.toolName,
      keyDigest: current.keyDigest,
      outcome: input.outcome,
      threadId: input.threadId,
      mode: input.mode,
      ...(input.turnId === undefined ? {} : { turnId: input.turnId }),
      ...(input.createdProjectId === undefined ? {} : { createdProjectId: input.createdProjectId }),
      ...(input.errorCategory === undefined ? {} : { errorCategory: input.errorCategory }),
      ...(input.refusalCode === undefined ? {} : { refusalCode: input.refusalCode }),
      ...(input.budgetRefunded === true ? { budgetRefunded: true } : {}),
      settledAt,
    });

    const grantId = grantIdOfCaller(current.callerId);
    if (grantId !== undefined) {
      if (
        (input.outcome === "accepted" || options.ensureCreatedThreadOwnership === true) &&
        current.toolName === "start_work" &&
        this.#options.access.threadOwner(input.threadId) === undefined
      ) {
        this.#options.access.recordThreadStarted({
          grantId,
          threadId: input.threadId,
          mode: input.mode,
          ...(current.projectId === undefined ? {} : { projectId: String(current.projectId) }),
        });
      }
      if (input.outcome === "accepted" || input.outcome === "unconfirmed") {
        this.#options.access.noteTurnThread(grantId, input.threadId, input.mode);
      }
      if (input.outcome === "accepted") {
        const turnKey = input.turnId ?? current.plannedTurnId;
        if (!hasAgentTurnAttribution(this.#options.connection, input.threadId, turnKey)) {
          this.#options.access.recordTurnSent({
            grantId,
            threadId: input.threadId,
            mode: input.mode,
            turnKey,
          });
        }
      }
      this.#options.access.markTurnAdmissionChanged?.(grantId);
    }

    const updated = readAgentMutationReceipt(
      this.#options.connection,
      current.callerId,
      current.toolName,
      current.keyDigest,
    );
    if (updated === undefined) {
      throw new Error("Durable mutation receipt missing after settle append.");
    }
    return updated;
  }

  /**
   * Inspects the authoritative `event_journal` directly for thread creation
   * and durable turn acceptance across Chat, Work, and Code.
   */
  #inspectThreadJournal(
    mode: AgentGrantMode,
    threadId: string,
    plannedTurnId: string,
  ): { readonly threadExists: boolean; readonly turnExists: boolean } {
    const threadStream = THREAD_STREAM_BY_ROUTE[mode];
    const threadRow = this.#options.connection
      .prepare(
        `SELECT 1 AS present FROM event_journal
         WHERE stream = ? AND aggregate_id = ? AND event_name = 'thread.created@1'
         LIMIT 1`,
      )
      .get(threadStream, threadId);
    const threadExists = threadRow !== undefined;

    if (mode === THREAD_ROUTE.text) {
      const rows = this.#options.connection
        .prepare(
          `SELECT payload_json FROM event_journal
           WHERE stream = 'thread.text'
             AND aggregate_id = ?
             AND event_name = 'thread.text.turn-created@1'`,
        )
        .all(threadId) as ReadonlyArray<{ readonly payload_json: string }>;
      const turnExists = rows.some((row) => {
        const parsed = parseJsonObject(row.payload_json);
        const turn = asRecord(parsed?.["turn"]);
        return turn?.["submissionId"] === plannedTurnId;
      });
      return { threadExists, turnExists };
    }

    if (mode === THREAD_ROUTE.folder) {
      const direct = this.#options.connection
        .prepare(
          `SELECT payload_json FROM event_journal
           WHERE stream = ?
             AND aggregate_id = ?
             AND event_name = 'thread.folder.turn-accepted@1'
           LIMIT 1`,
        )
        .get(THREAD_PROTOCOL.folderTurn, plannedTurnId) as
        | { readonly payload_json: string }
        | undefined;
      if (direct !== undefined) {
        const parsed = parseJsonObject(direct.payload_json);
        if (parsed?.["threadId"] === threadId && parsed?.["turnId"] === plannedTurnId) {
          return { threadExists, turnExists: true };
        }
      }
      const fallback = this.#options.connection
        .prepare(
          `SELECT 1 AS present FROM event_journal
           WHERE stream = ?
             AND event_name = 'thread.folder.turn-accepted@1'
             AND json_extract(payload_json, '$.threadId') = ?
             AND json_extract(payload_json, '$.turnId') = ?
           LIMIT 1`,
        )
        .get(THREAD_PROTOCOL.folderTurn, threadId, plannedTurnId);
      return { threadExists, turnExists: fallback !== undefined };
    }

    const rows = this.#options.connection
      .prepare(
        `SELECT payload_json FROM event_journal
         WHERE stream = ?
           AND aggregate_id = ?
           AND event_name = 'thread.checkout.operation-event-recorded@1'`,
      )
      .all(THREAD_PROTOCOL.checkoutOperation, plannedTurnId) as ReadonlyArray<{
      readonly payload_json: string;
    }>;
    const turnExists = rows.some((row) => {
      const parsed = parseJsonObject(row.payload_json);
      const event = asRecord(parsed?.["event"]);
      return (
        parsed?.["threadId"] === threadId &&
        parsed?.["operationId"] === plannedTurnId &&
        event?.["kind"] === "conversation-turn-started"
      );
    });
    return { threadExists, turnExists };
  }

  #resolveProjectIdByDigest(
    plannedProjectId: string | undefined,
    canonicalFolderRootDigest: string,
  ): string | undefined {
    const active = readProjects(this.#options.connection).filter(
      (project) => project.lifecycle === "active",
    );
    if (plannedProjectId !== undefined) {
      const direct = active.find((project) => String(project.id) === plannedProjectId);
      if (direct !== undefined) return String(direct.id);
    }
    for (const project of active) {
      if (project.type === THREAD_ROUTE.text) continue;
      let canonicalRoot = project.binding.canonicalRoot;
      try {
        canonicalRoot = realpathSync(canonicalRoot);
      } catch {
        // Keep stored canonicalRoot if folder is currently unmounted.
      }
      const digest = createHash("sha256").update(canonicalRoot, "utf8").digest("hex");
      if (digest === canonicalFolderRootDigest) return String(project.id);
    }
    return undefined;
  }

  #append(callerId: AgentMutationCallerId, eventName: string, payload: unknown): void {
    const aggregateId = mutationReceiptAggregateId(callerId);
    const headRow = this.#options.connection
      .prepare(
        `SELECT aggregate_version FROM aggregate_heads WHERE stream = ? AND aggregate_id = ?`,
      )
      .get(AGENT_MUTATION_RECEIPT_AGGREGATE, String(aggregateId)) as
      | { readonly aggregate_version: number }
      | undefined;
    const expectedVersion = headRow?.aggregate_version ?? 0;
    this.#options.journal.append({
      aggregate: {
        aggregateType: AGENT_MUTATION_RECEIPT_AGGREGATE,
        aggregateId,
      },
      expectedVersion: decodeAggregateVersion(expectedVersion),
      events: [
        {
          eventId: decodeEventId(this.#options.uuid()),
          eventName: decodeEventName(eventName),
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#options.uuid()),
          actor: systemActor(),
          occurredAt: iso(this.#now()),
          payload,
        },
      ],
    });
  }
}

export function mutationReceiptAggregateId(callerId: AgentMutationCallerId): AggregateId {
  if (callerId === AGENT_LOCAL_CLI_CALLER_ID) return LOCAL_CLI_AGGREGATE_ID;
  return decodeAggregateId(callerId.slice("grant:".length));
}

function grantIdOfCaller(callerId: AgentMutationCallerId): string | undefined {
  return callerId.startsWith("grant:") ? callerId.slice("grant:".length) : undefined;
}

function flightKey(callerId: string, toolName: AgentMutationTool, keyDigest: string): string {
  return `${callerId}:${toolName}:${keyDigest}`;
}

function refused(
  category: AgentMcpErrorCategory,
  refusalCode: AgentMutationRefusalCode,
): ClaimAgentMutationResult {
  return {
    kind: "refused",
    category,
    refusalCode,
    message: renderAgentMutationRefusal(category, refusalCode),
  };
}

function iso(at: number): UtcTimestamp {
  return decodeTimestamp(new Date(at).toISOString());
}

function utcDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

function systemActor(): EventActor {
  return { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID };
}

function parseJsonObject(text: string): Readonly<Record<string, unknown>> | undefined {
  try {
    return asRecord(JSON.parse(text));
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

async function awaitWithSignal<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T | undefined> {
  if (signal === undefined) return await promise;
  if (signal.aborted) return undefined;
  return await new Promise<T | undefined>((resolve, reject) => {
    const onAbort = () => resolve(undefined);
    signal.addEventListener("abort", onAbort, { once: true });
    void promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}
