import { describe, expect, it } from "vitest";
import {
  AGENT_MUTATION_RECEIPT_ACTIVE_TTL_MS,
  AGENT_MUTATION_RECEIPT_GRACE_TTL_MS,
  canonicalMutationJson,
  evaluateAgentMutationReceiptRetention,
  recoverPendingAgentMutationReceipt,
  renderAgentMutationRefusal,
} from "./agentMutationReceiptPolicy";

describe("agent mutation receipt policy", () => {
  it("produces identical canonical JSON regardless of object key insertion order", () => {
    const a = canonicalMutationJson({
      tool: "start_work",
      target: { resolvedMode: "code", kind: "project", resolvedProjectId: "p1" },
      prompt: "Run tests",
      nested: [{ b: 2, a: 1 }],
    });
    const b = canonicalMutationJson({
      nested: [{ a: 1, b: 2 }],
      prompt: "Run tests",
      tool: "start_work",
      target: { kind: "project", resolvedProjectId: "p1", resolvedMode: "code" },
    });
    expect(a).toBe(b);
  });

  it("evaluates the deterministic crash recovery matrix for every pending state", () => {
    expect(
      recoverPendingAgentMutationReceipt({
        toolName: "start_work",
        threadExistsInJournal: false,
        turnExistsInJournal: false,
      }),
    ).toEqual({
      outcome: "rejected",
      errorCategory: "unavailable",
      refusalCode: "interrupted-before-create",
      budgetRefunded: true,
    });

    expect(
      recoverPendingAgentMutationReceipt({
        toolName: "start_work",
        threadExistsInJournal: true,
        turnExistsInJournal: false,
      }),
    ).toEqual({
      outcome: "unconfirmed",
      errorCategory: "unconfirmed",
      refusalCode: "dispatch-unconfirmed",
      budgetRefunded: false,
    });

    expect(
      recoverPendingAgentMutationReceipt({
        toolName: "start_work",
        threadExistsInJournal: true,
        turnExistsInJournal: true,
      }),
    ).toEqual({
      outcome: "accepted",
      budgetRefunded: false,
    });

    expect(
      recoverPendingAgentMutationReceipt({
        toolName: "send_message",
        threadExistsInJournal: true,
        turnExistsInJournal: true,
      }),
    ).toEqual({
      outcome: "accepted",
      budgetRefunded: false,
    });

    expect(
      recoverPendingAgentMutationReceipt({
        toolName: "send_message",
        threadExistsInJournal: true,
        turnExistsInJournal: false,
      }),
    ).toEqual({
      outcome: "unconfirmed",
      errorCategory: "unconfirmed",
      refusalCode: "dispatch-unconfirmed",
      budgetRefunded: false,
    });
  });

  it("enforces 24h active TTL, 7-day grace window, and non-eviction of pending and unconfirmed receipts", () => {
    const claimedAtMs = Date.parse("2026-11-11T10:00:00.000Z");
    const expiresAtMs = claimedAtMs + AGENT_MUTATION_RECEIPT_ACTIVE_TTL_MS;

    expect(
      evaluateAgentMutationReceiptRetention({
        outcome: "accepted",
        expiresAtMs,
        nowMs: expiresAtMs - 1,
      }),
    ).toBe("active");

    expect(
      evaluateAgentMutationReceiptRetention({
        outcome: "accepted",
        expiresAtMs,
        nowMs: expiresAtMs,
      }),
    ).toBe("expired-grace");

    expect(
      evaluateAgentMutationReceiptRetention({
        outcome: "rejected",
        expiresAtMs,
        nowMs: expiresAtMs + AGENT_MUTATION_RECEIPT_GRACE_TTL_MS - 1,
      }),
    ).toBe("expired-grace");

    expect(
      evaluateAgentMutationReceiptRetention({
        outcome: "accepted",
        expiresAtMs,
        nowMs: expiresAtMs + AGENT_MUTATION_RECEIPT_GRACE_TTL_MS,
      }),
    ).toBe("prunable");

    // Pending and unconfirmed receipts are never prunable, even far past the 7-day window.
    expect(
      evaluateAgentMutationReceiptRetention({
        outcome: "pending",
        expiresAtMs,
        nowMs: expiresAtMs + AGENT_MUTATION_RECEIPT_GRACE_TTL_MS * 10,
      }),
    ).toBe("non-evictable");

    expect(
      evaluateAgentMutationReceiptRetention({
        outcome: "unconfirmed",
        expiresAtMs,
        nowMs: expiresAtMs + AGENT_MUTATION_RECEIPT_GRACE_TTL_MS * 10,
      }),
    ).toBe("non-evictable");
  });

  it("renders closed-enum refusal templates safely with optional thread guidance", () => {
    const conflictText = renderAgentMutationRefusal("conflict", "idempotency-key-conflict");
    expect(conflictText).toContain("idempotencyKey");
    const unconfirmedWithThread = renderAgentMutationRefusal(
      "unconfirmed",
      "dispatch-unconfirmed",
      "20000000-0000-4000-8000-000000000002",
    );
    expect(unconfirmedWithThread).toContain("read_thread");
    expect(unconfirmedWithThread).toContain("20000000-0000-4000-8000-000000000002");

    const unconfirmedWithoutThread = renderAgentMutationRefusal(
      "unconfirmed",
      "dispatch-unconfirmed",
    );
    expect(unconfirmedWithoutThread).not.toContain("20000000-0000-4000-8000-000000000002");
  });
});
