import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { BrowserDownloadPermissions } from "./browserDownloadPermissions";
import type {
  BrowserDownloadDestination,
  BrowserDownloadFacts,
  BrowserDownloadSaveDecision,
} from "./browserDownloadSave";
import type { BrowserDownloadDestinationReceipt } from "@octant/contracts/browser-download";
import type { BrowserPageScriptReceipt } from "@octant/contracts/browser-page-script";
import type { BrowserPageScriptInput, BrowserAutomationService } from "./browserAutomationService";
import type { BrowserUploadPermissions } from "./browserUploadPermissions";
import type { BrowserProfileChoice } from "@octant/contracts/project-browser";
import { browserAgentAvailability, browserProfileFromChoice } from "@octant/domain";
import { browserSignInOriginRefusal } from "./browserRecoveryMessages";
import { beginBrowserOperation, inBrowserOperationSequence } from "./browserToolApprovalService";
import { browserToolImage } from "./browserToolImage";
import { admitBrowserUpload } from "./browserUploadFiles";
import { askBrowserTransfer } from "./browserTransferAsk";
import {
  browserCallOrigin,
  browserDownloadSavedResult,
  browserPageScriptToolResult,
  browserOperationRefusedInPlan,
  browserPageReach,
  browserSecretOrigin,
  browserToolAction,
  browserToolResult,
  landHeldDownloads,
  browserToolWantsScreenshot,
  parseBrowserToolInputDetailed,
  askWhilePageLives,
  admitBrowserPageToolCall,
  browserPageToolCallArguments,
  handBrowserToPerson,
  heldForPersonAnswer,
  takenBack,
  heldWhileQueued,
  isBrowserToolFlowInput,
  isBrowserToolRecordingInput,
  runBrowserToolSteps,
  runRecordedBrowserCall,
  signInPageRefusal,
  typeBrowserSecret,
  type BrowserToolAnswer,
  type BrowserToolInput,
  type BrowserToolRecordingOperation,
} from "./browserToolOperations";
import {
  BROWSER_TOOL_DEFINITION,
  browserToolDefinition,
  browserToolHelp,
  isBrowserPageTool,
} from "./browserToolDefinition";
import { askOneUsePageScriptPermission } from "./browserPageScriptPermission";
import type {
  BrowserDownloadSource,
  BrowserActionRequest,
  BrowserAutomationSnapshot,
  BrowserContextPolicy,
  BrowserThreadId,
  EventActor,
  StoredBrowserProfile,
  ProviderExecutionPolicy,
  ToolActionAuthority,
  ToolActionRequest,
  WindowId,
} from "@octant/contracts";
import {
  ANY_BROWSER_ORIGIN,
  MAX_BROWSER_TABS_PER_CONTEXT,
  sameToolActionAuthority,
} from "@octant/contracts";
import { browserProfileKey, storedBrowserProfile } from "@octant/domain";
import { withToolFamilyHelp, type AppManagedToolSet } from "../providers/appManagedToolSet";
import {
  browserFlowAgentActor,
  runBrowserFlowOperation,
  runRecordingFlow,
  type BrowserFlowRefs,
  type BrowserFlowToolPort,
} from "./browserFlows";
import type { BrowserToolApprovalService } from "./browserToolApprovalService";
import type { ThreadSecretCaller, ThreadSecretService } from "../threadSecrets/threadSecretService";

export const BROWSER_TOOL_NAME = BROWSER_TOOL_DEFINITION.name;

export interface BrowserAppManagedToolsOptions {
  readonly windowId: WindowId;
  readonly threadId: BrowserThreadId;
  readonly mode: ThreadRoute;
  /** Model selected when this tool set was composed. */
  readonly modelId: string;
  /** Resolves the current persisted model before each approval/effect. */
  readonly resolveModelId: (
    threadId: BrowserThreadId,
    mode: ToolActionAuthority["mode"],
  ) => string | undefined;
  /** Host-owned in-memory bindings that survive per-turn tool-set factories. */
  readonly modelBindings: Map<string, BrowserModelBinding>;
  /** Live task default, used only when navigate omits its explicit profile. */
  readonly resolveTaskProfile?: () => BrowserProfileChoice | undefined;
  readonly resolveAuthority: (
    threadId: BrowserThreadId,
    mode: ToolActionAuthority["mode"],
  ) => ToolActionAuthority | undefined;
  readonly executionPolicy: ProviderExecutionPolicy;
  /**
   * Whether the thread's turn runs at Full access now, where uploads, saved
   * downloads and page scripts ask nothing. A folder turn's level is its `access`, which the
   * composed `executionPolicy` does not carry; absent, that policy decides.
   */
  readonly fullAccess?: () => boolean;
  /**
   * Whether the turn runs in Plan now, read at each call. A folder turn can
   * enter Plan in place after its tools were built, and `executionPolicy`
   * keeps the level it started at; absent, that policy decides.
   */
  readonly inPlan?: () => boolean;
  /**
   * Whether the thread runs under Strict, read at the call. Outside Strict an
   * upload, a saved download, a page tool, a page script and a typed secret
   * ask nothing below Full access either, as at Full access: Octant's own
   * tools show no card outside Strict (maintainer decision, 2026-12-07).
   * A helper's or an automation's page, and a terminal grant's signed-in
   * page, read the owning thread's Strict. A terminal grant's Private page
   * passes none: its calls are not the agent's own capture, so the Browser
   * service refuses page tools there at every level, and it gets no uploads,
   * downloads or secrets. Absent reads as Strict, so the call keeps asking.
   */
  readonly strict?: () => boolean;
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly browser: {
    readonly pageToolsEnabled?: () => boolean;
    readonly inspectThread: (
      windowId: WindowId,
      threadId: BrowserThreadId,
    ) => BrowserAutomationSnapshot;
    readonly create: (input: {
      readonly windowId: WindowId;
      readonly threadId: BrowserThreadId;
      readonly action: ToolActionRequest;
      readonly policy: BrowserContextPolicy;
      readonly profileCaller?: "terminal-grant";
    }) => Promise<BrowserAutomationSnapshot>;
    readonly act: (input: {
      readonly windowId: WindowId;
      readonly threadId?: BrowserThreadId;
      readonly request: BrowserActionRequest;
      readonly capturedBy?: "agent";
      readonly activityBy?: "agent";
      readonly uploadFiles?: ReadonlyArray<string>;
      readonly uploadSignal?: AbortSignal;
      readonly uploadIsCurrent?: () => boolean;
      readonly releaseUpload?: () => Promise<void>;
      readonly refuseStaleRevision?: boolean;
      readonly holdDownloads?: boolean;
      /** The turn runs at Full access, where a download is held whatever the switch says. */
      readonly fullAccess?: true;
      /**
       * This call takes back a page the person took over. The agent tool sets
       * it for its own calls, never for a flow's replayed steps.
       */
      readonly takesBack?: true;
    }) => Promise<BrowserAutomationSnapshot>;
    readonly inspectSecretTarget?: BrowserAutomationService["inspectSecretTarget"];
    readonly typeSecret?: BrowserAutomationService["typeSecret"];
    /**
     * Saves a download the thread's Browser holds into the workspace once
     * `ask` is answered yes; see the service. Absent, `download-save` is refused.
     */
    readonly saveDownload?: (input: {
      readonly windowId: WindowId;
      readonly threadId: BrowserThreadId;
      readonly downloadId: string;
      readonly destination?: BrowserDownloadDestination;
      readonly permissionSignal?: AbortSignal;
      readonly finalAdmission?: (
        facts: BrowserDownloadFacts,
        origin: string,
      ) => BrowserDownloadSaveDecision;
      readonly workspaceRoot: string | undefined;
      readonly signal?: AbortSignal;
      /** The turn runs at Full access, where a program or installer may be saved. */
      readonly fullAccess?: true;
      readonly ask: (
        facts: {
          readonly name: string;
          readonly sizeBytes: number;
          readonly mediaType: string;
          readonly source?: BrowserDownloadSource;
        },
        origin: string,
        signal: AbortSignal,
      ) => Promise<"approved" | "denied" | "cancelled" | "expired">;
    }) => Promise<
      | {
          readonly status: "saved";
          readonly destination?: BrowserDownloadDestinationReceipt;
          readonly path: string;
          readonly sizeBytes: number;
          readonly mediaType: string;
        }
      | { readonly status: "refused"; readonly error: string }
    >;
    /** `actor` is the agent whose Stop this is, for the record of a page it ends. */
    readonly releaseThread: (
      windowId: WindowId,
      threadId: BrowserThreadId,
      endedBy?: "person" | "agent",
      actor?: EventActor,
    ) => Promise<BrowserAutomationSnapshot>;
    /** What the latest snapshot's refs name; flows read it to describe and find elements. */
    readonly snapshotRefs?: (windowId: WindowId, threadId: BrowserThreadId) => BrowserFlowRefs;
    /** Marks the page as the person's to sign in on; see the service. */
    readonly holdForPerson?: (
      windowId: WindowId,
      threadId: BrowserThreadId,
    ) => (() => void) | undefined;
    /** Keeps the page while an upload question about it waits; see the service. */
    /**
     * Keeps the page while a question about it waits, and gives the page's
     * own lifetime: closing or stopping the page withdraws the question.
     */
    readonly holdForAsk?: (
      windowId: WindowId,
      threadId: BrowserThreadId,
    ) => { readonly release: () => void; readonly signal?: AbortSignal };
    /**
     * Ends the person's Take over so the agent's call can run. Absent, the
     * call waits for Hand back as before.
     */
    readonly takeBack?: (
      windowId: WindowId,
      threadId: BrowserThreadId,
    ) => BrowserAutomationSnapshot;
  };
  /**
   * Lent only to a folder thread's own tool: the bounded script runner, and the
   * level the thread holds now (undefined once it differs from the level this
   * turn began with). Chat has no Full access, and terminal, routine and
   * delegated-child tools are lent none, so `run-script` is refused there.
   * Outside Strict, Work below Full access asks the person's one-use script
   * permission, as Code does; `strict` is the thread's Strict, read at the
   * call, and under it Work below Full access is refused as before.
   */
  readonly pageScript?: {
    readonly level: () => ProviderExecutionPolicy | undefined;
    readonly strict: () => boolean;
    readonly run: (input: BrowserPageScriptInput) => Promise<BrowserPageScriptReceipt>;
  };
  /**
   * Thread-secret handle consumer wiring for `octant_browser` `type-secret`.
   * Lent only to interactive folder turns (never Chat, routines, or terminal grants).
   */
  readonly browserSecret?: {
    readonly service: Pick<ThreadSecretService, "inspectHandle" | "redeem">;
    readonly caller: ThreadSecretCaller;
    readonly strict: () => boolean;
  };
  readonly approvals?: Pick<BrowserToolApprovalService, "request"> &
    Partial<
      Pick<
        BrowserToolApprovalService,
        | "isRemembered"
        | "isTransferRemembered"
        | "isUnattendedScope"
        | "isPairedDevice"
        | "isRestrictedDevice"
      >
    >;
  /**
   * Set for a CLI the person typed into a thread terminal. It may drive the
   * thread's Private pages only; a page in a signed-in profile needs a person.
   */
  readonly profileCaller?: "terminal-grant";
  /** A host-resolved bounded permission for this exact unattended caller. */
  readonly delegatedProfileIsCurrent?: (
    profile: StoredBrowserProfile,
    origins: ReadonlyArray<string>,
  ) => boolean;
  /**
   * The Project's flows and the recorder of this host. Absent (a CLI in a
   * thread terminal), flow operations are unavailable and nothing is recorded.
   */
  readonly flows?: BrowserFlowToolPort;
  /**
   * The thread's workspace: the folder thread's Project folder. An upload sends
   * files only from it, and a saved download lands only in its `downloads/`
   * folder. Absent, both are refused.
   */
  readonly uploadRoot?: () => string | undefined;
  /** Whether stored profiles are allowed on `navigate`; defaults to true (false in Chat). */
  readonly allowProfile?: boolean;
  /** The person's per-file upload limit in bytes, read for each upload; absent, the default. */
  readonly uploadFileLimitBytes?: () => number;
  /** The person's files-per-upload count, read for each upload; absent, the default. */
  readonly uploadFileCountLimit?: () => number;
  readonly downloadPermission?: (input: {
    readonly permissionId: string;
    readonly profile: StoredBrowserProfile;
  }) => ReturnType<BrowserDownloadPermissions["prepare"]>;
  readonly uploadPermission?: (input: {
    readonly permissionId: string;
    readonly profile: StoredBrowserProfile;
    readonly origin: string;
    readonly files: ReadonlyArray<string>;
  }) => ReturnType<BrowserUploadPermissions["prepare"]>;
  readonly uuid: () => string;
}

export interface BrowserModelBinding {
  /** Identity of a person-switched page; it grants no agent access. */
  readonly approval?: "pending";
  readonly modelId: string;
  readonly authority: ToolActionAuthority;
}

const hostPolicy: BrowserContextPolicy = {
  profileMode: "isolated",
  allowedOrigins: [],
  credentialFieldProtection: true,
  maxConcurrentTabs: MAX_BROWSER_TABS_PER_CONTEXT,
  sessionTimeoutMs: 600_000,
};

export function createBrowserAppManagedTools(
  options: BrowserAppManagedToolsOptions,
): AppManagedToolSet {
  const initialAuthority = options.resolveAuthority(options.threadId, options.mode);
  // Strict that cannot be read counts as Strict, so the call asks.
  const outsideStrict = (): boolean => {
    try {
      return options.strict?.() === false;
    } catch {
      return false;
    }
  };
  // Plan is read at each call: a folder turn can enter Plan in place after its
  // tools were built, while `executionPolicy` keeps the level it started at.
  // A Plan reader that throws counts as Plan, so the write is refused.
  const planNow = (): boolean => {
    if (options.executionPolicy === "plan") return true;
    try {
      return options.inPlan?.() === true;
    } catch {
      return true;
    }
  };
  const definitions =
    browserAgentAvailability({
      toolTransport: true,
      hostLendsBrowser: true,
      ...(options.toolConstraints === undefined
        ? {}
        : { toolConstraints: options.toolConstraints }),
      readOnly: options.executionPolicy === "plan",
    }).status === "available"
      ? [browserToolDefinition(options.browser.pageToolsEnabled?.() === true)]
      : [];
  // One operation, admitted on its own: a batch runs each step through here.
  const runOne = async (
    input: Exclude<BrowserToolInput, { readonly operation: "steps" }>,
    signal: AbortSignal | undefined,
    afterSignIn = false,
    // A saved flow's replayed step: it waits for the person's Hand back
    // rather than taking the page back, as a flow's own call would.
    replaying = false,
  ): Promise<BrowserToolAnswer> => {
    beginBrowserOperation();
    // A recording's stop neither takes the page back nor is held: a hand-off
    // to the person already ended that recording, and the service answers its
    // stop without the page (see the captures spec). Any other stop while the
    // page is the person's is refused there, as before.
    const stopsRecording = input.operation === "record-stop";
    const reclaims = replaying || stopsRecording ? {} : options.browser;
    // Only a port that may take the page back asks the service to.
    const takesBack = !replaying && !stopsRecording && options.browser.takeBack !== undefined;
    const authority = options.resolveAuthority(options.threadId, options.mode);
    if (authority === undefined) return failure("browser-authority-unavailable");
    // Every question about the open page is withdrawn when that page ends.
    const pageHold = () => options.browser.holdForAsk?.(options.windowId, options.threadId);
    if (initialAuthority !== undefined && !sameToolActionAuthority(initialAuthority, authority)) {
      return failure("browser-authority-stale");
    }
    if (input.operation === "run-script") {
      if (planNow()) return failure("plan-mode-read-only");
      const script = options.pageScript;
      if (script === undefined || options.mode !== THREAD_ROUTE.folder)
        return failure("script-unavailable");
      if (signInRefusal(options) !== undefined) return failure("script-needs-a-local-person");
      const level = script.level();
      if (level === undefined) return failure("browser-authority-stale");
      if (level === "plan") return failure("plan-mode-read-only");
      // Below Full access outside Strict the script runs with no card, the
      // level standing in for the one-use permission; with no Strict reader
      // Work asks that permission, as Code does under Strict. Strict keeps
      // Work refused there, as before the lift.
      const scoped = level !== "full-access";
      const asksForScript = scoped && !outsideStrict();
      if (scoped && script.strict()) return failure("script-needs-full-access");
      if (!modelIsCurrent(options)) return failure("browser-model-stale");
      const opened = takenBack(
        reclaims,
        options.windowId,
        options.threadId,
        options.browser.inspectThread(options.windowId, options.threadId),
      );
      if (opened.waitingForPerson !== undefined) {
        return heldForPersonAnswer(opened.waitingForPerson);
      }
      const context = opened.context;
      if (context?.state !== "active") return failure("script-needs-the-app-browser");
      const profileKey = JSON.stringify(context.policy.profile ?? null);
      const bindingIsCurrent = () => {
        const binding = options.modelBindings.get(String(context.contextId));
        return (
          binding !== undefined &&
          binding.approval !== "pending" &&
          String(binding.modelId) === String(options.modelId) &&
          sameToolActionAuthority(binding.authority, authority)
        );
      };
      const callerIsCurrent = () => {
        const latest = options.browser.inspectThread(options.windowId, options.threadId);
        const held = options.resolveAuthority(options.threadId, options.mode);
        return (
          held !== undefined &&
          sameToolActionAuthority(authority, held) &&
          modelIsCurrent(options) &&
          script.level() === level &&
          (!asksForScript || bindingIsCurrent()) &&
          signInRefusal(options) === undefined &&
          String(latest.context?.contextId) === String(context.contextId) &&
          JSON.stringify(latest.context?.policy.profile ?? null) === profileKey &&
          latest.waitingForPerson === undefined
        );
      };
      if (asksForScript) {
        const permission = await askOneUsePageScriptPermission({
          approvals: options.approvals,
          windowId: options.windowId,
          threadId: String(options.threadId),
          authority,
          profile: storedBrowserProfile(context.policy.profile),
          expectedUrl: opened.observation?.url,
          source: input.source,
          ...(input.expectedObservationRevision === undefined
            ? {}
            : { expectedObservationRevision: input.expectedObservationRevision }),
          bindingIsCurrent,
          callerIsCurrent,
          observe: () =>
            options.browser.inspectThread(options.windowId, options.threadId).observation,
          pageHold,
          signal,
        });
        if (permission.status === "refused") return failure(permission.reason);
        // Strict can turn on for the thread, its Project or Settings while the
        // card waits, and none of that changes the level or authority the
        // checks above compare, so it is read again before anything runs.
        if (script.strict()) return failure("script-needs-full-access");
      }
      // Outside Strict the level itself stands in for the one-use answer, and
      // it lapses the moment Strict turns on.
      const scriptPermissionIsCurrent = () =>
        callerIsCurrent() && !script.strict() && (asksForScript || outsideStrict());
      const receipt = await script.run({
        windowId: options.windowId,
        threadId: options.threadId,
        contextId: context.contextId,
        source: input.source,
        ...(input.expectedObservationRevision === undefined
          ? {}
          : { expectedObservationRevision: input.expectedObservationRevision }),
        ...(input.awaitPromise === undefined ? {} : { awaitPromise: input.awaitPromise }),
        ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
        ...(!scoped && input.mainWorld === true ? { mainWorld: true } : {}),
        turnExecutionPolicy: level,
        callerIsCurrent,
        // The service checks the exact observation before dispatch, then
        // invalidates it after an effect; publication still checks authority.
        ...(scoped ? { scriptPermissionIsCurrent } : {}),
        ...(signal === undefined ? {} : { signal }),
      });
      return browserPageScriptToolResult(
        callerIsCurrent() && !signal?.aborted
          ? receipt
          : { status: "refused", effect: receipt.effect, reason: "stale" },
      );
    }
    if (input.operation === "stop") {
      const snapshot = options.browser.inspectThread(options.windowId, options.threadId);
      if (snapshot.context !== undefined) {
        options.modelBindings.delete(String(snapshot.context.contextId));
      }
      return browserToolResult(
        await options.browser.releaseThread(
          options.windowId,
          options.threadId,
          "agent",
          browserFlowAgentActor(authority, String(options.threadId)),
        ),
      );
    }
    if (!modelIsCurrent(options)) return failure("browser-model-stale");
    // Plan admits the reads of the page already open; every other gate below
    // still applies to them.
    if (planNow() && browserOperationRefusedInPlan(input.operation)) {
      return failure("plan-mode-read-only");
    }
    if (isBrowserPageTool(input.operation) && options.browser.pageToolsEnabled?.() !== true)
      return failure("browser-page-tools-disabled");
    // The agent takes back a page the person took over. While the person
    // signs in, the page is theirs: no other agent action reaches it until
    // they press Continue or the ask ends. Status inspects without taking back.
    let snapshot =
      input.operation === "status"
        ? options.browser.inspectThread(options.windowId, options.threadId)
        : takenBack(
            reclaims,
            options.windowId,
            options.threadId,
            options.browser.inspectThread(options.windowId, options.threadId),
          );
    if (
      snapshot.waitingForPerson !== undefined &&
      input.operation !== "status" &&
      !stopsRecording
    ) {
      return heldForPersonAnswer(snapshot.waitingForPerson);
    }
    if (
      snapshot.failure?.category === "context-expired" &&
      input.operation !== "navigate" &&
      input.operation !== "status"
    ) {
      const previous =
        snapshot.context === undefined
          ? undefined
          : options.modelBindings.get(String(snapshot.context.contextId));
      if (
        previous === undefined ||
        String(previous.modelId) !== String(options.modelId) ||
        !sameToolActionAuthority(previous.authority, authority)
      ) {
        return failure("browser-navigation-required");
      }
      const expiredProfile = storedBrowserProfile(snapshot.context?.policy.profile);
      if (
        expiredProfile !== undefined &&
        (options.profileCaller === "terminal-grant" ||
          options.approvals?.isUnattendedScope?.(options.windowId) === true) &&
        options.delegatedProfileIsCurrent?.(
          expiredProfile,
          snapshot.context?.policy.allowedOrigins ?? [],
        ) !== true
      ) {
        return failure("profile-needs-a-person");
      }
      return browserToolResult(snapshot);
    }
    if (input.operation === "sign-in") {
      const refusal = signInRefusal(options) ?? signInPageRefusal(snapshot);
      if (refusal !== undefined) return failure(refusal);
    }
    if (input.operation === "type-secret") {
      const refusal =
        options.browserSecret === undefined || options.browser.typeSecret === undefined
          ? "browser-secret-unavailable"
          : signInRefusal(options);
      if (refusal !== undefined) return failure(refusal);
    }
    const fullAccess = options.fullAccess?.() ?? options.executionPolicy === "full-access";
    // What asks nothing: Full access, or any level but Plan outside Strict.
    // `fullAccess` alone still decides what only Full access may do.
    const unasked = () =>
      (options.fullAccess?.() ?? options.executionPolicy === "full-access") ||
      (!planNow() && outsideStrict());
    const defaultChoice = options.resolveTaskProfile?.();
    let existing = snapshot.context?.state === "active" ? snapshot.context : undefined;
    if (existing === undefined && snapshot.context !== undefined) {
      options.modelBindings.delete(String(snapshot.context.contextId));
    }
    if (input.operation === "status" && existing === undefined) {
      return {
        result: {
          open: false,
          status: snapshot.status,
        },
        isError: false,
      };
    }
    if (existing !== undefined) {
      const reach = browserPageReach({
        existing,
        privateNavigation:
          input.operation === "navigate" &&
          (input.profile ?? defaultChoice ?? "private") === "private"
            ? input.url
            : undefined,
      });
      if (reach === "reopen") {
        // The same stop and navigate the refusal would have asked the agent for.
        options.modelBindings.delete(String(existing.contextId));
        snapshot = await options.browser.releaseThread(options.windowId, options.threadId);
        if (signal?.aborted) return failure("tool-interrupted");
        existing = undefined;
      }
    }
    const origin = browserCallOrigin(input, existing, snapshot.observation?.url);
    if (origin === undefined) {
      return failure(
        input.operation === "navigate" ? "invalid-browser-url" : "browser-navigation-required",
      );
    }
    // A page's profile is fixed when it opens. An existing page keeps its own,
    // and the agent cannot move it: stopping the browser and opening again is
    // how a different profile is chosen, and the person is asked again.
    const existingProfile = storedBrowserProfile(existing?.policy.profile);
    if (
      existing !== undefined &&
      input.operation === "navigate" &&
      input.profile !== undefined &&
      browserProfileKey(existingProfile) !==
        browserProfileKey(requestedProfile(input.profile, authority))
    ) {
      return failure("browser-profile-differs-stop-first");
    }
    const choice = input.operation === "navigate" ? (input.profile ?? defaultChoice) : undefined;
    const profile: StoredBrowserProfile | undefined =
      existing !== undefined
        ? existingProfile
        : input.operation === "navigate" && choice !== undefined
          ? requestedProfile(choice, authority)
          : undefined;
    if (
      existing === undefined &&
      input.operation === "navigate" &&
      choice === "project" &&
      profile === undefined
    ) {
      return failure("profile-unavailable");
    }
    if (
      profile !== undefined &&
      (options.profileCaller === "terminal-grant" ||
        options.approvals?.isUnattendedScope?.(options.windowId) === true) &&
      options.delegatedProfileIsCurrent?.(profile, [origin]) !== true
    ) {
      return failure("profile-needs-a-person");
    }
    if (
      profile !== undefined &&
      defaultChoice !== undefined &&
      defaultChoice !== "private" &&
      (input.operation !== "navigate" || input.profile === undefined) &&
      (options.approvals?.isRestrictedDevice !== undefined
        ? options.approvals.isRestrictedDevice(options.windowId)
        : options.approvals?.isPairedDevice?.(options.windowId)) === true
    )
      return failure("profile-not-local");
    const existingBinding =
      existing === undefined ? undefined : options.modelBindings.get(String(existing.contextId));
    const identityMatches =
      existingBinding !== undefined &&
      String(existingBinding.modelId) === String(options.modelId) &&
      sameToolActionAuthority(existingBinding.authority, authority);
    const contextApproved = identityMatches && existingBinding?.approval !== "pending";
    // A remembered origin grant stands in for the prompt when the context
    // itself is new: "always allow" answered an open for this origin before.
    // An existing context still asks when its binding no longer matches —
    // the remembered grant covers the page, not a new model driving it.
    const remembered =
      (existing === undefined || (identityMatches && existingBinding?.approval === "pending")) &&
      options.approvals?.isRemembered?.(origin, profile) === true;
    // A Private page needs no site approval at any level; a page in a
    // signed-in profile keeps its own at every level.
    const needsNoSiteApproval = profile === undefined;
    if ((existing === undefined || !contextApproved) && !remembered && !needsNoSiteApproval) {
      if (options.approvals === undefined) return failure("browser-approval-required");
      const approvals = options.approvals;
      // The first navigate's question has no page yet, so only the call's
      // signal withdraws it.
      const outcome = await askWhilePageLives(
        existing === undefined ? undefined : pageHold,
        signal,
        (askSignal) =>
          approvals.request({
            windowId: options.windowId,
            threadId: String(options.threadId),
            authority,
            origin,
            ...(profile === undefined ? {} : { profile }),
            ...(askSignal === undefined ? {} : { signal: askSignal }),
          }),
      );
      if (outcome !== "approved") return failure(`browser-approval-${outcome}`);
      if (signal?.aborted) return failure("tool-interrupted");
      const refreshed = options.resolveAuthority(options.threadId, options.mode);
      if (refreshed === undefined || !sameToolActionAuthority(authority, refreshed)) {
        return failure("browser-authority-stale");
      }
      if (!modelIsCurrent(options)) return failure("browser-model-stale");
      if (existing !== undefined) {
        rememberModelBinding(options.modelBindings, String(existing.contextId), {
          modelId: options.modelId,
          authority: refreshed,
        });
      }
    }
    if ((remembered || needsNoSiteApproval) && existing !== undefined)
      rememberModelBinding(options.modelBindings, String(existing.contextId), {
        modelId: options.modelId,
        authority,
      });
    if (existing === undefined) {
      const created = await options.browser.create({
        windowId: options.windowId,
        threadId: options.threadId,
        action: actionRequest(options, authority),
        policy: {
          ...hostPolicy,
          ...(profile === undefined ? {} : { profile }),
          allowedOrigins: [needsNoSiteApproval ? ANY_BROWSER_ORIGIN : origin],
        },
        ...(options.profileCaller === undefined ? {} : { profileCaller: options.profileCaller }),
      });
      snapshot = created;
      if (created.context?.state === "active") {
        const contextId = String(created.context.contextId);
        rememberModelBinding(options.modelBindings, contextId, {
          modelId: options.modelId,
          authority,
        });
      }
    }
    const context = snapshot.context;
    if (context === undefined || context.state !== "active") return browserToolResult(snapshot);
    const contextId = String(context.contextId);
    const binding = options.modelBindings.get(contextId);
    const bindingMatches =
      binding !== undefined &&
      binding.approval !== "pending" &&
      String(binding.modelId) === String(options.modelId) &&
      sameToolActionAuthority(binding.authority, authority);
    if (!bindingMatches && existing !== undefined) {
      if (options.approvals === undefined) return failure("browser-approval-required");
      const approvals = options.approvals;
      const outcome = await askWhilePageLives(pageHold, signal, (askSignal) =>
        approvals.request({
          windowId: options.windowId,
          threadId: String(options.threadId),
          authority,
          origin,
          ...(profile === undefined ? {} : { profile }),
          ...(askSignal === undefined ? {} : { signal: askSignal }),
        }),
      );
      if (outcome !== "approved") return failure(`browser-approval-${outcome}`);
      if (signal?.aborted) return failure("tool-interrupted");
      const refreshed = options.resolveAuthority(options.threadId, options.mode);
      if (refreshed === undefined || !sameToolActionAuthority(authority, refreshed)) {
        return failure("browser-authority-stale");
      }
      if (!modelIsCurrent(options)) return failure("browser-model-stale");
      rememberModelBinding(options.modelBindings, contextId, {
        modelId: options.modelId,
        authority: refreshed,
      });
    }
    if (input.operation === "status") {
      const current = options.browser.inspectThread(options.windowId, options.threadId);
      const active = current.context?.state === "active" ? current.context : undefined;
      if (active === undefined) {
        return {
          result: {
            open: false,
            status: current.status,
          },
          isError: false,
        };
      }
      let listed: BrowserAutomationSnapshot | undefined;
      if (current.waitingForPerson === undefined) {
        const listRequest = browserToolAction({ operation: "tab-list" }, active);
        if (listRequest !== undefined) {
          listed = await options.browser.act({
            windowId: options.windowId,
            threadId: options.threadId,
            request: listRequest,
            capturedBy: "agent",
          });
        }
      }
      const after =
        listed === undefined
          ? current
          : listed.observation !== undefined
            ? listed
            : options.browser.inspectThread(options.windowId, options.threadId);
      const url = after.observation?.url ?? current.observation?.url;
      const title = after.observation?.title ?? current.observation?.title;
      const viewport = after.observation?.viewport ?? current.observation?.viewport;
      const revision = after.observation?.revision ?? current.observation?.revision;
      const tabs = listed?.observation?.tabs;
      return {
        result: {
          open: true,
          status: after.status,
          ...(active.presentation === undefined ? {} : { presentation: active.presentation }),
          profile: active.policy.profile?.kind ?? "private",
          ...(after.waitingForPerson === undefined
            ? {}
            : { waitingForPerson: after.waitingForPerson }),
          ...(url === undefined ? {} : { url }),
          ...(title === undefined ? {} : { title }),
          ...(viewport === undefined ? {} : { viewport }),
          ...(revision === undefined ? {} : { observationRevision: revision }),
          ...(tabs === undefined ? {} : { tabs }),
        },
        isError: false,
      };
    }
    if (input.operation === "sign-in") {
      const approvals = options.approvals;
      if (approvals === undefined) return failure("browser-approval-required");
      return handBrowserToPerson({
        hold: () =>
          options.browser.holdForPerson?.(options.windowId, options.threadId) ?? (() => undefined),
        ask: () =>
          askWhilePageLives(pageHold, signal, (askSignal) =>
            approvals.request({
              windowId: options.windowId,
              threadId: String(options.threadId),
              authority,
              origin,
              ...(profile === undefined ? {} : { profile }),
              signIn: input.reason === undefined ? {} : { reason: input.reason },
              ...(askSignal === undefined ? {} : { signal: askSignal }),
            }),
          ),
        snapshotAfter: () => runOne({ operation: "snapshot" }, signal, true),
      });
    }
    if (input.operation === "type-secret") {
      const browserSecret = options.browserSecret;
      const typeSecret = options.browser.typeSecret;
      if (browserSecret === undefined || typeSecret === undefined) {
        return failure("browser-secret-unavailable");
      }
      if (existing === undefined) return failure("browser-navigation-required");
      const activeContext = existing;
      const secretOrigin = browserSecretOrigin(activeContext, snapshot.observation?.url);
      if (secretOrigin === undefined) return failure("browser-navigation-required");
      const inspectSecretTarget = options.browser.inspectSecretTarget;
      const approvals = options.approvals;
      return typeBrowserSecret({
        secrets: browserSecret.service,
        caller: browserSecret.caller,
        handle: input.handle,
        origin: secretOrigin,
        requiresApproval: () => !unasked() || browserSecret.strict(),
        ...(inspectSecretTarget === undefined
          ? {}
          : {
              preflight: (secretSignal: AbortSignal, requireCredentialField: boolean) =>
                inspectSecretTarget({
                  windowId: options.windowId,
                  threadId: options.threadId,
                  contextId: activeContext.contextId,
                  ...(input.ref === undefined ? {} : { ref: input.ref }),
                  ...(input.selector === undefined ? {} : { selector: input.selector }),
                  expectedOrigin: secretOrigin,
                  requireCredentialField,
                  ...(input.expectedObservationRevision === undefined
                    ? {}
                    : { expectedObservationRevision: input.expectedObservationRevision }),
                  signal: secretSignal,
                }),
            }),
        ask: (label) => {
          if (approvals === undefined) return Promise.resolve("denied");
          return askWhilePageLives(pageHold, signal, (askSignal) =>
            approvals.request({
              windowId: options.windowId,
              threadId: String(options.threadId),
              authority,
              origin: secretOrigin,
              ...(profile === undefined ? {} : { profile }),
              secretInput: { label },
              ...(askSignal === undefined ? {} : { signal: askSignal }),
            }),
          );
        },
        type: (value, secretSignal, admit, requireCredentialField) =>
          typeSecret({
            windowId: options.windowId,
            threadId: options.threadId,
            contextId: activeContext.contextId,
            ...(input.ref === undefined ? {} : { ref: input.ref }),
            ...(input.selector === undefined ? {} : { selector: input.selector }),
            value,
            ...(input.clear === undefined ? {} : { clear: input.clear }),
            expectedOrigin: secretOrigin,
            requireCredentialField,
            ...(input.expectedObservationRevision === undefined
              ? {}
              : { expectedObservationRevision: input.expectedObservationRevision }),
            takesBack: true,
            admit,
            signal: secretSignal,
          }),
        ...(signal === undefined ? {} : { signal }),
      });
    }
    if (input.operation === "download-save") {
      // A CLI in a terminal is not the person who would be asked, and a
      // restricted or hub-introduced device cannot save downloads here.
      if (options.profileCaller === "terminal-grant") return failure("download-needs-a-person");
      if (isRestrictedPairedDevice(options)) {
        return failure("download-needs-this-computer");
      }
      const approvals = options.approvals;
      const permission =
        input.downloadPermissionId === undefined || profile === undefined
          ? undefined
          : await options.downloadPermission?.({
              permissionId: input.downloadPermissionId,
              profile,
            });
      if (input.downloadPermissionId !== undefined && permission === undefined)
        return failure("download-permission-unavailable");
      // At Full access, and outside Strict, an ordinary save is not asked; a
      // routine's manifest keeps its own review at every level.
      const savesUnasked = unasked() && permission === undefined;
      if (permission === undefined && approvals === undefined && !savesUnasked)
        return failure("browser-approval-required");
      if (options.browser.saveDownload === undefined) return failure("download-unavailable");
      if (signal?.aborted) return failure("tool-interrupted");
      const saved = await options.browser.saveDownload({
        windowId: options.windowId,
        threadId: options.threadId,
        downloadId: input.downloadId,
        workspaceRoot: permission === undefined ? options.uploadRoot?.() : undefined,
        ...(fullAccess && savesUnasked ? { fullAccess: true as const } : {}),
        ...(permission === undefined
          ? signal === undefined
            ? {}
            : { signal }
          : {
              signal:
                signal === undefined
                  ? permission.signal
                  : AbortSignal.any([signal, permission.signal]),
              permissionSignal: permission.signal,
              destination: permission.destination,
              finalAdmission: permission.reserve,
            }),
        ask: async (facts, pageOrigin, pageSignal) =>
          savesUnasked
            ? "approved"
            : permission === undefined
              ? askBrowserTransfer(approvals, {
                  direction: "download",
                  windowId: options.windowId,
                  threadId: String(options.threadId),
                  authority,
                  origin: pageOrigin,
                  profile,
                  workspaceRoot: options.uploadRoot?.(),
                  file: facts,
                  // The page's own end withdraws the question with the call's.
                  signal: pageSignal,
                })
              : permission.inspect(facts, pageOrigin),
      });
      return saved.status === "saved" ? browserDownloadSavedResult(saved) : failure(saved.error);
    }
    if (input.operation === "page-tool-call") {
      const declaredRead = browserToolAction({ operation: "page-tools" }, context);
      if (declaredRead === undefined) return failure("invalid-browser-input");
      const approvals = options.approvals;
      const admitted = await admitBrowserPageToolCall({
        call: input.call,
        pageToolsEnabled: options.browser.pageToolsEnabled,
        // Paying, buying or sending as the person still asks at every level.
        fullAccess: unasked(),
        readDeclared: () =>
          options.browser.act({
            windowId: options.windowId,
            threadId: options.threadId,
            request: declaredRead,
            capturedBy: "agent",
            ...(takesBack ? { takesBack: true as const } : {}),
          }),
        // A CLI in a terminal is not the person who would be asked.
        ask:
          approvals === undefined || options.profileCaller === "terminal-grant"
            ? undefined
            : (tool) =>
                askWhilePageLives(pageHold, signal, (askSignal) =>
                  approvals.request({
                    windowId: options.windowId,
                    threadId: String(options.threadId),
                    authority,
                    origin,
                    ...(profile === undefined ? {} : { profile }),
                    pageTool: {
                      name: tool.name,
                      arguments: browserPageToolCallArguments(input.call),
                    },
                    ...(askSignal === undefined ? {} : { signal: askSignal }),
                  }),
                ),
      });
      if (admitted.status === "refused") return admitted.answer;
      if (signal?.aborted) return failure("tool-interrupted");
      if (admitted.asked) {
        const refreshed = options.resolveAuthority(options.threadId, options.mode);
        if (refreshed === undefined || !sameToolActionAuthority(authority, refreshed)) {
          return failure("browser-authority-stale");
        }
        if (!modelIsCurrent(options)) return failure("browser-model-stale");
      }
    }
    const request = browserToolAction(input, context);
    if (request === undefined) return failure("invalid-browser-input");
    if (signal?.aborted) return failure("tool-interrupted");
    let uploadFiles: ReadonlyArray<string> | undefined;
    let releaseUpload: (() => Promise<void>) | undefined;
    let uploadSignal: AbortSignal | undefined;
    let uploadIsCurrent: (() => boolean) | undefined;
    if (input.operation === "upload") {
      // A CLI in a terminal is not the person who would be asked.
      if (options.profileCaller === "terminal-grant") return failure("upload-needs-a-person");
      const approvals = options.approvals;
      const permission =
        input.uploadPermissionId === undefined || profile === undefined
          ? undefined
          : options.uploadPermission?.({
              permissionId: input.uploadPermissionId,
              profile,
              origin,
              files: input.files,
            });
      if (input.uploadPermissionId !== undefined && permission === undefined)
        return failure("upload-permission-required");
      // At Full access, and outside Strict, an ordinary upload is not asked;
      // the path checks in the admission below hold at every level, and a
      // routine's manifest keeps its own review.
      const uploadsUnasked = unasked() && permission === undefined;
      if (approvals === undefined && !uploadsUnasked) return failure("browser-approval-required");
      uploadSignal = permission?.signal;
      uploadIsCurrent = permission?.isCurrent;
      const admitted = await admitBrowserUpload({
        workspaceRoot: permission?.workspaceRoot ?? options.uploadRoot?.(),
        files: input.files,
        // A routine's manifest keeps the default limit it was reviewed under.
        ...(permission !== undefined || options.uploadFileLimitBytes === undefined
          ? {}
          : { maxFileBytes: options.uploadFileLimitBytes() }),
        ...(permission !== undefined || options.uploadFileCountLimit === undefined
          ? {}
          : { maxFiles: options.uploadFileCountLimit() }),
        ask: async (files) => {
          if (permission !== undefined) return permission.approve(files);
          if (uploadsUnasked) return "approved" as const;
          // Withdrawn with its page, as a download question is; otherwise
          // the turn stays parked and the admitted copies are kept.
          return askWhilePageLives(pageHold, signal, (askSignal) =>
            askBrowserTransfer(approvals, {
              direction: "upload",
              windowId: options.windowId,
              threadId: String(options.threadId),
              authority,
              origin,
              profile,
              workspaceRoot: options.uploadRoot?.(),
              files,
              signal: askSignal,
            }),
          );
        },
      });
      if (admitted.status === "refused") return failure(admitted.reason);
      uploadFiles = admitted.paths;
      releaseUpload = admitted.release;
    }
    if (releaseUpload !== undefined) {
      const refreshed = options.resolveAuthority(options.threadId, options.mode);
      const refusal = signal?.aborted
        ? "tool-interrupted"
        : refreshed === undefined || !sameToolActionAuthority(authority, refreshed)
          ? "browser-authority-stale"
          : !modelIsCurrent(options)
            ? "browser-model-stale"
            : undefined;
      if (refusal !== undefined) {
        await releaseUpload();
        return failure(refusal);
      }
    }
    // An approval or an upload question may have waited while the agent
    // handed the page to the person; the page is theirs until they answer.
    const heldNow = options.browser.inspectThread(
      options.windowId,
      options.threadId,
    ).waitingForPerson;
    if (heldNow !== undefined && !stopsRecording) {
      await releaseUpload?.();
      return heldForPersonAnswer(heldNow);
    }
    // The page reads an uploaded file when its form is sent, which can be a
    // later action, so the service keeps the copies until the page closes.
    const acted = await options.browser.act({
      windowId: options.windowId,
      ...(takesBack ? { takesBack: true as const } : {}),
      // The service refuses a context that is another thread's, even when the
      // two threads share a Project and so an authority.
      threadId: options.threadId,
      request,
      capturedBy: "agent",
      refuseStaleRevision: true,
      // Downloads are held only for a turn the host's person drives (a local
      // window or Full person-paired device) with a workspace to save into,
      // where the question about saving one can be answered.
      ...(options.profileCaller === "terminal-grant" ||
      isRestrictedPairedDevice(options) ||
      (options.uploadRoot?.() === undefined && options.downloadPermission === undefined)
        ? {}
        : { holdDownloads: true, ...(fullAccess ? { fullAccess: true as const } : {}) }),
      ...(uploadFiles === undefined ? {} : { uploadFiles }),
      ...(uploadSignal === undefined ? {} : { uploadSignal }),
      ...(uploadIsCurrent === undefined ? {} : { uploadIsCurrent }),
      ...(releaseUpload === undefined ? {} : { releaseUpload }),
    });
    if (signal?.aborted) return failure("tool-interrupted");
    const heldInQueue = heldWhileQueued(acted);
    if (heldInQueue !== undefined) return heldForPersonAnswer(heldInQueue);
    if (!modelIsCurrent(options)) return failure("browser-model-stale");
    if (
      input.operation === "screenshot" &&
      acted.failure === undefined &&
      browserToolImage(acted.observation?.screenshotDataUrl) === undefined
    ) {
      return failure("browser-screenshot-unavailable");
    }
    // A routine's manifest names its own destination, so only an ordinary
    // turn's downloads land without a second call.
    const saveDownload = options.browser.saveDownload;
    const landsIn = options.uploadRoot?.();
    const arrived =
      fullAccess &&
      saveDownload !== undefined &&
      landsIn !== undefined &&
      options.downloadPermission === undefined &&
      !isRestrictedPairedDevice(options)
        ? await landHeldDownloads(acted, (downloadId) =>
            saveDownload({
              windowId: options.windowId,
              threadId: options.threadId,
              downloadId,
              workspaceRoot: landsIn,
              fullAccess: true,
              ...(signal === undefined ? {} : { signal }),
              ask: () => Promise.resolve("approved" as const),
            }),
          )
        : { snapshot: acted, landed: [] };
    return browserToolResult(
      afterSignIn &&
        arrived.snapshot.failure?.category === "policy-denied" &&
        arrived.snapshot.failure.reason === "origin-not-approved"
        ? { ...arrived.snapshot, failure: browserSignInOriginRefusal() }
        : arrived.snapshot,
      browserToolWantsScreenshot(input),
      arrived.landed,
    );
  };
  const activeContextId = (): string | undefined => {
    const context = options.browser.inspectThread(options.windowId, options.threadId).context;
    return context?.state === "active" ? String(context.contextId) : undefined;
  };
  const refsOfLatestSnapshot = (): BrowserFlowRefs =>
    options.browser.snapshotRefs?.(options.windowId, options.threadId) ?? [];
  // Every operation of the agent goes through here, so a flow records what ran
  // and a replay runs each step exactly as a call of its own would.
  const runRecorded = (
    step: Exclude<BrowserToolInput, { readonly operation: "steps" }>,
    signal: AbortSignal | undefined,
    replaying = false,
  ): Promise<BrowserToolAnswer> =>
    runRecordingFlow({
      step,
      flows: options.browser.snapshotRefs === undefined ? undefined : options.flows,
      refs: refsOfLatestSnapshot,
      contextId: activeContextId,
      run: () => runOne(step, signal, false, replaying),
    });
  const runFlow = async (
    input: Extract<
      BrowserToolInput,
      { readonly operation: "flow-save" | "flow-list" | "flow-run" }
    >,
    signal: AbortSignal | undefined,
  ): Promise<BrowserToolAnswer> => {
    const flows = options.flows;
    if (flows === undefined || options.browser.snapshotRefs === undefined) {
      return failure("browser-flows-unavailable");
    }
    const authority = options.resolveAuthority(options.threadId, options.mode);
    if (authority === undefined) return failure("browser-authority-unavailable");
    if (initialAuthority !== undefined && !sameToolActionAuthority(initialAuthority, authority)) {
      return failure("browser-authority-stale");
    }
    if (!modelIsCurrent(options)) return failure("browser-model-stale");
    if (planNow() && browserOperationRefusedInPlan(input.operation)) {
      return failure("plan-mode-read-only");
    }
    return runBrowserFlowOperation(input, {
      flows,
      projectId: authority.projectId,
      caller: flows.caller(options.windowId),
      actor: () => browserFlowAgentActor(authority, String(options.threadId)),
      contextId: activeContextId,
      refs: refsOfLatestSnapshot,
      run: (step) => runRecorded(step, signal, true),
    });
  };
  const tools: AppManagedToolSet = {
    definitions,
    execute: async ({ inputJson, name, signal }) => {
      if (name !== BROWSER_TOOL_NAME || definitions.length === 0) {
        return failure("tool-unavailable");
      }
      if (signal?.aborted) return failure("tool-interrupted");
      const parsed = parseBrowserToolInputDetailed(inputJson, {
        allowProfile: options.allowProfile !== false,
        allowUploadPermission: options.uploadPermission !== undefined,
        allowDownloadPermission: options.downloadPermission !== undefined,
      });
      if (!parsed.ok) return failure("invalid-browser-input", parsed.message);
      const input = parsed.input;
      // The stop runs without the turn's signal, so a turn that ends mid-call
      // still ends its recording and keeps what was recorded, in Plan too.
      const record = (operation: BrowserToolRecordingOperation) =>
        runOne({ operation }, operation === "record-start" ? signal : undefined);
      if (isBrowserToolRecordingInput(input)) {
        return record(input.operation);
      }
      if (isBrowserToolFlowInput(input)) {
        // A flow's steps are one sequence, recording starts and stops
        // included, so an approval after an earlier step ran is not marked
        // replay-safe for the whole call.
        // A recorded replay is refused in Plan before its recording starts:
        // the replay acts, so nothing would be kept but a page left as it was.
        if (input.operation === "flow-run" && input.record === true && planNow()) {
          return failure("plan-mode-read-only");
        }
        return input.operation === "flow-run"
          ? input.record === true
            ? inBrowserOperationSequence(() =>
                runRecordedBrowserCall(() => runFlow(input, signal), record),
              )
            : inBrowserOperationSequence(() => runFlow(input, signal))
          : runFlow(input, signal);
      }
      if (input.operation === "steps") {
        const batch = () => runBrowserToolSteps(input.steps, (step) => runRecorded(step, signal));
        return input.record === true
          ? inBrowserOperationSequence(() => runRecordedBrowserCall(batch, record))
          : inBrowserOperationSequence(batch);
      }
      return runRecorded(input, signal);
    },
  };
  return withToolFamilyHelp(tools, browserToolHelp(options.browser.pageToolsEnabled));
}

/**
 * Who may be asked to sign in: a person at a window of this computer. A
 * routine, a subagent, a terminal CLI, and a paired device have no one there,
 * or no one who can see the page.
 */
function isRestrictedPairedDevice(options: BrowserAppManagedToolsOptions): boolean {
  return options.approvals?.isRestrictedDevice !== undefined
    ? options.approvals.isRestrictedDevice(options.windowId)
    : options.approvals?.isPairedDevice?.(options.windowId) === true;
}

function signInRefusal(options: BrowserAppManagedToolsOptions): string | undefined {
  if (options.profileCaller === "terminal-grant") return "sign-in-needs-a-person";
  if (options.approvals?.isUnattendedScope?.(options.windowId) === true) {
    return "sign-in-needs-a-person";
  }
  if (isRestrictedPairedDevice(options)) {
    return "sign-in-needs-this-computer";
  }
  return undefined;
}

/** The stored profile a `profile` argument names for this thread, if it has one. */
function requestedProfile(
  choice: BrowserProfileChoice,
  authority: ToolActionAuthority,
): StoredBrowserProfile | undefined {
  return storedBrowserProfile(browserProfileFromChoice(choice, authority.projectId));
}

function modelIsCurrent(options: BrowserAppManagedToolsOptions): boolean {
  const current = options.resolveModelId(options.threadId, options.mode);
  return current !== undefined && String(current) === String(options.modelId);
}

const MAX_BROWSER_MODEL_BINDINGS = 256;

export function rememberModelBinding(
  bindings: Map<string, BrowserModelBinding>,
  contextId: string,
  binding: BrowserModelBinding,
): void {
  if (!bindings.has(contextId) && bindings.size >= MAX_BROWSER_MODEL_BINDINGS) {
    const oldest = bindings.keys().next().value;
    if (oldest !== undefined) bindings.delete(oldest);
  }
  bindings.set(contextId, binding);
}

function actionRequest(
  options: BrowserAppManagedToolsOptions,
  authority: ToolActionAuthority,
): ToolActionRequest {
  return {
    actionId: options.uuid() as ToolActionRequest["actionId"],
    correlationId: options.uuid() as ToolActionRequest["correlationId"],
    capability: { id: "browser-automation" as ToolActionRequest["capability"]["id"], version: 1 },
    authority,
    intent: "Operate the thread-owned isolated browser.",
    approval: { kind: "not-required" },
  };
}

function failure(reason: string, message?: string) {
  return {
    result: message === undefined ? { error: reason } : { error: reason, message },
    isError: true,
  };
}
