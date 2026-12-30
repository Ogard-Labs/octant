import { isPreloadFolderRoute } from "./preloadThreadRoutes";
import type {
  HumanBrowserRequest,
  HumanBrowserResult,
} from "@octant/contracts/browser-presentation";
import {
  decodeHumanBrowserIpcRequest,
  decodeHumanBrowserIpcResult,
} from "./browserPresentationIpc";
import type { NativeMenuRequest, NativeMenuOutcome } from "@octant/contracts/shell";
import {
  decodeMenuBarNavigatorStatus,
  decodeMenuBarOpenThread,
  decodeMenuBarRecents,
  decodeMenuBarTask,
  type MenuBarNavigatorStatus,
  type MenuBarOpenThread,
  type MenuBarRecentThread,
  type MenuBarTask,
} from "./menuBarOpenThread";
import {
  decodeBackgroundHostChange,
  decodeBackgroundHostState,
  type BackgroundHostChange,
  type BackgroundHostState,
} from "./backgroundHost";
import { decodeKeepAwakeStatus, type KeepAwakeStatus } from "./keepAwakeStatus";
import {
  decodeDataFolderChoice,
  decodeDataFolderMoveStart,
  decodeDataFolderState,
} from "./dataFolderBridge";
import { decodeBackupRestoreOutcome, decodeBackupRestoreState } from "./backupRestoreBridge";
import { decodePrivateListenerAddresses } from "./privateListenerAddresses";
import {
  validateExtensionPopupRequest,
  type ExtensionPopupRequest,
} from "./browserExtensionPopupRequest";
import type {
  OwnerUnlockChallenge,
  OwnerUnlockKeyOutcome,
  OwnerUnlockRefusal,
} from "./ownerUnlockKeychain";
import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { CodeApprovalId, CodeOperationApprovalRequest } from "@octant/contracts";
import type { CodeOperationApprovalPalette } from "./codeOperationApprovalView";
import type { PreviewHandoffRequest } from "@octant/contracts/previews";
import {
  DESKTOP_IPC_CHANNELS as IPC_CHANNELS,
  KEYRING_ADVICE_MARKER,
  NEEDS_NEWER_OCTANT,
  MAX_PROVIDER_CREDENTIAL_BYTES,
  OPEN_IN_APPLICATION_IDS,
  PROVIDER_INSTANCE_ID_PATTERN,
  decodeBrowserSurfaceFindRequest,
  decodeBrowserSurfaceZoomRequest,
  decodeCodeCheckoutOpenRequest,
  decodeTerminalPathOpenOutcome,
  decodeTerminalPathOpenRequest,
  decodeCodeExternalEditorRequest,
  sshHostSessionBrowserRequest,
  type SshHostSessionBrowserRequest,
  decodeFilesCloseRequest,
  decodeWindowAskRequest,
  type BrowserSurfaceFindIpcRequest,
  type BrowserSurfaceZoomIpcRequest,
  type FilesCloseRequestPayload,
  type WindowAskRequestPayload,
} from "./ipcChannels";
import type {
  AppUpdateInstallOutcome,
  AttentionNotificationRequest,
  BoundProjectType,
  BrowserSurfaceRequest,
  BrowserSurfaceFindEvent,
  BrowserSurfaceState,
  BrowserSurfaceTabCommand,
  BrowserSurfaceTabIcon,
  BrowserSurfaceTabIconsRequest,
  BrowserSurfaceTabState,
  BundledWhatsNew,
  BundledWhatsNewAnnouncement,
  CanvasPrototypeOpenRequest,
  CanvasPrototypeOpenResult,
  CanvasPrototypeSurfacePreparation,
  CanvasPrototypeSurfaceRequest,
  CaptureWindowList,
  CaptureWindowPermissionOutcome,
  CaptureWindowResult,
  CodeCheckoutOpenRequest,
  TerminalPathOpenOutcome,
  TerminalPathOpenRequest,
  CodeExternalEditorRequest,
  CodeOperationApprovalAnchor,
  DiscoverComputersOutcome,
  ForgetPairedComputerOutcome,
  HostCapabilities,
  OpenInApplicationDescriptor,
  PairedComputer,
  PairedComputerAnswer,
  PairedComputerFailure,
  PairedComputerRouteFailure,
  PairedComputerOutcome,
  PairedComputerRequest,
  PairedComputerIdentity,
  PairedComputerRelaySignature,
  PairedComputerRelaySigningRequest,
  HubWindowIntroductionOutcome,
  HubWindowIntroductionRequest,
  PrivateListenerControlFailureCode,
  PrivateListenerEnableRequest,
  PrivateListenerPublicStatus,
  ProjectRootPickerResult,
  ProjectRootsPickerResult,
  ProjectWindowTarget,
  ProviderApiKeySummary,
  ProviderCredentialStatus,
  RemoteCredentialOperationReceipt,
  RemoteDeviceAccessLevel,
  RemoteDeviceInventoryEntry,
  RemoteDeviceSourceClass,
  RemoteDeviceState,
  RemoteMintedPairingTicket,
  RemotePendingPairingRequest,
  RemotePairingTicketSourceClass,
  GlassRefusalReason,
  HostWindowMaterial,
  ResolvedSidebarMaterial,
  SettlePairedComputerOutcome,
  SidebarMaterialPreference,
  SidebarVibrancyMode,
  DataFolderChoice,
  BackupRestoreOutcome,
  BackupRestoreState,
  DataFolderMoveStart,
  DataFolderState,
} from "@octant/contracts/desktop-bridge";
import type {
  AppUpdateArchitecture,
  AppUpdatePlatform,
  AppUpdateRefusal,
  AppUpdateRelease,
  AppUpdateState,
  AppUpdateStatus,
  AppVersion,
  NightlyDataChoice,
  NightlyDataState,
  NightlyOctantImportKeys,
  NightlyOctantImportOutcome,
  NightlyOctantImportPreview,
  NightlyInstallRefusal,
  NightlyInstallState,
} from "@octant/contracts/app-updates";
import type { UtcTimestamp } from "@octant/contracts";
import type { ConnectHostAddRequest } from "@octant/contracts/octant-connect-circle";

export { IPC_CHANNELS };

export const HOST_BRIDGE_KEY = "octantHost";

export interface RemotePairingApprovalResult {
  readonly decision: "approved";
  readonly device: RemoteDeviceInventoryEntry;
}

export interface RemotePairingDenialResult {
  readonly decision: "denied";
}

export type RemoteHostIdentityRecoveryState =
  | {
      readonly status: "ready";
      readonly reason: null;
      readonly remoteIdentityUsable: true;
      readonly localDesktopUsable: true;
      readonly fingerprint: string;
    }
  | {
      readonly status: "recovery-required";
      readonly reason: "failed" | "invalid" | "missing" | "unavailable";
      readonly remoteIdentityUsable: false;
      readonly localDesktopUsable: true;
    };

export interface RemoteHostIdentityRotationResult {
  readonly status: "rotated";
  readonly fingerprint: string;
}
type MaterialListener = (event: unknown, material: unknown) => void;

const GLASS_REFUSAL_REASONS: ReadonlyArray<GlassRefusalReason> = [
  "unsupported-platform",
  "reduced-transparency",
  "increased-contrast",
  "thermal-pressure",
];
type DeepLinkListener = (event: unknown, target: unknown) => void;

const OWNER_UNLOCK_REFUSALS: ReadonlySet<string> = new Set([
  "unavailable",
  "no-key",
  "cancelled",
  "not-an-owner-unlock",
  "failed",
]);

/** Passes on only the public key, a signature, or a named refusal; nothing else crosses. */
function decodeOwnerUnlockOutcome(value: unknown): OwnerUnlockKeyOutcome<{
  readonly publicKey?: string;
  readonly signature?: string;
}> {
  if (typeof value === "object" && value !== null) {
    const record = value as Readonly<Record<string, unknown>>;
    if (record.status === "done") {
      return {
        status: "done",
        ...(typeof record.publicKey === "string" ? { publicKey: record.publicKey } : {}),
        ...(typeof record.signature === "string" ? { signature: record.signature } : {}),
      };
    }
    if (
      record.status === "refused" &&
      typeof record.kind === "string" &&
      OWNER_UNLOCK_REFUSALS.has(record.kind)
    ) {
      return { status: "refused", kind: record.kind as OwnerUnlockRefusal };
    }
  }
  return { status: "refused", kind: "failed" };
}

export type RemoteServerPageBridgeOutcome =
  | { readonly kind: "opened"; readonly notice?: string }
  | { readonly kind: "refused"; readonly message: string };

export type RemotePortForwardBridgeOutcome =
  | { readonly kind: "listening"; readonly port: number }
  | { readonly kind: "refused"; readonly message: string };

function decodeRemotePortForwardOutcome(value: unknown): RemotePortForwardBridgeOutcome {
  if (typeof value === "object" && value !== null) {
    const record = value as {
      readonly kind?: unknown;
      readonly port?: unknown;
      readonly message?: unknown;
    };
    if (
      record.kind === "listening" &&
      typeof record.port === "number" &&
      Number.isInteger(record.port)
    ) {
      return { kind: "listening", port: record.port };
    }
    if (record.kind === "refused" && typeof record.message === "string") {
      return { kind: "refused", message: record.message };
    }
  }
  return { kind: "refused", message: "Octant could not forward this port." };
}

function decodeRemoteServerPageOutcome(value: unknown): RemoteServerPageBridgeOutcome {
  if (typeof value === "object" && value !== null) {
    const record = value as {
      readonly kind?: unknown;
      readonly notice?: unknown;
      readonly message?: unknown;
    };
    if (record.kind === "opened") {
      return typeof record.notice === "string"
        ? { kind: "opened", notice: record.notice }
        : { kind: "opened" };
    }
    if (record.kind === "refused" && typeof record.message === "string") {
      return { kind: "refused", message: record.message };
    }
  }
  return { kind: "refused", message: "Octant could not open this server." };
}
type AgentStartListener = (event: unknown) => void;
type SettingsOpenListener = (event: unknown) => void;
const PROJECT_WINDOW_CAPABILITY_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** What a receipt-issuing native picker answers: an opaque receipt, never the path. */
type PickerReceiptResult =
  | Readonly<{ kind: "cancelled" }>
  | Readonly<{ kind: "selected"; receiptId: string; displayName: string }>;
export interface IpcRendererPort {
  readonly invoke: (channel: string, ...args: readonly unknown[]) => Promise<unknown>;
  readonly on: (channel: string, listener: MaterialListener) => void;
  readonly removeListener: (channel: string, listener: MaterialListener) => void;
}

export interface ContextBridgePort {
  readonly exposeInMainWorld: (key: string, value: unknown) => void;
}

export interface OctantHostBridge {
  readonly getDroppedFilePath?: (file: File) => string | undefined;
  readonly popupNativeMenu: (request: NativeMenuRequest) => Promise<NativeMenuOutcome>;
  readonly setMenuBarOpenThread: (
    thread: MenuBarOpenThread | null,
    recent?: ReadonlyArray<MenuBarRecentThread>,
    navigatorStatus?: MenuBarNavigatorStatus,
  ) => Promise<void>;
  readonly subscribeMenuBarTask: (listener: (target: MenuBarTask) => void) => () => void;
  readonly showMenuBarWindow: () => Promise<void>;
  readonly getComputerUseStatus: () => Promise<unknown>;
  readonly requestComputerUsePermissions: () => Promise<unknown>;
  readonly openComputerUsePermissionSettings: (
    permission?: "accessibility" | "screenRecording",
  ) => Promise<void>;
  readonly testComputerUse?: () => Promise<unknown>;
  readonly checkComputerUseUpdates: () => Promise<unknown>;
  readonly getManagedToolsStatus: () => Promise<unknown>;
  readonly checkManagedToolUpdates: (tool?: string) => Promise<unknown>;
  readonly setManagedToolAutomaticUpdates: (enabled: boolean) => Promise<unknown>;
  readonly notifyAttention: (request: AttentionNotificationRequest) => Promise<void>;
  readonly setAttentionBadge: (count: number) => Promise<void>;
  /**
   * Asks the main process to close the network of the surface a running Canvas
   * prototype is drawn in. A prototype is only drawn once this is ready, and is
   * never drawn anywhere else. A connector app's page with declared hosts
   * names them, and runs in a host that routes those alone.
   */
  readonly prepareCanvasPrototypeSurface: (
    request?: CanvasPrototypeSurfaceRequest,
  ) => Promise<CanvasPrototypeSurfacePreparation>;
  /**
   * Opens a running Canvas prototype in the prototype host, under an id the
   * window chose. Only a ticketed design page on this host opens.
   */
  readonly openCanvasPrototype: (
    request: CanvasPrototypeOpenRequest,
  ) => Promise<CanvasPrototypeOpenResult>;
  /** Forwards a person's pointer, wheel, keys, focus, or an edit command to an open prototype. */
  readonly sendCanvasPrototypeInput: (surfaceId: string, input: unknown) => Promise<void>;
  readonly resizeCanvasPrototype: (
    surfaceId: string,
    width: number,
    height: number,
  ) => Promise<void>;
  readonly closeCanvasPrototype: (surfaceId: string) => Promise<void>;
  /** Says the window drew a prototype's last frame, so the host sends the next. */
  readonly acknowledgeCanvasPrototypeFrame: (surfaceId: string) => Promise<void>;
  readonly answerCanvasPrototypeAppCall: (
    surfaceId: string,
    id: number,
    payload: string,
  ) => Promise<void>;
  /**
   * What the prototypes this window opened report: painted pixels, bridge
   * messages, cursor, and a page that went away. Each is a claim the renderer
   * checks.
   */
  readonly subscribeCanvasPrototypeEvents: (listener: (event: unknown) => void) => () => void;
  readonly presentBrowser: (request: HumanBrowserRequest) => Promise<HumanBrowserResult>;
  readonly attachBrowserSurface: (request: BrowserSurfaceRequest) => Promise<BrowserSurfaceState>;
  readonly updateBrowserSurfaceBounds: (request: BrowserSurfaceRequest) => Promise<void>;
  readonly detachBrowserSurface: (request: Omit<BrowserSurfaceRequest, "bounds">) => Promise<void>;
  /** A small display-only picture of this window's own Browser page, or nothing. */
  readonly captureBrowserSurfacePreview: (
    request: Omit<BrowserSurfaceRequest, "bounds">,
  ) => Promise<string | undefined>;
  /**
   * Every tab's icon for this window's own Browser tab strip, as a delta
   * against the revisions the window already holds. Display-only, never an
   * observation or a tool result.
   */
  readonly readBrowserSurfaceTabIcons: (
    request: BrowserSurfaceTabIconsRequest,
  ) => Promise<ReadonlyArray<BrowserSurfaceTabIcon> | undefined>;
  readonly commandBrowserSurface: (
    request: Omit<BrowserSurfaceRequest, "bounds"> & {
      readonly command: "back" | "forward" | "reload" | "stop";
    },
  ) => Promise<void>;
  readonly tabBrowserSurface: (
    request: Omit<BrowserSurfaceRequest, "bounds"> & {
      readonly command: BrowserSurfaceTabCommand;
    },
  ) => Promise<BrowserSurfaceState>;
  /**
   * Find on this window's own Browser page. The text and the counts that come
   * back cross only this window's IPC; they are never an observation.
   */
  readonly findInBrowserSurface: (request: BrowserSurfaceFindIpcRequest) => Promise<void>;
  readonly subscribeBrowserSurfaceFind: (
    listener: (event: BrowserSurfaceFindEvent) => void,
  ) => () => void;
  /** Zoom this window's own Browser page one step; the level comes back in its state. */
  readonly zoomBrowserSurface: (request: BrowserSurfaceZoomIpcRequest) => Promise<void>;
  readonly selectBrowserSurfacePoint: (
    request: Omit<BrowserSurfaceRequest, "bounds"> & {
      readonly enabled: boolean;
      readonly requestId: string;
      readonly forPick?: boolean;
    },
  ) => Promise<BrowserSurfaceState>;
  /** Shows an extension's popup or options page beside the Browser toolbar's extensions button. */
  readonly openBrowserExtensionPopup: (
    request: ExtensionPopupRequest,
  ) => Promise<{ readonly opened: boolean }>;
  readonly closeBrowserExtensionPopup: () => Promise<void>;
  readonly checkForAppUpdate: () => Promise<AppUpdateState>;
  readonly downloadAppUpdate: () => Promise<AppUpdateState>;
  readonly installAppUpdate: () => Promise<AppUpdateInstallOutcome>;
  readonly setAutomaticAppUpdateChecks: (enabled: boolean) => Promise<AppUpdateState>;
  readonly subscribeAppUpdateState: (listener: (state: AppUpdateState) => void) => () => void;
  readonly appUpdatePreferenceScope?: "local";
  /**
   * Octant's Nightly row. Absent in Nightly itself; the desktop main process
   * decides every install, open and remove.
   */
  readonly readNightlyInstall?: () => Promise<NightlyInstallState>;
  readonly installNightly?: () => Promise<NightlyInstallState>;
  readonly openNightly?: () => Promise<NightlyInstallState>;
  readonly removeNightly?: () => Promise<NightlyInstallState>;
  /**
   * The background service and open-at-login switches. Absent in Nightly; the
   * desktop main process installs, removes and reads back each one.
   */
  readonly readBackgroundHost?: () => Promise<BackgroundHostState>;
  readonly changeBackgroundHost?: (change: BackgroundHostChange) => Promise<BackgroundHostState>;
  /**
   * Where this computer's Octant keeps its data, and moving it to another
   * folder or disk. Absent in Nightly and on a remote client: only Octant's
   * own windows change where its host keeps data. No request names a folder;
   * the desktop main process runs the picker and remembers what it accepted.
   */
  readonly readDataFolder?: () => Promise<DataFolderState>;
  /** Opens the folder picker and checks the folder; a move then goes there. */
  readonly chooseDataFolder?: () => Promise<DataFolderChoice>;
  /** Records the move and relaunches; the copy runs before Octant opens again. */
  readonly moveDataFolder?: () => Promise<DataFolderMoveStart>;
  readonly cancelDataFolderMove?: () => Promise<DataFolderState>;
  /** Moves the folder the last move copied from to the Trash. */
  readonly trashPreviousDataFolder?: () => Promise<DataFolderState>;
  /** Whether Settings can put a backup back here, and what the stop would cut off. */
  readonly readBackupRestore?: () => Promise<BackupRestoreState>;
  /** Stops the host, puts the newest backup back and starts the host again. */
  readonly restoreBackup?: () => Promise<BackupRestoreOutcome>;
  /**
   * Shows the data folder in Finder. macOS only: the app names no file
   * manager on Linux. It takes no folder; the main process shows its own.
   */
  readonly revealDataFolder?: () => Promise<void>;
  /** Reads the installed version from local state without checking for updates. */
  readonly readDiagnosticBuild: () => Promise<{
    readonly version: string;
    readonly commit?: string;
  }>;
  /** Local application display only; never a host or capability identity. */
  readonly applicationIdentity?: Readonly<{
    readonly flavor: "nightly";
    readonly productName: "Octant Nightly";
    /** The Data role this launch runs with, where Nightly offers the choice. */
    readonly data?: NightlyDataChoice;
  }>;
  /**
   * Nightly's Data setting. Present only where Nightly offers separate test
   * data; its main process owns the folder, the role and the relaunch.
   */
  readonly readNightlyData?: () => Promise<NightlyDataState>;
  readonly chooseNightlyData?: (choice: NightlyDataChoice) => Promise<NightlyDataState>;
  readonly removeNightlyTestData?: () => Promise<NightlyDataState>;
  readonly relaunchNightly?: () => Promise<{ readonly kind: "relaunching" | "unchanged" }>;
  /**
   * Nightly's "Import from Octant", present only on its own data. The request
   * carries no folder: the main process resolves both, and the one thing it
   * takes is whether to copy saved keys.
   */
  readonly previewNightlyOctantImport?: () => Promise<NightlyOctantImportPreview>;
  readonly importNightlyOctantData?: (copyKeys: boolean) => Promise<NightlyOctantImportOutcome>;
  readonly readBundledWhatsNew: () => Promise<BundledWhatsNew>;
  readonly acknowledgeWhatsNew: () => Promise<void>;
  readonly openBrowserExternal: (url: string) => Promise<void>;
  readonly subscribeBrowserSurfaceState: (
    listener: (state: BrowserSurfaceState) => void,
  ) => () => void;
  readonly clearProviderCredential: (providerInstanceId: string) => Promise<void>;
  readonly close: () => Promise<void>;
  readonly getHostCapabilities: () => Promise<HostCapabilities>;
  /**
   * Which window chrome this host gave the renderer, so it reserves the macOS
   * hiddenInset titlebar strip only where that strip exists.
   */
  readonly windowChrome: "hidden-inset" | "system-frame";
  readonly initialProjectTarget: ProjectWindowTarget | undefined;
  readonly maximizeOrRestore: () => Promise<void>;
  readonly minimize: () => Promise<void>;
  readonly openCodeExternalEditor: (request: CodeExternalEditorRequest) => Promise<void>;
  readonly listOpenInApplications: () => Promise<ReadonlyArray<OpenInApplicationDescriptor>>;
  readonly openCodeCheckoutInApplication: (request: CodeCheckoutOpenRequest) => Promise<void>;
  readonly openTerminalPathInApplication: (
    request: TerminalPathOpenRequest,
  ) => Promise<TerminalPathOpenOutcome>;
  readonly openInNewWindow: (target: ProjectWindowTarget) => Promise<void>;
  readonly previewHandoff: (request: PreviewHandoffRequest) => Promise<void>;
  readonly requestCodeOperationApproval: (
    request: CodeOperationApprovalRequest,
    presentation?: { readonly projectId: string; readonly composerId: string },
  ) => Promise<CodeApprovalId | undefined>;
  readonly updateCodeOperationApprovalAnchor: (
    anchor: CodeOperationApprovalAnchor,
  ) => Promise<void>;
  readonly cancelCodeOperationApproval: () => Promise<void>;
  readonly setRendererOverlayOpen: (open: boolean) => Promise<void>;
  readonly projectWindowCapability: string;
  /**
   * Settles once the main process has registered this window's authority with
   * its host, and rejects when the host never started. Every bridge request
   * waits for it; the renderer reaches the host only after it resolves.
   */
  readonly windowStarted?: () => Promise<void>;
  readonly subscribeProjectWindowCapability: (listener: (capability: string) => void) => () => void;
  readonly windowId?: string;
  readonly providerCredentialStatus: (
    providerInstanceId: string,
  ) => Promise<ProviderCredentialStatus>;
  readonly resetBounds: () => Promise<void>;
  readonly selectProjectRoot: (projectType: BoundProjectType) => Promise<ProjectRootPickerResult>;
  /** The native sheet with several folders allowed; each chosen folder gets its own receipt. */
  readonly selectProjectRoots: (projectType: BoundProjectType) => Promise<ProjectRootsPickerResult>;
  readonly selectLocalPluginFolder: () => Promise<PickerReceiptResult>;
  readonly selectSkillFolder: () => Promise<PickerReceiptResult>;
  readonly selectWorktreeFolder: () => Promise<PickerReceiptResult>;
  /** Native file picker for a runtime's executable; returns an opaque receipt, never the path. */
  readonly selectRuntimeBinary: () => Promise<PickerReceiptResult>;
  /**
   * Opens the native save dialog for the support bundle and has the host write
   * it to the chosen path. Answers only the saved file's name, never a path.
   */
  readonly saveSupportBundle: () => Promise<SupportBundleSaveResult>;
  readonly downloadThreadVideoArchive: (ticket: string) => Promise<boolean>;
  /**
   * Opens the native folder picker and writes the kept Browser screenshots,
   * numbered, into the folder the person chose. Answers a count and the
   * folder's name, never a path.
   */
  readonly saveBrowserProofScreenshots: (
    pictures: ReadonlyArray<{ readonly fileNumber: number; readonly dataUrl: string }>,
  ) => Promise<BrowserProofSaveResult>;
  /**
   * Window capture for the composer. Present only on macOS, where the host can
   * capture a window: listing reads titles only, the permission is requested
   * only on the person's say-so, and a capture reads the one window picked.
   */
  readonly listCaptureWindows?: () => Promise<CaptureWindowList>;
  readonly requestCaptureWindowPermission?: () => Promise<CaptureWindowPermissionOutcome>;
  readonly captureWindow?: (windowId: string) => Promise<CaptureWindowResult>;
  /**
   * Optional macOS helpers for the Safari cookie import setup flow: opens
   * System Settings at Full Disk Access and reveals the Octant `.app` bundle
   * in Finder so the person can add it if macOS has not listed it yet.
   */
  readonly openFullDiskAccessSettings?: () => Promise<void>;
  readonly revealAppInFinder?: () => Promise<void>;
  readonly setProviderCredential: (providerInstanceId: string, credential: string) => Promise<void>;
  /** Labels only. A secret is never returned to the renderer. */
  readonly listProviderApiKeys: (
    providerInstanceId: string,
  ) => Promise<readonly ProviderApiKeySummary[]>;
  readonly addProviderApiKey: (
    providerInstanceId: string,
    credential: string,
    label?: string,
  ) => Promise<ProviderApiKeySummary>;
  readonly renameProviderApiKey: (
    providerInstanceId: string,
    keyId: string,
    label: string,
  ) => Promise<void>;
  readonly replaceProviderApiKey: (
    providerInstanceId: string,
    keyId: string,
    credential: string,
  ) => Promise<void>;
  readonly removeProviderApiKey: (providerInstanceId: string, keyId: string) => Promise<void>;
  /** Makes one key the active key, which a request sends first. */
  readonly setActiveProviderApiKey: (providerInstanceId: string, keyId: string) => Promise<void>;
  /** Swaps a key with its neighbour in the list. Edges do nothing. */
  readonly moveProviderApiKey: (
    providerInstanceId: string,
    keyId: string,
    direction: "up" | "down",
  ) => Promise<void>;
  readonly setSidebarMaterialPreference: (preference: SidebarMaterialPreference) => Promise<void>;
  readonly setSidebarVibrancyMode: (mode: SidebarVibrancyMode) => Promise<void>;
  /** Reports the window's resolved theme palette for its approval view. */
  readonly setApprovalSurfacePalette: (palette: CodeOperationApprovalPalette) => Promise<void>;
  readonly subscribeResolvedMaterial: (
    listener: (material: ResolvedSidebarMaterial) => void,
  ) => () => void;
  readonly subscribeWindowFullScreen: (listener: (fullScreen: boolean) => void) => () => void;
  /** Whether this window is the one in front; false while another window or app is. */
  readonly subscribeWindowActive: (listener: (active: boolean) => void) => () => void;
  readonly subscribeResolvedSidebarVibrancy: (
    listener: (material: HostWindowMaterial | null) => void,
  ) => () => void;
  readonly subscribeResolvedGlassRefusal: (
    listener: (refusal: GlassRefusalReason | null) => void,
  ) => () => void;
  readonly subscribeCodeDeepLinks: (listener: (target: unknown) => void) => () => void;
  readonly subscribeOpenSettings: (listener: () => void) => () => void;
  readonly subscribeQuitShortcutHint: (listener: () => void) => () => void;
  /**
   * The desktop's Files close check: a `check` asks whether this window's
   * unsaved Files drafts allow it to close; a `release` frees an approval
   * the close no longer needs. Every answer goes through `replyFilesClose`.
   */
  readonly subscribeFilesCloseRequest: (
    listener: (request: FilesCloseRequestPayload) => void,
  ) => () => void;
  /**
   * Resolves whether the desktop accepted the reply for its own request: a
   * refused reply (`false`) means the answer never landed and nothing was
   * approved by it.
   */
  readonly replyFilesClose: (
    requestId: number,
    answer: "checking" | "prompting" | "allow" | "cancel",
  ) => Promise<boolean>;
  /**
   * The desktop asking this window to show a dialog it would otherwise show
   * natively: a `dialog` carries its finished copy, a `dismiss` takes it
   * back. The window acknowledges with `shown` and later reports the chosen
   * button through `replyWindowAsk`.
   */
  readonly subscribeWindowAskRequest?: (
    listener: (request: WindowAskRequestPayload) => void,
  ) => () => void;
  /** Resolves whether the desktop accepted the reply for its own question. */
  readonly replyWindowAsk?: (
    requestId: number,
    answer: { readonly kind: "shown" } | { readonly kind: "choice"; readonly index: number },
  ) => Promise<boolean>;
  /** Reports the person's setting: whether the quit shortcut needs a second press. */
  readonly setQuitShortcutSecondPress: (needed: boolean) => void;
  /** View › Show or hide the sidebar, the terminal or Environment, chosen in the native menu. */
  readonly subscribeViewMenuCommand: (
    listener: (command: "toggle-sidebar" | "toggle-terminal" | "toggle-environment") => void,
  ) => () => void;
  /** Reports the sidebar's and the terminal's chords, so the View menu shows the person's. */
  readonly setViewMenuShortcuts: (shortcuts: {
    readonly "toggle-sidebar"?: string;
    readonly "toggle-terminal"?: string;
  }) => void;
  /** Quits through the guarded shutdown, which may still ask about running work. */
  readonly requestQuit?: () => void;
  readonly subscribeStartNewAgent: (listener: () => void) => () => void;
  /**
   * Set only in an Octant Nightly client window, whose bridge omits the
   * Octant-only administration below (remote access, pairing, hubs, owner
   * unlock, host identity), so Settings says it is managed in Octant.
   */
  readonly managedInOctant?: true;
  /**
   * Pairs with another computer from its pasted app pairing code. Main reads
   * the code, checks the computer's key against its pin, records the pin, and
   * hands back the ticket for this window to claim with its own device key.
   */
  readonly pairWithPairingCode?: (code: string) => Promise<PairedComputerOutcome>;
  readonly listPairedComputers?: () => Promise<ReadonlyArray<PairedComputer>>;
  /**
   * Looks once for the person's own computers on Tailscale that answer as
   * Octant and are not paired here. Main asks them; nothing is paired or kept.
   */
  readonly discoverComputers?: () => Promise<DiscoverComputersOutcome>;
  readonly localEnvironment?: (enabled?: boolean) => Promise<boolean>;
  readonly forgetPairedComputer?: (origin: string) => Promise<ForgetPairedComputerOutcome>;
  /**
   * Ends the pairing main has open for an origin: `approved` once the other
   * computer approved this window's device, which records the pin; `abandoned`
   * when the person leaves first, which drops only what that pairing staged and
   * never a computer already paired.
   */
  readonly settlePairedComputer?: (
    origin: string,
    outcome: "approved" | "abandoned",
  ) => Promise<SettlePairedComputerOutcome>;
  /**
   * Sends one request to a listed paired computer over the transport main
   * holds to that computer's pin. The window signs its own requests; main
   * refuses an unlisted origin, a method or path off the short list, and any
   * header a signed request does not carry, and strips cookies from the reply.
   */
  readonly requestPairedComputer?: (request: PairedComputerRequest) => Promise<
    PairedComputerAnswer & {
      readonly readBrowserChunk?: (cancel: boolean) => Promise<Uint8Array | null>;
    }
  >;
  /**
   * Asks this computer's host to have its hub list this window as a guest, and
   * returns the members the window may then reach directly. Main records those
   * members' pins from the host's own answer; the window names none.
   */
  readonly introduceWindowToHub?: (
    request: HubWindowIntroductionRequest,
  ) => Promise<HubWindowIntroductionOutcome>;
  /**
   * Has one of the person's own computers add this app through Octant Connect,
   * under a key this window made for it. Main keeps that computer's pin from
   * its own signed answer; the window reads the rest with the contract's
   * decoder.
   */
  readonly addComputerThroughConnect?: (request: ConnectHostAddRequest) => Promise<unknown>;
  readonly setPairedComputerRouteOrder?: (
    origin: string,
    order: ReadonlyArray<string> | "automatic",
  ) => Promise<boolean>;
  /**
   * Makes `sign` this window's answer when main relays one of its requests
   * and the relay, or the computer behind it, asks for the device key's
   * signature. Main asks only for the exact relay admission text; `sign`
   * decides again and answers undefined for anything else. `identify` says
   * which pairing Octant Connect should look for. Returns a function that
   * stops answering.
   */
  readonly answerPairedComputerRelaySigning?: (
    sign: (
      request: PairedComputerRelaySigningRequest,
    ) => Promise<PairedComputerRelaySignature | undefined>,
    identify: (origin: string) => Promise<PairedComputerIdentity | undefined>,
  ) => () => void;
  /**
   * Shows a server of another paired computer, which that computer granted,
   * in Octant's browser or the default browser. The main process checks the
   * request; the answer is opened, or refused with words for the row.
   */
  readonly updateRemoteServerPreview?: (previewId: string, command: unknown) => Promise<boolean>;
  readonly openSshHostSessionBrowser?: (request: SshHostSessionBrowserRequest) => Promise<boolean>;
  readonly closeSshHostSessionBrowser?: (attachmentId: string) => Promise<void>;
  readonly openRemoteServerPage?: (request: unknown) => Promise<RemoteServerPageBridgeOutcome>;
  readonly openRemotePortForward?: (request: unknown) => Promise<RemotePortForwardBridgeOutcome>;
  readonly closeRemotePortForward?: (forwardId: string) => Promise<boolean>;
  readonly forgetRemoteServerPages?: (
    hostId: string,
  ) => Promise<{ readonly status: "forgotten" | "incomplete"; readonly message?: string }>;
  /**
   * Makes this window the signer for the pages it opens: the forwarder asks
   * it to sign each of their requests, and it answers with Octant's headers
   * or a refusal.
   */
  readonly subscribeRemoteServerPageSigning?: (
    signer: (request: unknown) => Promise<unknown>,
  ) => () => void;
  readonly getPrivateListenerStatus?: () => Promise<PrivateListenerPublicStatus>;
  readonly enablePrivateListener?: (
    request: PrivateListenerEnableRequest,
  ) => Promise<PrivateListenerPublicStatus>;
  readonly restartPrivateListener?: (
    request: PrivateListenerEnableRequest,
  ) => Promise<PrivateListenerPublicStatus>;
  readonly disablePrivateListener?: () => Promise<PrivateListenerPublicStatus>;
  readonly mintRemotePairingTicket?: (
    sourceClass: RemotePairingTicketSourceClass,
  ) => Promise<RemoteMintedPairingTicket>;
  readonly listRemotePairingRequests?: () => Promise<ReadonlyArray<RemotePendingPairingRequest>>;
  readonly approveRemotePairingRequest?: (
    ticketId: string,
    accessLevel?: RemoteDeviceAccessLevel,
  ) => Promise<RemotePairingApprovalResult>;
  readonly setRemoteDeviceAccessLevel?: (
    deviceId: string,
    accessLevel: RemoteDeviceAccessLevel,
  ) => Promise<void>;
  readonly getRemoteAccessPaused?: () => Promise<boolean>;
  readonly setRemoteAccessPaused?: (paused: boolean) => Promise<boolean>;
  readonly undoAccessChangeNotice?: (noticeId: string) => Promise<void>;
  readonly denyRemotePairingRequest?: (
    ticketId: string,
    reasonCode: string,
  ) => Promise<RemotePairingDenialResult>;
  readonly getRemoteDeviceInventory?: () => Promise<ReadonlyArray<RemoteDeviceInventoryEntry>>;
  readonly renameRemoteDevice?: (
    deviceId: string,
    deviceLabel: string,
  ) => Promise<RemoteDeviceInventoryEntry>;
  readonly revokeRemoteDevice?: (deviceId: string) => Promise<RemoteCredentialOperationReceipt>;
  readonly revokeAllRemoteDevices?: () => Promise<RemoteCredentialOperationReceipt>;
  readonly reconcileExpiredRemoteDevices?: () => Promise<RemoteCredentialOperationReceipt>;
  readonly getRemoteHostIdentityRecovery?: () => Promise<RemoteHostIdentityRecoveryState>;
  readonly rotateRemoteHostIdentity?: () => Promise<RemoteHostIdentityRotationResult>;
  readonly recoverRemoteHostIdentity?: () => Promise<RemoteHostIdentityRecoveryState>;
}

function filesCloseMethods(ipc: IpcRendererPort) {
  return {
    subscribeFilesCloseRequest: (listener: (request: FilesCloseRequestPayload) => void) => {
      const receive: MaterialListener = (_event, value) => {
        const request = decodeFilesCloseRequest(value);
        if (request !== undefined) listener(request);
      };
      ipc.on(IPC_CHANNELS.filesCloseRequest, receive);
      return () => ipc.removeListener(IPC_CHANNELS.filesCloseRequest, receive);
    },
    replyFilesClose: async (
      requestId: number,
      answer: "checking" | "prompting" | "allow" | "cancel",
    ) => {
      if (
        !Number.isSafeInteger(requestId) ||
        requestId < 1 ||
        (answer !== "checking" &&
          answer !== "prompting" &&
          answer !== "allow" &&
          answer !== "cancel")
      )
        throw new TypeError("Invalid Files close reply.");
      return (await ipc.invoke(IPC_CHANNELS.filesCloseReply, { requestId, answer })) === true;
    },
  };
}

function pairedComputerMethods(ipc: IpcRendererPort) {
  return {
    pairWithPairingCode: async (code: string): Promise<PairedComputerOutcome> => {
      if (typeof code !== "string" || code.length > 4_096) {
        return {
          status: "refused",
          message: "Paste the whole pairing code from that computer.",
        };
      }
      return decodePairedComputerOutcome(await ipc.invoke(IPC_CHANNELS.pairedComputerPair, code));
    },
    listPairedComputers: async () =>
      decodePairedComputers(await ipc.invoke(IPC_CHANNELS.pairedComputerList)),
    discoverComputers: async () =>
      decodeDiscoverComputersOutcome(await ipc.invoke(IPC_CHANNELS.pairedComputerDiscover)),
    forgetPairedComputer: async (origin: string) =>
      decodeForgetPairedComputerOutcome(
        await ipc.invoke(IPC_CHANNELS.pairedComputerForget, origin),
      ),
    settlePairedComputer: async (
      origin: string,
      outcome: "approved" | "abandoned",
    ): Promise<SettlePairedComputerOutcome> => {
      if (typeof origin !== "string" || (outcome !== "approved" && outcome !== "abandoned")) {
        return { status: "refused", message: "Octant refused that pairing answer." };
      }
      return decodeSettlePairedComputerOutcome(
        await ipc.invoke(IPC_CHANNELS.pairedComputerSettle, origin, outcome),
      );
    },
    requestPairedComputer: async (request: PairedComputerRequest) => {
      const raw: unknown = await ipc.invoke(
        IPC_CHANNELS.pairedComputerRequest,
        pairedComputerRequestOf(request),
      );
      const answer = decodePairedComputerAnswer(raw);
      if (
        answer.status !== "answered" ||
        typeof raw !== "object" ||
        raw === null ||
        !("browserStreamId" in raw) ||
        typeof raw.browserStreamId !== "string"
      )
        return answer;
      const id = raw.browserStreamId;
      return Object.freeze({
        ...answer,
        readBrowserChunk: async (cancel: boolean) => {
          const chunk: unknown = await ipc.invoke(IPC_CHANNELS.pairedBrowserChunk, id, cancel);
          return chunk instanceof Uint8Array ? chunk : null;
        },
      });
    },
    setPairedComputerRouteOrder: async (
      origin: string,
      order: ReadonlyArray<string> | "automatic",
    ) =>
      typeof origin === "string" &&
      (order === "automatic" ||
        (Array.isArray(order) && order.every((item) => typeof item === "string"))) &&
      (await ipc.invoke(IPC_CHANNELS.pairedComputerRouteOrder, origin, order)) === true,
    answerPairedComputerRelaySigning: (
      sign: (
        request: PairedComputerRelaySigningRequest,
      ) => Promise<PairedComputerRelaySignature | undefined>,
      identify: (origin: string) => Promise<PairedComputerIdentity | undefined>,
    ) => {
      const receive = (_event: unknown, value: unknown): void => {
        if (typeof value !== "object" || value === null) return;
        const { requestId, origin, payload } = value as Record<string, unknown>;
        if (typeof requestId !== "string" || typeof origin !== "string") return;
        if (payload !== undefined && typeof payload !== "string") return;
        const asked: Promise<
          Partial<PairedComputerRelaySignature & PairedComputerIdentity> | undefined
        > = payload === undefined ? identify(origin) : sign({ requestId, origin, payload });
        void asked
          .catch(() => undefined)
          .then((answer) =>
            ipc.invoke(IPC_CHANNELS.pairedComputerRelaySigned, {
              requestId,
              ...(payload === undefined
                ? {
                    identityFingerprint: answer?.identityFingerprint,
                    pairingKeyFingerprint: answer?.pairingKeyFingerprint,
                  }
                : { signature: answer?.signature, deviceSpki: answer?.deviceSpki }),
            }),
          )
          .catch(() => undefined);
      };
      ipc.on(IPC_CHANNELS.pairedComputerRelaySign, receive);
      return () => {
        ipc.removeListener(IPC_CHANNELS.pairedComputerRelaySign, receive);
      };
    },
  };
}

function appUpdateMethods(ipc: IpcRendererPort) {
  return {
    checkForAppUpdate: async () =>
      decodeAppUpdateState(await ipc.invoke(IPC_CHANNELS.appUpdateCheck)),
    downloadAppUpdate: async () =>
      decodeAppUpdateState(await ipc.invoke(IPC_CHANNELS.appUpdateDownload)),
    installAppUpdate: async () =>
      decodeAppUpdateInstallOutcome(await ipc.invoke(IPC_CHANNELS.appUpdateInstall)),
    setAutomaticAppUpdateChecks: async (enabled: boolean) => {
      if (typeof enabled !== "boolean") {
        return Promise.reject(new TypeError("Invalid update setting."));
      }
      return decodeAppUpdateState(await ipc.invoke(IPC_CHANNELS.appUpdateAutomatic, enabled));
    },
    setAppUpdateRing: async (ring: string) => {
      // Rejected here as well as in the host. The bridge is the renderer's
      // whole vocabulary, so a value it will not carry is one the host never
      // has to have an opinion about.
      if (!isReleaseRing(ring)) return Promise.reject(new TypeError("Invalid release ring."));
      return decodeAppUpdateState(await ipc.invoke(IPC_CHANNELS.appUpdateRing, ring));
    },
    subscribeAppUpdateState: (listener: (state: AppUpdateState) => void) => {
      let active = true;
      let receivedLiveState = false;
      const receive: MaterialListener = (_event, value) => {
        try {
          const state = decodeAppUpdateState(value);
          if (!active) return;
          receivedLiveState = true;
          listener(state);
        } catch {
          // Ignore malformed native state instead of widening the bridge.
        }
      };
      ipc.on(IPC_CHANNELS.appUpdateState, receive);
      // Settings can mount long after the last broadcast. Read the local
      // snapshot, but never let it overwrite a newer live update.
      void ipc
        .invoke(IPC_CHANNELS.appUpdateState)
        .then((value) => {
          if (active && !receivedLiveState) listener(decodeAppUpdateState(value));
        })
        .catch(() => {
          // A refused or malformed snapshot leaves live subscription available.
        });
      return () => {
        active = false;
        ipc.removeListener(IPC_CHANNELS.appUpdateState, receive);
      };
    },
  };
}

/** No Project capability, host controls or local credentials are installed for this window. */
export function createPairedClientBridge(ipc: IpcRendererPort) {
  return Object.freeze({ ...pairedWindowMethods(ipc), ...appUpdateMethods(ipc) });
}

function pairedWindowMethods(ipc: IpcRendererPort) {
  return {
    ...pairedComputerMethods(ipc),
    ...filesCloseMethods(ipc),
    localEnvironment: async (enabled?: boolean) => {
      if (enabled !== undefined && typeof enabled !== "boolean")
        throw new TypeError("Invalid local environment choice.");
      const answer = await ipc.invoke(IPC_CHANNELS.localEnvironment, enabled);
      if (typeof answer !== "boolean")
        throw new Error("Could not read the local environment choice.");
      return answer;
    },
  };
}

export function createHostBridge(
  ipc: IpcRendererPort,
  projectWindowCapability: string,
  initialProjectTarget?: ProjectWindowTarget,
  platform: NodeJS.Platform = process.platform,
  windowId?: string,
  localUpdatePreferences = false,
  applicationIdentity?: OctantHostBridge["applicationIdentity"],
  nightlyClient = false,
): OctantHostBridge {
  const invoke = async (channel: string, ...args: readonly unknown[]): Promise<void> =>
    void (await ipc.invoke(channel, ...args));
  // A flow Nightly's matching Octant does not broker arrives with Electron's
  // remote-call prefix; the window gets the fixed sentence alone, and every
  // wrapper that replaces other failures lets it through.
  const invokeBrokered = async (channel: string, ...args: readonly unknown[]): Promise<unknown> => {
    try {
      return await ipc.invoke(channel, ...args);
    } catch (error) {
      if (needsNewerOctant(error)) throw new Error(NEEDS_NEWER_OCTANT);
      throw error;
    }
  };
  const invokeApiKey = async (channel: string, ...args: readonly unknown[]): Promise<unknown> => {
    try {
      return await invokeBrokered(channel, ...args);
    } catch (error) {
      if (needsNewerOctant(error)) throw error;
      const known = error instanceof Error ? knownApiKeyFailure(error.message) : undefined;
      throw new Error(known ?? "Octant could not update the provider API keys.");
    }
  };
  const invokeRemote = async (channel: string, ...args: readonly unknown[]): Promise<unknown> => {
    try {
      return await ipc.invoke(channel, ...args);
    } catch (error) {
      const known = error instanceof Error ? knownRemoteDeviceFailure(error.message) : undefined;
      throw new Error(known ?? "Octant could not apply the local device controls.");
    }
  };
  const frozenInitialProjectTarget: ProjectWindowTarget | undefined =
    initialProjectTarget === undefined
      ? undefined
      : initialProjectTarget.kind === "project"
        ? Object.freeze({ kind: "project", projectId: initialProjectTarget.projectId })
        : Object.freeze({
            kind: "project-thread",
            projectId: initialProjectTarget.projectId,
            mode: initialProjectTarget.mode,
            threadId: initialProjectTarget.threadId,
          });
  return Object.freeze({
    getDroppedFilePath: (file: File): string | undefined => {
      try {
        return webUtils.getPathForFile(file) || undefined;
      } catch {
        return undefined;
      }
    },
    popupNativeMenu: async (request: NativeMenuRequest): Promise<NativeMenuOutcome> => {
      try {
        const result: unknown = await ipc.invoke(IPC_CHANNELS.nativeMenu, request);
        if (isRecord(result)) {
          if (result.kind === "dismissed" || result.kind === "refused")
            return { kind: result.kind };
          if (result.kind === "selected" && typeof result.id === "string")
            return { kind: "selected", id: result.id };
        }
      } catch {
        // A closed window or refused origin cannot select a renderer action.
      }
      return { kind: "refused" };
    },
    setMenuBarOpenThread: async (
      thread: MenuBarOpenThread | null,
      recent?: ReadonlyArray<MenuBarRecentThread>,
      navigatorStatus?: MenuBarNavigatorStatus,
    ) => {
      const recents = recent === undefined ? undefined : decodeMenuBarRecents(recent);
      await invoke(
        IPC_CHANNELS.menuBarOpenThread,
        decodeMenuBarOpenThread(thread) ?? null,
        ...(recents === undefined && navigatorStatus === undefined ? [] : [recents]),
        ...(navigatorStatus === undefined ? [] : [decodeMenuBarNavigatorStatus(navigatorStatus)]),
      );
    },
    showMenuBarWindow: async () => {
      await invoke(IPC_CHANNELS.showMenuBarWindow);
    },
    subscribeMenuBarTask: (listener: (target: MenuBarTask) => void) => {
      const receive: DeepLinkListener = (_event, target) => {
        const task = decodeMenuBarTask(target);
        if (task !== undefined) listener(task);
      };
      ipc.on(IPC_CHANNELS.menuBarTask, receive);
      return () => ipc.removeListener(IPC_CHANNELS.menuBarTask, receive);
    },
    notifyAttention: (request: AttentionNotificationRequest) => {
      try {
        validateAttentionNotificationRequest(request);
      } catch (error) {
        return Promise.reject(error);
      }
      return invoke(IPC_CHANNELS.attentionNotify, request);
    },
    setAttentionBadge: (count: number) => {
      if (typeof count !== "number" || !Number.isFinite(count)) {
        return Promise.reject(new TypeError("Invalid attention badge count."));
      }
      return invoke(IPC_CHANNELS.attentionBadge, count);
    },
    prepareCanvasPrototypeSurface: async (request?: CanvasPrototypeSurfaceRequest) =>
      decodeCanvasPrototypeSurfacePreparation(
        await (request === undefined
          ? ipc.invoke(IPC_CHANNELS.canvasPrototypeSurface)
          : ipc.invoke(IPC_CHANNELS.canvasPrototypeSurface, request)),
      ),
    openCanvasPrototype: async (request: CanvasPrototypeOpenRequest) =>
      decodeCanvasPrototypeOpenResult(await ipc.invoke(IPC_CHANNELS.canvasPrototypeOpen, request)),
    sendCanvasPrototypeInput: async (surfaceId: string, input: unknown) => {
      await ipc.invoke(IPC_CHANNELS.canvasPrototypeInput, surfaceId, input);
    },
    resizeCanvasPrototype: async (surfaceId: string, width: number, height: number) => {
      await ipc.invoke(IPC_CHANNELS.canvasPrototypeResize, surfaceId, width, height);
    },
    closeCanvasPrototype: async (surfaceId: string) => {
      await ipc.invoke(IPC_CHANNELS.canvasPrototypeClose, surfaceId);
    },
    acknowledgeCanvasPrototypeFrame: async (surfaceId: string) => {
      await ipc.invoke(IPC_CHANNELS.canvasPrototypeDrawn, surfaceId);
    },
    answerCanvasPrototypeAppCall: async (surfaceId: string, id: number, payload: string) => {
      await ipc.invoke(IPC_CHANNELS.canvasPrototypeAppResult, surfaceId, id, payload);
    },
    presentBrowser: async (request: HumanBrowserRequest) =>
      decodeHumanBrowserIpcResult(
        await ipc.invoke(
          IPC_CHANNELS.browserHumanPresentation,
          decodeHumanBrowserIpcRequest(request),
        ),
      ),
    attachBrowserSurface: async (request: BrowserSurfaceRequest) => {
      validateBrowserSurfaceRequest(request);
      return decodeBrowserSurfaceState(
        await ipc.invoke(IPC_CHANNELS.browserSurfaceAttach, request),
      );
    },
    updateBrowserSurfaceBounds: (request: BrowserSurfaceRequest) => {
      validateBrowserSurfaceRequest(request);
      return invoke(IPC_CHANNELS.browserSurfaceBounds, request);
    },
    detachBrowserSurface: (request: Omit<BrowserSurfaceRequest, "bounds">) => {
      validateBrowserSurfaceIdentity(request);
      return invoke(IPC_CHANNELS.browserSurfaceDetach, request);
    },
    captureBrowserSurfacePreview: async (request: Omit<BrowserSurfaceRequest, "bounds">) => {
      validateBrowserSurfaceIdentity(request);
      const picture: unknown = await ipc.invoke(IPC_CHANNELS.browserSurfacePreview, request);
      return typeof picture === "string" && picture.startsWith("data:image/jpeg;base64,")
        ? picture
        : undefined;
    },
    readBrowserSurfaceTabIcons: async (request: BrowserSurfaceTabIconsRequest) => {
      validateBrowserSurfaceIdentity(request);
      if (
        !Array.isArray(request.known) ||
        request.known.length > 128 ||
        request.known.some(
          (entry) =>
            !isRecord(entry) ||
            typeof entry.tabId !== "string" ||
            entry.tabId.length === 0 ||
            entry.tabId.length > 128 ||
            typeof entry.revision !== "number" ||
            !Number.isSafeInteger(entry.revision) ||
            entry.revision < 0,
        )
      ) {
        return Promise.reject(new TypeError("Invalid Browser tab icon request."));
      }
      const rows: unknown = await ipc.invoke(IPC_CHANNELS.browserSurfaceTabIcons, request);
      // null is the host's clear refusal: this window does not own the
      // context. Anything else that is not an array is ignored.
      if (rows === null) return undefined;
      if (!Array.isArray(rows)) return [];
      const icons: BrowserSurfaceTabIcon[] = [];
      for (const row of rows) {
        if (
          !isRecord(row) ||
          typeof row.tabId !== "string" ||
          typeof row.revision !== "number" ||
          !Number.isSafeInteger(row.revision) ||
          typeof row.active !== "boolean"
        ) {
          continue;
        }
        // A tab that names an unacceptable image still exists: its row keeps
        // the revision so the host acknowledges it once and never resends the
        // rejected bytes, while the icon itself simply falls back to the globe.
        const dataUrl =
          typeof row.dataUrl === "string" && isSurfaceFaviconDataUrl(row.dataUrl)
            ? row.dataUrl
            : undefined;
        icons.push({
          tabId: row.tabId,
          revision: row.revision,
          active: row.active,
          ...(dataUrl === undefined ? {} : { dataUrl }),
          ...(row.sleeping === true ? { sleeping: true } : {}),
        });
      }
      return icons;
    },
    commandBrowserSurface: (
      request: Omit<BrowserSurfaceRequest, "bounds"> & {
        readonly command: "back" | "forward" | "reload" | "stop";
      },
    ) => {
      validateBrowserSurfaceIdentity(request);
      if (!["back", "forward", "reload", "stop"].includes(request.command)) {
        return Promise.reject(new TypeError("Invalid Browser surface command."));
      }
      return invoke(IPC_CHANNELS.browserSurfaceCommand, request);
    },
    selectBrowserSurfacePoint: async (
      request: Omit<BrowserSurfaceRequest, "bounds"> & {
        readonly enabled: boolean;
        readonly requestId: string;
        readonly forPick?: boolean;
      },
    ) => {
      validateBrowserSurfaceIdentity(request);
      if (
        typeof request.enabled !== "boolean" ||
        typeof request.requestId !== "string" ||
        !PROVIDER_INSTANCE_ID_PATTERN.test(request.requestId) ||
        (request.forPick !== undefined && typeof request.forPick !== "boolean")
      )
        throw new TypeError("Invalid Browser selection request.");
      return decodeBrowserSurfaceState(
        await ipc.invoke(IPC_CHANNELS.browserSurfacePoint, {
          contextId: request.contextId,
          threadId: request.threadId,
          enabled: request.enabled,
          requestId: request.requestId,
          ...(request.forPick === true ? { forPick: true } : {}),
        }),
      );
    },
    tabBrowserSurface: async (
      request: Omit<BrowserSurfaceRequest, "bounds"> & {
        readonly command: BrowserSurfaceTabCommand;
      },
    ) => {
      validateBrowserSurfaceIdentity(request);
      const command = request.command;
      if (
        !isRecord(command) ||
        (command.kind !== "open" &&
          ((command.kind !== "select" && command.kind !== "close") ||
            typeof command.tabId !== "string" ||
            command.tabId.length === 0 ||
            command.tabId.length > 64))
      ) {
        return Promise.reject(new TypeError("Invalid Browser tab command."));
      }
      return decodeBrowserSurfaceState(await ipc.invoke(IPC_CHANNELS.browserSurfaceTab, request));
    },
    findInBrowserSurface: async (request: BrowserSurfaceFindIpcRequest) => {
      await ipc.invoke(IPC_CHANNELS.browserSurfaceFind, decodeBrowserSurfaceFindRequest(request));
    },
    zoomBrowserSurface: async (request: BrowserSurfaceZoomIpcRequest) => {
      await ipc.invoke(IPC_CHANNELS.browserSurfaceZoom, decodeBrowserSurfaceZoomRequest(request));
    },
    subscribeBrowserSurfaceFind: (listener: (event: BrowserSurfaceFindEvent) => void) => {
      const receive: MaterialListener = (_event, value) => {
        const decoded = decodeBrowserSurfaceFindEvent(value);
        if (decoded !== undefined) listener(decoded);
      };
      ipc.on(IPC_CHANNELS.browserSurfaceFindEvent, receive);
      return () => ipc.removeListener(IPC_CHANNELS.browserSurfaceFindEvent, receive);
    },
    openBrowserExtensionPopup: async (request: ExtensionPopupRequest) => {
      const checked = validateExtensionPopupRequest(request);
      const answer: unknown = await ipc.invoke(IPC_CHANNELS.browserExtensionPopupOpen, checked);
      return { opened: isRecord(answer) && answer.opened === true };
    },
    closeBrowserExtensionPopup: () => invoke(IPC_CHANNELS.browserExtensionPopupClose),
    getComputerUseStatus: () => ipc.invoke(IPC_CHANNELS.computerUseStatus),
    requestComputerUsePermissions: () => ipc.invoke(IPC_CHANNELS.computerUsePermissions),
    openComputerUsePermissionSettings: async (permission?: "accessibility" | "screenRecording") => {
      await ipc.invoke(IPC_CHANNELS.computerUsePermissionSettings, permission);
    },
    checkComputerUseUpdates: () => ipc.invoke(IPC_CHANNELS.computerUseCheckUpdates),
    getManagedToolsStatus: async () =>
      decodeManagedToolsStatus(await ipc.invoke(IPC_CHANNELS.managedToolsStatus)),
    checkManagedToolUpdates: async (tool?: string) => {
      if (tool !== undefined && (typeof tool !== "string" || tool.length === 0 || tool.length > 64))
        return Promise.reject(new TypeError("Invalid managed tool."));
      return decodeManagedToolsStatus(
        await ipc.invoke(IPC_CHANNELS.managedToolsCheckUpdates, tool),
      );
    },
    setManagedToolAutomaticUpdates: async (enabled: boolean) => {
      if (typeof enabled !== "boolean") {
        return Promise.reject(new TypeError("Invalid update setting."));
      }
      return decodeManagedToolsStatus(
        await ipc.invoke(IPC_CHANNELS.managedToolsConfigure, { automaticUpdates: enabled }),
      );
    },
    ...appUpdateMethods(ipc),
    readBundledWhatsNew: async () =>
      decodeBundledWhatsNew(await ipc.invoke(IPC_CHANNELS.appUpdateWhatsNew)),
    acknowledgeWhatsNew: () => invoke(IPC_CHANNELS.appUpdateWhatsNewAck),
    openBrowserExternal: (url: string) => {
      validateExternalBrowserUrl(url);
      return invoke(IPC_CHANNELS.browserSurfaceOpenExternal, url);
    },
    clearProviderCredential: async (providerInstanceId: string) => {
      validateProviderInstanceId(providerInstanceId);
      try {
        await invokeBrokered(IPC_CHANNELS.clearProviderCredential, providerInstanceId);
      } catch (error) {
        if (needsNewerOctant(error)) throw error;
        throw new Error("Octant could not clear the provider credential.");
      }
    },
    close: () => invoke(IPC_CHANNELS.close),
    getHostCapabilities: async () => {
      const value = await ipc.invoke(IPC_CHANNELS.hostCapabilities);
      if (
        !isRecord(value) ||
        typeof value.sidebarVibrancySupported !== "boolean" ||
        typeof value.liveBrowserSupported !== "boolean" ||
        typeof value.liveSimulatorFrameSupported !== "boolean" ||
        typeof value.liveAndroidFrameSupported !== "boolean"
      ) {
        throw new Error("Octant received invalid host capabilities.");
      }
      return Object.freeze({
        sidebarVibrancySupported: value.sidebarVibrancySupported,
        liveBrowserSupported: value.liveBrowserSupported,
        ...(value.embeddedBrowserSupported === true ? { embeddedBrowserSupported: true } : {}),
        liveSimulatorFrameSupported: value.liveSimulatorFrameSupported,
        liveAndroidFrameSupported: value.liveAndroidFrameSupported,
      });
    },
    // Mirrors the window this host actually creates: `resolveWindowPresentation`
    // gives macOS the hiddenInset titlebar and every other platform a framed
    // window. The renderer reserves the titlebar inset only on the former.
    windowChrome: platform === "darwin" ? "hidden-inset" : "system-frame",
    initialProjectTarget: frozenInitialProjectTarget,
    maximizeOrRestore: () => invoke(IPC_CHANNELS.maximizeOrRestore),
    minimize: () => invoke(IPC_CHANNELS.minimize),
    openCodeExternalEditor: (request: CodeExternalEditorRequest) => {
      // The decoded value crosses the bridge, not the raw renderer payload.
      return invokeBrokered(
        IPC_CHANNELS.openCodeExternalEditor,
        decodeCodeExternalEditorRequest(request),
      ).then(() => undefined);
    },
    listOpenInApplications: async () => {
      const value: unknown = await ipc.invoke(IPC_CHANNELS.listOpenInApplications);
      if (!Array.isArray(value) || !value.every(isOpenInApplicationDescriptor)) {
        throw new Error("Octant received an invalid Open in application catalogue.");
      }
      return Object.freeze(value.map((entry) => Object.freeze({ ...entry })));
    },
    openCodeCheckoutInApplication: (request: CodeCheckoutOpenRequest) => {
      return invokeBrokered(
        IPC_CHANNELS.openCodeCheckoutInApplication,
        decodeCodeCheckoutOpenRequest(request),
      ).then(() => undefined);
    },
    openTerminalPathInApplication: (request: TerminalPathOpenRequest) => {
      return invokeBrokered(
        IPC_CHANNELS.openTerminalPathInApplication,
        decodeTerminalPathOpenRequest(request),
      ).then(decodeTerminalPathOpenOutcome);
    },
    openInNewWindow: async (target: ProjectWindowTarget) => {
      validateProjectWindowTarget(target);
      await invoke(IPC_CHANNELS.openInNewWindow, target);
    },
    previewHandoff: (request: PreviewHandoffRequest) => {
      validatePreviewHandoffRequest(request);
      return invokeBrokered(IPC_CHANNELS.previewHandoff, request).then(() => undefined);
    },
    requestCodeOperationApproval: async (
      request: CodeOperationApprovalRequest,
      presentation?: { readonly projectId: string; readonly composerId: string },
    ) => {
      // The main-process IPC handler performs the authoritative contract decode. Keep the
      // sandboxed preload free of runtime package imports so the bridge can be exposed.
      if (presentation !== undefined) validateCodeOperationApprovalPresentation(presentation);
      const value =
        presentation === undefined
          ? await invokeBrokered(IPC_CHANNELS.requestCodeOperationApproval, request)
          : await invokeBrokered(IPC_CHANNELS.requestCodeOperationApproval, request, presentation);
      if (value === undefined) return undefined;
      if (typeof value !== "string" || !PROVIDER_INSTANCE_ID_PATTERN.test(value)) {
        throw new Error("Octant received an invalid approval receipt.");
      }
      return value as CodeApprovalId;
    },
    updateCodeOperationApprovalAnchor: (anchor: CodeOperationApprovalAnchor) => {
      validateCodeOperationApprovalAnchor(anchor);
      return invoke(IPC_CHANNELS.updateCodeOperationApprovalAnchor, anchor);
    },
    cancelCodeOperationApproval: () => invoke(IPC_CHANNELS.cancelCodeOperationApproval),
    setRendererOverlayOpen: (open: boolean) =>
      invoke(IPC_CHANNELS.setRendererOverlayOpen, open === true),
    readDiagnosticBuild: async () => {
      const { currentVersion: version } = decodeAppUpdateState(
        await ipc.invoke(IPC_CHANNELS.appUpdateState),
      );
      const source =
        typeof __OCTANT_RELEASE_SOURCE__ === "undefined" ? null : __OCTANT_RELEASE_SOURCE__;
      return { version, ...(source?.version === version ? { commit: source.commit } : {}) };
    },
    ...(applicationIdentity === undefined ? {} : { applicationIdentity }),
    ...(applicationIdentity?.data === undefined
      ? {}
      : {
          readNightlyData: async () =>
            decodeNightlyDataState(await ipc.invoke(IPC_CHANNELS.nightlyDataState)),
          chooseNightlyData: async (choice: NightlyDataChoice) =>
            decodeNightlyDataState(await ipc.invoke(IPC_CHANNELS.nightlyDataChoose, choice)),
          removeNightlyTestData: async () =>
            decodeNightlyDataState(await ipc.invoke(IPC_CHANNELS.nightlyDataRemove)),
          ...(applicationIdentity.data === "test-data"
            ? {
                previewNightlyOctantImport: async () =>
                  decodeNightlyOctantImportPreview(
                    await ipc.invoke(IPC_CHANNELS.nightlyDataImportPreview),
                  ),
                importNightlyOctantData: async (copyKeys: boolean) =>
                  decodeNightlyOctantImportOutcome(
                    await ipc.invoke(IPC_CHANNELS.nightlyDataImport, copyKeys === true),
                  ),
              }
            : {}),
          relaunchNightly: async () => {
            const outcome: unknown = await ipc.invoke(IPC_CHANNELS.nightlyDataRelaunch);
            const kind = isRecord(outcome) ? outcome.kind : undefined;
            if (kind !== "relaunching" && kind !== "unchanged")
              throw new Error("Octant Nightly returned an invalid relaunch outcome.");
            return Object.freeze({ kind });
          },
        }),
    ...(localUpdatePreferences ? { appUpdatePreferenceScope: "local" as const } : {}),
    // Nightly never offers to install, open or remove itself, so its bridge
    // carries none of the row's requests.
    ...(localUpdatePreferences || nightlyClient || applicationIdentity !== undefined
      ? {}
      : {
          readNightlyInstall: async () =>
            decodeNightlyInstallState(await ipc.invoke(IPC_CHANNELS.nightlyInstallState)),
          installNightly: async () =>
            decodeNightlyInstallState(await ipc.invoke(IPC_CHANNELS.nightlyInstall)),
          openNightly: async () =>
            decodeNightlyInstallState(await ipc.invoke(IPC_CHANNELS.nightlyInstallOpen)),
          removeNightly: async () =>
            decodeNightlyInstallState(await ipc.invoke(IPC_CHANNELS.nightlyInstallRemove)),
        }),
    // Where Octant's host keeps its data belongs to Octant itself, never to a
    // Nightly client of it or a window paired to another computer.
    ...(localUpdatePreferences || nightlyClient || applicationIdentity !== undefined
      ? {}
      : {
          readDataFolder: async () =>
            decodeDataFolderState(await ipc.invoke(IPC_CHANNELS.dataFolderState)),
          chooseDataFolder: async () =>
            decodeDataFolderChoice(await ipc.invoke(IPC_CHANNELS.dataFolderChoose)),
          moveDataFolder: async () =>
            decodeDataFolderMoveStart(await ipc.invoke(IPC_CHANNELS.dataFolderMove)),
          cancelDataFolderMove: async () =>
            decodeDataFolderState(await ipc.invoke(IPC_CHANNELS.dataFolderCancelMove)),
          trashPreviousDataFolder: async () =>
            decodeDataFolderState(await ipc.invoke(IPC_CHANNELS.dataFolderTrashPrevious)),
          ...(platform === "darwin"
            ? {
                revealDataFolder: async () => {
                  await ipc.invoke(IPC_CHANNELS.revealDataFolder);
                },
              }
            : {}),
        }),
    // Present in every window of an app that runs its own host, Nightly on its
    // own data included; never on a client of another host.
    ...(localUpdatePreferences ||
    nightlyClient ||
    (applicationIdentity !== undefined && applicationIdentity.data !== "test-data")
      ? {}
      : {
          readBackupRestore: async () =>
            decodeBackupRestoreState(await ipc.invoke(IPC_CHANNELS.backupRestoreState)),
          restoreBackup: async () =>
            decodeBackupRestoreOutcome(await ipc.invoke(IPC_CHANNELS.backupRestore)),
        }),
    // The background service and login item belong to Octant itself, never to
    // a Nightly client of it.
    ...(localUpdatePreferences || nightlyClient || applicationIdentity !== undefined
      ? {}
      : {
          readBackgroundHost: async () =>
            decodeBackgroundHostState(await ipc.invoke(IPC_CHANNELS.backgroundHostState)),
          changeBackgroundHost: async (change: BackgroundHostChange) => {
            const decoded = decodeBackgroundHostChange(change);
            if (decoded === undefined)
              return Promise.reject(new TypeError("Invalid background setting."));
            return decodeBackgroundHostState(
              await ipc.invoke(IPC_CHANNELS.backgroundHostChange, decoded),
            );
          },
          subscribeKeepAwakeStatus: (listener: (status: KeepAwakeStatus) => void) => {
            let active = true;
            let receivedLive = false;
            const receive: MaterialListener = (_event, value) => {
              try {
                const status = decodeKeepAwakeStatus(value);
                if (!active) return;
                receivedLive = true;
                listener(status);
              } catch {
                // Ignore malformed native status instead of widening the bridge.
              }
            };
            ipc.on(IPC_CHANNELS.keepAwakeStatus, receive);
            void ipc
              .invoke(IPC_CHANNELS.keepAwakeStatus)
              .then((value) => {
                if (active && !receivedLive) listener(decodeKeepAwakeStatus(value));
              })
              .catch(() => {
                // A refused or malformed snapshot leaves live updates active.
              });
            return () => {
              active = false;
              ipc.removeListener(IPC_CHANNELS.keepAwakeStatus, receive);
            };
          },
          refreshKeepAwakeStatus: async () =>
            decodeKeepAwakeStatus(await ipc.invoke(IPC_CHANNELS.keepAwakeRefresh)),
        }),
    projectWindowCapability,
    subscribeProjectWindowCapability: (listener: (capability: string) => void) => {
      let active = true;
      let observedCapability = projectWindowCapability;
      const publish = (value: unknown): void => {
        if (
          !active ||
          typeof value !== "string" ||
          !PROJECT_WINDOW_CAPABILITY_PATTERN.test(value) ||
          value === observedCapability
        ) {
          return;
        }
        observedCapability = value;
        listener(value);
      };
      const receive: MaterialListener = (_event, value) => {
        publish(value);
      };
      ipc.on(IPC_CHANNELS.projectWindowCapability, receive);
      void ipc.invoke(IPC_CHANNELS.projectWindowCapability).then(publish, () => undefined);
      return () => {
        active = false;
        ipc.removeListener(IPC_CHANNELS.projectWindowCapability, receive);
      };
    },
    ...(windowId === undefined ? {} : { windowId }),
    providerCredentialStatus: async (providerInstanceId: string) => {
      validateProviderInstanceId(providerInstanceId);
      let value: unknown;
      try {
        value = await invokeBrokered(IPC_CHANNELS.providerCredentialStatus, providerInstanceId);
      } catch (error) {
        if (needsNewerOctant(error)) throw error;
        throw new Error("Octant could not check the provider credential.");
      }
      if (value !== "stored" && value !== "missing" && value !== "unavailable") {
        throw new Error("Octant received an invalid provider credential status.");
      }
      return value;
    },
    resetBounds: () => invoke(IPC_CHANNELS.resetBounds),
    selectProjectRoot: async (projectType: BoundProjectType) => {
      if (!isPreloadFolderRoute(projectType)) {
        throw new TypeError("Invalid Project type.");
      }
      try {
        return decodeProjectRootPickerResult(
          await invokeBrokered(IPC_CHANNELS.selectProjectRoot, projectType),
        );
      } catch (error) {
        // ipcRenderer.invoke recreates main-process errors with a remote
        // context prefix; rethrow the allowlisted guidance verbatim so the
        // renderer can surface it.
        const message = error instanceof Error ? error.message : "";
        if (message.includes("Choose an accessible directory.")) {
          throw new Error("Choose an accessible directory.");
        }
        throw error;
      }
    },
    selectProjectRoots: async (projectType: BoundProjectType) => {
      if (!isPreloadFolderRoute(projectType)) {
        throw new TypeError("Invalid Project type.");
      }
      try {
        return decodeProjectRootsPickerResult(
          await invokeBrokered(IPC_CHANNELS.selectProjectRoot, projectType, "several"),
        );
      } catch (error) {
        // Only the main process's fixed guidance reaches the renderer verbatim.
        const message = error instanceof Error ? error.message : "";
        const guidance = /Choose at most \d+ folders at a time\./.exec(message)?.[0];
        if (guidance !== undefined) throw new Error(guidance);
        throw error;
      }
    },
    selectLocalPluginFolder: async () =>
      decodePickerReceiptResult(
        await invokeBrokered(IPC_CHANNELS.selectLocalPluginFolder),
        "local plugin folder",
      ),
    selectSkillFolder: async () =>
      decodePickerReceiptResult(
        await invokeBrokered(IPC_CHANNELS.selectSkillFolder),
        "skill folder",
      ),
    selectWorktreeFolder: async () =>
      decodePickerReceiptResult(
        await invokeBrokered(IPC_CHANNELS.selectWorktreeFolder),
        "worktree folder",
      ),
    selectRuntimeBinary: async () =>
      decodePickerReceiptResult(await invokeBrokered(IPC_CHANNELS.selectRuntimeBinary), "binary"),
    saveSupportBundle: async () => {
      let answer: unknown;
      try {
        answer = await invokeBrokered(IPC_CHANNELS.saveSupportBundle);
      } catch (error) {
        if (needsNewerOctant(error)) throw error;
        // The main process's own sentence arrives with a remote-call prefix;
        // the renderer gets one fixed sentence.
        throw new Error("Octant could not save the diagnostics. Nothing was written.");
      }
      return decodeSupportBundleSaveResult(answer);
    },
    downloadThreadVideoArchive: async (ticket: string) =>
      (await ipc.invoke(IPC_CHANNELS.downloadThreadVideoArchive, ticket)) === true,
    saveBrowserProofScreenshots: async (
      pictures: ReadonlyArray<{ readonly fileNumber: number; readonly dataUrl: string }>,
    ) => {
      let answer: unknown;
      try {
        // The folder is chosen for the files' places and types alone, then
        // each file goes in a call of its own: one message carrying every
        // recording of a thread could hold gigabytes.
        const chosen: unknown = await ipc.invoke(
          IPC_CHANNELS.saveBrowserProofScreenshots,
          pictures.map((picture) => ({
            fileNumber: picture.fileNumber,
            mime: /^data:([^;,]*)/.exec(picture.dataUrl)?.[1] ?? "",
          })),
        );
        if (!isRecord(chosen) || chosen.kind !== "chosen" || typeof chosen.saveId !== "string") {
          answer = chosen;
        } else {
          for (const picture of pictures) {
            answer = await ipc.invoke(IPC_CHANNELS.writeBrowserProofScreenshot, {
              saveId: chosen.saveId,
              fileNumber: picture.fileNumber,
              dataUrl: picture.dataUrl,
            });
          }
        }
      } catch (error) {
        // The main process's sentence names a file or says what to do; any
        // other text could carry a path, so only these fixed ones pass.
        const message = error instanceof Error ? error.message : "";
        const known =
          /A file named browser-check-\d\d\.[a-z]+ is already in that folder\. Nothing was written\./.exec(
            message,
          );
        throw new Error(
          known?.[0] ?? "Octant could not save the screenshots. Nothing more was written.",
        );
      }
      return decodeBrowserProofSaveResult(answer);
    },
    ...(platform === "darwin"
      ? {
          listCaptureWindows: async () =>
            decodeCaptureWindowList(await ipc.invoke(IPC_CHANNELS.windowCaptureList)),
          requestCaptureWindowPermission: async () =>
            decodeCaptureWindowPermission(await ipc.invoke(IPC_CHANNELS.windowCapturePermission)),
          captureWindow: async (windowId: string) => {
            if (typeof windowId !== "string" || windowId.length === 0 || windowId.length > 256)
              throw new TypeError("Invalid window to capture.");
            return decodeCaptureWindowResult(
              await ipc.invoke(IPC_CHANNELS.windowCaptureTake, windowId),
            );
          },
          openFullDiskAccessSettings: async () => {
            await ipc.invoke(IPC_CHANNELS.openFullDiskAccessSettings);
          },
          revealAppInFinder: async () => {
            await ipc.invoke(IPC_CHANNELS.revealAppInFinder);
          },
        }
      : {}),
    setProviderCredential: async (providerInstanceId: string, credential: string) => {
      validateProviderInstanceId(providerInstanceId);
      if (
        typeof credential !== "string" ||
        credential.length === 0 ||
        new TextEncoder().encode(credential).byteLength > MAX_PROVIDER_CREDENTIAL_BYTES
      ) {
        throw new TypeError("Invalid provider credential.");
      }
      try {
        await invokeBrokered(IPC_CHANNELS.setProviderCredential, providerInstanceId, credential);
      } catch (error) {
        if (needsNewerOctant(error)) throw error;
        throw new Error("Octant could not store the provider credential.");
      }
    },
    listProviderApiKeys: async (providerInstanceId: string) => {
      validateProviderInstanceId(providerInstanceId);
      return decodeProviderApiKeySummaries(
        await invokeApiKey(IPC_CHANNELS.listProviderApiKeys, providerInstanceId),
      );
    },
    addProviderApiKey: async (providerInstanceId: string, credential: string, label?: string) => {
      validateProviderInstanceId(providerInstanceId);
      validateProviderApiKeySecret(credential);
      if (label !== undefined && typeof label !== "string") {
        throw new TypeError("Invalid API key label.");
      }
      return decodeProviderApiKeySummary(
        await invokeApiKey(IPC_CHANNELS.addProviderApiKey, providerInstanceId, credential, label),
      );
    },
    renameProviderApiKey: async (providerInstanceId: string, keyId: string, label: string) => {
      validateProviderInstanceId(providerInstanceId);
      if (typeof keyId !== "string" || typeof label !== "string") {
        throw new TypeError("Invalid API key request.");
      }
      await invokeApiKey(IPC_CHANNELS.renameProviderApiKey, providerInstanceId, keyId, label);
    },
    replaceProviderApiKey: async (
      providerInstanceId: string,
      keyId: string,
      credential: string,
    ) => {
      validateProviderInstanceId(providerInstanceId);
      validateProviderApiKeySecret(credential);
      if (typeof keyId !== "string") throw new TypeError("Invalid API key request.");
      await invokeApiKey(IPC_CHANNELS.replaceProviderApiKey, providerInstanceId, keyId, credential);
    },
    removeProviderApiKey: async (providerInstanceId: string, keyId: string) => {
      validateProviderInstanceId(providerInstanceId);
      if (typeof keyId !== "string") throw new TypeError("Invalid API key request.");
      await invokeApiKey(IPC_CHANNELS.removeProviderApiKey, providerInstanceId, keyId);
    },
    setActiveProviderApiKey: async (providerInstanceId: string, keyId: string) => {
      validateProviderInstanceId(providerInstanceId);
      if (typeof keyId !== "string") throw new TypeError("Invalid API key request.");
      await invokeApiKey(IPC_CHANNELS.setActiveProviderApiKey, providerInstanceId, keyId);
    },
    moveProviderApiKey: async (
      providerInstanceId: string,
      keyId: string,
      direction: "up" | "down",
    ) => {
      validateProviderInstanceId(providerInstanceId);
      if (typeof keyId !== "string" || (direction !== "up" && direction !== "down")) {
        throw new TypeError("Invalid API key request.");
      }
      await invokeApiKey(IPC_CHANNELS.moveProviderApiKey, providerInstanceId, keyId, direction);
    },
    setSidebarMaterialPreference: (preference: SidebarMaterialPreference) => {
      if (preference !== "opaque" && preference !== "system") {
        return Promise.reject(new TypeError("Invalid sidebar material preference."));
      }
      return invoke(IPC_CHANNELS.sidebarMaterialPreference, preference);
    },
    setSidebarVibrancyMode: (mode: SidebarVibrancyMode) => {
      if (mode !== "off" && mode !== "subtle" && mode !== "strong") {
        return Promise.reject(new TypeError("Invalid sidebar vibrancy mode."));
      }
      return invoke(IPC_CHANNELS.sidebarVibrancyMode, mode);
    },
    setApprovalSurfacePalette: (palette: CodeOperationApprovalPalette) => {
      // A palette carries no authority, and the main process decodes it
      // authoritatively before any approval document is built with it.
      return invoke(IPC_CHANNELS.approvalSurfacePalette, palette);
    },
    subscribeWindowFullScreen: (listener: (fullScreen: boolean) => void) => {
      const receive: MaterialListener = (_event, fullScreen) => {
        if (typeof fullScreen === "boolean") listener(fullScreen);
      };
      ipc.on(IPC_CHANNELS.windowFullScreen, receive);
      return () => ipc.removeListener(IPC_CHANNELS.windowFullScreen, receive);
    },
    subscribeWindowActive: (listener: (active: boolean) => void) => {
      const receive: MaterialListener = (_event, active) => {
        if (typeof active === "boolean") listener(active);
      };
      ipc.on(IPC_CHANNELS.windowActive, receive);
      return () => ipc.removeListener(IPC_CHANNELS.windowActive, receive);
    },
    subscribeResolvedMaterial: (listener: (material: ResolvedSidebarMaterial) => void) => {
      const receive: MaterialListener = (_event, material) => {
        if (material === "opaque" || material === "translucent") listener(material);
      };
      ipc.on(IPC_CHANNELS.resolvedMaterial, receive);
      return () => ipc.removeListener(IPC_CHANNELS.resolvedMaterial, receive);
    },
    subscribeResolvedSidebarVibrancy: (listener: (material: HostWindowMaterial | null) => void) => {
      const receive: MaterialListener = (_event, material) => {
        if (
          material === "glass" ||
          material === "sidebar" ||
          material === "mica" ||
          material === null
        )
          listener(material);
      };
      ipc.on(IPC_CHANNELS.resolvedSidebarVibrancy, receive);
      return () => ipc.removeListener(IPC_CHANNELS.resolvedSidebarVibrancy, receive);
    },
    subscribeResolvedGlassRefusal: (listener: (refusal: GlassRefusalReason | null) => void) => {
      const receive: MaterialListener = (_event, refusal) => {
        if (refusal === null) listener(null);
        else {
          const reason = GLASS_REFUSAL_REASONS.find((candidate) => candidate === refusal);
          if (reason !== undefined) listener(reason);
        }
      };
      ipc.on(IPC_CHANNELS.resolvedGlassRefusal, receive);
      return () => ipc.removeListener(IPC_CHANNELS.resolvedGlassRefusal, receive);
    },
    subscribeBrowserSurfaceState: (listener: (state: BrowserSurfaceState) => void) => {
      const receive: MaterialListener = (_event, value) => {
        try {
          listener(decodeBrowserSurfaceState(value));
        } catch {
          // Ignore malformed native state instead of widening the preload bridge.
        }
      };
      ipc.on(IPC_CHANNELS.browserSurfaceState, receive);
      return () => ipc.removeListener(IPC_CHANNELS.browserSurfaceState, receive);
    },
    subscribeCodeDeepLinks: (listener: (target: unknown) => void) => {
      const receive: DeepLinkListener = (_event, target) => listener(target);
      ipc.on(IPC_CHANNELS.desktopDeepLink, receive);
      return () => ipc.removeListener(IPC_CHANNELS.desktopDeepLink, receive);
    },
    subscribeCanvasPrototypeEvents: (listener: (event: unknown) => void) => {
      const receive: MaterialListener = (_event, value) => listener(value);
      ipc.on(IPC_CHANNELS.canvasPrototypeEvent, receive);
      return () => ipc.removeListener(IPC_CHANNELS.canvasPrototypeEvent, receive);
    },
    subscribeOpenSettings: (listener: () => void) => {
      const receive: SettingsOpenListener = () => listener();
      ipc.on(IPC_CHANNELS.openSettings, receive);
      return () => ipc.removeListener(IPC_CHANNELS.openSettings, receive);
    },
    subscribeQuitShortcutHint: (listener: () => void) => {
      const receive: SettingsOpenListener = () => listener();
      ipc.on(IPC_CHANNELS.quitShortcutHint, receive);
      return () => ipc.removeListener(IPC_CHANNELS.quitShortcutHint, receive);
    },
    ...filesCloseMethods(ipc),
    setQuitShortcutSecondPress: (needed: boolean) => {
      void ipc
        .invoke(IPC_CHANNELS.quitShortcutSecondPress, needed !== false)
        .catch(() => undefined);
    },
    subscribeViewMenuCommand: (
      listener: (command: "toggle-sidebar" | "toggle-terminal" | "toggle-environment") => void,
    ) => {
      const receive: MaterialListener = (_event, value) => {
        if (
          value === "toggle-sidebar" ||
          value === "toggle-terminal" ||
          value === "toggle-environment"
        )
          listener(value);
      };
      ipc.on(IPC_CHANNELS.viewMenuCommand, receive);
      return () => ipc.removeListener(IPC_CHANNELS.viewMenuCommand, receive);
    },
    setViewMenuShortcuts: (shortcuts: {
      readonly "toggle-sidebar"?: string;
      readonly "toggle-terminal"?: string;
    }) => {
      const sidebar = shortcuts["toggle-sidebar"];
      const terminal = shortcuts["toggle-terminal"];
      void ipc
        .invoke(IPC_CHANNELS.viewMenuShortcuts, {
          ...(typeof sidebar === "string" ? { "toggle-sidebar": sidebar } : {}),
          ...(typeof terminal === "string" ? { "toggle-terminal": terminal } : {}),
        })
        .catch(() => undefined);
    },
    subscribeStartNewAgent: (listener: () => void) => {
      const receive: AgentStartListener = () => listener();
      ipc.on(IPC_CHANNELS.startNewAgent, receive);
      return () => ipc.removeListener(IPC_CHANNELS.startNewAgent, receive);
    },
    // A Nightly client never carries Octant-only administration: the members
    // are absent rather than refusing, so the screens that need them hide.
    ...(nightlyClient
      ? { managedInOctant: true as const }
      : {
          testComputerUse: () => ipc.invoke(IPC_CHANNELS.computerUseTest),
          subscribeWindowAskRequest: (listener: (request: WindowAskRequestPayload) => void) => {
            const receive: MaterialListener = (_event, value) => {
              const request = decodeWindowAskRequest(value);
              if (request !== undefined) listener(request);
            };
            ipc.on(IPC_CHANNELS.windowAskRequest, receive);
            return () => ipc.removeListener(IPC_CHANNELS.windowAskRequest, receive);
          },
          replyWindowAsk: async (
            requestId: number,
            answer:
              | { readonly kind: "shown" }
              | { readonly kind: "choice"; readonly index: number },
          ) => {
            if (
              !Number.isSafeInteger(requestId) ||
              requestId < 1 ||
              (answer.kind !== "shown" &&
                !(
                  answer.kind === "choice" &&
                  Number.isSafeInteger(answer.index) &&
                  answer.index >= 0
                ))
            )
              throw new TypeError("Invalid window question reply.");
            return (
              (await ipc.invoke(
                IPC_CHANNELS.windowAskReply,
                answer.kind === "shown"
                  ? { requestId, answer: "shown" }
                  : { requestId, answer: "choice", index: answer.index },
              )) === true
            );
          },
          updateRemoteServerPreview: async (previewId: string, command: unknown) =>
            (await ipc.invoke(IPC_CHANNELS.remoteServerPreview, previewId, command)) === true,
          openSshHostSessionBrowser: async (request: SshHostSessionBrowserRequest) => {
            const checked = sshHostSessionBrowserRequest(request);
            if (!checked) return false;
            try {
              return (await ipc.invoke(IPC_CHANNELS.sshHostSessionBrowserOpen, checked)) === true;
            } catch {
              return false;
            }
          },
          closeSshHostSessionBrowser: async (attachmentId: string) => {
            if (typeof attachmentId === "string" && PROVIDER_INSTANCE_ID_PATTERN.test(attachmentId))
              await invoke(IPC_CHANNELS.sshHostSessionBrowserClose, attachmentId);
          },
          openRemoteServerPage: async (
            request: unknown,
          ): Promise<RemoteServerPageBridgeOutcome> => {
            try {
              return decodeRemoteServerPageOutcome(
                await ipc.invoke(IPC_CHANNELS.remoteServerPageOpen, request),
              );
            } catch {
              return { kind: "refused", message: "Octant could not open this server." };
            }
          },
          openRemotePortForward: async (
            request: unknown,
          ): Promise<RemotePortForwardBridgeOutcome> => {
            try {
              return decodeRemotePortForwardOutcome(
                await ipc.invoke(IPC_CHANNELS.remotePortForwardOpen, request),
              );
            } catch {
              return { kind: "refused", message: "Octant could not forward this port." };
            }
          },
          closeRemotePortForward: async (forwardId: string): Promise<boolean> => {
            try {
              return (await ipc.invoke(IPC_CHANNELS.remotePortForwardClose, forwardId)) === true;
            } catch {
              return false;
            }
          },
          forgetRemoteServerPages: async (hostId: string) => {
            const outcome = (await ipc
              .invoke(IPC_CHANNELS.remoteServerPageForgetHost, hostId)
              .catch(() => null)) as {
              readonly status?: unknown;
              readonly message?: unknown;
            } | null;
            return outcome?.status === "forgotten"
              ? { status: "forgotten" as const }
              : {
                  status: "incomplete" as const,
                  ...(typeof outcome?.message === "string" ? { message: outcome.message } : {}),
                };
          },
          subscribeRemoteServerPageSigning: (signer: (request: unknown) => Promise<unknown>) => {
            const receive: DeepLinkListener = (_event, message) => {
              if (typeof message !== "object" || message === null) return;
              const { requestId, request } = message as {
                readonly requestId?: unknown;
                readonly request?: unknown;
              };
              if (typeof requestId !== "string") return;
              void signer(request)
                .catch(() => ({ status: "refused" }))
                .then((signing) =>
                  ipc.invoke(IPC_CHANNELS.remoteServerPageSigned, { requestId, signing }),
                )
                .catch(() => undefined);
            };
            ipc.on(IPC_CHANNELS.remoteServerPageSign, receive);
            return () => ipc.removeListener(IPC_CHANNELS.remoteServerPageSign, receive);
          },
          requestQuit: () => {
            void ipc.invoke(IPC_CHANNELS.requestQuit).catch(() => undefined);
          },
          // Settings › Agent access. Main checks the request against the
          // contract and adds the desktop secret, which this preload never holds.
          agentAccessRequest: async (request: unknown) => {
            const answer = (await ipc.invoke(IPC_CHANNELS.agentAccessRequest, request)) as {
              readonly status?: unknown;
              readonly body?: unknown;
            } | null;
            if (typeof answer?.status !== "number") {
              throw new Error("Octant agent access is unavailable.");
            }
            return { status: answer.status, body: answer.body };
          },
          // An organization sign-in with a device code. Main checks the
          // request's shape and adds the desktop secret; the code it returns is
          // shown only in this local window.
          providerDeviceSignIn: async (request: unknown) => {
            const answer = (await ipc.invoke(IPC_CHANNELS.providerDeviceSignIn, request)) as {
              readonly status?: unknown;
              readonly body?: unknown;
            } | null;
            if (typeof answer?.status !== "number") {
              throw new Error("Octant sign-in with a code is unavailable.");
            }
            return { status: answer.status, body: answer.body };
          },
          hubAdministrationRequest: async (operation: string, body?: unknown) => {
            // Main refuses an unknown operation; the preload stays free of the
            // operation table because its body decoders pull in npm modules a
            // sandboxed preload cannot require.
            if (typeof operation !== "string") {
              throw new TypeError("Invalid hub request.");
            }
            const answer = (await ipc.invoke(
              IPC_CHANNELS.hubAdministrationRequest,
              operation,
              body,
            )) as {
              readonly status?: unknown;
              readonly body?: unknown;
            } | null;
            if (typeof answer?.status !== "number") {
              throw new Error("Octant hub controls are unavailable.");
            }
            return { status: answer.status, body: answer.body };
          },
          // A Mac owner device's unlock key. The bridge can make the key (its public
          // half comes back), sign one owner unlock challenge, and forget the key.
          // It cannot return the private key or sign any other text.
          ownerUnlockMakeKey: async () =>
            decodeOwnerUnlockOutcome(await ipc.invoke(IPC_CHANNELS.ownerUnlockMake)),
          ownerUnlockSign: async (challenge: OwnerUnlockChallenge) =>
            decodeOwnerUnlockOutcome(
              await ipc.invoke(IPC_CHANNELS.ownerUnlockSign, {
                challengeId: challenge.challengeId,
                nonce: challenge.nonce,
                hostMemberId: challenge.hostMemberId,
                ownerMemberId: challenge.ownerMemberId,
                method: challenge.method,
                path: challenge.path,
                bodyHash: challenge.bodyHash,
                expiresAt: challenge.expiresAt,
              }),
            ),
          ownerUnlockForgetKey: async () =>
            decodeOwnerUnlockOutcome(await ipc.invoke(IPC_CHANNELS.ownerUnlockForget)),
          getPrivateListenerStatus: async () =>
            decodePrivateListenerStatus(await ipc.invoke(IPC_CHANNELS.privateListenerStatus)),
          enablePrivateListener: async (request: PrivateListenerEnableRequest) => {
            validatePrivateListenerEnableRequest(request);
            try {
              return decodePrivateListenerStatus(
                await ipc.invoke(
                  IPC_CHANNELS.privateListenerEnable,
                  listenerEnablePayload(request),
                ),
              );
            } catch {
              throw new Error("Octant could not enable the private listener.");
            }
          },
          restartPrivateListener: async (request: PrivateListenerEnableRequest) => {
            validatePrivateListenerEnableRequest(request);
            try {
              return decodePrivateListenerStatus(
                await ipc.invoke(
                  IPC_CHANNELS.privateListenerRestart,
                  listenerEnablePayload(request),
                ),
              );
            } catch {
              throw new Error("Octant could not restart the private listener.");
            }
          },
          disablePrivateListener: async () => {
            try {
              return decodePrivateListenerStatus(
                await ipc.invoke(IPC_CHANNELS.privateListenerDisable),
              );
            } catch {
              throw new Error("Octant could not disable the private listener.");
            }
          },
          mintRemotePairingTicket: async (sourceClass: RemotePairingTicketSourceClass) => {
            if (
              sourceClass !== "loopback" &&
              sourceClass !== "lan-private" &&
              sourceClass !== "tailscale"
            ) {
              throw new TypeError("Invalid pairing source class.");
            }
            return decodeRemoteMintedTicket(
              await invokeRemote(IPC_CHANNELS.remotePairingTicket, sourceClass),
            );
          },
          listRemotePairingRequests: async () =>
            decodeRemotePendingList(await invokeRemote(IPC_CHANNELS.remotePairingRequests)),
          approveRemotePairingRequest: async (
            ticketId: string,
            accessLevel?: RemoteDeviceAccessLevel,
          ) => {
            validateRemoteUuid(ticketId);
            if (accessLevel !== undefined && !isDeviceAccessLevel(accessLevel)) {
              throw new TypeError("Invalid device access level.");
            }
            return decodeRemotePairingApproval(
              accessLevel === undefined
                ? await invokeRemote(IPC_CHANNELS.remotePairingApprove, ticketId)
                : await invokeRemote(IPC_CHANNELS.remotePairingApprove, ticketId, accessLevel),
            );
          },
          setRemoteDeviceAccessLevel: async (
            deviceId: string,
            accessLevel: RemoteDeviceAccessLevel,
          ) => {
            validateRemoteUuid(deviceId);
            if (!isDeviceAccessLevel(accessLevel)) {
              throw new TypeError("Invalid device access level.");
            }
            await invokeRemote(IPC_CHANNELS.remoteDeviceAccessLevel, deviceId, accessLevel);
          },
          getRemoteAccessPaused: async () =>
            (await invokeRemote(IPC_CHANNELS.remoteAccessPauseRead)) === true,
          setRemoteAccessPaused: async (paused: boolean) =>
            (await invokeRemote(IPC_CHANNELS.remoteAccessPauseSet, paused === true)) === true,
          undoAccessChangeNotice: async (noticeId: string) => {
            validateRemoteUuid(noticeId);
            await invokeRemote(IPC_CHANNELS.undoAccessChangeNotice, noticeId);
          },
          denyRemotePairingRequest: async (ticketId: string, reasonCode: string) => {
            validateRemoteUuid(ticketId);
            validateRemoteReason(reasonCode);
            return decodeRemotePairingDenial(
              await invokeRemote(IPC_CHANNELS.remotePairingDeny, ticketId, reasonCode),
            );
          },
          getRemoteDeviceInventory: async () =>
            decodeRemoteDeviceList(await invokeRemote(IPC_CHANNELS.remoteDeviceInventory)),
          renameRemoteDevice: async (deviceId: string, deviceLabel: string) => {
            validateRemoteUuid(deviceId);
            validateRemoteDeviceLabel(deviceLabel);
            return decodeRemoteDevice(
              await invokeRemote(IPC_CHANNELS.remoteDeviceRename, deviceId, deviceLabel.trim()),
            );
          },
          revokeRemoteDevice: async (deviceId: string) => {
            validateRemoteUuid(deviceId);
            return decodeRemoteReceipt(
              await invokeRemote(IPC_CHANNELS.remoteDeviceRevoke, deviceId),
            );
          },
          revokeAllRemoteDevices: async () =>
            decodeRemoteReceipt(await invokeRemote(IPC_CHANNELS.remoteDeviceRevokeAll)),
          reconcileExpiredRemoteDevices: async () =>
            decodeRemoteReceipt(await invokeRemote(IPC_CHANNELS.remoteDeviceReconcileExpired)),
          getRemoteHostIdentityRecovery: async () =>
            decodeRemoteHostIdentityRecovery(
              await invokeRemote(IPC_CHANNELS.remoteHostIdentityStatus),
            ),
          rotateRemoteHostIdentity: async () =>
            decodeRemoteHostIdentityRotation(
              await invokeRemote(IPC_CHANNELS.remoteHostIdentityRotate),
            ),
          recoverRemoteHostIdentity: async () =>
            decodeRemoteHostIdentityRecovery(
              await invokeRemote(IPC_CHANNELS.remoteHostIdentityRecover),
            ),
          ...(applicationIdentity?.flavor === "nightly"
            ? pairedComputerMethods(ipc)
            : pairedWindowMethods(ipc)),
          addComputerThroughConnect: async (request: ConnectHostAddRequest): Promise<unknown> =>
            await ipc.invoke(IPC_CHANNELS.pairedComputerAddThroughConnect, {
              hostId: request.hostId,
              devicePublicKey: request.devicePublicKey,
            }),
          introduceWindowToHub: async (request: HubWindowIntroductionRequest) =>
            decodeHubWindowIntroductionOutcome(
              await ipc.invoke(IPC_CHANNELS.pairedComputerIntroduceToHub, {
                memberId: request.memberId,
                devicePublicKey: request.devicePublicKey,
                deviceLabel: request.deviceLabel,
              }),
            ),
        }),
  });
}

/**
 * The bridge members that reach an Octant-only channel, all absent from a
 * Nightly client bridge. The preload test checks that the remaining members
 * reach no Octant-only channel.
 */
export const OCTANT_ONLY_BRIDGE_MEMBERS: ReadonlySet<string> = new Set([
  "testComputerUse",
  "subscribeWindowAskRequest",
  "replyWindowAsk",
  "readNightlyInstall",
  "installNightly",
  "readBackgroundHost",
  "changeBackgroundHost",
  "subscribeKeepAwakeStatus",
  "refreshKeepAwakeStatus",
  "openNightly",
  "removeNightly",
  "pairWithPairingCode",
  "listPairedComputers",
  "discoverComputers",
  "localEnvironment",
  "forgetPairedComputer",
  "settlePairedComputer",
  "requestPairedComputer",
  "setPairedComputerRouteOrder",
  "introduceWindowToHub",
  "addComputerThroughConnect",
  "updateRemoteServerPreview",
  "openSshHostSessionBrowser",
  "closeSshHostSessionBrowser",
  "openRemoteServerPage",
  "openRemotePortForward",
  "closeRemotePortForward",
  "forgetRemoteServerPages",
  "subscribeRemoteServerPageSigning",
  "hubAdministrationRequest",
  "agentAccessRequest",
  "providerDeviceSignIn",
  "requestQuit",
  "ownerUnlockMakeKey",
  "ownerUnlockSign",
  "ownerUnlockForgetKey",
  "getPrivateListenerStatus",
  "enablePrivateListener",
  "restartPrivateListener",
  "disablePrivateListener",
  "mintRemotePairingTicket",
  "listRemotePairingRequests",
  "approveRemotePairingRequest",
  "setRemoteDeviceAccessLevel",
  "getRemoteAccessPaused",
  "setRemoteAccessPaused",
  "undoAccessChangeNotice",
  "denyRemotePairingRequest",
  "getRemoteDeviceInventory",
  "renameRemoteDevice",
  "revokeRemoteDevice",
  "revokeAllRemoteDevices",
  "reconcileExpiredRemoteDevices",
  "getRemoteHostIdentityRecovery",
  "rotateRemoteHostIdentity",
  "recoverRemoteHostIdentity",
]);

function decodePairedComputer(value: unknown): PairedComputer {
  if (typeof value !== "object" || value === null) {
    throw new Error("Octant returned an invalid paired computer.");
  }
  const { origin, displayName, routeOrder, manualRouteOrder, offlineRoutes } = value as Record<
    string,
    unknown
  >;
  if (typeof origin !== "string" || typeof displayName !== "string") {
    throw new Error("Octant returned an invalid paired computer.");
  }
  return Object.freeze({
    origin,
    displayName,
    ...(Array.isArray(routeOrder) &&
    routeOrder.every((item) => typeof item === "string") &&
    typeof manualRouteOrder === "boolean" &&
    Array.isArray(offlineRoutes) &&
    offlineRoutes.every((item) => typeof item === "string" && routeOrder.includes(item))
      ? {
          routeOrder: Object.freeze(routeOrder),
          manualRouteOrder,
          offlineRoutes: Object.freeze(offlineRoutes),
        }
      : {}),
  });
}

function decodePairedComputers(value: unknown): ReadonlyArray<PairedComputer> {
  if (!Array.isArray(value)) throw new Error("Octant returned an invalid paired computer.");
  return Object.freeze(value.map(decodePairedComputer));
}

function decodeDiscoverComputersOutcome(value: unknown): DiscoverComputersOutcome {
  if (typeof value === "object" && value !== null) {
    const { status, reason, computers, asked, alreadyPaired, leftOut } = value as Record<
      string,
      unknown
    >;
    if (
      status === "unavailable" &&
      (reason === "no-tailscale" || reason === "not-connected" || reason === "unreadable")
    ) {
      return Object.freeze({ status, reason });
    }
    if (
      status === "searched" &&
      Array.isArray(computers) &&
      typeof asked === "number" &&
      typeof alreadyPaired === "number" &&
      typeof leftOut === "number"
    ) {
      const found = computers.map((entry) => {
        const { origin, displayName } = decodePairedComputer(entry);
        return Object.freeze({ origin, displayName });
      });
      return Object.freeze({
        status,
        computers: Object.freeze(found),
        asked,
        alreadyPaired,
        leftOut,
      });
    }
  }
  throw new Error("Octant returned an invalid answer about computers on Tailscale.");
}

function decodeForgetPairedComputerOutcome(value: unknown): ForgetPairedComputerOutcome {
  if (typeof value === "object" && value !== null) {
    const outcome = value as Record<string, unknown>;
    if (outcome.status === "forgotten") {
      if (typeof outcome.warning === "string") {
        return Object.freeze({ status: "forgotten", warning: outcome.warning });
      }
      return Object.freeze({ status: "forgotten" });
    }
    if (outcome.status === "refused" && typeof outcome.message === "string") {
      return Object.freeze({ status: "refused", message: outcome.message });
    }
  }
  throw new Error("Octant returned an invalid paired-computer answer.");
}

function decodeSettlePairedComputerOutcome(value: unknown): SettlePairedComputerOutcome {
  if (typeof value === "object" && value !== null) {
    const outcome = value as Record<string, unknown>;
    if (outcome.status === "settled") return Object.freeze({ status: "settled" });
    if (outcome.status === "refused" && typeof outcome.message === "string") {
      return Object.freeze({ status: "refused", message: outcome.message });
    }
  }
  throw new Error("Octant returned an invalid paired-computer answer.");
}

function decodePairedComputerOutcome(value: unknown): PairedComputerOutcome {
  if (typeof value === "object" && value !== null) {
    const outcome = value as Record<string, unknown>;
    if (outcome.status === "verified") {
      const { ticket, pin } = outcome;
      if (typeof ticket === "object" && ticket !== null && typeof pin === "string") {
        const { ticketId, ticketProof } = ticket as Record<string, unknown>;
        if (typeof ticketId === "string" && typeof ticketProof === "string") {
          return Object.freeze({
            status: "verified",
            computer: decodePairedComputer(outcome.computer),
            ticket: Object.freeze({ ticketId, ticketProof }),
            pin,
          });
        }
      }
    }
    if (outcome.status === "refused" && typeof outcome.message === "string") {
      return Object.freeze({ status: "refused", message: outcome.message });
    }
  }
  throw new Error("Octant returned an invalid paired-computer answer.");
}

/** Only the named fields cross, so a caller cannot smuggle an extra property to main. */
function pairedComputerRequestOf(request: PairedComputerRequest): PairedComputerRequest {
  if (typeof request !== "object" || request === null) {
    throw new Error("Octant refused that paired-computer request.");
  }
  const { origin, method, path, headers, body } = request;
  return {
    origin,
    method,
    path,
    ...(headers === undefined ? {} : { headers: { ...headers } }),
    ...(body === undefined ? {} : { body }),
  };
}

function decodeHubWindowIntroductionOutcome(value: unknown): HubWindowIntroductionOutcome {
  if (typeof value === "object" && value !== null) {
    const outcome = value as Record<string, unknown>;
    if (outcome.membership === "none" || outcome.membership === "unavailable") {
      return Object.freeze({ membership: outcome.membership });
    }
    const { introduction, hubMemberId, members } = outcome;
    if (
      outcome.membership === "member" &&
      (introduction === "introduced" ||
        introduction === "unchanged" ||
        introduction === "refused" ||
        introduction === "hub-unreachable") &&
      typeof hubMemberId === "string" &&
      Array.isArray(members)
    ) {
      return Object.freeze({
        membership: "member",
        introduction,
        hubMemberId,
        members: Object.freeze(
          members.map((entry: unknown) => {
            const member = (typeof entry === "object" && entry !== null ? entry : {}) as Record<
              string,
              unknown
            >;
            const { memberId, name, origin, pin, identityKeyFingerprint } = member;
            if (
              typeof memberId !== "string" ||
              typeof name !== "string" ||
              typeof origin !== "string" ||
              typeof pin !== "string" ||
              typeof identityKeyFingerprint !== "string"
            ) {
              throw new Error("Octant returned an invalid hub member.");
            }
            return Object.freeze({ memberId, name, origin, pin, identityKeyFingerprint });
          }),
        ),
      });
    }
  }
  throw new Error("Octant returned an invalid hub answer.");
}

const PAIRED_COMPUTER_FAILURE_STAGES: ReadonlySet<string> = new Set([
  "address",
  "reach",
  "relay",
  "certificate",
  "identity",
  "session",
]);

/** A stage and a short outcome code; anything else is dropped, never passed on. */
function decodePairedComputerFailure(value: unknown): PairedComputerFailure | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const failure = value as Record<string, unknown>;
  if (
    typeof failure.stage !== "string" ||
    !PAIRED_COMPUTER_FAILURE_STAGES.has(failure.stage) ||
    typeof failure.reason !== "string" ||
    !/^[a-z][a-z-]{0,39}$/.test(failure.reason)
  ) {
    return undefined;
  }
  return Object.freeze({
    stage: failure.stage as PairedComputerFailure["stage"],
    reason: failure.reason,
  });
}

const PAIRED_COMPUTER_ADDRESS_CLASSES: ReadonlySet<string> = new Set([
  "lan-private",
  "tailscale",
  "name",
  "other",
  "unknown",
]);

/** Each route's kind, address class and stop; a list that does not read is dropped. */
function decodePairedComputerRoutes(value: unknown): {
  readonly routes?: ReadonlyArray<PairedComputerRouteFailure>;
} {
  if (!Array.isArray(value) || value.length < 2 || value.length > 32) return {};
  const routes: Array<PairedComputerRouteFailure> = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) return {};
    const { route, addressClass, failure } = entry as Record<string, unknown>;
    if (route !== "direct" && route !== "relay") return {};
    if (typeof addressClass !== "string" || !PAIRED_COMPUTER_ADDRESS_CLASSES.has(addressClass))
      return {};
    const decoded = decodePairedComputerFailure(failure);
    routes.push(
      Object.freeze({
        route,
        addressClass: addressClass as PairedComputerRouteFailure["addressClass"],
        ...(decoded === undefined ? {} : { failure: decoded }),
      }),
    );
  }
  return { routes: Object.freeze(routes) };
}

function decodePairedComputerAnswer(value: unknown): PairedComputerAnswer {
  if (typeof value === "object" && value !== null) {
    const answer = value as Record<string, unknown>;
    if (answer.status === "unreachable" && typeof answer.message === "string") {
      const failure = decodePairedComputerFailure(answer.failure);
      return Object.freeze({
        status: "unreachable",
        message: answer.message,
        ...(failure === undefined ? {} : { failure }),
        ...(answer.relayed === true ? { relayed: true as const } : {}),
        ...decodePairedComputerRoutes(answer.routes),
      });
    }
    if (answer.status === "refused" && typeof answer.message === "string") {
      return Object.freeze({ status: answer.status, message: answer.message });
    }
    if (
      answer.status === "answered" &&
      typeof answer.httpStatus === "number" &&
      Number.isInteger(answer.httpStatus) &&
      answer.httpStatus >= 200 &&
      answer.httpStatus <= 599 &&
      Array.isArray(answer.headers) &&
      answer.body instanceof Uint8Array
    ) {
      const headers: Array<readonly [string, string]> = [];
      for (const entry of answer.headers) {
        if (
          Array.isArray(entry) &&
          entry.length === 2 &&
          typeof entry[0] === "string" &&
          typeof entry[1] === "string"
        ) {
          headers.push(Object.freeze([entry[0], entry[1]] as const));
        } else {
          throw new Error("Octant returned an invalid paired-computer answer.");
        }
      }
      return Object.freeze({
        status: "answered",
        httpStatus: answer.httpStatus,
        headers: Object.freeze(headers),
        body: answer.body,
        ...(answer.relayed === true ? { relayed: true as const } : {}),
        ...(answer.relay === "connect" || answer.relay === "entrance"
          ? { relay: answer.relay }
          : {}),
        ...(typeof answer.dialledOrigin === "string" &&
        /^https:\/\/[^/?#\s]{1,253}$/.test(answer.dialledOrigin)
          ? { dialledOrigin: answer.dialledOrigin }
          : {}),
      });
    }
  }
  throw new Error("Octant returned an invalid paired-computer answer.");
}

const REMOTE_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REMOTE_FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;
const REMOTE_LABEL_PATTERN = /^(?!.*[\\/])[^\r\n]{1,128}$/;
const REMOTE_REASON_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/;

function decodeRemoteMintedTicket(value: unknown): RemoteMintedPairingTicket {
  requireRemoteExactKeys(value, ["expiresAt", "sourceClass", "ticketId", "ticketProof"]);
  if (
    !REMOTE_UUID_PATTERN.test(String(value.ticketId)) ||
    typeof value.ticketProof !== "string" ||
    value.ticketProof.length === 0 ||
    !Number.isSafeInteger(value.expiresAt) ||
    (value.sourceClass !== "loopback" &&
      value.sourceClass !== "lan-private" &&
      value.sourceClass !== "tailscale")
  ) {
    throw new TypeError("Invalid pairing ticket.");
  }
  return Object.freeze({
    ticketId: value.ticketId as string,
    ticketProof: value.ticketProof,
    expiresAt: value.expiresAt as number,
    sourceClass: value.sourceClass,
  });
}

function decodeRemotePendingList(value: unknown): ReadonlyArray<RemotePendingPairingRequest> {
  if (!Array.isArray(value)) throw new TypeError("Invalid local pairing request list.");
  return Object.freeze(value.map(decodeRemotePending));
}

function decodeRemotePairingApproval(value: unknown): RemotePairingApprovalResult {
  requireRemoteExactKeys(value, ["decision", "device"]);
  if (value.decision !== "approved") throw new TypeError("Invalid local pairing approval.");
  return Object.freeze({ decision: "approved", device: decodeRemoteDevice(value.device) });
}

function decodeRemotePairingDenial(value: unknown): RemotePairingDenialResult {
  requireRemoteExactKeys(value, ["decision"]);
  if (value.decision !== "denied") throw new TypeError("Invalid local pairing denial.");
  return Object.freeze({ decision: "denied" });
}

function decodeRemoteDeviceList(value: unknown): ReadonlyArray<RemoteDeviceInventoryEntry> {
  if (!Array.isArray(value)) throw new TypeError("Invalid local device inventory.");
  return Object.freeze(value.map((entry) => decodeRemoteDevice(entry)));
}

function decodeRemoteDevice(value: unknown): RemoteDeviceInventoryEntry {
  if (!isRecord(value)) throw new TypeError("Invalid local device inventory entry.");
  const keys = Object.keys(value).sort();
  const required = [
    "createdAt",
    "credentialGeneration",
    "deviceId",
    "deviceKeyFingerprint",
    "deviceLabel",
    "expiresAt",
    "hostId",
    "lastSeenAt",
    "origin",
    "protocolFloor",
    "state",
  ];
  const allowed = new Set([...required, "revokedAt", "revokedReason", "accessLevel"]);
  if (
    keys.some((key) => !allowed.has(key)) ||
    required.some((key) => !(key in value)) ||
    (value.accessLevel !== undefined && !isDeviceAccessLevel(value.accessLevel))
  ) {
    throw new TypeError("Invalid local device inventory entry.");
  }
  if (
    !REMOTE_UUID_PATTERN.test(String(value.hostId)) ||
    !REMOTE_UUID_PATTERN.test(String(value.deviceId)) ||
    !REMOTE_FINGERPRINT_PATTERN.test(String(value.deviceKeyFingerprint)) ||
    typeof value.deviceLabel !== "string" ||
    !REMOTE_LABEL_PATTERN.test(value.deviceLabel) ||
    typeof value.origin !== "string" ||
    !isHttpsOrigin(value.origin) ||
    !Number.isSafeInteger(value.protocolFloor as number) ||
    (value.protocolFloor as number) < 1 ||
    !Number.isSafeInteger(value.credentialGeneration as number) ||
    (value.credentialGeneration as number) < 1 ||
    !isUtcTimestamp(value.createdAt) ||
    !isUtcTimestamp(value.expiresAt) ||
    !isUtcTimestamp(value.lastSeenAt) ||
    (value.state !== "active" && value.state !== "revoked" && value.state !== "expired") ||
    (value.revokedAt !== undefined && !isUtcTimestamp(value.revokedAt)) ||
    (value.revokedReason !== undefined &&
      (typeof value.revokedReason !== "string" || !REMOTE_REASON_PATTERN.test(value.revokedReason)))
  ) {
    throw new TypeError("Invalid local device inventory entry.");
  }
  return Object.freeze({
    hostId: value.hostId as string,
    deviceId: value.deviceId as string,
    deviceKeyFingerprint: value.deviceKeyFingerprint as string,
    deviceLabel: value.deviceLabel,
    origin: value.origin,
    protocolFloor: value.protocolFloor as number,
    credentialGeneration: value.credentialGeneration as number,
    createdAt: value.createdAt as string,
    expiresAt: value.expiresAt as string,
    lastSeenAt: value.lastSeenAt as string,
    state: value.state as RemoteDeviceState,
    ...(value.revokedAt === undefined ? {} : { revokedAt: value.revokedAt }),
    ...(value.revokedReason === undefined ? {} : { revokedReason: value.revokedReason }),
    ...(isDeviceAccessLevel(value.accessLevel) ? { accessLevel: value.accessLevel } : {}),
  });
}

// Spelled out here because the preload imports no runtime code from the
// contracts package; the server sends only these three.
function isDeviceAccessLevel(value: unknown): value is RemoteDeviceAccessLevel {
  return value === "full" || value === "approve-and-steer" || value === "read-only";
}

function decodeRemotePending(value: unknown): RemotePendingPairingRequest {
  if (!isRecord(value)) throw new TypeError("Invalid local pairing request.");
  requireRemoteExactKeys(value, [
    "claimedAt",
    "comparisonCode",
    "deviceKeyFingerprint",
    "deviceLabel",
    "expiresAt",
    "hostId",
    "kind",
    "origin",
    "sourceClass",
    "ticketId",
  ]);
  if (
    value.kind !== "pending" ||
    !REMOTE_UUID_PATTERN.test(String(value.ticketId)) ||
    !REMOTE_UUID_PATTERN.test(String(value.hostId)) ||
    typeof value.deviceLabel !== "string" ||
    !REMOTE_LABEL_PATTERN.test(value.deviceLabel) ||
    !REMOTE_FINGERPRINT_PATTERN.test(String(value.deviceKeyFingerprint)) ||
    typeof value.origin !== "string" ||
    !isHttpsOrigin(value.origin) ||
    !["loopback", "lan-private", "tailscale", "unknown"].includes(String(value.sourceClass)) ||
    !/^\d{6}$/.test(String(value.comparisonCode)) ||
    !isUtcTimestamp(value.claimedAt) ||
    !isUtcTimestamp(value.expiresAt)
  ) {
    throw new TypeError("Invalid local pairing request.");
  }
  return Object.freeze({
    kind: "pending",
    ticketId: value.ticketId as string,
    hostId: value.hostId as string,
    deviceLabel: value.deviceLabel,
    deviceKeyFingerprint: value.deviceKeyFingerprint as string,
    origin: value.origin,
    sourceClass: value.sourceClass as RemoteDeviceSourceClass,
    comparisonCode: value.comparisonCode as string,
    claimedAt: value.claimedAt as string,
    expiresAt: value.expiresAt as string,
  });
}

function decodeRemoteReceipt(value: unknown): RemoteCredentialOperationReceipt {
  requireRemoteExactKeys(value, ["commandId", "occurredAt", "result"]);
  if (
    !REMOTE_UUID_PATTERN.test(String(value.commandId)) ||
    (value.result !== "applied" && value.result !== "already-applied") ||
    !isUtcTimestamp(value.occurredAt)
  ) {
    throw new TypeError("Invalid local device operation receipt.");
  }
  return Object.freeze({
    commandId: value.commandId as string,
    result: value.result,
    occurredAt: value.occurredAt as string,
  });
}

function decodeRemoteHostIdentityRecovery(value: unknown): RemoteHostIdentityRecoveryState {
  if (!isRecord(value)) throw new TypeError("Invalid host-identity recovery state.");
  if (value.status === "ready") {
    requireRemoteExactKeys(value, [
      "fingerprint",
      "localDesktopUsable",
      "reason",
      "remoteIdentityUsable",
      "status",
    ]);
    if (
      value.reason !== null ||
      value.remoteIdentityUsable !== true ||
      value.localDesktopUsable !== true ||
      !REMOTE_FINGERPRINT_PATTERN.test(String(value.fingerprint))
    ) {
      throw new TypeError("Invalid host-identity recovery state.");
    }
    return Object.freeze({
      status: "ready",
      reason: null,
      remoteIdentityUsable: true,
      localDesktopUsable: true,
      fingerprint: value.fingerprint as string,
    });
  }
  requireRemoteExactKeys(value, ["localDesktopUsable", "reason", "remoteIdentityUsable", "status"]);
  if (
    value.status !== "recovery-required" ||
    value.remoteIdentityUsable !== false ||
    value.localDesktopUsable !== true ||
    !["failed", "invalid", "missing", "unavailable"].includes(String(value.reason))
  ) {
    throw new TypeError("Invalid host-identity recovery state.");
  }
  return Object.freeze({
    status: "recovery-required",
    reason: value.reason as "failed" | "invalid" | "missing" | "unavailable",
    remoteIdentityUsable: false,
    localDesktopUsable: true,
  });
}

function decodeRemoteHostIdentityRotation(value: unknown): RemoteHostIdentityRotationResult {
  requireRemoteExactKeys(value, ["fingerprint", "status"]);
  if (value.status !== "rotated" || !REMOTE_FINGERPRINT_PATTERN.test(String(value.fingerprint))) {
    throw new TypeError("Invalid host-identity rotation result.");
  }
  return Object.freeze({ status: "rotated", fingerprint: value.fingerprint as string });
}

function requireRemoteExactKeys(
  value: unknown,
  expected: readonly string[],
): asserts value is Record<string, unknown> {
  if (!isRecord(value)) throw new TypeError("Invalid local device response.");
  const actual = Object.keys(value).sort();
  const keys = [...expected].sort();
  if (actual.length !== keys.length || actual.some((key, index) => key !== keys[index])) {
    throw new TypeError("Invalid local device response.");
  }
}

function validateRemoteUuid(value: string): void {
  if (typeof value !== "string" || !REMOTE_UUID_PATTERN.test(value)) {
    throw new TypeError("Invalid local device identity.");
  }
}

function validateRemoteReason(value: string): void {
  if (typeof value !== "string" || !REMOTE_REASON_PATTERN.test(value)) {
    throw new TypeError("Invalid local device reason.");
  }
}

function validateRemoteDeviceLabel(value: string): void {
  if (typeof value !== "string" || !REMOTE_LABEL_PATTERN.test(value.trim())) {
    throw new TypeError("Invalid local device label.");
  }
}

function isHttpsOrigin(value: string): boolean {
  try {
    const origin = new URL(value);
    return origin.protocol === "https:" && origin.username === "" && origin.password === "";
  } catch {
    return false;
  }
}

function isUtcTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/**
 * The sentence this bridge may surface, when the main process reported one it
 * authored. Electron wraps a handler's rejection as
 * `Error invoking remote method '<channel>': Error: <message>`, so the known
 * sentence arrives at the end rather than as the whole string - and the
 * wrapper is stripped, because the wrapped text is not what a person should
 * have to read.
 */
function validateProviderApiKeySecret(credential: unknown): void {
  if (
    typeof credential !== "string" ||
    credential.length === 0 ||
    new TextEncoder().encode(credential).byteLength > MAX_PROVIDER_CREDENTIAL_BYTES
  ) {
    throw new TypeError("Invalid API key.");
  }
}

function isProviderApiKeySummary(value: unknown): value is ProviderApiKeySummary {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { id?: unknown }).id === "string" &&
    typeof (value as { label?: unknown }).label === "string" &&
    typeof (value as { active?: unknown }).active === "boolean"
  );
}

function decodeProviderApiKeySummary(value: unknown): ProviderApiKeySummary {
  if (!isProviderApiKeySummary(value)) {
    throw new Error("Octant received an invalid API key.");
  }
  return { id: value.id, label: value.label, active: value.active };
}

function decodeProviderApiKeySummaries(value: unknown): readonly ProviderApiKeySummary[] {
  if (!Array.isArray(value) || !value.every(isProviderApiKeySummary)) {
    throw new Error("Octant received an invalid API key list.");
  }
  return value.map((key) => ({ id: key.id, label: key.label, active: key.active }));
}

function needsNewerOctant(error: unknown): boolean {
  return error instanceof Error && error.message.includes(NEEDS_NEWER_OCTANT);
}

function knownApiKeyFailure(message: string): string | undefined {
  const advice = message.indexOf(KEYRING_ADVICE_MARKER);
  if (advice >= 0) return message.slice(advice + KEYRING_ADVICE_MARKER.length);
  return API_KEY_FAILURE_MESSAGES.find(
    (known) => message === known || message.endsWith(`: ${known}`),
  );
}

// The host's own refusal texts for API key changes. They describe the request,
// never a secret, so the renderer may show them.
const API_KEY_FAILURE_MESSAGES: ReadonlyArray<string> = [
  "A key label must be 1 to 64 characters with no control characters.",
  "An API key must be 1 to 1024 characters with no spaces.",
  "Two keys for this provider cannot have the same label.",
  "A provider can hold at most 16 API keys.",
  "The API keys for this provider are too large to store.",
  "That API key is no longer stored.",
  "At least one API key is required.",
  "Octant rejected an invalid API key request.",
  "Octant rejected an unauthorized credential request.",
  "Octant rejected an invalid credential request.",
];

function knownRemoteDeviceFailure(message: string): string | undefined {
  return REMOTE_DEVICE_FAILURE_MESSAGES.find(
    (known) => message === known || message.endsWith(`: ${known}`),
  );
}

const REMOTE_DEVICE_FAILURE_MESSAGES: ReadonlyArray<string> = [
  "Octant local device controls are unavailable.",
  "Octant rejected an invalid local device request.",
  "Octant rejected the local device request.",
  "Octant could not find that device or pairing request.",
  "Octant could not apply the device change because state changed.",
  "Octant could not apply the local device change.",
  "Octant could not apply the local device controls.",
  "The secure host-identity operation failed.",
  "The host-identity request is invalid.",
  "No host-identity key is available.",
  "The secure host-identity store is unavailable. Remote identity remains recovery-only while local desktop stays usable.",
  "Octant could not update the host identity.",
];

function validateProviderInstanceId(providerInstanceId: string): void {
  if (
    typeof providerInstanceId !== "string" ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(providerInstanceId)
  ) {
    throw new TypeError("Invalid provider instance ID.");
  }
}

function isOpenInApplicationDescriptor(value: unknown): value is OpenInApplicationDescriptor {
  return (
    isRecord(value) &&
    Object.keys(value).every((key) => OPEN_IN_APPLICATION_KEYS.has(key)) &&
    typeof value.id === "string" &&
    OPEN_IN_APPLICATION_IDS.has(value.id) &&
    typeof value.label === "string" &&
    value.label.trim() !== "" &&
    typeof value.available === "boolean" &&
    (!("icon" in value) || isApplicationIcon(value.icon))
  );
}

const OPEN_IN_APPLICATION_KEYS: ReadonlySet<string> = new Set(["id", "label", "available", "icon"]);

/** Far above a 64px icon, and small enough that a list of them stays a small answer. */
const MAX_APPLICATION_ICON_LENGTH = 256 * 1024;

/** A picture and nothing else: an address that names a page, a script or a file is refused. */
function isApplicationIcon(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_APPLICATION_ICON_LENGTH &&
    /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}

/**
 * Runtime-free shape check for a preview handoff request. The target is
 * path-free by contract: every field is a plain string token and the kind is
 * one of the three authenticated handoff commands, so a host path can never
 * reach the main process through this channel.
 */
function validatePreviewHandoffRequest(value: PreviewHandoffRequest): void {
  if (
    !isRecord(value) ||
    Object.keys(value).sort().join("\0") !== ["target", "kind"].sort().join("\0") ||
    !isRecord(value.target) ||
    Object.keys(value.target).sort().join("\0") !==
      ["targetId", "projectId", "hostId", "kind", "opaqueRef", "displayName"].sort().join("\0") ||
    ![value.target.targetId, value.target.projectId, value.target.hostId].every(
      (id) => typeof id === "string" && PROVIDER_INSTANCE_ID_PATTERN.test(id),
    ) ||
    typeof value.target.kind !== "string" ||
    typeof value.target.opaqueRef !== "string" ||
    value.target.opaqueRef.length === 0 ||
    /[\\/]/.test(value.target.opaqueRef) ||
    typeof value.target.displayName !== "string" ||
    /[\\/]/.test(value.target.displayName) ||
    (value.kind !== "reveal-in-finder" &&
      value.kind !== "quick-look" &&
      value.kind !== "open-external")
  ) {
    throw new TypeError("Invalid preview handoff request.");
  }
}

function validateProjectWindowTarget(value: ProjectWindowTarget): void {
  if (
    !isRecord(value) ||
    typeof value.projectId !== "string" ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(value.projectId)
  ) {
    throw new TypeError("Invalid Project window target.");
  }
  if (
    value.kind === "project" &&
    Object.keys(value).sort().join("\0") === ["kind", "projectId"].sort().join("\0")
  ) {
    return;
  }
  if (
    value.kind === "project-thread" &&
    Object.keys(value).sort().join("\0") ===
      ["kind", "mode", "projectId", "threadId"].sort().join("\0") &&
    isPreloadFolderRoute(value.mode) &&
    typeof value.threadId === "string" &&
    PROVIDER_INSTANCE_ID_PATTERN.test(value.threadId)
  ) {
    return;
  }
  throw new TypeError("Invalid Project window target.");
}

function decodeProjectRootPickerResult(value: unknown): ProjectRootPickerResult {
  if (!isRecord(value)) throw new TypeError("Invalid Project root picker result.");
  const keys = Object.keys(value).sort();
  if (keys.length === 1 && keys[0] === "kind" && value.kind === "cancelled") {
    return Object.freeze({ kind: "cancelled" });
  }
  if (
    keys.length === 3 &&
    keys[0] === "displayName" &&
    keys[1] === "kind" &&
    keys[2] === "receiptId" &&
    value.kind === "selected" &&
    typeof value.receiptId === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(value.receiptId) &&
    typeof value.displayName === "string" &&
    value.displayName.trim().length > 0 &&
    !/[\\/]/.test(value.displayName)
  ) {
    return Object.freeze({
      kind: "selected",
      receiptId: value.receiptId,
      displayName: value.displayName.trim(),
    });
  }
  throw new TypeError("Invalid Project root picker result.");
}

function decodeProjectRootsPickerResult(value: unknown): ProjectRootsPickerResult {
  if (!isRecord(value)) throw new TypeError("Invalid Project root picker result.");
  const keys = Object.keys(value).sort();
  if (keys.length === 1 && keys[0] === "kind" && value.kind === "cancelled") {
    return Object.freeze({ kind: "cancelled" });
  }
  const folders = value.folders;
  const unavailable = value.unavailable;
  if (
    keys.join(",") !== "folders,kind,unavailable" ||
    value.kind !== "selected-several" ||
    !Array.isArray(folders) ||
    !Array.isArray(unavailable) ||
    !unavailable.every(isFolderLabel)
  ) {
    throw new TypeError("Invalid Project root picker result.");
  }
  const decoded = folders.map((folder: unknown) => {
    if (
      !isRecord(folder) ||
      Object.keys(folder).sort().join(",") !== "displayName,receiptId" ||
      typeof folder.receiptId !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(folder.receiptId) ||
      !isFolderLabel(folder.displayName)
    ) {
      throw new TypeError("Invalid Project root picker result.");
    }
    return Object.freeze({
      receiptId: folder.receiptId,
      displayName: folder.displayName.trim(),
    });
  });
  return Object.freeze({
    kind: "selected-several",
    folders: Object.freeze(decoded),
    unavailable: Object.freeze(unavailable.map((label) => label.trim())),
  });
}

/** A folder's own name, never a path: the renderer learns no more than that. */
function isFolderLabel(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && !/[\\/]/.test(value);
}

function decodeCaptureWindowList(value: unknown): CaptureWindowList {
  if (isRecord(value) && value.kind === "permission-needed") {
    if (
      value.access === "not-determined" ||
      value.access === "denied" ||
      value.access === "restricted"
    )
      return Object.freeze({ kind: "permission-needed", access: value.access });
  }
  if (isRecord(value) && value.kind === "windows" && Array.isArray(value.windows)) {
    const windows = value.windows.filter(
      (entry): entry is { id: string; name: string } =>
        isRecord(entry) &&
        typeof entry.id === "string" &&
        entry.id.length > 0 &&
        entry.id.length <= 256 &&
        typeof entry.name === "string" &&
        entry.name.length > 0,
    );
    if (windows.length === value.windows.length)
      return Object.freeze({
        kind: "windows",
        windows: Object.freeze(
          windows.map((entry) => Object.freeze({ id: entry.id, name: entry.name })),
        ),
      });
  }
  throw new TypeError("Invalid window capture list.");
}

function decodeCaptureWindowPermission(value: unknown): CaptureWindowPermissionOutcome {
  if (isRecord(value) && (value.kind === "granted" || value.kind === "needs-settings"))
    return Object.freeze({ kind: value.kind });
  throw new TypeError("Invalid window capture permission answer.");
}

// Under the attachment limit the server enforces; a larger reply is not an image to attach.
const MAX_CAPTURED_WINDOW_BYTES = 24 * 1024 * 1024;

function decodeCaptureWindowResult(value: unknown): CaptureWindowResult {
  if (isRecord(value)) {
    if (value.kind === "gone" || value.kind === "permission-needed")
      return Object.freeze({ kind: value.kind });
    if (value.kind === "failed" && typeof value.message === "string")
      return Object.freeze({ kind: "failed", message: value.message.slice(0, 300) });
    if (
      value.kind === "captured" &&
      value.mimeType === "image/png" &&
      typeof value.name === "string" &&
      value.bytes instanceof Uint8Array &&
      value.bytes.byteLength > 0 &&
      value.bytes.byteLength <= MAX_CAPTURED_WINDOW_BYTES
    )
      return Object.freeze({
        kind: "captured",
        name: value.name,
        mimeType: "image/png",
        bytes: value.bytes,
      });
  }
  throw new TypeError("Invalid window capture result.");
}

export type BrowserProofSaveResult =
  | Readonly<{ kind: "cancelled" }>
  | Readonly<{ kind: "saved"; count: number; folderName: string }>;

function decodeBrowserProofSaveResult(value: unknown): BrowserProofSaveResult {
  if (!isRecord(value)) throw new TypeError("Invalid screenshot save result.");
  const keys = Object.keys(value).sort();
  if (keys.length === 1 && keys[0] === "kind" && value.kind === "cancelled") {
    return Object.freeze({ kind: "cancelled" });
  }
  if (
    keys.length === 3 &&
    keys[0] === "count" &&
    keys[1] === "folderName" &&
    keys[2] === "kind" &&
    value.kind === "saved" &&
    typeof value.count === "number" &&
    Number.isInteger(value.count) &&
    value.count >= 1 &&
    value.count <= 32 &&
    typeof value.folderName === "string" &&
    value.folderName.length <= 255 &&
    !/[\\/]/.test(value.folderName)
  ) {
    return Object.freeze({ kind: "saved", count: value.count, folderName: value.folderName });
  }
  throw new TypeError("Invalid screenshot save result.");
}

export type SupportBundleSaveResult =
  | Readonly<{ kind: "cancelled" }>
  | Readonly<{ kind: "saved"; fileName: string }>;

function decodeSupportBundleSaveResult(value: unknown): SupportBundleSaveResult {
  if (!isRecord(value)) throw new TypeError("Invalid diagnostics save result.");
  const keys = Object.keys(value).sort();
  if (keys.length === 1 && keys[0] === "kind" && value.kind === "cancelled") {
    return Object.freeze({ kind: "cancelled" });
  }
  if (
    keys.length === 2 &&
    keys[0] === "fileName" &&
    keys[1] === "kind" &&
    value.kind === "saved" &&
    typeof value.fileName === "string" &&
    value.fileName.trim().length > 0 &&
    value.fileName.length <= 255 &&
    !/[\\/]/.test(value.fileName)
  ) {
    return Object.freeze({ kind: "saved", fileName: value.fileName });
  }
  throw new TypeError("Invalid diagnostics save result.");
}

function decodePickerReceiptResult(
  value: unknown,
  picker: "local plugin folder" | "skill folder" | "worktree folder" | "binary",
): PickerReceiptResult {
  if (!isRecord(value)) throw new TypeError(`Invalid ${picker} picker result.`);
  const keys = Object.keys(value).sort();
  if (keys.length === 1 && keys[0] === "kind" && value.kind === "cancelled") {
    return Object.freeze({ kind: "cancelled" });
  }
  if (
    keys.length === 3 &&
    keys[0] === "displayName" &&
    keys[1] === "kind" &&
    keys[2] === "receiptId" &&
    value.kind === "selected" &&
    typeof value.receiptId === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(value.receiptId) &&
    typeof value.displayName === "string" &&
    value.displayName.trim().length > 0 &&
    !/[\\/]/.test(value.displayName)
  ) {
    return Object.freeze({
      kind: "selected",
      receiptId: value.receiptId,
      displayName: value.displayName.trim(),
    });
  }
  throw new TypeError(`Invalid ${picker} picker result.`);
}

function validateAttentionNotificationRequest(value: unknown): void {
  if (!isRecord(value)) throw new TypeError("Invalid attention notification request.");
  if (
    (value.reason !== "turn-finished" &&
      value.reason !== "approval-required" &&
      value.reason !== "question-asked" &&
      value.reason !== "follow-up-due" &&
      value.reason !== "turn-failed" &&
      value.reason !== "usage-limited") ||
    typeof value.threadTitle !== "string" ||
    value.threadTitle.trim() === "" ||
    (value.detail !== undefined && typeof value.detail !== "string") ||
    (value.silent !== undefined && value.silent !== true)
  ) {
    throw new TypeError("Invalid attention notification request.");
  }
}

function validateBrowserSurfaceIdentity(value: unknown): asserts value is {
  readonly contextId: string;
  readonly threadId: string;
} {
  if (!isRecord(value)) throw new TypeError("Invalid Browser surface request.");
  if (
    typeof value.contextId !== "string" ||
    typeof value.threadId !== "string" ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(value.contextId) ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(value.threadId)
  ) {
    throw new TypeError("Invalid Browser surface request.");
  }
}

function validateBrowserSurfaceRequest(value: BrowserSurfaceRequest): void {
  validateBrowserSurfaceIdentity(value);
  if (!isRecord(value.bounds)) throw new TypeError("Invalid Browser surface bounds.");
  const bounds = value.bounds;
  if (
    ![bounds.x, bounds.y, bounds.width, bounds.height].every(
      (entry) => typeof entry === "number" && Number.isFinite(entry),
    ) ||
    bounds.x < 0 ||
    bounds.y < 0 ||
    bounds.width < 1 ||
    bounds.height < 1
  ) {
    throw new TypeError("Invalid Browser surface bounds.");
  }
}

function validateCodeOperationApprovalAnchor(value: CodeOperationApprovalAnchor): void {
  if (
    !isRecord(value) ||
    (value.kind !== "thread" && value.kind !== "draft") ||
    Object.keys(value).sort().join("\0") !==
      (value.kind === "thread"
        ? ["bounds", "kind", "projectId", "threadId"].join("\0")
        : ["bounds", "composerId", "kind", "projectId"].join("\0")) ||
    typeof value.projectId !== "string" ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(value.projectId) ||
    (value.kind === "thread" &&
      (typeof value.threadId !== "string" || !PROVIDER_INSTANCE_ID_PATTERN.test(value.threadId))) ||
    (value.kind === "draft" &&
      (typeof value.composerId !== "string" ||
        !PROVIDER_INSTANCE_ID_PATTERN.test(value.composerId))) ||
    !isRecord(value.bounds) ||
    Object.keys(value.bounds).sort().join("\0") !== ["height", "width", "x", "y"].join("\0") ||
    ![value.bounds.x, value.bounds.y, value.bounds.width, value.bounds.height].every(
      (entry): entry is number => typeof entry === "number" && Number.isFinite(entry),
    )
  ) {
    throw new TypeError("Invalid approval anchor.");
  }
  if (
    value.bounds.x < 0 ||
    value.bounds.y < 0 ||
    value.bounds.width < 1 ||
    value.bounds.height < 1 ||
    value.bounds.x > 32_768 ||
    value.bounds.y > 32_768 ||
    value.bounds.width > 32_768 ||
    value.bounds.height > 32_768
  ) {
    throw new TypeError("Invalid approval anchor.");
  }
}

function validateCodeOperationApprovalPresentation(value: {
  readonly projectId: string;
  readonly composerId: string;
}): void {
  if (
    !isRecord(value) ||
    Object.keys(value).sort().join("\0") !== ["composerId", "projectId"].join("\0") ||
    typeof value.projectId !== "string" ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(value.projectId) ||
    typeof value.composerId !== "string" ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(value.composerId)
  ) {
    throw new TypeError("Invalid approval presentation.");
  }
}

function validateExternalBrowserUrl(value: string): void {
  if (typeof value !== "string" || value.length > 4_096) {
    throw new TypeError("Invalid external Browser URL.");
  }
  try {
    const url = new URL(value);
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username !== "" ||
      url.password !== ""
    ) {
      throw new TypeError("Invalid external Browser URL.");
    }
  } catch {
    throw new TypeError("Invalid external Browser URL.");
  }
}

function decodeCanvasPrototypeOpenResult(value: unknown): CanvasPrototypeOpenResult {
  if (isRecord(value) && value.status === "open") return { status: "open" };
  return {
    status: "refused",
    reason:
      isRecord(value) && typeof value.reason === "string" && value.reason.length <= 280
        ? value.reason
        : "Octant could not open the prototype.",
  };
}

function decodeCanvasPrototypeSurfacePreparation(
  value: unknown,
): CanvasPrototypeSurfacePreparation {
  if (isRecord(value) && value.status === "ready") return { status: "ready" };
  return {
    status: "unavailable",
    reason:
      isRecord(value) && typeof value.reason === "string" && value.reason.length <= 280
        ? value.reason
        : "Octant could not start the prototype surface, so it does not run.",
  };
}

/** A find event with exactly its fields, or nothing: no other field reaches the window. */
function decodeBrowserSurfaceFindEvent(value: unknown): BrowserSurfaceFindEvent | undefined {
  if (
    !isRecord(value) ||
    typeof value.contextId !== "string" ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(value.contextId)
  )
    return undefined;
  const keys = Object.keys(value).sort().join("\0");
  if (value.kind === "open" && keys === ["contextId", "kind"].join("\0"))
    return { contextId: value.contextId, kind: "open" };
  if (value.kind === "ended" && keys === ["contextId", "kind"].join("\0"))
    return { contextId: value.contextId, kind: "ended" };
  if (
    value.kind === "matches" &&
    keys === ["active", "contextId", "kind", "total"].join("\0") &&
    typeof value.active === "number" &&
    typeof value.total === "number" &&
    Number.isSafeInteger(value.active) &&
    Number.isSafeInteger(value.total) &&
    value.active >= 0 &&
    value.active <= value.total
  )
    return {
      contextId: value.contextId,
      kind: "matches",
      active: value.active,
      total: value.total,
    };
  return undefined;
}

function decodeBrowserSurfaceState(value: unknown): BrowserSurfaceState {
  if (!isRecord(value)) throw new TypeError("Invalid Browser surface state.");
  if (
    typeof value.contextId !== "string" ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(value.contextId) ||
    typeof value.url !== "string" ||
    value.url.length > 4_096 ||
    typeof value.title !== "string" ||
    value.title.length > 1_024 ||
    typeof value.loading !== "boolean" ||
    typeof value.canGoBack !== "boolean" ||
    typeof value.canGoForward !== "boolean" ||
    (value.control !== "idle" && value.control !== "user" && value.control !== "agent") ||
    !Array.isArray(value.tabs) ||
    value.tabs.length > 16 ||
    typeof value.activeTabId !== "string" ||
    value.activeTabId.length > 64
  ) {
    throw new TypeError("Invalid Browser surface state.");
  }
  return Object.freeze({
    ...(value.pointSelection === undefined
      ? {}
      : {
          pointSelection: decodeBrowserPointSelection(value.pointSelection),
        }),
    contextId: value.contextId,
    url: value.url,
    title: value.title,
    loading: value.loading,
    canGoBack: value.canGoBack,
    canGoForward: value.canGoForward,
    control: value.control,
    tabs: Object.freeze(value.tabs.map(decodeBrowserSurfaceTabState)),
    activeTabId: value.activeTabId,
    // Chromium draws a page from 25% to 500%; anything else is dropped.
    ...(typeof value.zoomFactor === "number" &&
    Number.isFinite(value.zoomFactor) &&
    value.zoomFactor >= 0.249 &&
    value.zoomFactor <= 5.001
      ? { zoomFactor: value.zoomFactor }
      : {}),
  });
}

function decodeBrowserPointSelection(
  value: unknown,
): NonNullable<BrowserSurfaceState["pointSelection"]> {
  if (
    !isRecord(value) ||
    typeof value.requestId !== "string" ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(value.requestId) ||
    typeof value.selectionId !== "string" ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(value.selectionId)
  ) {
    throw new TypeError("Invalid Browser selection state.");
  }
  if (value.status === "armed" && Object.keys(value).length === 3) {
    return { status: "armed", requestId: value.requestId, selectionId: value.selectionId };
  }
  if (
    value.status === "selected" &&
    Object.keys(value).length === 4 &&
    isRecord(value.point) &&
    Object.keys(value.point).length === 2 &&
    typeof value.point.x === "number" &&
    typeof value.point.y === "number" &&
    Number.isFinite(value.point.x) &&
    Number.isFinite(value.point.y) &&
    value.point.x >= 0 &&
    value.point.x <= 1 &&
    value.point.y >= 0 &&
    value.point.y <= 1
  ) {
    return {
      status: "selected",
      requestId: value.requestId,
      selectionId: value.selectionId,
      point: { x: value.point.x, y: value.point.y },
    };
  }
  throw new TypeError("Invalid Browser selection state.");
}

/**
 * The rings, mirrored rather than imported, for the same reason the statuses
 * below are: the preload is sandboxed and must not pull a runtime package in.
 */
function isReleaseRing(value: unknown): value is "stable" | "preview" | "candidate" {
  return value === "stable" || value === "preview" || value === "candidate";
}

const APP_UPDATE_STATUSES = [
  "idle",
  "checking",
  "up-to-date",
  "available",
  "downloading",
  "ready",
  "refused",
  "failed",
] as const;

/**
 * Validate update state by hand rather than importing the contract decoder.
 *
 * The preload is sandboxed and must not pull a runtime package in with it, so
 * this mirrors the shape the way the Browser surface state already does.
 */
function decodeAppUpdateState(value: unknown): AppUpdateState {
  if (
    !isRecord(value) ||
    typeof value.status !== "string" ||
    !(APP_UPDATE_STATUSES as ReadonlyArray<string>).includes(value.status) ||
    typeof value.currentVersion !== "string" ||
    value.currentVersion.length > 64 ||
    typeof value.automaticChecks !== "boolean" ||
    !isReleaseRing(value.ring) ||
    (value.refusal !== undefined && typeof value.refusal !== "string") ||
    (value.message !== undefined && typeof value.message !== "string") ||
    (value.checkedAt !== undefined && typeof value.checkedAt !== "string")
  ) {
    throw new TypeError("Invalid update state.");
  }
  const allowedRings: Array<"stable" | "preview" | "candidate"> = [];
  if (value.allowedRings !== undefined) {
    if (!Array.isArray(value.allowedRings) || value.allowedRings.length > 3)
      throw new TypeError("Invalid update ring choices.");
    for (const ring of value.allowedRings) {
      if (!isReleaseRing(ring)) throw new TypeError("Invalid update ring choices.");
      allowedRings.push(ring);
    }
  }
  return Object.freeze({
    // The guards above already proved the literals; the brands are what the
    // strict contract type carries and no runtime can check here.
    status: value.status as AppUpdateStatus,
    currentVersion: value.currentVersion as AppVersion,
    automaticChecks: value.automaticChecks,
    ring: value.ring,
    ...(value.allowedRings === undefined ? {} : { allowedRings: Object.freeze(allowedRings) }),
    ...(value.available === undefined
      ? {}
      : { available: decodeAppUpdateRelease(value.available) }),
    ...(value.refusal === undefined ? {} : { refusal: value.refusal as AppUpdateRefusal }),
    ...(value.message === undefined ? {} : { message: value.message }),
    ...(value.checkedAt === undefined ? {} : { checkedAt: value.checkedAt as UtcTimestamp }),
  });
}

const NIGHTLY_INSTALL_STATUSES = [
  "unavailable",
  "not-installed",
  "installing",
  "installed",
  "removing",
] as const;

/** Hand-validated for the same reason as the update state: no runtime imports here. */
const NIGHTLY_DATA_REMOVALS = [
  "removed",
  "absent",
  "test-host-running",
  "unsafe-folder",
  "not-nightly",
  "failed",
] as const;

function decodeNightlyDataState(value: unknown): NightlyDataState {
  const choice = (candidate: unknown): candidate is NightlyDataChoice =>
    candidate === "octant" || candidate === "test-data";
  if (
    !isRecord(value) ||
    Object.keys(value).some(
      (key) => !["running", "chosen", "testDataPresent", "removal"].includes(key),
    ) ||
    !choice(value.running) ||
    !choice(value.chosen) ||
    typeof value.testDataPresent !== "boolean" ||
    (value.removal !== undefined &&
      !(NIGHTLY_DATA_REMOVALS as ReadonlyArray<unknown>).includes(value.removal))
  ) {
    throw new TypeError("Invalid Octant Nightly Data state.");
  }
  return Object.freeze({
    running: value.running,
    chosen: value.chosen,
    testDataPresent: value.testDataPresent,
    ...(value.removal === undefined
      ? {}
      : { removal: value.removal as NonNullable<NightlyDataState["removal"]> }),
  });
}

function decodeNightlyOctantImportPreview(value: unknown): NightlyOctantImportPreview {
  if (
    !isRecord(value) ||
    Object.keys(value).some((key) => key !== "octantDataPresent" && key !== "lastImportedAt") ||
    typeof value.octantDataPresent !== "boolean" ||
    (value.lastImportedAt !== undefined &&
      (typeof value.lastImportedAt !== "string" || value.lastImportedAt.length > 64))
  ) {
    throw new TypeError("Invalid Octant Nightly import preview.");
  }
  return Object.freeze({
    octantDataPresent: value.octantDataPresent,
    ...(value.lastImportedAt === undefined ? {} : { lastImportedAt: value.lastImportedAt }),
  });
}

const NIGHTLY_OCTANT_IMPORT_REFUSAL_VALUES: ReadonlyArray<unknown> = [
  "octant-missing",
  "octant-newer",
  "busy",
  "unsafe-folder",
  "unreadable-event",
  "not-test-host",
];
const NIGHTLY_OCTANT_IMPORT_STAGE_VALUES: ReadonlyArray<unknown> = [
  "snapshot",
  "migrate-snapshot",
  "settle",
  "open-nightly",
  "backup",
  "merge",
  "rebuild",
  "verify",
  "swap",
  "stop-host",
  "maintenance",
  "report",
  "start-host",
];

function decodeNightlyOctantImportOutcome(value: unknown): NightlyOctantImportOutcome {
  const invalid = () => new TypeError("Invalid Octant Nightly import outcome.");
  const count = (candidate: unknown): number => {
    if (typeof candidate !== "number" || !Number.isInteger(candidate) || candidate < 0)
      throw invalid();
    return candidate;
  };
  const exactly = (candidate: unknown, keys: ReadonlyArray<string>): Record<string, unknown> => {
    if (
      !isRecord(candidate) ||
      Object.keys(candidate).length !== keys.length ||
      !keys.every((key) => key in candidate)
    )
      throw invalid();
    return candidate;
  };
  if (!isRecord(value)) throw invalid();
  if (value.kind === "refused") {
    const refused = exactly(value, ["kind", "reason"]);
    if (!NIGHTLY_OCTANT_IMPORT_REFUSAL_VALUES.includes(refused.reason)) throw invalid();
    return Object.freeze({
      kind: "refused",
      reason: refused.reason as Extract<NightlyOctantImportOutcome, { kind: "refused" }>["reason"],
    });
  }
  if (value.kind === "failed") {
    const failed = exactly(value, ["kind", "stage"]);
    if (!NIGHTLY_OCTANT_IMPORT_STAGE_VALUES.includes(failed.stage)) throw invalid();
    return Object.freeze({
      kind: "failed",
      stage: failed.stage as Extract<NightlyOctantImportOutcome, { kind: "failed" }>["stage"],
    });
  }
  const imported = exactly(value, [
    "kind",
    "counts",
    "conflicts",
    "heldBack",
    "keys",
    "preferences",
  ]);
  if (imported.kind !== "imported") throw invalid();
  const counts = exactly(imported.counts, ["events", "threads", "contentRows", "settled"]);
  const keys = isRecord(imported.keys) ? imported.keys : undefined;
  let decodedKeys: NightlyOctantImportKeys;
  if (keys?.status === "not-requested") {
    exactly(keys, ["status"]);
    decodedKeys = { status: "not-requested" };
  } else if (keys?.status === "copied") {
    exactly(keys, ["status", "copied", "existing", "failed"]);
    decodedKeys = {
      status: "copied",
      copied: count(keys.copied),
      existing: count(keys.existing),
      failed: count(keys.failed),
    };
  } else if (keys?.status === "unavailable") {
    exactly(keys, ["status", "reason"]);
    if (keys.reason !== "cannot-list" && keys.reason !== "unsupported-platform") throw invalid();
    decodedKeys = { status: "unavailable", reason: keys.reason };
  } else throw invalid();
  const preferences = isRecord(imported.preferences) ? imported.preferences : undefined;
  let decodedPreferences: Extract<NightlyOctantImportOutcome, { kind: "imported" }>["preferences"];
  if (preferences?.status === "copied") {
    exactly(preferences, ["status", "copied"]);
    decodedPreferences = { status: "copied", copied: count(preferences.copied) };
  } else if (preferences?.status === "unavailable") {
    exactly(preferences, ["status", "reason"]);
    if (
      preferences.reason !== "origin-differs" &&
      preferences.reason !== "octant-storage-missing" &&
      preferences.reason !== "relaunch-needed" &&
      preferences.reason !== "failed"
    )
      throw invalid();
    decodedPreferences = { status: "unavailable", reason: preferences.reason };
  } else throw invalid();
  return Object.freeze({
    kind: "imported",
    counts: {
      events: count(counts.events),
      threads: count(counts.threads),
      contentRows: count(counts.contentRows),
      settled: count(counts.settled),
    },
    conflicts: count(imported.conflicts),
    heldBack: count(imported.heldBack),
    keys: decodedKeys,
    preferences: decodedPreferences,
  });
}

function decodeNightlyInstallState(value: unknown): NightlyInstallState {
  if (
    !isRecord(value) ||
    typeof value.status !== "string" ||
    !(NIGHTLY_INSTALL_STATUSES as ReadonlyArray<string>).includes(value.status) ||
    (value.refusal !== undefined &&
      (typeof value.refusal !== "string" || value.refusal.length > 64)) ||
    (value.message !== undefined &&
      (typeof value.message !== "string" || value.message.length > 512))
  ) {
    throw new TypeError("Invalid Octant Nightly state.");
  }
  return Object.freeze({
    status: value.status as NightlyInstallState["status"],
    ...(value.refusal === undefined ? {} : { refusal: value.refusal as NightlyInstallRefusal }),
    ...(value.message === undefined ? {} : { message: value.message }),
  });
}

function decodeAppUpdateRelease(value: unknown): AppUpdateRelease {
  if (
    !isRecord(value) ||
    (value.product !== "octant" && value.product !== "octant-nightly") ||
    typeof value.version !== "string" ||
    typeof value.platform !== "string" ||
    typeof value.arch !== "string" ||
    !isReleaseRing(value.ring) ||
    typeof value.url !== "string" ||
    !value.url.startsWith("https://") ||
    typeof value.sha256 !== "string" ||
    typeof value.releasedAt !== "string" ||
    (value.notes !== undefined && (typeof value.notes !== "string" || value.notes.length > 4096))
  ) {
    throw new TypeError("Invalid update release.");
  }
  return Object.freeze({
    product: value.product,
    // The guards above proved the strings; the brands and platform literals
    // are what the strict contract type carries and no runtime can check here.
    version: value.version as AppVersion,
    platform: value.platform as AppUpdatePlatform,
    arch: value.arch as AppUpdateArchitecture,
    ring: value.ring,
    url: value.url,
    sha256: value.sha256,
    releasedAt: value.releasedAt as UtcTimestamp,
    ...(value.notes === undefined ? {} : { notes: value.notes }),
  });
}

const MANAGED_TOOL_UPDATE_STATES = [
  "idle",
  "checking",
  "downloading",
  "staged",
  "current",
  "failed",
];

/**
 * Validate managed-tool status by hand rather than importing the contract
 * decoder — the preload is sandboxed and must not pull a runtime package in.
 */
function decodeManagedToolsStatus(value: unknown): ManagedToolsStatus {
  if (
    !isRecord(value) ||
    typeof value.supported !== "boolean" ||
    typeof value.automaticUpdates !== "boolean" ||
    !Array.isArray(value.tools) ||
    value.tools.length > 16 ||
    (value.message !== undefined && typeof value.message !== "string")
  ) {
    throw new TypeError("Invalid managed tools status.");
  }
  return Object.freeze({
    supported: value.supported,
    automaticUpdates: value.automaticUpdates,
    tools: Object.freeze(value.tools.map(decodeManagedToolStatus)),
    ...(value.message === undefined ? {} : { message: value.message }),
  });
}

function decodeManagedToolStatus(value: unknown): ManagedToolStatus {
  if (
    !isRecord(value) ||
    typeof value.tool !== "string" ||
    value.tool.length > 64 ||
    typeof value.packageName !== "string" ||
    value.packageName.length > 128 ||
    value.channel !== "npm" ||
    typeof value.available !== "boolean" ||
    typeof value.installed !== "boolean" ||
    typeof value.version !== "string" ||
    value.version.length > 64 ||
    typeof value.update !== "string" ||
    !MANAGED_TOOL_UPDATE_STATES.includes(value.update) ||
    (value.availableVersion !== undefined && typeof value.availableVersion !== "string") ||
    (value.message !== undefined && typeof value.message !== "string") ||
    (value.managedDirectory !== undefined &&
      (typeof value.managedDirectory !== "string" || value.managedDirectory.length > 4_096)) ||
    (value.executablePath !== undefined &&
      (typeof value.executablePath !== "string" || value.executablePath.length > 4_096))
  ) {
    throw new TypeError("Invalid managed tool status.");
  }
  return Object.freeze({
    tool: value.tool,
    packageName: value.packageName,
    channel: "npm",
    available: value.available,
    installed: value.installed,
    version: value.version,
    update: value.update as ManagedToolStatus["update"],
    ...(value.availableVersion === undefined ? {} : { availableVersion: value.availableVersion }),
    ...(value.message === undefined ? {} : { message: value.message }),
    ...(value.managedDirectory === undefined ? {} : { managedDirectory: value.managedDirectory }),
    ...(value.executablePath === undefined ? {} : { executablePath: value.executablePath }),
  });
}

interface ManagedToolStatus {
  readonly tool: string;
  readonly packageName: string;
  readonly channel: "npm";
  readonly available: boolean;
  readonly installed: boolean;
  readonly version: string;
  readonly update: "idle" | "checking" | "downloading" | "staged" | "current" | "failed";
  readonly availableVersion?: string;
  readonly message?: string;
  readonly managedDirectory?: string;
  readonly executablePath?: string;
}

interface ManagedToolsStatus {
  readonly supported: boolean;
  readonly automaticUpdates: boolean;
  readonly tools: ReadonlyArray<ManagedToolStatus>;
  readonly message?: string;
}

function decodeBundledWhatsNew(value: unknown): BundledWhatsNew {
  if (
    !isRecord(value) ||
    typeof value.version !== "string" ||
    value.version.length > 64 ||
    typeof value.showAfterApply !== "boolean"
  ) {
    throw new TypeError("Invalid What's new document.");
  }
  if (value.kind === "empty") {
    return Object.freeze({ kind: "empty", version: value.version, showAfterApply: false });
  }
  if (
    value.kind !== "notes" ||
    typeof value.text !== "string" ||
    value.text.length === 0 ||
    value.text.length > 32_768
  ) {
    throw new TypeError("Invalid What's new document.");
  }
  const announcements =
    value.announcements === undefined
      ? undefined
      : decodeWhatsNewAnnouncements(value.announcements);
  return Object.freeze({
    kind: "notes",
    version: value.version,
    text: value.text,
    showAfterApply: value.showAfterApply,
    ...(announcements === undefined ? {} : { announcements }),
  });
}

function decodeWhatsNewAnnouncements(value: unknown): ReadonlyArray<BundledWhatsNewAnnouncement> {
  if (!Array.isArray(value) || value.length === 0 || value.length > 5) {
    throw new TypeError("Invalid What's new announcement.");
  }
  return Object.freeze(
    (value as ReadonlyArray<unknown>).map((entry) => decodeWhatsNewAnnouncement(entry)),
  );
}

/**
 * Re-checks what main already bounded: a compromised or confused main process
 * must not hand the renderer an unbounded string or a picture that is not an
 * inline image.
 */
function decodeWhatsNewAnnouncement(value: unknown): BundledWhatsNewAnnouncement {
  const bounded = (field: unknown, max: number): field is string =>
    typeof field === "string" && field.length > 0 && field.length <= max;
  if (
    !isRecord(value) ||
    !bounded(value.title, 80) ||
    !bounded(value.body, 600) ||
    (value.actionLabel !== undefined && !bounded(value.actionLabel, 32))
  ) {
    throw new TypeError("Invalid What's new announcement.");
  }
  let picture: BundledWhatsNewAnnouncement["picture"];
  if (value.picture !== undefined) {
    if (
      !isRecord(value.picture) ||
      typeof value.picture.dataUrl !== "string" ||
      value.picture.dataUrl.length > 720_000 ||
      !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value.picture.dataUrl) ||
      (value.picture.alt !== undefined && !bounded(value.picture.alt, 160))
    ) {
      throw new TypeError("Invalid What's new announcement.");
    }
    picture = Object.freeze({
      dataUrl: value.picture.dataUrl,
      ...(value.picture.alt === undefined ? {} : { alt: value.picture.alt }),
    });
  }
  return Object.freeze({
    title: value.title,
    body: value.body,
    ...(value.actionLabel === undefined ? {} : { actionLabel: value.actionLabel }),
    ...(picture === undefined ? {} : { picture }),
  });
}

function decodeAppUpdateInstallOutcome(value: unknown): AppUpdateInstallOutcome {
  if (!isRecord(value)) throw new TypeError("Invalid update install outcome.");
  if (value.kind === "installing" || value.kind === "not-ready")
    return Object.freeze({ kind: value.kind });
  if (
    value.kind !== "wait" ||
    !Number.isInteger(value.activeAgentCount) ||
    typeof value.activityUnconfirmed !== "boolean"
  ) {
    throw new TypeError("Invalid update install outcome.");
  }
  return Object.freeze({
    kind: "wait",
    activeAgentCount: value.activeAgentCount as number,
    activityUnconfirmed: value.activityUnconfirmed,
  });
}

function decodeBrowserSurfaceTabState(value: unknown): BrowserSurfaceTabState {
  if (
    !isRecord(value) ||
    typeof value.tabId !== "string" ||
    value.tabId.length === 0 ||
    value.tabId.length > 64 ||
    typeof value.url !== "string" ||
    value.url.length > 4_096 ||
    typeof value.title !== "string" ||
    value.title.length > 1_024
  ) {
    throw new TypeError("Invalid Browser surface tab.");
  }
  return Object.freeze({ tabId: value.tabId, url: value.url, title: value.title });
}

/**
 * A request with neither PEM asks the host for the certificate it makes
 * itself; a PEM given as undefined counts as absent, as the contract allows.
 */
function validatePrivateListenerEnableRequest(value: PrivateListenerEnableRequest): void {
  const selfMade =
    isRecord(value) && value.certificatePem === undefined && value.privateKeyPem === undefined;
  const keys = selfMade
    ? ["hostname", "localConfirmation", "origin", "port"]
    : ["certificatePem", "hostname", "localConfirmation", "origin", "port", "privateKeyPem"];
  const given = isRecord(value)
    ? Object.keys(value).filter((key) => (value as Record<string, unknown>)[key] !== undefined)
    : [];
  if (
    !isRecord(value) ||
    given.sort().join("\0") !== keys.sort().join("\0") ||
    typeof value.hostname !== "string" ||
    value.hostname.trim().length === 0 ||
    !Number.isSafeInteger(value.port) ||
    value.port < 1 ||
    value.port > 65_535 ||
    typeof value.origin !== "string" ||
    (!selfMade &&
      (typeof value.certificatePem !== "string" ||
        value.certificatePem.length === 0 ||
        typeof value.privateKeyPem !== "string" ||
        value.privateKeyPem.length === 0)) ||
    value.localConfirmation !== true
  ) {
    throw new TypeError("Invalid private listener enable request.");
  }
}

function listenerEnablePayload(request: PrivateListenerEnableRequest): Record<string, unknown> {
  return {
    hostname: request.hostname,
    port: request.port,
    origin: request.origin,
    ...(request.certificatePem === undefined
      ? {}
      : { certificatePem: request.certificatePem, privateKeyPem: request.privateKeyPem }),
    localConfirmation: true,
  };
}

function decodePrivateListenerStatus(value: unknown): PrivateListenerPublicStatus {
  if (!isRecord(value)) throw new TypeError("Invalid private listener status.");
  const keys = Object.keys(value).sort();
  const allowed = new Set([
    "addresses",
    "certificateFingerprint",
    "certificateReady",
    "certificateSource",
    "enabled",
    "errorCode",
    "exposureClass",
    "hostname",
    "origin",
    "port",
    "state",
    "tlsPin",
  ]);
  if (keys.some((key) => !allowed.has(key))) {
    throw new TypeError("Invalid private listener status.");
  }
  const addresses =
    value.addresses === undefined ? undefined : decodePrivateListenerAddresses(value.addresses);
  if (value.addresses !== undefined && addresses === undefined) {
    throw new TypeError("Invalid private listener status.");
  }
  if (
    typeof value.enabled !== "boolean" ||
    (value.state !== "disabled" && value.state !== "ready" && value.state !== "failed") ||
    !(typeof value.hostname === "string" || value.hostname === null) ||
    !(typeof value.port === "number" || value.port === null) ||
    (typeof value.port === "number" &&
      (!Number.isSafeInteger(value.port) || value.port < 1 || value.port > 65_535)) ||
    !(typeof value.origin === "string" || value.origin === null) ||
    !(
      value.exposureClass === null ||
      value.exposureClass === "lan-private" ||
      value.exposureClass === "tailscale"
    ) ||
    !(
      value.certificateFingerprint === null ||
      (typeof value.certificateFingerprint === "string" &&
        /^[a-f0-9]{64}$/.test(value.certificateFingerprint))
    ) ||
    typeof value.certificateReady !== "boolean" ||
    !(
      value.certificateSource === undefined ||
      value.certificateSource === null ||
      value.certificateSource === "self-made" ||
      value.certificateSource === "pasted"
    ) ||
    !(
      value.tlsPin === undefined ||
      value.tlsPin === null ||
      (typeof value.tlsPin === "string" && /^sha256-[A-Za-z0-9_-]{43}$/.test(value.tlsPin))
    ) ||
    (value.errorCode !== undefined &&
      ![
        "local-confirmation-required",
        "invalid-bind",
        "invalid-origin",
        "invalid-tls",
        "tls-key-exposed",
        "occupied-port",
        "interface-unavailable",
        "bind-failed",
        "shutdown-failed",
        "unavailable",
      ].includes(String(value.errorCode)))
  ) {
    throw new TypeError("Invalid private listener status.");
  }
  return Object.freeze({
    enabled: value.enabled,
    state: value.state,
    hostname: value.hostname,
    port: value.port,
    origin: value.origin,
    exposureClass: value.exposureClass,
    certificateFingerprint: value.certificateFingerprint,
    certificateReady: value.certificateReady,
    certificateSource: value.certificateSource ?? null,
    tlsPin: value.tlsPin ?? null,
    ...(value.errorCode === undefined
      ? {}
      : { errorCode: value.errorCode as PrivateListenerControlFailureCode }),
    ...(addresses === undefined ? {} : { addresses }),
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// The raster-only icon bound, mirrored from the shared
// `isBrowserSurfaceFaviconDataUrl` — the sandboxed preload may not import a
// runtime package, so the rule is restated here.
const SURFACE_FAVICON_MAX_CHARS = 90_000;
const SURFACE_FAVICON_DATA_URL =
  /^data:image\/(?:png|x-icon|vnd\.microsoft\.icon|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/;
function isSurfaceFaviconDataUrl(value: string): boolean {
  return value.length <= SURFACE_FAVICON_MAX_CHARS && SURFACE_FAVICON_DATA_URL.test(value);
}

export function decodeWindowIdArgument(argv: readonly string[]): string {
  const prefix = "--octant-window-id=";
  const values = argv.filter((argument) => argument.startsWith(prefix));
  if (values.length !== 1) throw new TypeError("Invalid window identity.");
  const windowId = values[0]?.slice(prefix.length);
  if (windowId === undefined || !PROVIDER_INSTANCE_ID_PATTERN.test(windowId)) {
    throw new TypeError("Invalid window identity.");
  }
  return windowId;
}

export function decodeProjectWindowCapability(argv: readonly string[]): string {
  const prefix = "--octant-project-capability=";
  const values = argv.filter((argument) => argument.startsWith(prefix));
  if (values.length !== 1) throw new TypeError("Invalid Project window capability.");
  const capability = values[0]?.slice(prefix.length);
  if (capability === undefined || !PROJECT_WINDOW_CAPABILITY_PATTERN.test(capability)) {
    throw new TypeError("Invalid Project window capability.");
  }
  return capability;
}

export function decodeInitialProjectTarget(
  argv: readonly string[],
): ProjectWindowTarget | undefined {
  const projectPrefix = "--octant-initial-project-id=";
  const modePrefix = "--octant-initial-thread-mode=";
  const threadPrefix = "--octant-initial-thread-id=";
  const values = argv.filter((argument) => argument.startsWith(projectPrefix));
  const modes = argv.filter((argument) => argument.startsWith(modePrefix));
  const threadIds = argv.filter((argument) => argument.startsWith(threadPrefix));
  if (values.length === 0) {
    if (modes.length !== 0 || threadIds.length !== 0) {
      throw new TypeError("Invalid initial Project target.");
    }
    return undefined;
  }
  if (values.length !== 1) throw new TypeError("Invalid initial Project target.");
  const projectId = values[0]?.slice(projectPrefix.length);
  if (projectId === undefined || !PROVIDER_INSTANCE_ID_PATTERN.test(projectId)) {
    throw new TypeError("Invalid initial Project target.");
  }
  if (modes.length === 0 && threadIds.length === 0) {
    return Object.freeze({ kind: "project", projectId });
  }
  if (modes.length !== 1 || threadIds.length !== 1) {
    throw new TypeError("Invalid initial Project target.");
  }
  const mode = modes[0]?.slice(modePrefix.length);
  const threadId = threadIds[0]?.slice(threadPrefix.length);
  if (
    !isPreloadFolderRoute(mode) ||
    threadId === undefined ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(threadId)
  ) {
    throw new TypeError("Invalid initial Project target.");
  }
  return Object.freeze({ kind: "project-thread", projectId, mode, threadId });
}

declare const __OCTANT_RELEASE_SOURCE__: Readonly<{ version: string; commit: string }> | null;

function applicationIdentityArgument(
  argv: ReadonlyArray<string>,
): OctantHostBridge["applicationIdentity"] {
  const flavors = argv.filter((argument) => argument.startsWith("--octant-application-flavor="));
  const names = argv.filter((argument) => argument.startsWith("--octant-application-name="));
  const productName = names[0]?.slice("--octant-application-name=".length);
  const data = argv.filter((argument) => argument.startsWith("--octant-application-data="));
  const role = data[0]?.slice("--octant-application-data=".length);
  if (
    flavors.length !== 1 ||
    flavors[0] !== "--octant-application-flavor=nightly" ||
    names.length !== 1 ||
    productName !== "Octant Nightly" ||
    data.length > 1 ||
    (role !== undefined && role !== "octant" && role !== "test-data")
  )
    return undefined;
  return Object.freeze(
    role === undefined
      ? { flavor: "nightly", productName }
      : { flavor: "nightly", productName, data: role },
  );
}

export function installHostBridge(
  context: ContextBridgePort,
  ipc: IpcRendererPort,
  projectWindowCapability = decodeProjectWindowCapability(process.argv),
  initialProjectTarget = decodeInitialProjectTarget(process.argv),
  platform: NodeJS.Platform = process.platform,
  windowId?: string,
  localUpdatePreferences = process.argv.includes("--octant-local-update-preferences"),
  applicationIdentity = applicationIdentityArgument(process.argv),
  nightlyClient = process.argv.includes("--octant-nightly-client"),
  perfTrace = process.env.OCTANT_PERF_TRACE === "1",
  nameServerInLocation: (serverUrl: string) => void = nameServerInWindowLocation,
): void {
  // The renderer's opt-in interaction marks read this flag off the main
  // world, and contextIsolation gives them no process.env — the preload is
  // the only channel early enough to turn them on for a traced launch.
  if (perfTrace) context.exposeInMainWorld("__OCTANT_PERF_TRACE", true);
  const started = awaitWindowStartup(ipc, nameServerInLocation);
  // Nothing may be waiting yet when the host fails to start; the failure is
  // still delivered to every later caller.
  void started.catch(() => undefined);
  const held: IpcRendererPort = {
    ...rememberWindowState(ipc),
    invoke: async (channel, ...args) => {
      await started;
      return ipc.invoke(channel, ...args);
    },
  };
  context.exposeInMainWorld(HOST_BRIDGE_KEY, {
    ...createHostBridge(
      held,
      projectWindowCapability,
      initialProjectTarget,
      platform,
      windowId,
      localUpdatePreferences,
      applicationIdentity,
      nightlyClient,
    ),
    windowStarted: () => started,
  });
}

/**
 * The desktop loads this window while its host is still starting, so the page
 * opens with no host address and its capability not yet registered. The main
 * process answers this one request when the registration has succeeded, with
 * the host address for a page that was loaded without one; until then every
 * bridge request waits, and when the host never starts every one fails with a
 * fixed sentence (the main process's reason stays in its own dialog and log).
 */
function awaitWindowStartup(
  ipc: IpcRendererPort,
  nameServerInLocation: (serverUrl: string) => void,
): Promise<void> {
  return Promise.resolve()
    .then(() => ipc.invoke(IPC_CHANNELS.windowStartup))
    .then(
      (answer: unknown) => {
        if (typeof answer !== "object" || answer === null) throw new Error(WINDOW_START_FAILED);
        const serverUrl = (answer as { readonly serverUrl?: unknown }).serverUrl;
        if (serverUrl === undefined) return;
        if (typeof serverUrl !== "string" || !isHttpUrl(serverUrl)) {
          throw new Error(WINDOW_START_FAILED);
        }
        nameServerInLocation(serverUrl);
      },
      () => {
        throw new Error(WINDOW_START_FAILED);
      },
    );
}

const WINDOW_START_FAILED = "Octant could not start.";

/** Channels whose latest message is the window's current state. */
const WINDOW_STATE_CHANNELS: ReadonlySet<string> = new Set([
  IPC_CHANNELS.resolvedMaterial,
  IPC_CHANNELS.resolvedSidebarVibrancy,
  IPC_CHANNELS.resolvedGlassRefusal,
  IPC_CHANNELS.windowFullScreen,
  IPC_CHANNELS.windowActive,
]);

/**
 * The main process sends the window's state, and any code links that arrived
 * before it, once the page has loaded and the window is registered. The launch
 * window's page loads while its host starts, so that now comes before the
 * renderer has drawn anything that listens. A listener that subscribes later
 * is handed the latest state at once, and the first code-link listener
 * receives the links that were waiting for it.
 */
function rememberWindowState(ipc: IpcRendererPort): IpcRendererPort {
  const latest = new Map<string, unknown>();
  for (const channel of WINDOW_STATE_CHANNELS) {
    ipc.on(channel, (_event, value) => latest.set(channel, value));
  }
  const waitingCodeLinks: unknown[] = [];
  const desktopLinkListeners = new Set<MaterialListener>();
  ipc.on(IPC_CHANNELS.desktopDeepLink, (_event, target) => {
    if (desktopLinkListeners.size === 0) waitingCodeLinks.push(target);
  });
  return {
    invoke: ipc.invoke,
    on: (channel, listener) => {
      ipc.on(channel, listener);
      if (WINDOW_STATE_CHANNELS.has(channel) && latest.has(channel)) {
        listener(undefined, latest.get(channel));
      }
      if (channel === IPC_CHANNELS.desktopDeepLink) {
        desktopLinkListeners.add(listener);
        for (const target of waitingCodeLinks.splice(0)) listener(undefined, target);
      }
    },
    removeListener: (channel, listener) => {
      ipc.removeListener(channel, listener);
      if (channel === IPC_CHANNELS.desktopDeepLink) desktopLinkListeners.delete(listener);
    },
  };
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * The renderer reads its host address from the page's `serverUrl` query, as a
 * window launched after its host was running always has; naming it in place
 * keeps that one source and does not navigate or reload the page.
 */
function nameServerInWindowLocation(serverUrl: string): void {
  const url = new URL(window.location.href);
  if (url.searchParams.get("serverUrl") === serverUrl) return;
  url.searchParams.set("serverUrl", serverUrl);
  window.history.replaceState(window.history.state, "", url.toString());
}

/**
 * An app shortcut the focused native Browser page held back. It is replayed as
 * a keydown in this renderer, so the same listeners that handle the chord when
 * the renderer has focus handle it now; it carries only keys, no authority.
 */
export function replayBrowserAppShortcut(value: unknown, target: Document = document): void {
  if (typeof value !== "object" || value === null) return;
  const chord = value as Record<string, unknown>;
  if (typeof chord.key !== "string" || chord.key.length === 0 || chord.key.length > 16) return;
  target.defaultView?.focus();
  (target.activeElement ?? target.body)?.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: chord.key,
      code: typeof chord.code === "string" ? chord.code : "",
      metaKey: chord.meta === true,
      ctrlKey: chord.control === true,
      shiftKey: chord.shift === true,
      altKey: chord.alt === true,
      bubbles: true,
      cancelable: true,
    }),
  );
}

if (process.versions.electron !== undefined && process.argv.includes("--octant-paired-client")) {
  if (process.isMainFrame)
    contextBridge.exposeInMainWorld("octantPairedClient", createPairedClientBridge(ipcRenderer));
} else if (process.versions.electron !== undefined) {
  ipcRenderer.on(IPC_CHANNELS.browserAppShortcut, (_event, value: unknown) =>
    replayBrowserAppShortcut(value),
  );
  installHostBridge(
    contextBridge,
    ipcRenderer,
    decodeProjectWindowCapability(process.argv),
    decodeInitialProjectTarget(process.argv),
    process.platform,
    decodeWindowIdArgument(process.argv),
  );
}
