import { classifyRemoteListenerAddress } from "./remoteAccessPolicy";

/**
 * What a connection to a machine goes over. An address says the first two;
 * only the connection itself says that a relay carries it.
 */
export type MachineConnectionPath = "lan" | "tailscale" | "connect" | "entrance" | "unknown";

/** The paths in the order a map draws them, from the nearest to the farthest. */
export const MACHINE_CONNECTION_PATHS: ReadonlyArray<MachineConnectionPath> = [
  "lan",
  "tailscale",
  "connect",
  "entrance",
  "unknown",
];

export type MachineConnectionWayState = "in-use" | "standby" | "offline";

/** One path to a machine, and whether it is the one that carries the connection now. */
export interface MachineConnectionWay {
  readonly path: MachineConnectionPath;
  readonly state: MachineConnectionWayState;
}

/** What this device knows about reaching one machine beyond its first address. */
export interface MachineRoutesInput {
  /** Every private address this device may dial it at. */
  readonly origins?: ReadonlyArray<string> | undefined;
  /** The addresses that failed when they were last dialled. */
  readonly offlineOrigins?: ReadonlyArray<string> | undefined;
  /** The address the open connection uses. */
  readonly activeOrigin?: string | undefined;
  /** What carries the open connection when no address does. */
  readonly relay?: "connect" | "entrance" | "unnamed" | undefined;
  /** Whether Octant Connect could carry one: absent when the machine is not on it. */
  readonly connect?: "standby" | "offline" | undefined;
}

export type MachineConnectionStatus = "this-computer" | "connected" | "connecting" | "offline";

export type MachineRegistryLifecycleState =
  | "ready"
  | "connecting"
  | "stale"
  | "incompatible"
  | "unauthorized"
  | "unavailable";

export interface MachineLocalInput {
  readonly hostId: string;
  readonly displayName: string;
  readonly listenerOrigin?: string | undefined;
}

export interface MachineRegistryEntryInput {
  readonly hostId: string;
  readonly displayName: string;
  readonly origin?: string | undefined;
  readonly state: MachineRegistryLifecycleState;
  readonly routes?: MachineRoutesInput | undefined;
}

export interface MachineConnectionMapInput {
  readonly local: MachineLocalInput;
  readonly registry: ReadonlyArray<MachineRegistryEntryInput>;
}

export interface MachineConnectionNode {
  readonly id: string;
  readonly kind: "this-computer" | "remote";
  readonly displayName: string;
  readonly origin?: string | undefined;
  /** The path in use, or the one its address names while nothing is connected. */
  readonly path: MachineConnectionPath;
  readonly pathLabel: string;
  /** Every known path to it, one of each kind, in map order. Empty for this computer. */
  readonly ways: ReadonlyArray<MachineConnectionWay>;
  readonly status: MachineConnectionStatus;
  readonly statusLabel: string;
}

export interface MachineConnectionEdge {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly path: MachineConnectionPath;
  readonly pathLabel: string;
  readonly label: string;
  readonly status: Exclude<MachineConnectionStatus, "this-computer">;
  readonly statusLabel: string;
}

export interface MachineConnectionMap {
  readonly nodes: ReadonlyArray<MachineConnectionNode>;
  readonly edges: ReadonlyArray<MachineConnectionEdge>;
}

export interface MachinePairLinkPlan {
  readonly kind: "already-paired" | "pair-on-other-computer";
  readonly fromId: string;
  readonly toId: string;
  readonly fromName: string;
  readonly toName: string;
  readonly summary: string;
}

/** Why a computer stands on the map: the person paired it. */
export const PAIRED_BY_YOU = "Paired by you";

function extractHostname(originOrAddress: string): string {
  const trimmed = originOrAddress.trim();
  if (trimmed.length === 0) return "";
  if (trimmed.includes("://")) {
    try {
      const parsed = new URL(trimmed);
      return parsed.hostname.replace(/^\[(.*)\]$/, "$1");
    } catch {
      return "";
    }
  }
  return trimmed.replace(/^\[(.*)\]$/, "$1");
}

/**
 * Classifies how this window reaches a machine from its listener origin or address.
 * Distinguishes Tailscale vs private LAN; no address says that a relay carries
 * the connection.
 */
export function classifyMachineConnectionPath(
  originOrAddress: string | undefined,
): MachineConnectionPath {
  if (originOrAddress === undefined) return "unknown";
  const hostname = extractHostname(originOrAddress);
  if (hostname.length === 0) return "unknown";
  const addressClass = classifyRemoteListenerAddress(hostname);
  if (addressClass === "tailscale") return "tailscale";
  if (addressClass === "lan-private") return "lan";
  return "unknown";
}

export function machineConnectionPathLabel(path: MachineConnectionPath): string {
  switch (path) {
    case "lan":
      return "LAN";
    case "tailscale":
      return "Tailscale";
    case "connect":
      return "Octant Connect";
    case "entrance":
      return "Public entrance";
    case "unknown":
      return "Unknown network";
  }
}

export function machineConnectionStatusLabel(status: MachineConnectionStatus): string {
  switch (status) {
    case "this-computer":
      return "This computer";
    case "connected":
      return "Connected";
    case "connecting":
      return "Connecting";
    case "offline":
      return "Not connected";
  }
}

export function formatDirectConnectionEdgeLabel(path: MachineConnectionPath): string {
  return path === "unknown"
    ? PAIRED_BY_YOU
    : `${PAIRED_BY_YOU} · ${machineConnectionPathLabel(path)}`;
}

const WAY_STATES: ReadonlyArray<MachineConnectionWayState> = ["in-use", "standby", "offline"];

/**
 * The known paths to one machine. Several addresses on one network are one
 * way there, as good as the best of them. Only an open connection has a way in
 * use, and an address stands by only beside one: what a machine that does not
 * answer could be reached at is not known to work.
 */
function waysToMachine(input: {
  readonly connected: boolean;
  readonly origins: ReadonlyArray<string>;
  readonly routes: MachineRoutesInput | undefined;
}): ReadonlyArray<MachineConnectionWay> {
  const { connected, routes } = input;
  const relay = connected ? routes?.relay : undefined;
  const active = relay !== undefined ? undefined : (routes?.activeOrigin ?? input.origins[0]);
  const found = new Map<MachineConnectionPath, MachineConnectionWayState>();
  const add = (path: MachineConnectionPath, state: MachineConnectionWayState): void => {
    const before = found.get(path);
    if (before === undefined || WAY_STATES.indexOf(state) < WAY_STATES.indexOf(before)) {
      found.set(path, state);
    }
  };
  for (const origin of new Set([...input.origins, ...(active === undefined ? [] : [active])])) {
    add(
      classifyMachineConnectionPath(origin),
      !connected
        ? "offline"
        : origin === active
          ? "in-use"
          : relay !== undefined || routes?.offlineOrigins?.includes(origin) === true
            ? "offline"
            : "standby",
    );
  }
  if (routes?.connect !== undefined) add("connect", routes.connect);
  if (relay !== undefined) add(relay === "unnamed" ? "unknown" : relay, "in-use");
  return MACHINE_CONNECTION_PATHS.flatMap((path) => {
    const state = found.get(path);
    return state === undefined ? [] : [{ path, state }];
  });
}

/**
 * The other machines as a map lists them: those on the same path together, in
 * the order of the paths, then those that are not connected.
 */
export function machinesInMapOrder(
  nodes: ReadonlyArray<MachineConnectionNode>,
): ReadonlyArray<MachineConnectionNode> {
  const place = (node: MachineConnectionNode): number => {
    const inUse = node.ways.find(({ state }) => state === "in-use");
    return inUse === undefined
      ? MACHINE_CONNECTION_PATHS.length
      : MACHINE_CONNECTION_PATHS.indexOf(inUse.path);
  };
  return nodes.toSorted(
    (left, right) =>
      place(left) - place(right) || left.displayName.localeCompare(right.displayName),
  );
}

export function machineConnectionWayStateLabel(state: MachineConnectionWayState): string {
  switch (state) {
    case "in-use":
      return "In use";
    case "standby":
      return "Standby";
    case "offline":
      return "Offline";
  }
}

function statusFromRegistry(
  state: MachineRegistryLifecycleState,
): Exclude<MachineConnectionStatus, "this-computer"> {
  if (state === "ready") return "connected";
  if (state === "connecting") return "connecting";
  return "offline";
}

/**
 * Derives the connections map from this computer and the computers paired with
 * this window. Nothing is probed or persisted: an edge says which path is in
 * use and that the person paired the computer.
 */
export function buildMachineConnectionMap(input: MachineConnectionMapInput): MachineConnectionMap {
  const localPath = classifyMachineConnectionPath(input.local.listenerOrigin);
  const localNode: MachineConnectionNode = {
    id: input.local.hostId,
    kind: "this-computer",
    displayName: input.local.displayName,
    ...(input.local.listenerOrigin === undefined ? {} : { origin: input.local.listenerOrigin }),
    path: localPath,
    pathLabel: machineConnectionPathLabel(localPath),
    ways: [],
    status: "this-computer",
    statusLabel: machineConnectionStatusLabel("this-computer"),
  };

  const registryById = new Map(
    input.registry
      .filter((entry) => entry.hostId !== input.local.hostId)
      .map((entry) => [entry.hostId, entry]),
  );
  const remoteNodes: MachineConnectionNode[] = [];
  const edges: MachineConnectionEdge[] = [];

  for (const [id, { displayName, origin, routes, state }] of registryById) {
    const status = statusFromRegistry(state);
    const ways = waysToMachine({
      connected: status === "connected",
      origins: routes?.origins ?? (origin === undefined ? [] : [origin]),
      routes,
    });
    const path =
      ways.find((way) => way.state === "in-use")?.path ?? classifyMachineConnectionPath(origin);
    const pathLabel = machineConnectionPathLabel(path);
    const statusLabel = machineConnectionStatusLabel(status);

    remoteNodes.push({
      id,
      kind: "remote",
      displayName,
      ...(origin === undefined ? {} : { origin }),
      path,
      pathLabel,
      ways,
      status,
      statusLabel,
    });

    edges.push({
      id: `direct:${localNode.id}:${id}`,
      fromId: localNode.id,
      toId: id,
      path,
      pathLabel,
      label: formatDirectConnectionEdgeLabel(path),
      status,
      statusLabel,
    });
  }

  remoteNodes.sort((left, right) => left.displayName.localeCompare(right.displayName));

  return { nodes: [localNode, ...remoteNodes], edges };
}

/** What linking two machines from the map can start, for the pairs it cannot review itself. */
export function planMachinePairLink(
  from: MachineConnectionNode,
  to: MachineConnectionNode,
): MachinePairLinkPlan {
  const pair = {
    fromId: from.id,
    toId: to.id,
    fromName: from.displayName,
    toName: to.displayName,
  };
  if (from.kind === "this-computer" || to.kind === "this-computer") {
    const [local, remote] = from.kind === "this-computer" ? [from, to] : [to, from];
    return {
      kind: "already-paired",
      ...pair,
      summary: `${local.displayName} is already paired directly with ${remote.displayName}.`,
    };
  }
  return {
    kind: "pair-on-other-computer",
    ...pair,
    summary: `Pair each computer directly to review this link. Open Settings → Computers & devices on ${from.displayName} or ${to.displayName} to link them.`,
  };
}

/**
 * Lists, per unique pair among the selected machines, the flow linking them would start.
 */
export function planSelectedMachinesLinks(
  nodes: ReadonlyArray<MachineConnectionNode>,
  selectedIds: ReadonlyArray<string>,
): ReadonlyArray<MachinePairLinkPlan> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const uniqueSelected: MachineConnectionNode[] = [];
  const seen = new Set<string>();
  for (const id of selectedIds) {
    if (seen.has(id)) continue;
    const node = byId.get(id);
    if (node === undefined) continue;
    seen.add(id);
    uniqueSelected.push(node);
  }
  const plans: MachinePairLinkPlan[] = [];
  for (let i = 0; i < uniqueSelected.length; i += 1) {
    const left = uniqueSelected[i];
    if (left === undefined) continue;
    for (let j = i + 1; j < uniqueSelected.length; j += 1) {
      const right = uniqueSelected[j];
      if (right === undefined) continue;
      plans.push(planMachinePairLink(left, right));
    }
  }
  return plans;
}
