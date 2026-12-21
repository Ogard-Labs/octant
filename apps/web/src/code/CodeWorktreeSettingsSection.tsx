import type {
  CodeSettings,
  CodeWorktreeCleanupSettings,
  CodeWorktreeCleanupSweepRan,
  CodeWorktreeIgnoredFilesPolicy,
  CodeWorktreeLocationChecked,
  CodeWorktreeProjectCleanupOverride,
  CodeWorktreeProjectOverride,
  CodeWorktreeSettings,
} from "@octant/contracts/code";
import type { ProjectId, SettingsSettingId } from "@octant/contracts";
import {
  hasAutomaticWorktreeCleanup,
  resolveWorktreeSettingsForProject,
  type ResolvedWorktreeSettings,
} from "@octant/domain/code-worktree-cleanup-policy";
import { BACKGROUND_FETCH_DEFAULT_SECONDS } from "@octant/domain/code-checkout-fetch-policy";
import { DEFAULT_BRANCH_PREFIX, isValidBranchPrefix } from "@octant/domain/code-worktree-naming";
import { useEffect, useRef, useState } from "react";
import { SettingRow, SettingsFold, SettingsSection } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { shortDefaultFolderPath } from "../settings/defaultFolderDisplay";
import type { CodeSettingsUpdate } from "./CodeSettingsView";

const EVERY_PROJECT = "__every__";
const DEFAULT_INACTIVITY_DAYS = 30;
const DEFAULT_SETTLED_DAYS = 2;

const NAMING_OPTIONS = [
  { id: "short-id", label: "Prefix and short id" },
  { id: "prompt", label: "Prefix and words from the prompt" },
  { id: "semantic-model", label: "Semantic prefix (model)" },
] as const;

const IGNORED_FILES_OPTIONS: ReadonlyArray<{
  readonly id: CodeWorktreeIgnoredFilesPolicy;
  readonly label: string;
}> = [
  { id: "keep", label: "Keep them" },
  { id: "remove", label: "Remove them" },
];

const ADVANCED_CLEANUP_SETTINGS = new Set<string>([
  "code-worktree-cleanup-settled",
  "code-worktree-cleanup-settled-days",
  "code-worktree-cleanup-unchanged",
  "code-worktree-cleanup-ignored-files",
]);

function isValidWorktreeLocation(value: string): boolean {
  if (value.length === 0 || value.length > 1_024) return false;
  if (value.includes("\0") || value.includes("\n") || value.includes("\r")) return false;
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(value)) return false;
  if (value === "/" || /^[A-Za-z]:[\\/]?$/.test(value)) return false;
  return (
    value.startsWith("/") ||
    value.startsWith("~/") ||
    value === "~" ||
    /^[A-Za-z]:[\\/]/.test(value)
  );
}

function branchNamingOf(policy: ResolvedWorktreeSettings | undefined) {
  return policy?.branchNaming ?? "short-id";
}

function ignoredFilesOf(cleanup: CodeWorktreeCleanupSettings | undefined) {
  return cleanup?.ignoredFiles ?? "keep";
}

function mergeGlobalCleanup(
  current: CodeWorktreeCleanupSettings | undefined,
  change: Partial<CodeWorktreeProjectCleanupOverride>,
  omitKeys: ReadonlyArray<keyof CodeWorktreeCleanupSettings>,
): CodeWorktreeCleanupSettings {
  const omitted = new Set(omitKeys);
  const onArchive = omitted.has("onArchive") ? undefined : (change.onArchive ?? current?.onArchive);
  const whenMerged = omitted.has("whenMerged")
    ? undefined
    : (change.whenMerged ?? current?.whenMerged);
  const inactivityDays =
    omitted.has("inactivityDays") || change.inactivityDays === null
      ? undefined
      : (change.inactivityDays ?? current?.inactivityDays);
  const settledDays =
    omitted.has("settledDays") || change.settledDays === null
      ? undefined
      : (change.settledDays ?? current?.settledDays);
  const whenUnchanged = omitted.has("whenUnchanged")
    ? undefined
    : (change.whenUnchanged ?? current?.whenUnchanged);
  const ignoredFiles = omitted.has("ignoredFiles")
    ? undefined
    : (change.ignoredFiles ?? current?.ignoredFiles);
  return {
    ...(onArchive === undefined ? {} : { onArchive }),
    ...(whenMerged === undefined ? {} : { whenMerged }),
    ...(inactivityDays === undefined ? {} : { inactivityDays }),
    ...(settledDays === undefined ? {} : { settledDays }),
    ...(whenUnchanged === undefined ? {} : { whenUnchanged }),
    ...(ignoredFiles === undefined ? {} : { ignoredFiles }),
  };
}

function mergeProjectCleanup(
  resolved: CodeWorktreeCleanupSettings | undefined,
  rawOverride: CodeWorktreeProjectCleanupOverride | undefined,
  change: Partial<CodeWorktreeProjectCleanupOverride>,
  omitKeys: ReadonlyArray<keyof CodeWorktreeCleanupSettings>,
): CodeWorktreeProjectCleanupOverride {
  const omitted = new Set(omitKeys);
  const pickBool = (key: "onArchive" | "whenMerged" | "whenUnchanged") =>
    omitted.has(key) ? undefined : (change[key] ?? rawOverride?.[key] ?? resolved?.[key]);
  const pickNullableDays = (key: "inactivityDays" | "settledDays"): number | null | undefined => {
    if (omitted.has(key)) return undefined;
    if (key in change) return change[key];
    // Preserve explicit `null` (disabled) overrides when another cleanup toggle changes.
    if (rawOverride !== undefined && key in rawOverride) return rawOverride[key];
    return resolved?.[key];
  };
  const onArchive = pickBool("onArchive");
  const whenMerged = pickBool("whenMerged");
  const inactivityDays = pickNullableDays("inactivityDays");
  const settledDays = pickNullableDays("settledDays");
  const whenUnchanged = pickBool("whenUnchanged");
  const ignoredFiles = omitted.has("ignoredFiles")
    ? undefined
    : (change.ignoredFiles ?? rawOverride?.ignoredFiles ?? resolved?.ignoredFiles);
  return {
    ...(onArchive === undefined ? {} : { onArchive }),
    ...(whenMerged === undefined ? {} : { whenMerged }),
    ...(inactivityDays === undefined ? {} : { inactivityDays }),
    ...(settledDays === undefined ? {} : { settledDays }),
    ...(whenUnchanged === undefined ? {} : { whenUnchanged }),
    ...(ignoredFiles === undefined ? {} : { ignoredFiles }),
  };
}

function locationStatusCopy(checked: CodeWorktreeLocationChecked): Readonly<{
  readonly text: string;
  readonly tone: "neutral" | "warning" | "error";
}> {
  if (checked.status === "ready") {
    return {
      text:
        checked.resolvedPath === undefined
          ? "Folder exists and is ready for new worktrees."
          : `Ready — new worktrees will be created inside ${checked.resolvedPath}.`,
      tone: "neutral",
    };
  }
  if (checked.status === "will-create") {
    return {
      text:
        checked.resolvedPath === undefined
          ? "Folder will be created automatically on first worktree."
          : `Will be created on first worktree inside ${checked.resolvedPath}.`,
      tone: "neutral",
    };
  }
  if (checked.status === "unmounted") {
    return {
      text:
        checked.resolvedPath === undefined
          ? "That drive or parent folder is not mounted or available right now."
          : `Unavailable right now — mount or create the parent of ${checked.resolvedPath} before creating worktrees.`,
      tone: "warning",
    };
  }
  return {
    text: "That folder cannot be used as a worktree location.",
    tone: "error",
  };
}

function sweepSummaryCopy(ran: CodeWorktreeCleanupSweepRan): string {
  const abandoned = ran.abandonedCount ?? 0;
  if (ran.reclaimedCount === 0) {
    if (abandoned > 0) {
      const restored =
        abandoned === 1
          ? "Returned 1 interrupted cleanup to a working checkout."
          : `Returned ${abandoned} interrupted cleanups to working checkouts.`;
      return ran.skippedCount === 0 ? restored : `${restored} Skipped ${ran.skippedCount}.`;
    }
    return ran.skippedCount === 0
      ? "No worktrees matched your cleanup rules."
      : `No worktrees were cleaned up (${ran.skippedCount} skipped because they were active or had local changes).`;
  }
  const cleaned =
    ran.reclaimedCount === 1
      ? "Cleaned up 1 worktree."
      : `Cleaned up ${ran.reclaimedCount} worktrees.`;
  return ran.skippedCount === 0 ? cleaned : `${cleaned} Skipped ${ran.skippedCount}.`;
}

export interface CodeWorktreeSettingsSectionProps {
  readonly offerEnvFileCloning?: boolean;
  readonly codeProjects?: ReadonlyArray<{ readonly id: string; readonly name: string }> | undefined;
  readonly focusedSetting?: SettingsSettingId | undefined;
  readonly settings: CodeSettings;
  readonly onUpdate: (input: CodeSettingsUpdate) => Promise<boolean>;
  /** Local desktop only: opens a native directory picker and returns the chosen path. */
  readonly pickLocation?: (() => Promise<string | undefined>) | undefined;
  /** Local host only: checks whether a custom location exists, will be created, or is unmounted. */
  readonly checkLocation?:
    | ((location: string, signal: AbortSignal) => Promise<CodeWorktreeLocationChecked | undefined>)
    | undefined;
  /** Local host only: runs a worktree cleanup pass immediately. */
  readonly runCleanupNow?:
    | ((signal: AbortSignal) => Promise<CodeWorktreeCleanupSweepRan | undefined>)
    | undefined;
}

/**
 * Settings › Worktrees › Creation, Branches, and Cleanup (with optional
 * per-Project overrides). Every control saves as it changes. An older host
 * that omits `cleanup` shows only the Creation and Branches controls so a
 * window never offers cleanup switches that the host would reject.
 */
export function CodeWorktreeSettingsSection(props: CodeWorktreeSettingsSectionProps) {
  return <WorktreeSettingsControls {...props} worktrees={props.settings.worktrees ?? {}} />;
}

function WorktreeSettingsControls(
  props: CodeWorktreeSettingsSectionProps & {
    readonly worktrees: CodeWorktreeSettings;
  },
) {
  const { worktrees, checkLocation, pickLocation, runCleanupNow } = props;
  const projects = props.codeProjects ?? [];
  const [selectedScope, setSelectedScope] = useState<string>(EVERY_PROJECT);
  const activeProject =
    selectedScope === EVERY_PROJECT
      ? undefined
      : projects.find((project) => project.id === selectedScope);
  const scopeOrphaned = selectedScope !== EVERY_PROJECT && activeProject === undefined;
  useEffect(() => {
    if (scopeOrphaned) setSelectedScope(EVERY_PROJECT);
  }, [scopeOrphaned]);
  const projectKey = activeProject?.id as ProjectId | undefined;
  const cloneEnvFilesProjectIds = props.settings.cloneEnvFilesProjectIds ?? [];
  const projectOverride = projectKey === undefined ? undefined : worktrees.byProject?.[projectKey];
  const hasOwnOverride = projectOverride !== undefined;
  const policy: ResolvedWorktreeSettings =
    projectKey === undefined
      ? resolveWorktreeSettingsForProject(worktrees)
      : hasOwnOverride
        ? resolveWorktreeSettingsForProject(worktrees, projectKey)
        : resolveWorktreeSettingsForProject(worktrees);
  const readOnlyInherited = scopeOrphaned || (activeProject !== undefined && !hasOwnOverride);

  const [location, setLocation] = useState(policy.location ?? "");
  const [prefix, setPrefix] = useState(policy.branchPrefix ?? DEFAULT_BRANCH_PREFIX);
  const fetchSeconds = worktrees.backgroundFetchSeconds ?? BACKGROUND_FETCH_DEFAULT_SECONDS;
  const [fetchSecondsText, setFetchSecondsText] = useState(String(fetchSeconds));
  useEffect(() => setFetchSecondsText(String(fetchSeconds)), [fetchSeconds]);
  const [days, setDays] = useState(
    String(policy.cleanup?.inactivityDays ?? DEFAULT_INACTIVITY_DAYS),
  );
  const [settledDays, setSettledDays] = useState(
    String(policy.cleanup?.settledDays ?? DEFAULT_SETTLED_DAYS),
  );
  const [message, setMessage] = useState<string>();
  const [pickingLocation, setPickingLocation] = useState(false);
  // The location reads as a value with Change…, as the default folder does;
  // the path field opens under the sentence only while it is being changed.
  const [editingLocation, setEditingLocation] = useState(false);
  const [locationStatus, setLocationStatus] = useState<CodeWorktreeLocationChecked>();
  const [runningCleanup, setRunningCleanup] = useState(false);
  const [cleanupNotice, setCleanupNotice] = useState<string>();
  const mounted = useRef(true);
  const cleanupAbort = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cleanupAbort.current?.abort();
    };
  }, []);

  useEffect(() => {
    setLocation(policy.location ?? "");
    setPrefix(policy.branchPrefix ?? DEFAULT_BRANCH_PREFIX);
    setDays(String(policy.cleanup?.inactivityDays ?? DEFAULT_INACTIVITY_DAYS));
    setSettledDays(String(policy.cleanup?.settledDays ?? DEFAULT_SETTLED_DAYS));
    setMessage(undefined);
  }, [
    selectedScope,
    hasOwnOverride,
    policy.location,
    policy.branchPrefix,
    policy.cleanup?.inactivityDays,
    policy.cleanup?.settledDays,
  ]);

  const checkLocationRef = useRef(checkLocation);
  checkLocationRef.current = checkLocation;
  const hasCheckLocation = checkLocation !== undefined;

  useEffect(() => {
    const trimmed = location.trim();
    if (!hasCheckLocation || trimmed === "" || !isValidWorktreeLocation(trimmed)) {
      setLocationStatus(undefined);
      return;
    }
    const controller = new AbortController();
    const delayMs = trimmed === (policy.location ?? "") ? 0 : 250;
    const timer = setTimeout(() => {
      const check = checkLocationRef.current;
      if (check === undefined) return;
      void check(trimmed, controller.signal)
        .then((checked) => {
          if (!controller.signal.aborted) setLocationStatus(checked);
        })
        .catch(() => {
          if (!controller.signal.aborted) setLocationStatus(undefined);
        });
    }, delayMs);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [hasCheckLocation, location, policy.location]);

  const cleanup = policy.cleanup;
  const inactivityOn = cleanup?.inactivityDays !== undefined;
  const settledOn = cleanup?.settledDays !== undefined;
  const hostHasCleanup = worktrees.cleanup !== undefined;
  const anyAutomaticCleanup =
    hasAutomaticWorktreeCleanup(worktrees.cleanup) ||
    Object.values(worktrees.byProject ?? {}).some((override) =>
      hasAutomaticWorktreeCleanup(override.cleanup),
    );
  const advancedFocused =
    props.focusedSetting !== undefined &&
    ADVANCED_CLEANUP_SETTINGS.has(String(props.focusedSetting));

  async function saveChange(
    change:
      | { readonly worktrees: CodeWorktreeSettings }
      | { readonly cloneEnvFilesProjectIds: ReadonlyArray<ProjectId> },
  ): Promise<boolean> {
    let saved = false;
    try {
      saved = await props.onUpdate({
        defaultExecutionPolicy: props.settings.defaultExecutionPolicy,
        defaultPermissionPersistence: props.settings.defaultPermissionPersistence,
        // The host drops the editor when an update leaves it out.
        ...(props.settings.externalEditor === undefined
          ? {}
          : { externalEditor: props.settings.externalEditor }),
        ...change,
      });
    } catch {
      saved = false;
    }
    setMessage(saved ? undefined : "Worktree settings could not be saved.");
    if (!saved) {
      setLocation(policy.location ?? "");
      setPrefix(policy.branchPrefix ?? DEFAULT_BRANCH_PREFIX);
      setDays(String(policy.cleanup?.inactivityDays ?? DEFAULT_INACTIVITY_DAYS));
      setSettledDays(String(policy.cleanup?.settledDays ?? DEFAULT_SETTLED_DAYS));
    }
    return saved;
  }

  function save(next: CodeWorktreeSettings): Promise<boolean> {
    return saveChange({ worktrees: next });
  }

  function updateGlobalOrProject(
    globalUpdater: (
      current: Omit<CodeWorktreeSettings, "byProject">,
    ) => Omit<CodeWorktreeSettings, "byProject">,
    projectUpdater: (current: CodeWorktreeProjectOverride) => CodeWorktreeProjectOverride,
  ): CodeWorktreeSettings {
    if (projectKey === undefined) {
      const { byProject, ...globalPolicy } = worktrees;
      const updated = globalUpdater(globalPolicy);
      return byProject === undefined ? updated : { ...updated, byProject };
    }
    const existing = worktrees.byProject?.[projectKey] ?? {};
    return {
      ...worktrees,
      byProject: {
        ...worktrees.byProject,
        [projectKey]: projectUpdater(existing),
      },
    };
  }

  function withCleanup(
    change: Partial<CodeWorktreeProjectCleanupOverride>,
    omitKeys: ReadonlyArray<keyof CodeWorktreeCleanupSettings> = [],
  ): CodeWorktreeSettings {
    return updateGlobalOrProject(
      (current) => ({
        ...current,
        cleanup: mergeGlobalCleanup(current.cleanup, change, omitKeys),
      }),
      (current) => ({
        ...current,
        cleanup: mergeProjectCleanup(cleanup, current.cleanup, change, omitKeys),
      }),
    );
  }

  function enableProjectOverride() {
    if (projectKey === undefined) return;
    const { byProject: _ignored, ...globalSnapshot } = worktrees;
    const seed: CodeWorktreeProjectOverride = {
      ...globalSnapshot,
      ...(hostHasCleanup ? { cleanup: { ...globalSnapshot.cleanup } } : {}),
    };
    // Ensure a non-empty override so `byProject[projectKey]` persists until customized or cleared.
    const persisted: CodeWorktreeProjectOverride =
      Object.keys(seed).length === 0 ||
      (Object.keys(seed).length === 1 &&
        seed.cleanup !== undefined &&
        Object.keys(seed.cleanup).length === 0)
        ? { ...seed, startFromOrigin: policy.startFromOrigin !== false }
        : seed;
    void save({
      ...worktrees,
      byProject: {
        ...worktrees.byProject,
        [projectKey]: persisted,
      },
    });
  }

  function clearProjectOverride() {
    if (projectKey === undefined || worktrees.byProject === undefined) return;
    const remaining = { ...worktrees.byProject };
    delete remaining[projectKey];
    const { byProject: _removed, ...rest } = worktrees;
    void save(Object.keys(remaining).length === 0 ? rest : { ...rest, byProject: remaining });
  }

  function commitLocation(rawValue = location) {
    if (readOnlyInherited) return;
    const trimmed = rawValue.trim();
    if (trimmed === (policy.location ?? "")) return;
    if (trimmed === "") {
      void save(
        updateGlobalOrProject(
          (current) => {
            const { location: _cleared, ...rest } = current;
            return rest;
          },
          (current) => {
            const { location: _cleared, ...rest } = current;
            // When a global custom location is set, store `null` so this Project
            // explicitly resets to the default sibling folder instead of inheriting it back.
            return worktrees.location !== undefined ? { ...rest, location: null } : rest;
          },
        ),
      );
      return;
    }
    if (!isValidWorktreeLocation(trimmed)) {
      setMessage(
        "Use an absolute folder path or ~/path (not a filesystem root or parent-folder traversal).",
      );
      return;
    }
    void save(
      updateGlobalOrProject(
        (current) => ({ ...current, location: trimmed }),
        (current) => ({ ...current, location: trimmed }),
      ),
    );
  }

  async function browseLocation() {
    if (readOnlyInherited || pickLocation === undefined || pickingLocation) return;
    setPickingLocation(true);
    setMessage(undefined);
    try {
      const selected = await pickLocation();
      if (selected !== undefined) {
        setLocation(selected);
        commitLocation(selected);
        setEditingLocation(false);
      }
    } catch {
      setMessage("The folder picker is unavailable. You can still type the path.");
    } finally {
      setPickingLocation(false);
    }
  }

  async function triggerCleanupNow() {
    if (runCleanupNow === undefined || runningCleanup) return;
    setRunningCleanup(true);
    setCleanupNotice(undefined);
    const controller = new AbortController();
    cleanupAbort.current = controller;
    const timeout = setTimeout(() => controller.abort(), 60_000);
    try {
      const ran = await runCleanupNow(controller.signal);
      if (!mounted.current || controller.signal.aborted) return;
      setCleanupNotice(
        ran === undefined
          ? "Worktree cleanup could not be run on this computer."
          : sweepSummaryCopy(ran),
      );
    } catch {
      if (!mounted.current || controller.signal.aborted) return;
      setCleanupNotice("Worktree cleanup could not be run right now.");
    } finally {
      clearTimeout(timeout);
      if (cleanupAbort.current === controller) cleanupAbort.current = undefined;
      if (mounted.current) setRunningCleanup(false);
    }
  }

  // The interval is one host-wide choice, so it is saved on the global
  // policy whichever scope the section shows.
  function commitFetchSeconds() {
    const parsed = Number(fetchSecondsText.trim());
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 86_400) {
      setMessage("Enter a whole number of seconds from 0 to 86,400.");
      return;
    }
    if (parsed === fetchSeconds) return;
    const { backgroundFetchSeconds: _previous, ...rest } = worktrees;
    void save(
      parsed === BACKGROUND_FETCH_DEFAULT_SECONDS
        ? rest
        : { ...rest, backgroundFetchSeconds: parsed },
    );
  }

  function commitPrefix() {
    if (readOnlyInherited) return;
    const trimmed = prefix.trim();
    if (trimmed === (policy.branchPrefix ?? DEFAULT_BRANCH_PREFIX)) return;
    if (!isValidBranchPrefix(trimmed)) {
      setMessage("Git or Windows cannot use that prefix in a branch name.");
      return;
    }
    void save(
      updateGlobalOrProject(
        (current) => {
          const { branchPrefix: _previous, ...rest } = current;
          return trimmed === DEFAULT_BRANCH_PREFIX ? rest : { ...rest, branchPrefix: trimmed };
        },
        (current) => ({ ...current, branchPrefix: trimmed }),
      ),
    );
  }

  function parseInactivityDays(raw: string): number | undefined {
    const trimmed = raw.trim();
    if (trimmed === "") return undefined;
    const parsed = Number(trimmed);
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= 365 ? parsed : undefined;
  }

  function parseSettledDays(raw: string): number | undefined {
    const trimmed = raw.trim();
    if (trimmed === "") return undefined;
    const parsed = Number(trimmed);
    return Number.isInteger(parsed) && parsed >= 0 && parsed <= 365 ? parsed : undefined;
  }

  function commitDays() {
    if (readOnlyInherited) return;
    const parsed = parseInactivityDays(days);
    if (parsed === undefined) {
      setMessage("Inactivity is a whole number of days from 1 to 365.");
      return;
    }
    if (parsed === cleanup?.inactivityDays) return;
    void save(withCleanup({ inactivityDays: parsed }));
  }

  function commitSettledDays() {
    if (readOnlyInherited) return;
    const parsed = parseSettledDays(settledDays);
    if (parsed === undefined) {
      setMessage("Days after settling is a whole number from 0 to 365.");
      return;
    }
    if (parsed === cleanup?.settledDays) return;
    void save(withCleanup({ settledDays: parsed }));
  }

  const overriddenProjects = projects.filter(
    (project) => worktrees.byProject?.[project.id as ProjectId] !== undefined,
  );
  const scopeOptions = [
    { id: EVERY_PROJECT, label: "Every Project" },
    ...projects.map((project) => ({
      id: project.id,
      label:
        worktrees.byProject?.[project.id as ProjectId] !== undefined
          ? `${project.name} (custom)`
          : project.name,
    })),
  ];
  const checkedCopy = locationStatus === undefined ? undefined : locationStatusCopy(locationStatus);

  return (
    <>
      {projects.length > 0 ? (
        <SettingsSection
          description="Apply worktree settings to every Code Project, or give one Project its own rules."
          title="Scope"
        >
          <div className="setgroup">
            <SettingRow
              description={
                activeProject === undefined
                  ? "Default rules for every Code Project without its own override."
                  : hasOwnOverride
                    ? `${activeProject.name} uses its own worktree settings.`
                    : `${activeProject.name} follows every-Project worktree settings.`
              }
              label="Applies to"
              scope="app"
              settingId="code-worktree-scope"
            >
              <OctantSelectField
                aria-label="Applies to"
                className="settings-view__select window-no-drag"
                onValueChange={setSelectedScope}
                options={scopeOptions}
                value={selectedScope}
              />
            </SettingRow>
            {activeProject === undefined ? (
              overriddenProjects.length === 0 ? null : (
                <div className="safe-networks__status">
                  <p>
                    {overriddenProjects.length === 1
                      ? "1 Project uses its own worktree settings."
                      : `${overriddenProjects.length} Projects use their own worktree settings.`}
                  </p>
                </div>
              )
            ) : (
              <div className="safe-networks__status">
                <p>
                  {hasOwnOverride
                    ? `${activeProject.name} uses its own worktree settings.`
                    : `${activeProject.name} follows every-Project worktree settings.`}
                </p>
                {hasOwnOverride ? (
                  <OctantButton
                    onClick={clearProjectOverride}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Follow every-Project settings
                  </OctantButton>
                ) : (
                  <OctantButton
                    onClick={enableProjectOverride}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Use its own settings
                  </OctantButton>
                )}
              </div>
            )}
          </div>
        </SettingsSection>
      ) : null}

      <SettingsSection title="Creation">
        <div className="setgroup">
          {/* No default note: at rest the value itself reads "Beside each
              repository", and the note's held width squeezed the sentence. */}
          <SettingRow
            description="Folder on this computer where new worktrees are created, such as /Volumes/Data/Worktrees or ~/worktrees."
            focused={props.focusedSetting === "code-worktree-location"}
            label="Worktree location"
            more="Existing worktrees stay where they are. Missing folders are created on first worktree when their parent drive is mounted; leave empty to create worktrees beside each repository in .octant-worktrees."
            scope="host"
            settingId="code-worktree-location"
          >
            <div className="worktree-location__field">
              {editingLocation ? (
                <div
                  className="worktree-location__control"
                  onBlur={(event) => {
                    // Back to the value once focus leaves the field and Browse…,
                    // unless the path was refused and still needs fixing.
                    const next = event.relatedTarget;
                    if (next instanceof Node && event.currentTarget.contains(next)) return;
                    const trimmed = location.trim();
                    if (trimmed === "" || isValidWorktreeLocation(trimmed)) {
                      setEditingLocation(false);
                    }
                  }}
                >
                  <OctantInput
                    aria-label="Worktree location"
                    autoFocus
                    className="settings-view__text-input"
                    disabled={readOnlyInherited || pickingLocation}
                    id="code-worktree-location"
                    onBlur={() => commitLocation()}
                    onChange={(event) => setLocation(event.currentTarget.value)}
                    placeholder="Default (beside each repository)"
                    type="text"
                    value={location}
                  />
                  {pickLocation === undefined ? null : (
                    <OctantButton
                      disabled={readOnlyInherited || pickingLocation}
                      onClick={() => void browseLocation()}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Browse…
                    </OctantButton>
                  )}
                </div>
              ) : (
                <div className="worktree-location__value">
                  <span
                    className="worktree-location__path"
                    {...(location === "" ? {} : { title: location })}
                  >
                    {location === "" ? "Beside each repository" : shortDefaultFolderPath(location)}
                  </span>
                  <OctantButton
                    aria-label="Change worktree location"
                    disabled={readOnlyInherited}
                    onClick={() => setEditingLocation(true)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Change…
                  </OctantButton>
                </div>
              )}
              {checkedCopy === undefined ? null : (
                <p
                  aria-live="polite"
                  className={
                    checkedCopy.tone === "warning"
                      ? "worktree-location__status worktree-location__status--warning"
                      : checkedCopy.tone === "error"
                        ? "worktree-location__status worktree-location__status--error"
                        : "worktree-location__status"
                  }
                >
                  {checkedCopy.text}
                </p>
              )}
            </div>
          </SettingRow>
          <SettingRow
            description="New worktrees fetch and start from the base branch's tracked remote branch when one exists."
            focused={props.focusedSetting === "code-worktree-start-from-origin"}
            label="Start from remote"
            more="Uses the latest commit of the base branch's tracked upstream branch even when its remote name differs, otherwise the same-named branch on origin."
            scope="app"
            settingId="code-worktree-start-from-origin"
          >
            <OctantSwitch
              checked={policy.startFromOrigin !== false}
              disabled={readOnlyInherited}
              label="Start from remote"
              onCheckedChange={(checked) =>
                void save(
                  updateGlobalOrProject(
                    (current) => {
                      const { startFromOrigin: _previous, ...rest } = current;
                      return checked ? rest : { ...rest, startFromOrigin: false };
                    },
                    (current) => ({ ...current, startFromOrigin: checked }),
                  ),
                )
              }
            />
          </SettingRow>
          <SettingRow
            description="On a Mac, new worktrees start with copy-on-write clones of this Project's installed dependency folders. They use almost no extra disk."
            focused={props.focusedSetting === "code-worktree-clone-dependencies"}
            label="Clone dependencies into new worktrees"
            more="Only Git-ignored node_modules, Pods, .turbo and .next/cache on the same APFS volume as the Project folder. Your setup command still runs afterwards."
            scope="app"
            settingId="code-worktree-clone-dependencies"
          >
            <OctantSwitch
              checked={policy.cloneDependencies !== false}
              disabled={readOnlyInherited}
              label="Clone dependencies into new worktrees"
              onCheckedChange={(checked) =>
                void save(
                  updateGlobalOrProject(
                    (current) => {
                      const { cloneDependencies: _previous, ...rest } = current;
                      return checked ? rest : { ...rest, cloneDependencies: false };
                    },
                    (current) => ({ ...current, cloneDependencies: checked }),
                  ),
                )
              }
            />
          </SettingRow>
          {props.offerEnvFileCloning === true && projectKey !== undefined ? (
            <SettingRow
              description="Copies this Project's Git-ignored .env and .env.* files into each new worktree. The agent can read them there, as it can in the Project folder."
              focused={props.focusedSetting === "code-worktree-clone-env-files"}
              label="Also clone .env files"
              more="Keys, certificates and credential files are never copied."
              scope="project"
              settingId="code-worktree-clone-env-files"
            >
              <OctantSwitch
                checked={cloneEnvFilesProjectIds.includes(projectKey)}
                label="Also clone .env files"
                onCheckedChange={(checked) =>
                  void saveChange({
                    cloneEnvFilesProjectIds: checked
                      ? [...cloneEnvFilesProjectIds, projectKey]
                      : cloneEnvFilesProjectIds.filter((id) => String(id) !== String(projectKey)),
                  })
                }
              />
            </SettingRow>
          ) : null}
          <SettingRow
            atDefault={fetchSeconds === BACKGROUND_FETCH_DEFAULT_SECONDS}
            defaultValue={`${String(BACKGROUND_FETCH_DEFAULT_SECONDS)} s`}
            description="How often each open Project's remote is fetched, so Environment can show how far a branch is behind. 0 turns it off."
            focused={props.focusedSetting === "code-background-fetch"}
            label="Fetch in the background"
            more="Applies to every Project. A fetch updates remote-tracking branches only and never changes your branches or files. Outside Strict it uses your own Git setup and credentials, without prompts."
            scope="app"
            settingId="code-background-fetch"
          >
            {/* The shared number field, its unit in the slot every Settings
                number field keeps; it still saves when it loses focus. */}
            <span className="octant-number-field window-no-drag">
              <OctantInput
                aria-label="Seconds between background fetches"
                className="settings-view__text-input worktree-fetch-seconds"
                id="code-background-fetch"
                inputMode="numeric"
                onBlur={commitFetchSeconds}
                onChange={(event) => setFetchSecondsText(event.currentTarget.value)}
                type="text"
                value={fetchSecondsText}
              />
              <span aria-hidden="true" className="octant-number-field__suffix">
                s
              </span>
            </span>
          </SettingRow>
          <SettingRow
            description="After a background fetch, fast-forward the Project folder on its default branch if it is clean with nothing to push."
            focused={props.focusedSetting === "code-auto-pull-default-branch"}
            label="Pull the default branch"
            more="Fast-forward only: a branch that has diverged is left as it is. Worktrees and other branches are never pulled."
            scope="app"
            settingId="code-auto-pull-default-branch"
          >
            <OctantSwitch
              checked={policy.autoPullDefaultBranch === true}
              disabled={readOnlyInherited}
              label="Pull the default branch"
              onCheckedChange={(checked) =>
                void save(
                  updateGlobalOrProject(
                    (current) => {
                      const { autoPullDefaultBranch: _previous, ...rest } = current;
                      return checked ? { ...rest, autoPullDefaultBranch: true } : rest;
                    },
                    (current) => ({ ...current, autoPullDefaultBranch: checked }),
                  ),
                )
              }
            />
          </SettingRow>
        </div>
      </SettingsSection>

      <SettingsSection title="Branches">
        <div className="setgroup">
          <SettingRow
            atDefault={(policy.branchPrefix ?? DEFAULT_BRANCH_PREFIX) === DEFAULT_BRANCH_PREFIX}
            defaultValue={DEFAULT_BRANCH_PREFIX}
            description="New worktrees get a branch that starts with this."
            focused={props.focusedSetting === "code-worktree-branch-prefix"}
            label="Branch prefix"
            more="Also used as the fallback prefix when semantic model naming is unavailable."
            scope="app"
            settingId="code-worktree-branch-prefix"
          >
            <OctantInput
              aria-label="Branch prefix"
              className="settings-view__text-input"
              disabled={readOnlyInherited}
              id="code-worktree-branch-prefix"
              onBlur={commitPrefix}
              onChange={(event) => setPrefix(event.currentTarget.value)}
              type="text"
              value={prefix}
            />
          </SettingRow>
          <SettingRow
            description="Choose how new worktree branches are named from your prompt."
            more="Prompt words stay on this computer with secrets and file paths left out. Semantic prefix (model) prefers your configured lightweight title model when available, otherwise your selected model, to pick prefixes such as feat/, fix/, or refactor/."
            focused={props.focusedSetting === "code-worktree-branch-naming"}
            label="Branch name"
            scope="app"
            settingId="code-worktree-branch-naming"
          >
            <OctantSelectField
              aria-label="Branch name"
              className="settings-view__select window-no-drag"
              disabled={readOnlyInherited}
              onValueChange={(value) => {
                const option = NAMING_OPTIONS.find((candidate) => candidate.id === value);
                if (option === undefined || option.id === branchNamingOf(policy)) return;
                void save(
                  updateGlobalOrProject(
                    (current) => ({ ...current, branchNaming: option.id }),
                    (current) => ({ ...current, branchNaming: option.id }),
                  ),
                );
              }}
              options={NAMING_OPTIONS}
              value={branchNamingOf(policy)}
            />
          </SettingRow>
        </div>
      </SettingsSection>

      {hostHasCleanup ? (
        <SettingsSection title="Cleanup">
          <div className="setgroup">
            <SettingRow
              description="When you archive a thread, remove its worktree folder if everything is committed and pushed or merged."
              more="Recognizes pushed branches, merged branches, and merged pull requests (including squash and rebase merges when no newer local commits exist), and follows your ignored-files policy. The branch stays."
              label="Clean up when a thread is archived"
              scope="app"
              focused={props.focusedSetting === "code-worktree-cleanup-archive"}
              settingId="code-worktree-cleanup-archive"
            >
              <OctantSwitch
                checked={cleanup?.onArchive !== false}
                disabled={readOnlyInherited}
                label="Clean up when a thread is archived"
                onCheckedChange={(checked) => void save(withCleanup({ onArchive: checked }))}
              />
            </SettingRow>
            <SettingRow
              description="Also remove an open thread's worktree folder a day after its last activity, once pushed or its pull request is merged."
              more="Works for regular, squash, and rebase merges when no newer local commits exist. The branch stays, and Cleaned-up worktrees below brings the folder back."
              label="Clean up merged worktrees"
              scope="app"
              focused={props.focusedSetting === "code-worktree-cleanup-merged"}
              settingId="code-worktree-cleanup-merged"
            >
              <OctantSwitch
                checked={cleanup?.whenMerged === true}
                disabled={readOnlyInherited}
                label="Clean up merged worktrees"
                onCheckedChange={(checked) => void save(withCleanup({ whenMerged: checked }))}
              />
            </SettingRow>
            <SettingRow
              description="Remove the worktree folder of a thread nobody has used for a while, open or archived."
              more="The branch, the thread and its checkpoints stay, and the thread takes no new turn until you restore the folder under Cleaned-up worktrees."
              label="Clean up after inactivity"
              scope="app"
              focused={props.focusedSetting === "code-worktree-cleanup-inactivity"}
              settingId="code-worktree-cleanup-inactivity"
            >
              <OctantSwitch
                checked={inactivityOn}
                disabled={readOnlyInherited}
                label="Clean up after inactivity"
                onCheckedChange={(checked) => {
                  if (checked) {
                    void save(
                      withCleanup({
                        inactivityDays: parseInactivityDays(days) ?? DEFAULT_INACTIVITY_DAYS,
                      }),
                    );
                    return;
                  }
                  if (projectKey !== undefined && worktrees.cleanup?.inactivityDays !== undefined) {
                    void save(withCleanup({ inactivityDays: null }));
                    return;
                  }
                  void save(withCleanup({}, ["inactivityDays"]));
                }}
              />
            </SettingRow>
            {inactivityOn ? (
              <SettingRow
                description="Days without a turn or a change before the folder is removed."
                label="Days of inactivity"
                scope="app"
                focused={props.focusedSetting === "code-worktree-cleanup-days"}
                settingId="code-worktree-cleanup-days"
              >
                <OctantInput
                  aria-label="Days of inactivity"
                  className="settings-view__text-input"
                  disabled={readOnlyInherited}
                  id="code-worktree-cleanup-days"
                  inputMode="numeric"
                  onBlur={commitDays}
                  onChange={(event) => setDays(event.currentTarget.value)}
                  type="text"
                  value={days}
                />
              </SettingRow>
            ) : null}
            <SettingsFold
              defaultOpen={
                advancedFocused ||
                settledOn ||
                cleanup?.whenUnchanged === true ||
                cleanup?.ignoredFiles === "remove"
              }
              title="Advanced cleanup"
            >
              <div className="setgroup">
                <SettingRow
                  description="Remove clean worktrees after their thread settles, keeping branches and thread history."
                  more="Set 0 days to remove them at the next cleanup pass. You can restore any cleaned-up worktree from its thread or below."
                  focused={props.focusedSetting === "code-worktree-cleanup-settled"}
                  label="Clean up settled worktrees"
                  scope="app"
                  settingId="code-worktree-cleanup-settled"
                >
                  <OctantSwitch
                    checked={settledOn}
                    disabled={readOnlyInherited}
                    label="Clean up settled worktrees"
                    onCheckedChange={(checked) => {
                      if (checked) {
                        const initial = parseSettledDays(settledDays) ?? DEFAULT_SETTLED_DAYS;
                        void save(withCleanup({ settledDays: initial }));
                        return;
                      }
                      if (
                        projectKey !== undefined &&
                        worktrees.cleanup?.settledDays !== undefined
                      ) {
                        void save(withCleanup({ settledDays: null }));
                        return;
                      }
                      void save(withCleanup({}, ["settledDays"]));
                    }}
                  />
                </SettingRow>
                {settledOn ? (
                  <SettingRow
                    description="Days after a thread settles before its folder is removed, or 0 for the next cleanup pass."
                    focused={props.focusedSetting === "code-worktree-cleanup-settled-days"}
                    label="Days after settling"
                    scope="app"
                    settingId="code-worktree-cleanup-settled-days"
                  >
                    <OctantInput
                      aria-label="Days after settling"
                      className="settings-view__text-input"
                      disabled={readOnlyInherited}
                      id="code-worktree-cleanup-settled-days"
                      inputMode="numeric"
                      onBlur={commitSettledDays}
                      onChange={(event) => setSettledDays(event.currentTarget.value)}
                      type="text"
                      value={settledDays}
                    />
                  </SettingRow>
                ) : null}
                <SettingRow
                  description="Remove clean worktrees that have no commits beyond the commit they started from."
                  more="Waits an hour after the last activity and skips threads with running turns, terminals, or queued messages."
                  focused={props.focusedSetting === "code-worktree-cleanup-unchanged"}
                  label="Clean up unchanged worktrees"
                  scope="app"
                  settingId="code-worktree-cleanup-unchanged"
                >
                  <OctantSwitch
                    checked={cleanup?.whenUnchanged === true}
                    disabled={readOnlyInherited}
                    label="Clean up unchanged worktrees"
                    onCheckedChange={(checked) =>
                      void save(withCleanup({ whenUnchanged: checked }))
                    }
                  />
                </SettingRow>
                <SettingRow
                  description="Whether ignored files keep a worktree or go with it."
                  more="Uncommitted edits and untracked files are always kept. Removing ignored files deletes .env and build caches such as node_modules during automatic and archive cleanup while still refusing any uncommitted edit or untracked file."
                  focused={props.focusedSetting === "code-worktree-cleanup-ignored-files"}
                  label="Ignored files on automatic cleanup"
                  scope="app"
                  settingId="code-worktree-cleanup-ignored-files"
                >
                  <OctantSelectField
                    aria-label="Ignored files on automatic cleanup"
                    className="settings-view__select window-no-drag"
                    disabled={readOnlyInherited}
                    onValueChange={(value) => {
                      const option = IGNORED_FILES_OPTIONS.find(
                        (candidate) => candidate.id === value,
                      );
                      if (option === undefined || option.id === ignoredFilesOf(cleanup)) return;
                      void save(withCleanup({ ignoredFiles: option.id }));
                    }}
                    options={IGNORED_FILES_OPTIONS}
                    value={ignoredFilesOf(cleanup)}
                  />
                </SettingRow>
              </div>
            </SettingsFold>
            {/* The check acts on the rules above, so it is the Cleanup group's
                last row: as a group of its own under no heading it read as a
                section that had lost its name. */}
            {runCleanupNow === undefined ? null : (
              <SettingRow
                description="Check all worktrees against your cleanup rules now instead of waiting for the next background pass."
                more="Uses each Project's effective cleanup rules and updates the worktree lists below. Turn on at least one automatic cleanup rule above before running."
                focused={props.focusedSetting === "code-worktree-cleanup-run-now"}
                label="Check every worktree now"
                scope="host"
                settingId="code-worktree-cleanup-run-now"
              >
                <OctantButton
                  disabled={runningCleanup || !anyAutomaticCleanup}
                  onClick={() => void triggerCleanupNow()}
                  type="button"
                  variant="secondary"
                >
                  {runningCleanup ? "Running…" : "Run cleanup now"}
                </OctantButton>
              </SettingRow>
            )}
          </div>
          {cleanupNotice === undefined ? null : (
            <p aria-live="polite" className="settings-section-line">
              {cleanupNotice}
            </p>
          )}

          <div className="settings-feedback-slot" aria-live="polite">
            {message === undefined ? null : (
              <OctantFieldError className="settings-section-line">{message}</OctantFieldError>
            )}
          </div>
        </SettingsSection>
      ) : (
        <div className="settings-feedback-slot" aria-live="polite">
          {message === undefined ? null : (
            <OctantFieldError className="settings-section-line">{message}</OctantFieldError>
          )}
        </div>
      )}
    </>
  );
}
