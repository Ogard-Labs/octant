import type { BlockedToolsClient } from "@octant/client-runtime/blocked-tools-client";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ExtensionProjectOfferMode } from "@octant/contracts/extension-events";
import { decodeConnectorAccessRequest } from "@octant/contracts/extension-rpc";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type {
  BlockedToolsSettings,
  SwitchableServerProvider,
} from "@octant/contracts/blocked-tools";
import type {
  DiscoveredAgentToolingListing,
  DiscoveredMcpServer,
  ExtensionCommand,
  ExtensionProjectPinListing,
  ExtensionSnapshot,
  McpServerConnection,
} from "@octant/contracts/extension-rpc";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { thisComputerName, useHostPlatform } from "../platform";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { useHostNames, useNumberedNames, useSettingsDisplay } from "../privacy/displayMask";
import {
  SettingsAddRow,
  SettingsDisclosure,
  SettingsEmptyRow,
  SettingsFactList,
  SettingsSection,
  SettingsSkeletonRows,
} from "../settings/primitives";
import { interfaceLocale } from "../theme/interfaceLocale";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { AddMcpServerDialog } from "./AddMcpServerDialog";
import { CONNECTION_LABEL } from "./ConnectionStatus";
import { blockedReason, foundIn, ORIGIN_LABEL } from "./discoveredServer";
import { buildLibrary, type LibraryItem } from "./libraryModel";
import { LibraryView } from "./LibraryView";
import { ListFilter } from "./ListFilter";
import {
  mcpServerList,
  ownProviderLabel,
  problemSentences,
  serverKey,
  serverSummary,
  type InstalledPackage,
  type InstalledServer,
  type OwnServer,
  type OwnServerProvider,
} from "./mcpServerList";
import { McpServerRow, SERVER_STATE_TONE } from "./McpServerRow";
import { McpServerSignInControl } from "./McpServerSignInControl";
import {
  NEW_THREAD_OFFER_READ_ONLY,
  NewThreadOfferChoice,
  NewThreadOfferSwitch,
  setNewThreadOffer,
} from "./NewThreadOfferSwitch";
import { ProjectConnectorOverridesList } from "./ProjectConnectorOverrideControl";
import { providerFit } from "./providerFit";

export interface McpServersSettingsProps {
  readonly client: ExtensionClient;
  /** Holds which of Claude Code's and Codex's own servers are off for Octant. */
  readonly blockedTools?: BlockedToolsClient | undefined;
  /** The programs an account runs as itself, whose own servers then start. */
  readonly ownProviders?: ReadonlyArray<OwnServerProvider>;
  /** Opens Settings › Claude and Codex, where those programs' own lists are changed. */
  readonly onOpenClaudeAndCodex?: () => void;
  /** Opens Settings › Permissions › Remembered tool approvals. */
  readonly onOpenToolApprovals?: () => void;
  readonly onOpenIntegrations?: () => void;
  readonly otherComputers?: HostFederationTransports;
}

const COMMAND_VERSION = 1 as never;
/** How often the page reads how its servers are doing while a person looks at it. */
const REFRESH_MS = 5_000;
/** A list a person takes in at a glance needs no field to narrow it. */
const FILTER_FROM = 9;
const NO_PROVIDERS: ReadonlyArray<OwnServerProvider> = [];

/** What a switch waits for a person to confirm before anything runs. */
type Asking =
  | { readonly kind: "trust"; readonly server: InstalledServer }
  | { readonly kind: "add"; readonly server: DiscoveredMcpServer; readonly rowKey: string }
  | { readonly kind: "remove"; readonly server: InstalledServer };

type LifecycleStep = (pkg: InstalledPackage) => ExtensionCommand | undefined;

function joinNames(names: ReadonlyArray<string>): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

function checkedAt(value: string): string {
  return new Date(value).toLocaleString(interfaceLocale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

const trust =
  (trusted: boolean): LifecycleStep =>
  (pkg) =>
    pkg.activation.trusted === trusted
      ? undefined
      : {
          kind: "set-source-trust",
          commandVersion: COMMAND_VERSION,
          extensionId: pkg.extensionId,
          expectedStateVersion: pkg.stateVersion,
          trusted,
        };

const plugin =
  (desired: boolean): LifecycleStep =>
  (pkg) =>
    pkg.activation.pluginDesired === desired
      ? undefined
      : {
          kind: "set-plugin-desired",
          commandVersion: COMMAND_VERSION,
          extensionId: pkg.extensionId,
          expectedStateVersion: pkg.stateVersion,
          desired,
        };

const component =
  (
    componentId: InstalledPackage["components"][number]["component"]["id"],
    desired: boolean,
  ): LifecycleStep =>
  (pkg) =>
    pkg.components.find((entry) => entry.component.id === componentId)?.activation
      .componentDesired === desired
      ? undefined
      : {
          kind: "set-component-desired",
          commandVersion: COMMAND_VERSION,
          extensionId: pkg.extensionId,
          expectedStateVersion: pkg.stateVersion,
          componentId,
          desired,
        };

/**
 * The commands behind one switch. A package of one server is switched whole.
 * In a package of several, each server has its own switch: turning one on
 * while the package is off leaves the others as they were, off.
 */
function switchSteps(server: InstalledServer, on: boolean): ReadonlyArray<LifecycleStep> {
  const own = server.component?.component.id;
  if (own === undefined) return on ? [trust(true), plugin(true)] : [plugin(false)];
  const servers = server.pkg.components.filter((entry) => entry.component.kind === "mcp-server");
  if (!on) return servers.length === 1 ? [plugin(false)] : [component(own, false)];
  const others =
    server.pkg.activation.pluginDesired && server.pkg.activation.trusted
      ? []
      : servers.filter((entry) => entry.component.id !== own);
  return [
    ...others.map((entry) => component(entry.component.id, false)),
    trust(true),
    component(own, true),
    plugin(true),
  ];
}

/**
 * Settings › MCP servers: every MCP server an agent in Octant can reach, one
 * row each with its state and a switch. Reading the page starts no server and
 * grants nothing; the listing is what the host already knew.
 */
export function McpServersSettings(props: McpServersSettingsProps) {
  const { client, blockedTools } = props;
  const mayChange = client.toolGrantsAvailable;
  const ownProviders = props.ownProviders ?? NO_PROVIDERS;
  const display = useSettingsDisplay();
  // The scan and the servers are the host's, so the host names its computer.
  const computer = thisComputerName(useHostPlatform());
  const [snapshot, setSnapshot] = useState<ExtensionSnapshot>();
  const [unavailable, setUnavailable] = useState(false);
  const [connections, setConnections] = useState<ReadonlyArray<McpServerConnection>>();
  const [connectionsFailed, setConnectionsFailed] = useState(false);
  const [discovered, setDiscovered] = useState<DiscoveredAgentToolingListing>();
  const [scanFailed, setScanFailed] = useState(false);
  const [switches, setSwitches] = useState<BlockedToolsSettings>();
  const [pins, setPins] = useState<ExtensionProjectPinListing>();
  const [failure, setFailure] = useState<{ readonly key?: string; readonly message: string }>();
  const [busy, setBusy] = useState<string>();
  const [asking, setAsking] = useState<Asking>();
  const [offerFound, setOfferFound] = useState(false);
  const [adding, setAdding] = useState(false);
  const [connector, setConnector] = useState<string>();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [signingIn, setSigningIn] = useState<string>();
  const [query, setQuery] = useState("");
  const page = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  // A change in flight owns the page: a read that started before it would put
  // the old state back for a moment.
  const generation = useRef(0);

  const readState = useCallback(async () => {
    const started = generation.current;
    const [nextSnapshot, nextConnections] = await Promise.allSettled([
      client.snapshot(),
      client.mcpServerConnections(),
    ]);
    if (started !== generation.current) return;
    if (nextSnapshot.status === "fulfilled") {
      setSnapshot(nextSnapshot.value);
      setUnavailable(false);
    } else setUnavailable(true);
    if (nextConnections.status === "fulfilled") {
      setConnections(nextConnections.value.servers);
      setConnectionsFailed(false);
    } else setConnectionsFailed(true);
  }, [client]);
  useVisibleRefresh(readState, undefined, REFRESH_MS);

  const readFound = useCallback(async () => {
    if (!mayChange) return;
    try {
      setDiscovered(await client.listDiscoveredTooling());
      setScanFailed(false);
    } catch {
      setScanFailed(true);
    }
  }, [client, mayChange]);
  useEffect(() => {
    void readFound();
  }, [readFound]);

  const readSwitches = useCallback(async () => {
    if (blockedTools === undefined) return;
    try {
      setSwitches(await blockedTools.settings());
    } catch {
      setSwitches(undefined);
    }
  }, [blockedTools]);
  useEffect(() => {
    void readSwitches();
  }, [readSwitches]);

  const readPins = useCallback(async () => {
    if (!mayChange) return;
    try {
      setPins(await client.projectPins({ kind: "list" }));
    } catch {
      setPins(undefined);
    }
  }, [client, mayChange]);
  useEffect(() => {
    void readPins();
  }, [readPins]);

  const list = useMemo(
    () =>
      mcpServerList({
        packages: snapshot?.packages ?? [],
        connections: connections ?? [],
        found: discovered?.servers ?? [],
        unread: discovered?.unread,
        scanned: discovered !== undefined && !scanFailed,
        ownProviders,
        serversOff: mayChange ? switches?.serversOff : undefined,
      }),
    [snapshot, connections, discovered, scanFailed, ownProviders, switches, mayChange],
  );
  const installed = useMemo(() => [...list.on, ...list.off], [list]);
  const installedName = useHostNames(
    installed.map((server) => server.key),
    "Server",
  );
  const foundName = useNumberedNames(
    [...list.own.map((server) => server.key), ...list.found.map((server) => server.id)],
    (number) => `Discovered server ${number}`,
  );
  const library = useMemo(
    () => buildLibrary({ snapshot, discovered, ...(connections ? { connections } : {}) }),
    [snapshot, discovered, connections],
  );
  const connectorOf = (server: InstalledServer): LibraryItem | undefined =>
    library.find(
      (item) =>
        item.packageRef?.extensionId === String(server.pkg.extensionId) &&
        (item.connectorId !== undefined || item.localSetupId === "paper"),
    );

  // A switched server changes group, which mounts its row anew. The switch the
  // person pressed keeps the focus there.
  const follow = useRef<string>(undefined);
  useEffect(() => {
    const key = follow.current;
    if (key === undefined || busy !== undefined) return;
    const row = [...(page.current?.querySelectorAll<HTMLElement>("[data-server]") ?? [])].find(
      (candidate) => candidate.dataset.server === key,
    );
    if (row === undefined) return;
    follow.current = undefined;
    if (document.activeElement === null || document.activeElement === document.body) {
      row.querySelector<HTMLElement>('[role="switch"]')?.focus({ preventScroll: true });
    }
  }, [list, busy]);

  const setRowOpen = (key: string, next: boolean) =>
    setOpen((current) => {
      const changed = new Set(current);
      if (next) changed.add(key);
      else changed.delete(key);
      return changed;
    });

  /** Sends one switch's commands in order, each against the state the last one left. */
  const run = async (
    server: InstalledServer,
    steps: ReadonlyArray<LifecycleStep>,
  ): Promise<void> => {
    generation.current += 1;
    setBusy(server.key);
    setFailure(undefined);
    let current: InstalledPackage | undefined = server.pkg;
    try {
      for (const step of steps) {
        const command: ExtensionCommand | undefined =
          current === undefined ? undefined : step(current);
        if (command === undefined) continue;
        const result = await client.execute(command);
        if (result.kind === "extension-command-failed") {
          setFailure({ key: server.key, message: result.failure.message });
          break;
        }
        if (result.kind !== "extension-state-updated") continue;
        // A command's answer leaves out the new-thread marks, which it never changes.
        setSnapshot((before) => ({
          ...result.snapshot,
          ...(before?.newThreadOffers === undefined
            ? {}
            : { newThreadOffers: before.newThreadOffers }),
        }));
        current = result.snapshot.packages.find(
          (candidate) =>
            candidate.extensionId === server.pkg.extensionId &&
            candidate.packageId === server.pkg.packageId,
        );
      }
      follow.current = server.key;
    } catch {
      setFailure({
        key: server.key,
        message: "Octant could not reach this computer. Try again.",
      });
    } finally {
      await readState();
      setBusy(undefined);
    }
  };

  /** Marks a server for every new thread, or takes the mark away. */
  const offer = async (
    target: { readonly extensionId: string; readonly componentId: string },
    offered: boolean,
  ) => {
    if (client.connectorAccess === undefined) return;
    const problem = await setNewThreadOffer(client.connectorAccess, target, offered);
    if (problem !== undefined) setFailure({ key: serverKey(target), message: problem });
  };
  const switchOffer = async (
    target: { readonly extensionId: string; readonly componentId: string },
    offered: boolean,
  ) => {
    generation.current += 1;
    setBusy(serverKey(target));
    setFailure(undefined);
    await offer(target, offered);
    await readState();
    setBusy(undefined);
  };

  const add = async (
    server: DiscoveredMcpServer,
    /** The row that was pressed, which is where a refusal is said. */
    rowKey: string,
    offerInNewThreads: boolean,
  ) => {
    generation.current += 1;
    setBusy(rowKey);
    setFailure(undefined);
    try {
      const result = await client.applyDiscoveredTooling({ kind: "add-server", id: server.id });
      if (result.kind === "extension-command-failed") {
        setFailure({ key: rowKey, message: result.failure.message });
        return;
      }
      if (result.kind === "extension-state-updated" && result.addedPackage !== undefined) {
        const added = {
          extensionId: String(result.addedPackage.extensionId),
          componentId: String(result.addedPackage.componentId),
        };
        follow.current = serverKey(added);
        if (offerInNewThreads) await offer(added, true);
      }
      await Promise.all([readState(), readFound()]);
    } catch (error) {
      setFailure({
        key: rowKey,
        message:
          error instanceof Error
            ? error.message
            : "Octant could not reach this computer. Try again.",
      });
    } finally {
      setBusy(undefined);
    }
  };

  const askToAdd = (server: DiscoveredMcpServer, rowKey: string) => {
    setOfferFound(false);
    setAsking({ kind: "add", server, rowKey });
  };

  const switchOwn = async (server: OwnServer, on: boolean) => {
    if (blockedTools === undefined || switches === undefined) return;
    setBusy(server.key);
    setFailure(undefined);
    let current = switches;
    try {
      for (const provider of server.switchable) {
        const isOff = current.serversOff?.some(
          (entry) => entry.provider === provider && entry.serverName === server.name,
        );
        if (isOff === !on) continue;
        const result = await blockedTools.change({
          kind: "set-provider-server-off",
          provider: provider satisfies SwitchableServerProvider,
          serverName: server.name,
          off: !on,
          expectedVersion: current.version,
        });
        if (result.kind === "blocked-tools-refused") {
          setFailure({ key: server.key, message: result.message });
          await readSwitches();
          return;
        }
        current = result.settings;
        setSwitches(current);
      }
    } catch {
      setFailure({ key: server.key, message: "Octant could not reach this computer. Try again." });
      await readSwitches();
    } finally {
      setBusy(undefined);
    }
  };

  const reconnect = async (server: InstalledServer) => {
    if (server.component === undefined) return;
    setBusy(server.key);
    setFailure(undefined);
    try {
      const result = await client.reconnectMcpServer({
        extensionId: String(server.pkg.extensionId),
        componentId: String(server.component.component.id),
      });
      if (result.kind === "refused") setFailure({ key: server.key, message: result.message });
    } catch {
      setFailure({ key: server.key, message: "Reconnect did not reach this computer. Try again." });
    } finally {
      await readState();
      setBusy(undefined);
    }
  };

  const setProjectOfferMode = async (
    extensionId: string,
    projectId: string,
    mode: ExtensionProjectOfferMode,
    errorKey?: string,
  ) => {
    try {
      const supportsTriState = pins?.overrides !== undefined;
      setPins(
        await client.projectPins(
          supportsTriState
            ? {
                kind: "set-offer",
                projectId: projectId as never,
                extensionId: extensionId as never,
                mode,
              }
            : {
                kind: "set",
                projectId: projectId as never,
                extensionId: extensionId as never,
                pinned: mode === "pin",
              },
        ),
      );
    } catch {
      setFailure({
        ...(errorKey === undefined ? {} : { key: errorKey }),
        message: "The Project could not be changed. Try again.",
      });
    }
  };

  const failureOf = (key: string): string | undefined =>
    failure?.key !== key
      ? undefined
      : display.enabled
        ? "Could not change this server."
        : failure.message;
  const reasonOf = (key: string, reason: string | undefined): string | undefined => {
    const refused = failureOf(key);
    if (refused !== undefined) return refused;
    return reason === undefined ? undefined : display.text(reason, "host");
  };

  const placeOf = (transport: McpServerConnection["transport"] | undefined): string | undefined =>
    transport === "stdio"
      ? `Runs on ${computer}`
      : transport === "streamable-http"
        ? "Hosted"
        : undefined;
  const words = (...parts: ReadonlyArray<string | undefined>) =>
    parts.filter((part) => part !== undefined).join(" · ");

  const needle = query.trim().toLocaleLowerCase();
  const matches = (...texts: ReadonlyArray<string>) =>
    needle === "" || texts.some((text) => text.toLocaleLowerCase().includes(needle));

  const renderInstalled = (server: InstalledServer) => {
    const name = installedName(server.key, server.name);
    const item = connectorOf(server);
    const openConnector = (element: HTMLElement) => {
      opener.current = element;
      setConnector(item?.id);
    };
    const held = server.on ? undefined : server.held;
    // A command starts here and an address is contacted, so each has its verb.
    const startsHere =
      server.connection?.transport === "stdio" || server.pkg.failedStart !== undefined;
    const target =
      server.component === undefined
        ? undefined
        : {
            extensionId: String(server.pkg.extensionId),
            componentId: String(server.component.component.id),
          };
    const offerable =
      target !== undefined &&
      server.pkg.addedInSettings === true &&
      server.connection?.catalogSetupChanged !== true &&
      snapshot?.newThreadOffers !== undefined;
    return (
      <McpServerRow
        action={
          !mayChange ? undefined : server.state === "needs-sign-in" ? (
            <OctantButton
              aria-label={`Sign in to ${name}`}
              disabled={busy !== undefined}
              onClick={(event) => {
                if (item !== undefined) return openConnector(event.currentTarget);
                setSigningIn(server.key);
                setRowOpen(server.key, true);
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Sign in…
            </OctantButton>
          ) : server.state === "failed" ? (
            <OctantButton
              aria-label={`${startsHere ? "Try again with" : "Reconnect"} ${name}`}
              disabled={busy !== undefined}
              onClick={() => void reconnect(server)}
              size="sm"
              type="button"
              variant="secondary"
            >
              {startsHere ? "Try again" : "Reconnect"}
            </OctantButton>
          ) : undefined
        }
        key={server.key}
        line={words(placeOf(server.connection?.transport), server.source)}
        name={name}
        onOpenChange={(next) => {
          if (!next) setSigningIn(undefined);
          setRowOpen(server.key, next);
        }}
        open={open.has(server.key)}
        {...(mayChange
          ? {
              power: {
                on: server.on,
                busy: busy !== undefined,
                held,
                onChange: (next: boolean) => {
                  if (next && !server.pkg.activation.trusted) setAsking({ kind: "trust", server });
                  else void run(server, switchSteps(server, next));
                },
              },
            }
          : {})}
        reason={reasonOf(server.key, server.reason)}
        rowKey={server.key}
        state={{ word: CONNECTION_LABEL[server.state], tone: SERVER_STATE_TONE[server.state] }}
      >
        <InstalledDetails
          busy={busy !== undefined}
          canEdit={mayChange}
          name={name}
          {...(pins === undefined || server.component === undefined
            ? {}
            : {
                pins,
                onSetOffer: (projectId: string, mode: ExtensionProjectOfferMode) =>
                  void setProjectOfferMode(
                    String(server.pkg.extensionId),
                    projectId,
                    mode,
                    server.key,
                  ),
              })}
          offerable={offerable}
          offer={
            !offerable || target === undefined ? null : (
              <ServerNewThreadOffer
                // The connector's own dialog changes Agent access, so it is read again after it.
                key={connector === undefined ? "page" : "dialog"}
                access={client.connectorAccess}
                busy={busy !== undefined}
                connector={item !== undefined}
                offered={
                  snapshot?.newThreadOffers?.map(String).includes(target.extensionId) === true
                }
                onChange={(offered) => void switchOffer(target, offered)}
                target={target}
              />
            )
          }
          server={server}
          signIn={
            // A connector signs in, takes its key and changes its access in its
            // own dialog, so its details here hold one way in and not two.
            !mayChange || server.component === undefined || item !== undefined ? null : (
              <McpServerSignInControl
                autoBegin={signingIn === server.key}
                client={client}
                componentId={String(server.component.component.id)}
                disabled={busy !== undefined}
                extensionId={String(server.pkg.extensionId)}
                knownToNeedSignIn={server.state === "needs-sign-in"}
                onChanged={() => void readState()}
              />
            )
          }
          actions={
            !mayChange ? null : (
              <>
                {item === undefined ? null : (
                  <OctantButton
                    onClick={(event) => openConnector(event.currentTarget)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Connector settings…
                  </OctantButton>
                )}
                {props.onOpenToolApprovals === undefined ||
                server.component === undefined ? null : (
                  <OctantButton
                    onClick={props.onOpenToolApprovals}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Remembered tool approvals
                  </OctantButton>
                )}
                {server.pkg.activation.trusted ? (
                  <OctantButton
                    aria-label={`Revoke trust in ${name}`}
                    disabled={busy !== undefined}
                    onClick={() => void run(server, [trust(false)])}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Revoke trust
                  </OctantButton>
                ) : null}
                <OctantButton
                  aria-label={`Remove ${name}`}
                  disabled={busy !== undefined}
                  onClick={(event) => {
                    opener.current = event.currentTarget;
                    setAsking({ kind: "remove", server });
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Remove…
                </OctantButton>
              </>
            )
          }
        />
      </McpServerRow>
    );
  };

  const renderOwn = (server: OwnServer) => {
    const name = foundName(server.key, server.name);
    const programs = joinNames(server.providers.map(ownProviderLabel));
    const held =
      server.switchable.length > 0
        ? undefined
        : `${programs} ${server.providers.length === 1 ? "manages" : "manage"} this server. Change it there.`;
    return (
      <McpServerRow
        key={server.key}
        line={words(
          placeOf(server.found?.transport),
          server.found === undefined
            ? server.gone
              ? `No longer in ${programs}'s own list`
              : undefined
            : `Managed by ${programs}`,
          server.project === undefined
            ? undefined
            : server.project.name === undefined
              ? "In one Project"
              : `In the Project ${display.text(server.project.name, "host")}`,
        )}
        name={name}
        onOpenChange={(next) => setRowOpen(server.key, next)}
        open={open.has(server.key)}
        power={{
          on: server.on,
          busy: busy !== undefined,
          held,
          onChange: (next) => void switchOwn(server, next),
        }}
        reason={reasonOf(server.key, undefined)}
        rowKey={server.key}
        state={{ word: server.on ? "On" : "Off", tone: "off" }}
      >
        <FoundDetails
          busy={busy !== undefined}
          name={name}
          {...(server.inOctant
            ? {}
            : {
                onAdd: (element: HTMLElement) => {
                  opener.current = element;
                  if (server.found !== undefined) askToAdd(server.found, server.key);
                },
              })}
          onlyOff={server.found === undefined && !server.gone}
          server={server.found}
          text={[
            ...(server.project === undefined
              ? []
              : [
                  `${programs} ${server.providers.length === 1 ? "starts" : "start"} it only in that Project's threads. With Strict on, that waits until you trust the Project's code.`,
                ]),
            server.inOctant
              ? "Octant has this server too, so every agent can use it from there."
              : `Only ${programs} can use it now. Add it to Octant to let every agent use it with one sign-in.`,
          ].join(" ")}
        />
      </McpServerRow>
    );
  };

  const renderFound = (server: DiscoveredMcpServer) => {
    const name = foundName(server.id, server.name);
    const blocked = blockedReason(server);
    const held =
      blocked === undefined
        ? undefined
        : display.enabled
          ? "Add this server by hand and enter its settings there."
          : blocked;
    return (
      <McpServerRow
        key={server.id}
        line={words(placeOf(server.transport), foundIn(server))}
        name={name}
        onOpenChange={(next) => setRowOpen(server.id, next)}
        open={open.has(server.id)}
        power={{
          on: false,
          busy: busy !== undefined,
          held,
          onChange: () => askToAdd(server, server.id),
        }}
        reason={failureOf(server.id) ?? held}
        rowKey={server.id}
      >
        <FoundDetails busy={busy !== undefined} name={name} server={server} />
      </McpServerRow>
    );
  };

  const addButton = !mayChange ? undefined : (
    <OctantButton onClick={() => setAdding(true)} size="sm" type="button" variant="secondary">
      Add MCP server…
    </OctantButton>
  );

  if (snapshot === undefined || (connections === undefined && !connectionsFailed)) {
    return (
      <div className="extensions-settings" data-setting-id="mcp-servers" ref={page}>
        <SettingsSection title="MCP servers">
          <div className="setgroup">
            {unavailable && snapshot === undefined ? (
              <SettingsEmptyRow
                action={
                  <OctantButton
                    onClick={() => void readState()}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Try again
                  </OctantButton>
                }
              >
                MCP servers could not be read from this computer.
              </SettingsEmptyRow>
            ) : (
              <SettingsSkeletonRows label="Reading MCP servers…" rows={3} />
            )}
          </div>
        </SettingsSection>
      </div>
    );
  }

  const total = installed.length + list.own.length + list.found.length;
  const shownInstalled = (servers: ReadonlyArray<InstalledServer>) =>
    servers.filter((server) =>
      matches(
        installedName(server.key, server.name),
        server.source,
        CONNECTION_LABEL[server.state],
      ),
    );
  const on = shownInstalled(list.on);
  const off = shownInstalled(list.off);
  const own = list.own.filter((server) =>
    matches(foundName(server.key, server.name), ...server.providers.map(ownProviderLabel)),
  );
  const found = list.found.filter((server) =>
    matches(foundName(server.id, server.name), foundIn(server)),
  );
  const notes = [
    ...(discovered?.unread ?? []).map(
      (entry) =>
        `Octant could not read ${ORIGIN_LABEL[entry.origin]}'s file ${entry.file}, so the servers in it are not listed.`,
    ),
    ...(discovered?.notes ?? []),
  ];
  const nothingFound = found.length === 0 && (notes.length === 0 || needle !== "") && !scanFailed;
  const nothingMatches = needle !== "" && on.length + off.length + own.length + found.length === 0;
  const ownPrograms = joinNames(
    ownProviders
      .filter((provider) => list.own.some((server) => server.providers.includes(provider)))
      .map(ownProviderLabel),
  );
  const onMeans =
    "A thread gets a server that is on when you name it with @, use it in the thread's Project or offer it in every new thread. Turning a server off stops it and takes its tools from every thread. Its settings, sign-in and approvals stay.";
  const addRow = addButton === undefined ? null : <SettingsAddRow>{addButton}</SettingsAddRow>;

  return (
    <div className="extensions-settings mcp-servers" ref={page}>
      {mayChange ? null : (
        <p className="mcp-servers__note">
          You can see these servers here. To change them, use the Octant window on the computer that
          runs them.
        </p>
      )}
      {connectionsFailed ? (
        <OctantAlert tone="warning">
          Octant could not read how these servers are connecting. It keeps trying.
        </OctantAlert>
      ) : null}
      {installed.length === 0 && total < FILTER_FROM ? null : (
        <div className="mcp-servers__head">
          <p className="mcp-servers__summary" role="status">
            {serverSummary(list)}
          </p>
          {total < FILTER_FROM ? null : (
            <ListFilter
              clearLabel="Clear server filter"
              label="Filter MCP servers"
              onChange={setQuery}
              placeholder="Filter servers…"
              value={query}
            />
          )}
        </div>
      )}
      <div className="mcp-servers__groups" data-setting-id="mcp-servers">
        {installed.length === 0 ? (
          <SettingsSection title="MCP servers">
            <div className="setgroup">
              <SettingsEmptyRow {...(addButton === undefined ? {} : { action: addButton })}>
                No MCP servers in Octant yet.
              </SettingsEmptyRow>
            </div>
          </SettingsSection>
        ) : null}
        {on.length === 0 ? null : (
          <SettingsSection description={onMeans} title="On">
            <div className="setgroup">
              <ul aria-label="MCP servers that are on" className="mcp-servers__list">
                {on.map(renderInstalled)}
              </ul>
              {off.length === 0 ? addRow : null}
            </div>
          </SettingsSection>
        )}
        {off.length === 0 ? null : (
          <SettingsSection title="Off">
            <div className="setgroup">
              <ul aria-label="MCP servers that are off" className="mcp-servers__list">
                {off.map(renderInstalled)}
              </ul>
              {addRow}
            </div>
          </SettingsSection>
        )}
      </div>
      {own.length === 0 ? null : (
        <SettingsSection
          {...(props.onOpenClaudeAndCodex === undefined
            ? {}
            : {
                actions: (
                  <OctantButton
                    onClick={props.onOpenClaudeAndCodex}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Open Claude and Codex
                  </OctantButton>
                ),
              })}
          description="A switch here applies only to Octant, the next time the program starts in a thread. Its own files are not changed. Servers from its plugins are not listed."
          title={`Started by ${ownPrograms === "" ? "other programs" : ownPrograms}`}
        >
          <div className="setgroup">
            <ul aria-label="Servers these programs start" className="mcp-servers__list">
              {own.map(renderOwn)}
            </ul>
          </div>
        </SettingsSection>
      )}
      {!mayChange ? null : (
        // The id is on the group only while there is one, so a search that opens
        // the page for it is told when nothing was found.
        <div
          className="mcp-servers__groups"
          {...(nothingFound ? {} : { "data-setting-id": "discovered-mcp-servers" })}
        >
          {nothingFound ? null : (
            <SettingsSection
              description="Other agent tools here use these servers. Turning one on copies it into Octant after showing you what it runs. The other tool's files are not changed."
              title={`Found on ${computer}`}
            >
              <div className="setgroup">
                {found.length === 0 ? null : (
                  <ul aria-label={`Servers found on ${computer}`} className="mcp-servers__list">
                    {found.map(renderFound)}
                  </ul>
                )}
                {scanFailed ? (
                  <SettingsEmptyRow>
                    Octant could not look for servers in other agent tools on {computer}.
                  </SettingsEmptyRow>
                ) : null}
                {notes.length === 0 || needle !== "" ? null : (
                  <ul aria-label="Left out" className="mcp-servers__left-out">
                    {notes.map((note) => (
                      <li key={note}>{display.text(note, "host")}</li>
                    ))}
                  </ul>
                )}
              </div>
            </SettingsSection>
          )}
        </div>
      )}
      {nothingMatches ? <SettingsEmptyRow>No servers match this filter.</SettingsEmptyRow> : null}

      <OctantDialogPresence>
        {adding ? (
          <AddMcpServerDialog
            canOffer={client.connectorAccess !== undefined}
            client={client}
            onAdded={(added, offerInNewThreads) => {
              setAdding(false);
              void (async () => {
                if (added !== undefined && offerInNewThreads)
                  await offer(
                    {
                      extensionId: String(added.extensionId),
                      componentId: String(added.componentId),
                    },
                    true,
                  );
                await Promise.all([readState(), readFound()]);
              })();
            }}
            onClose={() => setAdding(false)}
            open
            secretsAvailable={mayChange}
          />
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {asking === undefined ? null : asking.kind === "add" ? (
          <OctantConfirmDialog
            confirmLabel="Turn on"
            details={
              <>
                <WhatRuns summary={display.text(asking.server.summary, "host")} />
                {client.connectorAccess === undefined ? null : (
                  <NewThreadOfferChoice checked={offerFound} onChange={setOfferFound} />
                )}
              </>
            }
            onCancel={() => setAsking(undefined)}
            onConfirm={() => {
              setAsking(undefined);
              void add(asking.server, asking.rowKey, offerFound);
            }}
            title={`Turn on ${foundName(asking.server.id, asking.server.name)}?`}
          >
            {asking.server.transport === "stdio"
              ? `Octant copies it and runs this command on ${computer} when a thread needs it.`
              : "Octant copies it and contacts this address when a thread needs it."}
            {asking.server.secretNames.length === 0
              ? ""
              : ` ${display.text(asking.server.secretNames.join(", "), "secret")} ${asking.server.secretNames.length === 1 ? "goes" : "go"} to the credential store.`}{" "}
            Its tools still ask before they act.
          </OctantConfirmDialog>
        ) : asking.kind === "trust" ? (
          <OctantConfirmDialog
            confirmLabel="Trust and turn on"
            {...(asking.server.connection?.summary === undefined
              ? {}
              : {
                  details: (
                    <WhatRuns summary={display.text(asking.server.connection.summary, "host")} />
                  ),
                })}
            onCancel={() => setAsking(undefined)}
            onConfirm={() => {
              setAsking(undefined);
              void run(asking.server, switchSteps(asking.server, true));
            }}
            title={`Trust ${installedName(asking.server.key, asking.server.name)}?`}
          >
            {asking.server.connection?.transport === "streamable-http"
              ? "Octant contacts this address when a thread needs it."
              : `Octant runs it on ${computer} when a thread needs it.`}{" "}
            Trust it only if you know where it comes from. Its tools still ask before they act.
          </OctantConfirmDialog>
        ) : (
          <OctantConfirmDialog
            confirmLabel="Remove server"
            destructive
            onCancel={() => setAsking(undefined)}
            onConfirm={() => {
              setAsking(undefined);
              void run(asking.server, [
                (pkg) => ({
                  kind: "uninstall-package",
                  extensionId: pkg.extensionId,
                  packageId: pkg.packageId,
                }),
              ]).then(() => Promise.all([readFound(), readPins()]));
            }}
            restoreFocus={opener}
            title={`Remove ${installedName(asking.server.key, asking.server.name)}?`}
          >
            This removes it from Octant with everything it was allowed to do. You can add it again
            later.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      {connector === undefined ? null : (
        <LibraryView
          connectClient={client}
          detailOnly
          detailOpener={opener}
          disabled={busy !== undefined}
          initialDetailId={connector}
          items={library}
          localHost={mayChange}
          {...(snapshot.newThreadOffers === undefined
            ? {}
            : { newThreadOffers: snapshot.newThreadOffers.map(String) })}
          {...(pins === undefined
            ? {}
            : {
                projectPins: pins,
                onSetProjectOffer: (extensionId, projectId, mode) =>
                  setProjectOfferMode(extensionId, projectId, mode),
              })}
          onCloseDetail={() => setConnector(undefined)}
          onConnected={() => void Promise.all([readState(), readFound()])}
          onOpen={() => setConnector(undefined)}
          {...(props.onOpenIntegrations === undefined
            ? {}
            : { onOpenIntegrations: props.onOpenIntegrations })}
          onPluginDesired={(item, desired) => {
            const server = installed.find((row) => connectorOf(row)?.id === item.id);
            if (server !== undefined) void run(server, [plugin(desired)]);
          }}
          onRemoveOldConnection={async (item) => {
            const server = installed.find((row) => connectorOf(row)?.id === item.id);
            if (item.connection?.catalogSetupChanged !== true || server === undefined) return false;
            await run(server, [
              (pkg) => ({
                kind: "uninstall-package",
                extensionId: pkg.extensionId,
                packageId: pkg.packageId,
              }),
            ]);
            return true;
          }}
          onTrust={(item, trusted) => {
            const server = installed.find((row) => connectorOf(row)?.id === item.id);
            if (server !== undefined) void run(server, [trust(trusted)]);
          }}
          {...(props.otherComputers === undefined ? {} : { otherComputers: props.otherComputers })}
        />
      )}
    </div>
  );
}

/** The command or address in full, so it can be read before it is allowed. */
function WhatRuns(props: { readonly summary: string }) {
  return <code className="mcp-servers__command">{props.summary}</code>;
}

function InstalledDetails(props: {
  readonly server: InstalledServer;
  readonly name: string;
  readonly busy: boolean;
  readonly canEdit: boolean;
  readonly signIn: ReactNode;
  /** Whether the person may have every new thread start with it. */
  readonly offerable: boolean;
  readonly offer: ReactNode;
  readonly actions: ReactNode;
  readonly pins?: ExtensionProjectPinListing;
  readonly onSetOffer?: (projectId: string, mode: ExtensionProjectOfferMode) => void;
}) {
  const display = useSettingsDisplay();
  const { server } = props;
  const { connection, pkg } = server;
  const fit = providerFit(pkg);
  const usable = pkg.activation.trusted && server.on;
  // A server that runs has left its recorded problems behind, and one that did
  // not start says so on its row already.
  const stopped =
    pkg.failedStart === undefined &&
    (server.state === "blocked" || server.state === "failed" || server.held !== undefined);
  const problems = stopped ? problemSentences(pkg.diagnostics) : [];
  const facts: ReadonlyArray<{ readonly label: string; readonly value: ReactNode }> = [
    ...(connection?.summary === undefined
      ? []
      : [
          {
            label: connection.transport === "streamable-http" ? "Address" : "Command",
            value: <WhatRuns summary={display.text(connection.summary, "host")} />,
          },
        ]),
    ...(connection?.tools === undefined
      ? []
      : [
          {
            label: "Tools",
            value: connection.tools.length === 0 ? "None" : connection.tools.join(", "),
          },
        ]),
    ...(connection?.checkedAt === undefined
      ? []
      : [{ label: "Last connection", value: checkedAt(connection.checkedAt) }]),
    ...(problems.length === 0
      ? []
      : [{ label: "Problems", value: display.text(problems.join(" "), "host") }]),
    {
      label: "Threads",
      value: [
        ...(server.component === undefined
          ? []
          : [
              props.offerable
                ? "A thread gets it when you name it with @, use it in the thread's Project or offer it in every new thread."
                : "A thread gets it when you name it with @ or use it in the thread's Project.",
            ]),
        fit.sentence,
        ...fit.limits,
      ].join(" "),
    },
    { label: "Version", value: String(pkg.version) },
  ];
  return (
    <>
      <SettingsFactList facts={facts} />
      {props.signIn}
      {props.offer}
      {props.pins === undefined || props.pins.projects.length === 0 ? null : (
        <SettingsDisclosure title="Use in a Project" variant="inline">
          <ProjectConnectorOverridesList
            canEdit={props.canEdit}
            disabled={props.busy || !usable}
            extensionId={String(pkg.extensionId)}
            onSetMode={(projectId, mode) => props.onSetOffer?.(projectId, mode)}
            projectPins={props.pins}
          />
        </SettingsDisclosure>
      )}
      {props.actions === null ? null : <div className="mcp-servers__actions">{props.actions}</div>}
    </>
  );
}

/** The new-thread mark on one server, with the connector's Agent access read for its note. */
function ServerNewThreadOffer(props: {
  readonly access: ExtensionClient["connectorAccess"];
  readonly target: { readonly extensionId: string; readonly componentId: string };
  readonly connector: boolean;
  readonly offered: boolean;
  readonly busy: boolean;
  readonly onChange: (offered: boolean) => void;
}) {
  const { access, connector } = props;
  const { extensionId, componentId } = props.target;
  const [accessOff, setAccessOff] = useState(false);
  useEffect(() => {
    if (access === undefined || !connector) return;
    const controller = new AbortController();
    void access(
      decodeConnectorAccessRequest({ kind: "read", extensionId, componentId }),
      controller.signal,
    ).then(
      (view) => {
        if (!controller.signal.aborted) setAccessOff(view.kind === "access" && view.mode === "off");
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [access, connector, extensionId, componentId]);
  return (
    <NewThreadOfferSwitch
      agentAccessOff={accessOff}
      checked={props.offered}
      disabled={props.busy || access === undefined}
      {...(access === undefined ? { disabledReason: NEW_THREAD_OFFER_READ_ONLY } : {})}
      kind={connector ? "connector" : "server"}
      onCheckedChange={props.onChange}
    />
  );
}

function FoundDetails(props: {
  readonly server: DiscoveredMcpServer | undefined;
  readonly name: string;
  readonly busy: boolean;
  /** Turned off, and not known to be gone from the program's own files. */
  readonly onlyOff?: boolean;
  readonly text?: string;
  readonly onAdd?: (element: HTMLElement) => void;
}) {
  const display = useSettingsDisplay();
  const { server } = props;
  if (server === undefined) {
    return (
      <p className="mcp-servers__note">
        {props.onlyOff === true
          ? "It is off for Octant. Its command or address is not known right now."
          : "The program no longer lists this server. Turn it on to forget that it was off."}
      </p>
    );
  }
  const blocked = blockedReason(server);
  return (
    <>
      <SettingsFactList
        facts={[
          {
            label: server.transport === "stdio" ? "Command" : "Address",
            value: <WhatRuns summary={display.text(server.summary, "host")} />,
          },
          { label: "Found in", value: display.text(foundIn(server), "host") },
          ...(server.secretNames.length === 0
            ? []
            : [
                {
                  label: "Kept in the credential store",
                  value: display.text(server.secretNames.join(", "), "secret"),
                },
              ]),
        ]}
      />
      {props.text === undefined ? null : <p className="mcp-servers__note">{props.text}</p>}
      {props.onAdd === undefined ? null : (
        <div className="mcp-servers__actions">
          <OctantButton
            aria-label={`Add ${props.name} to Octant`}
            disabled={props.busy || blocked !== undefined}
            onClick={(event) => props.onAdd?.(event.currentTarget)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Add to Octant…
          </OctantButton>
          {blocked === undefined ? null : (
            <span className="mcp-servers__note">
              {display.enabled ? "Add this server by hand instead." : blocked}
            </span>
          )}
        </div>
      )}
    </>
  );
}
