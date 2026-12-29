import { describe, expect, it } from "vitest";
import {
  AGENT_LOCAL_CLI_CALLER_ID,
  AGENT_MCP_ERROR_CATEGORIES,
  AGENT_MUTATION_RECEIPT_AGGREGATE,
  AGENT_MUTATION_RECEIPT_EVENT_NAMES,
  AGENT_MUTATION_REFUSAL_CODES,
  decodeAgentIdempotencyKey,
  decodeAgentLocalMutationReceiptCommand,
  decodeAgentMutationClaimedV1,
  decodeAgentMutationSettledV1,
} from "./agentAccess";

const grantId = "10000000-0000-4000-8000-000000000001";
const threadId = "20000000-0000-4000-8000-000000000002";
const turnId = "30000000-0000-4000-8000-000000000003";
const projectId = "40000000-0000-4000-8000-000000000004";
const digest = "a".repeat(64);
const payloadDigest = "b".repeat(64);
const folderDigest = "c".repeat(64);
const claimedAt = "2026-11-11T10:00:00.000Z";
const expiresAt = "2026-11-12T10:00:00.000Z";
const settledAt = "2026-11-11T10:00:05.000Z";

describe("agent mutation retry key contracts", () => {
  it("includes conflict in the closed MCP error category list", () => {
    expect(AGENT_MCP_ERROR_CATEGORIES).toContain("conflict");
  });

  it("validates idempotency keys as 8..128 printable ASCII characters with no whitespace", () => {
    expect(decodeAgentIdempotencyKey("retry-01")).toBe("retry-01");
    expect(decodeAgentIdempotencyKey("k".repeat(128))).toBe("k".repeat(128));
    expect(decodeAgentIdempotencyKey("!#$%&*+-./09:=?@^_~")).toBe("!#$%&*+-./09:=?@^_~");

    for (const invalid of [
      "",
      "short77",
      "k".repeat(129),
      "has space1",
      "has\ttab12",
      "has\nnewline",
      "has\rcarriage",
      "ctrl\x00char1",
      "non-ascii-é1",
    ]) {
      expect(() => decodeAgentIdempotencyKey(invalid)).toThrow();
    }
  });

  it("defines the dedicated secret-free, path-free mutation receipt aggregate and events", () => {
    expect(AGENT_MUTATION_RECEIPT_AGGREGATE).toBe("agent-mutation-receipt");
    expect(AGENT_MUTATION_RECEIPT_EVENT_NAMES).toEqual({
      claimed: "agent-access.mutation-claimed@1",
      settled: "agent-access.mutation-settled@1",
    });

    const claimed = decodeAgentMutationClaimedV1({
      callerId: `grant:${grantId}`,
      toolName: "start_work",
      keyDigest: digest,
      payloadDigest,
      threadId,
      plannedTurnId: turnId,
      mode: "code",
      projectId,
      budgetChargedDay: "2026-11-11",
      claimedAt,
      expiresAt,
    });
    expect(claimed.threadId).toBe(threadId);
    expect(claimed.plannedTurnId).toBe(turnId);

    const localClaimed = decodeAgentMutationClaimedV1({
      callerId: AGENT_LOCAL_CLI_CALLER_ID,
      toolName: "start_work",
      keyDigest: digest,
      payloadDigest,
      threadId,
      plannedTurnId: turnId,
      mode: "work",
      canonicalFolderRootDigest: folderDigest,
      plannedProjectId: projectId,
      claimedAt,
      expiresAt,
    });
    expect(localClaimed.callerId).toBe("local-cli");
    expect(localClaimed.canonicalFolderRootDigest).toBe(folderDigest);

    const settledAccepted = decodeAgentMutationSettledV1({
      callerId: `grant:${grantId}`,
      toolName: "start_work",
      keyDigest: digest,
      outcome: "accepted",
      threadId,
      mode: "code",
      turnId,
      settledAt,
    });
    expect(settledAccepted.outcome).toBe("accepted");

    const settledRejected = decodeAgentMutationSettledV1({
      callerId: `grant:${grantId}`,
      toolName: "send_message",
      keyDigest: digest,
      outcome: "rejected",
      threadId,
      mode: "chat",
      errorCategory: "unavailable",
      refusalCode: "interrupted-before-create",
      budgetRefunded: true,
      settledAt,
    });
    expect(settledRejected.budgetRefunded).toBe(true);
    expect(AGENT_MUTATION_REFUSAL_CODES).toContain("dispatch-unconfirmed");
    expect(AGENT_MUTATION_REFUSAL_CODES).toContain("idempotency-key-expired");
    expect(AGENT_MUTATION_REFUSAL_CODES).toContain("idempotency-capacity-exhausted");
  });

  it("refuses raw prompts, raw paths, free-form error strings, missing mandatory IDs, and malformed callers", () => {
    expect(() =>
      decodeAgentMutationClaimedV1({
        callerId: "other-caller",
        toolName: "start_work",
        keyDigest: digest,
        payloadDigest,
        threadId,
        plannedTurnId: turnId,
        mode: "chat",
        claimedAt,
        expiresAt,
      }),
    ).toThrow();

    expect(() =>
      decodeAgentMutationClaimedV1({
        callerId: `grant:${grantId}`,
        toolName: "start_work",
        keyDigest: digest,
        payloadDigest,
        // Missing mandatory plannedTurnId
        threadId,
        mode: "chat",
        claimedAt,
        expiresAt,
      }),
    ).toThrow();

    expect(() =>
      decodeAgentMutationClaimedV1({
        callerId: `grant:${grantId}`,
        toolName: "start_work",
        keyDigest: digest,
        payloadDigest,
        threadId,
        plannedTurnId: turnId,
        mode: "chat",
        prompt: "secret prompt",
        claimedAt,
        expiresAt,
      }),
    ).toThrow();

    expect(() =>
      decodeAgentMutationSettledV1({
        callerId: `grant:${grantId}`,
        toolName: "send_message",
        keyDigest: digest,
        outcome: "rejected",
        threadId,
        mode: "chat",
        errorCategory: "failed",
        refusalCode: "dispatch-refused",
        errorMessage: "raw provider error with /Users/secret/path",
        settledAt,
      }),
    ).toThrow();

    expect(() =>
      decodeAgentMutationSettledV1({
        callerId: `grant:${grantId}`,
        toolName: "send_message",
        keyDigest: digest,
        outcome: "rejected",
        threadId,
        mode: "chat",
        errorCategory: "failed",
        refusalCode: "freeform-code",
        settledAt,
      }),
    ).toThrow();
  });

  it("decodes loopback local-cli mutation receipt commands without accepting callerId", () => {
    const command = decodeAgentLocalMutationReceiptCommand({
      kind: "claim",
      toolName: "start_work",
      keyDigest: digest,
      payloadDigest,
      threadId,
      plannedTurnId: turnId,
      mode: "code",
      canonicalFolderRootDigest: folderDigest,
      plannedProjectId: projectId,
    });
    expect(command.kind).toBe("claim");

    expect(() =>
      decodeAgentLocalMutationReceiptCommand({
        kind: "claim",
        callerId: `grant:${grantId}`,
        toolName: "start_work",
        keyDigest: digest,
        payloadDigest,
        threadId,
        plannedTurnId: turnId,
        mode: "code",
      }),
    ).toThrow();
  });
});
