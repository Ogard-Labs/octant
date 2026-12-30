import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import type { ProviderInstanceId } from "@octant/contracts";
import type {
  ClaudeCompactionSettings,
  DiscoveredAgentToolingListing,
  DiscoveredAgentToolingOrigin,
  DiscoveredMcpServer,
  RuntimeCompactionDefaults,
  UserAddedMcpServerRequest,
} from "@octant/contracts/extension-rpc";
import { parseToml } from "./tomlDocument";

/** A name that usually carries a credential, so its value goes to the credential store. */
const SECRET_NAME = /(token|secret|key|password|passwd|authorization|credential|cookie)/i;
/** `${NAME}` or `${NAME:-default}`, the forms Claude Code expands in its configuration. */
const VARIABLE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;
/** `{env:NAME}`, the form OpenCode and Kilo expand in environment and headers. */
const OPENCODE_ENV = /\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g;
/** Both placeholder forms in one pass, so an expanded value is never re-expanded. */
const PLACEHOLDER =
  /\{env:([A-Za-z_][A-Za-z0-9_]*)\}|\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;
/** A configuration larger than this is left unread rather than parsed. */
const MAX_CONFIG_BYTES = 256 * 1024;
/**
 * Claude Code keeps per-Project history in its global file, which was 200 KB
 * on an ordinary computer; its servers and compaction switches are read past
 * the usual limit so a long history does not read as none and the defaults.
 */
const MAX_CLAUDE_GLOBAL_BYTES = 8 * 1024 * 1024;

const ORIGIN_ID_PREFIX: Readonly<Record<DiscoveredAgentToolingOrigin, string>> = {
  "project-mcp-json": "project",
  "claude-code": "claude",
  codex: "codex",
  opencode: "opencode",
  grok: "grok",
  gemini: "gemini",
  antigravity: "agy",
  kiro: "kiro",
  "mistral-vibe": "vibe",
  copilot: "copilot",
  devin: "devin",
  qwen: "qwen",
  kilo: "kilo",
  "kimi-code": "kimi",
  cline: "cline",
  pi: "pi",
};

const ORIGIN_NOTE_LABEL: Readonly<Record<DiscoveredAgentToolingOrigin, string>> = {
  "project-mcp-json": "Project .mcp.json",
  "claude-code": "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  grok: "Grok Build",
  gemini: "Gemini CLI",
  antigravity: "Google Antigravity",
  kiro: "Kiro CLI",
  "mistral-vibe": "Mistral Vibe",
  copilot: "GitHub Copilot",
  devin: "Devin",
  qwen: "Qwen Code",
  kilo: "Kilo",
  "kimi-code": "Kimi Code",
  cline: "Cline",
  pi: "Pi",
};

type FoundTransport =
  | {
      readonly type: "stdio";
      readonly command: string;
      readonly args: ReadonlyArray<string>;
      readonly env: Readonly<Record<string, unknown>>;
    }
  | {
      readonly type: "streamable-http";
      readonly url: string;
      readonly headers: Readonly<Record<string, unknown>>;
    };

/** How a tool names a Streamable HTTP server in its `mcpServers` map. */
type HttpShape = "typed-url" | "httpUrl" | "serverUrl" | "url" | "cline";

/** The folders Claude Code keeps its settings in, as launches resolve them. */
export interface ClaudeSettingsFolders {
  /** The person's own sign-in: their `CLAUDE_CONFIG_DIR`; absent for Claude's default. */
  readonly own: string | undefined;
  readonly accounts: ReadonlyArray<{
    readonly providerInstanceId: ProviderInstanceId;
    readonly name: string;
    /** Absent when the account runs in Claude's default folder. */
    readonly directory: string | undefined;
  }>;
}

export interface DiscoveredProjectRootEntry {
  readonly id?: string;
  readonly name: string;
  readonly root: string;
}

export interface AgentToolingDiscoveryOptions {
  readonly home: string;
  /** The folders of the Projects this host knows, for a Project's own `.mcp.json` and local servers. */
  readonly projectRoots: () => ReadonlyArray<string>;
  /** Optional named active local Projects, used to label Project `.mcp.json` servers. */
  readonly projectEntries?: () => ReadonlyArray<DiscoveredProjectRootEntry>;
  /** The environment the other tools would read `${VAR}` and token variables from. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Absent reads the default folder alone, with no accounts. */
  readonly claudeFolders?: () => Promise<ClaudeSettingsFolders>;
  readonly fs?: {
    readonly readFile: (path: string) => Promise<string>;
    readonly readdir?: (path: string) => Promise<ReadonlyArray<string>>;
    readonly isDirectory?: (path: string) => Promise<boolean>;
    readonly realpath?: (path: string) => Promise<string>;
  };
}

/** What one scan leaves out, for the listing to say. */
interface ScanNotes {
  readonly leftOut: string[];
  /** The files that are there and could not be read, whose servers are then not known. */
  readonly unread: Array<NonNullable<DiscoveredAgentToolingListing["unread"]>[number]>;
}

/** Whose file is read, and the scan that wants to know when it could not be. */
interface FileOwner {
  readonly origin: DiscoveredAgentToolingOrigin;
  readonly notes: ScanNotes;
}

interface DiscoveredServerRecord {
  readonly listing: DiscoveredMcpServer;
  readonly request: UserAddedMcpServerRequest;
}

/** Why a listed server cannot be added from here, as the route words it. */
export type DiscoveredServerRefusal =
  | { readonly kind: "unsupported-placeholders"; readonly names: ReadonlyArray<string> }
  | { readonly kind: "needs-values"; readonly names: ReadonlyArray<string> };

/**
 * Reads what other agent tools keep on this computer, read-only, and offers
 * their MCP servers to the person. Nothing is added, trusted or enabled by
 * listing; the person's click on one item is what imports that one server, and
 * Octant never writes to the other tools' files.
 */
export class AgentToolingDiscovery {
  readonly #options: AgentToolingDiscoveryOptions;
  readonly #readFile: (path: string) => Promise<string>;
  #servers = new Map<string, DiscoveredServerRecord>();

  constructor(options: AgentToolingDiscoveryOptions) {
    this.#options = options;
    this.#readFile = options.fs?.readFile ?? ((path) => readFile(path, "utf8"));
  }

  /** The request behind a listed server, by its id, or undefined once the listing is stale. */
  server(id: string): UserAddedMcpServerRequest | undefined {
    return this.#servers.get(id)?.request;
  }

  /**
   * Whether a listed server still holds a placeholder no one has filled in.
   * A variable inside the command, arguments or address is never expanded from
   * the host environment, and a missing environment variable or header value
   * would be saved as literal text, so both are refused before anything is added.
   */
  refusal(id: string): DiscoveredServerRefusal | undefined {
    const listing = this.#servers.get(id)?.listing;
    if (listing === undefined) return undefined;
    if (listing.unsupportedPlaceholders.length > 0) {
      return { kind: "unsupported-placeholders", names: listing.unsupportedPlaceholders };
    }
    if (listing.needsValues.length > 0) {
      return { kind: "needs-values", names: listing.needsValues };
    }
    return undefined;
  }

  async list(): Promise<DiscoveredAgentToolingListing> {
    const servers = new Map<string, DiscoveredServerRecord>();
    const identities = new Map<string, string>();
    const notes: ScanNotes = { leftOut: [], unread: [] };
    await this.#projectMcpJsonServers(servers, identities, notes);
    await this.#claudeCodeServers(servers, identities, notes);
    await this.#codexServers(servers, identities, notes);
    await this.#openCodeServers(servers, identities, notes);
    await this.#grokServers(servers, identities, notes);
    await this.#geminiServers(servers, identities, notes);
    await this.#antigravityServers(servers, identities, notes);
    await this.#kiroServers(servers, identities, notes);
    await this.#vibeServers(servers, identities, notes);
    await this.#copilotServers(servers, identities, notes);
    await this.#devinServers(servers, identities, notes);
    await this.#qwenServers(servers, identities, notes);
    await this.#kiloServers(servers, identities, notes);
    await this.#kimiServers(servers, identities, notes);
    await this.#clineServers(servers, identities, notes);
    await this.#piServers(servers, identities, notes);
    this.#servers = servers;
    return {
      servers: [...servers.values()].map((record) => record.listing).slice(0, 256),
      plugins: [],
      notes: [...new Set(notes.leftOut)].slice(0, 64),
      ...(notes.unread.length === 0 ? {} : { unread: notes.unread.slice(0, 64) }),
    };
  }

  /**
   * What the person's own Claude Code and Codex files say about compacting,
   * so Settings can show the runtime's own point beside Octant's, for each
   * Claude account from the folder it runs with. Reads, never writes; a file
   * that is missing or unreadable reads as the runtime default.
   */
  async compactionDefaults(): Promise<RuntimeCompactionDefaults> {
    const folders = await this.#options.claudeFolders?.();
    const claude = await this.#claudeCompaction(folders?.own);
    const claudeAccounts = await Promise.all(
      (folders?.accounts ?? []).slice(0, 64).map(async (account) => ({
        providerInstanceId: account.providerInstanceId,
        name: account.name.slice(0, 256).trim(),
        ...(await this.#claudeCompaction(account.directory)),
      })),
    );
    const codex = await this.#readToml(join(this.#options.home, ".codex", "config.toml"));
    const limit = isRecord(codex)
      ? positiveInteger(codex.model_auto_compact_token_limit)
      : undefined;
    return {
      claude,
      ...(claudeAccounts.length === 0 ? {} : { claudeAccounts }),
      codex: limit === undefined ? {} : { autoCompactTokenLimit: limit },
    };
  }

  /** One settings folder; without one, Claude's default, whose global file sits beside it. */
  async #claudeCompaction(directory: string | undefined): Promise<ClaudeCompactionSettings> {
    const global = await this.#readJson(
      join(directory ?? this.#options.home, ".claude.json"),
      MAX_CLAUDE_GLOBAL_BYTES,
    );
    const settings = await this.#readJson(
      join(directory ?? join(this.#options.home, ".claude"), "settings.json"),
    );
    const env = isRecord(settings) && isRecord(settings.env) ? settings.env : {};
    const disabled =
      (isRecord(global) && global.autoCompactEnabled === false) ||
      (isRecord(settings) && settings.autoCompactEnabled === false) ||
      isTruthyFlag(env.DISABLE_AUTO_COMPACT) ||
      isTruthyFlag(env.DISABLE_COMPACT);
    // The environment's window takes precedence over every saved one.
    const fromEnvironment = tokenCount(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW);
    const window =
      fromEnvironment ??
      (isRecord(settings) ? positiveInteger(settings.autoCompactWindow) : undefined);
    const modelWindows = fromEnvironment === undefined ? savedModelWindows(settings) : [];
    const background = [global, settings].flatMap((file) =>
      isRecord(file) && typeof file.precomputeCompactionEnabled === "boolean"
        ? [file.precomputeCompactionEnabled]
        : [],
    );
    return {
      autoCompact: !disabled,
      ...(window === undefined ? {} : { autoCompactWindow: window }),
      ...(modelWindows.length === 0 ? {} : { modelWindows }),
      ...(background.length === 0 ? {} : { backgroundSummary: !background.includes(false) }),
      ...(isRecord(settings) && typeof settings.idleCompaction === "boolean"
        ? { idleCompaction: settings.idleCompaction }
        : {}),
    };
  }

  /**
   * Reads each active local Project's root `.mcp.json` read-only with symlink
   * confinement and a 256 KiB bound. Starts nothing and grants no authority.
   */
  async #projectMcpJsonServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    const entries: ReadonlyArray<DiscoveredProjectRootEntry> =
      this.#options.projectEntries?.() ??
      this.#options.projectRoots().map((root) => ({
        root,
        name: basename(root) || "Project",
      }));
    const seenRoots = new Set<string>();
    for (const entry of entries) {
      const normalizedRoot = resolve(entry.root);
      if (seenRoots.has(normalizedRoot)) continue;
      seenRoots.add(normalizedRoot);
      const projectConfig = await this.#readConfinedProjectJson(entry.root, ".mcp.json", notes);
      if (isRecord(projectConfig)) {
        const trimmedName = entry.name.trim().slice(0, 128);
        this.#collectNamedServers(
          servers,
          identities,
          notes,
          "project-mcp-json",
          "project",
          projectConfig.mcpServers,
          { http: "typed-url", ...(trimmedName.length > 0 ? { projectName: trimmedName } : {}) },
        );
      }
    }
  }

  async #readConfinedProjectJson(
    root: string,
    fileName: string,
    notes: ScanNotes,
  ): Promise<unknown> {
    const filePath = join(root, fileName);
    if (this.#options.fs === undefined) {
      try {
        const canonicalRoot = await realpath(resolve(root));
        const info = await lstat(filePath);
        if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_CONFIG_BYTES) {
          return undefined;
        }
        const canonicalFile = await realpath(filePath);
        const rel = relative(canonicalRoot, canonicalFile);
        if (rel === "" || isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) {
          return undefined;
        }
      } catch {
        return undefined;
      }
    } else if (this.#options.fs.realpath !== undefined) {
      try {
        const canonicalRoot = await this.#options.fs.realpath(root);
        const canonicalFile = await this.#options.fs.realpath(filePath);
        const rel = relative(canonicalRoot, canonicalFile);
        if (rel === "" || isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) {
          return undefined;
        }
      } catch {
        return undefined;
      }
    }
    return this.#readJson(filePath, MAX_CONFIG_BYTES, { origin: "project-mcp-json", notes });
  }

  async #claudeCodeServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    const roots = this.#options.projectRoots();
    // Each Claude account Octant runs with its own folder keeps its own servers.
    const folders = await this.#options.claudeFolders?.();
    const directories = new Set([
      this.#options.home,
      ...(folders?.own === undefined ? [] : [folders.own]),
      ...(folders?.accounts ?? []).slice(0, 64).flatMap((account) => account.directory ?? []),
    ]);
    for (const directory of directories) {
      const config = await this.#readJson(
        join(directory, ".claude.json"),
        MAX_CLAUDE_GLOBAL_BYTES,
        { origin: "claude-code", notes },
      );
      if (!isRecord(config)) continue;
      this.#collectClaudeServers(servers, identities, notes, config.mcpServers, "user");
      const projects = isRecord(config.projects) ? config.projects : {};
      for (const root of roots) {
        const entry = projects[root] ?? projects[`${root}/`];
        if (isRecord(entry))
          this.#collectClaudeServers(servers, identities, notes, entry.mcpServers, "project");
      }
    }
  }

  #collectClaudeServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
    declared: unknown,
    scope: "user" | "project",
  ): void {
    this.#collectNamedServers(servers, identities, notes, "claude-code", scope, declared, {
      http: "typed-url",
    });
  }

  async #codexServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    await this.#tomlServers(servers, identities, notes, "codex", ".codex", "http_headers");
  }

  /** A tool that keeps `[mcp_servers.<name>]` in a `config.toml`, the person's and each Project's. */
  async #tomlServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
    origin: "codex" | "grok",
    folder: string,
    headersKey: "headers" | "http_headers",
  ): Promise<void> {
    const files = [
      { root: this.#options.home, scope: "user" as const },
      ...this.#options.projectRoots().map((root) => ({ root, scope: "project" as const })),
    ];
    for (const { root, scope } of files) {
      const config = await this.#readToml(join(root, folder, "config.toml"), { origin, notes });
      if (!isRecord(config) || !isRecord(config.mcp_servers)) continue;
      this.#collectCodexLike(
        servers,
        identities,
        notes,
        origin,
        scope,
        config.mcp_servers,
        headersKey,
      );
    }
  }

  /**
   * Turns one found server into the request Add MCP server would send. `${VAR}`
   * and `{env:VAR}` are filled from the environment only in a value the
   * credential broker can hold (an environment value or a header), and that
   * value is marked secret. In the command, arguments and address it stays as
   * written and is reported, so no host value reaches the listing or the saved
   * package. A server already listed from another tool is one row that names
   * every source.
   */
  #offer(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    origin: DiscoveredAgentToolingOrigin,
    scope: "user" | "project",
    name: string,
    found: FoundTransport,
    projectName?: string,
  ): void {
    const built = this.#buildOffer(origin, scope, name, found, projectName);
    const identity = connectionIdentity(built.request);
    const existingId = identities.get(identity);
    if (existingId !== undefined) {
      const current = servers.get(existingId);
      if (current === undefined) return;
      if (hasSource(current.listing, origin, scope)) return;
      const alsoFound = [...current.listing.alsoFound, { origin, scope }].slice(0, 16);
      const preferNew = !isAddable(current.listing) && isAddable(built.listing);
      servers.set(existingId, {
        listing: {
          ...current.listing,
          alsoFound,
          ...(current.listing.projectName === undefined && built.listing.projectName !== undefined
            ? { projectName: built.listing.projectName }
            : {}),
          ...(preferNew
            ? {
                needsValues: built.listing.needsValues,
                unsupportedPlaceholders: built.listing.unsupportedPlaceholders,
                secretNames: built.listing.secretNames,
              }
            : {}),
        },
        request: preferNew ? built.request : current.request,
      });
      return;
    }
    identities.set(identity, built.listing.id);
    servers.set(built.listing.id, built);
  }

  #buildOffer(
    origin: DiscoveredAgentToolingOrigin,
    scope: "user" | "project",
    name: string,
    found: FoundTransport,
    projectName?: string,
  ): DiscoveredServerRecord {
    const needsValues: string[] = [];
    const unsupported: string[] = [];
    const rows: Array<{ name: string; value: string; secret: boolean }> = [];
    const values = found.type === "stdio" ? found.env : found.headers;
    for (const [key, raw] of Object.entries(values)) {
      if (typeof raw !== "string" || !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(key)) continue;
      const expanded = this.#expand(raw, needsValues);
      rows.push({
        name: key,
        value: expanded.value,
        secret: expanded.fromEnvironment || SECRET_NAME.test(key),
      });
    }
    const request: UserAddedMcpServerRequest =
      found.type === "stdio"
        ? {
            name,
            server: {
              type: "stdio",
              command: found.command,
              args: found.args,
              env: rows,
            },
          }
        : {
            name,
            server: {
              type: "streamable-http",
              url: found.url,
              headers: rows,
            },
          };
    const fixed = found.type === "stdio" ? [found.command, ...found.args] : [found.url];
    for (const field of fixed) collectPlaceholders(field, unsupported);
    const summary =
      request.server.type === "stdio"
        ? [request.server.command, ...request.server.args].join(" ")
        : request.server.url;
    const id = `${ORIGIN_ID_PREFIX[origin]}-${digest(connectionIdentity(request))}`;
    return {
      listing: {
        id,
        origin,
        scope,
        ...(projectName === undefined || projectName.length === 0 ? {} : { projectName }),
        alsoFound: [],
        name: name.slice(0, 128),
        transport: request.server.type,
        summary: summary.slice(0, 512),
        needsValues: [...new Set(needsValues)].slice(0, 32),
        unsupportedPlaceholders: [...new Set(unsupported)].slice(0, 32),
        secretNames: rows
          .filter((row) => row.secret)
          .map((row) => row.name)
          .slice(0, 32),
      },
      request,
    };
  }

  #expand(
    value: string,
    needsValues: string[],
  ): { readonly value: string; readonly fromEnvironment: boolean } {
    let fromEnvironment = false;
    const take = (whole: string, name: string, fallback?: string) => {
      const present = this.#options.env[name];
      if (present !== undefined) {
        fromEnvironment = true;
        return present;
      }
      if (fallback !== undefined) return fallback;
      needsValues.push(name);
      return whole;
    };
    const expanded = value.replace(
      PLACEHOLDER,
      (whole, openCodeName: string | undefined, varName: string | undefined, fallback?: string) =>
        openCodeName !== undefined
          ? take(whole, openCodeName)
          : varName !== undefined
            ? take(whole, varName, fallback)
            : whole,
    );
    return { value: expanded, fromEnvironment };
  }

  async #openCodeServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    const configDir = join(this.#options.home, ".config", "opencode");
    const user = await this.#readFirstJson(
      [join(configDir, "opencode.jsonc"), join(configDir, "opencode.json")],
      { origin: "opencode", notes },
    );
    this.#collectOpenCodeLike(servers, identities, notes, "opencode", "user", user);
    for (const root of this.#options.projectRoots()) {
      const project = await this.#readFirstJson(
        [
          join(root, "opencode.jsonc"),
          join(root, "opencode.json"),
          join(root, ".opencode", "opencode.jsonc"),
          join(root, ".opencode", "opencode.json"),
        ],
        { origin: "opencode", notes },
      );
      this.#collectOpenCodeLike(servers, identities, notes, "opencode", "project", project);
    }
  }

  async #kiloServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    const configDir = join(this.#options.home, ".config", "kilo");
    const user = await this.#readFirstJson(
      [join(configDir, "kilo.jsonc"), join(configDir, "kilo.json"), join(configDir, "config.json")],
      { origin: "kilo", notes },
    );
    this.#collectOpenCodeLike(servers, identities, notes, "kilo", "user", user);
    for (const root of this.#options.projectRoots()) {
      const project = await this.#readFirstJson(
        [
          join(root, ".kilo", "kilo.jsonc"),
          join(root, ".kilo", "kilo.json"),
          join(root, "kilo.jsonc"),
          join(root, "kilo.json"),
        ],
        { origin: "kilo", notes },
      );
      this.#collectOpenCodeLike(servers, identities, notes, "kilo", "project", project);
    }
  }

  async #grokServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    await this.#tomlServers(servers, identities, notes, "grok", ".grok", "headers");
  }

  async #geminiServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    await this.#collectJsonMcp(
      servers,
      identities,
      notes,
      "gemini",
      join(this.#options.home, ".gemini", "settings.json"),
      "user",
      "httpUrl",
    );
    for (const root of this.#options.projectRoots()) {
      await this.#collectJsonMcp(
        servers,
        identities,
        notes,
        "gemini",
        join(root, ".gemini", "settings.json"),
        "project",
        "httpUrl",
      );
    }
  }

  async #qwenServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    await this.#collectJsonMcp(
      servers,
      identities,
      notes,
      "qwen",
      join(this.#options.home, ".qwen", "settings.json"),
      "user",
      "httpUrl",
    );
    for (const root of this.#options.projectRoots()) {
      await this.#collectJsonMcp(
        servers,
        identities,
        notes,
        "qwen",
        join(root, ".qwen", "settings.json"),
        "project",
        "httpUrl",
      );
    }
  }

  async #antigravityServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    await this.#collectJsonMcp(
      servers,
      identities,
      notes,
      "antigravity",
      join(this.#options.home, ".gemini", "config", "mcp_config.json"),
      "user",
      "serverUrl",
    );
    for (const root of this.#options.projectRoots()) {
      await this.#collectJsonMcp(
        servers,
        identities,
        notes,
        "antigravity",
        join(root, ".agents", "mcp_config.json"),
        "project",
        "serverUrl",
      );
    }
  }

  async #kiroServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    await this.#collectJsonMcp(
      servers,
      identities,
      notes,
      "kiro",
      join(this.#options.home, ".kiro", "settings", "mcp.json"),
      "user",
      "url",
    );
    for (const root of this.#options.projectRoots()) {
      await this.#collectJsonMcp(
        servers,
        identities,
        notes,
        "kiro",
        join(root, ".kiro", "settings", "mcp.json"),
        "project",
        "url",
      );
    }
  }

  async #devinServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    await this.#collectJsonMcp(
      servers,
      identities,
      notes,
      "devin",
      join(this.#options.home, ".config", "devin", "mcp_config.json"),
      "user",
      "url",
    );
    await this.#collectJsonMcp(
      servers,
      identities,
      notes,
      "devin",
      join(this.#options.home, ".config", "devin", "config.json"),
      "user",
      "url",
    );
    for (const root of this.#options.projectRoots()) {
      await this.#collectJsonMcp(
        servers,
        identities,
        notes,
        "devin",
        join(root, ".devin", "mcp_config.json"),
        "project",
        "url",
      );
      await this.#collectJsonMcp(
        servers,
        identities,
        notes,
        "devin",
        join(root, ".devin", "mcp_config.local.json"),
        "project",
        "url",
      );
    }
  }

  async #kimiServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    await this.#collectJsonMcp(
      servers,
      identities,
      notes,
      "kimi-code",
      join(this.#options.home, ".kimi-code", "mcp.json"),
      "user",
      "url",
    );
    for (const root of this.#options.projectRoots()) {
      await this.#collectJsonMcp(
        servers,
        identities,
        notes,
        "kimi-code",
        join(root, ".kimi-code", "mcp.json"),
        "project",
        "url",
      );
    }
  }

  async #copilotServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    await this.#collectJsonMcp(
      servers,
      identities,
      notes,
      "copilot",
      join(this.#options.home, ".copilot", "mcp-config.json"),
      "user",
      "typed-url",
    );
    for (const root of this.#options.projectRoots()) {
      await this.#collectJsonMcp(
        servers,
        identities,
        notes,
        "copilot",
        join(root, ".github", "mcp.json"),
        "project",
        "typed-url",
      );
    }
  }

  async #piServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    await this.#collectJsonMcp(
      servers,
      identities,
      notes,
      "pi",
      join(this.#options.home, ".pi", "agent", "mcp.json"),
      "user",
      "typed-url",
    );
    for (const root of this.#options.projectRoots()) {
      await this.#collectJsonMcp(
        servers,
        identities,
        notes,
        "pi",
        join(root, ".pi", "mcp.json"),
        "project",
        "typed-url",
      );
    }
  }

  async #clineServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    await this.#collectJsonMcp(
      servers,
      identities,
      notes,
      "cline",
      join(this.#options.home, ".cline", "data", "settings", "cline_mcp_settings.json"),
      "user",
      "cline",
    );
  }

  async #vibeServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
  ): Promise<void> {
    const config = await this.#readToml(join(this.#options.home, ".vibe", "config.toml"), {
      origin: "mistral-vibe",
      notes,
    });
    this.#collectVibeServers(servers, identities, notes, "user", config);
    for (const root of this.#options.projectRoots()) {
      const project = await this.#readToml(join(root, ".vibe", "config.toml"), {
        origin: "mistral-vibe",
        notes,
      });
      this.#collectVibeServers(servers, identities, notes, "project", project);
    }
  }

  async #collectJsonMcp(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
    origin: DiscoveredAgentToolingOrigin,
    path: string,
    scope: "user" | "project",
    http: HttpShape,
  ): Promise<void> {
    const config = await this.#readJson(path, MAX_CONFIG_BYTES, { origin, notes });
    if (!isRecord(config)) return;
    this.#collectNamedServers(
      servers,
      identities,
      notes,
      origin,
      scope,
      mcpServerMap(config, origin),
      { http },
    );
  }

  #collectNamedServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
    origin: DiscoveredAgentToolingOrigin,
    scope: "user" | "project",
    declared: unknown,
    options: { readonly http: HttpShape; readonly projectName?: string },
  ): void {
    if (!isRecord(declared)) return;
    for (const [name, value] of Object.entries(declared)) {
      if (!isRecord(value) || value.disabled === true || value.enabled === false) continue;
      const found = namedServer(value, options.http);
      if (found === undefined) {
        const skipped = skippedTransport(value, options.http);
        if (skipped !== undefined) {
          notes.leftOut.push(
            `${name} (${ORIGIN_NOTE_LABEL[origin]}): its ${skipped} transport is not one Octant connects to.`,
          );
        }
        continue;
      }
      if (found.type === "stdio" && typeof value.cwd === "string" && value.cwd.length > 0) {
        notes.leftOut.push(
          `${name} (${ORIGIN_NOTE_LABEL[origin]}): its working folder is left out; Octant starts it in its own folder.`,
        );
      }
      this.#offer(servers, identities, origin, scope, name, found, options.projectName);
    }
  }

  #collectOpenCodeLike(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
    origin: DiscoveredAgentToolingOrigin,
    scope: "user" | "project",
    config: unknown,
  ): void {
    if (!isRecord(config) || !isRecord(config.mcp)) return;
    for (const [name, value] of openCodeServers(config.mcp)) {
      if (!isRecord(value)) continue;
      const enabled = value.enabled !== false && value.disabled !== true;
      if (!enabled) continue;
      if (value.type === "local" || (value.type === undefined && Array.isArray(value.command))) {
        const command = stringArray(value.command);
        const executable = command[0];
        if (executable === undefined) continue;
        if (typeof value.cwd === "string" && value.cwd.length > 0) {
          notes.leftOut.push(
            `${name} (${ORIGIN_NOTE_LABEL[origin]}): its working folder is left out; Octant starts it in its own folder.`,
          );
        }
        this.#offer(servers, identities, origin, scope, name, {
          type: "stdio",
          command: executable,
          args: command.slice(1),
          env: isRecord(value.environment)
            ? value.environment
            : isRecord(value.env)
              ? value.env
              : {},
        });
        continue;
      }
      if (value.type === "remote" && typeof value.url === "string") {
        this.#offer(servers, identities, origin, scope, name, {
          type: "streamable-http",
          url: value.url,
          headers: isRecord(value.headers) ? value.headers : {},
        });
        continue;
      }
      const type = typeof value.type === "string" ? value.type : "unknown";
      notes.leftOut.push(
        `${name} (${ORIGIN_NOTE_LABEL[origin]}): its ${type} transport is not one Octant connects to.`,
      );
    }
  }

  #collectCodexLike(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
    origin: DiscoveredAgentToolingOrigin,
    scope: "user" | "project",
    declared: Readonly<Record<string, unknown>>,
    headerKey: "http_headers" | "headers",
  ): void {
    for (const [name, value] of Object.entries(declared)) {
      if (!isRecord(value) || value.enabled === false || value.disabled === true) continue;
      if (typeof value.url === "string") {
        const headers: Record<string, unknown> = isRecord(value[headerKey])
          ? { ...value[headerKey] }
          : {};
        if (isRecord(value.env_http_headers)) {
          for (const [header, variable] of Object.entries(value.env_http_headers)) {
            if (typeof variable === "string") headers[header] = `\${${variable}}`;
          }
        }
        if (typeof value.bearer_token_env_var === "string") {
          headers.Authorization = `Bearer \${${value.bearer_token_env_var}}`;
        }
        this.#offer(servers, identities, origin, scope, name, {
          type: "streamable-http",
          url: value.url,
          headers,
        });
        continue;
      }
      if (typeof value.command !== "string") continue;
      if (typeof value.cwd === "string" && value.cwd.length > 0) {
        notes.leftOut.push(
          `${name} (${ORIGIN_NOTE_LABEL[origin]}): its working folder is left out; Octant starts it in its own folder.`,
        );
      }
      this.#offer(servers, identities, origin, scope, name, {
        type: "stdio",
        command: value.command,
        args: stringArray(value.args),
        env: isRecord(value.env) ? value.env : {},
      });
    }
  }

  #collectVibeServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: ScanNotes,
    scope: "user" | "project",
    config: unknown,
  ): void {
    if (!isRecord(config)) return;
    const declared = config.mcp_servers;
    const entries: ReadonlyArray<unknown> = Array.isArray(declared)
      ? declared
      : isRecord(declared)
        ? Object.entries(declared).map(([name, value]) =>
            isRecord(value) ? { ...value, name } : value,
          )
        : [];
    for (const value of entries) {
      if (!isRecord(value) || typeof value.name !== "string") continue;
      if (value.disabled === true || value.enabled === false) continue;
      const name = value.name;
      const transport = typeof value.transport === "string" ? value.transport : "";
      if (transport === "stdio") {
        if (typeof value.command !== "string") continue;
        this.#offer(servers, identities, "mistral-vibe", scope, name, {
          type: "stdio",
          command: value.command,
          args: stringArray(value.args),
          env: isRecord(value.env) ? value.env : {},
        });
        continue;
      }
      if (transport === "http" || transport === "streamable-http") {
        if (typeof value.url !== "string") continue;
        this.#offer(servers, identities, "mistral-vibe", scope, name, {
          type: "streamable-http",
          url: value.url,
          headers: vibeHeaders(value),
        });
        continue;
      }
      notes.leftOut.push(
        `${name} (Mistral Vibe): its ${transport || "unknown"} transport is not one Octant connects to.`,
      );
    }
  }

  async #readFirstJson(paths: ReadonlyArray<string>, owner: FileOwner): Promise<unknown> {
    for (const path of paths) {
      const parsed = await this.#readJson(path, MAX_CONFIG_BYTES, owner);
      if (parsed !== undefined) return parsed;
    }
    return undefined;
  }

  #readJson(path: string, maxBytes = MAX_CONFIG_BYTES, owner?: FileOwner): Promise<unknown> {
    return this.#readParsed(path, parseJsonc, maxBytes, owner);
  }

  #readToml(path: string, owner?: FileOwner): Promise<unknown> {
    return this.#readParsed(path, parseToml, MAX_CONFIG_BYTES, owner);
  }

  /**
   * A file's contents, or undefined when it is missing, empty, too large or
   * not what its name says. Every case but the first two is told to the scan:
   * a tool's servers would otherwise be missing without a word.
   */
  async #readParsed(
    path: string,
    parse: (text: string) => unknown,
    maxBytes: number,
    owner: FileOwner | undefined,
  ): Promise<unknown> {
    try {
      const text = (await this.#readFile(path)).replace(/^\uFEFF/, "");
      if (text.trim() === "") return undefined;
      if (Buffer.byteLength(text, "utf8") <= maxBytes) return parse(text);
    } catch (error) {
      if (isMissingFile(error)) return undefined;
    }
    const file = this.#shownPath(path);
    if (owner?.notes.unread.some((entry) => entry.file === file) === false) {
      owner.notes.unread.push({ origin: owner.origin, file });
    }
    return undefined;
  }

  /** A path as the person writes it, from their home folder where it is inside it. */
  #shownPath(path: string): string {
    const inside = relative(this.#options.home, path);
    const outside = inside.startsWith("..") || isAbsolute(inside);
    return (outside ? path : join("~", inside)).slice(-512);
  }
}

function isMissingFile(error: unknown): boolean {
  const code = isRecord(error) ? error.code : undefined;
  return code === "ENOENT" || code === "ENOTDIR";
}

function parseJsonc(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    const stripped = stripJsonc(text);
    if (stripped === undefined) throw error;
    return JSON.parse(stripped) as unknown;
  }
}

function stringArray(value: unknown): ReadonlyArray<string> {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function skippedTransport(value: Record<string, unknown>, http: HttpShape): string | undefined {
  const type = typeof value.type === "string" ? value.type : "";
  const transport = typeof value.transport === "string" ? value.transport : "";
  if (type === "sse" || transport === "sse") return "sse";
  if (http === "httpUrl" && typeof value.url === "string" && value.httpUrl === undefined) {
    return "sse";
  }
  if (http === "cline" && typeof value.url === "string" && type !== "streamableHttp") {
    return type || "sse";
  }
  if (type.length > 0 && type !== "stdio" && type !== "local" && type !== "http") {
    return type;
  }
  if (transport.length > 0 && transport !== "stdio" && transport !== "http") {
    return transport;
  }
  return undefined;
}

function namedServer(value: Record<string, unknown>, http: HttpShape): FoundTransport | undefined {
  const type = typeof value.type === "string" ? value.type : "";
  const transport = typeof value.transport === "string" ? value.transport : "";
  if (type === "sse" || transport === "sse") return undefined;
  const headers: Record<string, unknown> = isRecord(value.headers) ? { ...value.headers } : {};
  const bearer =
    typeof value.bearerTokenEnvVar === "string"
      ? value.bearerTokenEnvVar
      : typeof value.bearer_token_env_var === "string"
        ? value.bearer_token_env_var
        : undefined;
  if (bearer !== undefined && headers.Authorization === undefined) {
    headers.Authorization = `Bearer \${${bearer}}`;
  }
  const env = isRecord(value.env) ? value.env : {};
  const stdio = (): FoundTransport | undefined =>
    typeof value.command === "string"
      ? { type: "stdio", command: value.command, args: stringArray(value.args), env }
      : undefined;
  const httpServer = (url: unknown): FoundTransport | undefined =>
    typeof url === "string" ? { type: "streamable-http", url, headers } : undefined;

  if (http === "cline") {
    if (type === "streamableHttp") return httpServer(value.url);
    if (type === "" || type === "stdio") return stdio();
    return undefined;
  }
  if (http === "httpUrl") {
    if (typeof value.httpUrl === "string") return httpServer(value.httpUrl);
    if (typeof value.url === "string") return undefined;
    return stdio();
  }
  if (http === "serverUrl") {
    return httpServer(value.serverUrl) ?? httpServer(value.url) ?? stdio();
  }
  if (http === "url") {
    if (typeof value.url === "string" && type !== "stdio" && type !== "local") {
      return httpServer(value.url);
    }
    return stdio();
  }
  // Claude Code and Copilot: an explicit http type, else a command, else a URL.
  if (type === "http" || type === "streamable-http" || type === "streamableHttp") {
    return httpServer(value.url);
  }
  if (type === "local" || type === "stdio" || typeof value.command === "string") return stdio();
  if (typeof value.url === "string") return httpServer(value.url);
  return undefined;
}

/**
 * Most tools nest servers under `mcpServers`. Copilot's project files may also
 * be a bare map of servers (docs.github.com, Adding MCP servers for Copilot CLI).
 */
function mcpServerMap(
  config: Record<string, unknown>,
  origin: DiscoveredAgentToolingOrigin,
): unknown {
  if (isRecord(config.mcpServers)) return config.mcpServers;
  if (origin !== "copilot") return undefined;
  const values = Object.values(config);
  if (values.length === 0) return undefined;
  return values.every(
    (value) =>
      isRecord(value) &&
      (typeof value.command === "string" ||
        typeof value.url === "string" ||
        typeof value.type === "string"),
  )
    ? config
    : undefined;
}

/**
 * OpenCode 1 wrote servers as `mcp.<name>`; OpenCode 2 writes `mcp.servers.<name>`.
 * A key named `servers` that is itself a server is kept; otherwise the nested
 * map wins for the same name.
 */
function openCodeServers(mcp: Record<string, unknown>): ReadonlyArray<readonly [string, unknown]> {
  const nested = isRecord(mcp.servers) && !isOpenCodeServer(mcp.servers) ? mcp.servers : undefined;
  const entries: Array<readonly [string, unknown]> = Object.entries(mcp).filter(
    ([name]) => name !== "servers" || nested === undefined,
  );
  if (nested === undefined) return entries;
  for (const [name, entry] of Object.entries(nested)) entries.push([name, entry]);
  return entries;
}

function isOpenCodeServer(value: Record<string, unknown>): boolean {
  return value.type === "local" || value.type === "remote";
}

/**
 * Private identity of one connection: name, transport, argument boundaries,
 * and every environment value or header that would be imported. Serialized as
 * JSON so delimiters inside arguments or values cannot collide; distinct
 * connections with the same command line stay separate rows, while the listing
 * still shows only the command or address.
 */
function connectionIdentity(request: UserAddedMcpServerRequest): string {
  const rows = request.server.type === "stdio" ? request.server.env : request.server.headers;
  const normalizedRows = [...rows]
    .map((row) => [row.name, row.value, row.secret] as const)
    .sort((left, right) => {
      if (left[0] !== right[0]) return left[0] < right[0] ? -1 : 1;
      if (left[1] !== right[1]) return left[1] < right[1] ? -1 : 1;
      return Number(left[2]) - Number(right[2]);
    });
  const transport =
    request.server.type === "stdio"
      ? (["stdio", request.server.command, request.server.args] as const)
      : (["streamable-http", request.server.url] as const);
  return JSON.stringify([request.name, transport, normalizedRows]);
}

function hasSource(
  listing: DiscoveredMcpServer,
  origin: DiscoveredAgentToolingOrigin,
  scope: "user" | "project",
): boolean {
  if (listing.origin === origin && listing.scope === scope) return true;
  return listing.alsoFound.some((source) => source.origin === origin && source.scope === scope);
}

function isAddable(listing: DiscoveredMcpServer): boolean {
  return listing.unsupportedPlaceholders.length === 0 && listing.needsValues.length === 0;
}

function collectPlaceholders(field: string, unsupported: string[]): void {
  for (const match of field.matchAll(VARIABLE)) {
    if (match[1] !== undefined) unsupported.push(match[1]);
  }
  for (const match of field.matchAll(OPENCODE_ENV)) {
    if (match[1] !== undefined) unsupported.push(match[1]);
  }
}

function vibeHeaders(value: Record<string, unknown>): Readonly<Record<string, unknown>> {
  const headers: Record<string, unknown> = {};
  const auth = isRecord(value.auth) ? value.auth : {};
  if (isRecord(value.headers)) Object.assign(headers, value.headers);
  if (isRecord(auth.headers)) Object.assign(headers, auth.headers);
  const envName =
    typeof value.api_key_env === "string"
      ? value.api_key_env
      : typeof auth.api_key_env === "string"
        ? auth.api_key_env
        : undefined;
  if (envName !== undefined) {
    const header =
      typeof value.api_key_header === "string"
        ? value.api_key_header
        : typeof auth.api_key_header === "string"
          ? auth.api_key_header
          : "Authorization";
    const format =
      typeof value.api_key_format === "string"
        ? value.api_key_format
        : typeof auth.api_key_format === "string"
          ? auth.api_key_format
          : "Bearer {token}";
    headers[header] = format.replace("{token}", `\${${envName}}`);
  }
  return headers;
}

/**
 * Strips `//` and `/* * /` comments and trailing commas from JSONC text
 * without touching characters inside quoted string literals. Returns undefined
 * when a block comment is unterminated.
 */
function stripJsonc(content: string): string | undefined {
  let withoutComments = "";
  let inString = false;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < content.length; index += 1) {
    const character = content[index];
    const next = content[index + 1];
    if (lineComment) {
      if (character === "\n") {
        lineComment = false;
        withoutComments += character;
      }
      continue;
    }
    if (blockComment) {
      if (character === "*" && next === "/") {
        blockComment = false;
        index += 1;
      } else if (character === "\n") withoutComments += character;
      continue;
    }
    if (inString) {
      withoutComments += character;
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
      withoutComments += character;
      continue;
    }
    if (character === "/" && next === "/") {
      lineComment = true;
      index += 1;
      continue;
    }
    if (character === "/" && next === "*") {
      blockComment = true;
      index += 1;
      continue;
    }
    withoutComments += character;
  }
  if (blockComment) return undefined;

  let output = "";
  inString = false;
  escaped = false;
  let previousToken = "";
  for (let index = 0; index < withoutComments.length; index += 1) {
    const character = withoutComments[index] ?? "";
    if (inString) {
      output += character;
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') {
        inString = false;
        previousToken = '"';
      }
      continue;
    }
    if (character === '"') {
      inString = true;
      output += character;
      continue;
    }
    if (
      character === "," &&
      previousToken !== "" &&
      previousToken !== "[" &&
      previousToken !== "{" &&
      previousToken !== ","
    ) {
      let ahead = index + 1;
      while (ahead < withoutComments.length && /\s/.test(withoutComments[ahead] ?? "")) {
        ahead += 1;
      }
      const following = withoutComments[ahead];
      if (following === "}" || following === "]") continue;
    }
    output += character;
    if (!/\s/.test(character)) previousToken = character;
  }
  return output;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 32);
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** A token count as Claude Code takes it from the environment: `200000` or `200k`. */
function tokenCount(value: unknown): number | undefined {
  const match = /^(\d+)(k?)$/i.exec(String(value ?? "").trim());
  if (match === null) return undefined;
  return positiveInteger(Number(match[1]) * (match[2] === "" ? 1 : 1000));
}

/** The windows `/autocompact` saves, one per model, under `modelSettings`. */
function savedModelWindows(
  settings: unknown,
): ReadonlyArray<{ readonly model: string; readonly window: number | "auto" }> {
  if (!isRecord(settings) || !isRecord(settings.modelSettings)) return [];
  return Object.entries(settings.modelSettings)
    .flatMap(([name, entry]) => {
      const model = name.trim();
      if (model.length === 0 || model.length > 256 || !isRecord(entry)) return [];
      const window =
        entry.autoCompactWindow === "auto" ? "auto" : positiveInteger(entry.autoCompactWindow);
      return window === undefined ? [] : [{ model, window } as const];
    })
    .slice(0, 64);
}

/** Claude Code reads its switches as on for any value but empty, `0` or `false`. */
function isTruthyFlag(value: unknown): boolean {
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
    return false;
  }
  const text = String(value).trim().toLowerCase();
  return text.length > 0 && text !== "0" && text !== "false";
}
