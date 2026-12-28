import { describe, expect, it } from "vitest";
import type {
  AgentRunAuthority,
  AutomationThreadDefinition,
  AutomationWeeklyResolution,
  AutomationTrigger,
} from "@octant/contracts";
import { decodeAutomationTrigger } from "@octant/contracts/automation";
import {
  AutomationPolicyRejected,
  automationThreadIsDone,
  automationFileSourceReviewedBy,
  automationScheduledAtMatchesTrigger,
  automationWeeklyResolutionMatchesTrigger,
  buildAutomationWeeklyResolution,
  buildManualAutomationOccurrenceKey,
  buildScheduledAutomationOccurrenceKey,
  canExhaustOnceAutomation,
  decideAutomationFollowUp,
  decideRoutineChangeRequest,
  decideEventTriggerFromAgent,
  decideRoutineFromAgent,
  decideRoutineRunResultReport,
  intersectAutomationAuthority,
  isAutomationMutationAllowed,
  isAutomationRunLifecycleActive,
  isRoutineVisibleToTurn,
  reconcileMissedAutomationOccurrences,
  resolveNextAutomationOccurrence,
  resolveWeeklyLocalOccurrence,
  validateAutomationDefinition,
  routineRunLevelName,
  routineRunLevels,
  routineRunsAboveCaller,
} from "./automationPolicy";

it("lets the next scheduled turn wake a quiet thread, preserving manual settlement and Done", () => {
  const quiet = { completedAt: "2026-01-01T01:00:00Z", settledBy: "quiet-automation" };
  expect(automationThreadIsDone(quiet)).toBe(false);
  expect(automationThreadIsDone({ ...quiet, completionConfirmed: true })).toBe(true);
  expect(automationThreadIsDone({ ...quiet, markedDoneAt: quiet.completedAt })).toBe(true);
  expect(automationThreadIsDone({ ...quiet, settledBy: "person" })).toBe(true);
  expect(automationThreadIsDone({ completedAt: quiet.completedAt })).toBe(true);
});

const utc = (value: string) => value as never;
const ids = {
  automation: "00000000-0000-4000-8000-000000000796",
  request: "00000000-0000-4000-8000-000000000804",
  actor: "00000000-0000-4000-8000-000000000805",
} as const;

const approval: AgentRunAuthority = {
  filesystem: true,
  shell: true,
  git: true,
  network: false,
  tools: true,
  subagents: false,
  executionPolicy: "approval-gated",
  permissionPersistence: "current-session",
};

const once = decodeAutomationTrigger({
  kind: "once",
  scheduledAt: utc("2026-08-10T12:00:00.000Z"),
}) as Extract<AutomationTrigger, { readonly kind: "once" }>;

const interval = decodeAutomationTrigger({
  kind: "interval",
  anchorAt: utc("2026-08-10T00:00:00.000Z"),
  intervalMinutes: 60,
}) as Extract<AutomationTrigger, { readonly kind: "interval" }>;

const weekly = decodeAutomationTrigger({
  kind: "weekly-local",
  weekdays: [7],
  localTime: "02:30",
  timeZone: "America/New_York",
}) as Extract<AutomationTrigger, { readonly kind: "weekly-local" }>;

const persistedWeeklyResolution: AutomationWeeklyResolution = {
  resolutionVersion: 1,
  timeZone: "America/New_York",
  timeZoneDatabase: "tzdb-before-update",
  resolvedAt: utc("2026-08-09T07:30:00.000Z"),
  resolvedLocalDate: "2026-08-09" as never,
  resolvedLocalTime: "02:30" as never,
  utcOffsetMinutes: -300,
  resolution: "exact",
};

const fullExecutionProfileDefinition = {
  id: ids.automation,
  displayName: "Automation",
  taskPrompt: "Run the approved task.",
  lifecycle: "enabled" as const,
  hostId: "local",
  mode: "code" as const,
  projectId: ids.automation,
  projectVersion: 1,
  binding: {
    kind: "code" as const,
    hostId: "local",
    projectId: ids.automation,
    projectVersion: 1,
    bindingRevisionId: ids.request,
    repositoryId: `repo_${"a".repeat(64)}`,
    checkoutId: ids.request,
    worktreeReceiptId: ids.request,
  },
  executionProfile: {
    profileId: ids.actor,
    profileVersion: 1,
    hostId: "local",
    mode: "code" as const,
    projectId: ids.automation,
    providerInstanceId: ids.actor,
    modelId: "approved-model",
    executionPolicy: "full-access" as const,
    permissionPersistence: "current-session" as const,
  },
  authorityProfile: {
    profileId: ids.automation,
    profileVersion: 1,
    requested: approval,
    effective: approval,
    effectiveAuthorityDigest: "authority-digest",
  },
  deliveryTarget: {
    revisionId: ids.automation,
    revision: 1,
    mode: "code" as const,
    summary: "Complete the approved task.",
    confirmed: true as const,
    confirmedBy: ids.actor,
    confirmedAt: utc("2026-08-10T12:00:00.000Z"),
  },
  trigger: once,
  missedRunPolicy: "skip" as const,
  targetPolicy: "new-thread" as const,
  definitionRevision: 1,
  nextDueAt: once.scheduledAt,
  createdBy: { kind: "local-window" as const, windowId: "window-1", capabilityGeneration: 0 },
  updatedBy: { kind: "local-window" as const, windowId: "window-1", capabilityGeneration: 0 },
  version: 1,
  createdAt: utc("2026-08-10T12:00:00.000Z"),
  updatedAt: utc("2026-08-10T12:00:00.000Z"),
} as unknown as AutomationThreadDefinition;

describe("automation trigger policy", () => {
  it("resolves once and bounded UTC intervals deterministically", () => {
    expect(
      resolveNextAutomationOccurrence({ trigger: once, after: utc("2026-08-10T11:59:59.999Z") }),
    ).toBe("2026-08-10T12:00:00.000Z");
    expect(
      resolveNextAutomationOccurrence({ trigger: once, after: utc("2026-08-10T12:00:00.000Z") }),
    ).toBe(undefined);
    expect(
      resolveNextAutomationOccurrence({
        trigger: interval,
        after: utc("2026-08-10T02:30:00.000Z"),
      }),
    ).toBe("2026-08-10T03:00:00.000Z");
  });

  it("uses the earlier UTC instant for a DST fold and shifts a gap forward", () => {
    expect(
      resolveWeeklyLocalOccurrence(
        decodeAutomationTrigger({ ...weekly, localTime: "01:30" }) as Extract<
          AutomationTrigger,
          { readonly kind: "weekly-local" }
        >,
        utc("2024-11-01T00:00:00.000Z"),
      ),
    ).toBe("2024-11-03T05:30:00.000Z");
    expect(resolveWeeklyLocalOccurrence(weekly, utc("2024-03-08T00:00:00.000Z"))).toBe(
      "2024-03-10T07:00:00.000Z",
    );

    const auckland = decodeAutomationTrigger({
      kind: "weekly-local",
      weekdays: [7],
      localTime: "02:30",
      timeZone: "Pacific/Auckland",
    }) as Extract<AutomationTrigger, { readonly kind: "weekly-local" }>;
    expect(resolveWeeklyLocalOccurrence(auckland, utc("2024-09-28T00:00:00.000Z"))).toBe(
      "2024-09-28T14:00:00.000Z",
    );
  });

  it("reconciles missed occurrences without a catch-up burst and caps unsafe input", () => {
    const skipped = reconcileMissedAutomationOccurrences({
      trigger: interval,
      nextDueAt: utc("2026-08-10T00:00:00.000Z"),
      now: utc("2026-08-10T03:15:00.000Z"),
      policy: "skip",
      cap: 8,
    });
    expect(skipped).toMatchObject({
      kind: "reconciled",
      skipped: [
        "2026-08-10T00:00:00.000Z",
        "2026-08-10T01:00:00.000Z",
        "2026-08-10T02:00:00.000Z",
        "2026-08-10T03:00:00.000Z",
      ],
      claimed: undefined,
      nextDueAt: "2026-08-10T04:00:00.000Z",
    });

    const runOnce = reconcileMissedAutomationOccurrences({
      trigger: interval,
      nextDueAt: utc("2026-08-10T00:00:00.000Z"),
      now: utc("2026-08-10T03:15:00.000Z"),
      policy: "run-once",
      cap: 8,
    });
    expect(runOnce).toMatchObject({
      kind: "reconciled",
      skipped: ["2026-08-10T00:00:00.000Z", "2026-08-10T01:00:00.000Z", "2026-08-10T02:00:00.000Z"],
      claimed: "2026-08-10T03:00:00.000Z",
      nextDueAt: "2026-08-10T04:00:00.000Z",
    });

    expect(
      reconcileMissedAutomationOccurrences({
        trigger: interval,
        nextDueAt: utc("2026-08-10T00:00:00.000Z"),
        now: utc("2026-08-11T00:00:00.000Z"),
        policy: "run-once",
        cap: 3,
      }),
    ).toMatchObject({ kind: "cap-exceeded", reason: "missed-run-cap-exceeded" });
  });
});

describe("automation identity and authority policy", () => {
  it("builds deterministic scheduled and manual occurrence keys", () => {
    const scheduled = buildScheduledAutomationOccurrenceKey({
      automationId: ids.automation as never,
      definitionRevision: 2,
      triggerKind: "interval",
      scheduledAt: utc("2026-08-10T12:00:00.000Z"),
    });
    expect(scheduled).toBe(
      buildScheduledAutomationOccurrenceKey({
        automationId: ids.automation as never,
        definitionRevision: 2,
        triggerKind: "interval",
        scheduledAt: utc("2026-08-10T12:00:00.000Z"),
      }),
    );
    expect(scheduled).not.toBe(
      buildScheduledAutomationOccurrenceKey({
        automationId: ids.automation as never,
        definitionRevision: 3,
        triggerKind: "interval",
        scheduledAt: utc("2026-08-10T12:00:00.000Z"),
      }),
    );
    expect(
      buildManualAutomationOccurrenceKey({
        automationId: ids.automation as never,
        definitionRevision: 2,
        runNowRequestId: ids.request as never,
      }),
    ).toBe(
      buildManualAutomationOccurrenceKey({
        automationId: ids.automation as never,
        definitionRevision: 2,
        runNowRequestId: ids.request as never,
      }),
    );
  });

  it("intersects every authority ceiling and keeps a Full access profile's level", () => {
    expect(
      intersectAutomationAuthority({
        requested: approval,
        hostCapability: approval,
        modeProjectCeiling: approval,
        savedProfile: approval,
        providerCapability: { ...approval, network: true },
        mode: "code",
      }),
    ).toEqual(approval);
    const full = { ...approval, executionPolicy: "full-access" as const };
    expect(
      intersectAutomationAuthority({
        requested: full,
        hostCapability: full,
        modeProjectCeiling: full,
        savedProfile: full,
        providerCapability: full,
        mode: "code",
      }).executionPolicy,
    ).toBe("full-access");
  });

  it("lets a Work routine capture the shell and Git its ceilings grant, as a Code routine does", () => {
    const withShell = { ...approval, shell: true, git: true };
    expect(
      intersectAutomationAuthority({
        requested: withShell,
        hostCapability: withShell,
        modeProjectCeiling: withShell,
        savedProfile: withShell,
        providerCapability: withShell,
        mode: "work",
      }),
    ).toMatchObject({ shell: true, git: true });
    // A ceiling that withholds them still withholds them.
    expect(
      intersectAutomationAuthority({
        requested: withShell,
        hostCapability: withShell,
        modeProjectCeiling: withShell,
        savedProfile: { ...withShell, shell: false, git: false },
        providerCapability: withShell,
        mode: "work",
      }),
    ).toMatchObject({ shell: false, git: false });
  });

  it("rejects automation-origin mutation and accepts interactive origin", () => {
    expect(isAutomationMutationAllowed({ kind: "interactive" })).toBe(true);
    expect(
      isAutomationMutationAllowed({
        kind: "automation-run",
        automationId: ids.automation as never,
        runId: ids.request as never,
        occurrenceKey: "scheduled:key" as never,
      }),
    ).toBe(false);
  });

  it("classifies active versus terminal run lifecycles", () => {
    for (const lifecycle of [
      "queued",
      "dispatching",
      "recovering-dispatch",
      "running",
      "waiting",
    ] as const) {
      expect(isAutomationRunLifecycleActive(lifecycle)).toBe(true);
    }
    for (const lifecycle of [
      "completed",
      "failed",
      "cancelled",
      "interrupted",
      "skipped",
    ] as const) {
      expect(isAutomationRunLifecycleActive(lifecycle)).toBe(false);
    }
  });
});

describe("automation fail-closed revision policy", () => {
  it("saves and runs a routine with a Full access profile", () => {
    expect(
      validateAutomationDefinition(fullExecutionProfileDefinition).executionProfile.executionPolicy,
    ).toBe("full-access");
  });

  it("keeps authority within the selected execution profile ceiling", () => {
    const planWithApprovalAuthority = {
      ...fullExecutionProfileDefinition,
      executionProfile: {
        ...fullExecutionProfileDefinition.executionProfile,
        executionPolicy: "plan" as const,
        permissionPersistence: "current-session" as const,
      },
    } as AutomationThreadDefinition;
    expect(() => validateAutomationDefinition(planWithApprovalAuthority)).toThrowError(
      AutomationPolicyRejected,
    );

    const planWithProjectDefaultAuthority = {
      ...planWithApprovalAuthority,
      authorityProfile: {
        ...planWithApprovalAuthority.authorityProfile,
        requested: {
          ...approval,
          executionPolicy: "plan" as const,
          permissionPersistence: "project-default" as const,
        },
        effective: {
          ...approval,
          executionPolicy: "plan" as const,
          permissionPersistence: "project-default" as const,
        },
      },
    } as AutomationThreadDefinition;
    expect(() => validateAutomationDefinition(planWithProjectDefaultAuthority)).toThrowError(
      AutomationPolicyRejected,
    );
  });

  it("exhausts a once definition only when the current revision consumed its instant", () => {
    expect(
      canExhaustOnceAutomation({
        trigger: once,
        currentDefinitionRevision: 2,
        occurrenceDefinitionRevision: 2,
        currentOnceAt: once.scheduledAt,
        occurrenceScheduledAt: once.scheduledAt,
        terminal: true,
      }),
    ).toBe(true);
    expect(
      canExhaustOnceAutomation({
        trigger: once,
        currentDefinitionRevision: 3,
        occurrenceDefinitionRevision: 2,
        currentOnceAt: once.scheduledAt,
        occurrenceScheduledAt: once.scheduledAt,
        terminal: true,
      }),
    ).toBe(false);
  });

  it("fails closed for malformed definition data rather than trusting display facts", () => {
    expect(() =>
      validateAutomationDefinition({
        mode: "chat",
        displayName: "display-only fact",
      } as unknown as AutomationThreadDefinition),
    ).toThrowError(AutomationPolicyRejected);
  });

  it("keeps enabled once definitions bound to their configured due instant", () => {
    const validDefinition = {
      ...fullExecutionProfileDefinition,
      executionProfile: {
        ...fullExecutionProfileDefinition.executionProfile,
        executionPolicy: "approval-gated" as const,
      },
      nextDueAt: once.scheduledAt,
    } as AutomationThreadDefinition;
    expect(validateAutomationDefinition(validDefinition)).toMatchObject({
      nextDueAt: once.scheduledAt,
    });
    expect(() =>
      validateAutomationDefinition({ ...validDefinition, blockedReason: "host-mismatch" }),
    ).toThrowError(AutomationPolicyRejected);
    expect(() =>
      validateAutomationDefinition({ ...validDefinition, nextDueAt: null }),
    ).toThrowError(AutomationPolicyRejected);
    expect(() =>
      validateAutomationDefinition({
        ...validDefinition,
        nextDueAt: "2026-08-10T13:00:00.000Z" as never,
      }),
    ).toThrowError(AutomationPolicyRejected);

    for (const recurringTrigger of [interval, weekly]) {
      const recurringDueAt =
        recurringTrigger.kind === "interval"
          ? utc("2026-08-10T12:00:00.000Z")
          : utc("2026-08-09T06:30:00.000Z");
      const invalidRecurringDueAt =
        recurringTrigger.kind === "interval"
          ? utc("2026-08-10T12:01:00.000Z")
          : utc("2026-08-09T06:31:00.000Z");
      expect(() =>
        validateAutomationDefinition({
          ...validDefinition,
          trigger: recurringTrigger,
          nextDueAt: null,
        }),
      ).toThrowError(AutomationPolicyRejected);
      expect(() =>
        validateAutomationDefinition({
          ...validDefinition,
          trigger: recurringTrigger,
          nextDueAt: invalidRecurringDueAt,
        }),
      ).toThrowError(AutomationPolicyRejected);
      expect(
        validateAutomationDefinition({
          ...validDefinition,
          trigger: recurringTrigger,
          nextDueAt: recurringDueAt,
        }),
      ).toMatchObject({ trigger: recurringTrigger, nextDueAt: recurringDueAt });
    }

    const persistedWeeklyDefinition = {
      ...validDefinition,
      trigger: weekly,
      nextDueAt: persistedWeeklyResolution.resolvedAt,
      nextDueResolution: persistedWeeklyResolution,
    } as AutomationThreadDefinition;
    expect(validateAutomationDefinition(persistedWeeklyDefinition)).toMatchObject({
      nextDueAt: persistedWeeklyResolution.resolvedAt,
      nextDueResolution: persistedWeeklyResolution,
    });
    expect(() =>
      validateAutomationDefinition({
        ...persistedWeeklyDefinition,
        nextDueResolution: {
          ...persistedWeeklyResolution,
          resolvedAt: utc("2026-08-09T06:30:00.000Z"),
        },
      } as AutomationThreadDefinition),
    ).toThrowError(AutomationPolicyRejected);
  });
});

describe("automation weekly resolution evidence", () => {
  it("builds exact evidence for an unambiguous local occurrence", () => {
    const evidence = buildAutomationWeeklyResolution({
      trigger: weekly,
      scheduledAt: utc("2026-08-09T06:30:00.000Z"),
    });
    expect(evidence).toMatchObject({
      resolutionVersion: 1,
      timeZone: "America/New_York",
      resolvedAt: "2026-08-09T06:30:00.000Z",
      resolvedLocalDate: "2026-08-09",
      resolvedLocalTime: "02:30",
      utcOffsetMinutes: -240,
      resolution: "exact",
    });
  });

  it("builds gap-forward evidence for the first valid instant after a DST gap", () => {
    const gapScheduledAt = resolveWeeklyLocalOccurrence(weekly, utc("2026-03-07T00:00:00.000Z"));
    expect(gapScheduledAt).toBe("2026-03-08T07:00:00.000Z");
    const evidence = buildAutomationWeeklyResolution({
      trigger: weekly,
      scheduledAt: gapScheduledAt!,
    });
    expect(evidence).toMatchObject({
      resolvedLocalDate: "2026-03-08",
      resolvedLocalTime: "03:00",
      utcOffsetMinutes: -240,
      resolution: "gap-forward",
    });
  });

  it("builds fold-earlier evidence when the local minute occurs twice", () => {
    const foldTrigger = decodeAutomationTrigger({ ...weekly, localTime: "01:30" }) as Extract<
      AutomationTrigger,
      { readonly kind: "weekly-local" }
    >;
    const foldScheduledAt = resolveWeeklyLocalOccurrence(
      foldTrigger,
      utc("2026-10-31T00:00:00.000Z"),
    );
    expect(foldScheduledAt).toBe("2026-11-01T05:30:00.000Z");
    const evidence = buildAutomationWeeklyResolution({
      trigger: foldTrigger,
      scheduledAt: foldScheduledAt!,
    });
    expect(evidence).toMatchObject({
      resolvedLocalDate: "2026-11-01",
      resolvedLocalTime: "01:30",
      utcOffsetMinutes: -240,
      resolution: "fold-earlier",
    });
  });

  it("accepts stored evidence only when the offset reconstructs the local wall time", () => {
    const scheduledAt = utc("2026-08-09T06:30:00.000Z");
    const evidence = buildAutomationWeeklyResolution({ trigger: weekly, scheduledAt });
    expect(automationWeeklyResolutionMatchesTrigger(weekly, scheduledAt, evidence)).toBe(true);
    expect(
      automationWeeklyResolutionMatchesTrigger(weekly, scheduledAt, {
        ...evidence,
        utcOffsetMinutes: 0,
      }),
    ).toBe(false);
    expect(automationWeeklyResolutionMatchesTrigger(weekly, scheduledAt, undefined)).toBe(false);
  });

  it("accepts interval dues that land on the trigger lattice", () => {
    expect(automationScheduledAtMatchesTrigger(interval, utc("2026-08-10T01:00:00.000Z"))).toBe(
      true,
    );
    expect(automationScheduledAtMatchesTrigger(interval, utc("2026-08-10T01:01:00.000Z"))).toBe(
      false,
    );
  });

  it("rejects instants that are not the canonical resolution of the trigger", () => {
    // Wrong minute for the trigger's local wall time.
    expect(() =>
      buildAutomationWeeklyResolution({
        trigger: weekly,
        scheduledAt: utc("2026-08-09T06:31:00.000Z"),
      }),
    ).toThrowError(AutomationPolicyRejected);
    // Correct local minute but wrong weekday (2026-08-10 is a Monday).
    expect(() =>
      buildAutomationWeeklyResolution({
        trigger: weekly,
        scheduledAt: utc("2026-08-10T06:30:00.000Z"),
      }),
    ).toThrowError(AutomationPolicyRejected);
    // The later fold instant is never the canonical earlier choice.
    const foldTrigger = decodeAutomationTrigger({ ...weekly, localTime: "01:30" }) as Extract<
      AutomationTrigger,
      { readonly kind: "weekly-local" }
    >;
    expect(() =>
      buildAutomationWeeklyResolution({
        trigger: foldTrigger,
        scheduledAt: utc("2026-11-01T06:30:00.000Z"),
      }),
    ).toThrowError(AutomationPolicyRejected);
  });

  it("produces evidence the persisted definition policy accepts", () => {
    const baseDefinition = {
      ...fullExecutionProfileDefinition,
      executionProfile: {
        ...fullExecutionProfileDefinition.executionProfile,
        executionPolicy: "approval-gated" as const,
      },
      trigger: weekly,
    } as AutomationThreadDefinition;
    for (const scheduledAt of [
      utc("2026-08-09T06:30:00.000Z"),
      resolveWeeklyLocalOccurrence(weekly, utc("2026-03-07T00:00:00.000Z"))!,
    ]) {
      const evidence = buildAutomationWeeklyResolution({ trigger: weekly, scheduledAt });
      expect(
        validateAutomationDefinition({
          ...baseDefinition,
          nextDueAt: scheduledAt,
          nextDueResolution: evidence,
        } as AutomationThreadDefinition),
      ).toMatchObject({ nextDueAt: scheduledAt });
    }
  });
});

describe("follow-up fire-time decision", () => {
  const thread = {
    kind: "present" as const,
    projectId: "project-a",
    archived: false,
    done: false,
    busy: false,
    providerInstanceId: "provider-a",
    modelId: "model-a",
  };
  const decide = (
    overrides: Partial<typeof thread> & {
      readonly executionPolicy?: string;
      readonly checkoutUnavailable?: boolean;
    } = {},
    now = "2026-11-01T09:05:00.000Z",
  ) =>
    decideAutomationFollowUp({
      projectId: "project-a",
      providerInstanceId: "provider-a",
      modelId: "model-a",
      scheduledAt: utc("2026-11-01T09:00:00.000Z"),
      now: utc(now),
      thread: { ...thread, ...overrides },
    });

  it("lets a follow-up run in its unchanged, idle thread", () => {
    expect(decide()).toEqual({ kind: "ready" });
  });

  it("refuses a thread that is archived, gone, or moved to another Project", () => {
    expect(decide({ archived: true })).toMatchObject({ reason: "thread-unavailable" });
    expect(decide({ projectId: "project-b" })).toMatchObject({ reason: "thread-unavailable" });
    expect(
      decideAutomationFollowUp({
        projectId: "project-a",
        providerInstanceId: "provider-a",
        modelId: "model-a",
        scheduledAt: utc("2026-11-01T09:00:00.000Z"),
        now: utc("2026-11-01T09:00:00.000Z"),
        thread: { kind: "missing" },
      }),
    ).toMatchObject({ reason: "thread-unavailable" });
  });

  it("refuses a settled thread", () => {
    expect(decide({ done: true })).toMatchObject({ reason: "thread-done" });
  });

  it("waits for a thread that is running a turn instead of skipping the follow-up", () => {
    expect(decide({ busy: true })).toEqual({ kind: "waiting" });
  });

  it("refuses a busy thread that has also moved on, rather than waiting on it", () => {
    expect(decide({ busy: true, archived: true })).toMatchObject({ reason: "thread-unavailable" });
    expect(decide({ busy: true, done: true })).toMatchObject({ reason: "thread-done" });
    expect(decide({ busy: true }, "2026-11-02T09:01:00.000Z")).toMatchObject({
      reason: "follow-up-missed",
    });
  });

  it("runs a missed follow-up within a day and records it missed after that", () => {
    expect(decide({}, "2026-11-02T08:59:00.000Z")).toEqual({ kind: "ready" });
    expect(decide({}, "2026-11-02T09:01:00.000Z")).toMatchObject({
      reason: "follow-up-missed",
    });
  });

  const decideInThread = (
    overrides: Partial<typeof thread> & {
      readonly executionPolicy?: string;
      readonly checkoutUnavailable?: boolean;
    } = {},
    now = "2026-11-01T09:05:00.000Z",
  ) =>
    decideAutomationFollowUp({
      projectId: "project-a",
      providerInstanceId: "provider-a",
      modelId: "model-a",
      scheduledAt: utc("2026-11-01T09:00:00.000Z"),
      now: utc(now),
      thread: { ...thread, ...overrides },
      inThread: true,
    });

  it("runs an in-thread routine on the thread's current provider and model after the person changed them", () => {
    expect(decideInThread({ providerInstanceId: "provider-b", modelId: "model-b" })).toEqual({
      kind: "ready",
    });
  });

  it("runs a person's in-thread routine at its thread's current level, Full access included", () => {
    expect(decideInThread({ executionPolicy: "full-access" })).toEqual({ kind: "ready" });
  });

  it("pauses an in-thread routine with the reason, sending nothing, when its thread is archived or done", () => {
    expect(decideInThread({ archived: true })).toMatchObject({
      reason: "thread-unavailable",
      message: "The thread is gone, archived, or in another Project, so the run did not start.",
    });
    expect(decideInThread({ done: true })).toMatchObject({
      reason: "thread-done",
      message: "The thread was settled, so the run did not start.",
    });
  });

  it("pauses an in-thread routine, sending nothing, when its thread's folder is gone from this computer", () => {
    expect(decideInThread({ checkoutUnavailable: true })).toMatchObject({
      reason: "thread-unavailable",
      message:
        "The thread cannot reach its folder now: it was removed or cleaned up, or its Project now uses another folder, so the run did not start.",
    });
    expect(decide({ checkoutUnavailable: true })).toMatchObject({
      reason: "thread-unavailable",
      message:
        "The thread cannot reach its folder now: it was removed or cleaned up, or its Project now uses another folder, so the follow-up did not run.",
    });
  });

  it("fails only the run when a held run outlasts the lateness limit", () => {
    expect(decideInThread({ busy: true }, "2026-11-01T20:00:00.000Z")).toEqual({
      kind: "waiting",
    });
    expect(decideInThread({ busy: true }, "2026-11-02T09:01:00.000Z")).toMatchObject({
      reason: "follow-up-missed",
      message: "The run waited more than a day for its thread, so it was recorded as missed.",
    });
  });

  it("still refuses a follow-up on another model", () => {
    expect(decide({ modelId: "model-b" })).toMatchObject({ reason: "execution-profile-mismatch" });
  });

  it("sends a follow-up into a Full access checkout thread at the thread's level", () => {
    expect(decide({ executionPolicy: "full-access" })).toEqual({ kind: "ready" });
  });

  it("runs a missed follow-up as late as the person's setting allows", () => {
    const late = (now: string) =>
      decideAutomationFollowUp({
        projectId: "project-a",
        providerInstanceId: "provider-a",
        modelId: "model-a",
        scheduledAt: utc("2026-11-01T09:00:00.000Z"),
        now: utc(now),
        thread,
        latenessLimitHours: 72,
      });
    expect(late("2026-11-04T08:59:00.000Z")).toEqual({ kind: "ready" });
    expect(late("2026-11-04T09:01:00.000Z")).toMatchObject({
      reason: "follow-up-missed",
      message:
        "The follow-up was more than 72 hours late, so it was recorded as missed and did not run.",
    });
  });
});

describe("what a thread's agent may do with routines", () => {
  const thread = "00000000-0000-4000-8000-000000000901";
  const otherThread = "00000000-0000-4000-8000-000000000902";
  const project = "00000000-0000-4000-8000-000000000903";
  const turn = {
    threadId: thread,
    mode: "work" as const,
    projectId: project,
    hostStarted: false,
    plan: false,
  };
  const routine = {
    id: ids.automation,
    mode: "work",
    projectId: project,
    lifecycle: "enabled" as const,
    originThreadId: thread,
  };

  it("lets a thread ask the person to pause or archive the routine it proposed", () => {
    expect(decideRoutineChangeRequest({ turn, routine, change: "pause" })).toEqual({
      kind: "allowed",
    });
    expect(decideRoutineChangeRequest({ turn, routine, change: "archive" })).toEqual({
      kind: "allowed",
    });
  });

  it("lets a person's turn in a routine's run thread ask about that routine", () => {
    expect(
      decideRoutineChangeRequest({
        turn,
        routine: { ...routine, originThreadId: otherThread },
        threadStartedByRoutineId: ids.automation,
        change: "archive",
      }),
    ).toEqual({ kind: "allowed" });
  });

  it("refuses to ask about a same-Project routine that is not this thread's own", () => {
    expect(
      decideRoutineChangeRequest({
        turn,
        routine: { ...routine, originThreadId: otherThread },
        change: "pause",
      }),
    ).toMatchObject({ kind: "refused", reason: "not-this-threads-routine" });
  });

  it("treats a routine in another Project or mode as absent", () => {
    for (const elsewhere of [
      { ...routine, projectId: "00000000-0000-4000-8000-000000000904" },
      { ...routine, mode: "code" },
    ]) {
      expect(isRoutineVisibleToTurn(elsewhere, turn)).toBe(false);
      expect(
        decideRoutineChangeRequest({ turn, routine: elsewhere, change: "pause" }),
      ).toMatchObject({ kind: "refused", reason: "routine-unavailable" });
    }
  });

  it("refuses every change request from a turn the host runs, even for the routine's own run", () => {
    expect(
      decideRoutineChangeRequest({
        turn: { ...turn, hostStarted: true },
        routine,
        threadStartedByRoutineId: ids.automation,
        change: "pause",
      }),
    ).toMatchObject({ kind: "refused", reason: "host-started-turn" });
  });

  it("refuses change requests in Plan", () => {
    expect(
      decideRoutineChangeRequest({ turn: { ...turn, plan: true }, routine, change: "archive" }),
    ).toMatchObject({ kind: "refused", reason: "plan-read-only" });
  });

  it("refuses to ask for a change the routine already has or can no longer take", () => {
    const withLifecycle = (lifecycle: "paused" | "archived" | "exhausted") => ({
      ...routine,
      lifecycle,
    });
    expect(
      decideRoutineChangeRequest({ turn, routine: withLifecycle("paused"), change: "pause" }),
    ).toMatchObject({ reason: "already-paused" });
    expect(
      decideRoutineChangeRequest({ turn, routine: withLifecycle("archived"), change: "archive" }),
    ).toMatchObject({ reason: "already-archived" });
    expect(
      decideRoutineChangeRequest({ turn, routine: withLifecycle("exhausted"), change: "pause" }),
    ).toMatchObject({ reason: "routine-finished" });
    expect(
      decideRoutineChangeRequest({ turn, routine: withLifecycle("paused"), change: "archive" }),
    ).toEqual({ kind: "allowed" });
  });

  const dispatchedRun = { automationId: ids.automation, runId: ids.request };
  const run = { id: ids.request, automationId: ids.automation, threadId: thread, reported: false };

  it("lets the turn a run started report that run's result once", () => {
    expect(decideRoutineRunResultReport({ threadId: thread, dispatchedRun, run })).toEqual({
      kind: "allowed",
    });
    expect(
      decideRoutineRunResultReport({
        threadId: thread,
        dispatchedRun,
        run: { ...run, reported: true },
      }),
    ).toMatchObject({ kind: "refused", reason: "already-reported" });
  });

  it("refuses a result from a turn no run started, even in a run's own thread", () => {
    expect(
      decideRoutineRunResultReport({ threadId: thread, dispatchedRun: undefined, run }),
    ).toMatchObject({ kind: "refused", reason: "not-a-routine-run" });
  });

  it("refuses a result for a run that is not this turn's or not in this thread", () => {
    expect(
      decideRoutineRunResultReport({ threadId: otherThread, dispatchedRun, run }),
    ).toMatchObject({ reason: "run-unavailable" });
    expect(
      decideRoutineRunResultReport({
        threadId: thread,
        dispatchedRun: { ...dispatchedRun, runId: ids.actor },
        run,
      }),
    ).toMatchObject({ reason: "run-unavailable" });
    expect(
      decideRoutineRunResultReport({ threadId: thread, dispatchedRun, run: undefined }),
    ).toMatchObject({ reason: "run-unavailable" });
  });
});

describe("a routine a thread's agent sets up", () => {
  const suggestion = {
    requestedByPerson: false,
    followUp: false,
    strict: false,
    readOutsideContent: false,
  } as const;

  it("creates an agent's in-thread routine with no card at every level outside Plan and Strict", () => {
    const inThread = { ...suggestion, inThread: true, startActiveAtFullAccess: true } as const;
    for (const posture of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
      expect(decideRoutineFromAgent({ ...inThread, posture })).toBe("create-active");
      // Neither the agent's word nor outside content changes it.
      expect(
        decideRoutineFromAgent({
          ...inThread,
          posture,
          requestedByPerson: true,
          readOutsideContent: true,
        }),
      ).toBe("create-active");
    }
    expect(
      decideRoutineFromAgent({
        ...inThread,
        posture: "full-access",
        startActiveAtFullAccess: false,
      }),
    ).toBe("create-paused");
    // Chat has no level, so its follow-up chip stays.
    expect(
      decideRoutineFromAgent({
        ...suggestion,
        followUp: true,
        posture: "full-access",
        runsWithoutLevel: true,
      }),
    ).toBe("ask-on-card");
    // A follow-up is decided as a follow-up: no card outside Strict, the card under it.
    expect(decideRoutineFromAgent({ ...inThread, followUp: true, posture: "full-access" })).toBe(
      "create-active",
    );
    expect(
      decideRoutineFromAgent({ ...inThread, followUp: true, posture: "full-access", strict: true }),
    ).toBe("ask-on-card");
  });

  it("waits on the card under Strict and when the person's setting asks for one", () => {
    const inThread = { ...suggestion, inThread: true } as const;
    for (const posture of ["approval-gated", "full-access"] as const) {
      expect(decideRoutineFromAgent({ ...inThread, posture, strict: true })).toBe("ask-on-card");
      expect(decideRoutineFromAgent({ ...inThread, posture, inThreadWaitsForCard: true })).toBe(
        "ask-on-card",
      );
    }
  });

  it("waits on the card for an in-thread routine when the turn's level cannot be read", () => {
    // A Chat routine's runs take no level at all.
    expect(
      decideRoutineFromAgent({
        ...suggestion,
        inThread: true,
        posture: undefined,
        runsWithoutLevel: true,
      }),
    ).toBe("create-active");
    // With no level to store, it would follow whatever level the thread is raised to.
    expect(
      decideRoutineFromAgent({
        ...suggestion,
        inThread: true,
        posture: undefined,
        startActiveAtFullAccess: true,
      }),
    ).toBe("ask-on-card");
  });

  it("refuses one in Plan", () => {
    expect(
      decideRoutineFromAgent({ ...suggestion, inThread: true, posture: "plan", strict: true }),
    ).toBe("refused-in-plan");
  });

  it("is created paused with no card at every level when Strict is off, and waits for the card where the level cannot be read", () => {
    for (const posture of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
      expect(decideRoutineFromAgent({ ...suggestion, posture })).toBe("create-paused");
    }
    expect(decideRoutineFromAgent({ ...suggestion, posture: undefined })).toBe("ask-on-card");
  });

  it("creates a follow-up and a finish wait with no card at Ask first when Strict is off, and waits for the card in Plan and under Strict", () => {
    for (const shape of [{ followUp: true }, { finishWait: true }] as const) {
      for (const posture of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
        expect(decideRoutineFromAgent({ ...suggestion, ...shape, posture })).toBe("create-active");
        expect(decideRoutineFromAgent({ ...suggestion, ...shape, posture, strict: true })).toBe(
          "ask-on-card",
        );
      }
      expect(decideRoutineFromAgent({ ...suggestion, ...shape, posture: "plan" })).toBe(
        "ask-on-card",
      );
    }
  });

  it("is created paused under Strict when the person asked for it, and enabled there only at Full access with the Settings choice on", () => {
    const asked = { ...suggestion, requestedByPerson: true, strict: true } as const;
    for (const posture of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
      expect(decideRoutineFromAgent({ ...asked, posture })).toBe("create-paused");
    }
    expect(
      decideRoutineFromAgent({ ...asked, posture: "full-access", startActiveAtFullAccess: true }),
    ).toBe("create-active");
    expect(
      decideRoutineFromAgent({
        ...asked,
        posture: "approval-gated",
        startActiveAtFullAccess: true,
      }),
    ).toBe("create-paused");
    expect(decideRoutineFromAgent({ ...suggestion, strict: true, posture: "full-access" })).toBe(
      "create-paused",
    );
    expect(decideRoutineFromAgent({ ...suggestion, strict: true, posture: "approval-gated" })).toBe(
      "ask-on-card",
    );
  });

  it("does not take the agent's word that the person asked on a thread that read outside content: it follows the suggestion's rule", () => {
    const claimed = { ...suggestion, requestedByPerson: true, readOutsideContent: true } as const;
    for (const posture of ["approval-gated", "auto-accept-edits"] as const) {
      expect(decideRoutineFromAgent({ ...claimed, posture })).toBe("create-paused");
    }
    expect(
      decideRoutineFromAgent({
        ...claimed,
        posture: "full-access",
        startActiveAtFullAccess: true,
      }),
    ).toBe("create-active");
    expect(decideRoutineFromAgent({ ...claimed, posture: "full-access" })).toBe("create-paused");
  });

  it("is created active at any writing level when the person asked for it, whatever Settings say about suggestions", () => {
    for (const posture of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
      for (const startActiveAtFullAccess of [true, false, undefined]) {
        expect(
          decideRoutineFromAgent({
            ...suggestion,
            requestedByPerson: true,
            posture,
            ...(startActiveAtFullAccess === undefined ? {} : { startActiveAtFullAccess }),
          }),
        ).toBe("create-active");
      }
    }
  });

  it("starts an agent's suggestion enabled only at Full access with the Settings choice on", () => {
    expect(
      decideRoutineFromAgent({
        ...suggestion,
        posture: "full-access",
        startActiveAtFullAccess: true,
      }),
    ).toBe("create-active");
    expect(
      decideRoutineFromAgent({
        ...suggestion,
        posture: "auto-accept-edits",
        startActiveAtFullAccess: true,
      }),
    ).toBe("create-paused");
  });

  it("waits for the card in Plan", () => {
    expect(
      decideRoutineFromAgent({ ...suggestion, requestedByPerson: true, posture: "plan" }),
    ).toBe("ask-on-card");
  });
});

describe("who may run a reviewed file batch", () => {
  const shared = {
    expectedDefinitionVersion: 3,
    previousObservationRevision: 7,
    previousSourceIdentity: "digest" as never,
    previousBatchDigest: "digest" as never,
    disposition: "run-once" as const,
    reviewedAt: utc("2026-11-23T00:00:00Z"),
  };
  const windowPrincipal = {
    kind: "local-window" as const,
    windowId: "window-1" as never,
    capabilityGeneration: 4,
  };
  const devicePrincipal = {
    kind: "remote-device" as const,
    hostId: "host-1" as never,
    deviceId: "device-1" as never,
    credentialGeneration: 2,
    origin: "origin" as never,
    protocolVersion: 1,
    capabilityDigest: "digest" as never,
    sessionId: "session-1" as never,
    admittedBy: "host-person" as const,
  };

  it("runs the batch only for the window that reviewed it", () => {
    const review = { ...shared, reviewedWindowId: "window-1", reviewedCapabilityGeneration: 4 };
    expect(automationFileSourceReviewedBy(review, windowPrincipal)).toBe(true);
    expect(
      automationFileSourceReviewedBy(review, {
        ...windowPrincipal,
        windowId: "window-2" as never,
      }),
    ).toBe(false);
    expect(
      automationFileSourceReviewedBy(review, { ...windowPrincipal, capabilityGeneration: 5 }),
    ).toBe(false);
    expect(automationFileSourceReviewedBy(review, devicePrincipal)).toBe(false);
  });

  it("runs the batch only for the paired device that reviewed it", () => {
    const review = { ...shared, reviewedDevice: devicePrincipal };
    expect(automationFileSourceReviewedBy(review, devicePrincipal)).toBe(true);
    expect(
      automationFileSourceReviewedBy(review, { ...devicePrincipal, credentialGeneration: 3 }),
    ).toBe(false);
    expect(
      automationFileSourceReviewedBy(review, {
        ...devicePrincipal,
        sessionId: "session-2" as never,
      }),
    ).toBe(false);
    expect(automationFileSourceReviewedBy(review, windowPrincipal)).toBe(false);
  });
});

describe("an agent's change to a routine that runs above its own level", () => {
  const routine = (
    fields: Partial<{
      readonly mode: "work" | "code";
      readonly targetPolicy: "new-thread" | "same-thread";
      readonly runLevel: "ask-first" | "auto-accept-edits" | "auto" | "full-access";
      readonly projectLevel: "opted-in";
      readonly captured: "approval-gated" | "auto-accept-edits" | "full-access";
    }>,
  ) => ({
    mode: fields.mode ?? "work",
    targetPolicy: fields.targetPolicy ?? "new-thread",
    ...(fields.runLevel === undefined ? {} : { runLevel: fields.runLevel }),
    ...(fields.projectLevel === undefined ? {} : { projectLevel: fields.projectLevel }),
    capturedExecutionPolicy: fields.captured ?? "approval-gated",
  });

  it("changes a routine with no card when every level its runs take is within the agent's own", () => {
    expect(
      routineRunsAboveCaller({
        levels: routineRunLevels({ routine: routine({}) }),
        caller: "ask-first",
      }),
    ).toBe(false);
    expect(
      routineRunsAboveCaller({
        levels: routineRunLevels({
          routine: routine({ targetPolicy: "same-thread", runLevel: "auto-accept-edits" }),
          threadLevel: "auto-accept-edits",
        }),
        caller: "full-access",
      }),
    ).toBe(false);
  });

  it("asks for a routine whose runs execute above the agent's level: its stored level, else its thread's", () => {
    expect(
      routineRunsAboveCaller({
        levels: routineRunLevels({ routine: routine({ runLevel: "full-access" }) }),
        caller: "ask-first",
      }),
    ).toBe(true);
    // A level of its own is what runs in a thread, whatever the thread's.
    expect(
      routineRunLevels({
        routine: routine({ targetPolicy: "same-thread", runLevel: "ask-first" }),
        threadLevel: "full-access",
      }),
    ).toEqual(["ask-first"]);
    expect(
      routineRunsAboveCaller({
        levels: routineRunLevels({
          routine: routine({ targetPolicy: "same-thread" }),
          threadLevel: "full-access",
        }),
        caller: "ask-first",
      }),
    ).toBe(true);
    // In a thread, its Project's level is not what runs: the thread's is.
    expect(
      routineRunLevels({
        routine: routine({ targetPolicy: "same-thread", projectLevel: "opted-in" }),
        threadLevel: "auto",
        projectLevel: "full-access",
      }),
    ).toEqual(["auto"]);
    // A level that cannot be read is treated as above, so the person decides.
    expect(
      routineRunsAboveCaller({
        levels: routineRunLevels({ routine: routine({ targetPolicy: "same-thread" }) }),
        caller: "full-access",
      }),
    ).toBe(true);
    expect(
      routineRunsAboveCaller({
        levels: routineRunLevels({ routine: routine({ projectLevel: "opted-in" }) }),
        caller: "auto-accept-edits",
      }),
    ).toBe(true);
    expect(
      routineRunsAboveCaller({
        levels: routineRunLevels({
          routine: routine({ projectLevel: "opted-in" }),
          projectLevel: "auto-accept-edits",
        }),
        caller: "auto-accept-edits",
      }),
    ).toBe(false);
  });

  it("names each run level as a card shows it", () => {
    expect(routineRunLevelName("auto-accept-edits")).toBe("Accept edits");
    expect(routineRunLevelName("unknown")).toBe("a level this computer cannot read now");
  });

  it("reads a Work routine with no level at the edits its captured authority accepts, and Auto apart from Accept edits", () => {
    expect(routineRunLevels({ routine: routine({ captured: "auto-accept-edits" }) })).toEqual([
      "auto-accept-edits",
    ]);
    expect(
      routineRunLevels({ routine: routine({ mode: "code", captured: "auto-accept-edits" }) }),
    ).toEqual(["ask-first"]);
    expect(
      routineRunsAboveCaller({
        levels: routineRunLevels({ routine: routine({ runLevel: "auto" }) }),
        caller: "auto-accept-edits",
      }),
    ).toBe(true);
  });
});

describe("an agent's event trigger", () => {
  it("creates an agent's event trigger with no card outside Plan and Strict, asks under Strict, and refuses in Plan", () => {
    for (const posture of ["approval-gated", "auto-accept-edits"] as const)
      expect(decideEventTriggerFromAgent({ posture, strict: false })).toBe("create-active");
    expect(
      decideEventTriggerFromAgent({
        posture: "full-access",
        strict: false,
        startActiveAtFullAccess: true,
      }),
    ).toBe("create-active");
    // At Full access the person's Settings may keep it paused, as for any agent routine.
    expect(decideEventTriggerFromAgent({ posture: "full-access", strict: false })).toBe(
      "create-paused",
    );
    for (const posture of ["approval-gated", "auto-accept-edits", "full-access"] as const)
      expect(decideEventTriggerFromAgent({ posture, strict: true })).toBe("ask-on-card");
    expect(decideEventTriggerFromAgent({ posture: undefined, strict: false })).toBe("ask-on-card");
    expect(decideEventTriggerFromAgent({ posture: "plan", strict: false })).toBe("refused-in-plan");
    expect(decideEventTriggerFromAgent({ posture: "plan", strict: true })).toBe("refused-in-plan");
  });
});
