import { runStatusCommand } from "./status";
import { defaultOpenBrowser, runWebCommand } from "./web";
import {
  createWindowsCliServiceManager,
  createWindowsHeadlessUpgradePorts,
  createWindowsHostLifecycleControl,
  createWindowsHostOwnerPort,
  defaultWindowsHeadlessInstallRootFromProfile,
  openWindowsCliHost,
  openWindowsUpdateSession,
  runWindowsMaintenanceHold,
  runWindowsWebCommand,
  WINDOWS_MAINTENANCE_HOLD_FLAG,
  windowsLogonEntryPolicy,
  type WindowsCliHost,
} from "./windowsHost";
import { resolveServerRunOptions, runServerRunCommand } from "./serverRun";
import { resolveServerDrainCliCommand, runServerDrainCliCommand } from "./serverDrain";
import {
  deriveInstallRootFromArtifactRoot,
  deriveInstallRootFromLauncher,
  hostUpdatePolicyPath,
  HostUpdatePolicyStore,
  resolveHostRuntimePaths,
  resolveInstallation,
  ServicePolicyStore,
  type DesktopIdentity,
} from "@octant/host-runtime";
import { hostNotRunningMessage, resolveCliHostTarget, type CliHostTarget } from "./cliHostTarget";
import { homedir, networkInterfaces, tmpdir, userInfo } from "node:os";
import { readDiskEncryption } from "./diskEncryption";
import { resolveConnectCliCommand, runConnectCliCommand } from "./connectCommand";
import {
  resolveHubCliCommand,
  resolveSetupCliCommand,
  resolvePublicCliCommand,
  runHubCliCommand,
  type HubCliCommand,
} from "./hubCommand";
import {
  createHubBootService,
  createUserServiceManager,
  installedUserServiceIsDesktop,
  nodeServiceCommandRunner,
  type HubBootService,
  type ServiceCommandRunner,
  type UserServiceManager,
} from "./serviceManager";
import { createInterface } from "node:readline/promises";
import { formatMissingLinuxHostTools, missingLinuxHostTools } from "./linuxHostTools";
import {
  createLocalHostLifecycleControl,
  runServerLifecycleCommand,
  type ServerLifecycleAction,
} from "./serverLifecycle";
import {
  createHostHeadlessUpgradePorts,
  resolveHeadlessArtifactCliCommand,
  runHeadlessArtifactCliCommand,
} from "./artifactCommand";
import { resolveInstalledCliVersion } from "./installedArtifact";
import { spawn } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  openLocalControlSession,
  type LocalControlSession,
  type OpenedLocalControlSession,
} from "./localControl";
import { resolveProjectCliCommand, runProjectCliCommand } from "./projectCommand";
import { resolveSettingsCliCommand, runSettingsCliCommand } from "./settingsCommand";
import { runPluginAuthoringCommand } from "./pluginAuthoring";
import {
  isPluginAuthoringCommand,
  resolvePluginCliCommand,
  runPluginCliCommand,
} from "./pluginCommand";
import { resolveTriageCommand, runLocalDiagnosticsTriage } from "./diagnosticsTriage";
import { resolveDiagnosticsCliCommand, runDiagnosticsCliCommand } from "./diagnosticsCommand";
import {
  AGENT_SWITCHES,
  isAgentFlag,
  resolveAgentCliCommand,
  runAgentCliCommand,
} from "./agentCommand";
import { runMcpCliCommand } from "./mcpCommand";
import { AGENT_MCP_HELP, runAgentMcpServer } from "./agentMcpServer";
import { runAgentMcpBridge } from "./agentAccessBridge";
import { agentLoopbackFetch, type AgentListenerFetch } from "./agentAccessTransport";
import { readHostInfoFile } from "./bridgeSecretFile";
import {
  AGENT_ACCESS_SWITCHES,
  resolveAgentAccessCliCommand,
  runAgentAccessCliCommand,
  runAgentAccessJoin,
} from "./agentAccessCommand";
import {
  CONNECT_THREAD_GROUPS,
  DEFAULT_CONNECT_THREAD_GROUPS,
  decodeAgentConnectionFile,
} from "@octant/contracts";
import {
  resolveAccountCliCommand,
  runAccountCliCommand,
  type AccountCliCommand,
} from "./accountCommand";
import {
  readAllStdin,
  readHiddenLineFromTerminal,
  resolveProviderKeyCliCommand,
  runProviderKeyCliCommand,
} from "./providerKeyCommand";
import {
  resolveProviderSignInCliCommand,
  runProviderSignInCliCommand,
  type ProviderSignInCliCommand,
} from "./providerSignInCommand";
import { openAuthenticatedRemoteHostPort } from "./cliRemoteSession";
import { DOCTOR_SWITCHES, resolveDoctorCliCommand, runDoctorCliCommand } from "./doctorCommand";
import {
  HOST_SWITCHES,
  invalidHostCommand,
  resolveRemoteHostCliCommand,
  runRemoteHostCliCommand,
} from "./remoteHostCommand";
import {
  createWindowsHeadlessTaskManager,
  windowsDesktopLogonConflict,
  windowsHeadlessTaskName,
} from "./windowsHeadlessTask";
import {
  resolveUpCliCommand,
  runOwnedHeadlessUninstall,
  runUpCliCommand,
  UP_SWITCHES,
} from "./upCommand";
import {
  resolveUpdateCliCommand,
  ROLLBACK_SWITCHES,
  runUpdateCliCommand,
  UPDATE_SWITCHES,
} from "./updateCommand";
import {
  resolveAuthCliCommand,
  resolveListenerCliCommand,
  resolvePairCliCommand,
  resolveServerPairingFlags,
  runRemoteAccessCliCommand,
  runServerPairing,
  type ServerPairingOptions,
  type RemoteAccessCliCommand,
} from "./remoteAccessCommand";

interface ParsedArgs {
  readonly command: string;
  readonly flags: Readonly<Record<string, string | boolean>>;
  readonly positional: readonly string[];
}

/**
 * Each flag takes the next word as its value unless that word starts with
 * `--`; a command's switches never take one. `octant agent` names its
 * switches so the words around them stay in the prompt, in order:
 * `octant agent compare A --plain B` is the prompt "compare A B".
 */
export function parseArgs(argv: ReadonlyArray<string>): ParsedArgs | undefined {
  const [command, ...rest] = argv;
  if (command === undefined) return undefined;
  const switches =
    command === "agent"
      ? AGENT_SWITCHES
      : command === "agent-access"
        ? AGENT_ACCESS_SWITCHES
        : command === "up"
          ? UP_SWITCHES
          : command === "update"
            ? UPDATE_SWITCHES
            : command === "rollback"
              ? ROLLBACK_SWITCHES
              : command === "doctor"
                ? DOCTOR_SWITCHES
                : command === "host"
                  ? HOST_SWITCHES
                  : command === "status"
                    ? ["json"]
                    : command === "connect"
                      ? ["json", "provider"]
                      : command === "uninstall"
                        ? ["yes", "remove-data", "json"]
                        : command === "logs"
                          ? ["follow"]
                          : [];
  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === undefined) continue;
    if (arg.startsWith("--")) {
      const name = arg.slice(2);
      if (name === "__proto__") return undefined;
      if ((command === "update" || command === "rollback") && Object.hasOwn(flags, name))
        return undefined;
      // A second selector must never silently redirect a confirmed action.
      if (
        (command === "host" || (command === "connect" && name === "groups")) &&
        Object.hasOwn(flags, name)
      )
        return undefined;
      const next = rest[i + 1];
      if (next !== undefined && !next.startsWith("--") && !switches.includes(name)) {
        flags[name] = next;
        i += 1;
      } else {
        flags[name] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { command, flags, positional };
}

/**
 * `octant` alone at a terminal opens the agent in this folder, and a run that
 * starts with one of the agent's flags (`octant --last`) or with a quoted
 * prompt (`octant "fix the tests"`) is the agent too, so a coding session
 * needs no subcommand. Without a terminal a bare `octant`
 * still prints the usage, so a script that forgets its command is not left
 * waiting on an agent.
 */
export function agentShorthand(
  argv: ReadonlyArray<string>,
  interactive: boolean,
): ReadonlyArray<string> {
  const [first] = argv;
  if (first === undefined) return interactive ? ["agent"] : argv;
  if (first.startsWith("--") && isAgentFlag(first.slice(2))) return ["agent", ...argv];
  // No command name has a space in it, so a quoted sentence is a prompt.
  if (/\s/.test(first.trim())) return ["agent", ...argv];
  return argv;
}

function parseOptionalPortFlag(
  value: string | boolean | undefined,
): number | undefined | "invalid" {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^\d+$/.test(value)) return "invalid";
  const port = Number(value);
  return Number.isSafeInteger(port) && port >= 1 && port <= 65_535 ? port : "invalid";
}

/** What every command of one run reads instead of the process's own identity and environment. */
interface CliContext {
  readonly identity: DesktopIdentity;
  /** The environment with the host selection applied; overrides pass through. */
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly target: Exclude<CliHostTarget, { readonly kind: "refused" }>;
  /** Only `octant` starts its own host; `octant-nightly` never does. */
  readonly mayStartHost: boolean;
  readonly version: string;
}

/**
 * Runs one command for the command-line tool the identity names. `octant` and
 * `octant-nightly` are this one function; only the identity record and the
 * host it selects differ.
 */
export async function runCli(
  argv: ReadonlyArray<string>,
  identity: DesktopIdentity,
): Promise<number> {
  if (
    process.platform === "win32" &&
    identity.mayStartHost &&
    argv.length === 1 &&
    argv[0] === WINDOWS_MAINTENANCE_HOLD_FLAG
  ) {
    return await runWindowsMaintenanceHold({
      env: process.env,
      stdin: process.stdin,
      stdout: process.stdout,
    });
  }
  const args = parseArgs(
    agentShorthand(argv, process.stdin.isTTY === true && process.stdout.isTTY === true),
  );
  if (args === undefined) {
    if (argv[0] === "host") {
      return invalidHostCommand({ json: argv.includes("--json") }, process.stdout, process.stderr);
    }
    printUsage(identity);
    return 1;
  }
  if (args.command === "mcp") {
    // Before anything that resolves a data directory or opens a host session:
    // this command's only inputs are the two grant variables.
    return await runMcpCliCommand(argv.slice(1), {
      environment: process.env,
      input: process.stdin,
      stdout: process.stdout,
      stderr: process.stderr,
    });
  }
  if (args.command === "--version" || args.command === "version") {
    process.stdout.write(`${identity.commandName} ${cliVersion(process.env)}\n`);
    return 0;
  }
  if (
    ((args.command === "hub" || args.command === "public" || args.command === "setup") &&
      args.positional.length === 0 &&
      args.flags.help === true &&
      Object.keys(args.flags).length === 1) ||
    (args.command === "help" && args.positional[0] === "hub")
  ) {
    printUsage(identity, args.command === "hub" || args.command === "help");
    return 0;
  }
  if (args.command === "--help" || args.command === "help") {
    printUsage(identity);
    return 0;
  }
  const target = resolveCliHostTarget(identity, {
    platform: process.platform,
    home: homedir(),
    env: process.env,
  });
  if (target.kind === "refused") {
    process.stderr.write(`${target.message}\n`);
    return 1;
  }
  const context: CliContext = {
    identity,
    environment: target.environment,
    target,
    mayStartHost: target.kind === "own-host",
    version: cliVersion(process.env),
  };
  if (process.platform === "win32") {
    const windowsRefusal = refusesOnWindows(args);
    if (windowsRefusal !== undefined) {
      process.stderr.write(`${windowsRefusal}\n`);
      return 1;
    }
  }
  const refusal = refusesHostAdministration(context, args);
  if (refusal !== undefined) {
    process.stderr.write(`${refusal}\n`);
    return 1;
  }
  if (hasInvalidLifecyclePositionals(args.command, args.positional)) {
    printUsage(identity);
    return 1;
  }
  if (args.command === "web" && process.platform === "win32") {
    const host = openWindowsCliHost({ env: context.environment });
    if (host.status === "refused") {
      process.stderr.write(`${host.message}\n`);
      return 1;
    }
    const result = await runWindowsWebCommand({
      host,
      noOpen: args.flags["no-open"] === true,
      openBrowser: defaultOpenBrowser,
      stdout: process.stdout,
      stderr: process.stderr,
    });
    return result.kind === "opened" || result.kind === "served" ? 0 : 1;
  }
  if (args.command === "web") {
    const portFlag = parseOptionalPortFlag(args.flags.port);
    if (portFlag === "invalid") {
      printUsage(context.identity);
      return 1;
    }
    const result = await runWebCommand({
      bridgeSecret: context.environment.OCTANT_DESKTOP_BRIDGE_SECRET,
      bridgeSecretInput: {
        env: context.environment,
        platform: process.platform,
        home: homedir(),
      },
      mayStartHost: context.mayStartHost,
      hostNotRunning: hostNotRunningMessage(context.identity, context.target),
      hostname: typeof args.flags.hostname === "string" ? args.flags.hostname : undefined,
      port:
        portFlag ?? (context.target.kind === "test-host" ? context.target.serverPort : undefined),
      noOpen: args.flags["no-open"] === true,
      dev: args.flags.dev === true,
      servicePolicyStore: new ServicePolicyStore({
        path: resolveCliHostRuntimePaths(context).servicePolicyPath,
      }),
    });
    return result.kind === "opened" || result.kind === "served" || result.kind === "dev" ? 0 : 1;
  }
  if (
    args.command === "server" &&
    isLifecycleAction(args.positional[0]) &&
    args.positional.length === 1 &&
    !(args.positional[0] === "status" && ("hostname" in args.flags || "port" in args.flags))
  ) {
    const action = args.positional[0];
    // `--pair` belongs to `start` alone; anywhere else it stays an unknown flag.
    const split = action === "start" ? resolveServerPairingFlags(args.flags) : { rest: args.flags };
    if (split === undefined) {
      printUsage(context.identity);
      return 1;
    }
    const lifecycleFlags = split.rest;
    const logs = action === "logs" ? parseLogOptions(lifecycleFlags) : undefined;
    if (action === "logs" && logs === undefined) {
      printUsage(context.identity);
      return 1;
    }
    // `--remove-service` belongs to `disable` alone.
    const removeService = action === "disable" && lifecycleFlags["remove-service"] === true;
    const createService =
      action === "start" &&
      process.platform !== "win32" &&
      split.pairing === undefined &&
      lifecycleFlags["create-service"] === true;
    if (
      action !== "logs" &&
      Object.keys(lifecycleFlags).length > (removeService || createService ? 1 : 0)
    ) {
      printUsage(context.identity);
      return 1;
    }
    if (action === "start" || action === "restart" || action === "enable")
      warnAboutLinuxHostTools();
    try {
      const followAbortController = logs?.follow === true ? new AbortController() : undefined;
      const stopFollowing = () => followAbortController?.abort();
      if (followAbortController !== undefined) {
        process.once("SIGINT", stopFollowing);
        process.once("SIGTERM", stopFollowing);
      }
      let report;
      try {
        report = await runServerLifecycleCommand({
          action,
          ...lifecycleHostDependencies(context),
          stdout: process.stdout,
          ...(removeService ? { removeService } : {}),
          ...(createService ? { createService } : {}),
          ...(logs === undefined ? {} : { logs }),
          ...(followAbortController === undefined ? {} : { signal: followAbortController.signal }),
        });
      } finally {
        if (followAbortController !== undefined) {
          process.removeListener("SIGINT", stopFollowing);
          process.removeListener("SIGTERM", stopFollowing);
        }
      }
      const succeeded =
        action === "logs" ||
        report.state === "ready" ||
        ((report.state === "stopped" || report.state === "disabled") &&
          action !== "start" &&
          action !== "restart");
      if (!succeeded) return 1;
      return split.pairing === undefined ? 0 : await runPairFlow(context, split.pairing);
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      return 1;
    }
  }
  if (args.command === "server" && args.positional[0] === "status") {
    const portFlag = parseOptionalPortFlag(args.flags.port);
    if (portFlag === "invalid") {
      printUsage(context.identity);
      return 1;
    }
    const report = await runStatusCommand({
      hostname: typeof args.flags.hostname === "string" ? args.flags.hostname : undefined,
      port: resolveStatusPort(portFlag, context),
    });
    return report.status === "ready" ? 0 : 1;
  }
  if (
    args.command === "server" &&
    (args.positional[0] === "install" ||
      args.positional[0] === "upgrade" ||
      args.positional[0] === "rollback" ||
      args.positional[0] === "uninstall")
  ) {
    // `--pair` is `install`'s alone; `upgrade` and `uninstall` keep it unknown.
    const split =
      args.positional[0] === "install"
        ? resolveServerPairingFlags(args.flags)
        : { rest: args.flags };
    if (split === undefined) {
      printUsage(context.identity);
      return 1;
    }
    if (args.positional[0] !== "uninstall") warnAboutLinuxHostTools();
    try {
      const runtime = resolveHeadlessCliRuntime(context);
      const artifactCommand = resolveHeadlessArtifactCliCommand(args.positional, split.rest, {
        installRoot: resolveDefaultInstallRoot(context, runtime),
        dataDirectory: runtime.paths.dataDirectory,
      });
      if (artifactCommand === undefined) {
        printUsage(context.identity);
        return 1;
      }
      const installed = await runHeadlessArtifactCliCommand({
        command: artifactCommand,
        runtime: {
          platform: process.platform,
          arch: process.arch,
          wireVersion: "1",
        },
        dataDirectory: runtime.paths.dataDirectory,
        stateDirectory: runtime.paths.stateDirectory,
        configDirectory: runtime.paths.configDirectory,
        ports: createHeadlessUpgradePortsForRuntime(runtime, context, artifactCommand.installRoot),
        stdout: process.stdout,
        stderr: process.stderr,
      });
      if (installed !== 0 || split.pairing === undefined) return installed;
      // The service must run the installed copy, not the unpacked download this
      // process came from: the managed unit records the CLI that writes it.
      const started = await startInstalledHost(artifactCommand.installRoot);
      if (started !== 0) return started;
      return await runPairFlow(context, split.pairing);
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      return 1;
    }
  }
  if (args.command === "server" && args.positional[0] === "run") {
    const options = resolveServerRunOptions(args.flags, args.positional);
    if (options === undefined) {
      printUsage(context.identity);
      return 1;
    }
    return await runServerRunCommand(options);
  }
  if (args.command === "server" && args.positional[0] === "drain") {
    const command = resolveServerDrainCliCommand(args.positional, args.flags);
    if (command === undefined) {
      printUsage(context.identity);
      return 1;
    }
    return await withLocalControlSession(context, (session) =>
      runServerDrainCliCommand({
        command,
        session,
        stdout: process.stdout,
        stderr: process.stderr,
      }),
    );
  }
  // `octant agent mcp` is the one-word form; longer words after `agent` are a
  // prompt, so `octant agent mcp servers are slow` still reaches the agent.
  if (args.command === "agent" && args.positional.length === 1 && args.positional[0] === "mcp") {
    if (Object.keys(args.flags).length === 1 && args.flags.help === true) {
      process.stdout.write(AGENT_MCP_HELP);
      return 0;
    }
    const local = args.flags.local === true;
    if (
      Object.keys(args.flags).length === (local ? 2 : 1) &&
      typeof args.flags.connection === "string"
    ) {
      // An outside agent's machine: no host here, only the connection file
      // `octant agent-access join` wrote. With `--local`, the client is on the
      // host's own computer and reaches it over loopback with the same key.
      let connection;
      try {
        connection = decodeAgentConnectionFile(
          JSON.parse(await readFile(args.flags.connection, "utf8")),
        );
      } catch {
        process.stderr.write(
          `${args.flags.connection} is not an Octant connection file. Make one with \`${context.identity.commandName} agent-access join <code>\`.\n`,
        );
        return 1;
      }
      let loopback: AgentListenerFetch | undefined;
      if (local) {
        const info = await readHostInfoFile({
          env: context.environment,
          platform: process.platform,
          home: homedir(),
        });
        if (info === undefined) {
          process.stderr.write(
            `${context.identity.productName} is not running on this computer, so --local has no host to reach. Start it first.\n`,
          );
          return 1;
        }
        loopback = agentLoopbackFetch(info.url);
      }
      return await runAgentMcpBridge({
        connection,
        ...(loopback === undefined ? {} : { fetch: loopback }),
        input: process.stdin,
        stdout: process.stdout,
        stderr: process.stderr,
      });
    }
    if (Object.keys(args.flags).length > 0) {
      // stdout carries protocol frames only.
      process.stderr.write(
        `${context.identity.commandName} agent mcp takes no arguments. Run \`${context.identity.commandName} agent mcp --help\`.\n`,
      );
      return 1;
    }
    return await runAgentMcpServer({
      openSession: () => openCommandSession(context, { startHost: true }),
      input: process.stdin,
      stdout: process.stdout,
      stderr: process.stderr,
      version: context.version,
    });
  }
  if (args.command === "agent-access") {
    const command = resolveAgentAccessCliCommand(args.positional, args.flags);
    if (command === undefined) {
      printUsage(context.identity);
      return 1;
    }
    if (command.action === "join") {
      return await runAgentAccessJoin({
        command,
        stdout: process.stdout,
        stderr: process.stderr,
      });
    }
    return await withLocalControlSession(context, (session) =>
      runAgentAccessCliCommand({
        command,
        session,
        stdout: process.stdout,
        stderr: process.stderr,
      }),
    );
  }
  if (args.command === "agent" || args.command === "harness") {
    const command = resolveAgentCliCommand(args.command, args.positional, args.flags);
    if (command === undefined) {
      printUsage(context.identity);
      return 1;
    }
    return await withLocalControlSession(
      context,
      (session) =>
        runAgentCliCommand({
          command,
          session,
          stdin: process.stdin,
          stdout: process.stdout,
          stderr: process.stderr,
          interactive: process.stdout.isTTY === true && process.stdin.isTTY === true,
        }),
      { startHost: true },
    );
  }
  if (args.command === "diagnostics") {
    const triage = resolveTriageCommand(args.positional, args.flags);
    if (triage !== undefined) {
      return runLocalDiagnosticsTriage(triage, context.environment, process.stdout);
    }
    const command = resolveDiagnosticsCliCommand(args.positional, args.flags);
    if (command === undefined) {
      printUsage(context.identity);
      return 1;
    }
    return await withLocalControlSession(context, (session) =>
      runDiagnosticsCliCommand({
        command,
        session,
        cwd: process.cwd(),
        home: homedir(),
        stdout: process.stdout,
        stderr: process.stderr,
      }),
    );
  }
  if (args.command === "project") {
    const command = resolveProjectCliCommand(args.positional, args.flags);
    if (command === undefined) {
      printUsage(context.identity);
      return 1;
    }
    return await withLocalControlSession(context, (session) =>
      runProjectCliCommand({
        command,
        session,
        cwd: process.cwd(),
        stdout: process.stdout,
        stderr: process.stderr,
      }),
    );
  }
  if (args.command === "settings") {
    const command = resolveSettingsCliCommand(args.positional, args.flags);
    if (command === undefined) {
      printUsage(context.identity);
      return 1;
    }
    return await withLocalControlSession(context, (session) =>
      runSettingsCliCommand({
        command,
        session,
        stdout: process.stdout,
        stderr: process.stderr,
      }),
    );
  }
  if (args.command === "plugin") {
    const command = resolvePluginCliCommand(args.positional, args.flags);
    if (command === undefined) {
      printUsage(context.identity);
      return 1;
    }
    if (isPluginAuthoringCommand(command)) {
      return await runPluginAuthoringCommand({
        command,
        cwd: process.cwd(),
        stdout: process.stdout,
        stderr: process.stderr,
      });
    }
    return await withLocalControlSession(context, (session) =>
      runPluginCliCommand({
        command,
        session,
        stdout: process.stdout,
        stderr: process.stderr,
      }),
    );
  }
  if (args.command === "account") {
    const command = resolveAccountCliCommand(args.positional, args.flags);
    if (command === undefined) {
      printUsage(context.identity);
      return 1;
    }
    return await runAccountFlow(context, command);
  }
  if (args.command === "provider" && args.positional[0] === "sign-in") {
    const command = resolveProviderSignInCliCommand(args.positional, args.flags);
    if (command === undefined) {
      printUsage(context.identity);
      return 1;
    }
    return await runProviderSignInFlow(context, command);
  }
  if (args.command === "provider") {
    const command = resolveProviderKeyCliCommand(args.positional, args.flags);
    if (command === undefined) {
      printUsage(context.identity);
      return 1;
    }
    return await withLocalControlSession(context, (session) =>
      runProviderKeyCliCommand({
        command,
        session,
        key: {
          interactive: process.stdin.isTTY === true,
          readHidden: (prompt) => readHiddenLineFromTerminal(process.stdin, process.stderr, prompt),
          readStdin: () => readAllStdin(process.stdin),
        },
        platform: process.platform,
        stdout: process.stdout,
        stderr: process.stderr,
      }),
    );
  }
  if (args.command === "pair" || args.command === "auth" || args.command === "listener") {
    const command: RemoteAccessCliCommand | undefined =
      args.command === "pair"
        ? resolvePairCliCommand(args.positional, args.flags)
        : args.command === "listener"
          ? resolveListenerCliCommand(args.positional, args.flags)
          : resolveAuthCliCommand(args.positional, args.flags);
    if (command === undefined) {
      printUsage(context.identity);
      return 1;
    }
    return await withLocalControlSession(context, (session) =>
      runRemoteAccessCliCommand({
        command,
        session,
        stdout: process.stdout,
        stderr: process.stderr,
      }),
    );
  }
  if (args.command === "connect") {
    const command = resolveConnectCliCommand(args.positional, args.flags);
    if (command === undefined) {
      printUsage(context.identity);
      return 1;
    }
    return await withLocalControlSession(context, (session) =>
      runConnectCliCommand({
        command,
        session,
        commandName: context.identity.commandName,
        ask: terminalQuestion(),
        stdout: process.stdout,
        stderr: process.stderr,
      }),
    );
  }
  if (args.command === "hub" || args.command === "public" || args.command === "setup") {
    const command =
      args.command === "setup"
        ? resolveSetupCliCommand(args.positional, args.flags)
        : args.command === "public"
          ? resolvePublicCliCommand(args.positional, args.flags)
          : resolveHubCliCommand(args.positional, args.flags);
    if (command === undefined) {
      printUsage(context.identity, args.command === "hub");
      return 1;
    }
    if (
      command.action === "enable" ||
      command.action === "join-code" ||
      command.action === "read-threads" ||
      command.action === "join" ||
      command.action === "promote" ||
      command.action === "accept-hub" ||
      (command.action === "standby" && !command.clear) ||
      (command.action === "stand-in" && command.step === "join-code")
    ) {
      process.stderr.write(
        "Pair each computer directly with `" +
          context.identity.commandName +
          " pair`, then review the link in Settings → Remote access → Connections. Existing pairings stay in place.\n",
      );
      return 1;
    }
    return await runHubFlow(context, command);
  }
  if (args.command === "up") {
    const command = resolveUpCliCommand(args.positional, args.flags);
    if (command === undefined) {
      printUsage(context.identity);
      return 2;
    }
    try {
      const runtime = resolveHeadlessCliRuntime(context);
      const installRoot = resolveDefaultInstallRoot(context, runtime);
      return await runUpCliCommand({
        command,
        paths: runtime.paths,
        installRoot,
        home: homedir(),
        platform: process.platform,
        arch: process.arch,
        interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
        stdout: process.stdout,
        stderr: process.stderr,
        isDesktopServiceActive: () => isDesktopServiceActiveForPlatform(context),
        enableAndStart: async (root) => {
          if (runtime.platform === "win32") {
            const systemRoot = context.environment.SystemRoot ?? "C:\\Windows";
            if (await windowsDesktopLogonConflict({ systemRoot })) {
              process.stderr.write(
                "A desktop-managed Octant logon entry already exists for this user. Manage it from the Octant desktop app instead of `octant up`.\n",
              );
              return 1;
            }
            const task = createWindowsTaskForRoot(runtime.host, context, root);
            await task.install();
            await task.enable();
            await task.start();
            return 0;
          }
          const installedBin = join(root, "current", "bin", "octant");
          const hasInstalled = (await lstat(installedBin).catch(() => undefined)) !== undefined;
          if (hasInstalled) {
            const enableCode = await new Promise<number>((done) => {
              const child = spawn(installedBin, ["server", "enable"], {
                stdio: command.json ? ["inherit", "ignore", "inherit"] : "inherit",
                env: { ...context.environment, OCTANT_INSTALL_ROOT: root },
              });
              child.once("error", () => done(1));
              child.once("exit", (code) => done(code ?? 1));
            });
            if (enableCode !== 0) return enableCode;
            return await startInstalledHost(root, command.json);
          }
          const enableReport = await runServerLifecycleCommand({
            action: "enable",
            ...lifecycleHostDependencies(context),
            ...(command.json ? {} : { stdout: process.stdout }),
          });
          if (enableReport.state !== "ready" && enableReport.state !== "stopped") return 1;
          const startReport = await runServerLifecycleCommand({
            action: "start",
            ...lifecycleHostDependencies(context),
            ...(command.json ? {} : { stdout: process.stdout }),
          });
          return startReport.state === "ready" ? 0 : 1;
        },
        runPairing: (pairing) => runPairFlow(context, pairing),
        offerAutoUpdateOptIn: async () => {
          const policyStore = new HostUpdatePolicyStore({
            path: hostUpdatePolicyPath({ configDirectory: runtime.paths.configDirectory }),
          });
          const current = await policyStore.read().catch(() => undefined);
          if (current !== undefined && current.mode !== "manual") return;
          const rl = createInterface({ input: process.stdin, output: process.stdout });
          try {
            const answer = (
              await rl.question(
                "\nEnable automatic updates when this computer is idle (signed releases, never interrupts active work)? [y/N] ",
              )
            )
              .trim()
              .toLowerCase();
            if (answer === "y" || answer === "yes") {
              await policyStore.update({ mode: "install-when-idle" });
              process.stdout.write(
                "Automatic updates set to install-when-idle (change anytime with `octant update policy`).\n",
              );
            } else {
              process.stdout.write("Keeping automatic updates manual.\n");
            }
          } finally {
            rl.close();
          }
        },
      });
    } catch (error) {
      if (command.json) {
        process.stdout.write(
          JSON.stringify({
            ok: false,
            error:
              "Setup did not finish. Check `octant status` and `octant doctor` before retrying.",
          }) + "\n",
        );
      } else {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      }
      return 1;
    }
  }
  if (args.command === "update" || args.command === "rollback") {
    try {
      const runtime = resolveHeadlessCliRuntime(context);
      const defaultInstallRoot = resolveDefaultInstallRoot(context, runtime);
      const command = resolveUpdateCliCommand(
        args.command,
        args.positional,
        args.flags,
        defaultInstallRoot,
      );
      if (command === undefined) {
        printUsage(context.identity);
        return 2;
      }
      const targetInstallRoot = command.kind === "help" ? defaultInstallRoot : command.installRoot;
      return await runUpdateCliCommand({
        command,
        paths: runtime.paths,
        home: homedir(),
        platform: process.platform,
        arch: process.arch,
        currentVersion: context.version,
        environment: context.environment,
        interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
        ask: terminalQuestion(),
        stdout: process.stdout,
        stderr: process.stderr,
        isDesktopServiceActive: () => isDesktopServiceActiveForPlatform(context),
        openSession: () =>
          runtime.platform === "win32"
            ? openWindowsUpdateSession(runtime.host)
            : openCommandSession(context, { startHost: false }),
        proveNoOwner: async () => {
          const control =
            runtime.platform === "win32"
              ? createWindowsHostLifecycleControl(runtime.host)
              : createLocalHostLifecycleControl(runtime.paths);
          return (await control.proveNoOwner?.()) === true;
        },
        ports: createHeadlessUpgradePortsForRuntime(runtime, context, targetInstallRoot),
      });
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      return 1;
    }
  }
  if (args.command === "doctor") {
    try {
      const runtime = resolveHeadlessCliRuntime(context);
      const command = resolveDoctorCliCommand(args.positional, args.flags, {
        installRoot: resolveDefaultInstallRoot(context, runtime),
        binDir: join(homedir(), ".local", "bin"),
      });
      if (command === undefined) {
        printUsage(context.identity);
        return 2;
      }
      return await runDoctorCliCommand({
        command,
        paths: runtime.paths,
        home: homedir(),
        platform: process.platform,
        arch: process.arch,
        interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
        stdout: process.stdout,
        stderr: process.stderr,
        isDesktopServiceActive: () => isDesktopServiceActiveForPlatform(context),
        rewriteUserService: async () => {
          const manager =
            runtime.platform === "win32"
              ? createWindowsTaskForRoot(runtime.host, context, command.installRoot)
              : createUserServiceManager({ paths: runtime.paths, uid: runtime.paths.uid });
          await manager.install();
        },
      });
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      return 1;
    }
  }
  if (args.command === "host") {
    const command = resolveRemoteHostCliCommand(args.positional, args.flags);
    if (command === undefined) {
      return invalidHostCommand(args.flags, process.stdout, process.stderr);
    }
    const paths = resolveCliHostRuntimePaths(context);
    return await runRemoteHostCliCommand({
      command,
      configDirectory: paths.configDirectory,
      ask: process.stdout.isTTY === true ? terminalQuestion() : undefined,
      stdout: process.stdout,
      stderr: process.stderr,
      connect: (host) => openAuthenticatedRemoteHostPort({ host }),
    });
  }
  if (args.command === "logs" && args.positional.length === 0) {
    const logs = parseLogOptions(args.flags);
    if (logs === undefined) {
      printUsage(context.identity);
      return 1;
    }
    const followAbortController = logs.follow === true ? new AbortController() : undefined;
    const stopFollowing = () => followAbortController?.abort();
    if (followAbortController !== undefined) {
      process.once("SIGINT", stopFollowing);
      process.once("SIGTERM", stopFollowing);
    }
    try {
      await runServerLifecycleCommand({
        action: "logs",
        ...lifecycleHostDependencies(context),
        stdout: process.stdout,
        logs,
        ...(followAbortController === undefined ? {} : { signal: followAbortController.signal }),
      });
      return 0;
    } finally {
      if (followAbortController !== undefined) {
        process.removeListener("SIGINT", stopFollowing);
        process.removeListener("SIGTERM", stopFollowing);
      }
    }
  }
  if (
    args.command === "restart" &&
    args.positional.length === 0 &&
    Object.keys(args.flags).length === 0
  ) {
    const report = await runServerLifecycleCommand({
      action: "restart",
      ...lifecycleHostDependencies(context),
      stdout: process.stdout,
    });
    return report.state === "ready" ? 0 : 1;
  }
  if (args.command === "uninstall" && args.positional.length === 0) {
    try {
      const runtime = resolveHeadlessCliRuntime(context);
      const installRoot =
        typeof args.flags["install-root"] === "string"
          ? args.flags["install-root"]
          : resolveDefaultInstallRoot(context, runtime);
      const dataDirectory =
        typeof args.flags["data-dir"] === "string"
          ? args.flags["data-dir"]
          : runtime.paths.dataDirectory;
      const removeData = args.flags["remove-data"] === true;
      const confirmation = typeof args.flags.confirm === "string" ? args.flags.confirm : undefined;
      if (removeData && confirmation === undefined) {
        process.stderr.write("Removing user data requires --confirm <exact-data-dir>.\n");
        return 2;
      }
      if (
        args.flags.yes !== true &&
        !(process.stdin.isTTY === true && process.stdout.isTTY === true)
      ) {
        process.stderr.write(
          "Pass --yes to uninstall non-interactively (user data is preserved unless --remove-data --confirm <path> is passed).\n",
        );
        return 2;
      }
      return await runOwnedHeadlessUninstall({
        installRoot,
        dataDirectory,
        removeData,
        ...(confirmation === undefined ? {} : { confirmation }),
        home: homedir(),
        platform: process.platform,
        arch: process.arch,
        manager:
          runtime.platform === "win32"
            ? createWindowsTaskForRoot(runtime.host, context, installRoot)
            : createUserServiceManager({ paths: runtime.paths, uid: runtime.paths.uid }),
        isDesktopServiceActive: () => isDesktopServiceActiveForPlatform(context),
        removeArtifact: () =>
          runHeadlessArtifactCliCommand({
            command: {
              action: "uninstall",
              installRoot,
              dataDirectory,
              removeData,
              ...(confirmation === undefined ? {} : { confirmation }),
            },
            runtime: { platform: process.platform, arch: process.arch, wireVersion: "1" },
            dataDirectory: runtime.paths.dataDirectory,
            stateDirectory: runtime.paths.stateDirectory,
            ports: createHeadlessUpgradePortsForRuntime(runtime, context, installRoot),
            stdout: process.stdout,
            stderr: process.stderr,
          }),
        stderr: process.stderr,
      });
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      return 1;
    }
  }
  if (args.command === "status") {
    const portFlag = parseOptionalPortFlag(args.flags.port);
    if (portFlag === "invalid") {
      printUsage(context.identity);
      return 1;
    }
    const runtime = resolveHeadlessCliRuntime(context);
    const installRoot = resolveDefaultInstallRoot(context, runtime);
    const installation = await resolveInstallation({ installRoot }).catch(() => undefined);
    const report = await runStatusCommand({
      hostname: typeof args.flags.hostname === "string" ? args.flags.hostname : undefined,
      port: resolveStatusPort(portFlag, context),
      json: args.flags.json === true,
      owner: installation?.owner,
      selectedVersion: installation?.selectedVersion,
    });
    return report.status === "ready" ? 0 : 1;
  }
  printUsage(context.identity);
  return 1;
}

function resolveStatusPort(portFlag: number | undefined, context: CliContext): number | undefined {
  if (portFlag !== undefined) return portFlag;
  if (context.target.kind === "test-host") return context.target.serverPort;
  const envPort = parseOptionalPortFlag(context.environment.OCTANT_SERVER_PORT);
  return typeof envPort === "number" ? envPort : undefined;
}

/** Missing host programs are told once, up front, and never installed or fatal. */
function warnAboutLinuxHostTools(): void {
  const notice = formatMissingLinuxHostTools(missingLinuxHostTools());
  if (notice !== undefined) process.stderr.write(notice);
}

function isNotRunning(reason: string): boolean {
  return reason.startsWith("Octant is not running");
}

/** Starts the host the way `octant server start` does; the message says why it could not. */
async function startHostForCommand(context: CliContext): Promise<string | undefined> {
  try {
    const paths = resolveCliHostRuntimePaths(context);
    const report = await runServerLifecycleCommand({
      action: "start",
      paths,
      policyStore: new ServicePolicyStore({ path: paths.servicePolicyPath }),
      stdout: { write: () => undefined },
    });
    return report.state === "ready" ? undefined : report.message;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function withLocalControlSession(
  context: CliContext,
  run: (session: OpenedLocalControlSession) => Promise<number>,
  options: { readonly startHost?: boolean } = {},
): Promise<number> {
  const session = await openCommandSession(context, options);
  if (session.kind === "refuses") {
    process.stderr.write(`${session.reason}\n`);
    return 1;
  }
  try {
    return await run(session);
  } finally {
    await session.close();
  }
}

/**
 * One local control session on this CLI's host, starting the host first when
 * asked and allowed. The refusal says why in the CLI's own words.
 */
async function openCommandSession(
  context: CliContext,
  options: { readonly startHost?: boolean } = {},
): Promise<LocalControlSession> {
  const host = { env: context.environment, platform: process.platform, home: homedir() };
  let session = await openLocalControlSession({ host });
  if (
    session.kind === "refuses" &&
    options.startHost === true &&
    context.mayStartHost &&
    isNotRunning(session.reason)
  ) {
    // The same start `octant server start` performs, then a short wait for
    // the host to write its local control files.
    process.stderr.write("Octant is not running here; starting it…\n");
    const started = await startHostForCommand(context);
    if (started !== undefined) return { kind: "refuses", reason: started };
    for (let attempt = 0; attempt < 40 && session.kind === "refuses"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      session = await openLocalControlSession({ host });
    }
  }
  // `octant-nightly` names the host it attaches to and never offers to
  // start one; `octant` keeps its own wording.
  if (session.kind === "refuses" && !context.mayStartHost && isNotRunning(session.reason)) {
    return { ...session, reason: hostNotRunningMessage(context.identity, context.target) };
  }
  return session;
}

/** Runs `server start` from `<install-root>/current`, so the service records that copy. */
function startInstalledHost(installRoot: string, quiet = false): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(join(installRoot, "current", "bin", "octant"), ["server", "start"], {
      stdio: quiet ? ["inherit", "ignore", "inherit"] : "inherit",
      env: { ...process.env, OCTANT_INSTALL_ROOT: installRoot },
    });
    child.once("error", (error) => {
      process.stderr.write(`${error.message}\n`);
      resolve(1);
    });
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

/** The host half of `--pair`, once the service is running. */
async function runPairFlow(context: CliContext, options: ServerPairingOptions): Promise<number> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  // Closing the input without an answer ends the question rather than hanging it.
  const closed = new Promise<undefined>((resolve) =>
    prompt.once("close", () => resolve(undefined)),
  );
  try {
    return await withLocalControlSession(
      context,
      (session) =>
        runServerPairing({
          options,
          session,
          stdout: process.stdout,
          stderr: process.stderr,
          networkInterfaces,
          ask: (question) => Promise.race([prompt.question(question), closed]),
        }),
      { startHost: true },
    );
  } finally {
    prompt.close();
  }
}

/** `octant hub`: questions need a terminal; the administrator step runs only when asked for. */
async function runHubFlow(context: CliContext, command: HubCliCommand): Promise<number> {
  const paths = resolveCliHostRuntimePaths(context);
  const uid = process.getuid?.() ?? 0;
  const serviceOptions = { paths, uid };
  const prompt =
    process.stdin.isTTY === true
      ? createInterface({ input: process.stdin, output: process.stdout })
      : undefined;
  const closed =
    prompt === undefined
      ? undefined
      : new Promise<undefined>((resolve) => prompt.once("close", () => resolve(undefined)));
  try {
    let bootService: HubBootService | undefined;
    let loginService: UserServiceManager | undefined;
    // A boot or login service records the command that writes it as the host
    // to run, so only `octant`, which owns its host, ever plans one.
    if (context.mayStartHost && process.platform === "linux") {
      bootService = createHubBootService({ ...serviceOptions, userName: userInfo().username });
      loginService = createUserServiceManager(serviceOptions);
    } else if (context.mayStartHost && process.platform === "darwin") {
      loginService = createUserServiceManager(serviceOptions);
    }
    return await withLocalControlSession(context, (session) =>
      runHubCliCommand({
        command,
        session,
        stdin: process.stdin,
        stdout: process.stdout,
        stderr: process.stderr,
        platform: process.platform,
        ...(bootService === undefined ? {} : { bootService }),
        loginService: {
          install: async () => await loginService?.install(),
          enable: async () => await loginService?.enable(),
        },
        administrator: administratorRunner,
        diskEncryption: () =>
          readDiskEncryption({
            platform: process.platform,
            dataDirectory: paths.dataDirectory,
            runner: nodeServiceCommandRunner,
          }),
        ...(prompt === undefined || closed === undefined
          ? {}
          : { ask: (question: string) => Promise.race([prompt.question(question), closed]) }),
      }),
    );
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  } finally {
    prompt?.close();
  }
}

/** Runs an administrator command with the terminal attached, so the password prompt works. */
const administratorRunner: ServiceCommandRunner = {
  run: (command, args) =>
    new Promise((resolve, reject) => {
      const child = spawn(command, [...args], { stdio: "inherit" });
      child.once("error", reject);
      child.once("exit", (code) =>
        code === 0 ? resolve({ stdout: "", stderr: "" }) : reject(new Error(`exit ${code}`)),
      );
    }),
};

/**
 * Asks one question on the terminal; undefined when no terminal can answer.
 * The prompt opens only for the one question and closes at once: a reader
 * left on stdin while a provider's sign-in owns the terminal would take the
 * code the person pastes for it (reproduced under a PTY).
 */
function terminalQuestion(): ((question: string) => Promise<string | undefined>) | undefined {
  if (process.stdin.isTTY !== true) return undefined;
  return async (question) => {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const closed = new Promise<undefined>((resolve) =>
      prompt.once("close", () => resolve(undefined)),
    );
    try {
      return await Promise.race([prompt.question(question), closed]);
    } finally {
      prompt.close();
    }
  };
}

/** `octant account`: a question needs a terminal; sign-in runs the provider's CLI on it. */
async function runAccountFlow(context: CliContext, command: AccountCliCommand): Promise<number> {
  return await withLocalControlSession(context, (session) =>
    runAccountCliCommand({
      command,
      session,
      ask: terminalQuestion(),
      run: (binary, args, env) =>
        new Promise((resolve, reject) => {
          const child = spawn(binary, [...args], { stdio: "inherit", env });
          child.once("error", reject);
          child.once("exit", (code) => resolve(code ?? 1));
        }),
      env: process.env,
      stdout: process.stdout,
      stderr: process.stderr,
    }),
  );
}

/** `octant provider sign-in`: the terms question needs a terminal; the code does not. */
async function runProviderSignInFlow(
  context: CliContext,
  command: ProviderSignInCliCommand,
): Promise<number> {
  const interactive = process.stdin.isTTY === true;
  const prompt = interactive
    ? createInterface({ input: process.stdin, output: process.stdout })
    : undefined;
  const closed =
    prompt === undefined
      ? undefined
      : new Promise<undefined>((resolve) => prompt.once("close", () => resolve(undefined)));
  try {
    return await withLocalControlSession(context, (session) =>
      runProviderSignInCliCommand({
        command,
        session,
        ask:
          prompt === undefined || closed === undefined
            ? undefined
            : (question) => Promise.race([prompt.question(question), closed]),
        stdout: process.stdout,
        stderr: process.stderr,
      }),
    );
  } finally {
    prompt?.close();
  }
}

/** Where the lifecycle command finds its host: the native Windows profile, or the POSIX paths. */
function lifecycleHostDependencies(context: CliContext) {
  if (process.platform === "win32") {
    const host = openWindowsCliHost({ env: context.environment });
    if (host.status === "refused") throw new Error(host.message);
    const serviceManager = createWindowsCliServiceManager(host, { env: context.environment });
    return {
      policyStore: windowsLogonEntryPolicy(serviceManager),
      serviceManager,
      control: createWindowsHostLifecycleControl(host),
    };
  }
  const paths = resolveCliHostRuntimePaths(context);
  return { paths, policyStore: new ServicePolicyStore({ path: paths.servicePolicyPath }) };
}

type HeadlessCliRuntime =
  | {
      readonly platform: "posix";
      readonly paths: ReturnType<typeof resolveHostRuntimePaths>;
    }
  | {
      readonly platform: "win32";
      readonly host: WindowsCliHost;
      readonly paths: WindowsCliHost["paths"];
    };

/** Resolves headless host paths without manufacturing POSIX runtime paths on Windows. */
function resolveHeadlessCliRuntime(context: CliContext): HeadlessCliRuntime {
  if (process.platform === "win32") {
    const host = openWindowsCliHost({ env: context.environment });
    if (host.status === "refused") throw new Error(host.message);
    return { platform: "win32", host, paths: host.paths };
  }
  return { platform: "posix", paths: resolveCliHostRuntimePaths(context) };
}

function createWindowsTaskForRoot(
  host: WindowsCliHost,
  context: CliContext,
  installRoot: string,
): UserServiceManager {
  const username = userInfo().username;
  return createWindowsHeadlessTaskManager({
    systemRoot: context.environment.SystemRoot ?? "C:\\Windows",
    taskName: windowsHeadlessTaskName(username),
    userId:
      context.environment.USERDOMAIN !== undefined && context.environment.USERDOMAIN !== ""
        ? `${context.environment.USERDOMAIN}\\${username}`
        : username,
    command: join(installRoot, "current", "lib", "runtime", "bun.exe"),
    args: [join(installRoot, "current", "bin", "octant.mjs"), "server", "run"],
    workingDirectory: join(installRoot, "current"),
    owner: createWindowsHostOwnerPort(host),
  });
}

function createHeadlessUpgradePortsForRuntime(
  runtime: HeadlessCliRuntime,
  context: CliContext,
  installRoot: string,
) {
  if (runtime.platform === "win32") {
    return createWindowsHeadlessUpgradePorts({
      host: runtime.host,
      env: context.environment,
      installRoot,
      username: userInfo().username,
    });
  }
  return createHostHeadlessUpgradePorts(runtime.paths);
}

function isDesktopServiceActiveForPlatform(context: CliContext): Promise<boolean> {
  if (process.platform === "win32") {
    return windowsDesktopLogonConflict({
      systemRoot: context.environment.SystemRoot ?? "C:\\Windows",
    });
  }
  return installedUserServiceIsDesktop({ home: homedir(), platform: process.platform });
}

function resolveCliHostRuntimePaths(context: CliContext) {
  return resolveHostRuntimePaths({
    env: context.environment,
    platform: process.platform,
    home: homedir(),
    temporaryDirectory: tmpdir(),
    uid: process.getuid?.() ?? 0,
  });
}

/**
 * Resolves the installation root for CLI management commands. Prefers an
 * explicit `OCTANT_INSTALL_ROOT`, then derives the root from the installed
 * launcher or artifact path (so `/usr/bin/octant` -> `/opt/octant-headless`
 * and Windows installs resolve their own `installation.json` without extra
 * environment variables), and finally falls back to the per-user default.
 */
function resolveDefaultInstallRoot(context: CliContext, runtime: HeadlessCliRuntime): string {
  const fromEnv = context.environment.OCTANT_INSTALL_ROOT;
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  const launcher = context.environment.OCTANT_CLI_LAUNCHER;
  const fromLauncher = launcher === undefined ? undefined : deriveInstallRootFromLauncher(launcher);
  if (fromLauncher !== undefined) return fromLauncher;
  const artifact = context.environment.OCTANT_ARTIFACT_ROOT;
  const fromArtifact =
    artifact === undefined ? undefined : deriveInstallRootFromArtifactRoot(artifact);
  if (fromArtifact !== undefined) return fromArtifact;
  if (runtime.platform === "win32") {
    return defaultWindowsHeadlessInstallRootFromProfile(runtime.paths, context.environment);
  }
  return join(runtime.paths.stateDirectory, "install");
}

/**
 * Each command after the tool's name. A `nightly` of null is `octant`'s alone:
 * `octant-nightly` never starts, stops, installs or upgrades a host, and never
 * writes a service that would run itself as Octant's host.
 */
const USAGE: ReadonlyArray<{ readonly octant: string; readonly nightly?: string | null }> = [
  {
    octant: "web [--no-open] [--dev] [--hostname <host>] [--port <port>]",
    nightly: "web [--no-open] [--hostname <host>] [--port <port>]",
  },
  { octant: "server status [--hostname <host>] [--port <port>]" },
  { octant: "server run [--port <port>]", nightly: null },
  {
    octant:
      "server start [--pair [--hostname <address>] [--port <port>] [--cert <path> --key <path>]]",
    nightly: null,
  },
  { octant: "server stop|restart|enable|disable", nightly: null },
  { octant: "server start --create-service", nightly: null },
  { octant: "server disable --remove-service", nightly: null },
  { octant: "server drain --wait <minutes 1-60> | --lift", nightly: null },
  { octant: "server logs [--since <ISO-8601>] [--limit <n>] [--follow]" },
  {
    octant:
      "server install --artifact <path> [--install-root <path>] [--self-built] [--pair [--hostname <address>] [--port <port>] [--cert <path> --key <path>]]",
    nightly: null,
  },
  {
    octant: "server upgrade --artifact <path> [--install-root <path>] [--self-built]",
    nightly: null,
  },
  {
    octant:
      "server uninstall [--install-root <path>] [--data-dir <path>] [--remove-data --confirm <exact-data-dir>]",
    nightly: null,
  },
  {
    octant:
      "agent [<prompt>] [--mode auto|chat|work|code] [--project <name>] [--thread <id>] [--prompt <text>] [--title <title>] [--model <model or endpoint/model>] [--access ask-first|accept-edits|auto|plan|full-access] [--full-access] [--sandbox] [--detach] [--last] [--json] [--plain] [--quiet] [--theme system|light|dark|octant]",
  },
  { octant: "agent status <thread-id> [--json]" },
  {
    octant:
      "agent mcp --connection <file> [--local]  (after agent-access join; --local for an MCP client on this computer)",
  },
  {
    octant:
      "agent-access create <name> --project <name>[,<name>] [--mode chat,work,code] [--access ask-first|accept-edits|auto|plan|full-access] [--threads own|project] [--allow-answers] [--models <id>,…] [--days <n>] [--direct] [--turns-per-day <n>] [--running-turns <n>] [--requests-per-minute <n>] [--json]",
  },
  { octant: "agent-access list|show <grant> [--json]" },
  { octant: "agent-access code|sign-in-code|rotate-key <grant>" },
  { octant: "agent-access confirm|remove-key <grant> <fingerprint>" },
  { octant: "agent-access revoke <grant> [--stop-turns]" },
  { octant: "agent-access join <code> [--out <file>] [--label <label>]" },
  { octant: "agent mcp  (an MCP server that lets other agents start and follow work here)" },
  { octant: "harness slots [--json]" },
  { octant: "harness session <thread-id> [--json]" },
  { octant: "harness agents <thread-id> [<n>|<id>] [--json]" },
  { octant: "diagnostics triage [--include builds,system,providers,crashes|none] [--report]" },
  { octant: "diagnostics export (--out <folder or .zip> | --list)" },
  { octant: "project add <path> [--type work|code] [--name <name>]" },
  { octant: "project remove <name>" },
  { octant: "project rename <name> <new name>" },
  { octant: "project access <name> full-access|approval-gated" },
  {
    octant:
      "settings access ask-first|accept-edits|auto|plan|full-access [--work]  (the default new threads start at, Code unless --work)",
  },
  {
    octant:
      "settings sandbox on|off [--work]  (whether new Full access threads keep the sandbox, Code unless --work; additional folder/network limits follow Settings > Permissions > Sandbox restrictions)",
  },
  { octant: "plugin install npm:<package>[@<version or range>]" },
  { octant: "plugin check-update <package>" },
  { octant: "plugin create <name> [--mcp-url <https address>]" },
  { octant: "plugin check <folder>" },
  { octant: "account list" },
  { octant: "account add claude|codex [--name <name>] [--no-sign-in]" },
  { octant: "account sign-in|status <account>" },
  { octant: "account remove <account> [--yes]" },
  { octant: "provider key set <instance> [--replace] [--stdin]" },
  { octant: "provider key status|remove <instance>" },
  { octant: "provider remove <instance>" },
  { octant: "provider sign-in <instance>" },
  { octant: "listener [status]" },
  {
    octant:
      "listener enable [--hostname <lan-or-tailscale-address> --port <port>] [--cert <path> --key <path>]",
  },
  {
    octant:
      "            bare enable reuses the saved settings, including a pasted certificate; with nothing saved it needs --hostname and --port",
  },
  { octant: "listener disable" },
  { octant: "listener prepare-key|cancel-key" },
  { octant: "listener activate-key --pin <prepared-new-pin>" },
  { octant: "pair [--source loopback|lan-private|tailscale]" },
  { octant: "pair requests" },
  { octant: "pair approve|deny <ticket-id>" },
  { octant: "auth list" },
  { octant: "auth revoke <device-id> | --all" },
  { octant: "auth status | pause | resume" },
  {
    octant: "up [--yes] [--local-only] [--pair [--hostname <addr>] [--port <port>]] [--json]",
    nightly: null,
  },
  {
    octant: "update [--check] [--yes] [--json] [--channel stable|preview|nightly] [--version <v>]",
    nightly: null,
  },
  { octant: "update (--pin [<v>] | --unpin) [--json]", nightly: null },
  { octant: "update policy [show | set --mode <mode> ...]", nightly: null },
  { octant: "update cleanup [--dry-run] [--yes] [--json]", nightly: null },
  { octant: "rollback [--to <v>] [--dry-run] [--yes] [--json]", nightly: null },
  { octant: "doctor [--fix [--yes] [--dry-run]] [--json]" },
  { octant: "logs [--since <ISO-8601>] [--limit <n>] [--follow]" },
  { octant: "restart", nightly: null },
  { octant: "uninstall [--yes] [--remove-data --confirm <exact-data-dir>]", nightly: null },
  {
    octant:
      "host list | (--id <host-id> | --fleet) status|check|update|policy|history|rollback|restart [--json]",
  },
  {
    octant: "status [--hostname <host>] [--port <port>] [--json]",
  },
  { octant: "mcp" },
  { octant: "setup on|off|status" },
  {
    octant:
      "setup offer <computer-id> update-channel stable|preview|candidate [--mirror <signed-feed.json>]",
  },
  { octant: "setup offer <computer-id> plugin <catalog-id> <entry-id> <sha256:digest>" },
  { octant: "setup offer <computer-id> agent-profile|model-endpoint|routine <fields.json>" },
  { octant: "setup apply <offer-id> [--project <project-id>] | dismiss|withdraw <offer-id>" },
  { octant: "connect sign-in <address> [--email <email> | --provider]" },
  { octant: "connect accept [<code>] | decline | start-over | put-back" },
  { octant: "connect status [--json] | reach on|off | sign-out" },
  {
    octant: `connect thread-settings on [--groups <list>]  (default ${DEFAULT_CONNECT_THREAD_GROUPS.join(",")}, choose from ${CONNECT_THREAD_GROUPS.join(",")})`,
  },
  { octant: "connect thread-settings off | use-here | use-connect" },
  { octant: "public on [--funnel [--port 443|10000]] | off | status | address <https-url>|clear" },
  { octant: "public fronts <tailscale-address>... | fronts --clear" },
  {
    octant:
      "public webhook create [--scheme standard-webhooks|github|stripe|hmac-sha256] [--label <name>] [--signature-header <name> [--signature-encoding hex|base64] [--signature-prefix <text>]] | list",
  },
  { octant: "public webhook rotate|remove|secret <endpoint-id>" },
  { octant: "public visitor on|off|list | stop <link-id>" },
  { octant: "public visitor share code|chat|work <thread-id> [--hours <1-168>]" },
  { octant: "public relay on|off|list | allow|forget <device-id>" },
  { octant: "hub --help  (manage an existing group)" },
];

const HUB_USAGE: typeof USAGE = [
  { octant: "hub status" },
  { octant: "hub disable [--remove-service]", nightly: "hub disable" },
  { octant: "hub certificate [--enable --acknowledge-transparency | --disable | --status]" },
  { octant: "hub grant [--items <list>|none]" },
  { octant: "hub leave" },
  { octant: "hub remove <member-id-or-name>" },
  { octant: "hub standby --clear" },
  { octant: "hub stand-in remove <member-id-or-name>" },
  { octant: "hub wake on|off" },
  { octant: "hub push on|off" },
  {
    octant:
      "hub public on [--port 443|10000] [--own-front] | off | status | standby on|off | address <https-url>|clear",
  },
  { octant: "hub public fronts <tailscale-address>... | fronts --clear" },
  {
    octant:
      "hub webhook create [--scheme standard-webhooks|github|stripe|hmac-sha256] [--label <name>] [--signature-header <name> [--signature-encoding hex|base64] [--signature-prefix <text>]] | list",
  },
  { octant: "hub webhook rotate|remove|secret <endpoint-id>" },
  { octant: "hub visitor on|off|list" },
  { octant: "hub visitor share code|chat|work <thread-id> [--hours <1-168>]" },
  { octant: "hub visitor stop <link-id>" },
  { octant: "hub relay on|off|list | allow|forget <device-id>" },
  { octant: "hub provision on|off" },
  { octant: "hub offer update-channel stable|preview|candidate [--mirror <signed-feed.json>]" },
  { octant: "hub offer plugin <catalog-id> <entry-id> <sha256:digest>" },
  { octant: "hub offer agent-profile|model-endpoint|routine <fields.json>" },
  { octant: "hub offer-withdraw <offer-id>" },
  { octant: "hub apply <offer-id> [--project <project-id>]" },
  { octant: "hub dismiss <offer-id>" },
  { octant: "hub auto-apply update-channel|plugin|agent-profile on|off" },
];

function printUsage(identity: DesktopIdentity, existingGroup = false): void {
  const lines = (existingGroup ? HUB_USAGE : USAGE).flatMap((entry) => {
    const line =
      identity.mayStartHost || entry.nightly === undefined ? entry.octant : entry.nightly;
    return line === null ? [] : [`  ${identity.commandName} ${line}`];
  });
  process.stdout.write(
    [
      `${identity.productName} CLI`,
      "",
      `Run \`${identity.commandName} pair\` on each computer you want to connect to directly.`,
      "",
      ...(existingGroup
        ? ["Existing group commands"]
        : [
            "Usage:",
            `  ${identity.commandName} [<prompt>] [agent flags]  (at a terminal: the agent in this folder)`,
          ]),
      ...lines,
      `  ${identity.commandName} --version`,
      "",
    ].join("\n"),
  );
  process.stdout.write("\n");
}

/** Reads the installed artifact manifest when packaged, else `OCTANT_CLI_VERSION` or `"development"`. */
function cliVersion(environment: Readonly<Record<string, string | undefined>>): string {
  return resolveInstalledCliVersion(import.meta.url, environment);
}

const WINDOWS_SERVER_ACTIONS = new Set([
  "start",
  "stop",
  "restart",
  "status",
  "enable",
  "disable",
  "logs",
  "run",
  "install",
  "upgrade",
  "rollback",
  "uninstall",
]);

const WINDOWS_HEADLESS_COMMANDS = new Set(["up", "update", "rollback", "uninstall", "doctor"]);

/**
 * On Windows the CLI reaches its host through the native profile and pipe,
 * serving the service commands, the foreground host, the web launcher, and
 * ordinary-user headless lifecycle management. Unsupported POSIX-only commands
 * still refuse by name rather than failing on a path they cannot resolve.
 */
export function refusesOnWindows(args: ParsedArgs): string | undefined {
  const supported =
    (args.command === "server" &&
      WINDOWS_SERVER_ACTIONS.has(args.positional[0] ?? "") &&
      !("pair" in args.flags)) ||
    WINDOWS_HEADLESS_COMMANDS.has(args.command) ||
    (args.command === "web" && Object.keys(args.flags).every((flag) => flag === "no-open"));
  if (supported) return undefined;
  return "This command is not available on Windows yet. On Windows, `octant server start|stop|restart|status|enable|disable|logs|run|install|upgrade|rollback|uninstall`, `octant up|update|rollback|uninstall|doctor`, and `octant web [--no-open]` are.";
}

const HOST_ADMINISTRATION_ACTIONS = new Set([
  "start",
  "stop",
  "restart",
  "enable",
  "disable",
  "run",
  "install",
  "upgrade",
  "rollback",
  "uninstall",
]);

/**
 * The commands that would start, stop, install or upgrade a host, or write a
 * login service that runs this tool as the host. `octant-nightly` refuses
 * them before anything runs, so it can never own or migrate Octant's data.
 */
function refusesHostAdministration(context: CliContext, args: ParsedArgs): string | undefined {
  if (context.mayStartHost) return undefined;
  const administers =
    (args.command === "server" && HOST_ADMINISTRATION_ACTIONS.has(args.positional[0] ?? "")) ||
    args.command === "up" ||
    args.command === "update" ||
    args.command === "rollback" ||
    args.command === "restart" ||
    args.command === "uninstall" ||
    (args.command === "doctor" && args.flags.fix === true) ||
    (args.command === "web" && args.flags.dev === true) ||
    (args.command === "hub" &&
      ((args.positional[0] === "enable" && "install-service" in args.flags) ||
        (args.positional[0] === "disable" && "remove-service" in args.flags)));
  const { commandName, productName } = context.identity;
  // Octant's login service is the only service these read, and it is not the
  // own host's: that host runs inside Nightly with no service of its own.
  if (
    !administers &&
    context.target.kind === "test-host" &&
    args.command === "server" &&
    (args.positional[0] === "logs" ||
      (args.positional[0] === "status" && !("hostname" in args.flags || "port" in args.flags)))
  )
    return `${productName}'s own host has no service. Use \`${commandName} status\` for its state; its log is ${context.environment.OCTANT_LOGS_DIR ?? "in the logs folder"}/service.log.`;
  if (!administers) return undefined;
  return context.target.kind === "test-host"
    ? `${commandName} never starts, stops, installs or upgrades a host. ${productName}'s own host starts and stops with ${productName}.`
    : `${commandName} never starts, stops, installs or upgrades a host. Manage Octant's host with \`octant\` or the Octant app.`;
}

export function hasInvalidLifecyclePositionals(
  command: string,
  positional: readonly string[],
): boolean {
  return command === "server" && isLifecycleAction(positional[0]) && positional.length !== 1;
}

function isLifecycleAction(value: string | undefined): value is ServerLifecycleAction {
  return (
    value === "start" ||
    value === "stop" ||
    value === "restart" ||
    value === "status" ||
    value === "enable" ||
    value === "disable" ||
    value === "logs"
  );
}

function parseLogOptions(
  flags: Readonly<Record<string, string | boolean>>,
): { readonly since?: string; readonly limit?: number; readonly follow?: boolean } | undefined {
  for (const name of Object.keys(flags)) {
    if (name !== "since" && name !== "limit" && name !== "follow") return undefined;
  }
  if (flags.since !== undefined && typeof flags.since !== "string") return undefined;
  const rawLimit = flags.limit;
  if (rawLimit !== undefined && (typeof rawLimit !== "string" || !/^\d+$/.test(rawLimit))) {
    return undefined;
  }
  const limit = rawLimit === undefined ? undefined : Number(rawLimit);
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000)) {
    return undefined;
  }
  return {
    ...(typeof flags.since === "string" ? { since: flags.since } : {}),
    ...(limit === undefined ? {} : { limit }),
    ...(flags.follow === true ? { follow: true } : {}),
  };
}
