import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import {
  CONNECTOR_PACKAGE_PREFIX,
  connectorById,
  connectorPackageName,
  PAPER_LOCAL_SETUP,
  type ConnectorAuth,
} from "@octant/domain";
import type { UserAddedMcpServerRequest } from "@octant/contracts/extension-rpc";
import type { GithubMcpPermissionProfile } from "@octant/contracts/host-oauth";
import type { ExtensionPackageState, ExtensionSource } from "@octant/contracts/extensions";
import {
  AGENT_PLUGINS_MCP_SCHEMA,
  AGENT_PLUGINS_NAME_PATTERN,
  AGENT_PLUGINS_PLUGIN_SCHEMA,
  validateAgentPluginsMcpDocument,
  type AgentPluginsMcpLaunchSpec,
} from "@octant/plugin-host/agent-plugins";
import type { ProviderCredentialStore } from "../providers/credentialBrokerClient";
import type { InstallConnectorPackage } from "./connectorPackageInstall";
import type { LocalPluginFolderRegistry } from "./localPluginFolderRegistry";

/**
 * How a generated package names a secret the broker holds. The whole value is
 * the reference, so a secret is never spliced into a longer string the server
 * could echo in part.
 */
const SECRET_REFERENCE = /^\$\{OCTANT_SECRET:([0-9a-f-]{36})\}$/;
/** A `${NAME}` left in a secret, which would be kept as that literal text. */
const UNRESOLVED_PLACEHOLDER = /\$\{[A-Za-z_][A-Za-z0-9_]*(?::-[^}]*)?\}/;
const RESERVED_ENV = new Set(["PLUGIN_ROOT", "PLUGIN_DATA"]);

export type UserAddedMcpServerSource = Extract<ExtensionSource, { readonly kind: "user-added" }>;

export class UserAddedMcpServerError extends Error {
  override readonly name = "UserAddedMcpServerError";
  readonly category: "invalid" | "conflict" | "unavailable" | "failed";

  constructor(category: UserAddedMcpServerError["category"], message: string) {
    super(message);
    this.category = category;
  }
}

export interface UserAddedMcpServerStoreOptions {
  /** The host's own folder for generated packages, one sub-folder per server. */
  readonly directory: string;
  /** A registry configured with the `user-added` source kind. */
  readonly registry: Pick<LocalPluginFolderRegistry, "register" | "get" | "unregister">;
  /** The broker namespace for secret values; absent on a host with no broker. */
  readonly secrets?: ProviderCredentialStore;
  /**
   * Secrets that come from a linked secret store. `point` records the item
   * reference under the secret id (refusing when the store is locked or the
   * item is missing) and `forget` removes it; neither handles a value.
   */
  readonly linkedSecrets?: LinkedSecretPointers;
  readonly uuid?: () => string;
  /** Installs a catalog command connector's pinned package; absent on a host that cannot. */
  readonly installPackage?: InstallConnectorPackage;
}

export interface LinkedSecretPointers {
  readonly point: (
    secretId: string,
    linked: { readonly store: string; readonly reference: string },
  ) => Promise<
    | { readonly status: "pointed" }
    | { readonly status: "refused" | "uncertain"; readonly message: string }
  >;
  readonly forget: (secretId: string) => Promise<void>;
  /** A definitive reply distinguishes completed local deletion from an unknown outcome. */
  readonly retire?: (secretId: string) => Promise<"cleared" | "uncertain">;
}

export interface GeneratedMcpSignInPolicy {
  /** Source reads require effective activation; registration and consent use current alone. */
  readonly sourceCurrent?: () => boolean;
  readonly url: string;
  readonly mcpPermissionProfile?: GithubMcpPermissionProfile;
  readonly current: () => boolean;
}
type SignInInstalled =
  | {
      readonly source: ExtensionSource;
      readonly components: ReadonlyArray<
        Pick<ExtensionPackageState["components"][number], "component">
      >;
    }
  | undefined;

/**
 * MCP servers a person adds by hand in Settings. Each becomes an ordinary
 * Agent Plugins package the host writes into its own data folder: a manifest
 * and an `mcp.json` with the one server. A value the person marked secret goes
 * to the credential broker and the package carries only a reference, resolved
 * when the server is launched and never written to disk, the journal, or the
 * renderer. Uninstalling the package removes the folder and the secrets.
 */
export class UserAddedMcpServerStore {
  readonly #directory: string;
  readonly #registry: UserAddedMcpServerStoreOptions["registry"];
  readonly #secrets: ProviderCredentialStore | undefined;
  readonly #linkedSecrets: LinkedSecretPointers | undefined;
  readonly #uuid: () => string;
  readonly #installPackage: InstallConnectorPackage | undefined;

  constructor(options: UserAddedMcpServerStoreOptions) {
    this.#directory = options.directory;
    this.#registry = options.registry;
    this.#secrets = options.secrets;
    this.#linkedSecrets = options.linkedSecrets;
    this.#uuid = options.uuid ?? (() => crypto.randomUUID());
    this.#installPackage = options.installPackage;
  }

  async add(request: UserAddedMcpServerRequest): Promise<{ source: UserAddedMcpServerSource }> {
    if (request.localSetupId !== undefined && request.connectorId !== undefined) {
      throw new UserAddedMcpServerError("invalid", "Choose a local setup or a hosted connector.");
    }
    const command = commandConnector(request);
    const slug = localSetupSlug(request) ?? connectorSlug(request) ?? packageSlug(request.name);
    if (request.localSetupId === undefined && slug === PAPER_LOCAL_SETUP.packageName) {
      throw new UserAddedMcpServerError(
        "invalid",
        "This name is reserved for the local Paper setup.",
      );
    }
    if (request.connectorId === undefined && slug.startsWith(CONNECTOR_PACKAGE_PREFIX)) {
      throw new UserAddedMcpServerError(
        "invalid",
        `Names starting with ${CONNECTOR_PACKAGE_PREFIX} are kept for Connectors. Pick another name.`,
      );
    }
    const folder = join(this.#directory, slug);
    if (await exists(folder)) {
      throw new UserAddedMcpServerError("conflict", "A server with this name is already added.");
    }
    const values = request.server.type === "stdio" ? request.server.env : request.server.headers;
    if (values.some((value) => value.linked !== undefined && !value.secret)) {
      throw new UserAddedMcpServerError(
        "invalid",
        "Only a value marked secret can come from a secret store.",
      );
    }
    if (values.some((value) => value.linked !== undefined) && this.#linkedSecrets === undefined) {
      throw new UserAddedMcpServerError(
        "unavailable",
        "This host cannot link a secret store. Link one in Settings, or enter the value instead.",
      );
    }
    if (values.some((value) => value.secret) && this.#secrets === undefined) {
      throw new UserAddedMcpServerError(
        "unavailable",
        "This host cannot keep secrets. Add the server from the Octant app, or without secret values.",
      );
    }
    if (request.server.type === "stdio") {
      for (const value of request.server.env) {
        if (RESERVED_ENV.has(value.name)) {
          throw new UserAddedMcpServerError(
            "invalid",
            `${value.name} is set by Octant and cannot be given a value.`,
          );
        }
      }
    } else {
      validateRemoteUrl(request.server.url);
    }
    const storedSecretIds: string[] = [];
    const resolvedValues: Record<string, string> = {};
    try {
      for (const value of values) {
        if (!value.secret) {
          resolvedValues[value.name] = value.value;
          continue;
        }
        if (value.linked !== undefined) {
          if (value.value.length > 0) {
            throw new UserAddedMcpServerError(
              "invalid",
              `${value.name} comes from a secret store, so it takes no value here.`,
            );
          }
          const secretId = this.#uuid();
          const pointed = await this.#linkedSecrets?.point(secretId, value.linked);
          if (pointed === undefined || pointed.status !== "pointed") {
            throw new UserAddedMcpServerError(
              "invalid",
              pointed?.message ?? `${value.name} could not be linked to the secret store.`,
            );
          }
          storedSecretIds.push(secretId);
          resolvedValues[value.name] = `\${OCTANT_SECRET:${secretId}}`;
          continue;
        }
        if (value.value.length === 0) {
          throw new UserAddedMcpServerError("invalid", `${value.name} is marked secret but empty.`);
        }
        if (UNRESOLVED_PLACEHOLDER.test(value.value)) {
          throw new UserAddedMcpServerError(
            "invalid",
            `${value.name} still holds a placeholder instead of its value.`,
          );
        }
        const secretId = this.#uuid();
        await this.#secrets?.set(secretId, value.value);
        storedSecretIds.push(secretId);
        resolvedValues[value.name] = `\${OCTANT_SECRET:${secretId}}`;
      }
      await mkdir(folder, { recursive: true, mode: 0o700 });
      if (command !== undefined) {
        if (this.#installPackage === undefined) {
          throw new UserAddedMcpServerError(
            "unavailable",
            "This host cannot install connector programs.",
          );
        }
        try {
          await this.#installPackage({ package: command.package, folder });
        } catch (error) {
          throw new UserAddedMcpServerError(
            "failed",
            error instanceof Error ? error.message : "The connector could not be installed.",
          );
        }
        if (command.stateFileEnv !== undefined) {
          resolvedValues[command.stateFileEnv] = "${PLUGIN_DATA}/tokens.json";
        }
        for (const fixed of command.env) resolvedValues[fixed.name] = fixed.value;
      }
      const server =
        command !== undefined
          ? {
              type: "stdio",
              command: "node",
              args: [
                `\${PLUGIN_ROOT}/node_modules/${command.package.name}/${command.package.entry}`,
              ],
              env: resolvedValues,
            }
          : request.server.type === "stdio"
            ? {
                type: "stdio",
                command: request.server.command,
                args: request.server.args,
                env: resolvedValues,
              }
            : { type: "streamable-http", url: request.server.url, headers: resolvedValues };
      await writeFile(
        join(folder, "plugin.json"),
        `${JSON.stringify(
          {
            $schema: AGENT_PLUGINS_PLUGIN_SCHEMA,
            name: slug,
            version: "1.0.0",
            description: `${request.name} (added in Settings)`,
            // Inspection requires every package to state its license. This one
            // is the person's own server entry, not third-party code, and the
            // label says so rather than inventing an SPDX identifier.
            license: "Your own server settings",
          },
          null,
          2,
        )}\n`,
        { mode: 0o600 },
      );
      await writeFile(
        join(folder, "mcp.json"),
        `${JSON.stringify(
          { $schema: AGENT_PLUGINS_MCP_SCHEMA, mcpServers: { [request.name]: server } },
          null,
          2,
        )}\n`,
        { mode: 0o600 },
      );
      if (
        command === undefined &&
        request.connectorId === undefined &&
        request.localSetupId === undefined &&
        request.server.type === "stdio" &&
        request.server.allowNetwork === true
      ) {
        const optionsDir = this.#optionsDirectory();
        await mkdir(optionsDir, { recursive: true, mode: 0o700 });
        await writeFile(
          join(optionsDir, `${slug}.json`),
          `${JSON.stringify({ allowNetwork: true }, null, 2)}\n`,
          { mode: 0o600 },
        );
      }
      const registered = await this.#registry.register(folder);
      if (registered.source.kind !== "user-added") {
        throw new UserAddedMcpServerError("failed", "The server could not be registered.");
      }
      return { source: registered.source };
    } catch (error) {
      await rm(folder, { recursive: true, force: true }).catch(() => undefined);
      await rm(join(this.#optionsDirectory(), `${slug}.json`), { force: true }).catch(
        () => undefined,
      );
      for (const secretId of storedSecretIds) {
        await this.#linkedSecrets?.forget(secretId).catch(() => undefined);
        await this.#secrets?.delete(secretId).catch(() => undefined);
      }
      if (error instanceof UserAddedMcpServerError) throw error;
      throw new UserAddedMcpServerError(
        "invalid",
        error instanceof Error ? error.message : "The server could not be added.",
      );
    }
  }

  /**
   * Whether the host wrote the package with this source reference for a server
   * the person added. Installing a package rewrites its manifest source to a
   * generic kind, so the manifest cannot vouch for itself: only this host's
   * own registry of generated folders can.
   */
  owns(sourceRef: string): boolean {
    return this.#registry.get(sourceRef) !== undefined;
  }

  catalogConnector(sourceRef: string): ReturnType<typeof connectorById> {
    const registered = this.#registry.get(sourceRef);
    if (registered === undefined) return undefined;
    const folder = basename(registered.absolutePath);
    if (!folder.startsWith(CONNECTOR_PACKAGE_PREFIX)) return undefined;
    return connectorById(folder.slice(CONNECTOR_PACKAGE_PREFIX.length));
  }

  /**
   * Whether that package is a server the person typed in themselves, not a
   * catalog connector (a reserved `connector-<id>` folder) or a local setup.
   */
  addedByHand(sourceRef: string): boolean {
    const registered = this.#registry.get(sourceRef);
    return (
      registered !== undefined &&
      !basename(registered.absolutePath).startsWith(CONNECTOR_PACKAGE_PREFIX) &&
      this.localSetupId(sourceRef) === undefined
    );
  }

  /**
   * Whether the person explicitly opted this hand-added stdio server into
   * outbound network access outside Strict. Stored beside the host's generated
   * package directory (never inside `mcp.json`), so external packages and
   * catalog connectors can never claim it.
   */
  allowNetwork(sourceRef: string): boolean {
    if (!this.addedByHand(sourceRef)) return false;
    const registered = this.#registry.get(sourceRef);
    if (registered === undefined) return false;
    const slug = basename(registered.absolutePath);
    if (!AGENT_PLUGINS_NAME_PATTERN.test(slug)) return false;
    const file = join(this.#optionsDirectory(), `${slug}.json`);
    try {
      const info = lstatSync(file);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 4096) return false;
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      return (
        typeof parsed === "object" &&
        parsed !== null &&
        (parsed as { readonly allowNetwork?: unknown }).allowNetwork === true
      );
    } catch {
      return false;
    }
  }

  #optionsDirectory(): string {
    return join(this.#directory, ".octant-options");
  }

  /**
   * The hosts a package may reach, from the bundled catalog entry whose
   * reserved `connector-<id>` folder this host wrote. The package never names
   * its own: a third-party package or a hand-added server cannot hold that
   * folder name, so it gets none.
   */
  egressHosts(
    sourceRef: string,
    lookup: (id: string) => { readonly egress?: ReadonlyArray<string> } | undefined = connectorById,
  ): ReadonlyArray<string> | undefined {
    const registered = this.#registry.get(sourceRef);
    if (registered === undefined) return undefined;
    const name = basename(registered.absolutePath);
    if (!name.startsWith(CONNECTOR_PACKAGE_PREFIX)) return undefined;
    const hosts = lookup(name.slice(CONNECTOR_PACKAGE_PREFIX.length))?.egress;
    return hosts === undefined || hosts.length === 0 ? undefined : hosts;
  }

  /** Whether this vouched connector folder keeps a login that only one process may use. */
  exclusive(
    sourceRef: string,
    lookup: (id: string) => { readonly auth: ConnectorAuth } | undefined = connectorById,
  ): boolean {
    const registered = this.#registry.get(sourceRef);
    if (registered === undefined) return false;
    const name = basename(registered.absolutePath);
    if (!name.startsWith(CONNECTOR_PACKAGE_PREFIX)) return false;
    const auth = lookup(name.slice(CONNECTOR_PACKAGE_PREFIX.length))?.auth;
    return auth?.kind === "command" && auth.stateFileEnv !== undefined;
  }

  /** Tools the catalog marks ask-every-call for this vouched connector folder. */
  askEveryCall(
    sourceRef: string,
    lookup: (id: string) => { readonly auth: ConnectorAuth } | undefined = connectorById,
  ): ReadonlyArray<string> | undefined {
    const registered = this.#registry.get(sourceRef);
    if (registered === undefined) return undefined;
    const name = basename(registered.absolutePath);
    if (!name.startsWith(CONNECTOR_PACKAGE_PREFIX)) return undefined;
    const auth = lookup(name.slice(CONNECTOR_PACKAGE_PREFIX.length))?.auth;
    return auth?.kind === "command" ? auth.askEveryCall : undefined;
  }

  /** Verify the generated source's actual configuration, including packages added before this setup existed. */
  localSetupId(sourceRef: string): "paper" | undefined {
    const registered = this.#registry.get(sourceRef);
    if (
      registered === undefined ||
      basename(registered.absolutePath) !== PAPER_LOCAL_SETUP.packageName
    )
      return undefined;
    const content = registered.packageInput.entries.find(
      (entry) => entry.path === "mcp.json",
    )?.content;
    if (content === undefined) return undefined;
    try {
      const document = validateAgentPluginsMcpDocument(
        JSON.parse(typeof content === "string" ? content : new TextDecoder().decode(content)),
        {
          pluginSchema: AGENT_PLUGINS_PLUGIN_SCHEMA,
        },
      );
      const [server, ...others] = document.servers;
      if (
        document.topLevelInvalid ||
        others.length !== 0 ||
        server?.type !== "streamable-http" ||
        server.url !== PAPER_LOCAL_SETUP.url ||
        Object.keys(server.headers ?? {}).length !== 0
      )
        return undefined;
      return "paper";
    } catch {
      return undefined;
    }
  }

  /**
   * The address a sign-in may target: the hosted server in a package this
   * host wrote for one the person added, read from the installed package's
   * own configuration, so a sign-in can only ever reach that server. The
   * installed source reads `plugin-package`, not `user-added`, so the package
   * is recognized by the source reference this store holds; checking the kind
   * left every connector and hand-added server without a sign-in.
   */
  async signInAddress(
    installed: SignInInstalled,
    componentId: string,
    readConfiguration: () => Promise<string>,
  ): Promise<string | undefined> {
    return (await this.signInPolicy(installed, componentId, readConfiguration))?.url;
  }

  /** Broader consent comes from this host's generated path, never a plugin-supplied label. */
  async signInPolicy(
    installed: SignInInstalled,
    componentId: string,
    readConfiguration: () => Promise<string>,
  ): Promise<GeneratedMcpSignInPolicy | undefined> {
    if (installed === undefined || !("sourceRef" in installed.source)) return undefined;
    const sourceRef = installed.source.sourceRef;
    const registered = this.#registry.get(sourceRef);
    if (registered === undefined) return undefined;
    // Resolve the host-owned parent, not the package: an ancestor alias is
    // legitimate, but a package symlink must never grant broader consent.
    let repositoryCurrent: (() => boolean) | undefined;
    try {
      const directory = realpathSync.native(this.#directory);
      const folder = resolve(directory, connectorPackageName("github-repositories"));
      if (registered.absolutePath === folder) {
        const identity = lstatSync(folder, { bigint: true });
        if (!identity.isDirectory() || identity.isSymbolicLink()) return undefined;
        repositoryCurrent = () => {
          try {
            const actual = lstatSync(folder, { bigint: true });
            return (
              realpathSync.native(this.#directory) === directory &&
              actual.isDirectory() &&
              !actual.isSymbolicLink() &&
              actual.dev === identity.dev &&
              actual.ino === identity.ino
            );
          } catch {
            return false;
          }
        };
      }
    } catch {
      return undefined;
    }
    if (this.localSetupId(sourceRef) === "paper") return undefined;
    const current = () =>
      this.#registry.get(sourceRef) === registered && repositoryCurrent?.() !== false;
    const component = installed.components.find(
      (candidate) => String(candidate.component.id) === componentId,
    )?.component;
    if (component?.kind !== "mcp-server") return undefined;
    let document: ReturnType<typeof validateAgentPluginsMcpDocument>;
    try {
      document = validateAgentPluginsMcpDocument(JSON.parse(await readConfiguration()), {
        pluginSchema: AGENT_PLUGINS_PLUGIN_SCHEMA,
      });
    } catch {
      return undefined;
    }
    if (!current()) return undefined;
    const server = document.servers.find((candidate) => candidate.name === component.displayName);
    if (server === undefined || server.type === "stdio") return undefined;
    const repository = repositoryCurrent !== undefined;
    if (
      repository &&
      (server.url !== connectorById("github-repositories")?.url ||
        Object.keys(server.headers ?? {}).length !== 0)
    )
      return undefined;
    return {
      url: server.url,
      current,
      ...(repository ? { mcpPermissionProfile: "github-repositories-read-write" } : {}),
    };
  }

  /** Removes the generated folder and every secret its package referenced. */
  async remove(sourceRef: string): Promise<void> {
    const registered = this.#registry.get(sourceRef);
    if (registered === undefined) return;
    const folder = registered.absolutePath;
    const slug = basename(folder);
    for (const secretId of await referencedSecretIds(folder)) {
      await this.#linkedSecrets?.forget(secretId).catch(() => undefined);
      await this.#secrets?.delete(secretId).catch(() => undefined);
    }
    await rm(folder, { recursive: true, force: true });
    await rm(join(this.#optionsDirectory(), `${slug}.json`), { force: true }).catch(
      () => undefined,
    );
    await this.#registry.unregister(sourceRef);
  }

  /**
   * Replaces each secret reference in a launch with the value the broker
   * holds. A reference the broker cannot answer fails the launch: the server
   * never starts with an empty or literal placeholder where a secret belongs.
   */
  async resolveLaunchSecrets(
    launch: AgentPluginsMcpLaunchSpec,
  ): Promise<AgentPluginsMcpLaunchSpec> {
    if (launch.transport === "stdio") {
      return { ...launch, env: await this.#resolveValues(launch.env) };
    }
    return { ...launch, headers: await this.#resolveValues(launch.headers) };
  }

  async #resolveValues(
    values: Readonly<Record<string, string>>,
  ): Promise<Readonly<Record<string, string>>> {
    const resolved: Record<string, string> = {};
    for (const [name, value] of Object.entries(values)) {
      const match = SECRET_REFERENCE.exec(value);
      if (match === null) {
        resolved[name] = value;
        continue;
      }
      const secretId = match[1] ?? "";
      if (this.#secrets === undefined) {
        throw new Error(`The secret for ${name} is unavailable on this host.`);
      }
      try {
        resolved[name] = await this.#secrets.resolve(secretId);
      } catch {
        throw new Error(`The secret for ${name} is missing from the credential store.`);
      }
    }
    return resolved;
  }
}

async function referencedSecretIds(folder: string): Promise<ReadonlyArray<string>> {
  let raw: string;
  try {
    raw = await readFile(join(folder, "mcp.json"), "utf8");
  } catch {
    return [];
  }
  const ids: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      const match = SECRET_REFERENCE.exec(value);
      if (match?.[1] !== undefined) ids.push(match[1]);
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (typeof value === "object" && value !== null) {
      for (const entry of Object.values(value)) visit(entry);
    }
  };
  try {
    visit(JSON.parse(raw));
  } catch {
    return [];
  }
  return ids;
}

/**
 * The package name a server's display name becomes: lower-case, hyphenated,
 * within the Agent Plugins name pattern. A name that leaves nothing usable is
 * refused rather than invented.
 */
export function packageSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 64)
    .replace(/[-.]+$/g, "");
  if (slug.length === 0 || !AGENT_PLUGINS_NAME_PATTERN.test(slug)) {
    throw new UserAddedMcpServerError(
      "invalid",
      "Give the server a name with at least one letter or digit.",
    );
  }
  return slug;
}

/**
 * The reserved package name for a connector add, or undefined for a hand add.
 * The id must be in the bundled catalog and the address must be the entry's
 * own, so the reserved name cannot be put on any other server.
 */
function connectorSlug(request: UserAddedMcpServerRequest): string | undefined {
  if (request.connectorId === undefined) return undefined;
  const entry = connectorById(request.connectorId);
  if (entry === undefined) {
    throw new UserAddedMcpServerError("invalid", "This connector is not in the catalog.");
  }
  if (entry.auth.kind === "command") return connectorPackageName(entry.id);
  if (request.server.type !== "streamable-http" || request.server.url !== entry.url) {
    throw new UserAddedMcpServerError("invalid", "This address is not the connector's own.");
  }
  if (
    entry.auth.kind === "sign-in" &&
    entry.auth.clientSetup === "registered" &&
    request.server.headers.length !== 0
  )
    throw new UserAddedMcpServerError(
      "invalid",
      "This connector uses registered client setup, not inline headers.",
    );
  return connectorPackageName(entry.id);
}

type CommandConnector = Extract<ConnectorAuth, { readonly kind: "command" }>;

/**
 * The catalog's own command for a command connector, after checking the
 * request carries nothing else. The host rebuilds the launch from the catalog,
 * so the request may only say which entry and give the one secret.
 */
function commandConnector(request: UserAddedMcpServerRequest): CommandConnector | undefined {
  if (request.connectorId === undefined) return undefined;
  const auth = connectorById(request.connectorId)?.auth;
  if (auth?.kind !== "command") return undefined;
  if (
    request.server.type !== "stdio" ||
    request.server.command !== "node" ||
    request.server.args.length !== 0
  ) {
    throw new UserAddedMcpServerError(
      "invalid",
      "This connector's program is set by Octant, not by the request.",
    );
  }
  const [only, ...others] = request.server.env;
  if (only === undefined || others.length !== 0 || only.name !== auth.secret.name || !only.secret) {
    throw new UserAddedMcpServerError(
      "invalid",
      `This connector takes only its ${auth.secret.label.toLowerCase()}.`,
    );
  }
  return auth;
}

function localSetupSlug(request: UserAddedMcpServerRequest): string | undefined {
  if (request.localSetupId === undefined) return undefined;
  if (
    request.server.type !== "streamable-http" ||
    request.server.url !== PAPER_LOCAL_SETUP.url ||
    request.server.headers.length !== 0
  ) {
    throw new UserAddedMcpServerError(
      "invalid",
      "Paper's local setup uses its own loopback address without credentials.",
    );
  }
  return PAPER_LOCAL_SETUP.packageName;
}

function validateRemoteUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new UserAddedMcpServerError("invalid", "Enter a full address, such as https://host/mcp.");
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new UserAddedMcpServerError(
      "invalid",
      "The address must not carry a user name, password, or fragment.",
    );
  }
  const host = parsed.hostname.toLowerCase();
  const loopback =
    host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  if (parsed.protocol === "https:" || (parsed.protocol === "http:" && loopback)) return;
  throw new UserAddedMcpServerError(
    "invalid",
    "A server off this computer needs an https address.",
  );
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
