import type {
  CodeSettings,
  CodeWorktreeCleanupSettings,
  CodeWorktreeIgnoredFilesPolicy,
  CodeWorktreeProjectOverride,
  CodeWorktreeSettings,
} from "@octant/contracts/code";
import type { ProjectId, SettingsSettingId } from "@octant/contracts";
import { resolveWorktreeSettingsForProject } from "@octant/domain/code-worktree-cleanup-policy";
import { DEFAULT_BRANCH_PREFIX, isValidBranchPrefix } from "@octant/domain/code-worktree-naming";
import { useEffect, useState } from "react";
import { SettingRow, SettingsDisclosure, SettingsSection } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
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
  { id: "keep", label: "Keep worktrees with ignored files" },
  { id: "remove", label: "Remove ignored files (keep edits & untracked)" },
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

function branchNamingOf(policy: CodeWorktreeProjectOverride | undefined) {
  return policy?.branchNaming ?? "short-id";
}

function ignoredFilesOf(cleanup: CodeWorktreeCleanupSettings | undefined) {
  return cleanup?.ignoredFiles ?? "keep";
}

/**
 * Settings › Worktrees › Creation, Branches, and Cleanup (with optional
 * per-Project overrides). Every control saves as it changes. An older host
 * that omits `cleanup` shows only the Creation and Branches controls so a
 * window never offers cleanup switches that the host would reject.
 */
export function CodeWorktreeSettingsSection(props: {
  readonly codeProjects?: ReadonlyArray<{ readonly id: string; readonly name: string }> | undefined;
  readonly focusedSetting?: SettingsSettingId | undefined;
  readonly settings: CodeSettings;
  readonly onUpdate: (input: CodeSettingsUpdate) => Promise<boolean>;
}) {
  return <WorktreeSettingsControls {...props} worktrees={props.settings.worktrees ?? {}} />;
}

function WorktreeSettingsControls(props: {
  readonly codeProjects?: ReadonlyArray<{ readonly id: string; readonly name: string }> | undefined;
  readonly focusedSetting?: SettingsSettingId | undefined;
  readonly settings: CodeSettings;
  readonly worktrees: CodeWorktreeSettings;
  readonly onUpdate: (input: CodeSettingsUpdate) => Promise<boolean>;
}) {
  const { worktrees } = props;
  const projects = props.codeProjects ?? [];
  const [selectedScope, setSelectedScope] = useState<string>(EVERY_PROJECT);
  const activeProject =
    selectedScope === EVERY_PROJECT
      ? undefined
      : projects.find((project) => project.id === selectedScope);
  const projectKey = activeProject?.id as ProjectId | undefined;
  const projectOverride = projectKey === undefined ? undefined : worktrees.byProject?.[projectKey];
  const hasOwnOverride = projectOverride !== undefined;
  const policy: CodeWorktreeProjectOverride =
    projectKey === undefined
      ? worktrees
      : hasOwnOverride
        ? resolveWorktreeSettingsForProject(worktrees, projectKey)
        : resolveWorktreeSettingsForProject(worktrees);
  const readOnlyInherited = activeProject !== undefined && !hasOwnOverride;

  const [location, setLocation] = useState(policy.location ?? "");
  const [prefix, setPrefix] = useState(policy.branchPrefix ?? DEFAULT_BRANCH_PREFIX);
  const [days, setDays] = useState(
    String(policy.cleanup?.inactivityDays ?? DEFAULT_INACTIVITY_DAYS),
  );
  const [settledDays, setSettledDays] = useState(
    String(policy.cleanup?.settledDays ?? DEFAULT_SETTLED_DAYS),
  );
  const [message, setMessage] = useState<string>();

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

  const cleanup = policy.cleanup;
  const inactivityOn = cleanup?.inactivityDays !== undefined;
  const settledOn = cleanup?.settledDays !== undefined;
  const hostHasCleanup = worktrees.cleanup !== undefined;
  const advancedFocused =
    props.focusedSetting !== undefined &&
    ADVANCED_CLEANUP_SETTINGS.has(String(props.focusedSetting));

  async function save(next: CodeWorktreeSettings): Promise<boolean> {
    let saved = false;
    try {
      saved = await props.onUpdate({
        defaultExecutionPolicy: props.settings.defaultExecutionPolicy,
        defaultPermissionPersistence: props.settings.defaultPermissionPersistence,
        // The host drops the editor when an update leaves it out.
        ...(props.settings.externalEditor === undefined
          ? {}
          : { externalEditor: props.settings.externalEditor }),
        worktrees: next,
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

  function applyPolicyChange(
    updater: (current: CodeWorktreeProjectOverride) => CodeWorktreeProjectOverride,
  ): CodeWorktreeSettings {
    if (projectKey === undefined) {
      const { byProject, ...globalPolicy } = worktrees;
      const updated = updater(globalPolicy);
      return byProject === undefined ? updated : { ...updated, byProject };
    }
    const existing = worktrees.byProject?.[projectKey] ?? {};
    const updatedOverride = updater(existing);
    return {
      ...worktrees,
      byProject: {
        ...worktrees.byProject,
        [projectKey]: updatedOverride,
      },
    };
  }

  function withCleanup(
    change: Partial<CodeWorktreeCleanupSettings>,
    omitKeys: ReadonlyArray<keyof CodeWorktreeCleanupSettings> = [],
  ): CodeWorktreeSettings {
    return applyPolicyChange((current) => {
      const base = { ...(projectKey === undefined ? current.cleanup : cleanup), ...change };
      const nextCleanup: Record<string, unknown> = { ...base };
      for (const key of omitKeys) delete nextCleanup[key];
      return {
        ...current,
        cleanup: nextCleanup as CodeWorktreeCleanupSettings,
      };
    });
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

  function commitLocation() {
    if (readOnlyInherited) return;
    const trimmed = location.trim();
    if (trimmed === (policy.location ?? "")) return;
    if (trimmed === "") {
      void save(
        applyPolicyChange((current) => {
          const { location: _cleared, ...rest } = current;
          return rest;
        }),
      );
      return;
    }
    if (!isValidWorktreeLocation(trimmed)) {
      setMessage(
        "Use an absolute folder path or ~/path (not a filesystem root or parent-folder traversal).",
      );
      return;
    }
    void save(applyPolicyChange((current) => ({ ...current, location: trimmed })));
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
      applyPolicyChange((current) => {
        const { branchPrefix: _previous, ...rest } = current;
        return trimmed === DEFAULT_BRANCH_PREFIX && projectKey === undefined
          ? rest
          : { ...rest, branchPrefix: trimmed };
      }),
    );
  }

  function commitDays() {
    if (readOnlyInherited) return;
    const parsed = Number(days);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 365) {
      setMessage("Inactivity is a whole number of days from 1 to 365.");
      return;
    }
    if (parsed === cleanup?.inactivityDays) return;
    void save(withCleanup({ inactivityDays: parsed }));
  }

  function commitSettledDays() {
    if (readOnlyInherited) return;
    const parsed = Number(settledDays);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 365) {
      setMessage("Days after settling is a whole number from 0 to 365.");
      return;
    }
    if (parsed === cleanup?.settledDays) return;
    void save(withCleanup({ settledDays: parsed }));
  }

  const scopeOptions = [
    { id: EVERY_PROJECT, label: "Every Project" },
    ...projects.map((project) => ({ id: project.id, label: project.name })),
  ];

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
            {activeProject === undefined ? null : (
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
          <SettingRow
            atDefault={policy.location === undefined}
            defaultValue="Beside each repository"
            description="Folder on this computer where new worktrees are created, such as /Volumes/Data/Worktrees or ~/worktrees."
            focused={props.focusedSetting === "code-worktree-location"}
            label="Worktree location"
            more="Existing worktrees stay where they are. Leave empty to create worktrees beside each repository in .octant-worktrees; Stable and Nightly keep separate folders inside the chosen directory."
            scope="host"
            settingId="code-worktree-location"
          >
            <OctantInput
              aria-label="Worktree location"
              className="settings-view__text-input"
              disabled={readOnlyInherited}
              id="code-worktree-location"
              onBlur={commitLocation}
              onChange={(event) => setLocation(event.currentTarget.value)}
              placeholder="Default (beside each repository)"
              type="text"
              value={location}
            />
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
                  applyPolicyChange((current) => {
                    const { startFromOrigin: _previous, ...rest } = current;
                    return checked && projectKey === undefined
                      ? rest
                      : { ...rest, startFromOrigin: checked };
                  }),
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
            more="Prompt words stay on this computer with secrets and file paths left out. Semantic prefix (model) sends only those reduced words to your selected model to pick prefixes such as feat/, fix/, or refactor/."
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
                  applyPolicyChange((current) => ({ ...current, branchNaming: option.id })),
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
              more="Recognizes pushed branches, merged branches, and merged pull requests (including squash and rebase merges when no newer local commits exist). The branch stays."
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
                      withCleanup({ inactivityDays: Number(days) || DEFAULT_INACTIVITY_DAYS }),
                    );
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
          </div>

          <SettingsDisclosure
            defaultOpen={
              advancedFocused ||
              settledOn ||
              cleanup?.whenUnchanged === true ||
              cleanup?.ignoredFiles === "remove"
            }
            description="Settled threads, unchanged worktrees, and how ignored files are handled."
            title="Advanced cleanup"
            variant="inline"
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
                      const parsed = Number(settledDays);
                      const initial =
                        Number.isInteger(parsed) && parsed >= 0 && parsed <= 365
                          ? parsed
                          : DEFAULT_SETTLED_DAYS;
                      void save(withCleanup({ settledDays: initial }));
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
                  onCheckedChange={(checked) => void save(withCleanup({ whenUnchanged: checked }))}
                />
              </SettingRow>
              <SettingRow
                description="Keeps uncommitted edits and untracked files, while choosing whether ignored files are kept or removed."
                more="Removing ignored files deletes .env and build caches such as node_modules during automatic cleanup while still refusing any uncommitted edit or untracked file."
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
          </SettingsDisclosure>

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
