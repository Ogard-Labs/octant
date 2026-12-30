import type {
  ThreadWithCheckout,
  ProviderInstanceId,
  ProviderModelId,
  ThreadWithFolderGrant,
} from "@octant/contracts";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import type { ShieldCall } from "@octant/domain/shield-judge-policy";
import { describe, expect, it, vi } from "vitest";
import { shieldRoutesApprovals } from "@octant/domain/guardrail-policy";
import { createHostShield, type HostShieldDependencies } from "./hostShield";

const threadId = "00000000-0000-4000-8000-000000000061";
const providerInstanceId = "00000000-0000-4000-8000-0000000000e6";
const thread = (fields: Partial<ThreadWithCheckout> = {}) =>
  ({
    id: threadId,
    lifecycle: "active",
    projectId: "00000000-0000-4000-8000-0000000000b6",
    providerInstanceId,
    modelId: "big-model",
    executionPolicy: "approval-gated",
    autoApprove: true,
    ...fields,
  }) as unknown as ThreadWithCheckout;

const command = (text: string): ShieldCall => ({
  tool: "bash",
  kind: "command",
  command: text,
  approvalClass: "shell-commands",
  paths: [],
  urls: [],
  arguments: JSON.stringify({ command: text }),
  workingDirectory: "/Users/dev/app",
});

function hostShieldWith(
  stored: ThreadWithCheckout,
  overrides: Partial<HostShieldDependencies> = {},
) {
  return createHostShield({
    readThreadWithCheckout: () => stored,
    providerCapabilities: () => ({ harnessAutoReview: "unsupported" }),
    routesApprovals: () => true,
    catalog: () => [
      { id: "big-model" as ProviderModelId, displayName: "Big" },
      { id: "fast-mini" as ProviderModelId, displayName: "Fast mini" },
    ],
    resolveDriver: () => ({}) as ProviderDriver,
    tainted: () => false,
    watcherLabels: () => [],
    personMessages: () => ["Show me the status."],
    scratchRoot: "/tmp/octant-shield-scratch",
    clock: () => "2026-10-31T00:00:00.000Z",
    ...overrides,
  });
}

describe("Octant Shield as the host wires it", () => {
  it("reviews an Octant Harness thread at Auto, with the provider's smallest model", async () => {
    const shield = hostShieldWith(thread());
    const decision = await shield.review({
      threadId,
      call: command("git status"),
      boundRoot: "/Users/dev/app",
    });
    expect(decision).toMatchObject({ verdict: "allow", rule: "read-only-git" });
  });

  it("reviews a folder thread at Auto as it reviews a checkout thread, and leaves its other levels alone", async () => {
    const work = (access: ThreadWithFolderGrant["access"]) =>
      ({
        id: threadId,
        lifecycle: "active",
        projectId: "00000000-0000-4000-8000-0000000000b6",
        providerInstanceId,
        modelId: "big-model",
        access,
      }) as unknown as ThreadWithFolderGrant;
    const shieldFor = (
      access: ThreadWithFolderGrant["access"],
      running?: ThreadWithFolderGrant["access"],
    ) =>
      hostShieldWith(thread(), {
        readThreadWithCheckout: () => undefined,
        readThreadWithFolderGrant: () => work(access),
        ...(running === undefined ? {} : { readFolderTurnAccess: () => running }),
      });
    const review = (shield: ReturnType<typeof hostShieldWith>) =>
      shield.review({ threadId, call: command("git status"), boundRoot: "/Users/dev/app" });

    expect(await review(shieldFor("auto"))).toMatchObject({ verdict: "allow" });
    for (const access of ["ask-first", "auto-accept-edits", "full-access"] as const) {
      expect(await review(shieldFor(access))).toBeUndefined();
    }
    // A goal-loop round or routine holding the turn to Ask first is not reviewed.
    expect(await review(shieldFor("auto", "ask-first"))).toBeUndefined();
  });

  it("leaves Ask first, Plan and Full access to their own approvers", async () => {
    for (const fields of [
      { autoApprove: false },
      { executionPolicy: "plan" as const },
      { executionPolicy: "full-access" as const },
    ]) {
      const shield = hostShieldWith(thread(fields));
      expect(
        await shield.review({ threadId, call: command("git status"), boundRoot: "/Users/dev/app" }),
      ).toBeUndefined();
    }
  });

  it("reviews a helper that recorded Shield as it would the Full access parent at Auto", async () => {
    const atFull = thread({ executionPolicy: "full-access", autoApprove: false });
    const shield = hostShieldWith(atFull);
    const request = { threadId, call: command("git status"), boundRoot: "/Users/dev/app" };
    expect(await shield.review({ ...request, asAuto: true })).toMatchObject({ verdict: "allow" });
    expect(await shield.review(request)).toBeUndefined();
    expect(shield.reviewsAsAuto(threadId)).toBe(true);
    // A helper's runtime carries no reviewer of the provider's own, so the
    // person's "provider's own" choice means Shield for it, as on a provider
    // without one.
    for (const chosen of [undefined, "provider", "octant-shield"] as const) {
      const providerOwn = hostShieldWith(atFull, {
        providerCapabilities: () => ({ harnessAutoReview: "supported" }),
        chosenReviewer: () => chosen,
      });
      expect(providerOwn.reviewsAsAuto(threadId)).toBe(true);
      expect(await providerOwn.review({ ...request, asAuto: true })).toMatchObject({
        verdict: "allow",
      });
    }
    // Where Shield cannot run, no helper keeps it.
    const unreachable = hostShieldWith(atFull, { routesApprovals: () => false });
    expect(unreachable.reviewsAsAuto(threadId)).toBe(false);
  });

  it("judges a helper's reviewer on the helper's own runtime, not the parent's", async () => {
    const atFull = thread({ executionPolicy: "full-access", autoApprove: false });
    const helperRuntime = {
      providerInstanceId: "00000000-0000-4000-8000-0000000000e7" as ProviderInstanceId,
      modelId: "small-model" as ProviderModelId,
    };
    const request = {
      threadId,
      call: command("git status"),
      boundRoot: "/Users/dev/app",
      asAuto: true as const,
      runtime: helperRuntime,
    };
    // Shield can run on the helper's runtime only: the parent's would refuse.
    const onHelperOnly = hostShieldWith(atFull, {
      routesApprovals: (id) => String(id) === helperRuntime.providerInstanceId,
    });
    expect(onHelperOnly.reviewsAsAuto(threadId)).toBe(false);
    expect(onHelperOnly.reviewsAsAuto(threadId, helperRuntime)).toBe(true);
    expect(await onHelperOnly.review(request)).toMatchObject({ verdict: "allow" });
    // Shield can run on the parent's runtime only: the helper's cannot be reviewed.
    const onParentOnly = hostShieldWith(atFull, {
      routesApprovals: (id) => String(id) !== helperRuntime.providerInstanceId,
    });
    expect(onParentOnly.reviewsAsAuto(threadId)).toBe(true);
    expect(onParentOnly.reviewsAsAuto(threadId, helperRuntime)).toBe(false);
    expect(await onParentOnly.review(request)).toBeUndefined();
  });

  it("answers a helper of an Auto parent whose reviewer is the provider's own, which the helper's session lacks", async () => {
    const shield = hostShieldWith(thread(), {
      providerCapabilities: () => ({ harnessAutoReview: "supported" }),
      chosenReviewer: () => "provider",
    });
    const request = { threadId, call: command("git status"), boundRoot: "/Users/dev/app" };
    // The parent's own prompts stay with the provider's reviewer.
    expect(await shield.review(request)).toBeUndefined();
    // Its helper's prompts reach Shield rather than the person.
    expect(
      await shield.review({
        ...request,
        runtime: {
          providerInstanceId: providerInstanceId as ProviderInstanceId,
          modelId: "big-model" as ProviderModelId,
        },
      }),
    ).toMatchObject({ verdict: "allow" });
  });

  it("leaves a provider's own reviewer in place by default", async () => {
    const shield = hostShieldWith(thread(), {
      providerCapabilities: () => ({ harnessAutoReview: "supported" }),
    });
    expect(
      await shield.review({ threadId, call: command("git status"), boundRoot: "/Users/dev/app" }),
    ).toBeUndefined();
  });

  it("follows the running turn's narrowed posture, not only the stored one", async () => {
    const shield = hostShieldWith(thread(), { readTurnExecutionPolicy: () => "plan" });
    expect(
      await shield.review({ threadId, call: command("git status"), boundRoot: "/Users/dev/app" }),
    ).toBeUndefined();
  });

  it("follows a routine turn's own Ask first, not its thread's Auto", async () => {
    const shield = hostShieldWith(thread(), { readTurnAutoApprove: () => false });
    expect(
      await shield.review({ threadId, call: command("git status"), boundRoot: "/Users/dev/app" }),
    ).toBeUndefined();
  });

  it("is unavailable where the runtime does not route its prompts or no driver resolves", () => {
    expect(
      hostShieldWith(thread(), { routesApprovals: () => false }).availableFor(
        providerInstanceId as never,
      ),
    ).toBe(false);
    expect(
      hostShieldWith(thread(), { resolveDriver: () => undefined }).availableFor(
        providerInstanceId as never,
      ),
    ).toBe(false);
    expect(hostShieldWith(thread()).availableFor(providerInstanceId as never)).toBe(true);
  });

  it("counts a model call against the thread's spend ceilings", async () => {
    const admit = vi.fn(() => ({
      status: "admitted" as const,
      reservedTokens: 4_096,
      reservations: [],
    }));
    const settle = vi.fn();
    const recordUsage = vi.fn();
    const shield = hostShieldWith(thread(), {
      spendCeiling: { admit, settle, abandon: vi.fn() },
      recordUsage,
      // A driver that cannot be acquired leaves the model unreached.
      resolveDriver: () =>
        ({
          acquire: () => {
            throw new Error("not reachable");
          },
        }) as unknown as ProviderDriver,
    });
    const decision = await shield.review({
      threadId,
      call: command("make lint"),
      boundRoot: "/Users/dev/app",
    });
    expect(decision).toMatchObject({ verdict: "ask", stage: "fail-closed" });
    expect(admit).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId,
        threadType: "thread.checkout",
        countsAsTurn: false,
        skipTurnAndRunTimeCeiling: true,
      }),
    );
    // A call that reported nothing is still recorded, as unreported spend,
    // before its reservation is released.
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith({
      threadId,
      model: { providerInstanceId, modelId: "fast-mini" },
      usage: undefined,
    });
    expect(settle).toHaveBeenCalledExactlyOnceWith({ reservationId: expect.any(String) });
    expect(recordUsage.mock.invocationCallOrder[0]).toBeLessThan(
      settle.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("shows decisions on the transcript once the Code runtime is wired", () => {
    const shield = hostShieldWith(thread());
    const decision = {
      reviewer: "octant-shield" as const,
      verdict: "allow" as const,
      stage: "fast-allow" as const,
      reason: "A read.",
      latencyMs: 0,
      decidedAt: "2026-10-31T00:00:00.000Z" as never,
    };
    expect(() =>
      shield.recordOnTranscript?.({ threadId, summary: "read", decision }),
    ).not.toThrow();
    const record = vi.fn();
    shield.showDecisionsWith(record);
    shield.recordOnTranscript?.({ threadId, summary: "read", decision });
    expect(record).toHaveBeenCalledWith({ threadId, summary: "read", decision });
  });

  it("reviews a key provider's thread once the person chose Octant Shield over its own reviewer", async () => {
    const own = { providerCapabilities: () => ({ harnessAutoReview: "supported" as const }) };
    const shield = hostShieldWith(thread(), { ...own, chosenReviewer: () => "octant-shield" });
    expect(
      await shield.review({ threadId, call: command("git status"), boundRoot: "/Users/dev/app" }),
    ).toMatchObject({ reviewer: "octant-shield", verdict: "allow" });
    const providerOwn = hostShieldWith(thread(), { ...own, chosenReviewer: () => "provider" });
    expect(
      await providerOwn.review({
        threadId,
        call: command("git status"),
        boundRoot: "/Users/dev/app",
      }),
    ).toBeUndefined();
  });

  it("judges with the person's chosen model instead of the thread's provider", () => {
    const chosen = {
      providerInstanceId: "00000000-0000-4000-8000-0000000000f1" as never,
      modelId: "local-model" as never,
    };
    const resolveDriver = vi.fn(() => ({}) as ProviderDriver);
    const shield = hostShieldWith(thread(), { chosenModel: () => chosen, resolveDriver });
    expect(shield.availableFor(providerInstanceId as never)).toBe(true);
    expect(resolveDriver).toHaveBeenCalledWith(chosen.providerInstanceId);
  });

  it("asks the person, and never another account, when the chosen account is off or at its limit", async () => {
    const chosen = {
      providerInstanceId: "00000000-0000-4000-8000-0000000000f1" as never,
      modelId: "local-model" as never,
    };
    const resolveDriver = vi.fn(() => undefined);
    const shield = hostShieldWith(thread(), {
      chosenModel: () => chosen,
      chosenModelUnavailable: () => "Work Claude is turned off.",
      resolveDriver,
    });
    expect(shield.availableFor(providerInstanceId as never)).toBe(true);
    const decision = await shield.review({
      threadId,
      call: command("make deploy"),
      boundRoot: "/Users/dev/app",
    });
    expect(decision).toMatchObject({
      verdict: "ask",
      rule: "model-account-unavailable",
      model: chosen,
    });
    expect(resolveDriver).not.toHaveBeenCalledWith(providerInstanceId);
  });

  it.each([
    ["the chosen model", { providerInstanceId, modelId: "judge" } as never],
    ["the account's own small model", undefined],
  ])(
    "sends the decision to the person when a Project in the coordinator's scope refuses %s",
    async (_name, chosen) => {
      const message = "The provider rule of Project 2 does not allow this model.";
      const modelRule = vi.fn(() => ({ rule: "assignment" as const, message }));
      const decision = await hostShieldWith(thread(), {
        chosenModel: () => chosen,
        modelRule,
      }).review({ threadId, call: command("make deploy"), boundRoot: "/Users/dev/app" });
      expect(decision).toMatchObject({
        verdict: "ask",
        rule: "model-account-unavailable",
        reason: expect.stringContaining(message),
      });
      expect(modelRule).toHaveBeenCalledWith(
        threadId,
        chosen ?? { providerInstanceId, modelId: "fast-mini" },
      );
    },
  );

  it("skips the thread's own account when backgroundModelUnavailable refuses background calls on it", async () => {
    const resolveDriver = vi.fn(() => undefined);
    const shield = hostShieldWith(thread(), {
      backgroundModelUnavailable: () =>
        "Google doesn't support background or automated model calls on a personal Google sign-in.",
      resolveDriver,
    });
    expect(shield.availableFor(providerInstanceId as never)).toBe(false);
    const decision = await shield.review({
      threadId,
      call: command("make deploy"),
      boundRoot: "/Users/dev/app",
    });
    expect(decision).toBeUndefined();
    expect(resolveDriver).not.toHaveBeenCalled();
  });

  describe("on a folder thread", () => {
    const work = (access: ThreadWithFolderGrant["access"] = "auto") =>
      ({
        id: threadId,
        lifecycle: "active",
        projectId: "00000000-0000-4000-8000-0000000000b6",
        providerInstanceId,
        modelId: "big-model",
        access,
      }) as unknown as ThreadWithFolderGrant;
    const review = (shield: ReturnType<typeof hostShieldWith>) =>
      shield.review({ threadId, call: command("git status"), boundRoot: "/Users/dev/app" });

    it("reviews every runtime that sends its approvals to Octant, and no other", async () => {
      const kinds = {
        claude: "claude",
        codex: "codex",
        opencode: "opencode",
        pi: "pi",
        acp: "gemini",
        direct: "anthropic-compatible",
        silent: "ollama",
      } as const;
      for (const [label, driverKind] of Object.entries(kinds)) {
        const routes = shieldRoutesApprovals(driverKind);
        const shield = hostShieldWith(thread(), {
          readThreadWithCheckout: () => undefined,
          readThreadWithFolderGrant: () => work(),
          routesApprovals: () => routes,
        });
        const decision = await review(shield);
        // A runtime that decides inside itself without asking cannot be reviewed.
        expect(decision === undefined, label).toBe(!routes);
        if (routes) expect(decision, label).toMatchObject({ verdict: "allow" });
      }
    });

    it("leaves a runtime's own reviewer in charge until the person chose Shield", async () => {
      const shieldFor = (chosen: "octant-shield" | undefined) =>
        hostShieldWith(thread(), {
          readThreadWithCheckout: () => undefined,
          readThreadWithFolderGrant: () => work(),
          providerCapabilities: () => ({ harnessAutoReview: "supported" }),
          chosenReviewer: () => chosen,
        });
      expect(await review(shieldFor(undefined))).toBeUndefined();
      expect(await review(shieldFor("octant-shield"))).toMatchObject({ verdict: "allow" });
    });
  });
});
