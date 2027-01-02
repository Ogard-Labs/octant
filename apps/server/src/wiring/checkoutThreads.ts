import { THREAD_ROUTE, THREAD_NAVIGATION_TOPIC } from "@octant/contracts/thread-protocol";
import { threadMoveHeld } from "../persistence/threadMoveOwnership";
import {
  checkoutProjectHasThreadHistory,
  readManagedWorktreeThreads,
  readSettledThreadsWithCheckout,
} from "../persistence/checkoutThreadProjection";
import { hasThreadRecord } from "../checkout/leftoverCreationSweep";
import { scriptedWorkflowTurnOwner } from "../scriptedWorkflows/scriptedWorkflowOwnership";
import { isRecognisedGithubHost } from "@octant/domain/github-remote-identity";
import { helperModelRolesSetUp } from "@octant/domain/thread-helper-model-policy";
import { checkoutThreadTurns } from "../checkout/codeForkPoint";
import { copyThreadConnectorApps } from "../persistence/threadConnectorAppStore";
import { projectReportsReader } from "../checkout/projectReports";
import { createXcodeDerivedData } from "../apple/xcodeDerivedData";
import { scanHostWorktrees } from "../checkout/hostWorktreeDiscovery";
import { octantOwnedWorktreePaths, removeHostWorktree } from "../checkout/hostWorktreeRemoval";
import { createDiskCleanupRouteHandler } from "../diskCleanupRoutes";
import { createArchivedWorktreeRouteHandler } from "../archivedWorktreeRoutes";
import { createArchivedWorktrees } from "../checkout/archivedWorktrees";
import { cleanedUpWorktreeOf, createCleanedUpWorktrees } from "../checkout/cleanedUpWorktrees";
import {
  hasAutomaticWorktreeCleanup,
  resolveWorktreeSettingsForProject,
} from "@octant/domain/code-worktree-cleanup-policy";
import {
  cachedDiffStatsFromHistory,
  ownPullRequestsFromHistory,
} from "../checkout/checkoutThreadMetadataService";
import { threadDeliversPullRequest } from "../checkout/mergedThreadPutAway";
import { WorktreeReclaimSweep } from "../checkout/worktreeReclaimSweep";
import type { ThreadCleanupWorkOptions } from "../checkout/threadCleanupWork";
import {
  CODE_PROJECT_PULL_REQUEST_STACK_REBASE_RECORDED,
  decodeThreadWorkingDirectory,
  type ThreadUnlinkedPullRequest,
  type ThreadTouchedIssue,
} from "@octant/contracts";
import type { ThreadSummaryRead } from "../checkout/codeOperationEventStore";
import { CodeProjectPullRequestStackRebaseService } from "../checkout/codeProjectPullRequestStackRebase";
import { StackRebaseGitPort } from "../checkout/stackRebaseGitPort";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import { LineAttribution } from "../checkout/lineAttribution";
import {
  THREAD_RETENTION_EVENT_NAMES,
  decodeThreadRetentionThreadPurged,
} from "@octant/contracts/thread-retention";
import { GitHistoryPort } from "../checkout/gitHistoryPort";
import {
  findObservedPresentWorktree,
  observedCheckoutHeadMatches,
  plainFolderCheckoutIdentity,
  resolveCodeCheckoutRoot,
} from "../checkout/codeCheckoutRootResolver";
import { discoverExternalLinkedWorktrees } from "../checkout/externalLinkedWorktreeDiscovery";
import type { ExternalLinkedWorktreeStore } from "../checkout/externalLinkedWorktreeStore";
import {
  deriveExistingWorktreeCheckoutId,
  MINIMUM_GIT_VERSION,
  type RepositoryIdentityObservation,
} from "../checkout/repositoryIdentity";
import { discoverProjectRepositories } from "../checkout/projectRepositoryDiscovery";
export { deriveExistingWorktreeCheckoutId, plainFolderCheckoutIdentity };
import { createHash, randomUUID } from "node:crypto";
import { CODE_HOME_DELIVERY_OBSERVED } from "@octant/contracts/code-home-activity";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { lstat, realpath } from "node:fs/promises";
import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  type CodePreparedLinkedCheckout,
  type CodeWorktreeRemoteFacts,
  decodeCodeCheckoutIdentity,
  decodeCodeFileId,
  decodeCodeRelativePath,
  decodeThreadId,
  type ThreadId,
  type ThreadWithCheckout,
  decodeWindowId,
  MAX_CHECKOUT_THREAD_LINKED_CHECKOUTS,
  type ProjectId,
  type ProviderInstance,
  type ProviderModel,
  type WindowId,
} from "@octant/contracts";
import {
  defaultShellSettings,
  effectiveThreadSettleRules,
  folderContainsPath,
  projectExtraFolderRoots,
  resolveStrict,
  threadReachesCheckout,
  withHandLinkedPullRequests,
} from "@octant/domain";
import {
  createCheckoutThreadExtraFolderResolver,
  withProjectExtraFolders,
} from "../checkout/codeProjectFolderRoot";
import { Effect } from "effect";
import { FolderAttachmentStore } from "../folder/folderAttachmentStore";
import { resolveBoundThreadWorkingDirectory } from "../threadWorkingDirectoryAuthority";
import { CodeContentStore } from "../checkout/codeContentStore";
import {
  readThreadRepositoryDiff,
  updateThreadRepositoryIndex,
} from "../checkout/threadRepositoryDiff";
import { observeThreadRepository } from "../checkout/threadRepositoryIdentity";
import { CheckoutAttachmentStore } from "../checkout/checkoutAttachmentStore";
import { CodeFileService } from "../checkout/codeFileService";
import { CodeFileListingService } from "../checkout/codeFileListingService";
import { CodeFileWatchService } from "../checkout/codeFileWatchService";
import { CodeSearchService } from "../checkout/codeSearchService";
import { RepositoryTestDiscoveryService } from "../checkout/repositoryTestDiscoveryService";
import {
  type CodeCheckoutObservationPort,
  type CodeFileRootAuthorityPort,
  type CheckoutThreadServiceOptions,
  type CodeWorktreeBranchSuggestionPort,
  CheckoutThreadService,
} from "../checkout/checkoutThreadService";
import type { CompletedThreadArchiveInput } from "../completedThreadArchiveSweep";
import type { InactiveSettleInput } from "../inactiveThreadSettleSweep";
import {
  readCheckoutThreadActivityTime,
  readCheckoutThreadActivityTimes,
} from "../inactiveThreadActivity";
import {
  pullRequestIdentitiesFromHistory,
  gitlabCreatesFromHistory,
  touchedIssuesFromHistory,
} from "../checkout/checkoutThreadMetadataService";
import {
  type CodeProjectPullRequestDetailPort,
  type CodeProjectPullRequestListPort,
  type CodeProjectPullRequestMergePort,
  CodeProjectPullRequestService,
  type PullRequestSnapshotListener,
  journalPullRequestMerge,
} from "../checkout/codeProjectPullRequestService";
import { CodeCheckoutFetchCadence } from "../checkout/codeCheckoutFetchCadence";
import {
  GitlabMergeRequestActions,
  journalGitlabMerge,
  journalGitlabMergeWhenReady,
  journalPullRequestActionV2,
  replayGitlabMergeWhenReady,
  type GitlabAgentStanding,
} from "../checkout/gitlabMergeRequestActions";
import { standingMergeAllowanceFor } from "../checkout/standingMergeAllowance";
import { gitlabRoutineEventSources } from "../extensions/gitlabRoutineEventSources";
import { GitlabProjectMergeRequests } from "../checkout/gitlabProjectMergeRequests";
import { CodeProjectPullRequestCadence } from "../checkout/codeProjectPullRequestCadence";
import { CodeProjectPullRequestSnapshotStore } from "../checkout/codeProjectPullRequestSnapshotStore";
import {
  CodeProjectPullRequestActionService,
  journalPullRequestAction,
  type CodeProjectPullRequestActionForge,
} from "../checkout/codeProjectPullRequestActionService";
import type { ForgePullRequestActionPort } from "../checkout/forgePullRequestPorts";
import { createForgeRouter, type ForgeRouter } from "../forges/forgeRouter";
import { createGithubForgeBridge } from "../forges/githubForgeBridge";
import {
  PullRequestLinkService,
  collectLegacyPullRequestLinks,
  type PullRequestLinkSwitchReconciler,
} from "../checkout/pullRequestLinkService";
import { createFileHelperProcessTransport } from "../checkout/fileHelperProcessTransport";
import { FileOperationPort } from "../checkout/fileOperationPort";
import {
  assessWorktreeLocation,
  createManagedWorktreeNodePorts,
} from "../checkout/managedWorktreeNodePorts";
import {
  createImportedCheckoutThreadProvenance,
  createImportedCodeWorktreePort,
} from "../checkout/importedCodeWorktree";
import { readImportedWorktreeKeys } from "../checkout/importedWorktreeRecords";
import {
  expandWorktreeLocation,
  type ManagedWorktreeRepositoryPort,
} from "../checkout/managedWorktreeService";
import { ManagedWorktreeReceiptStore } from "../checkout/managedWorktreeReceiptStore";
import {
  RESTORE_WAIT_MS,
  type ManagedWorktreeReclaimService,
} from "../checkout/managedWorktreeReclaim";
import {
  readyWorktreeSet,
  type ManagedWorktreeSetReceiptStore,
} from "../checkout/managedWorktreeSetReceiptStore";
import { CheckoutEnvironmentService } from "../checkoutEnvironmentService";
import { GitMutationPort } from "../checkout/gitMutationPort";
import { GitObservationPort } from "../checkout/gitObservationPort";
import { GitService } from "../checkout/gitService";
import type { PersistenceService } from "../persistence/persistenceService";
import { createProjectRouteHandler } from "../projectRoutes";
import { createAgentProfileRouteHandler } from "../agentProfileRoutes";
import { AgentProfileService } from "../agentProfileService";
import { createFolderBrowseRouteHandler } from "../folderBrowseRoutes";
import { FolderBrowseService } from "../folderBrowseService";
import { createRepositoryBootstrapRouteHandler } from "../repositoryBootstrapRoutes";
import { RepositoryBootstrapService } from "../repositoryBootstrapService";
import { createProjectIconReader } from "../projectIcon";
import { ProjectCustomIconStore } from "../projectIconStore";
import { ProviderFolderScanService } from "../providerFolderScanService";
import { ProjectService } from "../projectService";
import { CodeProjectAccess } from "../codeProjectAccess";
import type { CodeOperationRuntime } from "../checkout/codeOperationRuntime";
import { MAX_JSON_REQUEST_BODY_SIZE, type ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { AgentRunsWiring } from "./agentRuns";
import type { IntegrationsWiring } from "./integrations";
import type { WorkspaceWiring } from "./workspace";
import type { ProvidersWiring } from "./providers";
import type { FoundationsWiring } from "./foundations";

import type { HarnessStateWiring } from "./harnessState";
import { createServerGitHistory } from "../serverProjects/serverGit";
import {
  serverProjectOf,
  serverThreadOf,
  withServerCodeCheckouts,
} from "../serverProjects/serverProjectThreads";
import { ServerCodeFiles } from "../serverProjects/serverCodeFiles";
import { discoverServerTests } from "../serverProjects/serverTests";
import {
  listServerWorktreeRefs,
  withServerWorktreeCreation,
} from "../serverProjects/serverWorktrees";

export function createExistingWorktreeCodeFileRootAuthority(options: {
  readonly projects: Pick<ProjectService, "bootstrap"> &
    Partial<Pick<ProjectService, "validatedCodeRoot">>;
  readonly readProject: PersistenceService["readProject"];
  readonly repository: ManagedWorktreeRepositoryPort;
  readonly managedReceipts?: Pick<ManagedWorktreeReceiptStore, "load">;
  readonly managedWorktreeReclaim?: Pick<ManagedWorktreeReclaimService, "exclusiveWithin">;
  readonly managedSetReceipts?: Pick<ManagedWorktreeSetReceiptStore, "loadSetForThread">;
  readonly externalLinkedWorktrees?: Pick<ExternalLinkedWorktreeStore, "load">;
  readonly currentIdentity?: (
    path: string,
  ) =>
    | { readonly canonicalPath: string; readonly device: string; readonly inode: string }
    | undefined;
  readonly statIdentity: (
    path: string,
  ) => Promise<{ readonly device: string; readonly inode: string }>;
}): CodeFileRootAuthorityPort & { readonly resolveForBoard: CodeFileRootAuthorityPort["resolve"] } {
  const resolver =
    (singleProject: boolean): CodeFileRootAuthorityPort["resolve"] =>
    async (windowId, thread, checkout, relativePath, signal) => {
      // An abandoned probe stops between reads: a filesystem read cannot be
      // interrupted, but nothing after it starts once the signal is aborted.
      const abandoned = () => signal?.aborted === true;
      if (abandoned()) return undefined;
      let canonicalRoot: string | undefined;
      if (singleProject) {
        if (!signal || thread.checkoutId !== checkout.id) return undefined;
        canonicalRoot = await options.projects.validatedCodeRoot?.(thread.projectId, signal);
      } else {
        const bootstrap = await options.projects.bootstrap(windowId);
        const summary = bootstrap.active.find(
          (project) => project.id === thread.projectId && project.type === THREAD_ROUTE.checkout,
        );
        if (summary?.type === THREAD_ROUTE.checkout) canonicalRoot = summary.binding.canonicalRoot;
      }
      if (abandoned() || canonicalRoot === undefined) return undefined;
      const project = options.readProject(thread.projectId);
      const revision =
        project?.type === THREAD_ROUTE.checkout ? project.bindingHistory.at(-1) : undefined;
      if (
        project?.type !== THREAD_ROUTE.checkout ||
        project.lifecycle !== "active" ||
        revision?.revisionId !== thread.bindingRevisionId ||
        canonicalRoot !== project.binding.canonicalRoot ||
        revision.currentBinding.canonicalRoot !== project.binding.canonicalRoot
      ) {
        return undefined;
      }
      const repositoryRoot = project.binding.canonicalRoot;
      const bindingCurrent = () => {
        const current = options.readProject(thread.projectId);
        const currentRevision =
          current?.type === THREAD_ROUTE.checkout ? current.bindingHistory.at(-1) : undefined;
        return (
          current?.type === THREAD_ROUTE.checkout &&
          current.lifecycle === "active" &&
          current.binding.canonicalRoot === repositoryRoot &&
          currentRevision?.revisionId === thread.bindingRevisionId &&
          currentRevision.currentBinding.canonicalRoot === repositoryRoot
        );
      };
      const currentProof =
        (rootPath: string, identity: { readonly device: string; readonly inode: string }) => () => {
          if (!bindingCurrent()) return false;
          if (options.currentIdentity === undefined) return false;
          try {
            const current = options.currentIdentity(rootPath);
            return (
              current?.canonicalPath === rootPath &&
              current.device === identity.device &&
              current.inode === identity.inode
            );
          } catch {
            return false;
          }
        };
      const projectCoversRepository = (
        repoPath: string,
      ): { readonly covered: boolean; readonly owningExtraFolder?: string } => {
        if (repoPath === repositoryRoot || folderContainsPath(repositoryRoot, repoPath)) {
          return { covered: true };
        }
        const extra = projectExtraFolderRoots(project).find(
          (folder) => folder === repoPath || folderContainsPath(folder, repoPath),
        );
        return extra === undefined
          ? { covered: false }
          : { covered: true, owningExtraFolder: extra };
      };
      const isLinkedCheckout =
        thread.checkoutId !== undefined && String(checkout.id) !== String(thread.checkoutId);
      if (isLinkedCheckout) {
        const reach = threadReachesCheckout(thread, checkout.id, "git-and-review");
        if (
          !reach.reachable ||
          reach.role !== "linked" ||
          String(checkout.repositoryId) !== String(reach.repositoryId)
        ) {
          return undefined;
        }
        if (checkout.kind === "managed-worktree") {
          if (options.managedSetReceipts === undefined) return undefined;
          const loadedSet = await options.managedSetReceipts
            .loadSetForThread(String(thread.id))
            .catch(() => undefined);
          if (abandoned()) return undefined;
          // Readiness invariant: roots resolve ONLY when EVERY member is `ready`.
          const readySet = readyWorktreeSet(loadedSet);
          if (readySet === undefined) return undefined;
          const member = readySet.linked.find(
            (candidate) =>
              candidate.receiptId === checkout.ownershipReceiptId &&
              candidate.checkoutId === String(checkout.id) &&
              candidate.repositoryId === String(checkout.repositoryId),
          );
          if (member === undefined) return undefined;
          const coverage = projectCoversRepository(member.canonicalRepositoryPath);
          if (!coverage.covered) return undefined;
          let linkedObservation: RepositoryIdentityObservation;
          try {
            linkedObservation = await options.repository.observe(
              member.canonicalRepositoryPath,
              signal ?? new AbortController().signal,
            );
          } catch (error) {
            if (abandoned()) return undefined;
            throw error;
          }
          if (abandoned()) return undefined;
          const observedWorktree =
            linkedObservation.status === "available"
              ? linkedObservation.worktrees.find(
                  (candidate) =>
                    candidate.status === "present" &&
                    candidate.canonicalPath === member.canonicalWorktreePath,
                )
              : undefined;
          if (
            linkedObservation.status !== "available" ||
            linkedObservation.repositoryId !== checkout.repositoryId ||
            linkedObservation.repositoryRoot !== member.canonicalRepositoryPath ||
            observedWorktree === undefined ||
            observedWorktree.locked !== undefined ||
            observedWorktree.prunable !== undefined ||
            !observedCheckoutHeadMatches(observedWorktree, checkout.head)
          ) {
            return undefined;
          }
          const linkedIdentity = await options.statIdentity(member.canonicalWorktreePath);
          if (abandoned() || !bindingCurrent()) return undefined;
          const baseProof = currentProof(member.canonicalWorktreePath, linkedIdentity);
          const owningExtraFolder = coverage.owningExtraFolder;
          return {
            fileId: stableCodeFileId(thread.id, checkout.id, relativePath),
            rootPath: member.canonicalWorktreePath,
            rootIdentity: linkedIdentity,
            current: () => {
              if (!baseProof()) return false;
              if (owningExtraFolder === undefined) return true;
              const latest = options.readProject(thread.projectId);
              return (
                latest?.type === THREAD_ROUTE.checkout &&
                projectExtraFolderRoots(latest).includes(owningExtraFolder)
              );
            },
          };
        }
        if (checkout.kind !== "existing-worktree") {
          return undefined;
        }
        const extraFolders = projectExtraFolderRoots(project);
        const discovered = await discoverProjectRepositories(
          {
            projectId: thread.projectId,
            bindingRevisionId: thread.bindingRevisionId,
            mainRoot: repositoryRoot,
            extraFolders,
            homeDirectory: homedir(),
            strict: false,
          },
          { repository: options.repository },
          signal ?? new AbortController().signal,
        );
        if (abandoned()) return undefined;
        const matched = discovered.repositories.find(
          (entry) =>
            String(entry.checkoutId) === String(checkout.id) &&
            String(entry.repositoryId) === String(checkout.repositoryId),
        );
        if (matched === undefined) return undefined;
        const owningExtraFolder =
          matched.source === "extra-folder"
            ? extraFolders.find((folder) => folderContainsPath(folder, matched.canonicalRoot))
            : undefined;
        if (matched.source === "extra-folder" && owningExtraFolder === undefined) return undefined;
        let linkedObservation: RepositoryIdentityObservation;
        try {
          linkedObservation = await options.repository.observe(
            matched.canonicalRoot,
            signal ?? new AbortController().signal,
          );
        } catch (error) {
          if (abandoned()) return undefined;
          throw error;
        }
        if (abandoned()) return undefined;
        if (
          linkedObservation.status !== "available" ||
          linkedObservation.repositoryId !== checkout.repositoryId ||
          linkedObservation.repositoryRoot !== matched.canonicalRoot ||
          linkedObservation.checkout.canonicalPath !== matched.canonicalRoot ||
          linkedObservation.checkout.locked !== undefined ||
          linkedObservation.checkout.prunable !== undefined ||
          !observedCheckoutHeadMatches(linkedObservation.checkout, checkout.head)
        ) {
          return undefined;
        }
        const linkedIdentity = await options.statIdentity(matched.canonicalRoot);
        if (abandoned() || !bindingCurrent()) return undefined;
        const baseProof = currentProof(matched.canonicalRoot, linkedIdentity);
        return {
          fileId: stableCodeFileId(thread.id, checkout.id, relativePath),
          rootPath: matched.canonicalRoot,
          rootIdentity: linkedIdentity,
          current: () => {
            if (!baseProof()) return false;
            if (owningExtraFolder === undefined) return true;
            const latest = options.readProject(thread.projectId);
            return (
              latest?.type === THREAD_ROUTE.checkout &&
              projectExtraFolderRoots(latest).includes(owningExtraFolder)
            );
          },
        };
      }
      const { managedReceipts, managedSetReceipts, externalLinkedWorktrees } = options;
      const resolveOwnership = () =>
        resolveCodeCheckoutRoot({
          thread,
          checkout,
          project,
          ...(managedReceipts === undefined
            ? {}
            : { loadManagedReceipt: (id) => managedReceipts.load(id) }),
          ...(managedSetReceipts === undefined
            ? {}
            : { loadManagedSetForThread: (id) => managedSetReceipts.loadSetForThread(id) }),
          ...(externalLinkedWorktrees === undefined
            ? {}
            : { loadExternalLinkedWorktree: (id) => externalLinkedWorktrees.load(id) }),
          skipRepositoryObservation: true,
        });
      const resolved = await resolveOwnership();
      if (resolved === undefined || abandoned()) return undefined;
      if (resolved.kind === "plain-folder") {
        const rootIdentity = await options.statIdentity(resolved.rootPath);
        if (abandoned() || !bindingCurrent()) return undefined;
        return {
          fileId: stableCodeFileId(thread.id, checkout.id, relativePath),
          rootPath: resolved.rootPath,
          rootIdentity,
          current: currentProof(resolved.rootPath, rootIdentity),
        };
      }
      const rootPath = resolved.rootPath;
      const observedRepositoryRoot = resolved.observedRepositoryRoot;
      const owningExtraFolder =
        resolved.kind === "managed-worktree" ? resolved.owningExtraFolder : undefined;
      const matchesCheckout = async () => {
        let observation: RepositoryIdentityObservation;
        try {
          observation = await options.repository.observe(
            observedRepositoryRoot,
            signal ?? new AbortController().signal,
          );
        } catch (error) {
          if (abandoned()) return false;
          throw error;
        }
        return (
          !abandoned() &&
          observation.status === "available" &&
          observation.repositoryId === thread.repositoryId &&
          findObservedPresentWorktree(observation, {
            repositoryId: String(checkout.repositoryId),
            observedRepositoryRoot,
            rootPath,
            ...(resolved.kind === "external-linked-worktree"
              ? { requiredSiblingRoot: resolved.mainRepositoryRoot }
              : {}),
            head: checkout.head,
          }) !== undefined
        );
      };
      if (!(await matchesCheckout()) || abandoned()) return undefined;
      const rootIdentity = await options.statIdentity(rootPath);
      if (abandoned() || !bindingCurrent()) return undefined;
      const baseProof = currentProof(rootPath, rootIdentity);
      const reclaim = options.managedWorktreeReclaim;
      return {
        fileId: stableCodeFileId(thread.id, checkout.id, relativePath),
        rootPath,
        rootIdentity,
        publication: {
          // A branch can switch while statIdentity is pending. Check Git
          // after the last directory probe, then re-read any ownership record.
          confirm: async () => {
            if (!baseProof() || !(await matchesCheckout())) return false;
            if (resolved.kind === "project-main") return baseProof();
            const latest = await resolveOwnership();
            return (
              latest?.kind === resolved.kind &&
              latest.rootPath === rootPath &&
              latest.observedRepositoryRoot === observedRepositoryRoot &&
              baseProof()
            );
          },
          ...(checkout.kind === "managed-worktree" &&
            reclaim && {
              withReceipt: async <T>(run: () => Promise<T>) => {
                const held = await reclaim.exclusiveWithin(
                  checkout.ownershipReceiptId,
                  RESTORE_WAIT_MS,
                  run,
                );
                return held.status === "ran" ? held.value : undefined;
              },
            }),
        },
        current:
          owningExtraFolder === undefined
            ? baseProof
            : () => {
                if (!baseProof()) return false;
                const latest = options.readProject(thread.projectId);
                return (
                  latest?.type === THREAD_ROUTE.checkout &&
                  projectExtraFolderRoots(latest).includes(owningExtraFolder)
                );
              },
      };
    };
  return { resolve: resolver(false), resolveForBoard: resolver(true) };
}

/**
 * What to tell the user about a checkout that could not be observed.
 *
 * `not-repository` is the only reason `git init` answers; naming the others
 * plainly stops the composer from prescribing it for a bare repository, a
 * submodule, or a folder that has simply moved.
 */
function unavailableCheckoutMessage(
  observation: Exclude<RepositoryIdentityObservation, { status: "available" }>,
): string {
  if (observation.status === "failed") {
    if (observation.git !== undefined) {
      if (observation.git.version !== undefined) {
        return `Git ${observation.git.version} found; Octant needs Git ${MINIMUM_GIT_VERSION} or newer on the host.`;
      }
      const detail = observation.git.stderr === "" ? "" : ` (${observation.git.stderr})`;
      return `Git could not inspect the Project folder. \`git ${observation.git.command}\` failed${detail}. Octant needs Git ${MINIMUM_GIT_VERSION} or newer on the host.`;
    }
    return "The bound folder could not be inspected. Check that Octant still has access to it.";
  }
  if (observation.status === "unavailable") {
    return observation.reason === "not-repository"
      ? "This folder is not a Git repository. Run git init in it, choose another Project, or turn off Require a Git repository in Settings › Threads."
      : "The bound folder is missing or has moved. Rebind the Project to its current location.";
  }
  switch (observation.reason) {
    case "bare":
      return "This folder is a bare Git repository, which has no working tree to edit.";
    case "submodule":
      return "This folder is a Git submodule. Bind the superproject instead.";
    default:
      return "This folder is inside a Git repository but is not one of its checkouts.";
  }
}

export function createExistingWorktreeCodeCheckoutObservation(options: {
  readonly projects: Pick<ProjectService, "bootstrap">;
  readonly readProject: PersistenceService["readProject"];
  readonly repository: ManagedWorktreeRepositoryPort;
  readonly clock: () => string;
  readonly gitObservationPort?: GitObservationPort;
  /**
   * Whether a thread may start in a folder that is not a Git repository.
   * Read per observation so the Code setting applies without a restart.
   * Absent means required, which is what Code always demanded.
   */
  readonly requireGitRepository?: () => boolean;
  readonly homeDirectory?: () => string;
  readonly isProjectStrict?: (projectId: string) => boolean;
}): CodeCheckoutObservationPort {
  return {
    observe: async (windowId, projectId) => {
      const bootstrap = await options.projects.bootstrap(windowId);
      const summary = bootstrap.active.find(
        (project) => project.id === projectId && project.type === THREAD_ROUTE.checkout,
      );
      const project = options.readProject(projectId);
      const revision =
        project?.type === THREAD_ROUTE.checkout ? project.bindingHistory.at(-1) : undefined;
      if (
        summary?.type !== THREAD_ROUTE.checkout ||
        project?.type !== THREAD_ROUTE.checkout ||
        project.lifecycle !== "active" ||
        revision === undefined ||
        summary.binding.canonicalRoot !== project.binding.canonicalRoot ||
        revision.currentBinding.canonicalRoot !== project.binding.canonicalRoot
      ) {
        throw new Error("Project binding is unavailable.");
      }

      const root = project.binding.canonicalRoot;
      const extraFolders = projectExtraFolderRoots(project);
      const signal = new AbortController().signal;
      const privateFolder = project.origin === "scratch";
      const checkPrivateFolder = async () => {
        const info = await lstat(root, { bigint: true });
        if (!info.isDirectory() || (await realpath(root)) !== root)
          throw new Error("The private folder is unavailable.");
        return info;
      };
      const before = privateFolder ? await checkPrivateFolder() : undefined;
      const observation = await options.repository.observe(root, signal);
      if (before !== undefined) {
        const after = await checkPrivateFolder();
        if (
          before.dev !== after.dev ||
          before.ino !== after.ino ||
          observation.status !== "unavailable" ||
          observation.reason !== "not-repository"
        )
          throw new Error("The private folder changed. Choose No Project again.");
      }
      const discoverLinked = async (
        excludeRepositoryId?: string,
        excludeCanonicalRoot?: string,
      ): Promise<ReadonlyArray<CodePreparedLinkedCheckout>> => {
        if (project.origin === "scratch") return [];
        const discovered = await discoverProjectRepositories(
          {
            projectId,
            bindingRevisionId: revision.revisionId,
            mainRoot: root,
            extraFolders,
            homeDirectory: options.homeDirectory?.() ?? homedir(),
            strict: options.isProjectStrict?.(String(projectId)) ?? false,
          },
          { repository: options.repository },
          signal,
        );
        const now = options.clock();
        return discovered.repositories
          .filter(
            (repo) =>
              repo.canonicalRoot !== excludeCanonicalRoot &&
              String(repo.repositoryId) !== excludeRepositoryId,
          )
          .slice(0, MAX_CHECKOUT_THREAD_LINKED_CHECKOUTS)
          .map((repo) => ({
            label: repo.name,
            checkout: decodeCodeCheckoutIdentity({
              id: repo.checkoutId,
              repositoryId: repo.repositoryId,
              kind: "existing-worktree",
              availability: "available",
              head: repo.head,
              observedAt: now,
            }),
          }));
      };
      if (observation.status === "unavailable" && observation.reason === "not-repository") {
        // A plain folder that holds Git repositories (1-2 levels down or in
        // granted extra folders) may bind as a checkout Project even while
        // `requireGitRepository` is on.
        const linkedCheckouts = await discoverLinked();
        if (options.requireGitRepository?.() === false || linkedCheckouts.length > 0) {
          const plain = plainFolderCheckoutIdentity({
            projectId,
            bindingRevisionId: revision.revisionId,
            canonicalRoot: root,
          });
          return {
            bindingRevisionId: revision.revisionId,
            checkout: decodeCodeCheckoutIdentity({
              id: plain.checkoutId,
              repositoryId: plain.repositoryId,
              kind: "plain-folder",
              availability: "available",
              head: { kind: "none" },
              observedAt: options.clock(),
            }),
            ...(linkedCheckouts.length === 0 ? {} : { linkedCheckouts }),
          };
        }
      }
      // Say which of these it is. Every one of them used to arrive at the
      // composer as "this folder has no Git checkout, run git init", which is
      // true of exactly one and misleading advice for the rest.
      if (observation.status !== "available") {
        throw new Error(unavailableCheckoutMessage(observation));
      }
      if (
        observation.repositoryRoot !== root ||
        observation.checkout.canonicalPath !== root ||
        observation.checkout.locked !== undefined ||
        observation.checkout.prunable !== undefined
      ) {
        throw new Error("Project checkout is unavailable.");
      }
      const head = observation.checkout.detached
        ? { kind: "detached" as const, oid: observation.checkout.head }
        : observation.checkout.branch?.startsWith("refs/heads/")
          ? {
              kind: "branch" as const,
              name: observation.checkout.branch.slice("refs/heads/".length),
              oid: observation.checkout.head,
            }
          : undefined;
      if (head === undefined) throw new Error("Project branch is unavailable.");

      const checkout = decodeCodeCheckoutIdentity({
        id: deriveExistingWorktreeCheckoutId({
          projectId,
          bindingRevisionId: revision.revisionId,
          repositoryId: observation.repositoryId,
          canonicalRoot: root,
        }),
        repositoryId: observation.repositoryId,
        kind: "existing-worktree",
        availability: "available",
        head,
        observedAt: options.clock(),
      });
      // Only discover linked repositories when the Project has extra folders or
      // nested repositories; single-repository Projects emit no linkedCheckouts.
      const linkedCheckouts =
        extraFolders.length > 0
          ? await discoverLinked(observation.repositoryId, observation.repositoryRoot)
          : [];
      // D3: observe authoritative remote facts from the Git repository so the
      // composer can decide whether "Start from origin" is available. Fail
      // closed with no remotes when the observation is unavailable.
      let worktreeRemoteFacts: CodeWorktreeRemoteFacts | undefined;
      if (options.gitObservationPort !== undefined) {
        try {
          const gitObservation = await options.gitObservationPort.observe(root);
          if (gitObservation.status === "ready") {
            const remotes = gitObservation.remotes.map((remote) => remote.name);
            worktreeRemoteFacts = {
              remotes,
              ...(gitObservation.upstream === null
                ? {}
                : { upstreamRemote: gitObservation.upstream.remote }),
              ...(remotes.includes("origin")
                ? { defaultRemote: "origin" }
                : remotes.length === 1
                  ? { defaultRemote: remotes[0] }
                  : {}),
            };
          }
        } catch {
          // Fail closed; remote facts remain undefined so Start from origin is disabled.
        }
      }
      return {
        bindingRevisionId: revision.revisionId,
        checkout,
        ...(linkedCheckouts.length === 0 ? {} : { linkedCheckouts }),
        ...(worktreeRemoteFacts === undefined ? {} : { worktreeRemoteFacts }),
      };
    },
  };
}

export function stableCodeFileId(threadId: string, checkoutId: string, relativePath: string) {
  const digest = createHash("sha256")
    .update("octant.code-file.v1\0")
    .update(threadId)
    .update("\0")
    .update(checkoutId)
    .update("\0")
    .update(relativePath)
    .digest("hex")
    .slice(0, 32);
  const uuid = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20)}`;
  return decodeCodeFileId(uuid);
}

const unavailableActionForge = {
  editLabels: async () => ({ status: "unavailable", reason: "unavailable" }) as const,
  comment: async () => ({ status: "unavailable", reason: "unavailable" }) as const,
  replyToReviewThread: async () => ({ status: "unavailable", reason: "unavailable" }) as const,
  review: async () => ({ status: "unavailable", reason: "unavailable" }) as const,
  requestReviewers: async () => ({ status: "unavailable", reason: "unavailable" }) as const,
  edit: async () => ({ status: "unavailable", reason: "unavailable" }) as const,
  react: async () => ({ status: "unavailable", reason: "unavailable" }) as const,
  retarget: async () => ({ status: "unavailable", reason: "unavailable" }) as const,
  setState: async () => ({ status: "unavailable", reason: "unavailable" }) as const,
  summary: async () => ({ status: "unavailable" }) as const,
  requiredChecks: async () => "unknown" as const,
  readContext: async () => ({ status: "unavailable", reason: "unavailable" }) as const,
};

/**
 * The Project pull-request ports, read through the forge router. Without a
 * router (a test, or a caller with only `gh`), one is built over that `gh`
 * with no admitted Enterprise hosts, so only recognised GitHub hosts answer.
 */
export function createProjectPullRequestPorts(
  ghExecutable: string | undefined,
  forgeRouter?: ForgeRouter,
): {
  readonly list: CodeProjectPullRequestListPort;
  readonly detail: CodeProjectPullRequestDetailPort;
  readonly merge: CodeProjectPullRequestMergePort;
  readonly actions: CodeProjectPullRequestActionForge & {
    requiredChecks: ForgePullRequestActionPort["requiredChecks"];
  };
  readonly actionPort?: ForgePullRequestActionPort;
  /**
   * False when `gh` is missing or refused validation. The background refresh
   * cadence fails closed on this instead of polling ports that can only
   * answer `disconnected`.
   */
  readonly ghAvailable: boolean;
} {
  const router =
    forgeRouter ??
    createForgeRouter({
      github: createGithubForgeBridge({
        ...(ghExecutable === undefined ? {} : { ghExecutable }),
        admittedHosts: () => new Set(),
      }),
    });
  if (!router.githubAvailable) {
    return {
      list: { listActive: (request, signal) => router.pullRequests.listActive(request, signal) },
      detail: { observeReviewByIdentity: async () => ({ status: "unavailable" }) },
      merge: { mergeByIdentity: async () => ({ status: "unavailable", reason: "unavailable" }) },
      actions: unavailableActionForge,
      ghAvailable: false,
    };
  }
  const port = router.pullRequests;
  const actions = router.actions;
  return {
    list: {
      listActive: (request, signal) => port.listActive(request, signal),
      observeBaseRepository: (request, signal) => port.observeBaseRepository(request, signal),
    },
    detail: {
      observeReviewByIdentity: (request, signal) => port.observeReviewByIdentity(request, signal),
      observeIssueClosure: (request, signal) => port.observeIssueClosure(request, signal),
      observeViewerLogin: (host, signal, projectId) =>
        port.observeViewerLogin(host, signal, projectId),
    },
    merge: {
      mergeByIdentity: (request, signal) => port.mergeByIdentity(request, signal),
      fastForwardMergeByIdentity: (request, signal) =>
        actions.fastForwardMergeByIdentity(request, signal),
    },
    actions: {
      editLabels: (request, signal) => actions.editLabels(request, signal),
      comment: (request, signal) => actions.comment(request, signal),
      replyToReviewThread: (request, signal) => actions.replyToReviewThread(request, signal),
      review: (request, signal) => actions.review(request, signal),
      requestReviewers: (request, signal) => actions.requestReviewers(request, signal),
      edit: (request, signal) => actions.edit(request, signal),
      react: (request, signal) => actions.react(request, signal),
      retarget: (request, signal) => actions.retarget(request, signal),
      setState: (request, signal) => actions.setState(request, signal),
      summary: (request, signal) => actions.summary(request, signal),
      requiredChecks: (request, signal) => actions.requiredChecks(request, signal),
      readContext: (request, signal) => actions.readContext(request, signal),
    },
    actionPort: actions,
    ghAvailable: true,
  };
}

export type CheckoutThreadDependencies = Pick<ServerStart, "options" | "persistence"> &
  Pick<HarnessStateWiring, "serverConnection" | "serverProjectStore"> &
  Pick<
    AuthorityWiring,
    | "bindingReceiptStore"
    | "codeSessionAuthority"
    | "isPairedDeviceScope"
    | "liveTurns"
    | "machineChangeFeed"
    | "onWindowRevoked"
    | "windowAuthorityStore"
  > &
  Pick<
    AgentRunsWiring,
    | "externalContentIngestionStore"
    | "finishedReceipts"
    | "managedWorktreeReceipts"
    | "managedWorktreeSetReceipts"
    | "nativeHarnessRoutingStore"
    | "threadAwaitsHarnessApproval"
    | "threadFollowUpSuggestions"
    | "threadUnfinishedWork"
  > &
  Pick<
    IntegrationsWiring,
    | "cacheStats"
    | "forgeRouter"
    | "gitlabMergeRequestReads"
    | "githubAdmittedHosts"
    | "githubIssueContextService"
    | "linearConnected"
    | "linearIssueContextService"
    | "linkedIssues"
    | "onGithubPullRequestsUnreadable"
    | "terminalSessionImports"
  > &
  Pick<
    WorkspaceWiring,
    | "gitEnvironmentPort"
    | "gitObservationPort"
    | "projectMemoryAccess"
    | "projectRootPort"
    | "projectService"
  > &
  Pick<
    FoundationsWiring,
    | "readWindowReach"
    | "codeBoardEventStore"
    | "codeEvidence"
    | "codeRepository"
    | "externalLinkedWorktrees"
    | "isProjectPolicyTargetAllowed"
    | "threadModelRule"
    | "resolveHostStrict"
    | "resolveProjectStrict"
    | "resolveThreadStrict"
    | "selectCheckoutConversation"
  > &
  Pick<
    ProvidersWiring,
    | "managedCheckoutThreadCreation"
    | "managedWorktreeService"
    | "managedWorktreeSetService"
    | "managedWorktreeRefsList"
    | "managedWorktreeBranchNames"
    | "managedWorktreeReclaim"
    | "bindPullRequestMergedPredicate"
    | "managedWorktreeSourcePreview"
    | "probeProviderForThreads"
    | "providerFolderDiscoveryPorts"
    | "refreshStandaloneSkills"
    | "newThreadOfferIds"
  > & {
    /** The model call behind Suggest name in the checkout composer. */
    readonly worktreeBranchSuggestion: CodeWorktreeBranchSuggestionPort;
    /** Notified after a managed worktree checkout is removed or reclaimed so its caches go too. */
    readonly onCheckoutRemoved?: (checkoutId: string) => void;
  };

export function wireCheckoutThreads(deps: CheckoutThreadDependencies) {
  const {
    readWindowReach,
    threadAwaitsHarnessApproval,
    threadUnfinishedWork,
    threadFollowUpSuggestions,
    bindingReceiptStore,
    cacheStats,
    codeBoardEventStore,
    codeEvidence,
    codeRepository,
    codeSessionAuthority,
    externalContentIngestionStore,
    externalLinkedWorktrees,
    finishedReceipts,
    gitEnvironmentPort,
    githubIssueContextService,
    gitObservationPort,
    isProjectPolicyTargetAllowed,
    linearConnected,
    linearIssueContextService,
    linkedIssues,
    liveTurns,
    machineChangeFeed,
    terminalSessionImports,
    managedCheckoutThreadCreation,
    managedWorktreeReceipts,
    managedWorktreeSetReceipts,
    managedWorktreeRefsList,
    managedWorktreeBranchNames,
    managedWorktreeReclaim,
    managedWorktreeService,
    managedWorktreeSetService,
    bindPullRequestMergedPredicate,
    managedWorktreeSourcePreview,
    onGithubPullRequestsUnreadable,
    githubAdmittedHosts,
    forgeRouter,
    gitlabMergeRequestReads,
    onCheckoutRemoved,
    isPairedDeviceScope,
    onWindowRevoked,
    options,
    persistence,
    probeProviderForThreads,
    projectRootPort,
    projectService,
    providerFolderDiscoveryPorts,
    refreshStandaloneSkills,
    resolveHostStrict,
    resolveProjectStrict,
    resolveThreadStrict,
    selectCheckoutConversation,
    serverConnection,
    serverProjectStore,
    windowAuthorityStore,
  } = deps;
  return Effect.gen(function* () {
    // The Code runtime is built after this area, so the turn check reads the
    // runtime the service is built with; before that no turn can run.
    let archivedWorktreeTurns: CodeOperationRuntime | undefined;
    // The runtime that owns the person's Pull; set once it exists.
    let projectFolderPull: CodeOperationRuntime | undefined;
    // Everything the host tracks that may be working in a thread's folder is
    // wired after this, so until it is the answer is that work is going on.
    let threadWorkCheck:
      | ((threadId: ThreadId, options?: ThreadCleanupWorkOptions) => boolean)
      | undefined;
    const threadHasWork = (threadId: ThreadId, options?: ThreadCleanupWorkOptions): boolean =>
      threadWorkCheck?.(threadId, options) ?? true;
    const lockReceiptsInOrder = <T>(
      receiptIds: ReadonlyArray<string>,
      run: () => Promise<T>,
    ): Promise<T> => {
      const ordered = [...new Set(receiptIds)].sort();
      const hold = (index: number): Promise<T> => {
        const id = ordered[index];
        return id === undefined
          ? run()
          : managedWorktreeReclaim.exclusive(id, () => hold(index + 1));
      };
      return hold(0);
    };
    const archivedWorktrees = createArchivedWorktrees({
      readThreadsWithCheckout: () => persistence.readThreadsWithCheckout(),
      readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
      readCodeCheckout: (checkoutId) => persistence.readCodeCheckout(checkoutId),
      loadReceipt: (receiptId) => managedWorktreeReceipts.load(receiptId),
      loadSetForThread: (threadId) => managedWorktreeSetReceipts.loadSetForThread(threadId),
      turnInProgress: (threadId) =>
        archivedWorktreeTurns?.turnInProgress?.(String(threadId)) === true,
      workGoing: (threadId) => threadHasWork(threadId, { ignoreProjectTerminals: true }),
      // One receipt changes one step at a time: a restore waits for this.
      cleanup: (input, signal, stillIdle) =>
        managedWorktreeReclaim.exclusive(input.receiptId, async () => {
          // Asked again here, after the wait: a restore or another cleanup held
          // the receipt, and work may have started meanwhile.
          if (stillIdle?.() === false) return { status: "refused", reason: "working" } as const;
          const result = await managedWorktreeService.cleanup(input, signal);
          if (result.status === "removed") {
            onCheckoutRemoved?.(result.receipt.checkoutId);
          }
          return result;
        }),
      // Worktree sets lock all member receipts in deterministic receipt order
      // (matching threadArtifactPurge) before checking or removing anything.
      cleanupSet: (input, signal, stillIdle) =>
        lockReceiptsInOrder(input.memberReceiptIds, async () => {
          if (stillIdle?.() === false) return { status: "refused", reason: "working" } as const;
          const memberReceipts = await Promise.all(
            input.memberReceiptIds.map((id) =>
              managedWorktreeReceipts.load(id).catch(() => undefined),
            ),
          );
          const result = await managedWorktreeSetService.cleanupSet(
            {
              setId: input.setId,
              confirmedByLocalUser: input.confirmedByLocalUser,
              ...(input.onArchive === true ? { onArchive: true as const } : {}),
              ...(input.ignoredFiles === undefined ? {} : { ignoredFiles: input.ignoredFiles }),
            },
            signal,
          );
          if (result.status === "removed") {
            for (const checkoutId of new Set(
              memberReceipts.flatMap((receipt) => (receipt ? [receipt.checkoutId] : [])),
            )) {
              onCheckoutRemoved?.(checkoutId);
            }
          }
          return result;
        }),
      cleanupOnArchive: (projectId) =>
        resolveWorktreeSettingsForProject(
          persistence.readCheckoutSettings()?.settings.worktrees,
          projectId,
        ).cleanup?.onArchive !== false,
      ignoredFiles: (projectId) =>
        resolveWorktreeSettingsForProject(
          persistence.readCheckoutSettings()?.settings.worktrees,
          projectId,
        ).cleanup?.ignoredFiles,
    });
    yield* Effect.addFinalizer(() => Effect.sync(() => archivedWorktrees.close()));
    const cleanedUpWorktrees = createCleanedUpWorktrees({
      readThreadsWithCheckout: () => persistence.readThreadsWithCheckout(),
      readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
      readCodeCheckout: (checkoutId) => persistence.readCodeCheckout(checkoutId),
      loadReceipt: (receiptId) => managedWorktreeReceipts.load(receiptId),
      restore: (receiptId, signal) => managedWorktreeReclaim.restore({ receiptId }, signal),
      abandon: (receiptId, signal) => managedWorktreeReclaim.abandon({ receiptId }, signal),
    });
    // The host's own timer for the cleanup a person opted into. With no choice
    // on it removes nothing, and it only settles a cleanup a restart cut short.
    const journalTimeOfSequence = persistence.connection.prepare(
      "SELECT occurred_at FROM event_journal WHERE global_sequence = ?",
    );
    let activityRead:
      | { readonly at: number; readonly sequences: ReadonlyMap<string, number> }
      | undefined;
    const worktreeReclaimSweep = new WorktreeReclaimSweep({
      cleanup: (projectId) =>
        resolveWorktreeSettingsForProject(
          persistence.readCheckoutSettings()?.settings.worktrees,
          projectId,
        ).cleanup,
      hasAnyCleanup: () => {
        const worktrees = persistence.readCheckoutSettings()?.settings.worktrees;
        if (hasAutomaticWorktreeCleanup(worktrees?.cleanup)) return true;
        if (worktrees?.byProject === undefined) return false;
        return Object.values(worktrees.byProject).some((override) =>
          hasAutomaticWorktreeCleanup(override.cleanup),
        );
      },
      threads: () => readManagedWorktreeThreads(persistence.connection),
      readCheckout: (checkoutId) => persistence.readCodeCheckout(checkoutId),
      loadReceipt: (receiptId) => managedWorktreeReceipts.load(receiptId),
      isWorktreeSetThread: async (threadId) =>
        (await managedWorktreeSetReceipts.findSetByThreadId(String(threadId))) !== undefined,
      lastActivityAt: (threadId) => {
        // One read of the table serves a whole pass, not one per thread.
        if (activityRead === undefined || Date.now() - activityRead.at > 10_000) {
          activityRead = {
            at: Date.now(),
            sequences: new Map(
              persistence
                .readCheckoutThreadActivity()
                .map((entry) => [String(entry.threadId), entry.lastSequence] as const),
            ),
          };
        }
        const sequence = activityRead.sequences.get(String(threadId));
        if (sequence === undefined) return undefined;
        const row = journalTimeOfSequence.get(sequence) as
          | { readonly occurred_at?: unknown }
          | undefined;
        return typeof row?.occurred_at === "string" ? Date.parse(row.occurred_at) : undefined;
      },
      threadHasWork: (threadId) => threadHasWork(threadId),
      reclaim: async (input, signal) => {
        const result = await managedWorktreeReclaim.reclaim(input, signal);
        if (result.status === "reclaimed") {
          onCheckoutRemoved?.(result.receipt.checkoutId);
        }
        return result;
      },
      abandon: (receiptId, signal) => managedWorktreeReclaim.abandon({ receiptId }, signal),
    });
    const archivedWorktreeRoutes = createArchivedWorktreeRouteHandler({
      worktrees: archivedWorktrees,
      cleanedUp: cleanedUpWorktrees,
      windowAuthorityStore,
    });
    // Worktrees Octant made and still owns are cleaned up through their
    // threads, and ones imported from Octant are Octant's, so the
    // computer-wide list leaves them out and refuses them.
    const octantWorktreeKeys = () => readImportedWorktreeKeys(persistence.dataDirectory);
    const ownedWorktreePaths = () =>
      octantOwnedWorktreePaths({
        readThreadsWithCheckout: persistence.readThreadsWithCheckout,
        readCodeCheckout: persistence.readCodeCheckout,
        receipts: managedWorktreeReceipts,
        setReceipts: managedWorktreeSetReceipts,
        readAgentRuns: () => persistence.agentRunProjection.snapshot().values(),
      });
    const diskCleanupRoutes = createDiskCleanupRouteHandler({
      scan: (signal) =>
        scanHostWorktrees(
          {
            homeDirectory: homedir(),
            platform: process.platform,
            projectFolders: () =>
              persistence
                .readProjects()
                .flatMap((project) =>
                  project.type === THREAD_ROUTE.checkout &&
                  project.origin !== "scratch" &&
                  project.lifecycle === "active"
                    ? [project.binding.canonicalRoot]
                    : [],
                ),
            ownedWorktreePaths,
            octantWorktreeKeys,
            now: Date.now,
          },
          signal,
        ),
      remove: (request, signal) =>
        removeHostWorktree(
          request,
          { ownedWorktreePaths, octantWorktreeKeys, now: Date.now },
          signal,
        ),
      derivedData: createXcodeDerivedData({
        root:
          process.platform === "darwin"
            ? join(homedir(), "Library", "Developer", "Xcode", "DerivedData")
            : undefined,
        platform: process.platform,
        now: Date.now,
      }),
      windowAuthorityStore,
    });
    const codeContent = new CodeContentStore();
    const checkoutAttachments = new CheckoutAttachmentStore(persistence.dataDirectory);
    const folderAttachments = new FolderAttachmentStore(persistence.dataDirectory);
    // Listing reads directory entries under the bound checkout and needs no
    // file helper, so it is available even when the helper transport is not.
    const codeFileListing = new CodeFileListingService();
    // Watching needs no file helper either: it reports which paths changed and
    // never reads one, so the explorer stays live even when mutations cannot.
    const codeFileWatch = new CodeFileWatchService();
    // Search reads directory entries and file bytes under the bound checkout
    // through the confined ports, so it needs no file helper either.
    const codeFileSearch = new CodeSearchService();
    // Discovery reads only the checkout's package.json and .octant/tests.json,
    // so it needs no file helper either. The same instance authorizes a run.
    const codeTestDiscovery = new RepositoryTestDiscoveryService({
      extraFolders: (projectId) => {
        const project = persistence.readProject(projectId as ProjectId);
        return project?.type === THREAD_ROUTE.checkout ? projectExtraFolderRoots(project) : [];
      },
    });
    let repositoryFiles: FileOperationPort | undefined;
    let codeFiles: CheckoutThreadServiceOptions["files"] = {
      open: async () => ({
        status: "failed" as const,
        failure: { category: "unavailable" as const, code: "helper-unavailable" },
      }),
      save: async () => ({
        status: "failed" as const,
        failure: { category: "unavailable" as const, code: "helper-unavailable" },
      }),
      list: (request) => codeFileListing.list(request),
    };
    if (options.checkoutThreadService === undefined && options.codeFileHelperPath !== undefined) {
      try {
        const transport = (
          options.createCodeFileHelperTransport ??
          ((path: string) => createFileHelperProcessTransport({ helperPath: path }))
        )(options.codeFileHelperPath);
        yield* Effect.addFinalizer(() => Effect.promise(() => transport.close()));
        repositoryFiles = new FileOperationPort(transport);
        codeFiles = new CodeFileService({
          port: repositoryFiles,
          content: codeContent,
          listing: codeFileListing,
        });
      } catch {
        // The server remains available while Code file mutations fail closed as unavailable.
      }
    }
    const managedWorktreeNodePorts = createManagedWorktreeNodePorts();
    const repository = codeRepository;
    const customManagedWorktreeRoots = (): ReadonlyArray<string> => {
      const worktrees = persistence.readCheckoutSettings()?.settings.worktrees;
      if (worktrees === undefined) return [];
      const rootsList: string[] = [];
      const add = (location: string | null | undefined) => {
        if (typeof location !== "string") return;
        const expanded = expandWorktreeLocation(location);
        if (expanded !== undefined) rootsList.push(expanded);
      };
      add(worktrees.location);
      if (worktrees.byProject !== undefined) {
        for (const override of Object.values(worktrees.byProject)) {
          add(override.location);
        }
      }
      return rootsList;
    };
    const discoverExternalLinkedWorktreesForProject = (
      input: { readonly projectRoot: string; readonly expectedRepositoryId?: string },
      signal: AbortSignal,
    ) =>
      discoverExternalLinkedWorktrees(
        {
          projectRoot: input.projectRoot,
          ...(input.expectedRepositoryId === undefined
            ? {}
            : { expectedRepositoryId: input.expectedRepositoryId }),
          repository,
          ownedWorktreePaths,
          octantWorktreeKeys,
          customWorktreeRoots: customManagedWorktreeRoots,
        },
        signal,
      );
    const localCheckouts = createExistingWorktreeCodeCheckoutObservation({
      projects: projectService,
      readProject: persistence.readProject,
      repository,
      clock: () => new Date().toISOString(),
      gitObservationPort,
      requireGitRepository: () =>
        persistence.readCheckoutSettings()?.settings.requireGitRepository ?? false,
    });
    // A server Project's checkout is the folder it names on the server,
    // derived from the Project alone: nothing here observes a folder of this
    // host for it, and no local root resolves it.
    const checkouts = withServerCodeCheckouts(serverProjectStore, localCheckouts);
    const isServerCheckoutProject = (projectId: ProjectId) =>
      serverProjectStore.codeProject(String(projectId)) !== undefined;
    const isCheckoutProject = (projectId: ProjectId) =>
      projectService.hasActiveProject(projectId, THREAD_ROUTE.checkout) ||
      isServerCheckoutProject(projectId);
    const roots = createExistingWorktreeCodeFileRootAuthority({
      projects: projectService,
      readProject: persistence.readProject,
      repository,
      managedReceipts: managedWorktreeReceipts,
      managedWorktreeReclaim,
      managedSetReceipts: managedWorktreeSetReceipts,
      externalLinkedWorktrees,
      currentIdentity: (path) => {
        const metadata = lstatSync(path, { bigint: true });
        if (metadata.isSymbolicLink() || !metadata.isDirectory()) return undefined;
        return {
          canonicalPath: realpathSync.native(path),
          device: metadata.dev.toString(10),
          inode: metadata.ino.toString(10),
        };
      },
      statIdentity: async (path) => {
        const metadata = await lstat(path, { bigint: true });
        if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
          throw new Error("Project root is unavailable.");
        }
        return { device: metadata.dev.toString(10), inode: metadata.ino.toString(10) };
      },
    });
    const threadExtraFolders = createCheckoutThreadExtraFolderResolver({
      readProject: (projectId) => persistence.readProject(projectId),
      setReceipts: managedWorktreeSetReceipts,
    });
    const resolveThreadExtraFolders = (
      thread: ThreadWithCheckout,
    ): Promise<ReadonlyArray<string>> => threadExtraFolders.resolve(thread);
    const codeWorkingDirectoryProbePath = decodeCodeRelativePath("package.json");
    // The host's background fetch of each active local checkout Project's
    // repository. It writes remote-tracking refs only; a Project whose person
    // turned auto-pull on also has its own folder fast-forwarded on its
    // default branch, through the same Git queue and overwrite registry as
    // the person's own Pull. A server Project's folder is not reached from
    // here. The fetch itself is read-only on the checkout, so it needs no
    // queue and uses its own Git service.
    const checkoutFetchGit = new GitService(new GitObservationPort(), new GitMutationPort());
    const checkoutFetchCadence = new CodeCheckoutFetchCadence({
      intervalSeconds: () =>
        persistence.readCheckoutSettings()?.settings.worktrees?.backgroundFetchSeconds,
      targets: () => {
        const threadsByProject = Map.groupBy(
          persistence.readListedThreadsWithCheckout("navigation"),
          (thread) => thread.projectId,
        );
        return persistence
          .readProjects({ type: THREAD_ROUTE.checkout, lifecycle: "active" })
          .filter(
            (project) =>
              project.type === THREAD_ROUTE.checkout &&
              project.origin !== "scratch" &&
              !isServerCheckoutProject(project.id),
          )
          .flatMap((project) => {
            if (project.type !== THREAD_ROUTE.checkout) return [];
            const projectThreads = threadsByProject.get(project.id) ?? [];
            const remotes = new Set(
              projectThreads.flatMap((thread) =>
                thread.deliveryTarget.remoteName === undefined
                  ? []
                  : [thread.deliveryTarget.remoteName],
              ),
            );
            if (remotes.size === 0) remotes.add("origin");
            return [...remotes].map((remote) => ({
              projectId: project.id,
              checkoutRoot: project.binding.canonicalRoot,
              remote,
              prepare: () => {
                // Confined Git under Strict, read for the Project and each of its
                // threads, so a Strict thread's repository is never fetched with
                // the person's own credentials.
                const strict =
                  resolveProjectStrict(String(project.id)) ||
                  projectThreads.some((thread) => resolveThreadStrict(String(thread.id)));
                const autoPull =
                  resolveWorktreeSettingsForProject(
                    persistence.readCheckoutSettings()?.settings.worktrees,
                    project.id,
                  ).autoPullDefaultBranch === true;
                // The person's Pull of the Project folder queues under the
                // folder's checkout id, which every thread bound to the folder
                // shares; with none bound, nothing else queues there.
                const checkoutId =
                  projectThreads.find(
                    (thread) =>
                      String(thread.checkoutId) ===
                      String(
                        deriveExistingWorktreeCheckoutId({
                          projectId: thread.projectId,
                          bindingRevisionId: thread.bindingRevisionId,
                          repositoryId: thread.repositoryId,
                          canonicalRoot: project.binding.canonicalRoot,
                        }),
                      ),
                  )?.checkoutId ?? project.binding.canonicalRoot;
                return {
                  checkoutId: String(checkoutId),
                  git: strict ? ("confined" as const) : ("host" as const),
                  autoPull,
                };
              },
            }));
          });
      },
      fetch: (target, signal) =>
        checkoutFetchGit.fetchRemote(
          {
            checkoutRoot: target.checkoutRoot,
            remote: target.remote,
            git: target.git,
            timeoutMs: target.timeoutMs,
            background: true,
          },
          signal,
        ),
      readFolder: async (target, signal) => {
        const [environment, observed, defaultBranch] = await Promise.all([
          gitEnvironmentPort.observe(target.checkoutRoot, signal),
          checkoutFetchGit.observe(target.checkoutRoot, signal),
          gitEnvironmentPort.remoteDefaultBranch?.(target.checkoutRoot, target.remote, signal),
        ]);
        if (environment.status !== "ready" || observed.status !== "ready") return undefined;
        if (observed.head.kind !== "branch") return undefined;
        return {
          branch: observed.head.name,
          upstreamRemote: observed.upstream?.remote,
          defaultBranch,
          clean: environment.changes === "clean",
          commitsAhead: environment.commitsAhead,
          commitsBehind: await gitEnvironmentPort.commitsBehind?.(
            target.checkoutRoot,
            target.remote,
            observed.head.name,
            signal,
          ),
          stateToken: observed.stateToken,
          headOid: observed.head.oid,
        };
      },
      pull: async (target, folder, signal) =>
        (await projectFolderPull?.pullProjectFolder?.(
          {
            checkoutId: target.checkoutId,
            checkoutRoot: target.checkoutRoot,
            remote: target.remote,
            expectedHeadOid: folder.headOid,
            expectedStateToken: folder.stateToken,
            git: target.git,
            timeoutMs: target.timeoutMs,
          },
          signal,
        )) ?? { status: "unavailable" },
      log: (message) => console.warn(message),
    });
    checkoutFetchCadence.start();
    const environmentService = new CheckoutEnvironmentService({
      projects: projectService,
      git: gitEnvironmentPort,
      backgroundFetchStopped: (projectId) => checkoutFetchCadence.stopReason(projectId),
      clock: () => new Date().toISOString(),
      threadSource: {
        readThread: persistence.readThreadWithCheckout,
        readCheckout: persistence.readCodeCheckout,
        resolveCheckoutRoot: async (windowId, thread, checkout) => {
          const root = await roots.resolve(
            windowId,
            thread,
            checkout,
            codeWorkingDirectoryProbePath,
          );
          return root?.rootPath;
        },
      },
    });
    const projectCustomIcons = new ProjectCustomIconStore({
      dataDirectory: persistence.dataDirectory,
    });
    const providerFolderScan = new ProviderFolderScanService({
      homeDirectory: homedir(),
      env: process.env,
      discoveryPorts: providerFolderDiscoveryPorts,
      readProviderInstances: () => persistence.readProviderInstances(),
      readCheckoutProjects: () => persistence.readProjects({ type: THREAD_ROUTE.checkout }),
      isHostStrict: resolveHostStrict,
      requireGitRepository: () =>
        persistence.readCheckoutSettings()?.settings.requireGitRepository ?? false,
      bindingReceiptStore,
      projectRootPort,
      projectService,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    const listProjectRepositories = async (
      windowId: WindowId,
      projectId: ProjectId,
      signal: AbortSignal,
    ) => {
      const bootstrap = await projectService.bootstrap(windowId);
      const summary = bootstrap.active.find(
        (candidate) => candidate.id === projectId && candidate.type === THREAD_ROUTE.checkout,
      );
      const project = persistence.readProject(projectId);
      const revision =
        project?.type === THREAD_ROUTE.checkout ? project.bindingHistory.at(-1) : undefined;
      if (
        summary?.type !== THREAD_ROUTE.checkout ||
        project?.type !== THREAD_ROUTE.checkout ||
        project.origin === "scratch" ||
        project.lifecycle !== "active" ||
        revision === undefined ||
        summary.binding.canonicalRoot !== project.binding.canonicalRoot ||
        revision.currentBinding.canonicalRoot !== project.binding.canonicalRoot
      ) {
        throw new Error("Project binding is unavailable.");
      }
      return await discoverProjectRepositories(
        {
          projectId,
          bindingRevisionId: revision.revisionId,
          mainRoot: project.binding.canonicalRoot,
          extraFolders: projectExtraFolderRoots(project),
          homeDirectory: homedir(),
          strict: resolveStrict({
            project,
            settings: persistence.readCheckoutSettings()?.settings,
          }),
        },
        { repository },
        signal,
      );
    };
    const projectRoutes = createProjectRouteHandler({
      service: projectService,
      environmentService,
      windowAuthorityStore,
      icons: createProjectIconReader({ projects: projectService, custom: projectCustomIcons }),
      customIcons: projectCustomIcons,
      memoryProposals: deps.projectMemoryAccess.proposals,
      providerFolderScan,
      listRepositories: listProjectRepositories,
      maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
    });
    const agentProfileService = new AgentProfileService({
      persistence,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
    const agentProfileRoutes = createAgentProfileRouteHandler({
      service: agentProfileService,
      windowAuthorityStore,
      maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
    });
    const folderBrowseService = new FolderBrowseService({
      bindingReceiptStore,
      projectRootPort,
      homeDir: homedir(),
      clock: () => new Date().toISOString(),
    });
    const folderBrowseRoutes = createFolderBrowseRouteHandler({
      service: folderBrowseService,
      windowAuthorityStore,
      maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
    });
    const repositoryBootstrapService = new RepositoryBootstrapService({
      readProject: (projectId) => persistence.readProject(projectId),
      bindingReceiptStore,
      projectRootPort,
      homeDir: homedir(),
      clock: () => new Date().toISOString(),
    });
    const repositoryBootstrapRoutes = createRepositoryBootstrapRouteHandler({
      service: repositoryBootstrapService,
      windowAuthorityStore,
      maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
    });
    const codeProjectAccess = new CodeProjectAccess({
      readWorkspace: readWindowReach,
      hasActiveCheckoutProject: isCheckoutProject,
      // A renderer reload keeps its registration; a crashed or closed primary
      // window that reopens registers the same window id again.
      isWindowLive: (scopeId) =>
        windowAuthorityStore.listWindowIds().some((id) => String(id) === String(scopeId)),
      isPairedDevice: isPairedDeviceScope,
    });
    const canAccessCheckoutProject = (scopeId: WindowId, projectId: ProjectId) =>
      codeProjectAccess.canAccessProject(scopeId, projectId);
    const isCodeProviderModelAllowed = (input: {
      readonly projectId: ProjectId;
      readonly providerInstanceId: ProviderInstance["id"];
      readonly modelId: ProviderModel["id"];
    }): boolean => {
      // A server Project has no provider policy of its own; its turn admits
      // only the Octant Harness, which the runtime checks before it binds.
      if (isServerCheckoutProject(input.projectId)) return true;
      const project = persistence.readProject(input.projectId);
      if (project?.type !== THREAD_ROUTE.checkout) return false;
      return isProjectPolicyTargetAllowed(project, input.providerInstanceId, input.modelId);
    };
    // The Code runtime is built from this area and answers a fork's point and
    // merge-back, so the runtime's area builds the service once the runtime
    // exists; everything else the service reads is this area's.
    const serverGitHistories = new Map<string, GitHistoryPort>();
    const lineAttribution = new LineAttribution(
      join(persistence.dataDirectory, "code", "line-attribution"),
    );
    const unsubscribeLineAttribution = persistence.journal.subscribeCommitted(({ events }) => {
      for (const event of events) {
        if (event.eventName !== THREAD_RETENTION_EVENT_NAMES.threadPurged) continue;
        const purged = decodeThreadRetentionThreadPurged(event.payload);
        if (purged.mode === THREAD_ROUTE.checkout)
          void lineAttribution.purge(decodeThreadId(purged.threadId)).catch(() => {});
      }
    });
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribeLineAttribution));
    const buildCheckoutThreadService = (
      codeOperationRuntime: CodeOperationRuntime | undefined,
      threadsWaitingSince?: (threadIds?: ReadonlyArray<string>) => ReadonlyMap<string, string>,
      workerRequestWait?: CheckoutThreadServiceOptions["workerRequestWait"],
      queuedCoordinatorStarts?: CheckoutThreadServiceOptions["queuedCoordinatorStarts"],
      coordinatorChangePlan?: CheckoutThreadServiceOptions["coordinatorChangePlan"],
      recordScopedAct?: CheckoutThreadServiceOptions["recordScopedAct"],
      coordinatorDirectionRefusal?: CheckoutThreadServiceOptions["coordinatorDirectionRefusal"],
      threadsWithAgentsAtWork?: CheckoutThreadServiceOptions["threadsWithAgentsAtWork"],
    ) => {
      archivedWorktreeTurns = codeOperationRuntime;
      projectFolderPull = codeOperationRuntime;
      // The issues a thread's turns touched, placed in its own repository when
      // a reference names no host.
      const touchedIssuesOfThread = (
        thread: ThreadWithCheckout | undefined,
        history: ThreadSummaryRead,
      ): ReadonlyArray<ThreadTouchedIssue> => {
        const [owner, name, ...rest] =
          thread?.deliveryTarget.proposedBaseRepository.split("/") ?? [];
        return touchedIssuesFromHistory(
          history,
          thread === undefined || owner === undefined || name === undefined || rest.length > 0
            ? undefined
            : {
                host: projectPullRequestService.knownRepositoryHost(thread.projectId),
                owner,
                name,
              },
        );
      };
      const checkoutThreadService =
        options.checkoutThreadService ??
        new CheckoutThreadService({
          moveHeld: (id) => threadMoveHeld(persistence.journal, id),
          workflowOwnerOfOperation: ({ threadId, operationId }) => {
            const owner = scriptedWorkflowTurnOwner(
              persistence.scriptedWorkflowProjection,
              { mode: THREAD_ROUTE.checkout, operationId },
              threadId,
            );
            return owner.status === "owned" ? owner.workflow : undefined;
          },
          unboundCreationRecovery: {
            receipts: managedWorktreeReceipts,
            setReceipts: managedWorktreeSetReceipts,
            service: managedWorktreeService,
            setService: managedWorktreeSetService,
            // The same record the host-start leftover sweep reads.
            threadOnRecord: (threadId) => hasThreadRecord(persistence.connection, threadId),
          },
          ...projectReportsReader(persistence.connection),
          readReportEvidence: (workerIds) => {
            if (workerIds.length === 0) return new Map();
            try {
              const histories = codeBoardEventStore.summariesForThreads(workerIds);
              const evidence = new Map<
                string,
                {
                  readonly changedFiles: number;
                  readonly insertions: number;
                  readonly deletions: number;
                }
              >();
              for (const workerId of workerIds) {
                const stats = cachedDiffStatsFromHistory(
                  histories.get(String(workerId)) ?? codeBoardEventStore.summaryForThread(workerId),
                );
                if (stats !== undefined) evidence.set(String(workerId), stats);
              }
              return evidence;
            } catch {
              return new Map();
            }
          },
          newThreadOfferIds: deps.newThreadOfferIds,
          helperModelRolesSetUp: () =>
            helperModelRolesSetUp(deps.nativeHarnessRoutingStore.host().configuration),
          threadStrict: (threadId) => resolveThreadStrict(String(threadId)),
          checkWorktreeLocation: async (location) => {
            const expanded = expandWorktreeLocation(location, homedir());
            if (expanded === undefined) return { status: "invalid" };
            return assessWorktreeLocation(expanded);
          },
          runWorktreeCleanupSweep: async () => {
            const summary = await worktreeReclaimSweep.runNow();
            return {
              reclaimedCount: summary.reclaimed.length,
              skippedCount: summary.skipped.length,
              abandonedCount: summary.abandoned.length,
            };
          },
          coordinatorsPerProject: () =>
            (persistence.readShellSettings()?.settings ?? defaultShellSettings())
              .coordinatorsPerProject,
          // A coordinator may keep only models Settings lists for a role.
          modelRolesInSettings: () => deps.nativeHarnessRoutingStore.host().configuration,
          liveTurns,
          runningSubagentCounts: () => persistence.agentRunProjection.runningCountsByParent(),
          runningTerminalCounts: () => codeOperationRuntime?.runningTerminalCounts?.() ?? new Map(),
          ...(threadsWaitingSince === undefined ? {} : { threadsWaitingSince }),
          ...(threadsWithAgentsAtWork === undefined ? {} : { threadsWithAgentsAtWork }),
          withNavigationSummaries: (read, activity) =>
            codeBoardEventStore.withNavigationSummaries(read, activity),
          rewoundTurnIds: (threadId) => codeBoardEventStore.rewoundTurnIds(threadId),
          awaitsHarnessApproval: threadAwaitsHarnessApproval,
          unfinishedWork: threadUnfinishedWork,
          openFollowUps: (threadId) => threadFollowUpSuggestions.holdsSettle(threadId),
          turnAwaiting: (threadId) => codeOperationRuntime?.turnAwaiting?.(threadId),
          turnAsksEndOnArchive: (threadId) =>
            codeOperationRuntime?.turnAsksEndOnArchive?.(threadId) === true,
          ...(workerRequestWait === undefined ? {} : { workerRequestWait }),
          ...(queuedCoordinatorStarts === undefined ? {} : { queuedCoordinatorStarts }),
          ...(coordinatorChangePlan === undefined ? {} : { coordinatorChangePlan }),
          ...(coordinatorDirectionRefusal === undefined ? {} : { coordinatorDirectionRefusal }),
          modelRule: deps.threadModelRule,
          readLatestFinishedReceipt: (threadId) => finishedReceipts.latest(threadId),
          ...(recordScopedAct === undefined ? {} : { recordScopedAct }),
          putAwayWhenDone: () =>
            effectiveThreadSettleRules(
              persistence.readShellSettings()?.settings ?? defaultShellSettings(),
            ).markedDone,
          gitHistory: new GitHistoryPort(),
          lineAttribution: {
            history: (threadId, checkoutId) =>
              codeBoardEventStore
                .finalReviewCaptures(threadId, checkoutId)
                .map(({ operationId, start, at, capture }) => ({
                  operationId,
                  at,
                  cursor: capture.cursor,
                  baseline: capture.baseline,
                  tree: capture.tree,
                  describe: () => ({
                    operationId,
                    at,
                    providerInstanceId: start.providerInstanceId,
                    modelId: start.modelId,
                    promptExcerpt: (codeEvidence.read(start.prompt) ?? "").trim().slice(0, 200),
                  }),
                })),
            read: lineAttribution.read.bind(lineAttribution),
          },
          serverGitHistory: (thread) => {
            const project = serverProjectOf(serverProjectStore, thread);
            if (project === undefined) return undefined;
            const projectId = String(project.id);
            if (serverProjectStore.addressOf(projectId).kind !== "address") return undefined;
            let reader = serverGitHistories.get(projectId);
            if (reader === undefined) {
              reader = createServerGitHistory({
                connection: serverConnection,
                // Read each call, so a server removed mid-read refuses the next command.
                server: () => {
                  const address = serverProjectStore.addressOf(projectId);
                  return address.kind === "address" ? address.server : undefined;
                },
              });
              serverGitHistories.set(projectId, reader);
            }
            return { root: project.folder, reader };
          },
          persistence,
          access: {
            canBrowseProject: isCheckoutProject,
            canAccessProject: canAccessCheckoutProject,
          },
          checkouts,
          hasThreadHistory: (id) => checkoutProjectHasThreadHistory(persistence.connection, id),
          threadRepositories: {
            diff: readThreadRepositoryDiff,
            updateIndex: updateThreadRepositoryIndex,
            ...(repositoryFiles === undefined ? {} : { files: repositoryFiles }),
            receipts: bindingReceiptStore,
            homeDirectory: homedir(),
            latest: (key) => persistence.journal.latestAggregateEvent(key),
            canAccess: canAccessCheckoutProject,
            observe: (thread, canonicalRoot, signal, expected, candidates) =>
              observeThreadRepository({
                projectId: thread.projectId,
                bindingRevisionId: thread.bindingRevisionId,
                repository,
                canonicalRoot,
                signal,
                ...(expected === undefined ? {} : { expected }),
                ...(candidates === undefined ? {} : { candidates }),
              }),
          },
          resolveThreadExtraFolders,
          // A file in a Project's extra folder is named by absolute path and
          // opens, reads, saves and lists under the folder as its own root.
          roots: {
            resolve: withProjectExtraFolders({
              resolve: (scopeId, thread, checkout, relativePath) =>
                roots.resolve(scopeId, thread, checkout, relativePath),
              extraFolders: (thread) => resolveThreadExtraFolders(thread),
              isExtraFolderCurrent: (thread, folder) =>
                threadExtraFolders.isCurrent(thread, folder),
              probePath: codeWorkingDirectoryProbePath,
              fileId: stableCodeFileId,
              statIdentity: async (path) => {
                const metadata = await lstat(path, { bigint: true });
                if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
                  throw new Error("Project folder is unavailable.");
                }
                return { device: metadata.dev.toString(10), inode: metadata.ino.toString(10) };
              },
            }),
          },
          files: codeFiles,
          tests: codeTestDiscovery,
          serverCheckout: (thread) => {
            // The thread's folder there: the Project's own, or its own worktree.
            const place = serverThreadOf(serverProjectStore, thread);
            if (place === undefined) return undefined;
            const projectId = String(place.project.id);
            if (serverProjectStore.addressOf(projectId).kind !== "address") return undefined;
            const files = new ServerCodeFiles({
              connection: serverConnection,
              // Read each call, so a server removed mid-request refuses the next one.
              server: () => {
                const address = serverProjectStore.addressOf(projectId);
                return address.kind === "address" ? address.server : undefined;
              },
              root: place.folder,
              content: codeContent,
              clock: () => new Date().toISOString(),
            });
            return {
              list: (request) => files.list(request),
              open: (input) => files.open(input),
              read: (input) => files.read(input),
              save: (input) => files.save(input),
              discoverTests: (input) => discoverServerTests(files, input.checkoutId),
            };
          },
          watcher: codeFileWatch,
          searcher: codeFileSearch,
          content: codeContent,
          evidence: codeEvidence,
          attachments: checkoutAttachments,
          uuid: randomUUID,
          clock: () => new Date().toISOString(),
          sessionAuthority: codeSessionAuthority,
          worktreeSourcePreview: {
            preview: (input, signal) => managedWorktreeSourcePreview(input, signal),
          },
          // A server Project's branches and worktrees are its server's.
          worktreeBranchSuggestion: deps.worktreeBranchSuggestion,
          // A server Project's names are its server's, which this host cannot read:
          // nothing proves a name is free there, so the composer uses the id name.
          worktreeBranchNames: {
            list: async (input, signal) =>
              serverProjectStore.codeProject(String(input.projectId)) !== undefined
                ? { names: [], truncated: true }
                : managedWorktreeBranchNames(input, signal),
          },
          worktreeCleanup: cleanedUpWorktreeOf((id) => managedWorktreeReceipts.load(id)),
          worktreeRefs: {
            list: async (input, signal) =>
              (await listServerWorktreeRefs(
                { store: serverProjectStore, connection: serverConnection },
                String(input.projectId),
                signal,
              )) ?? managedWorktreeRefsList(input, signal),
          },
          // The operation runtime reads a thread's turns and checkout.
          forkPoints: {
            resolve: async (windowId, source, throughOperationId) =>
              codeOperationRuntime === undefined
                ? { status: "refused", reason: "unavailable" }
                : codeOperationRuntime.forkPoint(windowId, source, throughOperationId),
            capture: async (windowId, source) =>
              codeOperationRuntime === undefined
                ? { status: "refused", reason: "unavailable" }
                : codeOperationRuntime.checkoutCapture(windowId, source),
          },
          // A fork is created only when the conversation it carries over can be
          // read now, through the same selector its first turn uses.
          forkConversation: ({ source, throughOperationId }) =>
            selectCheckoutConversation(source.id, { purpose: "fork", throughOperationId }),
          forkConnectorApps: ({ sourceThreadId, forkThreadId, throughOperationId }) => {
            const turns = checkoutThreadTurns(
              (page) => codeBoardEventStore.conversation(page),
              sourceThreadId,
            );
            const through = turns?.findIndex(
              (turn) => String(turn.operationId) === throughOperationId,
            );
            if (turns === undefined || through === undefined || through === -1) return;
            copyThreadConnectorApps(persistence.connection, {
              mode: THREAD_ROUTE.checkout,
              fromThreadId: String(sourceThreadId),
              toThreadId: String(forkThreadId),
              // A fork keeps the operation ids its carried calls were made under.
              turns: turns.slice(0, through + 1).map((turn) => ({
                from: String(turn.operationId),
                to: String(turn.operationId),
              })),
            });
          },
          recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
          // The runtime owns the journal a merge is recorded in and the turns
          // that carry it.
          forkMergeBack: {
            merge: async (windowId, forkThreadId, throughOperationId, contextInputPolicy) =>
              codeOperationRuntime?.mergeForkContext === undefined
                ? { status: "refused", reason: "unsupported" }
                : codeOperationRuntime.mergeForkContext(
                    windowId,
                    forkThreadId,
                    throughOperationId,
                    contextInputPolicy,
                  ),
          },
          importedThreads: createImportedCheckoutThreadProvenance(persistence.journal),
          importedWorktrees: createImportedCodeWorktreePort({
            loadReceipt: (receiptId) => managedWorktreeReceipts.load(receiptId),
            repository,
            git: managedWorktreeNodePorts.git,
          }),
          managedThreadCreation: withServerWorktreeCreation(
            { store: serverProjectStore, connection: serverConnection },
            {
              prepare: (input, signal) => managedCheckoutThreadCreation.prepare(input, signal),
              commit: (input, preparation, signal) =>
                managedCheckoutThreadCreation.commit(input, preparation, signal),
              cleanup: (input, signal) => managedCheckoutThreadCreation.cleanup(input, signal),
            },
          ),
          externalLinkedWorktrees,
          discoverExternalLinkedWorktrees: discoverExternalLinkedWorktreesForProject,
          workingDirectories: {
            validateChoice: async (windowId, projectId, folderId, directory) => {
              if (!(await codeProjectAccess.canAccessProject(windowId, projectId))) return false;
              const project = persistence.readProject(projectId);
              if (project?.type !== THREAD_ROUTE.checkout || project.lifecycle !== "active")
                return false;
              const selected = approvedWorkingFolderRoot(project, folderId);
              if (selected === undefined) return false;
              try {
                await resolveBoundThreadWorkingDirectory(
                  selected,
                  directory ?? decodeThreadWorkingDirectory("."),
                );
                return true;
              } catch {
                return false;
              }
            },
            resolve: async (windowId, thread, checkout, workingDirectory) => {
              const root = await roots.resolve(
                windowId,
                thread,
                checkout,
                codeWorkingDirectoryProbePath,
              );
              if (root === undefined) return undefined;
              const project = persistence.readProject(thread.projectId);
              if (project?.type !== THREAD_ROUTE.checkout) return undefined;
              const selected = approvedWorkingFolderRoot(
                project,
                thread.workingFolderId,
                root.rootPath,
              );
              return selected === undefined
                ? undefined
                : resolveBoundThreadWorkingDirectory(selected, workingDirectory);
            },
          },
          onWorkingDirectoryChanged: async () => refreshStandaloneSkills(),
          onThreadArchived: (threadId) => archivedWorktrees.reclaimAfterUndoWindow(threadId),
          onThreadCheckoutLeft: (left) => void codeOperationRuntime?.endThreadTerminalsIn?.(left),
          waitForThreadChange: (signal) =>
            machineChangeFeed.waitForOutcome(THREAD_NAVIGATION_TOPIC.checkout, signal),
          probeProvider: (providerInstanceId) => probeProviderForThreads(providerInstanceId),
          isProviderModelAllowed: isCodeProviderModelAllowed,
          issueContext: githubIssueContextService,
          linearIssueContext: linearIssueContextService,
          terminalSessions: terminalSessionImports,
          // Resolved lazily: the pull-request service is constructed after this
          // one, and a navigation read is the first thing that needs it.
          pullRequests: {
            snapshot: (windowId) => projectPullRequestService.navigationSnapshot(windowId),
          },
          projectForge: (projectId) => projectPullRequestService.projectForge(projectId),
          pullRequestLinkRefusal: (windowId, target) =>
            projectPullRequestService.linkRefusal(windowId, target),
          onPullRequestLinksChanged: () => projectPullRequestService.threadLinksChanged(),
          touchedIssues: {
            issuesFor: (threadId, givenThread) =>
              touchedIssuesOfThread(
                givenThread ?? persistence.readThreadWithCheckout(threadId),
                codeBoardEventStore.summaryForThread(threadId),
              ),
            issuesForThreads: (threads) => {
              const histories = codeBoardEventStore.summariesForThreads(
                threads.map((thread) => thread.id),
              );
              const issues = new Map<string, ReadonlyArray<ThreadTouchedIssue>>();
              for (const thread of threads) {
                const history = histories.get(String(thread.id));
                if (history === undefined) continue;
                try {
                  issues.set(String(thread.id), touchedIssuesOfThread(thread, history));
                } catch {
                  // Asked alone, where a failure leaves this thread's row without issues.
                }
              }
              return issues;
            },
            repositoryHost: (projectId) => projectPullRequestService.knownRepositoryHost(projectId),
            linearConnected,
          },
          linkedIssues: {
            list: (threadId) => linkedIssues.store.list(threadId),
            listForThreads: (threadIds) => linkedIssues.store.listForThreads(threadIds),
            link: (threadId, issue, source, actor) =>
              linkedIssues.store.link(threadId, issue, source, actor),
            // A link is removed as the window lists it, host included, so a
            // link made before the Project's host was known still comes off.
            unlink: (threadId, issue, actor) => linkedIssues.store.unlink(threadId, issue, actor),
            githubHost: async (threadId, named) => {
              if (named !== undefined) {
                if (named === "github.com" || githubAdmittedHosts.current().has(named)) {
                  return { status: "host", host: named };
                }
                // A pasted address on a look-alike or another forge gets no
                // line telling the person to sign in there.
                return isRecognisedGithubHost(named)
                  ? { status: "signed-out", host: named }
                  : { status: "signed-out" };
              }
              const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
              return thread === undefined
                ? { status: "host", host: "github.com" }
                : await projectPullRequestService.forgeHost(thread.projectId);
            },
            resolveLinear: (identifier, signal, accountRef) =>
              linkedIssues.resolveLinear(identifier, signal, accountRef),
          },
        });
      // Revocation is wired at construction, before any window can hold a watch.
      onWindowRevoked((windowId) => checkoutThreadService.revokeWindow?.(windowId));
      if (checkoutThreadService instanceof CheckoutThreadService) {
        projectService.onAccessLimitChanged((project, actor) => {
          if (project.type === THREAD_ROUTE.checkout)
            checkoutThreadService.lowerThreadsToProjectLimit(project.id, actor);
        });
      }
      // What the Code service lends the host's completed-thread timer. Only the
      // in-process service can archive on the host's behalf; an injected route
      // service is a test double and lends nothing.
      const checkoutCompletedThreadSource =
        checkoutThreadService instanceof CheckoutThreadService
          ? {
              mode: THREAD_ROUTE.checkout,
              threads: () => readSettledThreadsWithCheckout(persistence.connection),
              archive: (threadId: string, input: CompletedThreadArchiveInput) =>
                checkoutThreadService.archiveCompletedThread(decodeThreadId(threadId), input),
            }
          : undefined;
      // What the Code service lends the host's quiet-thread timer.
      const checkoutInactiveThreadSource =
        checkoutThreadService instanceof CheckoutThreadService
          ? {
              mode: THREAD_ROUTE.checkout,
              threads: () => persistence.readThreadsWithCheckout(),
              lastActivity: () => readCheckoutThreadActivityTimes(persistence.connection),
              lastActivityOf: (threadId: string) =>
                readCheckoutThreadActivityTime(persistence.connection, threadId),
              settle: (threadId: string, input: InactiveSettleInput) =>
                checkoutThreadService.settleInactiveThread(decodeThreadId(threadId), input),
            }
          : undefined;
      return { checkoutCompletedThreadSource, checkoutInactiveThreadSource, checkoutThreadService };
    };
    const projectPullRequestPorts = createProjectPullRequestPorts(
      options.ghExecutable,
      forgeRouter,
    );
    // Host-wide on purpose: the snapshot cache is shared across windows, so
    // linked-thread facts must come from every persisted checkout thread, not from
    // any window's visible subset. Session-authority overlays only change
    // executionPolicy, which no fact here reads.
    const listProjectPullRequestThreadFacts = async () => {
      const facts: Array<{
        readonly threadId: string;
        readonly projectId: string;
        readonly title: string;
        readonly repository: { readonly owner: string; readonly name: string };
        readonly checkoutId: string;
        readonly deliveryBranch: string;
        readonly pullRequestNumbers: ReturnType<typeof withHandLinkedPullRequests>;
        readonly unlinkedPullRequests?: ReadonlyArray<ThreadUnlinkedPullRequest>;
      }> = [];
      const eligible = persistence.readThreadsWithCheckout().flatMap((thread) => {
        const repository = thread.deliveryTarget.proposedBaseRepository;
        const slash = repository.indexOf("/");
        if (slash <= 0 || repository.includes("/", slash + 1)) return [];
        return [{ thread, owner: repository.slice(0, slash), name: repository.slice(slash + 1) }];
      });
      const histories = codeBoardEventStore.summariesForThreads(
        eligible.map(({ thread }) => thread.id),
      );
      for (const { thread, owner, name } of eligible) {
        facts.push({
          threadId: String(thread.id),
          projectId: String(thread.projectId),
          title: thread.title,
          repository: { owner, name },
          checkoutId: String(thread.checkoutId),
          deliveryBranch: thread.deliveryTarget.branchIntent,
          pullRequestNumbers: withHandLinkedPullRequests(
            pullRequestIdentitiesFromHistory(
              histories.get(String(thread.id)) ?? codeBoardEventStore.summaryForThread(thread.id),
              { host: projectPullRequestService.repositoryHost(thread.projectId), owner, name },
            ),
            thread.linkedPullRequests,
          ),
          ...(thread.unlinkedPullRequests === undefined
            ? {}
            : { unlinkedPullRequests: thread.unlinkedPullRequests }),
        });
      }
      return facts;
    };
    // The Code runtime is composed after this service and subscribes here.
    const pullRequestSnapshotListeners: Array<PullRequestSnapshotListener> = [];
    const onPullRequestSnapshotRefreshed = (listener: PullRequestSnapshotListener): void => {
      pullRequestSnapshotListeners.push(listener);
    };
    // The switch service is composed in `wireCheckoutRuntime` after this area; it
    // binds here before any tick or refresh can reconcile duplicate links.
    let pullRequestSwitchReconciler: PullRequestLinkSwitchReconciler | undefined;
    const bindPullRequestSwitchReconciler = (reconciler: PullRequestLinkSwitchReconciler): void => {
      pullRequestSwitchReconciler = reconciler;
    };
    // Bound once the Project pull-request service below exists; it reads hosts
    // only after the services are built.
    let projectRepositoryHost: ((projectId: ProjectId) => string | undefined) | undefined;
    const pullRequestLinkService = new PullRequestLinkService({
      projectHost: (projectId) => projectRepositoryHost?.(projectId),
      journal: persistence.journal,
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
      switchReconciler: {
        reconcileDuplicateLinks: (input) => {
          if (pullRequestSwitchReconciler === undefined) {
            input.commitMerge?.([]);
            return Promise.resolve({ status: "reconciled" as const, disabledSwitches: [] });
          }
          return pullRequestSwitchReconciler.reconcileDuplicateLinks(input);
        },
      },
      legacyLinks: (projectId) =>
        collectLegacyPullRequestLinks({
          journal: persistence.journal,
          threads: persistence
            .readThreadsWithCheckout()
            .filter((thread) => String(thread.projectId) === String(projectId))
            .map((thread) => {
              // Use full history rather than summary so superseded PR results
              // keep the earliest linkedAt timestamp for survivor selection.
              const history = codeBoardEventStore.historyForThread(thread.id);
              return {
                threadId: thread.id,
                projectId: thread.projectId,
                frames: history.status === "ok" ? history.frames : [],
              };
            }),
        }),
    });
    const projectPullRequestService = new CodeProjectPullRequestService({
      projects: projectService,
      // Only the remotes: the full observation also diffs the working tree
      // and hashes every changed file, which cost the two-second navigation
      // tick one to five seconds per memo miss on a large checkout.
      remotes: { remotes: (root, signal) => gitObservationPort.observeRemotes(root, signal) },
      admittedHosts: () => githubAdmittedHosts.current(),
      admittedHostsRead: () => githubAdmittedHosts.firstRead(),
      list: projectPullRequestPorts.list,
      detail: projectPullRequestPorts.detail,
      merge: projectPullRequestPorts.merge,
      requiredChecks: (request, signal) =>
        projectPullRequestPorts.actions.requiredChecks(request, signal),
      recordMerge: (record, actor) =>
        journalPullRequestMerge(persistence.journal, record, {
          uuid: randomUUID,
          clock: () => new Date().toISOString(),
          ...(actor === undefined ? {} : { actor }),
        }),
      recordDelivery: (record) => {
        const aggregate = {
          aggregateType: "code-home-activity",
          aggregateId: createHash("sha256")
            .update(
              JSON.stringify([
                record.kind,
                record.projectId,
                record.threadId,
                record.repositoryOwner.toLowerCase(),
                record.repositoryName.toLowerCase(),
                record.number,
                new Date(record.occurredAt).toISOString(),
              ]),
            )
            .digest("hex"),
        };
        if (persistence.journal.latestAggregateEvent(aggregate) !== undefined) return;
        persistence.journal.append({
          aggregate,
          expectedVersion: 0,
          events: [
            {
              eventId: randomUUID(),
              eventName: CODE_HOME_DELIVERY_OBSERVED,
              eventVersion: 1,
              correlationId: randomUUID(),
              actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
              occurredAt: record.occurredAt,
              payload: record,
            },
          ],
        });
      },
      cacheStats,
      snapshotStore: new CodeProjectPullRequestSnapshotStore(
        join(persistence.dataDirectory, "code", "pull-request-snapshot.json"),
      ),
      pullRequestLinks: pullRequestLinkService,
      onSnapshotRefreshed: (rows, freshRows) => {
        for (const listener of pullRequestSnapshotListeners) listener(rows, freshRows);
      },
      threads: {
        list: () => listProjectPullRequestThreadFacts(),
      },
      gitlab: new GitlabProjectMergeRequests({
        reads: gitlabMergeRequestReads,
        reconcile: (refreshed, signal) =>
          gitlabMergeRequestActions.reconcileMergeWhenReady(refreshed, signal),
        threadLinks: {
          registry: pullRequestLinkService,
          readThread: (id) => persistence.readThreadWithCheckout(id),
          created: (projectId) => {
            const threads = persistence
              .readThreadsWithCheckout()
              .filter((thread) => String(thread.projectId) === String(projectId));
            const histories = codeBoardEventStore.summariesForThreads(
              threads.map((thread) => thread.id),
            );
            return threads.flatMap((thread) => {
              const history = histories.get(String(thread.id));
              return history === undefined
                ? []
                : gitlabCreatesFromHistory(history).map((reference) => ({
                    ...reference,
                    threadId: thread.id,
                  }));
            });
          },
        },
      }),
      // GitLab's merge controls are read through the Project's own GitLab
      // authority, composed just below; a detail refresh runs only after it.
      gitlabMergeOptions: (windowId, target, headSha, signal) =>
        gitlabMergeRequestActions.detailMergeOptions(windowId, target, headSha, signal),
    });
    projectRepositoryHost = (projectId) => projectPullRequestService.knownRepositoryHost(projectId);
    // The Code runtime reads an agent thread's posture and the Project's
    // comment choice; it is composed after this area and binds here. Until
    // it does, every agent write to GitLab is refused.
    type AgentStanding = (
      threadId: ThreadId,
      windowId: WindowId,
    ) => Promise<GitlabAgentStanding | undefined>;
    let gitlabAgentStanding: AgentStanding | undefined;
    const bindGitlabAgentStanding = (standing: AgentStanding): void => {
      gitlabAgentStanding = standing;
    };
    // Every GitLab write, the person's and an agent's, goes through the
    // Project's own GitLab authority, the only holder of the router's plugin
    // write surface.
    const gitlabMergeRequestActions = new GitlabMergeRequestActions({
      writes: forgeRouter.forgeWrites,
      repository: (windowId, projectId, mode, signal) =>
        projectPullRequestService.gitlabRepository(windowId, projectId, mode, signal),
      record: (record, actor) =>
        journalPullRequestActionV2(persistence.journal, record, {
          uuid: randomUUID,
          clock: () => new Date().toISOString(),
          ...(actor === undefined ? {} : { actor }),
        }),
      agentStanding: async (threadId, windowId) => gitlabAgentStanding?.(threadId, windowId),
      recordMerge: (record, actor) =>
        journalGitlabMerge(persistence.journal, record, {
          uuid: randomUUID,
          clock: () => new Date().toISOString(),
          ...(actor === undefined ? {} : { actor }),
        }),
      recordMergeWhenReady: (entry, actor) =>
        journalGitlabMergeWhenReady(persistence.journal, entry, {
          uuid: randomUUID,
          ...(actor === undefined ? {} : { actor }),
        }),
      mergeWhenReady: replayGitlabMergeWhenReady(persistence.journal),
      // Read again at every agent merge, as the operation path reads it, so a
      // choice switched off stops the next merge.
      standingMergeAllowance: (threadId) => {
        const thread = persistence.readThreadWithCheckout(threadId);
        if (thread === undefined) return [];
        const run = persistence.automationProjection.runForThread(String(threadId));
        return standingMergeAllowanceFor({
          thread,
          project: persistence.readProject(thread.projectId),
          run,
          routine:
            run === undefined
              ? undefined
              : persistence.automationProjection.getDefinition(run.automationId),
        });
      },
    });
    const projectPullRequestActionService = new CodeProjectPullRequestActionService({
      authority: projectPullRequestService,
      forge: projectPullRequestPorts.actions,
      gitlab: gitlabMergeRequestActions,
      merge: (windowId, command, signal, caller, actor) =>
        projectPullRequestService.merge(windowId, command, signal, caller, actor),
      record: (record, actor) =>
        journalPullRequestAction(persistence.journal, record, {
          uuid: randomUUID,
          clock: () => new Date().toISOString(),
          ...(actor === undefined ? {} : { actor }),
        }),
    });
    // Rebasing a stack runs in a scratch worktree under the host's own data
    // folder, never in a thread's checkout, with host Git or, under the
    // Project's Strict, confined Git.
    const stackRebaseGit = new StackRebaseGitPort({
      scratchRoot: join(persistence.dataDirectory, "code", "stack-rebase"),
      committer: () => {
        const profile = persistence.readShellSettings()?.settings.userProfile;
        return {
          ...(profile?.displayName === undefined ? {} : { name: profile.displayName }),
          ...(profile?.email === undefined ? {} : { email: profile.email }),
        };
      },
    });
    // A run the host stopped mid-way left its scratch worktree and refs
    // behind; no run has started yet, so clear them now.
    void stackRebaseGit
      .sweep(
        persistence
          .readProjects({ type: THREAD_ROUTE.checkout, lifecycle: "active" })
          .flatMap((project) =>
            project.type === THREAD_ROUTE.checkout &&
            project.origin !== "scratch" &&
            !isServerCheckoutProject(project.id)
              ? [project.binding.canonicalRoot]
              : [],
          ),
      )
      .catch(() => undefined);
    const projectPullRequestStackRebaseService = new CodeProjectPullRequestStackRebaseService({
      authority: projectPullRequestService,
      // The action port itself, which also reads a fork's push permission and
      // the repository's default branch; without `gh` the stack is unavailable.
      forge: projectPullRequestPorts.actionPort ?? projectPullRequestPorts.actions,
      folder: (projectId) => {
        const project = persistence.readProject(projectId);
        if (project?.type !== THREAD_ROUTE.checkout || isServerCheckoutProject(project.id))
          return undefined;
        return {
          repositoryRoot: project.binding.canonicalRoot,
          strict: resolveProjectStrict(String(project.id)),
        };
      },
      git: stackRebaseGit,
      record: (record, actor) =>
        persistence.journal.append({
          aggregate: {
            aggregateType: "code-project-pull-request-stack-rebase",
            aggregateId: randomUUID(),
          },
          expectedVersion: 0,
          events: [
            {
              eventId: randomUUID(),
              eventName: CODE_PROJECT_PULL_REQUEST_STACK_REBASE_RECORDED,
              eventVersion: 1,
              correlationId: randomUUID(),
              actor: actor ?? { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
              occurredAt: new Date().toISOString(),
              payload: record,
            },
          ],
        }),
    });
    // gh's auth check reads github.com alone, so only github.com's Projects are quieted.
    onGithubPullRequestsUnreadable(() => void projectPullRequestService.revokeGithubDotCom());
    bindPullRequestMergedPredicate(async ({ threadId, branch, head, isCommitIncludedIn }) => {
      const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
      if (thread === undefined) return false;
      const own = ownPullRequestsFromHistory(codeBoardEventStore.summaryForThread(thread.id));
      const merged = projectPullRequestService.mergedPullRequestRecordsForThread(
        threadId,
        (pullRequest) =>
          threadDeliversPullRequest({
            thread,
            own,
            pullRequest,
            sameRepository: (projectId, left, right) =>
              pullRequestLinkService.areSameRepository(projectId, left, right),
          }),
      );
      const normalizedHead = head.toLowerCase();
      for (const record of merged) {
        if (record.crossRepository || record.headBranch !== branch) continue;
        // Require verified commit-identity evidence against the merged PR's
        // recorded head SHA (fail closed on older snapshots without `headSha`
        // and refuse any post-merge local commits).
        if (record.headSha === undefined) continue;
        if (record.headSha.toLowerCase() === normalizedHead) return true;
        if (isCommitIncludedIn !== undefined && (await isCommitIncludedIn(head, record.headSha))) {
          return true;
        }
      }
      return false;
    });
    // The cadence acts as the host, not as any renderer window. The window
    // identity below exists only to satisfy window-shaped observe signatures;
    // on this host `projectService.bootstrap` and checkout Project access checks
    // do not branch on it, so no renderer authority is borrowed or widened.
    // Thread facts for hasBoardRelevantIdentities are host-wide (above).
    const pullRequestCadenceWindowId = decodeWindowId(randomUUID());
    // Refreshed once per cadence pass by the projects callback below, so the
    // per-Project identity check is a set lookup instead of a journal replay
    // repeated for every Project on every wake.
    let pullRequestCadenceProjectsWithIdentities: ReadonlySet<string> = new Set();
    const projectPullRequestCadence = new CodeProjectPullRequestCadence({
      projects: async () => {
        const projects = persistence
          .readProjects({ lifecycle: "active" })
          .filter((project) => project.type === THREAD_ROUTE.checkout)
          .filter((project) => project.origin !== "scratch")
          .map((project) => ({
            projectId: project.id,
            enabled: project.pullRequestBackgroundRefresh === "enabled",
          }));
        // A fleet with nothing enabled must cost nothing per wake: skip the
        // thread-fact read entirely rather than replaying journals for a
        // feature that is off.
        pullRequestCadenceProjectsWithIdentities = projects.some((project) => project.enabled)
          ? new Set((await listProjectPullRequestThreadFacts()).map((fact) => fact.projectId))
          : new Set();
        return projects;
      },
      hasBoardRelevantIdentities: (projectId) =>
        pullRequestCadenceProjectsWithIdentities.has(String(projectId)),
      observe: (projectId, signal) =>
        projectPullRequestService.observeForCadence(pullRequestCadenceWindowId, projectId, signal),
      onState: (state) => projectPullRequestService.recordBackgroundRefreshState(state),
      ghAvailable: projectPullRequestPorts.ghAvailable,
    });
    projectPullRequestCadence.start();
    return {
      agentProfileRoutes,
      archivedWorktreeRoutes,
      worktreeReclaimSweep,
      setThreadWorkCheck: (
        check: (threadId: ThreadId, options?: ThreadCleanupWorkOptions) => boolean,
      ) => {
        threadWorkCheck = check;
      },
      buildCheckoutThreadService,
      diskCleanupRoutes,
      canAccessCheckoutProject,
      checkoutAttachments,
      codeFileWatch,
      codeProjectAccess,
      codeTestDiscovery,
      codeWorkingDirectoryProbePath,
      environmentService,
      folderBrowseRoutes,
      folderBrowseService,
      repositoryBootstrapRoutes,
      repositoryBootstrapService,
      isCodeProviderModelAllowed,
      // The repositories Home's activity counts cover: every active Project's.
      // Only the host's own person reaches that read, and a Project a window
      // has not opened is as much theirs as the one it has.
      listActivityRepositories: async (windowId: WindowId) =>
        (await projectPullRequestService.listConnectedRepositories(windowId)).filter((repository) =>
          codeProjectAccess.hasActiveCheckoutProject(repository.projectId),
        ),
      onPullRequestSnapshotRefreshed,
      bindPullRequestSwitchReconciler,
      bindGitlabAgentStanding,
      gitlabMergeRequestActions,
      gitlabRoutineEventSources: gitlabRoutineEventSources({
        effective: gitlabMergeRequestReads.isEffective,
        projects: () =>
          persistence
            .readProjects({ type: THREAD_ROUTE.checkout, lifecycle: "active" })
            .filter(
              (project) => project.type === THREAD_ROUTE.checkout && project.origin !== "scratch",
            )
            .map(({ id, name, version }) => ({ id, name, version })),
        current: (id, version) => {
          const project = persistence.readProject(id);
          return (
            project?.type === THREAD_ROUTE.checkout &&
            project.origin !== "scratch" &&
            project.lifecycle === "active" &&
            project.version === version
          );
        },
        repository: (id, signal) =>
          projectPullRequestService.gitlabRepository(
            pullRequestCadenceWindowId,
            id,
            "fresh",
            signal,
          ),
        read: forgeRouter.forgeWrites.readRoutineMergeRequests,
      }),
      pullRequestLinkService,
      ghPullRequestActions: projectPullRequestPorts.actionPort,
      projectPullRequestActionService,
      projectPullRequestStackRebaseService,
      checkoutFetchCadence,
      projectPullRequestCadence,
      projectPullRequestService,
      projectPullRequestSummary: (
        request: Parameters<typeof projectPullRequestPorts.actions.summary>[0],
        signal: AbortSignal,
      ) => projectPullRequestPorts.actions.summary(request, signal),
      observeProjectRemotes: (root: string) => gitObservationPort.observeRemotes(root),
      projectRoutes,
      discoverExternalLinkedWorktreesForProject,
      resolveThreadExtraFolders,
      roots,
      folderAttachments,
    };
  });
}

export type CheckoutThreadWiring = Effect.Success<ReturnType<typeof wireCheckoutThreads>>;
