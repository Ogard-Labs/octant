import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  decodeCodeCheckoutId,
  decodeCodeRelativePath,
  decodeThreadId,
  type CodeCheckoutIdentity,
  type ProviderDriverKind,
  type RepoLessonFileName,
  type WindowId,
} from "@octant/contracts";
import {
  assignedCodexHome,
  isNativeHarnessDriverKind,
  threadReachesCheckout,
} from "@octant/domain";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import type { CodeFileRootAuthorityPort } from "../checkout/checkoutThreadService";
import type { CodeSessionAuthorityStore } from "../checkout/codeSessionAuthorityStore";
import type { CheckoutThreadRouteService } from "../checkoutThreadRoutes";
import type { PersistenceService } from "../persistence/persistenceService";
import type { FolderThreadProjection } from "../folder/folderThreadProjection";
import { liveWorkFilesystem } from "../folder/workFilesystemPort";
import type { RepoLessonAdmission, RepoLessonRoot, RepoLessonScope } from "./repoLessonService";

const ROOT_BRIEF = decodeCodeRelativePath("AGENTS.md");

export function repoLessonRoots(deps: {
  readonly persistence: Pick<
    PersistenceService,
    | "readProject"
    | "readProviderInstance"
    | "readProviderInstances"
    | "readThreadWithCheckout"
    | "readCodeCheckout"
  >;
  readonly checkoutThreads: Pick<CheckoutThreadRouteService, "read">;
  readonly codeSessions: Pick<CodeSessionAuthorityStore, "effectiveThread">;
  readonly codeRoots: CodeFileRootAuthorityPort;
  readonly folderThreads: Pick<FolderThreadProjection, "read">;
  readonly canOpen: (
    windowId: WindowId,
    kind: RepoLessonScope["threadKind"],
    threadId: string,
  ) => Promise<boolean>;
}) {
  const { persistence } = deps;
  const notRuntimeHome = (path: string): boolean => {
    const home = homedir();
    const homes = [
      home,
      join(home, ".codex"),
      join(home, ".claude"),
      process.env.CODEX_HOME,
      process.env.CLAUDE_CONFIG_DIR,
      ...persistence
        .readProviderInstances()
        .flatMap((instance) =>
          instance.driverKind === "codex"
            ? [instance.configuration.codexHome, assignedCodexHome(home, instance.id)]
            : instance.driverKind === "claude"
              ? [instance.configuration.configDirectory]
              : [],
        ),
    ];
    return homes.every((candidate) => {
      if (candidate === undefined) return true;
      if (path === candidate) return false;
      try {
        return path !== realpathSync.native(candidate);
      } catch {
        return true;
      }
    });
  };
  return async (
    admission: RepoLessonAdmission,
    scope: RepoLessonScope,
    findingCheckout?: string,
  ): Promise<RepoLessonRoot | undefined> => {
    const { windowId } = admission;
    try {
      if (
        !admission.current() ||
        !(await deps.canOpen(windowId, scope.threadKind, String(scope.scopeId)))
      )
        return;
      if (scope.threadKind === "thread.checkout") {
        const id = decodeThreadId(String(scope.scopeId));
        const { checkout: primary, thread } = await deps.checkoutThreads.read(windowId, id);
        const linked = findingCheckout !== undefined && findingCheckout !== String(primary.id);
        const checkout = linked
          ? persistence.readCodeCheckout(decodeCodeCheckoutId(findingCheckout))
          : primary;
        if (
          thread.lifecycle !== "active" ||
          checkout === undefined ||
          checkout.kind === "remote-root" ||
          checkout.availability !== "available"
        )
          return;
        const root = await deps.codeRoots.resolve(
          windowId,
          thread,
          checkout,
          ROOT_BRIEF,
          admission.signal,
        );
        const proof = root?.current;
        if (
          root === undefined ||
          proof === undefined ||
          !notRuntimeHome(root.rootPath) ||
          !admission.current()
        )
          return;
        const plan = deps.codeSessions.effectiveThread(windowId, thread).executionPolicy === "plan";
        const branch = checkout.head.kind === "branch" ? String(checkout.head.name) : undefined;
        const head = checkoutHeadBinding(checkout.head);
        const driver = persistence.readProviderInstance(thread.providerInstanceId)?.driverKind;
        return {
          path: root.rootPath,
          identity: root.rootIdentity,
          binding: JSON.stringify([String(primary.id), String(checkout.id), head]),
          checkoutId: String(checkout.id),
          projectId: String(thread.projectId),
          ...(branch === undefined ? {} : { branch }),
          plan,
          reading: (name) => readingMessage(driver, name),
          current: () => {
            const latest = persistence.readThreadWithCheckout(id);
            if (
              latest?.lifecycle !== "active" ||
              String(latest.checkoutId) !== String(primary.id) ||
              (linked && !threadReachesCheckout(latest, checkout.id, "git-and-review").reachable)
            )
              return false;
            const latestCheckout = persistence.readCodeCheckout(checkout.id);
            return (
              proof() &&
              notRuntimeHome(root.rootPath) &&
              latestCheckout !== undefined &&
              checkoutHeadBinding(latestCheckout.head) === head &&
              (deps.codeSessions.effectiveThread(windowId, latest).executionPolicy === "plan") ===
                plan
            );
          },
        };
      }
      const id = decodeThreadId(String(scope.scopeId));
      const thread = deps.folderThreads.read(id);
      if (thread?.lifecycle !== "active" || thread.completionConfirmed === true) return;
      const project = persistence.readProject(thread.projectId);
      if (project?.type !== THREAD_ROUTE.folder || project.lifecycle !== "active") return;
      const revision = project.bindingHistory.at(-1)?.revisionId;
      if (
        revision === undefined ||
        (thread.bindingRevisionId !== undefined &&
          String(thread.bindingRevisionId) !== String(revision))
      )
        return;
      const path = approvedWorkingFolderRoot(project, thread.workingFolderId);
      if (path === undefined || !notRuntimeHome(path)) return;
      const identity = liveWorkFilesystem.currentDirectoryIdentity?.(path);
      if (identity?.canonicalPath !== path || !admission.current()) return;
      const plan = thread.access === "plan";
      const driver = persistence.readProviderInstance(thread.providerInstanceId)?.driverKind;
      return {
        path,
        identity,
        binding: String(revision),
        projectId: String(project.id),
        plan,
        reading: (name) => readingMessage(driver, name),
        current: () => {
          const latest = deps.folderThreads.read(id);
          const active = persistence.readProject(project.id);
          return (
            latest?.lifecycle === "active" &&
            latest.completionConfirmed !== true &&
            String(latest.projectId) === String(project.id) &&
            (latest.access === "plan") === plan &&
            active?.type === THREAD_ROUTE.folder &&
            active.lifecycle === "active" &&
            String(active.bindingHistory.at(-1)?.revisionId) === String(revision) &&
            approvedWorkingFolderRoot(active, latest.workingFolderId) === path &&
            notRuntimeHome(path)
          );
        },
      };
    } catch {
      return undefined;
    }
  };
}

function checkoutHeadBinding(head: CodeCheckoutIdentity["head"]): string {
  switch (head.kind) {
    case "branch":
      return `branch:${head.name}`;
    case "detached":
      return `detached:${head.oid}`;
    case "none":
      return "none";
  }
}

export function readingMessage(
  driver: ProviderDriverKind | undefined,
  name: RepoLessonFileName,
): string {
  if (driver === "codex" && name === "AGENTS.md") return "Codex reads AGENTS.md in this folder.";
  if (driver === "claude" && name === "CLAUDE.md")
    return "Claude Code reads CLAUDE.md in this folder.";
  if (driver === "claude" && name === "AGENTS.md")
    return "Claude Code uses CLAUDE.md for Project instructions.";
  if (driver === "codex" && name === "CLAUDE.md")
    return "Codex uses AGENTS.md for Project instructions.";
  if (driver === "fx" && name === "AGENTS.md")
    return "fx reads AGENTS.md when it runs with its native setup.";
  // The lesson file is the one the harness would read too: CLAUDE.md is named
  // only where the folder has no AGENTS.md.
  if (driver !== undefined && isNativeHarnessDriverKind(driver))
    return `Octant Harness reads ${name} in this folder.`;
  if (driver === "grok") return "Grok Build reads Project instructions only for folders it trusts.";
  return `Whether this provider reads ${name} depends on its runtime and setup.`;
}
