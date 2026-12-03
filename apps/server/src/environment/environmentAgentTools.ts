import type {
  ProviderExecutionPolicy,
  ProviderToolDefinition,
  ShellSettings,
  WindowId,
} from "@octant/contracts";
import {
  decideProfileToolConstraint,
  enabledModes,
  isToolAllowedByAllowlist,
} from "@octant/domain";
import { withToolFamilyHelp, type AppManagedToolSet } from "../providers/appManagedToolSet";

export const ENVIRONMENT_TOOL_NAME = "octant_environment";

export const ENVIRONMENT_TOOL_DEFINITION: ProviderToolDefinition = {
  name: ENVIRONMENT_TOOL_NAME,
  description:
    "Read this host's identity, linked hub environments, and environment-wide preferences, or update environment preferences. read is Plan-safe; update-preferences is refused in Plan and asks below Full access. Call operation help for usage.",
  inputSchema: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: ["help", "read", "update-preferences"],
      },
      defaultThreadEnvMode: { type: "string", enum: ["local", "worktree"] },
      newWorktreesStartFromOrigin: { type: "boolean" },
      enableProviderUpdateChecks: { type: "boolean" },
      backgroundActivityProfile: {
        type: "string",
        enum: ["balanced", "performance", "battery-saver"],
      },
      sourceControlWritingStyle: {
        type: "object",
        properties: {
          mode: {
            type: "string",
            enum: ["repo_conventions", "conventional_commits", "custom"],
          },
          customInstructions: { type: "string", maxLength: 4_096 },
          followChangeRequestTemplates: { type: "boolean" },
        },
        additionalProperties: false,
      },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

const HELP = [
  "read: returns this host's identity, active modes, environment-wide preferences, and linked hub computers (Plan-safe).",
  'update-preferences { defaultThreadEnvMode?, newWorktreesStartFromOrigin?, enableProviderUpdateChecks?, backgroundActivityProfile?, sourceControlWritingStyle? }: updates only the given environment preferences (pass customInstructions: "" to clear). Refused in Plan; asks below Full access.',
].join("\n");

export interface EnvironmentPreferencesPatch {
  readonly defaultThreadEnvMode?: "local" | "worktree";
  readonly newWorktreesStartFromOrigin?: boolean;
  readonly enableProviderUpdateChecks?: boolean;
  readonly backgroundActivityProfile?: "balanced" | "performance" | "battery-saver";
  readonly sourceControlWritingStyle?: {
    readonly mode?: "repo_conventions" | "conventional_commits" | "custom";
    readonly customInstructions?: string;
    readonly followChangeRequestTemplates?: boolean;
  };
}

export interface EnvironmentAgentToolDeps {
  readonly windowId: WindowId;
  readonly readPosture?: () => ProviderExecutionPolicy | undefined;
  readonly readIdentity: () => {
    readonly hostId: string;
    readonly displayName?: string;
    readonly platform: string;
    readonly version?: string;
  };
  readonly readSettings: () => ShellSettings;
  readonly readEnvironmentPreferences?: () => EnvironmentPreferencesPatch;
  readonly readLinkedEnvironments?: () =>
    | ReadonlyArray<{
        readonly memberId: string;
        readonly displayName: string;
        readonly reachable: boolean;
      }>
    | Promise<
        ReadonlyArray<{
          readonly memberId: string;
          readonly displayName: string;
          readonly reachable: boolean;
        }>
      >;
  readonly updatePreferences?: (
    patch: EnvironmentPreferencesPatch,
  ) => Promise<
    | { readonly status: "updated"; readonly preferences: Record<string, unknown> }
    | { readonly status: "refused"; readonly message: string }
  >;
  readonly askConfirm?: (
    summary: string,
    signal?: AbortSignal,
  ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
}

function fail(error: string, message?: string) {
  return { result: { error, ...(message === undefined ? {} : { message }) }, isError: true };
}

function ok(result: unknown) {
  return { result, isError: false };
}

export function createEnvironmentAgentTools(deps: EnvironmentAgentToolDeps): AppManagedToolSet {
  const allowlist = deps.toolConstraints ?? [];
  const tools: AppManagedToolSet = {
    definitions: isToolAllowedByAllowlist(allowlist, ENVIRONMENT_TOOL_NAME)
      ? [ENVIRONMENT_TOOL_DEFINITION]
      : [],
    execute: async ({ name, inputJson, signal }) => {
      if (signal?.aborted) return fail("tool-interrupted");
      if (name !== ENVIRONMENT_TOOL_NAME) return fail("tool-unavailable");
      const profile = decideProfileToolConstraint({
        toolId: ENVIRONMENT_TOOL_NAME,
        toolConstraints: allowlist,
        profileDisplayName: deps.profileDisplayName ?? "the bound profile",
      });
      if (profile.status === "refused") return fail("profile-tool-refused", profile.reason);

      let parsed: unknown;
      try {
        parsed = JSON.parse(inputJson);
      } catch {
        return fail("invalid-input", "Tool input must be a JSON object.");
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return fail("invalid-input", "Tool input must be a JSON object.");
      }
      const fields = parsed as Record<string, unknown>;

      if (fields.operation === "read") {
        const identity = deps.readIdentity();
        const settings = deps.readSettings();
        const extra = deps.readEnvironmentPreferences?.() ?? {};
        const linked = (await deps.readLinkedEnvironments?.()) ?? [];
        return ok({
          status: "read",
          identity,
          preferences: {
            enabledModes: enabledModes(settings),
            automaticUpdateChecks: settings.automaticUpdateChecks,
            enableProviderUpdateChecks:
              extra.enableProviderUpdateChecks ?? settings.providerSelfUpdate,
            pullRequestWatchWakeLimit: settings.pullRequestWatchWakeLimit,
            pullRequestWatchDays: settings.pullRequestWatchDays,
            autoFixAttemptsPerFailure: settings.autoFixAttemptsPerFailure,
            ...(extra.defaultThreadEnvMode === undefined
              ? {}
              : { defaultThreadEnvMode: extra.defaultThreadEnvMode }),
            ...(extra.newWorktreesStartFromOrigin === undefined
              ? {}
              : { newWorktreesStartFromOrigin: extra.newWorktreesStartFromOrigin }),
            ...(extra.backgroundActivityProfile === undefined
              ? {}
              : { backgroundActivityProfile: extra.backgroundActivityProfile }),
            ...(extra.sourceControlWritingStyle === undefined
              ? {}
              : { sourceControlWritingStyle: extra.sourceControlWritingStyle }),
          },
          linkedEnvironments: linked,
        });
      }

      if (fields.operation === "update-preferences") {
        const posture = deps.readPosture?.();
        if (posture === "plan") {
          return fail("plan-mode-read-only", "Plan mode cannot update environment preferences.");
        }
        if (deps.updatePreferences === undefined) {
          return fail(
            "unsupported",
            "Updating environment preferences is unavailable on this host.",
          );
        }
        const patch = parsePreferencesPatch(fields);
        if (patch === undefined) {
          return fail("invalid-input", "Provide at least one valid preference field to update.");
        }
        if (posture !== "full-access") {
          if (deps.askConfirm === undefined) {
            return fail(
              "approval-unavailable",
              "Human confirmation is required to update environment preferences.",
            );
          }
          const answer = await deps.askConfirm(
            `Update environment preferences (${Object.keys(patch).join(", ")})?`,
            signal,
          );
          if (answer !== "approved") {
            return fail(
              `environment-approval-${answer}`,
              answer === "denied" ? "The person declined." : "Not approved.",
            );
          }
        }
        const outcome = await deps.updatePreferences(patch);
        return outcome.status === "updated"
          ? ok({ status: "updated", preferences: outcome.preferences })
          : fail("update-refused", outcome.message);
      }

      return fail("invalid-input", 'operation must be "read", "update-preferences", or "help".');
    },
  };
  return withToolFamilyHelp(tools, { [ENVIRONMENT_TOOL_NAME]: HELP });
}

function parsePreferencesPatch(
  fields: Record<string, unknown>,
): EnvironmentPreferencesPatch | undefined {
  const defaultThreadEnvMode =
    fields.defaultThreadEnvMode === "local" || fields.defaultThreadEnvMode === "worktree"
      ? fields.defaultThreadEnvMode
      : undefined;
  if (fields.defaultThreadEnvMode !== undefined && defaultThreadEnvMode === undefined) {
    return undefined;
  }
  const newWorktreesStartFromOrigin =
    typeof fields.newWorktreesStartFromOrigin === "boolean"
      ? fields.newWorktreesStartFromOrigin
      : undefined;
  if (
    fields.newWorktreesStartFromOrigin !== undefined &&
    newWorktreesStartFromOrigin === undefined
  ) {
    return undefined;
  }
  const enableProviderUpdateChecks =
    typeof fields.enableProviderUpdateChecks === "boolean"
      ? fields.enableProviderUpdateChecks
      : undefined;
  if (fields.enableProviderUpdateChecks !== undefined && enableProviderUpdateChecks === undefined) {
    return undefined;
  }
  const backgroundActivityProfile =
    fields.backgroundActivityProfile === "balanced" ||
    fields.backgroundActivityProfile === "performance" ||
    fields.backgroundActivityProfile === "battery-saver"
      ? fields.backgroundActivityProfile
      : undefined;
  if (fields.backgroundActivityProfile !== undefined && backgroundActivityProfile === undefined) {
    return undefined;
  }
  let sourceControlWritingStyle: EnvironmentPreferencesPatch["sourceControlWritingStyle"];
  if (fields.sourceControlWritingStyle !== undefined) {
    if (
      typeof fields.sourceControlWritingStyle !== "object" ||
      fields.sourceControlWritingStyle === null ||
      Array.isArray(fields.sourceControlWritingStyle)
    ) {
      return undefined;
    }
    const sc = fields.sourceControlWritingStyle as Record<string, unknown>;
    const mode =
      sc.mode === "repo_conventions" || sc.mode === "conventional_commits" || sc.mode === "custom"
        ? sc.mode
        : undefined;
    if (sc.mode !== undefined && mode === undefined) return undefined;
    if (sc.customInstructions !== undefined && typeof sc.customInstructions !== "string") {
      return undefined;
    }
    if (
      sc.followChangeRequestTemplates !== undefined &&
      typeof sc.followChangeRequestTemplates !== "boolean"
    ) {
      return undefined;
    }
    sourceControlWritingStyle = {
      ...(mode === undefined ? {} : { mode }),
      ...(typeof sc.customInstructions === "string"
        ? { customInstructions: sc.customInstructions }
        : {}),
      ...(typeof sc.followChangeRequestTemplates === "boolean"
        ? { followChangeRequestTemplates: sc.followChangeRequestTemplates }
        : {}),
    };
  }
  const patch: EnvironmentPreferencesPatch = {
    ...(defaultThreadEnvMode === undefined ? {} : { defaultThreadEnvMode }),
    ...(newWorktreesStartFromOrigin === undefined ? {} : { newWorktreesStartFromOrigin }),
    ...(enableProviderUpdateChecks === undefined ? {} : { enableProviderUpdateChecks }),
    ...(backgroundActivityProfile === undefined ? {} : { backgroundActivityProfile }),
    ...(sourceControlWritingStyle === undefined ? {} : { sourceControlWritingStyle }),
  };
  return Object.keys(patch).length > 0 ? patch : undefined;
}
