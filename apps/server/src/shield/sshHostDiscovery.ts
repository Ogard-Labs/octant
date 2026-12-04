import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { personSshAgentSocket } from "./shieldServerStore";

/**
 * Metadata-only local SSH discovery and agent resolution.
 *
 * Reads only `~/.ssh/config` (and one level of `Include` files under `~/.ssh/`),
 * socket paths for `SSH_AUTH_SOCK` / `IdentityAgent` / 1Password's platform SSH
 * agent, and `.pub` filenames in `~/.ssh/`. Never reads private key files or
 * key material.
 */

const MAX_CONFIG_FILE_BYTES = 128 * 1024;
const MAX_INCLUDE_FILES = 16;
const MAX_DISCOVERED_HOSTS = 64;
const VALID_ALIAS = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/;
const VALID_USER = /^[A-Za-z0-9._-]{1,64}$/;
const VALID_HOSTNAME = /^[A-Za-z0-9._:%[\]-]{1,253}$/;
const MAC_LAUNCHD_AGENT_PATTERN = /^\/private\/tmp\/com\.apple\.launchd\.[^/]+\/Listeners$/;

export type SshAgentKind = "onepassword" | "ssh-agent" | "missing";

export interface ResolvedPersonSshAgent {
  readonly socket: string | undefined;
  readonly kind: SshAgentKind;
}

export interface DiscoveredSshHostEntry {
  readonly alias: string;
  readonly user?: string;
  readonly hostName?: string;
}

export interface LocalSshDiscoverySnapshot {
  readonly sshAgent: SshAgentKind;
  readonly agentSocket: string | undefined;
  readonly localKeys: boolean;
  readonly hosts: ReadonlyArray<DiscoveredSshHostEntry>;
}

export interface LocalSshDiscoveryOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly platform?: NodeJS.Platform;
  readonly isSocket?: (path: string) => boolean;
  readonly readFile?: (path: string) => string | undefined;
  readonly listDirectory?: (path: string) => ReadonlyArray<string>;
  readonly isRegularFile?: (path: string) => boolean;
}

const defaultIsSocket = (path: string): boolean => {
  try {
    return statSync(path).isSocket();
  } catch {
    return false;
  }
};

const defaultIsRegularFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const defaultReadFile = (path: string): string | undefined => {
  try {
    const stats = statSync(path);
    if (!stats.isFile() || stats.size > MAX_CONFIG_FILE_BYTES) return undefined;
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

const defaultListDirectory = (path: string): ReadonlyArray<string> => {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
};

/** Well-known 1Password SSH agent socket path for the current platform, if any. */
export function onePasswordSshAgentPath(
  homeDir: string = homedir(),
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (platform === "darwin") {
    return join(
      homeDir,
      "Library",
      "Group Containers",
      "2BUA8C4S2C.com.1password",
      "t",
      "agent.sock",
    );
  }
  if (platform === "linux") {
    return join(homeDir, ".1password", "agent.sock");
  }
  return undefined;
}

/** Whether `socketPath` is the platform's 1Password SSH agent socket. */
export function isOnePasswordSshAgentPath(
  socketPath: string,
  homeDir: string = homedir(),
  platform: NodeJS.Platform = process.platform,
): boolean {
  const known = onePasswordSshAgentPath(homeDir, platform);
  if (known !== undefined && socketPath === known) return true;
  return (
    socketPath.includes("2BUA8C4S2C.com.1password") || socketPath.endsWith("/.1password/agent.sock")
  );
}

/**
 * Normalize an `IdentityAgent` value from `~/.ssh/config` or `ssh -G` output.
 * Strips matching outer quotes, expands `~/`, and ignores `none` or env tokens.
 */
export function expandSshConfigAgentPath(
  raw: string | undefined,
  homeDir: string = homedir(),
): string | undefined {
  if (raw === undefined) return undefined;
  let value = raw.trim();
  if (value.length === 0) return undefined;
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  if (value.length === 0) return undefined;
  const lowered = value.toLowerCase();
  if (lowered === "none" || value === "SSH_AUTH_SOCK" || value.startsWith("$")) return undefined;
  const expanded = value.startsWith("~/") ? join(homeDir, value.slice(2)) : value;
  if (!isAbsolute(expanded) || expanded.includes("\0")) return undefined;
  return expanded;
}

interface ParsedSshConfig {
  readonly globalIdentityAgent: string | undefined;
  readonly hosts: ReadonlyArray<DiscoveredSshHostEntry>;
  readonly includes: ReadonlyArray<string>;
}

/** Split an SSH config line into keyword + argument string, stripping comments. */
function splitDirective(line: string): readonly [string, string] | undefined {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.startsWith("#")) return undefined;
  const withoutComment = stripInlineComment(trimmed);
  if (withoutComment.length === 0) return undefined;
  const match = /^([A-Za-z][A-Za-z0-9]*)(?:\s*=\s*|\s+)(.+)$/.exec(withoutComment);
  if (match === null) return undefined;
  const keyword = match[1];
  const argument = match[2];
  if (keyword === undefined || argument === undefined) return undefined;
  return [keyword.toLowerCase(), argument.trim()];
}

function stripInlineComment(line: string): string {
  let quote: '"' | "'" | undefined;
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index];
    if (quote !== undefined) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#") return line.slice(0, index).trim();
  }
  return line;
}

function splitTokens(argument: string): ReadonlyArray<string> {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | undefined;
  for (let index = 0; index < argument.length; index += 1) {
    const ch = argument[index];
    if (ch === undefined) continue;
    if (quote !== undefined) {
      if (ch === quote) {
        quote = undefined;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

interface MutableHostDraft {
  readonly alias: string;
  user?: string;
  hostName?: string;
}

/** Parse one SSH config file's metadata without touching any key files. */
export function parseSshConfigText(text: string, homeDir: string = homedir()): ParsedSshConfig {
  let globalIdentityAgent: string | undefined;
  let inGlobalScope = true;
  let currentDrafts: MutableHostDraft[] = [];
  const byAlias = new Map<string, MutableHostDraft>();
  const includes: string[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const parsed = splitDirective(rawLine);
    if (parsed === undefined) continue;
    const [keyword, argument] = parsed;
    if (keyword === "include") {
      for (const token of splitTokens(argument)) {
        if (includes.length < MAX_INCLUDE_FILES) includes.push(token);
      }
      continue;
    }
    if (keyword === "match") {
      inGlobalScope = false;
      currentDrafts = [];
      continue;
    }
    if (keyword === "host") {
      const patterns = splitTokens(argument);
      inGlobalScope = patterns.some((pattern) => pattern === "*");
      currentDrafts = [];
      for (const pattern of patterns) {
        if (pattern.startsWith("!") || pattern.includes("*") || pattern.includes("?")) continue;
        if (!VALID_ALIAS.test(pattern)) continue;
        const lowered = pattern.toLowerCase();
        let draft = byAlias.get(lowered);
        if (draft === undefined) {
          if (byAlias.size >= MAX_DISCOVERED_HOSTS) continue;
          draft = { alias: pattern };
          byAlias.set(lowered, draft);
        }
        currentDrafts.push(draft);
      }
      continue;
    }
    if (keyword === "identityagent" && inGlobalScope && globalIdentityAgent === undefined) {
      globalIdentityAgent = expandSshConfigAgentPath(argument, homeDir);
      continue;
    }
    if (keyword === "user") {
      const [user] = splitTokens(argument);
      if (user !== undefined && VALID_USER.test(user)) {
        for (const draft of currentDrafts) {
          if (draft.user === undefined) draft.user = user;
        }
      }
      continue;
    }
    if (keyword === "hostname") {
      const [hostName] = splitTokens(argument);
      if (hostName !== undefined && VALID_HOSTNAME.test(hostName)) {
        for (const draft of currentDrafts) {
          if (draft.hostName === undefined) draft.hostName = hostName;
        }
      }
    }
  }

  return {
    globalIdentityAgent,
    hosts: [...byAlias.values()].map((draft) => ({
      alias: draft.alias,
      ...(draft.user === undefined ? {} : { user: draft.user }),
      ...(draft.hostName === undefined ? {} : { hostName: draft.hostName }),
    })),
    includes,
  };
}

function expandIncludePaths(
  pattern: string,
  sshDir: string,
  homeDir: string,
  listDirectory: (path: string) => ReadonlyArray<string>,
): ReadonlyArray<string> {
  const expanded = pattern.startsWith("~/")
    ? join(homeDir, pattern.slice(2))
    : isAbsolute(pattern)
      ? pattern
      : join(sshDir, pattern);
  const normalizedSshDir = resolve(sshDir);
  const insideSsh = (candidate: string): boolean => {
    const resolved = resolve(candidate);
    return resolved.startsWith(`${normalizedSshDir}/`) || resolved === normalizedSshDir;
  };
  if (!expanded.includes("*") && !expanded.includes("?")) {
    return insideSsh(expanded) ? [expanded] : [];
  }
  const folder = dirname(expanded);
  if (folder.includes("*") || folder.includes("?") || !insideSsh(folder)) return [];
  const basePattern = expanded.slice(folder.length + 1);
  const regex = new RegExp(
    `^${basePattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, "[^/]*")
      .replace(/\?/g, "[^/]")}$`,
  );
  return listDirectory(folder)
    .filter((entry) => regex.test(entry))
    .sort()
    .slice(0, MAX_INCLUDE_FILES)
    .map((entry) => join(folder, entry))
    .filter(insideSsh);
}

function readLocalSshConfig(options: LocalSshDiscoveryOptions): {
  readonly globalIdentityAgent: string | undefined;
  readonly hosts: ReadonlyArray<DiscoveredSshHostEntry>;
} {
  const homeDir = options.homeDir ?? homedir();
  const readFile = options.readFile ?? defaultReadFile;
  const listDirectory = options.listDirectory ?? defaultListDirectory;
  const sshDir = join(homeDir, ".ssh");
  const rootText = readFile(join(sshDir, "config"));
  if (rootText === undefined) return { globalIdentityAgent: undefined, hosts: [] };

  const rootParsed = parseSshConfigText(rootText, homeDir);
  let globalIdentityAgent = rootParsed.globalIdentityAgent;
  const byAlias = new Map<string, DiscoveredSshHostEntry>();
  for (const host of rootParsed.hosts) {
    byAlias.set(host.alias.toLowerCase(), host);
  }

  let includedCount = 0;
  for (const includePattern of rootParsed.includes) {
    if (includedCount >= MAX_INCLUDE_FILES) break;
    for (const filePath of expandIncludePaths(includePattern, sshDir, homeDir, listDirectory)) {
      if (includedCount >= MAX_INCLUDE_FILES) break;
      includedCount += 1;
      const text = readFile(filePath);
      if (text === undefined) continue;
      const parsed = parseSshConfigText(text, homeDir);
      if (globalIdentityAgent === undefined && parsed.globalIdentityAgent !== undefined) {
        globalIdentityAgent = parsed.globalIdentityAgent;
      }
      for (const host of parsed.hosts) {
        if (byAlias.size >= MAX_DISCOVERED_HOSTS) break;
        const key = host.alias.toLowerCase();
        if (!byAlias.has(key)) byAlias.set(key, host);
      }
    }
  }

  return {
    globalIdentityAgent,
    hosts: [...byAlias.values()],
  };
}

/**
 * Resolve the person's SSH agent socket across:
 * 1. Explicit non-launchd `SSH_AUTH_SOCK` (including 1Password or a forwarded/custom agent),
 * 2. Global `IdentityAgent` in `~/.ssh/config` (e.g. 1Password's `Host *` stanza),
 * 3. Platform 1Password SSH agent socket (macOS Group Containers / Linux `~/.1password/agent.sock`),
 * 4. macOS launchd's default `SSH_AUTH_SOCK` fallback.
 */
export function resolvePersonSshAgent(
  options: LocalSshDiscoveryOptions = {},
): ResolvedPersonSshAgent {
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? homedir();
  const platform = options.platform ?? process.platform;
  const isSocket = options.isSocket ?? defaultIsSocket;

  const envSocket = personSshAgentSocket(env.SSH_AUTH_SOCK, isSocket);
  if (envSocket !== undefined && !MAC_LAUNCHD_AGENT_PATTERN.test(envSocket)) {
    return {
      socket: envSocket,
      kind: isOnePasswordSshAgentPath(envSocket, homeDir, platform) ? "onepassword" : "ssh-agent",
    };
  }

  const config = readLocalSshConfig(options);
  const configuredSocket = personSshAgentSocket(config.globalIdentityAgent, isSocket);
  if (configuredSocket !== undefined) {
    return {
      socket: configuredSocket,
      kind: isOnePasswordSshAgentPath(configuredSocket, homeDir, platform)
        ? "onepassword"
        : "ssh-agent",
    };
  }

  const onePasswordPath = onePasswordSshAgentPath(homeDir, platform);
  const onePasswordSocket = personSshAgentSocket(onePasswordPath, isSocket);
  if (onePasswordSocket !== undefined) {
    return { socket: onePasswordSocket, kind: "onepassword" };
  }

  if (envSocket !== undefined) {
    return { socket: envSocket, kind: "ssh-agent" };
  }

  return { socket: undefined, kind: "missing" };
}

/** Metadata-only check for `.pub` files in `~/.ssh/` (never reads private keys). */
export function hasLocalSshPublicKeys(options: LocalSshDiscoveryOptions = {}): boolean {
  const homeDir = options.homeDir ?? homedir();
  const listDirectory = options.listDirectory ?? defaultListDirectory;
  const isRegularFile = options.isRegularFile ?? defaultIsRegularFile;
  const sshDir = join(homeDir, ".ssh");
  for (const entry of listDirectory(sshDir)) {
    if (!entry.endsWith(".pub")) continue;
    if (isRegularFile(join(sshDir, entry))) return true;
  }
  return false;
}

/** Discover local SSH readiness and concrete `~/.ssh/config` aliases without reading private keys. */
export function discoverLocalSshSetup(
  options: LocalSshDiscoveryOptions = {},
): LocalSshDiscoverySnapshot {
  const agent = resolvePersonSshAgent(options);
  const config = readLocalSshConfig(options);
  const localKeys = hasLocalSshPublicKeys(options);
  return {
    sshAgent: agent.kind,
    agentSocket: agent.socket,
    localKeys,
    hosts: config.hosts,
  };
}
