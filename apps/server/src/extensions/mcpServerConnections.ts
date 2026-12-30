import {
  decodeUtcTimestamp,
  type ExtensionBlockReason,
  type ExtensionFailedStart,
  type ExtensionPackageState,
  type ExtensionSnapshot,
  type McpServerConnection,
  type McpServerConnectionListing,
  type McpServerConnectionState,
  type McpServerSignInView,
  type UtcTimestamp,
} from "@octant/contracts";
import { CONNECTOR_PACKAGE_PREFIX, connectorById } from "@octant/domain";
import { selectMcpServer, type McpConnectionObservation } from "./agentPluginMcpSessionManager";

/**
 * Where the Settings connection listing reads from. Every source is a
 * retained fact: the lifecycle snapshot, the session manager's memory, the
 * stored sign-in record, and the installed package's own configuration file.
 * None of them connects, signs in, or asks a server for its tools.
 */
export interface McpServerConnectionSources {
  readonly snapshot: () => ExtensionSnapshot;
  readonly observations: () => ReadonlyArray<McpConnectionObservation>;
  /**
   * The stored sign-in state as a reader sees it: a pending attempt reports
   * its last known view and is never polled, so reading cannot finish one.
   */
  readonly signInStatus: (extensionId: string, componentId: string) => Promise<McpServerSignInView>;
  /**
   * Whether the host wrote the package with this source reference for a
   * server the person added in Settings. The lifecycle snapshot carries no
   * such mark, so a catalog connector read from it alone never counted as
   * one that signs in and a signed-out one showed Ready.
   */
  readonly addedInSettings: (sourceRef: string) => boolean;
  readonly readConfiguration: (
    packageState: ExtensionPackageState,
    componentId: string,
  ) => Promise<string>;
  /** Limits the listing, and every read behind it, to these servers. */
  readonly only?: (extensionId: string, componentId: string) => boolean;
}

type ComponentState = ExtensionPackageState["components"][number];

const BLOCKED_REASONS: Partial<Record<ExtensionBlockReason, string>> = {
  untrusted: "It is not trusted yet.",
  "review-required": "It is waiting for your review.",
  incompatible: "It does not work with this version of Octant.",
  quarantined: "Octant is holding it back after a problem. Remove it and add it again.",
  broken: "It is broken. Remove it and add it again.",
  unavailable: "It is not available on this computer.",
  "host-prohibited": "This computer's policy does not allow it.",
};

/** A server held only by its own failed start: the person tries it again, nothing is removed. */
const FAILED_START_REASONS: Readonly<Record<ExtensionFailedStart, string>> = {
  "did-not-start": "Its command did not start or ended at once. Check that it runs in a terminal.",
  "timed-out": "It took too long to start.",
  ended: "It stopped by itself.",
};

const SIGN_IN_AGAIN: Record<
  Extract<McpServerSignInView, { kind: "sign-in-again" }>["reason"],
  string
> = {
  revoked: "The sign-in was revoked. Sign in again.",
  expired: "The sign-in expired. Sign in again.",
  "refresh-reused": "The sign-in stopped working. Sign in again.",
  "identity-unavailable": "The sign-in stopped working. Sign in again.",
  "account-changed": "A different account signed in. Sign in again.",
  "permission-missing": "The sign-in lacks a permission this server needs. Sign in again.",
  "permission-mismatch": "The sign-in lacks a permission this server needs. Sign in again.",
};

/**
 * One server's state, from most to least decisive: switched off, then a
 * sign-in the person must redo, then what the session manager saw, then a
 * lifecycle block, then ready.
 */
export function describeMcpServerConnection(input: {
  readonly component: ComponentState;
  readonly signIn: McpServerSignInView;
  /**
   * Whether the server cannot work without a sign-in. Signed out means only
   * that a sign-in is offered: a hosted server that takes a key or nothing
   * reports it too, so it counts only for a catalog connector that signs in,
   * or for a server whose last refusal offered an OAuth sign-in.
   */
  readonly signInRequired: boolean;
  readonly observation?: McpConnectionObservation;
  /** Set while the host holds the package for nothing but its own failed start. */
  readonly failedStart?: ExtensionFailedStart;
}): {
  readonly state: McpServerConnectionState;
  readonly reason?: string;
  readonly checkedAt?: UtcTimestamp;
} {
  const { component, observation, signIn } = input;
  const at = observation?.at === undefined ? {} : { checkedAt: decodeUtcTimestamp(observation.at) };
  const effective = component.effectiveState;
  if (
    !component.activation.pluginDesired ||
    !component.activation.componentDesired ||
    (effective.kind === "blocked" &&
      (effective.reason === "plugin-disabled" || effective.reason === "component-disabled"))
  )
    return { state: "off", reason: "Switched off." };
  if (
    signIn.kind === "signed-out" &&
    (input.signInRequired || observation?.signInOffered === true) &&
    observation?.state !== "connected"
  )
    return { state: "needs-sign-in", reason: "Not signed in.", ...at };
  if (signIn.kind === "sign-in-again")
    return { state: "needs-sign-in", reason: SIGN_IN_AGAIN[signIn.reason], ...at };
  // A host without the credential broker refuses every sign-in, so a
  // connector that needs one cannot work here whatever else is true.
  if (signIn.kind === "refused" && input.signInRequired && observation?.state !== "connected")
    return { state: "blocked", reason: signIn.message, ...at };
  // A registered-client connector cannot sign in until its app is set up;
  // the row's sign-in control carries that setup.
  if (signIn.kind === "client-setup-required" && observation?.state !== "connected")
    return { state: "needs-sign-in", reason: signIn.message, ...at };
  if (signIn.kind === "awaiting-consent")
    return { state: "needs-sign-in", reason: "Finish signing in in the browser.", ...at };
  if (signIn.kind === "awaiting-device-code")
    return {
      state: "needs-sign-in",
      reason: "Finish signing in with the verification code.",
      ...at,
    };
  // An attempt the host could not settle still holds the server, and only its
  // sign-in control can check or cancel it.
  if (signIn.kind === "status-unavailable" || signIn.kind === "cancel-pending")
    return { state: "needs-sign-in", reason: signIn.message, ...at };
  if (observation?.state === "connected") return { state: "connected", ...at };
  if (observation?.state === "connecting") return { state: "connecting", ...at };
  // The hold's own sentence says more to a person than the closed transport did.
  if (
    input.failedStart !== undefined &&
    effective.kind === "blocked" &&
    (effective.reason === "quarantined" || effective.reason === "broken")
  )
    return { state: "failed", reason: FAILED_START_REASONS[input.failedStart], ...at };
  if (observation?.state === "failed")
    return { state: "failed", reason: failureSentence(observation.reason), ...at };
  if (effective.kind === "blocked")
    return {
      state: "blocked",
      reason: BLOCKED_REASONS[effective.reason] ?? "This computer is not running it now.",
      ...at,
    };
  return { state: "ready", ...at };
}

function failureSentence(reason: string | undefined): string {
  const detail = (reason ?? "").trim().replace(/\s+/g, " ");
  if (detail === "") return "Could not connect.";
  const sentence = `Could not connect: ${detail}`;
  return sentence.length > 512 ? `${sentence.slice(0, 509)}...` : sentence;
}

/**
 * The transport the installed mcp.json names for this server, read from
 * disk. A shared file holds several servers, so the entry is chosen the way
 * the runtime chooses the one it connects to.
 */
export function transportOf(
  configuration: string,
  displayName: string,
  componentId: string,
): McpServerConnection["transport"] {
  return transportOfEntry(configuredServer(configuration, displayName, componentId));
}

function transportOfEntry(entry: object | undefined): McpServerConnection["transport"] {
  if (entry !== undefined && "url" in entry) return "streamable-http";
  if (entry !== undefined && "command" in entry) return "stdio";
  return "unknown";
}

/** The command line or address the installed entry names; its values stay placeholders. */
function summaryOfEntry(entry: object | undefined): string | undefined {
  if (entry === undefined) return undefined;
  if ("url" in entry && typeof entry.url === "string") return bounded(entry.url, 512);
  if (!("command" in entry) || typeof entry.command !== "string") return undefined;
  const args = "args" in entry && Array.isArray(entry.args) ? entry.args : [];
  return bounded(
    [entry.command, ...args.filter((arg): arg is string => typeof arg === "string")].join(" "),
    512,
  );
}

function bounded(text: string, limit: number): string | undefined {
  const trimmed = text.trim().slice(0, limit).trim();
  return trimmed === "" ? undefined : trimmed;
}

/** What a reader who is not this host's own person is told: how a server is, not what it runs. */
export function withoutServerSummaries(
  listing: McpServerConnectionListing,
): McpServerConnectionListing {
  return { servers: listing.servers.map(({ summary: _summary, ...server }) => server) };
}

function configuredServer(
  configuration: string,
  displayName: string,
  componentId: string,
): object | undefined {
  try {
    const parsed: unknown = JSON.parse(configuration);
    const servers =
      typeof parsed === "object" && parsed !== null && "mcpServers" in parsed
        ? parsed.mcpServers
        : undefined;
    if (typeof servers !== "object" || servers === null) return undefined;
    const entry = selectMcpServer(
      Object.entries(servers).map(([name, value]: [string, unknown]) => ({ name, value })),
      displayName,
      componentId,
    )?.value;
    return typeof entry === "object" && entry !== null ? entry : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the package is a catalog connector whose entry signs in. */
function catalogSignIn(
  packageState: ExtensionPackageState,
  addedInSettings: McpServerConnectionSources["addedInSettings"],
): boolean {
  if (!("sourceRef" in packageState.source) || !addedInSettings(packageState.source.sourceRef))
    return false;
  const slug = packageState.slug ?? "";
  if (!slug.startsWith(CONNECTOR_PACKAGE_PREFIX)) return false;
  return connectorById(slug.slice(CONNECTOR_PACKAGE_PREFIX.length))?.auth.kind === "sign-in";
}

export async function listMcpServerConnections(
  sources: McpServerConnectionSources,
): Promise<McpServerConnectionListing> {
  const observations = new Map(
    sources
      .observations()
      .map((observation) => [
        `${observation.extensionId}\u0000${observation.componentId}`,
        observation,
      ]),
  );
  const servers: McpServerConnection[] = [];
  for (const packageState of sources.snapshot().packages) {
    for (const component of packageState.components) {
      if (component.component.kind !== "mcp-server") continue;
      const extensionId = String(packageState.extensionId);
      const componentId = String(component.component.id);
      if (sources.only !== undefined && !sources.only(extensionId, componentId)) continue;
      const [signIn, configuration] = await Promise.all([
        sources
          .signInStatus(extensionId, componentId)
          .catch((): McpServerSignInView => ({ kind: "not-applicable" })),
        sources.readConfiguration(packageState, componentId).catch(() => ""),
      ]);
      const observation = observations.get(`${extensionId}\u0000${componentId}`);
      const entry = configuredServer(configuration, component.component.displayName, componentId);
      const catalogRequiresSignIn = catalogSignIn(packageState, sources.addedInSettings);
      const legacyAsana =
        catalogRequiresSignIn &&
        packageState.slug === "connector-asana" &&
        entry !== undefined &&
        "url" in entry &&
        entry.url === "https://mcp.asana.com/mcp";
      const summary = summaryOfEntry(entry);
      const tools = observation?.tools?.flatMap((tool) => bounded(tool, 256) ?? []).slice(0, 256);
      servers.push({
        extensionId: packageState.extensionId,
        packageId: packageState.packageId,
        componentId: component.component.id,
        packageName:
          packageState.displayName ?? packageState.slug ?? String(packageState.packageId),
        serverName: component.component.displayName,
        transport: transportOfEntry(entry),
        ...(summary === undefined ? {} : { summary }),
        ...(tools === undefined ? {} : { tools }),
        ...(legacyAsana
          ? {
              state: "blocked",
              catalogSetupChanged: true,
              reason:
                "Asana v2 requires a new app and account consent. Remove the old connection to set it up again.",
            }
          : describeMcpServerConnection({
              component,
              signIn,
              signInRequired: catalogRequiresSignIn,
              ...(observation === undefined ? {} : { observation }),
              ...(packageState.failedStart === undefined
                ? {}
                : { failedStart: packageState.failedStart }),
            })),
      });
    }
  }
  return { servers };
}
