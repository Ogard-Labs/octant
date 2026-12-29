import type { ProviderServerOff, SwitchableServerProvider } from "@octant/contracts/blocked-tools";
import type {
  DiscoveredAgentToolingListing,
  DiscoveredAgentToolingOrigin,
  DiscoveredMcpServer,
  ExtensionSnapshot,
  McpServerConnection,
  McpServerConnectionState,
} from "@octant/contracts/extension-rpc";
import type { ExtensionBlockReason } from "@octant/contracts/extensions";
import { CONNECTOR_PACKAGE_PREFIX } from "@octant/domain";
import { isRetiredStoredComponent } from "@octant/plugin-host/activation";
import { ORIGIN_LABEL } from "./discoveredServer";

export type InstalledPackage = ExtensionSnapshot["packages"][number];
export type InstalledComponent = InstalledPackage["components"][number];

/** The programs that start MCP servers of their own in the threads Octant runs with them. */
export type OwnServerProvider = "claude" | "codex" | "opencode";

const OWN_ORIGIN: Readonly<Record<OwnServerProvider, DiscoveredAgentToolingOrigin>> = {
  claude: "claude-code",
  codex: "codex",
  opencode: "opencode",
};

/** The files a program starts servers from; Claude Code reads a Project's `.mcp.json` too. */
const OWN_FILES: Readonly<Record<OwnServerProvider, ReadonlyArray<DiscoveredAgentToolingOrigin>>> =
  {
    claude: ["claude-code", "project-mcp-json"],
    codex: ["codex"],
    opencode: ["opencode"],
  };

/** The programs with an enabled account that runs as itself, whose own servers then start. */
export function providersRunningAsThemselves(
  instances: ReadonlyArray<{
    readonly driverKind: string;
    readonly enabled: boolean;
    readonly nativeSetup?: boolean | undefined;
  }>,
): ReadonlyArray<OwnServerProvider> {
  return (["claude", "codex", "opencode"] as const).filter((provider) =>
    instances.some(
      (instance) =>
        instance.driverKind === provider && instance.enabled && instance.nativeSetup !== false,
    ),
  );
}

export function ownProviderLabel(provider: OwnServerProvider): string {
  return ORIGIN_LABEL[OWN_ORIGIN[provider]];
}

/** One MCP server installed in Octant, as its row says it. */
export interface InstalledServer {
  readonly key: string;
  readonly pkg: InstalledPackage;
  /** Absent for an added package that holds no server: it is listed so it can be removed. */
  readonly component?: InstalledComponent;
  readonly connection?: McpServerConnection;
  readonly name: string;
  readonly source: string;
  readonly on: boolean;
  readonly state: McpServerConnectionState;
  /** One plain sentence on what it needs, or why it is not running. */
  readonly reason?: string;
  /** Why the switch cannot turn it on. */
  readonly held?: string;
}

/** One of a program's own servers, which Octant can keep from starting in its threads. */
export interface OwnServer {
  readonly key: string;
  readonly name: string;
  readonly providers: ReadonlyArray<OwnServerProvider>;
  /** Absent for one the person turned off that the scan did not find. */
  readonly found?: DiscoveredMcpServer;
  /** Whether every file that names it was read and none names it any longer. */
  readonly gone: boolean;
  /** Set when the program starts it only in a Project's threads; the name when it is known. */
  readonly project?: { readonly name?: string };
  /** Whether the same server is installed in Octant as well. */
  readonly inOctant: boolean;
  readonly on: boolean;
  /** The programs Octant can start without it; empty when none. */
  readonly switchable: ReadonlyArray<SwitchableServerProvider>;
}

export interface McpServerList {
  readonly on: ReadonlyArray<InstalledServer>;
  readonly off: ReadonlyArray<InstalledServer>;
  readonly own: ReadonlyArray<OwnServer>;
  readonly found: ReadonlyArray<DiscoveredMcpServer>;
}

/** What each block says to a person, for a host that sent no sentence of its own. */
const BLOCKED_SENTENCE: Partial<Readonly<Record<ExtensionBlockReason, string>>> = {
  "host-prohibited": "This computer's policy does not allow it.",
  "review-required": "It is waiting for your review.",
  incompatible: "It does not work with this version of Octant.",
  quarantined: "Octant is holding it back after a problem. Remove it and add it again.",
  draining: "It is still stopping. Try again in a moment.",
  broken: "It is broken. Remove it and add it again.",
  unavailable: "It is not available on this computer.",
  interrupted: "Its last change was interrupted. Remove it and add it again.",
  waiting: "It is waiting for another change to finish.",
};

/** What a recorded problem says to a person. One that asks nothing of them has no sentence. */
const PROBLEM_SENTENCE: Readonly<Record<string, string | undefined>> = {
  "runtime-startup-failed": "It could not start.",
  "runtime-process-start-failed": "It could not start.",
  "runtime-startup-timeout": "It took too long to start.",
  "runtime-process-crashed": "It stopped by itself.",
  "runtime-crash-loop": "It kept stopping by itself.",
  "runtime-admission-blocked": "It was not allowed to start.",
  "runtime-drain-timeout": "It took too long to stop.",
  "runtime-uncertain": "Octant could not tell whether it stopped.",
  "runtime-broken": "Octant could not stop it.",
  "residue-uncertain": "Some of its files could not be removed.",
  "integrity-mismatch": "Its files changed after it was added.",
  "version-missing": "Its files are missing.",
  "startup-reconciled": "Its last change was interrupted.",
  "runtime-cancelled": undefined,
  "runtime-restart-reconciled": undefined,
};

/** The recorded problems of one package, in the words a row uses. */
export function problemSentences(
  diagnostics: InstalledPackage["diagnostics"],
): ReadonlyArray<string> {
  const sentences = diagnostics.flatMap((diagnostic) => {
    const sentence =
      diagnostic.code in PROBLEM_SENTENCE ? PROBLEM_SENTENCE[diagnostic.code] : diagnostic.message;
    return sentence === undefined ? [] : [sentence];
  });
  return [...new Set(sentences)];
}

/** What a server's own failed start says for a host that sent no sentence of its own. */
const FAILED_START_SENTENCE: Readonly<
  Record<NonNullable<InstalledPackage["failedStart"]>, string>
> = {
  "did-not-start": "Its command did not start or ended at once. Check that it runs in a terminal.",
  "timed-out": "It took too long to start.",
  ended: "It stopped by itself.",
};

/** Blocks that hold the switch, since turning the server on would not start it. */
const HOLDS_SWITCH: ReadonlySet<ExtensionBlockReason> = new Set([
  "quarantined",
  "draining",
  "broken",
  "unavailable",
  "interrupted",
  "waiting",
]);

const STATE_ORDER: Readonly<Record<McpServerConnectionState, number>> = {
  "needs-sign-in": 0,
  failed: 1,
  blocked: 2,
  connected: 3,
  connecting: 4,
  ready: 5,
  off: 6,
};

export function serverKey(server: {
  readonly extensionId: unknown;
  readonly componentId: unknown;
}): string {
  return `${String(server.extensionId)}:${String(server.componentId)}`;
}

function packageName(pkg: InstalledPackage): string {
  return pkg.displayName ?? pkg.slug ?? String(pkg.extensionId);
}

export function isConnectorPackage(pkg: InstalledPackage): boolean {
  return pkg.addedInSettings === true && pkg.slug?.startsWith(CONNECTOR_PACKAGE_PREFIX) === true;
}

function installedSource(pkg: InstalledPackage): string {
  if (isConnectorPackage(pkg)) return "Connector";
  if (pkg.addedInSettings === true) return "Added by you";
  switch (pkg.source.kind) {
    case "bundled":
      return "Comes with Octant";
    case "catalog":
      return "From the catalog";
    case "local-folder":
      return "From a folder you added";
    case "agents-skills-directory":
      return "From a skill folder";
    case "plugin-package":
      return `From ${packageName(pkg)}`;
    case "provider-native":
      return "From a provider";
    case "user-added":
      return "Added by you";
  }
}

function installedServer(
  pkg: InstalledPackage,
  component: InstalledComponent | undefined,
  connection: McpServerConnection | undefined,
): InstalledServer {
  const key = serverKey({
    extensionId: pkg.extensionId,
    componentId: component?.component.id ?? "package",
  });
  const only = pkg.components.filter((entry) => entry.component.kind === "mcp-server").length === 1;
  const own = component?.component.displayName;
  const shared = {
    key,
    pkg,
    ...(component === undefined ? {} : { component }),
    ...(connection === undefined ? {} : { connection }),
    // A package of one server is called what the person knows it by.
    name: own === undefined || (only && pkg.addedInSettings !== true) ? packageName(pkg) : own,
    source: installedSource(pkg),
  };
  if (component === undefined) {
    if (!pkg.components.every((entry) => isRetiredStoredComponent(entry.component))) {
      const on = pkg.activation.pluginDesired && pkg.activation.trusted;
      return { ...shared, on, state: on ? "ready" : "off", reason: "It holds no MCP server." };
    }
    return {
      ...shared,
      on: false,
      state: "off",
      reason: "No longer supported. You can remove it.",
      held: "Octant no longer runs this kind of package.",
    };
  }
  const effective = component.effectiveState;
  const sentence = effective.kind === "blocked" ? BLOCKED_SENTENCE[effective.reason] : undefined;
  const wanted = pkg.activation.pluginDesired && component.activation.componentDesired;
  // Turning a server on tries a start that failed once more, so that alone
  // never holds the switch; every other hold does.
  const failedStart =
    effective.kind === "blocked" &&
    (effective.reason === "quarantined" || effective.reason === "broken")
      ? pkg.failedStart
      : undefined;
  const holds =
    effective.kind === "blocked" && failedStart === undefined && HOLDS_SWITCH.has(effective.reason);
  if (!wanted || !pkg.activation.trusted) {
    return {
      ...shared,
      on: false,
      state: "off",
      ...(holds && sentence !== undefined
        ? { reason: sentence, held: sentence }
        : pkg.activation.trusted
          ? {}
          : { reason: "Not trusted yet. Turning it on asks you first." }),
    };
  }
  if (connection !== undefined && connection.state !== "off") {
    const needs =
      connection.state === "needs-sign-in" ||
      connection.state === "failed" ||
      connection.state === "blocked";
    return {
      ...shared,
      on: true,
      state: connection.state,
      ...(needs && connection.reason !== undefined ? { reason: connection.reason } : {}),
    };
  }
  if (failedStart !== undefined) {
    return { ...shared, on: true, state: "failed", reason: FAILED_START_SENTENCE[failedStart] };
  }
  return effective.kind === "effective"
    ? { ...shared, on: true, state: "ready" }
    : {
        ...shared,
        on: true,
        state: "blocked",
        reason: sentence ?? "This computer is not running it now.",
      };
}

function sourcesOf(server: DiscoveredMcpServer): DiscoveredMcpServer["alsoFound"] {
  return [{ origin: server.origin, scope: server.scope }, ...server.alsoFound];
}

function isSwitchable(provider: OwnServerProvider): provider is SwitchableServerProvider {
  return provider === "claude" || provider === "codex";
}

/** The names the host accepts for a program's own server; it refuses any other. */
const SWITCHABLE_NAME = /^[A-Za-z0-9](?!.*__)[A-Za-z0-9._-]{0,127}$/;

/**
 * Every MCP server on the page, each on one row: what is installed in Octant,
 * split by whether it is on; what Claude Code, Codex and OpenCode start
 * themselves; and what other tools on the computer know that Octant could copy.
 * A found server that is installed already is not offered a second time.
 */
export function mcpServerList(input: {
  readonly packages: ReadonlyArray<InstalledPackage>;
  readonly connections: ReadonlyArray<McpServerConnection>;
  readonly found: ReadonlyArray<DiscoveredMcpServer>;
  /** The files the scan could not read; absent until a scan has finished. */
  readonly unread?: DiscoveredAgentToolingListing["unread"] | undefined;
  readonly scanned: boolean;
  /** The programs an account runs as itself, whose own servers then start. */
  readonly ownProviders: ReadonlyArray<OwnServerProvider>;
  /** Absent where the host cannot start a program without one of its servers. */
  readonly serversOff?: ReadonlyArray<ProviderServerOff> | undefined;
}): McpServerList {
  const connections = new Map(input.connections.map((entry) => [serverKey(entry), entry]));
  const installed = input.packages
    .filter((pkg) => pkg.activation.installed && pkg.source.kind !== "bundled")
    .flatMap((pkg) => {
      const servers = pkg.components.filter((entry) => entry.component.kind === "mcp-server");
      if (servers.length === 0) return [installedServer(pkg, undefined, undefined)];
      return servers.map((component) =>
        installedServer(
          pkg,
          component,
          connections.get(
            serverKey({ extensionId: pkg.extensionId, componentId: component.component.id }),
          ),
        ),
      );
    })
    .sort(
      (left, right) =>
        STATE_ORDER[left.state] - STATE_ORDER[right.state] || left.name.localeCompare(right.name),
    );
  const isOff = (provider: OwnServerProvider, name: string) =>
    input.serversOff?.some((entry) => entry.provider === provider && entry.serverName === name) ===
    true;
  const own: OwnServer[] = [];
  const found: DiscoveredMcpServer[] = [];
  for (const server of input.found) {
    const sources = sourcesOf(server);
    const providers = input.ownProviders.filter((provider) =>
      sources.some((source) => OWN_FILES[provider].includes(source.origin)),
    );
    const inOctant = installed.some(
      (row) =>
        row.component?.component.displayName === server.name &&
        row.connection?.summary === server.summary,
    );
    if (providers.length > 0) {
      const switchable =
        input.serversOff === undefined || !SWITCHABLE_NAME.test(server.name)
          ? []
          : providers.filter(isSwitchable);
      own.push({
        key: `own:${server.id}`,
        name: server.name,
        providers,
        found: server,
        gone: false,
        ...(sources.every(
          (source) =>
            source.scope === "project" ||
            !providers.some((provider) => OWN_FILES[provider].includes(source.origin)),
        )
          ? { project: server.projectName === undefined ? {} : { name: server.projectName } }
          : {}),
        inOctant,
        on: switchable.length === 0 || switchable.some((provider) => !isOff(provider, server.name)),
        switchable,
      });
      continue;
    }
    if (!inOctant) found.push(server);
  }
  for (const entry of input.serversOff ?? []) {
    // A program that does not run as itself starts none of its servers, so
    // there is nothing to keep off; the choice waits for when it does.
    if (!input.ownProviders.includes(entry.provider)) continue;
    const listed = own.some(
      (row) => row.name === entry.serverName && row.providers.includes(entry.provider),
    );
    if (listed) continue;
    own.push({
      key: `own:${entry.provider}:${entry.serverName}`,
      name: entry.serverName,
      providers: [entry.provider],
      gone:
        input.scanned &&
        !(input.unread ?? []).some((file) => OWN_FILES[entry.provider].includes(file.origin)),
      inOctant: false,
      on: false,
      switchable: [entry.provider],
    });
  }
  return {
    on: installed.filter((row) => row.on),
    off: installed.filter((row) => !row.on),
    own: own.sort((left, right) => left.name.localeCompare(right.name)),
    found,
  };
}

const SUMMARY_WORDS: ReadonlyArray<readonly [McpServerConnectionState, (count: number) => string]> =
  [
    ["connected", (count) => `${count} connected`],
    ["connecting", (count) => `${count} connecting`],
    ["ready", (count) => `${count} ready`],
    ["needs-sign-in", (count) => `${count} ${count === 1 ? "needs" : "need"} sign-in`],
    ["failed", (count) => `${count} not connecting`],
    ["blocked", (count) => `${count} blocked`],
    ["off", (count) => `${count} off`],
  ];

/** "3 connected, 1 needs sign-in, 2 off" */
export function serverSummary(list: Pick<McpServerList, "on" | "off">): string {
  const rows = [...list.on, ...list.off];
  return SUMMARY_WORDS.flatMap(([state, words]) => {
    const count = rows.filter((row) => row.state === state).length;
    return count === 0 ? [] : [words(count)];
  }).join(", ");
}
