import {
  AGENT_PLUGINS_PLUGIN_SCHEMA,
  mapAgentPluginsMcpServerToLaunchSpec,
  validateAgentPluginsMcpDocument,
  type AgentPluginsMcpLaunchSpec,
  type AgentPluginsTransport,
} from "@octant/plugin-host/agent-plugins";
import { isSameOrInside, windowsGuardPath } from "@octant/domain/secret-guard-policy";
import { windowsNativePath } from "@octant/domain/windows-confinement-policy";
import { lstat, mkdir } from "node:fs/promises";
import { isAbsolute, join, relative, win32 } from "node:path";
import {
  makeProcessConfinementLive,
  ProcessConfinementError,
  type ConfinedProcessLaunch,
  type ProcessConfinementPrepareInput,
} from "../process/seatbeltProfile";
import type { WindowsConfinementOptions } from "../process/windowsConfinement";

export interface AgentPluginMcpRuntimeOptions {
  /** Absolute filesystem-resolved plugin package root. */
  readonly pluginRoot: string;
  /**
   * Absolute parent directory for per-plugin persistent data.
   * A dedicated subdirectory is created/reused per plugin identity.
   */
  readonly pluginDataRoot: string;
  /** Stable plugin identity used for the PLUGIN_DATA directory name. */
  readonly pluginIdentity: string;
  readonly baseEnv?: Readonly<Record<string, string>>;
  readonly supportedTransports?: ReadonlySet<AgentPluginsTransport>;
  readonly allowAbsoluteStdioCommand?: boolean;
}

export interface AgentPluginMcpRuntimePlan {
  readonly PLUGIN_ROOT: string;
  readonly PLUGIN_DATA: string;
  readonly launches: ReadonlyArray<AgentPluginsMcpLaunchSpec>;
  readonly skipped: ReadonlyArray<{ readonly name: string; readonly reason: string }>;
}

/**
 * Ensure PLUGIN_DATA exists and map each validated MCP server into a launch or
 * connect specification. Callers own process supervision and MCP wire protocol.
 */
export async function prepareAgentPluginMcpRuntime(
  mcpJson: unknown,
  options: AgentPluginMcpRuntimeOptions,
): Promise<AgentPluginMcpRuntimePlan> {
  if (!isAbsolute(options.pluginRoot) || !isAbsolute(options.pluginDataRoot)) {
    throw new Error("PLUGIN_ROOT and PLUGIN_DATA roots must be absolute paths.");
  }
  const pluginData = join(options.pluginDataRoot, sanitizeIdentity(options.pluginIdentity));
  await mkdir(pluginData, { recursive: true });

  const document = validateAgentPluginsMcpDocument(mcpJson, {
    pluginSchema: AGENT_PLUGINS_PLUGIN_SCHEMA,
    ...(options.supportedTransports === undefined
      ? {}
      : { supportedTransports: options.supportedTransports }),
    ...(options.allowAbsoluteStdioCommand === true ? { allowAbsoluteStdioCommand: true } : {}),
  });
  if (document.topLevelInvalid) {
    return {
      PLUGIN_ROOT: options.pluginRoot,
      PLUGIN_DATA: pluginData,
      launches: [],
      skipped: [{ name: "*", reason: "mcp.json top-level validation failed" }],
    };
  }

  const variables = {
    PLUGIN_ROOT: options.pluginRoot,
    PLUGIN_DATA: pluginData,
  };
  const launches: AgentPluginsMcpLaunchSpec[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];

  for (const server of document.servers) {
    try {
      const launch = mapAgentPluginsMcpServerToLaunchSpec(
        server,
        variables,
        options.baseEnv ?? {},
        options.allowAbsoluteStdioCommand === true
          ? { allowAbsoluteStdioCommand: true }
          : undefined,
      );
      if (launch.transport === "stdio" && isContainedPath(pluginData, launch.cwd)) {
        await ensureContainedDirectory(pluginData, launch.cwd);
      }
      launches.push(launch);
    } catch (error) {
      skipped.push({
        name: server.name,
        reason: error instanceof Error ? error.message : "MCP server mapping failed",
      });
    }
  }

  return {
    PLUGIN_ROOT: options.pluginRoot,
    PLUGIN_DATA: pluginData,
    launches,
    skipped,
  };
}

function isContainedPath(root: string, candidate: string): boolean {
  const child = relative(root, candidate);
  return (
    child === "" ||
    (!isAbsolute(child) && !child.split(/[\\/]/).some((segment) => segment === ".."))
  );
}

async function ensureContainedDirectory(root: string, candidate: string): Promise<void> {
  if (!isContainedPath(root, candidate)) {
    throw new Error("MCP working directory escapes PLUGIN_DATA.");
  }
  const segments = relative(root, candidate).split(/[\\/]/).filter(Boolean);
  let current = root;
  for (const segment of ["", ...segments]) {
    if (segment !== "") current = join(current, segment);
    let entry;
    try {
      entry = await lstat(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await mkdir(current);
      entry = await lstat(current);
    }
    if (entry.isSymbolicLink()) {
      throw new Error("MCP working directory must not traverse a symlink.");
    }
    if (!entry.isDirectory()) {
      throw new Error("MCP working directory path is not a directory.");
    }
  }
}

function sanitizeIdentity(value: string): string {
  const sanitized = value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 128);
  return sanitized.length === 0 ? "plugin" : sanitized;
}

const WINDOWS_EXTENSION_STRIPPED_ENV_KEYS = new Set([
  "APPDATA",
  "BASH_ENV",
  "BUN_OPTIONS",
  "COMSPEC",
  "ELECTRON_NO_ASAR",
  "ELECTRON_RUN_AS_NODE",
  "ENV",
  "HOME",
  "HOMEDRIVE",
  "HOMEPATH",
  "IFS",
  "LOCALAPPDATA",
  "NODE_EXTRA_CA_CERTS",
  "NODE_OPTIONS",
  "PATH",
  "PERL5LIB",
  "PERL5OPT",
  "PYTHONPATH",
  "PYTHONSTARTUP",
  "RUBYOPT",
  "SYSTEMDRIVE",
  "SYSTEMROOT",
  "TEMP",
  "TMP",
  "TMPDIR",
  "USERPROFILE",
  "WINDIR",
]);

function isStrippedWindowsExtensionEnvKey(key: string): boolean {
  const upper = key.toUpperCase();
  return (
    WINDOWS_EXTENSION_STRIPPED_ENV_KEYS.has(upper) ||
    upper.startsWith("OCTANT_") ||
    upper.startsWith("LD_") ||
    upper.startsWith("DYLD_")
  );
}

function readCaseInsensitiveEnv(
  environment: Readonly<Record<string, string | undefined>>,
  target: string,
): string | undefined {
  const upperTarget = target.toUpperCase();
  for (const [key, value] of Object.entries(environment)) {
    if (key.toUpperCase() === upperTarget && value !== undefined && value !== "") {
      return value;
    }
  }
  return undefined;
}

function resolveWindowsSystemRoot(
  hostEnvironment: Readonly<Record<string, string | undefined>>,
): string {
  const raw = readCaseInsensitiveEnv(hostEnvironment, "SystemRoot");
  if (raw === undefined) return "C:\\Windows";
  const normalized = windowsNativePath(raw);
  if (normalized === undefined) {
    throw new ProcessConfinementError(
      "invalid-configuration",
      "Windows confinement requires a drive-absolute SystemRoot path.",
    );
  }
  return normalized;
}

/**
 * Closed set of approved Windows host executable directories for bare stdio MCP
 * command resolution (System32 and standard Node.js install locations). Never
 * reads an arbitrary user PATH to discover executables.
 */
export function approvedWindowsMcpHostDirectories(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): ReadonlyArray<string> {
  const candidates: string[] = [];
  const systemRoot = readCaseInsensitiveEnv(environment, "SystemRoot") ?? "C:\\Windows";
  const programFiles = readCaseInsensitiveEnv(environment, "ProgramFiles") ?? "C:\\Program Files";
  const programFilesX86 = readCaseInsensitiveEnv(environment, "ProgramFiles(x86)");
  for (const raw of [
    win32.join(systemRoot, "System32"),
    win32.join(programFiles, "nodejs"),
    ...(programFilesX86 === undefined ? [] : [win32.join(programFilesX86, "nodejs")]),
  ]) {
    const normalized = windowsNativePath(raw);
    if (normalized !== undefined) candidates.push(normalized);
  }
  const seen = new Set<string>();
  return candidates.filter((entry) => {
    const folded = entry.toLowerCase();
    if (seen.has(folded)) return false;
    seen.add(folded);
    return true;
  });
}

/**
 * Minimal stripped environment for any confined Windows executable extension.
 * Never inherits ambient host secrets, provider keys, or user profile paths;
 * points TEMP, TMP, HOME, and USERPROFILE exclusively into granted directories.
 */
export function buildWindowsExtensionBaseEnvironment(input: {
  readonly temporaryDirectory: string;
  readonly homeDirectory?: string;
  readonly hostEnvironment?: Readonly<Record<string, string | undefined>>;
  readonly electronRunAsNode?: boolean;
}): Readonly<Record<string, string>> {
  const temporary = windowsNativePath(input.temporaryDirectory);
  if (temporary === undefined) {
    throw new ProcessConfinementError(
      "invalid-configuration",
      "Windows extension confinement needs a drive-absolute temporary directory.",
    );
  }
  const home =
    input.homeDirectory === undefined ? temporary : windowsNativePath(input.homeDirectory);
  if (home === undefined) {
    throw new ProcessConfinementError(
      "invalid-configuration",
      "Windows extension confinement needs a drive-absolute home directory.",
    );
  }
  const systemRoot = resolveWindowsSystemRoot(input.hostEnvironment ?? process.env);
  return {
    SYSTEMROOT: systemRoot,
    WINDIR: systemRoot,
    PATH: `${systemRoot}\\System32;${systemRoot}`,
    TEMP: temporary,
    TMP: temporary,
    HOME: home,
    USERPROFILE: home,
    ...(input.electronRunAsNode === true ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
  };
}

/**
 * Builds the stripped Windows environment for a confined plugin MCP server:
 * starts from {@link buildWindowsExtensionBaseEnvironment} (no host secrets),
 * merges only safe declared plugin variables (such as `PLUGIN_ROOT`,
 * `PLUGIN_DATA`, and explicitly configured plugin variables), and always lets
 * Octant's system and temp/home paths win last.
 */
export function buildWindowsMcpEnvironment(input: {
  readonly temporaryDirectory: string;
  readonly pluginData?: string;
  readonly declaredEnv?: Readonly<Record<string, string>>;
  readonly hostEnvironment?: Readonly<Record<string, string | undefined>>;
}): Readonly<Record<string, string>> {
  const base = buildWindowsExtensionBaseEnvironment({
    temporaryDirectory: input.temporaryDirectory,
    ...(input.pluginData === undefined ? {} : { homeDirectory: input.pluginData }),
    ...(input.hostEnvironment === undefined ? {} : { hostEnvironment: input.hostEnvironment }),
  });
  const merged: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.declaredEnv ?? {})) {
    if (isStrippedWindowsExtensionEnvKey(key) || value.includes("\0")) continue;
    merged[key] = value;
  }
  return { ...merged, ...base };
}

export interface WindowsMcpConfinementInput {
  readonly executable: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly allowRead: ReadonlyArray<string>;
  readonly allowWrite: ReadonlyArray<string>;
  readonly temporaryDirectory: string;
  readonly allowNetwork: boolean;
  readonly allowLoopbackPorts?: ReadonlyArray<number>;
}

/**
 * Builds the shared confinement input for a Windows stdio plugin MCP server.
 *
 * Refuses non-`.exe` binaries, loopback egress proxies (AppContainer cannot
 * reach host loopback without an admin exemption, and network must never widen
 * to open internet), and any writable grant overlapping a read-only plugin
 * bundle root. Network capabilities stay empty unless `allowNetwork` is true.
 */
export function buildWindowsMcpConfinementInput(
  input: WindowsMcpConfinementInput,
): ProcessConfinementPrepareInput {
  if ((input.allowLoopbackPorts ?? []).length > 0) {
    throw new ProcessConfinementError(
      "incompatible",
      "Windows AppContainer confinement does not support host loopback egress proxies for MCP servers.",
    );
  }
  const executable = windowsNativePath(input.executable);
  if (executable === undefined || !/\.exe$/iu.test(executable)) {
    throw new ProcessConfinementError(
      "incompatible",
      "Windows confinement starts only a .exe program; scripts and .cmd shims are not launched.",
    );
  }
  const cwd = windowsNativePath(input.cwd);
  const temporaryDirectory = windowsNativePath(input.temporaryDirectory);
  if (cwd === undefined || temporaryDirectory === undefined) {
    throw new ProcessConfinementError(
      "invalid-configuration",
      "Windows MCP confinement requires drive-absolute working and temporary directories.",
    );
  }
  const allowWrite = normalizeWindowsPathList(input.allowWrite, "write root");
  const allowRead = normalizeWindowsPathList(input.allowRead, "read root");
  const writableForms = [temporaryDirectory, ...allowWrite]
    .map((path) => windowsGuardPath(path))
    .filter((form): form is string => form !== undefined);
  const isUnderWritable = (path: string): boolean => {
    const form = windowsGuardPath(path);
    return form !== undefined && writableForms.some((writable) => isSameOrInside(form, writable));
  };
  const writeBoundRoot = isUnderWritable(cwd);
  return {
    executable,
    args: [...input.args],
    boundRoot: cwd,
    writeBoundRoot,
    temporaryDirectory,
    additionalWriteRoots: allowWrite,
    readRoots: allowRead,
    ...(allowRead.length === 0 ? {} : { explicitReadOnlyRoots: allowRead }),
    networkEgress: input.allowNetwork ? "allow" : "none",
    allowProcessExec: true,
    allowProcessFork: true,
    ownAccountAccess: "none",
  };
}

/**
 * Prepares a Windows AppContainer + kill-on-close Job Object launch for a
 * plugin MCP server. Fails closed when `windowsConfinement` is absent.
 */
export function prepareWindowsMcpConfinedLaunch(
  input: WindowsMcpConfinementInput,
  windowsConfinement: WindowsConfinementOptions | undefined,
): ConfinedProcessLaunch {
  if (windowsConfinement === undefined) {
    throw new ProcessConfinementError(
      "incompatible",
      "Windows MCP confinement requires octant-windows-confine.exe.",
    );
  }
  const preparedInput = buildWindowsMcpConfinementInput(input);
  return makeProcessConfinementLive({
    platform: "win32",
    windowsConfinement,
  }).prepare(preparedInput);
}

function normalizeWindowsPathList(
  paths: ReadonlyArray<string>,
  label: string,
): ReadonlyArray<string> {
  const unique = new Map<string, string>();
  for (const path of paths) {
    const normalized = windowsNativePath(path);
    if (normalized === undefined) {
      throw new ProcessConfinementError(
        "invalid-configuration",
        `Windows MCP confinement requires drive-absolute ${label} paths.`,
      );
    }
    const folded = normalized.toLowerCase();
    if (!unique.has(folded)) unique.set(folded, normalized);
  }
  return [...unique.values()];
}
