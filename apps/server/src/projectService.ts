import { PROJECT_CREATION, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { redactHostSecrets } from "./process/secretRedaction";
import { sameGithubProfile, type ProjectGithubAccounts } from "./github/projectGithubAccounts";
import { isRoutineHostScope } from "./routineHostScope";
import { approvedWorkingFolderChoices } from "./approvedWorkingFolders";
import {
  ActorId,
  AggregateVersion,
  BindingRevisionId,
  CorrelationId,
  EventId,
  UtcTimestamp,
  decodeMemoryCommand,
  decodeMemoryCommandResult,
  decodeProjectBootstrap,
  decodeDesktopCredentialRef,
  decodeProjectCommand,
  decodeProjectCommandResult,
  decodeProjectFailure,
  decodeProjectId,
  decodeProjectMemoryView,
  type ActiveMemoryEntry,
  type AgentAuthoredMemoryProvenance,
  type BoundProject,
  type CheckoutProject,
  type ConnectedGitHubRepository,
  type GithubProfileRef,
  type ProjectGithubLogins,
  type DesktopCredentialRef,
  type DesktopRecipe,
  type LeasableDesktopProvider,
  type MemoryCommand,
  type MemoryCommandResult,
  type MemoryEntry,
  type Project,
  type ProjectActor,
  type ProjectBootstrap,
  type ProjectCommandResult,
  type ProjectFailure,
  type ProjectId,
  type ProjectMemoryView,
  type ProjectSummary,
  type ProjectType,
  type EventActor,
  type PermissionPersistence,
  type WindowId,
} from "@octant/contracts";
import {
  ProjectPolicyRejected,
  activePaneContext,
  windowAdmitsProject,
  MemoryPolicyRejected,
  addProjectExtraFolder,
  extraFolderIsHome,
  extraFolderRefusal,
  HOME_EXTRA_FOLDER_WARNING,
  removeProjectExtraFolder,
  changeProjectLifecycle,
  changeCodeProjectAccess,
  changeCodeProjectActions,
  changeWorkProjectActions,
  changeWorkProjectDeveloperTools,
  changeCodeProjectPermissionMode,
  changeWorkProjectPermissionMode,
  changeWorkProjectAutoReviewer,
  changeCodeProjectAutoReviewer,
  changeCodeProjectDesktopRecipe,
  changeWorkProjectDesktopRecipe,
  changeProjectNewThreadWorkspace,
  changeCodeProjectGithubProfile,
  changeCodeProjectAgentDefaultBranchPush,
  changeCodeProjectIssueUpdates,
  changeCodeProjectAgentMerge,
  changeCodeProjectOwnToolchain,
  changeCodeProjectAgentPullRequestComments,
  changeCodeProjectPullRequestBackgroundRefresh,
  changeCodeProjectDelegatedCode,
  changeProjectAgentMemoryWrites,
  changeProjectAccessLimit,
  changeProjectCrossProjectThreadReads,
  changeProjectImageGenerationChoice,
  changeProjectColor,
  changeProjectProviderPolicy,
  changeProjectNativeProviders,
  changeProjectBrandKit,
  changeProjectDesignSystem,
  changeProjectLinearTarget,
  changeWorkProjectStatusFile,
  createMemoryEntry,
  createProject,
  defaultShellSettings,
  enabledModes,
  moveProject,
  promoteScratchProject,
  rankBetween,
  retractMemoryEntry,
  relinkProject,
  renameProject,
  supersedeMemoryEntry,
  transferMemoryEntry,
  workProjectKeepsStatusFile,
} from "@octant/domain";
import { guardrailLowered } from "@octant/domain/guardrail-policy";
import {
  decodeGuardrailLevelLowered,
  GUARDRAIL_LEVEL_LOWERED,
} from "@octant/contracts/guardrail-lowering";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { Schema } from "effect";
import { realpathSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { BindingReceiptError, type BindingReceiptStorePort } from "./bindingReceiptStore";
import { defaultFolderProjectRoot, effectiveDefaultFolder } from "./defaultFolder";
import { isWorkStatusDate } from "@octant/domain/work-project-status-policy";
import type { WorkStatusDate } from "@octant/contracts/work-project-status";
import {
  ConcurrencyConflict,
  JournalWriteFailed,
  persistenceFailureMessage,
} from "./persistence/journalErrors";
import type { PersistenceService } from "./persistence/persistenceService";
import { ProjectionApplicationFailed } from "./persistence/projection";
import type { ProjectRootPort } from "./projectRootPort";
import type { DesktopRecipeKeys } from "./computerUse/desktopRecipeKeys";
import { OCTANT_LOCAL_ACTOR_ID } from "./shellService";
import {
  initializeGitRepository,
  type InitializeGitRepositoryResult,
} from "./checkout/initializeGitRepository";
import type { ScratchFolderPort } from "./scratchFolders";

const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeBindingRevisionId = Schema.decodeUnknownSync(BindingRevisionId);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

interface ProjectExecutionOptions {
  readonly actsAsHostPerson?: boolean;
  readonly admissionCurrent?: () => boolean;
}

export interface ProjectServiceApi {
  readonly githubLogins?: (
    projectId: ProjectId,
    signal: AbortSignal,
  ) => Promise<ProjectGithubLogins>;
  readonly bootstrap: (authenticatedWindowId: WindowId) => Promise<ProjectBootstrap>;
  readonly search: (query: string) => Promise<ReadonlyArray<ProjectSummary>>;
  /**
   * `actor` is who asked, as the route resolved it from the authenticated
   * principal; absent means the person at this host. It names the journaled
   * event. What a Project records about its own history (who bound a folder,
   * who wrote a memory entry) stays the person, whose acts a paired device's are.
   */
  readonly executeProject: (
    authenticatedWindowId: WindowId,
    command: unknown,
    actor?: EventActor,
    options?: ProjectExecutionOptions,
  ) => Promise<ProjectCommandResult>;
  readonly memory: (projectId: unknown) => Promise<ProjectMemoryView>;
  readonly executeMemory: (command: unknown, actor?: EventActor) => Promise<MemoryCommandResult>;
}

/** The memory commands an agent may propose; transfer between Projects stays the person's. */
export type AgentMemoryCommand = Exclude<MemoryCommand, { readonly kind: "transfer-memory-entry" }>;

/**
 * What a checkout Project's remotes say about its GitHub repository: the one
 * repository they name, or, when they name several on one host (a fork's
 * `origin` and `upstream`), only that host.
 */
export interface CodeProjectRepositoryObservation {
  readonly connectedRepository?: ConnectedGitHubRepository;
  readonly repositoryHost?: string;
}

export interface ProjectServiceOptions {
  readonly githubAccounts?: Pick<ProjectGithubAccounts, "choices">;
  readonly persistence: PersistenceService;
  readonly bindingReceiptStore: Pick<BindingReceiptStorePort, "consume" | "issue">;
  readonly projectRootPort: Pick<ProjectRootPort, "validate">;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly now?: () => number;
  /** Server-owned, credential-free GitHub identity observation for checkout Projects. */
  readonly observeCodeProjectRepository?: (
    canonicalRoot: string,
  ) => Promise<CodeProjectRepositoryObservation | undefined>;
  /**
   * Optional Git initializer used when create-code-project sets initializeGit.
   * Tests inject a fake; production uses initializeGitRepository.
   */
  readonly initializeGitRepository?: (
    canonicalRoot: string,
  ) => Promise<InitializeGitRepositoryResult>;
  /**
   * The folder in effect for threads started without a Project. Read per
   * command, not at construction, so a settings change applies to the next
   * ensure without a restart.
   */
  readonly defaultFolder?: () => string;
  /** Creates a directory and its parents; a directory that exists is fine. */
  readonly ensureDirectory?: (path: string) => Promise<void>;
  /**
   * Seeds `STATUS.md` when a folder Project opts into a status file. Runs after
   * the setting is journaled; a folder that refuses the file still has the
   * setting, and the next task seeds again. Octant writes nothing else there.
   */
  readonly seedWorkProjectStatusFile?: (
    canonicalRoot: string,
    projectName: string,
    today: WorkStatusDate,
  ) => Promise<void>;
  /**
   * The desktop providers this host offers for leasing now. A recipe may name
   * only one of them; absent means none, so every recipe but a removal is
   * refused.
   */
  readonly offeredDesktopProviders?: () => ReadonlyArray<LeasableDesktopProvider>;
  /**
   * Where a cloud recipe's key is kept: the credential broker's
   * desktop-provider namespace. Absent on a host without a broker, where an
   * entered key is refused and nothing is journaled.
   */
  readonly desktopRecipeKeys?: Pick<DesktopRecipeKeys, "save" | "discard" | "retire">;
  /** The host user's home folder, canonical; an extra folder is judged against it. */
  readonly homeDirectory?: () => string;
  /** The Project's Strict, read as a folder is added; absent reads Strict. */
  readonly resolveProjectStrict?: (projectId: string) => boolean;
  /**
   * Where this host makes scratch folders, and making one. Absent on a host
   * without them, where No project is refused.
   */
  readonly scratchFolders?: ScratchFolderPort;
  /** Work's Strict default in Settings, read as a scratch Project is made; absent reads Strict. */
  readonly resolveWorkStrictDefault?: () => boolean;
}

/** What the host names the Project it provisions under the default folder. */
export const DEFAULT_FOLDER_PROJECT_NAME = "Octant folder";

export class ProjectServiceError extends Error {
  override readonly name = "ProjectServiceError";
  constructor(readonly failure: ProjectFailure) {
    super(failure.message);
  }
}

/**
 * How long one bootstrap answers every reader. A bootstrap is a realpath and
 * a stat per bound Project, and every authority read asks for one: the
 * navigation tick, the pull-request join, the checkout-root authority, and
 * the environment read all fire together on a thread switch, so the same
 * stats ran three to five times within a second and contended with the git
 * processes those readers spawn next. A Project or memory command drops the
 * memo, so a relink, archive, or memory edit shows on the very next read.
 */
const BOOTSTRAP_MAX_AGE_MS = 1_000;

/**
 * Who a Project record says did it. A paired device's change names the device,
 * as the event that carries the record does; every other caller is the person
 * at this host, which is what these records said before a device could act.
 */
function personNamedBy(eventActor: EventActor | undefined): ProjectActor {
  return eventActor?.kind === "remote-device"
    ? { kind: "remote-device", actorId: eventActor.actorId, deviceId: eventActor.deviceId }
    : { kind: "local-user", actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID) };
}

export class ProjectService implements ProjectServiceApi {
  readonly #persistence: PersistenceService;
  readonly #receipts: Pick<BindingReceiptStorePort, "consume" | "issue">;
  readonly #roots: Pick<ProjectRootPort, "validate">;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #now: () => number;
  readonly #githubAccounts: ProjectServiceOptions["githubAccounts"];
  readonly #observeCodeProjectRepository:
    | ((canonicalRoot: string) => Promise<CodeProjectRepositoryObservation | undefined>)
    | undefined;
  readonly #initializeGitRepository: NonNullable<ProjectServiceOptions["initializeGitRepository"]>;
  readonly #defaultFolder: () => string;
  readonly #ensureDirectory: (path: string) => Promise<void>;
  readonly #seedWorkProjectStatusFile: ProjectServiceOptions["seedWorkProjectStatusFile"];
  readonly #offeredDesktopProviders: () => ReadonlyArray<LeasableDesktopProvider>;
  readonly #desktopRecipeKeys: ProjectServiceOptions["desktopRecipeKeys"];
  readonly #homeDirectory: () => string;
  readonly #resolveProjectStrict: (projectId: string) => boolean;
  readonly #scratchFolders: ScratchFolderPort | undefined;
  readonly #resolveWorkStrictDefault: () => boolean;
  readonly #archiveListeners = new Set<
    (project: Extract<Project, { readonly type: typeof THREAD_ROUTE.folder }>) => void
  >();
  readonly #projectArchiveListeners = new Set<(project: BoundProject) => void>();
  readonly #accessLimitListeners = new Set<
    (project: BoundProject, actor: EventActor | undefined) => void
  >();
  readonly #githubProfileListeners = new Set<
    (projectId: ProjectId, profile: GithubProfileRef | undefined) => void
  >();
  #bootstrapMemo:
    | { readonly computedAtMs: number; readonly bootstrap: Promise<ProjectBootstrap> }
    | undefined;

  constructor(options: ProjectServiceOptions) {
    this.#persistence = options.persistence;
    this.#receipts = options.bindingReceiptStore;
    this.#roots = options.projectRootPort;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    this.#now = options.now ?? Date.now;
    this.#githubAccounts = options.githubAccounts;
    this.#observeCodeProjectRepository = options.observeCodeProjectRepository;
    this.#initializeGitRepository = options.initializeGitRepository ?? initializeGitRepository;
    this.#defaultFolder =
      options.defaultFolder ??
      (() =>
        effectiveDefaultFolder(
          this.#persistence.readShellSettings()?.settings ?? defaultShellSettings(),
        ));
    this.#ensureDirectory =
      options.ensureDirectory ??
      (async (path) => {
        await mkdir(path, { recursive: true });
      });
    this.#seedWorkProjectStatusFile = options.seedWorkProjectStatusFile;
    this.#offeredDesktopProviders = options.offeredDesktopProviders ?? (() => []);
    this.#desktopRecipeKeys = options.desktopRecipeKeys;
    this.#homeDirectory = options.homeDirectory ?? (() => realpathSync(homedir()));
    this.#resolveProjectStrict = options.resolveProjectStrict ?? (() => true);
    this.#scratchFolders = options.scratchFolders;
    this.#resolveWorkStrictDefault = options.resolveWorkStrictDefault ?? (() => true);
  }

  hasActiveProject(projectId: ProjectId, requiredType: ProjectType): boolean {
    try {
      const project = this.#persistence.readProject(projectId);
      return project?.lifecycle === "active" && project.type === requiredType;
    } catch {
      return false;
    }
  }

  /**
   * Registers a server-internal observer for a folder Project archive. The
   * Project transition has already committed when observers run, so they may
   * reconcile dependent, rebuildable projections without granting renderer
   * authority or mutating the Project transition itself.
   */
  onWorkProjectArchived(
    listener: (project: Extract<Project, { readonly type: typeof THREAD_ROUTE.folder }>) => void,
  ): () => void {
    this.#archiveListeners.add(listener);
    return () => this.#archiveListeners.delete(listener);
  }

  /**
   * Registers a server-internal observer for any Work or Code Project archive.
   * The Project transition has already committed when observers run.
   */
  onProjectArchived(listener: (project: BoundProject) => void): () => void {
    this.#projectArchiveListeners.add(listener);
    return () => this.#projectArchiveListeners.delete(listener);
  }

  /**
   * Registers a server-internal observer for a Project's highest access level.
   * The limit has already committed when it runs, and every turn reads the
   * limit again as it starts, so an observer only brings the threads' own
   * levels in line with it.
   */
  onAccessLimitChanged(
    listener: (project: BoundProject, actor: EventActor | undefined) => void,
  ): () => void {
    this.#accessLimitListeners.add(listener);
    return () => this.#accessLimitListeners.delete(listener);
  }

  /** Invalidate observations made as the previous viewer as soon as the change commits. */
  onGithubProfileChanged(
    listener: (projectId: ProjectId, profile: GithubProfileRef | undefined) => void,
  ): () => void {
    this.#githubProfileListeners.add(listener);
    return () => this.#githubProfileListeners.delete(listener);
  }

  /** Read one live binding without bootstrapping the catalog or observing any repositories. */
  async validatedCodeRoot(projectId: ProjectId, signal: AbortSignal): Promise<string | undefined> {
    if (signal.aborted) return undefined;
    this.#assertReady();
    const project = this.#persistence.readProject(projectId);
    if (project?.type !== THREAD_ROUTE.checkout || project.lifecycle !== "active") return undefined;
    const root = project.binding.canonicalRoot;
    const binding = await this.#roots
      .validate(THREAD_ROUTE.checkout, root, signal)
      .catch(() => undefined);
    return !signal.aborted && binding?.canonicalRoot === root ? root : undefined;
  }

  async githubLogins(
    projectId: ProjectId,
    signal: AbortSignal,
    requested?: GithubProfileRef,
  ): Promise<ProjectGithubLogins> {
    this.#assertReady();
    this.#assertModeEnabled(THREAD_ROUTE.checkout);
    const project = this.#persistence.readProject(projectId);
    const root = await this.validatedCodeRoot(projectId, signal);
    if (
      project?.type !== THREAD_ROUTE.checkout ||
      project.origin === "scratch" ||
      !root ||
      !this.#githubAccounts
    ) {
      throw new ProjectServiceError({
        category: "unavailable",
        message: "This Project is unavailable.",
      });
    }
    const repository = (await this.#observeCodeProjectRepository?.(root))?.connectedRepository;
    if (signal.aborted || this.#persistence.readProject(projectId)?.version !== project.version)
      throw this.#unavailable();
    const choices = await this.#githubAccounts.choices(
      repository,
      project.githubProfile,
      signal,
      requested,
    );
    this.#assertExpectedVersion(this.#persistence.readProject(projectId), project.version);
    return choices;
  }

  async bootstrap(_authenticatedWindowId: WindowId): Promise<ProjectBootstrap> {
    this.#assertReady();
    const nowMs = this.#now();
    const memo = this.#bootstrapMemo;
    if (memo !== undefined && nowMs - memo.computedAtMs < BOOTSTRAP_MAX_AGE_MS) {
      return memo.bootstrap;
    }
    const bootstrap = this.#computeBootstrap();
    this.#bootstrapMemo = { computedAtMs: nowMs, bootstrap };
    bootstrap.catch(() => {
      if (this.#bootstrapMemo?.bootstrap === bootstrap) this.#bootstrapMemo = undefined;
    });
    return bootstrap;
  }

  async #computeBootstrap(): Promise<ProjectBootstrap> {
    try {
      const projects = this.#persistence.readProjects();
      const availability = await Promise.all(
        projects
          .filter((project): project is BoundProject => project.type !== THREAD_ROUTE.text)
          .map(async (project) => {
            const observedAt = decodeTimestamp(this.#clock());
            try {
              const binding = await this.#roots.validate(
                project.type,
                project.binding.canonicalRoot,
              );
              if (binding.canonicalRoot !== project.binding.canonicalRoot)
                throw new Error("changed");
              return { projectId: project.id, status: "available" as const, observedAt };
            } catch {
              return {
                projectId: project.id,
                status: "unavailable" as const,
                reason: "Relink required.",
                observedAt,
              };
            }
          }),
      );
      const repositories = new Map<string, Promise<CodeProjectRepositoryObservation | undefined>>();
      const summaries = await Promise.all(
        projects.map(async (project) => {
          const summary = toSummary(project);
          if (
            project.type !== THREAD_ROUTE.checkout ||
            project.origin === "scratch" ||
            project.lifecycle !== "active" ||
            this.#observeCodeProjectRepository === undefined
          ) {
            return summary;
          }
          try {
            const root = project.binding.canonicalRoot;
            let observation = repositories.get(root);
            if (observation === undefined) {
              observation = this.#observeCodeProjectRepository(root);
              repositories.set(root, observation);
            }
            const observed = await observation;
            if (observed?.connectedRepository !== undefined) {
              return { ...summary, connectedRepository: observed.connectedRepository };
            }
            return observed?.repositoryHost === undefined
              ? summary
              : { ...summary, repositoryHost: observed.repositoryHost };
          } catch {
            // Repository observation is optional and read-only. A failed or
            // ambiguous remote must not make an otherwise usable Project fail.
            return summary;
          }
        }),
      );
      return decodeProjectBootstrap({
        active: summaries.filter((project) => project.lifecycle === "active"),
        archived: summaries.filter((project) => project.lifecycle === "archived"),
        availability,
        memory: projects.map((project) => this.#persistence.readProjectMemory(project.id)),
      });
    } catch (error) {
      if (error instanceof ProjectServiceError) throw error;
      throw this.#unavailable();
    }
  }

  async search(query: string): Promise<ReadonlyArray<ProjectSummary>> {
    this.#assertReady();
    try {
      return this.#persistence.searchProjects(query.trim().toLowerCase()).map(toSummary);
    } catch {
      throw this.#unavailable();
    }
  }

  async memory(input: unknown): Promise<ProjectMemoryView> {
    let projectId: ProjectId;
    try {
      projectId = decodeProjectId(input);
    } catch {
      throw new ProjectServiceError({ category: "invalid", message: "Project ID is invalid." });
    }
    this.#assertReady();
    try {
      if (this.#persistence.readProject(projectId) === undefined) {
        throw new ProjectServiceError({
          category: "not-found",
          message: "Project was not found.",
        });
      }
      return decodeProjectMemoryView(this.#persistence.readProjectMemory(projectId));
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  async executeMemory(input: unknown, actor?: EventActor): Promise<MemoryCommandResult> {
    try {
      return await this.#executeMemory(input, undefined, actor);
    } finally {
      this.#bootstrapMemo = undefined;
    }
  }

  /**
   * Applies a memory change a thread's agent asked for, marking the entry with
   * the thread it came from: one the person at a window approved, or one the
   * thread's level or the Project's setting accepts with nobody asked, which
   * the origin then says. Only the host's own memory tool path calls it; no
   * route accepts agent provenance. The Project, mode, lifecycle, and version
   * checks are the person's own.
   */
  async executeAgentMemory(
    command: AgentMemoryCommand,
    origin: AgentAuthoredMemoryProvenance,
    /** The person who approved it, as the route resolved them. */
    actor?: EventActor,
  ): Promise<MemoryCommandResult> {
    try {
      return await this.#executeMemory(command, origin, actor);
    } finally {
      this.#bootstrapMemo = undefined;
    }
  }

  async #executeMemory(
    input: unknown,
    agentOrigin: AgentAuthoredMemoryProvenance | undefined,
    eventActor?: EventActor,
  ): Promise<MemoryCommandResult> {
    let command: ReturnType<typeof decodeMemoryCommand>;
    try {
      command = decodeMemoryCommand(input);
    } catch {
      throw new ProjectServiceError({
        category: "invalid",
        message: "Memory command is invalid.",
      });
    }
    if (agentOrigin !== undefined && command.kind === "transfer-memory-entry") {
      throw new ProjectServiceError({
        category: "invalid",
        message: "Memory command is invalid.",
      });
    }
    this.#assertReady();
    try {
      const destinationProjectId =
        command.kind === "transfer-memory-entry" ? command.destinationProjectId : command.projectId;
      const destination = this.#persistence.readProject(destinationProjectId);
      if (destination === undefined) {
        throw new ProjectServiceError({
          category: "not-found",
          message: "Project was not found.",
        });
      }
      this.#assertModeEnabled(destination.type);
      if (destination.lifecycle !== "active") {
        throw new ProjectServiceError({
          category: "invalid",
          message: "Archived Projects are read-only.",
        });
      }
      const destinationMemory = this.#persistence.readProjectMemory(destinationProjectId);
      this.#assertMemoryExpectedVersion(destinationMemory, command.expectedVersion);
      const timestamp = decodeTimestamp(this.#clock());
      const actor = personNamedBy(eventActor);
      let result: MemoryCommandResult;
      let eventName: string;
      let payload: unknown;
      let resultEntryId;

      if (command.kind === "create-memory-entry") {
        this.#assertNewMemoryEntryId(destinationProjectId, command.entryId);
        const entry = createMemoryEntry({
          id: command.entryId,
          projectId: command.projectId,
          kind: command.memoryKind,
          content: command.content,
          actor,
          createdAt: timestamp,
          expectedVersion: command.expectedVersion,
          ...(agentOrigin === undefined ? {} : { agentOrigin }),
        });
        result = { kind: "memory-entry-created", entry };
        eventName = "memory.entry-created@1";
        payload = { entry };
        resultEntryId = entry.id;
      } else if (command.kind === "supersede-memory-entry") {
        const previous = this.#requireMemoryEntry(command.projectId, command.entryId);
        this.#assertNewMemoryEntryId(command.projectId, command.successorEntryId);
        const changed = supersedeMemoryEntry(previous, {
          successorEntryId: command.successorEntryId,
          content: command.content,
          actor,
          supersededAt: timestamp,
          expectedVersion: command.expectedVersion,
          ...(agentOrigin === undefined ? {} : { agentOrigin }),
        });
        result = { kind: "memory-entry-superseded", ...changed };
        eventName = "memory.entry-superseded@1";
        payload = changed;
        resultEntryId = changed.entry.id;
      } else if (command.kind === "retract-memory-entry") {
        const current = this.#requireMemoryEntry(command.projectId, command.entryId);
        const entry = retractMemoryEntry(current, {
          reason: command.reason,
          actor,
          retractedAt: timestamp,
          expectedVersion: command.expectedVersion,
          ...(agentOrigin === undefined ? {} : { agentOrigin }),
        });
        result = { kind: "memory-entry-retracted", entry };
        eventName = "memory.entry-retracted@1";
        payload = { entry };
        resultEntryId = entry.id;
      } else {
        const sourceProject = this.#persistence.readProject(command.sourceProjectId);
        if (sourceProject === undefined) {
          throw new ProjectServiceError({
            category: "not-found",
            message: "Source Project was not found.",
          });
        }
        this.#assertModeEnabled(sourceProject.type);
        const source = this.#requireMemoryEntry(command.sourceProjectId, command.sourceEntryId);
        this.#assertNewMemoryEntryId(command.destinationProjectId, command.destinationEntryId);
        const entry = transferMemoryEntry(source, {
          destinationProjectId: command.destinationProjectId,
          destinationEntryId: command.destinationEntryId,
          actor,
          transferredAt: timestamp,
          expectedVersion: command.expectedVersion,
        });
        result = { kind: "memory-entry-transferred", entry };
        eventName = "memory.entry-transferred@1";
        payload = { entry };
        resultEntryId = entry.id;
      }

      this.#persistence.journal.append({
        aggregate: { aggregateType: "project-memory", aggregateId: destinationProjectId },
        expectedVersion: command.expectedVersion,
        events: [this.#pendingEvent(eventName, payload, eventActor)],
      });
      const authoritative = this.#persistence.readMemoryEntry(destinationProjectId, resultEntryId);
      if (authoritative === undefined || authoritative.version !== command.expectedVersion + 1) {
        throw this.#unavailable();
      }
      if (result.kind === "memory-entry-superseded") {
        const previous = this.#persistence.readMemoryEntry(
          destinationProjectId,
          result.previousEntry.id,
        );
        if (previous?.status !== "superseded" || authoritative.status !== "active") {
          throw this.#unavailable();
        }
        return decodeMemoryCommandResult({
          kind: result.kind,
          previousEntry: previous,
          entry: authoritative,
        });
      }
      return decodeMemoryCommandResult({ kind: result.kind, entry: authoritative });
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /** The owner route supplies verified host facts; this path needs no window. */
  changeOwnerPosture(input: {
    readonly projectId: ProjectId;
    readonly expectedVersion: number;
    readonly persistence: PermissionPersistence;
    readonly ownerMemberId: string;
    readonly freshFull: boolean;
  }): Project {
    this.#assertReady();
    this.#assertModeEnabled(THREAD_ROUTE.checkout);
    const current = this.#persistence.readProject(input.projectId);
    this.#assertExpectedVersion(current, input.expectedVersion);
    if (
      current?.type !== THREAD_ROUTE.checkout ||
      current.lifecycle !== "active" ||
      (input.persistence === "project-default" && !input.freshFull)
    ) {
      throw new ProjectServiceError({
        category: "unauthorized",
        message: "A fresh owner unlock and an active Project are required.",
      });
    }
    const project = changeCodeProjectAccess(
      current,
      input.persistence,
      decodeTimestamp(this.#clock()),
    );
    const actor: EventActor = {
      kind: "owner-unlock",
      actorId: decodeActorId(input.ownerMemberId),
      memberId: input.ownerMemberId,
    };
    this.#persistence.journal.transaction(() => {
      this.#persistence.journal.append({
        aggregate: { aggregateType: "project", aggregateId: project.id },
        expectedVersion: input.expectedVersion,
        events: [{ ...this.#pendingEvent("project.code-access-changed@1", { project }), actor }],
      });
      const from =
        current.defaultPermissionMode ??
        (current.codeAccessPersistence === "project-default" ? "full-access" : "ask-first");
      const to = input.persistence === "project-default" ? "full-access" : "ask-first";
      if (guardrailLowered(from, to))
        this.#persistence.journal.append({
          aggregate: { aggregateType: "guardrail-change", aggregateId: this.#uuid() },
          expectedVersion: 0,
          events: [
            {
              ...this.#pendingEvent(
                GUARDRAIL_LEVEL_LOWERED,
                decodeGuardrailLevelLowered({
                  scope: "project",
                  surface: THREAD_ROUTE.checkout,
                  from,
                  to,
                  projectId: current.id,
                }),
              ),
              actor,
            },
          ],
        });
    });
    this.#bootstrapMemo = undefined;
    const authoritative = this.#persistence.readProject(project.id);
    if (authoritative?.version !== project.version) throw this.#unavailable();
    return authoritative;
  }

  async executeProject(
    authenticatedWindowId: WindowId,
    input: unknown,
    actor?: EventActor,
    options?: ProjectExecutionOptions,
  ): Promise<ProjectCommandResult> {
    try {
      return await this.#executeProject(authenticatedWindowId, input, actor, options);
    } finally {
      this.#bootstrapMemo = undefined;
    }
  }

  async #executeProject(
    authenticatedWindowId: WindowId,
    input: unknown,
    eventActor?: EventActor,
    options?: ProjectExecutionOptions,
  ): Promise<ProjectCommandResult> {
    let command: ReturnType<typeof decodeProjectCommand>;
    try {
      command = decodeProjectCommand(input);
    } catch {
      throw new ProjectServiceError({
        category: "invalid",
        message: "Project command is invalid.",
      });
    }
    this.#assertReady();
    // A create names the computer the Project is for, and this host makes only
    // its own. A window whose create could not reach the other computer used to
    // send it here, which filed a local folder under that computer's name.
    if ("hostId" in command && String(command.hostId) !== String(LOCAL_HOST_ID)) {
      throw new ProjectServiceError({
        category: "unauthorized",
        message: "This host creates Projects only for itself.",
      });
    }
    try {
      const current = this.#persistence.readProject(command.projectId);
      this.#assertExpectedVersion(current, command.expectedVersion);
      const timestamp = decodeTimestamp(this.#clock());
      const actor = personNamedBy(eventActor);
      let project: Project;
      let kind: ProjectCommandResult["kind"];
      let eventName: string;
      // A desktop recipe key saved for this change, deleted again unless the
      // change is journaled, and the key the recipe stops naming.
      let enteredKey: DesktopCredentialRef | undefined;
      let journaled = false;
      let retiredKey: DesktopCredentialRef | undefined;
      // Events whose payload says more than the Project after the change.
      let eventFacts: Readonly<Record<string, unknown>> = {};
      // What the result says beside the Project.
      let resultFacts: Readonly<Record<string, unknown>> = {};

      const scratchActorPermitted =
        eventActor?.kind === "local-user" ||
        (eventActor?.kind === "remote-device" && options?.actsAsHostPerson === true);
      const checkAdmission = () => {
        if (options?.admissionCurrent?.() === false)
          throw new ProjectServiceError({
            category: "unauthorized",
            message: "The request for this private folder expired.",
          });
      };
      checkAdmission();
      if (
        (command.kind === "create-scratch-project" || command.kind === "promote-scratch-project") &&
        (isRoutineHostScope(authenticatedWindowId) || !scratchActorPermitted)
      ) {
        // A scratch folder is a new place on this computer that a thread gets
        // file and shell tools in, so only the host's own person (a local
        // window, or a device they paired at Full whose route confirmed
        // actsAsHostPerson) may make or promote one. Routines, agent tools
        // (no actor), and restricted or hub-introduced devices are refused.
        throw new ProjectServiceError({
          category: "unauthorized",
          message:
            "Only you can create or promote a thread's own folder, from a window on this computer or a device you paired.",
        });
      }

      if (current?.type === THREAD_ROUTE.checkout && current.origin === "scratch") {
        // Check before spending a picker receipt. A thread may have its own
        // grants, but only promotion can turn this binding into a shared one.
        if (
          command.kind === "add-project-extra-folder" ||
          command.kind === "relink-project" ||
          (command.kind === "change-project-cross-project-thread-reads" &&
            command.crossProjectThreadReads === "enabled") ||
          (command.kind === "change-code-project-delegated-code" &&
            command.delegatedCode !== undefined)
        ) {
          throw new ProjectServiceError({
            category: "unsupported",
            message: "Turn this thread's folder into a Project before sharing or changing it.",
          });
        }
        // A second create at the current version cannot substitute a binding.
        if ("hostId" in command) this.#assertExpectedVersion(current, 0);
      }

      if (command.kind === "ensure-default-project") {
        const type = command.projectType;
        this.#assertPlainFolderAllowed(type);
        // The one folder Octant creates on its own: the mode's subfolder of
        // the default folder. The default folder itself was judged against
        // the home boundary when it was set.
        const root = defaultFolderProjectRoot(this.#defaultFolder(), type);
        let binding;
        try {
          await this.#ensureDirectory(root);
          binding = await this.#roots.validate(type, root);
        } catch {
          throw new ProjectServiceError({
            category: "unavailable",
            message: "The default folder could not be created or is not a directory.",
          });
        }
        const existing = this.#persistence
          .readProjects({ type, lifecycle: "active" })
          .find(
            (candidate): candidate is BoundProject =>
              candidate.type === type &&
              candidate.origin === "default-folder" &&
              candidate.binding.canonicalRoot === binding.canonicalRoot,
          );
        if (existing !== undefined) {
          return decodeProjectCommandResult({
            kind: "default-project-ensured",
            project: existing,
            created: false,
          });
        }
        const sameLane = this.#persistence
          .readProjects({ type, lifecycle: "active" })
          .filter((candidate) => !candidate.pinned);
        const common = {
          id: command.projectId,
          name: DEFAULT_FOLDER_PROJECT_NAME,
          rank: rankBetween(sameLane.at(-1)?.rank, undefined),
          createdAt: timestamp,
          binding,
          revisionId: decodeBindingRevisionId(this.#uuid()),
          actor,
          origin: "default-folder" as const,
        };
        project =
          type === THREAD_ROUTE.folder
            ? createProject({ ...common, type })
            : createProject({ ...common, type });
        kind = "default-project-ensured";
        eventName = "project.created@1";
      } else if (command.kind === "create-scratch-project") {
        const type = command.projectType ?? THREAD_ROUTE.folder;
        // A matching nonzero version must never let a create replace another
        // Project's binding. Check again after asynchronous folder operations.
        this.#assertExpectedVersion(current, 0);
        this.#assertPlainFolderAllowed(type);
        if (this.#scratchFolders === undefined) {
          throw new ProjectServiceError({
            category: "unsupported",
            message: "This computer cannot make a folder for a thread yet.",
          });
        }
        const prepared = await this.#scratchFolders.prepare();
        if (prepared.status === "unsupported-platform") {
          throw new ProjectServiceError({
            category: "unsupported",
            message: "This computer cannot make a folder for a thread yet.",
          });
        }
        if (prepared.status === "refused") {
          throw new ProjectServiceError({ category: "unavailable", message: prepared.message });
        }
        // Git would resolve the enclosing checkout, outside the private root.
        // Code cannot use that subdirectory as a plain-folder checkout.
        if (prepared.insideGitRepository && type === THREAD_ROUTE.checkout) {
          throw new ProjectServiceError({
            category: "unsupported",
            message: "Choose a private folder outside an existing Git repository.",
          });
        }
        if (prepared.insideGitRepository && this.#resolveWorkStrictDefault()) {
          throw new ProjectServiceError({
            category: "unsupported",
            message:
              "Scratch folders would sit inside a Git repository, which Strict does not allow.",
          });
        }
        checkAdmission();
        this.#assertExpectedVersion(this.#persistence.readProject(command.projectId), 0);
        this.#assertPlainFolderAllowed(type);
        const made = await this.#scratchFolders.make(prepared.root, {
          projectId: String(command.projectId),
          title: command.title,
        });
        if (made.status === "refused") {
          throw new ProjectServiceError({ category: "unavailable", message: made.message });
        }
        checkAdmission();
        let binding;
        try {
          binding = await this.#roots.validate(type, made.path);
        } catch {
          throw new ProjectServiceError({
            category: "unavailable",
            message: "The thread's folder is not available.",
          });
        }
        if (binding.canonicalRoot !== made.path) {
          throw new ProjectServiceError({
            category: "unavailable",
            message: "The thread's folder is not available.",
          });
        }
        checkAdmission();
        this.#assertExpectedVersion(this.#persistence.readProject(command.projectId), 0);
        this.#assertPlainFolderAllowed(type);
        const sameLane = this.#persistence
          .readProjects({ type, lifecycle: "active" })
          .filter((candidate) => !candidate.pinned);
        project = createProject({
          type,
          id: command.projectId,
          name: command.title,
          rank: rankBetween(sameLane.at(-1)?.rank, undefined),
          createdAt: timestamp,
          binding,
          revisionId: decodeBindingRevisionId(this.#uuid()),
          actor,
          origin: "scratch",
        });
        if (prepared.insideGitRepository) {
          resultFacts = {
            warning: "This thread's folder is inside a Git repository on this computer.",
          };
        }
        kind = "scratch-project-created";
        eventName = "project.created@1";
      } else if (
        command.kind === PROJECT_CREATION.createMemory ||
        command.kind === PROJECT_CREATION.createFolder ||
        command.kind === PROJECT_CREATION.createCheckout
      ) {
        const type =
          command.kind === PROJECT_CREATION.createMemory
            ? THREAD_ROUTE.text
            : command.kind === PROJECT_CREATION.createFolder
              ? THREAD_ROUTE.folder
              : THREAD_ROUTE.checkout;
        this.#assertModeEnabled(type);
        const sameLane = this.#persistence
          .readProjects({ type, lifecycle: "active" })
          .filter((candidate) => !candidate.pinned);
        const rank = rankBetween(sameLane.at(-1)?.rank, undefined);
        if (command.kind === PROJECT_CREATION.createMemory) {
          project = createProject({
            type: THREAD_ROUTE.text,
            id: command.projectId,
            name: command.name,
            rank,
            createdAt: timestamp,
          });
          kind = PROJECT_CREATION.memoryCreated;
        } else {
          const type =
            command.kind === PROJECT_CREATION.createFolder
              ? THREAD_ROUTE.folder
              : THREAD_ROUTE.checkout;
          const binding = this.#receipts.consume({
            receiptId: command.receiptId,
            authenticatedWindowId,
            projectType: type,
            now: this.#now(),
          });
          const skipIfAdded =
            command.kind === PROJECT_CREATION.createCheckout &&
            command.skipIfAlreadyAProject === true;
          const alreadyAdded = skipIfAdded
            ? this.#activeCodeProjectAt(binding.canonicalRoot)
            : undefined;
          if (alreadyAdded !== undefined) {
            return decodeProjectCommandResult({
              kind: PROJECT_CREATION.checkoutAlreadyAdded,
              project: alreadyAdded,
            });
          }
          if (
            type === THREAD_ROUTE.checkout &&
            command.kind === PROJECT_CREATION.createCheckout &&
            command.initializeGit === true
          ) {
            const initialized = await this.#initializeGitRepository(binding.canonicalRoot);
            if (initialized.status === "failed") {
              throw new ProjectServiceError({
                category: "unavailable",
                message: initialized.message,
              });
            }
            // Another create may have saved a Project on this folder while Git
            // was set up: two picked folders can be one folder through a
            // symlink. Nothing awaits between here and the journal append, so
            // this second look decides.
            const addedMeanwhile = skipIfAdded
              ? this.#activeCodeProjectAt(binding.canonicalRoot)
              : undefined;
            if (addedMeanwhile !== undefined) {
              return decodeProjectCommandResult({
                kind: PROJECT_CREATION.checkoutAlreadyAdded,
                project: addedMeanwhile,
              });
            }
          }
          const common = {
            id: command.projectId,
            name: command.name,
            rank,
            createdAt: timestamp,
            binding,
            revisionId: decodeBindingRevisionId(this.#uuid()),
            actor,
          };
          project =
            type === THREAD_ROUTE.folder
              ? createProject({ ...common, type })
              : createProject({ ...common, type });
          kind =
            type === THREAD_ROUTE.folder
              ? PROJECT_CREATION.folderCreated
              : PROJECT_CREATION.checkoutCreated;
        }
        eventName = "project.created@1";
      } else {
        if (current === undefined)
          throw new ProjectServiceError({
            category: "not-found",
            message: "Project was not found.",
          });
        this.#assertModeEnabled(current.type);
        if (
          current.lifecycle === "archived" &&
          !(command.kind === "change-project-lifecycle" && command.lifecycle === "active")
        ) {
          throw new ProjectServiceError({
            category: "invalid",
            message: "Archived Projects are read-only.",
          });
        }
        if (command.kind === "promote-scratch-project") {
          project = promoteScratchProject(current, command.name, timestamp);
          // A root replaced by a link must never become an ordinary Project
          // or receive a Git initialization through the old binding.
          const root = project.binding.canonicalRoot;
          if (project.type === THREAD_ROUTE.checkout || command.initializeGit === true) {
            const still = await this.#roots.validate(project.type, root).then(
              (binding) => binding.canonicalRoot === root,
              () => false,
            );
            if (!still) {
              throw new ProjectServiceError({
                category: "unavailable",
                message: "The Project's folder is not available.",
              });
            }
            checkAdmission();
            this.#assertExpectedVersion(this.#persistence.readProject(project.id), current.version);
            this.#assertModeEnabled(project.type);
          }
          if (command.initializeGit === true) {
            const initialized = await this.#initializeGitRepository(root);
            checkAdmission();
            if (initialized.status === "failed") {
              throw new ProjectServiceError({
                category: "unavailable",
                message: initialized.message,
              });
            }
          }
          kind = "scratch-project-promoted";
          eventName = "project.scratch-promoted@1";
        } else if (command.kind === "rename-project") {
          project = renameProject(current, command.name, timestamp);
          kind = "project-renamed";
          eventName = "project.renamed@1";
        } else if (command.kind === "change-project-color") {
          project = changeProjectColor(current, command.color, timestamp);
          kind = "project-color-changed";
          eventName = "project.color-changed@1";
        } else if (command.kind === "move-project") {
          const beforeProject =
            command.beforeProjectId === undefined
              ? undefined
              : this.#persistence.readProject(command.beforeProjectId);
          const afterProject =
            command.afterProjectId === undefined
              ? undefined
              : this.#persistence.readProject(command.afterProjectId);
          if (
            (command.beforeProjectId !== undefined && beforeProject === undefined) ||
            (command.afterProjectId !== undefined && afterProject === undefined)
          ) {
            throw new ProjectServiceError({
              category: "invalid",
              message: "Project move neighbor is invalid.",
            });
          }
          project = moveProject(current, {
            pinned: command.pinned,
            ...(beforeProject === undefined ? {} : { beforeProject }),
            ...(afterProject === undefined ? {} : { afterProject }),
            updatedAt: timestamp,
          });
          kind = "project-moved";
          eventName = "project.order-changed@1";
        } else if (command.kind === "change-project-lifecycle") {
          project = changeProjectLifecycle(current, command.lifecycle, timestamp);
          kind = "project-lifecycle-changed";
          eventName = "project.lifecycle-changed@1";
        } else if (command.kind === "change-code-project-access") {
          project = changeCodeProjectAccess(current, command.codeAccessPersistence, timestamp);
          kind = "code-project-access-changed";
          eventName = "project.code-access-changed@1";
        } else if (command.kind === "change-code-project-permission-mode") {
          project = changeCodeProjectPermissionMode(
            current,
            command.permissionMode,
            timestamp,
            command.fullAccessSandbox,
            command.strict,
          );
          kind = "code-project-access-changed";
          eventName = "project.code-permission-mode-changed@1";
        } else if (command.kind === "change-code-project-auto-reviewer") {
          project = changeCodeProjectAutoReviewer(current, command.autoReviewer, timestamp);
          kind = "code-project-access-changed";
          eventName = "project.code-auto-reviewer-changed@1";
        } else if (command.kind === "change-code-project-github-profile") {
          if (eventActor?.kind !== "local-user" || isRoutineHostScope(authenticatedWindowId)) {
            throw new ProjectServiceError({
              category: "unauthorized",
              message: "Choose a GitHub login in a local window.",
            });
          }
          const profile = command.githubProfile;
          if (profile !== null) {
            const choices = await this.githubLogins(
              current.id,
              AbortSignal.timeout(20_000),
              profile,
            );
            if (!choices.profiles.some((choice) => sameGithubProfile(choice, profile))) {
              throw new ProjectServiceError({
                category: "invalid",
                message: "That login is signed out or cannot read this repository.",
              });
            }
          }
          checkAdmission();
          project = changeCodeProjectGithubProfile(current, profile, timestamp);
          kind = "code-project-github-profile-changed";
          eventName = "project.code-github-profile-changed@1";
        } else if (command.kind === "change-code-project-new-thread-workspace") {
          // The habit lives on the Project record, not in a local named
          // view, so every window sees the same default after this event.
          project = changeProjectNewThreadWorkspace(current, command.newThreadWorkspace, timestamp);
          kind = "code-project-new-thread-workspace-changed";
          eventName = "project.code-new-thread-workspace-changed@1";
        } else if (command.kind === "change-code-project-pull-request-background-refresh") {
          // One journaled event per user toggle. The background cadence the
          // setting enables never journals anything itself: its observations
          // stay in the in-memory pull-request snapshot.
          project = changeCodeProjectPullRequestBackgroundRefresh(
            current,
            command.pullRequestBackgroundRefresh,
            timestamp,
          );
          kind = "code-project-pull-request-background-refresh-changed";
          eventName = "project.code-pull-request-background-refresh-changed@1";
        } else if (command.kind === "change-code-project-delegated-code") {
          project = changeCodeProjectDelegatedCode(current, command.delegatedCode, timestamp);
          kind = "code-project-delegated-code-changed";
          eventName = "project.code-delegated-code-changed@1";
        } else if (command.kind === "change-code-project-agent-merge") {
          project = changeCodeProjectAgentMerge(current, command.agentMerge, timestamp);
          kind = "code-project-agent-merge-changed";
          eventName = "project.code-agent-merge-changed@1";
        } else if (command.kind === "change-code-project-own-toolchain") {
          project = changeCodeProjectOwnToolchain(current, command.ownToolchain, timestamp);
          kind = "code-project-own-toolchain-changed";
          eventName = "project.code-own-toolchain-changed@1";
        } else if (command.kind === "change-code-project-agent-pull-request-comments") {
          project = changeCodeProjectAgentPullRequestComments(
            current,
            command.agentPullRequestComments,
            timestamp,
          );
          kind = "code-project-agent-pull-request-comments-changed";
          eventName = "project.code-agent-pull-request-comments-changed@1";
        } else if (command.kind === "change-code-project-agent-default-branch-push") {
          project = changeCodeProjectAgentDefaultBranchPush(
            current,
            command.agentDefaultBranchPush,
            timestamp,
          );
          kind = "code-project-agent-default-branch-push-changed";
          eventName = "project.code-agent-default-branch-push-changed@1";
        } else if (command.kind === "change-code-project-issue-updates") {
          project = changeCodeProjectIssueUpdates(current, command, timestamp);
          kind = "code-project-issue-updates-changed";
          eventName = "project.code-issue-updates-changed@1";
        } else if (command.kind === "change-code-project-actions") {
          project = changeCodeProjectActions(current, command.actions, timestamp);
          kind = "code-project-actions-changed";
          eventName = "project.code-actions-changed@1";
        } else if (command.kind === "add-project-extra-folder") {
          if (current.type === THREAD_ROUTE.text) {
            throw new ProjectServiceError({
              category: "invalid",
              message: "This Project has no folder.",
            });
          }
          // The picker resolved the folder's real path when it issued the
          // receipt, so the policy compares canonical paths only.
          const picked = this.#receipts.consume({
            receiptId: command.receiptId,
            authenticatedWindowId,
            projectType: current.type,
            now: this.#now(),
          });
          const homeDirectory = this.#homeDirectory();
          const strict = this.#resolveProjectStrict(String(current.id));
          if (
            extraFolderIsHome(picked.canonicalRoot, homeDirectory) &&
            command.confirmHomeFolder !== true
          ) {
            // Judged as if confirmed first, so a home folder refused for any
            // other reason is refused now rather than after the warning.
            const refusal = extraFolderRefusal({
              mainRoot: current.binding.canonicalRoot,
              extraFolders: (current.extraFolders ?? []).map((folder) => folder.canonicalRoot),
              candidate: picked.canonicalRoot,
              homeDirectory,
              homeFolderConfirmed: true,
              strict,
            });
            if (refusal !== undefined)
              throw new ProjectServiceError({ category: "invalid", message: refusal });
            // The spent receipt is replaced by one for the same folder, this
            // window and this Project type alone, which only a confirmed
            // resend may spend before it expires.
            const fresh = this.#receipts.issue({
              windowId: authenticatedWindowId,
              projectType: current.type,
              canonicalBinding: picked,
              now: this.#now(),
            });
            return decodeProjectCommandResult({
              kind: "project-extra-folder-needs-confirmation",
              project: current,
              canonicalRoot: picked.canonicalRoot,
              receiptId: fresh.receiptId,
              warning: HOME_EXTRA_FOLDER_WARNING,
            });
          }
          const added = addProjectExtraFolder(current, {
            canonicalRoot: picked.canonicalRoot,
            actor,
            addedAt: timestamp,
            homeDirectory,
            ...(command.confirmHomeFolder === true ? { homeFolderConfirmed: true } : {}),
            strict,
          });
          project = added.project;
          eventFacts = { folder: added.folder };
          kind = "project-extra-folder-added";
          eventName = "project.extra-folder-added@1";
        } else if (command.kind === "remove-project-extra-folder") {
          project = removeProjectExtraFolder(current, command.canonicalRoot, timestamp);
          eventFacts = {
            canonicalRoot: command.canonicalRoot,
            removedBy: actor,
            removedAt: timestamp,
          };
          kind = "project-extra-folder-removed";
          eventName = "project.extra-folder-removed@1";
        } else if (command.kind === "set-project-hooks") {
          if (
            isRoutineHostScope(authenticatedWindowId) ||
            (eventActor !== undefined && eventActor.kind !== "local-user")
          ) {
            throw new ProjectServiceError({
              category: "unauthorized",
              message: "Project hooks can only be changed in a local Project window.",
            });
          }
          if (
            current.type === THREAD_ROUTE.text ||
            (current.type === THREAD_ROUTE.folder &&
              command.hooks.some((hook) => hook.event === "before-commit"))
          ) {
            throw new ProjectServiceError({
              category: "unsupported",
              message:
                "After-turn and manual hooks require a Project with a folder. Before-commit hooks require a Project with checkout support.",
            });
          }
          const workspace = this.#persistence.readWindowWorkspace(authenticatedWindowId)?.workspace;
          if (
            workspace === undefined ||
            String(activePaneContext(workspace, current.type).host) !== String(LOCAL_HOST_ID) ||
            !windowAdmitsProject(workspace, current.type, current.id)
          ) {
            throw new ProjectServiceError({
              category: "unauthorized",
              message: "Open this Project in this window to change its hooks.",
            });
          }
          if (
            command.hooks.some((hook) =>
              [
                hook.name,
                hook.action.kind === "command" ? hook.action.command : hook.action.text,
              ].some((value) => redactHostSecrets(value) !== value),
            )
          ) {
            throw new ProjectServiceError({
              category: "invalid",
              message: "Remove the detected credential from the hook before saving.",
            });
          }
          if (JSON.stringify(current.hooks ?? []) === JSON.stringify(command.hooks)) {
            return decodeProjectCommandResult({ kind: "project-hooks-changed", project: current });
          }
          project = {
            ...current,
            hooks: command.hooks,
            updatedAt: timestamp,
            version: decodeAggregateVersion(current.version + 1),
          };
          kind = "project-hooks-changed";
          eventName = "project.hooks-changed@1";
        } else if (command.kind === "change-project-provider-policy") {
          project = changeProjectProviderPolicy(current, command.policy, timestamp);
          kind = "project-provider-policy-changed";
          eventName = "project.provider-policy-changed@1";
        } else if (command.kind === "change-project-native-providers") {
          project = changeProjectNativeProviders(current, command.providers, timestamp);
          kind = "project-native-providers-changed";
          eventName = "project.native-providers-changed@1";
        } else if (command.kind === "change-work-project-status-file") {
          project = changeWorkProjectStatusFile(current, command.statusFile, timestamp);
          kind = "work-project-status-file-changed";
          eventName = "project.work-status-file-changed@1";
        } else if (command.kind === "change-work-project-developer-tools") {
          // Only the host's own person reaches this command (the route
          // refuses any other device session). Who turned it is recorded on
          // the Project with the time: the local user, or the paired device
          // they turned it from.
          project = changeWorkProjectDeveloperTools(
            current,
            { enabled: command.enabled, changedBy: eventActor ?? actor },
            timestamp,
          );
          kind = "work-project-developer-tools-changed";
          eventName = "project.work-developer-tools-changed@1";
        } else if (command.kind === "change-work-project-permission-mode") {
          project = changeWorkProjectPermissionMode(
            current,
            command.permissionMode,
            timestamp,
            command.fullAccessSandbox,
            command.strict,
          );
          kind = "work-project-permission-mode-changed";
          eventName = "project.work-permission-mode-changed@1";
        } else if (command.kind === "change-work-project-auto-reviewer") {
          project = changeWorkProjectAutoReviewer(current, command.autoReviewer, timestamp);
          kind = "work-project-auto-reviewer-changed";
          eventName = "project.work-auto-reviewer-changed@1";
        } else if (command.kind === "change-work-project-actions") {
          project = changeWorkProjectActions(current, command.actions, timestamp);
          kind = "work-project-actions-changed";
          eventName = "project.work-actions-changed@1";
        } else if (command.kind === "change-project-agent-memory-writes") {
          project = changeProjectAgentMemoryWrites(current, command.agentMemoryWrites, timestamp);
          kind = "project-agent-memory-writes-changed";
          eventName = "project.agent-memory-writes-changed@1";
        } else if (command.kind === "change-project-cross-project-thread-reads") {
          project = changeProjectCrossProjectThreadReads(
            current,
            command.crossProjectThreadReads,
            timestamp,
          );
          kind = "project-cross-project-thread-reads-changed";
          eventName = "project.cross-project-thread-reads-changed@1";
        } else if (command.kind === "change-project-access-limit") {
          project = changeProjectAccessLimit(current, command.accessLimit ?? undefined, timestamp);
          kind = "project-access-limit-changed";
          eventName = "project.access-limit-changed@1";
        } else if (command.kind === "change-project-image-generation-choice") {
          project = changeProjectImageGenerationChoice(
            current,
            command.imageGenerationChoice,
            timestamp,
            command.media ?? "image",
          );
          kind = "project-image-generation-choice-changed";
          eventName = "project.image-generation-choice-changed@1";
        } else if (command.kind === "change-project-brand-kit") {
          project = changeProjectBrandKit(current, command.brandKit, timestamp);
          kind = "project-brand-kit-changed";
          eventName = "project.brand-kit-changed@1";
        } else if (command.kind === "change-project-design-system") {
          project = changeProjectDesignSystem(current, command.designSystem, timestamp);
          kind = "project-design-system-changed";
          eventName = "project.design-system-changed@1";
        } else if (command.kind === "change-project-linear-target") {
          project = changeProjectLinearTarget(current, command.linearTarget, timestamp);
          kind = "project-linear-target-changed";
          eventName = "project.linear-target-changed@1";
        } else if (
          command.kind === "change-code-project-desktop-recipe" ||
          command.kind === "change-work-project-desktop-recipe"
        ) {
          const offered = this.#offeredDesktopProviders();
          const saved =
            current.type === THREAD_ROUTE.checkout || current.type === THREAD_ROUTE.folder
              ? current.desktopRecipe
              : undefined;
          const recipe = desktopRecipeWithKey(command, saved, offered, () =>
            decodeDesktopCredentialRef(this.#uuid().toLowerCase()),
          );
          // The policy judges the recipe before any key is stored, so a
          // refused recipe leaves nothing in the credential store.
          project =
            command.kind === "change-work-project-desktop-recipe"
              ? changeWorkProjectDesktopRecipe(current, recipe, offered, timestamp)
              : changeCodeProjectDesktopRecipe(current, recipe, offered, timestamp);
          if (command.key?.action === "enter" && recipe?.credentialRef !== undefined) {
            const stored = await this.#desktopRecipeKeys?.save(
              recipe.credentialRef,
              command.key.key,
            );
            if (stored?.status !== "saved") {
              throw new ProjectServiceError({
                category: "unavailable",
                message: "The key could not be saved in this computer's credential store.",
              });
            }
            enteredKey = recipe.credentialRef;
          }
          if (
            saved?.credentialRef !== undefined &&
            String(saved.credentialRef) !== String(recipe?.credentialRef ?? "")
          ) {
            retiredKey = saved.credentialRef;
          }
          kind =
            command.kind === "change-work-project-desktop-recipe"
              ? "work-project-desktop-recipe-changed"
              : "code-project-desktop-recipe-changed";
          eventName =
            command.kind === "change-work-project-desktop-recipe"
              ? "project.work-desktop-recipe-changed@1"
              : "project.code-desktop-recipe-changed@1";
        } else {
          if (current.type === THREAD_ROUTE.text)
            throw new ProjectServiceError({
              category: "invalid",
              message: "This Project has no folder to relink.",
            });
          const currentRevision = current.bindingHistory.at(-1);
          if (
            currentRevision === undefined ||
            currentRevision.currentBinding.canonicalRoot !== current.binding.canonicalRoot
          ) {
            throw new ProjectServiceError({
              category: "invalid",
              message: "Project binding history is inconsistent.",
            });
          }
          const binding = this.#receipts.consume({
            receiptId: command.receiptId,
            authenticatedWindowId,
            projectType: current.type,
            now: this.#now(),
          });
          project = relinkProject(current, {
            previousBindingRevision: current.bindingHistory.at(-1)?.revision ?? 0,
            binding,
            revisionId: decodeBindingRevisionId(this.#uuid()),
            actor,
            changedAt: timestamp,
          });
          kind = "project-relinked";
          eventName = "project.binding-relinked@1";
        }
      }

      try {
        // The change and its lowering record commit together: a failed record
        // must not leave the less guarded mode active with nothing on record.
        this.#persistence.journal.transaction(() => {
          this.#persistence.journal.append({
            aggregate: { aggregateType: "project", aggregateId: project.id },
            expectedVersion: command.expectedVersion,
            events: [this.#pendingEvent(eventName, { project, ...eventFacts }, eventActor)],
          });
          this.#journalProjectLowering(current, command, eventActor);
        });
        journaled = true;
      } finally {
        if (!journaled && enteredKey !== undefined) {
          await this.#desktopRecipeKeys?.discard(enteredKey);
        }
      }
      // The old key outlives the change only as long as a desktop made with
      // it may still need it for teardown.
      if (retiredKey !== undefined) {
        void this.#desktopRecipeKeys?.retire(retiredKey, project.id).catch(() => undefined);
      }
      const authoritative = this.#persistence.readProject(project.id);
      if (authoritative === undefined || authoritative.version !== project.version) {
        throw this.#unavailable();
      }
      if (
        eventName === "project.code-github-profile-changed@1" &&
        authoritative.type === THREAD_ROUTE.checkout
      ) {
        // A bootstrap may have started while the CLI was checking the login.
        this.#bootstrapMemo = undefined;
        for (const listener of this.#githubProfileListeners) {
          try {
            listener(authoritative.id, authoritative.githubProfile);
          } catch {
            // The journal is authoritative. Readers reconcile the login again on bootstrap.
          }
        }
      }
      if (
        eventName === "project.access-limit-changed@1" &&
        authoritative.type !== THREAD_ROUTE.text
      ) {
        for (const listener of this.#accessLimitListeners) {
          try {
            listener(authoritative, eventActor);
          } catch {
            // The limit is authoritative and held as each turn starts, so a
            // thread whose own level could not be moved is still held to it.
          }
        }
      }
      if (
        eventName === "project.work-status-file-changed@1" &&
        workProjectKeepsStatusFile(authoritative) &&
        authoritative.type === THREAD_ROUTE.folder
      ) {
        const today = timestamp.slice(0, 10);
        // Seed only into a binding bootstrap would call available: a stale root
        // (renamed, or replaced by a symlink) must not receive a write.
        const root = authoritative.binding.canonicalRoot;
        const available = await this.#roots.validate(THREAD_ROUTE.folder, root).then(
          (binding) => binding.canonicalRoot === root,
          () => false,
        );
        if (available && this.#seedWorkProjectStatusFile !== undefined && isWorkStatusDate(today)) {
          await this.#seedWorkProjectStatusFile(
            authoritative.binding.canonicalRoot,
            authoritative.name,
            today,
          ).catch(() => undefined);
        }
      }
      if (
        current !== undefined &&
        current.type !== THREAD_ROUTE.text &&
        current.lifecycle === "active" &&
        authoritative.type !== THREAD_ROUTE.text &&
        authoritative.lifecycle === "archived"
      ) {
        if (current.type === THREAD_ROUTE.folder && authoritative.type === THREAD_ROUTE.folder) {
          for (const listener of this.#archiveListeners) {
            try {
              listener(authoritative);
            } catch {
              // The Project archive is already authoritative. Dependent services
              // independently fail closed and reconcile again after restart.
            }
          }
        }
        for (const listener of this.#projectArchiveListeners) {
          try {
            listener(authoritative);
          } catch {
            // The Project archive is already authoritative. Dependent services
            // independently fail closed and reconcile again after restart.
          }
        }
      }
      return decodeProjectCommandResult(
        kind === "default-project-ensured"
          ? { kind, project: authoritative, created: true }
          : { kind, project: authoritative, ...resultFacts },
      );
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  #assertExpectedVersion(project: Project | undefined, expected: number): void {
    const actual = project?.version ?? decodeAggregateVersion(0);
    if (actual !== expected || (project !== undefined && expected === 0)) {
      throw new ProjectServiceError({
        category: "conflict",
        message: "Project changed; reload and retry.",
        currentVersion: actual,
      });
    }
  }

  #assertMemoryExpectedVersion(memory: ProjectMemoryView, expected: number): void {
    const actual = decodeAggregateVersion(
      Math.max(
        0,
        ...memory.active.map((entry) => entry.version),
        ...memory.history.map((entry) => entry.version),
      ),
    );
    if (actual !== expected) {
      throw new ProjectServiceError({
        category: "conflict",
        message: "Project memory changed; reload and retry.",
        currentVersion: actual,
      });
    }
  }

  #requireMemoryEntry(projectId: ProjectId, entryId: ActiveMemoryEntry["id"]): MemoryEntry {
    const entry = this.#persistence.readMemoryEntry(projectId, entryId);
    if (entry === undefined || entry.projectId !== projectId) {
      throw new ProjectServiceError({
        category: "not-found",
        message: "Project memory entry was not found.",
      });
    }
    return entry;
  }

  #assertNewMemoryEntryId(projectId: ProjectId, entryId: ActiveMemoryEntry["id"]): void {
    if (this.#persistence.readMemoryEntry(projectId, entryId) !== undefined) {
      throw new ProjectServiceError({
        category: "invalid",
        message: "Project memory entry ID is already in use.",
      });
    }
  }

  #assertPlainFolderAllowed(type: BoundProject["type"]): void {
    this.#assertModeEnabled(type);
    if (
      type === THREAD_ROUTE.checkout &&
      this.#persistence.readCheckoutSettings?.()?.settings.requireGitRepository === true
    ) {
      throw new ProjectServiceError({
        category: "unsupported",
        message: "The Git requirement is on. Choose a Project with a Git repository.",
      });
    }
  }

  #assertModeEnabled(type: ProjectType): void {
    const settings = this.#persistence.readShellSettings()?.settings ?? defaultShellSettings();
    if (!enabledModes(settings).includes(type)) {
      throw new ProjectServiceError({
        category: "unsupported",
        message: `${type} mode is disabled.`,
      });
    }
  }

  /**
   * Records a Project's mode override that lowers the guardrail, as its own
   * single-event aggregate so no Project version waits on it. The Project
   * keeps no copy of the Settings default it overrode, so `from` is the
   * Project's earlier override or absent.
   */
  #journalProjectLowering(
    current: Project | undefined,
    command: ReturnType<typeof decodeProjectCommand>,
    eventActor: EventActor | undefined,
  ): void {
    if (
      command.kind !== "change-code-project-permission-mode" &&
      command.kind !== "change-work-project-permission-mode"
    ) {
      return;
    }
    const to = command.permissionMode;
    if (to === undefined || current === undefined || current.type === THREAD_ROUTE.text) return;
    const from =
      current.defaultPermissionMode ??
      (current.type === THREAD_ROUTE.checkout && current.codeAccessPersistence === "project-default"
        ? "full-access"
        : undefined);
    if (!guardrailLowered(from ?? "ask-first", to)) return;
    this.#persistence.journal.append({
      aggregate: { aggregateType: "guardrail-change", aggregateId: this.#uuid() },
      expectedVersion: 0,
      events: [
        this.#pendingEvent(
          GUARDRAIL_LEVEL_LOWERED,
          decodeGuardrailLevelLowered({
            scope: "project",
            surface: current.type,
            ...(from === undefined ? {} : { from }),
            to,
            projectId: current.id,
          }),
          eventActor,
        ),
      ],
    });
  }

  #activeCodeProjectAt(canonicalRoot: string): CheckoutProject | undefined {
    return this.#persistence
      .readProjects({ type: THREAD_ROUTE.checkout, lifecycle: "active" })
      .find(
        (candidate): candidate is CheckoutProject =>
          candidate.type === THREAD_ROUTE.checkout &&
          candidate.binding.canonicalRoot === canonicalRoot,
      );
  }

  #pendingEvent(eventName: string, payload: unknown, eventActor?: EventActor) {
    return {
      eventId: decodeEventId(this.#uuid()),
      eventName,
      eventVersion: 1,
      correlationId: decodeCorrelationId(this.#uuid()),
      actor: eventActor ?? {
        kind: "local-user" as const,
        actorId: decodeActorId(OCTANT_LOCAL_ACTOR_ID),
      },
      occurredAt: decodeTimestamp(this.#clock()),
      payload,
    };
  }

  #assertReady(): void {
    try {
      const status = this.#persistence.status();
      if (status.state !== "current" || status.integrity !== "ok") throw new Error("not ready");
    } catch {
      throw this.#unavailable();
    }
  }

  #mapFailure(error: unknown): ProjectServiceError {
    if (error instanceof ProjectServiceError) return error;
    if (error instanceof ProjectPolicyRejected)
      return new ProjectServiceError({ category: "invalid", message: error.message });
    if (error instanceof MemoryPolicyRejected)
      return new ProjectServiceError({ category: "invalid", message: error.message });
    if (error instanceof BindingReceiptError)
      return new ProjectServiceError(
        decodeProjectFailure({ category: error.category, message: error.message }),
      );
    if (error instanceof ConcurrencyConflict)
      return new ProjectServiceError({
        category: "conflict",
        message: "Project changed; reload and retry.",
        currentVersion: decodeAggregateVersion(error.actualVersion),
      });
    if (error instanceof JournalWriteFailed || error instanceof ProjectionApplicationFailed)
      return this.#unavailable(error);
    return this.#unavailable();
  }

  #unavailable(error?: unknown): ProjectServiceError {
    return new ProjectServiceError({
      category: "unavailable",
      message: persistenceFailureMessage(error, "Octant Project service is unavailable."),
    });
  }
}

/**
 * The recipe a desktop recipe change journals. A window never names a key
 * reference of its own: a recipe may keep only the one its Project already
 * has. An entered key gets a fresh reference, and a removed one leaves the
 * recipe naming none. Only a cloud provider that is not run by a signed-in
 * daemon takes a key.
 */
function desktopRecipeWithKey(
  command: Extract<
    ReturnType<typeof decodeProjectCommand>,
    {
      readonly kind: "change-code-project-desktop-recipe" | "change-work-project-desktop-recipe";
    }
  >,
  saved: DesktopRecipe | undefined,
  offered: ReadonlyArray<LeasableDesktopProvider>,
  mint: () => DesktopCredentialRef,
): DesktopRecipe | null {
  const recipe = command.recipe;
  const invalid = (message: string) => new ProjectServiceError({ category: "invalid", message });
  if (recipe === null) {
    if (command.key !== undefined) throw invalid("A removed recipe has no key to change.");
    return null;
  }
  if (
    recipe.credentialRef !== undefined &&
    String(recipe.credentialRef) !== String(saved?.credentialRef ?? "")
  ) {
    throw invalid("A recipe can keep only the key it already has.");
  }
  const { credentialRef: _kept, ...keyless } = recipe;
  if (command.key?.action === "remove") return keyless;
  if (command.key?.action !== "enter") return recipe;
  const provider = offered.find(
    (candidate) => String(candidate.providerId) === String(recipe.providerId),
  );
  const placement = provider?.placements?.find(
    (candidate) => String(candidate.placementId) === String(recipe.placementId ?? ""),
  );
  if (
    provider === undefined ||
    provider.daemon === true ||
    (placement?.locality ?? provider.locality) !== "cloud"
  ) {
    throw invalid("This desktop provider takes no key.");
  }
  return { ...keyless, credentialRef: mint() };
}

/** A stored Project as a Projects read names it, without observing anything. */
export function toSummary(project: Project): ProjectSummary {
  if (project.type === THREAD_ROUTE.text) return project;
  const { bindingHistory, ...summary } = project;
  const bindingRevisionId = bindingHistory.at(-1)?.revisionId;
  if (bindingRevisionId === undefined) {
    throw new Error("Bound Project is missing a binding revision.");
  }
  return { ...summary, bindingRevisionId, workingFolders: approvedWorkingFolderChoices(project) };
}
