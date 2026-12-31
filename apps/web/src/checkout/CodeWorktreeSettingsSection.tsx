import type {
  CheckoutSettings,
  CodeWorktreeCleanupSettings,
  CodeWorktreeCleanupSweepRan,
  CodeWorktreeIgnoredFilesPolicy,
  CodeWorktreeLocationChecked,
  CodeWorktreeProjectCleanupOverride,
  CodeWorktreeProjectOverride,
  CodeWorktreeSettings,
} from "@octant/contracts/checkout-threads";
import type { ProjectId, SettingsSettingId } from "@octant/contracts";
import {
  hasAutomaticWorktreeCleanup,
  resolveWorktreeSettingsForProject,
  type ResolvedWorktreeSettings,
} from "@octant/domain/code-worktree-cleanup-policy";
import { BACKGROUND_FETCH_DEFAULT_SECONDS } from "@octant/domain/code-checkout-fetch-policy";
import { DEFAULT_BRANCH_PREFIX, isValidBranchPrefix } from "@octant/domain/code-worktree-naming";
import { useEffect, useRef, useState } from "react";
import {
  SettingRow,
  settingRowProblemId,
  SettingsFold,
  SettingsSection,
} from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantNumberFieldBox } from "../ui/base/OctantNumberStepper";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { shortDefaultFolderPath } from "../settings/defaultFolderDisplay";
import type { CheckoutSettingsUpdate } from "./CheckoutSettingsView";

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

const SCOPE_ROW = "code-worktree-scope";
const LOCATION_ROW = "code-worktree-location";
const FETCH_ROW = "code-background-fetch";
const PREFIX_ROW = "code-worktree-branch-prefix";
const INACTIVITY_ROW = "code-worktree-cleanup-inactivity";
const DAYS_ROW = "code-worktree-cleanup-days";
const SETTLED_ROW = "code-worktree-cleanup-settled";
const SETTLED_DAYS_ROW = "code-worktree-cleanup-settled-days";

const LOCATION_PROBLEM =
  "Use a full path or one that starts with ~/, not the top of a disk, and without “..”.";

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
  readonly checkoutProjects?:
    | ReadonlyArray<{ readonly id: string; readonly name: string }>
    | undefined;
  readonly focusedSetting?: SettingsSettingId | undefined;
  readonly settings: CheckoutSettings;
  readonly onUpdate: (input: CheckoutSettingsUpdate) => Promise<boolean>;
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
  const projects = props.checkoutProjects ?? [];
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
  // What is wrong, by the row it is wrong in, so it is said under that row.
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({});
  function setProblem(row: string, text: string | undefined) {
    setProblems((current) => {
      if (current[row] === text) return current;
      const { [row]: _cleared, ...rest } = current;
      return text === undefined ? rest : { ...rest, [row]: text };
    });
  }
  /** The props a field takes while its row has a problem. */
  function marked(row: string) {
    return problems[row] === undefined
      ? {}
      : { "aria-describedby": settingRowProblemId(row), "aria-invalid": true };
  }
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

  // Each field follows its own saved value, so saving one row never throws
  // away what a person is still fixing in another.
  useEffect(() => {
    setProblems({});
  }, [selectedScope, hasOwnOverride]);
  useEffect(() => {
    setLocation(policy.location ?? "");
    setProblem(LOCATION_ROW, undefined);
  }, [selectedScope, hasOwnOverride, policy.location]);
  useEffect(() => {
    setPrefix(policy.branchPrefix ?? DEFAULT_BRANCH_PREFIX);
    setProblem(PREFIX_ROW, undefined);
  }, [selectedScope, hasOwnOverride, policy.branchPrefix]);
  useEffect(() => {
    setDays(String(policy.cleanup?.inactivityDays ?? DEFAULT_INACTIVITY_DAYS));
    setProblem(DAYS_ROW, undefined);
  }, [selectedScope, hasOwnOverride, policy.cleanup?.inactivityDays]);
  useEffect(() => {
    setSettledDays(String(policy.cleanup?.settledDays ?? DEFAULT_SETTLED_DAYS));
    setProblem(SETTLED_DAYS_ROW, undefined);
  }, [selectedScope, hasOwnOverride, policy.cleanup?.settledDays]);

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
    row: string,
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
    setProblem(row, saved ? undefined : "This change did not save. Try again.");
    if (!saved) {
      setLocation(policy.location ?? "");
      setPrefix(policy.branchPrefix ?? DEFAULT_BRANCH_PREFIX);
      setDays(String(policy.cleanup?.inactivityDays ?? DEFAULT_INACTIVITY_DAYS));
      setSettledDays(String(policy.cleanup?.settledDays ?? DEFAULT_SETTLED_DAYS));
    }
    return saved;
  }

  function save(row: string, next: CodeWorktreeSettings): Promise<boolean> {
    return saveChange(row, { worktrees: next });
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
    void save(SCOPE_ROW, {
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
    void save(
      SCOPE_ROW,
      Object.keys(remaining).length === 0 ? rest : { ...rest, byProject: remaining },
    );
  }

  function commitLocation(rawValue = location) {
    if (readOnlyInherited) return;
    const trimmed = rawValue.trim();
    if (trimmed === (policy.location ?? "")) return;
    if (trimmed === "") {
      void save(
        LOCATION_ROW,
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
      setProblem(LOCATION_ROW, LOCATION_PROBLEM);
      return;
    }
    void save(
      LOCATION_ROW,
      updateGlobalOrProject(
        (current) => ({ ...current, location: trimmed }),
        (current) => ({ ...current, location: trimmed }),
      ),
    );
  }

  async function browseLocation() {
    if (readOnlyInherited || pickLocation === undefined || pickingLocation) return;
    setPickingLocation(true);
    setProblem(LOCATION_ROW, undefined);
    try {
      const selected = await pickLocation();
      if (selected !== undefined) {
        setLocation(selected);
        commitLocation(selected);
        setEditingLocation(false);
      }
    } catch {
      setProblem(LOCATION_ROW, "The folder picker could not open. Type the path instead.");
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
      setProblem(FETCH_ROW, "Enter a whole number of seconds from 0 to 86,400.");
      return;
    }
    setProblem(FETCH_ROW, undefined);
    if (parsed === fetchSeconds) return;
    const { backgroundFetchSeconds: _previous, ...rest } = worktrees;
    void save(
      FETCH_ROW,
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
      setProblem(PREFIX_ROW, "A branch name cannot hold that. Leave out spaces and ~ ^ : ? *.");
      return;
    }
    setProblem(PREFIX_ROW, undefined);
    void save(
      PREFIX_ROW,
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
      setProblem(DAYS_ROW, "Enter a whole number of days from 1 to 365.");
      return;
    }
    setProblem(DAYS_ROW, undefined);
    if (parsed === cleanup?.inactivityDays) return;
    void save(DAYS_ROW, withCleanup({ inactivityDays: parsed }));
  }

  function commitSettledDays() {
    if (readOnlyInherited) return;
    const parsed = parseSettledDays(settledDays);
    if (parsed === undefined) {
      setProblem(SETTLED_DAYS_ROW, "Enter a whole number of days from 0 to 365.");
      return;
    }
    setProblem(SETTLED_DAYS_ROW, undefined);
    if (parsed === cleanup?.settledDays) return;
    void save(SETTLED_DAYS_ROW, withCleanup({ settledDays: parsed }));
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
        <SettingsSection title="Scope">
          <div className="setgroup">
            {/* One row says whose rules the page shows and what is true of
                them. The step it offers sits beside the picker. */}
            <SettingRow
              description={
                activeProject === undefined
                  ? overriddenProjects.length === 0
                    ? "One Project can have its own rules instead."
                    : overriddenProjects.length === 1
                      ? "1 Project uses its own rules instead."
                      : `${overriddenProjects.length} Projects use their own rules instead.`
                  : hasOwnOverride
                    ? `${activeProject.name} uses its own rules.`
                    : `${activeProject.name} follows the rules for every Project.`
              }
              label="Applies to"
              scope="app"
              settingId="code-worktree-scope"
              problem={problems[SCOPE_ROW]}
            >
              {activeProject === undefined ? null : (
                <OctantButton
                  onClick={hasOwnOverride ? clearProjectOverride : enableProjectOverride}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {hasOwnOverride ? "Follow every Project" : "Use its own rules"}
                </OctantButton>
              )}
              <OctantSelectField
                aria-label="Applies to"
                className="settings-view__select window-no-drag"
                onValueChange={setSelectedScope}
                options={scopeOptions}
                value={selectedScope}
              />
            </SettingRow>
          </div>
        </SettingsSection>
      ) : null}

      <SettingsSection title="Creation">
        <div className="setgroup">
          {/* No default note: at rest the value itself reads "Beside each
              repository", and the note's held width squeezed the sentence. */}
          <SettingRow
            description="Where Octant puts new worktrees, while those you have stay where they are."
            focused={props.focusedSetting === "code-worktree-location"}
            label="Worktree location"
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
                    {...marked(LOCATION_ROW)}
                    aria-label="Worktree location"
                    autoFocus
                    className="settings-view__text-input"
                    disabled={readOnlyInherited || pickingLocation}
                    id="code-worktree-location"
                    onBlur={() => commitLocation()}
                    onChange={(event) => {
                      const next = event.currentTarget.value;
                      setLocation(next);
                      if (next.trim() === "" || isValidWorktreeLocation(next.trim())) {
                        setProblem(LOCATION_ROW, undefined);
                      }
                    }}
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
              {problems[LOCATION_ROW] === undefined ? null : (
                <OctantFieldError
                  className="worktree-location__status"
                  id={settingRowProblemId(LOCATION_ROW)}
                >
                  {problems[LOCATION_ROW]}
                </OctantFieldError>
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
            description="Starts new worktrees from the newest code on the remote, not the local copy."
            focused={props.focusedSetting === "code-worktree-start-from-origin"}
            label="Start from remote"
            scope="app"
            settingId="code-worktree-start-from-origin"
            problem={problems["code-worktree-start-from-origin"]}
          >
            <OctantSwitch
              checked={policy.startFromOrigin !== false}
              disabled={readOnlyInherited}
              label="Start from remote"
              onCheckedChange={(checked) =>
                void save(
                  "code-worktree-start-from-origin",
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
            description="On a Mac, packages and build caches come along at almost no disk space."
            focused={props.focusedSetting === "code-worktree-clone-dependencies"}
            label="Clone dependencies into new worktrees"
            more="Copies the Git-ignored node_modules, Pods, .turbo and .next/cache when the worktree is on the Project's own APFS volume. Your setup command still runs afterwards."
            scope="app"
            settingId="code-worktree-clone-dependencies"
            problem={problems["code-worktree-clone-dependencies"]}
          >
            <OctantSwitch
              checked={policy.cloneDependencies !== false}
              disabled={readOnlyInherited}
              label="Clone dependencies into new worktrees"
              onCheckedChange={(checked) =>
                void save(
                  "code-worktree-clone-dependencies",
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
              description="The agent there can read them; keys and credential files are never copied."
              focused={props.focusedSetting === "code-worktree-clone-env-files"}
              label="Also clone .env files"
              scope="project"
              settingId="code-worktree-clone-env-files"
              problem={problems["code-worktree-clone-env-files"]}
            >
              <OctantSwitch
                checked={cloneEnvFilesProjectIds.includes(projectKey)}
                label="Also clone .env files"
                onCheckedChange={(checked) =>
                  void saveChange("code-worktree-clone-env-files", {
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
            description="Shows how far a branch is behind and changes nothing; 0 turns it off."
            focused={props.focusedSetting === "code-background-fetch"}
            label="Fetch in the background"
            scope="app"
            settingId="code-background-fetch"
            problem={problems[FETCH_ROW]}
          >
            {/* The shared number field; it still saves when it loses focus. */}
            <span className="octant-number-field window-no-drag">
              <OctantNumberFieldBox invalid={problems[FETCH_ROW] !== undefined} suffix="s">
                <OctantInput
                  {...marked(FETCH_ROW)}
                  aria-label="Seconds between background fetches"
                  className="octant-number-field__input"
                  id="code-background-fetch"
                  inputMode="numeric"
                  onBlur={commitFetchSeconds}
                  onChange={(event) => {
                    const next = event.currentTarget.value;
                    setFetchSecondsText(next);
                    if (/^\d+$/.test(next.trim()) && Number(next) <= 86_400) {
                      setProblem(FETCH_ROW, undefined);
                    }
                  }}
                  type="text"
                  unstyled
                  value={fetchSecondsText}
                />
              </OctantNumberFieldBox>
            </span>
          </SettingRow>
          <SettingRow
            description="After each fetch, updates a Project's folder that has no changes of its own."
            focused={props.focusedSetting === "code-auto-pull-default-branch"}
            label="Pull the default branch"
            more="A folder on another branch, or one where a thread is working, is left alone."
            scope="app"
            settingId="code-auto-pull-default-branch"
            problem={problems["code-auto-pull-default-branch"]}
          >
            <OctantSwitch
              checked={policy.autoPullDefaultBranch === true}
              disabled={readOnlyInherited}
              label="Pull the default branch"
              onCheckedChange={(checked) =>
                void save(
                  "code-auto-pull-default-branch",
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
            focused={props.focusedSetting === "code-worktree-branch-prefix"}
            label="Branch prefix"
            scope="app"
            settingId="code-worktree-branch-prefix"
            problem={problems[PREFIX_ROW]}
          >
            <OctantInput
              {...marked(PREFIX_ROW)}
              aria-label="Branch prefix"
              className="settings-view__text-input"
              disabled={readOnlyInherited}
              id="code-worktree-branch-prefix"
              onBlur={commitPrefix}
              onChange={(event) => {
                const next = event.currentTarget.value;
                setPrefix(next);
                if (isValidBranchPrefix(next.trim())) setProblem(PREFIX_ROW, undefined);
              }}
              type="text"
              value={prefix}
            />
          </SettingRow>
          <SettingRow
            description="How Octant names the branch of a new worktree."
            more="Semantic prefix (model) sends words from your prompt to your title model, or to the model you selected without one, which names the branch with a prefix such as feat/ or fix/. Secrets and file paths are left out first. The other choices ask a model only when you press Suggest name."
            focused={props.focusedSetting === "code-worktree-branch-naming"}
            label="Branch name"
            scope="app"
            settingId="code-worktree-branch-naming"
            problem={problems["code-worktree-branch-naming"]}
          >
            <OctantSelectField
              aria-label="Branch name"
              className="settings-view__select window-no-drag"
              disabled={readOnlyInherited}
              onValueChange={(value) => {
                const option = NAMING_OPTIONS.find((candidate) => candidate.id === value);
                if (option === undefined || option.id === branchNamingOf(policy)) return;
                void save(
                  "code-worktree-branch-naming",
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
              description="Removes the worktree, not its branch, only when all its work is pushed or merged."
              label="Clean up when a thread is archived"
              scope="app"
              focused={props.focusedSetting === "code-worktree-cleanup-archive"}
              settingId="code-worktree-cleanup-archive"
              problem={problems["code-worktree-cleanup-archive"]}
            >
              <OctantSwitch
                checked={cleanup?.onArchive !== false}
                disabled={readOnlyInherited}
                label="Clean up when a thread is archived"
                onCheckedChange={(checked) =>
                  void save("code-worktree-cleanup-archive", withCleanup({ onArchive: checked }))
                }
              />
            </SettingRow>
            <SettingRow
              description="Removes pushed or merged ones after a quiet day, on open threads too."
              label="Clean up merged worktrees"
              more="The branch stays, so you can restore the folder."
              scope="app"
              focused={props.focusedSetting === "code-worktree-cleanup-merged"}
              settingId="code-worktree-cleanup-merged"
              problem={problems["code-worktree-cleanup-merged"]}
            >
              <OctantSwitch
                checked={cleanup?.whenMerged === true}
                disabled={readOnlyInherited}
                label="Clean up merged worktrees"
                onCheckedChange={(checked) =>
                  void save("code-worktree-cleanup-merged", withCleanup({ whenMerged: checked }))
                }
              />
            </SettingRow>
            <SettingRow
              description="Removes a quiet thread's worktree, on open threads too, until you restore it."
              label="Clean up after inactivity"
              more="The thread takes no new turn until you restore the folder. The branch stays."
              scope="app"
              focused={props.focusedSetting === "code-worktree-cleanup-inactivity"}
              settingId="code-worktree-cleanup-inactivity"
              problem={problems[INACTIVITY_ROW]}
            >
              <OctantSwitch
                checked={inactivityOn}
                disabled={readOnlyInherited}
                label="Clean up after inactivity"
                onCheckedChange={(checked) => {
                  if (checked) {
                    void save(
                      INACTIVITY_ROW,
                      withCleanup({
                        inactivityDays: parseInactivityDays(days) ?? DEFAULT_INACTIVITY_DAYS,
                      }),
                    );
                    return;
                  }
                  if (projectKey !== undefined && worktrees.cleanup?.inactivityDays !== undefined) {
                    void save(INACTIVITY_ROW, withCleanup({ inactivityDays: null }));
                    return;
                  }
                  void save(INACTIVITY_ROW, withCleanup({}, ["inactivityDays"]));
                }}
              />
            </SettingRow>
            {inactivityOn ? (
              <SettingRow
                label="Days of inactivity"
                scope="app"
                focused={props.focusedSetting === "code-worktree-cleanup-days"}
                settingId="code-worktree-cleanup-days"
                problem={problems[DAYS_ROW]}
              >
                <OctantInput
                  {...marked(DAYS_ROW)}
                  aria-label="Days of inactivity"
                  className="settings-view__text-input"
                  disabled={readOnlyInherited}
                  id="code-worktree-cleanup-days"
                  inputMode="numeric"
                  onBlur={commitDays}
                  onChange={(event) => {
                    const next = event.currentTarget.value;
                    setDays(next);
                    if (parseInactivityDays(next) !== undefined) setProblem(DAYS_ROW, undefined);
                  }}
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
                  description="Removes a settled thread's worktree only when all its work is committed."
                  focused={props.focusedSetting === "code-worktree-cleanup-settled"}
                  label="Clean up settled worktrees"
                  more="The thread and the branch stay, so you can restore the folder."
                  scope="app"
                  settingId="code-worktree-cleanup-settled"
                  problem={problems[SETTLED_ROW]}
                >
                  <OctantSwitch
                    checked={settledOn}
                    disabled={readOnlyInherited}
                    label="Clean up settled worktrees"
                    onCheckedChange={(checked) => {
                      if (checked) {
                        const initial = parseSettledDays(settledDays) ?? DEFAULT_SETTLED_DAYS;
                        void save(SETTLED_ROW, withCleanup({ settledDays: initial }));
                        return;
                      }
                      if (
                        projectKey !== undefined &&
                        worktrees.cleanup?.settledDays !== undefined
                      ) {
                        void save(SETTLED_ROW, withCleanup({ settledDays: null }));
                        return;
                      }
                      void save(SETTLED_ROW, withCleanup({}, ["settledDays"]));
                    }}
                  />
                </SettingRow>
                {settledOn ? (
                  <SettingRow
                    description="0 removes the folder at the next cleanup pass."
                    focused={props.focusedSetting === "code-worktree-cleanup-settled-days"}
                    label="Days after settling"
                    scope="app"
                    settingId="code-worktree-cleanup-settled-days"
                    problem={problems[SETTLED_DAYS_ROW]}
                  >
                    <OctantInput
                      {...marked(SETTLED_DAYS_ROW)}
                      aria-label="Days after settling"
                      className="settings-view__text-input"
                      disabled={readOnlyInherited}
                      id="code-worktree-cleanup-settled-days"
                      inputMode="numeric"
                      onBlur={commitSettledDays}
                      onChange={(event) => {
                        const next = event.currentTarget.value;
                        setSettledDays(next);
                        if (parseSettledDays(next) !== undefined) {
                          setProblem(SETTLED_DAYS_ROW, undefined);
                        }
                      }}
                      type="text"
                      value={settledDays}
                    />
                  </SettingRow>
                ) : null}
                <SettingRow
                  description="Removes a worktree with no changes or commits after a quiet hour."
                  focused={props.focusedSetting === "code-worktree-cleanup-unchanged"}
                  label="Clean up unchanged worktrees"
                  scope="app"
                  settingId="code-worktree-cleanup-unchanged"
                  problem={problems["code-worktree-cleanup-unchanged"]}
                >
                  <OctantSwitch
                    checked={cleanup?.whenUnchanged === true}
                    disabled={readOnlyInherited}
                    label="Clean up unchanged worktrees"
                    onCheckedChange={(checked) =>
                      void save(
                        "code-worktree-cleanup-unchanged",
                        withCleanup({ whenUnchanged: checked }),
                      )
                    }
                  />
                </SettingRow>
                <SettingRow
                  description="Keeping them keeps the worktree, and removing them deletes .env and caches."
                  focused={props.focusedSetting === "code-worktree-cleanup-ignored-files"}
                  label="Ignored files on automatic cleanup"
                  more="A worktree with uncommitted edits is never removed."
                  scope="app"
                  settingId="code-worktree-cleanup-ignored-files"
                  problem={problems["code-worktree-cleanup-ignored-files"]}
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
                      void save(
                        "code-worktree-cleanup-ignored-files",
                        withCleanup({ ignoredFiles: option.id }),
                      );
                    }}
                    options={IGNORED_FILES_OPTIONS}
                    value={ignoredFilesOf(cleanup)}
                  />
                </SettingRow>
              </div>
            </SettingsFold>
            {/* The check acts on the rules above, so it is the Cleanup group's
                last row: as a group of its own under no heading it read as a
                section that had lost its name. The archive rule runs when a
                thread is archived, never in a check, so the sentence names the
                rules that do. */}
            {runCleanupNow === undefined ? null : (
              <SettingRow
                description={
                  anyAutomaticCleanup
                    ? "Uses each Project's own rules."
                    : "Turn on cleanup for merged, inactive, settled or unchanged worktrees first."
                }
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
        </SettingsSection>
      ) : null}
    </>
  );
}
