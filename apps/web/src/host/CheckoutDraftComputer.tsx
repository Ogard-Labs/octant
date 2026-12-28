import { THREAD_REMOTE_ACTION, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  localHostDisplayName,
  readRemoteSessionStanding,
  type RemoteSessionBridge,
} from "@octant/client-runtime";
import type { FederatedHostLifecycleSnapshot } from "@octant/client-runtime/host-federation-lifecycle";
import { LOCAL_HOST_ID, type HostId, type HostIdentity } from "@octant/contracts/host";
import type { ProjectBootstrap, ProjectSummary } from "@octant/contracts/projects";
import {
  lazy,
  Suspense,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  AddRepositoryToComputerContext,
  type CheckoutDraftComputers,
} from "../projects/addRepositoryToComputerContext";
import { useRegisterComposerMenuAction } from "../composer/ComposerMenuActions";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantDialogHeader } from "../ui/base/OctantDialogParts";
import {
  OctantMenuGroup,
  OctantMenuGroupLabel,
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuSeparator,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { Check, Monitor, Plus } from "../ui/icons";
import { createBootstrapTargetForBridge } from "./useBootstrapDestinations";
import { useHostFederationStack, type HostFederationStack } from "./useHostFederationLifecycle";
import { canLinkProjects, ThreadPlacementContext } from "./useThreadPlacement";

const PairComputer = lazy(() =>
  import("./PairedComputersSettingsSection").then((module) => ({
    default: module.PairedComputersSettingsSection,
  })),
);
type CheckoutProject = Extract<ProjectSummary, { readonly type: typeof THREAD_ROUTE.checkout }>;

interface DestinationProps {
  readonly host: FederatedHostLifecycleSnapshot;
  readonly project: CheckoutProject | null;
  readonly computers: CheckoutDraftComputers;
  readonly stack: HostFederationStack;
}

function ComputerRow(props: {
  readonly name: string;
  readonly detail: string;
  readonly current?: boolean;
  readonly onClick?: (() => void) | undefined;
  readonly keepOpen?: boolean;
}) {
  return (
    <OctantMenuItem
      disabled={!props.onClick}
      closeOnClick={!props.keepOpen}
      onClick={props.onClick}
    >
      <Monitor size={16} aria-hidden="true" />
      <span className="min-w-0 truncate" title={props.name}>
        {props.name}
      </span>
      {props.name === props.detail ? null : (
        <span
          className="ml-auto max-w-[15rem] truncate pl-3 text-muted-foreground"
          title={props.detail}
        >
          {props.detail}
        </span>
      )}
      {props.current ? (
        <Check
          className={props.name === props.detail ? "ml-auto" : undefined}
          aria-hidden="true"
          size={16}
        />
      ) : null}
    </OctantMenuItem>
  );
}

function ReadyComputer({
  host,
  project,
  computers,
  bridge,
}: DestinationProps & { readonly bridge: RemoteSessionBridge }) {
  const openClone = useContext(AddRepositoryToComputerContext);
  const links = useContext(ThreadPlacementContext)?.preferences.links;
  const [attempt, retry] = useState(0);
  const [reading, setReading] = useState<ProjectBootstrap | "restricted" | "failed">();
  const connection = bridge.connection();
  const { hostId, displayName } = host;
  const needsProjects = project !== null;
  useEffect(() => {
    if (!needsProjects || !connection) return;
    let current = true;
    setReading(undefined);
    async function read() {
      if (!connection) return;
      const standing = await readRemoteSessionStanding(connection);
      if (!current) return;
      if (!standing.actsAsHostPerson || standing.accessLevel === "read-only") {
        setReading("restricted");
        return;
      }
      const target = createBootstrapTargetForBridge({
        hostId,
        displayName,
        bridge,
        connected: true,
        actsAsHostPerson: true,
      });
      const projects = await target.projectClient.bootstrap().catch(() => "failed" as const);
      if (current && connection === bridge.connection()) setReading(projects);
    }
    void read();
    return () => {
      current = false;
    };
  }, [attempt, connection, hostId, displayName, bridge, needsProjects]);
  if (!connection) return <ComputerRow name={displayName} detail="Disconnected" />;
  if (!project)
    return (
      <ComputerRow
        name={displayName}
        detail="Choose a Project"
        onClick={() => computers.select(hostId)}
      />
    );
  if (reading === undefined) return <ComputerRow name={displayName} detail="Checking…" />;
  if (reading === "failed")
    return (
      <ComputerRow
        name={displayName}
        detail="Try again"
        keepOpen
        onClick={() => retry(attempt + 1)}
      />
    );
  if (reading === "restricted")
    return <ComputerRow name={displayName} detail="Needs owner access" />;
  const link = links?.find(
    (item) => item.hostId === String(hostId) && item.projectId === String(project.id),
  );
  // A folder name is not a repository identity. An explicit link also works
  // for unconnected folders, but never overrides contradictory Git identities.
  const matches = reading.active.filter(
    (other): other is CheckoutProject =>
      other.type === THREAD_ROUTE.checkout &&
      other.lifecycle === "active" &&
      canLinkProjects(project, other) &&
      (link
        ? link.linkedProjectId === String(other.id)
        : project.connectedRepository !== undefined && other.connectedRepository !== undefined),
  );
  if (matches.length === 0) {
    if (link) return <ComputerRow name={displayName} detail="Linked Project unavailable" />;
    return (
      <ComputerRow
        name={displayName}
        detail={openClone ? "Clone here…" : "Clone unavailable"}
        onClick={
          openClone
            ? () =>
                openClone({
                  projectId: project.id,
                  destinationHostId: hostId,
                  onAdded: (id) => computers.select(hostId, id),
                })
            : undefined
        }
      />
    );
  }
  return matches.map((other) => {
    const available = reading.availability.some(
      (item) => item.projectId === other.id && item.status === "available",
    );
    const detail = matches.length > 1 ? other.binding.canonicalRoot : other.name;
    return (
      <ComputerRow
        key={other.id}
        name={displayName}
        detail={available ? detail : "Project unavailable"}
        onClick={available ? () => computers.select(hostId, other.id) : undefined}
      />
    );
  });
}

function Destination(
  props: DestinationProps & { readonly capable: boolean; readonly blocked: boolean },
) {
  const { host, stack } = props;
  const [connecting, setConnecting] = useState(false);
  const [failed, setFailed] = useState(false);
  const slot = stack.transports.get(host.hostId);
  if (
    host.state !== "ready" ||
    slot?.kind !== "remote" ||
    slot.state.kind !== "ready" ||
    !slot.bridge
  ) {
    const reconnect = async () => {
      setConnecting(true);
      const result = await stack.lifecycle.reconnect(host.hostId).catch(() => ({ ok: false }));
      setFailed(!result.ok);
      setConnecting(false);
    };
    const canReconnect = host.actions.canReconnect && !connecting;
    return (
      <ComputerRow
        name={host.displayName}
        detail={
          connecting || host.health === "connecting"
            ? "Connecting…"
            : canReconnect
              ? failed
                ? "Retry connection"
                : "Reconnect"
              : "Unavailable"
        }
        keepOpen
        onClick={canReconnect ? () => void reconnect() : undefined}
      />
    );
  }
  if (
    !props.capable ||
    !stack.lifecycle.mutationDecision(host.hostId, THREAD_REMOTE_ACTION.createCheckout).allowed
  ) {
    return <ComputerRow name={host.displayName} detail="Cannot start a thread" />;
  }
  if (props.project && host.through === "hub")
    return <ComputerRow name={host.displayName} detail="Pair directly" />;
  if (props.blocked) return <ComputerRow name={host.displayName} detail="Text only" />;
  return <ReadyComputer {...props} bridge={slot.bridge} />;
}

export default function CheckoutDraftComputer(props: {
  readonly hosts: ReadonlyArray<HostIdentity>;
  readonly selectedHostId: HostId | undefined;
  readonly onSelectHost: ((hostId: HostId) => void) | undefined;
  readonly project: CheckoutProject | null;
  readonly computers: CheckoutDraftComputers;
  readonly busy: boolean;
  readonly hasLocalContext: boolean;
}) {
  const stack = useHostFederationStack();
  const snapshots = useSyncExternalStore(
    (listener) => stack?.lifecycle.subscribe(listener) ?? (() => {}),
    () => stack?.lifecycle.list(),
  );
  const [open, setOpen] = useState(false);
  const [pairing, setPairing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const pairTitleId = useId();
  const local =
    props.hosts.find((host) => host.hostId === LOCAL_HOST_ID)?.displayName ??
    localHostDisplayName();
  const selected = props.hosts.find((host) => host.hostId === props.selectedHostId);
  const name = selected?.displayName ?? local;
  // With one computer there is none to choose, so the strip does not name it.
  // The way to a second one is in the plus menu until there is one.
  const several = props.hosts.length > 1 || snapshots?.some((host) => host.kind !== "local");
  useRegisterComposerMenuAction(
    "draft-pair-computer",
    several === true
      ? undefined
      : {
          disabled: props.busy,
          icon: <Monitor size={16} />,
          label: "Pair another computer…",
          onSelect: () => setPairing(true),
        },
  );
  return (
    <>
      {several !== true ? null : (
        <OctantMenuRoot open={open} onOpenChange={setOpen}>
          <OctantMenuTrigger
            ref={trigger}
            disabled={props.busy}
            aria-label={`Run on ${name}`}
            render={<OctantButton size="sm" variant="ghost" className="composer-mark" />}
          >
            <Monitor size={16} aria-hidden="true" />
            <span className="composer-mark__name">{name}</span>
          </OctantMenuTrigger>
          <OctantMenuPortal>
            <OctantMenuPositioner align="start">
              <OctantMenuPopup className="window-no-drag min-w-[min(17rem,calc(100vw-1rem))] max-w-[min(26rem,calc(100vw-1rem))]">
                <OctantMenuGroup>
                  <OctantMenuGroupLabel className="truncate">
                    {props.project ? `Run ${props.project.name} on` : "Run on"}
                  </OctantMenuGroupLabel>
                  <ComputerRow
                    name={local}
                    detail="This computer"
                    current={!selected || selected.hostId === LOCAL_HOST_ID}
                    onClick={() => props.onSelectHost?.(LOCAL_HOST_ID)}
                  />
                  {props.hasLocalContext ? (
                    <p className="max-w-[18rem] px-2 py-1 text-sm text-muted-foreground">
                      Remove attachments and selected context to switch computers.
                    </p>
                  ) : null}
                  {stack &&
                    open &&
                    snapshots?.map((host) =>
                      host.kind === "local" ? null : (
                        <Destination
                          key={host.hostId}
                          host={host}
                          stack={stack}
                          computers={props.computers}
                          project={props.project}
                          capable={props.hosts.some(
                            (item) =>
                              item.hostId === host.hostId &&
                              item.capabilities.includes(THREAD_ROUTE.checkout),
                          )}
                          blocked={props.hasLocalContext}
                        />
                      ),
                    )}
                </OctantMenuGroup>
                <OctantMenuSeparator />
                <OctantMenuItem onClick={() => setPairing(true)}>
                  <Plus size={16} aria-hidden="true" />
                  Pair another computer…
                </OctantMenuItem>
              </OctantMenuPopup>
            </OctantMenuPositioner>
          </OctantMenuPortal>
        </OctantMenuRoot>
      )}
      <OctantDialogPresence>
        {pairing ? (
          <OctantDialog
            label="Pair another computer"
            labelledBy={pairTitleId}
            open
            onClose={() => setPairing(false)}
            restoreFocus={trigger}
          >
            <OctantDialogHeader title="Pair another computer" titleId={pairTitleId} />
            <Suspense fallback={<p role="status">Opening pairing…</p>}>
              <PairComputer
                bridge={props.computers.pairing}
                onCancel={() => setPairing(false)}
                onPaired={() => {
                  setPairing(false);
                  setOpen(true);
                }}
              />
            </Suspense>
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
    </>
  );
}
