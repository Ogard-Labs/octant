import type { MarkAnsweredElsewhere } from "../automation/turnsAnsweredElsewhere";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { readToolEnabledThreadWithoutFolder } from "../folderless/folderlessToolAuthority";
import { createDesktopComputerUsePort } from "../computerUse/desktopComputerUsePort";
import { resolveCodeCheckoutRoot } from "../checkout/codeCheckoutRootResolver";
import {
  createComputerUseToolService,
  type ComputerUseThreadAsk,
} from "../computerUse/computerUseToolService";
import type { ComputerUseOwner } from "@octant/contracts/computer-use-plugin";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  AggregateVersion,
  decodeThreadId,
  decodeEventActor,
  decodeThreadWorkingDirectory,
  decodeWindowId,
  type DesktopLeaseMode,
  type DesktopPreviewRequest,
  type DesktopPreviewAnswer,
  type ShellSettings,
  type FolderThreadAccess,
} from "@octant/contracts";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import { resolveBoundThreadWorkingDirectory } from "../threadWorkingDirectoryAuthority";
import { Schema } from "effect";
import type { DesktopLeaseCaller } from "../computerUse/desktopLeaseService";
import { createMachineChangeRouteHandler } from "../machineChangeRoutes";
import { decodeBrowserThreadId } from "@octant/contracts/browser-automation";
import {
  createComputerUseRuntime,
  type ComputerUseApprovalApprover,
} from "../computerUse/computerUseRuntime";
import { createNodeComputerUseProcessPort } from "../computerUse/nodeComputerUseProcessPort";
import { createComputerUseValidationEvidenceRecorder } from "../computerUse/computerUseValidationEvidence";
import { createComputerUseRouteHandler } from "../computerUseRoutes";
import { createDesktopPaneRouteHandler } from "../desktopPaneRoutes";
import { LaunchSessionStore } from "../launchSessionStore";
import { createLaunchSessionRouteHandler } from "../launchSessionRoutes";
import { createWebAssetsHandler } from "../webAssets";
import {
  readApprovalOutsideContent,
  readThreadExternalContentTaint,
} from "../context/externalContentTaintProjection";
import { readFile as readFileFromDisk, stat as statFromDisk } from "node:fs/promises";
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import {
  decodeDesktopHostTag,
  type DesktopHostTag,
  type DesktopProviderId,
} from "@octant/contracts";
import {
  browserToolTransport,
  computerUseAppRemembered,
  defaultShellSettings,
  desktopFileTransferRemembered,
  folderAccessOf,
  type AppToolThreadLevel,
} from "@octant/domain";
import {
  createDesktopLeaseService,
  createLeasedComputerUsePort,
} from "../computerUse/desktopLeaseService";
import { createHostLocalDesktopLaunch } from "../computerUse/hostLocalDesktopLaunch";
import { createDesktopHttpsPort } from "../computerUse/desktopHttpsPort";
import {
  createDesktopDaemonPort,
  desktopDaemonSocketReady,
} from "../computerUse/desktopDaemonPort";
import {
  bundledDesktopProviders,
  cuaDesktopSupportedOnPlatform,
} from "../computerUse/bundledDesktopProviders";
import { leasableProvidersOf } from "../computerUse/computerUseDestination";
import { readProjectDesktopRecipe } from "../computerUse/projectDesktopRecipe";
import {
  createDesktopRecipeKeys,
  credentialRefsRecipesNamed,
} from "../computerUse/desktopRecipeKeys";
import {
  createHostLocalDesktopProvider,
  HOST_LOCAL_DESKTOP_PROGRAMS,
} from "../plugins/hostLocalDesktop/hostLocalDesktopProvider";
import {
  createE2bDesktopProvider,
  E2B_DESKTOP_HOSTS,
  E2B_DESKTOP_PROVIDER_ID,
} from "../plugins/e2bDesktop/e2bDesktopProvider";
import {
  BOAT_DESKTOP_HOSTS,
  BOAT_DESKTOP_PROVIDER_ID,
  createBoatDesktopProvider,
} from "../plugins/boatDesktop/boatDesktopProvider";
import {
  createCuaDesktopProvider,
  CUA_DESKTOP_DAEMON,
} from "../plugins/cuaDesktop/cuaDesktopProvider";
import { makeDesktopProviderCredentialBrokerClient } from "../providers/credentialBrokerClient";
import { OCTANT_LOCAL_ACTOR_ID, ShellServiceError, type ShellService } from "../shellService";
import { withToolFamilyHelp } from "../providers/appManagedToolSet";
import { taintAppManagedToolResults } from "../providers/appManagedToolTaint";
import {
  COMPUTER_USE_TOOL_HELP,
  COMPUTER_USE_TOOL_HELP_NO_SECRET,
  DISPOSABLE_DESKTOP_TOOL_HELP,
} from "../plugins/computerUse/computerUsePlugin";
import { MAX_JSON_REQUEST_BODY_SIZE, type ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { ToolActionAuthority } from "@octant/contracts";
import { ChildComputerOwners, childComputerTools } from "../agentRun/agentRunChildAskTools";
import type { AgentRunChildToolHost } from "../agentRun/agentRunChildTools";
import { deriveToolHostId } from "../browser/browserAuthorityResolver";
import type { ThreadSecretService } from "../threadSecrets/threadSecretService";
import type { AgentRunsWiring } from "./agentRuns";
import type { UsageWiring } from "./usage";
import type { FoundationsWiring } from "./foundations";
import { resolveWebAssetsPath } from "../webAssetsPath";

/**
 * This host's desktop tag: a random id minted once and kept beside the
 * journal. A data-directory path can repeat on two machines that share one
 * provider account, so the tag is never derived from it.
 */
function readOrMintDesktopHostTag(directory: string): DesktopHostTag {
  const path = join(directory, "host-tag");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // Minted whole beside the tag and linked into place, which refuses to
  // replace an existing tag. Creating the tag file directly could leave it
  // empty after a crash, and an unreadable tag stops every later start.
  const minted = join(directory, `host-tag.${randomUUID()}.tmp`);
  writeFileSync(minted, randomUUID(), { flag: "wx", mode: 0o600 });
  try {
    linkSync(minted, path);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  } finally {
    rmSync(minted, { force: true });
  }
  return decodeDesktopHostTag(readFileSync(path, "utf8").trim());
}

/** How often lease clocks and failed releases are checked between journal commits. */
const DESKTOP_LEASE_SWEEP_INTERVAL_MS = 30_000;

export type ComputerUseDependencies = Pick<ServerStart, "options" | "persistence"> &
  Pick<
    AuthorityWiring,
    | "isPairedDeviceScope"
    | "isRestrictedDeviceScope"
    | "machineChangeFeed"
    | "onWindowRevoked"
    | "processAuthorityNow"
    | "processAuthorityTime"
    | "windowAuthorityStore"
  > &
  Pick<
    AgentRunsWiring,
    | "childResources"
    | "childToolHost"
    | "contributeChildTools"
    | "externalContentIngestionStore"
    | "managedWorktreeReceipts"
    | "managedWorktreeSetReceipts"
    | "threadStandingAnswers"
  > &
  Pick<UsageWiring, "validationEventStore"> &
  Pick<
    FoundationsWiring,
    | "browserAuthority"
    | "codeRepository"
    | "externalLinkedWorktrees"
    | "providerRuntimeRegistry"
    | "folderThreadProjection"
    | "resolveThreadStrict"
  > & {
    /** The level a folder thread's running turn holds; wired later, read per call. */
    readonly runningFolderTurnAccess: (threadId: string) => FolderThreadAccess | undefined;
    /** Marks a thread's running turn as answered from outside a local window; wired later. */
    readonly answeredElsewhere: MarkAnsweredElsewhere;
  };

export function wireComputerUse(deps: ComputerUseDependencies) {
  const {
    answeredElsewhere,
    browserAuthority,
    childResources,
    childToolHost,
    codeRepository,
    contributeChildTools,
    externalContentIngestionStore,
    externalLinkedWorktrees,
    machineChangeFeed,
    managedWorktreeReceipts,
    managedWorktreeSetReceipts,
    onWindowRevoked,
    options,
    persistence,
    processAuthorityNow,
    processAuthorityTime,
    providerRuntimeRegistry,
    threadStandingAnswers,
    validationEventStore,
    windowAuthorityStore,
    folderThreadProjection,
  } = deps;

  const computerUseProcess = createNodeComputerUseProcessPort({
    receiptDirectory: join(persistence.dataDirectory, "computer-use", "runtime-receipts"),
  });
  const computerUseDesktop =
    options.computerUseDesktop ?? createDesktopComputerUsePort(process.env);
  // A checkout thread leases from the recipe its Project stores; with none, every
  // lease command refuses as a value. The service reconciles and sweeps so a
  // lease journaled before a restart is torn down on start. An agent's turn bound to one of its
  // thread's leases operates it as that thread's agent and asks in its thread
  // through the Computer tool. A person reaches a checkout thread's leases from
  // its Desktop tab, as the window or paired device that may open the thread.
  // A person acquiring a host-local desktop has already decided; a person's
  // billed lease starts only with the confirmation their own tab sends.
  //
  // On Linux the bundled host-local driver is always loaded, so teardown and
  // restart reconciliation can reap its desktops even after the programs it
  // needs were removed; it is offered for leasing only when its readiness
  // reported ready as the host started.
  const desktopLeaseDirectory = join(persistence.dataDirectory, "desktop-leases");
  const desktopHostTag = readOrMintDesktopHostTag(desktopLeaseDirectory);
  const hostLocalDesktopLaunch =
    process.platform === "linux"
      ? createHostLocalDesktopLaunch({
          directory: desktopLeaseDirectory,
          hostTag: desktopHostTag,
          platform: process.platform,
          provisioning: (leaseId) =>
            persistence.desktopLeaseProjection.get(leaseId)?.lease.state === "provisioning",
        })
      : undefined;
  const hostLocalDesktop =
    hostLocalDesktopLaunch === undefined
      ? undefined
      : {
          provider: createHostLocalDesktopProvider(hostLocalDesktopLaunch),
          ready: hostLocalDesktopLaunch.readiness(HOST_LOCAL_DESKTOP_PROGRAMS).status === "ready",
        };
  // A cloud driver reaches its provider only through this port: its own
  // declared hosts, and the person's key from the desktop-provider namespace
  // of the credential broker, attached only for a credential reference one of
  // that provider's leases recorded. A host with no broker attaches no key.
  const desktopProviderCredentials =
    options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
      ? undefined
      : makeDesktopProviderCredentialBrokerClient({
          url: options.credentialBrokerUrl,
          token: options.credentialBrokerToken,
        });
  const cloudDesktopPort = (providerId: DesktopProviderId, hosts: ReadonlyArray<string>) =>
    createDesktopHttpsPort({
      hosts: () => hosts,
      credentialPermitted: (ref) =>
        persistence.desktopLeaseProjection
          .list()
          .some(
            (record) =>
              String(record.lease.providerId) === String(providerId) &&
              String(record.lease.credentialRef ?? "") === String(ref),
          ),
      credential: async (ref) => desktopProviderCredentials?.resolve(String(ref)),
    });
  // Bundled cloud desktop drivers (E2B and Boat.dev) are loaded and offered on
  // every host. Offering is not enabling: a person opts in by saving a recipe
  // that names one with their own key, and a host with no credential store
  // lists them as needing setup. Every billed start still asks the person first.
  const e2bDesktop = createE2bDesktopProvider(
    cloudDesktopPort(E2B_DESKTOP_PROVIDER_ID, E2B_DESKTOP_HOSTS),
  );
  const boatDesktop = createBoatDesktopProvider(
    cloudDesktopPort(BOAT_DESKTOP_PROVIDER_ID, BOAT_DESKTOP_HOSTS),
  );
  // The bundled Cua Spaces driver reaches the person's own `cua daemon` only
  // through the host's daemon port, on the socket and methods it declares.
  // It is listed from the first start, so a recipe can name it before any
  // lease exists. The lease service asks the daemon nothing, not even a
  // restart listing, until this host has journaled a Cua lease, and whether
  // the daemon is there is read from its socket without connecting.
  const cuaDesktop = cuaDesktopSupportedOnPlatform(process.platform)
    ? createCuaDesktopProvider(createDesktopDaemonPort({ daemon: () => CUA_DESKTOP_DAEMON }))
    : undefined;
  let cuaDaemonReady = false;
  const refreshCuaDaemonReady = () => {
    if (cuaDesktop === undefined) return;
    void desktopDaemonSocketReady({ daemon: () => CUA_DESKTOP_DAEMON })
      .catch(() => false)
      .then((ready) => {
        cuaDaemonReady = ready;
      });
  };
  refreshCuaDaemonReady();
  const desktopProviders = bundledDesktopProviders({
    ...(hostLocalDesktop === undefined ? {} : { hostLocal: hostLocalDesktop }),
    cloud: [e2bDesktop, boatDesktop],
    ...(cuaDesktop === undefined ? {} : { daemon: cuaDesktop }),
    credentialStore: () => desktopProviderCredentials !== undefined,
    daemonReady: () => cuaDaemonReady,
  });
  const desktopLeases = createDesktopLeaseService({
    transferAnswers: {
      covers: (owner, markedNow) =>
        threadStandingAnswers.covers(String(owner.threadId), "desktop-file-transfer", markedNow),
      record: (owner, threadMarked) =>
        threadStandingAnswers.record(String(owner.threadId), "desktop-file-transfer", threadMarked),
    },
    journal: persistence.journal,
    projection: persistence.desktopLeaseProjection,
    hostTag: desktopHostTag,
    platform: process.platform,
    hasScreen: computerUseDesktop !== undefined || options.computerUseAdapter !== undefined,
    providers: desktopProviders,
    recipe: (owner) =>
      readProjectDesktopRecipe({
        owner,
        checkoutThreadProject: (threadId) =>
          persistence.readThreadWithCheckout(decodeThreadId(threadId))?.projectId,
        folderThreadProject: (threadId) =>
          folderThreadProjection.read(decodeThreadId(threadId))?.projectId,
        readProject: (projectId) => persistence.readProject(projectId),
      }),
    thread: (owner) => {
      const current =
        owner.mode === THREAD_ROUTE.checkout
          ? persistence.readThreadWithCheckout(decodeThreadId(owner.threadId))
          : folderThreadProjection.read(decodeThreadId(owner.threadId));
      if (current === undefined) return undefined;
      return {
        active:
          current.lifecycle !== "archived" &&
          current.lifecycle !== "deleting" &&
          current.lifecycle !== "deleted" &&
          current.completedAt === undefined,
        executionPolicy:
          "executionPolicy" in current
            ? current.executionPolicy
            : folderAccessOf(current.access).executionPolicy,
      };
    },
    // The lease service already refuses an agent naming another thread. The
    // agent must also be the thread's current provider: one the thread has
    // since switched away from no longer speaks for it. A person is the
    // window or paired device the request came from: a local window must be
    // live and hold the thread's Project, and a paired device reaches any
    // active checkout or folder Project's thread, as it does for other mode reads.
    callerMayOpen: (actor, owner, scopeId) => {
      if (actor.kind === "local-user" || actor.kind === "remote-device") {
        if (
          scopeId === undefined ||
          (owner.mode !== THREAD_ROUTE.checkout && owner.mode !== THREAD_ROUTE.folder)
        ) {
          return false;
        }
        const thread = decodeBrowserThreadId(owner.threadId);
        if (actor.kind === "remote-device") {
          return (
            String(actor.deviceId) === scopeId &&
            browserAuthority.resolve(thread, owner.mode) !== undefined
          );
        }
        return (
          windowAuthorityStore.listWindowIds().some((id) => String(id) === scopeId) &&
          browserAuthority.canAccessWindow(decodeWindowId(scopeId), thread, owner.mode)
        );
      }
      if (actor.kind !== "agent") return false;
      const current =
        owner.mode === THREAD_ROUTE.checkout
          ? persistence.readThreadWithCheckout(decodeThreadId(owner.threadId))
          : folderThreadProjection.read(decodeThreadId(owner.threadId));
      return (
        current !== undefined &&
        String(current.providerInstanceId) === String(actor.providerInstanceId)
      );
    },
    computerUseEnabled: () =>
      (persistence.readShellSettings()?.settings ?? defaultShellSettings()).computerUse.enabled,
    confirm: async () => "declined",
    // A thread bound to an older revision of its Project has no root, so a
    // transfer never reads from a folder the Project has since left. Work
    // threads also honor their own approved working folder and working directory.
    threadRoot: async (owner) => {
      if (owner.mode === THREAD_ROUTE.folder) {
        const thread = folderThreadProjection.read(decodeThreadId(owner.threadId));
        const project =
          thread === undefined ? undefined : persistence.readProject(thread.projectId);
        if (
          thread === undefined ||
          project?.type !== THREAD_ROUTE.folder ||
          project.lifecycle !== "active"
        ) {
          return undefined;
        }
        const revision = project.bindingHistory.at(-1)?.revisionId;
        if (
          thread.bindingRevisionId === undefined ||
          String(thread.bindingRevisionId) !== String(revision)
        ) {
          return undefined;
        }
        const approvedRoot = approvedWorkingFolderRoot(project, thread.workingFolderId);
        if (approvedRoot === undefined) return undefined;
        return resolveBoundThreadWorkingDirectory(
          approvedRoot,
          thread.workingDirectory ?? decodeThreadWorkingDirectory("."),
        ).catch(() => undefined);
      }
      const thread = persistence.readThreadWithCheckout(decodeThreadId(owner.threadId));
      const project = thread === undefined ? undefined : persistence.readProject(thread.projectId);
      if (thread === undefined) return undefined;
      const checkout = persistence.readCodeCheckout(thread.checkoutId);
      if (checkout === undefined || checkout.availability !== "available") return undefined;
      const resolved = await resolveCodeCheckoutRoot({
        thread,
        checkout,
        project,
        loadManagedReceipt: (id) => managedWorktreeReceipts.load(id),
        loadManagedSetForThread: (id) => managedWorktreeSetReceipts.loadSetForThread(id),
        loadExternalLinkedWorktree: (id) => externalLinkedWorktrees.load(id),
        observeRepository: (root, signal) => codeRepository.observe(root, signal),
      });
      return resolved?.rootPath;
    },
    confirmTransfer: async () => "declined",
    systemActor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
    now: () => Date.now(),
    uuid: randomUUID,
    ...(process.getuid === undefined ? {} : { daemonUserId: process.getuid() }),
  });
  // A cloud recipe's key, entered from a local window, lives only in the
  // broker's desktop-provider namespace. A key a recipe stops naming is
  // deleted once no desktop made with it may still need it for teardown.
  const desktopRecipeKeys = createDesktopRecipeKeys({
    store: desktopProviderCredentials,
    leases: () => persistence.desktopLeaseProjection.list().map((record) => record.lease),
    holdsCredential: (credentialRef) => desktopLeases.holdsCredential(credentialRef),
    namedByRecipes: () => [
      ...persistence
        .readProjects({ type: THREAD_ROUTE.checkout })
        .flatMap((project) =>
          project.type === THREAD_ROUTE.checkout &&
          project.desktopRecipe?.credentialRef !== undefined
            ? [project.desktopRecipe.credentialRef]
            : [],
        ),
      ...persistence
        .readProjects({ type: THREAD_ROUTE.folder })
        .flatMap((project) =>
          project.type === THREAD_ROUTE.folder && project.desktopRecipe?.credentialRef !== undefined
            ? [project.desktopRecipe.credentialRef]
            : [],
        ),
    ],
    namedEver: () => credentialRefsRecipesNamed(persistence.journal),
  });
  void desktopLeases.start().catch(() => undefined);
  const sweepDesktopLeases = () =>
    void desktopLeases
      .sweep()
      .then(() => desktopRecipeKeys.settle())
      .catch(() => undefined);
  const stopDesktopLeaseCommits = persistence.journal.subscribeCommitted(() =>
    queueMicrotask(sweepDesktopLeases),
  );
  const desktopLeaseTimer = setInterval(() => {
    refreshCuaDaemonReady();
    sweepDesktopLeases();
  }, DESKTOP_LEASE_SWEEP_INTERVAL_MS);
  desktopLeaseTimer.unref();
  const stopDesktopLeases = () => {
    stopDesktopLeaseCommits();
    clearInterval(desktopLeaseTimer);
  };
  // The tool service exists wherever a send can bind a destination: this
  // Mac's screen, or a desktop this host can lease.
  const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
  let shellServiceRef:
    | Pick<ShellService, "rememberComputerUseApp" | "rememberDesktopFileTransfer">
    | undefined;
  let threadSecretsRef:
    | Pick<ThreadSecretService, "inspectHandle" | "redeem" | "registerConsumer">
    | undefined;
  /**
   * Journals one "Remember for this Project" answer with whoever gave it,
   * unless `remembered` says it already stands, retrying once if another
   * settings write landed first.
   */
  const rememberForProject = (
    approver: ComputerUseApprovalApprover,
    remembered: (settings: ShellSettings) => boolean,
    remember: (
      service: NonNullable<typeof shellServiceRef>,
      input: {
        readonly approver: Parameters<ShellService["rememberComputerUseApp"]>[0]["approver"];
        readonly expectedVersion: AggregateVersion;
      },
    ) => void,
  ) => {
    if (shellServiceRef === undefined) {
      throw new Error("Shell service is not ready to persist Computer use approvals.");
    }
    const resolvedApprover =
      approver.kind === "window"
        ? approver
        : {
            kind: "paired-device" as const,
            actor: decodeEventActor({
              kind: "remote-device",
              actorId: approver.deviceId,
              deviceId: approver.deviceId,
            }),
          };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const stored = persistence.readShellSettings();
      if (remembered(stored?.settings ?? defaultShellSettings())) return;
      try {
        remember(shellServiceRef, {
          approver: resolvedApprover,
          expectedVersion: stored?.aggregateVersion ?? decodeAggregateVersion(0),
        });
        machineChangeFeed.publish(["computer-use"]);
        return;
      } catch (error) {
        if (
          !(error instanceof ShellServiceError && error.failure.category === "conflict") ||
          attempt === 1
        ) {
          throw error;
        }
      }
    }
  };
  const leasingOffered = desktopProviders().some((entry) => entry.effective);
  // A child run operates this Mac as its own owner, under its run id: it holds
  // none of its parent's grants, and its parent holds none of its own.
  const childOwners = new ChildComputerOwners();
  const childOwner = (owner: ComputerUseOwner) => childOwners.get(owner.threadId);
  const threadOf = (owner: ComputerUseOwner) => childOwner(owner)?.parentThreadId ?? owner.threadId;
  const childComputerAuthority = (child: AgentRunChildToolHost): ToolActionAuthority | undefined =>
    child.projectId === undefined || !child.current()
      ? undefined
      : {
          hostId: deriveToolHostId(persistence.dataDirectory),
          mode: child.mode,
          projectId: child.projectId,
          providerInstanceId: child.target.providerInstanceId,
          extension: { kind: "core" },
        };
  const computerUseTools =
    computerUseDesktop === undefined && !leasingOffered
      ? undefined
      : createComputerUseToolService({
          asksFromPairedWindow: (owner) =>
            childOwner(owner) !== undefined ||
            ((owner.mode === THREAD_ROUTE.checkout || owner.mode === THREAD_ROUTE.folder) &&
              deps.isPairedDeviceScope(owner.windowId) &&
              !deps.isRestrictedDeviceScope(owner.windowId)),
          asksPerAction: (owner) => childOwner(owner) !== undefined,
          ...(computerUseDesktop === undefined ? {} : { desktop: computerUseDesktop }),
          ...(!leasingOffered
            ? {}
            : {
                leases: createLeasedComputerUsePort(
                  desktopLeases,
                  persistence.desktopLeaseProjection,
                ),
              }),
          destination: () => desktopLeases.destination(),
          threadSecrets: () => threadSecretsRef,
          now: processAuthorityTime,
          settings: () =>
            (persistence.readShellSettings()?.settings ?? defaultShellSettings()).computerUse,
          authority: (owner) => {
            const child = childOwner(owner);
            return child === undefined
              ? browserAuthority.resolve(decodeBrowserThreadId(owner.threadId), owner.mode)
              : childComputerAuthority(child);
          },
          ownerIsCurrent: (owner) => {
            const child = childOwner(owner);
            if (child !== undefined)
              return (
                child.current() &&
                child.attended() &&
                String(child.window() ?? "") === String(owner.windowId) &&
                String(child.target.providerInstanceId) === String(owner.providerInstanceId) &&
                String(child.target.modelId) === String(owner.modelId) &&
                child.executionPolicy === owner.executionPolicy
              );
            const current =
              owner.mode === THREAD_ROUTE.text
                ? readToolEnabledThreadWithoutFolder(persistence, decodeThreadId(owner.threadId))
                : owner.mode === THREAD_ROUTE.checkout
                  ? persistence.readThreadWithCheckout(decodeThreadId(owner.threadId))
                  : folderThreadProjection.read(decodeThreadId(owner.threadId));
            return (
              current?.lifecycle === "active" &&
              String(current.providerInstanceId) === String(owner.providerInstanceId) &&
              String(current.modelId) === String(owner.modelId) &&
              // A thread moved to Plan stops an owner composed outside it.
              !(
                ("executionPolicy" in current
                  ? current.executionPolicy === "plan"
                  : "access" in current && current.access === "plan") &&
                owner.executionPolicy !== "plan"
              ) &&
              browserAuthority.canAccessWindow(
                owner.windowId,
                decodeBrowserThreadId(owner.threadId),
                owner.mode,
              )
            );
          },
          // A child's host has already applied its parent's profile.
          toolConstraints: (owner) =>
            owner.mode === THREAD_ROUTE.checkout && childOwner(owner) === undefined
              ? (persistence.readThreadWithCheckout(decodeThreadId(owner.threadId))
                  ?.toolConstraints ?? [])
              : [],
          // Read from the thread as it stands now, so lowering a thread from
          // Full access brings back the ask on its next action. A Code
          // owner also carries its turn's posture, and a folder thread's
          // running turn its own level, either of which may sit below the
          // thread's (a routine under a lower ceiling); Chat has no Full access.
          fullAccess: (owner) =>
            childOwner(owner) !== undefined
              ? owner.executionPolicy === "full-access"
              : owner.mode === THREAD_ROUTE.checkout
                ? owner.executionPolicy === "full-access" &&
                  persistence.readThreadWithCheckout(decodeThreadId(owner.threadId))
                    ?.executionPolicy === "full-access"
                : owner.mode === THREAD_ROUTE.folder &&
                  folderThreadProjection.read(decodeThreadId(owner.threadId))?.access ===
                    "full-access" &&
                  (deps.runningFolderTurnAccess(owner.threadId) ?? "full-access") === "full-access",
          externalContentIngested: (owner) =>
            readThreadExternalContentTaint(persistence.connection, owner.threadId)
              .externalContentIngested ||
            // A child's own marks count beside its parent's.
            readThreadExternalContentTaint(persistence.connection, threadOf(owner))
              .externalContentIngested,
          strict: (owner) => deps.resolveThreadStrict(threadOf(owner)),
          outsideContent: (owner) =>
            readApprovalOutsideContent(persistence.connection, owner.threadId) ??
            readApprovalOutsideContent(persistence.connection, threadOf(owner)),
          projectAppRemembered: (projectId, appId) =>
            computerUseAppRemembered(
              (persistence.readShellSettings()?.settings ?? defaultShellSettings())
                .rememberedComputerUseApps,
              projectId,
              appId,
            ),
          rememberProjectApp: ({ projectId, appId, approver }) =>
            rememberForProject(
              approver,
              (settings) =>
                computerUseAppRemembered(settings.rememberedComputerUseApps, projectId, appId),
              (service, input) => service.rememberComputerUseApp({ ...input, projectId, appId }),
            ),
          projectFileTransferRemembered: (projectId) =>
            desktopFileTransferRemembered(
              (persistence.readShellSettings()?.settings ?? defaultShellSettings())
                .rememberedDesktopFileTransfers,
              projectId,
            ),
          rememberProjectFileTransfer: ({ projectId, approver }) =>
            rememberForProject(
              approver,
              (settings) =>
                desktopFileTransferRemembered(settings.rememberedDesktopFileTransfers, projectId),
              (service, input) => service.rememberDesktopFileTransfer({ ...input, projectId }),
            ),
          threadTitle: (owner) => {
            const threadId = threadOf(owner);
            const title =
              owner.mode === THREAD_ROUTE.text
                ? readToolEnabledThreadWithoutFolder(persistence, decodeThreadId(threadId))?.title
                : owner.mode === THREAD_ROUTE.checkout
                  ? persistence.readThreadWithCheckout(decodeThreadId(threadId))?.title
                  : folderThreadProjection.read(decodeThreadId(threadId))?.title;
            return childOwner(owner) === undefined
              ? (title ?? "this task")
              : `an agent of ${title ?? "this task"}`;
          },
          record: (() => {
            const recorder = createComputerUseValidationEvidenceRecorder({
              eventStore: validationEventStore,
              uuid: randomUUID,
              clock: () => new Date().toISOString(),
            });
            return async (event) => {
              await recorder.record(event);
              machineChangeFeed.publish(["computer-use"]);
            };
          })(),
        });
  onWindowRevoked((windowId) => {
    void computerUseTools?.revokeWindow(windowId);
  });
  /**
   * The turn's Computer tool, offered on every turn whose provider carries
   * Octant's app tools; undefined when the runtime cannot carry it, so the
   * agent is never told about a tool it could not call.
   */
  const computerToolsFor = (
    owner: ComputerUseOwner,
    ask?: ComputerUseThreadAsk,
    level?: AppToolThreadLevel,
    turnId?: string,
  ) => {
    const observed = providerRuntimeRegistry.observedState(owner.providerInstanceId);
    if (browserToolTransport(observed, String(owner.modelId), level) !== true) return undefined;
    const model = observed?.models.find(
      (candidate) => String(candidate.id) === String(owner.modelId),
    );
    const tools = computerUseTools?.toolSet(
      owner,
      model?.inputModalities.includes("image") === true,
      ask,
      turnId,
    );
    const advertisesTypeSecret =
      tools !== undefined &&
      tools.definitions.some(
        (tool) =>
          typeof tool.inputSchema === "object" &&
          tool.inputSchema !== null &&
          "properties" in tool.inputSchema &&
          typeof tool.inputSchema.properties === "object" &&
          tool.inputSchema.properties !== null &&
          "handle" in tool.inputSchema.properties,
      );
    // Help is the plugin's own static guidance, not application content, so
    // it is answered outside the taint wrapper and never marks the thread.
    return tools === undefined
      ? undefined
      : withToolFamilyHelp(
          taintAppManagedToolResults({
            tools,
            threadId: owner.threadId,
            recordExternalContentIngestion: (input) => externalContentIngestionStore.record(input),
            uuid: randomUUID,
          }),
          owner.leaseId !== undefined
            ? DISPOSABLE_DESKTOP_TOOL_HELP
            : advertisesTypeSecret
              ? COMPUTER_USE_TOOL_HELP
              : COMPUTER_USE_TOOL_HELP_NO_SECRET,
        );
  };
  contributeChildTools((input) => {
    const host = childToolHost(input, "octant_computer");
    const windowId = host?.window();
    if (host === undefined || windowId === undefined || !host.attended()) return undefined;
    childOwners.hold(host);
    return childComputerTools({
      host,
      resources: childResources,
      tools: computerToolsFor(
        {
          windowId,
          threadId: host.runId,
          mode: host.mode,
          ...host.target,
          executionPolicy: host.executionPolicy,
        },
        (summary, signal) => host.ask({ summary, approvalClass: "child-computer", signal }),
        { executionPolicy: host.executionPolicy },
        host.mode === THREAD_ROUTE.text ? undefined : host.runId,
      ),
    });
  });
  let lastComputerSettings = "";
  let computerSettingsTail = Promise.resolve();
  const syncComputerUseSettings = () => {
    const settings = (persistence.readShellSettings()?.settings ?? defaultShellSettings())
      .computerUse;
    const encoded = JSON.stringify(settings);
    if (encoded !== lastComputerSettings) {
      lastComputerSettings = encoded;
      computerSettingsTail = computerSettingsTail
        .then(async () => {
          await computerUseDesktop?.configure(settings);
        })
        .catch(() => undefined);
    }
    computerUseTools?.syncSecretConsumer();
    void computerUseTools?.sweep().catch(() => undefined);
  };
  const stopComputerSettingsWatch = persistence.journal.subscribeCommitted(() =>
    queueMicrotask(syncComputerUseSettings),
  );
  syncComputerUseSettings();
  const computerUseRuntime =
    options.computerUseRuntime ??
    computerUseTools?.runtime ??
    createComputerUseRuntime({
      ...(options.computerUseAdapter === undefined ? {} : { adapter: options.computerUseAdapter }),
      destination:
        options.computerUseAdapter === undefined
          ? desktopLeases.destination()
          : { status: "available", kind: "macos-host" },
      evidence: createComputerUseValidationEvidenceRecorder({
        eventStore: validationEventStore,
        uuid: randomUUID,
        clock: () => new Date().toISOString(),
      }),
      uuid: randomUUID,
      clock: () => new Date().toISOString(),
    });
  onWindowRevoked((windowId) => {
    void computerUseRuntime.revokeWindow(windowId);
  });
  const computerUseRoutes = createComputerUseRouteHandler({
    answeredElsewhere,
    runtime: computerUseRuntime,
    windowAuthorityStore,
    maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
  });
  const launchSessionStore = new LaunchSessionStore({
    clampNow: processAuthorityNow,
  });
  const launchSessionRoutes = createLaunchSessionRouteHandler({
    desktopBridgeSecret: options.desktopBridgeSecret,
    ...(options.allowedRendererHttpOrigin === undefined
      ? {}
      : { allowedRendererHttpOrigin: options.allowedRendererHttpOrigin }),
    launchSessionStore,
    windowAuthorityStore,
  });
  let previewRequest:
    | ((
        caller: DesktopLeaseCaller & {
          readonly leaseId: import("@octant/contracts").DesktopLeaseId;
        },
        request: DesktopPreviewRequest,
      ) => Promise<DesktopPreviewAnswer>)
    | undefined;
  const desktopPaneRoutes = createDesktopPaneRouteHandler({
    ...(process.platform === "darwin" && computerUseDesktop?.hostDisplay !== undefined
      ? {
          hostDisplay: computerUseDesktop.hostDisplay,
          mayUseHostDisplay: (threadId: string, mode: DesktopLeaseMode = THREAD_ROUTE.checkout) => {
            const enabled = (persistence.readShellSettings()?.settings ?? defaultShellSettings())
              .computerUse.enabled;
            if (!enabled) return false;
            if (mode === THREAD_ROUTE.folder) {
              const current = folderThreadProjection.read(decodeThreadId(threadId));
              return (
                current?.lifecycle === "active" &&
                current.completedAt === undefined &&
                current.access !== "plan"
              );
            }
            const current = persistence.readThreadWithCheckout(decodeThreadId(threadId));
            return (
              current?.lifecycle === "active" &&
              current.completedAt === undefined &&
              current.executionPolicy !== "plan"
            );
          },
        }
      : {}),
    previews: (caller, request) =>
      previewRequest?.(caller, request) ??
      Promise.resolve({ status: "preview-refused", reason: "unavailable" }),
    windowAuthorityStore,
    service: desktopLeases,
    recipeKey: (projectId) => {
      const project = persistence.readProject(projectId);
      return desktopRecipeKeys.view(
        projectId,
        project?.type === THREAD_ROUTE.checkout || project?.type === THREAD_ROUTE.folder
          ? project.desktopRecipe
          : undefined,
      );
    },
    localActorId: String(OCTANT_LOCAL_ACTOR_ID),
  });
  const machineChangeRoutes = createMachineChangeRouteHandler({
    feed: machineChangeFeed,
    windowAuthorityStore,
  });
  const webAssetsPath = options.webAssetsPath ?? resolveWebAssetsPath();
  const webAssets = createWebAssetsHandler({
    distPath: webAssetsPath,
    readFile: async (path) => readFileFromDisk(path),
    stat: async (path) => statFromDisk(path),
  });
  return {
    computerToolsFor,
    computerUseProcess,
    computerUseRoutes,
    computerUseRuntime,
    computerUseTools,
    desktopPaneRoutes,
    desktopLeases,
    installDesktopPreviewRequest: (request: NonNullable<typeof previewRequest>) => {
      previewRequest = request;
    },
    installRememberComputerUseApp: (
      shellService: Pick<ShellService, "rememberComputerUseApp" | "rememberDesktopFileTransfer">,
    ) => {
      shellServiceRef = shellService;
    },
    installThreadSecrets: (
      service: Pick<ThreadSecretService, "inspectHandle" | "redeem" | "registerConsumer">,
    ) => {
      threadSecretsRef = service;
      computerUseTools?.syncSecretConsumer();
    },
    /** Where a Project's desktop recipe keeps the key a cloud provider reads. */
    desktopRecipeKeys,
    launchSessionRoutes,
    machineChangeRoutes,
    /** The providers a Project's desktop recipe may name on this host now. */
    offeredDesktopProviders: () => leasableProvidersOf(desktopLeases.destination()),
    stopComputerSettingsWatch,
    stopDesktopLeases,
    /**
     * Where a send that names no destination acts on a host with no screen of
     * its own: the thread's one running desktop, if it has exactly one.
     */
    threadDesktopDestination: (
      thread: { readonly id: unknown },
      mode: DesktopLeaseMode = THREAD_ROUTE.checkout,
    ) => {
      if (desktopLeases.destination().status !== "leasable") return undefined;
      const running = persistence.desktopLeaseProjection
        .list()
        .filter(
          ({ lease }) =>
            lease.state === "ready" &&
            lease.owner.mode === mode &&
            String(lease.owner.threadId) === String(thread.id),
        );
      const [only] = running;
      return running.length === 1 && only !== undefined
        ? ({ kind: "desktop-lease", leaseId: only.lease.leaseId } as const)
        : undefined;
    },
    webAssets,
  };
}

export type ComputerUseWiring = ReturnType<typeof wireComputerUse>;
