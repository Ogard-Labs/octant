import { isRetiredStoredComponent } from "@octant/plugin-host/activation";
import { BookOpen, ChevronDown, ChevronUp, HostTower, Search, X } from "../ui/icons";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type {
  DiscoveredAgentToolingListing,
  ExtensionCommand,
  ExtensionCommandFailure,
  ExtensionProjectPinListing,
  ExtensionSnapshot,
  McpServerConnection,
  SkillRootStatus,
} from "@octant/contracts/extension-rpc";
import type {
  ExtensionActivationScope,
  ExtensionBlockReason,
  ExtensionEffectiveState,
  StandaloneSkillRecord,
} from "@octant/contracts/extensions";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { CONNECTOR_PACKAGE_PREFIX } from "@octant/domain";
import { useHostNames } from "../privacy/displayMask";
import {
  SettingsDisclosure,
  SettingsEmptyRow,
  SettingsSection,
  SettingsState,
} from "../settings/primitives";
import { AddMcpServerDialog } from "./AddMcpServerDialog";
import { CreateSkillDialog } from "./CreateSkillDialog";
import { DiscoveredToolingSection } from "./DiscoveredToolingSection";
import { LibraryView } from "./LibraryView";
import { McpServerSignInControl } from "./McpServerSignInControl";
import { ServerConnections, serverKey } from "./ServerConnections";
import { buildLibrary } from "./libraryModel";
import { providerFit } from "./providerFit";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";

/**
 * Human-readable labels for the deterministic {@link ExtensionBlockReason}
 * values. Kept provider-neutral and free of private computer details so the
 * Settings surface stays actionable across every mode and provider family.
 */
const BLOCK_REASON_LABELS: Readonly<Record<ExtensionBlockReason, string>> = {
  "host-prohibited": "Blocked on this computer",
  "mode-prohibited": "Mode prohibited",
  "project-prohibited": "Project prohibited",
  "thread-prohibited": "Thread prohibited",
  "stale-catalog-epoch": "Catalog changed",
  "not-installed": "Not installed",
  untrusted: "Untrusted",
  "review-required": "Review required",
  "plugin-disabled": "Disabled",
  "component-disabled": "Component disabled",
  superseded: "Superseded by another source",
  incompatible: "Incompatible",
  quarantined: "Quarantined",
  draining: "Draining",
  broken: "Broken",
  unavailable: "Unavailable",
  interrupted: "Interrupted",
  waiting: "Waiting",
};

/** Runtime states that block enablement while cleanup is unresolved. */
const ENABLE_BLOCKING_STATES: ReadonlySet<ExtensionBlockReason> = new Set([
  "quarantined",
  "draining",
  "broken",
  "unavailable",
  "interrupted",
  "waiting",
]);

function effectiveLabel(state: ExtensionEffectiveState): string {
  return state.kind === "effective"
    ? "Effective"
    : `Blocked — ${BLOCK_REASON_LABELS[state.reason]}`;
}

function sourceLabel(source: ExtensionSnapshot["packages"][number]["source"]): string {
  switch (source.kind) {
    case "bundled":
      return "Bundled";
    case "catalog":
      return "Catalog";
    case "local-folder":
      return "Local folder";
    case "agents-skills-directory":
      return "Agents skills directory";
    case "plugin-package":
      return "MCP server";
    case "provider-native":
      return "Provider native";
    case "user-added":
      return "Added by you";
  }
}

function installedPackageName(
  pkg: ExtensionSnapshot["packages"][number],
  serverName?: ReturnType<typeof useHostNames>,
): string {
  const server =
    pkg.addedInSettings === true || pkg.components.length === 1
      ? pkg.components.find((entry) => entry.component.kind === "mcp-server")
      : undefined;
  const name =
    (pkg.addedInSettings === true ? server?.component.displayName : undefined) ??
    pkg.displayName ??
    pkg.slug ??
    pkg.extensionId;
  if (server && serverName) {
    return serverName(
      serverKey({ extensionId: pkg.extensionId, componentId: server.component.id }),
      name,
    );
  }
  return name;
}

function installedSourceLabel(pkg: ExtensionSnapshot["packages"][number]): string {
  if (pkg.addedInSettings !== true) return sourceLabel(pkg.source);
  return pkg.slug?.startsWith(CONNECTOR_PACKAGE_PREFIX) === true ? "Connector" : "Added by you";
}

function skillContentSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1000 * 1000) return `${(bytes / 1000).toFixed(1)} KB`;
  return `${(bytes / (1000 * 1000)).toFixed(1)} MB`;
}

function standaloneSkillSourceLabel(skill: StandaloneSkillRecord): string {
  if (skill.source.kind !== "agents-skills-directory") return sourceLabel(skill.source);
  const sourceRef = String(skill.source.sourceRef);
  if (sourceRef === "user-global") return "Personal · ~/.agents/skills";
  if (sourceRef === "provider:claude") return "Claude Code skills · ~/.claude/skills";
  if (sourceRef === "provider:codex") return "Codex skills · ~/.codex/skills";
  if (sourceRef.startsWith("folder:")) return "Skill folder you added";
  const projectSource =
    /^project:.+?:(?:thread:[^:]+:)?(claude:)?(root|working|parent-(\d+))$/.exec(sourceRef);
  if (projectSource !== null) {
    const isClaudeRoot = projectSource[1] === "claude:";
    const rootSegment = isClaudeRoot ? " · .claude/skills" : "";
    if (projectSource[2] === "root") {
      return isClaudeRoot ? "Project skills · .claude/skills" : "Project skills · .agents/skills";
    }
    if (projectSource[2] === "working") {
      return `Project skills${rootSegment} · working directory`;
    }
    if (projectSource[3] !== undefined) {
      return `Project skills${rootSegment} · parent ${projectSource[3]}`;
    }
  }
  return "Agents skills directory";
}

function standaloneSkillSummarySourceLabel(skill: StandaloneSkillRecord): string {
  if (skill.source.kind !== "agents-skills-directory") return sourceLabel(skill.source);
  const sourceRef = String(skill.source.sourceRef);
  if (sourceRef === "user-global") return "Personal skill";
  if (sourceRef === "provider:claude") return "Claude Code skill";
  if (sourceRef === "provider:codex") return "Codex skill";
  if (sourceRef.startsWith("folder:")) return "Added-folder skill";
  if (/:claude:(?:root|working|parent-\d+)$/.test(sourceRef)) {
    return "Project skill · .claude/skills";
  }
  return "Project skill";
}

type LoadStatus = "loading" | "ready" | "unavailable";

type FailureBanner = {
  readonly category: ExtensionCommandFailure["category"];
  readonly message: string;
};

type ConnectorsSubView = "connectors" | "servers" | "account-tools";

function normalizeInitialConnectorsView(
  initialView: ExtensionsSettingsViewProps["initialView"],
  focusedSetting: string | undefined,
): ConnectorsSubView {
  if (focusedSetting === "mcp-servers" || focusedSetting === "discovered-mcp-servers") {
    return "servers";
  }
  if (
    focusedSetting === "provider-tooling-account" ||
    focusedSetting === "provider-tooling-configured"
  ) {
    return "account-tools";
  }
  if (focusedSetting === "cloud-documents" || focusedSetting === "connectors-catalog") {
    return "connectors";
  }
  if (initialView === "servers" || initialView === "installed") return "servers";
  if (initialView === "account-tools") return "account-tools";
  return "connectors";
}

export interface ExtensionsSettingsViewProps {
  readonly client: ExtensionClient;
  /** Which Settings page is mounted: MCP & Connectors (default) or Skills. */
  readonly surface?: "connectors" | "skills";
  readonly showHeading?: boolean;
  /** The initial sub-view on the MCP & Connectors surface. */
  readonly initialView?: "connectors" | "servers" | "account-tools" | "library" | "installed";
  /** Focused deep-link setting id on this page, if any. */
  readonly focusedSetting?: string;
  /**
   * The panel for adding tools to Claude Code and Codex themselves. Shown on
   * MCP & Connectors as the "Claude and Codex" view when available.
   */
  readonly accountTools?: ReactNode;
  /** Skill folder sources rendered on the Skills surface. */
  readonly sources?: ReactNode;
  readonly cloudDocuments?: ReactNode;
  readonly focusCloudDocuments?: boolean;
  /** Changes when the skill folders in Settings change, so discovery runs again. */
  readonly skillFoldersKey?: string;
  readonly onSkillRootsChanged?: (statuses: ReadonlyArray<SkillRootStatus>) => void;
  /** Opens Settings › Permissions › Remembered tool approvals. */
  readonly onOpenToolApprovals?: () => void;
  readonly scope?: ExtensionActivationScope;
  /**
   * The sessions this window holds to the person's other computers, so a
   * connector's detail can show and connect it there.
   */
  readonly otherComputers?: HostFederationTransports;
}

const DEFAULT_EXTENSION_SETTINGS_SCOPE: ExtensionActivationScope = {
  hostId: LOCAL_HOST_ID,
  mode: "code",
  projectId: null,
  threadId: null,
  providerFamily: "openai-compatible" as never,
};

/** Command version shared by every desired-state mutation. */
const COMMAND_VERSION = 1 as never;
const INSTALLED_SKILL_PREVIEW_LIMIT = 12;

export function ExtensionsSettingsView(props: ExtensionsSettingsViewProps) {
  const surface = props.surface ?? "connectors";
  const scope = props.scope ?? DEFAULT_EXTENSION_SETTINGS_SCOPE;
  const [connectorsView, setConnectorsView] = useState<ConnectorsSubView>(() =>
    normalizeInitialConnectorsView(props.initialView, props.focusedSetting),
  );
  const [lastFocusedSetting, setLastFocusedSetting] = useState(props.focusedSetting);
  if (lastFocusedSetting !== props.focusedSetting) {
    setLastFocusedSetting(props.focusedSetting);
    if (surface === "connectors" && props.focusedSetting !== undefined) {
      setConnectorsView(normalizeInitialConnectorsView(props.initialView, props.focusedSetting));
    }
  }
  const [connectorDetail, setConnectorDetail] = useState<{
    readonly itemId: string;
    readonly returnTo: "connectors" | "servers";
  }>();
  useEffect(() => {
    if (props.focusCloudDocuments) {
      setConnectorDetail(undefined);
      setConnectorsView("connectors");
    }
  }, [props.focusCloudDocuments]);

  const openConnector = (itemId: string, returnTo: "connectors" | "servers") => {
    setConnectorDetail({ itemId, returnTo });
    setConnectorsView("connectors");
  };

  const [status, setStatus] = useState<LoadStatus>("loading");
  const [snapshot, setSnapshot] = useState<ExtensionSnapshot | undefined>();
  const [connections, setConnections] = useState<ReadonlyArray<McpServerConnection> | undefined>();
  const connectionsEpoch = useRef(0);
  const [connectionsRead, setConnectionsRead] = useState(false);
  const loadConnections = useCallback(async () => {
    const epoch = ++connectionsEpoch.current;
    let next: ReadonlyArray<McpServerConnection> | undefined;
    try {
      next = (await props.client.mcpServerConnections()).servers;
    } catch {
      next = undefined;
    }
    if (epoch === connectionsEpoch.current) {
      setConnections(next);
      setConnectionsRead(true);
    }
  }, [props.client]);

  const [failure, setFailure] = useState<FailureBanner | undefined>();
  const [busyPackageId, setBusyPackageId] = useState<string | undefined>();
  const [busySkillId, setBusySkillId] = useState<string | undefined>();
  const [addingServer, setAddingServer] = useState(false);
  const [creatingSkill, setCreatingSkill] = useState(false);
  const [uninstallingPackage, setUninstallingPackage] =
    useState<ExtensionSnapshot["packages"][number]>();
  const serverName = useHostNames(
    [
      ...(connections ?? []).map(serverKey),
      ...(snapshot?.packages ?? []).flatMap((pkg) =>
        pkg.components.flatMap(({ component }) =>
          component.kind === "mcp-server"
            ? [serverKey({ extensionId: pkg.extensionId, componentId: component.id })]
            : [],
        ),
      ),
    ],
    "Server",
  );
  const uninstallName =
    uninstallingPackage && installedPackageName(uninstallingPackage, serverName);
  const [discoveredRevision, setDiscoveredRevision] = useState(0);
  const [projectPins, setProjectPins] = useState<ExtensionProjectPinListing>();
  const [installedSkillQuery, setInstalledSkillQuery] = useState("");
  const [showAllInstalledSkills, setShowAllInstalledSkills] = useState(false);
  const installedSkillSearch = useRef<HTMLInputElement>(null);
  const [discovered, setDiscovered] = useState<DiscoveredAgentToolingListing>();
  const [scanFailed, setScanFailed] = useState(false);
  const [libraryBusyId, setLibraryBusyId] = useState<string>();

  const libraryItems = useMemo(
    () =>
      buildLibrary({
        snapshot,
        discovered,
        ...(connections === undefined ? {} : { connections }),
      }),
    [snapshot, discovered, connections],
  );

  useEffect(() => {
    if (surface !== "connectors" || connectorsView !== "connectors") return;
    let cancelled = false;
    props.client
      .listDiscoveredTooling()
      .then((found) => {
        if (cancelled) return;
        setDiscovered(found);
        setScanFailed(false);
      })
      .catch(() => {
        if (!cancelled) setScanFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [props.client, surface, connectorsView, discoveredRevision]);

  useEffect(() => {
    if ((surface !== "connectors" && surface !== "skills") || !props.client.toolGrantsAvailable) {
      return;
    }
    let cancelled = false;
    props.client
      .projectPins({ kind: "list" })
      .then((listing) => {
        if (!cancelled) setProjectPins(listing);
      })
      .catch(() => {
        if (!cancelled) setProjectPins(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [props.client, surface, discoveredRevision]);

  const reloadEpoch = useRef(0);
  const rootStatusCallback = useRef(props.onSkillRootsChanged);
  rootStatusCallback.current = props.onSkillRootsChanged;
  const reload = useCallback(async () => {
    const epoch = ++reloadEpoch.current;
    rootStatusCallback.current?.([]);
    setStatus("loading");
    setFailure(undefined);
    try {
      let next = await props.client.snapshot();
      if (epoch !== reloadEpoch.current) return;
      if (surface === "skills") {
        try {
          const reconciled = await props.client.execute({ kind: "reconcile-skills" });
          if (epoch !== reloadEpoch.current) return;
          if (reconciled.kind === "extension-state-updated") {
            next = reconciled.snapshot;
          } else if (reconciled.kind === "extension-command-failed") {
            setFailure({
              category: reconciled.failure.category,
              message: reconciled.failure.message,
            });
          }
        } catch {
          if (epoch !== reloadEpoch.current) return;
          setFailure({
            category: "unavailable" as never,
            message: "Skill discovery could not be refreshed.",
          });
        }
      }
      setSnapshot(next);
      rootStatusCallback.current?.(next.skillRoots ?? []);
      setStatus("ready");
      if (surface === "connectors") void loadConnections();
    } catch {
      if (epoch !== reloadEpoch.current) return;
      setStatus("unavailable");
      setFailure({
        category: "unavailable",
        message:
          surface === "skills"
            ? "Skills could not be refreshed. The last loaded settings are shown."
            : "MCP & Connectors could not be refreshed. The last loaded settings are shown.",
      });
    }
  }, [props.client, surface, loadConnections, scope]);

  useEffect(() => {
    setSnapshot(undefined);
    void reload();
    return () => {
      reloadEpoch.current += 1;
    };
  }, [reload]);

  const shownSkillFolders = useRef(props.skillFoldersKey);
  useEffect(() => {
    if (shownSkillFolders.current === props.skillFoldersKey) return;
    shownSkillFolders.current = props.skillFoldersKey;
    void reload();
  }, [props.skillFoldersKey, reload]);

  const runLifecycle = useCallback(
    async (command: ExtensionCommand, packageId?: string, skillId?: string): Promise<boolean> => {
      if (packageId !== undefined) setBusyPackageId(packageId);
      if (skillId !== undefined) setBusySkillId(skillId);
      setFailure(undefined);
      try {
        const result = await props.client.execute(command);
        if (result.kind === "extension-command-failed") {
          setFailure({ category: result.failure.category, message: result.failure.message });
          return false;
        }
        await reload();
        return true;
      } catch {
        setFailure({
          category: "unavailable" as never,
          message: "Settings could not be reached. Restart Octant and try again.",
        });
        return false;
      } finally {
        if (packageId !== undefined) setBusyPackageId(undefined);
        if (skillId !== undefined) setBusySkillId(undefined);
      }
    },
    [props.client, reload],
  );

  const sectionLabel = surface === "skills" ? "Skills" : "MCP & Connectors";
  const sectionId = surface === "skills" ? "settings-skills" : "settings-connectors";
  const headingId =
    surface === "skills" ? "skills-settings-heading" : "connectors-settings-heading";

  const connectorsSwitchBar =
    surface !== "connectors" ? null : (
      <>
        <div className="extensions-settings__switch">
          <OctantToggleGroup<ConnectorsSubView>
            aria-label="View"
            onValueChange={(value) => {
              const selected = value[0];
              if (selected !== undefined) {
                setConnectorDetail(undefined);
                setConnectorsView(selected);
              }
            }}
            value={[connectorsView]}
          >
            <OctantToggleGroupItem value="connectors">Connectors</OctantToggleGroupItem>
            <OctantToggleGroupItem value="servers">MCP servers</OctantToggleGroupItem>
            {props.accountTools === undefined ? null : (
              <OctantToggleGroupItem value="account-tools">Claude and Codex</OctantToggleGroupItem>
            )}
          </OctantToggleGroup>
        </div>
        {connectorsView === "connectors" ? props.cloudDocuments : null}
      </>
    );

  if (status === "unavailable" && snapshot === undefined) {
    return (
      <section
        aria-label={props.showHeading === false ? sectionLabel : undefined}
        aria-labelledby={props.showHeading === false ? undefined : headingId}
        className="extensions-settings"
        id={sectionId}
      >
        {props.showHeading === false ? null : <h2 id={headingId}>{sectionLabel}</h2>}
        {connectorsSwitchBar}
        <SettingsEmptyRow
          action={
            <OctantButton onClick={() => void reload()} size="sm" type="button" variant="secondary">
              Try again
            </OctantButton>
          }
        >
          {surface === "skills"
            ? "Skills could not be read."
            : "MCP & Connectors could not be read."}
        </SettingsEmptyRow>
        {surface === "skills" ? props.sources : null}
      </section>
    );
  }

  if (snapshot === undefined) {
    return (
      <section
        aria-label={props.showHeading === false ? sectionLabel : undefined}
        aria-labelledby={props.showHeading === false ? undefined : headingId}
        className="extensions-settings"
        id={sectionId}
      >
        {props.showHeading === false ? null : <h2 id={headingId}>{sectionLabel}</h2>}
        {connectorsSwitchBar}
        <SettingsState kind="loading">
          {surface === "skills" ? "Loading skills…" : "Loading MCP & Connectors…"}
        </SettingsState>
        {surface === "skills" ? props.sources : null}
      </section>
    );
  }

  const installedPackages = snapshot.packages.filter(
    (pkg) => pkg.activation.installed && pkg.source.kind !== "bundled",
  );
  const libraryPackage = (extensionId: string | undefined) =>
    snapshot.packages.find((pkg) => String(pkg.extensionId) === extensionId);

  const standaloneSkills = snapshot.skills ?? [];
  const normalizedInstalledSkillQuery = installedSkillQuery.trim().toLocaleLowerCase();
  const filteredStandaloneSkills =
    normalizedInstalledSkillQuery === ""
      ? standaloneSkills
      : standaloneSkills.filter((skill) =>
          [
            skill.displayName,
            skill.skill.name,
            skill.description ?? "",
            standaloneSkillSummarySourceLabel(skill),
          ].some((value) => value.toLocaleLowerCase().includes(normalizedInstalledSkillQuery)),
        );
  const visibleStandaloneSkills =
    normalizedInstalledSkillQuery !== "" || showAllInstalledSkills
      ? filteredStandaloneSkills
      : filteredStandaloneSkills.slice(0, INSTALLED_SKILL_PREVIEW_LIMIT);
  const standaloneSkillSummary = standaloneSkills.reduce(
    (summary, skill) => {
      if (
        skill.effectiveState.kind === "blocked" &&
        (skill.effectiveState.reason === "review-required" ||
          skill.effectiveState.reason === "untrusted")
      ) {
        summary.needsReview += 1;
      } else if (skill.effectiveState.kind === "effective" && skill.skill.available) {
        summary.available += 1;
      } else {
        summary.other += 1;
      }
      return summary;
    },
    { available: 0, needsReview: 0, other: 0 },
  );
  const standaloneSkillCollisions = new Set(snapshot.collisions.map((collision) => collision.name));

  return (
    <section
      aria-busy={status === "loading"}
      aria-label={props.showHeading === false ? sectionLabel : undefined}
      aria-labelledby={props.showHeading === false ? undefined : headingId}
      className="extensions-settings"
      id={sectionId}
    >
      {props.showHeading === false ? null : (
        <>
          <h2 id={headingId}>{sectionLabel}</h2>
          <p className="extensions-settings__description">
            {surface === "skills"
              ? "Review skills discovered from your Projects and folders, then trust and enable only what you want available."
              : "Connect services and MCP servers, then choose which tools agents may use."}
          </p>
        </>
      )}
      {connectorsSwitchBar}

      {surface === "connectors" ? (
        connectorsView === "account-tools" && props.accountTools !== undefined ? (
          props.accountTools
        ) : connectorsView === "connectors" ? (
          <LibraryView
            {...(props.accountTools === undefined
              ? {}
              : { onOpenAccountTools: () => setConnectorsView("account-tools") })}
            busyExtensionId={libraryBusyId}
            connectClient={props.client}
            disabled={false}
            {...(connectorDetail === undefined
              ? {}
              : {
                  initialDetailId: connectorDetail.itemId,
                  onCloseDetail: () => {
                    setConnectorDetail(undefined);
                    setConnectorsView(connectorDetail.returnTo);
                  },
                })}
            items={libraryItems}
            localHost={props.client.toolGrantsAvailable}
            {...(props.otherComputers === undefined
              ? {}
              : { otherComputers: props.otherComputers })}
            {...(snapshot.newThreadOffers === undefined
              ? {}
              : { newThreadOffers: snapshot.newThreadOffers.map(String) })}
            onConnected={() => {
              setDiscoveredRevision((revision) => revision + 1);
              void reload();
            }}
            onRemoveOldConnection={async (item) => {
              if (item.connection?.catalogSetupChanged !== true) return false;
              const pkg = libraryPackage(item.packageRef?.extensionId);
              if (pkg === undefined) return false;
              setLibraryBusyId(String(pkg.extensionId));
              try {
                return await runLifecycle(
                  {
                    kind: "uninstall-package",
                    extensionId: pkg.extensionId,
                    packageId: pkg.packageId,
                  },
                  `${pkg.extensionId}:${pkg.packageId}`,
                );
              } finally {
                setLibraryBusyId(undefined);
              }
            }}
            loading={status === "loading" && snapshot.packages.length === 0}
            onOpen={(target) => {
              setConnectorDetail(undefined);
              setConnectorsView(target === "installed" ? "servers" : "connectors");
            }}
            onPluginDesired={(item, desired) => {
              const pkg = libraryPackage(item.packageRef?.extensionId);
              if (pkg === undefined) return;
              setLibraryBusyId(String(pkg.extensionId));
              void runLifecycle(
                {
                  kind: "set-plugin-desired",
                  commandVersion: COMMAND_VERSION,
                  extensionId: pkg.extensionId,
                  expectedStateVersion: pkg.stateVersion,
                  desired,
                },
                `${pkg.extensionId}:${pkg.packageId}`,
              ).finally(() => setLibraryBusyId(undefined));
            }}
            onTrust={(item, trusted) => {
              const pkg = libraryPackage(item.packageRef?.extensionId);
              if (pkg === undefined) return;
              setLibraryBusyId(String(pkg.extensionId));
              void runLifecycle(
                {
                  kind: "set-source-trust",
                  commandVersion: COMMAND_VERSION,
                  extensionId: pkg.extensionId,
                  expectedStateVersion: pkg.stateVersion,
                  trusted,
                },
                `${pkg.extensionId}:${pkg.packageId}`,
              ).finally(() => setLibraryBusyId(undefined));
            }}
            scanFailed={scanFailed}
          />
        ) : (
          <>
            <ServerConnections
              serverName={serverName}
              client={props.client}
              disabled={false}
              localHost={props.client.toolGrantsAvailable}
              manageConnector={(server) => {
                const item = libraryItems.find(
                  (candidate) =>
                    candidate.packageRef?.extensionId === String(server.extensionId) &&
                    (candidate.connectorId !== undefined || candidate.localSetupId === "paper") &&
                    candidate.mcpComponentId === String(server.componentId),
                );
                return item === undefined ? undefined : () => openConnector(item.id, "servers");
              }}
              addServer={
                <OctantButton
                  onClick={() => setAddingServer(true)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Add MCP server…
                </OctantButton>
              }
              onChanged={() => void loadConnections()}
              loading={!connectionsRead}
              servers={connections}
            />
            <OctantDialogPresence>
              {addingServer ? (
                <AddMcpServerDialog
                  client={props.client}
                  onAdded={() => {
                    setAddingServer(false);
                    setDiscoveredRevision((revision) => revision + 1);
                    void reload();
                  }}
                  onClose={() => setAddingServer(false)}
                  open
                  secretsAvailable={props.client.toolGrantsAvailable}
                />
              ) : null}
            </OctantDialogPresence>
            <div data-setting-id="mcp-servers">
              <SettingsSection
                actions={
                  props.onOpenToolApprovals === undefined ? undefined : (
                    <OctantButton
                      onClick={props.onOpenToolApprovals}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Remembered tool approvals
                    </OctantButton>
                  )
                }
                className="extensions-settings__section"
                title="Connected MCP servers"
              >
                <div className="extensions-settings__body">
                  {installedPackages.length === 0 ? (
                    <SettingsEmptyRow>No MCP servers are connected yet.</SettingsEmptyRow>
                  ) : (
                    <ul className="extensions-settings__cards">
                      {installedPackages.map((pkg) => (
                        <InstalledServerCard
                          serverName={serverName}
                          key={`${pkg.extensionId}:${pkg.packageId}`}
                          packageState={pkg}
                          busy={busyPackageId === `${pkg.extensionId}:${pkg.packageId}`}
                          {...(props.client.toolGrantsAvailable ? { signIn: props.client } : {})}
                          {...(projectPins === undefined
                            ? {}
                            : {
                                projectPins,
                                onPin: async (projectId: string, pinned: boolean) => {
                                  try {
                                    setProjectPins(
                                      await props.client.projectPins({
                                        kind: "set",
                                        projectId: projectId as never,
                                        extensionId: pkg.extensionId,
                                        pinned,
                                      }),
                                    );
                                  } catch {
                                    setFailure({
                                      category: "unavailable",
                                      message: "The pin could not be changed.",
                                    });
                                  }
                                },
                              })}
                          onTrust={(trusted) =>
                            runLifecycle(
                              {
                                kind: "set-source-trust",
                                commandVersion: COMMAND_VERSION,
                                extensionId: pkg.extensionId,
                                expectedStateVersion: pkg.stateVersion,
                                trusted,
                              },
                              `${pkg.extensionId}:${pkg.packageId}`,
                            )
                          }
                          onPluginDesired={(desired) =>
                            runLifecycle(
                              {
                                kind: "set-plugin-desired",
                                commandVersion: COMMAND_VERSION,
                                extensionId: pkg.extensionId,
                                expectedStateVersion: pkg.stateVersion,
                                desired,
                              },
                              `${pkg.extensionId}:${pkg.packageId}`,
                            )
                          }
                          onComponentDesired={(componentId, desired) =>
                            runLifecycle(
                              {
                                kind: "set-component-desired",
                                commandVersion: COMMAND_VERSION,
                                extensionId: pkg.extensionId,
                                expectedStateVersion: pkg.stateVersion,
                                componentId,
                                desired,
                              },
                              `${pkg.extensionId}:${pkg.packageId}`,
                            )
                          }
                          onUninstall={() => {
                            setUninstallingPackage(pkg);
                            return Promise.resolve(false);
                          }}
                        />
                      ))}
                    </ul>
                  )}
                  <OctantDialogPresence>
                    {uninstallingPackage !== undefined ? (
                      <OctantConfirmDialog
                        confirmLabel="Remove server"
                        destructive
                        onCancel={() => setUninstallingPackage(undefined)}
                        onConfirm={() => {
                          const target = uninstallingPackage;
                          setUninstallingPackage(undefined);
                          void runLifecycle(
                            {
                              kind: "uninstall-package",
                              extensionId: target.extensionId,
                              packageId: target.packageId,
                            },
                            `${target.extensionId}:${target.packageId}`,
                          );
                        }}
                        title={`Remove ${uninstallName}?`}
                      >
                        This removes {uninstallName} from Octant and revokes its active grants. You
                        can add it again later.
                      </OctantConfirmDialog>
                    ) : null}
                  </OctantDialogPresence>
                </div>
              </SettingsSection>
            </div>

            {props.client.toolGrantsAvailable ? (
              <div data-setting-id="discovered-mcp-servers">
                <DiscoveredToolingSection
                  client={props.client}
                  disabled={false}
                  onServerAdded={() => {
                    setDiscoveredRevision((revision) => revision + 1);
                    void reload();
                  }}
                  revision={discoveredRevision}
                />
              </div>
            ) : null}
          </>
        )
      ) : (
        <>
          <div data-setting-id="skills-discovered">
            <SettingsSection
              actions={
                props.client.toolGrantsAvailable && props.client.createSkill !== undefined ? (
                  <OctantButton
                    onClick={() => setCreatingSkill(true)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    New skill…
                  </OctantButton>
                ) : undefined
              }
              className="extensions-settings__section"
              title="Discovered skills"
            >
              <div className="extensions-settings__body">
                {standaloneSkills.length === 0 ? (
                  <SettingsEmptyRow>No skills were discovered yet.</SettingsEmptyRow>
                ) : (
                  <>
                    <div className="extensions-settings__installed-filter">
                      <Search aria-hidden="true" size={16} />
                      <OctantInput
                        aria-label="Filter discovered skills"
                        onChange={(event) => {
                          setInstalledSkillQuery(event.currentTarget.value);
                          setShowAllInstalledSkills(false);
                        }}
                        placeholder="Filter skills…"
                        ref={installedSkillSearch}
                        type="search"
                        value={installedSkillQuery}
                      />
                      {installedSkillQuery === "" ? null : (
                        <OctantIconButton
                          className="extensions-settings__installed-filter-clear"
                          label="Clear skill filter"
                          onClick={() => {
                            setInstalledSkillQuery("");
                            setShowAllInstalledSkills(false);
                            installedSkillSearch.current?.focus();
                          }}
                          type="button"
                        >
                          <X aria-hidden="true" size={16} />
                        </OctantIconButton>
                      )}
                    </div>
                    <div
                      aria-label="Skill summary"
                      className="extensions-settings__summary"
                      role="status"
                    >
                      <span>{standaloneSkillSummary.available} available</span>
                      <span>{standaloneSkillSummary.needsReview} need review</span>
                      {standaloneSkillSummary.other === 0 ? null : (
                        <span>{standaloneSkillSummary.other} need attention</span>
                      )}
                      <span className="extensions-settings__summary-count">
                        Showing {visibleStandaloneSkills.length} of{" "}
                        {filteredStandaloneSkills.length}
                      </span>
                    </div>
                    {visibleStandaloneSkills.length === 0 ? (
                      <SettingsEmptyRow>No skills match this filter.</SettingsEmptyRow>
                    ) : (
                      <ul aria-label="Discovered skills" className="extensions-settings__cards">
                        {visibleStandaloneSkills.map((skill) => (
                          <StandaloneSkillCard
                            key={String(skill.skill.qualifiedId)}
                            skill={skill}
                            busy={busySkillId === String(skill.skill.qualifiedId)}
                            colliding={standaloneSkillCollisions.has(skill.skill.name)}
                            onReview={() =>
                              runLifecycle(
                                {
                                  kind: "review-skill",
                                  qualifiedId: String(skill.skill.qualifiedId),
                                  digest: skill.skill.digest,
                                },
                                undefined,
                                String(skill.skill.qualifiedId),
                              )
                            }
                            onTrust={(trusted) =>
                              runLifecycle(
                                {
                                  kind: "trust-skill-source",
                                  qualifiedId: String(skill.skill.qualifiedId),
                                  digest: skill.skill.digest,
                                  trusted,
                                },
                                undefined,
                                String(skill.skill.qualifiedId),
                              )
                            }
                            onDesired={(desired) =>
                              runLifecycle(
                                {
                                  kind: "set-skill-desired",
                                  qualifiedId: String(skill.skill.qualifiedId),
                                  digest: skill.skill.digest,
                                  desired,
                                },
                                undefined,
                                String(skill.skill.qualifiedId),
                              )
                            }
                            onSelectCollision={() =>
                              runLifecycle(
                                {
                                  kind: "select-skill-collision",
                                  name: skill.skill.name,
                                  qualifiedId: String(skill.skill.qualifiedId),
                                },
                                undefined,
                                String(skill.skill.qualifiedId),
                              )
                            }
                          />
                        ))}
                      </ul>
                    )}
                    {normalizedInstalledSkillQuery !== "" ||
                    standaloneSkills.length <= INSTALLED_SKILL_PREVIEW_LIMIT ? null : (
                      <OctantButton
                        className="extensions-settings__show-all"
                        onClick={() => setShowAllInstalledSkills((current) => !current)}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        {showAllInstalledSkills
                          ? "Show fewer skills"
                          : `Show all ${String(standaloneSkills.length)} skills`}
                      </OctantButton>
                    )}
                  </>
                )}
              </div>
            </SettingsSection>
          </div>

          {(snapshot.projectSkillsInUse ?? []).length > 0 ? (
            <ul
              aria-label="Project skills in use"
              className="extensions-settings__diagnostics settings-collection-scroll"
              tabIndex={0}
            >
              {(snapshot.projectSkillsInUse ?? []).map((notice) => {
                const named = (qualifiedId: string) =>
                  snapshot.skills?.find(
                    (skill) => String(skill.skill.qualifiedId) === String(qualifiedId),
                  )?.displayName ?? notice.name;
                return (
                  <li
                    aria-label={`Project skill in use: ${notice.name}`}
                    key={`${String(notice.used)}:${String(notice.gaveWay)}`}
                    role="status"
                  >
                    Two skills named <strong>{notice.name}</strong> were on. The Project&apos;s
                    copy, {named(notice.used)}, is used, and {named(notice.gaveWay)} was turned off.
                    Turn {named(notice.gaveWay)} on to use it instead.
                  </li>
                );
              })}
            </ul>
          ) : null}

          {snapshot.collisions.length > 0 ? (
            <SettingsDisclosure
              title="Name collisions"
              description={`${snapshot.collisions.length} ${snapshot.collisions.length === 1 ? "name has" : "names have"} multiple sources. Choose an exact source before use.`}
            >
              <div className="extensions-settings__body">
                <ul
                  aria-label="Skill name collisions"
                  className="extensions-settings__diagnostics settings-collection-scroll"
                  tabIndex={0}
                >
                  {snapshot.collisions.map((collision) => (
                    <li
                      aria-label={`Skill name collision: ${collision.name}`}
                      key={`${collision.name}:${collision.candidates.join(":")}`}
                      role="status"
                    >
                      <strong>{collision.name}</strong> has {collision.candidates.length}{" "}
                      source-qualified candidates. Choose the exact source before use.
                    </li>
                  ))}
                </ul>
              </div>
            </SettingsDisclosure>
          ) : null}

          {props.sources}

          {creatingSkill && props.client.createSkill !== undefined ? (
            <CreateSkillDialog
              client={props.client}
              onClose={() => setCreatingSkill(false)}
              onCreated={(nextSnapshot) => {
                setCreatingSkill(false);
                setSnapshot(nextSnapshot);
                rootStatusCallback.current?.(nextSnapshot.skillRoots ?? []);
                void reload();
              }}
              open
              projects={projectPins?.projects ?? []}
            />
          ) : null}
        </>
      )}

      <div className="settings-feedback-slot" aria-live="polite">
        {failure !== undefined ? (
          <p className="extensions-settings__failure" role="status">
            <span>{failure.category}</span>
            <span>{failure.message}</span>
          </p>
        ) : null}
      </div>
    </section>
  );
}

interface StandaloneSkillCardProps {
  readonly skill: StandaloneSkillRecord;
  readonly busy: boolean;
  readonly colliding: boolean;
  readonly onReview: () => Promise<boolean>;
  readonly onTrust: (trusted: boolean) => Promise<boolean>;
  readonly onDesired: (desired: boolean) => Promise<boolean>;
  readonly onSelectCollision: () => Promise<boolean>;
}

function StandaloneSkillCard(props: StandaloneSkillCardProps) {
  const skill = props.skill;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const blocked = skill.effectiveState.kind === "blocked";
  const needsReview =
    blocked &&
    (skill.effectiveState.reason === "review-required" ||
      skill.effectiveState.reason === "untrusted");
  const runtimeBlocked =
    skill.effectiveState.kind === "blocked" &&
    ENABLE_BLOCKING_STATES.has(skill.effectiveState.reason);
  const enableDisabled = (runtimeBlocked && !skill.desiredEnabled) || props.busy;
  const blockedWhileWanted = skill.desiredEnabled && blocked && !needsReview;
  const unavailable = !skill.skill.available || runtimeBlocked || blockedWhileWanted;
  const problem =
    skill.effectiveState.kind === "blocked" && !needsReview
      ? BLOCK_REASON_LABELS[skill.effectiveState.reason]
      : "Unavailable";
  const sourceLine = unavailable
    ? `${standaloneSkillSummarySourceLabel(skill)} · ${problem}`
    : standaloneSkillSummarySourceLabel(skill);
  return (
    <li className="extcard" data-unavailable={unavailable ? "true" : undefined}>
      <span aria-hidden="true" className="icon-mark">
        <BookOpen aria-hidden="true" size={16} />
      </span>
      <span className="extcard-name">{skill.displayName}</span>
      <span className="extcard-right">
        {!skill.reviewed ? (
          <OctantButton
            aria-label={`Review ${skill.displayName}`}
            disabled={props.busy}
            onClick={() => void props.onReview()}
            size="sm"
            type="button"
            variant="ghost"
          >
            Review
          </OctantButton>
        ) : !skill.provenance.reviewed ? (
          <OctantButton
            aria-label={`Trust ${skill.displayName}`}
            disabled={props.busy}
            onClick={() => void props.onTrust(true)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Trust
          </OctantButton>
        ) : null}
        {props.colliding ? (
          <OctantButton
            aria-label={`Use ${skill.displayName} from this source`}
            disabled={props.busy}
            onClick={() => void props.onSelectCollision()}
            size="sm"
            type="button"
            variant="ghost"
          >
            Use this source
          </OctantButton>
        ) : null}
        <OctantSwitch
          checked={skill.desiredEnabled}
          disabled={enableDisabled}
          {...(enableDisabled && !props.busy
            ? { disabledReason: "This skill cannot load, so it cannot be turned on." }
            : {})}
          label={`Enable ${skill.displayName}`}
          onCheckedChange={(checked) => void props.onDesired(checked)}
        />
        <OctantIconButton
          aria-expanded={detailsOpen}
          label={`${detailsOpen ? "Hide" : "Show"} details for ${skill.displayName}`}
          onClick={() => setDetailsOpen((current) => !current)}
          type="button"
        >
          {detailsOpen ? (
            <ChevronUp aria-hidden="true" size={16} />
          ) : (
            <ChevronDown aria-hidden="true" size={16} />
          )}
        </OctantIconButton>
      </span>
      <span className="extcard-src">
        {needsReview ? `${sourceLine} · Needs review` : sourceLine}
      </span>
      {skill.description === undefined ? null : <p className="extcard-desc">{skill.description}</p>}
      {detailsOpen ? (
        <div className="extensions-settings__technical-details">
          <span className="extensions-settings__technical-source">
            {standaloneSkillSourceLabel(skill)}
          </span>
          {skill.skill.diagnostic === undefined ? null : (
            <p className="extensions-settings__failure" role="status">
              <span>{skill.skill.diagnostic.code}</span>
              <span>{skill.skill.diagnostic.message}</span>
            </p>
          )}
          <code className="extensions-settings__skill-id" title={String(skill.skill.qualifiedId)}>
            {skill.skill.qualifiedId}
          </code>
          <dl className="extensions-settings__compatibility">
            <div>
              <dt>Review</dt>
              <dd>{skill.reviewed ? "Reviewed" : "Review required"}</dd>
            </div>
            <div>
              <dt>Trusted</dt>
              <dd>{skill.provenance.reviewed ? "Trusted" : "Not trusted"}</dd>
            </div>
            <div>
              <dt>Requested</dt>
              <dd>{skill.desiredEnabled ? "Enabled" : "Disabled"}</dd>
            </div>
            <div>
              <dt>Effective state</dt>
              <dd data-blocked={blocked ? "true" : "false"}>
                {effectiveLabel(skill.effectiveState)}
              </dd>
            </div>
            <div>
              <dt>Content</dt>
              <dd>{skillContentSize(skill.contentBytes)}</dd>
            </div>
          </dl>
          {skill.provenance.reviewed ? (
            <OctantButton
              aria-label={`Revoke trust for ${skill.displayName}`}
              className="extensions-settings__revoke"
              disabled={props.busy}
              onClick={() => void props.onTrust(false)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Revoke trust
            </OctantButton>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

interface InstalledServerCardProps {
  readonly serverName: ReturnType<typeof useHostNames>;
  readonly packageState: ExtensionSnapshot["packages"][number];
  readonly busy: boolean;
  readonly signIn?: Pick<ExtensionClient, "mcpServerSignIn">;
  readonly projectPins?: ExtensionProjectPinListing;
  readonly onPin?: (projectId: string, pinned: boolean) => Promise<void>;
  readonly onTrust: (trusted: boolean) => Promise<boolean>;
  readonly onPluginDesired: (desired: boolean) => Promise<boolean>;
  readonly onComponentDesired: (
    componentId: ExtensionSnapshot["packages"][number]["components"][number]["component"]["id"],
    desired: boolean,
  ) => Promise<boolean>;
  readonly onUninstall: () => Promise<boolean>;
}

function ProviderFitLine(props: { readonly packageState: ExtensionSnapshot["packages"][number] }) {
  const fit = providerFit(props.packageState);
  return (
    <p className="extcard-fit">
      <span>{fit.sentence}</span>
      {fit.limits.map((limit) => (
        <span className="extcard-fit__limit" key={limit}>
          {limit}
        </span>
      ))}
    </p>
  );
}

function InstalledServerCard(props: InstalledServerCardProps) {
  const pkg = props.packageState;
  const retired =
    pkg.components.length > 0 &&
    pkg.components.every(({ component }) => isRetiredStoredComponent(component));
  const runtimeBlocked = pkg.components.some(
    (component) =>
      !isRetiredStoredComponent(component.component) &&
      component.effectiveState.kind === "blocked" &&
      ENABLE_BLOCKING_STATES.has(component.effectiveState.reason),
  );
  const enableDisabled = (runtimeBlocked && !pkg.activation.pluginDesired) || props.busy;

  return (
    <li className="extcard">
      <span aria-hidden="true" className="icon-mark">
        <HostTower aria-hidden="true" className="icon" size={16} />
      </span>
      <span className="extcard-name">{installedPackageName(pkg, props.serverName)}</span>
      <span className="extcard-right">
        {!retired || pkg.activation.trusted ? (
          <OctantButton
            size="sm"
            variant="secondary"
            aria-label={pkg.activation.trusted ? "Revoke trust" : "Trust source"}
            disabled={props.busy}
            onClick={() => void props.onTrust(!pkg.activation.trusted)}
            type="button"
          >
            {pkg.activation.trusted ? "Revoke trust" : "Trust source"}
          </OctantButton>
        ) : null}
        {!retired || pkg.activation.pluginDesired ? (
          <OctantButton
            size="sm"
            variant="secondary"
            aria-label={pkg.activation.pluginDesired ? "Disable server" : "Enable server"}
            disabled={enableDisabled}
            onClick={() => void props.onPluginDesired(!pkg.activation.pluginDesired)}
            type="button"
          >
            {pkg.activation.pluginDesired ? "Disable" : "Enable"}
          </OctantButton>
        ) : null}
        <OctantButton
          size="sm"
          variant="secondary"
          aria-label="Remove"
          disabled={props.busy}
          onClick={() => void props.onUninstall()}
          type="button"
        >
          Remove
        </OctantButton>
      </span>
      <span className="extcard-src">
        {installedSourceLabel(pkg)} · v<span>{pkg.version}</span>
      </span>
      <ProviderFitLine packageState={pkg} />
      <div className="extcard-scopes">
        {pkg.compatibility.platforms.map((platform) => (
          <span className="tag" key={`platform:${platform}`}>
            {platform}
          </span>
        ))}
        {pkg.compatibility.modes.map((mode) => (
          <span className="tag" key={`mode:${mode}`}>
            {mode}
          </span>
        ))}
        {pkg.compatibility.providerFamilies.map((family) => (
          <span className="tag" key={`provider:${family}`}>
            {family}
          </span>
        ))}
      </div>
      {pkg.components.length > 0 ? (
        <div className="extensions-settings__components">
          {pkg.components.map((componentState) => {
            const componentRetired = isRetiredStoredComponent(componentState.component);
            const label = componentRetired
              ? "No longer supported"
              : effectiveLabel(componentState.effectiveState);
            const componentRuntimeBlocked =
              componentState.effectiveState.kind === "blocked" &&
              ENABLE_BLOCKING_STATES.has(componentState.effectiveState.reason);
            const componentEnableDisabled =
              (componentRuntimeBlocked && !componentState.activation.componentDesired) ||
              props.busy;
            return (
              <div className="extensions-settings__component" key={componentState.component.id}>
                <p className="extensions-settings__component-name">
                  {componentState.component.kind === "mcp-server"
                    ? props.serverName(
                        serverKey({
                          extensionId: pkg.extensionId,
                          componentId: componentState.component.id,
                        }),
                        componentState.component.displayName,
                      )
                    : componentState.component.displayName}
                </p>
                <p
                  className="extensions-settings__effective"
                  data-blocked={componentState.effectiveState.kind === "blocked" ? "true" : "false"}
                  role="status"
                  aria-label={label}
                >
                  {label}
                </p>
                {!componentRetired || componentState.activation.componentDesired ? (
                  <OctantButton
                    size="sm"
                    variant="secondary"
                    aria-label={
                      componentState.activation.componentDesired
                        ? "Disable component"
                        : "Enable component"
                    }
                    disabled={componentEnableDisabled}
                    onClick={() =>
                      void props.onComponentDesired(
                        componentState.component.id,
                        !componentState.activation.componentDesired,
                      )
                    }
                    type="button"
                  >
                    {componentState.activation.componentDesired
                      ? "Disable component"
                      : "Enable component"}
                  </OctantButton>
                ) : null}
                {props.signIn !== undefined && componentState.component.kind === "mcp-server" ? (
                  <McpServerSignInControl
                    client={props.signIn}
                    componentId={String(componentState.component.id)}
                    disabled={props.busy}
                    extensionId={String(pkg.extensionId)}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
      {!retired &&
      props.projectPins !== undefined &&
      props.onPin !== undefined &&
      props.projectPins.projects.length > 0 &&
      pkg.activation.installed ? (
        <SettingsDisclosure
          className="extensions-settings__pins-disclosure"
          title="Use in a Project"
          variant="inline"
        >
          <p className="extensions-settings__effective">
            A pinned server is offered on every Work and Code turn in that Project without typing @.
            Each tool call still asks for approval.
          </p>
          <ul aria-label="Projects" className="extensions-settings__pins">
            {props.projectPins.projects.map((project) => {
              const pinned = props.projectPins?.pins.some(
                (pin) =>
                  String(pin.projectId) === String(project.projectId) &&
                  String(pin.extensionId) === String(pkg.extensionId),
              );
              return (
                <li className="extensions-settings__pin" key={String(project.projectId)}>
                  <OctantSwitch
                    checked={pinned === true}
                    disabled={
                      props.busy || !pkg.activation.trusted || !pkg.activation.pluginDesired
                    }
                    label={`Use in ${project.name}`}
                    onCheckedChange={(next) => void props.onPin?.(String(project.projectId), next)}
                  />
                  <span className="extensions-settings__pin-name">
                    {project.name}
                    <span className="extensions-settings__pin-type">
                      {project.type === "work" ? " · Work" : " · Code"}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </SettingsDisclosure>
      ) : null}
      {pkg.diagnostics.length > 0 ? (
        <ul className="extensions-settings__diagnostics">
          {pkg.diagnostics.map((diagnostic) => (
            <li key={diagnostic.code}>{diagnostic.message}</li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
