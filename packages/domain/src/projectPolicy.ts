import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { CanvasDesignBrand } from "@octant/contracts/canvas";
import type { DesktopRecipe, LeasableDesktopProvider } from "@octant/contracts/desktop-lease";
import type { AggregateVersion, UtcTimestamp } from "@octant/contracts/events";
import type { KeyProviderDriverKinds, PermissionMode } from "@octant/contracts/providers";
import type { AutoReviewer } from "@octant/contracts/shield";
import { designBrandTokenRefusal } from "./canvasDesignFrameKit";
import { desktopNetworkAllowed } from "./desktopLeasePolicy";
import { levelWithinProjectLimit, projectLimitRefusal } from "./guardrailPolicy";
import {
  MAX_PROJECT_EXTRA_FOLDERS,
  decodeProjectRank,
  type BindingRevisionId,
  type BoundProject,
  type CanonicalProjectBinding,
  type MemoryProject,
  type CheckoutProject,
  type CodeProjectAgentDefaultBranchPush,
  type CodeProjectAgentOwnBranchReplace,
  type CodeProjectAgentMerge,
  type CodeProjectDelegatedCode,
  type CodeProjectOwnToolchain,
  type ProjectAccessLimit,
  type ProjectAgentMemoryWrites,
  type ProjectCrossProjectThreadReads,
  type ProjectImageGenerationChoice,
  type CodeProjectAgentPullRequestComments,
  type CodeProjectPullRequestBackgroundRefresh,
  type CodeAccessPersistence,
  type FolderProject,
  type WorkProjectDeveloperTools,
  type WorkProjectPermissionMode,
  type WorkProjectStatusFile,
  type Project,
  type ProjectAction,
  type ProjectActor,
  type ProjectExtraFolder,
  type ProjectColor,
  type ProjectId,
  type ProjectLifecycle,
  type ProjectLinearTarget,
  type ProjectOrigin,
  type ProjectProviderPolicy,
  type ProjectRank,
} from "@octant/contracts/projects";
import type { DesignSystemChoice } from "@octant/contracts/design-systems";

export type ProjectPolicyRejectionCode =
  | "extra-folder-refused"
  | "binding-not-allowed"
  | "binding-revision-conflict"
  | "binding-unchanged"
  | "invalid-brand-kit"
  | "invalid-design-system"
  | "invalid-desktop-recipe"
  | "invalid-lifecycle"
  | "invalid-name"
  | "invalid-neighbor"
  | "invalid-rank"
  | "relink-not-allowed";

export class ProjectPolicyRejected extends Error {
  override readonly name = "ProjectPolicyRejected";

  constructor(
    readonly code: ProjectPolicyRejectionCode,
    message: string,
  ) {
    super(message);
  }
}

interface Rational {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

function reject(code: ProjectPolicyRejectionCode, message: string): never {
  throw new ProjectPolicyRejected(code, message);
}

function gcd(left: bigint, right: bigint): bigint {
  let a = left < 0n ? -left : left;
  let b = right < 0n ? -right : right;
  while (b !== 0n) {
    [a, b] = [b, a % b];
  }
  return a;
}

function normalizeRank(numerator: bigint, denominator: bigint): ProjectRank {
  if (denominator === 0n) reject("invalid-rank", "Project rank denominator cannot be zero");
  const sign = denominator < 0n ? -1n : 1n;
  const normalizedNumerator = numerator * sign;
  const normalizedDenominator = denominator * sign;
  const divisor = gcd(normalizedNumerator, normalizedDenominator);
  const token = `${normalizedNumerator / divisor}/${normalizedDenominator / divisor}`;
  try {
    return decodeProjectRank(token);
  } catch {
    return reject("invalid-rank", "Project rank is not canonical");
  }
}

function parseRank(rank: ProjectRank): Rational {
  if (!/^-?(?:0|[1-9]\d*)\/[1-9]\d*$/.test(rank)) {
    return reject("invalid-rank", "Project rank is malformed");
  }
  const [numeratorText, denominatorText] = rank.split("/") as [string, string];
  const numerator = BigInt(numeratorText);
  const denominator = BigInt(denominatorText);
  if (numeratorText === "-0" || gcd(numerator, denominator) !== 1n) {
    return reject("invalid-rank", "Project rank is not canonical");
  }
  return { numerator, denominator };
}

function compareRank(left: ProjectRank, right: ProjectRank): number {
  const leftValue = parseRank(left);
  const rightValue = parseRank(right);
  const comparison =
    leftValue.numerator * rightValue.denominator - rightValue.numerator * leftValue.denominator;
  return comparison < 0n ? -1 : comparison > 0n ? 1 : 0;
}

function nextVersion(project: Project): AggregateVersion {
  return (project.version + 1) as AggregateVersion;
}

function normalizeName(name: string): string {
  const normalized = name.trim();
  if (normalized.length === 0) reject("invalid-name", "Project name cannot be empty");
  return normalized;
}

interface CreateProjectFields {
  readonly id: ProjectId;
  readonly name: string;
  readonly rank: ProjectRank;
  readonly createdAt: UtcTimestamp;
}

type CreateMemoryProjectInput = CreateProjectFields & { readonly type: typeof THREAD_ROUTE.text };
type CreateBoundProjectFields = CreateProjectFields & {
  readonly binding: CanonicalProjectBinding;
  readonly revisionId: BindingRevisionId;
  readonly actor: ProjectActor;
  readonly origin?: ProjectOrigin;
};
type CreateWorkProjectInput = CreateBoundProjectFields & {
  readonly type: typeof THREAD_ROUTE.folder;
};
type CreateCodeProjectInput = CreateBoundProjectFields & {
  readonly type: typeof THREAD_ROUTE.checkout;
};
export type CreateProjectInput =
  | CreateMemoryProjectInput
  | CreateWorkProjectInput
  | CreateCodeProjectInput;

export function createProject(input: CreateMemoryProjectInput): MemoryProject;
export function createProject(input: CreateWorkProjectInput): FolderProject;
export function createProject(input: CreateCodeProjectInput): CheckoutProject;
export function createProject(input: CreateProjectInput): Project;
export function createProject(input: CreateProjectInput): Project {
  const name = normalizeName(input.name);
  parseRank(input.rank);
  const common = {
    id: input.id,
    name,
    lifecycle: "active" as const,
    pinned: false,
    rank: input.rank,
    version: 1 as AggregateVersion,
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  };
  if (input.type === THREAD_ROUTE.text) {
    if ("binding" in input || "revisionId" in input || "actor" in input) {
      reject("binding-not-allowed", "This Project cannot be linked to a folder");
    }
    return { ...common, type: THREAD_ROUTE.text };
  }
  const bindingHistory = [
    {
      revisionId: input.revisionId,
      revision: 1,
      currentBinding: input.binding,
      actor: input.actor,
      changedAt: input.createdAt,
    },
  ] as const;
  const origin = input.origin === undefined ? {} : { origin: input.origin };
  if (input.type === THREAD_ROUTE.folder) {
    return {
      ...common,
      type: THREAD_ROUTE.folder,
      binding: input.binding,
      bindingHistory,
      ...origin,
    };
  }
  return {
    ...common,
    type: THREAD_ROUTE.checkout,
    binding: input.binding,
    bindingHistory,
    ...origin,
    codeAccessPersistence: "current-session",
    // An unset choice normally lets other Projects' agents work with these
    // threads. A new private folder has no such grant, even after promotion.
    ...(input.origin === "scratch" ? { crossProjectThreadReads: "disabled" as const } : {}),
  };
}

/**
 * Promotion keeps the Project type, binding history and every setting. The
 * threads keep their folder and authority through the same binding revision.
 */
export function promoteScratchProject(
  project: Project,
  name: string,
  updatedAt: UtcTimestamp,
): BoundProject {
  if (project.type === THREAD_ROUTE.text || project.origin !== "scratch") {
    reject("binding-not-allowed", "Only a scratch folder can be turned into a Project");
  }
  if (project.lifecycle !== "active") {
    reject("invalid-lifecycle", "Archived Projects are read-only");
  }
  const { origin: _scratch, ...rest } = project;
  return { ...rest, name: normalizeName(name), version: nextVersion(project), updatedAt };
}

export function renameProject(project: Project, name: string, updatedAt: UtcTimestamp): Project {
  return {
    ...project,
    name: normalizeName(name),
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Set or clear (`null`) the Project's identity colour. Rejects an archived
 * Project and a no-op change so the journal never carries an event that
 * changed nothing.
 */
export function changeProjectColor(
  project: Project,
  color: ProjectColor | null,
  updatedAt: UtcTimestamp,
): Project {
  if (project.lifecycle === "archived") {
    reject("invalid-lifecycle", "Archived Projects are read-only");
  }
  if ((project.color ?? null) === color) {
    reject("invalid-lifecycle", "Project colour is already selected");
  }
  // Cleared means absent, not null, so the stored record matches one that never
  // had a colour.
  const { color: _previous, ...uncoloured } = project;
  return {
    ...uncoloured,
    ...(color === null ? {} : { color }),
    version: nextVersion(project),
    updatedAt,
  };
}

export function changeCodeProjectGithubProfile(
  project: Project,
  profile: NonNullable<CheckoutProject["githubProfile"]> | null,
  updatedAt: UtcTimestamp,
): CheckoutProject {
  if (project.type !== THREAD_ROUTE.checkout || project.origin === "scratch") {
    reject("binding-not-allowed", "Choose a GitHub login for a Project with a repository.");
  }
  const { githubProfile, ...rest } = project;
  if (githubProfile?.host === profile?.host && githubProfile?.login === profile?.login) {
    reject("invalid-lifecycle", "This GitHub login is already selected.");
  }
  return {
    ...rest,
    ...(profile === null ? {} : { githubProfile: profile }),
    version: nextVersion(project),
    updatedAt,
  };
}

export function changeCodeProjectAccess(
  project: Project,
  codeAccessPersistence: CodeAccessPersistence,
  updatedAt: UtcTimestamp,
): CheckoutProject {
  if (project.type !== THREAD_ROUTE.checkout) {
    reject("binding-not-allowed", "This Project does not support saved access policies");
  }
  if (project.codeAccessPersistence === codeAccessPersistence) {
    reject("invalid-lifecycle", "Project access persistence is already selected");
  }
  if (codeAccessPersistence === "project-default") {
    assertWithinAccessLimit(project, "full-access");
  }
  // The older remembered-access switch speaks for the Project's whole mode
  // when it is used, so a Project mode set earlier does not outrank it.
  const { defaultPermissionMode: _previousMode, ...rest } = project;
  return {
    ...rest,
    codeAccessPersistence,
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Set the mode a folder Project's new threads start in, or return it to Work's
 * default in Settings. Work shares Code's levels; no folder thread starts in Plan.
 */
export function changeWorkProjectPermissionMode(
  project: Project,
  permissionMode: WorkProjectPermissionMode | undefined,
  updatedAt: UtcTimestamp,
  /** The sandbox at Full access for new threads; absent returns it to Settings. */
  fullAccessSandbox?: boolean,
  strict?: boolean | null,
): FolderProject {
  if (project.type !== THREAD_ROUTE.folder) {
    reject("binding-not-allowed", "This Project does not support that default access setting");
  }
  assertWithinAccessLimit(project, permissionMode);
  const nextStrict = strict === null ? undefined : (strict ?? project.defaultStrict);
  const compatibleSandbox = strict === null ? undefined : (nextStrict ?? fullAccessSandbox);
  if (project.lifecycle === "archived") {
    reject("invalid-lifecycle", "Archived Projects are read-only");
  }
  if (
    project.defaultPermissionMode === permissionMode &&
    project.defaultFullAccessSandbox === compatibleSandbox &&
    project.defaultStrict === nextStrict
  ) {
    reject("invalid-lifecycle", "This Project already starts threads in that mode");
  }
  const {
    defaultPermissionMode: _previousMode,
    defaultFullAccessSandbox: _previousSandbox,
    defaultStrict: _previousStrict,
    ...rest
  } = project;
  return {
    ...rest,
    ...(permissionMode === undefined ? {} : { defaultPermissionMode: permissionMode }),
    ...(compatibleSandbox === undefined ? {} : { defaultFullAccessSandbox: compatibleSandbox }),
    ...(nextStrict === undefined ? {} : { defaultStrict: nextStrict }),
    version: nextVersion(project),
    updatedAt,
  };
}

/** Set who answers a folder Project's prompts at Auto, or return it to Settings. */
export function changeWorkProjectAutoReviewer(
  project: Project,
  autoReviewer: AutoReviewer | undefined,
  updatedAt: UtcTimestamp,
): FolderProject {
  if (project.type !== THREAD_ROUTE.folder) {
    reject("binding-not-allowed", "This Project does not support that Auto reviewer");
  }
  if (project.lifecycle === "archived") {
    reject("invalid-lifecycle", "Archived Projects are read-only");
  }
  if (project.autoReviewer === autoReviewer) {
    reject("invalid-lifecycle", "This Project already uses that Auto reviewer");
  }
  const { autoReviewer: _previous, ...rest } = project;
  return {
    ...rest,
    ...(autoReviewer === undefined ? {} : { autoReviewer }),
    version: nextVersion(project),
    updatedAt,
  };
}

/** Set who answers a checkout Project's prompts at Auto, or return it to Settings. */
export function changeCodeProjectAutoReviewer(
  project: Project,
  autoReviewer: AutoReviewer | undefined,
  updatedAt: UtcTimestamp,
): CheckoutProject {
  if (project.type !== THREAD_ROUTE.checkout) {
    reject("binding-not-allowed", "This Project does not support that Auto reviewer");
  }
  if (project.autoReviewer === autoReviewer) {
    reject("invalid-lifecycle", "This Project already uses that Auto reviewer");
  }
  const { autoReviewer: _previous, ...rest } = project;
  return {
    ...rest,
    ...(autoReviewer === undefined ? {} : { autoReviewer }),
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Set the mode a checkout Project's new threads start in, or return it to the
 * Settings default. Remembered Full access follows the mode, so every reader
 * of the older switch (the Project terminal, the CLI) agrees with it.
 */
export function changeCodeProjectPermissionMode(
  project: Project,
  permissionMode: PermissionMode | undefined,
  updatedAt: UtcTimestamp,
  /** The sandbox at Full access for new threads; absent returns it to Settings. */
  fullAccessSandbox?: boolean,
  strict?: boolean | null,
): CheckoutProject {
  if (project.type !== THREAD_ROUTE.checkout) {
    reject("binding-not-allowed", "This Project does not support that default access setting");
  }
  assertWithinAccessLimit(project, permissionMode);
  const nextStrict = strict === null ? undefined : (strict ?? project.defaultStrict);
  const compatibleSandbox = strict === null ? undefined : (nextStrict ?? fullAccessSandbox);
  const codeAccessPersistence: CodeAccessPersistence =
    permissionMode === "full-access" ? "project-default" : "current-session";
  // A Project that remembered Full access before Project modes existed has no
  // mode of its own but still starts threads in Full access, so returning it to
  // the Settings default is a change even though both modes are unset.
  if (
    project.defaultPermissionMode === permissionMode &&
    project.codeAccessPersistence === codeAccessPersistence &&
    project.defaultFullAccessSandbox === compatibleSandbox &&
    project.defaultStrict === nextStrict
  ) {
    reject("invalid-lifecycle", "This Project already starts threads in that mode");
  }
  const {
    defaultPermissionMode: _previousMode,
    defaultFullAccessSandbox: _previousSandbox,
    defaultStrict: _previousStrict,
    ...rest
  } = project;
  return {
    ...rest,
    ...(permissionMode === undefined ? {} : { defaultPermissionMode: permissionMode }),
    ...(compatibleSandbox === undefined ? {} : { defaultFullAccessSandbox: compatibleSandbox }),
    ...(nextStrict === undefined ? {} : { defaultStrict: nextStrict }),
    codeAccessPersistence,
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Replace a checkout Project's named terminal actions with the list the person
 * saved. Only a checkout Project has a terminal to run them in, and an archived
 * Project is read-only. A list equal to the saved one is refused so the journal
 * never carries an event that changed nothing; an absent list reads as empty.
 */
export function changeCodeProjectActions(
  project: Project,
  actions: ReadonlyArray<ProjectAction>,
  updatedAt: UtcTimestamp,
): CheckoutProject {
  if (project.type !== THREAD_ROUTE.checkout) {
    reject("binding-not-allowed", "This Project does not support terminal actions");
  }
  if (project.lifecycle === "archived") {
    reject("invalid-lifecycle", "Archived Projects are read-only");
  }
  if (JSON.stringify(project.actions ?? []) === JSON.stringify(actions)) {
    reject("invalid-lifecycle", "Project actions are already saved");
  }
  const { actions: _replaced, ...rest } = project;
  return {
    ...rest,
    ...(actions.length === 0 ? {} : { actions }),
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Save a folder Project's named actions. Work and Code share the shell at the
 * thread's level, so a folder Project keeps actions as a checkout Project does; they
 * run in its Project terminal, under that terminal's confinement.
 */
export function changeWorkProjectActions(
  project: Project,
  actions: ReadonlyArray<ProjectAction>,
  updatedAt: UtcTimestamp,
): FolderProject {
  if (project.type !== THREAD_ROUTE.folder) {
    reject("binding-not-allowed", "This Project does not support those actions");
  }
  if (actions.some((action) => action.preparesWorktrees === true))
    reject("binding-not-allowed", "This Project does not support worktree preparation");
  if (project.lifecycle === "archived") {
    reject("invalid-lifecycle", "Archived Projects are read-only");
  }
  if (JSON.stringify(project.actions ?? []) === JSON.stringify(actions)) {
    reject("invalid-lifecycle", "Project actions are already saved");
  }
  const { actions: _replaced, ...rest } = project;
  return {
    ...rest,
    ...(actions.length === 0 ? {} : { actions }),
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Turn a folder Project's developer surfaces on or off, recording who did and
 * when. Presentation only: no thread's authority reads it.
 */
export function changeWorkProjectDeveloperTools(
  project: Project,
  input: {
    readonly enabled: boolean;
    readonly changedBy: WorkProjectDeveloperTools["changedBy"];
  },
  updatedAt: UtcTimestamp,
): FolderProject {
  if (project.type !== THREAD_ROUTE.folder) {
    reject("binding-not-allowed", "This Project does not have a Developer tools switch");
  }
  if (project.lifecycle === "archived") {
    reject("invalid-lifecycle", "Archived Projects are read-only");
  }
  if ((project.developerTools?.enabled ?? false) === input.enabled) {
    reject("invalid-lifecycle", "Project Developer tools are already set that way");
  }
  return {
    ...project,
    developerTools: { enabled: input.enabled, changedBy: input.changedBy, changedAt: updatedAt },
    version: nextVersion(project),
    updatedAt,
  };
}

export function changeProjectProviderPolicy(
  project: Project,
  providerPolicy: ProjectProviderPolicy,
  updatedAt: UtcTimestamp,
): BoundProject {
  if (project.type === THREAD_ROUTE.text) {
    reject("binding-not-allowed", "Provider policies require a Project with a folder");
  }
  const current = project.providerPolicy ?? { mode: "all" as const, providerInstanceIds: [] };
  if (
    current.mode === providerPolicy.mode &&
    current.providerInstanceIds.length === providerPolicy.providerInstanceIds.length &&
    current.providerInstanceIds.every(
      (id, index) => String(id) === String(providerPolicy.providerInstanceIds[index]),
    )
  ) {
    reject("invalid-lifecycle", "Project provider policy is already selected");
  }
  return {
    ...project,
    providerPolicy,
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Sets which key providers a folder or checkout Project trusts to run as
 * themselves there, with the Project's own settings, hooks, MCP servers, and
 * plugins. A memory Project has no folder, so it holds no such trust. The list
 * is kept in the order the person gave it; an empty list removes the field.
 */
export function changeProjectNativeProviders(
  project: Project,
  providers: KeyProviderDriverKinds,
  updatedAt: UtcTimestamp,
): BoundProject {
  if (project.type === THREAD_ROUTE.text) {
    reject("binding-not-allowed", "A provider’s own setup requires a Project with a folder");
  }
  const current = project.nativeProviders ?? [];
  if (current.length === providers.length && current.every((kind) => providers.includes(kind))) {
    reject("invalid-lifecycle", "Project already trusts exactly these providers");
  }
  const { nativeProviders: _previous, ...rest } = project;
  return {
    ...rest,
    ...(providers.length === 0 ? {} : { nativeProviders: providers }),
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Toggle the opt-in background refresh of the Project's pull-request snapshot.
 * Rejects a non-Code Project and a no-op change so the journal never carries
 * an event that changed nothing. Absence of the field reads as disabled — the
 * default every Project had before the setting existed.
 */
export function changeCodeProjectPullRequestBackgroundRefresh(
  project: Project,
  pullRequestBackgroundRefresh: CodeProjectPullRequestBackgroundRefresh,
  updatedAt: UtcTimestamp,
): CheckoutProject {
  if (project.type !== THREAD_ROUTE.checkout) {
    reject("binding-not-allowed", "This Project does not support automatic pull request refresh");
  }
  if ((project.pullRequestBackgroundRefresh ?? "disabled") === pullRequestBackgroundRefresh) {
    reject("invalid-lifecycle", "Project pull-request background refresh is already selected");
  }
  return {
    ...project,
    pullRequestBackgroundRefresh,
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Whether a Code agent merges the pull request its thread owns with no card.
 * A checkout Project that never set the switch lets it (maintainer decision,
 * 2026-12-07): only a stored `"disabled"` turns it off. A Project that is gone
 * or is not a checkout Project allows nothing. It reads the two fields alone, so a
 * client's view of a Project answers as the host's record does.
 */
export function codeProjectAgentsMayMerge(
  project:
    | {
        readonly type: Project["type"];
        readonly agentMerge?: CodeProjectAgentMerge | undefined;
      }
    | undefined,
): boolean {
  return project?.type === THREAD_ROUTE.checkout && project.agentMerge !== "disabled";
}

/**
 * Stop or allow again a Code agent merging the pull request its thread owns
 * without asking for each merge. Absence reads as enabled, so a Project's
 * agents merge until the person turns the switch off. Rejects a non-Code
 * Project and a no-op change so the journal never carries an event that changed
 * nothing.
 */
export function changeCodeProjectAgentMerge(
  project: Project,
  agentMerge: CodeProjectAgentMerge,
  updatedAt: UtcTimestamp,
): CheckoutProject {
  if (project.type !== THREAD_ROUTE.checkout) {
    reject("binding-not-allowed", "This Project does not support agent merges");
  }
  if ((project.agentMerge ?? "enabled") === agentMerge) {
    reject("invalid-lifecycle", "Project agent merge is already selected");
  }
  return { ...project, agentMerge, version: nextVersion(project), updatedAt };
}

/**
 * Mark a checkout Project as taking delegated Code work from other hub members,
 * with the delivery target its person confirmed, or take the mark off.
 * Rejects a non-Code Project and a change that leaves the mark as it was.
 */
export function changeCodeProjectDelegatedCode(
  project: Project,
  delegatedCode: CodeProjectDelegatedCode | undefined,
  updatedAt: UtcTimestamp,
): CheckoutProject {
  if (project.type !== THREAD_ROUTE.checkout) {
    reject("binding-not-allowed", "This Project does not accept delegated work");
  }
  if (delegatedCode === undefined && project.delegatedCode === undefined) {
    reject("invalid-lifecycle", "Delegated work is already off for this Project");
  }
  const { delegatedCode: _previous, ...rest } = project;
  return {
    ...rest,
    ...(delegatedCode === undefined ? {} : { delegatedCode }),
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Run a checkout Project's language services from the Project's own copy of a
 * toolchain, or return to the copy Octant bundles. Absence reads as disabled.
 * Rejects a non-Code Project and a no-op change so the journal never carries
 * an event that changed nothing.
 */
export function changeCodeProjectOwnToolchain(
  project: Project,
  ownToolchain: CodeProjectOwnToolchain,
  updatedAt: UtcTimestamp,
): CheckoutProject {
  if (project.type !== THREAD_ROUTE.checkout) {
    reject("binding-not-allowed", "This Project does not support toolchains");
  }
  if ((project.ownToolchain ?? "disabled") === ownToolchain) {
    reject("invalid-lifecycle", "Project toolchain is already selected");
  }
  return { ...project, ownToolchain, version: nextVersion(project), updatedAt };
}

/**
 * Whether a Code agent below Full access comments on the pull request its
 * thread owns with no card. A checkout Project that never set the switch lets it:
 * Octant's own tools show no card outside Strict (maintainer decision,
 * 2026-12-07), so only a stored `"disabled"` turns it off. A Project that is
 * gone or is not a checkout Project allows nothing.
 */
export function codeProjectAgentsMayComment(
  project:
    | {
        readonly type: Project["type"];
        readonly agentPullRequestComments?: CodeProjectAgentPullRequestComments | undefined;
      }
    | undefined,
): boolean {
  return project?.type === THREAD_ROUTE.checkout && project.agentPullRequestComments !== "disabled";
}

/**
 * Whether an agent below Full access creates and updates issues with no
 * card, linked to its thread or not. Absence reads as on, for the same reason
 * as the comment switch; only a stored `false` turns it off.
 */
export function codeProjectAgentsMayUpdateIssues(
  project:
    | {
        readonly type: Project["type"];
        readonly agentsMayUpdateIssues?: boolean | undefined;
      }
    | undefined,
): boolean {
  return project?.type === THREAD_ROUTE.checkout && project.agentsMayUpdateIssues !== false;
}

/**
 * Whether an agent below Full access writes the Project's memory with no
 * card. Absence reads as on, for the same reason as the comment switch; only
 * a stored `"disabled"` turns it off.
 */
export function projectAgentsMayWriteMemory(
  project: { readonly agentMemoryWrites?: ProjectAgentMemoryWrites | undefined } | undefined,
): boolean {
  return project !== undefined && project.agentMemoryWrites !== "disabled";
}

/**
 * Let a Code agent below Full access comment on the pull request its thread
 * owns without asking for each post, or stop that. Absence reads as enabled
 * (see {@link codeProjectAgentsMayComment}). Rejects a non-Code Project and a
 * no-op change, as the merge setting does.
 */
export function changeCodeProjectAgentPullRequestComments(
  project: Project,
  agentPullRequestComments: CodeProjectAgentPullRequestComments,
  updatedAt: UtcTimestamp,
): CheckoutProject {
  if (project.type !== THREAD_ROUTE.checkout) {
    reject("binding-not-allowed", "This Project does not support agent comments");
  }
  if ((project.agentPullRequestComments ?? "enabled") === agentPullRequestComments) {
    reject("invalid-lifecycle", "Project agent comment setting is already selected");
  }
  return { ...project, agentPullRequestComments, version: nextVersion(project), updatedAt };
}

/**
 * Change either of a checkout Project's two issue choices: whether the host keeps
 * the issues linked to its threads current, and whether agents below Full
 * access create and update issues without asking. Absence reads as off for the
 * first and on for the second (see {@link codeProjectAgentsMayUpdateIssues}).
 * Rejects a non-Code Project, a command naming neither, and a no-op change.
 */
export function changeCodeProjectIssueUpdates(
  project: Project,
  change: {
    readonly keepLinkedIssuesCurrent?: boolean | undefined;
    readonly agentsMayUpdateIssues?: boolean | undefined;
  },
  updatedAt: UtcTimestamp,
): CheckoutProject {
  if (project.type !== THREAD_ROUTE.checkout) {
    reject("binding-not-allowed", "This Project has no issue settings");
  }
  const keep = change.keepLinkedIssuesCurrent ?? project.keepLinkedIssuesCurrent ?? false;
  const agents = change.agentsMayUpdateIssues ?? project.agentsMayUpdateIssues ?? true;
  if (
    keep === (project.keepLinkedIssuesCurrent ?? false) &&
    agents === (project.agentsMayUpdateIssues ?? true)
  ) {
    reject("invalid-lifecycle", "Project issue settings are already selected");
  }
  return {
    ...project,
    keepLinkedIssuesCurrent: keep,
    agentsMayUpdateIssues: agents,
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Let a push to the default branch go ahead without the person's approval for
 * that one act, or stop that. Absence reads as disabled. Rejects a non-Code
 * Project and a no-op change, as the merge setting does.
 */
export function changeCodeProjectAgentDefaultBranchPush(
  project: Project,
  agentDefaultBranchPush: CodeProjectAgentDefaultBranchPush,
  updatedAt: UtcTimestamp,
): CheckoutProject {
  if (project.type !== THREAD_ROUTE.checkout) {
    reject("binding-not-allowed", "This Project does not support pushing to a default branch");
  }
  if ((project.agentDefaultBranchPush ?? "disabled") === agentDefaultBranchPush) {
    reject("invalid-lifecycle", "Project default-branch push setting is already selected");
  }
  return { ...project, agentDefaultBranchPush, version: nextVersion(project), updatedAt };
}

/**
 * Whether an agent replaces its thread's own branch on the remote without the
 * person's approval for that one push. Only a stored `"enabled"` allows it; a
 * Project that is gone or is not a checkout Project allows nothing.
 */
export function codeProjectAgentsMayReplaceOwnBranch(
  project:
    | {
        readonly type: Project["type"];
        readonly agentOwnBranchReplace?: CodeProjectAgentOwnBranchReplace | undefined;
      }
    | undefined,
): boolean {
  return project?.type === THREAD_ROUTE.checkout && project.agentOwnBranchReplace === "enabled";
}

/**
 * Let agents replace their own branch without the person's approval for each
 * push, or stop that. Absence reads as disabled. Rejects a non-Code Project
 * and a no-op change, as the merge setting does.
 */
export function changeCodeProjectAgentOwnBranchReplace(
  project: Project,
  agentOwnBranchReplace: CodeProjectAgentOwnBranchReplace,
  updatedAt: UtcTimestamp,
): CheckoutProject {
  if (project.type !== THREAD_ROUTE.checkout) {
    reject("binding-not-allowed", "This Project does not support replacing an agent's own branch");
  }
  if ((project.agentOwnBranchReplace ?? "disabled") === agentOwnBranchReplace) {
    reject("invalid-lifecycle", "Project own-branch replacement setting is already selected");
  }
  return { ...project, agentOwnBranchReplace, version: nextVersion(project), updatedAt };
}

/**
 * Opt a folder Project into, or out of, the `STATUS.md` Octant keeps in its
 * folder. Absence reads as disabled, so every Project starts with Octant
 * writing nothing there. The default-folder Project collects what nobody gave
 * a home; a status for "everything else" means nothing, so it refuses.
 */
export function changeWorkProjectStatusFile(
  project: Project,
  statusFile: WorkProjectStatusFile,
  updatedAt: UtcTimestamp,
): FolderProject {
  if (project.type !== THREAD_ROUTE.folder) {
    reject("binding-not-allowed", "This Project does not support a status file");
  }
  if (statusFile === "enabled" && project.origin === "default-folder") {
    reject("binding-not-allowed", "The default folder cannot keep a status file");
  }
  if ((project.statusFile ?? "disabled") === statusFile) {
    reject("invalid-lifecycle", "Project status file setting is already selected");
  }
  return { ...project, statusFile, version: nextVersion(project), updatedAt };
}

/**
 * Let agents below Full access write this Project's memory without the person
 * confirming each change, or stop that. Absence reads as enabled. Every mode's
 * Project has memory, so every mode's Project takes the setting. Rejects a
 * no-op change so the journal never carries an event that changed nothing.
 */
export function changeProjectAgentMemoryWrites(
  project: Project,
  agentMemoryWrites: ProjectAgentMemoryWrites,
  updatedAt: UtcTimestamp,
): Project {
  if ((project.agentMemoryWrites ?? "enabled") === agentMemoryWrites) {
    reject("invalid-lifecycle", "Project agent memory writes is already selected");
  }
  return { ...project, agentMemoryWrites, version: nextVersion(project), updatedAt };
}

/**
 * Let agents in other Projects on this host read transcripts of open Work or
 * checkout threads here, or stop that. Off by default; memory Projects do not take
 * part in cross-Project thread reads. Rejects a no-op change.
 */
export function changeProjectCrossProjectThreadReads(
  project: Project,
  crossProjectThreadReads: ProjectCrossProjectThreadReads,
  updatedAt: UtcTimestamp,
): BoundProject {
  if (project.type === THREAD_ROUTE.text) {
    reject("binding-not-allowed", "This Project cannot read threads in other Projects");
  }
  // Compared with the stored choice, not the default it reads as: a Project
  // never set may be turned off, or have its default pinned on.
  if (project.crossProjectThreadReads === crossProjectThreadReads) {
    reject("invalid-lifecycle", "Project cross-Project thread reads is already selected");
  }
  return { ...project, crossProjectThreadReads, version: nextVersion(project), updatedAt };
}

/** A start level above the Project's highest would never be used, so it is refused. */
function assertWithinAccessLimit(
  project: BoundProject,
  permissionMode: PermissionMode | undefined,
): void {
  if (permissionMode === undefined) return;
  const refusal = projectLimitRefusal(permissionMode, project.accessLimit);
  if (refusal !== undefined) reject("invalid-lifecycle", refusal);
}

/**
 * Set the highest access level this Project's threads may run at, or lift it
 * (absent). A start level of the Project's own above the new limit moves to
 * Ask first with it, and remembered Full access is forgotten, so no reader of
 * either is left with a level the Project no longer allows. Lifting the limit
 * restores neither: the person picks a start level again. Rejects a no-op
 * change.
 */
export function changeProjectAccessLimit(
  project: Project,
  accessLimit: ProjectAccessLimit | undefined,
  updatedAt: UtcTimestamp,
): BoundProject {
  if (project.type === THREAD_ROUTE.text) {
    reject("binding-not-allowed", "This Project has no access levels");
  }
  if (project.lifecycle === "archived") {
    reject("invalid-lifecycle", "Archived Projects are read-only");
  }
  if (project.accessLimit === accessLimit) {
    reject("invalid-lifecycle", "This is already the Project's highest level");
  }
  const { accessLimit: _previous, ...rest } = project;
  const limited = {
    ...rest,
    ...(accessLimit === undefined ? {} : { accessLimit }),
    version: nextVersion(project),
    updatedAt,
  };
  const startsAbove =
    project.defaultPermissionMode !== undefined &&
    !levelWithinProjectLimit(project.defaultPermissionMode, accessLimit);
  const start = startsAbove ? { defaultPermissionMode: "ask-first" as const } : {};
  if (limited.type === THREAD_ROUTE.folder) return { ...limited, ...start };
  return {
    ...limited,
    ...start,
    ...(levelWithinProjectLimit("full-access", accessLimit)
      ? {}
      : { codeAccessPersistence: "current-session" as const }),
  };
}

/**
 * Keep the image profile and model this Project's agents generate with
 * without asking, replace it, or (with no choice) drop it so the next call
 * asks again. Every mode's Project can hold one, because every mode's agent
 * can generate. Rejects a no-op change so the journal never carries an event
 * that changed nothing.
 */
export function changeProjectImageGenerationChoice(
  project: Project,
  choice: ProjectImageGenerationChoice | undefined,
  updatedAt: UtcTimestamp,
  media: "image" | "video" = "image",
): Project {
  const current = media === "image" ? project.imageGenerationChoice : project.videoGenerationChoice;
  const unchanged =
    choice === undefined
      ? current === undefined
      : current !== undefined &&
        String(current.profileInstanceId) === String(choice.profileInstanceId) &&
        String(current.modelId) === String(choice.modelId);
  if (unchanged) {
    reject("invalid-lifecycle", `Project ${media} generation choice is already selected`);
  }
  if (media === "video") {
    const { videoGenerationChoice: _dropped, videoGenerationAskAgain: _asked, ...rest } = project;
    return {
      ...rest,
      ...(choice === undefined
        ? { videoGenerationAskAgain: true as const }
        : { videoGenerationChoice: choice }),
      version: nextVersion(project),
      updatedAt,
    };
  }
  const { imageGenerationChoice: _dropped, imageGenerationAskAgain: _asked, ...rest } = project;
  return {
    ...rest,
    // Dropping the choice is the person's Ask again: the next call asks, at
    // Full access too, until a choice is kept again.
    ...(choice === undefined
      ? { imageGenerationAskAgain: true as const }
      : { imageGenerationChoice: choice }),
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Set, replace, or (with an empty kit) clear the Project's brand kit. Every
 * value must pass the rule a design's own brand passes, so nothing a kit holds
 * can end a stylesheet declaration or name something to load. Memory Projects
 * hold a kit too; it grants no folder or shell authority.
 */
export function changeProjectBrandKit(
  project: Project,
  brandKit: CanvasDesignBrand,
  updatedAt: UtcTimestamp,
): Project {
  const entries = Object.entries(brandKit);
  for (const [name, value] of entries) {
    const refusal = designBrandTokenRefusal(name, value);
    if (refusal !== undefined) reject("invalid-brand-kit", `Brand kit ${refusal}`);
  }
  const current = JSON.stringify(Object.entries(project.brandKit ?? {}).sort());
  if (current === JSON.stringify(entries.sort())) {
    reject("invalid-lifecycle", "Project brand kit is already selected");
  }
  const { brandKit: _previous, ...rest } = project;
  return {
    ...rest,
    ...(entries.length === 0 ? {} : { brandKit }),
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Choose which `DESIGN.md` a folder or checkout Project follows, turn design systems
 * off for it (`none`), or (with `null`) return it to the automatic rule. The
 * chosen file must live in a folder the Project lends; whether it exists is
 * read from the folder each time, so a choice that names a file someone later
 * deletes leaves the Project with no design system rather than another one.
 * A memory Project has no folder, so it keeps its brand kit instead.
 */
export function changeProjectDesignSystem(
  project: Project,
  designSystem: DesignSystemChoice | null,
  updatedAt: UtcTimestamp,
): Project {
  if (project.type === THREAD_ROUTE.text) {
    reject("invalid-design-system", "This Project has no folder for a design system");
  }
  if (
    designSystem?.kind === "file" &&
    designSystem.folder !== project.binding.canonicalRoot &&
    !projectExtraFolderRoots(project).includes(designSystem.folder)
  ) {
    reject("invalid-design-system", "The design system must be in a folder this Project lends");
  }
  if (JSON.stringify(project.designSystem ?? null) === JSON.stringify(designSystem)) {
    reject("invalid-lifecycle", "Project design system is already selected");
  }
  const { designSystem: _previous, ...rest } = project;
  return {
    ...rest,
    ...(designSystem === null ? {} : { designSystem }),
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Bind a folder or checkout Project to a Linear team (and optional Linear project),
 * or pass `null` to unbind it. Memory Projects have no workspace binding and
 * refuse Linear targets. A no-op is refused so the journal never records a
 * redundant event.
 */
export function changeProjectLinearTarget(
  project: Project,
  linearTarget: ProjectLinearTarget | null,
  updatedAt: UtcTimestamp,
): BoundProject {
  if (project.type === THREAD_ROUTE.text) {
    reject("binding-not-allowed", "This Project cannot be linked to a Linear team");
  }
  if (project.lifecycle !== "active") {
    reject("invalid-lifecycle", "Archived Projects cannot change their Linear binding");
  }
  if (JSON.stringify(project.linearTarget ?? null) === JSON.stringify(linearTarget)) {
    reject("binding-unchanged", "Project Linear binding is already selected");
  }
  const { linearTarget: _previous, ...rest } = project;
  return {
    ...rest,
    ...(linearTarget === null ? {} : { linearTarget }),
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Set, replace, or (with `null`) remove a checkout Project's disposable desktop
 * recipe. A recipe names a provider this host offers for leasing now, so the
 * Project never stores a provider nothing could lease from; removing one is
 * always allowed. Network follows {@link desktopNetworkAllowed}. A placement
 * that runs on one of the person's machines names the machine, so the person
 * sees which computer a desktop uses. A no-op is refused so the journal never
 * carries an event that changed nothing.
 */
export function changeCodeProjectDesktopRecipe(
  project: Project,
  recipe: DesktopRecipe | null,
  offered: ReadonlyArray<LeasableDesktopProvider>,
  updatedAt: UtcTimestamp,
): CheckoutProject {
  if (project.type !== THREAD_ROUTE.checkout) {
    reject("binding-not-allowed", "This Project does not support that desktop recipe");
  }
  validateBoundProjectDesktopRecipe(project.desktopRecipe, recipe, offered);
  const { desktopRecipe: _previous, ...rest } = project;
  return {
    ...rest,
    ...(recipe === null ? {} : { desktopRecipe: recipe }),
    version: nextVersion(project),
    updatedAt,
  };
}

/**
 * Set, replace, or remove a folder Project's disposable desktop recipe using
 * the same provider, placement, network, key, and hourly-cost rules as Code.
 */
export function changeWorkProjectDesktopRecipe(
  project: Project,
  recipe: DesktopRecipe | null,
  offered: ReadonlyArray<LeasableDesktopProvider>,
  updatedAt: UtcTimestamp,
): FolderProject {
  if (project.type !== THREAD_ROUTE.folder) {
    reject("binding-not-allowed", "This Project does not support that desktop recipe");
  }
  validateBoundProjectDesktopRecipe(project.desktopRecipe, recipe, offered);
  const { desktopRecipe: _previous, ...rest } = project;
  return {
    ...rest,
    ...(recipe === null ? {} : { desktopRecipe: recipe }),
    version: nextVersion(project),
    updatedAt,
  };
}

function validateBoundProjectDesktopRecipe(
  saved: DesktopRecipe | undefined,
  recipe: DesktopRecipe | null,
  offered: ReadonlyArray<LeasableDesktopProvider>,
): void {
  if (recipe !== null) {
    const provider = offered.find(
      (candidate) => String(candidate.providerId) === String(recipe.providerId),
    );
    if (provider === undefined) {
      reject("invalid-desktop-recipe", "That desktop provider isn't available on this host");
    }
    // A provider the host lists but the person has not set up starts nothing,
    // so a recipe may not move to it. One already on it may still be edited
    // or removed.
    if (
      provider.needsSetup !== undefined &&
      String(saved?.providerId ?? "") !== String(recipe.providerId)
    ) {
      reject("invalid-desktop-recipe", "That desktop provider needs setup on this host first");
    }
    // A placement decides locality and billing, and so the network and key
    // rules below. A provider that offers placements is leased only on one of
    // them; one that offers none is leased on its own terms.
    const placements = provider.placements ?? [];
    const placement = placements.find(
      (candidate) => String(candidate.placementId) === String(recipe.placementId ?? ""),
    );
    if (placements.length === 0 ? recipe.placementId !== undefined : placement === undefined) {
      reject("invalid-desktop-recipe", "That desktop placement isn't available on this host");
    }
    const locality = placement?.locality ?? provider.locality;
    if (
      recipe.network === "allow" &&
      !desktopNetworkAllowed({ locality, placed: placement !== undefined })
    ) {
      reject("invalid-desktop-recipe", "A desktop there cannot have network access yet");
    }
    if (
      placement?.choosesMachine === true
        ? recipe.machine === undefined
        : recipe.machine !== undefined
    ) {
      reject(
        "invalid-desktop-recipe",
        placement?.choosesMachine === true
          ? "Choose which of your computers the desktop runs on"
          : "That desktop placement doesn't run on a computer you choose",
      );
    }
    // A daemon-run provider holds the person's own sign-in. Octant stores no
    // key for it, so a recipe that names one is refused rather than kept.
    if (provider.daemon === true && recipe.credentialRef !== undefined) {
      reject("invalid-desktop-recipe", "This desktop provider signs in through its own app");
    }
    // A cloud desktop runs on the person's own account: through a key Octant
    // holds, or through the placement a provider's daemon is signed in to.
    // With neither the lease service refuses every acquire, so a new recipe,
    // or one moving to this provider or placement, is refused here. A recipe
    // already on it may go without one: that is a person removing its key,
    // and it starts nothing until they enter another.
    const daemonPlacement = provider.daemon === true && placement !== undefined;
    const keyRemovedInPlace =
      saved !== undefined &&
      String(saved.providerId) === String(recipe.providerId) &&
      String(saved.placementId ?? "") === String(recipe.placementId ?? "");
    if (
      locality === "cloud" &&
      recipe.credentialRef === undefined &&
      !daemonPlacement &&
      !keyRemovedInPlace
    ) {
      reject("invalid-desktop-recipe", "A cloud desktop needs a saved key for its account");
    }
    // The host estimates every billed lease from the person's own hourly
    // figure before it starts; Octant knows no provider's price. A desktop
    // that does not bill has nothing to estimate, so it keeps no figure. A
    // recipe saved on the same provider and placement before the figure
    // existed may still be edited without one; it starts nothing until the
    // person enters it.
    const billed = placement?.billed ?? provider.billed;
    if (billed && recipe.hourlyCostUsdCents === undefined && !keyRemovedInPlace) {
      reject("invalid-desktop-recipe", "Enter what an hour of this desktop costs you");
    }
    if (!billed && recipe.hourlyCostUsdCents !== undefined) {
      reject("invalid-desktop-recipe", "Only a desktop that bills you takes a cost per hour");
    }
  }
  if (sameDesktopRecipe(saved, recipe ?? undefined)) {
    reject("invalid-lifecycle", "Project desktop recipe is already selected");
  }
}

function sameDesktopRecipe(
  left: DesktopRecipe | undefined,
  right: DesktopRecipe | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    String(left.providerId) === String(right.providerId) &&
    left.image === right.image &&
    left.screen.width === right.screen.width &&
    left.screen.height === right.screen.height &&
    String(left.credentialRef ?? "") === String(right.credentialRef ?? "") &&
    String(left.placementId ?? "") === String(right.placementId ?? "") &&
    String(left.machine?.machineId ?? "") === String(right.machine?.machineId ?? "") &&
    left.machine?.displayName === right.machine?.displayName &&
    left.network === right.network &&
    left.leaseMinutes === right.leaseMinutes &&
    left.maximumLeaseMinutes === right.maximumLeaseMinutes &&
    left.idleMinutes === right.idleMinutes &&
    left.hourlyCostUsdCents === right.hourlyCostUsdCents
  );
}

/** Whether Octant reads, seeds, and asks tasks to keep this Project's `STATUS.md`. */
export function workProjectKeepsStatusFile(
  project: Pick<Project, "type"> & {
    readonly origin?: ProjectOrigin | undefined;
    readonly statusFile?: WorkProjectStatusFile | undefined;
  },
): boolean {
  return (
    project.type === THREAD_ROUTE.folder &&
    project.origin !== "default-folder" &&
    project.statusFile === "enabled"
  );
}

const WINDOWS_DRIVE_ABSOLUTE_PATH = /^[A-Za-z]:[\\/]/;
const WINDOWS_DRIVE_ROOT_PATH = /^[A-Za-z]:[\\/]$/;
const WINDOWS_INVALID_SEGMENT_CHARS = /[<>"|?*:]/;

type ParsedFolderPath =
  | {
      readonly kind: "posix";
      readonly root: boolean;
      readonly canonical: boolean;
      readonly path: string;
    }
  | {
      readonly kind: "windows-drive";
      readonly root: boolean;
      readonly canonical: boolean;
      readonly normalized: string;
      readonly driveRelative: string;
    }
  | {
      readonly kind: "windows-unc";
      readonly root: boolean;
      readonly canonical: boolean;
      readonly normalized: string;
    };

function isCanonicalPosixSegments(segments: ReadonlyArray<string>): boolean {
  return segments.every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function isValidWindowsSegment(segment: string): boolean {
  if (segment === "" || segment === "." || segment === "..") return false;
  if (WINDOWS_INVALID_SEGMENT_CHARS.test(segment)) return false;
  if (segment.endsWith(".") || segment.endsWith(" ")) return false;
  for (let index = 0; index < segment.length; index += 1) {
    if (segment.charCodeAt(index) < 0x20) return false;
  }
  return true;
}

function parseFolderPath(value: string): ParsedFolderPath | undefined {
  if (value.length === 0 || value.includes("\0")) return undefined;

  if (WINDOWS_DRIVE_ABSOLUTE_PATH.test(value)) {
    const drive = value.slice(0, 2).toLowerCase();
    if (WINDOWS_DRIVE_ROOT_PATH.test(value)) {
      return {
        kind: "windows-drive",
        root: true,
        canonical: true,
        normalized: `${drive}/`,
        driveRelative: "",
      };
    }
    const hasTrailingSeparator = value.endsWith("/") || value.endsWith("\\");
    const rest = value.slice(3);
    const trimmedRest = hasTrailingSeparator ? rest.slice(0, -1) : rest;
    const segments = trimmedRest.split(/[\\/]/);
    if (!segments.every(isValidWindowsSegment)) return undefined;
    const driveRelative = segments.join("/").toLowerCase();
    return {
      kind: "windows-drive",
      root: false,
      canonical: !hasTrailingSeparator,
      normalized: `${drive}/${driveRelative}`,
      driveRelative,
    };
  }

  if (value.startsWith("\\\\")) {
    const hasTrailingSeparator = value.endsWith("/") || value.endsWith("\\");
    const rest = value.slice(2);
    const trimmedRest = hasTrailingSeparator ? rest.slice(0, -1) : rest;
    const segments = trimmedRest.split(/[\\/]/);
    if (segments.length < 2 || !segments.every(isValidWindowsSegment)) return undefined;
    return {
      kind: "windows-unc",
      // A UNC share (`\\server\share`) is the root of a network volume, matching
      // how `/` and `C:\` represent whole-disk roots.
      root: segments.length === 2,
      canonical: !hasTrailingSeparator,
      normalized: `//${segments.join("/").toLowerCase()}`,
    };
  }

  if (value.startsWith("/")) {
    if (value === "/") {
      return { kind: "posix", root: true, canonical: true, path: "/" };
    }
    const canonical = !value.endsWith("/") && isCanonicalPosixSegments(value.slice(1).split("/"));
    return { kind: "posix", root: false, canonical, path: value };
  }

  return undefined;
}

function sameFolderPath(left: string, right: string): boolean {
  const parsedLeft = parseFolderPath(left);
  const parsedRight = parseFolderPath(right);
  if (parsedLeft === undefined || parsedRight === undefined) return false;
  if (parsedLeft.kind === "posix" && parsedRight.kind === "posix") {
    return parsedLeft.path === parsedRight.path;
  }
  if (parsedLeft.kind !== "posix" && parsedRight.kind !== "posix") {
    return parsedLeft.kind === parsedRight.kind && parsedLeft.normalized === parsedRight.normalized;
  }
  return false;
}

/** Whether `inner` is `outer` or lies beneath it, both canonical absolute paths. */
export function folderContainsPath(outer: string, inner: string): boolean {
  const parsedOuter = parseFolderPath(outer);
  const parsedInner = parseFolderPath(inner);
  if (parsedOuter === undefined || parsedInner === undefined) return false;
  if (parsedOuter.kind === "posix" && parsedInner.kind === "posix") {
    if (parsedOuter.root) return true;
    return (
      parsedInner.path === parsedOuter.path || parsedInner.path.startsWith(`${parsedOuter.path}/`)
    );
  }
  if (parsedOuter.kind === "windows-drive" && parsedInner.kind === "windows-drive") {
    if (parsedOuter.root) return parsedInner.normalized.startsWith(parsedOuter.normalized);
    return (
      parsedInner.normalized === parsedOuter.normalized ||
      parsedInner.normalized.startsWith(`${parsedOuter.normalized}/`)
    );
  }
  if (parsedOuter.kind === "windows-unc" && parsedInner.kind === "windows-unc") {
    return (
      parsedInner.normalized === parsedOuter.normalized ||
      parsedInner.normalized.startsWith(`${parsedOuter.normalized}/`)
    );
  }
  return false;
}

export function foldersOverlap(left: string, right: string): boolean {
  return folderContainsPath(left, right) || folderContainsPath(right, left);
}

/** The extra folders alone, as the paths a launch or a driver is handed. */
export function projectExtraFolderRoots(project: {
  readonly extraFolders?: ReadonlyArray<Pick<ProjectExtraFolder, "canonicalRoot">> | undefined;
}): ReadonlyArray<string> {
  return (project.extraFolders ?? []).map((folder) => folder.canonicalRoot);
}

/**
 * What an agent is told about a Project's extra folders, or undefined when it
 * has none. The runtime only ever hears of its working directory, so without
 * this it would not know the folders it was granted exist.
 */
export function projectExtraFoldersInstructions(
  extraFolders: ReadonlyArray<string>,
): string | undefined {
  if (extraFolders.length === 0) return undefined;
  return [
    "This Project has extra folders beside its main folder (your working directory):",
    ...extraFolders.map((folder) => `- ${folder}`),
    "You may read and change files in them exactly as in the main folder, naming them by absolute path. Commands, Git and checkouts start in the main folder; the extra folders are plain folders.",
  ].join("\n");
}

/**
 * Folders the operating system or the host owns. An extra folder may not be
 * one of these, contain one, or (for the system-owned trees) sit inside one.
 */
const SYSTEM_FOLDERS = [
  "/Applications",
  "/Library",
  "/Network",
  "/System",
  "/Users",
  "/Volumes",
  "/bin",
  "/boot",
  "/cores",
  "/dev",
  "/etc",
  "/home",
  "/lib",
  "/lib64",
  "/media",
  "/mnt",
  "/opt",
  "/private",
  "/private/etc",
  "/private/tmp",
  "/private/var",
  "/proc",
  "/root",
  "/run",
  "/sbin",
  "/srv",
  "/sys",
  "/tmp",
  "/usr",
  "/var",
] as const;

/** System trees whose subfolders are never a person's working files. */
const SYSTEM_OWNED_TREES = [
  "/System",
  "/Library",
  "/bin",
  "/boot",
  "/dev",
  "/etc",
  "/private/etc",
  "/private/var/db",
  "/proc",
  "/sbin",
  "/sys",
  "/usr",
] as const;

/** Windows top-level drive folders the OS owns, normalized lowercase without drive letter. */
const WINDOWS_SYSTEM_FOLDERS = [
  "$recycle.bin",
  "program files",
  "program files (x86)",
  "programdata",
  "recovery",
  "system volume information",
  "users",
  "windows",
] as const;

/** Windows drive trees whose subfolders are never a person's working files. */
const WINDOWS_SYSTEM_OWNED_TREES = [
  "$recycle.bin",
  "program files",
  "program files (x86)",
  "programdata",
  "recovery",
  "system volume information",
  "windows",
] as const;

/**
 * Folders under home that hold credentials. Granting one, a folder inside one,
 * or a folder that contains one would hand a runtime the keys the OS profiles
 * otherwise keep out of reach, so none of them can be an extra folder.
 */
const HOME_SECRET_FOLDERS = [
  ".aws",
  ".azure",
  ".config/gcloud",
  ".config/gh",
  ".docker",
  ".gnupg",
  ".kube",
  ".password-store",
  ".ssh",
  "Library/Keychains",
] as const;

/**
 * Additional credential folders under a Windows user's home directory, aligned
 * with the `win32` home entries protected by `secretGuardPolicy.ts`.
 */
const WINDOWS_HOME_SECRET_FOLDERS = [
  "AppData/Local/1Password",
  "AppData/Local/Microsoft/Credentials",
  "AppData/Local/Microsoft/Vault",
  "AppData/Roaming/Bitwarden",
  "AppData/Roaming/GitHub CLI",
  "AppData/Roaming/Microsoft/Credentials",
  "AppData/Roaming/Microsoft/Protect",
  "AppData/Roaming/Microsoft/Vault",
  "AppData/Roaming/gcloud",
  "AppData/Roaming/gnupg",
] as const;

function isSystemFolder(parsed: ParsedFolderPath): boolean {
  if (parsed.kind === "posix") {
    return SYSTEM_FOLDERS.some((folder) => folder === parsed.path);
  }
  if (parsed.kind === "windows-drive") {
    return WINDOWS_SYSTEM_FOLDERS.some((folder) => folder === parsed.driveRelative);
  }
  return false;
}

function isInsideSystemOwnedTree(parsed: ParsedFolderPath): boolean {
  if (parsed.kind === "posix") {
    return SYSTEM_OWNED_TREES.some((tree) => folderContainsPath(tree, parsed.path));
  }
  if (parsed.kind === "windows-drive") {
    return WINDOWS_SYSTEM_OWNED_TREES.some(
      (tree) => parsed.driveRelative === tree || parsed.driveRelative.startsWith(`${tree}/`),
    );
  }
  return false;
}

function joinHomeSecretFolder(homeDirectory: string, secret: string): string {
  const parsedHome = parseFolderPath(homeDirectory);
  if (parsedHome !== undefined && parsedHome.kind !== "posix") {
    const base =
      homeDirectory.endsWith("\\") || homeDirectory.endsWith("/")
        ? homeDirectory.slice(0, -1)
        : homeDirectory;
    return `${base}\\${secret.replaceAll("/", "\\")}`;
  }
  return homeDirectory === "/" ? `/${secret}` : `${homeDirectory}/${secret}`;
}

export interface ExtraFolderJudgement {
  readonly mainRoot: string;
  readonly extraFolders: ReadonlyArray<string>;
  readonly candidate: string;
  /** The host user's home folder, canonical. */
  readonly homeDirectory: string;
  /** The person confirmed adding the home folder itself after the warning. */
  readonly homeFolderConfirmed?: boolean;
  /** The Project is Strict: the home folder is refused whatever the person confirmed. */
  readonly strict?: boolean;
}

/** The warning a person confirms before their home folder becomes an extra folder. */
export const HOME_EXTRA_FOLDER_WARNING =
  "Adding your home folder lets this Project's threads read and change every file in it below Full access, beyond this Project's own folders. Folders that hold keys and credentials (.ssh, .aws, .gnupg, Library/Keychains and the rest) stay protected.";

/** Whether this folder is the host user's home folder, which needs the person's confirmation. */
export function extraFolderIsHome(candidate: string, homeDirectory: string): boolean {
  return sameFolderPath(candidate, homeDirectory);
}

/**
 * Why a folder cannot be added to a Project beside its main folder, or
 * undefined when it can. The candidate is the canonical path the folder picker
 * resolved, so the comparisons here are exact on POSIX and case/separator-insensitive
 * on Windows.
 */
export function extraFolderRefusal(input: ExtraFolderJudgement): string | undefined {
  const { candidate, homeDirectory } = input;
  const parsedCandidate = parseFolderPath(candidate);
  if (parsedCandidate === undefined || !parsedCandidate.canonical || parsedCandidate.root) {
    return "Choose a folder, not the whole disk.";
  }
  const home = extraFolderIsHome(candidate, homeDirectory);
  if (!home && folderContainsPath(candidate, homeDirectory)) {
    return "Choose your home folder or a folder inside it, not one above it.";
  }
  // Strict restores the limit the warning lifted: the home folder itself is
  // never an extra folder there, confirmed or not.
  if (home && input.strict === true) {
    return "Strict keeps your home folder out of a Project. Choose a folder inside it.";
  }
  if (home && input.homeFolderConfirmed !== true) {
    return "Adding your home folder needs your confirmation.";
  }
  if (isSystemFolder(parsedCandidate)) {
    return "A system folder cannot be added to a Project.";
  }
  if (isInsideSystemOwnedTree(parsedCandidate)) {
    return "A folder the system owns cannot be added to a Project.";
  }
  // The home folder holds the credential folders below; they stay protected
  // because every confined launch denies them after its folder grants.
  const parsedHome = parseFolderPath(homeDirectory);
  const homeSecrets: ReadonlyArray<string> =
    parsedHome !== undefined && parsedHome.kind !== "posix"
      ? [...HOME_SECRET_FOLDERS, ...WINDOWS_HOME_SECRET_FOLDERS]
      : HOME_SECRET_FOLDERS;
  if (
    !home &&
    homeSecrets.some((secret) =>
      foldersOverlap(joinHomeSecretFolder(homeDirectory, secret), candidate),
    )
  ) {
    return "A folder that holds keys or credentials cannot be added to a Project.";
  }
  // The confirmed home folder may hold the main folder and the other extra
  // folders: it is the one folder a person asks for knowing it holds them all.
  const sameAsMain = sameFolderPath(candidate, input.mainRoot);
  if (sameAsMain || (!home && foldersOverlap(input.mainRoot, candidate))) {
    return sameAsMain
      ? "That folder is already the Project's main folder."
      : "That folder overlaps the Project's main folder.";
  }
  const existing = input.extraFolders.find((folder) =>
    home ? sameFolderPath(folder, candidate) : foldersOverlap(folder, candidate),
  );
  if (existing !== undefined) {
    return sameFolderPath(existing, candidate)
      ? "That folder is already in the Project."
      : "That folder overlaps another folder in the Project.";
  }
  if (input.extraFolders.length >= MAX_PROJECT_EXTRA_FOLDERS) {
    return `A Project can have at most ${MAX_PROJECT_EXTRA_FOLDERS} extra folders.`;
  }
  return undefined;
}

export interface AddProjectExtraFolderInput {
  readonly canonicalRoot: string;
  readonly actor: ProjectActor;
  readonly addedAt: UtcTimestamp;
  readonly homeDirectory: string;
  readonly homeFolderConfirmed?: boolean;
  readonly strict?: boolean;
}

/** Adds a folder a person picked to a bound Project beside its main folder. */
export function addProjectExtraFolder(
  project: Project,
  input: AddProjectExtraFolderInput,
): { readonly project: BoundProject; readonly folder: ProjectExtraFolder } {
  if (project.type === THREAD_ROUTE.text) {
    reject("binding-not-allowed", "This Project has no folder");
  }
  if (project.lifecycle === "archived") {
    reject("invalid-lifecycle", "Archived Projects are read-only");
  }
  const existing = project.extraFolders ?? [];
  const refusal = extraFolderRefusal({
    mainRoot: project.binding.canonicalRoot,
    extraFolders: existing.map((folder) => folder.canonicalRoot),
    candidate: input.canonicalRoot,
    homeDirectory: input.homeDirectory,
    ...(input.homeFolderConfirmed === true ? { homeFolderConfirmed: true } : {}),
    ...(input.strict === true ? { strict: true } : {}),
  });
  if (refusal !== undefined) reject("extra-folder-refused", refusal);
  const folder: ProjectExtraFolder = {
    canonicalRoot: input.canonicalRoot,
    addedBy: input.actor,
    addedAt: input.addedAt,
    addedRevision: nextVersion(project),
  };
  return {
    project: {
      ...project,
      extraFolders: [...existing, folder],
      version: nextVersion(project),
      updatedAt: input.addedAt,
    },
    folder,
  };
}

/** Removes one extra folder; the main folder is changed only by relinking. */
export function removeProjectExtraFolder(
  project: Project,
  canonicalRoot: string,
  updatedAt: UtcTimestamp,
): BoundProject {
  if (project.type === THREAD_ROUTE.text) {
    reject("binding-not-allowed", "This Project has no folder");
  }
  if (project.lifecycle === "archived") {
    reject("invalid-lifecycle", "Archived Projects are read-only");
  }
  const existing = project.extraFolders ?? [];
  if (!existing.some((folder) => sameFolderPath(folder.canonicalRoot, canonicalRoot))) {
    reject(
      "extra-folder-refused",
      sameFolderPath(canonicalRoot, project.binding.canonicalRoot)
        ? "The main folder cannot be removed; relink the Project to change it"
        : "That folder is not one of the Project's extra folders",
    );
  }
  const remaining = existing.filter(
    (folder) => !sameFolderPath(folder.canonicalRoot, canonicalRoot),
  );
  const { extraFolders: _replaced, ...rest } = project;
  return {
    ...rest,
    ...(remaining.length === 0 ? {} : { extraFolders: remaining }),
    version: nextVersion(project),
    updatedAt,
  };
}

export function changeProjectLifecycle(
  project: Project,
  lifecycle: ProjectLifecycle,
  updatedAt: UtcTimestamp,
): Project {
  if (project.lifecycle === lifecycle) {
    reject("invalid-lifecycle", `Project is already ${lifecycle}`);
  }
  return { ...project, lifecycle, version: nextVersion(project), updatedAt };
}

export interface RelinkProjectInput {
  readonly previousBindingRevision: number;
  readonly binding: CanonicalProjectBinding;
  readonly revisionId: BindingRevisionId;
  readonly actor: ProjectActor;
  readonly changedAt: UtcTimestamp;
}

export function relinkProject(project: Project, input: RelinkProjectInput): BoundProject {
  if (project.type === THREAD_ROUTE.text) {
    reject("relink-not-allowed", "This Project has no folder to relink");
  }
  const currentRevision = project.bindingHistory.at(-1);
  if (
    currentRevision === undefined ||
    currentRevision.currentBinding.canonicalRoot !== project.binding.canonicalRoot
  ) {
    reject("binding-revision-conflict", "Project binding history does not match its binding");
  }
  if (currentRevision.revision !== input.previousBindingRevision) {
    reject("binding-revision-conflict", "Project binding revision has changed");
  }
  if (input.binding.canonicalRoot === project.binding.canonicalRoot) {
    reject("binding-unchanged", "Replacement root must differ from the current root");
  }
  // The extra folders were judged against the old main folder; a new one that
  // overlaps any of them would grant the same files twice under two roles.
  const overlapping = (project.extraFolders ?? []).find((folder) =>
    foldersOverlap(folder.canonicalRoot, input.binding.canonicalRoot),
  );
  if (overlapping !== undefined) {
    reject(
      "extra-folder-refused",
      "The new main folder overlaps one of the Project's extra folders; remove that folder first",
    );
  }
  const revision = {
    revisionId: input.revisionId,
    revision: currentRevision.revision + 1,
    previousBinding: project.binding,
    currentBinding: input.binding,
    actor: input.actor,
    changedAt: input.changedAt,
  };
  // A scratch folder relinked elsewhere is bound to a folder the person chose,
  // which the host must never remove, so the scratch mark goes as on promotion.
  const { origin, ...rest } = project;
  return {
    ...rest,
    ...(origin === undefined || origin === "scratch" ? {} : { origin }),
    binding: input.binding,
    bindingHistory: [...project.bindingHistory, revision],
    version: nextVersion(project),
    updatedAt: input.changedAt,
  };
}

export function rankBetween(left?: ProjectRank, right?: ProjectRank): ProjectRank {
  if (right === undefined) {
    if (left === undefined) return decodeProjectRank("0/1");
    const leftValue = parseRank(left);
    return normalizeRank(leftValue.numerator + leftValue.denominator, leftValue.denominator);
  }
  if (left === undefined) {
    const rightValue = parseRank(right);
    return normalizeRank(rightValue.numerator - rightValue.denominator, rightValue.denominator);
  }
  const leftValue = parseRank(left);
  const rightValue = parseRank(right);
  if (compareRank(left, right) >= 0) {
    reject("invalid-rank", "Project rank neighbors must be strictly ascending");
  }
  return normalizeRank(
    leftValue.numerator + rightValue.numerator,
    leftValue.denominator + rightValue.denominator,
  );
}

export function compareProjectOrder(left: Project, right: Project): number {
  if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
  const rankComparison = compareRank(left.rank, right.rank);
  if (rankComparison !== 0) return rankComparison;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

export interface MoveProjectInput {
  readonly pinned: boolean;
  readonly beforeProject?: Project;
  readonly afterProject?: Project;
  readonly updatedAt: UtcTimestamp;
}

function validateMoveNeighbor(
  current: Project,
  neighbor: Project | undefined,
  pinned: boolean,
): void {
  if (neighbor === undefined) return;
  if (neighbor.id === current.id) reject("invalid-neighbor", "A Project cannot neighbor itself");
  if (neighbor.type !== current.type) {
    reject("invalid-neighbor", "Move neighbors must belong to the same mode");
  }
  if (neighbor.lifecycle !== current.lifecycle) {
    reject("invalid-neighbor", "Move neighbors must have the same lifecycle");
  }
  if (neighbor.pinned !== pinned) {
    reject("invalid-neighbor", "Move neighbors must belong to the requested pin lane");
  }
}

export function moveProject(project: Project, input: MoveProjectInput): Project {
  validateMoveNeighbor(project, input.beforeProject, input.pinned);
  validateMoveNeighbor(project, input.afterProject, input.pinned);
  if (
    input.beforeProject !== undefined &&
    input.afterProject !== undefined &&
    input.beforeProject.id === input.afterProject.id
  ) {
    reject("invalid-neighbor", "Move neighbors must be distinct");
  }
  const rank = rankBetween(input.beforeProject?.rank, input.afterProject?.rank);
  return {
    ...project,
    pinned: input.pinned,
    rank,
    version: nextVersion(project),
    updatedAt: input.updatedAt,
  };
}
