import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { lstat } from "node:fs/promises";
import { Effect } from "effect";
import {
  isAcpAgentKind,
  decodeThreadId,
  type ThreadId,
  decodeThreadWorkingDirectory,
  type CodeCheckoutId,
  type CodeCheckoutIdentity,
  type ThreadWithCheckout,
  type Project,
  type ProjectId,
  type ProviderExecutionPolicy,
  type ProviderInstance,
  type ProviderInstanceId,
  type ProviderModel,
  type ProviderProbeResult,
  type ProviderMention,
  type ProviderSlashCommand,
  type ThreadNativeSetupRequest,
  type ThreadWorkingDirectory,
  type WindowId,
  type ThreadWithFolderGrant,
  type WorktreeReceiptId,
} from "@octant/contracts";
import {
  accountRunsAsItself,
  isKeyProviderDriverKind,
  isProviderAllowedByProjectPolicy,
} from "@octant/domain";
import { windowAdmitsProject, type WindowReach } from "@octant/domain/shell-policy";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import { isProjectMainExistingWorktree } from "../checkout/codeCheckoutRootResolver";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import { createHostPersonScopes, createPersonProjectReach } from "../hostPersonScope";
import { resolveBoundThreadWorkingDirectory } from "../threadWorkingDirectoryAuthority";
import { projectTrustsProvider, sessionNativeSetup } from "./providerNativeSetup";

export type ThreadProviderMentionsRequest = Extract<
  ThreadNativeSetupRequest,
  { readonly kind: "mentions" | "draft-mentions" }
>;

export interface ProjectModelSelection {
  readonly windowId: WindowId;
  readonly request: ThreadProviderMentionsRequest;
  readonly modelId: ProviderModel["id"];
  readonly strict?: boolean | undefined;
}

/** Only the selecting thread sees this verified model. The account observation is unchanged. */
export function withVerifiedProjectModel(
  account: ProviderProbeResult,
  models: readonly ProviderModel[],
  selected: ProviderModel["id"],
): ProviderProbeResult {
  const verified = models.find(
    (model) => model.id === selected && model.verification === "verified",
  );
  if (!verified) return account;
  if (account.readiness === "unauthenticated") {
    const { message: _message, unauthenticatedReason: _reason, ...rest } = account;
    return { ...rest, readiness: "ready", models: [...account.models, verified] };
  }
  if (account.readiness !== "ready" && account.readiness !== "degraded") return account;
  return { ...account, models: [...account.models, verified] };
}

export type ThreadProviderMentionsOutcome =
  | {
      readonly status: "ok";
      readonly mentions: ReadonlyArray<ProviderMention>;
      readonly commands?: ReadonlyArray<ProviderSlashCommand>;
      readonly models?: ReadonlyArray<ProviderModel>;
    }
  | { readonly status: "unauthorized" };

export interface ThreadProviderMentionsAccessOptions {
  readonly listLiveWindowIds: () => ReadonlyArray<WindowId>;
  readonly readWorkspace: (windowId: WindowId) => WindowReach | undefined;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  readonly readDevices: () => ReadonlyArray<{
    readonly device_id: string;
    readonly state: "active" | "revoked" | "expired";
  }>;
  readonly approvedByPerson: (deviceId: string) => boolean;
  readonly isRestrictedDeviceScope: (scopeId: WindowId) => boolean;
}

/**
 * Per-window and per-principal Project access check for thread and draft
 * provider mentions. A live local window may read only Projects bound to its
 * persisted workspace (lead or visible pane) for that mode; a device the
 * host's own person paired may read active Projects; any closed window,
 * unproved device, or restricted device is refused.
 */
export function createThreadProviderMentionsAccess(
  options: ThreadProviderMentionsAccessOptions,
): (windowId: WindowId, projectId: ProjectId, mode: FolderBoundRoute) => boolean {
  const hostPersonScopes = createHostPersonScopes({
    localWindows: options.listLiveWindowIds,
    devices: options.readDevices,
    approvedByPerson: options.approvedByPerson,
    // Only the device actor is read here; the level is judged by
    // `isRestrictedDeviceScope` below.
    hasFullAccess: () => true,
  });
  const isActiveProject = (projectId: ProjectId, mode: FolderBoundRoute): boolean => {
    const project = options.readProject(projectId);
    return project !== undefined && project.type === mode && project.lifecycle === "active";
  };
  return createPersonProjectReach<ProjectId, FolderBoundRoute>({
    windowHoldsProject: (scopeId, projectId, mode) => {
      const live = options
        .listLiveWindowIds()
        .some((windowId) => String(windowId) === String(scopeId));
      if (!live || !isActiveProject(projectId, mode)) return false;
      const workspace = options.readWorkspace(scopeId);
      return workspace !== undefined && windowAdmitsProject(workspace, mode, projectId);
    },
    isPersonPairedDevice: (scopeId) =>
      hostPersonScopes.deviceActor(scopeId) !== undefined &&
      !options.isRestrictedDeviceScope(scopeId),
    isActiveProject,
  });
}

export interface ThreadProviderMentionsSources {
  readonly canAccessProject: (
    windowId: WindowId,
    projectId: ProjectId,
    mode: FolderBoundRoute,
  ) => Promise<boolean> | boolean;
  readonly readThreadWithCheckout: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  readonly readCodeCheckout: (checkoutId: CodeCheckoutId) => CodeCheckoutIdentity | undefined;
  readonly readThreadWithFolderGrant: (threadId: ThreadId) => ThreadWithFolderGrant | undefined;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  readonly readProviderInstance: (id: ProviderInstanceId) => ProviderInstance | undefined;
  readonly readThreadNativeSetup?: (threadId: string) => "on" | "off" | undefined;
  readonly readDraftStrict?: () => boolean;
  readonly readStrict?: (threadId: string) => boolean;
  readonly isServerProject: (projectId: ProjectId) => boolean;
  readonly resolveManagedWorktreePath: (
    receiptId: WorktreeReceiptId,
  ) => Promise<string | undefined>;
  /**
   * Shared fail-closed checkout-root resolver used by the host for every Code
   * checkout kind (Project main folder, external linked worktree, managed
   * worktree, or plain folder). When present, takes precedence over the legacy
   * `resolveManagedWorktreePath` fallback.
   */
  readonly resolveCheckoutRoot?: (
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    project: Extract<Project, { readonly type: typeof THREAD_ROUTE.checkout }>,
  ) => Promise<string | undefined>;
  readonly resolveWorkingDirectory?: (
    root: string,
    relative: ThreadWorkingDirectory,
  ) => Promise<string>;
  readonly isDirectory?: (path: string) => Promise<boolean>;
  readonly observedMentions: (
    instanceId: ProviderInstanceId,
  ) => ReadonlyArray<ProviderMention> | undefined;
  readonly observedCommands?: (
    instanceId: ProviderInstanceId,
  ) => ReadonlyArray<ProviderSlashCommand> | undefined;
  readonly observedProjectCommands?: (
    instanceId: ProviderInstanceId,
    projectRoot: string,
  ) => ReadonlyArray<ProviderSlashCommand> | undefined;
  readonly resolveDriver: (instanceId: ProviderInstanceId) => ProviderDriver | undefined;
}

/**
 * The provider's own skills and plugins available for a folder or checkout thread
 * (or draft) in its bound folder, for the composer's `@` menu.
 *
 * Project skills are queried and returned ONLY when the thread's launch
 * actually loads them (`nativeSetup.skills === true`), for the thread's own
 * local folder (`cwd` / checkout / working directory). When Project skills are
 * off, when the thread has no local folder (Chat, a server Project, an
 * unavailable checkout), or when the driver does not list folder skills, only
 * the account's own observed mentions are returned — zero Project rows, no
 * disabled or greyed entries.
 */
export async function readThreadProviderMentions(
  sources: ThreadProviderMentionsSources,
  windowId: WindowId,
  request: ThreadProviderMentionsRequest,
  verifyModelId?: ProviderModel["id"],
): Promise<ThreadProviderMentionsOutcome> {
  const accountOnly = (
    targetInstanceId: ProviderInstanceId,
    allowClaudeSkills?: boolean,
  ): ReadonlyArray<ProviderMention> => {
    if (request.modelsFor !== undefined) return [];
    const target = sources.readProviderInstance(targetInstanceId);
    const claudeAllowed =
      allowClaudeSkills ??
      (target !== undefined && "nativeSetup" in target ? accountRunsAsItself(target) : true);
    const hideClaudeSkills = target?.driverKind === "claude" && !claudeAllowed;
    return (sources.observedMentions(targetInstanceId) ?? []).filter(
      (mention) => mention.scope !== "project" && (!hideClaudeSkills || mention.kind !== "skill"),
    );
  };
  const scopedCommands = (
    targetInstanceId: ProviderInstanceId,
    root?: string,
    allowClaudeSkills?: boolean,
  ): { readonly commands?: ReadonlyArray<ProviderSlashCommand> } => {
    if (request.modelsFor !== undefined) return {};
    const projectCommands =
      root === undefined ? undefined : sources.observedProjectCommands?.(targetInstanceId, root);
    const commands = projectCommands ?? sources.observedCommands?.(targetInstanceId);
    if (commands === undefined) return {};
    const target = sources.readProviderInstance(targetInstanceId);
    const claudeAllowed =
      allowClaudeSkills ??
      (target !== undefined && "nativeSetup" in target ? accountRunsAsItself(target) : true);
    if (target?.driverKind !== "claude" || claudeAllowed) return { commands };
    const disabledSkillNames = new Set(
      (sources.observedMentions(targetInstanceId) ?? [])
        .filter((mention) => mention.kind === "skill" && mention.invocation === "/")
        .map((mention) => mention.name.toLowerCase()),
    );
    if (disabledSkillNames.size === 0) return { commands };
    return {
      commands: commands.filter((command) => !disabledSkillNames.has(command.name.toLowerCase())),
    };
  };
  const isDirectory = sources.isDirectory ?? isRealDirectory;
  const resolveWorkingDirectory =
    sources.resolveWorkingDirectory ?? resolveBoundThreadWorkingDirectory;
  const verifiedDirectory = async (path: string | undefined): Promise<string | undefined> =>
    path !== undefined && (await isDirectory(path)) ? path : undefined;

  const nativeSetupSources = {
    ...(sources.readDraftStrict === undefined ? {} : { readDraftStrict: sources.readDraftStrict }),
    readProviderInstance: sources.readProviderInstance,
    readProject: sources.readProject,
    ...(sources.readThreadNativeSetup === undefined
      ? {}
      : { readThreadNativeSetup: sources.readThreadNativeSetup }),
    ...(sources.readStrict === undefined ? {} : { readStrict: sources.readStrict }),
  };

  let instanceId: ProviderInstanceId;
  let project: Project | undefined;
  let projectRoot: string | undefined;
  let nativeSetup: ReturnType<typeof sessionNativeSetup>;
  let effectiveStrict = true;
  let effectiveExecutionPolicy: ProviderExecutionPolicy = "approval-gated";

  if (request.kind === "draft-mentions") {
    if (!(await sources.canAccessProject(windowId, request.projectId, request.mode))) {
      return { status: "unauthorized" };
    }
    instanceId = request.providerInstanceId;
    project = sources.readProject(request.projectId);
    effectiveStrict = sources.readDraftStrict?.() ?? true;
    effectiveExecutionPolicy =
      request.mode === THREAD_ROUTE.checkout
        ? (request.executionPolicy ?? "approval-gated")
        : request.executionPolicy === "auto-accept-edits"
          ? "auto-accept-edits"
          : "approval-gated";
    if (
      project === undefined ||
      project.type !== request.mode ||
      project.lifecycle !== "active" ||
      sources.isServerProject(project.id)
    ) {
      return { status: "ok", mentions: accountOnly(instanceId), ...scopedCommands(instanceId) };
    }
    projectRoot = await verifiedDirectory(project.binding.canonicalRoot);
    nativeSetup = sessionNativeSetup(nativeSetupSources, {
      providerInstanceId: instanceId,
      projectId: project.id,
      mode: request.mode,
      executionPolicy: effectiveExecutionPolicy,
    });
  } else if (request.mode === THREAD_ROUTE.checkout) {
    const thread = sources.readThreadWithCheckout(decodeThreadId(request.threadId));
    if (thread === undefined || thread.lifecycle === "archived") {
      return { status: "ok", mentions: [] };
    }
    if (!(await sources.canAccessProject(windowId, thread.projectId, THREAD_ROUTE.checkout))) {
      return { status: "unauthorized" };
    }
    instanceId = request.modelsFor ?? thread.providerInstanceId;
    project = sources.readProject(thread.projectId);
    effectiveStrict = sources.readStrict?.(request.threadId) ?? true;
    effectiveExecutionPolicy = thread.executionPolicy;
    const checkout = sources.readCodeCheckout(thread.checkoutId);
    const latest =
      project?.type === THREAD_ROUTE.checkout ? project.bindingHistory.at(-1) : undefined;
    if (
      project === undefined ||
      project.type !== THREAD_ROUTE.checkout ||
      project.lifecycle !== "active" ||
      sources.isServerProject(project.id) ||
      checkout === undefined ||
      checkout.kind === "remote-root" ||
      latest === undefined ||
      String(latest.revisionId) !== String(thread.bindingRevisionId)
    ) {
      return { status: "ok", mentions: accountOnly(instanceId), ...scopedCommands(instanceId) };
    }
    let checkoutRoot: string | undefined;
    if (sources.resolveCheckoutRoot !== undefined) {
      checkoutRoot = await sources.resolveCheckoutRoot(thread, checkout, project);
    } else if (checkout.kind === "managed-worktree") {
      checkoutRoot = await sources.resolveManagedWorktreePath(checkout.ownershipReceiptId);
    } else if (
      checkout.kind === "existing-worktree" &&
      thread.repositoryId !== undefined &&
      checkout.repositoryId !== undefined &&
      !isProjectMainExistingWorktree({
        projectId: String(thread.projectId),
        bindingRevisionId: String(thread.bindingRevisionId),
        repositoryId: String(thread.repositoryId),
        checkoutId: String(checkout.id),
        canonicalRoot: project.binding.canonicalRoot,
      })
    ) {
      checkoutRoot = undefined;
    } else {
      checkoutRoot = project.binding.canonicalRoot;
    }
    if (checkoutRoot !== undefined) {
      if (thread.workingFolderId !== undefined) {
        const selectedRoot = approvedWorkingFolderRoot(
          project,
          thread.workingFolderId,
          checkoutRoot,
        );
        if (selectedRoot !== undefined) {
          const resolved = await resolveWorkingDirectory(
            selectedRoot,
            thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
          ).catch(() => undefined);
          projectRoot = await verifiedDirectory(resolved);
        }
      } else {
        projectRoot = await verifiedDirectory(checkoutRoot);
      }
    }
    nativeSetup = sessionNativeSetup(nativeSetupSources, {
      providerInstanceId: instanceId,
      projectId: thread.projectId,
      threadId: String(thread.id),
      mode: THREAD_ROUTE.checkout,
      executionPolicy: effectiveExecutionPolicy,
    });
  } else {
    const thread = sources.readThreadWithFolderGrant(decodeThreadId(request.threadId));
    if (thread === undefined || thread.lifecycle !== "active") {
      return { status: "ok", mentions: [] };
    }
    if (!(await sources.canAccessProject(windowId, thread.projectId, THREAD_ROUTE.folder))) {
      return { status: "unauthorized" };
    }
    instanceId = request.modelsFor ?? thread.providerInstanceId;
    project = sources.readProject(thread.projectId);
    effectiveStrict = sources.readStrict?.(request.threadId) ?? true;
    // Matches FolderTurnService's launch policy so `@` never offers skills a turn switches off.
    effectiveExecutionPolicy =
      thread.access === "auto-accept-edits" ? "auto-accept-edits" : "approval-gated";
    const latest =
      project?.type === THREAD_ROUTE.folder ? project.bindingHistory.at(-1) : undefined;
    if (
      project === undefined ||
      project.type !== THREAD_ROUTE.folder ||
      project.lifecycle !== "active" ||
      sources.isServerProject(project.id) ||
      thread.bindingRevisionId === undefined ||
      latest === undefined ||
      String(latest.revisionId) !== String(thread.bindingRevisionId)
    ) {
      return { status: "ok", mentions: accountOnly(instanceId), ...scopedCommands(instanceId) };
    }
    const selectedRoot = approvedWorkingFolderRoot(project, thread.workingFolderId);
    if (selectedRoot !== undefined) {
      const resolved = await resolveWorkingDirectory(
        selectedRoot,
        thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
      ).catch(() => undefined);
      projectRoot = await verifiedDirectory(resolved);
    }
    nativeSetup = sessionNativeSetup(nativeSetupSources, {
      providerInstanceId: instanceId,
      projectId: thread.projectId,
      threadId: String(thread.id),
      mode: THREAD_ROUTE.folder,
      executionPolicy: effectiveExecutionPolicy,
    });
  }

  const instance = sources.readProviderInstance(instanceId);
  if (instance === undefined || !instance.enabled) {
    return { status: "ok", mentions: [] };
  }
  if (request.modelsFor !== undefined) {
    if (
      instanceId !== request.modelsFor ||
      !isProviderAllowedByProjectPolicy(project, instance) ||
      nativeSetup?.projectCode !== true ||
      projectRoot === undefined
    )
      return { status: "ok", mentions: [] };
    const list = sources.resolveDriver(instanceId)?.listProjectModels;
    if (list === undefined) return { status: "ok", mentions: [] };
    const models = await Effect.runPromise(
      list({
        instanceId,
        projectRoot,
        nativeSetup,
        strict: effectiveStrict,
        ...(verifyModelId === undefined ? {} : { verifyModelId }),
      }),
    ).catch(() => []);
    return { status: "ok", mentions: [], models };
  }
  // Only return Project-cached slash commands when the thread's actual launch
  // policy admits Project config/commands (revoking trust, turning thread setup
  // off, or entering Plan falls back to account-level commands).
  const allowProjectCommands =
    projectRoot !== undefined &&
    (isKeyProviderDriverKind(instance.driverKind)
      ? instance.driverKind === "claude"
        ? nativeSetup?.skills === true && nativeSetup?.projectCode === true
        : nativeSetup?.projectCode === true
      : isAcpAgentKind(instance.driverKind)
        ? effectiveExecutionPolicy !== "plan" &&
          project !== undefined &&
          projectTrustsProvider(project, instance.driverKind, effectiveStrict)
        : false);
  const commandsScopeRoot = allowProjectCommands ? projectRoot : undefined;
  const allowClaudeSkills = nativeSetup?.skills === true;
  if (nativeSetup?.skills !== true || projectRoot === undefined) {
    return {
      status: "ok",
      mentions: accountOnly(instanceId, allowClaudeSkills),
      ...scopedCommands(instanceId, commandsScopeRoot, allowClaudeSkills),
    };
  }
  const driver = sources.resolveDriver(instanceId);
  const listMentions = driver?.listMentions;
  if (listMentions === undefined) {
    return {
      status: "ok",
      mentions: accountOnly(instanceId, allowClaudeSkills),
      ...scopedCommands(instanceId, commandsScopeRoot, allowClaudeSkills),
    };
  }
  try {
    const mentions = await Effect.runPromise(
      listMentions({ instanceId, projectRoot, nativeSetup }),
    );
    return {
      status: "ok",
      mentions,
      ...scopedCommands(instanceId, commandsScopeRoot, allowClaudeSkills),
    };
  } catch {
    return {
      status: "ok",
      mentions: accountOnly(instanceId, allowClaudeSkills),
      ...scopedCommands(instanceId, commandsScopeRoot, allowClaudeSkills),
    };
  }
}

async function isRealDirectory(path: string): Promise<boolean> {
  try {
    const stat = await lstat(path);
    return !stat.isSymbolicLink() && stat.isDirectory();
  } catch {
    return false;
  }
}
