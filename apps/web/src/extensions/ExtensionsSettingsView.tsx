import { isRetiredStoredComponent } from "@octant/plugin-host/activation";
import { BookOpen, ChevronDown, ChevronUp, Puzzle, Search, X } from "../ui/icons";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type {
  DiscoveredAgentToolingListing,
  ExtensionCatalogEntry,
  ExtensionCommand,
  ExtensionCommandFailure,
  ExtensionSnapshot,
  SkillRootStatus,
} from "@octant/contracts/extension-rpc";
import type {
  ExtensionBlockReason,
  ExtensionEffectiveState,
  StandaloneSkillRecord,
} from "@octant/contracts/extensions";
import type {
  ExtensionPackagePreview,
  ExtensionPackageReviewDebugAdapter,
  ExtensionPackageReviewLanguageServer,
  ExtensionProjectPinListing,
  McpServerConnection,
} from "@octant/contracts/extension-rpc";
import type { ExtensionPublisherKeyFingerprint } from "@octant/contracts/extensions";
import { CONNECTOR_PACKAGE_PREFIX } from "@octant/domain";
import { useHostNames } from "../privacy/displayMask";
import {
  SettingsDisclosure,
  SettingsEmptyRow,
  SettingsSection,
  SettingsState,
} from "../settings/primitives";
import { AddMcpServerDialog } from "./AddMcpServerDialog";
import { DiscoveredToolingSection } from "./DiscoveredToolingSection";
import { McpServerSignInControl } from "./McpServerSignInControl";
import { ConnectorsView } from "./ConnectorsView";
import { ServerConnections, serverKey } from "./ServerConnections";
import { LibraryView } from "./LibraryView";
import { buildLibrary, type LibraryItem } from "./libraryModel";
import { providerFit } from "./providerFit";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";

/**
 * Human-readable labels for the deterministic {@link ExtensionBlockReason}
 * values. Kept provider-neutral and free of host/private detail so the Settings
 * surface stays actionable across every mode and provider family.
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
  "plugin-disabled": "Plugin disabled",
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
      return "Plugin package";
    case "provider-native":
      return "Provider native";
    case "user-added":
      return "Added by you";
  }
}

/**
 * What an installed card is called and where it says the package came from.
 * The host names a package it wrote for a server added in Settings after its
 * slug, and reports its source as a plain plugin package, so those cards read
 * "connector-linear · Plugin package"; the name the person typed is the one
 * server's own name, and the host's mark says it wrote the package.
 */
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

/**
 * A skill's size is a rough sense of how much context it carries, so it reads
 * as a size. Printing the raw byte count made "11 417 bytes" compete with the
 * skill's own name for attention.
 */
function skillContentSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1000 * 1000) return `${(bytes / 1000).toFixed(1)} KB`;
  return `${(bytes / (1000 * 1000)).toFixed(1)} MB`;
}

function standaloneSkillSourceLabel(skill: StandaloneSkillRecord): string {
  if (skill.source.kind !== "agents-skills-directory") return sourceLabel(skill.source);
  const sourceRef = String(skill.source.sourceRef);
  if (sourceRef === "user-global") return "User-global · ~/.agents/skills";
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
  if (sourceRef === "user-global") return "User skill";
  if (sourceRef === "provider:claude") return "Claude Code skill";
  if (sourceRef === "provider:codex") return "Codex skill";
  if (sourceRef.startsWith("folder:")) return "Added-folder skill";
  if (/:claude:(?:root|working|parent-\d+)$/.test(sourceRef)) {
    return "Project skill · .claude/skills";
  }
  return "Project skill";
}

function licenseLabel(license: ExtensionPackagePreview["review"]["license"]): string {
  switch (license.kind) {
    case "spdx":
      return license.identifier;
    case "custom":
      return license.label;
    case "unreported":
      return "Unreported";
  }
}

/**
 * What a person reviews before a language server can run: the binary that
 * would start, its own digest, the languages it reads, and its class, with
 * the class's confinement in words because that is what trusting it grants.
 */
function LanguageServerReview(props: { readonly review: ExtensionPackageReviewLanguageServer }) {
  const { review } = props;
  return (
    <div className="extensions-settings__instruction-review">
      <dl className="extensions-settings__compatibility" aria-label="Language server review">
        <div>
          <dt>Binary</dt>
          <dd>{review.binary}</dd>
        </div>
        <div>
          <dt>Binary digest</dt>
          <dd>{review.binaryDigest}</dd>
        </div>
        <div>
          <dt>Languages</dt>
          <dd>{review.languages.join(", ")}</dd>
        </div>
        <div>
          <dt>Class</dt>
          <dd>{review.launchClass}</dd>
        </div>
      </dl>
      {review.launchClass === "static" ? (
        <p className="extensions-settings__effective">
          It reads the checkout and keeps a private cache. It cannot write, run other programs, or
          reach the network.
        </p>
      ) : (
        <p className="extensions-settings__effective">
          It runs the repository&apos;s own tools. It starts only after you allow it for a checkout
          or a Project, and then it can write that checkout, run programs, and reach the hosts your
          Project&apos;s network rules allow. It never runs with Plan access or for a paired device.
        </p>
      )}
    </div>
  );
}

/**
 * What a person reviews before a debug adapter can run: the binary that would
 * start, its own digest, the runtimes it labels, the `launch` body it sends
 * with its placeholders, and whether it takes a debug port, with what trusting
 * it grants in words.
 */
function DebugAdapterReview(props: { readonly review: ExtensionPackageReviewDebugAdapter }) {
  const { review } = props;
  return (
    <div className="extensions-settings__instruction-review">
      <dl className="extensions-settings__compatibility" aria-label="Debug adapter review">
        <div>
          <dt>Binary</dt>
          <dd>{review.binary}</dd>
        </div>
        <div>
          <dt>Binary digest</dt>
          <dd>{review.binaryDigest}</dd>
        </div>
        <div>
          <dt>Runtimes</dt>
          <dd>{review.runtimes.join(", ")}</dd>
        </div>
        <div>
          <dt>Debug port</dt>
          <dd>{review.debugPorts === 1 ? "One, chosen by Octant" : "None"}</dd>
        </div>
        <div>
          <dt>Child processes</dt>
          <dd>
            {review.childSessions === 1 && review.childAnnouncement !== undefined
              ? `Debugged too, announced by ${
                  review.childAnnouncement.kind === "event"
                    ? `its ${review.childAnnouncement.event} event`
                    : "the standard startDebugging request"
                }`
              : "Not debugged"}
          </dd>
        </div>
        <div>
          <dt>Attach to process</dt>
          <dd>
            {review.attach === undefined
              ? "Not supported"
              : review.attach.processArguments !== undefined &&
                  review.attach.portArguments !== undefined
                ? "By process ID or loopback port (Full access only, outside the sandbox)"
                : review.attach.portArguments !== undefined
                  ? "By loopback port (Full access only, outside the sandbox)"
                  : "By process ID (Full access only, outside the sandbox)"}
          </dd>
        </div>
      </dl>
      <p className="extensions-settings__preview-heading">Launch request</p>
      <pre>{JSON.stringify(review.launchArguments, null, 2)}</pre>
      {review.attach?.processArguments === undefined ? null : (
        <>
          <p className="extensions-settings__preview-heading">Attach by process ID request</p>
          <pre>{JSON.stringify(review.attach.processArguments, null, 2)}</pre>
        </>
      )}
      {review.attach?.portArguments === undefined ? null : (
        <>
          <p className="extensions-settings__preview-heading">Attach by loopback port request</p>
          <pre>{JSON.stringify(review.attach.portArguments, null, 2)}</pre>
        </>
      )}
      <p className="extensions-settings__effective">
        It runs programs from the checkout and can write the checkout. It reaches only the hosts the
        thread&apos;s network rules allow, and runs only a configuration you confirm and start
        yourself. It never runs with Plan access, for a paired device, or for an agent.
      </p>
      {review.attach === undefined ? null : (
        <p className="extensions-settings__effective">
          When attaching to a running process in the checkout, the adapter runs outside the sandbox
          at Full access only and never attaches to Octant&apos;s own processes, another user&apos;s
          process, or a program outside the checkout.
        </p>
      )}
    </div>
  );
}

type LoadStatus = "loading" | "ready" | "unavailable";

type FailureBanner = {
  readonly category: ExtensionCommandFailure["category"];
  readonly message: string;
};

export interface ExtensionsSettingsViewProps {
  readonly client: ExtensionClient;
  readonly showHeading?: boolean;
  /** The view that opens first; the Library when omitted. */
  readonly initialView?: "library" | "installed" | "connectors" | "account-tools";
  /**
   * The panel for adding tools to Claude Code and Codex themselves. When given,
   * it appears as the "Claude and Codex" view beside the others.
   */
  readonly accountTools?: ReactNode;
  /**
   * Where skills and extensions come from (skill folders, package downloads),
   * drawn last on Installed and nowhere else.
   */
  readonly sources?: ReactNode;
  /** True while a link into Settings asks for a row inside `sources`. */
  readonly sourcesLinked?: boolean;
  readonly cloudDocuments?: ReactNode;
  readonly focusCloudDocuments?: boolean;
  /** Changes when the skill folders in Settings change, so discovery runs again. */
  readonly skillFoldersKey?: string;
  readonly onSkillRootsChanged?: (statuses: ReadonlyArray<SkillRootStatus>) => void;
  /**
   * The sessions this window holds to the person's other computers, so a
   * connector's detail can show and connect it there. Only the computer's own
   * Settings passes it.
   */
  readonly otherComputers?: HostFederationTransports;
  /**
   * Optional desktop/native directory picker. Browser-only Settings omits local
   * import because it cannot mint a native, window-bound filesystem receipt.
   */
  readonly pickLocalPluginFolder?: () => Promise<
    Readonly<{ receiptId: string; displayName: string }> | undefined
  >;
}

/** Command version shared by every desired-state mutation. */
const COMMAND_VERSION = 1 as never;
const INSTALLED_SKILL_PREVIEW_LIMIT = 12;

/** What one install confirmation covers; the host journals each step by itself. */
type InstallSteps = "install" | "trust" | "turn-on";

export function ExtensionsSettingsView(props: ExtensionsSettingsViewProps) {
  type ExtensionsView = "library" | "installed" | "connectors" | "account-tools";
  const sourcesLinked = props.sourcesLinked === true;
  const [view, setView] = useState<ExtensionsView>(
    sourcesLinked ? "installed" : (props.initialView ?? "library"),
  );
  // A link that arrives while the page is open turns it to the view that draws
  // the linked row, once: the person can still leave that view.
  const [linkSeen, setLinkSeen] = useState(sourcesLinked);
  if (linkSeen !== sourcesLinked) {
    setLinkSeen(sourcesLinked);
    if (sourcesLinked) setView("installed");
  }
  const sources =
    props.sources === undefined ? null : (
      <div className="settings-section-stack">{props.sources}</div>
    );
  const [connectorDetail, setConnectorDetail] = useState<{
    readonly itemId: string;
    readonly returnTo: "connectors" | "installed";
  }>();
  useEffect(() => {
    if (props.focusCloudDocuments) {
      setConnectorDetail(undefined);
      setView("connectors");
    }
  }, [props.focusCloudDocuments]);
  const openConnector = (itemId: string, returnTo: "connectors" | "installed") => {
    setConnectorDetail({ itemId, returnTo });
    setView("library");
  };
  const viewSwitch = (
    // The segmented control Usage switches its sources with: the views change
    // what the page shows, so they are not drawn as the "On this page" chips,
    // which only move the reader within one page.
    <OctantToggleGroup<ExtensionsView>
      aria-label="View"
      onValueChange={(value) => {
        const selected = value[0];
        if (selected !== undefined) {
          setConnectorDetail(undefined);
          setView(selected);
        }
      }}
      value={[view]}
    >
      <OctantToggleGroupItem value="library">Library</OctantToggleGroupItem>
      <OctantToggleGroupItem value="installed">Installed</OctantToggleGroupItem>
      <OctantToggleGroupItem value="connectors">Connectors</OctantToggleGroupItem>
      {props.accountTools === undefined ? null : (
        <OctantToggleGroupItem value="account-tools">Claude and Codex</OctantToggleGroupItem>
      )}
    </OctantToggleGroup>
  );
  // One strip at the head of every view, in every load state, so the switch
  // never moves when the view or the data changes.
  const switchBar = (
    <>
      <div className="extensions-settings__switch">{viewSwitch}</div>
      {view === "connectors" ? props.cloudDocuments : null}
    </>
  );
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [snapshot, setSnapshot] = useState<ExtensionSnapshot | undefined>();
  // How each installed server is connecting; undefined when the host could not say.
  const [connections, setConnections] = useState<ReadonlyArray<McpServerConnection> | undefined>();
  // Only the newest read lands, so an older answer cannot replace a newer one.
  const connectionsEpoch = useRef(0);
  // False until the first answer, so the list shows its shape, not a failure.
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
  const [localPreview, setLocalPreview] = useState<ExtensionPackagePreview | undefined>();
  const [installing, setInstalling] = useState(false);
  const [importingLocal, setImportingLocal] = useState(false);
  const [addingServer, setAddingServer] = useState(false);
  const [uninstallingPackage, setUninstallingPackage] =
    useState<ExtensionSnapshot["packages"][number]>();
  // The connection list and the installed packages can arrive in different
  // orders. A confirmation must identify the same server in both lists.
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
  // The same read-only look at Claude Code and Codex on this computer that
  // Installed makes; the Library shows what it found and adds nothing.
  useEffect(() => {
    if (view !== "library") return;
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
  }, [props.client, view, discoveredRevision]);

  const importLocalPlugin = useCallback(
    async (selection: Readonly<{ receiptId: string; displayName: string }>) => {
      setImportingLocal(true);
      setLocalPreview(undefined);
      setFailure(undefined);
      try {
        const result = await props.client.importLocalPluginReceipt(selection.receiptId);
        if (result.kind === "extension-command-failed") {
          setFailure(result.failure);
          return;
        }
        if (result.kind === "package-inspected") {
          setLocalPreview(result.preview);
        }
      } catch (error) {
        setFailure({
          category: "unavailable",
          message: error instanceof Error ? error.message : "Local package import failed.",
        });
      } finally {
        setImportingLocal(false);
      }
    },
    [props.client],
  );

  useEffect(() => {
    if (!props.client.toolGrantsAvailable) return;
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
  }, [props.client, discoveredRevision]);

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
          message: "Standalone skill discovery could not be refreshed.",
        });
      }
      setSnapshot(next);
      rootStatusCallback.current?.(next.skillRoots ?? []);
      setStatus("ready");
      void loadConnections();
    } catch {
      if (epoch !== reloadEpoch.current) return;
      setStatus("unavailable");
      setFailure({
        category: "unavailable",
        message: "Extensions could not be refreshed. The last loaded settings are shown.",
      });
    }
  }, [props.client, loadConnections]);

  useEffect(() => {
    // A different client must load its own snapshot.
    setSnapshot(undefined);
    setLocalPreview(undefined);
    void reload();
    return () => {
      reloadEpoch.current += 1;
    };
  }, [reload]);

  // Settings added or removed a skill folder: discover again without clearing the list.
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
          message: "Extensions could not be reached. Restart Octant and try again.",
        });
        return false;
      } finally {
        if (packageId !== undefined) setBusyPackageId(undefined);
        if (skillId !== undefined) setBusySkillId(undefined);
      }
    },
    [props.client, reload],
  );

  const confirmInstall = useCallback(
    async (entry: ExtensionCatalogEntry, steps: InstallSteps = "install"): Promise<void> => {
      if (installing) return;
      setInstalling(true);
      setFailure(undefined);
      try {
        const installed = await props.client.execute({
          kind: "install-package",
          extensionId: entry.extensionId,
          packageId: entry.packageId,
          version: entry.version,
          digest: entry.digest,
          ...(steps !== "install" ? { trust: true } : {}),
          ...(steps === "turn-on" ? { enable: true } : {}),
        });
        if (installed.kind === "extension-command-failed") {
          setFailure({
            category: installed.failure.category,
            message: installed.failure.message,
          });
          return;
        }
        setLocalPreview(undefined);
        await reload();
      } catch {
        setFailure({
          category: "unavailable" as never,
          message: "Extensions could not be reached. Restart Octant and try again.",
        });
      } finally {
        setInstalling(false);
      }
    },
    [props.client, reload, installing],
  );

  if (status === "unavailable" && snapshot === undefined) {
    return (
      <section
        aria-label={props.showHeading === false ? "Skills & Extensions" : undefined}
        aria-labelledby={props.showHeading === false ? undefined : "extensions-settings-heading"}
        className="extensions-settings"
        id="settings-skills"
      >
        {props.showHeading === false ? null : (
          <h2 id="extensions-settings-heading">Skills &amp; Extensions</h2>
        )}
        {switchBar}
        <SettingsEmptyRow
          action={
            <OctantButton onClick={() => void reload()} size="sm" type="button" variant="secondary">
              Try again
            </OctantButton>
          }
        >
          Extensions could not be read.
        </SettingsEmptyRow>
        {view === "installed" ? sources : null}
      </section>
    );
  }

  if (snapshot === undefined) {
    return (
      <section
        aria-label={props.showHeading === false ? "Skills & Extensions" : undefined}
        aria-labelledby={props.showHeading === false ? undefined : "extensions-settings-heading"}
        className="extensions-settings"
        id="settings-skills"
      >
        {props.showHeading === false ? null : (
          <h2 id="extensions-settings-heading">Skills &amp; Extensions</h2>
        )}
        {switchBar}
        <SettingsState kind="loading">Loading extensions…</SettingsState>
        {view === "installed" ? sources : null}
      </section>
    );
  }

  const libraryPackage = (item: LibraryItem) =>
    snapshot.packages.find((pkg) => String(pkg.extensionId) === item.packageRef?.extensionId);
  const libraryLifecycle = (
    item: LibraryItem,
    command: (pkg: ExtensionSnapshot["packages"][number]) => ExtensionCommand,
  ) => {
    const pkg = libraryPackage(item);
    if (pkg === undefined) return;
    setLibraryBusyId(String(pkg.extensionId));
    void runLifecycle(command(pkg), `${pkg.extensionId}:${pkg.packageId}`).finally(() =>
      setLibraryBusyId(undefined),
    );
  };

  const installedPackages = snapshot.packages.filter((pkg) => pkg.activation.installed);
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
      aria-label={props.showHeading === false ? "Skills & Extensions" : undefined}
      aria-labelledby={props.showHeading === false ? undefined : "extensions-settings-heading"}
      className="extensions-settings"
      id="settings-skills"
    >
      {/* Inside Settings the page subtitle already says this, and a second
          lead paragraph under it read as a stutter. */}
      {props.showHeading === false ? null : (
        <>
          <h2 id="extensions-settings-heading">Skills &amp; Extensions</h2>
          <p className="extensions-settings__description">
            Skills extend what agents can do. Review the source, then trust and enable only what you
            want available.
          </p>
        </>
      )}
      {switchBar}
      {view === "account-tools" && props.accountTools !== undefined ? (
        props.accountTools
      ) : view === "library" ? (
        <LibraryView
          {...(props.accountTools === undefined
            ? {}
            : { onOpenAccountTools: () => setView("account-tools") })}
          busyExtensionId={libraryBusyId}
          connectClient={props.client}
          disabled={installing || importingLocal}
          {...(connectorDetail === undefined
            ? {}
            : {
                initialDetailId: connectorDetail.itemId,
                onCloseDetail: () => {
                  setConnectorDetail(undefined);
                  setView(connectorDetail.returnTo);
                },
              })}
          items={libraryItems}
          localHost={props.client.toolGrantsAvailable}
          {...(props.otherComputers === undefined ? {} : { otherComputers: props.otherComputers })}
          {...(snapshot.newThreadOffers === undefined
            ? {}
            : { newThreadOffers: snapshot.newThreadOffers.map(String) })}
          onConnected={() => {
            setDiscoveredRevision((revision) => revision + 1);
            void reload();
          }}
          onRemoveOldConnection={async (item) => {
            if (item.connection?.catalogSetupChanged !== true) return false;
            const pkg = libraryPackage(item);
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
          onOpen={(target) => setView(target)}
          onPluginDesired={(item, desired) =>
            libraryLifecycle(item, (pkg) => ({
              kind: "set-plugin-desired",
              commandVersion: COMMAND_VERSION,
              extensionId: pkg.extensionId,
              expectedStateVersion: pkg.stateVersion,
              desired,
            }))
          }
          onTrust={(item, trusted) =>
            libraryLifecycle(item, (pkg) => ({
              kind: "set-source-trust",
              commandVersion: COMMAND_VERSION,
              extensionId: pkg.extensionId,
              expectedStateVersion: pkg.stateVersion,
              trusted,
            }))
          }
          scanFailed={scanFailed}
        />
      ) : view === "installed" ? (
        <>
          <ServerConnections
            serverName={serverName}
            client={props.client}
            disabled={installing || importingLocal}
            localHost={props.client.toolGrantsAvailable}
            manageConnector={(server) => {
              const item = libraryItems.find(
                (candidate) =>
                  candidate.packageRef?.extensionId === String(server.extensionId) &&
                  (candidate.connectorId !== undefined || candidate.localSetupId === "paper") &&
                  candidate.mcpComponentId === String(server.componentId),
              );
              return item === undefined ? undefined : () => openConnector(item.id, "installed");
            }}
            addServer={
              <OctantButton
                disabled={installing}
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
          <SettingsSection className="extensions-settings__section" title="Extension packages">
            <div className="extensions-settings__body">
              {props.pickLocalPluginFolder !== undefined ? (
                <div className="extensions-settings__local-import">
                  <OctantButton
                    variant="secondary"
                    disabled={importingLocal || installing}
                    onClick={() => {
                      void (async () => {
                        setFailure(undefined);
                        try {
                          const selection = await props.pickLocalPluginFolder?.();
                          if (selection === undefined) return;
                          await importLocalPlugin(selection);
                        } catch (error) {
                          setFailure({
                            category: "unavailable",
                            message:
                              error instanceof Error
                                ? error.message
                                : "Local package folder picker failed.",
                          });
                        }
                      })();
                    }}
                    type="button"
                  >
                    Add language server or debug adapter…
                  </OctantButton>
                </div>
              ) : null}
              {localPreview !== undefined ? (
                <div className="extcard">
                  <span aria-hidden="true" className="icon-mark">
                    <Puzzle aria-hidden="true" className="icon" size={16} />
                  </span>
                  <span className="extcard-name">{localPreview.entry.displayName}</span>
                  <span className="extcard-src">
                    {sourceLabel(localPreview.entry.source)} · v
                    <span>{localPreview.entry.version}</span>
                  </span>
                  <div
                    className="extensions-settings__preview"
                    aria-label="Package inspection preview"
                  >
                    <p className="extensions-settings__preview-heading">Review before installing</p>
                    {localPreview.review.description !== undefined ? (
                      <p className="extensions-settings__description">
                        {localPreview.review.description}
                      </p>
                    ) : null}
                    <dl className="extensions-settings__compatibility">
                      {localPreview.review.provenance.publisher !== undefined ? (
                        <div>
                          <dt>Publisher</dt>
                          <dd>{localPreview.review.provenance.publisher}</dd>
                        </div>
                      ) : null}
                      <div>
                        <dt>Source</dt>
                        <dd>{sourceLabel(localPreview.entry.source)}</dd>
                      </div>
                      {localPreview.review.provenance.publisherKey === undefined ? null : (
                        <div>
                          <dt>Signed by</dt>
                          <dd className="oct-meta--mono">
                            {localPreview.review.provenance.publisherKey}
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt>License</dt>
                        <dd>{licenseLabel(localPreview.review.license)}</dd>
                      </div>
                      <div>
                        <dt>Digest</dt>
                        <dd>{localPreview.entry.digest}</dd>
                      </div>
                      <div>
                        <dt>Capabilities</dt>
                        <dd>{localPreview.review.declaredCapabilities.join(", ")}</dd>
                      </div>
                    </dl>
                    <ul className="extensions-settings__components">
                      {localPreview.review.components.map((component) => (
                        <li className="extensions-settings__component" key={component.id}>
                          <p className="extensions-settings__component-name">
                            {component.displayName}
                          </p>
                          <p className="extensions-settings__effective">
                            {component.kind}
                            {component.declaredCapabilities.length === 0
                              ? ""
                              : ` — ${component.declaredCapabilities.join(", ")}`}
                          </p>
                          {component.languageServer === undefined ? null : (
                            <LanguageServerReview review={component.languageServer} />
                          )}
                          {component.debugAdapter === undefined ? null : (
                            <DebugAdapterReview review={component.debugAdapter} />
                          )}
                        </li>
                      ))}
                    </ul>
                    {localPreview.diagnostics.length > 0 ? (
                      <ul className="extensions-settings__diagnostics">
                        {localPreview.diagnostics.map((diagnostic) => (
                          <li key={`${diagnostic.code}:${diagnostic.message}`}>
                            {diagnostic.message}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <OctantButton
                      variant="default"
                      disabled={installing}
                      onClick={() => void confirmInstall(localPreview.entry)}
                      type="button"
                    >
                      Confirm install
                    </OctantButton>
                    <OctantButton
                      variant="secondary"
                      aria-label="Install and trust"
                      disabled={installing}
                      onClick={() => void confirmInstall(localPreview.entry, "trust")}
                      type="button"
                    >
                      Install and trust
                    </OctantButton>
                    <OctantButton
                      variant="secondary"
                      aria-label="Install, trust and turn on"
                      disabled={installing}
                      onClick={() => void confirmInstall(localPreview.entry, "turn-on")}
                      type="button"
                    >
                      Install, trust and turn on
                    </OctantButton>
                    <p className="extensions-settings__state">
                      Confirm install leaves the package untrusted and off. Install and trust keeps
                      it off until you turn it on.
                    </p>
                  </div>
                </div>
              ) : null}
              {installedPackages.length === 0 ? (
                <SettingsEmptyRow>No extension packages are installed.</SettingsEmptyRow>
              ) : (
                <ul className="extensions-settings__cards">
                  {installedPackages.map((pkg) =>
                    pkg.source.kind === "bundled" ? (
                      <BundledPluginCard
                        key={`${pkg.extensionId}:${pkg.packageId}`}
                        packageState={pkg}
                        busy={busyPackageId === `${pkg.extensionId}:${pkg.packageId}`}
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
                      />
                    ) : (
                      <InstalledPackageCard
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
                        onTrust={(trusted) => {
                          return runLifecycle(
                            {
                              kind: "set-source-trust",
                              commandVersion: COMMAND_VERSION,
                              extensionId: pkg.extensionId,
                              expectedStateVersion: pkg.stateVersion,
                              trusted,
                            },
                            `${pkg.extensionId}:${pkg.packageId}`,
                          );
                        }}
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
                        onTrustNewPublisher={(publisherKey) =>
                          runLifecycle(
                            {
                              kind: "trust-new-publisher",
                              commandVersion: COMMAND_VERSION,
                              extensionId: pkg.extensionId,
                              expectedStateVersion: pkg.stateVersion,
                              publisherKey,
                            },
                            `${pkg.extensionId}:${pkg.packageId}`,
                          )
                        }
                        onForgetPublisher={(publisherKey) =>
                          runLifecycle(
                            {
                              kind: "forget-publisher",
                              commandVersion: COMMAND_VERSION,
                              extensionId: pkg.extensionId,
                              expectedStateVersion: pkg.stateVersion,
                              publisherKey,
                            },
                            `${pkg.extensionId}:${pkg.packageId}`,
                          )
                        }
                        onRollBackUpdate={(previous) =>
                          runLifecycle(
                            {
                              kind: "rollback-package",
                              extensionId: pkg.extensionId,
                              packageId: pkg.packageId,
                              version: previous.previousVersion,
                              digest: previous.previousDigest,
                              restoreTrust: true,
                            },
                            `${pkg.extensionId}:${pkg.packageId}`,
                          )
                        }
                        onUninstall={() => {
                          setUninstallingPackage(pkg);
                          return Promise.resolve(false);
                        }}
                      />
                    ),
                  )}
                </ul>
              )}
              <OctantDialogPresence>
                {uninstallingPackage !== undefined ? (
                  <OctantConfirmDialog
                    confirmLabel="Uninstall extension"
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
                    title={`Uninstall ${uninstallName}?`}
                  >
                    This removes {uninstallName} from Octant and revokes its active grants.
                  </OctantConfirmDialog>
                ) : null}
              </OctantDialogPresence>
            </div>
          </SettingsSection>

          {props.client.toolGrantsAvailable ? (
            <DiscoveredToolingSection
              client={props.client}
              disabled={installing || importingLocal}
              onServerAdded={() => {
                setDiscoveredRevision((revision) => revision + 1);
                void reload();
              }}
              revision={discoveredRevision}
            />
          ) : null}

          <SettingsSection className="extensions-settings__section" title="Standalone skills">
            <div className="extensions-settings__body">
              {standaloneSkills.length === 0 ? (
                <SettingsEmptyRow>No standalone skills were discovered.</SettingsEmptyRow>
              ) : (
                <>
                  <div className="extensions-settings__installed-filter">
                    <Search aria-hidden="true" size={16} />
                    <OctantInput
                      aria-label="Filter installed skills"
                      onChange={(event) => {
                        setInstalledSkillQuery(event.currentTarget.value);
                        setShowAllInstalledSkills(false);
                      }}
                      placeholder="Filter installed skills…"
                      ref={installedSkillSearch}
                      type="search"
                      value={installedSkillQuery}
                    />
                    {installedSkillQuery === "" ? null : (
                      <OctantIconButton
                        className="extensions-settings__installed-filter-clear"
                        label="Clear installed skill filter"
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
                    aria-label="Standalone skill summary"
                    className="extensions-settings__summary"
                    role="status"
                  >
                    <span>{standaloneSkillSummary.available} available</span>
                    <span>{standaloneSkillSummary.needsReview} need review</span>
                    {standaloneSkillSummary.other === 0 ? null : (
                      <span>{standaloneSkillSummary.other} need attention</span>
                    )}
                    <span className="extensions-settings__summary-count">
                      Showing {visibleStandaloneSkills.length} of {filteredStandaloneSkills.length}
                    </span>
                  </div>
                  {visibleStandaloneSkills.length === 0 ? (
                    <SettingsEmptyRow>No installed skills match this filter.</SettingsEmptyRow>
                  ) : (
                    <ul aria-label="Standalone skills" className="extensions-settings__cards">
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
                    Two skills named <strong>{notice.name}</strong> were on. The Project's copy,{" "}
                    {named(notice.used)}, is used, and {named(notice.gaveWay)} was turned off. Turn{" "}
                    {named(notice.gaveWay)} on to use it instead.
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
          {sources}
        </>
      ) : (
        <ConnectorsView
          disabled={installing || importingLocal}
          items={libraryItems}
          onOpenConnector={(item) => openConnector(item.id, "connectors")}
        />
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
  // The same direction rule as the plugin and component controls: an unresolved
  // runtime state blocks turning the skill on, but never blocks turning it off,
  // so the supervisor can still drain a skill the user no longer wants.
  const enableDisabled = (runtimeBlocked && !skill.desiredEnabled) || props.busy;
  // A row is one decision: is this skill on? Review and trust are the steps
  // before it, so a row offers only the next step it is waiting on, and the
  // rest (revoke, the qualified id, the load failure) waits in Details. Six
  // controls on every row read as clutter across seventy-five skills.
  // A skill the person switched on but that is blocked for another reason
  // (the host prohibits it, it is incompatible) says so on the row: the
  // switch still reads on, and only Details used to tell them it is not.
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
        <BookOpen aria-hidden="true" className="icon" size={16} />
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
          {/* The qualified id carries a full content hash. It identifies the
              exact package for support and remains available on demand. */}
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

interface InstalledPackageCardProps {
  readonly serverName: ReturnType<typeof useHostNames>;
  readonly packageState: ExtensionSnapshot["packages"][number];
  readonly busy: boolean;
  /** Present in the Octant window on this host, where a hosted server can be signed in to. */
  readonly signIn?: Pick<ExtensionClient, "mcpServerSignIn">;
  /** The Projects a plugin can be pinned to, and the pins that exist; absent off the host. */
  readonly projectPins?: ExtensionProjectPinListing;
  readonly onPin?: (projectId: string, pinned: boolean) => Promise<void>;
  readonly onTrust: (trusted: boolean) => Promise<boolean>;
  readonly onPluginDesired: (desired: boolean) => Promise<boolean>;
  readonly onComponentDesired: (
    componentId: ExtensionSnapshot["packages"][number]["components"][number]["component"]["id"],
    desired: boolean,
  ) => Promise<boolean>;
  readonly onUninstall: () => Promise<boolean>;
  readonly onTrustNewPublisher: (
    publisherKey: ExtensionPublisherKeyFingerprint,
  ) => Promise<boolean>;
  readonly onForgetPublisher: (publisherKey: ExtensionPublisherKeyFingerprint) => Promise<boolean>;
  /** Returns to the version an Updated notice names, trusted and on as it was. */
  readonly onRollBackUpdate: (previous: PackageUpdate) => Promise<boolean>;
}

type PackageUpdate = NonNullable<ExtensionSnapshot["packages"][number]["updated"]>;

/**
 * An unsigned plugin's update that kept its trust and approvals because it
 * came from the source the person trusted. Nobody was asked, so the card
 * says what changed and when, and one press returns to the version before.
 */
function UpdatedNotice(props: {
  readonly version: string;
  readonly digest: string;
  readonly updated: PackageUpdate;
  readonly busy: boolean;
  readonly onRollBack: () => Promise<boolean>;
}) {
  const { updated } = props;
  return (
    <div className="extensions-settings__publisher">
      <p aria-label="Updated" className="extensions-settings__effective" role="status">
        Updated from v{updated.previousVersion} to v{props.version} on{" "}
        <time dateTime={updated.at}>{updated.at.slice(0, 10)}</time>. It came from the source you
        trusted, so its trust and approvals were kept.
      </p>
      <dl className="extensions-settings__compatibility" aria-label="Update digests">
        <div>
          <dt>Was</dt>
          <dd className="oct-meta--mono">{updated.previousDigest}</dd>
        </div>
        <div>
          <dt>Now</dt>
          <dd className="oct-meta--mono">{props.digest}</dd>
        </div>
      </dl>
      {updated.rollbackAvailable ? (
        <OctantButton
          size="sm"
          variant="secondary"
          disabled={props.busy}
          onClick={() => void props.onRollBack()}
          type="button"
        >
          Roll back to v{updated.previousVersion}
        </OctantButton>
      ) : null}
    </div>
  );
}

/**
 * A signed package's publisher keys. When another key signed the
 * selected version, both keys are shown together, and trusting the new
 * publisher is its own action: trusting the source does not take it.
 */
function PublisherKeys(props: {
  readonly publisher: NonNullable<ExtensionSnapshot["packages"][number]["publisher"]>;
  readonly busy: boolean;
  readonly onTrustNewPublisher: (
    publisherKey: ExtensionPublisherKeyFingerprint,
  ) => Promise<boolean>;
  readonly onForgetPublisher: (publisherKey: ExtensionPublisherKeyFingerprint) => Promise<boolean>;
}) {
  const { publisher } = props;
  const held = publisher.held === "publisher-changed";
  const pinned = publisher.pinned;
  const selected = publisher.selected;
  return (
    <div className="extensions-settings__publisher">
      {held ? (
        <p className="extensions-settings__effective" data-blocked="true" role="status">
          {selected === undefined
            ? "This version is unsigned. It stays held until you forget the pinned publisher."
            : "Another publisher signed this version. It stays held until you trust the new publisher or forget the old one."}
        </p>
      ) : null}
      {pinned === undefined && selected !== undefined ? (
        <p className="extensions-settings__effective" role="status">
          No publisher key is pinned yet. Trusting this source pins the key below, and later updates
          must be signed by it.
        </p>
      ) : null}
      <dl className="extensions-settings__compatibility" aria-label="Publisher keys">
        {pinned === undefined ? null : (
          <div>
            <dt>{held ? "Pinned publisher" : "Publisher key"}</dt>
            <dd className="oct-meta--mono">{pinned}</dd>
          </div>
        )}
        {held || pinned === undefined ? (
          <div>
            <dt>{held ? "New publisher" : "Signed by"}</dt>
            <dd className="oct-meta--mono" data-blocked={held ? "true" : undefined}>
              {selected ?? "Unsigned"}
            </dd>
          </div>
        ) : null}
      </dl>
      {held && selected !== undefined ? (
        <OctantButton
          size="sm"
          variant="secondary"
          disabled={props.busy}
          onClick={() => void props.onTrustNewPublisher(selected)}
          type="button"
        >
          Trust new publisher
        </OctantButton>
      ) : null}
      {pinned === undefined ? null : (
        <OctantButton
          size="sm"
          variant="secondary"
          disabled={props.busy}
          onClick={() => void props.onForgetPublisher(pinned)}
          type="button"
        >
          Forget publisher
        </OctantButton>
      )}
    </div>
  );
}

/** Where the package works, in words: the modes and providers the host would allow. */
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

/**
 * A plugin built into Octant. Its code ships with the app and its source is
 * reviewed, so it has one control, its switch: no trust, update, pin, or
 * uninstall. Turning it off hides what it adds and keeps its data.
 */
function BundledPluginCard(props: {
  readonly packageState: ExtensionSnapshot["packages"][number];
  readonly busy: boolean;
  readonly onPluginDesired: (desired: boolean) => Promise<boolean>;
}) {
  const pkg = props.packageState;
  const name = installedPackageName(pkg);
  return (
    <li className="extcard">
      <span aria-hidden="true" className="icon-mark">
        <Puzzle aria-hidden="true" className="icon" size={16} />
      </span>
      <span className="extcard-name">{name}</span>
      <span className="extcard-right">
        <OctantSwitch
          checked={pkg.activation.pluginDesired}
          disabled={props.busy}
          label={`Enable ${name}`}
          onCheckedChange={(checked) => void props.onPluginDesired(checked)}
        />
      </span>
      <span className="extcard-src">Built into Octant</span>
    </li>
  );
}

function InstalledPackageCard(props: InstalledPackageCardProps) {
  const pkg = props.packageState;
  const retired =
    pkg.components.length > 0 &&
    pkg.components.every(({ component }) => isRetiredStoredComponent(component));
  const pluginRuntimeBlocked = pkg.components.some(
    (component) =>
      !isRetiredStoredComponent(component.component) &&
      component.effectiveState.kind === "blocked" &&
      ENABLE_BLOCKING_STATES.has(component.effectiveState.reason),
  );
  // Only block turning the plugin ON while runtime cleanup is unresolved.
  // When the plugin is already desired-on, the user must always be able to
  // disable/revoke it so the supervisor can drain and the package can recover.
  const pluginEnableDisabled =
    (pluginRuntimeBlocked && !pkg.activation.pluginDesired) || props.busy;

  const publisherHeld = pkg.publisher?.held === "publisher-changed";
  // The publisher keys block already says why the package is held.
  const diagnostics = publisherHeld
    ? pkg.diagnostics.filter((diagnostic) => diagnostic.code !== "outside-driver-publisher-changed")
    : pkg.diagnostics;

  return (
    <li className="extcard">
      <span aria-hidden="true" className="icon-mark">
        <Puzzle aria-hidden="true" className="icon" size={16} />
      </span>
      <span className="extcard-name">{installedPackageName(pkg, props.serverName)}</span>
      <span className="extcard-right">
        {!retired || pkg.activation.trusted ? (
          <OctantButton
            size="sm"
            variant="secondary"
            aria-label={pkg.activation.trusted ? "Revoke trust" : "Trust source"}
            // The host refuses to trust a package held for a new publisher; the
            // hold line above explains what to do instead.
            disabled={props.busy || (publisherHeld && !pkg.activation.trusted)}
            onClick={() => void props.onTrust(!pkg.activation.trusted)}
            type="button"
          >
            {pkg.activation.trusted ? "Revoke trust" : "Trust source"}
          </OctantButton>
        ) : null}
        {/* Disabling revokes what the plugin was granted, so the control is a
            button that names the action, not a preference switch. */}
        {!retired || pkg.activation.pluginDesired ? (
          <OctantButton
            size="sm"
            variant="secondary"
            aria-label={pkg.activation.pluginDesired ? "Disable plugin" : "Enable plugin"}
            disabled={pluginEnableDisabled}
            onClick={() => void props.onPluginDesired(!pkg.activation.pluginDesired)}
            type="button"
          >
            {pkg.activation.pluginDesired ? "Disable plugin" : "Enable plugin"}
          </OctantButton>
        ) : null}
        <OctantButton
          size="sm"
          variant="secondary"
          aria-label="Uninstall"
          disabled={props.busy}
          onClick={() => void props.onUninstall()}
          type="button"
        >
          Uninstall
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
      {retired || pkg.updated === undefined ? null : (
        <UpdatedNotice
          busy={props.busy}
          digest={pkg.digest}
          onRollBack={() => props.onRollBackUpdate(pkg.updated as PackageUpdate)}
          updated={pkg.updated}
          version={pkg.version}
        />
      )}
      {retired || pkg.publisher === undefined ? null : (
        <PublisherKeys
          busy={props.busy}
          onForgetPublisher={props.onForgetPublisher}
          onTrustNewPublisher={props.onTrustNewPublisher}
          publisher={pkg.publisher}
        />
      )}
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
            // Same direction rule as the plugin control: only block enabling,
            // never block disabling a desired-on component.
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
                {/* The host's sign-in status decides: it answers
                    "not-applicable" for every server but a hosted one it
                    wrote, and the control then shows nothing. */}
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
            A pinned plugin is offered on every Work and Code turn in that Project without typing @.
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
      {diagnostics.length > 0 ? (
        <ul className="extensions-settings__diagnostics">
          {diagnostics.map((diagnostic) => (
            <li key={diagnostic.code}>{diagnostic.message}</li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
