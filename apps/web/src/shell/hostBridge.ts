import type { EmbeddedBrowserBridge } from "@octant/contracts/desktop-bridge";
import type { ConnectHostAddRequest } from "@octant/contracts/octant-connect-circle";
import type { CodeOperationApprovalRequest } from "@octant/contracts/code-operations";
import type {
  AppReleaseRing,
  AppUpdateState,
  NightlyDataChoice,
  NightlyDataState,
  NightlyOctantImportOutcome,
  NightlyOctantImportPreview,
  NightlyInstallState,
} from "@octant/contracts/app-updates";
import type { DesktopOwnerUnlockPort } from "@octant/client-runtime";
import type { NativeMenuRequest, NativeMenuOutcome } from "@octant/contracts/shell";
import type { AgentAccessCommand } from "@octant/contracts";

export type { AppUpdateState };

/**
 * The desktop bridge's payload types come from one shared contract,
 * `@octant/contracts/desktop-bridge`, which the main process, the preload
 * script, and this renderer all import, so the three bundles can never again
 * drift apart on the same shape. They are re-exported here for the surfaces
 * that already reached for them through this module.
 */
import type {
  ApprovalSurfacePalette,
  AppUpdateInstallOutcome,
  AttentionNotificationRequest,
  BackgroundHostChange,
  BackgroundHostState,
  BackupRestoreOutcome,
  BackupRestoreState,
  BoundProjectType,
  DataFolderChoice,
  DataFolderMoveStart,
  DataFolderState,
  BrowserSurfaceFindEvent,
  BrowserSurfaceFindRequest,
  BrowserSurfaceRequest,
  BrowserSurfaceState,
  BrowserSurfaceTabCommand,
  BrowserSurfaceTabIcon,
  BrowserSurfaceTabIconsRequest,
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
  DesktopDeepLink,
  CodeExternalEditorRequest,
  CodeOperationApprovalAnchor,
  DiscoverComputersOutcome,
  ForgetPairedComputerOutcome,
  HostCapabilities,
  KeepAwakeStatus,
  HubWindowIntroductionOutcome,
  HubWindowIntroductionRequest,
  LocalPluginFolderPickerResult,
  MenuBarNavigatorStatus,
  MenuBarOpenThread,
  MenuBarRecentThread,
  MenuBarTask,
  OpenInApplicationDescriptor,
  PairedComputer,
  PairedComputerAnswer,
  PairedComputerOutcome,
  PairedComputerRequest,
  PairedComputerIdentity,
  PairedComputerRelaySignature,
  PairedComputerRelaySigningRequest,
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
  RemoteMintedPairingTicket,
  RemotePendingPairingRequest,
  RemotePairingTicketSourceClass,
  GlassRefusalReason,
  HostWindowMaterial,
  ResolvedSidebarMaterial,
  SettlePairedComputerOutcome,
} from "@octant/contracts/desktop-bridge";

export type {
  ApprovalSurfacePalette,
  AppUpdateInstallOutcome,
  AttentionNotificationRequest,
  BackgroundHostChange,
  BackgroundHostState,
  BackupRestoreOutcome,
  BackupRestoreState,
  DataFolderChoice,
  DataFolderMoveStart,
  DataFolderRefusal,
  DataFolderState,
  AttentionReason,
  BoundProjectType,
  BrowserSurfaceFindEvent,
  BrowserSurfaceFindRequest,
  BrowserSurfaceRequest,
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
  DesktopDeepLink,
  CodeExternalEditorRequest,
  CodeOperationApprovalAnchor,
  DiscoverComputersOutcome,
  ForgetPairedComputerOutcome,
  HostCapabilities,
  KeepAwakeStatus,
  LocalPluginFolderPickerResult,
  MenuBarNavigatorStatus,
  MenuBarOpenThread,
  MenuBarRecentThread,
  MenuBarTask,
  OpenInApplicationDescriptor,
  PairedComputer,
  PairedComputerAnswer,
  PairedComputerOutcome,
  PairedComputerRequest,
  PrivateListenerEnableRequest,
  PrivateListenerAddressStatus,
  PrivateListenerPublicStatus,
  ProjectRootPickerResult,
  ProjectRootsPickerResult,
  ProjectWindowTarget,
  ProviderApiKeySummary,
  ProviderCredentialStatus,
  RemoteCredentialOperationReceipt,
  RemoteDeviceAccessLevel,
  RemoteDeviceInventoryEntry,
  RemoteMintedPairingTicket,
  RemotePendingPairingRequest,
  RemotePairingTicketSourceClass,
  GlassRefusalReason,
  ResolvedSidebarMaterial,
  SettlePairedComputerOutcome,
} from "@octant/contracts/desktop-bridge";

/**
 * Listener and paired-device administration. Present only on the packaged
 * desktop host: these are `desktop.*` actions the server refuses for a
 * remote principal, so a paired browser never receives them.
 */
export interface RemoteAccessAdministrationBridge {
  readonly getPrivateListenerStatus: () => Promise<PrivateListenerPublicStatus>;
  readonly enablePrivateListener: (
    request: PrivateListenerEnableRequest,
  ) => Promise<PrivateListenerPublicStatus>;
  readonly restartPrivateListener: (
    request: PrivateListenerEnableRequest,
  ) => Promise<PrivateListenerPublicStatus>;
  readonly disablePrivateListener: () => Promise<PrivateListenerPublicStatus>;
  readonly mintRemotePairingTicket: (
    sourceClass: RemotePairingTicketSourceClass,
  ) => Promise<RemoteMintedPairingTicket>;
  readonly listRemotePairingRequests: () => Promise<ReadonlyArray<RemotePendingPairingRequest>>;
  readonly approveRemotePairingRequest: (
    ticketId: string,
    accessLevel?: RemoteDeviceAccessLevel,
  ) => Promise<{ readonly decision: "approved"; readonly device: RemoteDeviceInventoryEntry }>;
  /** A paired device's level and the pause; absent on a host build without them. */
  readonly setRemoteDeviceAccessLevel?: (
    deviceId: string,
    accessLevel: RemoteDeviceAccessLevel,
  ) => Promise<void>;
  readonly getRemoteAccessPaused?: () => Promise<boolean>;
  readonly setRemoteAccessPaused?: (paused: boolean) => Promise<boolean>;
  /** The host's own journaled Undo of a change notice; absent on a host build without it. */
  readonly undoAccessChangeNotice?: (noticeId: string) => Promise<void>;
  readonly denyRemotePairingRequest: (
    ticketId: string,
    reasonCode: string,
  ) => Promise<{ readonly decision: "denied" }>;
  readonly getRemoteDeviceInventory: () => Promise<ReadonlyArray<RemoteDeviceInventoryEntry>>;
  readonly renameRemoteDevice: (
    deviceId: string,
    deviceLabel: string,
  ) => Promise<RemoteDeviceInventoryEntry>;
  readonly revokeRemoteDevice: (deviceId: string) => Promise<RemoteCredentialOperationReceipt>;
  readonly revokeAllRemoteDevices: () => Promise<RemoteCredentialOperationReceipt>;
}

/**
 * Pairing this desktop app with another computer from its pasted app pairing
 * code, and reaching it afterwards. Present only in the desktop app, whose
 * main process checks that computer's key against the code's pin and sends
 * this window's requests over a connection held to it; a browser cannot.
 */
export interface PairedComputersBridge {
  readonly localEnvironment?: (enabled?: boolean) => Promise<boolean>;
  readonly pairWithPairingCode: (code: string) => Promise<PairedComputerOutcome>;
  readonly listPairedComputers: () => Promise<ReadonlyArray<PairedComputer>>;
  /** Looks once for unpaired computers on Tailscale; absent from an app that cannot look. */
  readonly discoverComputers?: () => Promise<DiscoverComputersOutcome>;
  readonly forgetPairedComputer: (origin: string) => Promise<ForgetPairedComputerOutcome>;
  /**
   * Ends the pairing the desktop has open for a computer. `approved` once the
   * computer approved this window's device, which makes the desktop keep its
   * pin; `abandoned` when the person leaves first, which drops only what that
   * pairing staged and never a computer already paired.
   */
  readonly settlePairedComputer: (
    origin: string,
    outcome: "approved" | "abandoned",
  ) => Promise<SettlePairedComputerOutcome>;
  readonly requestPairedComputer: (request: PairedComputerRequest) => Promise<
    PairedComputerAnswer & {
      readonly readBrowserChunk?: (cancel: boolean) => Promise<Uint8Array | null>;
    }
  >;
  readonly setPairedComputerRouteOrder?: (
    origin: string,
    order: ReadonlyArray<string> | "automatic",
  ) => Promise<boolean>;
}

/**
 * The window's part in reaching a paired computer when away: main relays, and
 * asks this window, which holds the device key, which pairing to look for and
 * to sign the admission. A browser has none.
 */
export interface PairedComputerRelayBridge {
  readonly answerPairedComputerRelaySigning: (
    sign: (
      request: PairedComputerRelaySigningRequest,
    ) => Promise<PairedComputerRelaySignature | undefined>,
    identify: (origin: string) => Promise<PairedComputerIdentity | undefined>,
  ) => () => void;
}

/**
 * The hub's other members as this desktop window's computers. Present only in
 * the desktop app: main asks this computer's host to have the hub list the
 * window as a guest, and keeps the pins of the members the host names.
 */
export interface HubComputersBridge {
  readonly introduceWindowToHub: (
    request: HubWindowIntroductionRequest,
  ) => Promise<HubWindowIntroductionOutcome>;
}

/**
 * The person's own computers, added through Octant Connect without a pairing
 * code. Main keeps the pin from that computer's signed answer; the rest of it
 * is read here with the contract's decoder. Desktop app only.
 */
export interface ConnectComputersBridge {
  readonly addComputerThroughConnect: (request: ConnectHostAddRequest) => Promise<unknown>;
}

const pairedComputersByBridge = new WeakMap<OctantHostBridge, PairedComputersBridge>();

/**
 * The paired-computers bridge when the desktop app exposes every part of it,
 * else nothing. The same host bridge always yields the same object: a pairing
 * in progress keys its client and its device-key cleanup on this identity, so
 * a fresh object per render would delete the key it just claimed with.
 */
export function pairedComputersOf(
  bridge: OctantHostBridge | undefined,
): PairedComputersBridge | undefined {
  if (bridge === undefined) return undefined;
  const known = pairedComputersByBridge.get(bridge);
  if (known !== undefined) return known;
  const made = pairedComputersFrom(bridge);
  if (made !== undefined) pairedComputersByBridge.set(bridge, made);
  return made;
}

function pairedComputersFrom(bridge: OctantHostBridge): PairedComputersBridge | undefined {
  if (
    bridge.pairWithPairingCode === undefined ||
    bridge.listPairedComputers === undefined ||
    bridge.forgetPairedComputer === undefined ||
    bridge.settlePairedComputer === undefined ||
    bridge.requestPairedComputer === undefined
  ) {
    return undefined;
  }
  return {
    pairWithPairingCode: bridge.pairWithPairingCode,
    listPairedComputers: bridge.listPairedComputers,
    forgetPairedComputer: bridge.forgetPairedComputer,
    settlePairedComputer: bridge.settlePairedComputer,
    requestPairedComputer: bridge.requestPairedComputer,
    ...(bridge.localEnvironment === undefined ? {} : { localEnvironment: bridge.localEnvironment }),
    ...(bridge.discoverComputers === undefined
      ? {}
      : { discoverComputers: bridge.discoverComputers }),
    ...(bridge.setPairedComputerRouteOrder === undefined
      ? {}
      : { setPairedComputerRouteOrder: bridge.setPairedComputerRouteOrder }),
  };
}

/** The administration bridge when the host exposes every part of it, else nothing. */
export function remoteAccessAdministrationOf(
  bridge: OctantHostBridge | undefined,
): RemoteAccessAdministrationBridge | undefined {
  if (
    bridge?.getPrivateListenerStatus === undefined ||
    bridge.enablePrivateListener === undefined ||
    bridge.restartPrivateListener === undefined ||
    bridge.disablePrivateListener === undefined ||
    bridge.mintRemotePairingTicket === undefined ||
    bridge.listRemotePairingRequests === undefined ||
    bridge.approveRemotePairingRequest === undefined ||
    bridge.denyRemotePairingRequest === undefined ||
    bridge.getRemoteDeviceInventory === undefined ||
    bridge.renameRemoteDevice === undefined ||
    bridge.revokeRemoteDevice === undefined ||
    bridge.revokeAllRemoteDevices === undefined
  ) {
    return undefined;
  }
  return {
    getPrivateListenerStatus: bridge.getPrivateListenerStatus,
    enablePrivateListener: bridge.enablePrivateListener,
    restartPrivateListener: bridge.restartPrivateListener,
    disablePrivateListener: bridge.disablePrivateListener,
    mintRemotePairingTicket: bridge.mintRemotePairingTicket,
    listRemotePairingRequests: bridge.listRemotePairingRequests,
    approveRemotePairingRequest: bridge.approveRemotePairingRequest,
    denyRemotePairingRequest: bridge.denyRemotePairingRequest,
    getRemoteDeviceInventory: bridge.getRemoteDeviceInventory,
    renameRemoteDevice: bridge.renameRemoteDevice,
    revokeRemoteDevice: bridge.revokeRemoteDevice,
    revokeAllRemoteDevices: bridge.revokeAllRemoteDevices,
    ...(bridge.setRemoteDeviceAccessLevel === undefined
      ? {}
      : { setRemoteDeviceAccessLevel: bridge.setRemoteDeviceAccessLevel }),
    ...(bridge.getRemoteAccessPaused === undefined || bridge.setRemoteAccessPaused === undefined
      ? {}
      : {
          getRemoteAccessPaused: bridge.getRemoteAccessPaused,
          setRemoteAccessPaused: bridge.setRemoteAccessPaused,
        }),
    ...(bridge.undoAccessChangeNotice === undefined
      ? {}
      : { undoAccessChangeNotice: bridge.undoAccessChangeNotice }),
  };
}

/** What a window asks of this host's hub role, hub membership and Octant Connect sign-in. */
export type HubAdministrationOperation =
  | "computer-links"
  | "status"
  | "usage"
  | "enable"
  | "disable"
  | "join-code"
  | "remove"
  | "join"
  | "join-finish"
  | "grant"
  | "leave"
  | "owners-add"
  | "owners-remove"
  | "owners-unlock-requirement"
  | "window-note"
  | "confirm-new-members"
  | "paired-merge-unlock"
  | "owner-approval-answer-unlock"
  | "confirm-member"
  | "alert-dismiss"
  | "alert-remove"
  | "certificate-status"
  | "certificate"
  | "standby-order"
  | "promote"
  | "wake"
  | "act-projects"
  | "read-threads"
  | "peer-read-threads"
  | "peer-thread-actions"
  | "peer-grant-level"
  | "accept-thread-actions"
  | "wake-hardware-address"
  | "push"
  | "public"
  | "public-funnel"
  | "public-standby"
  | "webhook-create"
  | "webhook-secret"
  | "webhook-rotate"
  | "webhook-remove"
  | "visitors"
  | "visitor-list"
  | "visitor-share"
  | "visitor-stop"
  | "relay"
  | "relay-device"
  | "push-sender-status"
  | "push-sender-route"
  | "push-sender-deliveries"
  | "push-sender-device-stop"
  | "push-sender-test"
  | "direct-push"
  | "direct-push-environment"
  | "direct-push-credential"
  | "direct-push-credential-remove"
  | "provision"
  | "provision-offer"
  | "provision-withdraw"
  | "provision-apply"
  | "provision-dismiss"
  | "provision-auto-apply"
  | "sign-in-ask"
  | "sign-in-accept"
  | "sign-in-decline"
  | "sign-in-check"
  | "connect-status"
  | "connect-look"
  | "connect-command"
  | "connect-account"
  | "connect-library"
  | "connect-library-command";

/**
 * The loopback hub administration, which only a local window reaches. Absent
 * on a remote client, so no hub screen is ever offered to one.
 */
export interface HubAdministrationBridge {
  readonly hubAdministrationRequest: (
    operation: HubAdministrationOperation,
    body?: unknown,
  ) => Promise<{ readonly status: number; readonly body: unknown }>;
}

/** The hub administration when this window is a local desktop window, else nothing. */
export function hubAdministrationOf(
  bridge: OctantHostBridge | undefined,
): HubAdministrationBridge | undefined {
  const request = bridge?.hubAdministrationRequest;
  if (request === undefined) return undefined;
  return { hubAdministrationRequest: request };
}

/**
 * Settings › Agent access on a local desktop window: list grants, and send the
 * commands that make, change, and revoke them, issue connection codes, confirm
 * keys, and rotate a direct key. The desktop adds its secret; a paired device
 * has no such bridge and lists and revokes through the product routes instead.
 */
export interface AgentAccessAdministrationBridge {
  readonly agentAccessRequest: (
    request:
      | { readonly kind: "list" }
      | { readonly kind: "command"; readonly command: AgentAccessCommand },
  ) => Promise<{ readonly status: number; readonly body: unknown }>;
}

/** Agent access administration when this window is a local desktop window, else nothing. */
export function agentAccessAdministrationOf(
  bridge: OctantHostBridge | undefined,
): AgentAccessAdministrationBridge | undefined {
  const request = bridge?.agentAccessRequest;
  return request === undefined ? undefined : { agentAccessRequest: request };
}

/**
 * An organization sign-in with a device code on a local desktop window. The
 * desktop adds its secret and reaches the host-local sign-in routes; a paired
 * device and a remote browser have no such bridge, so no code is ever shown
 * to them.
 */
export interface ProviderDeviceSignInBridge {
  readonly providerDeviceSignIn: (
    request:
      | { readonly kind: "begin"; readonly instance: string; readonly acknowledgeTerms: boolean }
      | { readonly kind: "poll"; readonly instance: string; readonly attemptId: string },
  ) => Promise<{ readonly status: number; readonly body: unknown }>;
}

/**
 * A Mac owner device's unlock key (Touch ID or the account password). The
 * desktop makes the key and returns only its public half, signs one owner
 * unlock challenge, and forgets the key. Absent outside the desktop app.
 */
export type OwnerUnlockBridge = DesktopOwnerUnlockPort;

/** The Mac's unlock key when this window is a desktop window, else nothing. */
export function ownerUnlockOf(bridge: OctantHostBridge | undefined): OwnerUnlockBridge | undefined {
  if (
    bridge?.ownerUnlockMakeKey === undefined ||
    bridge.ownerUnlockSign === undefined ||
    bridge.ownerUnlockForgetKey === undefined
  ) {
    return undefined;
  }
  return {
    ownerUnlockMakeKey: bridge.ownerUnlockMakeKey,
    ownerUnlockSign: bridge.ownerUnlockSign,
    ownerUnlockForgetKey: bridge.ownerUnlockForgetKey,
  };
}

export type SupportBundleSaveResult =
  | { readonly kind: "cancelled" }
  | { readonly kind: "saved"; readonly fileName: string };

export type BrowserProofSaveResult =
  | { readonly kind: "cancelled" }
  | { readonly kind: "saved"; readonly count: number; readonly folderName: string };

export interface OctantHostBridge
  extends
    EmbeddedBrowserBridge,
    Partial<RemoteAccessAdministrationBridge>,
    Partial<PairedComputersBridge>,
    Partial<PairedComputerRelayBridge>,
    Partial<HubComputersBridge>,
    Partial<ConnectComputersBridge>,
    Partial<HubAdministrationBridge>,
    Partial<AgentAccessAdministrationBridge>,
    Partial<ProviderDeviceSignInBridge>,
    Partial<OwnerUnlockBridge> {
  /** Isolated, in-memory browser for one verified local SSH attachment. */
  readonly openSshHostSessionBrowser?: (request: {
    readonly port: number;
    readonly launchToken: string;
    readonly attachmentId: string;
  }) => Promise<boolean>;
  readonly closeSshHostSessionBrowser?: (attachmentId: string) => Promise<void>;
  /**
   * Shows a server another paired computer granted this device, served by
   * the desktop's loopback forwarder, in Octant's browser or the default one.
   * Absent outside the desktop app.
   */
  readonly updateRemoteServerPreview?: (previewId: string, command: unknown) => Promise<boolean>;
  readonly openRemoteServerPage?: (
    request: unknown,
  ) => Promise<
    | { readonly kind: "opened"; readonly notice?: string }
    | { readonly kind: "refused"; readonly message: string }
  >;
  /**
   * Listens on this computer's loopback for a port forward another paired
   * computer opened for this device; this window signs each connection.
   * Absent outside the desktop app.
   */
  readonly openRemotePortForward?: (
    request: unknown,
  ) => Promise<
    | { readonly kind: "listening"; readonly port: number }
    | { readonly kind: "refused"; readonly message: string }
  >;
  /** Stops a local loopback port-forward listener opened by this window. Absent outside the desktop app. */
  readonly closeRemotePortForward?: (forwardId: string) => Promise<boolean>;
  /**
   * Closes the windows of a removed host's pages, clears their storage, and
   * forgets their names. Absent outside the desktop app.
   */
  readonly forgetRemoteServerPages?: (
    hostId: string,
  ) => Promise<{ readonly status: "forgotten" | "incomplete"; readonly message?: string }>;
  /** Makes this window the signer for the pages it opened. Absent outside the desktop app. */
  readonly subscribeRemoteServerPageSigning?: (
    signer: (request: unknown) => Promise<unknown>,
  ) => () => void;
  readonly getDroppedFilePath?: (file: File) => string | undefined;
  readonly popupNativeMenu?: (request: NativeMenuRequest) => Promise<NativeMenuOutcome>;
  readonly getComputerUseStatus?: () => Promise<unknown>;
  readonly requestComputerUsePermissions?: () => Promise<unknown>;
  readonly openComputerUsePermissionSettings?: (
    permission?: "accessibility" | "screenRecording",
  ) => Promise<void>;
  readonly testComputerUse?: () => Promise<unknown>;
  readonly checkComputerUseUpdates?: () => Promise<unknown>;
  readonly getManagedToolsStatus?: () => Promise<unknown>;
  readonly checkManagedToolUpdates?: (tool?: string) => Promise<unknown>;
  readonly setManagedToolAutomaticUpdates?: (enabled: boolean) => Promise<unknown>;
  readonly notifyAttention?: (request: AttentionNotificationRequest) => Promise<void>;
  /** Tells the menu bar which thread this window shows, so its done row clears. */
  readonly setMenuBarOpenThread?: (
    thread: MenuBarOpenThread | null,
    recent?: ReadonlyArray<MenuBarRecentThread>,
    navigatorStatus?: MenuBarNavigatorStatus,
  ) => Promise<void>;
  readonly subscribeMenuBarTask?: (listener: (target: MenuBarTask) => void) => () => void;
  /** Bring this workspace to the front when leaving the menu-bar chat. */
  readonly showMenuBarWindow?: () => Promise<void>;
  readonly setAttentionBadge?: (count: number) => Promise<void>;
  /**
   * Closes the network of the surface a running Canvas prototype is drawn in.
   * A prototype runs in the desktop app only once this is ready, and nowhere
   * else there. A connector app's page with declared hosts names them, and
   * runs in a host that routes those alone. Absent outside the desktop app.
   */
  readonly prepareCanvasPrototypeSurface?: (
    request?: CanvasPrototypeSurfaceRequest,
  ) => Promise<CanvasPrototypeSurfacePreparation>;
  /**
   * The prototype host: a running prototype is opened there under an id this
   * window chose, its pixels and bridge messages come back as events, and a
   * person's input goes to it. Absent outside the desktop app.
   */
  readonly openCanvasPrototype?: (
    request: CanvasPrototypeOpenRequest,
  ) => Promise<CanvasPrototypeOpenResult>;
  readonly sendCanvasPrototypeInput?: (surfaceId: string, input: unknown) => Promise<void>;
  readonly resizeCanvasPrototype?: (
    surfaceId: string,
    width: number,
    height: number,
  ) => Promise<void>;
  readonly closeCanvasPrototype?: (surfaceId: string) => Promise<void>;
  /** Says the window drew a prototype's last frame, so the host sends the next. */
  readonly acknowledgeCanvasPrototypeFrame?: (surfaceId: string) => Promise<void>;
  /** Posts the host's answer to a connector app page's tool call into that page. */
  readonly answerCanvasPrototypeAppCall?: (
    surfaceId: string,
    id: number,
    payload: string,
  ) => Promise<void>;
  readonly subscribeCanvasPrototypeEvents?: (listener: (event: unknown) => void) => () => void;
  readonly attachBrowserSurface?: (request: BrowserSurfaceRequest) => Promise<BrowserSurfaceState>;
  readonly updateBrowserSurfaceBounds?: (request: BrowserSurfaceRequest) => Promise<void>;
  readonly detachBrowserSurface?: (request: Omit<BrowserSurfaceRequest, "bounds">) => Promise<void>;
  /**
   * A small picture of this window's own Browser page as it is now, drawn in
   * the page's place while a menu or dialog over it holds the page out of the
   * window, or nothing when there is no page yet or one was taken moments ago.
   * The host refuses it to a window or thread that does not own the page. It
   * is drawn only as an image and never passes through the server. Absent
   * outside the desktop app.
   */
  readonly captureBrowserSurfacePreview?: (
    request: Omit<BrowserSurfaceRequest, "bounds">,
  ) => Promise<string | undefined>;
  /**
   * Every tab's icon for this window's own Browser tab strip, as a delta
   * against the revisions the window already holds. Person-only like the
   * preview picture: the desktop host checks this window and thread own the
   * context, and the rows never join an observation or a tool result. Absent
   * outside the desktop app.
   */
  readonly readBrowserSurfaceTabIcons?: (
    request: BrowserSurfaceTabIconsRequest,
  ) => Promise<ReadonlyArray<BrowserSurfaceTabIcon> | undefined>;
  /** Shows an extension's popup or options page beside the Browser toolbar's extensions button. */
  readonly openBrowserExtensionPopup?: (request: {
    readonly profile:
      | { readonly kind: "account"; readonly profileId: string }
      | { readonly kind: "personal" }
      | { readonly kind: "project"; readonly projectId: string };
    readonly extensionId: string;
    readonly kind: "popup" | "options";
    /** The extensions button's rectangle; the desktop app places the popup beside it. */
    readonly anchor: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };
    readonly size: { readonly width: number; readonly height: number };
  }) => Promise<{ readonly opened: boolean }>;
  readonly closeBrowserExtensionPopup?: () => Promise<void>;
  readonly commandBrowserSurface?: (
    request: Omit<BrowserSurfaceRequest, "bounds"> & {
      readonly command: "back" | "forward" | "reload" | "stop";
    },
  ) => Promise<void>;
  readonly tabBrowserSurface?: (
    request: Omit<BrowserSurfaceRequest, "bounds"> & {
      readonly command: BrowserSurfaceTabCommand;
    },
  ) => Promise<BrowserSurfaceState>;
  readonly selectBrowserSurfacePoint?: (
    request: Omit<BrowserSurfaceRequest, "bounds"> & {
      readonly enabled: boolean;
      readonly requestId: string;
      /** Armed for the element picker; grants nothing without the server's pick. */
      readonly forPick?: boolean;
    },
  ) => Promise<BrowserSurfaceState>;
  /**
   * Find on this window's own Browser page. Absent on a remote client. The
   * Nightly bridge carries it, but its main process refuses the channel and
   * the pane offers neither find nor zoom there, since Nightly shows the
   * embedded presentation. The text and the counts that come back stay on
   * this window's own IPC: never an observation, a tool result, or a server
   * call.
   */
  readonly findInBrowserSurface?: (
    request: Omit<BrowserSurfaceRequest, "bounds"> & { readonly find: BrowserSurfaceFindRequest },
  ) => Promise<void>;
  readonly subscribeBrowserSurfaceFind?: (
    listener: (event: BrowserSurfaceFindEvent) => void,
  ) => () => void;
  /** One zoom step on this window's own Browser page; absent where find is. */
  readonly zoomBrowserSurface?: (
    request: Omit<BrowserSurfaceRequest, "bounds"> & { readonly zoom: "in" | "out" | "reset" },
  ) => Promise<void>;
  /**
   * The desktop app's own update path. Absent on a remote client, which is
   * served by a host it does not update.
   */
  readonly checkForAppUpdate?: () => Promise<AppUpdateState>;
  /** This application's native process persists its own update preferences. */
  readonly appUpdatePreferenceScope?: "local";
  /**
   * Set only in an Octant Nightly client window. Its bridge omits Octant-only
   * administration (remote access, pairing, hubs, owner unlock, host
   * identity), so Settings shows one line saying it is managed in Octant.
   */
  readonly managedInOctant?: true;
  readonly readDiagnosticBuild?: () => Promise<{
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
  /** Present only on Nightly's own data; the request names no folder. */
  readonly previewNightlyOctantImport?: () => Promise<NightlyOctantImportPreview>;
  readonly importNightlyOctantData?: (copyKeys: boolean) => Promise<NightlyOctantImportOutcome>;
  readonly relaunchNightly?: () => Promise<{ readonly kind: "relaunching" | "unchanged" }>;
  readonly downloadAppUpdate?: () => Promise<AppUpdateState>;
  readonly installAppUpdate?: () => Promise<AppUpdateInstallOutcome>;
  readonly setAutomaticAppUpdateChecks?: (enabled: boolean) => Promise<AppUpdateState>;
  readonly setAppUpdateRing?: (ring: AppReleaseRing) => Promise<AppUpdateState>;
  readonly subscribeAppUpdateState?: (listener: (state: AppUpdateState) => void) => () => void;
  /**
   * Octant's Octant Nightly row. Absent in Nightly and on a remote client; the
   * desktop main process decides every install, open and remove.
   */
  readonly readNightlyInstall?: () => Promise<NightlyInstallState>;
  readonly installNightly?: () => Promise<NightlyInstallState>;
  readonly openNightly?: () => Promise<NightlyInstallState>;
  readonly removeNightly?: () => Promise<NightlyInstallState>;
  /**
   * The background host and open-at-login switches. Absent in Nightly and on a
   * remote client, so a paired device never sees or changes them; the desktop
   * main process installs, removes and reads back each one.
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
  /** Whether Settings can put a backup back on this computer; absent on a client of another host. */
  readonly readBackupRestore?: () => Promise<BackupRestoreState>;
  /** Stops the host, puts the newest backup back and starts the host again; every window reloads. */
  readonly restoreBackup?: () => Promise<BackupRestoreOutcome>;
  /**
   * Shows the data folder in Finder; macOS only. It takes no folder: the
   * desktop main process shows the one it runs on.
   */
  readonly revealDataFolder?: () => Promise<void>;
  /**
   * Live sleep-prevention status held by the desktop main process (built from
   * counts only, never thread titles). Absent in Nightly and on remote clients.
   */
  readonly subscribeKeepAwakeStatus?: (listener: (status: KeepAwakeStatus) => void) => () => void;
  readonly refreshKeepAwakeStatus?: () => Promise<KeepAwakeStatus>;
  /**
   * Local What's new for the build on disk. Desktop-owned; never a network
   * fetch. Absent on a remote client.
   */
  readonly readBundledWhatsNew?: () => Promise<BundledWhatsNew>;
  readonly acknowledgeWhatsNew?: () => Promise<void>;
  readonly openBrowserExternal?: (url: string) => Promise<void>;
  readonly subscribeBrowserSurfaceState?: (
    listener: (state: BrowserSurfaceState) => void,
  ) => () => void;
  readonly clearProviderCredential: (providerInstanceId: string) => Promise<void>;
  readonly close: () => Promise<void> | void;
  readonly getHostCapabilities?: () => HostCapabilities | Promise<HostCapabilities>;
  /**
   * The chrome the host actually gave this window. Only the macOS hiddenInset
   * presentation leaves the titlebar area to the renderer; a system-framed
   * window already draws its own titlebar, so reserving the inset there wastes
   * a strip of the window and lays a drag region over the real title bar.
   * Absent on a host that does not report it, which is read as system frame.
   */
  readonly windowChrome?: "hidden-inset" | "system-frame";
  readonly initialProjectTarget?: ProjectWindowTarget;
  readonly maximizeOrRestore: () => Promise<void> | void;
  readonly minimize: () => Promise<void> | void;
  readonly openCodeExternalEditor?: (request: CodeExternalEditorRequest) => Promise<void>;
  readonly listOpenInApplications?: () => Promise<ReadonlyArray<OpenInApplicationDescriptor>>;
  readonly openCodeCheckoutInApplication?: (request: CodeCheckoutOpenRequest) => Promise<void>;
  /** Opens a path a terminal printed at its line in an editor; desktop only. */
  readonly openTerminalPathInApplication?: (
    request: TerminalPathOpenRequest,
  ) => Promise<TerminalPathOpenOutcome>;
  readonly openInNewWindow?: (target: ProjectWindowTarget) => Promise<void> | void;
  readonly requestCodeOperationApproval?: (
    request: CodeOperationApprovalRequest,
    presentation?: { readonly projectId: string; readonly composerId: string },
  ) => Promise<string | undefined>;
  /** Positions an owner-only native approval view; it cannot confirm one. */
  readonly updateCodeOperationApprovalAnchor?: (
    anchor: CodeOperationApprovalAnchor,
  ) => Promise<void>;
  /** Cancels any pending native approval owned by this window. */
  readonly cancelCodeOperationApproval?: () => Promise<void>;
  /**
   * Reports that a dialog, sheet, command palette, or menu covers the window,
   * so the native approval view leaves it and an extension popup closes.
   */
  readonly setRendererOverlayOpen?: (open: boolean) => Promise<void>;
  /** Reports the resolved theme an approval view should draw. */
  readonly setApprovalSurfacePalette?: (palette: ApprovalSurfacePalette) => Promise<void> | void;
  readonly projectWindowCapability: string;
  /**
   * Settles once the desktop has registered this window's authority with its
   * host, and rejects when the host never started. The desktop loads the page
   * before then, with no host address until it settles.
   */
  readonly windowStarted?: () => Promise<void>;
  readonly subscribeProjectWindowCapability?: (
    listener: (capability: string) => void,
  ) => () => void;
  /** Capability-bound window identity from Electron argv, never from a query. */
  readonly windowId?: string;
  readonly providerCredentialStatus: (
    providerInstanceId: string,
  ) => Promise<ProviderCredentialStatus>;
  readonly resetBounds: () => Promise<void> | void;
  readonly selectProjectRoot: (projectType: BoundProjectType) => Promise<ProjectRootPickerResult>;
  /** Several folders from one native sheet; absent where the desktop cannot offer it. */
  readonly selectProjectRoots?: (
    projectType: BoundProjectType,
  ) => Promise<ProjectRootsPickerResult>;
  readonly selectLocalPluginFolder?: () => Promise<LocalPluginFolderPickerResult>;
  readonly selectSkillFolder?: () => Promise<LocalPluginFolderPickerResult>;
  readonly selectWorktreeFolder?: () => Promise<LocalPluginFolderPickerResult>;
  /**
   * Native file picker for a runtime's executable. Answers an opaque receipt
   * the host later redeems for the chosen path; the renderer never sees it.
   */
  readonly selectRuntimeBinary?: () => Promise<LocalPluginFolderPickerResult>;
  /**
   * Opens the desktop app's native save dialog for the diagnostics bundle and
   * has the host write it to the chosen path. Answers the saved file's name,
   * never the path. Absent in a browser or on a paired device, which download.
   */
  readonly saveSupportBundle?: () => Promise<SupportBundleSaveResult>;
  readonly downloadThreadVideoArchive?: (ticket: string) => Promise<boolean>;
  /**
   * Opens the desktop app's native folder picker and writes the thread's kept
   * Browser screenshots into the folder the person chose, as numbered files.
   * Answers a count and the folder's name, never a path. Absent in a browser
   * or on a paired device, which cannot save to this computer.
   */
  readonly saveBrowserProofScreenshots?: (
    pictures: ReadonlyArray<{ readonly fileNumber: number; readonly dataUrl: string }>,
  ) => Promise<BrowserProofSaveResult>;
  /**
   * Window capture for the composer's attach menu. Present only where the host
   * can capture a window (the macOS desktop app), so a web or phone client
   * never offers it. Listing reads titles only; the permission is requested
   * only on the person's say-so; a capture reads the one window picked.
   */
  readonly listCaptureWindows?: () => Promise<CaptureWindowList>;
  readonly requestCaptureWindowPermission?: () => Promise<CaptureWindowPermissionOutcome>;
  readonly captureWindow?: (windowId: string) => Promise<CaptureWindowResult>;
  /**
   * Optional macOS helpers for Safari cookie import: opens System Settings at
   * Full Disk Access and reveals the Octant `.app` bundle in Finder.
   */
  readonly openFullDiskAccessSettings?: () => Promise<void>;
  readonly revealAppInFinder?: () => Promise<void>;
  readonly setProviderCredential: (providerInstanceId: string, credential: string) => Promise<void>;
  readonly listProviderApiKeys: (
    providerInstanceId: string,
  ) => Promise<readonly ProviderApiKeySummary[]>;
  /** Adds a key after the existing ones. Never replaces or removes a key. */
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
  readonly setActiveProviderApiKey: (providerInstanceId: string, keyId: string) => Promise<void>;
  /** Swaps a key with its neighbour in the list. The first key up and the last key down do nothing. */
  readonly moveProviderApiKey: (
    providerInstanceId: string,
    keyId: string,
    direction: "up" | "down",
  ) => Promise<void>;
  readonly setSidebarMaterialPreference: (preference: "opaque" | "system") => Promise<void> | void;
  readonly setSidebarVibrancyMode?: (mode: "off" | "subtle" | "strong") => Promise<void> | void;
  readonly subscribeResolvedMaterial: (
    listener: (material: ResolvedSidebarMaterial) => void,
  ) => () => void;
  /**
   * The native window entering (true) or leaving (false) full screen. In full
   * screen macOS hides the traffic lights, so no titlebar inset is reserved.
   */
  readonly subscribeWindowFullScreen?: (listener: (fullScreen: boolean) => void) => () => void;
  /** Whether this window is the one in front; false while another window or app is. */
  readonly subscribeWindowActive?: (listener: (active: boolean) => void) => () => void;
  /**
   * The host's word that a native window material (macOS glass or vibrancy,
   * Windows Mica) is actually applied. The renderer keeps its near-opaque
   * native wash until this names one, because CSS backdrop-filter cannot frost
   * another app's window — translucency without a native material shows the
   * desktop behind sharp. Absent on hosts that never apply one.
   */
  readonly subscribeResolvedSidebarVibrancy?: (
    listener: (material: HostWindowMaterial | null) => void,
  ) => () => void;
  /**
   * Why the host will not draw Glass right now, or null when nothing stands in
   * the way. Settings says so beside the Glass control. Absent on hosts that
   * never report it.
   */
  readonly subscribeResolvedGlassRefusal?: (
    listener: (refusal: GlassRefusalReason | null) => void,
  ) => () => void;
  readonly subscribeCodeDeepLinks?: (listener: (target: DesktopDeepLink) => void) => () => void;
  readonly subscribeOpenSettings?: (listener: () => void) => () => void;
  /** Quits through the desktop's guarded shutdown, which may still ask first. */
  readonly requestQuit?: () => void;
  /**
   * The desktop's Files close check. A `check` asks whether this window's
   * unsaved Files drafts allow it to close and the answer goes back through
   * `replyFilesClose`; a `release` frees an approval the close no longer
   * needs. Absent outside the desktop app.
   */
  readonly subscribeFilesCloseRequest?: (
    listener: (request: { readonly requestId: number; readonly kind: "check" | "release" }) => void,
  ) => () => void;
  /**
   * Resolves whether the desktop accepted the reply for its own request; a
   * refused reply (`false`) never approved anything.
   */
  readonly replyFilesClose?: (
    requestId: number,
    answer: "checking" | "prompting" | "allow" | "cancel",
  ) => Promise<boolean>;
  /**
   * The desktop asking this window to show what it would otherwise show in a
   * native sheet: a `dialog` (the quit confirmation) carries the finished copy
   * and a `dismiss` takes it back; a `notice` goes to the window's notice
   * stack and is answered `shown` once drawn there. The window answers `shown` once it is on
   * screen and then the chosen button through `replyWindowAsk`. Absent
   * outside the desktop app.
   */
  readonly subscribeWindowAskRequest?: (
    listener: (
      request:
        | {
            readonly requestId: number;
            readonly kind: "dialog";
            readonly dialog: {
              readonly title: string;
              readonly message: string;
              readonly detail: string;
              readonly buttons: ReadonlyArray<string>;
              readonly cancelId: number;
            };
          }
        | {
            readonly requestId: number;
            readonly kind: "notice";
            readonly notice: {
              readonly title: string;
              readonly detail: string;
              readonly tone: "neutral" | "success" | "warning" | "danger";
            };
          }
        | { readonly requestId: number; readonly kind: "dismiss" },
    ) => void,
  ) => () => void;
  /** Resolves whether the desktop accepted the reply for its own question. */
  readonly replyWindowAsk?: (
    requestId: number,
    answer: { readonly kind: "shown" } | { readonly kind: "choice"; readonly index: number },
  ) => Promise<boolean>;
  /** The first ⌘Q press: the window shows "press again to quit". */
  readonly subscribeQuitShortcutHint?: (listener: () => void) => () => void;
  /** Reports the person's setting: whether ⌘Q needs a second press. */
  readonly setQuitShortcutSecondPress?: (needed: boolean) => void;
  /** View › Show or hide the sidebar, the terminal or Environment, from the native menu. */
  readonly subscribeViewMenuCommand?: (
    listener: (command: "toggle-sidebar" | "toggle-terminal" | "toggle-environment") => void,
  ) => () => void;
  /** Reports the sidebar's chord, so the native View menu shows the one the person set. */
  readonly setViewMenuShortcuts?: (shortcuts: {
    readonly "toggle-sidebar"?: string;
    readonly "toggle-terminal"?: string;
  }) => void;
  readonly subscribeStartNewAgent?: (listener: () => void) => () => void;
}

export type ClientUpdateBridge = Pick<
  OctantHostBridge,
  | "checkForAppUpdate"
  | "downloadAppUpdate"
  | "installAppUpdate"
  | "subscribeAppUpdateState"
  | "setAutomaticAppUpdateChecks"
  | "setAppUpdateRing"
>;

export type PairedDesktopBridge = ClientUpdateBridge &
  PairedComputersBridge &
  PairedComputerRelayBridge &
  Pick<OctantHostBridge, "replyFilesClose" | "subscribeFilesCloseRequest">;

declare global {
  interface Window {
    readonly octantHost?: OctantHostBridge;
    readonly octantPairedClient?: PairedDesktopBridge;
  }
}

export interface HostBridgeGlobal {
  readonly octantHost?: unknown;
}

export function getInjectedHostBridge(
  host: HostBridgeGlobal = window,
): OctantHostBridge | undefined {
  const bridge = host.octantHost;
  if (bridge === undefined) return undefined;
  if (
    typeof bridge !== "object" ||
    bridge === null ||
    typeof (bridge as Record<string, unknown>).setProviderCredential !== "function" ||
    typeof (bridge as Record<string, unknown>).providerCredentialStatus !== "function" ||
    typeof (bridge as Record<string, unknown>).clearProviderCredential !== "function" ||
    typeof (bridge as Record<string, unknown>).listProviderApiKeys !== "function" ||
    typeof (bridge as Record<string, unknown>).addProviderApiKey !== "function"
  ) {
    throw new TypeError("Invalid Octant desktop bridge.");
  }
  return bridge as OctantHostBridge;
}
