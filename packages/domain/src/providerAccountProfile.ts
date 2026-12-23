import type { ProviderDriverKind, ProviderInstance, ProviderInstanceId } from "@octant/contracts";

export type IsolatedAcpSignInKind = "grok" | "kimi-code" | "devin" | "kilo";

/** Decided on the host. These logins need the probe sandbox to prevent opening
 * the host browser or using a shared credential store. Kilo can explicitly
 * select per-account file storage only on Linux. */
export function supportsIsolatedAcpSignIn(
  kind: ProviderDriverKind,
  platform: string,
): kind is IsolatedAcpSignInKind {
  if (kind === "kilo") return platform === "linux";
  return (
    (platform === "darwin" || platform === "linux") &&
    (kind === "grok" || kind === "kimi-code" || kind === "devin")
  );
}

/**
 * One CLI driver's account rules. An account is a provider instance with a
 * display name, an accent, an Octant-assigned provider-owned state directory,
 * and a sign-in command. Octant never reads, stores, or injects that
 * provider's credentials.
 *
 * Claude and Codex declare profiles. Other drivers stay single-account until
 * they declare one.
 */
export interface ProviderAccountProfile {
  readonly driverKind: ProviderDriverKind;
  readonly supportsMultipleAccounts: boolean;
  /** Environment variables that point the CLI at this account's state directory. */
  readonly stateDirectoryEnvVars: ReadonlyArray<string>;
  /** Default host directory name under $HOME, for example `.claude`. */
  readonly defaultHostDirectoryName: string;
  /**
   * Extra-account parent name under $HOME. Extra accounts use
   * `~/<this>/<instanceId>`, for example `~/.claude-accounts/<id>`.
   */
  readonly extraAccountsDirectoryName: string;
  readonly signInArgv: ReadonlyArray<string>;
  readonly statusArgv: ReadonlyArray<string>;
}

export const CLAUDE_ACCOUNT_PROFILE: ProviderAccountProfile = {
  driverKind: "claude",
  supportsMultipleAccounts: true,
  stateDirectoryEnvVars: ["CLAUDE_CONFIG_DIR", "CLAUDE_SECURESTORAGE_CONFIG_DIR"],
  defaultHostDirectoryName: ".claude",
  extraAccountsDirectoryName: ".claude-accounts",
  signInArgv: ["auth", "login"],
  statusArgv: ["auth", "status"],
};

export const CODEX_ACCOUNT_PROFILE: ProviderAccountProfile = {
  driverKind: "codex",
  supportsMultipleAccounts: true,
  stateDirectoryEnvVars: ["CODEX_HOME"],
  defaultHostDirectoryName: ".codex",
  extraAccountsDirectoryName: ".codex-accounts",
  signInArgv: ["login"],
  statusArgv: ["login", "status"],
};

const PROFILES: Readonly<Partial<Record<ProviderDriverKind, ProviderAccountProfile>>> = {
  claude: CLAUDE_ACCOUNT_PROFILE,
  codex: CODEX_ACCOUNT_PROFILE,
};

export function providerAccountProfile(
  driverKind: ProviderDriverKind,
): ProviderAccountProfile | undefined {
  return PROFILES[driverKind];
}

/** Closed accent set shared by every multi-account driver. */
export {
  CLAUDE_ACCOUNT_ACCENTS as PROVIDER_ACCOUNT_ACCENTS,
  type ClaudeAccountAccent as ProviderAccountAccent,
} from "@octant/contracts/providers";

export function assignedProviderAccountDirectory(
  profile: ProviderAccountProfile,
  homeDirectory: string,
  instanceId: ProviderInstanceId,
): string {
  const home = stripTrailingSlashes(homeDirectory.trim());
  if (!isPosixAbsolutePath(home)) {
    throw new Error("Account home must be an absolute directory.");
  }
  // Instance ids are client-chosen UUIDs and decode in either letter case. The
  // default macOS volume folds case, so two ids that differ only by case would
  // name one folder and share one login. Lower-casing gives them one leaf, and
  // the uniqueness check then refuses the second account.
  return `${home}/${profile.extraAccountsDirectoryName}/${String(instanceId).toLowerCase()}`;
}

export function defaultProviderAccountDirectory(
  profile: ProviderAccountProfile,
  homeDirectory: string,
): string {
  const home = stripTrailingSlashes(homeDirectory.trim());
  if (!isPosixAbsolutePath(home)) {
    throw new Error("Account home must be an absolute directory.");
  }
  return `${home}/${profile.defaultHostDirectoryName}`;
}

/** OpenCode signs in through the selected installation's own provider store. */
export function formatOpenCodeAuthCommand(binaryPath: string, action: "login" | "list"): string {
  return shellSingleQuote(binaryPath.trim()) + " auth " + action;
}

export function formatProviderAccountCommand(input: {
  readonly profile: ProviderAccountProfile;
  readonly binaryPath: string;
  readonly argv: ReadonlyArray<string>;
  readonly stateDirectory?: string;
}): string {
  const binary = shellSingleQuote(input.binaryPath.trim());
  const command = `${binary} ${input.argv.join(" ")}`;
  if (input.stateDirectory === undefined) return command;
  const directory = shellSingleQuote(input.stateDirectory);
  const prefix = input.profile.stateDirectoryEnvVars
    .map((name) => `${name}=${directory}`)
    .join(" ");
  return `${prefix} ${command}`;
}

/** Sign in through Google's CLI in the same home as every subsequent launch.
 * Keep the terminal's own environment intact and omit inherited credentials. */
export function formatAntigravitySignInCommand(binaryPath: string, accountHome: string): string {
  if (isPosixAbsolutePath(accountHome)) {
    const home = shellSingleQuote(accountHome);
    const gemini = shellSingleQuote(accountHome + "/.gemini");
    return [
      `(umask 077 && cd ${home} && env -i PATH="$PATH"`,
      `HOME=${home} USERPROFILE=${home} GEMINI_HOME=${gemini}`,
      "AGY_CLI_FORCE_FILE_TOKEN_STORAGE=true AGY_ACP_FORCE_FILE_STORAGE=1 AGY_CLI_DISABLE_AUTO_UPDATE=1",
      `${shellSingleQuote(binaryPath)} acp --login --disable-telemetry --gemini-dir ${gemini})`,
    ].join(" ");
  }
  // PowerShell. Keep the system locations the executable and browser need.
  const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
  return [
    "& { $p = New-Object System.Diagnostics.ProcessStartInfo",
    `$p.FileName=${quote(binaryPath)}`,
    `$p.WorkingDirectory=${quote(accountHome)}`,
    "$p.Arguments='acp --login --disable-telemetry'",
    "$p.UseShellExecute=$false",
    "$p.EnvironmentVariables.Clear()",
    "'Path','SystemRoot','TEMP','TMP','WINDIR' | ForEach-Object { $p.EnvironmentVariables[$_] = [Environment]::GetEnvironmentVariable($_) }",
    "$p.EnvironmentVariables['HOME']=$p.WorkingDirectory",
    "$p.EnvironmentVariables['USERPROFILE']=$p.WorkingDirectory",
    "$p.EnvironmentVariables['GEMINI_HOME']=(Join-Path $p.WorkingDirectory '.gemini')",
    "$p.EnvironmentVariables['AGY_CLI_FORCE_FILE_TOKEN_STORAGE']='true'",
    "$p.EnvironmentVariables['AGY_ACP_FORCE_FILE_STORAGE']='1'",
    "$p.EnvironmentVariables['AGY_CLI_DISABLE_AUTO_UPDATE']='1'",
    "[System.Diagnostics.Process]::Start($p).WaitForExit() }",
  ].join("; ");
}

/**
 * Sign in through an ACP agent's own CLI in the isolated home folder that
 * every subsequent launch of this account uses.
 */
export function formatIsolatedAcpSignInCommand(
  binaryPath: string,
  accountHome: string,
  signInArgs: ReadonlyArray<string> = [],
): string {
  if (isPosixAbsolutePath(accountHome)) {
    const home = shellSingleQuote(accountHome);
    const config = shellSingleQuote(`${accountHome}/.config`);
    const data = shellSingleQuote(`${accountHome}/.local/share`);
    const state = shellSingleQuote(`${accountHome}/.local/state`);
    const cache = shellSingleQuote(`${accountHome}/.cache`);
    const copilot = shellSingleQuote(`${accountHome}/.copilot`);
    const kimiCode = shellSingleQuote(`${accountHome}/.kimi-code`);
    const grok = shellSingleQuote(`${accountHome}/.grok`);
    const clineData = shellSingleQuote(`${accountHome}/.cline/data`);
    const qwen = shellSingleQuote(`${accountHome}/.qwen`);
    const args = signInArgs.length === 0 ? "" : ` ${signInArgs.map(shellSingleQuote).join(" ")}`;
    return [
      `(umask 077 && mkdir -p ${config} ${data} ${state} ${cache} && cd ${home} && env -i PATH="$PATH"`,
      `HOME=${home} USERPROFILE=${home}`,
      `XDG_CONFIG_HOME=${config} XDG_DATA_HOME=${data} XDG_STATE_HOME=${state} XDG_CACHE_HOME=${cache}`,
      `GEMINI_CLI_HOME=${home} COPILOT_HOME=${copilot} KIMI_CODE_HOME=${kimiCode}`,
      `GROK_HOME=${grok} CLINE_DATA_DIR=${clineData} QWEN_HOME=${qwen}`,
      `${shellSingleQuote(binaryPath)}${args})`,
    ].join(" ");
  }
  const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
  const argsText = signInArgs.join(" ");
  return [
    "& { $p = New-Object System.Diagnostics.ProcessStartInfo",
    `$p.FileName=${quote(binaryPath)}`,
    `$p.WorkingDirectory=${quote(accountHome)}`,
    ...(argsText === "" ? [] : [`$p.Arguments=${quote(argsText)}`]),
    "$p.UseShellExecute=$false",
    "$p.EnvironmentVariables.Clear()",
    "'Path','SystemRoot','TEMP','TMP','WINDIR' | ForEach-Object { $p.EnvironmentVariables[$_] = [Environment]::GetEnvironmentVariable($_) }",
    "$p.EnvironmentVariables['HOME']=$p.WorkingDirectory",
    "$p.EnvironmentVariables['USERPROFILE']=$p.WorkingDirectory",
    "$p.EnvironmentVariables['XDG_CONFIG_HOME']=(Join-Path $p.WorkingDirectory '.config')",
    "$p.EnvironmentVariables['XDG_DATA_HOME']=(Join-Path $p.WorkingDirectory '.local/share')",
    "$p.EnvironmentVariables['XDG_STATE_HOME']=(Join-Path $p.WorkingDirectory '.local/state')",
    "$p.EnvironmentVariables['XDG_CACHE_HOME']=(Join-Path $p.WorkingDirectory '.cache')",
    "$p.EnvironmentVariables['GEMINI_CLI_HOME']=$p.WorkingDirectory",
    "$p.EnvironmentVariables['COPILOT_HOME']=(Join-Path $p.WorkingDirectory '.copilot')",
    "$p.EnvironmentVariables['KIMI_CODE_HOME']=(Join-Path $p.WorkingDirectory '.kimi-code')",
    "$p.EnvironmentVariables['GROK_HOME']=(Join-Path $p.WorkingDirectory '.grok')",
    "$p.EnvironmentVariables['CLINE_DATA_DIR']=(Join-Path $p.WorkingDirectory '.cline/data')",
    "$p.EnvironmentVariables['QWEN_HOME']=(Join-Path $p.WorkingDirectory '.qwen')",
    "[System.Diagnostics.Process]::Start($p).WaitForExit() }",
  ].join("; ");
}

export function formatProviderAccountSignInCommand(input: {
  readonly profile: ProviderAccountProfile;
  readonly binaryPath: string;
  readonly stateDirectory?: string;
}): string {
  return formatProviderAccountCommand({
    profile: input.profile,
    binaryPath: input.binaryPath,
    argv: input.profile.signInArgv,
    ...(input.stateDirectory === undefined ? {} : { stateDirectory: input.stateDirectory }),
  });
}

export function formatProviderAccountStatusCommand(input: {
  readonly profile: ProviderAccountProfile;
  readonly binaryPath: string;
  readonly stateDirectory?: string;
}): string {
  return formatProviderAccountCommand({
    profile: input.profile,
    binaryPath: input.binaryPath,
    argv: input.profile.statusArgv,
    ...(input.stateDirectory === undefined ? {} : { stateDirectory: input.stateDirectory }),
  });
}

/** Accent on a provider instance, when that driver's configuration carries one. */
export function providerAccountAccent(instance: ProviderInstance): string | undefined {
  const configuration = instance.configuration;
  if (configuration === undefined || !("accent" in configuration)) return undefined;
  const accent = configuration.accent;
  return typeof accent === "string" ? accent : undefined;
}

export function implicitClaudeAccountOwnerId(
  instances: ReadonlyArray<ProviderInstance>,
): ProviderInstanceId | undefined {
  return implicitAccountOwnerId(instances, (instance) => {
    if (instance.driverKind !== "claude") return false;
    return (
      instance.configuration.configDirectory === undefined &&
      instance.configuration.authentication === "subscription"
    );
  });
}

export function implicitCodexAccountOwnerId(
  instances: ReadonlyArray<ProviderInstance>,
): ProviderInstanceId | undefined {
  return implicitAccountOwnerId(instances, (instance) => {
    if (instance.driverKind !== "codex") return false;
    return instance.configuration.codexHome === undefined;
  });
}

/** Extra Claude accounts, and every API-key account, use an assigned leaf. */
export function claudeAccountUsesAssignedDirectory(
  instances: ReadonlyArray<ProviderInstance>,
  instance: ProviderInstance,
): boolean {
  if (instance.driverKind !== "claude") return false;
  if (instance.configuration.authentication === "api-key") return true;
  if (instance.configuration.configDirectory !== undefined) return true;
  const ownerId = implicitClaudeAccountOwnerId(instances);
  return ownerId !== undefined && String(instance.id) !== String(ownerId);
}

/** Extra Codex accounts use an assigned leaf. The first login keeps `~/.codex`. */
export function codexAccountUsesAssignedDirectory(
  instances: ReadonlyArray<ProviderInstance>,
  instance: ProviderInstance,
): boolean {
  if (instance.driverKind !== "codex") return false;
  if (instance.configuration.codexHome !== undefined) return true;
  const ownerId = implicitCodexAccountOwnerId(instances);
  return ownerId !== undefined && String(instance.id) !== String(ownerId);
}

function implicitAccountOwnerId(
  instances: ReadonlyArray<ProviderInstance>,
  matches: (instance: ProviderInstance) => boolean,
): ProviderInstanceId | undefined {
  const candidates = instances.filter(matches);
  if (candidates.length === 0) return undefined;
  const [owner] = [...candidates].sort((left, right) => {
    const created = left.createdAt.localeCompare(right.createdAt);
    if (created !== 0) return created;
    return String(left.id).localeCompare(String(right.id));
  });
  return owner?.id;
}

export function isAssignedProviderAccountDirectory(input: {
  readonly profile: ProviderAccountProfile;
  readonly homeDirectory: string;
  readonly instanceId: ProviderInstanceId;
  readonly directory: string;
}): boolean {
  return (
    stripTrailingSlashes(input.directory) ===
    assignedProviderAccountDirectory(input.profile, input.homeDirectory, input.instanceId)
  );
}

function stripTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path.charAt(end - 1) === "/") {
    end -= 1;
  }
  return path.slice(0, end);
}

function isPosixAbsolutePath(path: string): boolean {
  return path.startsWith("/");
}

function shellSingleQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}
