import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { acpAccountHome } from "./acpAccountHome";
import { mkdirSync, realpathSync } from "node:fs";
import { win32 } from "node:path";
import type {
  ProviderExecutionPolicy,
  ProviderInstance,
  ProviderNativeSetup,
} from "@octant/contracts";
import { acpAgentProfile } from "@octant/contracts/acp-agent-profiles";
import { isAcpAgentInstance, providerTerminalName } from "@octant/domain";
import { acpRunsOnOwnHome, sanitizeAcpEnvironment } from "./acpProcess";
import {
  accountAcpProfile,
  type AcpProviderProfile,
  type AcpProviderKind,
  type AcpSessionMode,
} from "./acpProfiles";
import { codexInteractiveTerminalArgs } from "./codexProcess";
import type { ProviderOwnChannels } from "@octant/provider-sdk";
import { launchOwnChannels, providerSwitchesApply } from "./providerOwnChannels";
import { resolveProviderToolingAccount } from "./providerToolingAccount";

/**
 * What a provider terminal starts: the provider's own command-line program,
 * written as the command the terminal's shell runs, and the variables that
 * point it at the thread's account. The environment carries no secret: an
 * account signs in through its own folder, exactly as its turns do.
 */
export type ProviderTerminalLaunch =
  | {
      readonly status: "resolved";
      readonly name: string;
      readonly command: string;
      readonly environment: Readonly<Record<string, string>>;
    }
  | { readonly status: "refused"; readonly message: string };

/**
 * Resolves the program a thread's provider terminal opens, by the rules the
 * provider's own launch uses: the account's binary, its folder (the Claude
 * account's `CLAUDE_CONFIG_DIR`, the Codex account's `CODEX_HOME`, an ACP
 * agent's managed home and host sign-in folder), and the environment its
 * runtime starts with. A provider with no such program, or one switched off,
 * is refused rather than opened as a plain shell.
 */
export function resolveProviderTerminal(input: {
  readonly instance: ProviderInstance | undefined;
  readonly hostEnvironment: NodeJS.ProcessEnv;
  readonly homeDirectory: string;
  readonly platform: NodeJS.Platform;
  /** The shell the terminal opens, which runs the program. */
  readonly shell: string;
  /** The thread's Strict value: the program gets the environment a turn there would. */
  readonly strict: boolean;
  /** The thread a turn would launch for; an ACP agent's environment follows them. */
  readonly mode?: AcpSessionMode;
  readonly executionPolicy?: ProviderExecutionPolicy;
  readonly fullAccessSandbox?: boolean | undefined;
  /** A turn of the thread holds a chosen sandbox policy. */
  readonly sandboxPolicySelected?: boolean;
  /**
   * The person's own setup a turn of the thread carries (`sessionNativeSetup`);
   * absent when it carries none. An ACP agent's home follows it, as its turns do.
   */
  readonly nativeSetup?: ProviderNativeSetup;
  /** Where an ACP agent instance keeps its managed home, as its driver is given. */
  readonly acpHome?: (kind: AcpProviderKind, instanceId: ProviderInstance["id"]) => string;
  /**
   * The person's provider telemetry and self-update switches, read only
   * outside Strict, and the host variables they let through, read only under
   * it, by driver kind. Absent keeps both channels closed and lets nothing
   * through.
   */
  readonly ownChannels?: (driverKind: ProviderInstance["driverKind"]) => ProviderOwnChannels;
}): ProviderTerminalLaunch {
  const instance = input.instance;
  if (instance === undefined || !instance.enabled)
    return refused("This thread's provider is switched off or no longer set up.");
  const name = providerTerminalName(instance.driverKind);
  const program =
    name === undefined
      ? undefined
      : isAcpAgentInstance(instance)
        ? acpProgram(instance, input)
        : toolingProgram(instance, input);
  if (name === undefined || program === undefined)
    return refused("This thread's provider has no command-line program Octant can open.");
  const command = programCommand(program.binary, program.args, input.platform, input.shell);
  if (command === undefined)
    return refused(
      `Octant cannot start ${name} from this terminal shell. Choose Windows PowerShell, PowerShell 7 or Command Prompt in Settings › Editor & terminal.`,
    );
  const environment: Record<string, string> = {};
  for (const [variable, value] of Object.entries(program.environment)) {
    if (value !== undefined && !value.includes("\0")) environment[variable] = value;
  }
  return { status: "resolved", name, command, environment };
}

interface Program {
  readonly binary: string;
  readonly args: ReadonlyArray<string>;
  readonly environment: NodeJS.ProcessEnv;
}

/**
 * The channels this thread's terminal opens, as its turns do. Under Strict
 * both stay closed and the names the person let through join the fixed
 * list. Outside Strict the list is dropped, and where the thread's turns
 * close the telemetry and self-update switches for a kept or chosen sandbox,
 * the terminal closes them too.
 */
function terminalOwnChannels(
  driverKind: ProviderInstance["driverKind"],
  input: Parameters<typeof resolveProviderTerminal>[0],
): ProviderOwnChannels {
  const chosen = launchOwnChannels(input.strict, input.ownChannels?.(driverKind));
  const turnsReadSwitches = providerSwitchesApply(driverKind, {
    strict: input.strict,
    executionPolicy: input.executionPolicy ?? "approval-gated",
    fullAccessSandbox: input.fullAccessSandbox === true,
    sandboxPolicy: input.sandboxPolicySelected === true,
  });
  return turnsReadSwitches ? chosen : { ...chosen, telemetry: false, selfUpdate: false };
}

function toolingProgram(
  instance: ProviderInstance,
  input: Parameters<typeof resolveProviderTerminal>[0],
): Program | undefined {
  const channels = terminalOwnChannels(instance.driverKind, input);
  const account = resolveProviderToolingAccount(
    instance,
    input.hostEnvironment,
    input.homeDirectory,
    input.strict,
    channels,
  );
  if (account === undefined) return undefined;
  const args =
    instance.driverKind === "codex"
      ? codexInteractiveTerminalArgs(channels, input.hostEnvironment)
      : [];
  return { binary: account.binary, args, environment: account.environment };
}

/**
 * An ACP agent's own interactive CLI: the profile's executable with the
 * arguments its descriptor names in place of the `acp` ones, and the
 * environment the ACP driver builds for a launch of this thread. That is the
 * same sanitized host environment (Strict's passthrough list and guards, or
 * the person's own outside Strict), the home a turn of this thread runs on
 * (`acpRunsOnOwnHome`: the person's own or the instance's managed one), and
 * the variables that point the CLI at the person's own sign-in folder. The
 * home is the turn's because an agent whose sessions follow it would
 * otherwise list and resume other sessions here than the thread's. Only the
 * guards that keep the piped ACP stream clean (`NO_COLOR`) are left out, since
 * the terminal is a TTY. No API key is passed: an api-key account's CLI asks
 * for its own sign-in.
 */
function acpProgram(
  instance: ProviderInstance,
  input: Parameters<typeof resolveProviderTerminal>[0],
): Program | undefined {
  if (!isAcpAgentInstance(instance) || input.acpHome === undefined) return undefined;
  const args = acpAgentProfile(instance.driverKind).interactiveArgs;
  if (args === undefined) return undefined;
  const profile = accountAcpProfile(instance.driverKind, instance.configuration.authentication);
  const managedHome = acpAccountHome(
    input.acpHome(instance.driverKind, instance.id),
    instance.id,
    instance.configuration.authentication,
  );
  try {
    mkdirSync(managedHome, { recursive: true, mode: 0o700 });
  } catch {
    return undefined;
  }
  const executionPolicy = input.executionPolicy ?? "approval-gated";
  const mode = input.mode ?? THREAD_ROUTE.checkout;
  // As the driver's launch, which is told of a kept sandbox only at Full
  // access: the open environment only outside Strict for a thread that
  // neither kept nor chose a sandbox there.
  const fullAccessSandbox = executionPolicy === "full-access" && input.fullAccessSandbox === true;
  const sandboxPolicySelected = input.sandboxPolicySelected === true;
  const open = input.strict === false && !fullAccessSandbox && !sandboxPolicySelected;
  const ownHome = acpRunsOnOwnHome({
    profile,
    mode,
    executionPolicy,
    strict: input.strict,
    fullAccessSandbox,
    sandboxPolicySelected,
    ...(input.nativeSetup === undefined ? {} : { nativeSetup: input.nativeSetup }),
  });
  const environment = sanitizeAcpEnvironment(profile, input.hostEnvironment, {
    managedHome,
    ownChannels: terminalOwnChannels(instance.driverKind, input),
    executionPolicy,
    mode,
    // A TTY, not the ACP stream: the CLI keeps its colour.
    interactive: true,
    ...(open ? { strict: false } : {}),
    ...(ownHome ? { ownHome: true } : {}),
  });
  return {
    binary: instance.configuration.binaryPath,
    args,
    environment: { ...environment, ...hostSignInEnvironment(profile) },
  };
}

/**
 * The variables that point the CLI at the person's own sign-in folder, as the
 * ACP launch sets them. A folder that does not exist yet sets none, and the
 * CLI starts with its own default, where the person can sign in.
 */
function hostSignInEnvironment(profile: AcpProviderProfile): Readonly<Record<string, string>> {
  const authentication = profile.process.hostAuthentication;
  if (authentication?.kind !== "directory" || authentication.environment === undefined) return {};
  try {
    return authentication.environment(realpathSync(authentication.defaultPath));
  } catch {
    return {};
  }
}

/**
 * The program as the terminal's shell runs it. A POSIX shell hands the
 * terminal over with `exec`, so the tab ends when the program does.
 */
function programCommand(
  binary: string,
  args: ReadonlyArray<string>,
  platform: NodeJS.Platform,
  shell: string,
): string | undefined {
  const words = [binary, ...args];
  if (words.some((word) => word.includes("\0"))) return undefined;
  if (platform !== "win32")
    return `exec ${words.map((word) => `'${word.replaceAll("'", `'\\''`)}'`).join(" ")}`;
  switch (win32.basename(shell).toLowerCase()) {
    case "powershell.exe":
    case "pwsh.exe":
      return `& ${words.map((word) => `'${word.replaceAll("'", "''")}'`).join(" ")}`;
    case "cmd.exe":
      return words.some((word) => word.includes('"'))
        ? undefined
        : words.map((word) => `"${word}"`).join(" ");
    default:
      return undefined;
  }
}

function refused(message: string): ProviderTerminalLaunch {
  return { status: "refused", message };
}
