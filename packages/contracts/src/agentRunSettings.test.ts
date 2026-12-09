import { describe, expect, it } from "vitest";
import {
  agentRunWorkingTimeLimitMinutes,
  DEFAULT_AGENT_RUN_CREATION_POSTURE,
  decodeAgentRunPolicySettings,
  decodeUpdateAgentRunPolicySettings,
  DEFAULT_PLAYBOOK_LIMITS,
  effectivePlaybookLimits,
} from "./agentRunSettings";
import {
  DEFAULT_HOST_RESOURCE_POLICY,
  DEFAULT_KEEP_AWAKE_POLICY,
  decodeDesktopAgentWorkSnapshot,
} from "./hostResourcePolicy";

describe("AgentRunPolicySettings", () => {
  it("decodes a valid settings record", () => {
    const decoded = decodeAgentRunPolicySettings({
      creationPosture: "automatic",
      version: 3,
      updatedAt: "2026-08-01T10:00:00.000Z",
    });
    expect(decoded.creationPosture).toBe("automatic");
    expect(decoded.version).toBe(3);
  });

  it("rejects a posture outside off/ask/automatic", () => {
    expect(() =>
      decodeAgentRunPolicySettings({
        creationPosture: "always",
        version: 1,
        updatedAt: "2026-08-01T10:00:00.000Z",
      }),
    ).toThrow();
  });

  it("lets the thread's agent start subagents unless a person turned them off", () => {
    expect(DEFAULT_AGENT_RUN_CREATION_POSTURE).toBe("automatic");
  });
});

describe("a helper's working-time limit", () => {
  const stored: { readonly workingTimeLimitMinutes?: number } = {};

  it("is 120 minutes below Full access until a person chooses another", () => {
    expect(
      agentRunWorkingTimeLimitMinutes(stored, { threadAtFullAccess: false, strict: false }),
    ).toBe(120);
    expect(
      agentRunWorkingTimeLimitMinutes(
        { ...stored, workingTimeLimitMinutes: 45 },
        { threadAtFullAccess: false, strict: false },
      ),
    ).toBe(45);
  });

  it("is none at Full access by default outside Strict, and never below it", () => {
    for (const settings of [stored, { ...stored, noWorkingTimeLimitAtFullAccess: true }]) {
      expect(
        agentRunWorkingTimeLimitMinutes(settings, { threadAtFullAccess: true, strict: false }),
      ).toBe("none");
      expect(
        agentRunWorkingTimeLimitMinutes(settings, { threadAtFullAccess: false, strict: false }),
      ).toBe(120);
    }
  });

  it("keeps the limit at Full access under Strict until the person turns the lift on", () => {
    const strictAtFullAccess = { threadAtFullAccess: true, strict: true };
    expect(agentRunWorkingTimeLimitMinutes(stored, strictAtFullAccess)).toBe(120);
    expect(
      agentRunWorkingTimeLimitMinutes({ workingTimeLimitMinutes: 45 }, strictAtFullAccess),
    ).toBe(45);
    expect(
      agentRunWorkingTimeLimitMinutes(
        { ...stored, noWorkingTimeLimitAtFullAccess: true },
        strictAtFullAccess,
      ),
    ).toBe("none");
    expect(
      agentRunWorkingTimeLimitMinutes(
        { ...stored, noWorkingTimeLimitAtFullAccess: true },
        { threadAtFullAccess: false, strict: true },
      ),
    ).toBe(120);
  });

  it("keeps the person's limit at Full access once they turn the lift off", () => {
    expect(
      agentRunWorkingTimeLimitMinutes(
        { workingTimeLimitMinutes: 45, noWorkingTimeLimitAtFullAccess: false },
        { threadAtFullAccess: true, strict: false },
      ),
    ).toBe(45);
  });
});

describe("UpdateAgentRunPolicySettings", () => {
  it("accepts only a bounded person-chosen working-time limit", () => {
    expect(
      decodeUpdateAgentRunPolicySettings({
        creationPosture: "automatic",
        expectedVersion: 0,
        workingTimeLimitMinutes: 90,
      }),
    ).toMatchObject({ workingTimeLimitMinutes: 90 });
    for (const value of [0, 241, 1.5])
      expect(() =>
        decodeUpdateAgentRunPolicySettings({
          creationPosture: "automatic",
          expectedVersion: 0,
          workingTimeLimitMinutes: value,
        }),
      ).toThrow();
  });
  it("lets a person lift the working-time limit for Full access threads", () => {
    expect(
      decodeUpdateAgentRunPolicySettings({
        creationPosture: "automatic",
        expectedVersion: 0,
        noWorkingTimeLimitAtFullAccess: true,
      }),
    ).toMatchObject({ noWorkingTimeLimitAtFullAccess: true });
  });

  it("accepts only a bounded person-chosen wait for a full provider", () => {
    expect(
      decodeUpdateAgentRunPolicySettings({
        creationPosture: "automatic",
        expectedVersion: 0,
        providerSlotWaitMinutes: 45,
      }),
    ).toMatchObject({ providerSlotWaitMinutes: 45 });
    for (const value of [0, 241, 1.5])
      expect(() =>
        decodeUpdateAgentRunPolicySettings({
          creationPosture: "automatic",
          expectedVersion: 0,
          providerSlotWaitMinutes: value,
        }),
      ).toThrow();
  });

  it("decodes a valid update command with an expected version", () => {
    const decoded = decodeUpdateAgentRunPolicySettings({
      creationPosture: "off",
      expectedVersion: 2,
    });
    expect(decoded.creationPosture).toBe("off");
    expect(decoded.expectedVersion).toBe(2);
  });

  it("refuses Ask as a choice now that no one starts a subagent by hand", () => {
    expect(() =>
      decodeUpdateAgentRunPolicySettings({ creationPosture: "ask", expectedVersion: 2 }),
    ).toThrow();
  });

  it("rejects excess properties", () => {
    expect(() =>
      decodeUpdateAgentRunPolicySettings({
        creationPosture: "off",
        expectedVersion: 2,
        mixedVendor: true,
      }),
    ).toThrow();
  });

  it("defaults keep-awake to on-power and accepts on-power, always, or never", () => {
    expect(DEFAULT_KEEP_AWAKE_POLICY).toBe("on-power");
    for (const keepAwake of ["on-power", "always", "never"] as const) {
      const decoded = decodeUpdateAgentRunPolicySettings({
        creationPosture: "automatic",
        expectedVersion: 1,
        resourcePolicy: { ...DEFAULT_HOST_RESOURCE_POLICY, keepAwake },
      });
      expect(decoded.resourcePolicy?.keepAwake).toBe(keepAwake);
    }
    expect(() =>
      decodeUpdateAgentRunPolicySettings({
        creationPosture: "automatic",
        expectedVersion: 1,
        resourcePolicy: { ...DEFAULT_HOST_RESOURCE_POLICY, keepAwake: "display" as never },
      }),
    ).toThrow();
  });
});

describe("DesktopAgentWorkSnapshot", () => {
  it("decodes counts-only running work with an optional next routine due time", () => {
    const decoded = decodeDesktopAgentWorkSnapshot({
      keepAwake: "on-power",
      turns: { chat: 1, work: 0, code: 2 },
      childRuns: 1,
      coordinatorWorkers: 3,
      nextRoutineDueAt: "2026-11-19T20:30:00.000Z",
      observedAt: "2026-11-19T20:27:00.000Z",
    });
    expect(decoded.turns).toEqual({ chat: 1, work: 0, code: 2 });
    expect(decoded.nextRoutineDueAt).toBe("2026-11-19T20:30:00.000Z");

    const idle = decodeDesktopAgentWorkSnapshot({
      keepAwake: "never",
      turns: { chat: 0, work: 0, code: 0 },
      childRuns: 0,
      coordinatorWorkers: 0,
      nextRoutineDueAt: null,
      observedAt: "2026-11-19T20:27:00.000Z",
    });
    expect(idle.nextRoutineDueAt).toBeNull();
  });

  it("rejects negative counts or excess properties like thread titles", () => {
    expect(() =>
      decodeDesktopAgentWorkSnapshot({
        keepAwake: "always",
        turns: { chat: -1, work: 0, code: 0 },
        childRuns: 0,
        coordinatorWorkers: 0,
        nextRoutineDueAt: null,
        observedAt: "2026-11-19T20:27:00.000Z",
      }),
    ).toThrow();
    expect(() =>
      decodeDesktopAgentWorkSnapshot({
        keepAwake: "always",
        turns: { chat: 1, work: 0, code: 0 },
        childRuns: 0,
        coordinatorWorkers: 0,
        nextRoutineDueAt: null,
        observedAt: "2026-11-19T20:27:00.000Z",
        threadTitles: ["Secret title"],
      }),
    ).toThrow();
  });
});

describe("playbook limits", () => {
  it("settings saved before playbook limits existed read as the defaults", () => {
    const stored = decodeAgentRunPolicySettings({
      creationPosture: "automatic",
      version: 2,
      updatedAt: "2026-08-01T10:00:00.000Z",
    });
    expect(effectivePlaybookLimits(stored)).toEqual(DEFAULT_PLAYBOOK_LIMITS);
    expect(DEFAULT_PLAYBOOK_LIMITS).toEqual({
      stepsPerPlaybook: 16,
      playbooksPerProject: 32,
      resultBytes: 32_768,
    });
  });

  it("keeps a raised limit with no ceiling, and refuses one below one", () => {
    const raised = decodeUpdateAgentRunPolicySettings({
      creationPosture: "automatic",
      playbookLimits: {
        stepsPerPlaybook: 500,
        playbooksPerProject: 10_000,
        resultBytes: 1_000_000,
      },
      expectedVersion: 2,
    });
    expect(raised.playbookLimits?.stepsPerPlaybook).toBe(500);
    expect(() =>
      decodeUpdateAgentRunPolicySettings({
        creationPosture: "automatic",
        playbookLimits: { stepsPerPlaybook: 0, playbooksPerProject: 1, resultBytes: 1 },
        expectedVersion: 2,
      }),
    ).toThrow();
  });
});
