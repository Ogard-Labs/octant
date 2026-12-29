import { describe, expect, it, vi } from "vitest";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { CodeCheckoutId, ThreadId } from "@octant/contracts";
import { pullCodeBranch } from "./pullCodeBranch";

const observed = {
  kind: "git-observed",
  head: { kind: "branch", name: "main", oid: "a".repeat(40) },
  stateToken: "b".repeat(64),
};

function host(
  pulled: unknown = { kind: "git-mutation-state", mutation: "pull", state: "completed" },
) {
  const executeOperation = vi.fn(async (command: { readonly kind: string }) =>
    command.kind === "observe-git" ? observed : pulled,
  );
  return { client: { executeOperation } as unknown as CheckoutThreadClient, executeOperation };
}

function thread(strict: boolean | undefined, executionPolicy = "approval-gated" as const) {
  return {
    id: "thread-1" as ThreadId,
    checkoutId: "checkout-1" as CodeCheckoutId,
    executionPolicy,
    ...(strict === undefined ? {} : { strict }),
  };
}

const uuid = () => "00000000-0000-4000-8000-000000000001";

describe("pullCodeBranch", () => {
  it("under Strict below Full access asks for the exact pull it then sends", async () => {
    const { client, executeOperation } = host();
    const approved: unknown[] = [];
    const outcome = await pullCodeBranch(
      client,
      thread(true),
      undefined,
      undefined,
      async (command) => {
        approved.push(command);
        return "approval-1" as never;
      },
      uuid,
    );
    expect(outcome).toEqual({ status: "ok" });
    expect(approved).toHaveLength(1);
    expect(executeOperation.mock.calls.at(-1)?.[0]).toBe(approved[0]);
    expect(approved[0]).toMatchObject({
      kind: "pull-git",
      expectedStateToken: observed.stateToken,
      expectedHeadOid: observed.head.oid,
    });
  });

  it("sends no pull when the person declines it under Strict", async () => {
    const { client, executeOperation } = host();
    const outcome = await pullCodeBranch(
      client,
      thread(true),
      undefined,
      undefined,
      async () => undefined,
      uuid,
    );
    expect(outcome).toEqual({ status: "refused", message: "The pull was not approved." });
    expect(executeOperation.mock.calls.map(([command]) => command.kind)).toEqual(["observe-git"]);
  });

  it("sends the pull on the click with no card outside Strict", async () => {
    const { client, executeOperation } = host();
    const requestApproval = vi.fn();
    await expect(
      pullCodeBranch(client, thread(false), undefined, undefined, requestApproval, uuid),
    ).resolves.toEqual({ status: "ok" });
    expect(requestApproval).not.toHaveBeenCalled();
    expect(executeOperation.mock.calls.map(([command]) => command.kind)).toEqual([
      "observe-git",
      "pull-git",
    ]);
  });

  it("says why a pull was refused, and sends nothing in Plan", async () => {
    const diverged = host({
      kind: "git-mutation-state",
      mutation: "pull",
      state: "rejected",
      reason: "not-fast-forward",
    });
    await expect(
      pullCodeBranch(diverged.client, thread(false), undefined, undefined, undefined, uuid),
    ).resolves.toMatchObject({
      status: "refused",
      message: expect.stringContaining("have both moved on"),
    });

    const plan = host();
    await expect(
      pullCodeBranch(
        plan.client,
        thread(false, "plan" as never),
        undefined,
        undefined,
        undefined,
        uuid,
      ),
    ).resolves.toEqual({
      status: "refused",
      message: "Plan access is read-only; pulling is unavailable.",
    });
    expect(plan.executeOperation).not.toHaveBeenCalled();
  });
});
