import { describe, expect, it } from "vitest";
import { decodeOwnerApprovalAuditRecord } from "./ownerApprovals";

const recorded = {
  ownerMemberId: "50000000-0000-4000-8000-000000000005",
  hostMemberId: "50000000-0000-4000-8000-000000000001",
  mode: "code",
  threadId: "50000000-0000-4000-8000-000000000002",
  projectId: "50000000-0000-4000-8000-000000000003",
  requestId: "50000000-0000-4000-8000-000000000004",
  targetVersion: "a".repeat(64),
  actionDigest: "b".repeat(64),
  approved: true,
  phase: "admitted",
  actingPrincipal: { kind: "owner-unlock", memberId: "50000000-0000-4000-8000-000000000005" },
};

describe("approval records an owner device left in a journal", () => {
  it("still read, for both modes", () => {
    expect(decodeOwnerApprovalAuditRecord(recorded).mode).toBe("code");
    expect(decodeOwnerApprovalAuditRecord({ ...recorded, mode: "work" }).mode).toBe("work");
  });

  it("refuse an action body and any other principal", () => {
    expect(() =>
      decodeOwnerApprovalAuditRecord({ ...recorded, action: { input: "private" } }),
    ).toThrow();
    expect(() =>
      decodeOwnerApprovalAuditRecord({
        ...recorded,
        actingPrincipal: { kind: "local-user", actorId: recorded.hostMemberId },
      }),
    ).toThrow();
  });
});
