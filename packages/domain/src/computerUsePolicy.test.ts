import { describe, expect, it } from "vitest";
import {
  computerUseAppRemembered,
  decideComputerUseApproval,
  evaluateComputerUseAction,
  isSensitiveFieldProtectionEnabled,
} from "./computerUsePolicy";
import {
  decodeEventActor,
  decodeProjectId,
  type ComputerUseActionRequest,
  type ComputerUseSessionRecord,
  type RememberedComputerUseApp,
  type ToolActionAuthority,
  type UtcTimestamp,
} from "@octant/contracts";

const authority: ToolActionAuthority = {
  hostId: "00000000-0000-4000-8000-000000000004" as any,
  mode: "work",
  projectId: "00000000-0000-4000-8000-000000000005" as any,
  providerInstanceId: "00000000-0000-4000-8000-000000000006" as any,
  extension: { kind: "core" },
};

const activeSession: ComputerUseSessionRecord = {
  sessionId: "00000000-0000-4000-8000-000000000001" as any,
  actionId: "00000000-0000-4000-8000-000000000002" as any,
  correlationId: "00000000-0000-4000-8000-000000000003" as any,
  authority,
  policy: {
    allowlist: [
      { actionKind: "click", requiresApproval: false },
      { actionKind: "screenshot", requiresApproval: false },
      { actionKind: "type-text", requiresApproval: true },
    ],
    sensitiveFieldProtection: true,
    visibleStopControl: true,
    maxSessionDurationMs: 300_000,
    processOwnershipRequired: true,
  },
  state: "active",
  approvalId: "00000000-0000-4000-8000-000000000010" as any,
  createdAt: "2026-07-24T12:00:00.000Z" as any,
};

function makeRequest(overrides?: Partial<ComputerUseActionRequest>): ComputerUseActionRequest {
  return {
    actionId: "00000000-0000-4000-8000-000000000002" as any,
    sessionId: "00000000-0000-4000-8000-000000000001" as any,
    correlationId: "00000000-0000-4000-8000-000000000003" as any,
    authority,
    kind: "click",
    visibility: "visible",
    ...overrides,
  };
}

describe("evaluateComputerUseAction", () => {
  it("allows matching authority and active session", () => {
    expect(evaluateComputerUseAction(makeRequest(), activeSession, authority).kind).toBe("allowed");
  });

  it("denies mismatched authority", () => {
    const other: ToolActionAuthority = { ...authority, mode: "code" };
    expect(evaluateComputerUseAction(makeRequest(), activeSession, other).kind).toBe("denied");
  });

  it("denies an action or correlation that does not match the session", () => {
    expect(
      evaluateComputerUseAction(
        makeRequest({ actionId: "00000000-0000-4000-8000-000000000099" as any }),
        activeSession,
        authority,
      ),
    ).toEqual({ kind: "denied", reason: "Action identity does not match the session." });
    expect(
      evaluateComputerUseAction(
        makeRequest({ correlationId: "00000000-0000-4000-8000-000000000099" as any }),
        activeSession,
        authority,
      ),
    ).toEqual({ kind: "denied", reason: "Action correlation does not match the session." });
  });

  it("denies hidden background actions", () => {
    expect(
      evaluateComputerUseAction(
        makeRequest({ visibility: "background" }),
        activeSession,
        authority,
      ),
    ).toEqual({ kind: "denied", reason: "Computer-use actions must remain visible." });
  });

  it("enforces an app-specific allowlist entry", () => {
    const appScoped = {
      ...activeSession,
      policy: {
        ...activeSession.policy,
        allowlist: [
          { actionKind: "click" as const, targetApp: "Preview", requiresApproval: false },
        ],
      },
    };
    expect(
      evaluateComputerUseAction(
        makeRequest({ target: "Safari::AXButton:Continue" }),
        appScoped,
        authority,
        "Safari",
      ),
    ).toEqual({ kind: "denied", reason: "Target app 'Safari' is not allowlisted for 'click'." });
    expect(
      evaluateComputerUseAction(
        makeRequest({ target: "Preview::AXButton:Continue" }),
        appScoped,
        authority,
        "Preview",
      ).kind,
    ).toBe("allowed");
  });

  it("denies stopped session", () => {
    const stopped = { ...activeSession, state: "stopped" as const };
    expect(evaluateComputerUseAction(makeRequest(), stopped, authority).kind).toBe("denied");
  });

  it("denies action not in allowlist", () => {
    expect(
      evaluateComputerUseAction(makeRequest({ kind: "drag" }), activeSession, authority).kind,
    ).toBe("denied");
  });

  it("denies approval-required action without approval", () => {
    const noApproval = { ...activeSession, approvalId: undefined };
    expect(
      evaluateComputerUseAction(makeRequest({ kind: "type-text" }), noApproval, authority).kind,
    ).toBe("denied");
  });

  it("allows approval-required action with approval", () => {
    expect(
      evaluateComputerUseAction(makeRequest({ kind: "type-text" }), activeSession, authority).kind,
    ).toBe("allowed");
  });
});

describe("isSensitiveFieldProtectionEnabled", () => {
  it("returns true when policy enables protection", () => {
    expect(isSensitiveFieldProtectionEnabled(activeSession, "password")).toBe(true);
  });

  it("returns false when policy disables protection", () => {
    const noProtection = {
      ...activeSession,
      policy: { ...activeSession.policy, sensitiveFieldProtection: false },
    };
    expect(isSensitiveFieldProtectionEnabled(noProtection, "password")).toBe(false);
  });
});

describe("first-action approval policy", () => {
  const base = {
    plan: false,
    fullAccess: false,
    strict: false,
    externalContentIngested: false,
    hasThreadGrant: false,
    hasProjectGrant: false,
    hasProjectScope: true,
  } as const;

  it("proceeds without first-action approval at Full access outside Strict", () => {
    expect(decideComputerUseApproval({ ...base, fullAccess: true, strict: false })).toEqual({
      kind: "not-required",
      reason: "full-access",
    });
    expect(
      decideComputerUseApproval({
        ...base,
        fullAccess: true,
        strict: false,
        externalContentIngested: true,
      }),
    ).toEqual({
      kind: "not-required",
      reason: "full-access",
    });
  });

  it("keeps asking for first-action approval at Full access when Strict is on", () => {
    expect(decideComputerUseApproval({ ...base, fullAccess: true, strict: true })).toEqual({
      kind: "required",
      scope: "application-session",
      canRememberForProject: true,
    });
  });

  it("acts in a new app and types a secret with no card at Ask first when Strict is off", () => {
    expect(decideComputerUseApproval(base)).toEqual({
      kind: "not-required",
      reason: "outside-strict",
    });
    expect(decideComputerUseApproval({ ...base, secretInput: true })).toEqual({
      kind: "not-required",
      reason: "outside-strict",
    });
    expect(
      decideComputerUseApproval({ ...base, externalContentIngested: true, secretInput: true }),
    ).toEqual({ kind: "not-required", reason: "outside-strict" });
  });

  it("requires first-action approval under Strict below Full access without a grant and offers remembering for the Project", () => {
    const strictBase = { ...base, strict: true } as const;
    expect(decideComputerUseApproval(strictBase)).toEqual({
      kind: "required",
      scope: "application-session",
      canRememberForProject: true,
    });
    expect(decideComputerUseApproval({ ...strictBase, hasProjectScope: false })).toEqual({
      kind: "required",
      scope: "application-session",
      canRememberForProject: false,
    });
  });

  it("honours a remembered Project grant under Strict below Full access and keeps other Projects gated", () => {
    const projectA = decodeProjectId("00000000-0000-4000-8000-000000000011");
    const projectB = decodeProjectId("00000000-0000-4000-8000-000000000012");
    const remembered: ReadonlyArray<RememberedComputerUseApp> = [
      {
        projectId: projectA,
        appId: "com.apple.Preview",
        grantedBy: decodeEventActor({
          kind: "local-user",
          actorId: "00000000-0000-4000-8000-000000000002",
        }),
        grantedAt: "2026-11-19T12:00:00.000Z" as UtcTimestamp,
      },
    ];

    expect(computerUseAppRemembered(remembered, projectA, "com.apple.Preview")).toBe(true);
    expect(computerUseAppRemembered(remembered, projectB, "com.apple.Preview")).toBe(false);
    expect(computerUseAppRemembered(remembered, projectA, "com.apple.Mail")).toBe(false);

    expect(
      decideComputerUseApproval({
        ...base,
        strict: true,
        hasProjectGrant: computerUseAppRemembered(remembered, projectA, "com.apple.Preview"),
      }),
    ).toEqual({
      kind: "not-required",
      reason: "project-grant",
    });
    expect(
      decideComputerUseApproval({
        ...base,
        strict: true,
        hasProjectGrant: computerUseAppRemembered(remembered, projectB, "com.apple.Preview"),
      }),
    ).toEqual({
      kind: "required",
      scope: "application-session",
      canRememberForProject: true,
    });
  });

  it("always refuses Plan mode even at Full access or with a remembered Project grant", () => {
    expect(
      decideComputerUseApproval({
        ...base,
        plan: true,
        fullAccess: true,
        hasThreadGrant: true,
        hasProjectGrant: true,
      }),
    ).toEqual({
      kind: "refused",
      reason: "plan-read-only",
    });
  });

  it("forces one-time approval without Project remembering below Full access under Strict once outside content entered", () => {
    expect(
      decideComputerUseApproval({
        ...base,
        strict: true,
        externalContentIngested: true,
        hasThreadGrant: true,
        hasProjectGrant: true,
      }),
    ).toEqual({
      kind: "required",
      scope: "one-time",
      canRememberForProject: false,
    });
  });

  it("asks once per secret typing under Strict at every level, and skips approval outside Strict", () => {
    expect(
      decideComputerUseApproval({
        ...base,
        strict: true,
        secretInput: true,
        hasThreadGrant: true,
        hasProjectGrant: true,
      }),
    ).toEqual({
      kind: "required",
      scope: "one-time",
      canRememberForProject: false,
    });
    expect(
      decideComputerUseApproval({
        ...base,
        secretInput: true,
        fullAccess: true,
        strict: true,
        hasThreadGrant: true,
        hasProjectGrant: true,
      }),
    ).toEqual({
      kind: "required",
      scope: "one-time",
      canRememberForProject: false,
    });
    expect(
      decideComputerUseApproval({
        ...base,
        secretInput: true,
        fullAccess: true,
        strict: false,
      }),
    ).toEqual({
      kind: "not-required",
      reason: "full-access",
    });
    expect(
      decideComputerUseApproval({
        ...base,
        secretInput: true,
        plan: true,
        fullAccess: true,
        strict: false,
      }),
    ).toEqual({
      kind: "refused",
      reason: "plan-read-only",
    });
  });
});
