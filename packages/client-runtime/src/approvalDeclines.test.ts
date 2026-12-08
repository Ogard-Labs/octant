import { ApprovalDeclineReason } from "@octant/contracts";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { declineWaitingApprovals } from "./approvalDeclines";

describe("a message sent now while approvals wait", () => {
  it("hands on a message that ends in a space or a new line as a reason the host takes", async () => {
    const decline = vi.fn(
      async (_approval: unknown, _reason: string | undefined) => "delivered" as const,
    );
    await expect(
      declineWaitingApprovals({
        waiting: () => [{ id: "a", takesReason: true }],
        reason: "use pnpm instead \n",
        decline,
      }),
    ).resolves.toBe("delivered");
    const reason = decline.mock.calls[0]?.[1];
    expect(reason).toBe("use pnpm instead");
    // The host decodes a reason strictly; a padded one is refused there.
    expect(() => Schema.decodeUnknownSync(ApprovalDeclineReason)(reason)).not.toThrow();
  });
});
