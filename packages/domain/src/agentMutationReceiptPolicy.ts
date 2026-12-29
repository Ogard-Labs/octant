import type {
  AgentMcpErrorCategory,
  AgentMutationReceiptState,
  AgentMutationRefusalCode,
  AgentMutationTool,
} from "@octant/contracts";

/** Active replay window for settled mutation receipts (24 hours). */
export const AGENT_MUTATION_RECEIPT_ACTIVE_TTL_MS = 24 * 60 * 60 * 1_000;
/** Tombstone grace window after active expiry before terminal receipts may be pruned (7 days). */
export const AGENT_MUTATION_RECEIPT_GRACE_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

/**
 * Deterministic canonical JSON serializer with lexicographically sorted object
 * keys so semantically identical request payloads always hash identically.
 */
export function canonicalMutationJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalMutationJson(entry)).join(",")}]`;
  }
  const record = value as Readonly<Record<string, unknown>>;
  const entries = Object.keys(record)
    .toSorted()
    .flatMap((key) => {
      const entry = record[key];
      return entry === undefined ? [] : [`${JSON.stringify(key)}:${canonicalMutationJson(entry)}`];
    });
  return `{${entries.join(",")}}`;
}

export type PendingMutationRecoveryDecision =
  | {
      readonly outcome: "accepted";
      readonly budgetRefunded: false;
    }
  | {
      readonly outcome: "rejected";
      readonly errorCategory: AgentMcpErrorCategory;
      readonly refusalCode: AgentMutationRefusalCode;
      readonly budgetRefunded: true;
    }
  | {
      readonly outcome: "unconfirmed";
      readonly errorCategory: "unconfirmed";
      readonly refusalCode: "dispatch-unconfirmed";
      readonly budgetRefunded: false;
    };

/**
 * Deterministic crash recovery transitions for an orphaned `pending` durable
 * mutation receipt after inspecting the authoritative thread journal for its
 * mandatory `(threadId, plannedTurnId)` correlation pair.
 */
export function recoverPendingAgentMutationReceipt(input: {
  readonly toolName: AgentMutationTool;
  readonly threadExistsInJournal: boolean;
  readonly turnExistsInJournal: boolean;
}): PendingMutationRecoveryDecision {
  if (input.turnExistsInJournal) {
    return { outcome: "accepted", budgetRefunded: false };
  }
  if (input.toolName === "start_work" && !input.threadExistsInJournal) {
    return {
      outcome: "rejected",
      errorCategory: "unavailable",
      refusalCode: "interrupted-before-create",
      budgetRefunded: true,
    };
  }
  return {
    outcome: "unconfirmed",
    errorCategory: "unconfirmed",
    refusalCode: "dispatch-unconfirmed",
    budgetRefunded: false,
  };
}

export type AgentMutationReceiptRetentionState =
  | "active"
  | "expired-grace"
  | "prunable"
  | "non-evictable";

/**
 * Retention classification enforcing the strict non-eviction invariant:
 * `pending` and `unconfirmed` receipts are never pruned on TTL or capacity
 * pressure; settled terminal (`accepted` / `rejected`) receipts are active for
 * 24 hours, held as tombstones during the 7-day grace window, and prunable
 * only after the grace window closes.
 */
export function evaluateAgentMutationReceiptRetention(input: {
  readonly outcome: AgentMutationReceiptState;
  readonly expiresAtMs: number;
  readonly nowMs: number;
}): AgentMutationReceiptRetentionState {
  if (input.outcome === "pending" || input.outcome === "unconfirmed") {
    return "non-evictable";
  }
  if (input.nowMs < input.expiresAtMs) return "active";
  if (input.nowMs < input.expiresAtMs + AGENT_MUTATION_RECEIPT_GRACE_TTL_MS) {
    return "expired-grace";
  }
  return "prunable";
}

const REFUSAL_TEMPLATES: Readonly<Record<AgentMutationRefusalCode, string>> = {
  "invalid-argument": "That request was refused because one or more arguments were invalid.",
  "idempotency-key-expired":
    "That idempotencyKey has expired. Check thread state with read_thread and use a fresh idempotencyKey for a new request.",
  "idempotency-key-conflict":
    "That idempotencyKey was already used with a different request payload. Use a fresh idempotencyKey for a different request.",
  "idempotency-capacity-exhausted":
    "This caller has reached the maximum number of retained idempotency keys. Wait for settled keys to expire before sending new idempotent mutations.",
  forbidden: "This caller is not permitted to perform that action.",
  "grant-ceiling": "That request exceeds this agent grant's allowed scope or access ceiling.",
  "outside-agent-refused": "That provider does not accept turns from outside agents.",
  "not-found": "The requested Project, model, or thread could not be found.",
  "project-unavailable": "The Project for that request is unavailable.",
  "thread-unavailable": "The thread could not be read or is unavailable.",
  "model-unavailable": "No matching provider model is available for that request.",
  "checkout-preparation-failed": "The Project checkout could not be prepared.",
  "checkout-branch-required":
    "Create or select a branch before starting a thread in the current checkout.",
  "thread-creation-failed": "Octant could not create the thread.",
  "thread-busy": "The thread is already running or busy; wait for the active turn to settle.",
  "stale-version": "The thread changed concurrently before the turn was accepted.",
  "turn-budget-exceeded": "This agent has used its daily turn limit for today.",
  "running-turns-limit":
    "This agent already has the maximum number of running or starting turns; wait for one to end.",
  "outside-content-mark-failed":
    "Octant could not mark the thread for outside content; nothing was sent.",
  "interrupted-before-create":
    "Octant restarted before the thread was created. Inspect state or retry with a fresh idempotencyKey.",
  "dispatch-unconfirmed":
    "Octant could not confirm whether the turn was dispatched. Do not auto-resend under the same request; inspect state with read_thread first.",
  "dispatch-refused": "Octant refused the turn before it started.",
};

/**
 * Renders safe, deterministic human-readable error text strictly from the
 * closed-enum `{ category, refusalCode }` pair (plus optional in-scope
 * `threadId` guidance for unconfirmed outcomes), guaranteeing no raw provider
 * payload, prompt snippet, file path, or secret enters replay responses.
 */
export function renderAgentMutationRefusal(
  category: AgentMcpErrorCategory,
  refusalCode: AgentMutationRefusalCode,
  threadId?: string,
): string {
  const base = REFUSAL_TEMPLATES[refusalCode];
  if (category === "unconfirmed" && threadId !== undefined) {
    return `${base} Use read_thread for ${threadId} before sending another message.`;
  }
  return base;
}

/**
 * Classifies a host refusal at a known mutation stage into the closed
 * `{ category, refusalCode, unconfirmed }` tuple persisted on durable receipts.
 */
export function classifyAgentMutationRefusal(input: {
  readonly category?: AgentMcpErrorCategory;
  readonly message?: string;
  readonly stage: "add-project" | "create-thread" | "dispatch-turn";
}): {
  readonly category: AgentMcpErrorCategory;
  readonly refusalCode: AgentMutationRefusalCode;
  readonly unconfirmed: boolean;
} {
  const category = input.category ?? "failed";
  const lower = (input.message ?? "").toLowerCase();

  if (category === "unconfirmed") {
    return { category: "unconfirmed", refusalCode: "dispatch-unconfirmed", unconfirmed: true };
  }
  if (category === "conflict") {
    return {
      category: "conflict",
      refusalCode: lower.includes("version") ? "stale-version" : "thread-busy",
      unconfirmed: false,
    };
  }
  if (category === "rate-limited") {
    return {
      category: "rate-limited",
      refusalCode: lower.includes("today") ? "turn-budget-exceeded" : "running-turns-limit",
      unconfirmed: false,
    };
  }
  if (category === "forbidden") {
    return {
      category: "forbidden",
      refusalCode: lower.includes("outside agent")
        ? "outside-agent-refused"
        : lower.includes("grant")
          ? "grant-ceiling"
          : "forbidden",
      unconfirmed: false,
    };
  }
  if (lower.includes("outside content")) {
    return {
      category: "unavailable",
      refusalCode: "outside-content-mark-failed",
      unconfirmed: false,
    };
  }
  if (input.stage === "add-project") {
    return {
      category,
      refusalCode: category === "invalid-argument" ? "invalid-argument" : "project-unavailable",
      unconfirmed: false,
    };
  }
  if (input.stage === "create-thread") {
    if (lower.includes("branch")) {
      return {
        category: "invalid-argument",
        refusalCode: "checkout-branch-required",
        unconfirmed: false,
      };
    }
    if (lower.includes("checkout")) {
      return {
        category,
        refusalCode: "checkout-preparation-failed",
        unconfirmed: false,
      };
    }
    if (lower.includes("model")) {
      return { category, refusalCode: "model-unavailable", unconfirmed: false };
    }
    if (lower.includes("project")) {
      return { category, refusalCode: "project-unavailable", unconfirmed: false };
    }
    return { category, refusalCode: "thread-creation-failed", unconfirmed: false };
  }
  if (
    lower.includes("busy") ||
    lower.includes("already running") ||
    lower.includes("turn running") ||
    lower.includes("turn is running") ||
    lower.includes("in flight")
  ) {
    return { category: "conflict", refusalCode: "thread-busy", unconfirmed: false };
  }
  if (lower.includes("stale") || lower.includes("version")) {
    return { category: "conflict", refusalCode: "stale-version", unconfirmed: false };
  }
  if (lower.includes("model")) {
    return { category, refusalCode: "model-unavailable", unconfirmed: false };
  }
  if (category === "not-found") {
    return { category: "not-found", refusalCode: "not-found", unconfirmed: false };
  }
  if (category === "invalid-argument") {
    return { category: "invalid-argument", refusalCode: "invalid-argument", unconfirmed: false };
  }
  if (category === "unavailable") {
    return { category: "unavailable", refusalCode: "thread-unavailable", unconfirmed: false };
  }
  return { category, refusalCode: "dispatch-refused", unconfirmed: false };
}
