import type { UtcTimestamp, WindowId } from "@octant/contracts";

export const SHIP_APPROVAL_TTL_MS = 2 * 60 * 1_000;
const MAX_PENDING_SHIP_APPROVALS = 256;

export interface ShipApprovalRecord {
  readonly approvalId: string;
  readonly windowId: WindowId;
  readonly threadId: string;
  readonly targetId: string;
  readonly revision: string;
  readonly artifactDigest: string;
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;
}

export interface IssuedShipApproval {
  readonly approvalId: string;
  readonly targetId: string;
  readonly revision: string;
  readonly artifactDigest: string;
  readonly expiresAt: UtcTimestamp;
}

export interface ConsumedShipApproval {
  readonly targetId: string;
  readonly revision: string;
  readonly artifactDigest: string;
}

export interface ShipApprovalStoreOptions {
  readonly uuid: () => string;
  readonly now?: () => number;
  readonly ttlMs?: number;
}

/**
 * Short-lived, single-use, window-bound per-act approval store for delivery.
 *
 * Each approval is minted when a person explicitly confirms one exact
 * `ShipPlan` (target, revision, observed build digest) in a local window.
 * Consuming an approval deletes it immediately so it can never be replayed,
 * and revoking a window clears every pending approval that window issued.
 */
export class ShipApprovalStore {
  readonly #uuid: () => string;
  readonly #now: () => number;
  readonly #ttlMs: number;
  readonly #records = new Map<string, ShipApprovalRecord>();

  constructor(options: ShipApprovalStoreOptions) {
    this.#uuid = options.uuid;
    this.#now = options.now ?? Date.now;
    this.#ttlMs = options.ttlMs ?? SHIP_APPROVAL_TTL_MS;
  }

  issue(input: {
    readonly windowId: WindowId;
    readonly threadId: string;
    readonly targetId: string;
    readonly revision: string;
    readonly artifactDigest: string;
  }): IssuedShipApproval {
    const nowMs = this.#now();
    this.#prune(nowMs);
    if (this.#records.size >= MAX_PENDING_SHIP_APPROVALS) {
      const oldestKey = this.#records.keys().next().value;
      if (oldestKey !== undefined) this.#records.delete(oldestKey);
    }
    const approvalId = this.#uuid();
    const expiresAtMs = nowMs + this.#ttlMs;
    this.#records.set(approvalId, {
      approvalId,
      windowId: input.windowId,
      threadId: input.threadId,
      targetId: input.targetId,
      revision: input.revision,
      artifactDigest: input.artifactDigest,
      issuedAtMs: nowMs,
      expiresAtMs,
    });
    return {
      approvalId,
      targetId: input.targetId,
      revision: input.revision,
      artifactDigest: input.artifactDigest,
      expiresAt: new Date(expiresAtMs).toISOString() as UtcTimestamp,
    };
  }

  /**
   * Atomically verifies and consumes one approval.
   *
   * Regardless of whether the window, thread, or TTL matches, the record is
   * deleted on lookup so a probe or stale attempt can never reuse the id.
   */
  consume(input: {
    readonly approvalId: string;
    readonly windowId?: WindowId;
    readonly threadId?: string;
  }): ConsumedShipApproval | undefined {
    const record = this.#records.get(input.approvalId);
    if (record === undefined) return undefined;
    this.#records.delete(input.approvalId);
    if (this.#now() > record.expiresAtMs) return undefined;
    if (input.windowId !== undefined && String(record.windowId) !== String(input.windowId)) {
      return undefined;
    }
    if (input.threadId !== undefined && record.threadId !== input.threadId) {
      return undefined;
    }
    return {
      targetId: record.targetId,
      revision: record.revision,
      artifactDigest: record.artifactDigest,
    };
  }

  revokeWindow(windowId: WindowId): void {
    const targetWindow = String(windowId);
    for (const [approvalId, record] of this.#records) {
      if (String(record.windowId) === targetWindow) {
        this.#records.delete(approvalId);
      }
    }
  }

  #prune(nowMs: number): void {
    for (const [approvalId, record] of this.#records) {
      if (nowMs > record.expiresAtMs) this.#records.delete(approvalId);
    }
  }
}
