import { useHostNames, useSettingsDisplay } from "../privacy/displayMask";
import type { FederatedHostLifecycleSnapshot } from "@octant/client-runtime/host-federation-lifecycle";
import { hostRelayOf, carriedByRelay } from "@octant/client-runtime/host-connection-failure";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import {
  MACHINE_CONNECTION_PATHS,
  buildMachineConnectionMap,
  machineConnectionPathLabel,
  machineConnectionWayStateLabel,
  machinesInMapOrder,
  planMachinePairLink,
  planSelectedMachinesLinks,
  type MachineConnectionMapInput,
  type MachineConnectionNode,
  type MachineConnectionPath,
  type MachineConnectionWay,
  type MachineConnectionWayState,
  type MachinePairLinkPlan,
  type MachineRoutesInput,
  type MachineRosterEntryInput,
} from "@octant/domain";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { failureMessage } from "../lib/failureMessage";
import { SettingsEmptyRow, SettingsSection, SettingsState } from "../settings/primitives";
import type {
  HubAdministrationBridge,
  PairedComputer,
  PrivateListenerPublicStatus,
} from "../shell/hostBridge";
import { OctantBadge } from "../ui/base/OctantBadge";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantStatusDot } from "../ui/base/OctantStatusDot";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { ChevronDown, ChevronUp, Maximize, Minus, Plus } from "../ui/icons";
import { DisconnectComputer, hostConnectionGuidance } from "./FederatedHostsLifecyclePanel";
import { ComputerLinkReview, SavedComputerLinks } from "./ComputerLinkReview";
import { useConnectionLines } from "./connectionLines";
import { useHostFederationStack } from "./useHostFederationLifecycle";
import "../styles/machine-connections-map.css";

interface HubRosterSnapshot {
  readonly localRole: "hub" | "spoke" | "standalone";
  readonly localHubMemberId?: string | undefined;
  readonly roster: ReadonlyArray<MachineRosterEntryInput>;
  readonly heldMemberIds: ReadonlyArray<string>;
}

const EMPTY_ROSTER: HubRosterSnapshot = {
  localRole: "standalone",
  roster: [],
  heldMemberIds: [],
};

const EMPTY_REFUSALS: ReadonlyArray<{ readonly memberId: string; readonly kind: string }> = [];

function field(record: unknown, key: string): unknown {
  return typeof record === "object" && record !== null && key in record
    ? (record as Record<string, unknown>)[key]
    : undefined;
}

function readRosterMembers(
  raw: unknown,
  acceptedIds: ReadonlySet<string> | undefined,
): ReadonlyArray<MachineRosterEntryInput> {
  if (!Array.isArray(raw)) return [];
  const members: MachineRosterEntryInput[] = [];
  for (const item of raw) {
    const memberId = field(item, "memberId");
    const name = field(item, "name");
    const role = field(item, "role");
    if (
      typeof memberId !== "string" ||
      typeof name !== "string" ||
      (role !== "hub" && role !== "standby-hub" && role !== "spoke" && role !== "guest")
    ) {
      continue;
    }
    const rawAddresses = field(item, "addresses");
    const addresses = Array.isArray(rawAddresses)
      ? rawAddresses.filter((address): address is string => typeof address === "string")
      : [];
    const port = field(item, "port");
    members.push({
      memberId,
      name,
      role,
      addresses,
      ...(typeof port === "number" ? { port } : {}),
      // On a spoke, `acceptedMemberIds` tracks peer grants only; the hub holds
      // its own hub grant and must not be marked as an unconfirmed peer.
      ...(acceptedIds === undefined || role === "hub"
        ? {}
        : { accepted: acceptedIds.has(memberId) }),
    });
  }
  return members;
}

function readHubRosterSnapshot(
  body: unknown,
  listenerHostname: string | null | undefined,
): HubRosterSnapshot {
  const hub = field(body, "hub");
  const spoke = field(body, "spoke");
  const hubEnabled = field(hub, "enabled") === true;
  if (hubEnabled) {
    const members = readRosterMembers(
      field(field(field(hub, "roster"), "roster"), "members"),
      undefined,
    );
    const self = members.find((member) => member.role === "hub");
    return {
      localRole: "hub",
      ...(self === undefined ? {} : { localHubMemberId: self.memberId }),
      roster: members,
      heldMemberIds: [],
    };
  }
  const membership = field(spoke, "membership");
  if (membership === "member") {
    const rawAccepted = field(spoke, "acceptedMemberIds");
    const accepted = Array.isArray(rawAccepted)
      ? new Set(rawAccepted.filter((id): id is string => typeof id === "string"))
      : undefined;
    const members = readRosterMembers(
      field(field(field(spoke, "roster"), "roster"), "members"),
      accepted,
    );
    const rawHeld = field(spoke, "heldMembers");
    const heldMemberIds = Array.isArray(rawHeld)
      ? rawHeld
          .map((entry) => field(entry, "memberId"))
          .filter((id): id is string => typeof id === "string")
      : [];
    const rawAwaiting = field(spoke, "awaitingConfirmation");
    if (Array.isArray(rawAwaiting)) {
      for (const id of rawAwaiting) {
        if (typeof id === "string" && !heldMemberIds.includes(id)) heldMemberIds.push(id);
      }
    }
    const normalizedHostname = listenerHostname?.trim().toLowerCase();
    const self =
      normalizedHostname === undefined || normalizedHostname.length === 0
        ? undefined
        : members.find((member) =>
            member.addresses.some((address) => address.trim().toLowerCase() === normalizedHostname),
          );
    return {
      localRole: "spoke",
      ...(self === undefined ? {} : { localHubMemberId: self.memberId }),
      roster: members,
      heldMemberIds,
    };
  }
  return EMPTY_ROSTER;
}

function roleLabel(role: MachineConnectionNode["role"]): string {
  switch (role) {
    case "hub":
      return "Hub";
    case "standby-hub":
      return "Standby hub";
    case "spoke":
      return "Spoke";
    case "guest":
      return "Guest";
    case "standalone":
      return "Computer";
  }
}

const WAY_STATES: ReadonlyArray<MachineConnectionWayState> = ["in-use", "standby", "offline"];

/** The way a computer is reached now, or why it is not. */
function connectionWords(node: MachineConnectionNode): string {
  if (node.status !== "connected") return node.statusLabel;
  switch (node.path) {
    case "lan":
    case "tailscale":
      return `Connected over ${node.pathLabel}`;
    case "connect":
      return "Connected through Octant Connect";
    case "entrance":
      return "Connected through its public entrance";
    case "unknown":
      return "Connected";
  }
}

const standbyWords = (node: MachineConnectionNode): string => {
  const standby = node.ways.filter(({ state }) => state === "standby");
  return standby.length === 0
    ? ""
    : ` · Standby: ${standby.map(({ path }) => machineConnectionPathLabel(path)).join(", ")}`;
};

/**
 * Which of a computer's lines meets its card in the middle: the one in use,
 * since it stands there alone at rest, else the middle of them all.
 */
function restingAt(ways: ReadonlyArray<MachineConnectionWay>): number {
  const inUse = ways.findIndex(({ state }) => state === "in-use");
  return inUse < 0 ? (ways.length - 1) / 2 : inUse;
}

/** What the map draws every path of: one computer, or one path to several. */
type Traced = { readonly computer: string } | { readonly path: MachineConnectionPath };

/** The computer or the path a press landed on. This computer has no lines of its own. */
function tracedAt(element: Element): Traced | undefined {
  const computer = element.closest<HTMLElement>(".connections-map__node--remote")?.dataset.nodeId;
  if (computer !== undefined) return { computer };
  const stop = element.closest<HTMLElement>(".connections-map__stop")?.dataset.stop;
  const path = MACHINE_CONNECTION_PATHS.find((known) => known === stop);
  return path === undefined ? undefined : { path };
}

function sameTrace(one: Traced | undefined, other: Traced | undefined): boolean {
  if (one === undefined || other === undefined) return one === other;
  return "path" in one
    ? "path" in other && one.path === other.path
    : "computer" in other && one.computer === other.computer;
}

/** A short piece of the line that a state is drawn with. */
function LineSample({ state }: { readonly state: MachineConnectionWayState }) {
  return <span aria-hidden="true" className="connections-map__sample" data-state={state} />;
}

export interface MachineConnectionsMapProps {
  readonly listenerStatus?: PrivateListenerPublicStatus | undefined;
  readonly hub?: HubAdministrationBridge | undefined;
  /** Bumped when hub administration actions change roster/role state on this page. */
  readonly hubRevision?: number | undefined;
  readonly onLinksChanged?: () => void;
  /** The paired computer with that address, with every address this app may dial it at. */
  readonly pairedAt?: ((origin: string) => PairedComputer | undefined) | undefined;
  /** Whether Octant Connect could carry a connection to that computer; undefined when it is not on it. */
  readonly connectReach?: ((hostId: string) => "standby" | "offline" | undefined) | undefined;
  /** Start with a suggested computer or let the owner choose one. */
  readonly onStartDirectPairing?: ((node?: MachineConnectionNode) => void) | undefined;
  /**
   * Optional explicit map input, used by tests and previews to render
   * deterministic LAN, Tailscale, introduced, held, and offline fixtures.
   */
  readonly fixture?: MachineConnectionMapInput | undefined;
}

function ConnectionRecovery({
  host,
  label,
}: {
  readonly host: FederatedHostLifecycleSnapshot;
  readonly label: string;
}) {
  const display = useSettingsDisplay();
  const federation = useHostFederationStack();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const guidance =
    hostConnectionGuidance(host) ??
    (host.state === "incompatible" ? "Check the Octant versions on both computers." : undefined);

  async function reconnect() {
    if (!federation || busy || !host.actions.canReconnect) return;
    setBusy(true);
    setFailure(undefined);
    const fallback = `Could not reconnect to ${host.displayName}.`;
    try {
      const result = await federation.lifecycle.reconnect(host.hostId);
      if (!result.ok) setFailure(result.reason ?? fallback);
    } catch (error) {
      setFailure(failureMessage(error, fallback));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {guidance && <span className="connections-map__node-meta">{guidance}</span>}
      {host.actions.canReconnect && (
        <div className="connections-map__actions">
          <OctantButton
            aria-label={`Reconnect to ${label}`}
            disabled={busy}
            onClick={() => void reconnect()}
            size="sm"
            type="button"
            variant="secondary"
          >
            Reconnect
          </OctantButton>
          {failure && (
            <span role="status" className="connections-map__node-meta">
              {display.text(failure, "host")}
            </span>
          )}
        </div>
      )}
    </>
  );
}

/** A roster introduction is only a hint to pair. Reviewing a server link
 * requires a direct owner connection to each computer. */
export function MachineConnectionsMap({
  listenerStatus,
  hub,
  hubRevision,
  onLinksChanged,
  onStartDirectPairing,
  pairedAt,
  connectReach,
  fixture,
}: MachineConnectionsMapProps) {
  const display = useSettingsDisplay();
  const federation = useHostFederationStack();
  const lifecycleHosts = useSyncExternalStore(
    (listener) => federation?.lifecycle.subscribe(listener) ?? (() => {}),
    () => federation?.lifecycle.list(),
    () => federation?.lifecycle.list(),
  );
  const windowRefusals = useSyncExternalStore(
    (listener) => federation?.hubWindowRefusals?.subscribe(listener) ?? (() => {}),
    () => federation?.hubWindowRefusals?.list() ?? EMPTY_REFUSALS,
    () => EMPTY_REFUSALS,
  );
  const [rosterSnapshot, setRosterSnapshot] = useState<HubRosterSnapshot>(EMPTY_ROSTER);
  const [selectedIds, setSelectedIds] = useState<ReadonlyArray<string>>([]);
  const [draggedId, setDraggedId] = useState<string | undefined>();
  const [dropTargetId, setDropTargetId] = useState<string | undefined>();
  const [activePlans, setActivePlans] = useState<ReadonlyArray<MachinePairLinkPlan>>([]);
  const [actionMessage, setActionMessage] = useState<MachineConnectionNode | string>();
  const [linkRevision, setLinkRevision] = useState(0);

  const listenerHostname = listenerStatus?.hostname;
  useEffect(() => {
    if (fixture !== undefined || hub === undefined) return;
    let cancelled = false;
    void hub
      .hubAdministrationRequest("status")
      .then((reply) => {
        if (cancelled || reply.status !== 200) return;
        setRosterSnapshot(readHubRosterSnapshot(reply.body, listenerHostname));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [fixture, hub, hubRevision, listenerHostname]);

  const mapInput = useMemo<MachineConnectionMapInput>(() => {
    if (fixture !== undefined) return fixture;
    const localHost = lifecycleHosts?.find((host) => host.kind === "local");
    const remoteRegistry = (lifecycleHosts ?? [])
      .filter((host) => host.kind === "remote")
      .map((host) => {
        const session =
          host.state === "ready"
            ? federation?.transports.get(host.hostId)?.connection?.session()
            : undefined;
        const known = host.origin === undefined ? undefined : pairedAt?.(host.origin);
        const relay: MachineRoutesInput["relay"] = carriedByRelay(session)
          ? (hostRelayOf(session) ?? "unnamed")
          : undefined;
        return {
          hostId: String(host.hostId),
          displayName: host.displayName,
          ...(host.origin === undefined ? {} : { origin: host.origin }),
          ...(host.through === undefined ? {} : { through: host.through }),
          ...(host.role === undefined ? {} : { role: host.role }),
          state: host.state,
          routes: {
            origins: known?.routeOrder,
            offlineOrigins: known?.offlineRoutes,
            activeOrigin: relay === undefined ? session?.origin : undefined,
            relay,
            connect: connectReach?.(String(host.hostId)),
          },
        };
      });
    const unconfirmedByMemberIds = windowRefusals
      .filter((entry) => entry.kind === "guest-not-confirmed")
      .map((entry) => entry.memberId);
    const windowGuestMemberId = federation?.hubWindowRefusals?.windowGuestMemberId();
    return {
      local: {
        hostId: String(localHost?.hostId ?? LOCAL_HOST_ID),
        displayName: localHost?.displayName ?? "This computer",
        role: rosterSnapshot.localRole,
        ...(listenerStatus?.origin === null || listenerStatus?.origin === undefined
          ? {}
          : { listenerOrigin: listenerStatus.origin }),
        ...(rosterSnapshot.localHubMemberId === undefined
          ? {}
          : { hubMemberId: rosterSnapshot.localHubMemberId }),
        ...(windowGuestMemberId === undefined ? {} : { windowGuestMemberId }),
      },
      registry: remoteRegistry,
      roster: rosterSnapshot.roster,
      heldMemberIds: rosterSnapshot.heldMemberIds,
      unconfirmedByMemberIds,
    };
  }, [
    connectReach,
    federation,
    fixture,
    lifecycleHosts,
    listenerStatus?.origin,
    pairedAt,
    rosterSnapshot,
    windowRefusals,
  ]);

  const connectionMap = useMemo(() => buildMachineConnectionMap(mapInput), [mapInput]);
  const hostName = useHostNames(
    connectionMap.nodes.map((node) => node.id),
    "Computer",
  );
  const nodeById = useMemo(
    () => new Map(connectionMap.nodes.map((node) => [node.id, node])),
    [connectionMap.nodes],
  );
  const directEdgeByTarget = useMemo(
    () =>
      new Map(
        connectionMap.edges
          .filter((edge) => edge.kind === "direct")
          .map((edge) => [edge.toId, edge]),
      ),
    [connectionMap.edges],
  );
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"map" | "list">("map");
  const [zoom, setZoom] = useState(100);
  const filter = query.trim().toLowerCase();
  const visibleNodes = connectionMap.nodes.filter(
    (node) =>
      node.kind === "this-computer" ||
      node.displayName.toLowerCase().includes(filter) ||
      node.origin?.toLowerCase().includes(filter),
  );
  const visibleIds = new Set(visibleNodes.map((node) => node.id));
  const matchingPeers = machinesInMapOrder(visibleNodes.filter((node) => node.kind === "remote"));
  // Every path some computer here has, each drawn once however many share it.
  const waysOn = (path: MachineConnectionPath) =>
    matchingPeers.flatMap(({ ways }) => ways.filter((way) => way.path === path));
  const paths = MACHINE_CONNECTION_PATHS.filter((path) => waysOn(path).length > 0);
  const bestOf = (ways: ReadonlyArray<MachineConnectionWay>) =>
    WAY_STATES.find((state) => ways.some((way) => way.state === state)) ?? "offline";
  const statesShown = WAY_STATES.filter((state) =>
    matchingPeers.some(({ ways }) => ways.some((way) => way.state === state)),
  );
  const [opened, setOpened] = useState<ReadonlyArray<string>>([]);
  // At rest the map draws the connections in use alone. The other ways of a
  // computer, or of a path, show while the pointer or the keyboard is on it.
  const [pointed, setPointed] = useState<Traced>();
  const [focused, setFocused] = useState<Traced>();
  // A finger cannot rest on it, so a tap draws them until a second tap there or
  // a press elsewhere. A scroll ends in pointercancel and changes nothing.
  const [tapped, setTapped] = useState<Traced>();
  useEffect(() => {
    const onRelease = (event: PointerEvent) => {
      const on =
        event.pointerType !== "mouse" && event.target instanceof Element ? event.target : undefined;
      const target = on === undefined ? undefined : tracedAt(on);
      // The name selects the computer as well, so its lines come and go with
      // the tick. A button in the card does its own work with them in view.
      const tick = on?.closest("label")?.querySelector("input");
      const draws = tick ? !tick.checked : on?.closest("button") ? true : undefined;
      setTapped((before) => ((draws ?? !sameTrace(before, target)) ? target : undefined));
    };
    window.addEventListener("pointerup", onRelease);
    return () => window.removeEventListener("pointerup", onRelease);
  }, []);
  // A computer that is removed, or that the search leaves out, takes its trace
  // along: nothing says that the pointer or the focus left what is not drawn.
  const drawn = (trace: Traced | undefined) =>
    trace === undefined ||
    ("path" in trace
      ? paths.includes(trace.path)
      : matchingPeers.some((node) => node.id === trace.computer));
  if (!drawn(pointed)) setPointed(undefined);
  if (!drawn(focused)) setFocused(undefined);
  if (!drawn(tapped)) setTapped(undefined);
  const traced = pointed ?? focused ?? tapped;
  const traces = (node: MachineConnectionNode, way: MachineConnectionWay) =>
    traced !== undefined &&
    ("path" in traced ? traced.path === way.path : traced.computer === node.id);
  /** A path is traced for its open or waiting ways; an offline one only shows it. */
  const tracedOn = (path: MachineConnectionPath) =>
    traced === undefined
      ? []
      : matchingPeers.flatMap((node) =>
          node.ways.filter((way) => way.path === path && traces(node, way)),
        );
  const traceHandlers = (target: Traced | undefined) => ({
    // A finger enters as it presses and leaves as it lifts.
    onPointerEnter: (event: ReactPointerEvent) => {
      if (event.pointerType !== "touch") setPointed(target);
    },
    onPointerLeave: () => setPointed(undefined),
    // With the ring a key draws, not with the focus a press leaves behind.
    onFocus: () =>
      setFocused(document.documentElement.dataset.octantInput === "keyboard" ? target : undefined),
    onBlur: () => setFocused(undefined),
  });
  const detailsId = useId();
  const board = useConnectionLines(
    JSON.stringify([view, zoom, matchingPeers.map(({ id, ways }) => [id, ways])]),
  );
  const connected = matchingPeers.filter((node) => node.status === "connected").length;
  const visibleEdges = connectionMap.edges.filter(
    (edge) =>
      edge.kind === "hub-roster" && visibleIds.has(edge.fromId) && visibleIds.has(edge.toId),
  );
  const localNode = connectionMap.nodes.find((node) => node.kind === "this-computer");
  // With no other computer there is nothing to find, map, zoom or link, so
  // the section is its group with one line saying so.
  const alone = !connectionMap.nodes.some((node) => node.kind === "remote");
  const lifecycleById = new Map<string, FederatedHostLifecycleSnapshot>(
    fixture === undefined ? lifecycleHosts?.map((host) => [host.hostId, host]) : [],
  );

  const toggleSelected = useCallback((nodeId: string, checked: boolean) => {
    setSelectedIds((current) =>
      checked
        ? current.includes(nodeId)
          ? current
          : [...current, nodeId]
        : current.filter((id) => id !== nodeId),
    );
  }, []);

  const linkPair = useCallback(
    (sourceId: string, targetId: string) => {
      if (sourceId === targetId) return;
      const from = nodeById.get(sourceId);
      const to = nodeById.get(targetId);
      if (from === undefined || to === undefined) return;
      setActionMessage(undefined);
      setActivePlans([planMachinePairLink(from, to)]);
    },
    [nodeById],
  );

  const linkSelected = useCallback(() => {
    setActionMessage(undefined);
    setActivePlans(planSelectedMachinesLinks(connectionMap.nodes, selectedIds));
  }, [connectionMap.nodes, selectedIds]);

  const runPlanAction = useCallback(
    (plan: MachinePairLinkPlan) => {
      if (plan.action === "pair-directly") {
        const target = nodeById.get(plan.targetNodeId);
        if (target === undefined) return;
        if (onStartDirectPairing !== undefined) {
          onStartDirectPairing(target);
          setActionMessage(target);
        } else {
          setActionMessage(plan.summary);
        }
        return;
      }
    },
    [nodeById, onStartDirectPairing],
  );

  function canReview(node: MachineConnectionNode) {
    return node.kind === "this-computer"
      ? hub !== undefined
      : federation !== undefined && node.trust === "paired" && node.role !== "guest";
  }

  function computerSelection(node: MachineConnectionNode) {
    return (
      <label className="connections-map__node-select">
        <OctantCheckbox
          aria-label={`Select ${hostName(node.id, node.displayName)}`}
          checked={selectedIds.includes(node.id)}
          onChange={(event) => toggleSelected(node.id, event.target.checked)}
        />
        <span>{hostName(node.id, node.displayName)}</span>
      </label>
    );
  }

  function recoveryFor(node: MachineConnectionNode) {
    const host = lifecycleById.get(node.id);
    if (host?.kind !== "remote") return null;
    return node.status === "offline" ? (
      <ConnectionRecovery host={host} label={hostName(node.id, node.displayName)} />
    ) : (
      <DisconnectComputer host={host} label={hostName(node.id, node.displayName)} />
    );
  }

  function renderComputer(node: MachineConnectionNode) {
    const name = hostName(node.id, node.displayName);
    const selected = selectedIds.includes(node.id);
    const open = opened.includes(node.id);
    return (
      <div
        aria-label={`${name} map node`}
        className={`connections-map__node connections-map__node--${node.kind === "this-computer" ? "local" : "remote"}`}
        data-status={node.status}
        data-drop-target={dropTargetId === node.id ? "true" : "false"}
        data-node-id={node.id}
        data-selected={selected ? "true" : "false"}
        draggable
        key={node.id}
        onDragEnd={() => {
          setDraggedId(undefined);
          setDropTargetId(undefined);
        }}
        onDragLeave={() => {
          if (dropTargetId === node.id) setDropTargetId(undefined);
        }}
        onDragOver={(event) => {
          if (draggedId === undefined || draggedId === node.id) return;
          event.preventDefault();
          setDropTargetId(node.id);
        }}
        onDragStart={(event) => {
          setDraggedId(node.id);
          event.dataTransfer?.setData("text/plain", node.id);
        }}
        {...traceHandlers(node.kind === "remote" ? { computer: node.id } : undefined)}
        onDrop={(event) => {
          event.preventDefault();
          const source = draggedId ?? event.dataTransfer?.getData("text/plain") ?? undefined;
          setDraggedId(undefined);
          setDropTargetId(undefined);
          if (source !== undefined && source.length > 0 && source !== node.id) {
            linkPair(source, node.id);
          }
        }}
      >
        <div className="connections-map__node-header">
          {computerSelection(node)}
          {node.kind === "this-computer" || node.role === "standalone" ? null : (
            <OctantBadge variant="outline">{roleLabel(node.role)}</OctantBadge>
          )}
          {node.kind === "remote" ? (
            <OctantIconButton
              aria-controls={open ? `${detailsId}-${node.id}` : undefined}
              aria-expanded={open}
              label={`${open ? "Hide" : "Show"} details of ${name}`}
              onClick={() =>
                setOpened((before) =>
                  open ? before.filter((id) => id !== node.id) : [...before, node.id],
                )
              }
            >
              {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </OctantIconButton>
          ) : null}
        </div>
        {/* Without a name of its own it is already called "This computer". */}
        {node.kind === "this-computer" && node.displayName !== "This computer" ? (
          <p className="connections-map__node-meta">This computer</p>
        ) : null}
        <p className="connections-map__node-meta connections-map__node-state">
          {node.kind === "remote" ? (
            <OctantStatusDot small tone={node.status === "connected" ? "success" : "neutral"} />
          ) : null}
          {node.kind === "this-computer"
            ? node.origin !== undefined
              ? `Remote access · ${node.pathLabel}`
              : "Remote access off"
            : connectionWords(node)}
        </p>
        {node.status === "offline" ? recoveryFor(node) : null}
        {open ? (
          <div className="connections-map__details" id={`${detailsId}-${node.id}`}>
            {node.ways.length === 0 ? null : (
              <ul aria-label={`Paths to ${name}`} className="connections-map__ways">
                {node.ways.map(({ path, state }) => (
                  <li key={path}>
                    <LineSample state={state} />
                    {machineConnectionPathLabel(path)}
                    <span className="connections-map__node-meta">
                      {machineConnectionWayStateLabel(state)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="connections-map__node-meta">{node.trustLabel}</p>
            {node.origin === undefined ? null : (
              <p className="connections-map__node-origin">{display.text(node.origin, "host")}</p>
            )}
            <div className="connections-map__actions">
              {localNode && canReview(localNode) && canReview(node) ? (
                <OctantButton
                  size="sm"
                  type="button"
                  variant="secondary"
                  aria-label={`Link ${hostName(localNode.id, localNode.displayName)} with ${name}`}
                  onClick={() => linkPair(localNode.id, node.id)}
                >
                  Review link
                </OctantButton>
              ) : null}
              {node.status === "offline" ? null : recoveryFor(node)}
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <SettingsSection
      actions={
        onStartDirectPairing === undefined ? undefined : (
          <OctantButton
            onClick={() => onStartDirectPairing()}
            size="sm"
            type="button"
            variant="secondary"
          >
            <Plus aria-hidden="true" size={16} />
            Add computer
          </OctantButton>
        )
      }
      description={
        matchingPeers.length === 0 && !filter
          ? undefined
          : "Select computers or drag one onto another to review their connection."
      }
      title="Connections"
    >
      {alone ? (
        // The one empty line of Settings, as the group's first row: a bold
        // title over a sentence read as a fourth empty style on this page.
        <div className="setgroup" data-setting-id="machine-connections-map">
          <SettingsEmptyRow>
            {onStartDirectPairing === undefined
              ? "No other computers. Computers paired with this one appear here with how they connect."
              : "No other computers. Add one to pair with it and see here how they connect."}
          </SettingsEmptyRow>
        </div>
      ) : null}
      {alone && !(hub && localNode && !fixture) ? null : (
        <div
          className={alone ? "connections-map" : "connections-map settings-panel__body"}
          {...(alone ? {} : { "data-setting-id": "machine-connections-map" })}
        >
          {alone ? null : (
            <>
              <div className="connections-map__toolbar">
                <OctantInput
                  aria-label="Find a computer"
                  className="connections-map__search"
                  placeholder="Find by name or address"
                  type="search"
                  {...display.field(query, setQuery, "host")}
                />
                <OctantToggleGroup<"map" | "list">
                  aria-label="Connection view"
                  onValueChange={(values) => {
                    const next = values[0];
                    if (next !== undefined) setView(next);
                  }}
                  value={[view]}
                >
                  <OctantToggleGroupItem value="map">Map</OctantToggleGroupItem>
                  <OctantToggleGroupItem value="list">List</OctantToggleGroupItem>
                </OctantToggleGroup>
              </div>
              {selectedIds.length === 0 ? null : (
                <div className="connections-map__toolbar">
                  <p className="connections-map__hint">
                    {selectedIds.length === 1
                      ? "Select another computer to link them."
                      : "Review each pair before anything is linked."}
                  </p>
                  <div className="connections-map__actions">
                    <OctantButton
                      disabled={selectedIds.length < 2}
                      onClick={linkSelected}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Link selected ({selectedIds.length})
                    </OctantButton>
                    <OctantButton
                      onClick={() => {
                        setSelectedIds([]);
                        setActivePlans([]);
                        setActionMessage(undefined);
                      }}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Clear selection
                    </OctantButton>
                  </div>
                </div>
              )}
            </>
          )}
          {view === "map" && !alone ? (
            <div
              aria-label="Computer connections diagram"
              className="connections-map__canvas"
              role="region"
            >
              <div className="connections-map__nodes" ref={board} style={{ zoom: zoom / 100 }}>
                <svg aria-hidden="true" className="connections-map__lines">
                  {WAY_STATES.toReversed().flatMap((state) => [
                    ...paths
                      .filter((path) => bestOf(waysOn(path)) === state)
                      .map((path) => (
                        <path
                          data-dim={
                            traced !== undefined &&
                            tracedOn(path).every(
                              (way) => way.state === "offline" && state !== "offline",
                            )
                          }
                          data-line="trunk"
                          data-path={path}
                          data-shown={state === "in-use" || tracedOn(path).length > 0}
                          data-state={state}
                          key={path}
                        />
                      )),
                    ...matchingPeers.flatMap((node) =>
                      node.ways.map((way, index) =>
                        way.state !== state ? null : (
                          <path
                            data-computer={node.id}
                            data-dim={traced !== undefined && !traces(node, way)}
                            data-line="branch"
                            data-offset={index - restingAt(node.ways)}
                            data-path={way.path}
                            data-shown={state === "in-use" || traces(node, way)}
                            data-state={state}
                            key={`${way.path}:${node.id}`}
                          />
                        ),
                      ),
                    ),
                  ])}
                </svg>
                {localNode && renderComputer(localNode)}
                {paths.length === 0 ? null : (
                  <ul aria-label="Paths to your computers" className="connections-map__stops">
                    {paths.map((path) => {
                      const inUse = waysOn(path).filter(({ state }) => state === "in-use").length;
                      const best = bestOf(waysOn(path));
                      return (
                        <li
                          aria-label={`${machineConnectionPathLabel(path)}: ${matchingPeers
                            .flatMap((node) =>
                              node.ways
                                .filter((way) => way.path === path)
                                .map(
                                  ({ state }) =>
                                    `${hostName(node.id, node.displayName)} ${machineConnectionWayStateLabel(state).toLowerCase()}`,
                                ),
                            )
                            .join(", ")}`}
                          className="connections-map__stop"
                          data-state={best}
                          data-stop={path}
                          key={path}
                          tabIndex={0}
                          {...traceHandlers({ path })}
                        >
                          <span>{machineConnectionPathLabel(path)}</span>
                          {/* With no line to it at rest, the stop says why. */}
                          {inUse > 1 || best !== "in-use" ? (
                            <span className="connections-map__node-meta">
                              {best === "in-use"
                                ? `${inUse} in use`
                                : machineConnectionWayStateLabel(best)}
                            </span>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {matchingPeers.length > 0 ? (
                  <div className="connections-map__peers">{matchingPeers.map(renderComputer)}</div>
                ) : null}
              </div>
            </div>
          ) : null}
          {alone ? null : (
            <div className="connections-map__toolbar">
              <p className="connections-map__hint" role="status">
                {matchingPeers.length === 0
                  ? filter
                    ? "No matching computers"
                    : "No other computers"
                  : `${connected} of ${matchingPeers.length} connected`}
              </p>
              {view === "map" && statesShown.some((state) => state !== "in-use") ? (
                <p aria-hidden="true" className="connections-map__hint connections-map__trace-hint">
                  Choose a computer to see its other paths
                </p>
              ) : null}
              {view === "map" ? (
                <div className="connections-map__actions">
                  {statesShown.map((state) => (
                    <span className="connections-map__key" key={state}>
                      <LineSample state={state} />
                      {machineConnectionWayStateLabel(state)}
                    </span>
                  ))}
                  <OctantIconButton
                    label="Zoom out"
                    disabled={zoom <= 75}
                    onClick={() => setZoom(zoom - 25)}
                  >
                    <Minus size={16} />
                  </OctantIconButton>
                  <OctantIconButton label="Fit to width" onClick={() => setZoom(100)}>
                    <Maximize size={16} />
                  </OctantIconButton>
                  <OctantIconButton
                    label="Zoom in"
                    disabled={zoom >= 150}
                    onClick={() => setZoom(zoom + 25)}
                  >
                    <Plus size={16} />
                  </OctantIconButton>
                </div>
              ) : null}
            </div>
          )}
          {activePlans.length === 0 ? null : (
            <div
              aria-label="Planned computer links"
              className="connections-map__plan-panel"
              role="region"
            >
              <h3 className="connections-map__subheading">
                {activePlans.length === 1 ? "Link computers" : "Selected pairs"}
              </h3>
              {activePlans.map((plan) => {
                const from = nodeById.get(plan.fromId);
                const to = nodeById.get(plan.toId);
                if (from && to && canReview(from) && canReview(to))
                  return (
                    <ComputerLinkReview
                      from={from}
                      to={to}
                      hub={hub}
                      onChanged={() => {
                        setLinkRevision((value) => value + 1);
                        onLinksChanged?.();
                      }}
                      key={`${from.id}:${to.id}`}
                    />
                  );
                return (
                  <div className="connections-map__plan-row" key={`${plan.fromId}:${plan.toId}`}>
                    <div className="connections-map__list-copy">
                      <span className="connections-map__plan-pair">
                        {hostName(plan.fromId, plan.fromName)} ↔ {hostName(plan.toId, plan.toName)}
                      </span>
                      <p className="connections-map__node-meta">
                        {display.enabled && from && to
                          ? planMachinePairLink(
                              { ...from, displayName: hostName(from.id, from.displayName) },
                              { ...to, displayName: hostName(to.id, to.displayName) },
                            ).summary
                          : display.text(plan.summary, "host")}
                      </p>
                    </div>
                    {plan.action === "pair-directly" ? (
                      <OctantButton
                        onClick={() => runPlanAction(plan)}
                        size="sm"
                        type="button"
                        variant="default"
                      >
                        Pair with {hostName(plan.targetNodeId, plan.targetName)}
                      </OctantButton>
                    ) : null}
                  </div>
                );
              })}
              {actionMessage === undefined ? null : (
                <SettingsState kind="empty">
                  {typeof actionMessage === "string"
                    ? display.text(actionMessage, "host")
                    : `Paste ${hostName(actionMessage.id, actionMessage.displayName)}'s pairing code under Other computers to pair directly.`}
                </SettingsState>
              )}
            </div>
          )}

          {view === "list" && !alone ? (
            <div className="connections-map__list-section">
              <h3 className="connections-map__subheading">Connections list</h3>
              <ul aria-label="Connections list" className="connections-map__list">
                {visibleNodes.map((node) => {
                  const edge = directEdgeByTarget.get(node.id);
                  const pairWithLocal =
                    localNode !== undefined && node.kind === "remote"
                      ? planMachinePairLink(localNode, node)
                      : undefined;
                  return (
                    <li className="connections-map__list-row" key={node.id}>
                      <div className="connections-map__list-copy">
                        {computerSelection(node)}
                        <span className="connections-map__node-meta">
                          {node.kind === "this-computer"
                            ? `This computer · ${node.origin !== undefined ? node.pathLabel : "Remote access off"}`
                            : `${edge?.label ?? node.trustLabel ?? "Unknown"} · ${node.statusLabel}${standbyWords(node)}`}
                        </span>
                        {node.origin && (
                          <span className="connections-map__node-origin">
                            {display.text(node.origin, "host")}
                          </span>
                        )}
                        {recoveryFor(node)}
                      </div>
                      {pairWithLocal === undefined ? null : (
                        <OctantButton
                          aria-label={`Link ${localNode ? hostName(localNode.id, localNode.displayName) : "This computer"} with ${hostName(node.id, node.displayName)}`}
                          onClick={() => {
                            if (localNode !== undefined) linkPair(localNode.id, node.id);
                          }}
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          {localNode && canReview(localNode) && canReview(node)
                            ? "Review link"
                            : pairWithLocal.action === "pair-directly"
                              ? "Pair directly…"
                              : "Connection details"}
                        </OctantButton>
                      )}
                    </li>
                  );
                })}
                {visibleEdges.map((edge) => {
                  const from = nodeById.get(edge.fromId);
                  const to = nodeById.get(edge.toId);
                  if (from === undefined || to === undefined) return null;
                  return (
                    <li className="connections-map__list-row" key={edge.id}>
                      <div className="connections-map__list-copy">
                        <span>
                          {hostName(from.id, from.displayName)} ↔ {hostName(to.id, to.displayName)}
                        </span>
                        <span className="connections-map__node-meta">
                          Both in the hub (from roster; not a measured connection)
                        </span>
                      </div>
                      <OctantButton
                        aria-label={`Inspect link between ${hostName(from.id, from.displayName)} and ${hostName(to.id, to.displayName)}`}
                        onClick={() => linkPair(from.id, to.id)}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        How to link
                      </OctantButton>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
          {hub && localNode && !fixture && (
            <SavedComputerLinks
              node={localNode}
              hub={hub}
              revision={linkRevision}
              onChanged={() => {
                setActivePlans([]);
                onLinksChanged?.();
                setLinkRevision((value) => value + 1);
              }}
            />
          )}
        </div>
      )}
    </SettingsSection>
  );
}
