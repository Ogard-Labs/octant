import {
  MAX_BROWSER_FIND_TEXT,
  type BrowserSurfaceFindRequest,
  type CodeCheckoutOpenRequest,
  type CodeExternalEditorRequest,
  type TerminalPathOpenOutcome,
  type TerminalPathOpenRequest,
} from "@octant/contracts/desktop-bridge";
import type { OpenInApplicationId } from "@octant/contracts/shell";

/**
 * The contextBridge channel map and the request decodes the desktop's own
 * processes share. The renderer never names a channel — the bridge methods
 * do — so this stays inside apps/desktop: the main process and the sandboxed
 * preload both import it, and the preload may not import a runtime package
 * (its type imports from @octant/contracts are erased at build time).
 */
export const DESKTOP_IPC_CHANNELS = {
  nativeMenu: "octant:menu:popup",
  menuBarOpenThread: "octant:menu:open-thread",
  menuBarTask: "octant:menu:task",
  showMenuBarWindow: "octant:menu:show-window",
  attentionBadge: "octant:attention:badge",
  attentionNotify: "octant:attention:notify",
  browserHumanPresentation: "octant:browser:human-presentation",
  browserSurfaceAttach: "octant:browser-surface:attach",
  browserSurfaceBounds: "octant:browser-surface:bounds",
  browserSurfaceCommand: "octant:browser-surface:command",
  browserSurfaceFind: "octant:browser-surface:find",
  browserSurfaceFindEvent: "octant:browser-surface:find-event",
  browserSurfaceZoom: "octant:browser-surface:zoom",
  browserSurfacePoint: "octant:browser-surface:point",
  browserSurfaceDetach: "octant:browser-surface:detach",
  browserSurfacePreview: "octant:browser-surface:preview",
  browserSurfaceTabIcons: "octant:browser-surface:tab-icons",
  browserSurfaceOpenExternal: "octant:browser-surface:open-external",
  browserSurfaceState: "octant:browser-surface:state",
  browserAppShortcut: "octant:browser-surface:app-shortcut",
  browserSurfaceTab: "octant:browser-surface:tab",
  browserExtensionPopupOpen: "octant:browser-extension-popup:open",
  browserExtensionPopupClose: "octant:browser-extension-popup:close",
  browserExtensionTabs: "octant:browser-extension-tabs",
  browserExtensionActionClicked: "octant:browser-extension-action-clicked",
  canvasPrototypeSurface: "octant:canvas:prototype-surface:prepare",
  canvasPrototypeOpen: "octant:canvas:prototype:open",
  canvasPrototypeInput: "octant:canvas:prototype:input",
  canvasPrototypeResize: "octant:canvas:prototype:resize",
  canvasPrototypeClose: "octant:canvas:prototype:close",
  canvasPrototypeDrawn: "octant:canvas:prototype:drawn",
  canvasPrototypeAppResult: "octant:canvas:prototype:app-result",
  canvasPrototypeEvent: "octant:canvas:prototype:event",
  appUpdateState: "octant:app-update:state",
  appUpdateCheck: "octant:app-update:check",
  appUpdateDownload: "octant:app-update:download",
  appUpdateInstall: "octant:app-update:install",
  appUpdateAutomatic: "octant:app-update:automatic",
  backgroundHostState: "octant:background-host:state",
  backgroundHostChange: "octant:background-host:change",
  dataFolderState: "octant:data-folder:state",
  dataFolderChoose: "octant:data-folder:choose",
  dataFolderMove: "octant:data-folder:move",
  dataFolderCancelMove: "octant:data-folder:cancel-move",
  dataFolderTrashPrevious: "octant:data-folder:trash-previous",
  revealDataFolder: "octant:data-folder:reveal",
  backupRestoreState: "octant:backup-restore:state",
  backupRestore: "octant:backup-restore:run",
  keepAwakeStatus: "octant:keep-awake:status",
  keepAwakeRefresh: "octant:keep-awake:refresh",
  computerUseStatus: "octant:computer-use:status",
  computerUseTest: "octant:computer-use:test",
  computerUsePermissions: "octant:computer-use:permissions",
  computerUsePermissionSettings: "octant:computer-use:permission-settings",
  computerUseCheckUpdates: "octant:computer-use:check-updates",
  managedToolsStatus: "octant:managed-tools:status",
  managedToolsCheckUpdates: "octant:managed-tools:check-updates",
  managedToolsConfigure: "octant:managed-tools:configure",
  appUpdateRing: "octant:app-update:ring",
  appUpdateWhatsNew: "octant:app-update:whats-new",
  appUpdateWhatsNewAck: "octant:app-update:whats-new-ack",
  nightlyInstallState: "octant:nightly-install:state",
  nightlyInstall: "octant:nightly-install:install",
  nightlyInstallOpen: "octant:nightly-install:open",
  nightlyInstallRemove: "octant:nightly-install:remove",
  nightlyDataState: "octant:nightly-data:state",
  nightlyDataChoose: "octant:nightly-data:choose",
  nightlyDataRemove: "octant:nightly-data:remove",
  nightlyDataRelaunch: "octant:nightly-data:relaunch",
  nightlyDataImportPreview: "octant:nightly-data:import-preview",
  nightlyDataImport: "octant:nightly-data:import",
  approvalSurfacePalette: "octant:window:approval-surface-palette",
  clearProviderCredential: "octant:provider-credential:clear",
  desktopDeepLink: "octant:code:deep-link",
  close: "octant:window:close",
  projectWindowCapability: "octant:window:project-capability",
  windowStartup: "octant:window:startup",
  worktreeFrontendReady: "octant:window:worktree-ready",
  maximizeOrRestore: "octant:window:maximize-or-restore",
  minimize: "octant:window:minimize",
  openCodeExternalEditor: "octant:code:open-external-editor",
  listOpenInApplications: "octant:code:list-open-in-applications",
  openCodeCheckoutInApplication: "octant:code:open-checkout-in-application",
  openTerminalPathInApplication: "octant:terminal:open-path-in-application",
  openInNewWindow: "octant:window:open-project",
  openSettings: "octant:menu:open-settings",
  viewMenuCommand: "octant:menu:view-command",
  viewMenuShortcuts: "octant:menu:view-shortcuts",
  quitShortcutHint: "octant:menu:quit-shortcut-hint",
  quitShortcutSecondPress: "octant:menu:quit-shortcut-second-press",
  requestQuit: "octant:app:request-quit",
  filesCloseRequest: "octant:files-close:request",
  filesCloseReply: "octant:files-close:reply",
  windowAskRequest: "octant:window-ask:request",
  windowAskReply: "octant:window-ask:reply",
  previewHandoff: "octant:preview:handoff",
  requestCodeOperationApproval: "octant:code:request-operation-approval",
  updateCodeOperationApprovalAnchor: "octant:code:update-operation-approval-anchor",
  cancelCodeOperationApproval: "octant:code:cancel-operation-approval",
  setRendererOverlayOpen: "octant:window:renderer-overlay-open",
  startNewAgent: "octant:menu:start-new-agent",
  providerCredentialStatus: "octant:provider-credential:status",
  resetBounds: "octant:window:reset-bounds",
  selectProjectRoot: "octant:project:select-root",
  selectLocalPluginFolder: "octant:extensions:select-local-plugin-folder",
  selectSkillFolder: "octant:extensions:select-skill-folder",
  selectStorageFolder: "octant:storage:select-folder",
  selectWorktreeFolder: "octant:code:select-worktree-folder",
  selectRuntimeBinary: "octant:providers:select-runtime-binary",
  saveSupportBundle: "octant:diagnostics:save-support-bundle",
  downloadThreadVideoArchive: "octant:thread-export:download-video-archive",
  saveBrowserProofScreenshots: "octant:browser:save-proof-screenshots",
  writeBrowserProofScreenshot: "octant:browser:write-proof-screenshot",
  windowCaptureList: "octant:window-capture:list",
  windowCapturePermission: "octant:window-capture:permission",
  windowCaptureTake: "octant:window-capture:take",
  openFullDiskAccessSettings: "octant:system-settings:full-disk-access",
  revealAppInFinder: "octant:app:reveal-in-finder",
  setProviderCredential: "octant:provider-credential:set",
  listProviderApiKeys: "octant:provider-api-key:list",
  addProviderApiKey: "octant:provider-api-key:add",
  renameProviderApiKey: "octant:provider-api-key:rename",
  replaceProviderApiKey: "octant:provider-api-key:replace",
  removeProviderApiKey: "octant:provider-api-key:remove",
  setActiveProviderApiKey: "octant:provider-api-key:set-active",
  moveProviderApiKey: "octant:provider-api-key:move",
  hostCapabilities: "octant:window:host-capabilities",
  resolvedMaterial: "octant:window:resolved-material",
  windowFullScreen: "octant:window:full-screen",
  windowActive: "octant:window:active",
  resolvedSidebarVibrancy: "octant:window:resolved-sidebar-vibrancy",
  resolvedGlassRefusal: "octant:window:resolved-glass-refusal",
  sidebarMaterialPreference: "octant:window:sidebar-material-preference",
  sidebarVibrancyMode: "octant:window:sidebar-vibrancy-mode",
  privateListenerStatus: "octant:private-listener:status",
  privateListenerEnable: "octant:private-listener:enable",
  privateListenerDisable: "octant:private-listener:disable",
  privateListenerRestart: "octant:private-listener:restart",
  remotePairingTicket: "octant:remote-device:pairing-ticket",
  remotePairingRequests: "octant:remote-device:pairing-requests",
  remotePairingApprove: "octant:remote-device:pairing-approve",
  remotePairingDeny: "octant:remote-device:pairing-deny",
  remoteDeviceInventory: "octant:remote-device:inventory",
  remoteDeviceRename: "octant:remote-device:rename",
  remoteDeviceRevoke: "octant:remote-device:revoke",
  remoteDeviceRevokeAll: "octant:remote-device:revoke-all",
  remoteDeviceReconcileExpired: "octant:remote-device:reconcile-expired",
  remoteDeviceAccessLevel: "octant:remote-device:access-level",
  remoteAccessPauseRead: "octant:remote-device:access-pause-read",
  remoteAccessPauseSet: "octant:remote-device:access-pause-set",
  undoAccessChangeNotice: "octant:remote-device:undo-access-change-notice",
  hubAdministrationRequest: "octant:hub-administration:request",
  agentAccessRequest: "octant:agent-access:request",
  providerDeviceSignIn: "octant:provider-device-sign-in:request",
  remoteHostIdentityStatus: "octant:remote-host-identity:status",
  remoteHostIdentityRotate: "octant:remote-host-identity:rotate",
  remoteHostIdentityRecover: "octant:remote-host-identity:recover",
  pairedComputerPair: "octant:paired-computers:pair",
  pairedComputerList: "octant:paired-computers:list",
  pairedComputerForget: "octant:paired-computers:forget",
  pairedComputerSettle: "octant:paired-computers:settle",
  pairedComputerRequest: "octant:paired-computers:request",
  pairedComputerAddThroughConnect: "octant:paired-computers:add-through-connect",
  pairedComputerRouteOrder: "octant:paired-computers:route-order",
  pairedComputerDiscover: "octant:paired-computers:discover",
  localEnvironment: "octant:desktop:local-environment",
  pairedComputerRelaySign: "octant:paired-computers:relay-sign",
  pairedComputerRelaySigned: "octant:paired-computers:relay-signed",
  pairedBrowserChunk: "octant:paired-computers:browser-chunk",
  remoteServerPreview: "octant:remote-server-page:preview",
  sshHostSessionBrowserOpen: "octant:ssh-host-session-browser:open",
  sshHostSessionBrowserClose: "octant:ssh-host-session-browser:close",
  remoteServerPageOpen: "octant:remote-server-page:open",
  remoteServerPageSign: "octant:remote-server-page:sign",
  remoteServerPageSigned: "octant:remote-server-page:signed",
  remoteServerPageForgetHost: "octant:remote-server-page:forget-host",
  remotePortForwardOpen: "octant:remote-port-forward:open",
  remotePortForwardClose: "octant:remote-port-forward:close",
} as const;

/**
 * The Files close exchange between a desktop window and its renderer. The
 * request carries only a request id and a kind — a `check` asks the renderer
 * whether its unsaved Files drafts allow closing; a `release` frees the lock
 * an `allow` put on the document. Nothing about a file crosses the bridge.
 */
export interface FilesCloseRequestPayload {
  readonly requestId: number;
  readonly kind: "check" | "check-frontend" | "release";
}

export interface FilesCloseReplyPayload {
  readonly requestId: number;
  readonly answer: "checking" | "prompting" | "allow" | "allow-with-drafts" | "cancel";
}

/** Decodes the Files close request at the boundary it enters; anything else is refused. */
export function decodeFilesCloseRequest(value: unknown): FilesCloseRequestPayload | undefined {
  if (!isRecord(value)) return undefined;
  const { requestId, kind } = value;
  if (
    typeof requestId !== "number" ||
    !Number.isSafeInteger(requestId) ||
    requestId < 1 ||
    (kind !== "check" && kind !== "check-frontend" && kind !== "release")
  )
    return undefined;
  return { requestId, kind };
}

/** Decodes the renderer's Files close reply; anything else is ignored, never trusted. */
export function decodeFilesCloseReply(value: unknown): FilesCloseReplyPayload | undefined {
  if (!isRecord(value)) return undefined;
  const { requestId, answer } = value;
  if (
    typeof requestId !== "number" ||
    !Number.isSafeInteger(requestId) ||
    requestId < 1 ||
    (answer !== "checking" &&
      answer !== "prompting" &&
      answer !== "allow" &&
      answer !== "allow-with-drafts" &&
      answer !== "cancel")
  )
    return undefined;
  return { requestId, answer };
}

/**
 * The host asking one window's renderer to show something and, for a dialog,
 * to report which button the person chose. The request carries the finished
 * copy, so the sentences are the same ones the native fallback shows.
 * `dismiss` takes back a dialog the host no longer needs answered.
 */
export interface WindowAskDialogCopy {
  readonly title: string;
  readonly message: string;
  readonly detail: string;
  /** Button labels in native order: the Cancel answer sits at `cancelId`. */
  readonly buttons: ReadonlyArray<string>;
  readonly cancelId: number;
}

/** A notice for the window's own notice stack; `shown` is its only answer. */
export interface WindowAskNoticeCopy {
  readonly title: string;
  readonly detail: string;
  readonly tone: "neutral" | "success" | "warning" | "danger";
}

export type WindowAskRequestPayload =
  | {
      readonly requestId: number;
      readonly kind: "dialog";
      readonly dialog: WindowAskDialogCopy;
    }
  | {
      readonly requestId: number;
      readonly kind: "notice";
      readonly notice: WindowAskNoticeCopy;
    }
  | { readonly requestId: number; readonly kind: "dismiss" };

export type WindowAskReplyPayload =
  | { readonly requestId: number; readonly answer: "shown" }
  | { readonly requestId: number; readonly answer: "choice"; readonly index: number };

const MAX_WINDOW_ASK_TEXT = 2_000;
const MAX_WINDOW_ASK_BUTTONS = 4;

function isRequestId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

/** Decodes the host's window question at the boundary it enters; anything else is refused. */
export function decodeWindowAskRequest(value: unknown): WindowAskRequestPayload | undefined {
  if (!isRecord(value) || !isRequestId(value.requestId)) return undefined;
  const requestId = value.requestId;
  if (value.kind === "dismiss") return { requestId, kind: "dismiss" };
  if (value.kind === "notice") {
    if (!isRecord(value.notice)) return undefined;
    const { title, detail, tone } = value.notice;
    if (
      typeof title !== "string" ||
      typeof detail !== "string" ||
      title.length === 0 ||
      title.length > MAX_WINDOW_ASK_TEXT ||
      detail.length > MAX_WINDOW_ASK_TEXT ||
      (tone !== "neutral" && tone !== "success" && tone !== "warning" && tone !== "danger")
    )
      return undefined;
    return { requestId, kind: "notice", notice: { title, detail, tone } };
  }
  if (value.kind !== "dialog" || !isRecord(value.dialog)) return undefined;
  const { title, message, detail, buttons, cancelId } = value.dialog;
  if (
    typeof title !== "string" ||
    typeof message !== "string" ||
    typeof detail !== "string" ||
    title.length > MAX_WINDOW_ASK_TEXT ||
    message.length > MAX_WINDOW_ASK_TEXT ||
    detail.length > MAX_WINDOW_ASK_TEXT ||
    !Array.isArray(buttons) ||
    buttons.length < 2 ||
    buttons.length > MAX_WINDOW_ASK_BUTTONS ||
    !buttons.every(
      (label) => typeof label === "string" && label.length > 0 && label.length <= 200,
    ) ||
    typeof cancelId !== "number" ||
    !Number.isSafeInteger(cancelId) ||
    cancelId < 0 ||
    cancelId >= buttons.length
  )
    return undefined;
  return {
    requestId,
    kind: "dialog",
    dialog: { title, message, detail, buttons: buttons as ReadonlyArray<string>, cancelId },
  };
}

/** Decodes the renderer's window question reply; anything else is ignored, never trusted. */
export function decodeWindowAskReply(value: unknown): WindowAskReplyPayload | undefined {
  if (!isRecord(value) || !isRequestId(value.requestId)) return undefined;
  const requestId = value.requestId;
  if (value.answer === "shown") return { requestId, answer: "shown" };
  if (
    value.answer === "choice" &&
    typeof value.index === "number" &&
    Number.isSafeInteger(value.index) &&
    value.index >= 0 &&
    value.index < MAX_WINDOW_ASK_BUTTONS
  )
    return { requestId, answer: "choice", index: value.index };
  return undefined;
}

/** The most a renderer may hand the host as a provider credential. */
export const MAX_PROVIDER_CREDENTIAL_BYTES = 12 * 1_024;

/**
 * Marks a message the main process wrote from its own advice table for a
 * keyring that would not take a key. The preload hands the window the sentence
 * after the marker and nothing else a store said, and the window shows only
 * sentences it recognises from the same table.
 */
export const KEYRING_ADVICE_MARKER = "keyring-advice: ";

/**
 * What Nightly says when its matching Octant does not broker a flow the window
 * asks for: the host's feature list lacks it, or the window has no main-only
 * token. Nightly refuses before any dialog opens or any host route is called.
 * The preload passes exactly this sentence to the window, never another
 * main-process message.
 */
export const NEEDS_NEWER_OCTANT =
  "Needs a newer Octant. Update Octant to use this in Octant Nightly.";

/** Provider instance ids as the bridge accepts them: a plain UUID, any version bits. */
export const PROVIDER_INSTANCE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const OPEN_IN_APPLICATION_IDS: ReadonlySet<string> = new Set([
  "vscode",
  "cursor",
  "zed",
  "finder",
  "terminal",
  "ghostty",
  "xcode",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface SshHostSessionBrowserRequest {
  readonly attachmentId: string;
  readonly port: number;
  readonly launchToken: string;
}

/** Both IPC ends reject extra fields. The main process checks the canonical token too. */
export function sshHostSessionBrowserRequest(
  value: unknown,
): SshHostSessionBrowserRequest | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ["attachmentId", "port", "launchToken"])) return;
  const { attachmentId, port, launchToken } = value;
  if (
    typeof attachmentId !== "string" ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(attachmentId) ||
    typeof port !== "number" ||
    !Number.isSafeInteger(port) ||
    port < 1 ||
    port > 65535 ||
    port === 80 ||
    typeof launchToken !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(launchToken)
  )
    return;
  return { attachmentId, port, launchToken };
}

function requireBridgeUuid(value: unknown): string {
  if (typeof value !== "string" || !PROVIDER_INSTANCE_ID_PATTERN.test(value)) {
    throw new TypeError("Invalid external editor request.");
  }
  return value;
}

function requireBridgePositiveInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new TypeError("Invalid external editor request.");
  }
  return value;
}

/**
 * Decodes the external-editor request at the process boundary it enters. The
 * server route re-validates the same shape with the same rules; the decode
 * here keeps a malformed renderer payload from crossing the bridge at all.
 */
export function decodeCodeExternalEditorRequest(value: unknown): CodeExternalEditorRequest {
  if (!isRecord(value)) {
    throw new TypeError("Invalid external editor request.");
  }
  const keys = Object.keys(value).sort().join("\0");
  const baseKeys = ["threadId", "checkoutId", "fileId", "line", "column"].sort().join("\0");
  const defaultAppKeys = [
    "threadId",
    "checkoutId",
    "fileId",
    "line",
    "column",
    "defaultApplication",
  ]
    .sort()
    .join("\0");
  if (keys !== baseKeys && keys !== defaultAppKeys) {
    throw new TypeError("Invalid external editor request.");
  }
  let defaultApplication: boolean | undefined;
  if ("defaultApplication" in value) {
    if (typeof value.defaultApplication !== "boolean") {
      throw new TypeError("Invalid external editor request.");
    }
    defaultApplication = value.defaultApplication;
  }
  return {
    threadId: requireBridgeUuid(value.threadId),
    checkoutId: requireBridgeUuid(value.checkoutId),
    fileId: requireBridgeUuid(value.fileId),
    line: requireBridgePositiveInteger(value.line),
    column: requireBridgePositiveInteger(value.column),
    ...(defaultApplication === undefined ? {} : { defaultApplication }),
  };
}

/** Decodes the Open-in request at the process boundary it enters. */
export function decodeCodeCheckoutOpenRequest(value: unknown): CodeCheckoutOpenRequest {
  if (
    !isRecord(value) ||
    Object.keys(value).sort().join("\0") !== ["threadId", "applicationId"].sort().join("\0") ||
    typeof value.applicationId !== "string" ||
    !OPEN_IN_APPLICATION_IDS.has(value.applicationId)
  ) {
    throw new TypeError("Invalid Open in request for this checkout.");
  }
  return {
    threadId: requireBridgeUuid(value.threadId),
    applicationId: value.applicationId as OpenInApplicationId,
  };
}

/** What the main process answered for a printed path; anything else reads as a failure. */
export function decodeTerminalPathOpenOutcome(value: unknown): TerminalPathOpenOutcome {
  if (isRecord(value) && value.status === "opened" && hasExactKeys(value, ["status"]))
    return { status: "opened" };
  if (
    isRecord(value) &&
    value.status === "refused" &&
    hasExactKeys(value, ["status", "reason"]) &&
    (value.reason === "missing" || value.reason === "outside-folder")
  )
    return { status: "refused", reason: value.reason };
  throw new TypeError("Invalid terminal path Open in outcome.");
}

/** A printed path from a window's terminal, to open at its line in an editor. */
export function decodeTerminalPathOpenRequest(value: unknown): TerminalPathOpenRequest {
  if (
    !isRecord(value) ||
    !Object.keys(value).every((key) =>
      ["applicationId", "place", "path", "line", "column"].includes(key),
    ) ||
    typeof value.applicationId !== "string" ||
    !OPEN_IN_APPLICATION_IDS.has(value.applicationId) ||
    typeof value.path !== "string" ||
    value.path === "" ||
    value.path.length > 4_096 ||
    value.path.includes("\0") ||
    !isRecord(value.place) ||
    (value.line !== undefined && !isPositiveLine(value.line)) ||
    (value.column !== undefined && !isPositiveLine(value.column))
  ) {
    throw new TypeError("Invalid terminal path Open in request.");
  }
  const place = value.place;
  const decodedPlace =
    place.kind === "thread.checkout" && hasExactKeys(place, ["kind", "threadId"])
      ? ({ kind: "thread.checkout", threadId: requireBridgeUuid(place.threadId) } as const)
      : place.kind === "project" && hasExactKeys(place, ["kind", "projectId"])
        ? ({ kind: "project", projectId: requireBridgeUuid(place.projectId) } as const)
        : place.kind === "project" && hasExactKeys(place, ["kind", "projectId", "terminalId"])
          ? ({
              kind: "project",
              projectId: requireBridgeUuid(place.projectId),
              terminalId: requireBridgeUuid(place.terminalId),
            } as const)
          : undefined;
  if (decodedPlace === undefined) throw new TypeError("Invalid terminal path Open in request.");
  return {
    applicationId: value.applicationId as OpenInApplicationId,
    place: decodedPlace,
    path: value.path,
    ...(typeof value.line === "number" ? { line: value.line } : {}),
    ...(typeof value.column === "number" ? { column: value.column } : {}),
  };
}

function isPositiveLine(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** One find request from a window for its own Browser page. */
export interface BrowserSurfaceFindIpcRequest {
  readonly contextId: string;
  readonly threadId: string;
  readonly find: BrowserSurfaceFindRequest;
}

function hasExactKeys(value: Record<string, unknown>, keys: ReadonlyArray<string>): boolean {
  return Object.keys(value).sort().join("\0") === [...keys].sort().join("\0");
}

/**
 * Decodes a find request at each process boundary it crosses, the preload
 * and the main process alike: exact keys, and text the find row's own field
 * could have held, so nothing longer ever reaches the page.
 */
export function decodeBrowserSurfaceFindRequest(value: unknown): BrowserSurfaceFindIpcRequest {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["contextId", "threadId", "find"]) ||
    typeof value.contextId !== "string" ||
    typeof value.threadId !== "string" ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(value.contextId) ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(value.threadId) ||
    !isRecord(value.find)
  ) {
    throw new TypeError("Invalid Browser find request.");
  }
  const find = value.find;
  const identity = { contextId: value.contextId, threadId: value.threadId };
  if (find.kind === "stop" && hasExactKeys(find, ["kind"])) {
    return { ...identity, find: { kind: "stop" } };
  }
  if (
    find.kind !== "search" ||
    !hasExactKeys(find, ["kind", "text", "forward", "next"]) ||
    typeof find.text !== "string" ||
    find.text.length === 0 ||
    find.text.length > MAX_BROWSER_FIND_TEXT ||
    typeof find.forward !== "boolean" ||
    typeof find.next !== "boolean"
  ) {
    throw new TypeError("Invalid Browser find request.");
  }
  return {
    ...identity,
    find: { kind: "search", text: find.text, forward: find.forward, next: find.next },
  };
}

/** One zoom step from a window for its own Browser page. */
export interface BrowserSurfaceZoomIpcRequest {
  readonly contextId: string;
  readonly threadId: string;
  readonly zoom: "in" | "out" | "reset";
}

/** Decodes a zoom request at the preload and again in the main process. */
export function decodeBrowserSurfaceZoomRequest(value: unknown): BrowserSurfaceZoomIpcRequest {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["contextId", "threadId", "zoom"]) ||
    typeof value.contextId !== "string" ||
    typeof value.threadId !== "string" ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(value.contextId) ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(value.threadId) ||
    (value.zoom !== "in" && value.zoom !== "out" && value.zoom !== "reset")
  ) {
    throw new TypeError("Invalid Browser zoom request.");
  }
  return { contextId: value.contextId, threadId: value.threadId, zoom: value.zoom };
}
