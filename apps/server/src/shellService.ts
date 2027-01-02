import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  ActorId,
  type ThreadWithCheckout,
  type ConnectThreadSettingsPart,
  type ThreadRoute,
  AggregateVersion,
  CorrelationId,
  type AppReleaseRing,
  type ThreadWithFolderGrant,
  type ThreadId,
  decodeThreadId,
  EventId,
  LOCAL_HOST_ID,
  type MovedThreadReference,
  UtcTimestamp,
  decodeShellCommand,
  isOpenInApplicationOrder,
  type ProjectId,
  type RememberedBrowserProfileSite,
  type RememberedBrowserTransfer,
  type ShellBootstrap,
  type ShellCommandResult,
  type ShellFailure,
  type EventActor,
  type ShellSettings,
  type UserProfile,
  type WindowWorkspace,
  type WorkspaceContextKey,
  type WorkspaceLayoutNode,
  type WorkspacePane,
  type WindowId,
} from "@octant/contracts";
import {
  ShellPolicyRejected,
  WorkspaceContextRejected,
  buildSurfaceCatalog,
  classifyPreviewTabAuthority,
  classifyCanvasTabRestore,
  classifyThreadOwnedCanvasTab,
  defaultOctantHarnessSettings,
  defaultShellSettings,
  connectThreadSettingsPatch,
  sameConnectThreadSettings,
  defaultWindowWorkspace,
  enabledModes,
  browserProfileSiteListed,
  browserTransferRemembered,
  computerUseAppRemembered,
  desktopFileTransferRemembered,
  normalizeEnvironmentPresentationState,
  reconcileWorkspaceWithSettings,
  replaceShellSettings,
  applyResolvedWorkspaceOperation,
  resolveWorkspaceContext,
  workspaceWelcomeSurface,
  type WorkspaceContextResolves,
} from "@octant/domain";
import { withoutThreadReplyDetails } from "@octant/domain/reply-detail-policy";
import { Schema } from "effect";
import {
  ConcurrencyConflict,
  JournalWriteFailed,
  persistenceFailureMessage,
} from "./persistence/journalErrors";
import type { PersistenceService } from "./persistence/persistenceService";
import { ProjectionApplicationFailed } from "./persistence/projection";
import { SHELL_SETTINGS_AGGREGATE_ID } from "./persistence/shellProjection";
import { hostDefaultFolder, judgeDefaultFolder } from "./defaultFolder";

const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

export const OCTANT_LOCAL_ACTOR_ID = decodeActorId("00000000-0000-4000-8000-000000000002");

export interface ShellServiceApi {
  readonly bootstrap: (windowId: WindowId) => ShellBootstrap;
  readonly readBootstrap: (windowId: WindowId) => ShellBootstrap | undefined;
  /**
   * Whether this window POSTed bootstrap in the current server session.
   * A window capability can still authenticate after the host has stopped
   * tracking the workspace; host-owned surfaces must not treat a durable
   * layout row as that live proof.
   */
  readonly hasLiveWindow: (windowId: WindowId) => boolean;
  readonly revokeWindow: (windowId: WindowId) => void;
  readonly execute: (command: unknown) => ShellCommandResult;
  /**
   * Host-owned growth of the remembered Browser grants. `replace-settings`
   * deliberately cannot add origins — a window capability would let a client
   * grant itself origins the approval prompt never showed — so the approval
   * decision path journals the merge through here instead.
   */
  readonly rememberBrowserOrigins: (input: {
    readonly windowId: WindowId;
    readonly expectedVersion: AggregateVersion;
    readonly origins: ReadonlyArray<string>;
  }) => ShellCommandResult;
}

/**
 * The checkout Projects bound to a folder on a registered server. They are a
 * catalog of their own, so `readProject` never names one. A window binds to
 * one with no folder of this host (`boundRoot: null`), so no Files, Browser,
 * or other root-backed surface resolves for it, and only a server thread's
 * own view opens: its terminal, Git, tests, and files would act here.
 */
export interface ServerCodeProjectBindings {
  readonly has: (projectId: ProjectId) => boolean;
  /** Whether the thread runs in a server Project, on the checkout that Project derives. */
  readonly holdsThread: (thread: ThreadWithCheckout) => boolean;
  /** Whether a server Project holds folder threads; a window binds one as it binds a Code one. */
  readonly hasWork?: (projectId: ProjectId) => boolean;
  /** Whether the folder thread runs in a server folder Project, on the binding that Project derives. */
  readonly holdsFolderThread?: (thread: ThreadWithFolderGrant) => boolean;
}

const NO_SERVER_CODE_PROJECTS: ServerCodeProjectBindings = {
  has: () => false,
  holdsThread: () => false,
};

/** The server Project a window's mode binds with no folder of this host, if it is one. */
function isServerProjectFor(
  server: ServerCodeProjectBindings,
  mode: ThreadRoute,
  projectId: ProjectId,
): boolean {
  if (mode === THREAD_ROUTE.checkout) return server.has(projectId);
  if (mode === THREAD_ROUTE.folder) return server.hasWork?.(projectId) === true;
  return false;
}

export interface ShellServiceOptions {
  readonly persistence: PersistenceService;
  readonly serverCheckoutProjects?: ServerCodeProjectBindings;
  readonly readThreadWithFolderGrant?: (threadId: ThreadId) => ThreadWithFolderGrant | undefined;
  readonly uuid: () => string;
  readonly clock: () => string;
  /** The user's home directory; the default folder must live inside it. */
  readonly home?: string;
  /**
   * Whether a thread moved to another computer and was erased here, as this
   * host's departures record it. Its old link then opens the tombstone.
   */
  readonly departedThread?: (thread: MovedThreadReference) => boolean;
}

export interface ShellSettingsChange {
  readonly previous: ShellSettings;
  readonly settings: ShellSettings;
  /** Who replaced them: the paired device, or the host's actor for a window. */
  readonly actor: EventActor;
}

export class ShellServiceError extends Error {
  override readonly name = "ShellServiceError";

  constructor(readonly failure: ShellFailure) {
    super(failure.message);
  }
}

// New windows start on the same composer as New thread. Keep the historical
// layout default intact for replay and never reinterpret a saved workspace.
function newWindowWorkspace(windowId: WindowId): WindowWorkspace {
  return { ...defaultWindowWorkspace(windowId), activeMode: THREAD_ROUTE.checkout };
}

export class ShellService implements ShellServiceApi {
  readonly #persistence: PersistenceService;
  readonly #readThreadWithFolderGrant: ShellServiceOptions["readThreadWithFolderGrant"];
  readonly #serverCheckoutProjects: ServerCodeProjectBindings;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #home: string | undefined;
  readonly #departedThread: ShellServiceOptions["departedThread"];
  readonly #registeredWindowIds = new Set<WindowId>();
  readonly #settingsReplacedListeners: Array<
    (change: ShellSettingsChange) => (() => void) | undefined
  > = [];

  constructor(options: ShellServiceOptions) {
    this.#persistence = options.persistence;
    this.#readThreadWithFolderGrant = options.readThreadWithFolderGrant;
    this.#departedThread = options.departedThread;
    this.#serverCheckoutProjects = options.serverCheckoutProjects ?? NO_SERVER_CODE_PROJECTS;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    this.#home = options.home;
  }

  bootstrap(windowId: WindowId): ShellBootstrap {
    const bootstrap = this.#readBootstrap(windowId);
    this.#registeredWindowIds.add(windowId);
    return bootstrap;
  }

  readBootstrap(windowId: WindowId): ShellBootstrap | undefined {
    if (!this.#registeredWindowIds.has(windowId)) return undefined;
    return this.#readBootstrap(windowId);
  }

  hasLiveWindow(windowId: WindowId): boolean {
    return this.#registeredWindowIds.has(windowId);
  }

  revokeWindow(windowId: WindowId): void {
    this.#registeredWindowIds.delete(windowId);
  }

  rememberBrowserOrigins(input: {
    readonly windowId: WindowId;
    readonly expectedVersion: AggregateVersion;
    readonly origins: ReadonlyArray<string>;
    readonly deviceActor?: EventActor;
  }): ShellCommandResult {
    this.#assertReady();
    try {
      if (
        !this.#registeredWindowIds.has(input.windowId) &&
        input.deviceActor?.kind !== "remote-device"
      ) {
        throw new ShellServiceError({
          category: "invalid",
          message: "Shell command window is not registered with this server session.",
        });
      }
      const current = this.#persistence.readShellSettings()?.settings ?? defaultShellSettings();
      const merged = current.rememberedBrowserOrigins.concat(
        input.origins.filter((origin) => !current.rememberedBrowserOrigins.includes(origin)),
      );
      const settings = this.#withJudgedDefaultFolder(
        { ...current, rememberedBrowserOrigins: merged },
        current,
      );
      const committed = this.#persistence.journal.append({
        aggregate: {
          aggregateType: "shell-settings",
          aggregateId: SHELL_SETTINGS_AGGREGATE_ID,
        },
        expectedVersion: input.expectedVersion,
        events: [this.#pendingEvent("shell.settings-replaced", { settings }, input.deviceActor)],
      });
      return { kind: "settings-replaced", settings, version: committed.aggregateVersion };
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /**
   * The upload and download counterpart of {@link rememberBrowserOrigins}:
   * remembers an "Always allow" answer for one direction, site and workspace.
   */
  rememberBrowserTransfers(input: {
    readonly windowId: WindowId;
    readonly expectedVersion: AggregateVersion;
    readonly transfers: ReadonlyArray<RememberedBrowserTransfer>;
    readonly deviceActor?: EventActor;
  }): ShellCommandResult {
    this.#assertReady();
    try {
      if (
        !this.#registeredWindowIds.has(input.windowId) &&
        input.deviceActor?.kind !== "remote-device"
      ) {
        throw new ShellServiceError({
          category: "invalid",
          message: "Shell command window is not registered with this server session.",
        });
      }
      const current = this.#persistence.readShellSettings()?.settings ?? defaultShellSettings();
      const merged = current.rememberedBrowserTransfers.concat(
        input.transfers.filter(
          (transfer) => !browserTransferRemembered(current.rememberedBrowserTransfers, transfer),
        ),
      );
      const settings = this.#withJudgedDefaultFolder(
        { ...current, rememberedBrowserTransfers: merged },
        current,
      );
      const committed = this.#persistence.journal.append({
        aggregate: {
          aggregateType: "shell-settings",
          aggregateId: SHELL_SETTINGS_AGGREGATE_ID,
        },
        expectedVersion: input.expectedVersion,
        events: [this.#pendingEvent("shell.settings-replaced", { settings }, input.deviceActor)],
      });
      return { kind: "settings-replaced", settings, version: committed.aggregateVersion };
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /**
   * The signed-in counterpart of {@link rememberBrowserOrigins}: remembers a site
   * for one stored Browser profile, never for the site alone.
   */
  rememberBrowserProfileSites(input: {
    readonly windowId: WindowId;
    readonly expectedVersion: AggregateVersion;
    readonly sites: ReadonlyArray<RememberedBrowserProfileSite>;
    readonly deviceActor?: EventActor;
  }): ShellCommandResult {
    this.#assertReady();
    try {
      if (
        !this.#registeredWindowIds.has(input.windowId) &&
        input.deviceActor?.kind !== "remote-device"
      ) {
        throw new ShellServiceError({
          category: "invalid",
          message: "Shell command window is not registered with this server session.",
        });
      }
      const current = this.#persistence.readShellSettings()?.settings ?? defaultShellSettings();
      const merged = current.rememberedBrowserProfileSites.concat(
        input.sites.filter(
          (site) =>
            !browserProfileSiteListed(
              current.rememberedBrowserProfileSites,
              site.origin,
              site.profile,
            ),
        ),
      );
      const settings = this.#withJudgedDefaultFolder(
        { ...current, rememberedBrowserProfileSites: merged },
        current,
      );
      const committed = this.#persistence.journal.append({
        aggregate: {
          aggregateType: "shell-settings",
          aggregateId: SHELL_SETTINGS_AGGREGATE_ID,
        },
        expectedVersion: input.expectedVersion,
        events: [this.#pendingEvent("shell.settings-replaced", { settings }, input.deviceActor)],
      });
      return { kind: "settings-replaced", settings, version: committed.aggregateVersion };
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /**
   * The Computer use counterpart of {@link rememberBrowserOrigins}: remembers
   * a "Remember for this Project" approval for one Project and application,
   * journaled with the approving local user or person-paired device and time.
   */
  rememberComputerUseApp(input: {
    readonly approver:
      | { readonly kind: "window"; readonly windowId: WindowId }
      | { readonly kind: "paired-device"; readonly actor: EventActor };
    readonly expectedVersion: AggregateVersion;
    readonly projectId: ProjectId;
    readonly appId: string;
  }): ShellCommandResult {
    this.#assertReady();
    try {
      const actor = this.#computerUseApprover(input.approver);
      const current = this.#persistence.readShellSettings()?.settings ?? defaultShellSettings();
      const merged = computerUseAppRemembered(
        current.rememberedComputerUseApps,
        input.projectId,
        input.appId,
      )
        ? current.rememberedComputerUseApps
        : current.rememberedComputerUseApps.concat([
            {
              projectId: input.projectId,
              appId: input.appId,
              grantedBy: actor,
              grantedAt: decodeTimestamp(this.#clock()),
            },
          ]);
      const settings = this.#withJudgedDefaultFolder(
        { ...current, rememberedComputerUseApps: merged },
        current,
      );
      const committed = this.#persistence.journal.append({
        aggregate: {
          aggregateType: "shell-settings",
          aggregateId: SHELL_SETTINGS_AGGREGATE_ID,
        },
        expectedVersion: input.expectedVersion,
        events: [this.#pendingEvent("shell.settings-replaced", { settings }, actor)],
      });
      return { kind: "settings-replaced", settings, version: committed.aggregateVersion };
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /**
   * Remembers a "Remember for this Project" answer to an agent's file sent
   * into a disposable desktop on this machine, journaled with the approving
   * local user or person-paired device and time, as
   * {@link rememberComputerUseApp} does for an application.
   */
  rememberDesktopFileTransfer(input: {
    readonly approver:
      | { readonly kind: "window"; readonly windowId: WindowId }
      | { readonly kind: "paired-device"; readonly actor: EventActor };
    readonly expectedVersion: AggregateVersion;
    readonly projectId: ProjectId;
  }): ShellCommandResult {
    this.#assertReady();
    try {
      const actor = this.#computerUseApprover(input.approver);
      const current = this.#persistence.readShellSettings()?.settings ?? defaultShellSettings();
      const merged = desktopFileTransferRemembered(
        current.rememberedDesktopFileTransfers,
        input.projectId,
      )
        ? current.rememberedDesktopFileTransfers
        : current.rememberedDesktopFileTransfers.concat([
            {
              projectId: input.projectId,
              grantedBy: actor,
              grantedAt: decodeTimestamp(this.#clock()),
            },
          ]);
      const settings = this.#withJudgedDefaultFolder(
        { ...current, rememberedDesktopFileTransfers: merged },
        current,
      );
      const committed = this.#persistence.journal.append({
        aggregate: {
          aggregateType: "shell-settings",
          aggregateId: SHELL_SETTINGS_AGGREGATE_ID,
        },
        expectedVersion: input.expectedVersion,
        events: [this.#pendingEvent("shell.settings-replaced", { settings }, actor)],
      });
      return { kind: "settings-replaced", settings, version: committed.aggregateVersion };
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /** The actor a Computer use Project answer is journaled under: a registered window's local user, or the paired device. */
  #computerUseApprover(
    approver:
      | { readonly kind: "window"; readonly windowId: WindowId }
      | { readonly kind: "paired-device"; readonly actor: EventActor },
  ): EventActor {
    if (approver.kind === "window") {
      if (!this.#registeredWindowIds.has(approver.windowId)) {
        throw new ShellServiceError({
          category: "invalid",
          message: "Shell command window is not registered with this server session.",
        });
      }
      return { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID };
    }
    if (approver.actor.kind !== "remote-device") {
      throw new ShellServiceError({
        category: "invalid",
        message: "Paired-device computer-use approval requires a remote-device actor.",
      });
    }
    return approver.actor;
  }

  /**
   * The settings a window's bootstrap carries, with the version a replacement
   * must name, for a device the host's own person paired: it has no window
   * here, so nothing is registered and no workspace is read or made.
   */
  readSettings(): { readonly settings: ShellSettings; readonly version: AggregateVersion } {
    this.#assertReady();
    try {
      const projected = this.#persistence.readShellSettings();
      const stored = projected?.settings ?? defaultShellSettings();
      return {
        settings:
          stored.defaultFolder === undefined
            ? { ...stored, defaultFolder: hostDefaultFolder(this.#home) }
            : stored,
        version: projected?.aggregateVersion ?? decodeAggregateVersion(0),
      };
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /**
   * A paired device's replacement of the shell settings, under the rules a
   * window's `replace-settings` runs under, journaled with the device as its
   * actor. The device holds no workspace, so only the live windows' active
   * modes can stand in the way of disabling a mode.
   */
  replaceSettings(input: {
    readonly settings: ShellSettings;
    readonly expectedVersion: AggregateVersion;
    readonly actor: EventActor;
  }): ShellCommandResult {
    this.#assertReady();
    try {
      // Paired clients replace the whole document. Only the host can opt in
      // to Bots, and an older client must not silently switch it off.
      const settings = { ...input.settings, botsEnabled: this.#storedSettings().botsEnabled };
      return this.#replaceSettings(settings, input.expectedVersion, [], input.actor);
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /**
   * Decides once, at start-up, what the store left open, and journals it with
   * the window absent. An unsaved store records whether it is new: one that
   * already holds threads keeps today's behavior (no settle after
   * inactivity), a new store the default (a week of quiet settles a thread).
   * The new store's choice is written too: otherwise threads it makes before
   * any setting is saved would make the next start read it as an existing
   * store and turn the rule off.
   *
   * A store that has not met the Octant Harness switch records where it
   * starts: on where an endpoint is already set up, off everywhere else. It
   * is never read off the endpoints later, so one added for speech or
   * pictures does not turn the harness on. Returns whether it wrote.
   */
  settleStartChoices(store: {
    readonly holdsThreads: () => boolean;
    readonly holdsHarnessEndpoint: () => boolean;
  }): boolean {
    this.#assertReady();
    try {
      const saved = this.#persistence.readShellSettings();
      if (saved?.settings.octantHarness !== undefined) return false;
      const settings =
        saved?.settings ??
        (store.holdsThreads()
          ? { ...defaultShellSettings(), threadSettleRules: {} }
          : defaultShellSettings());
      this.#persistence.journal.append({
        aggregate: {
          aggregateType: "shell-settings",
          aggregateId: SHELL_SETTINGS_AGGREGATE_ID,
        },
        expectedVersion: saved?.aggregateVersion ?? decodeAggregateVersion(0),
        events: [
          this.#pendingEvent("shell.settings-replaced", {
            settings: {
              ...settings,
              octantHarness: defaultOctantHarnessSettings(store.holdsHarnessEndpoint()),
            },
          }),
        ],
      });
      return true;
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  #storedSettings(): ShellSettings {
    return this.#persistence.readShellSettings()?.settings ?? defaultShellSettings();
  }

  #replaceSettings(
    replacement: ShellSettings,
    expectedVersion: AggregateVersion,
    callerWorkspaces: ReadonlyArray<WindowWorkspace>,
    actor?: EventActor,
  ): ShellCommandResult {
    const current = this.#storedSettings();
    // An id this host does not know may stay only when the saved settings
    // already hold it: a later release the person ran here saved it, and a
    // window that changes another setting sends it back unchanged. Refusing it
    // would refuse every settings change after going back to this release.
    const saved = new Set(current.openInApplications);
    const added = replacement.openInApplications.filter((application) => !saved.has(application));
    if (!isOpenInApplicationOrder(added)) {
      throw new ShellServiceError({
        category: "invalid",
        message: "Open in applications name an application this host does not know.",
      });
    }
    const settings = this.#withJudgedDefaultFolder(
      replaceShellSettings(current, replacement),
      current,
    );
    const disabledActiveWorkspace = [
      ...callerWorkspaces,
      ...this.#persistence
        .readWindowWorkspaces()
        .map(({ workspace }) => reconcileWorkspaceWithSettings(workspace, current))
        .filter((workspace) => this.#registeredWindowIds.has(workspace.windowId)),
    ].find((workspace) => !enabledModes(settings).includes(workspace.activeMode));
    if (disabledActiveWorkspace !== undefined) {
      throw new ShellServiceError({
        category: "unsupported",
        message: `Switch away from the active ${disabledActiveWorkspace.activeMode} workspace before disabling it.`,
      });
    }
    const change = {
      previous: current,
      settings,
      actor: actor ?? { kind: "system" as const, actorId: OCTANT_LOCAL_ACTOR_ID },
    };
    // The settings and every event a listener journals for them are one
    // journal unit: a listener that fails, or a process that stops part way,
    // leaves neither, so no setting is in force without its consequences.
    const { committed, afterCommit } = this.#persistence.journal.transaction(() => ({
      committed: this.#persistence.journal.append({
        aggregate: { aggregateType: "shell-settings", aggregateId: SHELL_SETTINGS_AGGREGATE_ID },
        expectedVersion,
        events: [this.#pendingEvent("shell.settings-replaced", { settings }, actor)],
      }),
      afterCommit: this.#settingsReplacedListeners.map((listener) => listener(change)),
    }));
    for (const action of afterCommit) action?.();
    return { kind: "settings-replaced", settings, version: committed.aggregateVersion };
  }

  /**
   * Hears every settings replacement a person made, from a window or a paired
   * device, inside the journal unit that records it: what the listener
   * journals commits with the settings or not at all. It may return work with
   * side effects outside the journal, run once the unit has committed. Remote
   * access is wired after the shell, so it subscribes here to apply a new
   * paired-device length to the devices.
   */
  onSettingsReplaced(listener: (change: ShellSettingsChange) => (() => void) | undefined): void {
    this.#settingsReplacedListeners.push(listener);
  }

  /**
   * Drops the Reply detail level of threads that were erased, so no choice
   * outlives its thread. Host-owned like the release ring: a purge has no
   * window to name. Nothing is journaled when none of them had chosen one.
   */
  forgetThreadReplyDetails(
    threads: ReadonlyArray<{ readonly mode: ThreadRoute; readonly threadId: string }>,
  ): void {
    this.#assertReady();
    try {
      const stored = this.#persistence.readShellSettings();
      const current = stored?.settings ?? defaultShellSettings();
      const kept = withoutThreadReplyDetails(current.threadReplyDetail, threads);
      if (kept.length === current.threadReplyDetail.length) return;
      this.#persistence.journal.append({
        aggregate: { aggregateType: "shell-settings", aggregateId: SHELL_SETTINGS_AGGREGATE_ID },
        expectedVersion: stored?.aggregateVersion ?? decodeAggregateVersion(0),
        events: [
          this.#pendingEvent("shell.settings-replaced", {
            settings: { ...current, threadReplyDetail: kept },
          }),
        ],
      });
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /**
   * The release ring this host follows, set by the host itself: a linked
   * computer's offer the person applied has no window to name, and the
   * ring is one field of the settings a window would have replaced. Every other
   * setting is carried over as stored.
   */
  setReleaseRing(ring: AppReleaseRing): void {
    this.#assertReady();
    try {
      const stored = this.#persistence.readShellSettings();
      const current = stored?.settings ?? defaultShellSettings();
      this.#persistence.journal.append({
        aggregate: { aggregateType: "shell-settings", aggregateId: SHELL_SETTINGS_AGGREGATE_ID },
        expectedVersion: stored?.aggregateVersion ?? decodeAggregateVersion(0),
        events: [
          this.#pendingEvent("shell.settings-replaced", {
            settings: { ...current, releaseRing: ring },
          }),
        ],
      });
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /** Apply only the shared thread preferences, preserving every other host choice. */
  setThreadSettings(fromConnect: readonly ConnectThreadSettingsPart[]): void {
    this.#assertReady();
    try {
      const stored = this.#persistence.readShellSettings();
      const current = stored?.settings ?? defaultShellSettings();
      const settings = { ...current, ...connectThreadSettingsPatch(fromConnect) };
      if (sameConnectThreadSettings(current, settings)) return;
      this.#persistence.journal.append({
        aggregate: { aggregateType: "shell-settings", aggregateId: SHELL_SETTINGS_AGGREGATE_ID },
        expectedVersion: stored?.aggregateVersion ?? decodeAggregateVersion(0),
        events: [
          this.#pendingEvent("shell.settings-replaced", {
            settings,
          }),
        ],
      });
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /**
   * The profile as Octant Connect holds it, taken by a computer whose person
   * keeps it in step there. It has no window to name, and like the release
   * ring it is one field a window would have replaced.
   */
  setUserProfile(userProfile: UserProfile): void {
    this.#assertReady();
    try {
      const stored = this.#persistence.readShellSettings();
      const current = stored?.settings ?? defaultShellSettings();
      this.#persistence.journal.append({
        aggregate: { aggregateType: "shell-settings", aggregateId: SHELL_SETTINGS_AGGREGATE_ID },
        expectedVersion: stored?.aggregateVersion ?? decodeAggregateVersion(0),
        events: [
          this.#pendingEvent("shell.settings-replaced", { settings: { ...current, userProfile } }),
        ],
      });
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  /**
   * A folder the renderer names is checked here, before it is journaled,
   * because the Project provisioner and the artifact mirror will both create
   * directories under it without asking again.
   *
   * Only a newly chosen folder is judged and resolved to its real path. The
   * stored one was judged when it was chosen; resolving it again on an
   * unrelated settings change would quietly re-store wherever a link put in
   * its place since now leads, which the artifact mirror refuses to follow.
   */
  #withJudgedDefaultFolder(settings: ShellSettings, current: ShellSettings): ShellSettings {
    if (settings.defaultFolder === undefined) return settings;
    if (settings.defaultFolder === current.defaultFolder) return settings;
    const verdict = judgeDefaultFolder(settings.defaultFolder, this.#home);
    if (verdict.status === "refused") {
      throw new ShellServiceError({ category: "invalid", message: verdict.message });
    }
    return { ...settings, defaultFolder: verdict.folder };
  }

  #readBootstrap(windowId: WindowId): ShellBootstrap {
    this.#assertReady();
    try {
      const projectedSettings = this.#persistence.readShellSettings();
      const projectedWorkspace = this.#persistence.readWindowWorkspace(windowId);
      const projectedPresentation = this.#persistence.readEnvironmentPresentation(windowId);
      const stored = projectedSettings?.settings ?? defaultShellSettings();
      // The folder in effect is a host fact: a client that has never been
      // told it would otherwise show an empty row for a setting that is
      // already doing something.
      const settings =
        stored.defaultFolder === undefined
          ? { ...stored, defaultFolder: hostDefaultFolder(this.#home) }
          : stored;
      const workspace = reconcileWorkspaceWithSettings(
        reconcileCanvasTabs(
          reconcilePreviewTabs(
            inferContextFromProjectTabs(
              reconcilePaneContexts(
                reconcileContextWithProjects(
                  reconcileProjectTabs(
                    projectedWorkspace?.workspace ?? newWindowWorkspace(windowId),
                    this.#persistence,
                  ),
                  this.#persistence,
                  this.#serverCheckoutProjects,
                ),
                this.#persistence,
                this.#serverCheckoutProjects,
              ),
              this.#persistence,
            ),
            this.#persistence,
          ),
          this.#persistence,
        ),
        settings,
      );
      const presentation = normalizeEnvironmentPresentationState({
        byTab: projectedPresentation?.presentation.byTab ?? [],
        byMode: settings.environmentPresentationByMode,
      });
      const bootstrap = {
        settings,
        workspace,
        availableSurfaces: buildSurfaceCatalog(workspace.contextByMode),
        connectionStatus: "connected",
        settingsVersion: projectedSettings?.aggregateVersion ?? decodeAggregateVersion(0),
        workspaceVersion: projectedWorkspace?.aggregateVersion ?? decodeAggregateVersion(0),
        environmentPresentation: presentation,
        presentationVersion: projectedPresentation?.aggregateVersion ?? decodeAggregateVersion(0),
      } as const;
      return bootstrap;
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  execute(input: unknown): ShellCommandResult {
    let command: ReturnType<typeof decodeShellCommand>;
    try {
      command = decodeShellCommand(input);
    } catch {
      throw new ShellServiceError({
        category: "invalid",
        message: "Shell command is invalid.",
      });
    }

    this.#assertReady();
    try {
      if (!this.#registeredWindowIds.has(command.windowId)) {
        throw new ShellServiceError({
          category: "invalid",
          message: "Shell command window is not registered with this server session.",
        });
      }
      if (command.kind === "replace-settings") {
        return this.#replaceSettings(command.settings, command.expectedVersion, [
          reconcileWorkspaceWithSettings(
            this.#persistence.readWindowWorkspace(command.windowId)?.workspace ??
              newWindowWorkspace(command.windowId),
            this.#storedSettings(),
          ),
        ]);
      }

      if (command.kind === "set-environment-presentation") {
        const presentation = normalizeEnvironmentPresentationState(command.presentation);
        const committed = this.#persistence.journal.append({
          aggregate: {
            aggregateType: "environment-presentation",
            aggregateId: command.windowId,
          },
          expectedVersion: command.expectedVersion,
          events: [this.#pendingEvent("shell.environment-presentation-replaced", { presentation })],
        });
        return {
          kind: "environment-presentation-replaced",
          presentation,
          version: committed.aggregateVersion,
        };
      }

      const settings = this.#persistence.readShellSettings()?.settings ?? defaultShellSettings();
      if (!enabledModes(settings).includes(command.operation.mode)) {
        throw new ShellServiceError({
          category: "unsupported",
          message: `${command.operation.mode} mode is disabled.`,
        });
      }
      const projected = this.#persistence.readWindowWorkspace(command.windowId);
      const current = reconcileWorkspaceWithSettings(
        reconcilePaneContexts(
          reconcileContextWithProjects(
            projected?.workspace ?? newWindowWorkspace(command.windowId),
            this.#persistence,
            this.#serverCheckoutProjects,
          ),
          this.#persistence,
          this.#serverCheckoutProjects,
        ),
        settings,
      );
      // A surface can land through open, an explicit Project switch, or a drag
      // that resolves to a split or center drop; every one of those paths gets
      // the same Project-authority guard so a drag cannot journal a surface an
      // open would refuse.
      const introduced = introducedSurface(command.operation);
      if (introduced !== undefined && introduced.kind === "project") {
        const project = this.#persistence.readProject(introduced.projectId);
        if (
          project === undefined ||
          project.lifecycle !== "active" ||
          project.type !== command.operation.mode ||
          project.type !== introduced.mode
        ) {
          throw new ShellServiceError({
            category: "invalid",
            message: "Project surface requires an active matching Project.",
          });
        }
      }
      if (introduced !== undefined && introduced.kind === "preview") {
        // Preview surfaces carry their own opaque Project binding. Validate
        // the Project is still active and matches the operation mode before
        // the pure context policy enforces the one-Project invariant. The
        // host reauthorizes the opaque target on every open/chunk/refresh
        // after the surface is journaled.
        const project = this.#persistence.readProject(introduced.projectId);
        if (
          project === undefined ||
          project.lifecycle !== "active" ||
          project.type !== command.operation.mode ||
          project.type !== introduced.mode
        ) {
          throw new ShellServiceError({
            category: "invalid",
            message: "Preview surface requires an active matching Project.",
          });
        }
      }
      if (introduced !== undefined && introduced.kind === "canvas") {
        const canvas = this.#persistence.canvasProjection.getById(introduced.canvasId);
        // A tab naming no Project opens only a Canvas that belongs to a Chat
        // thread outside every Project, and only while that thread still
        // holds it, as the Canvas routes judge it.
        if (introduced.projectId === null) {
          if (
            introduced.mode !== THREAD_ROUTE.text ||
            command.operation.mode !== THREAD_ROUTE.text ||
            threadOwnedCanvasTabAuthority(canvas, THREAD_ROUTE.text, this.#persistence) !== "bound"
          ) {
            throw new ShellServiceError({
              category: "invalid",
              message: "This artifact must belong to its thread.",
            });
          }
        } else {
          const project = this.#persistence.readProject(introduced.projectId);
          if (
            project === undefined ||
            project.lifecycle !== "active" ||
            project.type !== command.operation.mode ||
            project.type !== introduced.mode ||
            canvas === undefined ||
            String(canvas.currentVersion.definition.provenance.projectId) !==
              String(introduced.projectId)
          ) {
            throw new ShellServiceError({
              category: "invalid",
              message: "Artifact surface requires an active matching Project and artifact.",
            });
          }
        }
      }
      const resolves = this.#contextResolves();
      const resolved = resolveWorkspaceContext(current, command.operation, resolves);
      // The pane's own Project is written from what this host resolves for
      // the placed surface; without it a surface of another Project would sit
      // in the window under the lead's authority.
      const workspace = applyResolvedWorkspaceOperation(resolved, command.operation, resolves);
      const committed = this.#persistence.journal.append({
        aggregate: { aggregateType: "window-workspace", aggregateId: command.windowId },
        expectedVersion: command.expectedVersion,
        events: [this.#pendingEvent("workspace.layout-replaced", { workspace })],
      });
      const presentation = reconcileCanvasTabs(
        reconcilePreviewTabs(reconcileProjectTabs(workspace, this.#persistence), this.#persistence),
        this.#persistence,
      );
      return {
        kind: "workspace-replaced",
        workspace: presentation,
        version: committed.aggregateVersion,
      };
    } catch (error) {
      throw this.#mapFailure(error);
    }
  }

  #contextResolves(): WorkspaceContextResolves {
    const persistence = this.#persistence;
    return {
      tabContext: (tab) =>
        resolveTabContext(
          tab,
          persistence,
          this.#readThreadWithFolderGrant,
          this.#serverCheckoutProjects,
        ),
      departedThread: (tab) => {
        const departed = this.#departedThread;
        if (departed === undefined) return false;
        if (tab.kind === "thread") return departed({ mode: tab.mode, threadId: tab.threadId });
        return false;
      },
    };
  }

  #pendingEvent(eventName: string, payload: unknown, actor?: EventActor) {
    return {
      eventId: decodeEventId(this.#uuid()),
      eventName,
      eventVersion: 1,
      correlationId: decodeCorrelationId(this.#uuid()),
      // A window's change keeps the host's actor it always had; a paired
      // device's names the device.
      actor: actor ?? { kind: "system" as const, actorId: OCTANT_LOCAL_ACTOR_ID },
      occurredAt: decodeTimestamp(this.#clock()),
      payload,
    };
  }

  #assertReady(): void {
    try {
      const status = this.#persistence.status();
      if (status.state !== "current" || status.integrity !== "ok") {
        throw new ShellServiceError({
          category: "recovery-required",
          message: "Octant storage requires recovery before shell commands can run.",
        });
      }
    } catch (error) {
      if (error instanceof ShellServiceError) throw error;
      throw new ShellServiceError({
        category: "unavailable",
        message: "Octant storage is unavailable.",
      });
    }
  }

  #mapFailure(error: unknown): ShellServiceError {
    if (error instanceof ShellServiceError) return error;
    if (error instanceof WorkspaceContextRejected) {
      return new ShellServiceError({
        category: "cross-context",
        message: error.message,
        offerNewWindow: true,
      });
    }
    if (error instanceof ShellPolicyRejected) {
      return new ShellServiceError({ category: "invalid", message: error.message });
    }
    if (error instanceof ConcurrencyConflict) {
      return new ShellServiceError({
        category: "conflict",
        message: "Shell state changed; reload and retry.",
        expectedVersion: decodeAggregateVersion(error.expectedVersion),
        actualVersion: decodeAggregateVersion(error.actualVersion),
      });
    }
    if (error instanceof JournalWriteFailed || error instanceof ProjectionApplicationFailed) {
      return new ShellServiceError({
        category: "unavailable",
        message: persistenceFailureMessage(error, "Octant could not save shell state."),
      });
    }
    return new ShellServiceError({
      category: "unavailable",
      message: "Octant shell state is unavailable.",
    });
  }
}

/**
 * Restore is layout-only: a surface that no longer resolves renders the mode's
 * welcome surface in that pane, reusing the surface id so the pane keeps its
 * identity. A dead placeholder with a Retry would be a view of nothing.
 */
function reconcileProjectTabs(
  workspace: WindowWorkspace,
  persistence: PersistenceService,
): WindowWorkspace {
  const visit = (layout: WorkspaceLayoutNode, mode: ThreadRoute): WorkspaceLayoutNode => {
    if (layout.kind === "split") {
      return { ...layout, first: visit(layout.first, mode), second: visit(layout.second, mode) };
    }
    const surface = layout.surface;
    if (surface.kind !== "project") return { ...layout, surface: { ...surface } };
    const project = persistence.readProject(surface.projectId);
    if (project !== undefined && project.type === surface.mode && project.type === mode) {
      return { ...layout, surface: { ...surface } };
    }
    return { ...layout, surface: workspaceWelcomeSurface(mode, surface.id) };
  };
  return {
    ...workspace,
    layouts: {
      [THREAD_ROUTE.text]: visit(workspace.layouts[THREAD_ROUTE.text], THREAD_ROUTE.text),
      [THREAD_ROUTE.folder]: visit(workspace.layouts[THREAD_ROUTE.folder], THREAD_ROUTE.folder),
      [THREAD_ROUTE.checkout]: visit(
        workspace.layouts[THREAD_ROUTE.checkout],
        THREAD_ROUTE.checkout,
      ),
    },
  };
}

/**
 * A preview surface is restorable only when the active mode context is bound
 * to the same active Project; a stale, archived, or cross-Project preview
 * renders the mode's welcome surface in place rather than guessing a
 * replacement file. The host still reauthorizes the opaque target on every
 * open/chunk/refresh after the surface is presented.
 */
function reconcilePreviewTabs(
  workspace: WindowWorkspace,
  _persistence: PersistenceService,
): WindowWorkspace {
  const visit = (
    layout: WorkspaceLayoutNode,
    mode: ThreadRoute,
    activeProjectId: ProjectId | null,
  ): WorkspaceLayoutNode => {
    if (layout.kind === "split") {
      return {
        ...layout,
        first: visit(layout.first, mode, activeProjectId),
        second: visit(layout.second, mode, activeProjectId),
      };
    }
    // A pane of another Project is judged against its own Project.
    if (layout.context !== undefined) {
      return visitPane(layout, mode, layout.context.projectId);
    }
    return visitPane(layout, mode, activeProjectId);
  };
  const visitPane = (
    layout: WorkspacePane,
    mode: ThreadRoute,
    activeProjectId: ProjectId | null,
  ): WorkspaceLayoutNode => {
    const surface = layout.surface;
    if (surface.kind !== "preview") return { ...layout, surface: { ...surface } };
    const authority = classifyPreviewTabAuthority({
      tabProjectId: surface.projectId,
      activeProjectId,
    });
    if (authority === "bound") {
      // The Project is still active and matches the mode context. The host
      // reauthorizes the opaque target on restore; keep the surface durable
      // so the renderer can reopen it.
      return { ...layout, surface: { ...surface } };
    }
    return { ...layout, surface: workspaceWelcomeSurface(mode, surface.id) };
  };
  return {
    ...workspace,
    layouts: {
      [THREAD_ROUTE.text]: visit(
        workspace.layouts[THREAD_ROUTE.text],
        THREAD_ROUTE.text,
        workspace.contextByMode[THREAD_ROUTE.text].projectId,
      ),
      [THREAD_ROUTE.folder]: visit(
        workspace.layouts[THREAD_ROUTE.folder],
        THREAD_ROUTE.folder,
        workspace.contextByMode[THREAD_ROUTE.folder].projectId,
      ),
      [THREAD_ROUTE.checkout]: visit(
        workspace.layouts[THREAD_ROUTE.checkout],
        THREAD_ROUTE.checkout,
        workspace.contextByMode[THREAD_ROUTE.checkout].projectId,
      ),
    },
  };
}

function reconcileCanvasTabs(
  workspace: WindowWorkspace,
  persistence: PersistenceService,
): WindowWorkspace {
  const visit = (
    layout: WorkspaceLayoutNode,
    mode: ThreadRoute,
    activeProjectId: ProjectId | null,
  ): WorkspaceLayoutNode => {
    if (layout.kind === "split") {
      return {
        ...layout,
        first: visit(layout.first, mode, activeProjectId),
        second: visit(layout.second, mode, activeProjectId),
      };
    }
    // A pane of another Project is judged against its own Project.
    if (layout.context !== undefined) {
      return visitPane(layout, mode, layout.context.projectId);
    }
    return visitPane(layout, mode, activeProjectId);
  };
  const visitPane = (
    layout: WorkspacePane,
    mode: ThreadRoute,
    activeProjectId: ProjectId | null,
  ): WorkspaceLayoutNode => {
    const surface = layout.surface;
    if (surface.kind !== "canvas") return { ...layout, surface: { ...surface } };
    const projection = persistence.canvasProjection.getById(surface.canvasId);
    // A tab for a Canvas owned by its thread restores while that Canvas is
    // still one and its thread still holds it; it has no Project for the
    // context to match.
    if (surface.projectId === null) {
      return threadOwnedCanvasTabAuthority(projection, mode, persistence) === "bound"
        ? { ...layout, surface: { ...surface } }
        : { ...layout, surface: workspaceWelcomeSurface(mode, surface.id) };
    }
    const canvasProjectId =
      projection === undefined ? null : projection.currentVersion.definition.provenance.projectId;
    const authority = classifyCanvasTabRestore({
      tabProjectId: surface.projectId,
      activeProjectId,
      canvasProjectId,
    });
    if (authority === "bound") return { ...layout, surface: { ...surface } };
    return { ...layout, surface: workspaceWelcomeSurface(mode, surface.id) };
  };
  return {
    ...workspace,
    layouts: {
      [THREAD_ROUTE.text]: visit(
        workspace.layouts[THREAD_ROUTE.text],
        THREAD_ROUTE.text,
        workspace.contextByMode[THREAD_ROUTE.text].projectId,
      ),
      [THREAD_ROUTE.folder]: visit(
        workspace.layouts[THREAD_ROUTE.folder],
        THREAD_ROUTE.folder,
        workspace.contextByMode[THREAD_ROUTE.folder].projectId,
      ),
      [THREAD_ROUTE.checkout]: visit(
        workspace.layouts[THREAD_ROUTE.checkout],
        THREAD_ROUTE.checkout,
        workspace.contextByMode[THREAD_ROUTE.checkout].projectId,
      ),
    },
  };
}

/**
 * The owning thread is read from the Canvas's own provenance, never from the
 * tab, so a tab cannot name a thread the Canvas does not belong to.
 */
function threadOwnedCanvasTabAuthority(
  canvas: ReturnType<PersistenceService["canvasProjection"]["getById"]>,
  mode: ThreadRoute,
  persistence: PersistenceService,
): ReturnType<typeof classifyThreadOwnedCanvasTab> {
  const provenance = canvas?.currentVersion.definition.provenance;
  return classifyThreadOwnedCanvasTab({
    mode,
    canvas: provenance === undefined ? undefined : { projectId: provenance.projectId },
    thread:
      provenance?.mode === THREAD_ROUTE.text
        ? persistence.readThreadWithoutFolder(provenance.threadId)
        : undefined,
  });
}

function reconcileContextWithProjects(
  workspace: WindowWorkspace,
  persistence: PersistenceService,
  server: ServerCodeProjectBindings,
): WindowWorkspace {
  // Clear stale context bindings: if a bound Project is archived, deleted, or
  // no longer matches the mode, drop its projectId/boundRoot so the surface
  // catalog fails closed for root-backed surfaces until a fresh Project opens.
  // Root-backed surfaces (browser/files) whose context is being cleared are
  // first converted to the mode's welcome surface so validateTabContext does
  // not reject the layout during reconcileWorkspaceWithSettings.
  const visit = (
    layout: WorkspaceLayoutNode,
    mode: ThreadRoute,
    staleProjectId: ProjectId | null,
  ): WorkspaceLayoutNode => {
    if (layout.kind === "split") {
      return {
        ...layout,
        first: visit(layout.first, mode, staleProjectId),
        second: visit(layout.second, mode, staleProjectId),
      };
    }
    if (staleProjectId === null) return layout;
    // A pane of another Project keeps its own root; only panes the stale lead
    // spoke for lose their root-backed surfaces.
    if (layout.context !== undefined) return layout;
    const surface = layout.surface;
    return surface.kind === "browser" || surface.kind === "files"
      ? { ...layout, surface: workspaceWelcomeSurface(mode, surface.id) }
      : layout;
  };
  const reconcileMode = (
    context: WorkspaceContextKey,
    mode: ThreadRoute,
    layout: WorkspaceLayoutNode,
  ): { context: WorkspaceContextKey; layout: WorkspaceLayoutNode } => {
    if (context.projectId === null) return { context, layout };
    const project = persistence.readProject(context.projectId);
    // A server Project stays bound with no folder of this host: its folder
    // is a path on the server, so root-backed surfaces fail closed.
    if (project === undefined && isServerProjectFor(server, mode, context.projectId)) {
      return {
        context: { host: context.host, mode, projectId: context.projectId, boundRoot: null },
        layout: context.boundRoot === null ? layout : visit(layout, mode, context.projectId),
      };
    }
    // Missing or archived Project: clear the context and render root-backed
    // surfaces as welcome so the layout remains restorable.
    if (project === undefined || project.lifecycle !== "active" || project.type !== mode) {
      const cleared: WorkspaceContextKey = {
        host: context.host,
        mode,
        projectId: null,
        boundRoot: null,
      };
      return {
        context: cleared,
        layout: visit(layout, mode, context.projectId),
      };
    }
    // Same active Project relinked to a new canonical root: rebind the context
    // to the new root instead of clearing, so root-backed tabs keep authority.
    if (project.type !== THREAD_ROUTE.text && project.binding.canonicalRoot !== context.boundRoot) {
      return {
        context: {
          host: context.host,
          mode,
          projectId: project.id,
          boundRoot: project.binding.canonicalRoot,
        },
        layout,
      };
    }
    return { context, layout };
  };
  const textLayout = reconcileMode(
    workspace.contextByMode[THREAD_ROUTE.text],
    THREAD_ROUTE.text,
    workspace.layouts[THREAD_ROUTE.text],
  );
  const folderLayout = reconcileMode(
    workspace.contextByMode[THREAD_ROUTE.folder],
    THREAD_ROUTE.folder,
    workspace.layouts[THREAD_ROUTE.folder],
  );
  const checkoutLayout = reconcileMode(
    workspace.contextByMode[THREAD_ROUTE.checkout],
    THREAD_ROUTE.checkout,
    workspace.layouts[THREAD_ROUTE.checkout],
  );
  return {
    ...workspace,
    contextByMode: {
      [THREAD_ROUTE.text]: textLayout.context,
      [THREAD_ROUTE.folder]: folderLayout.context,
      [THREAD_ROUTE.checkout]: checkoutLayout.context,
    },
    layouts: {
      [THREAD_ROUTE.text]: textLayout.layout,
      [THREAD_ROUTE.folder]: folderLayout.layout,
      [THREAD_ROUTE.checkout]: checkoutLayout.layout,
    },
  };
}

/**
 * Checks each pane that holds another Project than its layout's lead, in the
 * visible layouts and the stowed ones alike: a pane whose Project was archived,
 * removed or retyped becomes the mode's welcome and reaches nothing, and a
 * relinked Project keeps its pane on the new root, as the lead's context does.
 */
function reconcilePaneContexts(
  workspace: WindowWorkspace,
  persistence: PersistenceService,
  server: ServerCodeProjectBindings,
): WindowWorkspace {
  const visit = (layout: WorkspaceLayoutNode, mode: ThreadRoute): WorkspaceLayoutNode => {
    if (layout.kind === "split") {
      return { ...layout, first: visit(layout.first, mode), second: visit(layout.second, mode) };
    }
    const context = layout.context;
    if (context === undefined) return layout;
    const { context: _context, ...bare } = layout;
    // A welcome holds no Project, so a pane turned into one drops its context.
    if (layout.surface.kind === "welcome") return bare;
    if (context.projectId === null) return layout;
    const welcome = { ...bare, surface: workspaceWelcomeSurface(mode, layout.surface.id) };
    const project = persistence.readProject(context.projectId);
    if (project === undefined && isServerProjectFor(server, mode, context.projectId)) {
      const rootBacked = layout.surface.kind === "browser" || layout.surface.kind === "files";
      return {
        ...(rootBacked ? welcome : bare),
        context: { host: context.host, mode, projectId: context.projectId, boundRoot: null },
      };
    }
    if (project === undefined || project.lifecycle !== "active" || project.type !== mode) {
      return welcome;
    }
    const boundRoot = project.type === THREAD_ROUTE.text ? null : project.binding.canonicalRoot;
    return boundRoot === context.boundRoot
      ? layout
      : { ...bare, context: { ...context, boundRoot } };
  };
  return {
    ...workspace,
    layouts: {
      [THREAD_ROUTE.text]: visit(workspace.layouts[THREAD_ROUTE.text], THREAD_ROUTE.text),
      [THREAD_ROUTE.folder]: visit(workspace.layouts[THREAD_ROUTE.folder], THREAD_ROUTE.folder),
      [THREAD_ROUTE.checkout]: visit(
        workspace.layouts[THREAD_ROUTE.checkout],
        THREAD_ROUTE.checkout,
      ),
    },
    stowedLayouts: workspace.stowedLayouts.map((stowed) => ({
      ...stowed,
      layout: visit(stowed.layout, stowed.context.mode),
    })),
  };
}

function inferContextFromProjectTabs(
  workspace: WindowWorkspace,
  persistence: PersistenceService,
): WindowWorkspace {
  // For workspaces upcasted before contextByMode existed, or whose context was
  // cleared after a stale Project was archived, infer the mode context from an
  // active Project surface in that mode's layout so the launcher catalog
  // reflects the bound Project and root-backed surfaces remain available. When
  // multiple Project surfaces exist in the same mode, only the first active
  // matching one becomes the authority; the rest render the mode's welcome
  // surface so activating them cannot bypass the open-surface context guard.
  const quarantineExtraProjects = (
    layout: WorkspaceLayoutNode,
    mode: ThreadRoute,
    boundProjectId: ProjectId | null,
  ): WorkspaceLayoutNode => {
    if (boundProjectId === null) return layout;
    if (layout.kind === "split") {
      return {
        ...layout,
        first: quarantineExtraProjects(layout.first, mode, boundProjectId),
        second: quarantineExtraProjects(layout.second, mode, boundProjectId),
      };
    }
    const surface = layout.surface;
    if (surface.kind !== "project" || surface.mode !== mode) return layout;
    if (surface.projectId === boundProjectId) return layout;
    return { ...layout, surface: workspaceWelcomeSurface(mode, surface.id) };
  };
  const inferMode = (
    context: WorkspaceContextKey,
    mode: ThreadRoute,
    layout: WorkspaceLayoutNode,
  ): { context: WorkspaceContextKey; layout: WorkspaceLayoutNode } => {
    if (context.projectId !== null) return { context, layout };
    const projectTab = firstProjectTab(layout, mode);
    if (projectTab === undefined) return { context, layout };
    const project = persistence.readProject(projectTab.projectId);
    if (project === undefined || project.lifecycle !== "active" || project.type !== mode) {
      return { context, layout };
    }
    return {
      context: {
        host: context.host,
        mode,
        projectId: project.id,
        boundRoot: project.type === THREAD_ROUTE.text ? null : project.binding.canonicalRoot,
      },
      layout: quarantineExtraProjects(layout, mode, project.id),
    };
  };
  const textLayout = inferMode(
    workspace.contextByMode[THREAD_ROUTE.text],
    THREAD_ROUTE.text,
    workspace.layouts[THREAD_ROUTE.text],
  );
  const folderLayout = inferMode(
    workspace.contextByMode[THREAD_ROUTE.folder],
    THREAD_ROUTE.folder,
    workspace.layouts[THREAD_ROUTE.folder],
  );
  const checkoutLayout = inferMode(
    workspace.contextByMode[THREAD_ROUTE.checkout],
    THREAD_ROUTE.checkout,
    workspace.layouts[THREAD_ROUTE.checkout],
  );
  return {
    ...workspace,
    contextByMode: {
      [THREAD_ROUTE.text]: textLayout.context,
      [THREAD_ROUTE.folder]: folderLayout.context,
      [THREAD_ROUTE.checkout]: checkoutLayout.context,
    },
    layouts: {
      [THREAD_ROUTE.text]: textLayout.layout,
      [THREAD_ROUTE.folder]: folderLayout.layout,
      [THREAD_ROUTE.checkout]: checkoutLayout.layout,
    },
  };
}

function firstProjectTab(
  layout: WorkspaceLayoutNode,
  mode: ThreadRoute,
): { readonly projectId: ProjectId } | undefined {
  if (layout.kind === "split") {
    return firstProjectTab(layout.first, mode) ?? firstProjectTab(layout.second, mode);
  }
  const surface = layout.surface;
  return surface.kind === "project" && surface.mode === mode
    ? { projectId: surface.projectId }
    : undefined;
}

/**
 * The surface an operation would place into a pane, when it carries one.
 * Activation-by-identity also flows through these kinds, so the guard treats
 * "already visible" and "new" alike — a re-open of a stale Project surface is
 * refused the same way its first open would be.
 */
function introducedSurface(
  operation: Extract<
    ReturnType<typeof decodeShellCommand>,
    { kind: "apply-workspace-operation" }
  >["operation"],
) {
  switch (operation.kind) {
    case "open-surface":
    case "switch-project-surface":
    case "replace-pane-surface":
    case "split-pane":
      return operation.surface;
    default:
      return undefined;
  }
}

function resolveTabContext(
  tab: Parameters<WorkspaceContextResolves["tabContext"]>[0],
  persistence: PersistenceService,
  readThreadWithFolderGrant: ShellServiceOptions["readThreadWithFolderGrant"],
  server: ServerCodeProjectBindings,
): WorkspaceContextKey | undefined {
  if (tab.kind === "project") {
    const project = persistence.readProject(tab.projectId);
    if (project === undefined) return undefined;
    const boundRoot = project.type === THREAD_ROUTE.text ? null : project.binding.canonicalRoot;
    return {
      host: LOCAL_HOST_ID,
      mode: tab.mode,
      projectId: project.id,
      boundRoot,
    };
  }
  if (tab.kind === "draft-thread") {
    // Choosing No project in Chat leaves the previous Project. An unresolved
    // destination would reject the switch and strand the old thread on screen.
    if (tab.projectId === undefined) {
      return tab.mode === THREAD_ROUTE.text
        ? { host: LOCAL_HOST_ID, mode: THREAD_ROUTE.text, projectId: null, boundRoot: null }
        : undefined;
    }
    // A draft that names a Project is an authority transition, not a
    // preference: the composer carries the chosen folder before any thread
    // exists, and a window whose persisted context does not name that Project
    // is refused every Code command about it. Leaving this unresolved reported
    // the refusal to the user as a missing Git checkout.
    const project = persistence.readProject(tab.projectId);
    // A draft in a server Project binds the window to it with no folder of
    // this host, which is what lets that window create its thread.
    if (project === undefined && isServerProjectFor(server, tab.mode, tab.projectId)) {
      return { host: LOCAL_HOST_ID, mode: tab.mode, projectId: tab.projectId, boundRoot: null };
    }
    if (project === undefined || project.lifecycle !== "active" || project.type !== tab.mode) {
      return undefined;
    }
    return {
      host: LOCAL_HOST_ID,
      mode: tab.mode,
      projectId: project.id,
      boundRoot: project.type === THREAD_ROUTE.text ? null : project.binding.canonicalRoot,
    };
  }
  if (tab.kind === "thread" && tab.mode === THREAD_ROUTE.text) {
    const thread = persistence.readThreadWithoutFolder(tab.threadId);
    if (thread === undefined) return undefined;
    const projectId = thread.projectId ?? null;
    if (projectId !== null) {
      const project = persistence.readProject(projectId);
      if (
        project === undefined ||
        project.lifecycle !== "active" ||
        project.type !== THREAD_ROUTE.text
      ) {
        return undefined;
      }
    }
    return {
      host: LOCAL_HOST_ID,
      mode: THREAD_ROUTE.text,
      projectId,
      boundRoot: null,
    };
  }
  if (tab.kind === "thread" && tab.mode === THREAD_ROUTE.folder) {
    const thread = readThreadWithFolderGrant?.(tab.threadId);
    if (thread === undefined) return undefined;
    if (thread.lifecycle === "active" && server.holdsFolderThread?.(thread) === true) {
      return {
        host: LOCAL_HOST_ID,
        mode: THREAD_ROUTE.folder,
        projectId: thread.projectId,
        boundRoot: null,
      };
    }
    const project = persistence.readProject(thread.projectId);
    if (
      project === undefined ||
      project.lifecycle !== "active" ||
      project.type !== THREAD_ROUTE.folder
    ) {
      return undefined;
    }
    return {
      host: LOCAL_HOST_ID,
      mode: THREAD_ROUTE.folder,
      projectId: thread.projectId,
      boundRoot: project.binding.canonicalRoot,
    };
  }
  if (tab.kind === "browser" && tab.mode === THREAD_ROUTE.folder && tab.threadId !== undefined) {
    const thread = readThreadWithFolderGrant?.(decodeThreadId(tab.threadId));
    if (thread === undefined) return undefined;
    const project = persistence.readProject(thread.projectId);
    if (
      project === undefined ||
      project.lifecycle !== "active" ||
      project.type !== THREAD_ROUTE.folder
    ) {
      return undefined;
    }
    return {
      host: LOCAL_HOST_ID,
      mode: THREAD_ROUTE.folder,
      projectId: thread.projectId,
      boundRoot: project.binding.canonicalRoot,
    };
  }
  if (tab.kind === "code-pr" && tab.threadId === undefined) {
    if (tab.pullRequest === undefined) return undefined;
    const project = persistence.readProject(tab.pullRequest.projectId);
    if (
      project === undefined ||
      project.lifecycle !== "active" ||
      project.type !== THREAD_ROUTE.checkout
    ) {
      return undefined;
    }
    return {
      host: LOCAL_HOST_ID,
      mode: THREAD_ROUTE.checkout,
      projectId: project.id,
      boundRoot: project.binding.canonicalRoot,
    };
  }
  if ("threadId" in tab && tab.threadId !== undefined && tab.mode === THREAD_ROUTE.checkout) {
    // Browser tabs carry a separate ID brand. Resolve them only after checking the route.
    const thread = persistence.readThreadWithCheckout(decodeThreadId(tab.threadId));
    if (thread === undefined) return undefined;
    const project = persistence.readProject(thread.projectId);
    // A server thread opens its own view and its terminal, which is a login
    // on the server. Its Git, tests, files, Browser, and Apple surfaces would
    // act on a folder of this host, so none of them resolves.
    if (project === undefined && server.holdsThread(thread)) {
      return tab.kind === "thread" || tab.kind === "code-terminal"
        ? {
            host: LOCAL_HOST_ID,
            mode: THREAD_ROUTE.checkout,
            projectId: thread.projectId,
            boundRoot: null,
          }
        : undefined;
    }
    if (
      project === undefined ||
      project.lifecycle !== "active" ||
      project.type !== THREAD_ROUTE.checkout
    ) {
      return undefined;
    }
    // Reject stale checkout threads whose binding revision no longer matches the
    // Project's latest binding, so a relinked repository cannot be opened
    // under the wrong authority.
    const latestRevision = project.bindingHistory[project.bindingHistory.length - 1];
    if (latestRevision === undefined || latestRevision.revisionId !== thread.bindingRevisionId) {
      return undefined;
    }
    return {
      host: LOCAL_HOST_ID,
      mode: THREAD_ROUTE.checkout,
      projectId: thread.projectId,
      boundRoot: project.binding.canonicalRoot,
    };
  }
  return undefined;
}
