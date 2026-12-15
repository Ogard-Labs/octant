import { isAbsolute } from "node:path";
import type { ProviderInstance, ProviderToolingProvider } from "@octant/contracts";
import type { ProviderOwnChannels } from "@octant/provider-sdk";
import { accountRunsAsItself, effectiveClaudeAccountConfigDirectory } from "@octant/domain";
import type { ClaudeSettingsFolders } from "../extensions/agentToolingDiscovery";
import { isolatedClaudeAccountEnvironment } from "./claudeAccountIsolation";
import { codexAccountProcessEnvironment } from "./codexProcess";
import { effectiveCodexAccountHome, openCodexAccountEnvironment } from "./providerDriverFactory";
import { DEFAULT_PROVIDER_OWN_CHANNELS } from "./providerOwnChannels";
import { claudeAccountNeedsOwnConfigDirectory } from "./providerService";

export interface ProviderToolingAccount {
  readonly provider: ProviderToolingProvider;
  readonly binary: string;
  /** The complete environment a tooling command runs with, before any secret. */
  readonly environment: NodeJS.ProcessEnv;
  /** The variables that name the account's folder, for the command line shown. */
  readonly shownEnvironment: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  /** The account's folder; absent when the account uses its provider's own default. */
  readonly directory: string | undefined;
  /** Whether Octant threads load this account's own tools (the "run as itself" switch). */
  readonly runsAsItself: boolean;
}

/**
 * Resolves the folder and environment a Claude Code or Codex account runs
 * against, by the same rules its launch uses, so a tool added here lands where
 * the account looks. Any other account has no such commands.
 */
export function resolveProviderToolingAccount(
  instance: ProviderInstance,
  hostEnvironment: NodeJS.ProcessEnv,
  homeDirectory: string,
  /** Whether the launch it mirrors is Strict; tooling commands always are. */
  strict = true,
  /**
   * The person's provider switches, read only outside Strict, and the host
   * variables they let through to this provider, read only under it. Codex
   * takes only the let-through names here: its one telemetry guard is an
   * argument of its app-server (`codexAppServerArgs`), which the thread's
   * lease decides, and no variable in this environment stands for it.
   */
  ownChannels: ProviderOwnChannels = DEFAULT_PROVIDER_OWN_CHANNELS,
): ProviderToolingAccount | undefined {
  if (instance.driverKind === "claude") {
    const directory =
      effectiveClaudeAccountConfigDirectory(instance, homeDirectory) ??
      absoluteOrUndefined(hostEnvironment.CLAUDE_CONFIG_DIR);
    const environment = isolatedClaudeAccountEnvironment({
      hostEnvironment,
      configDirectory: directory ?? "/",
      authentication: instance.configuration.authentication,
      strict,
      ownChannels,
    });
    if (directory === undefined) {
      // The account uses Claude's own default folder; leave both variables unset
      // so the command finds it exactly as the app does.
      delete environment.CLAUDE_CONFIG_DIR;
      delete environment.CLAUDE_SECURESTORAGE_CONFIG_DIR;
    }
    return {
      provider: "claude",
      binary: instance.configuration.binaryPath,
      environment,
      shownEnvironment:
        directory === undefined ? [] : [{ name: "CLAUDE_CONFIG_DIR", value: directory }],
      directory,
      runsAsItself: accountRunsAsItself(instance),
    };
  }
  if (instance.driverKind === "codex") {
    const directory = effectiveCodexAccountHome(instance, hostEnvironment, homeDirectory);
    return {
      provider: "codex",
      binary: instance.configuration.binaryPath,
      environment: strict
        ? codexAccountProcessEnvironment({
            binaryPath: instance.configuration.binaryPath,
            hostEnvironment,
            codexHome: directory,
            credentialPassThrough: ownChannels.credentialPassThrough ?? [],
          })
        : openCodexAccountEnvironment({
            binaryPath: instance.configuration.binaryPath,
            hostEnvironment,
            codexHome: directory,
          }),
      shownEnvironment: [{ name: "CODEX_HOME", value: directory }],
      directory,
      runsAsItself: accountRunsAsItself(instance),
    };
  }
  return undefined;
}

/**
 * The settings folder of the person's own sign-in and of each enabled Claude
 * account, so what Settings reads is what that account's launch reads. An
 * account the launch would refuse for lack of its own folder is left out.
 */
export function claudeSettingsFolders(
  instances: ReadonlyArray<ProviderInstance>,
  hostEnvironment: NodeJS.ProcessEnv,
  homeDirectory: string,
): ClaudeSettingsFolders {
  return {
    own: absoluteOrUndefined(hostEnvironment.CLAUDE_CONFIG_DIR),
    accounts: instances.flatMap((instance) => {
      if (instance.driverKind !== "claude" || !instance.enabled) return [];
      if (claudeAccountNeedsOwnConfigDirectory(instances, instance)) return [];
      const account = resolveProviderToolingAccount(instance, hostEnvironment, homeDirectory);
      if (account === undefined) return [];
      return [
        {
          providerInstanceId: instance.id,
          name: instance.displayName,
          directory: account.directory,
        },
      ];
    }),
  };
}

function absoluteOrUndefined(directory: string | undefined): string | undefined {
  const trimmed = directory?.trim();
  return trimmed === undefined || trimmed === "" || !isAbsolute(trimmed) ? undefined : trimmed;
}
