import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { storedBrowserProfileOfPartitionFolder } from "@octant/domain";
import { createDesktopBrowserCredentialFill } from "./desktopBrowserCredentialFill";
import { configureDesktopProcessErrorNet } from "./desktopProcessErrorNet";
import { createDesktopClientLifetime } from "./desktopClientLifetime";
import { localEnvironment, pairedUpdatePreferences } from "./localEnvironment";
import { refuseClientCertificatesWithoutPage } from "./clientCertificates";
import {
  confirmUnresponsiveFilesClose,
  createDesktopFilesClose,
  shouldPreflightNativeQuit,
} from "./desktopFilesClose";
import {
  chooseQuestionWindow,
  createDesktopWindowAsk,
  noticeInWindowOrNative,
} from "./desktopWindowAsk";
import { maintenanceCommandSpawnSpec, readHostStartupRefusal } from "./hostRecovery";
import { createBackupRestoreControl } from "./backupRestore";
import { runHostMaintenance, showHostRecovery } from "./hostRecoveryWindow";
import {
  attachWindowsDesktopHost,
  resolveWindowsDesktopHost,
  windowsBackgroundService,
  requestWindowsDesktopHostStop,
} from "./windowsDesktopHost";
import {
  DESKTOP_BACKGROUND_SERVICE_SWITCH,
  DESKTOP_HOST_ONLY_SWITCH,
  resolvePackagedDesktopLaunch,
  windowedRelaunch,
} from "./desktopLaunch";
import {
  createUserServiceManager,
  installedUserServiceDataFolder,
  userServiceStartup,
} from "@octant/cli/service-manager";
import {
  createBackgroundHostSettings,
  decodeBackgroundHostChange,
  type BackgroundHostSettings,
  type BackgroundHostState,
} from "./backgroundHost";
import { KeepAwakeController, readDesktopAgentWork } from "./keepAwakeController";
import {
  DesktopRemoteUpdateController,
  postDesktopHostUpdateReport,
  readDesktopHostUpdatePending,
} from "./desktopRemoteUpdateController";
import { createOffscreenBrowserSurface } from "./offscreenBrowserSurface";
import { startThreadVideoArchiveDownload } from "./threadVideoArchiveDownload";
import { ownNightlyWindowLeases } from "./nightlyBrowserLease";
import { desktopWindowProtocol } from "./desktopPeerWindows";
import {
  createMainBrowserWindowOptions,
  createTrustedRendererRequestRegistry,
  decorateTrustedRendererHeaders,
  preconnectRendererOrigins,
} from "./desktopWindowBootstrap";
export {
  createMainBrowserWindowOptions,
  createTrustedRendererRequestRegistry,
  decorateTrustedRendererHeaders,
  preconnectRendererOrigins,
} from "./desktopWindowBootstrap";
export type { TrustedRendererRequestContext } from "./desktopWindowBootstrap";
import {
  loadDesktopPeerStatus,
  ownDesktopPeerStatus,
  writeLinuxLauncherRecord,
} from "./desktopPeerStatus";
import {
  createDesktopHostLaunch,
  startDesktopHostBrokers,
  startDesktopHostServer,
  type DesktopHostLaunch,
} from "./desktopHostLaunch";
import {
  allowsWorktreeFrontend,
  authorizeWorktreeIpc,
  createFrontendMaintenanceGate,
  isWorktreePage,
} from "./worktreeFrontendPolicy";
import { WorktreePreview, type WorktreeTarget } from "./worktreePreview";
import { openWorktreeBuild } from "./worktreeSnapshot";
import { installWorktreeSession, worktreeSessionPolicy } from "./worktreeSession";
import {
  protectWorktreeWindow,
  worktreeApproval,
  worktreeBrowserOptions,
  worktreeTitle,
} from "./worktreeWindow";
import { popupNativeMenu, installNativeEditingMenus } from "./nativeContextMenus";
import { createNativeCodeApprovalViewHost } from "./nativeCodeApprovalView";
import { testComputerUseWindow } from "./computerUseSetupTest";
import { startComputerUseBroker } from "./computerUseBroker";
import { startSimulatorDeviceBroker } from "./simulatorDeviceBroker";
import { createSimulatorDeviceHelpers } from "./simulatorDeviceHelper";
import {
  createManagedSimulatorHelpers,
  createUnavailableSimulatorHelpers,
} from "./managedSimulatorHelpers";
import { startServeAvdBroker } from "./serveAvdBroker";
import {
  createComputerUseDesktopService,
  type ComputerUseDesktopService,
} from "./computerUseDesktopService";
import {
  CUA_DRIVER_FILENAME,
  DEVICE_HELPER_FILENAME,
  resolveDesktopNodeRuntime,
  resolveDesktopHostRoot,
} from "./runtimePaths";
import { createWindowCapture } from "./windowCapture";
import { grabWindowFrame } from "./windowFrameGrab";
import { createManagedToolService, type ManagedToolService } from "./managedToolService";
import { createDesktopTrash } from "./trashItem";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { homedir, networkInterfaces, release as systemRelease } from "node:os";
import { lookup as lookupHost } from "node:dns/promises";
import { fileURLToPath } from "node:url";
import {
  app,
  autoUpdater as electronAutoUpdater,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain as electronIpcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  desktopCapturer,
  powerMonitor,
  powerSaveBlocker,
  screen,
  session,
  shell,
  systemPreferences,
  Tray,
  webContents as electronWebContents,
  WebContentsView,
  webFrameMain,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type WebContents,
  type WebFrameMain,
} from "electron";
import { appWindowDisplayMediaHandler } from "./appWindowDisplayMedia";
import {
  CredentialStoreFailure,
  desktopIdentity,
  desktopIdentityForPackage,
  desktopWindowStorageDirectory,
  deriveHostRuntimeHostId,
  loadWindowsHostProfileNative,
  KEYCHAIN_SERVICE_FAMILY_ENVIRONMENT,
  isLinkedSecretMaterial,
  linkedSecretStoresStatePath,
  makeLinkedSecretStores,
  makeManagedOnePasswordStore,
  managedOnePasswordStatePath,
  prepareHostRuntimePaths,
  readHostInfoReceipt,
  recordHostCrash,
  ServicePolicyStore,
  addApiKey,
  ApiKeyPoolError,
  listApiKeys,
  prepareBrowserDownloadHoldRoot,
  BROWSER_RECORDING_ENCODER_PAGE,
  BROWSER_RECORDING_ENCODER_URL,
  moveApiKey,
  removeApiKey,
  renameApiKey,
  replaceApiKeySecret,
  setActiveApiKey,
  makeHostRuntimeDirectoryPrivate,
  startCredentialBroker,
  writeBridgeSecretProjection,
  type CredentialBroker,
  type CredentialStore,
  type HostRuntimePaths,
} from "@octant/host-runtime";
import { createSshHostSessionBrowsers } from "./sshHostSessionBrowser";
import { resolveDesktopHostRole } from "@octant/host-runtime/desktop-identity";
import {
  decodePreviewHandoffRequest,
  type PreviewHandoffRequest,
} from "@octant/contracts/previews";
import { type AppVersion, isAppReleaseRing } from "@octant/contracts/app-updates";
import { decodeCodeOperationApprovalRequest } from "@octant/contracts/code-operations";
import { decodeStoredBrowserProfile } from "@octant/contracts/browser-profiles";
import {
  DESKTOP_IPC_CHANNELS as IPC_CHANNELS,
  KEYRING_ADVICE_MARKER,
  MAX_PROVIDER_CREDENTIAL_BYTES,
  PROVIDER_INSTANCE_ID_PATTERN,
  decodeBrowserSurfaceFindRequest,
  decodeBrowserSurfaceZoomRequest,
  decodeCodeCheckoutOpenRequest,
  decodeTerminalPathOpenRequest,
  decodeCodeExternalEditorRequest,
} from "./ipcChannels";
import type {
  CodeCheckoutOpenRequest,
  CodeExternalEditorRequest,
  HostCapabilities,
} from "@octant/contracts/desktop-bridge";
import { createAppUpdateService } from "./appUpdateService";
import { createNightlyOctantImportControl, runMaintenanceProcess } from "./nightlyOctantImport";
import {
  copyOctantKeys,
  decodeCredentialReferences,
  desktopKeyStores,
} from "./nightlyOctantImportKeys";
import { copyOctantWindowPreferences } from "./nightlyOctantImportPreferences";
import { readCopiedLocalStorage, writeNightlyLocalStorage } from "./nightlyOctantImportStorage";
import { createNightlyInstaller, refreshLinuxNightlyReceipt } from "./nightlyInstaller";
import { createDataFolderControl } from "./dataFolderMove";
import {
  createNightlyDataControl,
  createRelaunchIntent,
  desktopHomeDirectory,
  hasSeparateWorktreeData,
  octantDefaultDataDirectory,
  resolveHostOwningStartup,
  resolveStartupHostRole,
} from "./nightlyTestData";
import {
  createPortableImagePort,
  defaultProcessIsAlive,
  REPLACED_PROCESS_POLL_MS,
  REPLACED_PROCESS_WAIT_BOUND_MS,
  takeReplacedProcessId,
  waitForReplacedProcessExit,
} from "./portableImageUpdate";
import { createPackagedWindowsInstallerPort } from "./windowsInstallerUpdate";
import { createQuitShortcutGuard } from "./quitShortcutGuard";
import {
  buildApplicationMenuTemplate,
  buildWindowsLinuxMenuTemplate,
  DEFAULT_VIEW_MENU_SHORTCUTS,
  type ViewMenuCommand,
  type ViewMenuShortcuts,
  developerToolsAllowed,
} from "./applicationMenu";
import { resolveUpdateFeedBaseUrl } from "./appUpdateFeed";
import {
  acknowledgeWhatsNew,
  loadBundledWhatsNew,
  resolveBundledAnnouncementPath,
  resolveBundledWhatsNewPath,
  resolveWhatsNewStatePath,
} from "./bundledWhatsNew";
import { readAtMost } from "./bundledWhatsNewAnnouncement";
import {
  createBrowserSurfaceHost,
  type BrowserSurfaceTabCommand,
  type BrowserSurfaceViewPort,
  type ReturnTypeOfBrowserSurfaceHost,
} from "./browserSurfaceHost";
import {
  answerPasskeyAccounts,
  choosePasskeyAccount,
  passkeyPlatformOptions,
} from "./browserPasskeyCeremony";
import {
  browserPageView,
  serveFidoPasskeys,
  serveSystemPasskeys,
  systemPasskeyCeremonies,
} from "./browserSystemPasskeys";
import { createFidoPasskeyCeremonies, type FidoPasskeyCeremonies } from "./browserFidoPasskeys";
import { createElectronFidoPromptOpener } from "./browserFidoPrompt";
import { createMacosFidoHidTransport } from "./fidoHidMacos";
import { createLinuxFidoHidTransport } from "./fidoHidLinux";
import { startBrowserRuntimeBroker, type BrowserRuntimeBroker } from "./browserRuntimeBroker";
import { createBrowserProfileStore } from "./browserProfileStore";
import {
  createSafariCookieSource,
  MACOS_FULL_DISK_ACCESS_SETTINGS_URL,
  macAppBundlePath,
} from "./safariCookieImport";
import {
  createExtensionPopupHost,
  type ExtensionPopupShellWindow,
  type ExtensionPopupView,
} from "./browserExtensionPopupHost";
import { fitPopupBounds, validateExtensionPopupRequest } from "./browserExtensionPopupRequest";
import { RENDERER_SURFACE_TOP_INSET, resolveRendererBoundsInWindow } from "./rendererBoundsZoom";
import { createExtensionBridge } from "./browserExtensionBridge";
import { createExtensionTabsService } from "./browserExtensionTabs";
import { openCodeExternalEditorFromServer } from "./codeExternalEditor";
import {
  applicationExists,
  applicationIconReader,
  launchFileInApplication,
  listOpenInApplications,
  printedPathKind,
  launchOpenInApplication,
  openTerminalPathInApplicationFromServer,
  openCodeCheckoutInApplicationFromServer,
} from "./openInApplications";
import { createNativePreviewHandoffExecutor, openPreviewHandoffFromServer } from "./previewHandoff";
import {
  createRendererNavigationPolicy,
  installRendererNavigationGuards,
  NAVIGATOR_PANEL_WINDOW_NAME,
  navigatorPanelWindowOptions,
  presentAudienceWindowOptions,
  type RendererNavigationWebContentsPort,
} from "./rendererNavigationPolicy";
import {
  cancelCodeOperationApprovalFromServer,
  confirmCodeOperationApprovalFromServer,
  prepareCodeOperationApprovalChallengeFromServer,
} from "./codeOperationApproval";
import {
  CODE_OPERATION_APPROVAL_VIEW_CHANNELS,
  codeApprovalBoundsForAnchor,
  codeApprovalFallbackBounds,
  createCodeOperationApprovalViewController,
  decodeCodeOperationApprovalAnchor,
  decodeCodeOperationApprovalPalette,
  decodeCodeOperationApprovalPresentation,
  decodeCodeOperationApprovalViewDecision,
  type CodeOperationApprovalPalette,
} from "./codeOperationApprovalView";
import { parseDesktopDeepLink, type DesktopDeepLink } from "./desktopDeepLinks";
import { validateExternalBrowserUrl } from "./externalBrowserUrl";
import {
  resolveDesktopCredentialBackend,
  type DesktopCredentialBackend,
} from "./desktopCredentialStore";
import {
  browserProfilePartition,
  resolveUpdateInstallReadiness,
  ringForVersion,
} from "@octant/domain";
import { keyringAdvice } from "@octant/domain/keyring-advice";
import {
  HostIdentitySigningFailure,
  makeHostIdentitySigningService,
  type HostIdentitySigningService,
} from "./hostIdentityKeychain";
import {
  centeredNativeWindowState,
  createNativeWindowStateStore,
  flushNativeWindowState,
  type NativeWindowStateStore,
} from "./nativeWindowState";
import {
  confirmsWindowRenderer,
  revokeUncertainWindowRenderer,
  createProjectRootPicker,
  createProjectWindowAuthority,
  generateProjectBridgeToken,
  namesItsCause,
} from "./projectRootPicker";
import { createBrowserLaunchLink } from "./browserLaunchLink";
import { createWindowStartupGate, refusesHeldRendererRequest } from "./windowStartupGate";
import { pickStorageFolder } from "./storageFolderPicker";
import { createLocalPluginFolderPicker } from "./localPluginFolderPicker";
import { createRuntimeBinaryPicker } from "./runtimeBinaryPicker";
import { createBrowserProofSaver } from "./browserProofSaver";
import { createSupportBundleSaver } from "./supportBundleSaver";
import { buildRecoverySupportBundle } from "./recoverySupportBundle";
import { desktopStartupFailureByHand } from "./startupFailureCopy";
import {
  createSingleFlight,
  assertAutomaticHostStartupEnabled,
  formatDesktopStartupFailure,
  startupFailureRepair,
  probeHostInfoReceipt,
  probeLocalHost,
  createStderrTail,
  forwardStderrWithTail,
  ServerExitedBeforeReady,
  type StderrTail,
  reserveLoopbackPort,
  resolveManagedServerUrl,
  resolveStableHostAttachment,
  serverSpawnSpec,
  shutdownManagedServer,
  DESKTOP_HOST_READY_TIMEOUT_MS,
  waitForStorageReady,
} from "./serverProcess";
import {
  createHostLifecycleController,
  workInFlight,
  type HostAdmission,
  type LocalHostDescriptor,
} from "./hostLifecycle";
import { reportPersonQuit, watchSystemShutdown } from "./personQuitReport";
import { createDesktopBackendSupervisor } from "./desktopBackendSupervision";
import {
  buildMenuBarItems,
  formatRedactedHostDiagnostics,
  menuBarIndicator,
  decodeMenuBarOpenThread,
  MenuBarFleet,
  openMenuBarOffer,
  type MenuBarOpenThread,
} from "./menuBar";
import {
  decodeMenuBarNavigatorStatus,
  decodeMenuBarRecents,
  type MenuBarNavigatorStatus,
  type MenuBarTask,
} from "./menuBarOpenThread";
import { createMenuBarFleetReader } from "./menuBarFleetRead";
import { protectWindowTitle, remotePageWindowTitle } from "./desktopDisplayMask";
import { createHostTrayImage, hostTrayIconFileName, shouldPresentHostTray } from "./menuBarIcon";
import { askQuitConfirmation, buildQuitConfirmation, evaluateQuitRequest } from "./quitGuard";
import { writeDiagnostic } from "./diagnosticLog";
import {
  destroyFailureWindows,
  noticeWindowIsClosing,
  showNoticeWithoutBlocking,
  showStartupFailure,
} from "./startupFailureElectron";
import {
  WINDOW_CLOSE_GRACE_MS,
  armQuitDeadline,
  quitAfterStartupFailure,
  saveWindowStateWithoutBlocking,
  shutDownForQuit,
} from "./quitShutdown";
import {
  attentionBadgeLabel,
  attentionNotificationPresentation,
  decodeAttentionBadgeCount,
  decodeAttentionNotificationRequest,
} from "./attentionNotifications";
import {
  CODE_FILE_HELPER_FILENAME,
  SANDBOX_SCOPE_FILENAME,
  SPEECH_HELPER_FILENAME,
  FIDO_HELPER_FILENAME,
  BROWSER_PASSKEY_BRIDGE_PRELOAD_FILENAME,
  BROWSER_FIDO_PROMPT_PRELOAD_FILENAME,
  CODE_APPROVAL_PRELOAD_FILENAME,
  DESKTOP_PRELOAD_FILENAME,
  EXTENSION_BRIDGE_PRELOAD_FILENAME,
  KEYCHAIN_HELPER_FILENAME,
  resolveDesktopHostRuntimePaths,
  resolveStartingHostRuntimePaths,
  resolveDesktopNativeHelperPath,
  WINDOWS_CREDENTIAL_HELPER_FILENAME,
  WINDOWS_HOST_OWNER_FILENAME,
  resolveManagedToolsDirectory,
  resolveTerminalLauncherDirectory,
  type DesktopNativeHelperPathOptions,
} from "./runtimePaths";
import {
  INITIAL_SIDEBAR_MATERIAL_PREFERENCE,
  OPAQUE_WINDOW_COLOR,
  createWindowPresentationController,
  glassSafeAtStart,
  nativeMaterialSupported,
  observeThermalPerformance,
  resolveWindowPresentation,
  type GlassRefusal,
  type ResolvedSidebarMaterial,
  type WindowMaterial,
  type WindowPresentationController,
  type WindowPresentation,
} from "./windowPresentation";
import { applyWindowMaterial, windowGlass } from "./windowGlass";
import {
  createPrivateListenerControlService,
  createPrivateListenerHostRuntime,
  PrivateListenerControlFailure,
  type PrivateListenerControlService,
  type PrivateListenerEnableRequest,
} from "./privateListenerControls";
import {
  createRemoteDeviceControlHttpRuntime,
  createRemoteDeviceControlService,
  RemoteDeviceControlFailure,
  type RemoteDeviceControlService,
} from "./remoteDeviceControls";
import {
  HubAdministrationControlFailure,
  sendHubAdministrationOperation,
  type HubAdministrationControlRuntime,
} from "./hubAdministrationControls";
import { AgentAccessControlFailure, installAgentAccessIpcHandlers } from "./agentAccessControls";
import {
  installProviderDeviceSignInIpcHandlers,
  ProviderDeviceSignInFailure,
} from "./providerDeviceSignInControls";
import {
  installPairedComputerIpcHandlers,
  type PageStoragePort,
  PairedComputerPins,
} from "./pairedComputers";
import { PairedComputerRelaySigning } from "./pairedComputerRelaySigning";
import {
  formatHostInteractionMark,
  hostInteractionTraceEnabled,
  isFolderlessThreadBootstrapRequest,
  markHostInteraction,
  readHostInteractionMark,
} from "./interactionTrace";
import {
  installCanvasFrameGuards,
  isolateEachCanvasFrameDocument,
  type CanvasFrameGuardWebContentsPort,
} from "./canvasFrameGuard";
import { liftHostConnectionLimit } from "./hostConnections";
import {
  closeCanvasPrototypesWith,
  createCanvasPrototypeSurface,
  createCanvasPrototypeSurfaces,
  spawnCanvasPrototypeHost,
  type CanvasPrototypeOwner,
  type CanvasPrototypeOwnerContentsPort,
  type CanvasPrototypeSurfaces,
} from "./canvasPrototypeSurface";
import {
  CANVAS_PROTOTYPE_HOST_SWITCH,
  canvasPrototypeRoutesArguments,
  pinConnectorAppHosts,
  remoteOctantServerHost,
} from "./canvasPrototypeProtocol";
import { RemoteServerPreviews } from "./remoteServerPreview";
import { PairedBrowserStreams } from "./pairedBrowserStreams";
import {
  createRemoteServerPages,
  validateRemotePortForwardId,
  validateRemotePortForwardOpenRequest,
  pageAccessHeader,
  pageNavigation,
  readRecordedForwarderPort,
  readRecordedRemotePages,
  recordForwarderPort,
  recordRemotePages,
  validateRemoteServerPageOpenRequest,
  type RemoteServerPages,
  type RemoteServerPagesPorts,
} from "./remoteServerPages";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Bounds how long a failed start waits for the child's final stderr bytes.
const STDERR_DRAIN_TIMEOUT_MS = 500;

type ProjectWindowTarget =
  | Readonly<{ kind: "project"; projectId: string }>
  | Readonly<{
      kind: "project-thread";
      projectId: string;
      mode: FolderBoundRoute;
      threadId: string;
    }>;

interface DesktopWindowIdentity {
  readonly windowId: string;
  readonly capability: string;
}

export function createDesktopWindowContextRegistry<
  TWindow extends { readonly id: number; readonly isDestroyed: () => boolean },
  TContext extends DesktopWindowIdentity = DesktopWindowIdentity,
>() {
  const contexts = new Map<number, Readonly<TContext & { readonly window: TWindow }>>();
  const unauthorized = (): never => {
    throw new Error("Octant rejected an unauthorized native window request.");
  };
  return Object.freeze({
    active: (): ReadonlyArray<Readonly<TContext & { readonly window: TWindow }>> =>
      Object.freeze([...contexts.values()].filter(({ window }) => !window.isDestroyed())),
    hasWindowId: (windowId: string): boolean =>
      [...contexts.values()].some(
        (context) => context.windowId === windowId && !context.window.isDestroyed(),
      ),
    register: (window: TWindow, context: TContext): void => {
      if (contexts.has(window.id)) unauthorized();
      contexts.set(window.id, Object.freeze({ ...context, window }));
    },
    remove: (window: TWindow): void => {
      const context = contexts.get(window.id);
      if (context?.window === window) contexts.delete(window.id);
    },
    replaceCapability: (
      window: TWindow,
      capability: string,
    ): Readonly<TContext & { readonly window: TWindow }> | undefined => {
      if (window.isDestroyed()) return undefined;
      const context = contexts.get(window.id);
      if (context === undefined || context.window !== window) return undefined;
      const replacement = Object.freeze({ ...context, capability, window });
      contexts.set(window.id, replacement);
      return replacement;
    },
    resolve: (window: TWindow | null): Readonly<TContext & { readonly window: TWindow }> => {
      if (window === null || window.isDestroyed()) return unauthorized();
      const context = contexts.get(window.id);
      if (context === undefined || context.window !== window) return unauthorized();
      return context;
    },
  });
}

export function validateProjectWindowTarget(value: unknown): ProjectWindowTarget {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Octant rejected an invalid Project window target.");
  }
  const target = value as Record<string, unknown>;
  if (
    typeof target.projectId !== "string" ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(target.projectId)
  ) {
    throw new Error("Octant rejected an invalid Project window target.");
  }
  if (
    target.kind === "project" &&
    Object.keys(target).sort().join("\0") === ["kind", "projectId"].sort().join("\0")
  ) {
    return Object.freeze({ kind: "project", projectId: target.projectId });
  }
  if (
    target.kind === "project-thread" &&
    Object.keys(target).sort().join("\0") ===
      ["kind", "mode", "projectId", "threadId"].sort().join("\0") &&
    (target.mode === THREAD_ROUTE.checkout || target.mode === THREAD_ROUTE.folder) &&
    typeof target.threadId === "string" &&
    PROVIDER_INSTANCE_ID_PATTERN.test(target.threadId)
  ) {
    return Object.freeze({
      kind: "project-thread",
      projectId: target.projectId,
      mode: target.mode,
      threadId: target.threadId,
    });
  }
  throw new Error("Octant rejected an invalid Project window target.");
}

export function resolveDesktopHostCapabilities(
  platform: NodeJS.Platform,
  liveBrowserSupported = false,
  release = systemRelease(),
): HostCapabilities {
  return {
    // Glass is offered wherever a native material can draw it: every macOS,
    // and Windows 11 22H2 or later for Mica.
    sidebarVibrancySupported: nativeMaterialSupported(platform, release),
    liveBrowserSupported,
    liveSimulatorFrameSupported: platform === "darwin",
    // The Android emulator is reached over adb on every desktop host, unlike
    // the Simulator frame, which needs the macOS native helper.
    liveAndroidFrameSupported: true,
  };
}

interface ProviderCredentialIpcPort {
  readonly handle: (
    channel: string,
    handler: (event: unknown, ...args: readonly unknown[]) => unknown,
  ) => void;
}

export function installNativeMenuIpcHandlers<Window>(options: {
  readonly handle: (channel: string, handler: (event: unknown, value: unknown) => unknown) => void;
  readonly resolveOwnedTopLevelWindow: (event: unknown) => Window;
  readonly popup: (window: Window, value: unknown) => unknown;
}): void {
  options.handle(IPC_CHANNELS.nativeMenu, (event, value) => {
    const window = options.resolveOwnedTopLevelWindow(event);
    return options.popup(window, value);
  });
}

export function installPrivateListenerIpcHandlers(options: {
  readonly handle: (
    channel: string,
    handler: (event: unknown, ...args: readonly unknown[]) => unknown,
  ) => void;
  readonly resolveOwnedWindow: (event: unknown) => void;
  readonly service?: PrivateListenerControlService;
  readonly resolveService?: (event: unknown) => PrivateListenerControlService;
}): void {
  if (options.service === undefined && options.resolveService === undefined) {
    throw new TypeError("Octant private listener control service is unavailable.");
  }
  const serviceFor = (event: unknown): PrivateListenerControlService => {
    try {
      options.resolveOwnedWindow(event);
    } catch {
      throw new Error("Octant rejected an unauthorized private listener request.");
    }
    try {
      return options.resolveService?.(event) ?? options.service!;
    } catch (error) {
      if (error instanceof PrivateListenerControlFailure) throw new Error(error.message);
      throw new Error("Octant private listener controls are unavailable.");
    }
  };
  const run = async (
    event: unknown,
    operation: (service: PrivateListenerControlService) => Promise<unknown>,
    fallbackMessage: string,
  ): Promise<unknown> => {
    const service = serviceFor(event);
    try {
      return await operation(service);
    } catch (error) {
      if (error instanceof PrivateListenerControlFailure) throw new Error(error.message);
      throw new Error(fallbackMessage);
    }
  };
  options.handle(IPC_CHANNELS.privateListenerStatus, (event) =>
    run(
      event,
      (service) => service.syncStatus(),
      "Octant could not read the private listener status.",
    ),
  );
  options.handle(IPC_CHANNELS.privateListenerEnable, (event, request) =>
    run(
      event,
      (service) => service.enable(validatePrivateListenerEnableRequest(request)),
      "Octant could not enable the private listener.",
    ),
  );
  options.handle(IPC_CHANNELS.privateListenerRestart, (event, request) =>
    run(
      event,
      (service) => service.restart(validatePrivateListenerEnableRequest(request)),
      "Octant could not restart the private listener.",
    ),
  );
  options.handle(IPC_CHANNELS.privateListenerDisable, (event) =>
    run(event, (service) => service.disable(), "Octant could not disable the private listener."),
  );
}

/**
 * Settings › Computers & devices: an owned window's request goes to the host's loopback
 * administration route it names, with that window's own capability.
 */
export function installHubAdministrationIpcHandlers(options: {
  readonly handle: (
    channel: string,
    handler: (event: unknown, ...args: readonly unknown[]) => unknown,
  ) => void;
  readonly runtimeFor: (event: unknown) => HubAdministrationControlRuntime;
}): void {
  options.handle(IPC_CHANNELS.hubAdministrationRequest, async (event, operation, body) => {
    let runtime: HubAdministrationControlRuntime;
    try {
      runtime = options.runtimeFor(event);
    } catch {
      throw new Error("Octant rejected an unauthorized request.");
    }
    try {
      return await sendHubAdministrationOperation(runtime, operation, body);
    } catch (error) {
      throw new Error(
        error instanceof HubAdministrationControlFailure
          ? error.message
          : "Octant could not reach this computer’s settings.",
      );
    }
  });
}

/**
 * Guarded quit request from an owned window, which goes through the same
 * guarded quit as the menu's.
 */
export function installShutdownIpcHandlers(options: {
  readonly handle: (
    channel: string,
    handler: (event: unknown, ...args: readonly unknown[]) => unknown,
  ) => void;
  readonly resolveOwnedWindow: (event: unknown) => void;
  readonly onRequestQuit: () => void;
}): void {
  options.handle(IPC_CHANNELS.requestQuit, (event) => {
    options.resolveOwnedWindow(event);
    options.onRequestQuit();
  });
}

export function installRemoteDeviceIpcHandlers(options: {
  readonly handle: (
    channel: string,
    handler: (event: unknown, ...args: readonly unknown[]) => unknown,
  ) => void;
  readonly resolveOwnedWindow: (event: unknown) => void;
  readonly service?: RemoteDeviceControlService;
  readonly resolveService?: (event: unknown) => RemoteDeviceControlService;
}): void {
  if (options.service === undefined && options.resolveService === undefined) {
    throw new TypeError("Octant local device control service is unavailable.");
  }
  const serviceFor = (event: unknown): RemoteDeviceControlService => {
    try {
      options.resolveOwnedWindow(event);
    } catch {
      throw new Error("Octant rejected an unauthorized local device request.");
    }
    try {
      return options.resolveService?.(event) ?? options.service!;
    } catch (error) {
      throw sanitizeRemoteDeviceControlError(error);
    }
  };
  const run = async <T>(
    event: unknown,
    operation: (service: RemoteDeviceControlService) => Promise<T>,
  ) => {
    const service = serviceFor(event);
    try {
      return await operation(service);
    } catch (error) {
      throw sanitizeRemoteDeviceControlError(error);
    }
  };

  options.handle(IPC_CHANNELS.remotePairingTicket, (event, sourceClass) =>
    run(event, (service) => service.mintPairingTicket(sourceClass as string)),
  );
  options.handle(IPC_CHANNELS.remotePairingRequests, (event) =>
    run(event, (service) => service.listPairingRequests()),
  );
  options.handle(IPC_CHANNELS.remotePairingApprove, (event, ticketId, accessLevel) =>
    run(event, (service) => service.approvePairingRequest(ticketId as string, accessLevel)),
  );
  options.handle(IPC_CHANNELS.remoteDeviceAccessLevel, (event, deviceId, accessLevel) =>
    run(event, (service) => service.setDeviceAccessLevel(deviceId as string, accessLevel)),
  );
  options.handle(IPC_CHANNELS.remoteAccessPauseRead, (event) =>
    run(event, (service) => service.readRemoteAccessPaused()),
  );
  options.handle(IPC_CHANNELS.remoteAccessPauseSet, (event, paused) =>
    run(event, (service) => service.setRemoteAccessPaused(paused)),
  );
  options.handle(IPC_CHANNELS.undoAccessChangeNotice, (event, noticeId) =>
    run(event, (service) => service.undoAccessChangeNotice(noticeId)),
  );
  options.handle(IPC_CHANNELS.remotePairingDeny, (event, ticketId, reasonCode) =>
    run(event, (service) => service.denyPairingRequest(ticketId as string, reasonCode as string)),
  );
  options.handle(IPC_CHANNELS.remoteDeviceInventory, (event) =>
    run(event, (service) => service.getDeviceInventory()),
  );
  options.handle(IPC_CHANNELS.remoteDeviceRename, (event, deviceId, deviceLabel) =>
    run(event, (service) => service.renameDevice(deviceId as string, deviceLabel as string)),
  );
  options.handle(IPC_CHANNELS.remoteDeviceRevoke, (event, deviceId) =>
    run(event, (service) => service.revokeDevice(deviceId as string)),
  );
  options.handle(IPC_CHANNELS.remoteDeviceRevokeAll, (event) =>
    run(event, (service) => service.revokeAllDevices()),
  );
  options.handle(IPC_CHANNELS.remoteDeviceReconcileExpired, (event) =>
    run(event, (service) => service.reconcileExpiredDevices()),
  );
}

function sanitizeRemoteDeviceControlError(error: unknown): Error {
  if (error instanceof RemoteDeviceControlFailure) return new Error(error.message);
  return new Error("Octant could not apply the local device controls.");
}

export function installHostIdentityIpcHandlers(options: {
  readonly handle: (
    channel: string,
    handler: (event: unknown, ...args: readonly unknown[]) => unknown,
  ) => void;
  readonly resolveOwnedWindow: (event: unknown) => void;
  readonly service: HostIdentitySigningService;
}): void {
  const authorize = (event: unknown): void => {
    try {
      options.resolveOwnedWindow(event);
    } catch {
      throw new Error("Octant rejected an unauthorized host-identity request.");
    }
  };
  options.handle(IPC_CHANNELS.remoteHostIdentityStatus, async (event) => {
    authorize(event);
    try {
      return await options.service.probeRecoveryState();
    } catch (error) {
      throw sanitizeHostIdentityError(error);
    }
  });
  options.handle(IPC_CHANNELS.remoteHostIdentityRotate, async (event) => {
    authorize(event);
    try {
      const result = await options.service.rotateIdentityKey();
      return Object.freeze({ status: "rotated" as const, fingerprint: result.fingerprint });
    } catch (error) {
      throw sanitizeHostIdentityError(error);
    }
  });
  options.handle(IPC_CHANNELS.remoteHostIdentityRecover, async (event) => {
    authorize(event);
    try {
      await options.service.ensureIdentityKey();
      return await options.service.probeRecoveryState();
    } catch (error) {
      throw sanitizeHostIdentityError(error);
    }
  });
}

function sanitizeHostIdentityError(error: unknown): Error {
  if (error instanceof HostIdentitySigningFailure) return new Error(error.message);
  return new Error("Octant could not update the host identity.");
}

function validatePrivateListenerEnableRequest(value: unknown): PrivateListenerEnableRequest {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    typeof (value as { hostname?: unknown }).hostname !== "string" ||
    !Number.isSafeInteger((value as { port?: unknown }).port) ||
    (value as { port: number }).port < 1 ||
    (value as { port: number }).port > 65_535 ||
    typeof (value as { origin?: unknown }).origin !== "string" ||
    (value as { localConfirmation?: unknown }).localConfirmation !== true
  ) {
    throw new Error("Octant rejected an invalid private listener enable request.");
  }
  const request = value as {
    readonly hostname: string;
    readonly port: number;
    readonly origin: string;
    readonly certificatePem?: unknown;
    readonly privateKeyPem?: unknown;
  };
  const endpoint = {
    hostname: request.hostname,
    port: request.port,
    origin: request.origin,
    localConfirmation: true,
  };
  // Neither PEM asks the host for the certificate it makes itself.
  if (request.certificatePem === undefined && request.privateKeyPem === undefined) return endpoint;
  if (
    typeof request.certificatePem !== "string" ||
    request.certificatePem.length === 0 ||
    typeof request.privateKeyPem !== "string" ||
    request.privateKeyPem.length === 0
  ) {
    throw new Error("Octant rejected an invalid private listener enable request.");
  }
  return {
    ...endpoint,
    certificatePem: request.certificatePem,
    privateKeyPem: request.privateKeyPem,
  };
}

export function installProviderCredentialIpcHandlers(options: {
  readonly handle: ProviderCredentialIpcPort["handle"];
  readonly resolveOwnedWindow: (event: unknown) => void;
  readonly store: CredentialStore;
}): void {
  const authorize = (event: unknown): void => {
    try {
      options.resolveOwnedWindow(event);
    } catch {
      throw new Error("Octant rejected an unauthorized credential request.");
    }
  };
  options.handle(IPC_CHANNELS.setProviderCredential, async (event, instanceId, credential) => {
    authorize(event);
    const validated = validateProviderCredentialRequest(instanceId, credential);
    // A pointer changes only through the journaled secret-store routes, so a
    // pasted key never silently replaces one.
    if (await holdsLinkedReference(options.store, validated.providerInstanceId)) {
      throw new Error(LINKED_REFERENCE_MESSAGE);
    }
    try {
      await options.store.set(validated.providerInstanceId, validated.credential);
    } catch {
      throw new Error("Octant could not store the provider credential.");
    }
  });
  options.handle(IPC_CHANNELS.providerCredentialStatus, async (event, instanceId) => {
    authorize(event);
    const providerInstanceId = validateProviderInstanceId(instanceId);
    try {
      return (await options.store.has(providerInstanceId)) ? "stored" : "missing";
    } catch {
      return "unavailable";
    }
  });
  options.handle(IPC_CHANNELS.clearProviderCredential, async (event, instanceId) => {
    authorize(event);
    const providerInstanceId = validateProviderInstanceId(instanceId);
    if (await holdsLinkedReference(options.store, providerInstanceId)) {
      throw new Error(LINKED_REFERENCE_MESSAGE);
    }
    try {
      await options.store.delete(providerInstanceId);
    } catch {
      throw new Error("Octant could not clear the provider credential.");
    }
  });
  // Labels and secrets are read here, never by the renderer. A list answers
  // labels only; every change returns nothing or the new key's label.
  options.handle(IPC_CHANNELS.listProviderApiKeys, async (event, instanceId) => {
    authorize(event);
    const providerInstanceId = validateProviderInstanceId(instanceId);
    return queueApiKeyOperation(async () => {
      const stored = await readStoredApiKeys(options.store, providerInstanceId);
      // A linked reference is not a list of keys; Settings shows it apart.
      return stored === undefined || isLinkedSecretMaterial(stored) ? [] : listApiKeys(stored);
    });
  });
  options.handle(IPC_CHANNELS.addProviderApiKey, async (event, instanceId, credential, label) => {
    authorize(event);
    const validated = validateProviderCredentialRequest(instanceId, credential);
    const requestedLabel = label === undefined ? undefined : validateApiKeyLabel(label);
    return queueApiKeyOperation(async () => {
      const stored = await readStoredApiKeys(options.store, validated.providerInstanceId);
      if (stored !== undefined && isLinkedSecretMaterial(stored)) {
        throw new ApiKeyPoolError("linked-secret");
      }
      const added = addApiKey(stored, { secret: validated.credential, label: requestedLabel });
      await options.store.set(validated.providerInstanceId, added.stored);
      return added.key;
    });
  });
  options.handle(IPC_CHANNELS.renameProviderApiKey, async (event, instanceId, keyId, label) => {
    authorize(event);
    const providerInstanceId = validateProviderInstanceId(instanceId);
    const validKeyId = validateApiKeyId(keyId);
    const validLabel = validateApiKeyLabel(label);
    return queueApiKeyOperation(async () => {
      const stored = await requireStoredApiKeys(options.store, providerInstanceId);
      await options.store.set(providerInstanceId, renameApiKey(stored, validKeyId, validLabel));
    });
  });
  options.handle(
    IPC_CHANNELS.replaceProviderApiKey,
    async (event, instanceId, keyId, credential) => {
      authorize(event);
      const validated = validateProviderCredentialRequest(instanceId, credential);
      const validKeyId = validateApiKeyId(keyId);
      return queueApiKeyOperation(async () => {
        const stored = await requireStoredApiKeys(options.store, validated.providerInstanceId);
        await options.store.set(
          validated.providerInstanceId,
          replaceApiKeySecret(stored, validKeyId, validated.credential),
        );
      });
    },
  );
  options.handle(IPC_CHANNELS.removeProviderApiKey, async (event, instanceId, keyId) => {
    authorize(event);
    const providerInstanceId = validateProviderInstanceId(instanceId);
    const validKeyId = validateApiKeyId(keyId);
    return queueApiKeyOperation(async () => {
      const stored = await requireStoredApiKeys(options.store, providerInstanceId);
      const remaining = removeApiKey(stored, validKeyId);
      if (remaining === undefined) await options.store.delete(providerInstanceId);
      else await options.store.set(providerInstanceId, remaining);
    });
  });
  options.handle(IPC_CHANNELS.setActiveProviderApiKey, async (event, instanceId, keyId) => {
    authorize(event);
    const providerInstanceId = validateProviderInstanceId(instanceId);
    const validKeyId = validateApiKeyId(keyId);
    return queueApiKeyOperation(async () => {
      const stored = await requireStoredApiKeys(options.store, providerInstanceId);
      await options.store.set(providerInstanceId, setActiveApiKey(stored, validKeyId));
    });
  });
  options.handle(IPC_CHANNELS.moveProviderApiKey, async (event, instanceId, keyId, direction) => {
    authorize(event);
    const providerInstanceId = validateProviderInstanceId(instanceId);
    const validKeyId = validateApiKeyId(keyId);
    const validDirection = validateApiKeyMoveDirection(direction);
    return queueApiKeyOperation(async () => {
      const stored = await requireStoredApiKeys(options.store, providerInstanceId);
      await options.store.set(providerInstanceId, moveApiKey(stored, validKeyId, validDirection));
    });
  });
}

let apiKeyWriteQueue: Promise<unknown> = Promise.resolve();

/**
 * Runs one key change after the previous one, so two edits never read the
 * same stored value and one overwrites the other.
 */
function queueApiKeyOperation<T>(task: () => Promise<T>): Promise<T> {
  const run = apiKeyWriteQueue.then(task);
  apiKeyWriteQueue = run.catch(() => undefined);
  return run.catch((error: unknown) => {
    throw sanitizeApiKeyError(error);
  });
}

async function readStoredApiKeys(
  store: CredentialStore,
  providerInstanceId: string,
): Promise<string | undefined> {
  if (!(await store.has(providerInstanceId))) return undefined;
  return store.resolve(providerInstanceId);
}

const LINKED_REFERENCE_MESSAGE =
  "This provider's key comes from a linked password manager. Remove the link in Settings first.";

async function holdsLinkedReference(
  store: CredentialStore,
  providerInstanceId: string,
): Promise<boolean> {
  try {
    const stored = await readStoredApiKeys(store, providerInstanceId);
    return stored !== undefined && isLinkedSecretMaterial(stored);
  } catch {
    return false;
  }
}

async function requireStoredApiKeys(
  store: CredentialStore,
  providerInstanceId: string,
): Promise<string> {
  const stored = await readStoredApiKeys(store, providerInstanceId);
  if (stored === undefined) throw new ApiKeyPoolError("unknown-key");
  if (isLinkedSecretMaterial(stored)) throw new ApiKeyPoolError("linked-secret");
  return stored;
}

function sanitizeApiKeyError(error: unknown): Error {
  if (error instanceof ApiKeyPoolError) return new Error(error.message);
  // Shown to the person as written, so preload.ts lets exactly these through.
  if (error instanceof CredentialStoreFailure) {
    const advice = keyringAdvice(error);
    if (advice !== undefined) return new Error(`${KEYRING_ADVICE_MARKER}${advice}`);
  }
  return new Error("Octant could not update the provider API keys.");
}

function validateApiKeyId(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^(default|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.test(value)
  ) {
    throw new Error("Octant rejected an invalid API key request.");
  }
  return value;
}

function validateApiKeyMoveDirection(value: unknown): "up" | "down" {
  if (value !== "up" && value !== "down") {
    throw new Error("Octant rejected an invalid API key request.");
  }
  return value;
}

function validateApiKeyLabel(value: unknown): string {
  if (typeof value !== "string") throw new Error("Octant rejected an invalid API key request.");
  return value;
}

function validateProviderInstanceId(value: unknown): string {
  if (typeof value !== "string" || !PROVIDER_INSTANCE_ID_PATTERN.test(value)) {
    throw new Error("Octant rejected an invalid credential request.");
  }
  return value;
}

function validateProviderCredentialRequest(
  instanceId: unknown,
  credential: unknown,
): { readonly providerInstanceId: string; readonly credential: string } {
  const providerInstanceId = validateProviderInstanceId(instanceId);
  if (
    typeof credential !== "string" ||
    credential.length === 0 ||
    Buffer.byteLength(credential, "utf8") > MAX_PROVIDER_CREDENTIAL_BYTES
  ) {
    throw new Error("Octant rejected an invalid credential request.");
  }
  return { providerInstanceId, credential };
}

interface ProjectWindowAuthority {
  readonly capability: string;
  readonly rendererIdentity?: string;
  readonly revoke: () => Promise<void>;
}

interface ProjectWindowOpenOptions<TWindow> {
  readonly register: () => Promise<ProjectWindowAuthority>;
  readonly construct: (capability: string) => TWindow;
  readonly prepare: (window: TWindow, close: () => Promise<void>) => void;
  readonly load: (window: TWindow) => Promise<void>;
  readonly dispose?: (window: TWindow) => void;
}

interface ProjectWindowSession<TWindow> {
  readonly window: TWindow;
  readonly close: () => Promise<void>;
}

interface TrackedProjectWindowAuthority {
  authority: ProjectWindowAuthority;
  revocation?: Promise<void>;
  rotation?: {
    readonly registration: Promise<ProjectWindowAuthority>;
    readonly reconcile: () => Promise<void>;
  };
}

interface DisposablePresentationController {
  readonly dispose: () => void;
}

export function createProjectWindowPreparationCleanup() {
  let controller: DisposablePresentationController | undefined;
  let stopThermal: (() => void) | undefined;
  let disposed = false;

  return Object.freeze({
    trackPresentationController: (value: DisposablePresentationController): void => {
      if (disposed) value.dispose();
      else controller = value;
    },
    trackThermalObserver: (stop: () => void): void => {
      if (disposed) stop();
      else stopThermal = stop;
    },
    dispose: (): void => {
      if (disposed) return;
      disposed = true;
      try {
        stopThermal?.();
      } catch {
        // Native observer cleanup is best effort during window teardown.
      }
      try {
        controller?.dispose();
      } catch {
        // Presentation cleanup must not prevent authority revocation.
      }
    },
  });
}

export function requestProjectWindowWhileRunning(options: {
  readonly isTearingDown: () => boolean;
  readonly request: () => Promise<unknown>;
  readonly handleFailure: (error: unknown) => Promise<void> | void;
}): Promise<void> {
  if (options.isTearingDown()) return Promise.resolve();
  return options
    .request()
    .then(() => undefined)
    .catch((error: unknown) => {
      if (options.isTearingDown()) return;
      void Promise.resolve(options.handleFailure(error)).catch(() => undefined);
    });
}

export function createProjectWindowAuthorityLifecycle() {
  let active: TrackedProjectWindowAuthority | undefined;
  let pendingOpen: Promise<void> = Promise.resolve();
  let pendingRevocation: Promise<void> = Promise.resolve();
  let shuttingDown = false;
  let shutdownPromise: Promise<void> | undefined;

  const revoke = (tracked: TrackedProjectWindowAuthority): Promise<void> => {
    if (tracked.revocation !== undefined) return tracked.revocation;
    if (active === tracked) active = undefined;
    const revocation = pendingRevocation
      .then(async () => {
        // A dropped response can hide a committed transfer. Finish that
        // question inside the same close barrier as normal revocation.
        if (tracked.rotation) {
          await tracked.rotation.registration.catch(() => undefined);
          await tracked.rotation?.reconcile().catch(() => undefined);
        }
        await tracked.authority.revoke();
      })
      .catch(() => undefined);
    tracked.revocation = revocation;
    pendingRevocation = revocation;
    return revocation;
  };

  const open = <TWindow>(
    options: ProjectWindowOpenOptions<TWindow>,
  ): Promise<ProjectWindowSession<TWindow>> => {
    if (shuttingDown) {
      return Promise.reject(new Error("Octant Project window lifecycle is unavailable."));
    }
    const operation = pendingOpen.then(async () => {
      await pendingRevocation;
      let tracked: TrackedProjectWindowAuthority | undefined;
      let window: TWindow | undefined;
      try {
        const registered = { authority: await options.register() };
        tracked = registered;
        active = registered;
        window = options.construct(registered.authority.capability);
        const close = () => revoke(registered);
        options.prepare(window, close);
        await options.load(window);
        return Object.freeze({ window, close });
      } catch (cause) {
        if (window !== undefined) {
          try {
            options.dispose?.(window);
          } catch {
            // Startup cleanup is best effort; authority revocation remains mandatory.
          }
        }
        if (tracked !== undefined) await revoke(tracked);
        // A failure that names its own cause is a fixed sentence about host
        // state, and the person looking at the error dialog needs it: the
        // generic sentence sent them to the logs for a reason the app already
        // knew. Every other rejection stays behind that sentence, because one
        // raised while handling a capability can carry it in its message.
        if (namesItsCause(cause)) throw cause;
        throw new Error("Octant could not open its Project window.");
      }
    });
    pendingOpen = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  };

  const refreshAfterHostRestart = (
    register: () => Promise<ProjectWindowAuthority>,
    reconcile?: () => Promise<void>,
  ): Promise<ProjectWindowAuthority | undefined> => {
    if (shuttingDown) {
      return Promise.reject(new Error("Octant Project window lifecycle is unavailable."));
    }
    const operation = pendingOpen.then(async () => {
      await pendingRevocation;
      const tracked = active;
      if (tracked === undefined) return undefined;
      let replacement: ProjectWindowAuthority;
      try {
        const registration = register();
        if (reconcile) tracked.rotation = { registration, reconcile };
        replacement = await registration;
        delete tracked.rotation;
      } catch (cause) {
        if (namesItsCause(cause)) throw cause;
        throw new Error("Octant could not refresh its Project window authority.");
      }
      if (active !== tracked || tracked.revocation !== undefined) {
        await replacement.revoke().catch(() => undefined);
        return undefined;
      }
      tracked.authority = replacement;
      return replacement;
    });
    pendingOpen = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  };

  const shutdown = (stopServer: () => Promise<void>): Promise<void> => {
    if (shutdownPromise !== undefined) return shutdownPromise;
    shuttingDown = true;
    const operation = (async () => {
      await pendingOpen;
      if (active !== undefined) await revoke(active);
      await pendingRevocation;
      await stopServer();
    })();
    shutdownPromise = operation;
    return operation;
  };

  return Object.freeze({
    open,
    // Both operations serialize against open and close. A renderer swap
    // replaces the tracked authority without revoking the logical window.
    replaceRenderer: refreshAfterHostRestart,
    refreshAfterHostRestart,
    shutdown,
  });
}

export function resolveDesktopDataDirectory(
  configuredDirectory: string | undefined,
  appDataDirectory: string,
  platform: NodeJS.Platform = process.platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  return resolveDesktopHostRuntimePaths(configuredDirectory, appDataDirectory, platform, env)
    .dataDirectory;
}

async function writeDesktopBridgeProjection(): Promise<void> {
  if (desktopWindowsHost !== undefined) {
    // The native child owner publishes this projection from its launch seed.
    // Desktop main authenticates it but has no file-mutation authority.
    if ((await desktopWindowsHost.startup.readBridgeSecret()) !== desktopBridgeSecret)
      throw new Error("Octant's native Windows child did not publish its bridge projection.");
    return;
  }
  await writeBridgeSecretProjection(desktopPosixHostPaths(), desktopBridgeSecret);
}

const BRIDGE_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

async function readStoredDesktopBridgeSecretAsync(directory: string): Promise<string | undefined> {
  try {
    const secret = (await readFile(resolve(directory, "octant-bridge-secret"), "utf8")).trim();
    return BRIDGE_SECRET_PATTERN.test(secret) ? secret : undefined;
  } catch {
    return undefined;
  }
}

function readStoredDesktopBridgeSecret(directory: string): string | undefined {
  try {
    const secret = readFileSync(resolve(directory, "octant-bridge-secret"), "utf8").trim();
    return BRIDGE_SECRET_PATTERN.test(secret) ? secret : undefined;
  } catch {
    return undefined;
  }
}

/** The packaged app's runtime manifest; a development run has none. */
const packagedRuntimeManifest: unknown = app.isPackaged
  ? JSON.parse(readFileSync(join(app.getAppPath(), "package.json"), "utf8"))
  : undefined;
const applicationIdentity = app.isPackaged
  ? desktopIdentityForPackage(packagedRuntimeManifest)
  : desktopIdentity("stable");
app.setName(applicationIdentity.productName);
isolateEachCanvasFrameDocument(app.commandLine);
liftHostConnectionLimit(app.commandLine);
// Decided once here from Nightly's stored Data choice, never from a renderer.
const desktopHostRole = resolveStartupHostRole({
  identity: applicationIdentity,
  windowStorageDirectory: desktopWindowStorageDirectory(
    applicationIdentity,
    "",
    app.getPath("appData"),
  ),
  appDataDirectory: app.getPath("appData"),
  platform: process.platform,
  env: process.env,
});
const resolvedHostStartup = resolveHostOwningStartup({
  identity: applicationIdentity,
  role: desktopHostRole,
  platform: process.platform,
  appDataDirectory: app.getPath("appData"),
  env: process.env,
});
// Refuses before any host path is resolved or created.
if (resolvedHostStartup.kind === "refused") throw new Error(resolvedHostStartup.message);
const desktopHostStartup = resolvedHostStartup;
const desktopWindowsHost = (() => {
  if (process.platform !== "win32") return undefined;
  const native = loadWindowsHostProfileNative(
    resolveDesktopNativeHelperPath(
      {
        packaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        moduleUrl: import.meta.url,
      },
      WINDOWS_HOST_OWNER_FILENAME,
    ),
  );
  if (native === undefined) throw new Error("Octant's native Windows host binding is unavailable.");
  return resolveWindowsDesktopHost({ native, profile: "octant", env: process.env });
})();
const desktopHostRuntimePaths =
  desktopWindowsHost === undefined
    ? resolveStartingHostRuntimePaths(
        desktopHostStartup,
        app.getPath("appData"),
        process.platform,
        process.env,
      )
    : undefined;
function desktopPosixHostPaths(): HostRuntimePaths {
  if (desktopHostRuntimePaths === undefined)
    throw new Error("POSIX host paths are unavailable for the native Windows profile.");
  return desktopHostRuntimePaths;
}
const desktopDataDirectory =
  desktopWindowsHost?.paths.dataDirectory ?? desktopPosixHostPaths().dataDirectory;
// Only a normal Stable desktop launch follows the window preference. An
// independently requested host or background service owns its own lifetime.
const packagedLaunch = app.isPackaged
  ? resolvePackagedDesktopLaunch(applicationIdentity, process.argv.slice(1))
  : undefined;
const pairedWindowsOnly =
  applicationIdentity.flavor === "stable" && !localEnvironment(desktopDataDirectory);
const pairedClient = pairedWindowsOnly && packagedLaunch?.kind !== "host-only";
const worktreeEntry =
  allowsWorktreeFrontend({
    packaged: app.isPackaged,
    flavor: applicationIdentity.flavor,
    role: desktopHostRole.kind,
    platform: process.platform,
    pairedClient,
  }) && process.env.OCTANT_WEB_URL === undefined;
const desktopMayStartHost =
  !pairedClient && (applicationIdentity.mayStartHost || desktopHostRole.kind === "test-host");
const desktopKeychainServiceFamily = desktopHostStartup.keychainServiceFamily;
// A relaunch Settings asks for (Nightly's Data, or a data folder move) quits
// through the same interactive path as Quit in the menu, so running work is
// confirmed first and a cancelled confirmation cancels it.
const settingsRelaunch = createRelaunchIntent({
  quit: requestInteractiveQuit,
  relaunch: () => app.relaunch(windowedRelaunch(process.argv, process.env)),
});
const desktopTrashItem = createDesktopTrash((path) => shell.trashItem(path));
const nightlyDataControl =
  desktopHostRole.kind === "test-host"
    ? createNightlyDataControl({
        identity: applicationIdentity,
        role: desktopHostRole,
        platform: process.platform,
        appDataDirectory: app.getPath("appData"),
        windowStorageDirectory: desktopWindowStorageDirectory(
          applicationIdentity,
          "",
          app.getPath("appData"),
        ),
        env: process.env,
        trashItem: desktopTrashItem,
        requestRelaunch: () => settingsRelaunch.request(),
      })
    : undefined;
// Octant's own host on macOS and Linux can move its data folder from
// Settings; the move itself runs on the next launch (see entry.ts).
const dataFolderControl =
  applicationIdentity.flavor === "stable" &&
  desktopWindowsHost === undefined &&
  (process.platform === "darwin" || process.platform === "linux")
    ? createDataFolderControl({
        home: desktopHomeDirectory(app.getPath("appData"), process.platform),
        platform: process.platform,
        env: process.env,
        uid: process.getuid?.() ?? 0,
        current: desktopDataDirectory,
        trashItem: desktopTrashItem,
        serviceDataFolder: () =>
          installedUserServiceDataFolder({
            home: desktopHomeDirectory(app.getPath("appData"), process.platform),
            platform: process.platform,
          }),
        requestRelaunch: () => settingsRelaunch.request(),
      })
    : undefined;
let heldHostStarts: (() => void) | undefined;
// Offline maintenance runs with this app's own host stopped: it is stopped
// through the menu's path, held stopped, and started again when the run ends.
async function holdHostForMaintenance(): Promise<void> {
  // A second bundled window cannot silently discard a preview's local
  // drafts or restart its host under a pending authority rotation.
  if (desktopWindows.active().some(({ worktree }) => worktree?.busy || worktree?.previewing)) {
    throw new Error("Restore the bundled UI in every worktree window before maintenance.");
  }
  // Already stopped (tray, crash) is the wanted state; starts stay held
  // until the maintenance is over.
  keepAwakeController?.hostStopped();
  heldHostStarts = await hostLifecycle.holdStartsStopped();
  updateHostTray();
}
async function startHostAfterMaintenance(): Promise<void> {
  heldHostStarts?.();
  heldHostStarts = undefined;
  await startHostFromMenu();
}
function desktopMaintenanceProcess() {
  return {
    packaged: app.isPackaged,
    root: resolveDesktopHostRoot({
      packaged: app.isPackaged,
      platform: process.platform,
      resourcesPath: process.resourcesPath,
      appRoot: repositoryRoot(),
    }),
    execPath: resolveDesktopNodeRuntime({
      packaged: app.isPackaged,
      platform: process.platform,
      resourcesPath: process.resourcesPath,
      execPath: process.execPath,
    }),
    env: {
      ...process.env,
      OCTANT_DATA_DIR: desktopDataDirectory,
      ...desktopHostStartup.hostEnvironment,
    },
  };
}
// The native Windows host keeps its store in an owned profile the offline
// maintenance command does not open, and a client owns no host to stop.
const backupRestoreControl =
  desktopMayStartHost && desktopWindowsHost === undefined
    ? createBackupRestoreControl({
        snapshot: () => hostLifecycle.snapshot(),
        workInFlight: () =>
          workInFlight({ refreshActivity: refreshHostActivity, snapshot: hostLifecycle.snapshot }),
        stopHost: holdHostForMaintenance,
        startHost: startHostAfterMaintenance,
        restore: () => runHostMaintenance({ ...desktopMaintenanceProcess(), action: "restore" }),
        reloadWindows: () => {
          for (const window of BrowserWindow.getAllWindows())
            if (!window.isDestroyed() && !previewSenders.has(window.webContents))
              window.webContents.reloadIgnoringCache();
        },
      })
    : undefined;
let nightlyImportStorageRead = false;
const nightlyWindowStorage = desktopWindowStorageDirectory(
  applicationIdentity,
  "",
  app.getPath("appData"),
);
// An import runs with Nightly's own host stopped; the control stops it through
// the menu's path, runs the packaged maintenance entry, and starts it again.
const nightlyOctantImportControl =
  desktopHostRole.kind === "test-host" && nightlyDataControl !== undefined
    ? createNightlyOctantImportControl({
        role: desktopHostRole,
        platform: process.platform,
        appDataDirectory: app.getPath("appData"),
        windowStorageDirectory: desktopWindowStorageDirectory(
          applicationIdentity,
          "",
          app.getPath("appData"),
        ),
        env: process.env,
        now: () => new Date(),
        stopHost: holdHostForMaintenance,
        startHost: startHostAfterMaintenance,
        reloadOtherWindows: (requester) => {
          for (const window of BrowserWindow.getAllWindows())
            if (
              !window.isDestroyed() &&
              !previewSenders.has(window.webContents) &&
              window.webContents.id !== requester
            )
              window.webContents.reloadIgnoringCache();
        },
        runMaintenance: (args) =>
          runMaintenanceProcess(
            maintenanceCommandSpawnSpec(desktopMaintenanceProcess(), args),
            // A large history takes minutes; a stuck run must not hold Nightly's host stopped.
            30 * 60_000,
          ),
        copyKeys: async ({ octantDataDirectory, runMaintenance }) => {
          const keychainHelperPath = resolveKeychainHelperPath({
            packaged: app.isPackaged,
            resourcesPath: process.resourcesPath,
            moduleUrl: import.meta.url,
          });
          const references = await runMaintenance([
            "list-credential-references",
            "--from",
            octantDataDirectory,
          ]);
          return await copyOctantKeys({
            references: decodeCredentialReferences(references.exitCode, references.stdout),
            octantStores: desktopKeyStores({
              platform: process.platform,
              keychainHelperPath,
              storeScope: deriveHostRuntimeHostId(octantDataDirectory),
              family: "octant",
              readOnly: true,
            }),
            nightlyStores: desktopKeyStores({
              platform: process.platform,
              keychainHelperPath,
              storeScope: desktopHostId,
              family: desktopKeychainServiceFamily,
            }),
          });
        },
        copyPreferences: ({ octantDataDirectory, overwrite }) =>
          copyOctantWindowPreferences({
            octantDataDirectory,
            overwrite,
            scratchDirectory: join(nightlyWindowStorage, "import-scratch"),
            // Windows load from `file://` unless a development server is named.
            rendererOrigin: () => (process.env.OCTANT_WEB_URL ? undefined : "file://"),
            storageReadable: () => !nightlyImportStorageRead,
            readStorage: (copy) => {
              nightlyImportStorageRead = true;
              return readCopiedLocalStorage(copy);
            },
            writeStorage: writeNightlyLocalStorage,
          }),
      })
    : undefined;
/** The Nightly label and its "Test data" label for the test host's windows. */
const nightlyWindowIdentity =
  desktopHostRole.kind === "test-host"
    ? {
        applicationFlavor: "nightly" as const,
        productName: applicationIdentity.productName,
        applicationData: "test-data" as const,
      }
    : {};
const desktopHostId =
  desktopWindowsHost?.paths.profileId ?? deriveHostRuntimeHostId(desktopDataDirectory);
app.setPath(
  "userData",
  desktopWindowStorageDirectory(applicationIdentity, desktopDataDirectory, app.getPath("appData")),
);

let server: ChildProcess | undefined;
// The running managed server's stderr tail, read when it exits unexpectedly.
let serverStderrTail: StderrTail | undefined;

/**
 * Keeps a local crash record for a managed host that ended unexpectedly. The
 * native Windows host keeps its data in an owned profile the desktop does not
 * write into; that host keeps its own record at its next start instead. A
 * record that cannot be written is reported on stderr and never blocks
 * recovery.
 */
async function keepHostCrashRecord(
  exitReason: string,
  lastLines: () => Promise<ReadonlyArray<string>>,
): Promise<void> {
  if (desktopWindowsHost !== undefined) return;
  const outcome = await recordHostCrash(desktopDataDirectory, {
    recordedAt: new Date().toISOString(),
    process: "host",
    exitReason,
    lastLines: await lastLines().catch(() => []),
    homeDirectory: homedir(),
  });
  if (outcome.status === "failed")
    writeDiagnostic(`[octant] crash record not kept: ${outcome.reason}`);
}

function exitReasonOf(child: {
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
}): string {
  return child.signalCode !== null ? `signal ${child.signalCode}` : `exit code ${child.exitCode}`;
}
let desktopHostLaunch: DesktopHostLaunch | undefined;
let acceptedQuitLaunch: DesktopHostLaunch | undefined;
let desktopQuitAccepted = false;
let credentialBroker: CredentialBroker | undefined;
let browserRuntimeBroker: BrowserRuntimeBroker | undefined;
let computerUseService: ComputerUseDesktopService | undefined;
let managedToolService: ManagedToolService | undefined;
let browserSurfaceHost: ReturnTypeOfBrowserSurfaceHost | undefined;
let browserSystemPasskeyCeremonies: ReturnType<typeof systemPasskeyCeremonies> | undefined;
let browserFidoPasskeyCeremonies: FidoPasskeyCeremonies | undefined;
// Stores, native sessions and their owner survive a backend restart together.
let browserProfileStore: ReturnType<typeof createBrowserProfileStore> | undefined;
let browserExtensionPopupHost: ReturnType<typeof createExtensionPopupHost> | undefined;
let browserExtensionBridge: ReturnType<typeof createExtensionBridge> | undefined;
let canvasPrototypeSurface: CanvasPrototypeSurfaces | undefined;
let appUpdateService: ReturnType<typeof createAppUpdateService> | undefined;
let nightlyInstallerInstance: ReturnType<typeof createNightlyInstaller> | undefined;
let credentialBackendPromise: Promise<DesktopCredentialBackend> | undefined;
let desktopBridgeSecret =
  (!pairedClient && desktopWindowsHost === undefined
    ? readStoredDesktopBridgeSecret(desktopDataDirectory)
    : undefined) ?? generateProjectBridgeToken(randomBytes);
/** Stable's brokered host calls carry the bridge secret it holds now. */
const desktopBrokerHeaders = (): Readonly<Record<string, string>> => ({
  "x-octant-desktop-secret": desktopBridgeSecret,
});
let serverInstanceId: string | undefined;
let mainWindow: BrowserWindow | undefined;
let nativeStateStore: NativeWindowStateStore | undefined;
let stableWindowId: string | undefined;
let activeServerUrl: string | undefined;
let hostTray: Tray | undefined;
let lastHostTraySignature: string | undefined;
let hostStatusPoll: ReturnType<typeof setInterval> | undefined;
const pendingDesktopDeepLinks: DesktopDeepLink[] = [];
let quitPrepared = false;
let quitAccepted = false;
let browserQuitCleanup: Promise<"closed" | "unconfirmed"> | undefined;
let preparingQuit = false;
configureDesktopProcessErrorNet({
  ...(desktopWindowsHost === undefined ? { dataDirectory: desktopDataDirectory } : {}),
  isShuttingDown: () => preparingQuit || quitAccepted || quitPrepared,
});
// The active-work confirmation only applies to quits the user starts inside
// the app (menu, Cmd+Q). Signal- or event-driven termination (SIGTERM, SIGINT,
// SIGHUP, a logout or shutdown) cannot answer a dialog and must still proceed.
let quitCanPrompt = false;
// Set when SIGTERM, SIGINT or SIGHUP asked the app to quit: a forced exit, which
// never waits on the unsaved-edits check or the session confirmation.
let quitFromSignal = false;
// Set once a start-up has failed: a signal quit then ends the app instead of
// being swallowed while the failure is released and shown.
let quitAfterFailedStartup: (() => void) | undefined;
// Whether a start-up failed. Its own shutdown (or the recovery screen) then
// owns the quit, so a person's Quit is handed to it through before-quit.
let startupFailed = false;
// Whether the system announced a restart, shutdown or session end. Until the
// app is ready nothing is watching, and nothing has announced one.
let systemShuttingDown: () => boolean = () => false;
// Electron's native updater announces its restart just before closing
// windows itself; that exit is internal and never asks about Files.
let quittingForNativeUpdate = false;
let handlersInstalled = false;
const projectWindowLifecycle = createProjectWindowAuthorityLifecycle();
interface DesktopWindowContext extends DesktopWindowIdentity {
  readonly lifecycle: ReturnType<typeof createProjectWindowAuthorityLifecycle>;
  readonly closeAuthority: () => Promise<void>;
  readonly retire: () => void;
  readonly rendererGeneration: number;
  readonly previewOrigin: string | null;
  readonly worktree: WorktreePreview<BrowserWindow> | undefined;
  readonly primary: boolean;
  readonly picker: ReturnType<typeof createProjectRootPicker>;
  readonly localPluginFolderPicker: ReturnType<typeof createLocalPluginFolderPicker>;
  readonly runtimeBinaryPicker: ReturnType<typeof createRuntimeBinaryPicker>;
  readonly supportBundleSaver: ReturnType<typeof createSupportBundleSaver>;
  readonly browserProofSaver: ReturnType<typeof createBrowserProofSaver>;
  readonly presentationController: WindowPresentationController;
  readonly refreshAuthorityAfterHostRestart: (host: LocalHostDescriptor) => Promise<void>;
}
const desktopWindows = createDesktopWindowContextRegistry<BrowserWindow, DesktopWindowContext>();
const previewSenders = new WeakMap<WebContents, string>();
const retiredRenderers = new WeakSet<WebContents>();
const frontendMaintenance = createFrontendMaintenanceGate(() =>
  desktopWindows.active().some(({ worktree }) => worktree?.busy || worktree?.previewing),
);
function acquireBundledMaintenance(event: IpcMainInvokeEvent) {
  if (!worktreeEntry) return () => {};
  const release = frontendMaintenance.acquire();
  if (!release) {
    const { window } = ownedTopLevelWindowContext(event);
    void dialog
      .showMessageBox(window, {
        type: "info",
        message: "Finish previewing before making this change.",
        detail:
          "Wait for any current change to finish. In each worktree window, choose View → Restore Bundled UI, then try again.",
      })
      .catch(() => undefined);
  }
  return release;
}
// The gate wraps every invoke registration, including handlers that delegate
// to a broker or register a family of channels in a loop.
const ipcMain: Pick<Electron.IpcMain, "handle"> = {
  handle(channel, listener) {
    electronIpcMain.handle(channel, (event, ...args: unknown[]) => {
      const origin = previewSenders.get(event.sender);
      const retired = retiredRenderers.has(event.sender);
      if (origin !== undefined || retired || channel === IPC_CHANNELS.worktreeFrontendReady) {
        authorizeWorktreeIpc({
          channel,
          origin,
          retired,
          senderFrame: event.senderFrame,
          mainFrame: event.sender.mainFrame,
        });
        ownedWindowContext(event);
      }
      return listener(event, ...args);
    });
  },
};

function rendererFrameAllowed(event: IpcMainInvokeEvent): boolean {
  if (retiredRenderers.has(event.sender)) return false;
  const expected = previewSenders.get(event.sender);
  const url = event.senderFrame?.url ?? "";
  return expected === undefined
    ? currentRendererNavigationPolicy().allows(url)
    : event.senderFrame === event.sender.mainFrame && isWorktreePage(expected, url);
}

/**
 * The passkey account choice on one Browser partition's session. Electron
 * reports the frame that asked; it is resolved here to the Browser page and,
 * for a page in a visible Stable window, to that window as the choice's parent.
 */
function guardBrowserPasskeys(partition: string): void {
  answerPasskeyAccounts(session.fromPartition(partition), {
    pageOf: (frame) => {
      const live = liveWebFrame(frame);
      const contents = live === undefined ? null : electronWebContents.fromFrame(live);
      return contents === null || contents === undefined
        ? undefined
        : browserSurfaceHost?.passkeyPageOf(contents.id);
    },
    chooseAccount: (request) =>
      choosePasskeyAccount(request, {
        windowOf: (windowId) => {
          const window = desktopWindows
            .active()
            .find((context) => context.windowId === windowId)?.window;
          return window?.isVisible() === true ? window : undefined;
        },
        show: (parent, choice) => {
          const options = { ...choice, buttons: [...choice.buttons], type: "none" as const };
          return parent === undefined
            ? dialog.showMessageBox(options)
            : dialog.showMessageBox(parent, options);
        },
      }),
  });
}

/** Electron's frame, looked up again by its ids so a gone frame reads as gone. */
function liveWebFrame(frame: unknown) {
  if (typeof frame !== "object" || frame === null) return undefined;
  const { processId, routingId } = frame as { processId?: unknown; routingId?: unknown };
  return typeof processId === "number" && typeof routingId === "number"
    ? webFrameMain.fromId(processId, routingId)
    : undefined;
}
/**
 * The unsaved-Files close exchange every owned window shares. Ordinary window
 * closes ask the window's own renderer; an interactive Quit asks every window
 * before the quit may continue.
 */
async function confirmEmergencyRestore(
  window: BrowserWindow,
  signal?: AbortSignal,
): Promise<boolean> {
  const { response } = await dialog.showMessageBox(window, {
    type: "warning",
    message: "Restore the bundled UI without checking for unsaved work?",
    detail:
      "This preview may be stuck. Unsaved Files edits, preview drafts and open Browser tabs will be lost. Running turns will continue.",
    buttons: ["Cancel", "Restore anyway"],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    ...(signal ? { signal } : {}),
  });
  return response === 1;
}

const filesClose = createDesktopFilesClose({
  previewWindow: (window) => previewSenders.has(window.webContents),
  confirmRestore: confirmEmergencyRestore,
  confirmDiscard: async (window, signal) =>
    (
      await dialog.showMessageBox(window, {
        type: "warning",
        message: "Discard this window’s preview drafts?",
        detail:
          "Closing this window erases its temporary storage, including saved and unsent preview drafts. Cancel to copy or send them first.",
        buttons: ["Cancel", "Discard Drafts"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        signal,
      })
    ).response === 1,
  // A renderer that cannot answer still has a person in front of the window:
  // the native fallback asks whether closing may proceed unchecked.
  confirmUnavailable: (window, signal) =>
    confirmUnresponsiveFilesClose({
      window,
      signal,
      showMessageBox: (target, options) => dialog.showMessageBox(target, options),
      log: writeDiagnostic,
    }),
});
/**
 * Questions the host puts in a window instead of a native sheet. Each caller
 * keeps its native dialog as the fallback for a window that cannot answer.
 */
const windowAsk = createDesktopWindowAsk();
/** The window set an interactive Quit's Files preflight approved. */
let interactiveQuitWindows: ReadonlyArray<BrowserWindow> | undefined;
// A retained-host window close keeps its old direct path — no dialog — but
// only for the windows the close decision just validated, and for an
// interactive quit only while each one's Files approval is still held.
let retainedHostWindows:
  | {
      readonly windows: ReadonlyArray<BrowserWindow>;
      readonly requireHold: boolean;
    }
  | undefined;

function retainedHostMayClose(window: BrowserWindow): boolean {
  const closing = retainedHostWindows;
  return (
    closing !== undefined &&
    closing.windows.includes(window) &&
    (!closing.requireHold || filesClose.holds(window))
  );
}
let codeOperationApprovalViews:
  | ReturnType<typeof createCodeOperationApprovalViewController<BrowserWindow>>
  | undefined;
// The resolved palette each open window reported for its own theme. The
// approval document belongs to the desktop, so this only ever holds values a
// decoder accepted; a window that reported none keeps the system palette.
const approvalPalettesByWindow = new Map<string, CodeOperationApprovalPalette>();

function installCodeOperationApprovalViews(): void {
  codeOperationApprovalViews ??= createCodeOperationApprovalViewController<BrowserWindow>({
    host: {
      ...createNativeCodeApprovalViewHost(
        resolve(dirname(fileURLToPath(import.meta.url)), CODE_APPROVAL_PRELOAD_FILENAME),
        (id) => codeOperationApprovalViews?.viewDestroyed(id),
      ),
      boundsForAnchor: codeApprovalBoundsForAnchor,
      fallbackBounds: codeApprovalFallbackBounds,
      approvalPalette: (windowId) => approvalPalettesByWindow.get(windowId),
      isWindowDestroyed: (window) => window.isDestroyed(),
    },
    prepare: ({ request, windowCapability }) => {
      if (activeServerUrl === undefined)
        throw new Error("Octant cannot request approval for this action.");
      return prepareCodeOperationApprovalChallengeFromServer({
        serverUrl: activeServerUrl,
        brokerHeaders: {
          ...desktopBrokerHeaders(),
          "x-octant-window-capability": windowCapability,
        },
        request,
        fetch: globalThis.fetch,
      });
    },
    confirm: ({ challengeId, windowCapability }) => {
      if (activeServerUrl === undefined)
        throw new Error("Octant cannot request approval for this action.");
      return confirmCodeOperationApprovalFromServer({
        serverUrl: activeServerUrl,
        brokerHeaders: {
          ...desktopBrokerHeaders(),
          "x-octant-window-capability": windowCapability,
        },
        challengeId,
        fetch: globalThis.fetch,
      });
    },
    cancel: ({ challengeId, windowCapability }) => {
      if (activeServerUrl === undefined) return Promise.resolve();
      return cancelCodeOperationApprovalFromServer({
        serverUrl: activeServerUrl,
        brokerHeaders: {
          ...desktopBrokerHeaders(),
          "x-octant-window-capability": windowCapability,
        },
        challengeId,
        fetch: globalThis.fetch,
      });
    },
  });
}
let desktopWindowAuthorityInstanceId: string | undefined;
let desktopWindowAuthorityRefresh:
  | { readonly instanceId: string; readonly operation: Promise<void> }
  | undefined;
const secondaryWindowLifecycles = new Set<
  ReturnType<typeof createProjectWindowAuthorityLifecycle>
>();
const trustedRendererRequests = createTrustedRendererRequestRegistry();
let trustedRendererRequestHeadersInstalled = false;
let appWindowDisplayMediaInstalled = false;

/**
 * Recording Play, or a design run in an app window, captures that window's
 * own page and nothing else (see `appWindowDisplayMedia.ts`): the session
 * grants the asking window's top-level page, as video, on a press, and
 * refuses every other ask with no stream.
 */
function installAppWindowDisplayMedia(): void {
  if (appWindowDisplayMediaInstalled) return;
  appWindowDisplayMediaInstalled = true;
  session.defaultSession.setDisplayMediaRequestHandler(
    appWindowDisplayMediaHandler<WebFrameMain>((frame) => {
      const contents = electronWebContents.fromFrame(frame);
      return (
        contents !== undefined &&
        trustedRendererRequests.get(contents.id) !== undefined &&
        currentRendererNavigationPolicy().allows(frame.url)
      );
    }),
    { useSystemPicker: false },
  );
}

async function refreshDesktopProjectWindowAuthorityAfterHostRestart(options: {
  readonly host: LocalHostDescriptor;
  readonly lifecycle: ReturnType<typeof createProjectWindowAuthorityLifecycle>;
  readonly window: BrowserWindow;
  readonly windowId: string;
}): Promise<void> {
  const authority = await options.lifecycle.refreshAfterHostRestart(() => {
    // Resolve inside the serialized operation. Never resume a retired page
    // or silently give a preview the full bundled profile on a new host.
    const current = desktopWindows.resolve(options.window);
    const sameHost = () =>
      serverInstanceId === options.host.instanceId &&
      !options.window.isDestroyed() &&
      (current.previewOrigin === null ||
        (options.host.ownership === "desktop-owned" &&
          ownWorktreeHost() &&
          separateWorktreeData()));
    if (current.previewOrigin !== null && !sameHost())
      throw new Error("Nightly’s own host is unavailable for this preview.");
    return createProjectWindowAuthority({
      ...(current.rendererGeneration === 0
        ? {}
        : {
            renderer: {
              kind: "resume",
              generation: current.rendererGeneration,
              origin: current.previewOrigin,
            },
          }),
      desktopBridgeSecret,
      serverUrl: options.host.url,
      windowId: options.windowId,
      sameHost,
      appQuitting: appIsQuitting,
    });
  });
  if (authority === undefined) return;
  if (authority.rendererIdentity === undefined) {
    throw new Error("Octant could not refresh its Project window authority.");
  }
  const context = desktopWindows.replaceCapability(options.window, authority.capability);
  if (
    context === undefined ||
    options.window.isDestroyed() ||
    options.window.webContents.isDestroyed()
  ) {
    return;
  }
  registerTrustedRendererRequestContext(options.window, {
    serverUrl: options.host.url,
    rendererIdentity: authority.rendererIdentity,
    ...(process.env.OCTANT_WEB_URL === undefined
      ? {}
      : { developmentUrl: process.env.OCTANT_WEB_URL }),
  });
  options.window.webContents.send(IPC_CHANNELS.projectWindowCapability, authority.capability);
  context.worktree?.resume();
}

async function refreshDesktopWindowAuthorities(host: LocalHostDescriptor): Promise<void> {
  if (desktopWindowAuthorityInstanceId === host.instanceId) return;
  const pending = desktopWindowAuthorityRefresh;
  if (pending !== undefined) {
    if (pending.instanceId === host.instanceId) return pending.operation;
    await pending.operation.catch(() => undefined);
    return await refreshDesktopWindowAuthorities(host);
  }
  const started = refreshProjectWindowAuthoritiesAfterHostRestart(
    host,
    desktopWindows.active(),
  ).then(() => {
    desktopWindowAuthorityInstanceId = host.instanceId;
  });
  const observed = started.finally(() => {
    if (desktopWindowAuthorityRefresh?.operation === observed) {
      desktopWindowAuthorityRefresh = undefined;
    }
  });
  desktopWindowAuthorityRefresh = { instanceId: host.instanceId, operation: observed };
  return await observed;
}

let pairedComputerPinStore: PairedComputerPins | undefined;

function pairedComputerPins(): PairedComputerPins {
  pairedComputerPinStore ??= new PairedComputerPins(
    join(app.getPath("userData"), "paired-computer-pins.json"),
  );
  return pairedComputerPinStore;
}

function installTrustedRendererRequestHeaders(): void {
  if (trustedRendererRequestHeadersInstalled) return;
  trustedRendererRequestHeadersInstalled = true;
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ["http://*/*", "https://*/*"] },
    (details, callback) => {
      const context =
        details.webContentsId === undefined
          ? undefined
          : trustedRendererRequests.get(details.webContentsId);
      const frameUrl = details.frame?.url ?? details.webContents?.getURL();
      if (
        context !== undefined &&
        hostInteractionTraceEnabled() &&
        isFolderlessThreadBootstrapRequest(details.url, context.serverOrigin)
      ) {
        markHostInteraction("renderer", "thread-bootstrap-sent");
      }
      callback({
        requestHeaders: decorateTrustedRendererHeaders({
          requestHeaders: details.requestHeaders,
          requestUrl: details.url,
          ...(frameUrl === undefined ? {} : { frameUrl }),
          ...(context === undefined ? {} : { context }),
        }),
      });
    },
  );
  if (!hostInteractionTraceEnabled()) return;
  const folderlessThreadBootstrapSettled = (
    details: { readonly url: string; readonly webContentsId?: number },
    name: "thread-bootstrap-answered" | "thread-bootstrap-failed",
  ) => {
    const context =
      details.webContentsId === undefined
        ? undefined
        : trustedRendererRequests.get(details.webContentsId);
    if (
      context !== undefined &&
      isFolderlessThreadBootstrapRequest(details.url, context.serverOrigin)
    ) {
      markHostInteraction("renderer", name);
    }
  };
  session.defaultSession.webRequest.onCompleted(
    { urls: ["http://*/*", "https://*/*"] },
    (details) => folderlessThreadBootstrapSettled(details, "thread-bootstrap-answered"),
  );
  session.defaultSession.webRequest.onErrorOccurred(
    { urls: ["http://*/*", "https://*/*"] },
    (details) => folderlessThreadBootstrapSettled(details, "thread-bootstrap-failed"),
  );
}

function registerTrustedRendererRequestContext(
  window: BrowserWindow,
  input: {
    readonly serverUrl: string;
    readonly rendererIdentity: string;
    readonly developmentUrl?: string;
  },
): void {
  installTrustedRendererRequestHeaders();
  installAppWindowDisplayMedia();
  const developmentOrigin =
    input.developmentUrl === undefined ? undefined : safeOrigin(input.developmentUrl);
  const webContentsId = window.webContents.id;
  trustedRendererWebContentsIds.set(window, webContentsId);
  if (serverInstanceId !== undefined) rendererHosts.set(window.webContents, serverInstanceId);
  trustedRendererRequests.set(webContentsId, {
    serverOrigin: new URL(input.serverUrl).origin,
    rendererIdentity: input.rendererIdentity,
    ...(developmentOrigin === undefined ? {} : { developmentOrigin }),
  });
}

/**
 * Electron marks the window wrapper destroyed before it emits `closed`, so
 * reading `window.webContents.id` from inside a `closed` handler can throw and
 * take the rest of that handler's cleanup with it — the window registry entry,
 * the attention badge, and the authority close all sit after this call. The id
 * is captured while the window is alive and read from here instead.
 */
const trustedRendererWebContentsIds = new WeakMap<BrowserWindow, number>();

function unregisterTrustedRendererRequestContext(window: BrowserWindow): void {
  const webContentsId = trustedRendererWebContentsIds.get(window);
  if (webContentsId === undefined) return;
  trustedRendererWebContentsIds.delete(window);
  trustedRendererRequests.remove(webContentsId);
}

function repositoryRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
}

export function resolveKeychainHelperPath(options: DesktopNativeHelperPathOptions): string {
  return resolveDesktopNativeHelperPath(options, KEYCHAIN_HELPER_FILENAME);
}

export function resolveCodeFileHelperPath(options: DesktopNativeHelperPathOptions): string {
  return resolveDesktopNativeHelperPath(options, CODE_FILE_HELPER_FILENAME);
}

/**
 * The launch window passes no `serverUrl`: it loads before its host has one,
 * and its preload names the address once the window is registered.
 */
export function prepareDevelopmentRendererUrl(
  developmentUrl: string,
  windowId: string,
  serverUrl?: string,
): string {
  const launchUrl = new URL(developmentUrl);
  launchUrl.searchParams.set("windowId", windowId);
  if (serverUrl !== undefined) launchUrl.searchParams.set("serverUrl", serverUrl);
  return launchUrl.toString();
}

/** Packaged `loadFile` query: server URL only. Window identity stays in argv. */
export function preparePackagedRendererQuery(serverUrl: string): { readonly serverUrl: string } {
  return { serverUrl };
}

function getCredentialBackend(): Promise<DesktopCredentialBackend> {
  credentialBackendPromise ??= resolveDesktopCredentialBackend({
    platform: process.platform,
    keychainHelperPath: resolveKeychainHelperPath({
      packaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      moduleUrl: import.meta.url,
    }),
    ...(process.platform === "win32"
      ? {
          windowsCredentialHelperPath: resolveDesktopNativeHelperPath(
            {
              packaged: app.isPackaged,
              resourcesPath: process.resourcesPath,
              moduleUrl: import.meta.url,
            },
            WINDOWS_CREDENTIAL_HELPER_FILENAME,
          ),
        }
      : {}),
    storeScope: desktopHostId,
    serviceFamily: desktopKeychainServiceFamily,
  }).then((backend) => {
    return backend;
  });
  return credentialBackendPromise;
}

function lazyCredentialStore(): CredentialStore {
  return {
    set: async (providerInstanceId, credential) => {
      const backend = await getCredentialBackend();
      if (backend.store === undefined) {
        throw new CredentialStoreFailure("unavailable");
      }
      await backend.store.set(providerInstanceId, credential);
    },
    has: async (providerInstanceId) => {
      const backend = await getCredentialBackend();
      if (backend.store === undefined) {
        throw new CredentialStoreFailure("unavailable");
      }
      return await backend.store.has(providerInstanceId);
    },
    resolve: async (providerInstanceId) => {
      const backend = await getCredentialBackend();
      if (backend.store === undefined) {
        throw new CredentialStoreFailure("unavailable");
      }
      return await backend.store.resolve(providerInstanceId);
    },
    delete: async (providerInstanceId) => {
      const backend = await getCredentialBackend();
      if (backend.store === undefined) {
        throw new CredentialStoreFailure("unavailable");
      }
      await backend.store.delete(providerInstanceId);
    },
  };
}

async function startDesktopCredentialBroker(): Promise<CredentialBroker | undefined> {
  // Windows credentials belong to the actual child owner. The generic
  // desktop broker would create unaudited linked-store JSON on this path.
  if (desktopWindowsHost !== undefined) return undefined;
  if (credentialBroker !== undefined) return credentialBroker;
  const backend = await getCredentialBackend();
  if (backend.store === undefined) return undefined;
  const linkedStores = makeLinkedSecretStores({
    statePath: linkedSecretStoresStatePath(desktopDataDirectory),
  });
  const managedOnePassword = makeManagedOnePasswordStore({
    statePath: managedOnePasswordStatePath(desktopDataDirectory),
    tokenStore: backend.onePasswordServiceAccounts,
  });
  return await startCredentialBroker(
    backend.store,
    backend.purgeStore,
    undefined,
    backend.replicaDeviceKeys,
    backend.replicaStoreCredentials,
    backend.canvasPublicShareSecrets,
    backend.mcpServerCredentials,
    backend.desktopProviderCredentials,
    backend.pushPlatformCredentials,
    linkedStores,
    backend.sshKeys,
    createDesktopBrowserCredentialFill({ stores: linkedStores, surface: () => browserSurfaceHost }),
    backend.webSearchCredentials,
    backend.threadSecretCredentials,
    backend.cloudMachineCredentials,
    backend.connectKeys,
    { store: backend.cloudDocuments, installationId: desktopHostId },
    {
      store: backend.storageVaultKeys,
      accounts: backend.storageAccounts,
      installationId: desktopHostId,
    },
    managedOnePassword,
  );
}

async function resolveExistingHostAttachment(startingChild?: ChildProcess) {
  if (desktopWindowsHost !== undefined)
    return await attachWindowsDesktopHost(desktopWindowsHost, startingChild);
  // While our own spawned server child is still starting up, skip probing for
  // a competing host on every poll tick; if another owner wins, our child exits
  // and this check runs immediately on exit.
  if (
    startingChild !== undefined &&
    startingChild.exitCode === null &&
    startingChild.signalCode === null
  ) {
    return undefined;
  }
  return await resolveStableHostAttachment({
    readReceipt: () => readHostInfoReceipt(desktopPosixHostPaths()),
    readBridgeSecret: () => readStoredDesktopBridgeSecretAsync(desktopDataDirectory),
    probeReceipt: (receipt) =>
      probeHostInfoReceipt({
        receipt,
        expectedHostId: desktopHostId,
        expectedWireVersion: "1",
        expectedControlEndpoint: desktopPosixHostPaths().socketPath,
      }),
  });
}

async function attachExistingLocalHost(): Promise<LocalHostDescriptor | undefined> {
  if (!desktopMayStartHost) {
    throw new Error(
      "Needs a newer Octant. The stable desktop client bridge is not available in this build of Octant Nightly.",
    );
  }
  if (server !== undefined) return undefined;
  const attachment = await resolveExistingHostAttachment();
  if (attachment === undefined) return undefined;
  desktopBridgeSecret = attachment.bridgeSecret;
  activeServerUrl = attachment.probe.url;
  serverInstanceId = attachment.probe.instanceId;
  return {
    url: attachment.probe.url,
    instanceId: attachment.probe.instanceId,
    ownership: "managed",
  };
}

/** The popup host's view port over a real native view; each method is a plain pass-through. */
function popupViewOf(view: WebContentsView): ExtensionPopupView {
  return {
    native: view,
    setBounds: (bounds) => view.setBounds(bounds),
    webContents: {
      id: view.webContents.id,
      loadURL: (url) => view.webContents.loadURL(url),
      close: () => view.webContents.close(),
      isDestroyed: () => view.webContents.isDestroyed(),
      on: (event, listener) => {
        view.webContents.on(event as never, listener as never);
      },
      setWindowOpenHandler: (handler) => view.webContents.setWindowOpenHandler(handler),
      session: {
        setPermissionCheckHandler: (handler) =>
          view.webContents.session.setPermissionCheckHandler(handler),
        setPermissionRequestHandler: (handler) =>
          view.webContents.session.setPermissionRequestHandler((contents, permission, callback) =>
            handler(contents, permission, callback),
          ),
      },
    },
  };
}

/**
 * Tells the window's renderer when it enters or leaves full screen: macOS
 * hides the traffic lights there, so the titlebar inset is no longer reserved.
 */
function reportWindowFullScreen(window: BrowserWindow): void {
  const send = (fullScreen: boolean) => {
    if (!window.isDestroyed()) window.webContents.send(IPC_CHANNELS.windowFullScreen, fullScreen);
  };
  window.on("enter-full-screen", () => send(true));
  window.on("leave-full-screen", () => send(false));
}

/**
 * Tells the window's renderer whether it is the window in front. A Mac window
 * that is not in front greys its toolbar and its accent, and a page cannot
 * know this by itself: its own focus leaves whenever a Browser page inside
 * the same window takes the keyboard, while the window is still in front.
 */
function reportWindowActive(window: BrowserWindow): void {
  const send = () => {
    if (!window.isDestroyed()) {
      window.webContents.send(IPC_CHANNELS.windowActive, window.isFocused());
    }
  };
  window.on("focus", send);
  window.on("blur", send);
}

function popupWindowOf(window: BrowserWindow): ExtensionPopupShellWindow {
  return {
    isDestroyed: () => window.isDestroyed(),
    getContentBounds: () => window.getContentBounds(),
    contentView: {
      addChildView: (view) => {
        if (view instanceof WebContentsView) window.contentView.addChildView(view);
      },
      removeChildView: (view) => {
        if (view instanceof WebContentsView) window.contentView.removeChildView(view);
      },
    },
    onMoveOrResize: (listener) => {
      window.on("move", listener);
      window.on("resize", listener);
      return () => {
        window.removeListener("move", listener);
        window.removeListener("resize", listener);
      };
    },
  };
}

/** Where Electron keeps the persistent stores of the Project and Personal Browser profiles. */
function browserProfilesDirectory(): string {
  return join(app.getPath("userData"), "Partitions");
}

async function startDesktopOwnedHost(): Promise<LocalHostDescriptor> {
  if (!desktopMayStartHost) {
    throw new Error("Octant Nightly cannot start a host or migrate shared data.");
  }
  if (desktopHostLaunch !== undefined && desktopHostLaunch.state !== "closed") {
    if (desktopHostLaunch.state !== "acquiring")
      throw new Error("Octant still owns resources whose shutdown was not confirmed.");
  }
  if (server !== undefined && activeServerUrl !== undefined && serverInstanceId !== undefined) {
    return {
      url: activeServerUrl,
      instanceId: serverInstanceId,
      ownership: "desktop-owned",
    };
  }
  await assertAutomaticHostStartupEnabled(
    desktopWindowsHost?.startup.servicePolicy ??
      new ServicePolicyStore({ path: desktopPosixHostPaths().servicePolicyPath }),
  );
  const root = repositoryRoot();
  const [, browserDownloadRoot] = await Promise.all([
    desktopWindowsHost === undefined
      ? prepareHostRuntimePaths(desktopPosixHostPaths())
      : Promise.resolve(),
    prepareBrowserDownloadHoldRoot("desktop", desktopDataDirectory).catch(() => undefined),
  ]);
  // Reserve only after path preparation succeeds, so a failed start cannot
  // leave a listener behind. The managed host must bind this same port.
  const portReservation = await reserveLoopbackPort(
    resolveConfiguredServerPort(process.env, desktopHostStartup.serverPort),
  );
  const { port } = portReservation;
  await portReservation.close();
  const serverUrl = resolveManagedServerUrl({
    needsServerStart: true,
    activeServerUrl: undefined,
    reservedPort: port,
  });
  const serverStderr = createStderrTail();
  serverStderrTail = serverStderr;
  const instanceId = randomUUID();
  const launch = createDesktopHostLaunch({
    shutdownServer:
      desktopWindowsHost === undefined
        ? shutdownManagedServer
        : (child) =>
            shutdownManagedServer(child, {
              requestStop: () => requestWindowsDesktopHostStop(desktopWindowsHost, instanceId),
            }),
  });
  desktopHostLaunch = launch;
  try {
    const passkeyKeychainGroup = passkeyPlatformOptions(packagedRuntimeManifest, process.platform)
      ?.touchID.keychainAccessGroup;
    const fidoPasskeyCeremonies = (): FidoPasskeyCeremonies => {
      browserFidoPasskeyCeremonies ??= createFidoPasskeyCeremonies({
        transport:
          process.platform === "darwin"
            ? createMacosFidoHidTransport({
                helperPath: resolveDesktopNativeHelperPath(
                  {
                    packaged: app.isPackaged,
                    resourcesPath: process.resourcesPath,
                    moduleUrl: import.meta.url,
                  },
                  FIDO_HELPER_FILENAME,
                ),
              })
            : createLinuxFidoHidTransport(),
        openPrompt: createElectronFidoPromptOpener(
          resolve(dirname(fileURLToPath(import.meta.url)), BROWSER_FIDO_PROMPT_PRELOAD_FILENAME),
        ),
        platform: process.platform,
        touchIdFallbackAvailable:
          process.platform === "darwin" && passkeyKeychainGroup !== undefined,
      });
      return browserFidoPasskeyCeremonies;
    };
    browserSurfaceHost ??= createBrowserSurfaceHost({
      ...(browserDownloadRoot === undefined ? {} : { downloadRoot: browserDownloadRoot }),
      personDownloadsFolder: app.getPath("downloads"),
      isOwnerWindowAvailable: (windowId) =>
        desktopWindows.hasWindowId(windowId) || nightlyWindowLeases?.hasWindow(windowId) === true,
      isEmbeddedOwner: (windowId) => nightlyWindowLeases?.hasWindow(windowId) === true,
      // Register on every platform so roaming FIDO2 discoverable accounts
      // never cancel silently on Linux or Windows either.
      guardPasskeySession: guardBrowserPasskeys,
      clipboard: { writeText: (text) => clipboard.writeText(text) },
      createView: (options) => {
        const stored = storedBrowserProfileOfPartitionFolder(
          options.partition.replace(/^persist:/, ""),
        );
        if (stored?.kind === "account" && !profileStore.hasAccountProfile(stored.profileId))
          throw new Error("The named account profile is not registered on this host.");
        const pageView = browserPageView({
          manifest: packagedRuntimeManifest,
          platform: process.platform,
          owner: options.owner.kind === "execution" ? "execution" : "window",
          shownInNightly:
            options.owner.kind !== "execution" &&
            nightlyWindowLeases?.hasWindow(options.owner.windowId) === true,
        });
        if (pageView.kind === "offscreen" || options.owner.kind === "execution") {
          const surface = createOffscreenBrowserSurface(options, {
            fidoPasskeys: pageView.kind === "offscreen" && pageView.fidoPasskeys,
          });
          if (pageView.kind === "offscreen" && pageView.fidoPasskeys) {
            const stopFido = serveFidoPasskeys(surface.nativeWebContents, {
              parentWindowOf: () => undefined,
              isVisible: () =>
                browserSurfaceHost?.isPasskeyPageVisible(surface.nativeWebContents.id) === true,
              ceremonies: fidoPasskeyCeremonies(),
            });
            surface.nativeWebContents.once("destroyed", stopFido);
          }
          return surface;
        }
        const windowId = options.owner.windowId;
        const passkeyMode = pageView.passkeys;
        const attachPasskeyPreload = passkeyMode === "system" || passkeyMode === "fido";
        const view = new WebContentsView({
          webPreferences: {
            partition: options.partition,
            ...options.webPreferences,
            ...(attachPasskeyPreload
              ? {
                  preload: resolve(
                    dirname(fileURLToPath(import.meta.url)),
                    BROWSER_PASSKEY_BRIDGE_PRELOAD_FILENAME,
                  ),
                }
              : {}),
          },
        });
        if (passkeyMode === "system") {
          const stopServing = serveSystemPasskeys(view.webContents, {
            windowOf: () =>
              desktopWindows
                .active()
                .find((context) => context.windowId === windowId)
                ?.window.getNativeWindowHandle(),
            ceremonies: (browserSystemPasskeyCeremonies ??= systemPasskeyCeremonies()),
          });
          view.webContents.once("destroyed", stopServing);
        } else if (passkeyMode === "fido") {
          const stopFido = serveFidoPasskeys(view.webContents, {
            parentWindowOf: () => {
              const win = desktopWindows
                .active()
                .find((context) => context.windowId === windowId)?.window;
              return win?.isVisible() === true ? win : undefined;
            },
            isVisible: () => browserSurfaceHost?.isPasskeyPageVisible(view.webContents.id) === true,
            ceremonies: fidoPasskeyCeremonies(),
          });
          view.webContents.once("destroyed", stopFido);
        }
        return view as unknown as BrowserSurfaceViewPort;
      },
      openRecordingEncoder: openBrowserRecordingEncoder,
    });
    const surfaceHost = browserSurfaceHost;
    const profileStore = (browserProfileStore ??= createBrowserProfileStore({
      partitionsDirectory: browserProfilesDirectory(),
      sessionFor: (partition) => session.fromPartition(partition),
      closeProfilePages: (profile) => surfaceHost.closeProfileContexts(profile),
      onExtensionSession: (profile) => browserExtensionBridge?.attachProfile(profile),
      safariCookies: createSafariCookieSource({ home: homedir() }),
      platform: process.platform,
      ...(passkeyKeychainGroup === undefined ? {} : { passkeyKeychainGroup }),
    }));
    const extensionPreloadPath = resolve(
      dirname(fileURLToPath(import.meta.url)),
      EXTENSION_BRIDGE_PRELOAD_FILENAME,
    );
    browserExtensionBridge ??= createExtensionBridge({
      preloadPath: extensionPreloadPath,
      tabsChannel: IPC_CHANNELS.browserExtensionTabs,
      actionChannel: IPC_CHANNELS.browserExtensionActionClicked,
      sessionFor: (profile) => session.fromPartition(browserProfilePartition(profile, "")),
      store: profileStore,
      tabs: createExtensionTabsService(surfaceHost),
    });
    browserExtensionPopupHost ??= createExtensionPopupHost({
      store: profileStore,
      preloadPath: extensionPreloadPath,
      createView: ({ partition, webPreferences }) =>
        popupViewOf(new WebContentsView({ webPreferences: { partition, ...webPreferences } })),
    });
    const deviceHelperPath = resolveDesktopNativeHelperPath(
      {
        packaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        moduleUrl: import.meta.url,
      },
      DEVICE_HELPER_FILENAME,
    );
    const nextComputerService = createComputerUseDesktopService({
      hostBundleId: applicationIdentity.bundleId,
      displayHelperPath: deviceHelperPath,
      onDisplayLock: (close) => {
        powerMonitor.on("lock-screen", close);
        powerMonitor.on("suspend", close);
        powerMonitor.on("user-did-resign-active", close);
        return () => {
          powerMonitor.off("lock-screen", close);
          powerMonitor.off("suspend", close);
          powerMonitor.off("user-did-resign-active", close);
        };
      },
      displayUnlocked: () => ["active", "idle"].includes(powerMonitor.getSystemIdleState(60)),
      bundledPath: resolveDesktopNativeHelperPath(
        {
          packaged: app.isPackaged,
          resourcesPath: process.resourcesPath,
          moduleUrl: import.meta.url,
        },
        CUA_DRIVER_FILENAME,
      ),
      dataDirectory: desktopDataDirectory,
      isWindowAvailable: (windowId) => desktopWindows.hasWindowId(windowId),
    });
    launch.acquired({ computerService: nextComputerService });
    const nextManagedToolService = createManagedToolService({
      bundledToolsDirectory: resolveManagedToolsDirectory({
        packaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        moduleUrl: import.meta.url,
      }),
      dataDirectory: desktopDataDirectory,
      execPath: resolveDesktopNodeRuntime({
        packaged: app.isPackaged,
        platform: process.platform,
        resourcesPath: process.resourcesPath,
        execPath: process.execPath,
      }),
    });
    launch.acquired({ managedTools: nextManagedToolService });
    // A fatal error ends the app without closing the launch, and a device stream
    // left running would hold its Simulator.
    process.once("exit", () => nextManagedToolService.terminateTrackedProcesses());
    // Simulators exist on macOS only. The broker still starts when the native
    // helper binary is missing, so a managed serve-sim stream can drive the
    // pane. Without either, input is reported unavailable.
    const nextSimulatorHelpers =
      process.platform === "darwin"
        ? createManagedSimulatorHelpers(
            existsSync(deviceHelperPath)
              ? createSimulatorDeviceHelpers({ helperPath: deviceHelperPath })
              : createUnavailableSimulatorHelpers(),
            nextManagedToolService,
            { captureDirectory: join(desktopDataDirectory, "apple-runtime", "captures") },
          )
        : undefined;
    if (nextSimulatorHelpers !== undefined)
      launch.acquired({ simulatorHelpers: nextSimulatorHelpers });
    // Start all independent local HTTP brokers (including credentials) concurrently
    // so cold launch pays the slowest broker rather than the sum of all five, waiting
    // for all broker startups to settle before any rollback begins.
    const {
      browserBroker: nextBrowserRuntimeBroker,
      computerBroker: nextComputerBroker,
      simulatorBroker: nextDeviceBroker,
      avdBroker: nextServeAvdBroker,
      credentialBroker: nextCredentialBroker,
    } = await startDesktopHostBrokers(launch, {
      startBrowserBroker: () => startBrowserRuntimeBroker(surfaceHost, profileStore, appIsQuitting),
      startComputerBroker: () => startComputerUseBroker(nextComputerService),
      startSimulatorBroker:
        nextSimulatorHelpers === undefined
          ? undefined
          : () => startSimulatorDeviceBroker(nextSimulatorHelpers),
      startAvdBroker: () => startServeAvdBroker(nextManagedToolService),
      startCredentialBroker: startDesktopCredentialBroker,
    });
    const { server: child } = await startDesktopHostServer(launch, {
      startBroker: async () => undefined,
      startServer: () => {
        const broker = nextCredentialBroker;
        const sandboxScopePath = resolveDesktopNativeHelperPath(
          {
            packaged: app.isPackaged,
            resourcesPath: process.resourcesPath,
            moduleUrl: import.meta.url,
          },
          SANDBOX_SCOPE_FILENAME,
        );
        const codeFileHelperPath = resolveCodeFileHelperPath({
          packaged: app.isPackaged,
          resourcesPath: process.resourcesPath,
          moduleUrl: import.meta.url,
        });
        const speechHelperPath = resolveDesktopNativeHelperPath(
          {
            packaged: app.isPackaged,
            resourcesPath: process.resourcesPath,
            moduleUrl: import.meta.url,
          },
          SPEECH_HELPER_FILENAME,
        );
        const terminalLauncherDirectory = resolveTerminalLauncherDirectory({
          packaged: app.isPackaged,
          resourcesPath: process.resourcesPath,
        });
        const spec = serverSpawnSpec({
          browserBrokerToken: nextBrowserRuntimeBroker.token,
          browserBrokerUrl: nextBrowserRuntimeBroker.url,
          browserProfilesDirectory: browserProfilesDirectory(),
          computerUseBrokerUrl: nextComputerBroker.url,
          computerUseBrokerToken: nextComputerBroker.token,
          ...(nextDeviceBroker === undefined
            ? {}
            : {
                simulatorDeviceBrokerUrl: nextDeviceBroker.url,
                simulatorDeviceBrokerToken: nextDeviceBroker.token,
              }),
          serveAvdBrokerUrl: nextServeAvdBroker.url,
          serveAvdBrokerToken: nextServeAvdBroker.token,
          ...(process.platform === "darwin" && existsSync(sandboxScopePath)
            ? { sandboxScopePath }
            : {}),
          ...(process.platform === "darwin" && existsSync(codeFileHelperPath)
            ? { codeFileHelperPath }
            : {}),
          ...(process.platform === "darwin" && existsSync(speechHelperPath)
            ? { speechHelperPath }
            : {}),
          ...(process.platform === "darwin" &&
          terminalLauncherDirectory !== undefined &&
          existsSync(terminalLauncherDirectory)
            ? { terminalLauncherDirectory }
            : {}),
          ...(broker === undefined
            ? {}
            : {
                credentialBrokerToken: broker.token,
                credentialBrokerUrl: broker.url,
              }),
          desktopBridgeSecret,
          root: resolveDesktopHostRoot({
            packaged: app.isPackaged,
            platform: process.platform,
            resourcesPath: process.resourcesPath,
            appRoot: root,
          }),
          port,
          instanceId,
          packaged: app.isPackaged,
          ...(app.isPackaged ? { appVersion: app.getVersion() } : {}),
          execPath: resolveDesktopNodeRuntime({
            packaged: app.isPackaged,
            platform: process.platform,
            resourcesPath: process.resourcesPath,
            execPath: process.execPath,
          }),
          env: {
            ...process.env,
            ...(desktopWindowsHost === undefined
              ? { OCTANT_DATA_DIR: desktopDataDirectory, ...desktopHostStartup.hostEnvironment }
              : { [KEYCHAIN_SERVICE_FAMILY_ENVIRONMENT]: desktopKeychainServiceFamily }),
          },
        });
        markHostInteraction("server", "host-start");
        return spawn(spec.command, spec.args, {
          env: spec.env,
          stdio: [...spec.stdio] as ["pipe", "inherit", "pipe"],
        });
      },
    });
    // Route child spawn/pipe errors to this launch's teardown instead of the
    // process error net; a server that failed to spawn ends the stderr drain.
    child.on("error", () => serverStderr.end());
    child.stdin.on("error", () => undefined);
    // pipe() honours backpressure while process.stderr is healthy and falls
    // back to tail-only draining if process.stderr closes with EPIPE.
    forwardStderrWithTail(child.stderr, process.stderr, serverStderr);
    credentialBroker = nextCredentialBroker;
    browserRuntimeBroker = nextBrowserRuntimeBroker;
    computerUseService = nextComputerService;
    managedToolService = nextManagedToolService;
    server = child;
    serverInstanceId = instanceId;
    activeServerUrl = serverUrl;
    const attached = await waitForStorageReady({
      serverUrl,
      instanceId,
      timeoutMs: DESKTOP_HOST_READY_TIMEOUT_MS,
      ...(desktopWindowsHost === undefined
        ? { hostInfoPath: desktopPosixHostPaths().hostInfoPath }
        : {}),
      ...(server === undefined
        ? {}
        : {
            child: server,
            lastOutput: async () => {
              await serverStderr.drained(STDERR_DRAIN_TIMEOUT_MS);
              return serverStderr.text();
            },
          }),
      resolveAttachedHost: async () => {
        return (await resolveExistingHostAttachment(child))?.probe;
      },
    });
    if (attached !== undefined) {
      const winningAttachment = await resolveExistingHostAttachment();
      if (
        winningAttachment === undefined ||
        winningAttachment.probe.instanceId !== attached.instanceId ||
        winningAttachment.probe.url !== attached.url
      ) {
        throw new Error("Octant could not load the attached host authority.");
      }
      desktopBackendSupervisor.release();
      await closeDesktopHostLaunch(launch);
      desktopBridgeSecret = winningAttachment.bridgeSecret;
      serverInstanceId = attached.instanceId;
      activeServerUrl = attached.url;
      return { url: attached.url, instanceId: attached.instanceId, ownership: "managed" };
    }
    if (server !== undefined && !desktopQuitAccepted) desktopBackendSupervisor.observe(server);
    return { url: serverUrl, instanceId, ownership: "desktop-owned" };
  } catch (error) {
    if (desktopBackendSupervisor.snapshot().status !== "restarting") {
      desktopBackendSupervisor.release();
    }
    await closeDesktopHostLaunch(launch).catch((cleanupError: unknown) => {
      // Cleanup errors contain only fixed stage names; preserve the original
      // startup error so retry policy still sees its actual classification.
      logQuitProblem(String(cleanupError));
    });
    throw error;
  }
}

async function closeDesktopHostLaunch(launch: DesktopHostLaunch): Promise<void> {
  const result = await launch.close();
  if (result.status === "failed") {
    throw new Error(`Octant could not close owned host resources: ${result.stages.join(", ")}.`);
  }
  if (desktopHostLaunch !== launch) return;
  // Normal API closure does not prove tracked helper exit. Keep the one
  // quit-owned launch reachable through the existing application deadline.
  if (desktopQuitAccepted) acceptedQuitLaunch = launch;
  desktopHostLaunch = undefined;
  computerUseService = undefined;
  managedToolService = undefined;
  server = undefined;
  credentialBroker = undefined;
  browserRuntimeBroker = undefined;
  serverInstanceId = undefined;
  activeServerUrl = undefined;
}

async function stopDesktopOwnedHost(host: LocalHostDescriptor): Promise<void> {
  if (host.ownership !== "desktop-owned") return;
  // Supervisor-driven restart uses stop()+start() to replace the child.
  // Releasing here would cancel that restart if the replacement start fails.
  if (desktopBackendSupervisor.snapshot().status !== "restarting") {
    desktopBackendSupervisor.release();
  }
  const launch = desktopHostLaunch;
  if (launch !== undefined) await closeDesktopHostLaunch(launch);
}

const hostLifecycle = createHostLifecycleController({
  attach: attachExistingLocalHost,
  start: startDesktopOwnedHost,
  stop: stopDesktopOwnedHost,
});

interface RestartRecoverableProjectWindow {
  readonly refreshAuthorityAfterHostRestart: (host: LocalHostDescriptor) => Promise<void>;
}

export function createProjectWindowAuthorityRefresh(
  initialInstanceId: string,
  refresh: (host: LocalHostDescriptor) => Promise<void>,
): (host: LocalHostDescriptor) => Promise<void> {
  let authorityInstanceId = initialInstanceId;
  let pending: { readonly instanceId: string; readonly operation: Promise<void> } | undefined;
  const run = async (host: LocalHostDescriptor): Promise<void> => {
    if (authorityInstanceId === host.instanceId) return;
    const activeRefresh = pending;
    if (activeRefresh !== undefined) {
      if (activeRefresh.instanceId === host.instanceId) return activeRefresh.operation;
      await activeRefresh.operation.catch(() => undefined);
      return await run(host);
    }
    const started = refresh(host).then(() => {
      authorityInstanceId = host.instanceId;
    });
    const observed = started.finally(() => {
      if (pending?.operation === observed) pending = undefined;
    });
    pending = { instanceId: host.instanceId, operation: observed };
    return await observed;
  };
  return run;
}

export async function refreshProjectWindowAuthoritiesAfterHostRestart(
  host: LocalHostDescriptor,
  windows: ReadonlyArray<RestartRecoverableProjectWindow>,
): Promise<void> {
  await Promise.all(windows.map((window) => window.refreshAuthorityAfterHostRestart(host)));
}

export async function restartDesktopHostAndRefreshWindowAuthorities(options: {
  readonly restart: () => Promise<HostAdmission>;
  readonly refreshWindowAuthorities: (host: LocalHostDescriptor) => Promise<void>;
}): Promise<
  | { readonly status: "closing" }
  | {
      readonly status: "running";
      readonly host: LocalHostDescriptor;
      readonly windowAuthorities: "ready" | "attention-required";
    }
> {
  const admission = await options.restart();
  if (admission.status === "closing") return admission;
  const host = admission.host;
  try {
    await options.refreshWindowAuthorities(host);
    return Object.freeze({ status: "running", host, windowAuthorities: "ready" });
  } catch {
    return Object.freeze({ status: "running", host, windowAuthorities: "attention-required" });
  }
}

async function restartDesktopHost(): Promise<HostAdmission> {
  keepAwakeController?.hostStopped();
  desktopRemoteUpdateController?.hostStopped();
  const finishRestart = desktopClientLifetime.beginHostRestart();
  const outcome = await restartDesktopHostAndRefreshWindowAuthorities({
    restart: async () => {
      try {
        const admission = await hostLifecycle.restart();
        finishRestart(admission.status !== "closing");
        return admission;
      } catch (error) {
        finishRestart(false);
        throw error;
      }
    },
    refreshWindowAuthorities: refreshDesktopWindowAuthorities,
  });
  if (outcome.status === "closing") return outcome;
  if (outcome.windowAuthorities === "attention-required") {
    hostLifecycle.setActivity({
      activeAgentCount: 0,
      attentionRequired: true,
      activityUnconfirmed: true,
    });
    updateHostTray();
  } else {
    void keepAwakeController?.pollNow();
    void desktopRemoteUpdateController?.pollNow();
  }
  return { status: "running", host: outcome.host };
}

const desktopBackendSupervisor = createDesktopBackendSupervisor({
  restart: async () => {
    const admission = await restartDesktopHost();
    // An accepted quit ends supervision; releasing here makes the supervisor
    // treat this refused restart as a stop rather than a crash to retry.
    if (admission.status === "closing") {
      desktopBackendSupervisor.release();
      return undefined;
    }
    return server;
  },
  reportFatal: (error) => {
    keepAwakeController?.hostStopped();
    desktopRemoteUpdateController?.hostStopped();
    showHostNotice(
      "Octant could not restart its local server",
      formatDesktopStartupFailure(error),
      "danger",
    );
    hostLifecycle.setActivity({
      activeAgentCount: 0,
      attentionRequired: true,
      activityUnconfirmed: true,
    });
    updateHostTray();
  },
  recordCrash: (child) => {
    const tail = serverStderrTail;
    void keepHostCrashRecord(exitReasonOf(child), async () => {
      if (tail === undefined) return [];
      await tail.drained(STDERR_DRAIN_TIMEOUT_MS);
      return tail.text().split("\n");
    });
  },
});

/**
 * Holds the launch window between its load and its authority's registration;
 * see `windowStartupGate.ts`. The preload asks on `windowStartup`, and the
 * network fence cancels what the held renderer sends meanwhile.
 */
const windowStartupGate = createWindowStartupGate();
let windowStartupAnswerInstalled = false;
let heldRendererFenceInstalled = false;

function installWindowStartupAnswer(): void {
  if (windowStartupAnswerInstalled) return;
  windowStartupAnswerInstalled = true;
  ipcMain.handle(IPC_CHANNELS.windowStartup, (event) => {
    if (event.senderFrame !== event.sender.mainFrame || !rendererFrameAllowed(event)) {
      throw new Error("Octant rejected an IPC request from an untrusted renderer origin.");
    }
    return windowStartupGate.answer(event.sender.id, () => void ownedWindowContext(event));
  });
}

function holdLaunchWindow(window: BrowserWindow): void {
  windowStartupGate.hold(window.webContents.id);
  if (heldRendererFenceInstalled) return;
  heldRendererFenceInstalled = true;
  const developmentUrl = process.env.OCTANT_WEB_URL;
  const developmentOrigin = developmentUrl === undefined ? undefined : safeOrigin(developmentUrl);
  session.defaultSession.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, (details, callback) =>
    callback({
      cancel: refusesHeldRendererRequest({
        gate: windowStartupGate,
        webContentsId: details.webContentsId,
        url: details.url,
        ...(developmentOrigin === undefined ? {} : { developmentOrigin }),
      }),
    }),
  );
}

/**
 * A held launch window is released with its host address, refused when its host
 * never started or its registration failed, or ended when it was closed, or its
 * page was killed, first. The fence only matters while a window is held;
 * afterwards no request pays for it.
 */
function settleLaunchWindow(
  webContentsId: number,
  outcome: { readonly serverUrl: string } | "refused" | "ended",
): void {
  if (outcome === "refused") windowStartupGate.refuse(webContentsId);
  else if (outcome === "ended") windowStartupGate.end(webContentsId);
  else windowStartupGate.release(webContentsId, outcome.serverUrl);
  if (!heldRendererFenceInstalled || windowStartupGate.holdsAny()) return;
  heldRendererFenceInstalled = false;
  session.defaultSession.webRequest.onBeforeRequest(null);
}

const stagedFrontends = new Set<BrowserWindow>();
let quitAfterFrontendCommit = false;
// An unavailable loopback response says nothing about whether the PUT
// committed. Keep its proposed identity until this host can answer again.
const uncertainRotations = new WeakMap<
  BrowserWindow,
  {
    readonly instanceId: string;
    readonly generation: number;
    readonly origin: string | null;
    readonly capability: string;
    readonly rendererIdentity: string;
  }
>();
const rendererHosts = new WeakMap<WebContents, string>();

function resumeFrontendRecovery(): void {
  for (const { worktree } of desktopWindows.active()) worktree?.resume();
}
function endFrontendTransitions(): void {
  for (const { window, worktree } of desktopWindows.active()) worktree?.closed(window);
  for (const staged of stagedFrontends) if (!staged.isDestroyed()) staged.destroy();
  stagedFrontends.clear();
}

function mayChangeFrontend(window: BrowserWindow): boolean {
  return (
    !window.isDestroyed() &&
    !frontendMaintenance.held() &&
    !appIsQuitting() &&
    !preparingQuit &&
    !quitPrepared &&
    !quitAccepted &&
    !quittingForNativeUpdate &&
    !systemShuttingDown() &&
    !quitFromSignal &&
    !filesClose.preflighting() &&
    interactiveQuitWindows === undefined
  );
}

function ownWorktreeHost(): boolean {
  if (
    !worktreeEntry ||
    !activeServerUrl ||
    !serverInstanceId ||
    heldHostStarts !== undefined ||
    desktopHostRole.kind !== "test-host" ||
    activeServerUrl !== "http://127.0.0.1:" + desktopHostRole.serverPort + "/"
  )
    return false;
  const host = hostLifecycle.snapshot();
  return (
    host.ownership === "desktop-owned" &&
    host.instanceId === serverInstanceId &&
    host.url === activeServerUrl &&
    server?.exitCode === null &&
    server.signalCode === null
  );
}

function separateWorktreeData(): boolean {
  const home = desktopHomeDirectory(app.getPath("appData"), process.platform);
  return hasSeparateWorktreeData(
    desktopDataDirectory,
    octantDefaultDataDirectory(home, process.platform, process.env),
  );
}

function createWorktreePreview(initial: BrowserWindow): WorktreePreview<BrowserWindow> | undefined {
  if (!ownWorktreeHost() || !separateWorktreeData()) return undefined;
  return new WorktreePreview(initial, {
    canChange: (window) =>
      mayChangeFrontend(window) &&
      ownWorktreeHost() &&
      rendererHosts.get(window.webContents) === serverInstanceId,
    choose: async (window) => {
      if (
        !window.isFocused() ||
        !ownWorktreeHost() ||
        !separateWorktreeData() ||
        filesClose.pending(window) ||
        filesClose.holds(window)
      )
        return undefined;
      const result = await dialog.showOpenDialog(window, {
        title: "Choose a trusted worktree or its apps/web/dist folder",
        buttonLabel: "Choose Build",
        properties: ["openDirectory", "dontAddToRecent"],
      });
      const path = result.filePaths[0];
      if (result.canceled || !path || !mayChangeFrontend(window)) return undefined;
      return openWorktreeBuild(path);
    },
    prepare: (window, reason) =>
      filesClose.prepare(window, reason === "restore" ? "restore" : "switch"),
    held: filesClose.holds,
    interrupted: filesClose.pending,
    release: filesClose.release,
    confirm: async (window, reason, build) => {
      const { windowId } = desktopWindows.resolve(window);
      if (activeServerUrl === undefined) return false;
      const prompt = worktreeApproval(reason, {
        directory: build.directory,
        host: activeServerUrl,
        hasDrafts: filesClose.hasDrafts(window),
        browser: browserSurfaceHost?.hasOwnerContexts(windowId) === true,
      });
      return prompt === undefined || (await dialog.showMessageBox(window, prompt)).response === 1;
    },
    emergency: confirmEmergencyRestore,
    replace: replaceWindowFrontend,
    navigate: async (window, target) => {
      const { windowId } = desktopWindows.resolve(window);
      const serverUrl = activeServerUrl;
      if (!serverUrl) throw new Error("Nightly’s host is no longer available.");
      if (target) {
        const url = new URL(target.origin + "/");
        url.searchParams.set("serverUrl", serverUrl);
        url.searchParams.set("windowId", windowId);
        await window.loadURL(url.href);
      } else {
        await window.loadFile(resolve(repositoryRoot(), "apps/web/dist/index.html"), {
          query: preparePackagedRendererQuery(serverUrl),
        });
      }
    },
    notify: (window) => {
      if (window.isDestroyed()) return;
      const menu = desktopWindows.resolve(window).worktree?.menu(window);
      if (menu?.kind === "preview") window.setTitle(worktreeTitle(menu.name, menu.newBuild));
      if (window.isFocused()) installApplicationMenu();
    },
    failed: (window) => {
      if (!mayChangeFrontend(window)) return;
      void dialog
        .showMessageBox(window, {
          type: "warning",
          message: "Nightly could not switch the frontend.",
          detail:
            "Check that Nightly’s own host is running and the selected worktree has a complete, compatible build. Use View → Restore Bundled UI to leave a preview.",
        })
        .catch(() => undefined);
    },
  });
}

function worktreeOwner(window: BrowserWindow) {
  if (window.isDestroyed() || !ownWorktreeHost()) return undefined;
  const contents = window.webContents;
  if (contents.isDestroyed() || rendererHosts.get(contents) !== serverInstanceId) return undefined;
  const registered = trustedRendererRequests.get(contents.id);
  if (
    !registered ||
    !activeServerUrl ||
    registered.serverOrigin !== new URL(activeServerUrl).origin
  )
    return undefined;
  const context = desktopWindows.resolve(window);
  if (!context.previewOrigin || context.previewOrigin !== previewSenders.get(contents))
    return undefined;
  return {
    contents,
    capability: context.capability,
    rendererIdentity: registered.rendererIdentity,
  };
}

async function replaceWindowFrontend(
  previous: BrowserWindow,
  target: WorktreeTarget | undefined,
): Promise<BrowserWindow> {
  const current = desktopWindows.resolve(previous);
  const { windowId, lifecycle, primary, closeAuthority, worktree } = current;
  const serverUrl = activeServerUrl;
  const instanceId = serverInstanceId;
  const available = () =>
    mayChangeFrontend(previous) &&
    ownWorktreeHost() &&
    serverInstanceId === instanceId &&
    desktopWindows.resolve(previous) === current;
  if (!serverUrl || !instanceId || !worktree || !available() || (target && !separateWorktreeData()))
    throw new Error("This window cannot switch frontends.");
  const probe = await probeLocalHost({ url: serverUrl });
  if (probe?.instanceId !== instanceId || !available())
    throw new Error("Nightly’s host has changed.");
  const pending = uncertainRotations.get(previous);
  let generation = current.rendererGeneration + 1;
  if (pending?.instanceId === instanceId) {
    if (await confirmsWindowRenderer(serverUrl, pending)) {
      generation = pending.generation + 1;
    } else {
      const registered = trustedRendererRequests.get(previous.webContents.id);
      if (
        !available() ||
        !registered ||
        !(await confirmsWindowRenderer(serverUrl, {
          capability: current.capability,
          rendererIdentity: registered.rendererIdentity,
          origin: current.previewOrigin,
        }))
      )
        throw new Error("Nightly could not confirm the active renderer.");
      uncertainRotations.delete(previous);
    }
    if (!available()) throw new Error("Nightly’s host has changed.");
  }
  const capability = generateProjectBridgeToken();
  const rendererIdentity = generateProjectBridgeToken();
  const presentation = resolveWindowPresentation({
    platform: process.platform,
    sidebarMaterial: INITIAL_SIDEBAR_MATERIAL_PREFERENCE,
    sidebarVibrancyMode: "off",
    compositionSupported: !target && nativeMaterialSupported(process.platform, systemRelease()),
    nativeGlassAvailable: !target && windowGlass(writeDiagnostic).available,
    performanceSafe: glassSafeAtStart(process.platform, powerMonitor),
    prefersReducedTransparency: nativeTheme.prefersReducedTransparency,
    highContrast: nativeTheme.shouldUseHighContrastColors,
  });
  const base = createMainBrowserWindowOptions({
    bounds: previous.getNormalBounds(),
    capability,
    windowId,
    ...nightlyWindowIdentity,
    preloadPath: resolve(dirname(fileURLToPath(import.meta.url)), DESKTOP_PRELOAD_FILENAME),
    browserWindow: presentation.browserWindow,
  });
  const policy = target && worktreeSessionPolicy(target.origin, serverUrl);
  const partition = policy && session.fromPartition(policy.partition, { cache: false });
  const next = new BrowserWindow(
    target && partition ? worktreeBrowserOptions(base, partition, target.build.name) : base,
  );
  stagedFrontends.add(next);
  const preparationCleanup = createProjectWindowPreparationCleanup();
  let activated = false;
  try {
    if (target && policy && partition) {
      previewSenders.set(next.webContents, target.origin);
      const dispose = installWorktreeSession(partition, policy, target.snapshot, () =>
        worktreeOwner(next),
      );
      next.once("closed", dispose);
      protectWorktreeWindow(next, target.build.directory, () => void worktree.recover(next));
    } else {
      protectWindowTitle(next);
      installRendererNavigationGuards(
        rendererNavigationWebContents(next),
        rendererNavigationPolicyOptions(),
      );
    }
    const prepared = prepareDesktopProjectWindow({
      window: next,
      windowId,
      primary,
      lifecycle,
      closeAuthority,
      capability,
      initialAuthorityInstanceId: instanceId,
      presentation,
      serverUrl,
      preparationCleanup,
      worktree,
      rendererGeneration: generation,
      previewOrigin: target?.origin ?? null,
    });
    // Construct every native resource before committing. Until the one
    // conditional PUT succeeds, the old document owns the entire window.
    const uncertain = () =>
      uncertainRotations.set(previous, {
        instanceId,
        generation,
        origin: target?.origin ?? null,
        capability,
        rendererIdentity,
      });
    const authority = await lifecycle.replaceRenderer(
      async () => {
        if ((target && !(await target.build.isCurrent())) || !available() || next.isDestroyed())
          throw new Error("Nightly cancelled this frontend switch.");
        return createProjectWindowAuthority({
          desktopBridgeSecret,
          serverUrl,
          windowId,
          capability,
          rendererIdentity,
          appQuitting: appIsQuitting,
          sameHost: () => ownWorktreeHost() && serverInstanceId === instanceId,
          uncertain,
          renderer: { kind: "rotate", generation, origin: target?.origin ?? null },
        });
      },
      async () => {
        const candidate = uncertainRotations.get(previous);
        if (candidate?.instanceId !== instanceId) return;
        await revokeUncertainWindowRenderer(
          {
            desktopBridgeSecret,
            serverUrl,
            windowId,
            appQuitting: appIsQuitting,
            sameHost: () => ownWorktreeHost() && serverInstanceId === instanceId,
          },
          candidate,
        );
        uncertainRotations.delete(previous);
      },
    );
    if (!authority || !available() || next.isDestroyed()) {
      if (authority) uncertain();
      throw new Error("Nightly cancelled this frontend switch.");
    }
    uncertainRotations.delete(previous);
    const focused = previous.isFocused();
    const maximized = previous.isMaximized();
    const minimized = previous.isMinimized();
    current.retire();
    prepared.activate();
    registerTrustedRendererRequestContext(next, { serverUrl, rendererIdentity });
    activated = true;
    previous.destroy();
    if (maximized) next.maximize();
    if (focused) next.show();
    else next.showInactive();
    if (minimized) next.minimize();
    return next;
  } finally {
    stagedFrontends.delete(next);
    if (quitAfterFrontendCommit && stagedFrontends.size === 0) {
      quitAfterFrontendCommit = false;
      setImmediate(requestInteractiveQuit);
    }
    if (!activated) {
      preparationCleanup.dispose();
      if (!next.isDestroyed()) next.destroy();
    }
  }
}

/**
 * The launch window loads its renderer while the host starts, and only its
 * authority waits for the host. Its capability is generated here and passed to
 * the renderer at construction, but the host learns it only at registration;
 * until then the window is held (see `windowStartupGate.ts`), so nothing the
 * renderer sends reaches the host before its authority exists.
 */
async function createWindow(stillRequested: () => boolean): Promise<void> {
  if (mainWindow !== undefined && !mainWindow.isDestroyed()) return;
  const startForQuickChat = isQuickNavigator(pendingMenuBarOpen);
  const root = repositoryRoot();
  markHostInteraction("host", "window-create-start");
  // The host is the longest step, so it starts first and everything local
  // below runs beside it.
  const hostAdmission = hostLifecycle.ensureRunning();
  // A failed start is reported where it is awaited below.
  void hostAdmission.catch(() => undefined);
  installWindowStartupAnswer();
  const displays = screen.getAllDisplays().map(({ workArea }) => workArea);
  const stateStore = createNativeWindowStateStore({
    directory: app.getPath("userData"),
    displays,
    primaryWorkArea: screen.getPrimaryDisplay().workArea,
    files: {
      mkdir: async (path) => void (await mkdir(path, { recursive: true })),
      readFile: (path) => readFile(path, "utf8"),
      rename,
      writeFile: async (path, contents) => void (await writeFile(path, contents, "utf8")),
    },
    uuid: randomUUID,
  });
  nativeStateStore = stateStore;
  const state = await stateStore.load();
  stableWindowId = state.windowId;
  // Glass once refused on a Mac driven over screen sharing with no reason said:
  // the system's rich-animation hint reads false there, and it is not a Glass
  // gate. Logged once so a packaged run shows what the host saw.
  const animationSettings = systemPreferences.getAnimationSettings();
  writeDiagnostic(
    `[octant] system animation settings (not a Glass gate): shouldRenderRichAnimation=${animationSettings.shouldRenderRichAnimation} prefersReducedMotion=${animationSettings.prefersReducedMotion}`,
  );
  const presentation = resolveWindowPresentation({
    platform: process.platform,
    sidebarMaterial: INITIAL_SIDEBAR_MATERIAL_PREFERENCE,
    sidebarVibrancyMode: "off",
    compositionSupported: nativeMaterialSupported(process.platform, systemRelease()),
    nativeGlassAvailable: windowGlass(writeDiagnostic).available,
    performanceSafe: glassSafeAtStart(process.platform, powerMonitor),
    prefersReducedTransparency: nativeTheme.prefersReducedTransparency,
    highContrast: nativeTheme.shouldUseHighContrastColors,
  });
  // A quit already committed fences a window admitted before the last Files
  // check ran: its renderer was never asked.
  if (!stillRequested() || quitAccepted || quitPrepared)
    throw new Error("Octant replaced this local window request.");
  const capability = generateProjectBridgeToken();
  const rendererIdentity = generateProjectBridgeToken();
  const window = new BrowserWindow(
    createMainBrowserWindowOptions({
      bounds: state.bounds,
      capability,
      windowId: state.windowId,
      ...nightlyWindowIdentity,
      preloadPath: resolve(dirname(fileURLToPath(import.meta.url)), DESKTOP_PRELOAD_FILENAME),
      browserWindow: presentation.browserWindow,
    }),
  );
  protectWindowTitle(window);
  const webContentsId = window.webContents.id;
  holdLaunchWindow(window);
  // Guarded before it loads anything, as its page now loads before it is
  // registered.
  installRendererNavigationGuards(
    rendererNavigationWebContents(window),
    rendererNavigationPolicyOptions(),
  );
  // Shown at its first paint, which the renderer makes with the remembered
  // theme already applied, so the window opens while the host still starts.
  // Background services talk to the host, so they also wait for registration.
  let shown = false;
  let registered = false;
  const startBackgroundServices = (): void => {
    if (shown && registered) schedulePostShowBackgroundServices();
  };
  window.once("ready-to-show", () => {
    markHostInteraction("native-window", "ready-to-show");
    if (!startForQuickChat) {
      if (state.maximized) window.maximize();
      window.show();
    }
    shown = true;
    startBackgroundServices();
  });
  // The page is loaded without a host address: the preload receives it with
  // the registration, and the renderer has none to send to before then.
  const developmentUrl = process.env.OCTANT_WEB_URL;
  const loadPage = (): Promise<void> => {
    const load = developmentUrl
      ? window.loadURL(prepareDevelopmentRendererUrl(developmentUrl, state.windowId))
      : window.loadFile(resolve(root, "apps/web/dist/index.html"));
    void load.catch(() => undefined);
    return load;
  };
  let loaded = loadPage();
  // The window's own close and crash handling arrive with `prepare` below,
  // after the host has started. Until this opening completes, a close the
  // person asks for ends it quietly, and at once while the host still starts,
  // so a Dock click afterwards opens a new window rather than joining one that
  // is gone. Until `prepare`, a page that dies is loaded again, still held,
  // under the budget a later crash is recovered by, and past that budget the
  // window ends, so registration never hands authority to a dead page.
  let endedWhileStarting = false;
  const endStarting = (): void => {
    endedWhileStarting = true;
  };
  // Ended once the window is gone, not when a close is asked for, so it is
  // never destroyed while it is still closing.
  const startEnded = new Promise<"ended">((resolveEnded) => {
    window.once("closed", () => resolveEnded("ended"));
  });
  const goneWhileStarting = (
    _event: Electron.Event,
    details: Electron.RenderProcessGoneDetails,
  ): void => {
    if (window.isDestroyed()) return;
    if (admitsRendererRecovery(details.reason)) {
      // The opening waits on this load, not the one the crash cut short.
      loaded = loadPage();
      return;
    }
    endStarting();
    window.destroy();
  };
  // `close` is a request to close, the person's or a quit's; `destroy()` does
  // not emit it, so a window this opening tears down after a real failure
  // still reports that failure.
  window.on("close", endStarting);
  window.webContents.on("render-process-gone", goneWhileStarting);

  let admission: Awaited<typeof hostAdmission> | "ended";
  try {
    admission = await Promise.race([hostAdmission, startEnded]);
  } catch (error) {
    // The renderer shows that the start failed; the fatal-startup path owns
    // the explanation and the window's end. A request already withdrawn has
    // no such path, so its window ends here.
    settleLaunchWindow(webContentsId, "refused");
    if (!stillRequested() && !window.isDestroyed()) window.destroy();
    throw error;
  }
  if (admission === "ended" || admission.status === "closing" || window.isDestroyed()) {
    settleLaunchWindow(webContentsId, "ended");
    if (!window.isDestroyed()) window.destroy();
    return;
  }
  const host = admission.host;
  markHostInteraction("server", "host-running");
  const serverUrl = host.url;
  activeServerUrl = serverUrl;
  serverInstanceId = host.instanceId;
  preconnectRendererOrigins(session.defaultSession, {
    serverUrl,
    ...(developmentUrl === undefined ? {} : { developmentUrl }),
  });
  markHostInteraction("server", "renderer-preconnect-started");
  // Overlap bridge-secret disk projection with registering window authority;
  // background pollers and tray start once the window is both shown and
  // registered so startup never contends with first paint.
  const bridgeProjectionReady =
    host.ownership === "desktop-owned" ? writeDesktopBridgeProjection() : Promise.resolve();
  void bridgeProjectionReady.catch(() => undefined);

  const preparationCleanup = createProjectWindowPreparationCleanup();
  let publishLoadedWindowState: (() => void) | undefined;
  const opened = projectWindowLifecycle.open({
    register: async () => {
      const [authority] = await Promise.all([
        createProjectWindowAuthority({
          capability,
          desktopBridgeSecret,
          rendererIdentity,
          serverUrl,
          windowId: state.windowId,
          appQuitting: appIsQuitting,
        }),
        bridgeProjectionReady,
      ]);
      return authority;
    },
    construct: () => {
      // The window was built before its host answered; a quit committed or a
      // close made meanwhile ends it here, as before it would have stopped it
      // from being built.
      if (!stillRequested() || quitAccepted || quitPrepared || window.isDestroyed())
        throw new Error("Octant replaced this local window request.");
      registerTrustedRendererRequestContext(window, {
        serverUrl,
        rendererIdentity,
        ...(developmentUrl === undefined ? {} : { developmentUrl }),
      });
      return window;
    },
    prepare: (window, closeAuthority) => {
      window.webContents.off("render-process-gone", goneWhileStarting);
      const prepared = prepareDesktopProjectWindow({
        window,
        windowId: state.windowId,
        primary: true,
        lifecycle: projectWindowLifecycle,
        closeAuthority,
        capability,
        initialAuthorityInstanceId: host.instanceId,
        presentation,
        serverUrl,
        preparationCleanup,
        worktree: createWorktreePreview(window),
        rendererGeneration: 0,
        previewOrigin: null,
      });
      prepared.activate();
      // The page usually finished loading while the host started.
      publishLoadedWindowState = prepared.publishWindowState;
    },
    load: async () => {
      await loaded;
    },
    dispose: (window) => {
      unregisterTrustedRendererRequestContext(window);
      desktopWindows.remove(window);
      preparationCleanup.dispose();
      if (mainWindow === window) mainWindow = undefined;
      if (!window.isDestroyed()) window.destroy();
    },
  });
  const prepared = await opened.then(
    () => true,
    (error: unknown) => {
      // Closed, or ended after its page died, before the opening completed:
      // it ends as quietly as one closed earlier, not as a failed start.
      if (endedWhileStarting) {
        settleLaunchWindow(webContentsId, "ended");
        return false;
      }
      settleLaunchWindow(webContentsId, "refused");
      if (!window.isDestroyed()) window.destroy();
      throw error;
    },
  );
  if (!prepared) return;
  window.off("close", endStarting);
  // Released only after the authority is registered and the window is known
  // to its IPC handlers, so the renderer's first request finds both.
  settleLaunchWindow(webContentsId, { serverUrl });
  if (!window.webContents.isLoading()) publishLoadedWindowState?.();
  registered = true;
  startBackgroundServices();
}

/**
 * Prepare a physical window without making it the logical owner yet. The same
 * activation path handles launch, secondary windows and frontend replacement.
 * A staged window has no renderer authority and its close is a local cleanup.
 */
function prepareDesktopProjectWindow(options: {
  readonly window: BrowserWindow;
  readonly windowId: string;
  readonly primary: boolean;
  readonly lifecycle: ReturnType<typeof createProjectWindowAuthorityLifecycle>;
  readonly closeAuthority: () => Promise<void>;
  readonly capability: string;
  readonly initialAuthorityInstanceId: string;
  readonly presentation: WindowPresentation;
  readonly serverUrl: string;
  readonly preparationCleanup: ReturnType<typeof createProjectWindowPreparationCleanup>;
  readonly worktree: WorktreePreview<BrowserWindow> | undefined;
  readonly rendererGeneration: number;
  readonly previewOrigin: string | null;
}) {
  const {
    window,
    windowId,
    primary,
    lifecycle,
    closeAuthority,
    capability,
    initialAuthorityInstanceId,
    presentation,
    serverUrl,
    preparationCleanup,
    worktree,
    rendererGeneration,
    previewOrigin,
  } = options;
  const contents = window.webContents;
  let active = false;
  installNativeEditingMenus(window);
  const picker = createProjectRootPicker<BrowserWindow>({
    brokerHeaders: desktopBrokerHeaders,
    dialog: {
      showOpenDialog: (owner, options) =>
        dialog.showOpenDialog(owner, { properties: [...options.properties] }),
    },
    resolveOwnedWindow: (sender) => {
      const owner = BrowserWindow.fromWebContents(sender as Electron.WebContents);
      return owner !== null && owner === window ? owner : undefined;
    },
    serverUrl,
    windowId,
  });
  const localPluginFolderPicker = createLocalPluginFolderPicker<BrowserWindow>({
    brokerHeaders: desktopBrokerHeaders,
    dialog: {
      showOpenDialog: (owner, options) =>
        dialog.showOpenDialog(owner, { properties: [...options.properties] }),
    },
    resolveOwnedWindow: (sender) => {
      const owner = BrowserWindow.fromWebContents(sender as Electron.WebContents);
      return owner !== null && owner === window ? owner : undefined;
    },
    serverUrl,
    windowId,
  });
  const runtimeBinaryPicker = createRuntimeBinaryPicker<BrowserWindow>({
    brokerHeaders: desktopBrokerHeaders,
    dialog: {
      showOpenDialog: (owner, options) =>
        dialog.showOpenDialog(owner, { properties: [...options.properties] }),
    },
    resolveOwnedWindow: (sender) => {
      const owner = BrowserWindow.fromWebContents(sender as Electron.WebContents);
      return owner !== null && owner === window ? owner : undefined;
    },
    serverUrl,
    windowId,
  });
  const supportBundleSaver = createSupportBundleSaver<BrowserWindow>({
    brokerHeaders: desktopBrokerHeaders,
    dialog: {
      showSaveDialog: async (owner, options) => {
        const chosen = await dialog.showSaveDialog(owner, {
          title: options.title,
          defaultPath: options.defaultPath,
          buttonLabel: options.buttonLabel,
          filters: [...options.filters],
          properties: [...options.properties],
        });
        return { canceled: chosen.canceled, filePath: chosen.filePath ?? "" };
      },
    },
    defaultDirectory: app.getPath("downloads"),
    resolveOwnedWindow: (sender) => {
      const owner = BrowserWindow.fromWebContents(sender as Electron.WebContents);
      return owner !== null && owner === window ? owner : undefined;
    },
    serverUrl,
  });
  const browserProofSaver = createBrowserProofSaver<BrowserWindow>({
    dialog: {
      showOpenDialog: async (owner, options) => {
        const chosen = await dialog.showOpenDialog(owner, {
          title: options.title,
          buttonLabel: options.buttonLabel,
          defaultPath: options.defaultPath,
          properties: [...options.properties],
        });
        return { canceled: chosen.canceled, filePaths: chosen.filePaths };
      },
    },
    defaultDirectory: app.getPath("downloads"),
    resolveOwnedWindow: (sender) => {
      const owner = BrowserWindow.fromWebContents(sender as Electron.WebContents);
      return owner !== null && owner === window ? owner : undefined;
    },
  });
  let resolvedMaterial: ResolvedSidebarMaterial = presentation.material;
  let resolvedWindowMaterial: WindowMaterial | null = presentation.windowMaterial;
  let resolvedGlassRefusal: GlassRefusal | null = presentation.glassRefusal;
  const controller = createWindowPresentationController({
    window: {
      applyWindowMaterial: (material) =>
        applyWindowMaterial(window, material, process.platform, windowGlass(writeDiagnostic)),
      publishResolvedMaterial: (material) => {
        resolvedMaterial = material;
        if (!window.webContents.isDestroyed()) {
          window.webContents.send(IPC_CHANNELS.resolvedMaterial, material);
        }
      },
      publishWindowMaterial: (material) => {
        resolvedWindowMaterial = material;
        if (!window.webContents.isDestroyed()) {
          window.webContents.send(IPC_CHANNELS.resolvedSidebarVibrancy, material);
        }
      },
      publishGlassRefusal: (refusal) => {
        resolvedGlassRefusal = refusal;
        if (!window.webContents.isDestroyed()) {
          window.webContents.send(IPC_CHANNELS.resolvedGlassRefusal, refusal);
        }
      },
    },
    nativeTheme,
    platform: process.platform,
    sidebarMaterial: INITIAL_SIDEBAR_MATERIAL_PREFERENCE,
    sidebarVibrancyMode: "off",
    compositionSupported:
      !previewOrigin && nativeMaterialSupported(process.platform, systemRelease()),
    nativeGlassAvailable: !previewOrigin && windowGlass(writeDiagnostic).available,
    performanceSafe: glassSafeAtStart(process.platform, powerMonitor),
    report: writeDiagnostic,
  });
  preparationCleanup.trackPresentationController(controller);
  preparationCleanup.trackThermalObserver(
    observeThermalPerformance({
      platform: process.platform,
      powerMonitor,
      report: writeDiagnostic,
      updatePerformanceSafe: (performanceSafe) => controller.update({ performanceSafe }),
    }),
  );

  const retire = () => {
    if (!active) return;
    active = false;
    retiredRenderers.add(contents);
    unregisterTrustedRendererRequestContext(window);
    desktopWindows.remove(window);
    menuBarOpenThreads.delete(window.id);
    forgetAttentionBadge(window.id);
    codeOperationApprovalViews?.closeWindow(windowId);
    browserExtensionPopupHost?.close(windowId);
    approvalPalettesByWindow.delete(windowId);
    void browserSurfaceHost?.closeOwnerContexts(windowId).catch(() => undefined);
    preparationCleanup.dispose();
    if (mainWindow === window) {
      mainWindow = undefined;
    }
  };
  const activate = () => {
    desktopWindows.register(window, {
      windowId,
      capability,
      rendererGeneration,
      previewOrigin,
      worktree,
      lifecycle,
      closeAuthority,
      retire,
      primary,
      picker,
      localPluginFolderPicker,
      runtimeBinaryPicker,
      supportBundleSaver,
      browserProofSaver,
      presentationController: controller,
      refreshAuthorityAfterHostRestart: createProjectWindowAuthorityRefresh(
        initialAuthorityInstanceId,
        (replacementHost) =>
          refreshDesktopProjectWindowAuthorityAfterHostRestart({
            host: replacementHost,
            lifecycle,
            window,
            windowId,
          }),
      ),
    });

    active = true;
    if (primary) {
      mainWindow = window;
    }
    if (worktree) {
      window.on("focus", () => {
        if (active) installApplicationMenu();
      });
      if (window.isFocused()) installApplicationMenu();
    }
  };
  installCanvasFrameGuards(canvasFrameGuardWebContents(window), {
    serverUrl: () => activeServerUrl,
  });
  closeCanvasPrototypesWith(canvasPrototypeOwnerContents(window), () => canvasPrototypeSurface);
  window.webContents.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => {
    if (!isMainFrame || isInPlace) return;
    menuBarOpenThreads.delete(window.id);
    updateHostTray();
  });
  // The renderer keeps its interaction marks inside its own process; the
  // opt-in trace also writes each one to its console so the host can put
  // renderer marks on the same stderr line stream as its own.
  if (primary && !previewOrigin && hostInteractionTraceEnabled()) {
    window.webContents.on("console-message", (_event, _level, message) => {
      const mark = readHostInteractionMark(message);
      if (mark !== undefined) {
        process.stderr.write(`${formatHostInteractionMark(mark)}\n`);
      }
    });
  }
  const publishWindowState = (): void => {
    window.webContents.send(IPC_CHANNELS.resolvedMaterial, resolvedMaterial);
    window.webContents.send(IPC_CHANNELS.resolvedSidebarVibrancy, resolvedWindowMaterial);
    window.webContents.send(IPC_CHANNELS.resolvedGlassRefusal, resolvedGlassRefusal);
    window.webContents.send(IPC_CHANNELS.windowFullScreen, window.isFullScreen());
    window.webContents.send(IPC_CHANNELS.windowActive, window.isFocused());
    while (primary && pendingDesktopDeepLinks.length > 0) {
      window.webContents.send(IPC_CHANNELS.desktopDeepLink, pendingDesktopDeepLinks.shift());
    }
  };
  window.webContents.on("did-finish-load", publishWindowState);

  if (!previewOrigin)
    contents.on("render-process-gone", (_event, details) => {
      if (!active) return;
      codeOperationApprovalViews?.closeWindow(windowId);
      browserExtensionPopupHost?.close(windowId);
      void Promise.all([
        browserSurfaceHost?.closeOwnerContexts(windowId),
        closeAuthority(),
      ]).finally(() => {
        if (!active) return;
        if (!primary) {
          if (!window.isDestroyed()) window.destroy();
          return;
        }
        void recoverWindowAfterRendererExit(details.reason, () => {
          if (!window.isDestroyed()) window.destroy();
        }).catch(handleFatalStartup);
      });
    });
  reportWindowFullScreen(window);
  reportWindowActive(window);
  // A second close event during the bounded state flush must not start
  // another one.
  let windowCloseFlush = false;
  window.on("close", (event) => {
    if (quitPrepared) return;
    if (primary) event.preventDefault();
    // An internal exit — updater restart or OS shutdown — never asks
    // about Files and never waits behind a question already standing.
    const bypassFiles = quittingForNativeUpdate || systemShuttingDown();
    if (!bypassFiles && !preparingQuit && !retainedHostMayClose(window) && worktree?.busy) {
      event.preventDefault();
      return;
    }
    const closeDirectly = () => {
      if (!primary || windowCloseFlush) return;
      windowCloseFlush = true;
      void saveWindowStateWithoutBlocking({
        flushWindowState,
        log: logQuitProblem,
      }).finally(() => {
        windowCloseFlush = false;
        if (window.isDestroyed()) return;
        // A released approval closes nothing: only a still-held one or a
        // noninteractive shutdown may end the window after the flush.
        // `preparingQuit` alone cannot stand in for consent while an
        // interactive quit still holds uncommitted approvals — the flush
        // finishing before the confirmation must not destroy the window.
        if (
          filesClose.holds(window) ||
          quitPrepared ||
          retainedHostMayClose(window) ||
          bypassFiles ||
          (preparingQuit && (interactiveQuitWindows === undefined || quitAccepted))
        )
          window.destroy();
      });
    };
    // While a Quit preflight owns the close question — or holds the
    // approvals the quit has not yet committed — a manual close may not
    // consume them. This stands ahead of the noninteractive bypass: the
    // same `preparingQuit` covers both an interactive quit's pending
    // confirmation and a shutdown that never asked.
    if (
      !bypassFiles &&
      (filesClose.preflighting() ||
        (interactiveQuitWindows !== undefined && !quitAccepted && !retainedHostMayClose(window)))
    ) {
      event.preventDefault();
      return;
    }
    // Noninteractive shutdown never waits on a Files answer.
    if (bypassFiles || preparingQuit || retainedHostMayClose(window)) {
      closeDirectly();
      return;
    }
    // An approved Files close keeps the window's old finish: the bounded
    // state flush, then destroy.
    if (filesClose.holds(window)) {
      closeDirectly();
      return;
    }
    event.preventDefault();
    void filesClose.prepare(window).then((allowed) => {
      if (allowed && filesClose.holds(window) && !window.isDestroyed()) window.close();
    });
  });

  window.once("closed", () => {
    preparationCleanup.dispose();
    if (!active) return;
    worktree?.closed(window);
    retire();
    if (primary) {
      void closeAuthority();
      hostLifecycle.onLastWindowClosed();
    } else {
      void closeAuthority().finally(() => secondaryWindowLifecycles.delete(lifecycle));
    }
  });
  filesClose.install(window);
  windowAsk.install(window);
  installIpcHandlers();
  return { activate, publishWindowState };
}

async function openSecondaryProjectWindow(target: ProjectWindowTarget): Promise<void> {
  const stillRequested = desktopClientLifetime.localWindowAdmission();
  if (!stillRequested()) return;
  // Its preload asks, as every window's does; it is answered at once, because
  // this window is registered before it is built.
  installWindowStartupAnswer();
  const serverUrl = activeServerUrl;
  const initialAuthorityInstanceId = serverInstanceId;
  if (serverUrl === undefined || initialAuthorityInstanceId === undefined) {
    throw new Error("Octant Project window handoff is unavailable.");
  }
  const windowId = randomUUID();
  const presentation = resolveWindowPresentation({
    platform: process.platform,
    sidebarMaterial: INITIAL_SIDEBAR_MATERIAL_PREFERENCE,
    sidebarVibrancyMode: "off",
    compositionSupported: nativeMaterialSupported(process.platform, systemRelease()),
    nativeGlassAvailable: windowGlass(writeDiagnostic).available,
    performanceSafe: glassSafeAtStart(process.platform, powerMonitor),
    prefersReducedTransparency: nativeTheme.prefersReducedTransparency,
    highContrast: nativeTheme.shouldUseHighContrastColors,
  });
  const displays = screen.getAllDisplays();
  const baseState = centeredNativeWindowState(
    displays.map(({ workArea }) => workArea),
    windowId,
  );
  const referenceWindow = BrowserWindow.getFocusedWindow() ?? mainWindow;
  const bounds = (() => {
    if (
      referenceWindow === undefined ||
      referenceWindow === null ||
      referenceWindow.isDestroyed()
    ) {
      return baseState.bounds;
    }
    const refBounds = referenceWindow.getBounds();
    const display = screen.getDisplayMatching(refBounds);
    const workArea = display.workArea;
    const width = Math.min(baseState.bounds.width, workArea.width);
    const height = Math.min(baseState.bounds.height, workArea.height);
    const cascadeStep = 28;
    const maxX = workArea.x + Math.max(0, workArea.width - width);
    const maxY = workArea.y + Math.max(0, workArea.height - height);
    const x = Math.min(Math.max(workArea.x, refBounds.x + cascadeStep), maxX);
    const y = Math.min(Math.max(workArea.y, refBounds.y + cascadeStep), maxY);
    return { x, y, width, height };
  })();
  const state = { ...baseState, bounds };
  const lifecycle = createProjectWindowAuthorityLifecycle();
  secondaryWindowLifecycles.add(lifecycle);
  const preparationCleanup = createProjectWindowPreparationCleanup();
  let windowCapability: string | undefined;
  let rendererIdentity: string | undefined;
  try {
    await lifecycle.open({
      register: async () => {
        const authority = await createProjectWindowAuthority({
          desktopBridgeSecret,
          serverUrl,
          windowId,
          appQuitting: appIsQuitting,
        });
        rendererIdentity = authority.rendererIdentity;
        return authority;
      },
      construct: (capability) => {
        // A quit already committed fences a window admitted before the last
        // Files check ran: its renderer was never asked.
        if (!stillRequested() || quitAccepted || quitPrepared)
          throw new Error("Octant replaced this local window request.");
        windowCapability = capability;
        const window = new BrowserWindow(
          createMainBrowserWindowOptions({
            bounds: state.bounds,
            capability,
            windowId,
            initialProjectId: target.projectId,
            ...(target.kind === "project-thread"
              ? { initialThreadMode: target.mode, initialThreadId: target.threadId }
              : {}),
            ...nightlyWindowIdentity,
            preloadPath: resolve(dirname(fileURLToPath(import.meta.url)), DESKTOP_PRELOAD_FILENAME),
            browserWindow: presentation.browserWindow,
          }),
        );
        protectWindowTitle(window);
        if (rendererIdentity !== undefined) {
          registerTrustedRendererRequestContext(window, {
            serverUrl,
            rendererIdentity,
            ...(process.env.OCTANT_WEB_URL === undefined
              ? {}
              : { developmentUrl: process.env.OCTANT_WEB_URL }),
          });
        }
        return window;
      },
      prepare: (window, closeAuthority) => {
        if (windowCapability === undefined)
          throw new Error("Octant Project window capability is unavailable.");
        installRendererNavigationGuards(
          rendererNavigationWebContents(window),
          rendererNavigationPolicyOptions(),
        );
        const prepared = prepareDesktopProjectWindow({
          window,
          windowId,
          primary: false,
          lifecycle,
          closeAuthority,
          capability: windowCapability,
          initialAuthorityInstanceId,
          presentation,
          serverUrl,
          preparationCleanup,
          worktree: createWorktreePreview(window),
          rendererGeneration: 0,
          previewOrigin: null,
        });
        prepared.activate();
        window.once("ready-to-show", () => {
          markHostInteraction("native-window", "ready-to-show");
          window.show();
        });
      },
      load: async (window) => {
        const developmentUrl = process.env.OCTANT_WEB_URL;
        if (developmentUrl) {
          await window.loadURL(prepareDevelopmentRendererUrl(developmentUrl, windowId, serverUrl));
        } else {
          await window.loadFile(resolve(repositoryRoot(), "apps/web/dist/index.html"), {
            query: preparePackagedRendererQuery(serverUrl),
          });
        }
      },
      dispose: (window) => {
        unregisterTrustedRendererRequestContext(window);
        desktopWindows.remove(window);
        preparationCleanup.dispose();
        if (!window.isDestroyed()) window.destroy();
      },
    });
  } catch (error) {
    secondaryWindowLifecycles.delete(lifecycle);
    if (stillRequested()) throw error;
  }
}

/** The thread each trusted window last reported showing; `undefined` when none. */
const menuBarOpenThreads = new Map<
  number,
  {
    readonly thread: MenuBarOpenThread | undefined;
    readonly navigator: MenuBarNavigatorStatus | undefined;
  }
>();
const menuBarFleet = new MenuBarFleet();
let menuBarFleetInstanceId: string | undefined;
/** A row picked while no window could open it yet; the next ready main window takes it. */
type MenuBarSelection = MenuBarTask | "start-new-agent";
let pendingMenuBarOpen: MenuBarSelection | undefined;
let navigatorPanelRequest: { readonly owner: BrowserWindow; readonly expires: number } | undefined;
const menuBarFleetReader = createMenuBarFleetReader({
  register: (host) =>
    createProjectWindowAuthority({
      desktopBridgeSecret,
      serverUrl: host.url,
      windowId: randomUUID(),
    }),
  fetch: (input, init) => globalThis.fetch(input, init),
});

function watchedMenuBarThreads(): ReadonlyArray<MenuBarOpenThread> {
  const watched: MenuBarOpenThread[] = [];
  for (const [windowId, { thread }] of menuBarOpenThreads) {
    const window = BrowserWindow.fromId(windowId);
    if (thread !== undefined && window !== null && !window.isDestroyed() && window.isFocused()) {
      watched.push(thread);
    }
  }
  return watched;
}

async function refreshMenuBarFleet(host: { readonly url: string; readonly instanceId: string }) {
  if (menuBarFleetInstanceId !== host.instanceId) {
    if (menuBarFleetInstanceId !== undefined) menuBarFleet.clear();
    menuBarFleetInstanceId = host.instanceId;
  }
  const activity = await menuBarFleetReader.read(host);
  // A failed read says nothing about which threads finished, so it changes nothing.
  if (activity === undefined || menuBarFleetInstanceId !== host.instanceId) return;
  menuBarFleet.observe(activity, watchedMenuBarThreads());
}

function isQuickNavigator(task: MenuBarSelection | undefined): boolean {
  return (
    typeof task === "object" && "destination" in task && task.destination === "quick-navigator"
  );
}

function revealMenuWindow(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function sendMenuBarOpen(window: BrowserWindow, task: MenuBarSelection): void {
  if (isQuickNavigator(task)) {
    // The originating workspace draws the panel without coming to the front.
    navigatorPanelRequest = { owner: window, expires: Date.now() + 5_000 };
  } else {
    navigatorPanelRequest = undefined;
    revealMenuWindow(window);
  }
  if (task === "start-new-agent") window.webContents.send(IPC_CHANNELS.startNewAgent);
  else window.webContents.send(IPC_CHANNELS.menuBarTask, task);
}

async function openMenuBarTask(
  task: MenuBarSelection,
  offerWindowId?: string,
): Promise<"opened" | "queued" | "offer-window-unavailable"> {
  if (offerWindowId !== undefined) {
    return openMenuBarOffer(
      offerWindowId,
      desktopWindows.active(),
      (window) => menuBarOpenThreads.has(window.id),
      (window) => sendMenuBarOpen(window, task),
    );
  }
  if (task !== "start-new-agent" && "threadId" in task) {
    menuBarFleet.looked(task);
    updateHostTray();
  }
  const ready =
    mainWindow !== undefined && !mainWindow.isDestroyed() && menuBarOpenThreads.has(mainWindow.id)
      ? mainWindow
      : undefined;
  if (ready !== undefined) {
    sendMenuBarOpen(ready, task);
    return "opened";
  }
  // No window can take it yet: open one, and hand it the thread once its
  // renderer reports it is ready to open threads.
  pendingMenuBarOpen = task;
  try {
    await ensureMenuWindow();
  } catch (error) {
    if (pendingMenuBarOpen === task) pendingMenuBarOpen = undefined;
    throw error;
  }
  if (!isQuickNavigator(task) && mainWindow !== undefined) revealMenuWindow(mainWindow);
  return "queued";
}

function updateHostTray(): void {
  if (hostTray === undefined) return;
  const snapshot = hostLifecycle.snapshot();
  const fleet = snapshot.state === "stopped" ? [] : menuBarFleet.threads();
  const navigatorStatus = mainWindow && menuBarOpenThreads.get(mainWindow.id)?.navigator;
  const items = buildMenuBarItems(
    snapshot,
    fleet,
    undefined,
    menuBarFleet.recents(),
    Date.now(),
    navigatorStatus,
  );
  const toTemplate = (item: (typeof items)[number]): MenuItemConstructorOptions => {
    if (item.id === "separator") return { type: "separator" };
    if (process.platform === "darwin" && (item.id === "activity" || item.id === "status")) {
      return { type: "header", label: item.label };
    }
    const thread = item.thread;
    if (thread !== undefined)
      return {
        label: item.label,
        enabled: item.enabled,
        ...(item.toolTip === undefined ? {} : { toolTip: item.toolTip }),
        click: () => {
          void openMenuBarTask(
            { mode: thread.mode, threadId: thread.threadId },
            thread.state === "needs-you" ? thread.offerWindowId : undefined,
          )
            .then((result) => {
              if (result === "offer-window-unavailable")
                showHostNotice(
                  "Octant could not open that thread",
                  "The window that raised this offer is no longer available.",
                );
            })
            .catch(() => {
              showHostNotice(
                "Octant could not open that thread",
                "Open Octant and choose the thread from the sidebar.",
              );
            });
        },
      };
    return {
      label: item.label,
      enabled: item.enabled,
      ...(process.platform === "darwin" && item.id === "navigator"
        ? {
            icon: nativeImage.createMenuSymbol(
              navigatorStatus === "unread" || navigatorStatus === "needs-you"
                ? "bubble.left.fill"
                : "bubble.left",
            ),
          }
        : {}),
      ...(item.submenu === undefined
        ? { click: () => void runMenuBarAction(item.id) }
        : { submenu: item.submenu.map(toTemplate) }),
    };
  };
  const { toolTip, title } = menuBarIndicator(snapshot, fleet);
  const signature = JSON.stringify({ items, toolTip, title });
  if (signature === lastHostTraySignature) return;
  lastHostTraySignature = signature;
  const template = items.map(toTemplate);
  hostTray.setContextMenu(Menu.buildFromTemplate(template));
  hostTray.setToolTip(toolTip);
  if (process.platform === "darwin") hostTray.setTitle(title);
}

function ensureHostTray(): void {
  const snapshot = hostLifecycle.snapshot();
  if (!shouldPresentHostTray(process.platform, snapshot.state)) return;
  if (hostTray === undefined) {
    const icon = hostTrayIconFileName(process.platform, applicationIdentity.flavor);
    const iconPath = resolve(repositoryRoot(), "apps/desktop/resources", icon);
    hostTray = new Tray(createHostTrayImage(nativeImage, iconPath, process.platform));
    if (process.platform === "win32") {
      hostTray.on("click", () => void runMenuBarAction("open-app"));
    } else {
      hostTray.on("click", () => hostTray?.popUpContextMenu());
    }
  }
  updateHostTray();
  if (hostStatusPoll === undefined) {
    // The tray is often the only visible surface, so it cannot stop probing
    // when every window is closed. Probe every 5 s while a window is visible,
    // and every 15 s when the app is only in the menu bar.
    let idleTicks = 0;
    let probing = false;
    hostStatusPoll = setInterval(() => {
      const visible = BrowserWindow.getAllWindows().some((window) => window.isVisible());
      if (visible) {
        idleTicks = 0;
      } else {
        idleTicks += 1;
        if (idleTicks % 3 !== 0) return;
      }
      if (probing) return;
      probing = true;
      void refreshHostActivity().finally(() => {
        probing = false;
      });
    }, 5_000);
    hostStatusPoll.unref?.();
  }
}

function destroyHostTray(): void {
  if (hostStatusPoll !== undefined) {
    clearInterval(hostStatusPoll);
    hostStatusPoll = undefined;
  }
  hostTray?.destroy();
  hostTray = undefined;
  lastHostTraySignature = undefined;
  menuBarFleet.clear();
  menuBarFleetInstanceId = undefined;
  pendingMenuBarOpen = undefined;
  navigatorPanelRequest = undefined;
  void menuBarFleetReader.revoke();
}

async function refreshHostActivity(): Promise<void> {
  let snapshot = hostLifecycle.snapshot();
  if (snapshot.url === undefined || snapshot.state === "stopped") return;
  let probe = await probeLocalHost({ url: snapshot.url });
  if (
    snapshot.ownership === "managed" &&
    (probe === undefined || probe.instanceId !== snapshot.instanceId)
  ) {
    const replacement = await hostLifecycle.reattachManagedHost();
    if (replacement !== undefined) {
      activeServerUrl = replacement.url;
      serverInstanceId = replacement.instanceId;
      snapshot = hostLifecycle.snapshot();
      probe = await probeLocalHost({ url: replacement.url });
    }
  }
  if (probe === undefined || probe.instanceId !== snapshot.instanceId) {
    keepAwakeController?.hostStopped();
    hostLifecycle.setActivity({
      activeAgentCount: 0,
      attentionRequired: true,
      activityUnconfirmed: true,
    });
    updateHostTray();
    return;
  }
  if (
    snapshot.url === undefined ||
    snapshot.instanceId === undefined ||
    snapshot.ownership === undefined
  ) {
    hostLifecycle.setActivity({
      activeAgentCount: 0,
      attentionRequired: true,
      activityUnconfirmed: true,
    });
    updateHostTray();
    return;
  }
  try {
    await refreshDesktopWindowAuthorities({
      url: snapshot.url,
      instanceId: snapshot.instanceId,
      ownership: snapshot.ownership,
    });
  } catch {
    hostLifecycle.setActivity({
      activeAgentCount: 0,
      attentionRequired: true,
      activityUnconfirmed: true,
    });
    updateHostTray();
    return;
  }
  hostLifecycle.setActivity({
    activeAgentCount: probe.activeAgentCount ?? 0,
    attentionRequired: probe.attentionRequired ?? false,
    ...(probe.attentionReason === undefined ? {} : { attentionReason: probe.attentionReason }),
  });
  // Only a present menu bar reads the roster; window startup never waits on it.
  if (hostTray !== undefined) {
    await refreshMenuBarFleet({ url: snapshot.url, instanceId: snapshot.instanceId });
  }
  updateHostTray();
}

async function openLocalWebApp(): Promise<void> {
  const snapshot = hostLifecycle.snapshot();
  if (snapshot.url === undefined || snapshot.state === "stopped") {
    throw new Error("Octant local web app is unavailable while the host is stopped.");
  }
  await shell.openExternal(
    await createBrowserLaunchLink({ hostUrl: snapshot.url, desktopBridgeSecret }),
  );
}

async function startHostFromMenu(): Promise<void> {
  const admission = await hostLifecycle.ensureRunning();
  if (admission.status === "closing") return;
  const host = admission.host;
  activeServerUrl = host.url;
  serverInstanceId = host.instanceId;
  if (host.ownership === "desktop-owned") {
    await writeDesktopBridgeProjection();
  }
  ensureHostTray();
  ensureKeepAwake();
  ensureDesktopRemoteUpdate();
  await refreshHostActivity();
}

async function stopHostFromMenu(): Promise<void> {
  const snapshot = hostLifecycle.snapshot();
  if (snapshot.ownership !== "desktop-owned") {
    throw new Error("Octant cannot stop a separately managed host.");
  }
  keepAwakeController?.hostStopped();
  desktopRemoteUpdateController?.hostStopped();
  await hostLifecycle.stop();
  updateHostTray();
}

async function restartHostFromMenu(): Promise<void> {
  const admission = await restartDesktopHost();
  if (admission.status === "closing") return;
  const host = admission.host;
  activeServerUrl = host.url;
  serverInstanceId = host.instanceId;
  await writeDesktopBridgeProjection();
  ensureHostTray();
  ensureKeepAwake();
  ensureDesktopRemoteUpdate();
  await refreshHostActivity();
}

async function runMenuBarAction(
  action: ReturnType<typeof buildMenuBarItems>[number]["id"],
): Promise<void> {
  try {
    if (action === "open-app") {
      await ensureMenuWindow();
      mainWindow?.show();
      mainWindow?.focus();
    } else if (action === "navigator") {
      await openMenuBarTask({
        destination: process.platform === "darwin" ? "quick-navigator" : "navigator",
      });
    } else if (action === "inbox" || action === "search-threads" || action === "providers") {
      await openMenuBarTask({ destination: action });
    } else if (action === "open-web") {
      await openLocalWebApp();
    } else if (action === "start-new-agent") {
      await openMenuBarTask(action);
    } else if (action === "start-host") {
      await startHostFromMenu();
    } else if (action === "stop-host") {
      await stopHostFromMenu();
    } else if (action === "restart-host") {
      await restartHostFromMenu();
    } else if (action === "diagnostics") {
      // Opening a new Project window would itself require the host to answer.
      const diagnosticsOptions = {
        type: "info" as const,
        title: "Octant host diagnostics",
        message: formatRedactedHostDiagnostics(hostLifecycle.snapshot()),
      };
      if (mainWindow !== undefined && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
        await dialog.showMessageBox(mainWindow, diagnosticsOptions);
      } else {
        showNoticeWithoutBlocking(undefined, diagnosticsOptions.title, diagnosticsOptions.message);
      }
    } else if (action === "fully-quit") {
      requestInteractiveQuit();
    }
  } catch {
    showHostNotice(
      "Octant host action unavailable",
      "The selected host action was not authorized or could not be completed.",
    );
  }
}

export function resolveConfiguredServerPort(
  environment: Readonly<Record<string, string | undefined>> = process.env,
  defaultPort = 13_773,
): number {
  const value = environment.OCTANT_SERVER_PORT;
  if (value === undefined) return defaultPort;
  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error("OCTANT_SERVER_PORT must be an integer between 1 and 65535");
  }
  return port;
}

let hostIdentitySigningService: HostIdentitySigningService | undefined;
const HOST_IDENTITY_FINGERPRINT_PATH = "/api/desktop/private-listener/host-identity-fingerprint";

/**
 * Resolve a private listener control service bound to the owning window's
 * capability. The service drives the server-owned dual-listener lifecycle over
 * the loopback bridge; it never echoes endpoint facts through a stub.
 * A missing managed server URL fails closed as `unavailable`.
 */
function resolvePrivateListenerControlService(event: unknown): PrivateListenerControlService {
  const context = ownedWindowContext(event as IpcMainInvokeEvent);
  if (activeServerUrl === undefined) {
    throw new PrivateListenerControlFailure("unavailable");
  }
  return createPrivateListenerControlService({
    runtime: createPrivateListenerHostRuntime({
      serverUrl: activeServerUrl,
      desktopBridgeSecret,
      windowCapability: context.capability,
      fetch: globalThis.fetch,
    }),
  });
}

function getHostIdentitySigningService(): HostIdentitySigningService {
  hostIdentitySigningService ??= makeHostIdentitySigningService(
    resolveDesktopNativeHelperPath(
      {
        packaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        moduleUrl: import.meta.url,
      },
      process.platform === "win32" ? WINDOWS_CREDENTIAL_HELPER_FILENAME : KEYCHAIN_HELPER_FILENAME,
    ),
    {
      ...(process.platform === "win32" ? { platform: "win32" as const } : {}),
      storeScope: desktopHostId,
      serviceFamily: desktopKeychainServiceFamily,
      expectedLegacyFingerprint: readPersistedHostIdentityFingerprint,
    },
  );
  return hostIdentitySigningService;
}

/**
 * Reads the selected store's public host-key fingerprint through the
 * authenticated local server, keeping SQLite ownership and recovery decisions
 * on the server. The native helper uses this value only as migration proof;
 * private key material never crosses this boundary.
 */
async function readPersistedHostIdentityFingerprint(): Promise<string | undefined> {
  if (activeServerUrl === undefined) {
    throw new HostIdentitySigningFailure("unavailable");
  }
  let response: Response;
  try {
    response = await fetch(new URL(HOST_IDENTITY_FINGERPRINT_PATH, activeServerUrl), {
      method: "GET",
      redirect: "error",
      headers: { "x-octant-desktop-secret": desktopBridgeSecret },
    });
  } catch {
    throw new HostIdentitySigningFailure("unavailable");
  }
  if (!response.ok) throw new HostIdentitySigningFailure("unavailable");

  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new HostIdentitySigningFailure("unavailable");
  }
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== 1 ||
    !Object.hasOwn(value, "fingerprint")
  ) {
    throw new HostIdentitySigningFailure("unavailable");
  }
  const fingerprint = (value as { readonly fingerprint: unknown }).fingerprint;
  if (fingerprint === null) return undefined;
  if (typeof fingerprint !== "string" || !/^[0-9a-f]{64}$/.test(fingerprint)) {
    throw new HostIdentitySigningFailure("unavailable");
  }
  return fingerprint;
}

/**
 * Each Octant window reports the threads waiting on the user for this host;
 * windows share the same host state, so the dock badge uses the maximum count
 * rather than summing duplicate counts across open windows.
 */
const attentionBadgeCounts = new Map<number, number>();
/** Retain live Notification instances until clicked or closed so GC cannot drop handlers. */
const activeAttentionNotifications = new Set<Notification>();

function applyAttentionBadge(): void {
  let maxCount = 0;
  for (const count of attentionBadgeCounts.values()) {
    if (count > maxCount) maxCount = count;
  }
  app.dock?.setBadge(attentionBadgeLabel(maxCount));
}

function forgetAttentionBadge(windowId: number): void {
  menuBarOpenThreads.delete(windowId);
  updateHostTray();
  if (!attentionBadgeCounts.delete(windowId)) return;
  applyAttentionBadge();
}

function hubAdministrationRuntimeFor(event: unknown): HubAdministrationControlRuntime {
  const context = ownedWindowContext(event as IpcMainInvokeEvent);
  if (activeServerUrl === undefined) {
    throw new HubAdministrationControlFailure("Octant could not reach this computer’s settings.");
  }
  return {
    serverUrl: activeServerUrl,
    desktopBridgeSecret,
    windowCapability: context.capability,
    fetch: globalThis.fetch,
  };
}

function installUpdateControls(authorize: (event: IpcMainInvokeEvent) => void) {
  ipcMain.handle(IPC_CHANNELS.appUpdateState, (event) => {
    authorize(event);
    return appUpdates().state();
  });
  ipcMain.handle(IPC_CHANNELS.appUpdateCheck, async (event) => {
    authorize(event);
    return await appUpdates().check();
  });
  ipcMain.handle(IPC_CHANNELS.appUpdateDownload, async (event) => {
    authorize(event);
    return await appUpdates().download();
  });
  ipcMain.handle(IPC_CHANNELS.appUpdateInstall, async (event) => {
    authorize(event);
    if (pairedClient) {
      // Relaunch closes only this client. Check its unsaved files without
      // probing or stopping any of the computers it can reach.
      const window = pairedWindow;
      if (
        !window ||
        appUpdates().state().status !== "ready" ||
        filesClose.holds(window) ||
        !(await filesClose.prepare(window))
      )
        return { kind: "not-ready" };
      let installing = false;
      try {
        authorize(event);
        if (!filesClose.holds(window)) return { kind: "not-ready" };
        const result = await appUpdates().install({
          activeAgentCount: 0,
          activityUnconfirmed: false,
        });
        installing = result.kind === "installing";
        return result;
      } finally {
        if (!installing) filesClose.release(window);
      }
    }
    // Read freshly here rather than taken from the renderer or a cached poll:
    // this is the same activity the quit guard trusts to decide whether
    // stopping would interrupt something, and a second notion of "busy" would
    // disagree with it exactly when it mattered. `workInFlight` is that shared
    // reading; the host's `attentionRequired` is not, because a provider that
    // only needs sign-in sets it with nothing running.
    const release = acquireBundledMaintenance(event);
    if (!release) return { kind: "not-ready" };
    let installing = false;
    try {
      const result = await appUpdates().install(
        await workInFlight({
          refreshActivity: refreshHostActivity,
          snapshot: hostLifecycle.snapshot,
        }),
      );
      installing = result.kind === "installing";
      return result;
    } finally {
      if (!installing) release();
    }
  });
  ipcMain.handle(IPC_CHANNELS.appUpdateAutomatic, (event, value: unknown) => {
    authorize(event);
    if (typeof value !== "boolean") throw new Error("Octant rejected an invalid update setting.");
    if (
      pairedClient ||
      (applicationIdentity.flavor === "stable" && !localEnvironment(desktopDataDirectory))
    ) {
      pairedUpdatePreferences(desktopDataDirectory, {
        ring: appUpdates().state().ring,
        automaticChecks: value,
      });
    }
    return appUpdates().setAutomaticChecks(value);
  });
  ipcMain.handle(IPC_CHANNELS.appUpdateRing, (event, value: unknown) => {
    authorize(event);
    // Checked against the known rings rather than passed through: the ring
    // becomes a path segment in the feed address, so an unchecked string from
    // the renderer would be choosing where the host makes its next request.
    if (!isAppReleaseRing(value)) throw new Error("Octant rejected an unknown release ring.");
    if (
      (value === "stable" || value === "candidate") &&
      (pairedClient ||
        (applicationIdentity.flavor === "stable" && !localEnvironment(desktopDataDirectory)))
    ) {
      pairedUpdatePreferences(desktopDataDirectory, {
        ring: value,
        automaticChecks: appUpdates().state().automaticChecks,
      });
    }
    return appUpdates().setRing(value);
  });
}

function installComputerControls(authorize: (event: IpcMainInvokeEvent) => void) {
  installUpdateControls(authorize);
  if (applicationIdentity.flavor === "stable") {
    ipcMain.handle(IPC_CHANNELS.localEnvironment, (event, value: unknown) => {
      authorize(event);
      if (value === false && !pairedClient)
        pairedUpdatePreferences(desktopDataDirectory, appUpdates().state());
      return localEnvironment(desktopDataDirectory, value);
    });
  }
  const browserStreams = new PairedBrowserStreams();
  ipcMain.handle(IPC_CHANNELS.pairedBrowserChunk, (event, id: unknown, cancel: unknown) => {
    authorize(event);
    return browserStreams.next(event.sender, id, cancel);
  });
  installPairedComputerIpcHandlers({
    openBrowserStream: (event, body, current) =>
      browserStreams.open((event as IpcMainInvokeEvent).sender, body, current),
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    resolveOwnedWindow: (event) => authorize(event as IpcMainInvokeEvent),
    pins: pairedComputerPins,
    serverPages: { forgetListener: (origin) => remoteServerPages().forgetListener(origin) },
    webBuildVersion: app.getVersion(),
    hubAdministration: hubAdministrationRuntimeFor,
    relaySigning: {
      broker: new PairedComputerRelaySigning<WebContents>({
        send: (contents, request) => {
          if (!contents.isDestroyed()) contents.send(IPC_CHANNELS.pairedComputerRelaySign, request);
        },
        newId: () => randomUUID(),
      }),
      windowOf: (event) => (event as IpcMainInvokeEvent).sender,
    },
  });
}

function installIpcHandlers(): void {
  if (handlersInstalled) return;
  handlersInstalled = true;
  if (worktreeEntry)
    ipcMain.handle(IPC_CHANNELS.worktreeFrontendReady, (event) => {
      const current = ownedTopLevelWindowContext(event);
      current.worktree?.ready(current.window);
    });
  ipcMain.handle(IPC_CHANNELS.downloadThreadVideoArchive, (event, ticket: unknown) => {
    const { window, previewOrigin } = ownedTopLevelWindowContext(event);
    if (previewOrigin && !worktreeOwner(window)) return false;
    // A preview cannot initiate downloads. Main redeems only the single-use
    // archive ticket on the fixed host path, in a session with no renderer.
    const download = previewOrigin
      ? session.fromPartition("octant-worktree-archive", { cache: false })
      : window.webContents;
    return startThreadVideoArchiveDownload(download, activeServerUrl, ticket);
  });
  installCodeOperationApprovalViews();
  installProviderCredentialIpcHandlers({
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    resolveOwnedWindow: (event) => void ownedWindowContext(event as IpcMainInvokeEvent),
    store: lazyCredentialStore(),
  });
  installPrivateListenerIpcHandlers({
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    resolveOwnedWindow: (event) => void ownedWindowContext(event as IpcMainInvokeEvent),
    resolveService: (event) => resolvePrivateListenerControlService(event),
  });
  installRemoteDeviceIpcHandlers({
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    resolveOwnedWindow: (event) => void ownedWindowContext(event as IpcMainInvokeEvent),
    resolveService: (event) => {
      const context = ownedWindowContext(event as IpcMainInvokeEvent);
      if (activeServerUrl === undefined) {
        throw new RemoteDeviceControlFailure("unavailable");
      }
      return createRemoteDeviceControlService({
        runtime: createRemoteDeviceControlHttpRuntime({
          serverUrl: activeServerUrl,
          desktopBridgeSecret,
          windowCapability: context.capability,
          fetch: globalThis.fetch,
        }),
      });
    },
  });
  installShutdownIpcHandlers({
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    resolveOwnedWindow: (event) => void ownedWindowContext(event as IpcMainInvokeEvent),
    onRequestQuit: requestInteractiveQuit,
  });
  installHubAdministrationIpcHandlers({
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    runtimeFor: hubAdministrationRuntimeFor,
  });
  installAgentAccessIpcHandlers({
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    runtimeFor: (event) => {
      const context = ownedWindowContext(event as IpcMainInvokeEvent);
      if (activeServerUrl === undefined) {
        throw new AgentAccessControlFailure("Octant agent access is unavailable.");
      }
      return {
        serverUrl: activeServerUrl,
        desktopBridgeSecret,
        windowCapability: context.capability,
        fetch: globalThis.fetch,
      };
    },
  });
  installProviderDeviceSignInIpcHandlers({
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    runtimeFor: (event) => {
      const context = ownedWindowContext(event as IpcMainInvokeEvent);
      if (activeServerUrl === undefined) {
        throw new ProviderDeviceSignInFailure("Octant sign-in with a code is unavailable.");
      }
      return {
        serverUrl: activeServerUrl,
        desktopBridgeSecret,
        windowCapability: context.capability,
        fetch: globalThis.fetch,
      };
    },
  });
  installHostIdentityIpcHandlers({
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    resolveOwnedWindow: (event) => void ownedWindowContext(event as IpcMainInvokeEvent),
    service: getHostIdentitySigningService(),
  });
  installComputerControls((event) => void ownedTopLevelWindowContext(event));
  installNativeMenuIpcHandlers({
    handle: (channel, handler) => ipcMain.handle(channel, handler),
    resolveOwnedTopLevelWindow: (event) =>
      ownedTopLevelWindowContext(event as IpcMainInvokeEvent).window,
    popup: popupNativeMenu,
  });
  ipcMain.handle(IPC_CHANNELS.filesCloseReply, (event, payload: unknown) =>
    filesClose.reply(ownedTopLevelWindowContext(event).window, payload),
  );
  ipcMain.handle(IPC_CHANNELS.windowAskReply, (event, payload: unknown) =>
    windowAsk.reply(ownedTopLevelWindowContext(event).window, payload),
  );
  ipcMain.handle(IPC_CHANNELS.showMenuBarWindow, (event) => {
    const { window } = ownedTopLevelWindowContext(event);
    if (navigatorPanelRequest?.owner === window) navigatorPanelRequest = undefined;
    revealMenuWindow(window);
  });
  ipcMain.handle(
    IPC_CHANNELS.menuBarOpenThread,
    (event, value: unknown, recent?: unknown, status?: unknown) => {
      const { window } = ownedTopLevelWindowContext(event);
      const thread = decodeMenuBarOpenThread(value);
      const navigator = status === undefined ? undefined : decodeMenuBarNavigatorStatus(status);
      if (recent !== undefined) {
        menuBarFleet.reportRecents(window.id, window.isFocused(), decodeMenuBarRecents(recent));
      }
      menuBarOpenThreads.set(window.id, { thread, navigator });
      if (thread !== undefined && window.isFocused()) menuBarFleet.looked(thread);
      // The first report from the main window means its renderer can open a
      // thread, so a row picked while it was still loading goes to it now.
      const pending = pendingMenuBarOpen;
      if (pending !== undefined && window === mainWindow) {
        pendingMenuBarOpen = undefined;
        sendMenuBarOpen(window, pending);
      }
      updateHostTray();
    },
  );
  ipcMain.handle(IPC_CHANNELS.attentionNotify, (event, request: unknown) => {
    const window = ownedWindow(event);
    // A focused window is already showing the thread, so a banner would only
    // repeat what the user is looking at.
    if (window.isFocused() || !Notification.isSupported()) return;
    const presentation = attentionNotificationPresentation(
      decodeAttentionNotificationRequest(request),
    );
    const notification = new Notification({
      title: presentation.title,
      body: presentation.body,
      silent: presentation.silent,
    });
    activeAttentionNotifications.add(notification);
    const release = () => activeAttentionNotifications.delete(notification);
    notification.once("close", release);
    notification.on("click", () => {
      release();
      if (window.isDestroyed()) return;
      if (process.platform === "darwin") app.focus({ steal: true });
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    });
    notification.show();
  });
  ipcMain.handle(IPC_CHANNELS.attentionBadge, (event, value: unknown) => {
    const window = ownedWindow(event);
    const count = decodeAttentionBadgeCount(value);
    if (count === 0) attentionBadgeCounts.delete(window.id);
    else attentionBadgeCounts.set(window.id, count);
    applyAttentionBadge();
  });
  ipcMain.handle(IPC_CHANNELS.minimize, (event) => ownedWindow(event).minimize());
  const activePreviewHandoffs = new Map<string, AbortController>();
  const previewHandoffExecutor = createNativePreviewHandoffExecutor({
    shell,
    platform: process.platform,
    ...(process.env.PATH === undefined ? {} : { pathEnv: process.env.PATH }),
    exists: existsSync,
    spawn: (command, args) => spawn(command, [...args], { shell: false, stdio: "ignore" }),
  });
  ipcMain.handle(IPC_CHANNELS.openCodeExternalEditor, async (event, request: unknown) => {
    const context = ownedWindowContext(event);
    if (activeServerUrl === undefined) {
      throw new Error("Octant external editor handoff is unavailable.");
    }
    let editorRequest: CodeExternalEditorRequest;
    try {
      editorRequest = decodeCodeExternalEditorRequest(request);
    } catch {
      throw new Error("Octant rejected an invalid external editor request.");
    }
    await openCodeExternalEditorFromServer({
      serverUrl: activeServerUrl,
      brokerHeaders: desktopBrokerHeaders,
      windowId: context.windowId,
      request: editorRequest,
      fetch: globalThis.fetch,
      spawn: (executable, arguments_, options) => spawn(executable, [...arguments_], options),
      openDefaultApplication: previewHandoffExecutor.openExternal,
    });
  });
  let openInApplicationsCache:
    | {
        readonly at: number;
        readonly pathEnv: string | undefined;
        readonly apps: ReturnType<typeof listOpenInApplications>;
      }
    | undefined;
  const readApplicationIcon = applicationIconReader(
    {
      getFileIcon: (path) => app.getFileIcon(path),
      createThumbnailFromPath: (path, size) => nativeImage.createThumbnailFromPath(path, size),
    },
    process.platform,
  );
  ipcMain.handle(IPC_CHANNELS.listOpenInApplications, (event) => {
    ownedWindowContext(event);
    const now = Date.now();
    const pathEnv = process.env.PATH;
    if (
      openInApplicationsCache !== undefined &&
      openInApplicationsCache.pathEnv === pathEnv &&
      now - openInApplicationsCache.at < 5_000
    ) {
      return openInApplicationsCache.apps;
    }
    const apps = listOpenInApplications({
      exists: applicationExists,
      homeDirectory: homedir(),
      platform: process.platform,
      readIcon: readApplicationIcon,
      ...(pathEnv === undefined ? {} : { pathEnv }),
    });
    openInApplicationsCache = { at: now, pathEnv, apps };
    return apps;
  });
  ipcMain.handle(IPC_CHANNELS.openCodeCheckoutInApplication, async (event, request: unknown) => {
    const context = ownedWindowContext(event);
    if (activeServerUrl === undefined) {
      throw new Error("Octant Open in is unavailable.");
    }
    let openRequest: CodeCheckoutOpenRequest;
    try {
      openRequest = decodeCodeCheckoutOpenRequest(request);
    } catch {
      throw new Error("Octant rejected an invalid Open in request.");
    }
    await openCodeCheckoutInApplicationFromServer({
      serverUrl: activeServerUrl,
      brokerHeaders: desktopBrokerHeaders,
      windowId: context.windowId,
      request: openRequest,
      fetch: globalThis.fetch,
      launch: ({ applicationId, checkoutRoot }) =>
        launchOpenInApplication({
          applicationId,
          checkoutRoot,
          exists: applicationExists,
          homeDirectory: homedir(),
          platform: process.platform,
          ...(process.env.PATH === undefined ? {} : { pathEnv: process.env.PATH }),
          shell,
          spawn: (executable, arguments_, options) => spawn(executable, [...arguments_], options),
        }),
    });
  });
  ipcMain.handle(IPC_CHANNELS.openTerminalPathInApplication, async (event, request: unknown) => {
    const context = ownedWindowContext(event);
    if (activeServerUrl === undefined) {
      throw new Error("Octant Open in is unavailable.");
    }
    let openRequest: ReturnType<typeof decodeTerminalPathOpenRequest>;
    try {
      openRequest = decodeTerminalPathOpenRequest(request);
    } catch {
      throw new Error("Octant rejected an invalid Open in request.");
    }
    return await openTerminalPathInApplicationFromServer({
      serverUrl: activeServerUrl,
      brokerHeaders: desktopBrokerHeaders,
      windowId: context.windowId,
      request: openRequest,
      fetch: globalThis.fetch,
      launch: ({ applicationId, file }) =>
        launchFileInApplication({
          applicationId,
          file,
          exists: applicationExists,
          kindOf: printedPathKind,
          homeDirectory: homedir(),
          platform: process.platform,
          ...(process.env.PATH === undefined ? {} : { pathEnv: process.env.PATH }),
          shell,
          spawn: (executable, arguments_, options) => spawn(executable, [...arguments_], options),
        }),
    });
  });
  ipcMain.handle(IPC_CHANNELS.previewHandoff, async (event, request: unknown) => {
    const context = ownedWindowContext(event);
    if (activeServerUrl === undefined) {
      throw new Error("Octant preview handoff is unavailable.");
    }
    let decoded: PreviewHandoffRequest;
    try {
      decoded = decodePreviewHandoffRequest(request);
    } catch {
      throw new Error("Octant rejected an invalid preview handoff request.");
    }
    const targetId = String(decoded.target.targetId);
    // A new handoff for the same target supersedes the previous one: the
    // prior Quick Look child is aborted so at most one native handoff per
    // target is ever live per window.
    const previous = activePreviewHandoffs.get(targetId);
    if (previous !== undefined) previous.abort();
    const controller = new AbortController();
    activePreviewHandoffs.set(targetId, controller);
    try {
      await openPreviewHandoffFromServer({
        serverUrl: activeServerUrl,
        brokerHeaders: desktopBrokerHeaders,
        windowId: context.windowId,
        request: {
          target: {
            targetId: String(decoded.target.targetId),
            projectId: String(decoded.target.projectId),
            hostId: String(decoded.target.hostId),
            kind: decoded.target.kind,
            opaqueRef: String(decoded.target.opaqueRef),
            displayName: decoded.target.displayName,
          },
          kind: decoded.kind,
        },
        fetch: globalThis.fetch,
        execute: previewHandoffExecutor,
        signal: controller.signal,
      });
    } finally {
      if (activePreviewHandoffs.get(targetId) === controller) {
        activePreviewHandoffs.delete(targetId);
      }
    }
  });
  ipcMain.handle(
    IPC_CHANNELS.requestCodeOperationApproval,
    async (event, request: unknown, requestPresentation: unknown) => {
      const context = ownedWindowContext(event);
      if (activeServerUrl === undefined) {
        throw new Error("Octant cannot request approval for this action.");
      }
      const decoded = decodeCodeOperationApprovalRequest(request);
      if (codeOperationApprovalViews === undefined) {
        throw new Error("Octant cannot request approval for this action.");
      }
      const presentation =
        requestPresentation === undefined
          ? undefined
          : decodeCodeOperationApprovalPresentation(requestPresentation);
      return await codeOperationApprovalViews.request({
        window: context.window,
        windowId: context.windowId,
        windowCapability: context.capability,
        request: decoded,
        ...(presentation === undefined ? {} : { presentation }),
      });
    },
  );
  ipcMain.handle(IPC_CHANNELS.updateCodeOperationApprovalAnchor, (event, value: unknown) => {
    const context = ownedTopLevelWindowContext(event);
    const anchor = decodeCodeOperationApprovalAnchor(value);
    codeOperationApprovalViews?.updateAnchor({
      window: context.window,
      windowId: context.windowId,
      anchor,
    });
  });
  ipcMain.handle(IPC_CHANNELS.cancelCodeOperationApproval, (event) => {
    const context = ownedTopLevelWindowContext(event);
    codeOperationApprovalViews?.cancel(context.windowId);
  });
  ipcMain.handle(IPC_CHANNELS.setRendererOverlayOpen, (event, value: unknown) => {
    const context = ownedTopLevelWindowContext(event);
    const open = value === true;
    // Native views paint above the renderer: the approval leaves the window
    // while the overlay is up, and a transient extension popup closes.
    codeOperationApprovalViews?.setObscured(context.windowId, open);
    if (open) browserExtensionPopupHost?.close(context.windowId);
  });
  ipcMain.handle(CODE_OPERATION_APPROVAL_VIEW_CHANNELS.decision, async (event, value: unknown) => {
    if (codeOperationApprovalViews === undefined) return undefined;
    const decision = decodeCodeOperationApprovalViewDecision(value);
    return await codeOperationApprovalViews.decision({
      senderId: event.sender.id,
      ...decision,
    });
  });
  ipcMain.handle(IPC_CHANNELS.maximizeOrRestore, (event) => {
    const window = ownedWindow(event);
    if (window.isMaximized()) window.unmaximize();
    else window.maximize();
  });
  ipcMain.handle(IPC_CHANNELS.close, (event) => ownedWindow(event).close());
  ipcMain.handle(
    IPC_CHANNELS.projectWindowCapability,
    (event) => ownedTopLevelWindowContext(event).capability,
  );
  ipcMain.handle(IPC_CHANNELS.openInNewWindow, async (event, value: unknown) => {
    ownedWindowContext(event);
    await openSecondaryProjectWindow(validateProjectWindowTarget(value));
  });
  ipcMain.handle(IPC_CHANNELS.hostCapabilities, (event) => {
    ownedWindow(event);
    return resolveDesktopHostCapabilities(process.platform, browserRuntimeBroker !== undefined);
  });
  ipcMain.handle(IPC_CHANNELS.browserSurfaceAttach, (event, value: unknown) => {
    const context = ownedTopLevelWindowContext(event);
    const request = validateBrowserSurfaceRequest(value);
    const bounds = resolveBrowserSurfaceBounds(request.bounds, context.window);
    if (browserSurfaceHost === undefined || browserRuntimeBroker === undefined) {
      throw new Error("Octant live Browser is unavailable.");
    }
    return browserSurfaceHost.attach(
      request.contextId,
      { windowId: context.windowId, threadId: request.threadId },
      context.window as unknown as import("./browserSurfaceHost").BrowserSurfaceShellWindowPort,
      bounds,
    );
  });
  ipcMain.handle(IPC_CHANNELS.browserSurfaceBounds, (event, value: unknown) => {
    const context = ownedTopLevelWindowContext(event);
    const request = validateBrowserSurfaceRequest(value);
    const bounds = resolveBrowserSurfaceBounds(request.bounds, context.window);
    browserSurfaceHost?.updateBounds(
      request.contextId,
      { windowId: context.windowId, threadId: request.threadId },
      bounds,
    );
  });
  ipcMain.handle(IPC_CHANNELS.browserSurfaceDetach, (event, value: unknown) => {
    const context = ownedTopLevelWindowContext(event);
    const request = validateBrowserSurfaceIdentity(value);
    browserSurfaceHost?.detach(request.contextId, {
      windowId: context.windowId,
      threadId: request.threadId,
    });
  });
  ipcMain.handle(IPC_CHANNELS.browserSurfacePreview, async (event, value: unknown) => {
    const context = ownedTopLevelWindowContext(event);
    const request = validateBrowserSurfaceIdentity(value);
    // The page's picture stands in its place in this window while a menu or
    // dialog over it holds the live page out of the window, and it skips the
    // credential-field check that guards observations. It is the page as it is
    // when captured, which an agent driving the page may have changed since the
    // person last saw it. What keeps it safe: the host gives it only to the
    // window and thread that own the context, so a context an agent's execution
    // owns (which has no window) is refused, and it goes only to this window's
    // renderer, which draws it as an image. It never passes through the
    // server, is never journaled, and never reaches an agent.
    return await browserSurfaceHost?.previewPicture(request.contextId, {
      windowId: context.windowId,
      threadId: request.threadId,
    });
  });
  ipcMain.handle(IPC_CHANNELS.browserSurfaceTabIcons, (event, value: unknown) => {
    const context = ownedTopLevelWindowContext(event);
    const request = validateBrowserSurfaceTabIconsRequest(value);
    // The tab strip's icons are person-only like the preview picture: they go
    // to this window's renderer for display, never through the server, and the
    // host checks that this window and thread own the context. A refusal is a
    // clear outcome (null, not a rejection): the window lost the context or
    // never owned it, and held icons should drop rather than linger.
    try {
      return (
        browserSurfaceHost?.tabIcons(
          request.contextId,
          { windowId: context.windowId, threadId: request.threadId },
          request.known,
        ) ?? null
      );
    } catch {
      return null;
    }
  });
  ipcMain.handle(IPC_CHANNELS.browserSurfaceCommand, async (event, value: unknown) => {
    const context = ownedTopLevelWindowContext(event);
    const request = validateBrowserSurfaceCommand(value);
    await browserSurfaceHost?.command(
      request.contextId,
      { windowId: context.windowId, threadId: request.threadId },
      request.command,
    );
    return { windowId: context.windowId };
  });
  ipcMain.handle(IPC_CHANNELS.browserSurfaceFind, async (event, value: unknown) => {
    const context = ownedTopLevelWindowContext(event);
    const request = decodeBrowserSurfaceFindRequest(value);
    // Find text and counts are the person's: the host answers only the window
    // and thread that own the page, and the counts come back on this window's
    // own find channel, never through the server or to an agent.
    await browserSurfaceHost?.find(
      request.contextId,
      { windowId: context.windowId, threadId: request.threadId },
      request.find,
    );
  });
  ipcMain.handle(IPC_CHANNELS.browserSurfaceZoom, async (event, value: unknown) => {
    const context = ownedTopLevelWindowContext(event);
    const request = decodeBrowserSurfaceZoomRequest(value);
    // The page's zoom is the person's, like find: only the owning window and
    // thread may step it, and its level returns in that window's own state.
    await browserSurfaceHost?.zoom(
      request.contextId,
      { windowId: context.windowId, threadId: request.threadId },
      request.zoom,
    );
  });
  ipcMain.handle(IPC_CHANNELS.browserSurfacePoint, (event, value: unknown) => {
    const context = ownedTopLevelWindowContext(event);
    if (
      !isStrictRecord(
        value,
        typeof value === "object" && value !== null && "forPick" in value
          ? ["contextId", "threadId", "enabled", "requestId", "forPick"]
          : ["contextId", "threadId", "enabled", "requestId"],
      ) ||
      typeof value.enabled !== "boolean" ||
      typeof value.requestId !== "string" ||
      !UUID_PATTERN.test(value.requestId) ||
      ("forPick" in value && value.forPick !== true)
    ) {
      throw new Error("Octant rejected an invalid Browser selection request.");
    }
    const request = validateBrowserSurfaceIdentity({
      contextId: value.contextId,
      threadId: value.threadId,
    });
    if (browserSurfaceHost === undefined) throw new Error("Octant live Browser is unavailable.");
    return browserSurfaceHost.setPointSelection(
      request.contextId,
      { windowId: context.windowId, threadId: request.threadId },
      value.enabled,
      value.requestId,
      value.forPick === true,
    );
  });
  ipcMain.handle(IPC_CHANNELS.browserSurfaceTab, async (event, value: unknown) => {
    const context = ownedTopLevelWindowContext(event);
    const request = validateBrowserSurfaceTabCommand(value);
    if (browserSurfaceHost === undefined) throw new Error("Octant live Browser is unavailable.");
    return await browserSurfaceHost.tabCommand(
      request.contextId,
      { windowId: context.windowId, threadId: request.threadId },
      request.command,
    );
  });
  ipcMain.handle(IPC_CHANNELS.browserExtensionPopupOpen, async (event, value: unknown) => {
    const context = ownedTopLevelWindowContext(event);
    const request = validateExtensionPopupRequest(value);
    const bounds = fitPopupBounds(
      request.anchor,
      request.size,
      context.window.getContentBounds(),
      context.window.webContents.getZoomFactor(),
    );
    validateBrowserSurfaceBounds(bounds, context.window);
    if (browserExtensionPopupHost === undefined) return { opened: false };
    const profile = decodeStoredBrowserProfile(request.profile);
    browserExtensionBridge?.useWindow(profile, context.windowId);
    const shown = await browserExtensionPopupHost.open({
      windowId: context.windowId,
      window: popupWindowOf(context.window),
      profile,
      extensionId: request.extensionId,
      kind: request.kind,
      bounds,
    });
    if (shown.opened || request.kind !== "popup" || browserExtensionBridge === undefined) {
      return shown;
    }
    // No popup page: the click is the extension's own `action.onClicked`.
    return {
      opened: await browserExtensionBridge.clickAction(
        profile,
        context.windowId,
        request.extensionId,
      ),
    };
  });
  ipcMain.handle(IPC_CHANNELS.browserExtensionTabs, async (event, request: unknown) => {
    const popup =
      event.senderFrame === event.sender.mainFrame
        ? browserExtensionPopupHost?.contextOf(event.sender.id)
        : undefined;
    return (
      (await browserExtensionBridge?.answerPopup(popup, event.senderFrame?.url ?? "", request)) ?? {
        ok: false,
        error: "Octant extensions are unavailable.",
      }
    );
  });
  ipcMain.handle(IPC_CHANNELS.browserExtensionPopupClose, (event) => {
    const context = ownedTopLevelWindowContext(event);
    browserExtensionPopupHost?.close(context.windowId);
  });
  ipcMain.handle(IPC_CHANNELS.computerUseStatus, async (event) => {
    ownedTopLevelWindowContext(event);
    if (computerUseService === undefined)
      return {
        supported: false,
        enabled: false,
        automaticUpdates: false,
        permissions: { accessibility: false, screenRecording: false },
        driver: "unavailable",
        activeSessions: 0,
        update: "idle",
        message: "Computer use requires a host owned by this Octant desktop app.",
      };
    return computerUseService.status();
  });
  ipcMain.handle(IPC_CHANNELS.computerUsePermissions, async (event) => {
    ownedTopLevelWindowContext(event);
    if (computerUseService === undefined)
      throw new Error("Computer use is unavailable for this host.");
    return computerUseService.requestPermissions();
  });
  ipcMain.handle(IPC_CHANNELS.computerUsePermissionSettings, async (event, permission: unknown) => {
    ownedTopLevelWindowContext(event);
    if (computerUseService === undefined)
      throw new Error("Computer use is unavailable for this host.");
    if (
      permission !== undefined &&
      permission !== "accessibility" &&
      permission !== "screenRecording"
    )
      throw new TypeError("Unknown Computer use permission.");
    await computerUseService.openPermissionSettings(permission);
  });
  ipcMain.handle(IPC_CHANNELS.computerUseTest, async (event) => {
    const { window } = ownedTopLevelWindowContext(event);
    if (computerUseService === undefined)
      throw new Error("Computer use is unavailable for this host.");
    return computerUseService.test((runtime, signal) =>
      testComputerUseWindow(window, runtime, signal),
    );
  });
  ipcMain.handle(IPC_CHANNELS.computerUseCheckUpdates, async (event) => {
    ownedTopLevelWindowContext(event);
    if (computerUseService === undefined)
      throw new Error("Computer use is unavailable for this host.");
    return computerUseService.checkUpdates();
  });
  ipcMain.handle(IPC_CHANNELS.managedToolsStatus, async (event) => {
    ownedTopLevelWindowContext(event);
    if (managedToolService === undefined)
      return {
        supported: false,
        automaticUpdates: false,
        tools: [],
        message: "Managed tools require a host owned by this Octant desktop app.",
      };
    return managedToolService.status();
  });
  ipcMain.handle(IPC_CHANNELS.managedToolsCheckUpdates, async (event, tool: unknown) => {
    ownedTopLevelWindowContext(event);
    if (managedToolService === undefined)
      throw new Error("Managed tools are unavailable for this host.");
    if (tool !== undefined && typeof tool !== "string")
      throw new TypeError("Invalid managed tool.");
    return managedToolService.checkUpdates(tool);
  });
  ipcMain.handle(IPC_CHANNELS.managedToolsConfigure, async (event, settings) => {
    ownedTopLevelWindowContext(event);
    if (managedToolService === undefined)
      throw new Error("Managed tools are unavailable for this host.");
    if (
      typeof settings !== "object" ||
      settings === null ||
      typeof (settings as { automaticUpdates?: unknown }).automaticUpdates !== "boolean"
    )
      throw new TypeError("Invalid managed tools settings.");
    await managedToolService.configure({
      automaticUpdates: (settings as { automaticUpdates: boolean }).automaticUpdates,
    });
    return managedToolService.status();
  });
  ipcMain.handle(IPC_CHANNELS.viewMenuShortcuts, (event, value: unknown) => {
    ownedTopLevelWindowContext(event);
    const chord = (command: "toggle-sidebar" | "toggle-terminal") => {
      const reported =
        typeof value === "object" && value !== null ? Reflect.get(value, command) : undefined;
      return typeof reported === "string" && reported.length <= 64 ? reported : undefined;
    };
    // A chord the menu cannot show leaves the item without one; nothing else is read.
    const next: ViewMenuShortcuts = {
      "toggle-sidebar": chord("toggle-sidebar"),
      "toggle-terminal": chord("toggle-terminal"),
    };
    if (
      next["toggle-sidebar"] === viewMenuShortcuts["toggle-sidebar"] &&
      next["toggle-terminal"] === viewMenuShortcuts["toggle-terminal"]
    )
      return;
    viewMenuShortcuts = next;
    installApplicationMenu();
  });
  ipcMain.handle(IPC_CHANNELS.quitShortcutSecondPress, (event, value: unknown) => {
    ownedTopLevelWindowContext(event);
    // Only an explicit false lifts the guard; anything else keeps it.
    quitShortcutNeedsSecondPress = value !== false;
  });
  // Only Octant's own top-level windows reach these: a paired device talks to
  // the host over the network and a Nightly client's bridge omits them.
  ipcMain.handle(IPC_CHANNELS.backgroundHostState, (event) => {
    ownedTopLevelWindowContext(event);
    return backgroundHost().read().then(rememberBackgroundHost);
  });
  ipcMain.handle(IPC_CHANNELS.backgroundHostChange, (event, value: unknown) => {
    ownedTopLevelWindowContext(event);
    const change = decodeBackgroundHostChange(value);
    if (change === undefined) throw new Error("Octant rejected an invalid background setting.");
    return backgroundHost().change(change).then(rememberBackgroundHost);
  });
  // The data folder requests carry nothing: the picker runs here, and a move
  // goes to the last folder it accepted.
  ipcMain.handle(IPC_CHANNELS.dataFolderChoose, async (event, ...rest: ReadonlyArray<unknown>) => {
    const { window } = ownedTopLevelWindowContext(event);
    if (rest.length !== 0 || dataFolderControl === undefined)
      throw new Error("Octant rejected a Data folder request.");
    const picked = await dialog.showOpenDialog(window, {
      title: "Choose where Octant keeps its data",
      buttonLabel: "Choose",
      properties: ["openDirectory", "createDirectory"],
    });
    return dataFolderControl.choose(picked.canceled ? undefined : picked.filePaths[0]);
  });
  for (const [channel, request] of [
    [IPC_CHANNELS.dataFolderState, (control) => control.state()],
    [IPC_CHANNELS.dataFolderMove, (control) => control.move()],
    [IPC_CHANNELS.dataFolderCancelMove, (control) => control.cancelMove()],
    [IPC_CHANNELS.dataFolderTrashPrevious, (control) => control.trashPrevious()],
  ] as const satisfies ReadonlyArray<
    readonly [string, (control: NonNullable<typeof dataFolderControl>) => Promise<unknown>]
  >) {
    ipcMain.handle(channel, (event, ...rest: ReadonlyArray<unknown>) => {
      ownedTopLevelWindowContext(event);
      if (rest.length !== 0) throw new Error("Octant rejected a Data folder request.");
      if (dataFolderControl === undefined) {
        if (channel === IPC_CHANNELS.dataFolderState) return { status: "unsupported" };
        throw new Error("Octant rejected a Data folder request.");
      }
      return request(dataFolderControl);
    });
  }
  // Shows the data folder this host runs on in Finder. The request names no
  // folder: the main process reveals the one it already opened.
  ipcMain.handle(IPC_CHANNELS.revealDataFolder, (event, ...rest: ReadonlyArray<unknown>) => {
    ownedTopLevelWindowContext(event);
    if (rest.length !== 0 || dataFolderControl === undefined)
      throw new Error("Octant rejected a Data folder request.");
    if (process.platform !== "darwin") return;
    shell.showItemInFolder(desktopDataDirectory);
  });
  // Neither request names a backup: the maintenance command picks the newest.
  ipcMain.handle(IPC_CHANNELS.backupRestoreState, (event, ...rest: ReadonlyArray<unknown>) => {
    ownedTopLevelWindowContext(event);
    if (rest.length !== 0) throw new Error("Octant rejected a Restore request.");
    return backupRestoreControl?.state() ?? { status: "unsupported" };
  });
  ipcMain.handle(IPC_CHANNELS.backupRestore, (event, ...rest: ReadonlyArray<unknown>) => {
    ownedTopLevelWindowContext(event);
    if (rest.length !== 0 || backupRestoreControl === undefined)
      throw new Error("Octant rejected a Restore request.");
    const release = acquireBundledMaintenance(event);
    if (!release)
      return { kind: "refused", message: "Restore the bundled UI in all windows first." };
    return backupRestoreControl.restore().finally(release);
  });
  ipcMain.handle(IPC_CHANNELS.keepAwakeStatus, (event) => {
    ownedTopLevelWindowContext(event);
    return keepAwakeController?.status() ?? { state: "idle", reason: "no-work" };
  });
  ipcMain.handle(IPC_CHANNELS.keepAwakeRefresh, (event) => {
    ownedTopLevelWindowContext(event);
    return ensureKeepAwake().pollNow();
  });
  // The renderer only asks. Each request carries nothing: the install
  // location, the feed and the ring are main's own, never a caller's choice.
  for (const [channel, request] of [
    [IPC_CHANNELS.nightlyInstallState, () => nightlyInstaller().state()],
    [IPC_CHANNELS.nightlyInstall, () => nightlyInstaller().install()],
    [IPC_CHANNELS.nightlyInstallOpen, () => nightlyInstaller().open()],
    [IPC_CHANNELS.nightlyInstallRemove, () => nightlyInstaller().remove()],
  ] as const) {
    ipcMain.handle(channel, (event, ...rest: ReadonlyArray<unknown>) => {
      ownedTopLevelWindowContext(event);
      if (rest.length !== 0) throw new Error("Octant rejected an Octant Nightly request.");
      return request();
    });
  }
  // Nightly's test host keeps its Data setting here; the choice, relaunch and
  // removal requests carry nothing but the fixed choice values.
  if (nightlyOctantImportControl !== undefined) {
    const octantImport = nightlyOctantImportControl;
    ipcMain.handle(
      IPC_CHANNELS.nightlyDataImportPreview,
      (event, ...rest: ReadonlyArray<unknown>) => {
        ownedTopLevelWindowContext(event);
        if (rest.length !== 0) throw new Error("Octant Nightly rejected an import request.");
        return octantImport.preview();
      },
    );
    // The one value a request carries is whether to copy saved keys.
    ipcMain.handle(IPC_CHANNELS.nightlyDataImport, (event, ...rest: ReadonlyArray<unknown>) => {
      ownedTopLevelWindowContext(event);
      if (rest.length !== 1) throw new Error("Octant Nightly rejected an import request.");
      const release = acquireBundledMaintenance(event);
      if (!release) return { kind: "refused", reason: "busy" };
      return octantImport.import(rest[0], event.sender.id).finally(release);
    });
  }
  if (nightlyDataControl !== undefined) {
    const data = nightlyDataControl;
    for (const [channel, request] of [
      [IPC_CHANNELS.nightlyDataState, () => data.state()],
      [IPC_CHANNELS.nightlyDataRemove, () => data.remove()],
      [IPC_CHANNELS.nightlyDataRelaunch, () => data.relaunch()],
    ] as const) {
      ipcMain.handle(channel, (event, ...rest: ReadonlyArray<unknown>) => {
        ownedTopLevelWindowContext(event);
        if (rest.length !== 0) throw new Error("Octant Nightly rejected a Data request.");
        return request();
      });
    }
    ipcMain.handle(IPC_CHANNELS.nightlyDataChoose, (event, value: unknown) => {
      ownedTopLevelWindowContext(event);
      return data.choose(value);
    });
  }
  ipcMain.handle(IPC_CHANNELS.appUpdateWhatsNew, async (event) => {
    ownedTopLevelWindowContext(event);
    return await loadBundledWhatsNew(bundledWhatsNewOptions());
  });
  ipcMain.handle(IPC_CHANNELS.appUpdateWhatsNewAck, async (event) => {
    ownedTopLevelWindowContext(event);
    await acknowledgeWhatsNew(bundledWhatsNewOptions());
  });
  const sshBrowsers = createSshHostSessionBrowsers();
  ipcMain.handle(IPC_CHANNELS.sshHostSessionBrowserOpen, (event, value: unknown) =>
    sshBrowsers.open(ownedTopLevelWindowContext(event).window, value),
  );
  ipcMain.handle(IPC_CHANNELS.sshHostSessionBrowserClose, (event, attachmentId: unknown) =>
    sshBrowsers.close(ownedTopLevelWindowContext(event).window, attachmentId),
  );
  ipcMain.handle(IPC_CHANNELS.remoteServerPreview, (event, id: unknown, command: unknown) =>
    remoteServerPreviews.update(ownedTopLevelWindowContext(event).window, id, command),
  );
  ipcMain.handle(IPC_CHANNELS.remoteServerPageOpen, async (event, value: unknown) => {
    ownedTopLevelWindowContext(event);
    const request = validateRemoteServerPageOpenRequest(value);
    const signer = event.sender;
    registerRemoteServerPageSigner(signer);
    return await remoteServerPages().open(signer.id, request);
  });
  ipcMain.handle(IPC_CHANNELS.remotePortForwardOpen, async (event, value: unknown) => {
    ownedTopLevelWindowContext(event);
    const request = validateRemotePortForwardOpenRequest(value);
    const signer = event.sender;
    registerRemoteServerPageSigner(signer);
    return await remoteServerPages().openForward(signer.id, request);
  });
  ipcMain.handle(IPC_CHANNELS.remotePortForwardClose, (event, forwardId: unknown) => {
    ownedTopLevelWindowContext(event);
    return remoteServerPages().closeForward(
      event.sender.id,
      validateRemotePortForwardId(forwardId),
    );
  });
  ipcMain.handle(IPC_CHANNELS.remoteServerPageForgetHost, async (event, hostId: unknown) => {
    ownedTopLevelWindowContext(event);
    if (typeof hostId !== "string" || !UUID_PATTERN.test(hostId)) {
      throw new Error("Octant rejected an invalid request to forget a host's pages.");
    }
    return await remoteServerPages().forgetHost(hostId);
  });
  ipcMain.handle(IPC_CHANNELS.remoteServerPageSigned, (event, value: unknown) => {
    ownedTopLevelWindowContext(event);
    if (typeof value !== "object" || value === null) return;
    const answer = value as { readonly requestId?: unknown; readonly signing?: unknown };
    remoteServerPages().answer(event.sender.id, answer.requestId, answer.signing);
  });
  ipcMain.handle(IPC_CHANNELS.browserSurfaceOpenExternal, async (event, value: unknown) => {
    ownedTopLevelWindowContext(event);
    await shell.openExternal(validateExternalBrowserUrl(value));
  });
  ipcMain.handle(IPC_CHANNELS.canvasPrototypeSurface, async (event, request: unknown) => {
    ownedTopLevelWindowContext(event);
    return await desktopCanvasPrototypeSurface().prepare(
      canvasPrototypeOwner(event.sender),
      request,
    );
  });
  ipcMain.handle(IPC_CHANNELS.canvasPrototypeOpen, async (event, request: unknown) => {
    ownedTopLevelWindowContext(event);
    return await desktopCanvasPrototypeSurface().open(canvasPrototypeOwner(event.sender), request);
  });
  ipcMain.handle(IPC_CHANNELS.canvasPrototypeClose, (event, surfaceId: unknown) => {
    ownedTopLevelWindowContext(event);
    canvasPrototypeSurface?.close(canvasPrototypeOwner(event.sender), surfaceId);
  });
  ipcMain.handle(IPC_CHANNELS.canvasPrototypeDrawn, (event, surfaceId: unknown) => {
    ownedTopLevelWindowContext(event);
    canvasPrototypeSurface?.drawn(canvasPrototypeOwner(event.sender), surfaceId);
  });
  ipcMain.handle(
    IPC_CHANNELS.canvasPrototypeAppResult,
    (event, surfaceId: unknown, id: unknown, payload: unknown) => {
      ownedTopLevelWindowContext(event);
      canvasPrototypeSurface?.answerAppCall(
        canvasPrototypeOwner(event.sender),
        surfaceId,
        id,
        payload,
      );
    },
  );
  ipcMain.handle(IPC_CHANNELS.canvasPrototypeInput, (event, surfaceId: unknown, input: unknown) => {
    ownedTopLevelWindowContext(event);
    canvasPrototypeSurface?.input(canvasPrototypeOwner(event.sender), surfaceId, input);
  });
  ipcMain.handle(
    IPC_CHANNELS.canvasPrototypeResize,
    (event, surfaceId: unknown, width: unknown, height: unknown) => {
      ownedTopLevelWindowContext(event);
      canvasPrototypeSurface?.resize(canvasPrototypeOwner(event.sender), surfaceId, width, height);
    },
  );
  ipcMain.handle(IPC_CHANNELS.resetBounds, async (event) => {
    const context = ownedWindowContext(event);
    const window = context.window;
    const state = centeredNativeWindowState(
      screen.getAllDisplays().map(({ workArea }) => workArea),
      context.windowId,
    );
    if (window.isMaximized()) window.unmaximize();
    window.setBounds(state.bounds);
    if (context.primary && nativeStateStore !== undefined) await nativeStateStore.save(state);
  });
  ipcMain.handle(
    IPC_CHANNELS.selectProjectRoot,
    async (event, projectType: unknown, count: unknown) => {
      return await ownedWindowContext(event).picker(event, projectType, count);
    },
  );
  ipcMain.handle(IPC_CHANNELS.selectStorageFolder, async (event, ...args: readonly unknown[]) => {
    const context = ownedTopLevelWindowContext(event);
    const serverUrl = activeServerUrl;
    const instance = serverInstanceId;
    if (
      args.length !== 0 ||
      pairedClient ||
      context.previewOrigin !== null ||
      !serverUrl ||
      !instance
    ) {
      throw new Error("Choose a storage folder in a local Octant window.");
    }
    return pickStorageFolder({
      serverUrl,
      windowId: context.windowId,
      brokerHeaders: desktopBrokerHeaders,
      fetch: globalThis.fetch,
      current: () =>
        serverUrl === activeServerUrl &&
        instance === serverInstanceId &&
        ownedTopLevelWindowContext(event) === context,
      choose: () =>
        dialog.showOpenDialog(context.window, {
          title: "Choose a storage folder",
          buttonLabel: "Review folder",
          properties: ["openDirectory", "dontAddToRecent"],
        }),
    });
  });
  ipcMain.handle(IPC_CHANNELS.selectLocalPluginFolder, async (event) => {
    return await ownedWindowContext(event).localPluginFolderPicker(event);
  });
  ipcMain.handle(IPC_CHANNELS.selectSkillFolder, async (event) => {
    return await ownedWindowContext(event).localPluginFolderPicker(event, "skill-folder");
  });
  ipcMain.handle(IPC_CHANNELS.selectWorktreeFolder, async (event) => {
    return await ownedWindowContext(event).localPluginFolderPicker(event, "worktree-location");
  });
  // Window capture for the composer. Each step re-checks that the caller is
  // this app's own top-level window; the renderer never names a screen or a
  // file, only a window id the list just returned.
  const windowCapture = createWindowCapture({
    platform: process.platform,
    screenAccess: () => systemPreferences.getMediaAccessStatus("screen"),
    // Zero-size thumbnails: titles and ids only. A non-zero size would make
    // Electron read every open window's pixels, not just the chosen one's.
    windowSources: async () =>
      await desktopCapturer.getSources({
        types: ["window"],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
      }),
    grabFrame: grabWindowFrame,
    openScreenRecordingSettings: () =>
      shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
      ),
  });
  ipcMain.handle(IPC_CHANNELS.windowCaptureList, async (event) => {
    ownedTopLevelWindowContext(event);
    return await windowCapture.list();
  });
  ipcMain.handle(IPC_CHANNELS.windowCapturePermission, async (event) => {
    ownedTopLevelWindowContext(event);
    return await windowCapture.requestPermission();
  });
  ipcMain.handle(IPC_CHANNELS.windowCaptureTake, async (event, windowId: unknown) => {
    ownedTopLevelWindowContext(event);
    if (typeof windowId !== "string" || windowId.length === 0 || windowId.length > 256)
      throw new Error("Octant rejected an invalid window to capture.");
    return await windowCapture.capture(windowId);
  });
  ipcMain.handle(IPC_CHANNELS.openFullDiskAccessSettings, async (event) => {
    ownedTopLevelWindowContext(event);
    if (process.platform !== "darwin") return;
    await shell.openExternal(MACOS_FULL_DISK_ACCESS_SETTINGS_URL);
  });
  ipcMain.handle(IPC_CHANNELS.revealAppInFinder, async (event) => {
    ownedTopLevelWindowContext(event);
    if (process.platform !== "darwin") return;
    shell.showItemInFolder(macAppBundlePath(process.execPath));
  });
  ipcMain.handle(IPC_CHANNELS.selectRuntimeBinary, async (event) => {
    return await ownedWindowContext(event).runtimeBinaryPicker(event);
  });
  ipcMain.handle(IPC_CHANNELS.saveSupportBundle, async (event) => {
    return await ownedWindowContext(event).supportBundleSaver(event);
  });
  ipcMain.handle(IPC_CHANNELS.saveBrowserProofScreenshots, async (event, files: unknown) => {
    return await ownedWindowContext(event).browserProofSaver.choose(event, files);
  });
  ipcMain.handle(IPC_CHANNELS.writeBrowserProofScreenshot, async (event, picture: unknown) => {
    return await ownedWindowContext(event).browserProofSaver.write(event, picture);
  });
  ipcMain.handle(IPC_CHANNELS.sidebarMaterialPreference, (event, preference: unknown) => {
    const context = ownedWindowContext(event);
    if (preference !== "opaque" && preference !== "system") {
      throw new Error("Octant rejected an invalid sidebar material preference.");
    }
    context.presentationController.update({ sidebarMaterial: preference });
  });
  ipcMain.handle(IPC_CHANNELS.sidebarVibrancyMode, (event, mode: unknown) => {
    const context = ownedWindowContext(event);
    if (mode !== "off" && mode !== "subtle" && mode !== "strong") {
      throw new Error("Octant rejected an invalid sidebar vibrancy mode.");
    }
    context.presentationController.update({ sidebarVibrancyMode: mode });
  });
  ipcMain.handle(IPC_CHANNELS.approvalSurfacePalette, (event, palette: unknown) => {
    const context = ownedWindowContext(event);
    const decoded = decodeCodeOperationApprovalPalette(palette);
    // An unreadable palette must not block an approval: the view keeps
    // drawing the system palette it falls back to.
    if (decoded === undefined) return;
    approvalPalettesByWindow.set(context.windowId, decoded);
  });
}

interface BrowserSurfaceIdentityRequest {
  readonly contextId: string;
  readonly threadId: string;
}

interface BrowserSurfaceRequest extends BrowserSurfaceIdentityRequest {
  readonly bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

function validateBrowserSurfaceIdentity(value: unknown): BrowserSurfaceIdentityRequest {
  if (!isStrictRecord(value, ["contextId", "threadId"])) {
    throw new Error("Octant rejected an invalid Browser surface request.");
  }
  if (
    !PROVIDER_INSTANCE_ID_PATTERN.test(String(value.contextId)) ||
    !PROVIDER_INSTANCE_ID_PATTERN.test(String(value.threadId))
  ) {
    throw new Error("Octant rejected an invalid Browser surface request.");
  }
  return { contextId: String(value.contextId), threadId: String(value.threadId) };
}

function validateBrowserSurfaceTabIconsRequest(value: unknown): BrowserSurfaceIdentityRequest & {
  readonly known: ReadonlyArray<{ readonly tabId: string; readonly revision: number }>;
} {
  if (!isStrictRecord(value, ["contextId", "known", "threadId"])) {
    throw new Error("Octant rejected an invalid Browser surface request.");
  }
  const identity = validateBrowserSurfaceIdentity({
    contextId: value.contextId,
    threadId: value.threadId,
  });
  if (!Array.isArray(value.known) || value.known.length > 128) {
    throw new Error("Octant rejected invalid Browser tab icon memory.");
  }
  const known: Array<{ readonly tabId: string; readonly revision: number }> = [];
  for (const entry of value.known) {
    if (
      !isStrictRecord(entry, ["tabId", "revision"]) ||
      typeof entry.tabId !== "string" ||
      entry.tabId.length === 0 ||
      entry.tabId.length > 128 ||
      typeof entry.revision !== "number" ||
      !Number.isSafeInteger(entry.revision) ||
      entry.revision < 0
    ) {
      throw new Error("Octant rejected invalid Browser tab icon memory.");
    }
    known.push({ tabId: entry.tabId, revision: entry.revision });
  }
  return { ...identity, known };
}

function validateBrowserSurfaceRequest(value: unknown): BrowserSurfaceRequest {
  if (
    !isStrictRecord(value, ["bounds", "contextId", "threadId"]) ||
    !isStrictRecord(value.bounds, ["height", "width", "x", "y"])
  ) {
    throw new Error("Octant rejected an invalid Browser surface request.");
  }
  const identity = validateBrowserSurfaceIdentity({
    contextId: value.contextId,
    threadId: value.threadId,
  });
  const bounds = value.bounds;
  if (
    ![bounds.x, bounds.y, bounds.width, bounds.height].every(
      (entry) => typeof entry === "number" && Number.isFinite(entry),
    )
  ) {
    throw new Error("Octant rejected invalid Browser surface bounds.");
  }
  return { ...identity, bounds: bounds as BrowserSurfaceRequest["bounds"] };
}

function validateBrowserSurfaceCommand(value: unknown): BrowserSurfaceIdentityRequest & {
  readonly command: "back" | "forward" | "reload" | "stop";
} {
  if (!isStrictRecord(value, ["command", "contextId", "threadId"])) {
    throw new Error("Octant rejected an invalid Browser surface command.");
  }
  const identity = validateBrowserSurfaceIdentity({
    contextId: value.contextId,
    threadId: value.threadId,
  });
  if (!["back", "forward", "reload", "stop"].includes(String(value.command))) {
    throw new Error("Octant rejected an invalid Browser surface command.");
  }
  return { ...identity, command: value.command as "back" | "forward" | "reload" | "stop" };
}

function validateBrowserSurfaceTabCommand(
  value: unknown,
): BrowserSurfaceIdentityRequest & { readonly command: BrowserSurfaceTabCommand } {
  if (!isStrictRecord(value, ["command", "contextId", "threadId"])) {
    throw new Error("Octant rejected an invalid Browser tab command.");
  }
  const identity = validateBrowserSurfaceIdentity({
    contextId: value.contextId,
    threadId: value.threadId,
  });
  const command = value.command;
  if (!isStrictRecord(command, ["kind"]) && !isStrictRecord(command, ["kind", "tabId"])) {
    throw new Error("Octant rejected an invalid Browser tab command.");
  }
  if (command.kind === "open") return { ...identity, command: { kind: "open" } };
  if (
    (command.kind !== "select" && command.kind !== "close") ||
    typeof command.tabId !== "string" ||
    command.tabId.length === 0 ||
    command.tabId.length > 64
  ) {
    throw new Error("Octant rejected an invalid Browser tab command.");
  }
  return { ...identity, command: { kind: command.kind, tabId: command.tabId } };
}

/**
 * The one update service this app runs.
 *
 * Built from what the running app actually is — `app.getVersion()` rather than
 * a constant a build could forget to bump — so the version the updater compares
 * against the feed is the version on disk.
 */
function bundledWhatsNewOptions(): {
  readonly currentVersion: string;
  readonly notesPath: string;
  readonly statePath: string;
  readonly readFile: (path: string) => Promise<string>;
  readonly writeFile: (path: string, contents: string) => Promise<void>;
  readonly announcement: {
    readonly path: string;
    readonly readBounded: (path: string, maxBytes: number) => Promise<Uint8Array>;
  };
} {
  const statePath = resolveWhatsNewStatePath(app.getPath("userData"));
  return {
    currentVersion: app.getVersion(),
    notesPath: resolveBundledWhatsNewPath({
      packaged: app.isPackaged,
      appPath: app.getAppPath(),
      moduleUrl: import.meta.url,
    }),
    statePath,
    readFile: (path) => readFile(path, "utf8"),
    writeFile: async (path, contents) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, contents, "utf8");
    },
    announcement: {
      path: resolveBundledAnnouncementPath({
        packaged: app.isPackaged,
        appPath: app.getAppPath(),
        moduleUrl: import.meta.url,
      }),
      readBounded: readAtMost,
    },
  };
}

/**
 * The ring a packaged build follows before the person's choice arrives: the
 * one its version was built on. An Octant installed from a candidate build
 * would otherwise start on Stable and see nothing until the next stable
 * release; a version outside this app's rings falls back to its default.
 */
function packagedUpdateRing(): (typeof applicationIdentity.rings)[number] {
  const built = ringForVersion(app.getVersion() as AppVersion);
  return (
    applicationIdentity.rings.find((ring) => ring === built) ?? applicationIdentity.defaultRing
  );
}

function markNativeUpdateQuit(): void {
  quittingForNativeUpdate = true;
  quitCanPrompt = false;
  interactiveQuitWindows = undefined;
  filesClose.releaseAll();
}

/**
 * What a person's quit (the menu, ⌘Q, the tray, a window's request) does. A
 * failed start holds preparingQuit while it releases and shows the failure, so
 * the already-quitting check alone dropped the menu's Quit without a word and
 * only a signal ended the app (packaged app, 2026-12-16). That quit is handed
 * to the failed start's own shutdown instead.
 */
export function decideInteractiveQuit(state: {
  readonly startupFailed: boolean;
  readonly preparingQuit: boolean;
  readonly quitPrepared: boolean;
  readonly quitAccepted: boolean;
  readonly quitCanPrompt: boolean;
  readonly quittingForNativeUpdate: boolean;
  readonly systemShuttingDown: boolean;
}): "end-failed-start" | "already-quitting" | "ask" {
  // Only while the failed start still holds the quit: before-quit then ignores
  // everything but that start's own quit, so app.quit() cannot come back here.
  if (state.startupFailed && state.preparingQuit) return "end-failed-start";
  // A quit already running or accepted never re-enters the Files question,
  // and internal exits — updater restart, OS shutdown — never ask it.
  if (
    state.preparingQuit ||
    state.quitPrepared ||
    state.quitAccepted ||
    state.quitCanPrompt ||
    state.quittingForNativeUpdate ||
    state.systemShuttingDown
  )
    return "already-quitting";
  return "ask";
}

export function decideBeforeQuit(state: {
  readonly preparingQuit: boolean;
  readonly quitCanPrompt: boolean;
  readonly quittingForNativeUpdate: boolean;
  readonly platform: NodeJS.Platform | string;
  readonly hasWindows: boolean;
  readonly systemShuttingDown: boolean;
  readonly quitFromSignal: boolean;
}): "ignore" | "interactive-local-quit" | "preflight-native-quit" | "prepare-noninteractive-quit" {
  if (state.preparingQuit) return "ignore";
  if (state.quitFromSignal) return "prepare-noninteractive-quit";
  if (state.quitCanPrompt && !state.quittingForNativeUpdate) return "interactive-local-quit";
  if (
    shouldPreflightNativeQuit({
      platform: state.platform,
      hasWindows: state.hasWindows,
      systemShuttingDown: state.systemShuttingDown,
      internalQuit: state.quittingForNativeUpdate,
    })
  ) {
    return "preflight-native-quit";
  }
  return "prepare-noninteractive-quit";
}

/**
 * Whether SIGTERM, SIGINT or SIGHUP starts a forced exit. A quit already under
 * way keeps its own course, and one that is asking the person still waits for
 * the answer: a signal that marked it anyway left the mark behind when the
 * person cancelled, and every later Dock quit then skipped the unsaved-edits
 * check (found in review, 2026-12-16). The unsaved-edits question counts as
 * under way too: it runs before the quit itself starts, and a signal there
 * quit without the person's answer (found in review, 2026-12-16).
 */
export function signalStartsForcedQuit(state: {
  readonly preparingQuit: boolean;
  readonly quitPrepared: boolean;
  readonly askingAboutUnsavedEdits: boolean;
}): boolean {
  return !state.preparingQuit && !state.quitPrepared && !state.askingAboutUnsavedEdits;
}

export function planHostQuitAfterLastClient(state: {
  readonly quitPrepared: boolean;
  readonly preparingQuit: boolean;
  readonly quittingForNativeUpdate: boolean;
}):
  | { readonly action: "already-prepared" }
  | { readonly action: "already-preparing" }
  | {
      readonly action: "prepare";
      readonly interactive: boolean;
      readonly checkStillRequested: boolean;
    } {
  if (state.quitPrepared) return { action: "already-prepared" };
  if (state.preparingQuit) return { action: "already-preparing" };
  return {
    action: "prepare",
    interactive: !state.quittingForNativeUpdate,
    checkStillRequested: !state.quittingForNativeUpdate,
  };
}

/**
 * Stops the desktop-owned Windows host before handing off to the verified
 * per-user installer so installed executables and native modules are not held
 * open. Separately managed hosts are never stopped here.
 */
async function stopOwnedHostForWindowsUpdate(): Promise<
  | (() => void)
  | {
      readonly kind: "wait";
      readonly activeAgentCount: number;
      readonly activityUnconfirmed: boolean;
    }
  | undefined
> {
  if (pairedClient) return undefined;
  // Recheck host activity right before stopping: Authenticode verification can
  // take up to three minutes, during which a new agent turn may have started.
  const readiness = resolveUpdateInstallReadiness(
    await workInFlight({
      refreshActivity: refreshHostActivity,
      snapshot: hostLifecycle.snapshot,
    }),
  );
  if (readiness.kind === "wait") return readiness;
  disposeKeepAwake();
  disposeDesktopRemoteUpdate();
  if (hostLifecycle.snapshot().ownership === "managed") return undefined;
  const release = await hostLifecycle.holdStartsStopped();
  const retained = desktopHostLaunch;
  if (retained !== undefined) {
    try {
      await closeDesktopHostLaunch(retained);
    } catch (error) {
      release();
      throw error;
    }
  }
  return release;
}

function appUpdates(): ReturnType<typeof createAppUpdateService> {
  if (appUpdateService !== undefined) return appUpdateService;
  const quitForUpdate = () => {
    markNativeUpdateQuit();
    app.quit();
  };
  const windowsInstaller = createPackagedWindowsInstallerPort({
    platform: process.platform,
    packaged: app.isPackaged,
    productName: applicationIdentity.productName,
    executablePath: process.execPath,
    environment: process.env,
    beforeLaunch: stopOwnedHostForWindowsUpdate,
    quit: quitForUpdate,
  });
  const nightlyReceiptStorage =
    process.platform === "linux" && applicationIdentity.flavor === "nightly"
      ? nightlyWindowStorage
      : undefined;
  appUpdateService = createAppUpdateService({
    updater: electronAutoUpdater,
    portableImage: createPortableImagePort({
      quit: quitForUpdate,
      ...(nightlyReceiptStorage === undefined
        ? {}
        : {
            onReplaced: (info) =>
              refreshLinuxNightlyReceipt({
                windowStorageDirectory: nightlyReceiptStorage,
                imagePath: info.path,
                version: info.version,
                sha256: info.sha256,
                size: info.size,
              }),
          }),
    }),
    ...(windowsInstaller === undefined ? {} : { windowsInstaller }),
    feedBaseUrl: resolveUpdateFeedBaseUrl(process.env),
    app: {
      version: app.getVersion() as AppVersion,
      platform: process.platform,
      arch: process.arch,
      product: applicationIdentity.updateProduct,
    },
    ...(app.isPackaged
      ? { ring: packagedUpdateRing(), allowedRings: applicationIdentity.rings }
      : {}),
    // Starts off, and stays off until the renderer reports the persisted
    // preference. A default of "on" would mean a host that had been told not to
    // check still checked once on every launch, in the window before the
    // setting was read — which is exactly what the switch promises it does not
    // do.
    automaticChecks: false,
    onState: (state) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(IPC_CHANNELS.appUpdateState, state);
      }
    },
  });
  return appUpdateService;
}

function nightlyInstaller(): ReturnType<typeof createNightlyInstaller> {
  if (nightlyInstallerInstance !== undefined) return nightlyInstallerInstance;
  const linux =
    process.platform === "linux"
      ? (() => {
          const nightlyIdentity = desktopIdentity("nightly");
          const appDataDirectory = app.getPath("appData");
          const testHost = resolveDesktopHostRole(nightlyIdentity, "test-data", {
            platform: process.platform,
            home: desktopHomeDirectory(appDataDirectory, process.platform),
            env: process.env,
          });
          return {
            windowStorageDirectory: desktopWindowStorageDirectory(
              nightlyIdentity,
              "",
              appDataDirectory,
            ),
            ...(testHost.kind === "test-host"
              ? { testHostDataDirectory: testHost.dataDirectory }
              : {}),
          };
        })()
      : undefined;
  nightlyInstallerInstance = createNightlyInstaller({
    role: () => ({
      packaged: app.isPackaged,
      flavor: applicationIdentity.flavor,
      platform: process.platform,
      ring: appUpdates().state().ring,
    }),
    executablePath: process.execPath,
    feedBaseUrl: resolveUpdateFeedBaseUrl(process.env),
    app: {
      version: app.getVersion() as AppVersion,
      platform: process.platform,
      arch: process.arch,
    },
    temporaryDirectory: app.getPath("temp"),
    // On macOS, the same signed native component that authenticates Nightly
    // peers; Linux verifies the AppImage via the signed preview feed and receipt.
    native: () =>
      loadDesktopPeerStatus({
        packaged: app.isPackaged,
        platform: process.platform,
        resourcesPath: process.resourcesPath,
      }),
    trash: desktopTrashItem,
    ...(linux === undefined ? {} : { linux }),
  });
  return nightlyInstallerInstance;
}

export function resolveBrowserSurfaceBounds(
  bounds: BrowserSurfaceRequest["bounds"],
  window: {
    readonly getContentBounds: () => { readonly width: number; readonly height: number };
    readonly webContents?: { readonly getZoomFactor: () => number };
  },
): BrowserSurfaceRequest["bounds"] {
  const resolved = resolveRendererBoundsInWindow(
    bounds,
    window.getContentBounds(),
    window.webContents?.getZoomFactor() ?? 1,
  );
  if (resolved === undefined) {
    throw new Error("Octant rejected Browser surface bounds outside the owning window.");
  }
  return resolved;
}

function validateBrowserSurfaceBounds(
  bounds: BrowserSurfaceRequest["bounds"],
  window: { readonly getContentBounds: () => { readonly width: number; readonly height: number } },
): void {
  const content = window.getContentBounds();
  if (
    bounds.x < 0 ||
    bounds.y < RENDERER_SURFACE_TOP_INSET ||
    bounds.width < 1 ||
    bounds.height < 1 ||
    bounds.x + bounds.width > content.width ||
    bounds.y + bounds.height > content.height
  ) {
    throw new Error("Octant rejected Browser surface bounds outside the owning window.");
  }
}

function isStrictRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value as object)
      .sort()
      .join("\0") === [...keys].sort().join("\0")
  );
}

function ownedWindow(event: IpcMainInvokeEvent): BrowserWindow {
  return ownedWindowContext(event).window;
}

// The windows that opened a page of another computer, which sign its requests.
const remoteServerPageSigners = new Map<number, Electron.WebContents>();
// Octant's browser windows for opened pages, by page name, and the origin each
// name is served at now (the forwarder's port is part of it).
const remoteServerPreviews = new RemoteServerPreviews();
const remoteServerPageWindows = new Map<string, BrowserWindow>();
const remoteServerPageOrigins = new Map<string, string>();
let remoteServerPagesInstance: RemoteServerPages | undefined;

/** Makes a window the signer for what it opens, until it is destroyed. */
function registerRemoteServerPageSigner(signer: Electron.WebContents): void {
  if (remoteServerPageSigners.has(signer.id)) return;
  remoteServerPageSigners.set(signer.id, signer);
  const signerId = signer.id;
  signer.once("destroyed", () => {
    remoteServerPageSigners.delete(signerId);
    remoteServerPages().windowClosed(signerId);
  });
}

function remoteServerPages(): RemoteServerPages {
  remoteServerPagesInstance ??= createRemoteServerPages({
    readRecordedPort: () => readRecordedForwarderPort(app.getPath("userData")),
    recordPort: (port) => recordForwarderPort(app.getPath("userData"), port),
    askWindowToSign: (windowId, requestId, request) => {
      const signer = remoteServerPageSigners.get(windowId);
      if (signer === undefined || signer.isDestroyed()) return false;
      signer.send(IPC_CHANNELS.remoteServerPageSign, { requestId, request });
      return true;
    },
    readPageRecords: () => readRecordedRemotePages(app.getPath("userData")),
    writePageRecords: (pages) => recordRemotePages(app.getPath("userData"), pages),
    closePageWindow: closeRemoteServerPageWindow,
    pageStorage: remoteServerPageStorage,
    showInOctantBrowser: showRemoteServerPage,
    openExternal: (url) => shell.openExternal(url),
    pairedTrust: (listenerOrigin) => pairedComputerPins().trustFor(listenerOrigin, false),
    rememberTrust: (origin, previous, next) =>
      pairedComputerPins().rememberTrust(origin, previous, next),
  });
  return remoteServerPagesInstance;
}

function remoteServerPagePartition(name: string): string {
  return `persist:octant-remote-page-${name}`;
}

function closeRemoteServerPageWindow(name: string): void {
  remoteServerPreviews.forget(name);
  const window = remoteServerPageWindows.get(name);
  remoteServerPageWindows.delete(name);
  remoteServerPageOrigins.delete(name);
  if (window !== undefined && !window.isDestroyed()) window.destroy();
}

function remoteServerPageStorage(name: string): PageStoragePort {
  const pageSession = session.fromPartition(remoteServerPagePartition(name));
  return {
    // The whole partition, not one origin: the forwarder's port may have moved.
    clearStorageData: () => pageSession.clearStorageData(),
    clearCache: () => pageSession.clearCache(),
    clearAuthCache: () => pageSession.clearAuthCache(),
  };
}

/**
 * Octant's browser for an opened page uses a persistent
 * partition per page name, which only the person drives. It adds the page's
 * secret to requests for the page's exact origin, keeps navigation on that
 * origin, sends other links to the default browser, and grants no permission.
 */
function showRemoteServerPage(
  page: Parameters<RemoteServerPagesPorts["showInOctantBrowser"]>[0],
): void {
  remoteServerPageOrigins.set(page.name, page.pageOrigin);
  const existing = remoteServerPageWindows.get(page.name);
  if (page.preview === undefined && existing !== undefined && !existing.isDestroyed()) {
    void existing.loadURL(`${page.pageOrigin}/`);
    existing.show();
    existing.focus();
    return;
  }
  const partition = remoteServerPagePartition(page.name);
  const pageSession = session.fromPartition(partition);
  const currentOrigin = () => remoteServerPageOrigins.get(page.name) ?? page.pageOrigin;
  pageSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  pageSession.setPermissionCheckHandler(() => false);
  pageSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const header = pageAccessHeader(details.url, currentOrigin(), (origin) =>
      remoteServerPages().accessFor(origin),
    );
    callback({
      requestHeaders:
        header === undefined
          ? details.requestHeaders
          : { ...details.requestHeaders, [header.name]: header.value },
    });
  });
  const preferences = { partition, sandbox: true, contextIsolation: true, nodeIntegration: false };
  const guard = (contents: Electron.WebContents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (pageNavigation(url, currentOrigin()) === "external") void shell.openExternal(url);
      return { action: "deny" };
    });
    const guardNavigation = (event: { preventDefault(): void }, url: string) => {
      const decision = pageNavigation(url, currentOrigin());
      if (decision === "stay") return;
      event.preventDefault();
      if (decision === "external") void shell.openExternal(url);
    };
    contents.on("will-navigate", (event, url) => guardNavigation(event, url));
    contents.on("will-redirect", (event, url) => guardNavigation(event, url));
  };
  if (page.preview !== undefined) {
    const sender = remoteServerPageSigners.get(page.preview.windowId);
    const owner =
      sender === undefined || sender.isDestroyed() ? null : BrowserWindow.fromWebContents(sender);
    if (owner !== null && !owner.isDestroyed())
      remoteServerPreviews.open(
        owner,
        page.preview.previewId,
        page.name,
        page.pageOrigin,
        preferences,
        guard,
      );
    return;
  }
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    show: false,
    backgroundColor: OPAQUE_WINDOW_COLOR,
    title: remotePageWindowTitle(page.name),
    webPreferences: preferences,
  });
  protectWindowTitle(window);
  window.once("ready-to-show", () => {
    if (!window.isDestroyed()) window.show();
  });
  guard(window.webContents);
  window.on("closed", () => {
    remoteServerPageWindows.delete(page.name);
    remoteServerPageOrigins.delete(page.name);
  });
  remoteServerPageWindows.set(page.name, window);
  void window.loadURL(`${page.pageOrigin}/`);
}

let cachedRendererNavigationPolicy:
  | {
      readonly developmentUrl: string | undefined;
      readonly packagedRendererPath: string;
      readonly policy: ReturnType<typeof createRendererNavigationPolicy>;
    }
  | undefined;
let cachedPackagedRendererPolicy:
  | {
      readonly packagedRendererPath: string;
      readonly policy: ReturnType<typeof createRendererNavigationPolicy>;
    }
  | undefined;

function currentRendererNavigationPolicy(): ReturnType<typeof createRendererNavigationPolicy> {
  const options = rendererNavigationPolicyOptions();
  if (
    cachedRendererNavigationPolicy === undefined ||
    cachedRendererNavigationPolicy.developmentUrl !== options.developmentUrl ||
    cachedRendererNavigationPolicy.packagedRendererPath !== options.packagedRendererPath
  ) {
    cachedRendererNavigationPolicy = {
      developmentUrl: options.developmentUrl,
      packagedRendererPath: options.packagedRendererPath,
      policy: createRendererNavigationPolicy(options),
    };
  }
  return cachedRendererNavigationPolicy.policy;
}

function ownedWindowContext(
  event: IpcMainInvokeEvent,
): Readonly<DesktopWindowContext & { readonly window: BrowserWindow }> {
  const window = BrowserWindow.fromWebContents(event.sender);
  const context = desktopWindows.resolve(window);
  if (!rendererFrameAllowed(event)) {
    throw new Error("Octant rejected an IPC request from an untrusted renderer origin.");
  }
  return context;
}

function ownedTopLevelWindowContext(
  event: IpcMainInvokeEvent,
): Readonly<DesktopWindowContext & { readonly window: BrowserWindow }> {
  const context = ownedWindowContext(event);
  if (event.senderFrame !== context.window.webContents.mainFrame) {
    throw new Error("Octant rejected a non-top-level Browser surface request.");
  }
  if (context.previewOrigin !== null) {
    if (!isWorktreePage(context.previewOrigin, event.senderFrame.url))
      throw new Error("Octant rejected an unexpected preview origin.");
    return context;
  }
  const senderUrl = event.senderFrame.url;
  const developmentUrl = process.env.OCTANT_WEB_URL;
  const allowed =
    developmentUrl === undefined
      ? isPackagedRendererUrl(senderUrl)
      : safeOrigin(senderUrl) === safeOrigin(developmentUrl);
  if (!allowed) throw new Error("Octant rejected an unexpected Browser surface origin.");
  return context;
}

function isPackagedRendererUrl(value: string): boolean {
  const packagedRendererPath = resolve(repositoryRoot(), "apps/web/dist/index.html");
  if (
    cachedPackagedRendererPolicy === undefined ||
    cachedPackagedRendererPolicy.packagedRendererPath !== packagedRendererPath
  ) {
    cachedPackagedRendererPolicy = {
      packagedRendererPath,
      policy: createRendererNavigationPolicy({ packagedRendererPath }),
    };
  }
  return cachedPackagedRendererPolicy.policy.allows(value);
}

function rendererNavigationPolicyOptions() {
  return {
    developmentUrl: process.env.OCTANT_WEB_URL,
    packagedRendererPath: resolve(repositoryRoot(), "apps/web/dist/index.html"),
  } as const;
}

/** The window's own contents, as the Canvas frame guard sees them. */
function canvasFrameGuardWebContents(window: BrowserWindow): CanvasFrameGuardWebContentsPort {
  const contents = window.webContents;
  return {
    onFrameNavigate: (listener) => {
      contents.on("will-frame-navigate", (details) => {
        listener({
          url: details.url,
          isMainFrame: details.isMainFrame,
          preventDefault: () => details.preventDefault(),
        });
      });
    },
    setWebRTCIPHandlingPolicy: (policy) => contents.setWebRTCIPHandlingPolicy(policy),
  };
}

/**
 * The prototype hosts, each started when the first window prepares it: the
 * no-route host, and one for each set of hosts a connector app's page
 * declared, judged to lead to the public internet and started with the
 * routes argument pinning each to its judged address. The packaged app
 * always runs its own entry, so a host is the same executable started with
 * the host's switch; unpackaged, Electron is told which entry to run.
 */
function desktopCanvasPrototypeSurface(): CanvasPrototypeSurfaces {
  if (canvasPrototypeSurface !== undefined) return canvasPrototypeSurface;
  const entry = fileURLToPath(new URL("./entry.mjs", import.meta.url));
  const surface = createCanvasPrototypeSurfaces({
    // The machine's own interface addresses are read on every judgement, as
    // the Allow network proxy reads them, since a laptop's networks change.
    // A server the desktop reaches on another computer is reserved too, by
    // its name and the addresses that name leads to, so an app's page never
    // gets a direct route to it; when that name does not resolve, no app with
    // declared hosts runs.
    pin: async (hosts) =>
      await pinConnectorAppHosts(hosts, {
        lookup: async (host) =>
          (await lookupHost(host, { all: true, verbatim: true })).map((entry) => entry.address),
        server: remoteOctantServerHost(activeServerUrl),
        reserved: () => ({
          addresses: Object.values(networkInterfaces()).flatMap((entries) =>
            (entries ?? []).map((entry) => entry.address),
          ),
          hosts: [],
        }),
      }),
    surfaceFor: (routes) =>
      createCanvasPrototypeSurface({
        routes,
        launchHost: () =>
          spawnCanvasPrototypeHost({
            executable: process.execPath,
            args: [
              ...(app.isPackaged ? [] : [entry]),
              CANVAS_PROTOTYPE_HOST_SWITCH,
              ...canvasPrototypeRoutesArguments(routes),
            ],
          }),
        serverUrl: () => activeServerUrl,
        fetch: globalThis.fetch,
        brokerHeaders: desktopBrokerHeaders,
        platform: process.platform,
      }),
  });
  app.on("will-quit", () => surface.stop());
  canvasPrototypeSurface = surface;
  return surface;
}

/** The window that sent a prototype request, which alone hears that prototype's events. */
function canvasPrototypeOwner(sender: WebContents): CanvasPrototypeOwner {
  return {
    id: sender.id,
    send: (event) => {
      if (!sender.isDestroyed()) sender.send(IPC_CHANNELS.canvasPrototypeEvent, event);
    },
  };
}

function canvasPrototypeOwnerContents(window: BrowserWindow): CanvasPrototypeOwnerContentsPort {
  const contents = window.webContents;
  return {
    id: contents.id,
    onNavigation: (listener) =>
      contents.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) =>
        listener({ isMainFrame, isInPlace }),
      ),
    onRendererGone: (listener) => contents.on("render-process-gone", () => listener()),
    onDestroyed: (listener) => {
      contents.once("destroyed", listener);
      window.once("closed", listener);
    },
  };
}

function rendererNavigationWebContents(window: BrowserWindow): RendererNavigationWebContentsPort {
  return {
    ...guardedWebContents(window.webContents),
    // Present's audience window goes on the display the app is not on.
    blankChildren: {
      audienceWindowOptions: () =>
        presentAudienceWindowOptions(
          screen.getAllDisplays(),
          window.isDestroyed() ? undefined : screen.getDisplayMatching(window.getBounds()).id,
        ),
      takeNavigatorPanel: () => {
        const request = navigatorPanelRequest;
        if (request?.owner !== window) return undefined;
        navigatorPanelRequest = undefined;
        if (
          request.expires < Date.now() ||
          !menuBarOpenThreads.has(window.id) ||
          hostTray === undefined
        )
          return undefined;
        const tray = hostTray.getBounds();
        return navigatorPanelWindowOptions(tray, screen.getDisplayMatching(tray).workArea);
      },
      onChildWindow: (listener) => {
        window.webContents.on("did-create-window", (child, details) => {
          protectWindowTitle(child);
          // The audience's slides are Canvas frames too, held by the same
          // frame and WebRTC guards as the app window's.
          installCanvasFrameGuards(canvasFrameGuardWebContents(child), {
            serverUrl: () => activeServerUrl,
          });
          listener(guardedWebContents(child.webContents));
          if (details.frameName === NAVIGATOR_PANEL_WINDOW_NAME) {
            child.once("ready-to-show", () => {
              if (child.isDestroyed()) return;
              child.show();
              child.focus();
              child.once("blur", () => {
                if (!child.isDestroyed()) child.close();
              });
            });
          }
        });
      },
    },
  };
}

function guardedWebContents(
  contents: WebContents,
): Omit<RendererNavigationWebContentsPort, "blankChildren"> {
  return {
    on: (event, listener) => {
      if (event === "will-navigate") {
        contents.on("will-navigate", (nativeEvent) => {
          listener(nativeEvent, { url: nativeEvent.url });
        });
      } else {
        contents.on("will-redirect", (nativeEvent) => {
          listener(nativeEvent, { url: nativeEvent.url });
        });
      }
    },
    setWindowOpenHandler: (handler) =>
      contents.setWindowOpenHandler((details) => {
        const decision = handler({ url: details.url, frameName: details.frameName });
        return decision.action === "allow"
          ? {
              action: "allow",
              overrideBrowserWindowOptions: { ...decision.overrideBrowserWindowOptions },
            }
          : { action: "deny" };
      }),
  };
}

function safeOrigin(value: string): string | undefined {
  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}

async function flushWindowState(): Promise<void> {
  if (
    mainWindow === undefined ||
    mainWindow.isDestroyed() ||
    nativeStateStore === undefined ||
    stableWindowId === undefined
  ) {
    return;
  }
  await flushNativeWindowState(mainWindow, stableWindowId, nativeStateStore);
}

/**
 * Whether the app is leaving, for the windows it revokes: a quit it accepted
 * (the person's, the system's, a signal's or an update's) or a person's Quit
 * that closes its windows and leaves a host running for other clients. A window
 * the person closes on a running app is neither.
 */
function appIsQuitting(): boolean {
  return desktopQuitAccepted || retainedHostWindows !== undefined;
}

async function closeLocalWindowsForRetainedHost(): Promise<"closed" | "failed"> {
  const expected = interactiveQuitWindows ?? desktopWindows.active().map(({ window }) => window);
  await saveWindowStateWithoutBlocking({ flushWindowState, log: logQuitProblem });
  // This path may run for retention reasons that never asked a question; it
  // must keep its old direct close and its time bound rather than opening a
  // dialog. The set that closes is the set a Files preflight approved — or
  // the set that stood when the close began: a window that appeared or left
  // during the flush was never covered by that decision, and an invalidated
  // approval must never ride the bypass.
  const live = desktopWindows.active().map(({ window }) => window);
  const unchanged =
    expected.length === live.length && expected.every((window) => live.includes(window));
  const stillHeld =
    interactiveQuitWindows === undefined || expected.every((window) => filesClose.holds(window));
  if (!unchanged || !stillHeld) return "failed";
  retainedHostWindows = { windows: live, requireHold: interactiveQuitWindows !== undefined };
  try {
    const pending = live.map(
      (window) =>
        new Promise<boolean>((resolveClosed) => {
          let settled = false;
          const finish = (didClose: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            window.removeListener("closed", closed);
            resolveClosed(didClose);
          };
          const closed = () => finish(true);
          const timer = setTimeout(() => finish(window.isDestroyed()), WINDOW_CLOSE_GRACE_MS);
          window.once("closed", closed);
          try {
            window.close();
          } catch {
            finish(false);
          }
        }),
    );
    const outcomes = await Promise.all(pending);
    return outcomes.every(Boolean) ? "closed" : "failed";
  } finally {
    retainedHostWindows = undefined;
  }
}

async function shutdownSecondaryProjectWindows(): Promise<void> {
  const lifecycles = [...secondaryWindowLifecycles];
  await Promise.all(lifecycles.map((lifecycle) => lifecycle.shutdown(async () => undefined)));
  for (const lifecycle of lifecycles) secondaryWindowLifecycles.delete(lifecycle);
}

/**
 * Tells a person something went wrong while the app keeps running: a notice in
 * the notice stack of the window they are looking at when that window can draw
 * it, otherwise the native notice (a sheet on a visible window, or a small
 * window of its own). A window that does not acknowledge in time never leaves
 * the person without the notice.
 */
function showHostNotice(
  title: string,
  message: string,
  tone: "warning" | "danger" = "warning",
): void {
  void noticeInWindowOrNative({
    window: windowForQuestion("notice"),
    notice: { title, detail: message, tone },
    notify: windowAsk.notify,
    native: () => showNoticeWithoutBlocking(mainWindow, title, message),
  });
}

/**
 * The window a question for the whole app goes to, if any window should be
 * asked at all (see `chooseQuestionWindow`); otherwise the native fallback.
 */
function windowForQuestion(purpose: "quit" | "notice"): BrowserWindow | undefined {
  const focused = BrowserWindow.getFocusedWindow();
  return chooseQuestionWindow({
    open: desktopWindows.active().map(({ window }) => window),
    focused,
    main: mainWindow,
    appActive: focused !== null,
    purpose,
  });
}

async function confirmQuitWithActiveWork(
  snapshot: ReturnType<typeof hostLifecycle.snapshot>,
): Promise<boolean> {
  const copy = buildQuitConfirmation(snapshot);
  const options = {
    type: "warning" as const,
    ...copy,
    buttons: [...copy.buttons],
  };
  const response = await askQuitConfirmation({
    copy,
    askWindow: (question) => {
      const window = windowForQuestion("quit");
      return window === undefined
        ? Promise.resolve({ status: "unavailable" })
        : windowAsk.ask(window, {
            title: question.title,
            message: question.message,
            detail: question.detail,
            buttons: question.buttons,
            cancelId: question.cancelId,
          });
    },
    // A window-less box would block an update restart or the system's exit.
    nativeAllowed: () => !quittingForNativeUpdate && !systemShuttingDown(),
    askNative: async () =>
      (mainWindow === undefined
        ? await dialog.showMessageBox(options)
        : await dialog.showMessageBox(mainWindow, options)
      ).response,
  });
  return response === 1;
}

function logQuitProblem(message: string): void {
  writeDiagnostic(message);
}

// Ends the app when graceful shutdown stalls. It first kills the processes the
// current launch owns, including acquisitions completed after quit acceptance.
// Failed cleanup keeps that owner reachable until the deadline fires.
function forceExitAfterStalledQuit(): () => void {
  let exiting = false;
  return () => {
    if (exiting) return;
    exiting = true;
    logQuitProblem("Octant quit did not finish in time; ending the application.");
    desktopHostLaunch?.forceStop();
    if (acceptedQuitLaunch !== desktopHostLaunch) acceptedQuitLaunch?.forceStop();
    app.exit(0);
  };
}

let desktopPeerStatusOwner: ReturnType<typeof ownDesktopPeerStatus> | undefined;
let nightlyWindowLeases: ReturnType<typeof ownNightlyWindowLeases> | undefined;
const desktopClientLifetime = createDesktopClientLifetime({
  currentNightlyWindows: () => nightlyWindowLeases?.lifetimeWindowCount() ?? 0,
  closeLocalWindows: closeLocalWindowsForRetainedHost,
  quitHost: quitHostAfterLastClient,
});

async function quitHostAfterLastClient(
  stillRequested: () => boolean = () => (nightlyWindowLeases?.lifetimeWindowCount() ?? 0) === 0,
): Promise<"accepted" | "cancelled"> {
  const plan = planHostQuitAfterLastClient({
    quitPrepared,
    preparingQuit,
    quittingForNativeUpdate,
  });
  if (plan.action === "already-prepared") return "accepted";
  if (plan.action === "already-preparing") return "cancelled";
  quitCanPrompt = plan.interactive;
  preparingQuit = true;
  await prepareToQuit(plan.checkStillRequested ? stillRequested : undefined);
  return quitAccepted ? "accepted" : "cancelled";
}

function closeBrowserAdmissionForQuit(): void {
  browserQuitCleanup ??= browserSurfaceHost?.persistentOwner?.close();
  // The flush can outlast native cleanup. Join this same result below without
  // leaving a rejected cleanup unobserved while window state is being saved.
  void browserQuitCleanup?.catch(() => undefined);
}

async function stopHostForQuit(): Promise<void> {
  disposeKeepAwake();
  disposeDesktopRemoteUpdate();
  closeBrowserAdmissionForQuit();
  const browserStopped = browserQuitCleanup;
  const prototypesStopped = canvasPrototypeSurface?.stop();
  const hostStopped = (async () => {
    await shutdownSecondaryProjectWindows();
    await projectWindowLifecycle.shutdown(async () => {
      const result = await hostLifecycle.prepareQuit(() => true);
      if (result === "cancelled") throw new Error("Octant quit was cancelled.");
      const retained = desktopHostLaunch;
      if (retained !== undefined) await closeDesktopHostLaunch(retained);
    });
  })();
  const native = desktopPeerStatusOwner?.close();
  const windows = nightlyWindowLeases?.close();
  const [hostResult, prototypeResult, nativeResult, windowsResult, browserResult] =
    await Promise.allSettled([hostStopped, prototypesStopped, native, windows, browserStopped]);
  const windowsFailed =
    windowsResult.status === "rejected" || windowsResult.value?.kind === "failed";
  const nativeFailed = nativeResult.status === "rejected" || nativeResult.value?.kind === "failed";
  if (windowsFailed) logQuitProblem("Octant could not finish closing its Nightly window leases.");
  if (nativeFailed) logQuitProblem("Octant could not finish closing its desktop status endpoint.");
  if (hostResult.status === "rejected") throw hostResult.reason;
  if (prototypeResult.status === "rejected") throw prototypeResult.reason;
  if (prototypeResult.value?.status === "failed") {
    throw new Error(`Artifact prototype shutdown failed: ${prototypeResult.value.reason}.`);
  }
  // Native close can retain an OS launch after its deadline. Report failure
  // only after every sibling has settled, so quit never records it as clean.
  if (
    windowsFailed ||
    nativeFailed ||
    browserResult.status === "rejected" ||
    browserResult.value === "unconfirmed"
  )
    throw new Error("Octant could not finish closing its native desktop owners.");
}

function finishQuit(): void {
  try {
    disposeKeepAwake();
    disposeDesktopRemoteUpdate();
  } catch (error) {
    logQuitProblem(`Octant could not release sleep prevention at quit: ${String(error)}`);
  }
  try {
    destroyHostTray();
  } catch (error) {
    logQuitProblem(`Octant could not remove its menu bar item at quit: ${String(error)}`);
  }
  quitPrepared = true;
  preparingQuit = false;
  armQuitDeadline({
    forceExit: forceExitAfterStalledQuit(),
    boundMs: WINDOW_CLOSE_GRACE_MS,
  });
  app.quit();
}

async function prepareToQuit(stillRequested?: () => boolean): Promise<void> {
  const interactive = quitCanPrompt && !quittingForNativeUpdate;
  quitCanPrompt = false;
  let accepted = true;
  if (interactive) {
    try {
      accepted = await evaluateQuitRequest({
        refreshActivity: refreshHostActivity,
        snapshot: hostLifecycle.snapshot,
        confirm: confirmQuitWithActiveWork,
      });
    } catch (error) {
      // Quit stays cancelled when the question could not be asked: the
      // confirmation protects running work, and the person can ask again.
      logQuitProblem(`Octant could not confirm the quit: ${String(error)}`);
      accepted = false;
    }
  }
  if (!accepted || stillRequested?.() === false) {
    // The windows a Files preflight held go back to the person.
    filesClose.releaseAll();
    interactiveQuitWindows = undefined;
    preparingQuit = false;
    settingsRelaunch.quitCancelled();
    resumeFrontendRecovery();
    // A native or portable-image update restart may have arrived while the
    // interactive confirmation dialog was open; re-enter quit now that it ended.
    if (quittingForNativeUpdate) app.quit();
    return;
  }
  if (interactive && interactiveQuitWindows !== undefined) {
    // The quit may commit only to the set the Files preflight asked: every
    // window it approved must still stand live and held, and nothing may
    // have joined the set since its own check.
    const live = desktopWindows.active().map(({ window }) => window);
    const stillApproved =
      interactiveQuitWindows.every((expected) => live.includes(expected)) &&
      live.every(
        (window) => interactiveQuitWindows?.includes(window) === true && filesClose.holds(window),
      );
    if (!stillApproved) {
      filesClose.releaseAll();
      interactiveQuitWindows = undefined;
      preparingQuit = false;
      settingsRelaunch.quitCancelled();
      resumeFrontendRecovery();
      if (quittingForNativeUpdate) app.quit();
      return;
    }
  }
  desktopQuitAccepted = true;
  settingsRelaunch.quitAccepted();
  hostLifecycle.acceptQuit();
  desktopBackendSupervisor.release();
  // Closing admission here fences a client arriving during the later flush.
  quitAccepted = true;
  endFrontendTransitions();
  // A person's quit asks the host to hold, not continue, the turns it cuts
  // off; a quit the system asked for continues them at the next start. Sent
  // before the host stops, while it still answers, and bounded so it never
  // holds the quit.
  await reportPersonQuit({
    interactive,
    systemShuttingDown: systemShuttingDown(),
    host: hostLifecycle.snapshot(),
    brokerHeaders: desktopBrokerHeaders(),
    fetch: globalThis.fetch,
  });
  // Armed only once the quit is accepted, so the time a person spends on the
  // confirmation does not count against it.
  armQuitDeadline({
    forceExit: forceExitAfterStalledQuit(),
  });
  await shutDownForQuit({
    closeAdmission: closeBrowserAdmissionForQuit,
    flushWindowState,
    stopHost: stopHostForQuit,
    log: logQuitProblem,
  });
  finishQuit();
}

let keepAwakeController: KeepAwakeController | undefined;
function ensureKeepAwake(): KeepAwakeController {
  if (keepAwakeController === undefined) {
    keepAwakeController = new KeepAwakeController({
      powerSaveBlocker,
      powerMonitor,
      readWork: async () =>
        await readDesktopAgentWork({
          host: hostLifecycle.snapshot(),
          brokerHeaders: desktopBrokerHeaders,
          fetch: globalThis.fetch,
          onHostLost: () => keepAwakeController?.hostStopped(),
        }),
      onStatusChanged: (status) => {
        for (const window of BrowserWindow.getAllWindows()) {
          if (!window.isDestroyed()) {
            window.webContents.send(IPC_CHANNELS.keepAwakeStatus, status);
          }
        }
      },
    });
    keepAwakeController.start();
  }
  return keepAwakeController;
}

function disposeKeepAwake(): void {
  const controller = keepAwakeController;
  keepAwakeController = undefined;
  controller?.dispose();
}

let desktopRemoteUpdateController: DesktopRemoteUpdateController | undefined;
function ensureDesktopRemoteUpdate(): DesktopRemoteUpdateController {
  if (desktopRemoteUpdateController === undefined) {
    desktopRemoteUpdateController = new DesktopRemoteUpdateController({
      readPending: async () =>
        await readDesktopHostUpdatePending({
          host: hostLifecycle.snapshot(),
          brokerHeaders: desktopBrokerHeaders,
          fetch: globalThis.fetch,
          onHostLost: () => desktopRemoteUpdateController?.hostStopped(),
        }),
      reportUpdate: async (report) =>
        await postDesktopHostUpdateReport({
          host: hostLifecycle.snapshot(),
          brokerHeaders: desktopBrokerHeaders,
          fetch: globalThis.fetch,
          report,
          onHostLost: () => desktopRemoteUpdateController?.hostStopped(),
        }),
      updater: appUpdates(),
      readWorkInFlight: () =>
        workInFlight({
          refreshActivity: refreshHostActivity,
          snapshot: hostLifecycle.snapshot,
        }),
    });
    desktopRemoteUpdateController.start();
  }
  return desktopRemoteUpdateController;
}

function disposeDesktopRemoteUpdate(): void {
  const controller = desktopRemoteUpdateController;
  desktopRemoteUpdateController = undefined;
  controller?.dispose();
}

let deferredDesktopPeerOwnership: (() => void) | undefined;
let postShowBackgroundServicesStarted = false;

/**
 * Starts non-critical background pollers, the menu-bar tray, and packaged peer
 * ownership once the first window is visible (deferred off the cold-start path
 * so native bundle validation and loopback polls never delay first paint).
 */
function schedulePostShowBackgroundServices(): void {
  if (postShowBackgroundServicesStarted || preparingQuit || quitPrepared) return;
  postShowBackgroundServicesStarted = true;
  setImmediate(() => {
    if (preparingQuit || quitPrepared) return;
    ensureHostTray();
    ensureKeepAwake();
    ensureDesktopRemoteUpdate();
    deferredDesktopPeerOwnership?.();
    void refreshHostActivity().catch((error: unknown) => {
      logQuitProblem(`Octant could not refresh host activity at launch: ${String(error)}`);
    });
  });
}

let keepHostAfterWindowClose = false;
function rememberBackgroundHost(state: BackgroundHostState): BackgroundHostState {
  if (state.status === "available" && state.failure !== "background-service") {
    keepHostAfterWindowClose = state.backgroundService;
  }
  return state;
}

let backgroundHostSettings: BackgroundHostSettings | undefined;
function backgroundHost(): BackgroundHostSettings {
  if (backgroundHostSettings !== undefined) return backgroundHostSettings;
  const supported = app.isPackaged && applicationIdentity.flavor === "stable";
  let service;
  if (supported && process.platform === "win32") {
    service = windowsBackgroundService(app, process.execPath);
  } else if (supported && (process.platform === "darwin" || process.platform === "linux")) {
    service = userServiceStartup(
      createUserServiceManager({
        paths: desktopPosixHostPaths(),
        uid: process.getuid?.() ?? 0,
        // An AppImage unmounts its internal executable when the app exits.
        executable:
          process.platform === "linux"
            ? (process.env.APPIMAGE ?? process.execPath)
            : process.execPath,
        hostArguments: [DESKTOP_HOST_ONLY_SWITCH, DESKTOP_BACKGROUND_SERVICE_SWITCH],
      }),
    );
  }
  backgroundHostSettings = createBackgroundHostSettings({
    service,
    loginItem:
      process.platform === "darwin"
        ? {
            read: () => app.getLoginItemSettings().openAtLogin,
            write: (openAtLogin) => app.setLoginItemSettings({ openAtLogin }),
          }
        : undefined,
  });
  return backgroundHostSettings;
}

async function handleFatalStartup(error: unknown): Promise<void> {
  startupFailed = true;
  preparingQuit = true;
  desktopQuitAccepted = true;
  hostLifecycle.acceptQuit();
  desktopBackendSupervisor.release();
  // A host that refused with its own record gets the recovery screen, which
  // offers the repairs that refusal allows; the Windows host keeps its store in
  // a native owned profile the offline maintenance command does not open.
  const refusal = desktopWindowsHost === undefined ? readHostStartupRefusal(error) : undefined;
  if (error instanceof ServerExitedBeforeReady) {
    // The error already carries the redacted stderr tail after its first line.
    await keepHostCrashRecord(refusal?.category ?? exitReasonOf(error), async () =>
      error.message.split("\n").slice(1),
    );
  }
  if (refusal !== undefined) {
    const choice = await showHostRecovery({
      refusal,
      commandName: applicationIdentity.commandName,
      ...desktopMaintenanceProcess(),
      supportBundle: {
        defaultDirectory: app.getPath("downloads"),
        build: (now) =>
          buildRecoverySupportBundle({
            bundleId: randomUUID(),
            now,
            octantVersion: app.getVersion(),
            runtime: `electron ${process.versions.electron}`,
            dataDirectory: desktopDataDirectory,
            serviceLogPath: desktopPosixHostPaths().serviceLogPath,
            homeDirectory: homedir(),
          }),
      },
    }).catch(() => "quit" as const);
    // Starting again is a fresh launch: the refused start already released
    // everything it held, and a relaunch reuses the ordinary startup path.
    if (choice === "retry") app.relaunch();
    armQuitDeadline({
      forceExit: forceExitAfterStalledQuit(),
    });
    await shutDownForQuit({
      closeAdmission: closeBrowserAdmissionForQuit,
      flushWindowState: async () => undefined,
      stopHost: stopHostForQuit,
      log: logQuitProblem,
    });
    finishQuit();
    return;
  }
  await quitAfterStartupFailure({
    message: formatDesktopStartupFailure(error),
    log: logQuitProblem,
    showFailure: (message, control) => {
      const repair = startupFailureRepair(error, {
        makePrivate: (path) => makeHostRuntimeDirectoryPrivate(path, process.getuid?.() ?? -1),
        relaunch: () => app.relaunch(),
        quit: control.quit,
        log: logQuitProblem,
      });
      const byHand = desktopStartupFailureByHand(error);
      return showStartupFailure({
        title: "Octant could not start",
        commandName: applicationIdentity.commandName,
        message,
        ...control,
        ...(repair === undefined ? {} : { alternative: repair }),
        ...(byHand === undefined ? {} : { byHand }),
      });
    },
    shutDown: () =>
      shutDownForQuit({
        closeAdmission: closeBrowserAdmissionForQuit,
        flushWindowState: async () => undefined,
        stopHost: stopHostForQuit,
        log: logQuitProblem,
      }),
    onQuitRequested: (quit) => {
      quitAfterFailedStartup = quit;
    },
    armDeadline: () => armQuitDeadline({ forceExit: forceExitAfterStalledQuit() }),
    finish: () => {
      destroyFailureWindows();
      finishQuit();
    },
  });
}

function confirmPairedClose(
  event: { readonly preventDefault: () => void },
  window: BrowserWindow,
  close: () => void,
) {
  if (
    quittingForNativeUpdate ||
    systemShuttingDown() ||
    quitFromSignal ||
    quitPrepared ||
    window.isDestroyed() ||
    filesClose.holds(window)
  )
    return;
  event.preventDefault();
  void filesClose.prepare(window).then((allowed) => {
    if (allowed && filesClose.holds(window) && !window.isDestroyed()) close();
  });
}

let pairedWindow: BrowserWindow | undefined;
let pairedControlsInstalled = false;

// A paired window owns no Project identity. Only its top-level page can use
// the saved pairings, and no local server URL or capability reaches it.
const openPairedWindow = createSingleFlight(async () => {
  if (pairedWindow && !pairedWindow.isDestroyed()) {
    if (pairedWindow.isMinimized()) pairedWindow.restore();
    pairedWindow.show();
    pairedWindow.focus();
    return;
  }
  if (!pairedControlsInstalled) {
    const authorize = (event: IpcMainInvokeEvent) => {
      const window = pairedWindow;
      if (
        !window ||
        window.isDestroyed() ||
        event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame ||
        !currentRendererNavigationPolicy().allows(event.senderFrame.url)
      ) {
        throw new Error("Octant rejected a request outside the paired computer window.");
      }
      return window;
    };
    installComputerControls(authorize);
    ipcMain.handle(IPC_CHANNELS.filesCloseReply, (event, payload: unknown) =>
      filesClose.reply(authorize(event), payload),
    );
    pairedControlsInstalled = true;
  }
  installTrustedRendererRequestHeaders();
  const window = new BrowserWindow({
    width: 1120,
    height: 840,
    minWidth: 560,
    minHeight: 500,
    title: applicationIdentity.productName,
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      preload: resolve(dirname(fileURLToPath(import.meta.url)), DESKTOP_PRELOAD_FILENAME),
      additionalArguments: ["--octant-paired-client"],
    },
  });
  protectWindowTitle(window);
  pairedWindow = window;
  filesClose.install(window);
  window.on("close", (event) => confirmPairedClose(event, window, () => window.close()));
  window.once("closed", () => {
    if (pairedWindow === window) pairedWindow = undefined;
  });
  installRendererNavigationGuards(
    rendererNavigationWebContents(window),
    rendererNavigationPolicyOptions(),
  );
  installCanvasFrameGuards(canvasFrameGuardWebContents(window), { serverUrl: () => undefined });
  window.once("ready-to-show", () => {
    if (!window.isDestroyed()) window.show();
  });
  try {
    if (process.env.OCTANT_WEB_URL) await window.loadURL(process.env.OCTANT_WEB_URL);
    else await window.loadFile(resolve(repositoryRoot(), "apps/web/dist/index.html"));
  } catch (error) {
    if (!window.isDestroyed()) window.destroy();
    throw error;
  }
});

const requestWindow = pairedWindowsOnly
  ? openPairedWindow
  : createSingleFlight(() => desktopClientLifetime.openLocalWindow(createWindow));
async function ensureMenuWindow(): Promise<void> {
  if (!(await desktopClientLifetime.reopen())) throw new Error("Octant is closing.");
  if (mainWindow !== undefined && !mainWindow.isDestroyed()) return;
  if (preparingQuit || quitPrepared) {
    throw new Error("Octant is closing.");
  }
  await requestWindow();
}

const requestActiveWindow = async () => {
  if (!(await desktopClientLifetime.reopen())) return;
  if (process.platform === "darwin") void app.dock?.show();
  await requestProjectWindowWhileRunning({
    isTearingDown: () => preparingQuit || quitPrepared,
    request: async () => {
      await requestWindow();
      // Dock activation can find a workspace opened solely to host quick chat.
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) mainWindow.show();
    },
    handleFailure: handleFatalStartup,
  });
};

// An unexpected renderer exit should not leave the running app headless, but a
// renderer that keeps dying must not reopen forever: allow at most two
// automatic recoveries in a minute, then wait for the user to re-activate.
// "clean-exit" and "killed" cover normal window teardown, where reopening would
// resurrect every deliberately closed window.
export function shouldRecoverWindowAfterRendererExit(reason: string): boolean {
  return reason !== "clean-exit" && reason !== "killed";
}

const rendererRecoveryTimestamps: number[] = [];
let pendingRendererRecoveries = 0;

/** Whether a renderer exit may be recovered now; a recovery it admits counts against the budget. */
function admitsRendererRecovery(reason: string): boolean {
  const now = Date.now();
  const recent = rendererRecoveryTimestamps.filter((at) => now - at <= 60_000);
  if (
    !shouldRecoverWindowAfterRendererExit(reason) ||
    !desktopClientLifetime.localWindowAdmission()() ||
    recent.length >= 2
  ) {
    return false;
  }
  rendererRecoveryTimestamps.length = 0;
  rendererRecoveryTimestamps.push(...recent, now);
  return true;
}

async function recoverWindowAfterRendererExit(
  reason: string,
  retireWindow: () => void,
): Promise<void> {
  if (!admitsRendererRecovery(reason)) {
    retireWindow();
    return;
  }
  // Destroying the last window emits window-all-closed synchronously. Retain
  // this recovery before destroying it, through the replacement's preparation;
  // explicit quit still goes through the normal lifetime/admission checks.
  pendingRendererRecoveries++;
  try {
    retireWindow();
    await requestActiveWindow();
  } finally {
    pendingRendererRecoveries--;
  }
}

/**
 * Whether the quit shortcut needs a second press. The renderer reports the
 * person's setting once settings load; until then the guard stays on.
 */
let quitShortcutNeedsSecondPress = true;

const quitShortcutGuard = createQuitShortcutGuard({
  now: () => performance.now(),
  needsSecondPress: () => quitShortcutNeedsSecondPress,
  showNotice: () => {
    // An opened server page has no preload bridge, so a hint sent there is never
    // shown; only a shell window that registered as a trusted renderer can show it.
    const focused = BrowserWindow.getFocusedWindow();
    const window =
      focused !== null && trustedRendererWebContentsIds.has(focused) ? focused : mainWindow;
    if (window === undefined || window.isDestroyed()) return false;
    window.webContents.send(IPC_CHANNELS.quitShortcutHint);
    return true;
  },
  quit: requestInteractiveQuit,
});

/** A person's quit: it may close only local windows, and asks before stopping running work. */
function requestInteractiveQuit(): void {
  const decision = decideInteractiveQuit({
    startupFailed,
    preparingQuit,
    quitPrepared,
    quitAccepted,
    quitCanPrompt,
    quittingForNativeUpdate,
    systemShuttingDown: systemShuttingDown(),
  });
  if (decision === "end-failed-start") {
    // before-quit hands it to the failed start's quit or the recovery screen.
    app.quit();
    return;
  }
  if (decision === "already-quitting") return;
  // A PUT already in flight may have committed. Ask the windows that
  // actually survive it. Forced exits bypass this interactive path.
  if (stagedFrontends.size > 0) {
    quitAfterFrontendCommit = true;
    return;
  }
  // One preflight owns the question at a time; a second ask joins nothing —
  // and must not cancel the relaunch the in-flight preflight owns.
  if (filesClose.preflighting() || interactiveQuitWindows !== undefined) return;
  const windows = () => desktopWindows.active().map(({ window }) => window);
  // The set the preflight asks is the set the quit may later commit to.
  const expected = windows();
  void filesClose.prepareAll(windows).then(
    (allowed) => {
      const live = windows();
      const committed =
        allowed &&
        !preparingQuit &&
        !quitPrepared &&
        !quitAccepted &&
        !quittingForNativeUpdate &&
        !systemShuttingDown() &&
        expected.length === live.length &&
        expected.every((window) => live.includes(window) && filesClose.holds(window));
      if (!committed) {
        // The quit is off: the holds this preflight left go back, and the
        // relaunch intent returns to whoever asked for it next. Only an
        // allowed preflight left holds; a refused one already gave its own
        // back, and a request it did not open (a window already asking) is
        // not this quit's to release.
        if (allowed) for (const window of expected) filesClose.release(window);
        settingsRelaunch.quitCancelled();
        resumeFrontendRecovery();
        return;
      }
      interactiveQuitWindows = expected;
      quitCanPrompt = true;
      app.quit();
    },
    (error) => {
      resumeFrontendRecovery();
      logQuitProblem(`Octant could not ask its windows before quitting: ${String(error)}`);
    },
  );
}

// The chords the View menu shows, as the front window last reported them.
let viewMenuShortcuts: ViewMenuShortcuts = DEFAULT_VIEW_MENU_SHORTCUTS;

function installApplicationMenu(): void {
  const focused = worktreeEntry ? BrowserWindow.getFocusedWindow() : null;
  const worktree =
    focused === null
      ? undefined
      : desktopWindows
          .active()
          .find(({ window }) => window === focused)
          ?.worktree?.menu(focused);
  const developerTools = developerToolsAllowed({
    packaged: app.isPackaged,
    version: app.getVersion(),
  });
  const options = {
    appName: app.name,
    ...(worktree === undefined ? {} : { worktree }),
    developerTools,
    viewShortcuts: viewMenuShortcuts,
    pageIsInert: windowAsk.dialogOpen,
    onViewCommand: (command: ViewMenuCommand) => {
      const window = BrowserWindow.getFocusedWindow() ?? mainWindow;
      if (window === undefined || window.isDestroyed()) return;
      window.webContents.send(IPC_CHANNELS.viewMenuCommand, command);
    },
    onQuit: (request: { readonly viaShortcut: boolean }) => quitShortcutGuard.request(request),
    onOpenSettings: () => {
      const window = BrowserWindow.getFocusedWindow() ?? mainWindow;
      if (window === undefined || window.isDestroyed()) return;
      window.webContents.send(IPC_CHANNELS.openSettings);
    },
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      process.platform === "darwin"
        ? buildApplicationMenuTemplate(options)
        : buildWindowsLinuxMenuTemplate(options),
    ),
  );
}

function acceptDesktopDeepLink(value: string): void {
  try {
    const target = parseDesktopDeepLink(value, applicationIdentity.scheme);
    if (mainWindow === undefined || mainWindow.isDestroyed()) pendingDesktopDeepLinks.push(target);
    else mainWindow.webContents.send(IPC_CHANNELS.desktopDeepLink, target);
  } catch {
    // Invalid or authority-bearing links are ignored without changing application state.
  }
}

/**
 * Packaged Linux Octant listens in its private runtime folder, and each launch
 * from an AppImage records that image so a Nightly can start this Octant's
 * host later. A failure leaves Nightly refused, never Octant unable to start.
 */
async function prepareLinuxPeerEndpoint(): Promise<void> {
  try {
    await prepareHostRuntimePaths(desktopPosixHostPaths());
    await writeLinuxLauncherRecord({
      recordPath: desktopPosixHostPaths().launcherRecordPath,
      appImage: process.env.APPIMAGE,
    });
  } catch (error) {
    logQuitProblem(`Octant could not record its launcher for Octant Nightly: ${String(error)}`);
  }
}

function startDesktopInstance(): void {
  const launch = packagedLaunch;
  const withoutWindow = launch?.kind === "host-only";
  const hasSingleInstanceLock = app.requestSingleInstanceLock({ withoutWindow });
  if (!hasSingleInstanceLock) {
    app.quit();
    return;
  }
  app.setAsDefaultProtocolClient(applicationIdentity.scheme);
  let windowRequestedBeforeReady = false;
  app.on("open-url", (event, url) => {
    event.preventDefault();
    if (!pairedWindowsOnly) acceptDesktopDeepLink(url);
    if (app.isReady()) void requestActiveWindow();
    else windowRequestedBeforeReady = true;
  });
  app.on("second-instance", (_event, commandLine, _directory, data) => {
    // A concurrent Nightly launch joins this owner without opening its shell.
    // Chromium may add its own arguments before delivering commandLine.
    if (
      typeof data === "object" &&
      data !== null &&
      "withoutWindow" in data &&
      data.withoutWindow === true
    )
      return;
    for (const argument of commandLine)
      if (!pairedWindowsOnly && argument.startsWith(`${applicationIdentity.scheme}://`))
        acceptDesktopDeepLink(argument);
    if (app.isReady()) void requestActiveWindow();
    else windowRequestedBeforeReady = true;
  });
  for (const argument of process.argv)
    if (!pairedWindowsOnly && argument.startsWith(`${applicationIdentity.scheme}://`))
      acceptDesktopDeepLink(argument);
  void app
    .whenReady()
    .then(async () => {
      systemShuttingDown = watchSystemShutdown({
        powerMonitor,
        onSessionEnd: (listener) =>
          app.on("browser-window-created", (_event, window) => {
            window.on("query-session-end", listener);
            window.on("session-end", listener);
          }),
      });
      // A signal Electron already took before ready started a quit and left
      // the default action behind, which a handler added now would replace.
      const quitState = () => ({
        preparingQuit,
        quitPrepared,
        askingAboutUnsavedEdits: filesClose.preflighting(),
      });
      if (process.platform !== "win32" && signalStartsForcedQuit(quitState())) {
        // Electron turns these signals into the same quit the Dock's Quit
        // sends, so on macOS with a window open a SIGTERM met the unsaved-edits
        // check and the session confirmation, which nobody can answer (found
        // by reading the quit path, 2026-12-16). Electron installs its own
        // handlers after the main script has run, so only a handler added from
        // here replaces them. Each is taken once, as Electron does: a second
        // signal ends the process.
        for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
          process.once(signal, () => {
            if (!signalStartsForcedQuit(quitState())) {
              writeDiagnostic(`Octant got ${signal} during a quit already under way.`);
              return;
            }
            writeDiagnostic(`Octant is quitting on ${signal} and asks nothing first.`);
            quitFromSignal = true;
            app.quit();
          });
        }
      }
      if (process.platform === "darwin") {
        // The update restart closes windows itself before `before-quit` runs:
        // anything a Files question still holds is released, not asked.
        electronAutoUpdater.on("before-quit-for-update", () => {
          markNativeUpdateQuit();
        });
      }
      if (pairedClient) {
        const saved = pairedUpdatePreferences(desktopDataDirectory);
        if (saved) {
          appUpdates().setRing(saved.ring);
          if (saved.automaticChecks) appUpdates().setAutomaticChecks(true);
        }
        app.on("activate", requestActiveWindow);
        await requestActiveWindow();
        return;
      }
      // Touch ID with Octant's Keychain group alone, and only in a macOS build
      // signed with that group; without the call no platform passkey request
      // is served.
      const passkeys = passkeyPlatformOptions(packagedRuntimeManifest, process.platform);
      if (passkeys !== undefined) app.configureWebAuthn(passkeys);
      if (launch?.kind === "host-only" && launch.backgroundService) {
        keepHostAfterWindowClose = true;
      } else if (!withoutWindow && process.platform !== "darwin") {
        // Querying systemd/Windows startup settings can invoke an external tool;
        // do not block first-window creation waiting on it.
        void backgroundHost()
          .read()
          .then(rememberBackgroundHost, (error) => {
            logQuitProblem(`Octant could not read its startup setting: ${String(error)}`);
          });
      }
      let peerOwnershipStarted = false;
      const ensureDesktopPeerOwnership = async (): Promise<void> => {
        if (peerOwnershipStarted || preparingQuit || quitPrepared) return;
        if (applicationIdentity.flavor !== "stable") return;
        peerOwnershipStarted = true;
        const linux = app.isPackaged && process.platform === "linux";
        if (linux) await prepareLinuxPeerEndpoint();
        const native = loadDesktopPeerStatus({
          packaged: app.isPackaged,
          platform: process.platform,
          resourcesPath: process.resourcesPath,
          ...(desktopWindowsHost === undefined
            ? {}
            : {
                windows: {
                  profileId: desktopWindowsHost.paths.profileId,
                  version: app.getVersion(),
                },
              }),
          ...(linux
            ? {
                linux: {
                  windowsSocketPath: desktopPosixHostPaths().windowsSocketPath,
                  launcherRecordPath: desktopPosixHostPaths().launcherRecordPath,
                  version: app.getVersion(),
                },
              }
            : {}),
        });
        if (native !== undefined) {
          desktopPeerStatusOwner = ownDesktopPeerStatus(native);
          const protocol = desktopWindowProtocol(native);
          if (protocol !== undefined)
            nightlyWindowLeases = ownNightlyWindowLeases({
              native: protocol,
              host: () =>
                quitAccepted || activeServerUrl === undefined || serverInstanceId === undefined
                  ? undefined
                  : {
                      origin: new URL(activeServerUrl).origin,
                      instanceId: serverInstanceId,
                      desktopBridgeSecret,
                    },
              onClientLifetimeCountChanged: () => desktopClientLifetime.nightlyWindowsChanged(),
              closeOwnerContexts: async (windowId) => {
                await browserSurfaceHost?.closeOwnerContexts(windowId);
              },
            });
        }
      };
      deferredDesktopPeerOwnership = () => {
        void ensureDesktopPeerOwnership().catch((error: unknown) => {
          logQuitProblem(`Octant could not register desktop peer status: ${String(error)}`);
        });
      };
      if (withoutWindow) {
        if (process.platform === "darwin") app.dock?.hide();
        // The background service's host has no Nightly client to wait for: it
        // runs until an explicit quit. Only a Nightly-owned launch arms the
        // first-window grace that stops the host when no client arrives.
        const waitForFirstNightlyWindow =
          launch.backgroundService === true
            ? () => {}
            : desktopClientLifetime.firstNightlyWindowWait();
        await startHostFromMenu();
        waitForFirstNightlyWindow();
        await ensureDesktopPeerOwnership();
      }
      if (!pairedWindowsOnly) installApplicationMenu();
      // macOS can emit activate during the initial launch. Once the host is
      // ready, a Dock reopen is an explicit request for a window.
      app.on("activate", requestActiveWindow);
      if (!withoutWindow || windowRequestedBeforeReady) {
        await requestActiveWindow();
        // Ensure peer ownership and background services still start even if
        // `requestActiveWindow()` exited early without emitting `ready-to-show`.
        schedulePostShowBackgroundServices();
      }
    })
    .catch(handleFatalStartup);
}

// A launch started by a self-update waits for the instance it replaces to stop
// before asking for the lock. It does not release the lock early or retry it:
// the first would let two hosts share one data directory, the second would
// raise `second-instance` on an instance that is shutting down. An ordinary
// launch takes the synchronous path it always has.
const replacedProcessId = takeReplacedProcessId(process.env);
if (replacedProcessId === undefined) startDesktopInstance();
else {
  void waitForReplacedProcessExit({
    processId: replacedProcessId,
    boundMs: REPLACED_PROCESS_WAIT_BOUND_MS,
    pollMs: REPLACED_PROCESS_POLL_MS,
    // Elapsed time, not the wall clock: a clock correction or a sleep while the
    // old instance stops must not spend, or stretch, the bound.
    now: () => performance.now(),
    isAlive: defaultProcessIsAlive(),
    sleep: (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms)),
  }).then(startDesktopInstance, handleFatalStartup);
}
app.on("window-all-closed", () => {
  if (
    process.platform !== "darwin" &&
    !keepHostAfterWindowClose &&
    !noticeWindowIsClosing() &&
    pendingRendererRecoveries === 0 &&
    browserSurfaceHost?.persistentOwner?.retainsProcess() !== true
  ) {
    quitCanPrompt = !quittingForNativeUpdate;
    app.quit();
  }
});
refuseClientCertificatesWithoutPage(app);
app.on("before-quit", (event) => {
  if (quitPrepared) return;
  if (pairedClient) {
    if (pairedWindow) confirmPairedClose(event, pairedWindow, () => app.quit());
    return;
  }
  event.preventDefault();
  if (quitAfterFailedStartup !== undefined) {
    // On the next turn: once the failed start has released, its quit calls
    // app.quit() at once, and Electron stores this cancelled before-quit over
    // that inner quit when the event returns. The windows then closed without
    // quitting and the quit deadline ended the app ("Octant quit did not finish
    // in time" after a menu Quit, packaged app, 2026-12-16).
    setImmediate(quitAfterFailedStartup);
    return;
  }
  const action = decideBeforeQuit({
    preparingQuit,
    quitCanPrompt,
    quittingForNativeUpdate,
    platform: process.platform,
    hasWindows: desktopWindows.active().length > 0,
    systemShuttingDown: systemShuttingDown(),
    quitFromSignal,
  });
  if (action === "ignore") return;
  if (action === "interactive-local-quit") {
    quitCanPrompt = false;
    void desktopClientLifetime.requestLocalQuit().then((result) => {
      if (result === "quit-required") return quitHostAfterLastClient();
      // Only the windows closed (or a reopen superseded the close); the app
      // keeps running, so no relaunch — and no Files lock may outlive the
      // quit that ended here.
      filesClose.releaseAll();
      interactiveQuitWindows = undefined;
      settingsRelaunch.quitCancelled();
      resumeFrontendRecovery();
      if (result === "failed") {
        logQuitProblem("Octant could not finish closing its local windows.");
      }
      if (quittingForNativeUpdate) app.quit();
    });
    return;
  }
  if (action === "preflight-native-quit") {
    // The Dock's Quit arrives without the app menu's intent flag. Known
    // updater and system exits are excluded before we ask.
    requestInteractiveQuit();
    return;
  }
  // A noninteractive quit supersedes any Files question still open.
  quitCanPrompt = false;
  filesClose.releaseAll();
  interactiveQuitWindows = undefined;
  preparingQuit = true;
  void prepareToQuit();
});
app.on("will-quit", () => {
  endFrontendTransitions();
  remoteServerPagesInstance?.stop();
  desktopClientLifetime.dispose();
});

/**
 * A hidden view on an in-memory session of its own, for one recording's video
 * encoder. The session answers the encoder's one address itself and refuses
 * every other request, so the page has no network, and its only script is the
 * encoder's, handed in over the view's own debugger.
 */
let recordingEncoderSession: Electron.Session | undefined;
async function openBrowserRecordingEncoder() {
  if (recordingEncoderSession === undefined) {
    const encoderSession = session.fromPartition("octant-recording-encoder", { cache: false });
    encoderSession.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: details.url !== BROWSER_RECORDING_ENCODER_URL });
    });
    encoderSession.protocol.handle("https", (request) =>
      request.url === BROWSER_RECORDING_ENCODER_URL
        ? new Response(BROWSER_RECORDING_ENCODER_PAGE, {
            headers: { "content-type": "text/html; charset=utf-8" },
          })
        : Response.error(),
    );
    encoderSession.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false),
    );
    recordingEncoderSession = encoderSession;
  }
  const view = new WebContentsView({
    webPreferences: {
      session: recordingEncoderSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      backgroundThrottling: false,
    },
  });
  const contents = view.webContents;
  const close = () => {
    try {
      if (contents.debugger.isAttached()) contents.debugger.detach();
    } catch {
      // A view that already went away has nothing left to detach.
    }
    if (!contents.isDestroyed()) contents.close();
  };
  try {
    await contents.loadURL(BROWSER_RECORDING_ENCODER_URL);
    contents.debugger.attach("1.3");
  } catch {
    close();
    return undefined;
  }
  return {
    protocol: {
      send: (method: string, parameters?: Record<string, unknown>): Promise<unknown> =>
        contents.debugger.sendCommand(method, parameters),
    },
    close,
  };
}
