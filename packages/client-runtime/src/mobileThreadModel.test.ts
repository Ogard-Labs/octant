import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { describe, expect, it, vi } from "vitest";
import { changeMobileThreadModel } from "./mobileThreadModel";

const now = "2026-12-16T09:00:00.000Z";
const thread = {
  id: "10000000-0000-4000-8000-000000000001",
  projectId: "20000000-0000-4000-8000-000000000001",
  title: "Test the changes",
  lifecycle: "active",
  providerInstanceId: "30000000-0000-4000-8000-000000000001",
  modelId: "first",
  modelOptionValues: { effort: "low" },
  version: 4,
  createdAt: now,
  updatedAt: now,
};
const model = {
  providerInstanceId: "30000000-0000-4000-8000-000000000002",
  modelId: "second",
  settings: [{ kind: "selection", id: "effort", displayName: "Effort", values: ["low", "high"] }],
} as const;

function host(answer: unknown, status = 200) {
  return {
    hostId: "computer",
    authenticatedFetch: vi.fn(async () => Response.json(answer, { status })),
  };
}

describe("changing an existing thread's model from the phone", () => {
  it("applies a Work model and just the options it supports in one versioned command", async () => {
    const transport = host({
      kind: "thread-updated",
      thread: {
        ...thread,
        providerInstanceId: model.providerInstanceId,
        modelId: model.modelId,
        modelOptionValues: { effort: "high" },
        version: 5,
      },
    });
    const result = await changeMobileThreadModel({
      transport,
      mode: "work",
      thread,
      model,
      values: { effort: "high", speed: "fast" },
    });
    expect(result.status).toBe("changed");
    expect(transport.authenticatedFetch).toHaveBeenCalledWith({
      method: "POST",
      path: "/api/work/threads/commands",
      contentType: "application/json",
      body: JSON.stringify({
        kind: WIRE_THREAD_COMMAND.folder.changeProvider,
        threadId: thread.id,
        expectedVersion: 4,
        providerInstanceId: model.providerInstanceId,
        modelId: model.modelId,
        modelOptionValues: { effort: "high" },
      }),
    });
  });

  it("sends an explicit empty set when returning the current Code model to defaults", async () => {
    const transport = host({
      kind: "thread-updated",
      thread: {
        ...thread,
        modelOptionValues: {},
        version: 5,
        bindingRevisionId: "40000000-0000-4000-8000-000000000001",
        repositoryId: `repo_${"a".repeat(64)}`,
        checkoutId: "50000000-0000-4000-8000-000000000001",
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        deliveryTarget: {
          branchIntent: "feature/test",
          remoteName: "origin",
          proposedBaseRepository: "acme/app",
          proposedBaseBranch: "main",
          outcomeKind: "local-implementation",
          confirmedAt: now,
        },
      },
    });
    const result = await changeMobileThreadModel({
      transport,
      mode: "code",
      thread,
      model: { ...model, ...thread },
      values: {},
    });
    expect(result.status).toBe("changed");
    expect(transport.authenticatedFetch).toHaveBeenCalledWith({
      method: "POST",
      path: "/api/code/commands",
      contentType: "application/json",
      body: JSON.stringify({
        kind: WIRE_THREAD_COMMAND.checkout.changeProvider,
        threadId: thread.id,
        expectedVersion: 4,
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
        modelOptionValues: {},
      }),
    });
  });

  it("reports a stale version or refusal without retrying or claiming success", async () => {
    for (const status of [409, 403, 200]) {
      const message = "Refresh this thread first.";
      const transport = host({ category: "stale", message }, status);
      expect(
        await changeMobileThreadModel({ transport, mode: "work", thread, model, values: {} }),
      ).toEqual({ status: "refused", message });
      expect(transport.authenticatedFetch).toHaveBeenCalledTimes(1);
    }
  });

  it("requires a matching update even if the host reports HTTP success", async () => {
    for (const answer of [
      { kind: "thread-updated" },
      { kind: "thread-updated", thread: { ...thread, version: 5 } },
    ]) {
      expect(
        (
          await changeMobileThreadModel({
            transport: host(answer),
            mode: "work",
            thread,
            model,
            values: {},
          })
        ).status,
      ).toBe("unconfirmed");
    }
  });
});
