import { githubLaunchEnvironment } from "../github/ghProfileEnvironment";
import { GITHUB_LOGIN_UNAVAILABLE } from "../github/projectGithubAccounts";
import type { GithubLaunch, PrepareGithubLaunch } from "../github/projectGithubLaunch";
import { harnessShellNetwork, sandboxToolPolicy } from "../process/sandboxRuntimePolicy";
import { redactHostSecrets } from "../process/secretRedaction";
import type { SandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PreparedGoogleCliCredentials } from "../secretStores/googleCliCommandCredentials";
import type { AggregateId, ToolEgressLaunch, ToolEgressLaunchId } from "@octant/contracts";
import type { HarnessShellScriptInput } from "../checkout/repositoryTestProcessPort";
import type { RepositoryTestProcessResult } from "../checkout/repositoryTestRunner";
import type {
  ToolEgressCallConfirmation,
  ToolEgressLaunchEnd,
  ToolEgressLaunchStart,
} from "./nativeHarnessEgressRules";
import {
  withheldShellRun,
  type NativeHarnessShellPort,
  type NativeHarnessShellRun,
} from "./nativeHarnessTools";

export interface SandboxedProcessPort {
  executeShellScript(
    input: HarnessShellScriptInput,
    signal?: AbortSignal,
  ): Promise<RepositoryTestProcessResult>;
}

export interface NativeHarnessShellOptions {
  /** Bound by the host only for a checkout Project's local, unconfined commands. */
  readonly githubLaunch?: PrepareGithubLaunch;
  readonly sandboxPolicy?: () => SandboxPolicySelection | undefined;
  readonly process: SandboxedProcessPort;
  /**
   * Variables every command gets, laid over the rest. A shell given neither the
   * cloud, SSH nor Google options starts commands with these and the process
   * port's own small inherited set (PATH, HOME, temp folders, locale) and
   * nothing else.
   */
  readonly environment?: Readonly<Record<string, string>>;
  /**
   * The process port's script directory: it runs only a script in its own
   * subdirectory there, which no confined command can write.
   */
  readonly scriptDirectory: string;
  /**
   * The script file a command is written to, read as each command runs:
   * `command.sh` for the POSIX shell; a Windows shell names its own (`.ps1`,
   * `.cmd`), and undefined when it runs none.
   */
  readonly scriptFileName?: () => string | undefined;
  /**
   * What the script file holds for a command; the command alone when absent.
   * A Windows shell wraps it so its exit status reaches the result.
   */
  readonly scriptText?: (command: string) => string;
  /**
   * Present for a shell whose commands reach the network only through the
   * host's egress proxy (`proxied`). Every run starts its own launch, and a
   * launch that cannot start never runs its command.
   */
  readonly egress?: NativeHarnessShellEgress;
  /**
   * The person's SSH agent socket, read when each command runs. `ssh` signs
   * in through it, so no command needs a key file; the sandbox's private-home
   * read denial keeps the key files themselves out of reach.
   */
  readonly sshAgentSocket?: () => string | undefined;
  /**
   * The cloud command line's short-lived credentials, asked for as each
   * command runs (`AWS_ACCESS_KEY_ID` and its kin), or none. They replace the
   * credential files the secret guard keeps out of reach.
   */
  readonly cloudCliEnvironment?: () => Promise<Readonly<Record<string, string>>>;
  readonly googleCliCredentials?: (
    commandDirectory: string,
    signal?: AbortSignal,
  ) => Promise<PreparedGoogleCliCredentials | undefined>;
  /**
   * Opens a command's way to the registered servers it names, in its own
   * script folder, for a command on `proxied` network. Undefined when the
   * command names none; the access closes when the command ends.
   */
  readonly serverAccess?: (
    command: string,
    scriptFolder: string,
  ) => Promise<HarnessServerAccess | undefined>;
  /**
   * Opens Full access scoped SSH wrappers (registered aliases via Octant's
   * host-key-bound signer, falling back to `~/.ssh/config` and preserving
   * `SSH_AUTH_SOCK` for unregistered hosts) when a command runs unconfined.
   */
  readonly fullAccessServerAccess?: (cwd: string) => Promise<HarnessServerAccess | undefined>;
}

/** A command's open way to its servers, closed when the command ends. */
export type HarnessServerAccess = NonNullable<HarnessShellScriptInput["serverAccess"]> & {
  readonly close: () => Promise<void>;
};

export interface NativeHarnessShellEgress {
  /** Whose rules apply: the thread, its Project, and the parent for a child. */
  readonly scope: {
    readonly threadId: AggregateId;
    readonly projectId: AggregateId;
    readonly parentThreadId?: AggregateId;
  };
  /**
   * Binds the launch's listener and records that it started, then grants the
   * hosts a person confirmed for this command as `call` rules for it alone.
   */
  readonly startLaunch: (
    launch: ToolEgressLaunch,
    confirmed: ToolEgressCallConfirmation | undefined,
  ) => Promise<ToolEgressLaunchStart>;
  readonly launchId: () => ToolEgressLaunchId;
}

/**
 * The harness `bash` tool over the same sandboxed, owned-process-group port
 * repository tests run through. The command is written to a short-lived
 * script rather than passed as an argument, because a command the model
 * writes is routinely longer than one argument is allowed to be.
 */
export function createNativeHarnessShell(
  options: NativeHarnessShellOptions,
): NativeHarnessShellPort {
  const egress = options.egress;
  return {
    run: async (input): Promise<NativeHarnessShellRun> => {
      const policy = options.sandboxPolicy?.() ?? sandboxToolPolicy();
      const network = harnessShellNetwork(policy);
      if (egress === undefined || network === "none" || network === "unrestricted")
        return runScript(options, input, undefined);
      const started = await egress.startLaunch(
        {
          launchId: egress.launchId(),
          ...egress.scope,
          ...(input.callId === undefined ? {} : { toolCallId: input.callId }),
        },
        input.confirmedHosts,
      );
      if (started.status === "refused") {
        return { status: "unavailable", output: "", truncated: false, launched: false };
      }
      const proxy = started.launch.proxy;
      let run: NativeHarnessShellRun;
      let ended: ToolEgressLaunchEnd;
      try {
        run = await runScript(options, input, { endpoint: proxy.endpoint, token: proxy.token });
      } finally {
        // The command's process group has ended; the listener closes now, and
        // the launch's summary and taint land before the result returns.
        ended = await started.launch.finish();
      }
      // The model never reads output the journal has not marked.
      return ended.status === "summarized" ? run : withheldShellRun(run);
    },
  };
}

async function runScript(
  options: NativeHarnessShellOptions,
  input: Parameters<NativeHarnessShellPort["run"]>[0],
  egressProxy: HarnessShellScriptInput["egressProxy"],
): Promise<NativeHarnessShellRun> {
  const sandboxPolicy = options.sandboxPolicy?.() ?? sandboxToolPolicy();
  const fileName = options.scriptFileName === undefined ? "command.sh" : options.scriptFileName();
  if (fileName === undefined)
    return { status: "unavailable", output: "", truncated: false, launched: false };
  const directory = await mkdtemp(join(options.scriptDirectory, "octant-harness-"));
  const script = join(directory, fileName);
  // Opened in the command's own script folder, which it reads and cannot write.
  const servers: HarnessServerAccess | undefined =
    egressProxy === undefined
      ? sandboxPolicy === undefined
        ? await options.fullAccessServerAccess?.(input.cwd).catch(() => undefined)
        : undefined
      : sandboxPolicy?.policy.hostServices === "blocked"
        ? undefined
        : await options.serverAccess?.(input.command, directory).catch(() => undefined);
  let github: GithubLaunch | undefined;
  let google: PreparedGoogleCliCredentials | undefined;
  try {
    google =
      sandboxPolicy === undefined
        ? await options.googleCliCredentials?.(directory, input.signal)
        : undefined;
    if (google?.status === "refused")
      return { status: "unavailable", output: google.message, truncated: false, launched: false };
    const credentials = google;
    await writeFile(script, options.scriptText?.(input.command) ?? `${input.command}\n`, {
      mode: 0o600,
    });
    if (options.githubLaunch && !sandboxPolicy && !egressProxy) {
      try {
        github = await options.githubLaunch(input.signal ?? new AbortController().signal);
      } catch {
        return {
          status: "unavailable",
          output: "",
          refusal: { reason: "github-login-unavailable", message: GITHUB_LOGIN_UNAVAILABLE },
          truncated: false,
          launched: false,
        };
      }
    }
    const result = await options.process.executeShellScript(
      {
        script,
        ...(sandboxPolicy === undefined ? {} : { sandboxPolicy }),
        cwd: input.cwd,
        ...(input.extraRoots === undefined ? {} : { extraRoots: input.extraRoots }),
        ...(credentials?.configurationDirectory === undefined
          ? {}
          : { cloudCliConfigurationDirectory: credentials.configurationDirectory }),
        ...(input.beforeLaunch === undefined && credentials === undefined && github === undefined
          ? {}
          : {
              beforeLaunch: () =>
                // The caller's is last: what it spends, it spends on a command that starts.
                (github?.current() ?? true) &&
                (credentials?.beforeLaunch() ?? true) &&
                (input.beforeLaunch?.() ?? true),
            }),
        environment: githubLaunchEnvironment(
          {
            ...(sandboxPolicy === undefined
              ? await options.cloudCliEnvironment?.().catch(() => ({}))
              : {}),
            ...credentials?.environment,
            ...commandEnvironment(
              sandboxPolicy === undefined ? options.sshAgentSocket?.() : undefined,
            ),
            ...options.environment,
            ...input.environment,
          },
          github?.github,
        ),
        timeoutMs: input.timeoutMs,
        ...(input.outputRetention === undefined ? {} : { outputRetention: input.outputRetention }),
        ...(egressProxy === undefined ? {} : { egressProxy }),
        ...(servers === undefined
          ? {}
          : {
              serverAccess: {
                binDirectory: servers.binDirectory,
                relayPorts: servers.relayPorts,
                ...(servers.relaySockets === undefined
                  ? {}
                  : { relaySockets: servers.relaySockets }),
                ...(servers.socketDirectory === undefined
                  ? {}
                  : { socketDirectory: servers.socketDirectory }),
                ...(servers.agentSocket === undefined ? {} : { agentSocket: servers.agentSocket }),
                ...(servers.keySockets === undefined ? {} : { keySockets: servers.keySockets }),
                ...(servers.preservePersonAuthSock === true
                  ? { preservePersonAuthSock: true }
                  : {}),
              },
            }),
      },
      input.signal,
    );
    const run = shellRunOf(result);
    return credentials?.warning === undefined
      ? run
      : { ...run, output: redactHostSecrets(`${credentials.warning}\n${run.output}`) };
  } finally {
    github?.cleanup();
    try {
      if (google?.status === "ready") await google.close();
    } finally {
      try {
        if (servers !== undefined) await servers.close();
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  }
}

function shellRunOf(result: RepositoryTestProcessResult): NativeHarnessShellRun {
  const output = redactHostSecrets(decodeOutput(result));
  const truncated = result.outputTruncated === true;
  switch (result.termination) {
    case "exited":
      return {
        status: "ran",
        ...(result.exitCode === null ? {} : { exitCode: result.exitCode }),
        output,
        truncated,
      };
    case "timed-out":
      return { status: "timed-out", output, truncated };
    case "cancelled":
      return { status: "cancelled", output, truncated };
    case "unavailable":
      // A command that started keeps what it printed, so a failed check can
      // say why; one that never started has nothing to show.
      return result.launched === true
        ? { status: "unavailable", output, truncated }
        : { status: "unavailable", output: "", truncated: false, launched: false };
  }
}

function commandEnvironment(sshAgentSocket: string | undefined): Readonly<Record<string, string>> {
  return {
    NO_COLOR: "1",
    TERM: "dumb",
    ...(sshAgentSocket === undefined ? {} : { SSH_AUTH_SOCK: sshAgentSocket }),
  };
}

function decodeOutput(result: RepositoryTestProcessResult): string {
  const stdout = Buffer.from(result.stdout).toString("utf8");
  const stderr = Buffer.from(result.stderr).toString("utf8");
  if (stderr.trim().length === 0) return stdout;
  if (stdout.trim().length === 0) return stderr;
  return `${stdout}${STDERR_MARK}${stderr}`;
}

/** Between the two streams' text. Each was kept, and can have been cut, on its own. */
export const STDERR_MARK = "\n[stderr]\n";
