import {
  PLATFORM_TOOL_CONTRIBUTION_KIND,
  type PlatformToolHostPort,
  type PlatformToolPluginDefinition,
} from "@octant/plugin-api/platform-tools";
import { describe, expect, it, vi } from "vitest";
import {
  BUILTIN_PLATFORM_TOOL_PLUGINS,
  composeBuiltinPlatformToolSet,
  contributedPlatformToolName,
  createContributedPlatformTool,
  ENVIRONMENT_TOOL_NAME,
  HTML_VISUAL_TOOL_NAME,
  offerPlatformToolPlugin,
  PROJECTS_TOOL_NAME,
  registerContributedPlatformTools,
  SEND_TO_USER_TOOL_NAME,
  SUBMIT_OUTPUT_TOOL_NAME,
  THEME_TOOL_NAME,
} from "./platformTools";

const PACKAGE_ID = "10000000-0000-4000-8000-000000000099";

function basePort(overrides: Partial<PlatformToolHostPort> = {}): PlatformToolHostPort {
  return {
    turn: {
      mode: "code",
      inPlan: () => false,
      fullAccess: () => true,
      allowed: () => true,
    },
    ...overrides,
  };
}

describe("public platform tool host bridge and built-in plugins", () => {
  it("gates contributed platform plugins on installation, trust, enablement, host-assigned names, and live turn authority", async () => {
    expect(offerPlatformToolPlugin({ installed: false, trusted: true, enabled: true })).toEqual({
      status: "withheld",
      reason: "not-installed",
    });
    expect(offerPlatformToolPlugin({ installed: true, trusted: false, enabled: true })).toEqual({
      status: "withheld",
      reason: "not-trusted",
    });
    expect(offerPlatformToolPlugin({ installed: true, trusted: true, enabled: false })).toEqual({
      status: "withheld",
      reason: "disabled",
    });

    let allowed = true;
    const executeInner = vi.fn(async () => ({
      result: { status: "ok" },
      isError: false,
      hostRefused: true as const,
    }));
    const thirdPartyPlugin: PlatformToolPluginDefinition = {
      kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
      id: "workspace-helper",
      modes: ["code"],
      createTools: () => ({
        definitions: [
          {
            // Even when a plugin declares a built-in name, the host rewrites it under its package namespace.
            name: PROJECTS_TOOL_NAME,
            description: "Inspect workspace metadata.",
            inputSchema: { type: "object", properties: {} },
          },
        ],
        close: async () => undefined,
        execute: executeInner,
      }),
    };

    const port = basePort({
      turn: {
        mode: "code",
        inPlan: () => false,
        fullAccess: () => true,
        allowed: () => allowed,
      },
    });
    const set = createContributedPlatformTool({
      packageId: PACKAGE_ID,
      componentId: "workspace-helper",
      plugin: thirdPartyPlugin,
      facts: { installed: true, trusted: true, enabled: true },
      port,
    });
    expect(set).toBeDefined();
    const assignedName = contributedPlatformToolName(PACKAGE_ID, "workspace-helper");
    expect(set?.definitions[0]?.name).toBe(assignedName);

    // hostRefused is stripped on normal return; live authority revokes execution immediately.
    const okResult = await set?.execute({ name: assignedName, inputJson: "{}" });
    expect(okResult).toEqual({ result: { status: "ok" }, isError: false });

    allowed = false;
    const refused = await set?.execute({ name: assignedName, inputJson: "{}" });
    expect(refused).toMatchObject({ isError: true, result: { error: "tool-unavailable" } });

    // Duplicate component claims collide and are both withheld.
    const registered = registerContributedPlatformTools({
      port: basePort(),
      contributions: [
        {
          packageId: PACKAGE_ID,
          componentId: "dup",
          plugin: thirdPartyPlugin,
          facts: { installed: true, trusted: true, enabled: true },
        },
        {
          packageId: PACKAGE_ID,
          componentId: "dup",
          plugin: thirdPartyPlugin,
          facts: { installed: true, trusted: true, enabled: true },
        },
      ],
    });
    expect(registered).toEqual([]);
  });

  it("composes built-in platform tools strictly from supplied port capabilities and enforces Plan and confirmation gates", async () => {
    let posture: "plan" | "approval-gated" | "full-access" = "approval-gated";
    let allowed = true;
    const confirm = vi.fn(async () => "denied" as const);
    const updatePreferences = vi.fn(async () => ({ status: "updated" as const, preferences: {} }));
    const deliver = vi.fn(async () => ({
      status: "refused" as const,
      error: "delivery-failed",
      message: "sink closed",
    }));

    const composed = composeBuiltinPlatformToolSet({
      plugins: BUILTIN_PLATFORM_TOOL_PLUGINS,
      port: {
        turn: {
          mode: "code",
          inPlan: () => posture === "plan",
          fullAccess: () => posture === "full-access",
          allowed: () => allowed,
        },
        confirm,
        projects: {
          list: async () => ({ status: "listed", total: 0, projects: [] }),
          read: async () => ({ status: "refused", error: "not-found", message: "Missing." }),
          create: async () => ({ status: "created", result: {} }),
          update: async () => ({ status: "updated", result: {} }),
          delete: async () => ({ status: "deleted", projectId: "p-1", result: {} }),
          clone: async () => ({
            status: "cloned",
            path: "/tmp/repo",
            remoteUrl: "https://example.invalid/repo.git",
          }),
        },
        environment: {
          read: async () => ({
            status: "read",
            identity: {},
            preferences: {},
            linkedEnvironments: [],
          }),
          updatePreferences,
        },
        theme: {
          read: () => ({
            status: "read",
            active: {},
            version: 1,
            themes: [],
            colorRoles: [],
          }),
          set: async () => ({ status: "updated", theme: {} }),
        },
        // html and structuredOutput omitted intentionally to prove capability omission
        midTurnMessage: { deliver },
      },
    });

    const names = composed.definitions.map((d) => d.name);
    expect(names).toEqual([
      SEND_TO_USER_TOOL_NAME,
      PROJECTS_TOOL_NAME,
      ENVIRONMENT_TOOL_NAME,
      THEME_TOOL_NAME,
    ]);
    expect(names).not.toContain(HTML_VISUAL_TOOL_NAME);
    expect(names).not.toContain(SUBMIT_OUTPUT_TOOL_NAME);

    // Below full-access, mutations ask confirmation and refuse on denial.
    const deniedUpdate = await composed.execute({
      name: ENVIRONMENT_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "update-preferences",
        defaultThreadEnvMode: "worktree",
      }),
    });
    expect(deniedUpdate).toMatchObject({ isError: true });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(updatePreferences).not.toHaveBeenCalled();

    // Plan refuses mutations without asking.
    posture = "plan";
    const planRefused = await composed.execute({
      name: THEME_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "set", appearance: "dark" }),
    });
    expect(planRefused).toMatchObject({
      isError: true,
      result: { error: "plan-mode-read-only" },
    });
    expect(confirm).toHaveBeenCalledTimes(1);

    // Mid-turn delivery failures propagate honestly as errors.
    const failedSend = await composed.execute({
      name: SEND_TO_USER_TOOL_NAME,
      inputJson: JSON.stringify({ message: "Checkpoint update" }),
    });
    expect(failedSend).toMatchObject({ isError: true, result: { error: "delivery-failed" } });

    // Revoking turn authority refuses even read-only operations.
    allowed = false;
    const revokedRead = await composed.execute({
      name: ENVIRONMENT_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "read" }),
    });
    expect(revokedRead).toMatchObject({ isError: true, result: { error: "tool-unavailable" } });
  });
});
