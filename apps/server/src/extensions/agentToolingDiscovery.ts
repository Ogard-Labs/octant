import { createHash } from "node:crypto";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ProviderInstanceId } from "@octant/contracts";
import type {
  ClaudeCompactionSettings,
  DiscoveredAgentToolingListing,
  DiscoveredAgentToolingOrigin,
  DiscoveredMcpServer,
  DiscoveredPlugin,
  RuntimeCompactionDefaults,
  UserAddedMcpServerRequest,
} from "@octant/contracts/extension-rpc";
import {
  looksLikeAgentPlugin,
  type AgentPluginsPackageEntry,
} from "@octant/plugin-host/agent-plugins";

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
 * on an ordinary computer; its compaction switches are read past the usual
 * limit so a long history does not read as the runtime's defaults.
 */
const MAX_CLAUDE_GLOBAL_BYTES = 8 * 1024 * 1024;

const ORIGIN_ID_PREFIX: Readonly<Record<DiscoveredAgentToolingOrigin, string>> = {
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

export interface AgentToolingDiscoveryOptions {
  readonly home: string;
  /** The folders of the Projects this host knows, for a Project's own `.mcp.json` and local servers. */
  readonly projectRoots: () => ReadonlyArray<string>;
  /** The environment the other tools would read `${VAR}` and token variables from. */
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly parseToml: (text: string) => unknown;
  /** Absent reads the default folder alone, with no accounts. */
  readonly claudeFolders?: () => Promise<ClaudeSettingsFolders>;
  readonly fs?: {
    readonly readFile: (path: string) => Promise<string>;
    readonly readdir: (path: string) => Promise<ReadonlyArray<string>>;
    readonly isDirectory: (path: string) => Promise<boolean>;
    readonly realpath: (path: string) => Promise<string>;
  };
}

interface DiscoveredServerRecord {
  readonly listing: DiscoveredMcpServer;
  readonly request: UserAddedMcpServerRequest;
}

/** Why a listed server cannot be added from here, as the route words it. */
export type DiscoveredServerRefusal =
  | { readonly kind: "unsupported-placeholders"; readonly names: ReadonlyArray<string> }
  | { readonly kind: "needs-values"; readonly names: ReadonlyArray<string> };

interface DiscoveredPluginRecord {
  readonly listing: DiscoveredPlugin;
  readonly absolutePath: string;
}

/**
 * Reads what other agent tools keep on this computer, read-only, and offers
 * it to the person: the MCP servers in their configuration and the plugins
 * Claude Code and Codex installed. Nothing is added, trusted or enabled by
 * listing; the person's click on one item is what imports that one item, and
 * Octant never writes to the other tools' files.
 */
export class AgentToolingDiscovery {
  readonly #options: AgentToolingDiscoveryOptions;
  readonly #fs: NonNullable<AgentToolingDiscoveryOptions["fs"]>;
  #servers = new Map<string, DiscoveredServerRecord>();
  #plugins = new Map<string, DiscoveredPluginRecord>();

  constructor(options: AgentToolingDiscoveryOptions) {
    this.#options = options;
    this.#fs = options.fs ?? {
      readFile: (path) => readFile(path, "utf8"),
      readdir: (path) => readdir(path),
      isDirectory: async (path) => {
        try {
          return (await stat(path)).isDirectory();
        } catch {
          return false;
        }
      },
      realpath: (path) => realpath(path),
    };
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

  /** The folder behind a listed plugin, by its id. The path never leaves the host. */
  pluginPath(id: string): string | undefined {
    return this.#plugins.get(id)?.absolutePath;
  }

  async list(): Promise<DiscoveredAgentToolingListing> {
    const servers = new Map<string, DiscoveredServerRecord>();
    const identities = new Map<string, string>();
    const plugins = new Map<string, DiscoveredPluginRecord>();
    const notes: string[] = [];
    await this.#claudeCodeServers(servers, identities, notes);
    await this.#claudeCodePlugins(plugins, notes);
    await this.#codexServers(servers, identities, notes);
    await this.#codexPlugins(plugins, notes);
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
    this.#plugins = plugins;
    return {
      servers: [...servers.values()].map((record) => record.listing).slice(0, 256),
      plugins: [...plugins.values()].map((record) => record.listing).slice(0, 256),
      notes: [...new Set(notes)].slice(0, 64),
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

  async #claudeCodeServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: string[],
  ): Promise<void> {
    const config = await this.#readJson(join(this.#options.home, ".claude.json"));
    const roots = this.#options.projectRoots();
    if (isRecord(config)) {
      this.#collectClaudeServers(servers, identities, notes, config.mcpServers, "user");
      const projects = isRecord(config.projects) ? config.projects : {};
      for (const root of roots) {
        const entry = projects[root] ?? projects[`${root}/`];
        if (isRecord(entry))
          this.#collectClaudeServers(servers, identities, notes, entry.mcpServers, "project");
      }
    }
    for (const root of roots) {
      const projectConfig = await this.#readJson(join(root, ".mcp.json"));
      if (isRecord(projectConfig)) {
        this.#collectClaudeServers(servers, identities, notes, projectConfig.mcpServers, "project");
      }
    }
  }

  #collectClaudeServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: string[],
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
    notes: string[],
  ): Promise<void> {
    const config = await this.#readToml(join(this.#options.home, ".codex", "config.toml"));
    if (!isRecord(config) || !isRecord(config.mcp_servers)) return;
    this.#collectCodexLike(
      servers,
      identities,
      notes,
      "codex",
      "user",
      config.mcp_servers,
      "http_headers",
    );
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
  ): void {
    const built = this.#buildOffer(origin, scope, name, found);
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
    notes: string[],
  ): Promise<void> {
    const configDir = join(this.#options.home, ".config", "opencode");
    const user = await this.#readFirstJson([
      join(configDir, "opencode.jsonc"),
      join(configDir, "opencode.json"),
    ]);
    this.#collectOpenCodeLike(servers, identities, notes, "opencode", "user", user);
    for (const root of this.#options.projectRoots()) {
      const project = await this.#readFirstJson([
        join(root, "opencode.jsonc"),
        join(root, "opencode.json"),
        join(root, ".opencode", "opencode.jsonc"),
        join(root, ".opencode", "opencode.json"),
      ]);
      this.#collectOpenCodeLike(servers, identities, notes, "opencode", "project", project);
    }
  }

  async #kiloServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: string[],
  ): Promise<void> {
    const configDir = join(this.#options.home, ".config", "kilo");
    const user = await this.#readFirstJson([
      join(configDir, "kilo.jsonc"),
      join(configDir, "kilo.json"),
      join(configDir, "config.json"),
    ]);
    this.#collectOpenCodeLike(servers, identities, notes, "kilo", "user", user);
    for (const root of this.#options.projectRoots()) {
      const project = await this.#readFirstJson([
        join(root, ".kilo", "kilo.jsonc"),
        join(root, ".kilo", "kilo.json"),
        join(root, "kilo.jsonc"),
        join(root, "kilo.json"),
      ]);
      this.#collectOpenCodeLike(servers, identities, notes, "kilo", "project", project);
    }
  }

  async #grokServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: string[],
  ): Promise<void> {
    const config = await this.#readToml(join(this.#options.home, ".grok", "config.toml"));
    if (isRecord(config) && isRecord(config.mcp_servers)) {
      this.#collectCodexLike(
        servers,
        identities,
        notes,
        "grok",
        "user",
        config.mcp_servers,
        "headers",
      );
    }
    for (const root of this.#options.projectRoots()) {
      const project = await this.#readToml(join(root, ".grok", "config.toml"));
      if (isRecord(project) && isRecord(project.mcp_servers)) {
        this.#collectCodexLike(
          servers,
          identities,
          notes,
          "grok",
          "project",
          project.mcp_servers,
          "headers",
        );
      }
    }
  }

  async #geminiServers(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: string[],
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
    notes: string[],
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
    notes: string[],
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
    notes: string[],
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
    notes: string[],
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
    notes: string[],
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
    notes: string[],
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
        join(root, ".mcp.json"),
        "project",
        "typed-url",
      );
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
    notes: string[],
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
    notes: string[],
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
    notes: string[],
  ): Promise<void> {
    const config = await this.#readToml(join(this.#options.home, ".vibe", "config.toml"));
    this.#collectVibeServers(servers, identities, notes, "user", config);
    for (const root of this.#options.projectRoots()) {
      const project = await this.#readToml(join(root, ".vibe", "config.toml"));
      this.#collectVibeServers(servers, identities, notes, "project", project);
    }
  }

  async #collectJsonMcp(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: string[],
    origin: DiscoveredAgentToolingOrigin,
    path: string,
    scope: "user" | "project",
    http: HttpShape,
  ): Promise<void> {
    const config = await this.#readJson(path);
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
    notes: string[],
    origin: DiscoveredAgentToolingOrigin,
    scope: "user" | "project",
    declared: unknown,
    options: { readonly http: HttpShape },
  ): void {
    if (!isRecord(declared)) return;
    for (const [name, value] of Object.entries(declared)) {
      if (!isRecord(value) || value.disabled === true || value.enabled === false) continue;
      const found = namedServer(value, options.http);
      if (found === undefined) {
        const skipped = skippedTransport(value, options.http);
        if (skipped !== undefined) {
          notes.push(
            `${name} (${ORIGIN_NOTE_LABEL[origin]}): its ${skipped} transport is not one Octant connects to.`,
          );
        }
        continue;
      }
      if (found.type === "stdio" && typeof value.cwd === "string" && value.cwd.length > 0) {
        notes.push(
          `${name} (${ORIGIN_NOTE_LABEL[origin]}): its working folder is left out; Octant starts it in its own folder.`,
        );
      }
      this.#offer(servers, identities, origin, scope, name, found);
    }
  }

  #collectOpenCodeLike(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: string[],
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
          notes.push(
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
      notes.push(
        `${name} (${ORIGIN_NOTE_LABEL[origin]}): its ${type} transport is not one Octant connects to.`,
      );
    }
  }

  #collectCodexLike(
    servers: Map<string, DiscoveredServerRecord>,
    identities: Map<string, string>,
    notes: string[],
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
        notes.push(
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
    notes: string[],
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
      notes.push(
        `${name} (Mistral Vibe): its ${transport || "unknown"} transport is not one Octant connects to.`,
      );
    }
  }

  async #claudeCodePlugins(
    plugins: Map<string, DiscoveredPluginRecord>,
    notes: string[],
  ): Promise<void> {
    const pluginsRoot = join(this.#options.home, ".claude", "plugins");
    const settings = await this.#readJson(join(this.#options.home, ".claude", "settings.json"));
    const enabled =
      isRecord(settings) && isRecord(settings.enabledPlugins) ? settings.enabledPlugins : {};
    const candidates = new Map<string, { readonly name: string; readonly version?: string }>();
    const installed = await this.#readJson(join(pluginsRoot, "installed_plugins.json"));
    collectInstallPaths(installed, undefined, (path, name, version) => {
      candidates.set(path, { name, ...(version === undefined ? {} : { version }) });
    });
    for (const marketplace of await this.#dirs(join(pluginsRoot, "cache"))) {
      for (const plugin of await this.#dirs(join(pluginsRoot, "cache", marketplace))) {
        for (const version of await this.#dirs(join(pluginsRoot, "cache", marketplace, plugin))) {
          candidates.set(join(pluginsRoot, "cache", marketplace, plugin, version), {
            name: `${plugin}@${marketplace}`,
            version,
          });
        }
      }
    }
    for (const synced of await this.#dirs(join(pluginsRoot, "synced"))) {
      const root = join(pluginsRoot, "synced", synced);
      for (const found of await this.#pluginFoldersUnder(root, 3)) {
        const folder =
          found
            .split("/")
            .filter((part) => part.length > 0)
            .pop() ?? synced;
        candidates.set(found, { name: `${folder}@synced` });
      }
    }
    for (const [path, candidate] of candidates) {
      await this.#offerPlugin(
        plugins,
        notes,
        "claude-code",
        path,
        candidate.name,
        candidate.version,
        () => {
          const flag = enabled[candidate.name];
          return typeof flag === "boolean" ? flag : true;
        },
      );
    }
  }

  async #codexPlugins(
    plugins: Map<string, DiscoveredPluginRecord>,
    notes: string[],
  ): Promise<void> {
    const config = await this.#readToml(join(this.#options.home, ".codex", "config.toml"));
    const declared = isRecord(config) && isRecord(config.plugins) ? config.plugins : {};
    const cache = join(this.#options.home, ".codex", "plugins", "cache");
    for (const marketplace of await this.#dirs(cache)) {
      for (const plugin of await this.#dirs(join(cache, marketplace))) {
        const versions = [...(await this.#dirs(join(cache, marketplace, plugin)))].sort();
        const version = versions.at(-1);
        if (version === undefined) continue;
        const name = `${plugin}@${marketplace}`;
        await this.#offerPlugin(
          plugins,
          notes,
          "codex",
          join(cache, marketplace, plugin, version),
          name,
          version,
          () => {
            const entry = declared[name];
            return isRecord(entry) && entry.enabled === true;
          },
        );
      }
    }
  }

  async #offerPlugin(
    plugins: Map<string, DiscoveredPluginRecord>,
    notes: string[],
    origin: DiscoveredAgentToolingOrigin,
    path: string,
    name: string,
    version: string | undefined,
    enabledThere: () => boolean,
  ): Promise<void> {
    if (!(await this.#fs.isDirectory(path))) return;
    let canonical: string;
    try {
      canonical = await this.#fs.realpath(path);
    } catch {
      return;
    }
    const format = await this.#pluginFormat(canonical);
    if (format === undefined) {
      notes.push(`${name}: no plugin files Octant can read were found in its folder.`);
      return;
    }
    const id = `${origin === "codex" ? "codex" : "claude"}-${digest(`${origin}\0${canonical}`)}`;
    if (plugins.has(id)) return;
    plugins.set(id, {
      listing: {
        id,
        origin,
        name: name.slice(0, 128),
        ...(version === undefined ? {} : { version: version.slice(0, 64) }),
        format,
        enabledThere: enabledThere(),
      },
      absolutePath: canonical,
    });
  }

  async #pluginFormat(
    folder: string,
  ): Promise<"agent-plugins" | "codex-plugin" | "claude-plugin" | undefined> {
    const names = new Set(await this.#names(folder));
    if (names.has("plugin.json")) {
      const manifest = await this.#readJson(join(folder, "plugin.json"));
      const entries: AgentPluginsPackageEntry[] = [
        {
          path: "plugin.json",
          kind: "file",
          content: new TextEncoder().encode(JSON.stringify(manifest ?? null)),
        },
      ];
      if (looksLikeAgentPlugin(entries)) return "agent-plugins";
    }
    if (await this.#fs.isDirectory(join(folder, ".codex-plugin"))) {
      if ((await this.#names(join(folder, ".codex-plugin"))).includes("plugin.json")) {
        return "codex-plugin";
      }
    }
    if (
      names.has(".mcp.json") ||
      (await this.#fs.isDirectory(join(folder, "skills"))) ||
      ((await this.#fs.isDirectory(join(folder, ".claude-plugin"))) &&
        (await this.#names(join(folder, ".claude-plugin"))).includes("plugin.json"))
    ) {
      return "claude-plugin";
    }
    return undefined;
  }

  async #pluginFoldersUnder(root: string, depth: number): Promise<ReadonlyArray<string>> {
    if ((await this.#pluginFormat(root)) !== undefined) return [root];
    if (depth === 0) return [];
    const found: string[] = [];
    for (const child of await this.#dirs(root)) {
      if (child.startsWith(".")) continue;
      found.push(...(await this.#pluginFoldersUnder(join(root, child), depth - 1)));
    }
    return found;
  }

  async #dirs(path: string): Promise<ReadonlyArray<string>> {
    const names = await this.#names(path);
    const dirs: string[] = [];
    for (const name of names) {
      if (name.startsWith(".")) continue;
      if (await this.#fs.isDirectory(join(path, name))) dirs.push(name);
    }
    return dirs.sort();
  }

  async #names(path: string): Promise<ReadonlyArray<string>> {
    try {
      return await this.#fs.readdir(path);
    } catch {
      return [];
    }
  }

  async #readFirstJson(paths: ReadonlyArray<string>): Promise<unknown> {
    for (const path of paths) {
      const parsed = await this.#readJson(path);
      if (parsed !== undefined) return parsed;
    }
    return undefined;
  }

  async #readJson(path: string, maxBytes = MAX_CONFIG_BYTES): Promise<unknown> {
    try {
      const text = await this.#readBounded(path, maxBytes);
      if (text === undefined) return undefined;
      try {
        return JSON.parse(text) as unknown;
      } catch {
        const stripped = stripJsonc(text);
        if (stripped === undefined) return undefined;
        try {
          return JSON.parse(stripped) as unknown;
        } catch {
          return undefined;
        }
      }
    } catch {
      return undefined;
    }
  }

  async #readToml(path: string): Promise<unknown> {
    try {
      const text = await this.#readBounded(path);
      if (text === undefined) return undefined;
      return this.#options.parseToml(text);
    } catch {
      return undefined;
    }
  }

  async #readBounded(path: string, maxBytes = MAX_CONFIG_BYTES): Promise<string | undefined> {
    const text = await this.#fs.readFile(path);
    if (Buffer.byteLength(text, "utf8") > maxBytes) return undefined;
    return text.replace(/^\uFEFF/, "");
  }
}

/**
 * Walks Claude Code's install records for every `installPath`, naming each
 * by the nearest `name@marketplace` key above it. The file's exact shape is
 * not relied on, only that an install record names its folder that way.
 */
function collectInstallPaths(
  value: unknown,
  nearestName: string | undefined,
  visit: (path: string, name: string, version: string | undefined) => void,
): void {
  if (Array.isArray(value)) {
    for (const entry of value) collectInstallPaths(entry, nearestName, visit);
    return;
  }
  if (!isRecord(value)) return;
  if (typeof value.installPath === "string" && nearestName !== undefined) {
    visit(
      value.installPath,
      nearestName,
      typeof value.version === "string" ? value.version : undefined,
    );
    return;
  }
  for (const [key, entry] of Object.entries(value)) {
    collectInstallPaths(entry, key.includes("@") ? key : nearestName, visit);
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
