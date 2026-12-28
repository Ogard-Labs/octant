import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ProviderExecutionPolicy, ShellSettings, WindowId } from "@octant/contracts";
import {
  decideProfileToolConstraint,
  enabledModes,
  isToolAllowedByAllowlist,
} from "@octant/domain";
import type {
  PlatformEnvironmentHostPort,
  PlatformEnvironmentPreferencesPatch,
  PlatformToolHostPort,
} from "@octant/plugin-host/ports/platform-tools";
import {
  ENVIRONMENT_TOOL_DEFINITION,
  ENVIRONMENT_TOOL_NAME,
  builtinEnvironmentToolPlugin,
  composeBuiltinPlatformToolSet,
} from "@octant/plugin-host/platform-tools";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";

export { ENVIRONMENT_TOOL_DEFINITION, ENVIRONMENT_TOOL_NAME };
export type EnvironmentPreferencesPatch = PlatformEnvironmentPreferencesPatch;

export interface EnvironmentAgentToolDeps {
  readonly windowId: WindowId;
  readonly readPosture?: () => ProviderExecutionPolicy | undefined;
  /** Whether the turn's thread runs under Strict; absent reads as Strict. */
  readonly readStrict?: () => boolean;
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
    | { readonly status: "updated"; readonly preferences: Readonly<Record<string, unknown>> }
    | { readonly status: "refused"; readonly message: string }
  >;
  /** The calling thread's own link card and forget, where this host offers them. */
  readonly computers?: {
    readonly link: NonNullable<PlatformEnvironmentHostPort["link"]>;
    readonly forget: NonNullable<PlatformEnvironmentHostPort["forget"]>;
  };
  readonly askConfirm?: (
    summary: string,
    signal?: AbortSignal,
  ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
}

/** Host-side capability adapter for `PlatformEnvironmentHostPort`. */
export function createEnvironmentHostPort(
  deps: EnvironmentAgentToolDeps,
): PlatformEnvironmentHostPort {
  const update = deps.updatePreferences;
  const computers = deps.computers;
  return {
    ...(computers === undefined ? {} : { link: computers.link, forget: computers.forget }),
    read: async () => {
      const identity = deps.readIdentity();
      const settings = deps.readSettings();
      const extra = deps.readEnvironmentPreferences?.() ?? {};
      const linked = (await deps.readLinkedEnvironments?.()) ?? [];
      return {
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
      };
    },
    ...(update === undefined
      ? {}
      : {
          updatePreferences: async (patch) => {
            const outcome = await update(patch);
            return outcome.status === "updated"
              ? { status: "updated", preferences: outcome.preferences }
              : { status: "refused", error: "update-refused", message: outcome.message };
          },
        }),
  };
}

export function createEnvironmentAgentTools(deps: EnvironmentAgentToolDeps): AppManagedToolSet {
  const allowlist = deps.toolConstraints ?? [];
  const port: PlatformToolHostPort = {
    turn: {
      mode: THREAD_ROUTE.checkout,
      inPlan: () => deps.readPosture?.() === "plan",
      fullAccess: () => deps.readPosture?.() === "full-access",
      ...(deps.readStrict === undefined ? {} : { strict: deps.readStrict }),
      allowed: () => true,
    },
    ...(deps.askConfirm === undefined ? {} : { confirm: deps.askConfirm }),
    environment: createEnvironmentHostPort(deps),
  };
  const set = composeBuiltinPlatformToolSet({
    plugins: [builtinEnvironmentToolPlugin],
    port,
    allowTool: (name) => isToolAllowedByAllowlist(allowlist, name),
  });
  return {
    definitions: set.definitions,
    execute: async ({ name, inputJson, signal }) => {
      const profile = decideProfileToolConstraint({
        toolId: ENVIRONMENT_TOOL_NAME,
        toolConstraints: allowlist,
        profileDisplayName: deps.profileDisplayName ?? "the bound profile",
      });
      if (profile.status === "refused") {
        return {
          result: { error: "profile-tool-refused", message: profile.reason },
          isError: true,
        };
      }
      const outcome = await set.execute({
        name,
        inputJson,
        ...(signal === undefined ? {} : { signal }),
      });
      return {
        result: outcome.result,
        isError: outcome.isError === true,
      };
    },
  };
}
