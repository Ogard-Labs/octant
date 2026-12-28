import { describe, expect, it } from "vitest";
import {
  AUTO_UNSUPPORTED_REASON,
  approvalAnswerUnderPosture,
  accessWithinProjectLimit,
  approvalPostureOf,
  clampToProjectLimit,
  defaultFullAccessSandboxFor,
  defaultPermissionModeFor,
  defaultWorkPermissionModeFor,
  guardrailLowered,
  threadAccessRaised,
  guardrailScopeOf,
  guardrailLevelOf,
  hostProviderTurnRefusal,
  hostReadsProviderCatalogUnconfined,
  hostSandboxRefusal,
  hostStartsThreadsAtOpenFullAccess,
  levelWithinProjectLimit,
  projectAccessLimitName,
  projectLimitRefusal,
  folderThreadAccessWithinProjectLimit,
  isWindowsStrictConfinedTurn,
  windowsProviderLaunch,
  windowsStrictRuntimeRefusal,
  WINDOWS_KEPT_SANDBOX_REFUSAL,
  WINDOWS_SANDBOX_OPERATION_REFUSAL,
  WINDOWS_STRICT_FOLDERLESS_REFUSAL,
  WINDOWS_STRICT_REFUSAL,
  outsideContentRecordedOnly,
  permissionModeOf,
  permissionModeOfFolderThreadAccess,
  refusesFullAccessSandbox,
  resolveStrict,
  clampFolderThreadAccess,
  chosenAutoReviewer,
  resolveAutoReviewer,
  resolveGuardrail,
  shieldReviewsPrompts,
  shieldRoutesApprovals,
  threadAccessOf,
  folderThreadAccessOfPermissionMode,
  folderAccessOf,
  folderTurnCapabilityFacts,
  workLevelChangeTarget,
  folderAccessOfMode,
  folderProjectNewThreadAccess,
} from "./guardrailPolicy";

const claudeOrCodex = { providerReview: true, providerSandbox: true } as const;
const wrappedRuntime = { providerReview: false, providerSandbox: false } as const;

describe("guardrail levels", () => {
  it("starts a folder Project's new threads at its own mode, else the saved Work default, else Ask first", () => {
    expect(folderProjectNewThreadAccess({ defaultPermissionMode: "full-access" }, "auto")).toBe(
      "full-access",
    );
    expect(folderProjectNewThreadAccess({}, "auto")).toBe("auto");
    // Settings › Threads never saved: new folder threads start at Ask first.
    expect(folderProjectNewThreadAccess({}, undefined)).toBe("ask-first");
  });

  it("maps every stored posture onto one level, so old journals replay onto the same level", () => {
    const table = [
      [{ executionPolicy: "approval-gated" }, "guarded", "ask-first"],
      [{ executionPolicy: "approval-gated", autoApprove: true }, "provider-review", "auto"],
      [{ executionPolicy: "auto-accept-edits" }, "guarded", "accept-edits"],
      [
        { executionPolicy: "auto-accept-edits", autoApprove: true },
        "provider-review",
        "accept-edits",
      ],
      [{ executionPolicy: "plan" }, "guarded", "plan"],
      [{ executionPolicy: "plan", autoApprove: true }, "guarded", "plan"],
      [{ executionPolicy: "full-access" }, "full-access", "full-access"],
    ] as const;
    for (const [access, level, mode] of table) {
      expect([access, guardrailLevelOf(access)]).toEqual([access, level]);
      expect([access, permissionModeOf(access)]).toEqual([access, mode]);
    }
  });

  it("stores each picker choice as a posture that reads back as the same choice", () => {
    for (const mode of ["auto", "ask-first", "accept-edits", "plan", "full-access"] as const) {
      expect(permissionModeOf(threadAccessOf(mode))).toBe(mode);
    }
  });

  it("decides sandbox, approver, egress and outside-content handling per level for a provider with its own reviewer and sandbox", () => {
    const row = (access: Parameters<typeof guardrailLevelOf>[0]) => {
      const resolved = resolveGuardrail({ access, capabilities: claudeOrCodex });
      if (resolved.status !== "supported") throw new Error("expected supported");
      return [resolved.sandbox, resolved.approver, resolved.egress, resolved.outsideContent];
    };
    expect(row({ executionPolicy: "approval-gated" })).toEqual([
      "both",
      "person",
      "provider-endpoints-only",
      "gates",
    ]);
    expect(row({ executionPolicy: "approval-gated", autoApprove: true })).toEqual([
      "both",
      "provider-review",
      "provider-endpoints-only",
      "gates",
    ]);
    expect(row({ executionPolicy: "full-access" })).toEqual([
      "none",
      "none",
      "unrestricted",
      "recorded",
    ]);
    expect(row({ executionPolicy: "plan" })).toEqual(["both", "person", "none", "gates"]);
  });

  it("reports Auto unsupported for a provider without a reviewer and runs it as Ask first", () => {
    const resolved = resolveGuardrail({
      access: { executionPolicy: "approval-gated", autoApprove: true },
      capabilities: wrappedRuntime,
    });
    expect(resolved).toMatchObject({
      status: "unsupported",
      mode: "auto",
      reason: AUTO_UNSUPPORTED_REASON,
      fallback: { level: "guarded", mode: "ask-first", approver: "person", sandbox: "octant" },
    });
  });

  it("keeps Octant's confinement and proxied egress at Full access when the thread opted into the sandbox", () => {
    for (const capabilities of [claudeOrCodex, wrappedRuntime]) {
      expect(
        resolveGuardrail({
          access: { executionPolicy: "full-access", fullAccessSandbox: true },
          capabilities,
        }),
      ).toMatchObject({
        status: "supported",
        level: "full-access",
        sandbox: capabilities.providerSandbox ? "both" : "octant",
        approver: "none",
        egress: "provider-endpoints-only",
        outsideContent: "recorded",
      });
    }
    // Absent flag: unchanged, fully open.
    expect(
      resolveGuardrail({
        access: { executionPolicy: "full-access" },
        capabilities: claudeOrCodex,
      }),
    ).toMatchObject({ sandbox: "none", egress: "unrestricted" });
  });

  it("keeps the sandbox at Full access on Codex, Claude, Pi, OpenCode, ACP agents and the Octant Harness, and refuses it elsewhere or on an unknown runtime", () => {
    const sandboxed = { executionPolicy: "full-access", fullAccessSandbox: true } as const;
    expect(refusesFullAccessSandbox({ access: sandboxed, driverKind: "codex" })).toBe(false);
    expect(refusesFullAccessSandbox({ access: sandboxed, driverKind: "claude" })).toBe(false);
    expect(refusesFullAccessSandbox({ access: sandboxed, driverKind: "pi" })).toBe(false);
    expect(refusesFullAccessSandbox({ access: sandboxed, driverKind: "oh-my-pi" })).toBe(false);
    expect(refusesFullAccessSandbox({ access: sandboxed, driverKind: "opencode" })).toBe(false);
    expect(refusesFullAccessSandbox({ access: sandboxed, driverKind: "mistral-vibe" })).toBe(false);
    expect(refusesFullAccessSandbox({ access: sandboxed, driverKind: "openai-compatible" })).toBe(
      false,
    );
    for (const driverKind of ["openai-image", undefined] as const) {
      expect(refusesFullAccessSandbox({ access: sandboxed, driverKind })).toBe(true);
    }
    // Without the choice, or below Full access, nothing refuses.
    expect(
      refusesFullAccessSandbox({
        access: { executionPolicy: "full-access" },
        driverKind: "claude",
      }),
    ).toBe(false);
    expect(
      refusesFullAccessSandbox({
        access: { executionPolicy: "approval-gated", fullAccessSandbox: true },
        driverKind: "claude",
      }),
    ).toBe(false);
  });

  it("takes a new Full access thread's sandbox from its Project, else Settings, else off", () => {
    expect(defaultFullAccessSandboxFor({})).toBe(false);
    expect(defaultFullAccessSandboxFor({ settings: { defaultFullAccessSandbox: true } })).toBe(
      true,
    );
    expect(
      defaultFullAccessSandboxFor({
        project: { defaultFullAccessSandbox: false },
        settings: { defaultFullAccessSandbox: true },
      }),
    ).toBe(false);
  });

  it("takes Strict from the thread's own choice, else its Project's, else Settings', else off", () => {
    expect(resolveStrict({})).toBe(false);
    expect(resolveStrict({ settings: { defaultStrict: true } })).toBe(true);
    expect(
      resolveStrict({ project: { defaultStrict: false }, settings: { defaultStrict: true } }),
    ).toBe(false);
    expect(
      resolveStrict({
        thread: { strict: true },
        project: { defaultStrict: false },
        settings: { defaultStrict: false },
      }),
    ).toBe(true);
    expect(resolveStrict({ thread: { strict: false }, project: { defaultStrict: true } })).toBe(
      false,
    );
  });

  it("runs Full access with no sandbox for every runtime, wrapped or not", () => {
    for (const capabilities of [claudeOrCodex, wrappedRuntime]) {
      expect(
        resolveGuardrail({ access: { executionPolicy: "full-access" }, capabilities }),
      ).toMatchObject({
        status: "supported",
        level: "full-access",
        sandbox: "none",
        approver: "none",
      });
    }
  });

  it("guards Work exactly as Code at every level, network included", () => {
    for (const access of [
      { executionPolicy: "approval-gated" },
      { executionPolicy: "approval-gated", autoApprove: true },
      { executionPolicy: "auto-accept-edits" },
      { executionPolicy: "full-access" },
    ] as const) {
      expect(resolveGuardrail({ access, capabilities: claudeOrCodex, mode: "work" })).toEqual(
        resolveGuardrail({ access, capabilities: claudeOrCodex, mode: "code" }),
      );
    }
  });

  it("gives Chat no network at any level", () => {
    for (const executionPolicy of ["approval-gated", "full-access"] as const) {
      expect(
        resolveGuardrail({
          access: { executionPolicy },
          capabilities: claudeOrCodex,
          mode: "chat",
        }),
      ).toMatchObject({ egress: "none" });
    }
  });
});

describe("levels on a Windows host (Windows Strict, phase 1)", () => {
  it("runs Octant's own terminals and commands on Windows at every level outside Strict and refuses them under Strict or a legacy sandbox choice", () => {
    for (const access of [
      { executionPolicy: "full-access" },
      { executionPolicy: "approval-gated" },
      { executionPolicy: "approval-gated", autoApprove: true },
      { executionPolicy: "auto-accept-edits" },
      { executionPolicy: "plan" },
    ] as const) {
      expect(hostSandboxRefusal({ platform: "win32", access, strict: false })).toBeUndefined();
      expect(hostSandboxRefusal({ platform: "win32", access, strict: true })).toBe(
        WINDOWS_SANDBOX_OPERATION_REFUSAL,
      );
      // Work that cannot say whether it is Strict is refused as Strict.
      expect(hostSandboxRefusal({ platform: "win32", access })).toBe(
        WINDOWS_SANDBOX_OPERATION_REFUSAL,
      );
    }
    expect(
      hostSandboxRefusal({
        platform: "win32",
        access: { executionPolicy: "full-access", fullAccessSandbox: true },
        strict: false,
      }),
    ).toBe(WINDOWS_SANDBOX_OPERATION_REFUSAL);
    expect(
      hostSandboxRefusal({
        platform: "win32",
        access: { executionPolicy: "approval-gated", strict: true },
        strict: false,
      }),
    ).toBe(WINDOWS_SANDBOX_OPERATION_REFUSAL);
    expect(WINDOWS_SANDBOX_OPERATION_REFUSAL).toBe(
      "This operation cannot run inside the Windows sandbox yet.",
    );
  });

  it("counts a host as starting threads at open Full access only when a Code or Work default is Full access without the sandbox", () => {
    expect(hostStartsThreadsAtOpenFullAccess({})).toBe(false);
    expect(
      hostStartsThreadsAtOpenFullAccess({ code: { defaultExecutionPolicy: "full-access" } }),
    ).toBe(true);
    expect(
      hostStartsThreadsAtOpenFullAccess({
        code: { defaultExecutionPolicy: "full-access", defaultFullAccessSandbox: true },
      }),
    ).toBe(false);
    expect(
      hostStartsThreadsAtOpenFullAccess({ code: { defaultExecutionPolicy: "approval-gated" } }),
    ).toBe(false);
    expect(hostStartsThreadsAtOpenFullAccess({ work: { defaultAccess: "full-access" } })).toBe(
      true,
    );
    expect(hostStartsThreadsAtOpenFullAccess({ work: { defaultAccess: "auto" } })).toBe(false);
  });

  it("admits Codex at Full access under Windows Strict while refusing every other provider, lower level, and legacy sandbox setting by name", () => {
    for (const access of [
      { executionPolicy: "full-access" },
      { executionPolicy: "approval-gated" },
      { executionPolicy: "approval-gated", autoApprove: true },
      { executionPolicy: "auto-accept-edits" },
      { executionPolicy: "plan" },
    ] as const) {
      expect(hostProviderTurnRefusal({ platform: "win32", access, strict: false })).toBeUndefined();
    }
    // Phase 1 admits Codex at Full access under canonical Strict.
    expect(
      hostProviderTurnRefusal({
        platform: "win32",
        access: { executionPolicy: "full-access" },
        strict: true,
        driverKind: "codex",
      }),
    ).toBeUndefined();
    expect(
      isWindowsStrictConfinedTurn({
        platform: "win32",
        access: { executionPolicy: "full-access" },
        strict: true,
        driverKind: "codex",
        mode: "code",
      }),
    ).toBe(true);
    // Every other provider at Full access under Strict refuses by name.
    for (const driverKind of [
      "claude",
      "opencode",
      "pi",
      "acp-agent",
      "openai-compatible",
    ] as const) {
      expect(
        hostProviderTurnRefusal({
          platform: "win32",
          access: { executionPolicy: "full-access" },
          strict: true,
          driverKind,
        }),
      ).toBe(windowsStrictRuntimeRefusal(driverKind));
    }
    // Omitted driverKind fails closed.
    expect(
      hostProviderTurnRefusal({
        platform: "win32",
        access: { executionPolicy: "full-access" },
        strict: true,
      }),
    ).toBe(windowsStrictRuntimeRefusal(undefined));
    // Levels below Full access refuse under Strict even on Codex.
    expect(
      hostProviderTurnRefusal({
        platform: "win32",
        access: { executionPolicy: "approval-gated" },
        strict: true,
        driverKind: "codex",
      }),
    ).toBe(WINDOWS_STRICT_REFUSAL);
    // Legacy fullAccessSandbox without canonical Strict stays refused (not reused).
    expect(
      hostProviderTurnRefusal({
        platform: "win32",
        access: { executionPolicy: "full-access", fullAccessSandbox: true },
        strict: false,
        driverKind: "codex",
      }),
    ).toBe(WINDOWS_KEPT_SANDBOX_REFUSAL);
    expect(
      hostProviderTurnRefusal({
        platform: "linux",
        access: { executionPolicy: "approval-gated" },
        strict: true,
      }),
    ).toBeUndefined();
  });

  it("decides each Windows provider launch from its own mode, level, driver kind and Strict value", () => {
    for (const mode of ["code", "work"] as const) {
      expect(
        windowsProviderLaunch({
          mode,
          executionPolicy: "full-access",
          strict: true,
          driverKind: "codex",
        }),
      ).toEqual({ status: "confined" });
    }
    for (const executionPolicy of ["approval-gated", "auto-accept-edits", "plan"] as const) {
      expect(
        windowsProviderLaunch({ mode: "code", executionPolicy, strict: true, driverKind: "codex" }),
      ).toEqual({
        status: "refused",
        reason: WINDOWS_STRICT_REFUSAL,
      });
    }
    for (const driverKind of ["claude", "opencode", "pi", "acp-agent"] as const) {
      expect(
        windowsProviderLaunch({
          mode: "code",
          executionPolicy: "full-access",
          strict: true,
          driverKind,
        }),
      ).toEqual({
        status: "refused",
        reason: windowsStrictRuntimeRefusal(driverKind),
      });
    }
    expect(windowsProviderLaunch({ mode: "code", executionPolicy: "full-access" })).toEqual({
      status: "unconfined",
      approvals: "none",
    });
    expect(
      windowsProviderLaunch({ mode: "work", executionPolicy: "approval-gated", strict: false }),
    ).toEqual({ status: "unconfined", approvals: "provider" });
    expect(windowsProviderLaunch({ mode: "code", executionPolicy: "plan", strict: false })).toEqual(
      {
        status: "unconfined",
        approvals: "provider",
      },
    );
    // A launch that does not carry its Strict value is Strict.
    expect(windowsProviderLaunch({ mode: "code", executionPolicy: "auto-accept-edits" })).toEqual({
      status: "refused",
      reason: WINDOWS_STRICT_REFUSAL,
    });
    expect(
      windowsProviderLaunch({
        mode: "code",
        executionPolicy: "full-access",
        fullAccessSandbox: true,
        strict: false,
        driverKind: "codex",
      }),
    ).toEqual({ status: "refused", reason: WINDOWS_KEPT_SANDBOX_REFUSAL });
    expect(windowsProviderLaunch({ mode: "chat", executionPolicy: "plan", strict: false })).toEqual(
      { status: "unconfined", approvals: "provider" },
    );
  });

  it("starts Chat on Windows outside Strict on the provider's own rules, and refuses Strict or omitted Strict", () => {
    for (const executionPolicy of ["approval-gated", "plan"] as const) {
      expect(
        windowsProviderLaunch({
          mode: "chat",
          executionPolicy,
          strict: false,
        }),
      ).toEqual({ status: "unconfined", approvals: "provider" });
    }
    for (const executionPolicy of ["approval-gated", "plan", "full-access"] as const) {
      for (const strict of [true, undefined]) {
        expect(
          windowsProviderLaunch({
            mode: "chat",
            executionPolicy,
            strict,
            driverKind: "codex",
          }),
        ).toEqual({ status: "refused", reason: WINDOWS_STRICT_FOLDERLESS_REFUSAL });
      }
      expect(
        windowsProviderLaunch({
          mode: "chat",
          executionPolicy,
          fullAccessSandbox: true,
          strict: false,
        }),
      ).toEqual({ status: "refused", reason: WINDOWS_KEPT_SANDBOX_REFUSAL });
    }
  });

  it("reads a provider catalog unconfined on Windows unless a Settings default is Strict and none is open Full access", () => {
    expect(hostReadsProviderCatalogUnconfined({})).toBe(true);
    expect(
      hostReadsProviderCatalogUnconfined({
        code: { defaultExecutionPolicy: "approval-gated", defaultStrict: true },
      }),
    ).toBe(false);
    expect(
      hostReadsProviderCatalogUnconfined({
        code: { defaultExecutionPolicy: "approval-gated", defaultStrict: true },
        work: { defaultAccess: "full-access" },
      }),
    ).toBe(true);
  });

  it("refuses nothing on macOS or Linux, where the sandbox exists", () => {
    for (const platform of ["darwin", "linux"]) {
      expect(
        hostSandboxRefusal({
          platform,
          access: { executionPolicy: "approval-gated" },
          strict: true,
        }),
      ).toBeUndefined();
    }
  });
});

describe("Work levels", () => {
  it("stores each Work level as the Code mode of the same name", () => {
    expect(folderAccessOf("ask-first")).toEqual(threadAccessOf("ask-first"));
    expect(folderAccessOf("auto")).toEqual(threadAccessOf("auto"));
    expect(folderAccessOf("auto-accept-edits")).toEqual(threadAccessOf("accept-edits"));
    expect(folderAccessOf("full-access")).toEqual(threadAccessOf("full-access"));
    expect(folderAccessOf("plan")).toEqual(threadAccessOf("plan"));
    // Plan is a Work default as any other level is (maintainer decision, 2026-11-21).
    expect(folderThreadAccessOfPermissionMode("plan")).toBe("plan");
    expect(folderAccessOfMode("plan")).toBe("plan");
    expect(folderThreadAccessOfPermissionMode("accept-edits")).toBe("auto-accept-edits");
  });

  it("maps each Work level back to the Code mode that stands for it", () => {
    for (const mode of ["auto", "ask-first", "accept-edits", "plan", "full-access"] as const) {
      expect(permissionModeOfFolderThreadAccess(folderAccessOfMode(mode))).toBe(mode);
    }
  });

  it("records shell and Git at the level a folder turn ran with", () => {
    expect(folderTurnCapabilityFacts("ask-first")).toMatchObject({
      shell: "guarded",
      git: "guarded",
      confinement: "project-root-confined",
    });
    expect(folderTurnCapabilityFacts("auto")).toMatchObject({
      shell: "provider-review",
      git: "provider-review",
    });
    expect(folderTurnCapabilityFacts("full-access")).toMatchObject({
      shell: "full-access",
      git: "full-access",
      confinement: "unconfined",
      worktree: "denied",
      pullRequest: "denied",
    });
  });

  it("never lets a caller's ceiling widen a folder turn", () => {
    expect(clampFolderThreadAccess("full-access", "ask-first")).toBe("ask-first");
    expect(clampFolderThreadAccess("full-access", "auto-accept-edits")).toBe("auto-accept-edits");
    expect(clampFolderThreadAccess("auto-accept-edits", "full-access")).toBe("auto-accept-edits");
    expect(clampFolderThreadAccess("auto", "auto-accept-edits")).toBe("ask-first");
    expect(clampFolderThreadAccess("ask-first", "full-access")).toBe("ask-first");
    expect(clampFolderThreadAccess("auto", "auto")).toBe("auto");
    expect(clampFolderThreadAccess("plan", "full-access")).toBe("plan");
    expect(clampFolderThreadAccess("full-access", "plan")).toBe("plan");
  });

  it("records a Plan turn with neither shell nor Git", () => {
    expect(folderTurnCapabilityFacts("plan")).toMatchObject({
      shell: "denied",
      git: "denied",
      confinement: "project-root-confined",
    });
  });

  it("returns an approved plan to the level the thread left, never to Full access", () => {
    expect(workLevelChangeTarget({ access: "auto-accept-edits" }, "enter-plan")).toEqual({
      to: "plan",
      planReturnAccess: "auto-accept-edits",
    });
    expect(workLevelChangeTarget({ access: "full-access" }, "enter-plan")).toEqual({
      to: "plan",
      planReturnAccess: "ask-first",
    });
    expect(
      workLevelChangeTarget({ access: "plan", planReturnAccess: "auto" }, "exit-plan"),
    ).toEqual({ to: "auto" });
    expect(workLevelChangeTarget({ access: "plan" }, "exit-plan")).toEqual({ to: "ask-first" });
    expect(
      workLevelChangeTarget({ access: "plan", planReturnAccess: "full-access" }, "exit-plan"),
    ).toEqual({ to: "ask-first" });
  });
});

describe("the mode a new thread starts in", () => {
  const settings = { defaultExecutionPolicy: "approval-gated", defaultAutoApprove: true } as const;

  it("follows Settings when the Project has no choice of its own", () => {
    expect(defaultPermissionModeFor({ settings })).toBe("auto");
    expect(
      defaultPermissionModeFor({ settings: { defaultExecutionPolicy: "approval-gated" } }),
    ).toBe("ask-first");
  });

  it("lets a Project override Settings", () => {
    expect(defaultPermissionModeFor({ project: { defaultPermissionMode: "plan" }, settings })).toBe(
      "plan",
    );
  });

  it("starts a Project that remembered Full access before Project modes existed in Full access", () => {
    expect(
      defaultPermissionModeFor({ project: { codeAccessPersistence: "project-default" }, settings }),
    ).toBe("full-access");
  });
});

describe("a Project's highest level", () => {
  const modes = ["plan", "ask-first", "accept-edits", "auto", "full-access"] as const;

  it("allows everything without a limit, all but Full access, or Ask first and Plan", () => {
    const allowed = (limit?: "no-full-access" | "ask-first") =>
      modes.filter((mode) => levelWithinProjectLimit(mode, limit));
    expect(allowed()).toEqual(modes);
    expect(allowed("no-full-access")).toEqual(["plan", "ask-first", "accept-edits", "auto"]);
    expect(allowed("ask-first")).toEqual(["plan", "ask-first"]);
  });

  it("holds a level above it at Ask first and never raises one below it", () => {
    for (const limit of [undefined, "no-full-access", "ask-first"] as const) {
      for (const mode of modes) {
        const held = clampToProjectLimit(mode, limit);
        expect(held).toBe(levelWithinProjectLimit(mode, limit) ? mode : "ask-first");
        expect(threadAccessRaised(mode, held)).toBe(false);
      }
    }
    expect(clampToProjectLimit("full-access", "no-full-access")).toBe("ask-first");
  });

  it("takes the reviewer away with the level, and leaves an allowed thread untouched", () => {
    const full = { executionPolicy: "full-access", autoApprove: true } as const;
    expect(accessWithinProjectLimit(full, "no-full-access")).toEqual({
      executionPolicy: "approval-gated",
      autoApprove: false,
    });
    const auto = { executionPolicy: "approval-gated", autoApprove: true } as const;
    expect(accessWithinProjectLimit(auto, "no-full-access")).toBe(auto);
    expect(permissionModeOf(accessWithinProjectLimit(auto, "ask-first"))).toBe("ask-first");
    expect(accessWithinProjectLimit(full, undefined)).toBe(full);
  });

  it("holds a Work level the same way", () => {
    expect(folderThreadAccessWithinProjectLimit("full-access", "no-full-access")).toBe("ask-first");
    expect(folderThreadAccessWithinProjectLimit("auto", "no-full-access")).toBe("auto");
    expect(folderThreadAccessWithinProjectLimit("auto", "ask-first")).toBe("ask-first");
    expect(folderThreadAccessWithinProjectLimit("plan", "ask-first")).toBe("plan");
    expect(folderThreadAccessWithinProjectLimit("full-access", undefined)).toBe("full-access");
  });

  it("holds the level new threads start at, wherever that level comes from", () => {
    const settings = { defaultExecutionPolicy: "full-access" } as const;
    expect(defaultPermissionModeFor({ project: { accessLimit: "no-full-access" }, settings })).toBe(
      "ask-first",
    );
    expect(
      defaultPermissionModeFor({
        project: { accessLimit: "ask-first", codeAccessPersistence: "project-default" },
        settings,
      }),
    ).toBe("ask-first");
    expect(
      defaultPermissionModeFor({
        project: { accessLimit: "no-full-access", defaultPermissionMode: "auto" },
        settings,
      }),
    ).toBe("auto");
    expect(
      defaultWorkPermissionModeFor({
        project: { accessLimit: "ask-first" },
        settings: { defaultAccess: "auto" },
      }),
    ).toBe("ask-first");
    expect(folderProjectNewThreadAccess({ accessLimit: "no-full-access" }, "full-access")).toBe(
      "ask-first",
    );
  });

  it("names the limit in the refusal, and refuses nothing it allows", () => {
    expect(projectLimitRefusal("full-access", "no-full-access")).toBe(
      "Full access is above this Project's highest level, Auto or Accept edits. Change it on the Project's page.",
    );
    expect(projectLimitRefusal("auto", "ask-first")).toContain("highest level, Ask first.");
    expect(projectLimitRefusal("auto", "no-full-access")).toBeUndefined();
    expect(projectLimitRefusal("full-access", undefined)).toBeUndefined();
    expect(projectAccessLimitName(undefined)).toBe("Any level");
  });
});

describe("which runtimes Octant Shield can review", () => {
  it("reviews every runtime that sends its prompts to Octant, and none that decides alone", () => {
    for (const kind of [
      "openai-compatible",
      "ollama",
      "claude",
      "codex",
      "opencode",
      "pi",
      "oh-my-pi",
      "kilo",
    ]) {
      expect(shieldRoutesApprovals(kind as never), kind).toBe(true);
    }
    for (const kind of ["openai-image", "gemini-video"]) {
      expect(shieldRoutesApprovals(kind as never), kind).toBe(false);
    }
  });

  it("takes the Project's reviewer over Settings'", () => {
    expect(
      chosenAutoReviewer({
        project: { autoReviewer: "provider" },
        settings: { autoReviewer: "octant-shield" },
      }),
    ).toBe("provider");
    expect(chosenAutoReviewer({ project: {}, settings: { autoReviewer: "octant-shield" } })).toBe(
      "octant-shield",
    );
    expect(chosenAutoReviewer({})).toBeUndefined();
  });
});

describe("who reviews at Auto", () => {
  const auto = { executionPolicy: "approval-gated", autoApprove: true } as const;
  const shieldRuns = { available: true } as const;

  it("defaults to the provider's own reviewer where it has one and Octant Shield elsewhere", () => {
    expect(
      resolveGuardrail({ access: auto, capabilities: { ...claudeOrCodex, shield: shieldRuns } }),
    ).toMatchObject({ status: "supported", approver: "provider-review" });
    expect(
      resolveGuardrail({ access: auto, capabilities: { ...wrappedRuntime, shield: shieldRuns } }),
    ).toMatchObject({ status: "supported", level: "provider-review", approver: "octant-shield" });
  });

  it("uses Octant Shield on Claude or Codex when the person chose it", () => {
    expect(
      resolveGuardrail({
        access: auto,
        capabilities: { ...claudeOrCodex, shield: shieldRuns },
        reviewer: "octant-shield",
      }),
    ).toMatchObject({ approver: "octant-shield" });
  });

  it("reads Provider's own on a provider without one as Octant Shield", () => {
    expect(
      resolveAutoReviewer({ chosen: "provider", providerReview: false, shield: shieldRuns }),
    ).toEqual({ status: "reviewer", reviewer: "octant-shield" });
  });

  it("asks first with the reason when the chosen reviewer cannot run", () => {
    const reason = "No Octant Shield model is configured for this provider.";
    expect(
      resolveGuardrail({
        access: auto,
        capabilities: { ...claudeOrCodex, shield: { available: false, reason } },
        reviewer: "octant-shield",
      }),
    ).toMatchObject({ status: "unsupported", reason, fallback: { mode: "ask-first" } });
    expect(
      resolveGuardrail({
        access: auto,
        capabilities: { ...wrappedRuntime, shield: { available: false, reason } },
      }),
    ).toMatchObject({ status: "unsupported", reason });
  });

  it("lets Shield answer prompts only at Auto on a prompting posture", () => {
    const capabilities = { ...wrappedRuntime, shield: shieldRuns };
    expect(shieldReviewsPrompts({ access: auto, capabilities })).toBe(true);
    expect(
      shieldReviewsPrompts({
        access: { executionPolicy: "auto-accept-edits", autoApprove: true },
        capabilities,
      }),
    ).toBe(true);
    expect(
      shieldReviewsPrompts({ access: { executionPolicy: "approval-gated" }, capabilities }),
    ).toBe(false);
    expect(
      shieldReviewsPrompts({
        access: { executionPolicy: "plan", autoApprove: true },
        capabilities,
      }),
    ).toBe(false);
    expect(
      shieldReviewsPrompts({
        access: auto,
        capabilities: { ...claudeOrCodex, shield: shieldRuns },
      }),
    ).toBe(false);
  });
});

describe("outside content at each level", () => {
  it("is recorded only for a folder or checkout thread at Full access, and gates everywhere else", () => {
    for (const mode of ["work", "code"] as const) {
      expect(outsideContentRecordedOnly({ mode, executionPolicy: "full-access" })).toBe(true);
      for (const executionPolicy of ["approval-gated", "auto-accept-edits", "plan"] as const) {
        expect([
          mode,
          executionPolicy,
          outsideContentRecordedOnly({ mode, executionPolicy }),
        ]).toEqual([mode, executionPolicy, false]);
      }
    }
    expect(outsideContentRecordedOnly({ mode: "chat", executionPolicy: "full-access" })).toBe(
      false,
    );
  });
});

describe("lowering and scope", () => {
  it("counts a move to anything but Ask first or Plan as a lowering", () => {
    expect(guardrailLowered("ask-first", "full-access")).toBe(true);
    expect(guardrailLowered("ask-first", "auto")).toBe(true);
    expect(guardrailLowered("auto", "accept-edits")).toBe(true);
    expect(guardrailLowered("full-access", "ask-first")).toBe(false);
    expect(guardrailLowered("full-access", "plan")).toBe(false);
    expect(guardrailLowered("auto", "auto")).toBe(false);
  });

  it("calls a level raised only when the new level holds the old one and more", () => {
    expect(threadAccessRaised("ask-first", "full-access")).toBe(true);
    expect(threadAccessRaised("plan", "ask-first")).toBe(true);
    expect(threadAccessRaised("ask-first", "auto")).toBe(true);
    expect(threadAccessRaised("accept-edits", "full-access")).toBe(true);
    // Auto and Accept edits widen different things, so neither is above the other.
    expect(threadAccessRaised("auto", "accept-edits")).toBe(false);
    expect(threadAccessRaised("full-access", "auto")).toBe(false);
    expect(threadAccessRaised("auto", "auto")).toBe(false);
  });

  it("starts a folder thread at its Project's mode, else Work's default, else Ask first", () => {
    const settings = { defaultAccess: "auto" } as const;
    expect(
      defaultWorkPermissionModeFor({ project: { defaultPermissionMode: "full-access" }, settings }),
    ).toBe("full-access");
    expect(defaultWorkPermissionModeFor({ project: {}, settings })).toBe("auto");
    expect(defaultWorkPermissionModeFor({})).toBe("ask-first");
  });

  it("names the narrowest scope that gives a thread its level", () => {
    expect(guardrailScopeOf({ mode: "auto", globalDefault: "auto" })).toBe("global");
    expect(
      guardrailScopeOf({ mode: "auto", projectDefault: "auto", globalDefault: "ask-first" }),
    ).toBe("project");
    expect(
      guardrailScopeOf({
        mode: "full-access",
        projectDefault: "auto",
        globalDefault: "full-access",
      }),
    ).toBe("thread");
    expect(guardrailScopeOf({ mode: "plan", globalDefault: "auto" })).toBe("thread");
  });
});

describe("answering an approval after the posture changed", () => {
  const askFirst = approvalPostureOf({
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
  });
  const auto = approvalPostureOf({
    executionPolicy: "approval-gated",
    autoApprove: true,
    permissionPersistence: "current-session",
  });
  const plan = approvalPostureOf({
    executionPolicy: "plan",
    permissionPersistence: "current-session",
  });

  it("delivers an allow given under the posture the thread still holds", () => {
    expect(
      approvalAnswerUnderPosture({ approved: true, askedUnder: askFirst, current: askFirst }),
    ).toBe("deliver");
  });

  it("asks again when an allow was given under a posture the thread no longer holds", () => {
    expect(
      approvalAnswerUnderPosture({ approved: true, askedUnder: askFirst, current: plan }),
    ).toBe("ask-again");
    expect(
      approvalAnswerUnderPosture({ approved: true, askedUnder: askFirst, current: auto }),
    ).toBe("ask-again");
    expect(
      approvalAnswerUnderPosture({ approved: true, askedUnder: undefined, current: askFirst }),
    ).toBe("ask-again");
    expect(
      approvalAnswerUnderPosture({ approved: true, askedUnder: askFirst, current: undefined }),
    ).toBe("ask-again");
  });

  it("delivers a denial whatever the posture became", () => {
    expect(
      approvalAnswerUnderPosture({ approved: false, askedUnder: askFirst, current: plan }),
    ).toBe("deliver");
  });
});
