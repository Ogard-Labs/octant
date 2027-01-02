import { PROJECT_CREATION, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ProjectHooks } from "@octant/contracts";
import type {
  DiscoveredProviderFolderId,
  ImportProviderFoldersResult,
  ProviderFolderScanResult,
} from "@octant/contracts/provider-folder-scan";
import type { KeyProviderDriverKinds, PermissionMode } from "@octant/contracts/providers";
import type { DesignSystemChoice } from "@octant/contracts/design-systems";
import type { AutoReviewer } from "@octant/contracts/shield";
import {
  decodeBindingReceiptId,
  decodeMemoryEntryId,
  decodeProjectId,
  type BoundProject,
  type MemoryCommand,
  type MemoryEntryId,
  type MemoryKind,
  type ProjectBootstrap,
  type ProjectId,
  type ProjectLinearTarget,
  type ProjectMemoryView,
  type ProjectSummary,
  type ProjectType,
  type CodeAccessPersistence,
  type NewThreadWorkspace,
  type CodeProjectAgentDefaultBranchPush,
  type CodeProjectAgentOwnBranchReplace,
  type CodeProjectAgentMerge,
  type CodeProjectOwnToolchain,
  type CodeProjectAgentPullRequestComments,
  type CodeProjectPullRequestBackgroundRefresh,
  type ProjectAction,
  type ProjectColor,
  type ProjectCommandResult,
  type ProjectProviderPolicy,
  type WorkProjectStatusFile,
  type ProjectAccessLimit,
} from "@octant/contracts/projects";
import { projectAccessLimitName } from "@octant/domain/guardrail-policy";
import type { CanvasDesignBrand } from "@octant/contracts/canvas";
import type { DesktopRecipe, DesktopRecipeKeyChange } from "@octant/contracts/desktop-lease";
import type { AggregateVersion } from "@octant/contracts/events";
import { LOCAL_HOST_ID, type HostId } from "@octant/contracts/host";
import {
  createProjectClient,
  matchesScratchProjectResult,
  type CreatedScratchProject,
  type ProjectClient,
} from "@octant/client-runtime/project-client";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { failureMessage } from "../lib/failureMessage";
import type { FolderAddOutcome, ReceiptedFolder } from "./addSeveralFolders";

const PROJECT_UNAVAILABLE = "Octant Project service is unavailable.";
const PROJECT_CHANGED_ELSEWHERE = "The Project changed in another window. Review it and try again.";

/** Whether a command changed the Project, or why the host refused it. */
export type ProjectChange =
  | { readonly status: "changed" }
  | { readonly status: "refused"; readonly message: string };

/** Result of creating a scratch Project for a thread started with No Project. */
export type CreateScratchProjectOutcome<
  T extends BoundProject["type"] = typeof THREAD_ROUTE.folder,
> =
  | {
      readonly status: "created";
      readonly project: Extract<BoundProject, { readonly type: T }>;
      /** Non-blocking notice when scratch folders sit inside a Git repository outside Strict. */
      readonly warning?: string;
    }
  | { readonly status: "refused"; readonly message: string };

/** Result of turning a scratch Project into an ordinary Project in place. */
export type PromoteScratchProjectOutcome =
  | {
      readonly status: "promoted";
      readonly project: BoundProject;
      /** Present only if Developer tools could not be turned on after Git initialization. */
      readonly developerToolsWarning?: string;
    }
  | { readonly status: "refused"; readonly message: string };

/**
 * Adding an extra folder may also stop at the home folder warning: nothing
 * was added, and a resend with `confirmHomeFolder` spends `receiptId`.
 */
export type ExtraFolderChange =
  | ProjectChange
  | {
      readonly status: "needs-confirmation";
      readonly canonicalRoot: string;
      readonly receiptId: string;
      readonly warning: string;
    };

export type ProjectControllerStatus = "loading" | "ready" | "disconnected" | "conflict-reload";
export type ProjectSearchStatus = "idle" | "searching" | "success" | "error";
export type ProjectMemoryStatus = "idle" | "loading" | "ready" | "error" | "conflict-reload";

export interface ProjectControllerOptions {
  readonly activeMode: ThreadRoute;
  readonly activeProjectId?: ProjectId;
  readonly client?: ProjectClient;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  readonly changeRevision?: number;
}

interface Announcement {
  readonly message: string;
  readonly sequence: number;
}

const emptyBootstrap: ProjectBootstrap = {
  active: [],
  archived: [],
  availability: [],
  memory: [],
};

export function useProjectController(options: ProjectControllerOptions) {
  const fallbackClient = useMemo(
    () =>
      options.client ??
      createProjectClient({
        baseUrl: required(options.serverUrl),
        fetch: globalThis.fetch,
        windowCapability: required(options.windowCapability),
      }),
    [options.client, options.serverUrl, options.windowCapability],
  );
  const [status, setStatus] = useState<ProjectControllerStatus>("loading");
  const [state, setState] = useState<ProjectBootstrap>(emptyBootstrap);
  const [errorMessage, setErrorMessage] = useState<string>();
  const [searchErrorMessage, setSearchErrorMessage] = useState<string>();
  const [searchResults, setSearchResults] = useState<ReadonlyArray<ProjectSummary>>([]);
  const [searchStatus, setSearchStatus] = useState<ProjectSearchStatus>("idle");
  const [memory, setMemory] = useState<ProjectMemoryView>();
  const [memoryStatus, setMemoryStatus] = useState<ProjectMemoryStatus>("idle");
  const [memoryErrorMessage, setMemoryErrorMessage] = useState<string>();
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [memoryRevision, advanceMemoryRevision] = useReducer((revision: number) => revision + 1, 0);
  const [announcement, announce] = useReducer(
    (previous: Announcement, message: string): Announcement => ({
      message,
      sequence: previous.sequence + 1,
    }),
    { message: "", sequence: 0 },
  );
  const mounted = useRef(true);
  const generation = useRef(0);
  const searchGeneration = useRef(0);
  const memoryRequestGeneration = useRef(0);
  const memoryDisclosureGeneration = useRef(0);
  const memoryOperation = useRef(false);
  const memoryOwnerProjectId = useRef<ProjectId | undefined>(undefined);

  const load = useCallback(
    async (reason: "bootstrap" | "retry" | "refresh" | "conflict" | "revision" = "retry") => {
      const request = ++generation.current;
      if (reason !== "revision") {
        setStatus(reason === "conflict" ? "conflict-reload" : "loading");
      }
      setErrorMessage(undefined);
      try {
        const bootstrap = await fallbackClient.bootstrap();
        if (!mounted.current || request !== generation.current) return;
        setState(bootstrap);
        setStatus("ready");
        if (reason === "conflict") {
          announce("This Project changed elsewhere, so it was reloaded.");
        } else if (reason === "refresh") {
          announce("Project availability refreshed.");
        }
      } catch (error) {
        if (!mounted.current || request !== generation.current) return;
        if (reason === "revision") {
          setErrorMessage(failureMessage(error, PROJECT_UNAVAILABLE));
          return;
        }
        setStatus("disconnected");
        setErrorMessage(failureMessage(error, PROJECT_UNAVAILABLE));
      }
    },
    [fallbackClient],
  );

  useEffect(() => {
    mounted.current = true;
    void load("bootstrap");
    return () => {
      mounted.current = false;
      generation.current += 1;
      memoryRequestGeneration.current += 1;
      memoryDisclosureGeneration.current += 1;
    };
  }, [load]);

  useEffect(() => {
    if (options.changeRevision === undefined || options.changeRevision <= 0) return;
    void load("revision");
  }, [load, options.changeRevision]);

  const loadMemory = useCallback(
    async (projectId: ProjectId, reason: "open" | "retry" | "refresh" | "conflict" = "open") => {
      const request = ++memoryRequestGeneration.current;
      setMemoryStatus(reason === "conflict" ? "conflict-reload" : "loading");
      setMemoryErrorMessage(undefined);
      try {
        const view = await fallbackClient.memory(projectId);
        if (!mounted.current || request !== memoryRequestGeneration.current) return;
        setMemory(view);
        memoryOwnerProjectId.current = view.projectId;
        setMemoryStatus("ready");
        advanceMemoryRevision();
        if (reason === "conflict") {
          announce("Project memory changed elsewhere, so it was reloaded.");
        }
      } catch (error) {
        if (!mounted.current || request !== memoryRequestGeneration.current) return;
        setMemory(undefined);
        setMemoryStatus("error");
        setMemoryErrorMessage(failureMessage(error, PROJECT_UNAVAILABLE));
      }
    },
    [fallbackClient],
  );

  const clearMemory = useCallback((): void => {
    memoryRequestGeneration.current += 1;
    memoryDisclosureGeneration.current += 1;
    memoryOwnerProjectId.current = undefined;
    setMemory(undefined);
    setMemoryErrorMessage(undefined);
    setMemoryStatus("idle");
  }, []);

  // Memoized on the lists they are read from: the shell's surfaces compare these by
  // identity, and a fresh array on every render re-rendered all of them.
  const allProjects = useMemo(
    () => [...state.active, ...state.archived],
    [state.active, state.archived],
  );
  const projectById = useMemo(
    () => new Map(allProjects.map((project) => [project.id, project])),
    [allProjects],
  );

  async function execute(
    command: Parameters<ProjectClient["executeProject"]>[0],
    successMessage: string,
  ): Promise<boolean> {
    return (await executeReporting(command, successMessage)).status === "changed";
  }

  /**
   * Like {@link execute}, but answers why a command did not change the Project,
   * for a view that shows the reason next to the control the person used.
   */
  async function executeReporting(
    command: Parameters<ProjectClient["executeProject"]>[0],
    successMessage: string,
  ): Promise<ProjectChange>;
  async function executeReporting(
    command: Parameters<ProjectClient["executeProject"]>[0],
    successMessage: string,
    held: (result: ProjectCommandResult) => ExtraFolderChange | undefined,
  ): Promise<ExtraFolderChange>;
  async function executeReporting(
    command: Parameters<ProjectClient["executeProject"]>[0],
    successMessage: string,
    held?: (result: ProjectCommandResult) => ExtraFolderChange | undefined,
  ): Promise<ExtraFolderChange> {
    setErrorMessage(undefined);
    try {
      const result = await fallbackClient.executeProject(command);
      const stopped = held?.(result);
      if (stopped !== undefined) return stopped;
      await load("retry");
      if (!mounted.current) return { status: "refused", message: PROJECT_UNAVAILABLE };
      announce(successMessage);
      return { status: "changed" };
    } catch (error) {
      if (!mounted.current) return { status: "refused", message: PROJECT_UNAVAILABLE };
      if (failureCategory(error) === "conflict") {
        await load("conflict");
        return { status: "refused", message: PROJECT_CHANGED_ELSEWHERE };
      }
      const message = failureMessage(error, PROJECT_UNAVAILABLE);
      setErrorMessage(message);
      announce(message);
      return { status: "refused", message };
    }
  }

  async function setCodeAccessPersistence(
    projectId: ProjectId,
    codeAccessPersistence: CodeAccessPersistence,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.checkout) return false;
    if (project.codeAccessPersistence === codeAccessPersistence) return true;
    return execute(
      {
        kind: "change-code-project-access",
        projectId,
        expectedVersion: project.version,
        codeAccessPersistence,
      },
      "Project access persistence updated.",
    );
  }

  /**
   * Record how new checkout threads in this Project should start.
   *
   * The habit lives on the Project record so every window sees the same
   * default; the create dialog still overrides it for one thread without
   * coming through here.
   */
  /**
   * Record the mode a checkout or folder Project's new threads start in; absent
   * follows Settings. No folder thread starts in Plan, so a folder Project takes
   * the other four.
   */
  async function setCodePermissionMode(
    projectId: ProjectId,
    permissionMode: PermissionMode | undefined,
    /**
     * The sandbox at Full access for this Project's new threads: a choice,
     * "settings" to follow Settings, or "keep" (the default) to leave the
     * Project's current choice, since the command returns an unmentioned
     * choice to Settings.
     */
    strict: boolean | "inherit" | "keep" = "keep",
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.folder && project?.type !== THREAD_ROUTE.checkout)
      return false;
    const selectedStrict =
      strict === "keep" ? project.defaultStrict : strict === "inherit" ? undefined : strict;
    if (
      project.defaultPermissionMode === permissionMode &&
      project.defaultStrict === selectedStrict &&
      (strict !== "inherit" || project.defaultFullAccessSandbox === undefined)
    )
      return true;
    const sandboxField = {
      ...(strict === "keep" ? {} : { strict: strict === "inherit" ? null : strict }),
      ...(strict === "inherit" || project.defaultFullAccessSandbox === undefined
        ? {}
        : { fullAccessSandbox: project.defaultFullAccessSandbox }),
    };
    if (project.type === THREAD_ROUTE.folder) {
      return execute(
        {
          kind: "change-work-project-permission-mode",
          projectId,
          expectedVersion: project.version,
          ...(permissionMode === undefined ? {} : { permissionMode }),
          ...sandboxField,
        },
        "Project default access updated.",
      );
    }
    return execute(
      {
        kind: "change-code-project-permission-mode",
        projectId,
        expectedVersion: project.version,
        ...(permissionMode === undefined ? {} : { permissionMode }),
        ...sandboxField,
      },
      "Project default access updated.",
    );
  }

  /** Sets the highest level a folder or checkout Project's threads may run at; undefined lifts it. */
  async function setAccessLimit(
    projectId: ProjectId,
    accessLimit: ProjectAccessLimit | undefined,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined || project.type === THREAD_ROUTE.text) return false;
    if (project.accessLimit === accessLimit) return true;
    return execute(
      {
        kind: "change-project-access-limit",
        projectId,
        expectedVersion: project.version,
        accessLimit: accessLimit ?? null,
      },
      accessLimit === undefined
        ? "Threads in this Project may now run at any level."
        : `The highest level in this Project is now ${projectAccessLimitName(accessLimit)}.`,
    );
  }

  /** Record who answers a folder or checkout Project's prompts at Auto; absent follows Settings. */
  async function setCodeAutoReviewer(
    projectId: ProjectId,
    autoReviewer: AutoReviewer | undefined,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined || project.type === THREAD_ROUTE.text) return false;
    if (project.autoReviewer === autoReviewer) return true;
    if (project.type === THREAD_ROUTE.folder) {
      return execute(
        {
          kind: "change-work-project-auto-reviewer",
          projectId,
          expectedVersion: project.version,
          ...(autoReviewer === undefined ? {} : { autoReviewer }),
        },
        "Project Auto reviewer updated.",
      );
    }
    return execute(
      {
        kind: "change-code-project-auto-reviewer",
        projectId,
        expectedVersion: project.version,
        ...(autoReviewer === undefined ? {} : { autoReviewer }),
      },
      "Project Auto reviewer updated.",
    );
  }

  async function setGithubProfile(
    projectId: ProjectId,
    githubProfile: import("@octant/contracts").GithubProfileRef | null,
  ) {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.checkout) return false;
    return execute(
      {
        kind: "change-code-project-github-profile",
        projectId,
        expectedVersion: project.version,
        githubProfile,
      },
      "Project GitHub login updated.",
    );
  }

  async function setNewThreadWorkspace(
    projectId: ProjectId,
    newThreadWorkspace: NewThreadWorkspace,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.checkout) return false;
    if ((project.newThreadWorkspace ?? "current-checkout") === newThreadWorkspace) return true;
    return execute(
      {
        kind: "change-code-project-new-thread-workspace",
        projectId,
        expectedVersion: project.version,
        newThreadWorkspace,
      },
      "Project workspace for new threads updated.",
    );
  }

  /**
   * Opt a checkout Project into (or out of) background refresh of its pull-request
   * snapshot. The server is the authority: this only issues the command.
   */
  async function setCodePullRequestBackgroundRefresh(
    projectId: ProjectId,
    pullRequestBackgroundRefresh: CodeProjectPullRequestBackgroundRefresh,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.checkout) return false;
    if ((project.pullRequestBackgroundRefresh ?? "disabled") === pullRequestBackgroundRefresh) {
      return true;
    }
    return execute(
      {
        kind: "change-code-project-pull-request-background-refresh",
        projectId,
        expectedVersion: project.version,
        pullRequestBackgroundRefresh,
      },
      pullRequestBackgroundRefresh === "enabled"
        ? "Background pull-request refresh enabled."
        : "Background pull-request refresh disabled.",
    );
  }

  /**
   * Stop a checkout Project's agents merging the pull requests their threads own
   * without asking each time, or let them again. A Project that never set it
   * lets them. The server is the authority and accepts it only from the
   * host's own person.
   */
  async function setCodeAgentMerge(
    projectId: ProjectId,
    agentMerge: CodeProjectAgentMerge,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.checkout) return false;
    if ((project.agentMerge ?? "enabled") === agentMerge) return true;
    return execute(
      {
        kind: "change-code-project-agent-merge",
        projectId,
        expectedVersion: project.version,
        agentMerge,
      },
      agentMerge === "enabled"
        ? "Agents may now merge this Project's pull requests."
        : "Agents no longer merge this Project's pull requests without asking.",
    );
  }

  /**
   * Run a checkout Project's language services from the Project's own copy of a
   * toolchain, or return to the copy Octant bundles. The server is the
   * authority and accepts it only from a window on the host.
   */
  async function setCodeOwnToolchain(
    projectId: ProjectId,
    ownToolchain: CodeProjectOwnToolchain,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.checkout) return false;
    if ((project.ownToolchain ?? "disabled") === ownToolchain) return true;
    return execute(
      {
        kind: "change-code-project-own-toolchain",
        projectId,
        expectedVersion: project.version,
        ownToolchain,
      },
      ownToolchain === "enabled"
        ? "Language services now use this Project's own toolchain."
        : "Language services now use the toolchain bundled with Octant.",
    );
  }

  /**
   * Let a checkout Project's agents below Full access comment on the pull requests
   * their threads own without asking for each post, or stop that. The server
   * is the authority and accepts it only from a window on the host.
   */
  async function setCodeAgentPullRequestComments(
    projectId: ProjectId,
    agentPullRequestComments: CodeProjectAgentPullRequestComments,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.checkout) return false;
    if ((project.agentPullRequestComments ?? "enabled") === agentPullRequestComments) return true;
    return execute(
      {
        kind: "change-code-project-agent-pull-request-comments",
        projectId,
        expectedVersion: project.version,
        agentPullRequestComments,
      },
      agentPullRequestComments === "enabled"
        ? "Agents may now comment on this Project's pull requests without asking."
        : "Below Full access, agents now ask before each comment on this Project's pull requests.",
    );
  }

  /**
   * Let an ordinary push reach a checkout Project's default branch without the
   * person's approval for that one push, or stop that. The server is the
   * authority and accepts it only from a window on the host.
   */
  async function setCodeAgentDefaultBranchPush(
    projectId: ProjectId,
    agentDefaultBranchPush: CodeProjectAgentDefaultBranchPush,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.checkout) return false;
    if ((project.agentDefaultBranchPush ?? "disabled") === agentDefaultBranchPush) return true;
    return execute(
      {
        kind: "change-code-project-agent-default-branch-push",
        projectId,
        expectedVersion: project.version,
        agentDefaultBranchPush,
      },
      agentDefaultBranchPush === "enabled"
        ? "Agents may now push to this Project's default branch."
        : "A push to this Project's default branch needs your approval each time.",
    );
  }

  /**
   * Let agents force-push their own branch in a checkout Project without the
   * person's approval for each push, or stop that. The server is the authority
   * and accepts it only from a window on the host.
   */
  async function setCodeAgentOwnBranchReplace(
    projectId: ProjectId,
    agentOwnBranchReplace: CodeProjectAgentOwnBranchReplace,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.checkout) return false;
    if ((project.agentOwnBranchReplace ?? "disabled") === agentOwnBranchReplace) return true;
    return execute(
      {
        kind: "change-code-project-agent-own-branch-replace",
        projectId,
        expectedVersion: project.version,
        agentOwnBranchReplace,
      },
      agentOwnBranchReplace === "enabled"
        ? "Agents may now replace (force-push) their own branch in this Project."
        : "A force-push in this Project needs your approval each time.",
    );
  }

  /**
   * Change one of a checkout Project's two issue choices: whether Octant keeps
   * the issues linked to its threads current, and whether agents below Full
   * access create and update issues without asking. The server accepts either
   * only from the host's own person.
   */
  async function setCodeIssueUpdates(
    projectId: ProjectId,
    change:
      | { readonly keepLinkedIssuesCurrent: boolean }
      | { readonly agentsMayUpdateIssues: boolean },
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.checkout) return false;
    const keep = "keepLinkedIssuesCurrent" in change;
    const enabled = keep ? change.keepLinkedIssuesCurrent : change.agentsMayUpdateIssues;
    // Agents may create and update issues reads as on until the person turns it off.
    const current = keep
      ? (project.keepLinkedIssuesCurrent ?? false)
      : (project.agentsMayUpdateIssues ?? true);
    if (current === enabled) return true;
    return execute(
      {
        kind: "change-code-project-issue-updates",
        projectId,
        expectedVersion: project.version,
        ...change,
      },
      keep
        ? enabled
          ? "Octant now keeps this Project's linked issues up to date."
          : "Octant no longer changes this Project's linked issues."
        : enabled
          ? "Agents may now create and update issues without asking, except where Strict asks."
          : "Below Full access, agents now ask before they create or update an issue.",
    );
  }

  /**
   * Opt a folder Project into (or out of) the STATUS.md Octant keeps in its
   * folder. The server refuses it for the default-folder Project.
   */
  async function setWorkStatusFile(
    projectId: ProjectId,
    statusFile: WorkProjectStatusFile,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.folder) return false;
    if ((project.statusFile ?? "disabled") === statusFile) return true;
    return execute(
      {
        kind: "change-work-project-status-file",
        projectId,
        expectedVersion: project.version,
        statusFile,
      },
      statusFile === "enabled" ? "Status file turned on." : "Status file turned off.",
    );
  }

  /**
   * Let a Project's agents below Full access write its memory without asking
   * for each change, or stop that. The server is the authority and accepts it
   * only from a window on the host.
   */
  async function setAgentMemoryWrites(projectId: ProjectId, enabled: boolean): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined) return false;
    if ((project.agentMemoryWrites !== "disabled") === enabled) return true;
    return execute(
      {
        kind: "change-project-agent-memory-writes",
        projectId,
        expectedVersion: project.version,
        agentMemoryWrites: enabled ? "enabled" : "disabled",
      },
      enabled
        ? "Agents may now write this Project's memory without asking."
        : "Agents now ask before each change to this Project's memory.",
    );
  }

  /**
   * Drop the model the Project's agents use for this media kind without asking,
   * so its next generation shows a card. The server accepts it only from a window
   * on the host.
   */
  async function askAgainForGeneration(
    projectId: ProjectId,
    media: "image" | "video",
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined) return false;
    if (
      (media === "image" ? project.imageGenerationChoice : project.videoGenerationChoice) ===
      undefined
    )
      return true;
    return execute(
      {
        kind: "change-project-image-generation-choice",
        projectId,
        expectedVersion: project.version,
        ...(media === "video" ? { media } : {}),
      },
      media === "image"
        ? "Agents now ask before generating an image in this Project."
        : "Agents now ask before generating a video in this Project.",
    );
  }

  /** Set, replace, or (with an empty kit) clear the Project's brand kit. */
  async function setBrandKit(projectId: ProjectId, brandKit: CanvasDesignBrand): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined) return false;
    return execute(
      {
        kind: "change-project-brand-kit",
        projectId,
        expectedVersion: project.version,
        brandKit,
      },
      Object.keys(brandKit).length === 0 ? "Brand kit cleared." : "Brand kit saved.",
    );
  }

  /**
   * Choose which design system a folder or checkout Project follows, turn design
   * systems off for it, or (with `null`) return it to the automatic rule.
   */
  async function setDesignSystem(
    projectId: ProjectId,
    designSystem: DesignSystemChoice | null,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined || project.type === THREAD_ROUTE.text) return false;
    return execute(
      {
        kind: "change-project-design-system",
        projectId,
        expectedVersion: project.version,
        designSystem,
      },
      designSystem === null
        ? "This Project follows its top-level DESIGN.md again."
        : designSystem.kind === "none"
          ? "Design systems are off for this Project."
          : `This Project now follows ${designSystem.path}.`,
    );
  }

  /**
   * Bind a folder or checkout Project to a Linear team (and optional Linear project),
   * or pass `null` to clear the binding.
   */
  async function setLinearTarget(
    projectId: ProjectId,
    linearTarget: ProjectLinearTarget | null,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined || project.type === THREAD_ROUTE.text) return false;
    return execute(
      {
        kind: "change-project-linear-target",
        projectId,
        expectedVersion: project.version,
        linearTarget,
      },
      linearTarget === null
        ? "Linear binding removed."
        : linearTarget.projectName === undefined
          ? `Linear bound to ${linearTarget.teamName} (${linearTarget.teamKey}).`
          : `Linear bound to ${linearTarget.teamName} (${linearTarget.teamKey}) · ${linearTarget.projectName}.`,
    );
  }

  /**
   * Set, replace, or (with `null`) remove a checkout or folder Project's disposable
   * desktop recipe, entering or removing its cloud provider's key with it. The
   * key goes to the host in this one request and is kept nowhere here.
   */
  async function setDesktopRecipe(
    projectId: ProjectId,
    recipe: DesktopRecipe | null,
    key?: DesktopRecipeKeyChange,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.checkout && project?.type !== THREAD_ROUTE.folder)
      return false;
    return execute(
      {
        kind:
          project.type === THREAD_ROUTE.folder
            ? "change-work-project-desktop-recipe"
            : "change-code-project-desktop-recipe",
        projectId,
        expectedVersion: project.version,
        recipe,
        ...(key === undefined ? {} : { key }),
      },
      recipe === null
        ? "Desktop recipe removed."
        : key?.action === "remove"
          ? "Desktop key removed."
          : key?.action === "enter"
            ? "Desktop recipe and key saved."
            : "Desktop recipe saved.",
    );
  }

  /**
   * Save the whole list of a folder or checkout Project's terminal actions. The
   * host refuses an archived Project and a list that changes nothing.
   */
  async function setHooks(projectId: ProjectId, hooks: ProjectHooks): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.folder && project?.type !== THREAD_ROUTE.checkout)
      return false;
    return execute(
      { kind: "set-project-hooks", projectId, expectedVersion: project.version, hooks },
      "Project hooks saved.",
    );
  }

  async function setActions(
    projectId: ProjectId,
    actions: ReadonlyArray<ProjectAction>,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.checkout && project?.type !== THREAD_ROUTE.folder)
      return false;
    return execute(
      {
        kind:
          project.type === THREAD_ROUTE.checkout
            ? "change-code-project-actions"
            : "change-work-project-actions",
        projectId,
        expectedVersion: project.version,
        actions,
      },
      "Project actions saved.",
    );
  }

  /**
   * Turn a folder Project's developer surfaces (its actions) on or
   * off. The host journals who and when; it changes what the Project shows,
   * not what its threads may do.
   */
  async function setWorkDeveloperTools(projectId: ProjectId, enabled: boolean): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project?.type !== THREAD_ROUTE.folder) return false;
    if ((project.developerTools?.enabled ?? false) === enabled) return true;
    return execute(
      {
        kind: "change-work-project-developer-tools",
        projectId,
        expectedVersion: project.version,
        enabled,
      },
      enabled ? "Developer tools turned on." : "Developer tools turned off.",
    );
  }

  /** Restrict provider/model choices for folder and checkout turns in this Project. */
  async function setProviderPolicy(
    projectId: ProjectId,
    providerPolicy: ProjectProviderPolicy,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined || project.type === THREAD_ROUTE.text) return false;
    const current = project.providerPolicy ?? { mode: "all" as const, providerInstanceIds: [] };
    if (
      current.mode === providerPolicy.mode &&
      current.providerInstanceIds.length === providerPolicy.providerInstanceIds.length &&
      current.providerInstanceIds.every((id) =>
        providerPolicy.providerInstanceIds.some((candidate) => String(candidate) === String(id)),
      )
    ) {
      return true;
    }
    return execute(
      {
        kind: "change-project-provider-policy",
        projectId,
        expectedVersion: project.version,
        policy: providerPolicy,
      },
      "Project provider policy updated.",
    );
  }

  /** Sets whether agents in other Projects on this computer may read and work with threads here. */
  async function setCrossProjectThreadReads(
    projectId: ProjectId,
    enabled: boolean,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined || project.type === THREAD_ROUTE.text) return false;
    const crossProjectThreadReads = enabled ? "enabled" : "disabled";
    if (project.crossProjectThreadReads === crossProjectThreadReads) return true;
    return execute(
      {
        kind: "change-project-cross-project-thread-reads",
        projectId,
        expectedVersion: project.version,
        crossProjectThreadReads,
      },
      enabled
        ? "Agents in other Projects may now read and work with threads here."
        : "Agents in other Projects can no longer read or work with threads here.",
    );
  }

  /** Sets which key providers run as themselves in this folder or checkout Project. */
  async function setNativeProviders(
    projectId: ProjectId,
    providers: KeyProviderDriverKinds,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined || project.type === THREAD_ROUTE.text) return false;
    const current = project.nativeProviders ?? [];
    if (current.length === providers.length && current.every((kind) => providers.includes(kind))) {
      return true;
    }
    return execute(
      {
        kind: "change-project-native-providers",
        projectId,
        expectedVersion: project.version,
        providers,
      },
      "Project trust updated.",
    );
  }

  async function create(
    type: ProjectType,
    name: string,
    receiptId?: string,
    hostId: HostId = LOCAL_HOST_ID,
    initializeGit?: boolean,
  ): Promise<ProjectId | undefined> {
    const projectId = decodeProjectId(crypto.randomUUID());
    const base = { projectId, expectedVersion: 0 as AggregateVersion, name, hostId };
    let command: Parameters<ProjectClient["executeProject"]>[0];
    if (type === THREAD_ROUTE.text) {
      command = { kind: PROJECT_CREATION.createMemory, ...base };
    } else if (type === THREAD_ROUTE.folder) {
      if (receiptId === undefined) throw new Error("A native root selection is required.");
      command = {
        kind: PROJECT_CREATION.createFolder,
        ...base,
        receiptId: decodeBindingReceiptId(receiptId),
      };
    } else {
      if (receiptId === undefined) throw new Error("A native root selection is required.");
      command = {
        kind: PROJECT_CREATION.createCheckout,
        ...base,
        receiptId: decodeBindingReceiptId(receiptId),
        ...(initializeGit === true ? { initializeGit: true } : {}),
      };
    }
    return (await execute(command, "Project created.")) ? projectId : undefined;
  }

  /**
   * Makes each receipted folder its own checkout Project, named after the folder.
   * The host skips a folder an active checkout Project already holds and names
   * that Project instead, so adding a folder twice changes nothing.
   */
  async function addCodeFolders(
    folders: ReadonlyArray<ReceiptedFolder>,
    hostId: HostId = LOCAL_HOST_ID,
    initializeGit = false,
  ): Promise<ReadonlyArray<FolderAddOutcome>> {
    setErrorMessage(undefined);
    // Loaded on first use: with it in the window's first load, the start-up
    // bundle grew past its gzip budget (2026-12-14).
    const several = await import("./addSeveralFolders").catch(() => undefined);
    if (several === undefined) {
      return folders.map((folder) => ({
        status: "failed",
        displayName: folder.displayName,
        message: PROJECT_UNAVAILABLE,
      }));
    }
    const { addFoldersAsCodeProjects, describeFolderAdds } = several;
    const outcomes = await addFoldersAsCodeProjects(fallbackClient, folders, {
      hostId,
      initializeGit,
      unavailable: PROJECT_UNAVAILABLE,
    });
    if (outcomes.some((outcome) => outcome.status === "added")) await load("retry");
    if (mounted.current) announce(describeFolderAdds(outcomes));
    return outcomes;
  }

  /**
   * The Project a thread starts in when nobody chose one. The host provisions
   * it under the default folder on first use and hands back the same one after,
   * so the result is the Project to select, created or not.
   */
  async function ensureDefault(
    type: FolderBoundRoute,
    hostId: HostId = LOCAL_HOST_ID,
  ): Promise<{ readonly projectId: ProjectId; readonly name: string } | undefined> {
    setErrorMessage(undefined);
    try {
      const result = await fallbackClient.executeProject({
        kind: "ensure-default-project",
        projectId: decodeProjectId(crypto.randomUUID()),
        expectedVersion: 0 as AggregateVersion,
        projectType: type,
        hostId,
      });
      if (result.kind !== "default-project-ensured") return undefined;
      if (result.created) {
        await load("retry");
        if (!mounted.current) return undefined;
        announce("Project created in the default folder.");
      }
      return { projectId: result.project.id, name: result.project.name };
    } catch (error) {
      if (!mounted.current) return undefined;
      const message = failureMessage(error, PROJECT_UNAVAILABLE);
      setErrorMessage(message);
      announce(message);
      return undefined;
    }
  }

  function createScratch(
    title: string,
    hostId: HostId = LOCAL_HOST_ID,
  ): Promise<CreateScratchProjectOutcome> {
    return createScratchFor(THREAD_ROUTE.folder, title, hostId);
  }

  function createCodeScratch(
    title: string,
    hostId: HostId = LOCAL_HOST_ID,
  ): Promise<CreateScratchProjectOutcome<typeof THREAD_ROUTE.checkout>> {
    return createScratchFor(THREAD_ROUTE.checkout, title, hostId);
  }

  /** Every thread started with No Project gets its own host-created folder. */
  async function createScratchFor<T extends BoundProject["type"]>(
    projectType: T,
    title: string,
    hostId: HostId,
  ): Promise<CreateScratchProjectOutcome<T>> {
    const projectId = decodeProjectId(crypto.randomUUID());
    const input = {
      projectId,
      hostId,
      title: title.trim().slice(0, 200).trimEnd() || "Untitled thread",
      ...(projectType === THREAD_ROUTE.checkout ? { projectType } : {}),
    };
    setErrorMessage(undefined);
    try {
      let created: CreatedScratchProject;
      if (fallbackClient.createScratchProject !== undefined) {
        created = await fallbackClient.createScratchProject(input);
      } else {
        const result = await fallbackClient.executeProject({
          kind: "create-scratch-project",
          expectedVersion: 0 as AggregateVersion,
          ...input,
        });
        if (result.kind !== "scratch-project-created") {
          return { status: "refused", message: PROJECT_UNAVAILABLE };
        }
        created = result;
      }
      const { project, warning } = created;
      if (!matchesScratchProjectResult(project, projectId, projectType, "created")) {
        return { status: "refused", message: PROJECT_UNAVAILABLE };
      }
      await load("revision");
      if (!mounted.current) return { status: "refused", message: PROJECT_UNAVAILABLE };
      return {
        status: "created",
        project,
        ...(warning === undefined ? {} : { warning }),
      };
    } catch (error) {
      if (!mounted.current) return { status: "refused", message: PROJECT_UNAVAILABLE };
      const message = failureMessage(error, PROJECT_UNAVAILABLE);
      setErrorMessage(message);
      announce(message);
      return { status: "refused", message };
    }
  }

  /**
   * The host runs an optional `git init` before journaling promotion. Only Work
   * needs a second command at the promoted version to show its Git panels.
   */
  async function promoteScratch(
    projectId: ProjectId,
    name: string,
    initializeGit = false,
  ): Promise<PromoteScratchProjectOutcome> {
    const project = projectById.get(projectId);
    if (
      project === undefined ||
      project.type === THREAD_ROUTE.text ||
      project.origin !== "scratch" ||
      project.lifecycle !== "active"
    ) {
      return { status: "refused", message: "Project was not found." };
    }
    const normalizedName = name.trim();
    if (normalizedName === "") {
      return { status: "refused", message: "Enter a Project name." };
    }
    setErrorMessage(undefined);
    const input = {
      projectId,
      expectedVersion: project.version,
      name: normalizedName,
      ...(initializeGit ? { initializeGit: true as const } : {}),
    };
    let promoted: BoundProject;
    try {
      if (fallbackClient.promoteScratchProject !== undefined) {
        promoted = await fallbackClient.promoteScratchProject({
          ...input,
          ...(project.type === THREAD_ROUTE.checkout ? { projectType: project.type } : {}),
        });
      } else {
        const result = await fallbackClient.executeProject({
          kind: "promote-scratch-project",
          ...input,
        });
        if (result.kind !== "scratch-project-promoted") {
          return { status: "refused", message: PROJECT_UNAVAILABLE };
        }
        promoted = result.project;
      }
      if (
        !matchesScratchProjectResult(promoted, projectId, project.type, "promoted") ||
        promoted.binding.canonicalRoot !== project.binding.canonicalRoot ||
        promoted.bindingHistory.at(-1)?.revisionId !== project.bindingRevisionId
      ) {
        return { status: "refused", message: PROJECT_UNAVAILABLE };
      }
    } catch (error) {
      if (!mounted.current) return { status: "refused", message: PROJECT_UNAVAILABLE };
      if (failureCategory(error) === "conflict") {
        await load("conflict");
        return { status: "refused", message: PROJECT_CHANGED_ELSEWHERE };
      }
      const message = failureMessage(error, PROJECT_UNAVAILABLE);
      setErrorMessage(message);
      announce(message);
      return { status: "refused", message };
    }

    let developerToolsWarning: string | undefined;
    if (
      initializeGit &&
      promoted.type === THREAD_ROUTE.folder &&
      promoted.developerTools?.enabled !== true
    ) {
      try {
        await fallbackClient.executeProject({
          kind: "change-work-project-developer-tools",
          projectId: promoted.id,
          expectedVersion: promoted.version,
          enabled: true,
        });
      } catch (error) {
        developerToolsWarning = failureMessage(
          error,
          "Project created, but Developer tools could not be turned on.",
        );
      }
    }

    await load("revision");
    if (!mounted.current) return { status: "refused", message: PROJECT_UNAVAILABLE };
    announce(`${promoted.name} is now a Project.`);
    return {
      status: "promoted",
      project: promoted,
      ...(developerToolsWarning === undefined ? {} : { developerToolsWarning }),
    };
  }

  async function rename(projectId: ProjectId, name: string): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined) return false;
    return execute(
      { kind: "rename-project", projectId, expectedVersion: project.version, name },
      "Project renamed.",
    );
  }

  /** Set or clear (`null`) the Project's identity colour. */
  async function setColor(projectId: ProjectId, color: ProjectColor | null): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined) return false;
    if ((project.color ?? null) === color) return true;
    return execute(
      { kind: "change-project-color", projectId, expectedVersion: project.version, color },
      color === null ? "Project color cleared." : "Project color updated.",
    );
  }

  async function move(
    projectId: ProjectId,
    pinned: boolean,
    beforeProjectId?: ProjectId,
    afterProjectId?: ProjectId,
  ): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined) return false;
    return execute(
      {
        kind: "move-project",
        projectId,
        expectedVersion: project.version,
        pinned,
        ...(beforeProjectId === undefined ? {} : { beforeProjectId }),
        ...(afterProjectId === undefined ? {} : { afterProjectId }),
      },
      pinned ? "Project pinned." : "Project unpinned.",
    );
  }

  async function setArchived(projectId: ProjectId, archived: boolean): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined) return false;
    return execute(
      {
        kind: "change-project-lifecycle",
        projectId,
        expectedVersion: project.version,
        lifecycle: archived ? "archived" : "active",
      },
      archived ? "Project archived." : "Project restored.",
    );
  }

  async function relink(projectId: ProjectId, receiptId: string): Promise<boolean> {
    const project = projectById.get(projectId);
    if (project === undefined || project.type === THREAD_ROUTE.text) return false;
    return execute(
      {
        kind: "relink-project",
        projectId,
        expectedVersion: project.version,
        receiptId: decodeBindingReceiptId(receiptId),
      },
      "Project root relinked.",
    );
  }

  /**
   * Add the folder a picker receipt names to a folder or checkout Project beside its
   * main folder. The host refuses the home folder, system and credential
   * folders, and any folder that overlaps one the Project already has.
   */
  async function addExtraFolder(
    projectId: ProjectId,
    receiptId: string,
    confirmHomeFolder = false,
  ): Promise<ExtraFolderChange> {
    const project = projectById.get(projectId);
    if (project === undefined || project.type === THREAD_ROUTE.text) {
      return {
        status: "refused",
        message: "Choose a Project with a folder before adding extra folders.",
      };
    }
    return executeReporting(
      {
        kind: "add-project-extra-folder",
        projectId,
        expectedVersion: project.version,
        receiptId: decodeBindingReceiptId(receiptId),
        ...(confirmHomeFolder ? { confirmHomeFolder: true as const } : {}),
      },
      "Folder added to the Project.",
      (result) =>
        result.kind === "project-extra-folder-needs-confirmation"
          ? {
              status: "needs-confirmation",
              canonicalRoot: result.canonicalRoot,
              receiptId: String(result.receiptId),
              warning: result.warning,
            }
          : undefined,
    );
  }

  async function removeExtraFolder(
    projectId: ProjectId,
    canonicalRoot: string,
  ): Promise<ProjectChange> {
    const project = projectById.get(projectId);
    if (project === undefined || project.type === THREAD_ROUTE.text) {
      return {
        status: "refused",
        message: "Choose a Project with a folder before adding extra folders.",
      };
    }
    return executeReporting(
      {
        kind: "remove-project-extra-folder",
        projectId,
        expectedVersion: project.version,
        canonicalRoot,
      },
      "Folder removed from the Project.",
    );
  }

  async function search(query: string): Promise<void> {
    const request = ++searchGeneration.current;
    const normalized = query.trim();
    setSearchResults([]);
    setSearchErrorMessage(undefined);
    if (normalized === "") {
      setSearchStatus("idle");
      announce("");
      return;
    }
    setSearchStatus("searching");
    try {
      const results = await fallbackClient.search(normalized);
      if (!mounted.current || request !== searchGeneration.current) return;
      setSearchResults(results);
      setSearchStatus("success");
    } catch {
      if (!mounted.current || request !== searchGeneration.current) return;
      setSearchStatus("error");
      setSearchErrorMessage("Project search is unavailable. Try again or enter a new query.");
    }
  }

  async function executeMemory(
    command: MemoryCommand,
    successMessage: string,
    visibleProjectId: ProjectId,
    lockAlreadyHeld = false,
    disclosureGeneration = memoryDisclosureGeneration.current,
  ): Promise<boolean> {
    if (!lockAlreadyHeld) {
      if (memoryOperation.current) return false;
      memoryOperation.current = true;
      setMemoryBusy(true);
    }
    setMemoryErrorMessage(undefined);
    try {
      await fallbackClient.executeMemory(command);
      if (disclosureGeneration !== memoryDisclosureGeneration.current) return true;
      await loadMemory(visibleProjectId, "refresh");
      if (!mounted.current || disclosureGeneration !== memoryDisclosureGeneration.current)
        return true;
      announce(successMessage);
      return true;
    } catch (error) {
      if (!mounted.current || disclosureGeneration !== memoryDisclosureGeneration.current)
        return false;
      if (failureCategory(error) === "conflict") {
        await loadMemory(visibleProjectId, "conflict");
        return false;
      }
      const message = failureMessage(error, PROJECT_UNAVAILABLE);
      setMemoryErrorMessage(message);
      announce(message);
      return false;
    } finally {
      memoryOperation.current = false;
      if (mounted.current) setMemoryBusy(false);
    }
  }

  async function createMemory(kind: MemoryKind, content: string): Promise<boolean> {
    if (memory === undefined) return false;
    return executeMemory(
      {
        kind: "create-memory-entry",
        projectId: memory.projectId,
        entryId: decodeMemoryEntryId(crypto.randomUUID()),
        memoryKind: kind,
        content,
        expectedVersion: memoryVersion(memory),
      },
      "Project memory added.",
      memory.projectId,
    );
  }

  async function supersedeMemory(entryId: MemoryEntryId, content: string): Promise<boolean> {
    if (memory === undefined) return false;
    return executeMemory(
      {
        kind: "supersede-memory-entry",
        projectId: memory.projectId,
        entryId,
        successorEntryId: decodeMemoryEntryId(crypto.randomUUID()),
        content,
        expectedVersion: memoryVersion(memory),
      },
      "Project memory replaced with an audited successor.",
      memory.projectId,
    );
  }

  async function retractMemory(entryId: MemoryEntryId, reason: string): Promise<boolean> {
    if (memory === undefined) return false;
    return executeMemory(
      {
        kind: "retract-memory-entry",
        projectId: memory.projectId,
        entryId,
        reason,
        expectedVersion: memoryVersion(memory),
      },
      "Project memory retracted.",
      memory.projectId,
    );
  }

  async function transferMemory(
    sourceEntryId: MemoryEntryId,
    destinationProjectId: ProjectId,
  ): Promise<boolean> {
    if (memory === undefined) return false;
    if (memoryOperation.current) return false;
    const sourceProjectId = memory.projectId;
    const disclosureGeneration = memoryDisclosureGeneration.current;
    memoryOperation.current = true;
    setMemoryBusy(true);
    let destinationMemory: ProjectMemoryView;
    try {
      destinationMemory = await fallbackClient.memory(destinationProjectId);
    } catch (error) {
      if (mounted.current && disclosureGeneration === memoryDisclosureGeneration.current) {
        const message = failureMessage(error, PROJECT_UNAVAILABLE);
        setMemoryErrorMessage(message);
        announce(message);
      }
      memoryOperation.current = false;
      if (mounted.current) setMemoryBusy(false);
      return false;
    }
    if (
      !mounted.current ||
      disclosureGeneration !== memoryDisclosureGeneration.current ||
      memoryOwnerProjectId.current !== sourceProjectId
    ) {
      memoryOperation.current = false;
      if (mounted.current) setMemoryBusy(false);
      return false;
    }
    return executeMemory(
      {
        kind: "transfer-memory-entry",
        sourceProjectId,
        sourceEntryId,
        destinationProjectId,
        destinationEntryId: decodeMemoryEntryId(crypto.randomUUID()),
        expectedVersion: memoryVersion(destinationMemory),
      },
      "Project memory transferred with provenance.",
      sourceProjectId,
      true,
      disclosureGeneration,
    );
  }

  const projects = useMemo(
    () => state.active.filter((project) => project.type === options.activeMode),
    [options.activeMode, state.active],
  );
  const archivedProjects = useMemo(
    () => state.archived.filter((project) => project.type === options.activeMode),
    [options.activeMode, state.archived],
  );
  const activeProject =
    options.activeProjectId === undefined ? undefined : projectById.get(options.activeProjectId);
  const availabilityByProject = useMemo(
    () => new Map(state.availability.map((availability) => [availability.projectId, availability])),
    [state.availability],
  );

  const scanProviderFolders = useCallback(
    (signal?: AbortSignal): Promise<ProviderFolderScanResult> | undefined =>
      fallbackClient.scanProviderFolders?.(signal),
    [fallbackClient],
  );

  const importProviderFolders = useCallback(
    async (
      folderIds: readonly [DiscoveredProviderFolderId, ...DiscoveredProviderFolderId[]],
    ): Promise<ImportProviderFoldersResult | undefined> => {
      if (fallbackClient.importProviderFolders === undefined) return undefined;
      const result = await fallbackClient.importProviderFolders({ folderIds });
      if (
        result.status === "completed" &&
        result.results.some((item) => item.status === "created")
      ) {
        await load("retry");
      }
      return result;
    },
    [fallbackClient, load],
  );

  return {
    activeProject,
    allProjects,
    announcement: announcement.message,
    announcementSequence: announcement.sequence,
    archivedProjects,
    availabilityByProject,
    client: fallbackClient,
    create,
    addCodeFolders,
    createScratch,
    createCodeScratch,
    ensureDefault,
    promoteScratch,
    importProviderFolders,
    scanProviderFolders,
    createMemory,
    clearMemory,
    errorMessage,
    move,
    memory,
    memoryBusy,
    memoryErrorMessage,
    memoryRevision,
    memoryStatus,
    projects,
    refreshAvailability: () => load("refresh"),
    relink,
    addExtraFolder,
    removeExtraFolder,
    rename,
    retry: () => load("retry"),
    retryMemory: loadMemory,
    touchMemoryRevision: advanceMemoryRevision,
    search,
    searchErrorMessage,
    searchResults,
    searchStatus,
    setCodeAccessPersistence,
    setColor,
    setGithubProfile,
    setNewThreadWorkspace,
    setCodePermissionMode,
    setAccessLimit,
    setCodeAutoReviewer,
    setCodePullRequestBackgroundRefresh,
    setCodeAgentMerge,
    setCodeOwnToolchain,
    setCodeAgentPullRequestComments,
    setCodeAgentDefaultBranchPush,
    setCodeAgentOwnBranchReplace,
    setCodeIssueUpdates,
    setProviderPolicy,
    setCrossProjectThreadReads,
    setNativeProviders,
    setAgentMemoryWrites,
    askAgainForGeneration,
    setBrandKit,
    setDesignSystem,
    setLinearTarget,
    setDesktopRecipe,
    setActions,
    setHooks,
    setWorkStatusFile,
    setWorkDeveloperTools,
    setArchived,
    status,
    supersedeMemory,
    retractMemory,
    transferMemory,
    loadMemory,
  };
}

function memoryVersion(view: ProjectMemoryView): AggregateVersion {
  return Math.max(
    0,
    ...view.active.map((entry) => entry.version),
    ...view.history.map((entry) => entry.version),
  ) as AggregateVersion;
}

function required(value: string | undefined): string {
  if (value === undefined || value.trim() === "") {
    throw new Error("Octant Project authority is unavailable.");
  }
  return value;
}

function failureCategory(error: unknown): string {
  return typeof error === "object" && error !== null && "category" in error
    ? String(error.category)
    : "unavailable";
}
