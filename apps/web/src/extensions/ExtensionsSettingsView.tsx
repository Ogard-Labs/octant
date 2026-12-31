import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { Box, ChevronDown, ChevronUp } from "../ui/icons";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ExtensionProjectOfferMode } from "@octant/contracts/extension-events";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { HostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import type {
  DiscoveredAgentToolingListing,
  ExtensionCommand,
  ExtensionProjectPinListing,
  ExtensionSnapshot,
  McpServerConnection,
  SkillRootStatus,
} from "@octant/contracts/extension-rpc";
import type {
  ExtensionActivationScope,
  ExtensionBlockReason,
  StandaloneSkillRecord,
} from "@octant/contracts/extensions";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import {
  SettingsDisclosure,
  SettingsEmptyRow,
  SettingsFactList,
  SettingsSection,
  SettingsState,
} from "../settings/primitives";
import { CreateSkillDialog } from "./CreateSkillDialog";
import { LibraryView } from "./LibraryView";
import { ListFilter } from "./ListFilter";
import { buildLibrary } from "./libraryModel";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { formatBytes } from "../ui/formatBytes";

/**
 * Human-readable labels for the deterministic {@link ExtensionBlockReason}
 * values. Kept provider-neutral and free of private computer details so the
 * Settings surface stays actionable across every mode and provider family.
 */
const BLOCK_REASON_LABELS: Readonly<Record<ExtensionBlockReason, string>> = {
  "host-prohibited": "Blocked on this computer",
  "mode-prohibited": "Unavailable for this thread",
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

/** Whether agents can use the skill now, and if not, what is in the way. */
function skillStanding(skill: StandaloneSkillRecord): string {
  const { effectiveState: state } = skill;
  if (!skill.reviewed || (state.kind === "blocked" && state.reason === "review-required"))
    return "Not in use until you review it.";
  if (!skill.provenance.reviewed || (state.kind === "blocked" && state.reason === "untrusted"))
    return "Not in use until you trust it.";
  if (!skill.desiredEnabled) return "Agents do not use it while it is off.";
  if (state.kind === "blocked") return `On, but not in use: ${BLOCK_REASON_LABELS[state.reason]}.`;
  return skill.skill.available
    ? "Agents can use it when it fits what you ask."
    : "On, but it could not be loaded.";
}

type LoadStatus = "loading" | "ready" | "unavailable";

export interface ExtensionsSettingsViewProps {
  readonly client: ExtensionClient;
  /** Which Settings page is mounted: Connectors (default) or Skills. */
  readonly surface?: "connectors" | "skills";
  readonly showHeading?: boolean;
  /** Opens Settings › MCP servers, where every server is listed with its switch. */
  readonly onOpenServers?: () => void;
  /** Opens Settings › Integrations, for a service that Octant also connects to itself. */
  readonly onOpenIntegrations?: () => void;
  /** Skill folder sources rendered on the Skills surface. */
  readonly sources?: ReactNode;
  readonly cloudDocuments?: ReactNode;
  /** Changes when the skill folders in Settings change, so discovery runs again. */
  readonly skillFoldersKey?: string;
  readonly onSkillRootsChanged?: (statuses: ReadonlyArray<SkillRootStatus>) => void;
  readonly scope?: ExtensionActivationScope;
  /**
   * The sessions this window holds to the person's other computers, so a
   * connector's detail can show and connect it there.
   */
  readonly otherComputers?: HostFederationTransports;
}

const DEFAULT_EXTENSION_SETTINGS_SCOPE: ExtensionActivationScope = {
  hostId: LOCAL_HOST_ID,
  mode: THREAD_ROUTE.checkout,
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
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [snapshot, setSnapshot] = useState<ExtensionSnapshot | undefined>();
  const [connections, setConnections] = useState<ReadonlyArray<McpServerConnection> | undefined>();
  const connectionsEpoch = useRef(0);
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
    }
  }, [props.client]);

  const [failure, setFailure] = useState<string>();
  const [busySkillId, setBusySkillId] = useState<string | undefined>();
  const [creatingSkill, setCreatingSkill] = useState(false);
  const [discoveredRevision, setDiscoveredRevision] = useState(0);
  const [projectPins, setProjectPins] = useState<ExtensionProjectPinListing>();
  const [installedSkillQuery, setInstalledSkillQuery] = useState("");
  const [showAllInstalledSkills, setShowAllInstalledSkills] = useState(false);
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
    if (surface !== "connectors") return;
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
  }, [props.client, surface, discoveredRevision]);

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
            setFailure(reconciled.failure.message);
          }
        } catch {
          if (epoch !== reloadEpoch.current) return;
          setFailure("Skill discovery could not be refreshed.");
        }
      }
      setSnapshot(next);
      rootStatusCallback.current?.(next.skillRoots ?? []);
      setStatus("ready");
      if (surface === "connectors") void loadConnections();
    } catch {
      if (epoch !== reloadEpoch.current) return;
      setStatus("unavailable");
      setFailure(
        surface === "skills"
          ? "Skills could not be refreshed. The last loaded settings are shown."
          : "Connectors could not be refreshed. The last loaded settings are shown.",
      );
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
    async (command: ExtensionCommand, skillId?: string): Promise<boolean> => {
      if (skillId !== undefined) setBusySkillId(skillId);
      setFailure(undefined);
      try {
        const result = await props.client.execute(command);
        if (result.kind === "extension-command-failed") {
          setFailure(result.failure.message);
          return false;
        }
        await reload();
        return true;
      } catch {
        setFailure("Settings could not be reached. Restart Octant and try again.");
        return false;
      } finally {
        if (skillId !== undefined) setBusySkillId(undefined);
      }
    },
    [props.client, reload],
  );

  const sectionLabel = surface === "skills" ? "Skills" : "Connectors";
  const sectionId = surface === "skills" ? "settings-skills" : "settings-connectors";
  const headingId =
    surface === "skills" ? "skills-settings-heading" : "connectors-settings-heading";

  const cloudDocuments = surface === "connectors" ? props.cloudDocuments : null;

  if (status === "unavailable" && snapshot === undefined) {
    return (
      <section
        aria-label={props.showHeading === false ? sectionLabel : undefined}
        aria-labelledby={props.showHeading === false ? undefined : headingId}
        className="extensions-settings"
        id={sectionId}
      >
        {props.showHeading === false ? null : <h2 id={headingId}>{sectionLabel}</h2>}
        {cloudDocuments}
        <SettingsEmptyRow
          action={
            <OctantButton onClick={() => void reload()} size="sm" type="button" variant="secondary">
              Try again
            </OctantButton>
          }
        >
          {surface === "skills" ? "Skills could not be read." : "Connectors could not be read."}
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
        {cloudDocuments}
        <SettingsState kind="loading">
          {surface === "skills" ? "Loading skills…" : "Loading connectors…"}
        </SettingsState>
        {surface === "skills" ? props.sources : null}
      </section>
    );
  }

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
  const setProjectOfferMode = async (
    extensionId: string,
    projectId: string,
    mode: ExtensionProjectOfferMode,
  ) => {
    try {
      const supportsTriState = projectPins?.overrides !== undefined;
      setProjectPins(
        await props.client.projectPins(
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
      setFailure("The Project connector setting could not be changed.");
    }
  };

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
              : "Connect services, then choose which of their tools agents may use."}
          </p>
        </>
      )}
      {cloudDocuments}

      {surface === "connectors" ? (
        <LibraryView
          busyExtensionId={libraryBusyId}
          connectClient={props.client}
          disabled={false}
          items={libraryItems}
          localHost={props.client.toolGrantsAvailable}
          {...(props.otherComputers === undefined ? {} : { otherComputers: props.otherComputers })}
          {...(snapshot.newThreadOffers === undefined
            ? {}
            : { newThreadOffers: snapshot.newThreadOffers.map(String) })}
          {...(projectPins === undefined
            ? {}
            : {
                projectPins,
                onSetProjectOffer: setProjectOfferMode,
              })}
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
              return await runLifecycle({
                kind: "uninstall-package",
                extensionId: pkg.extensionId,
                packageId: pkg.packageId,
              });
            } finally {
              setLibraryBusyId(undefined);
            }
          }}
          loading={status === "loading" && snapshot.packages.length === 0}
          onOpen={(target) => {
            if (target === "installed") props.onOpenServers?.();
          }}
          {...(props.onOpenIntegrations === undefined
            ? {}
            : { onOpenIntegrations: props.onOpenIntegrations })}
          onPluginDesired={(item, desired) => {
            const pkg = libraryPackage(item.packageRef?.extensionId);
            if (pkg === undefined) return;
            setLibraryBusyId(String(pkg.extensionId));
            void runLifecycle({
              kind: "set-plugin-desired",
              commandVersion: COMMAND_VERSION,
              extensionId: pkg.extensionId,
              expectedStateVersion: pkg.stateVersion,
              desired,
            }).finally(() => setLibraryBusyId(undefined));
          }}
          onTrust={(item, trusted) => {
            const pkg = libraryPackage(item.packageRef?.extensionId);
            if (pkg === undefined) return;
            setLibraryBusyId(String(pkg.extensionId));
            void runLifecycle({
              kind: "set-source-trust",
              commandVersion: COMMAND_VERSION,
              extensionId: pkg.extensionId,
              expectedStateVersion: pkg.stateVersion,
              trusted,
            }).finally(() => setLibraryBusyId(undefined));
          }}
          scanFailed={scanFailed}
        />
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
                    variant="secondary"
                  >
                    New skill…
                  </OctantButton>
                ) : undefined
              }
              className="extensions-settings__section"
              description="A skill is a set of instructions that teaches agents a job. Choose which ones agents may use."
              title="Discovered skills"
            >
              <div className="extensions-settings__body">
                {standaloneSkills.length === 0 ? (
                  <SettingsEmptyRow>No skills were discovered yet.</SettingsEmptyRow>
                ) : (
                  <>
                    <ListFilter
                      clearLabel="Clear skill filter"
                      label="Filter discovered skills"
                      onChange={(value) => {
                        setInstalledSkillQuery(value);
                        setShowAllInstalledSkills(false);
                      }}
                      placeholder="Filter skills…"
                      value={installedSkillQuery}
                    />
                    <div
                      aria-label="Skill summary"
                      className="extensions-settings__summary"
                      role="status"
                    >
                      {/* With every skill available and on the page the list says it itself. */}
                      {standaloneSkillSummary.available ===
                      visibleStandaloneSkills.length ? null : (
                        <span>{standaloneSkillSummary.available} available</span>
                      )}
                      {standaloneSkillSummary.needsReview === 0 ? null : (
                        <span>{standaloneSkillSummary.needsReview} need review</span>
                      )}
                      {standaloneSkillSummary.other === 0 ? null : (
                        <span>{standaloneSkillSummary.other} need attention</span>
                      )}
                      {visibleStandaloneSkills.length === standaloneSkills.length ? null : (
                        <span className="extensions-settings__summary-count">
                          Showing {visibleStandaloneSkills.length} of {standaloneSkills.length}
                        </span>
                      )}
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
            {failure}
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
        <Box aria-hidden="true" size={16} />
      </span>
      <span className="extcard-head">
        <span className="extcard-name">{skill.displayName}</span>
        <span className="extcard-src">
          {needsReview ? `${sourceLine} · Needs review` : sourceLine}
        </span>
      </span>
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
        <OctantSwitch
          checked={skill.desiredEnabled}
          disabled={enableDisabled}
          {...(enableDisabled && !props.busy
            ? { disabledReason: "This skill cannot load, so it cannot be turned on." }
            : {})}
          label={`Enable ${skill.displayName}`}
          onCheckedChange={(checked) => void props.onDesired(checked)}
        />
      </span>
      {skill.description === undefined ? null : <p className="extcard-desc">{skill.description}</p>}
      {detailsOpen ? (
        <div className="extensions-settings__technical-details">
          <p className="extensions-settings__standing">
            {skillStanding(skill)}
            {/* The row's own line already names a source that has no folder. */}
            {skill.source.kind === "agents-skills-directory"
              ? ` ${standaloneSkillSourceLabel(skill)}`
              : null}
          </p>
          {skill.skill.diagnostic === undefined ? null : (
            <p className="extensions-settings__failure" role="status">
              {skill.skill.diagnostic.message}
            </p>
          )}
          <SettingsDisclosure title="Details" variant="inline">
            <SettingsFactList
              facts={[
                // The person never reviews or trusts what Octant itself brings.
                ...(skill.source.kind === "bundled"
                  ? [{ label: "Source", value: "Comes with Octant" }]
                  : [
                      { label: "Reviewed by you", value: skill.reviewed ? "Yes" : "No" },
                      {
                        label: "Trusted by you",
                        value: skill.provenance.reviewed ? "Yes" : "No",
                      },
                    ]),
                { label: "Size", value: formatBytes(skill.contentBytes) },
                {
                  label: "Identifier",
                  value: (
                    <code className="extensions-settings__skill-id">
                      {String(skill.skill.qualifiedId)}
                    </code>
                  ),
                },
              ]}
            />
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
          </SettingsDisclosure>
        </div>
      ) : null}
    </li>
  );
}
