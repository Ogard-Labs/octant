import { type FolderBoundRoute, ThreadRoute } from "./threadRoute";
import type { HumanBrowserRequest, HumanBrowserResult } from "./browserPresentation";
import type { FleetActivityThread } from "./fleetActivity";
import type { OpenInApplicationId } from "./shell";
import type { DeviceAccessLevel } from "./remoteAccess";
import type { HostKeepAwakeStatus } from "./hostResourceBudgetSnapshot";

/**
 * The payload types of the desktop's contextBridge seam: one set of shapes the
 * main process, the sandboxed preload, and the renderer all import, so the
 * three bundles can never drift apart on the same DTO.
 *
 * The two Electron bundles and the web bundle each used to keep their own copy
 * of these shapes, and the copies had already drifted — one omitted the signed
 * `ring` from the update release, one made capabilities optional that the host
 * always provides — with no typecheck able to notice, because no bundle reads
 * another bundle's declarations. Only types live here: the channel map and the
 * request decodes stay in `apps/desktop/src/ipcChannels.ts`, because the
 * sandboxed preload may not import a runtime package.
 */

/** The thread a window shows, or the one a menu-bar row asks it to open. */
export interface MenuBarOpenThread {
  readonly mode: FleetActivityThread["mode"];
  readonly threadId: string;
}

/** A display hint from the local window's own navigation. Never an opening authority. */
export interface MenuBarRecentThread extends MenuBarOpenThread {
  readonly title: string;
  readonly projectName?: string;
}

/** The window's Navigator activity, without any conversation content. */
export type MenuBarNavigatorStatus =
  | "idle"
  | "needs-you"
  | "working"
  | "failed"
  | "unread"
  | "unsupported";

/** Navigation only. A window can report a thread, never a destination. */
export type MenuBarTask =
  | MenuBarOpenThread
  | {
      readonly destination:
        | "search-threads"
        | "inbox"
        | "providers"
        | "navigator"
        | "quick-navigator";
    };

export type ResolvedSidebarMaterial = "opaque" | "translucent";
/**
 * The native material behind the window's web contents: macOS 26's Liquid
 * Glass, Electron's sidebar vibrancy on an older macOS, or Windows 11's Mica.
 */
export type HostWindowMaterial = "glass" | "sidebar" | "mica";
/** Why the host will not draw Glass; absent (null) when nothing stands in the way. */
export type GlassRefusalReason =
  | "unsupported-platform"
  | "reduced-transparency"
  | "increased-contrast"
  | "thermal-pressure";
export type SidebarMaterialPreference = "opaque" | "system";
export type SidebarVibrancyMode = "off" | "subtle" | "strong";

/** What the main process tells a window its platform can do. Always complete. */
export interface HostCapabilities {
  readonly sidebarVibrancySupported: boolean;
  readonly liveBrowserSupported: boolean;
  readonly embeddedBrowserSupported?: boolean;
  readonly liveSimulatorFrameSupported: boolean;
  readonly liveAndroidFrameSupported: boolean;
}

/**
 * Settings' background-host switches, as the desktop main process reads them
 * back from the operating system. `unsupported` where the app has no
 * windowless host to install; `openAtLogin` is absent where the system has no
 * login item for the app.
 */
export type BackgroundHostState =
  | { readonly status: "unsupported" }
  | {
      readonly status: "available";
      readonly backgroundService: boolean;
      readonly openAtLogin?: boolean;
      /** The last change could not be made; the switches still show what is installed. */
      readonly failure?: "background-service" | "open-at-login";
    };

export interface BackgroundHostChange {
  readonly backgroundService?: boolean;
  readonly openAtLogin?: boolean;
}

/**
 * Why a folder cannot take Octant's data: it is inside the current data folder
 * or holds it, it already holds files, its disk does not keep owner-only
 * permissions (exFAT, FAT, many network shares), its path goes through a
 * symbolic link, it belongs to another account, its disk has too little free
 * space, or Octant cannot write there.
 */
export type DataFolderRefusal =
  | "inside-current"
  | "not-empty"
  | "no-permissions"
  | "symbolic-link"
  | "not-yours"
  | "no-space"
  | "unavailable"
  /** A service set up with `octant server install` names the current folder. */
  | "named-by-service";

/**
 * Settings › Data & storage › Data folder, as the desktop main process reads
 * it. `named-by-environment` when `OCTANT_DATA_DIR` chose the folder for this
 * launch; `unsupported` where the desktop does not own a host it can move.
 * Folders are this computer's own paths, shown to the person; the window never
 * sends one back.
 */
export type DataFolderState =
  | { readonly status: "unsupported" }
  | { readonly status: "named-by-environment"; readonly current: string }
  | {
      readonly status: "available";
      readonly current: string;
      /** The platform's usual folder, where Octant keeps data until it is moved. */
      readonly usual: boolean;
      /** A move chosen here, made when Octant next opens. */
      readonly moveTo?: string;
      /** The folder the last move copied from, while it is still on disk. */
      readonly previous?: string;
      /** What the last request to remove `previous` did. */
      readonly removal?: "trashed" | "failed" | "in-use";
    };

/**
 * A folder picked for the data. `destination` is where the data would go: the
 * picked folder when it is empty and not the top of a disk, otherwise an
 * `Octant Data` folder inside it.
 */
export type DataFolderChoice =
  | { readonly kind: "cancelled" }
  | {
      readonly kind: "ready";
      readonly destination: string;
      /** The size of the current data folder. */
      readonly bytes: number;
      /** Free space on the destination's disk. */
      readonly freeBytes: number;
    }
  | { readonly kind: "refused"; readonly reason: DataFolderRefusal; readonly destination?: string };

/** Asking for the move: Octant quits and makes it on the next launch, or says why not. */
export type DataFolderMoveStart =
  | { readonly kind: "relaunching" }
  | { readonly kind: "refused"; readonly reason: DataFolderRefusal };

/**
 * Whether this window's computer can put a backup back from Settings.
 * `managed` when the background service or another app runs the host, which
 * this app may not stop; `unsupported` where the desktop owns no such host.
 */
export type BackupRestoreState =
  | { readonly status: "unsupported" }
  | { readonly status: "managed" }
  | {
      readonly status: "available";
      /** Agents the stop would cut off, and whether that count could be confirmed. */
      readonly activeAgentCount: number;
      readonly activityUnconfirmed: boolean;
    };

/** `start-host-unchanged`: the backup was not put back, and the host did not start again. */
export type BackupRestoreFailure = "stop-host" | "start-host" | "start-host-unchanged";

/** What a restore did. A refusal changed nothing; its message is the store's own. */
export type BackupRestoreOutcome =
  | { readonly kind: "restored" }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "failed"; readonly stage: BackupRestoreFailure };

/**
 * Live status of the desktop app's prevent-app-suspension assertion; the same
 * shape as the host's own hold. Active summaries are built strictly from work
 * counts — never thread titles.
 */
export type KeepAwakeStatus = HostKeepAwakeStatus;

export type BoundProjectType = FolderBoundRoute;
export type ProviderCredentialStatus = "stored" | "missing" | "unavailable";

/** A key's label and id. The secret stays with the host and is never returned. */
export interface ProviderApiKeySummary {
  readonly id: string;
  readonly label: string;
  /** The key a request sends first. Exactly one key per provider is active. */
  readonly active: boolean;
}

export type ProjectRootPickerResult =
  | Readonly<{ kind: "cancelled" }>
  | Readonly<{ kind: "selected"; receiptId: string; displayName: string }>;
/**
 * Several folders from one native sheet, each with its own receipt. Folders the
 * host would not bind are named in `unavailable`; the rest still go ahead.
 */
export type ProjectRootsPickerResult =
  | Readonly<{ kind: "cancelled" }>
  | Readonly<{
      kind: "selected-several";
      folders: ReadonlyArray<Readonly<{ receiptId: string; displayName: string }>>;
      unavailable: ReadonlyArray<string>;
    }>;
export type LocalPluginFolderPickerResult =
  | Readonly<{ kind: "cancelled" }>
  | Readonly<{ kind: "selected"; receiptId: string; displayName: string }>;

/** A window the person could pick to capture. Names only: no pixels are read to list it. */
export interface CaptureWindowSummary {
  readonly id: string;
  readonly name: string;
}

/**
 * What the capture list answers. Listing never reads another window's
 * contents; when macOS has not granted Screen Recording it answers
 * `permission-needed` instead of prompting, so the person is asked only after
 * Octant has explained why.
 */
export type CaptureWindowList =
  | Readonly<{ kind: "windows"; windows: ReadonlyArray<CaptureWindowSummary> }>
  | Readonly<{ kind: "permission-needed"; access: "not-determined" | "denied" | "restricted" }>;

/** `granted` after the person allowed it; `needs-settings` when macOS wants System Settings or a relaunch. */
export type CaptureWindowPermissionOutcome = Readonly<{ kind: "granted" | "needs-settings" }>;

export type CaptureWindowResult =
  | Readonly<{ kind: "captured"; name: string; mimeType: "image/png"; bytes: Uint8Array }>
  /** The picked window closed (or moved off screen) before it could be captured. */
  | Readonly<{ kind: "gone" }>
  | Readonly<{ kind: "permission-needed" }>
  | Readonly<{ kind: "failed"; message: string }>;

export interface CodeExternalEditorRequest {
  readonly threadId: string;
  readonly checkoutId: string;
  readonly fileId: string;
  readonly line: number;
  readonly column: number;
  /** Opens the resolved file in the desktop's default application instead of a configured external editor. */
  readonly defaultApplication?: boolean;
}

export interface OpenInApplicationDescriptor {
  readonly id: OpenInApplicationId;
  readonly label: string;
  readonly available: boolean;
  /**
   * The installed application's own icon as a PNG data address, read by the
   * desktop app from the application it found. Absent when it has none to read;
   * the window then draws Octant's glyph for that kind of application.
   */
  readonly icon?: string;
}

export interface CodeCheckoutOpenRequest {
  readonly threadId: string;
  readonly applicationId: OpenInApplicationId;
}

/**
 * A path a terminal printed, to open at its line in an editor. `place` names
 * the folder a relative path starts in; the host resolves that folder. A
 * Project place may name its terminal, whose start folder the host knows.
 */
export interface TerminalPathOpenRequest {
  readonly applicationId: OpenInApplicationId;
  readonly place:
    | Readonly<{ kind: "thread.checkout"; threadId: string }>
    | Readonly<{ kind: "project"; projectId: string; terminalId?: string }>;
  readonly path: string;
  readonly line?: number;
  readonly column?: number;
}

/**
 * What became of a printed path: opened, or refused by the host because it
 * names nothing, or, under Strict, leads outside the bound folders.
 */
export type TerminalPathOpenOutcome =
  | Readonly<{ status: "opened" }>
  | Readonly<{ status: "refused"; reason: "missing" | "outside-folder" }>;

/** A repository a link names; `host` is github.com unless the link said otherwise. */
export type LinkedRepository = Readonly<{ host: string; owner: string; name: string }>;

/**
 * A desktop link, decoded by the main process. A link only opens or fills:
 * the New thread, thread and pull request forms put a prompt in a draft or a
 * composer and never send it.
 */
export type DesktopDeepLink =
  | Readonly<{ kind: "project"; projectId: string }>
  | Readonly<{ kind: "thread"; mode: ThreadRoute; threadId: string; prompt?: string }>
  | Readonly<{ kind: "diff"; threadId: string; checkoutId: string }>
  | Readonly<{ kind: "test"; threadId: string; testRunId: string }>
  | Readonly<{
      kind: "file";
      threadId: string;
      checkoutId: string;
      fileId: string;
      relativePath: string;
      line: number;
      column: number;
    }>
  | Readonly<{
      kind: "new-thread";
      mode: ThreadRoute;
      projectId?: string;
      repo?: LinkedRepository;
      prompt?: string;
      provider?: string;
      model?: string;
      branch?: string;
    }>
  | Readonly<{
      kind: "pull-request";
      repo: LinkedRepository;
      number: number;
      prompt?: string;
      provider?: string;
      model?: string;
    }>;

export type ProjectWindowTarget =
  | Readonly<{ kind: "project"; projectId: string }>
  | Readonly<{
      kind: "project-thread";
      projectId: string;
      mode: FolderBoundRoute;
      threadId: string;
    }>;

/**
 * The palette a window's own theme resolved to, reported so the desktop-owned
 * approval view can draw the app the person is looking at instead of the
 * operating system's light or dark preference alone.
 */
export interface ApprovalSurfacePalette {
  readonly mode: "light" | "dark";
  readonly surface: string;
  readonly text: string;
  readonly muted: string;
  readonly border: string;
  readonly control: string;
  readonly controlHover: string;
  readonly accent: string;
  readonly accentForeground: string;
}

export interface CodeOperationApprovalBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type CodeOperationApprovalAnchor =
  | {
      readonly kind: "thread";
      readonly projectId: string;
      readonly threadId: string;
      readonly bounds: CodeOperationApprovalBounds;
    }
  | {
      readonly kind: "draft";
      readonly projectId: string;
      readonly composerId: string;
      readonly bounds: CodeOperationApprovalBounds;
    };

export type AttentionReason =
  | "turn-finished"
  | "approval-required"
  | "question-asked"
  | "follow-up-due"
  | "turn-failed"
  | "usage-limited";

export interface AttentionNotificationRequest {
  readonly reason: AttentionReason;
  readonly threadTitle: string;
  readonly detail?: string;
  /** Octant plays its own sound for this banner; show it without the system sound. */
  readonly silent?: true;
}

/**
 * What the host is still busy with, as it already reports it for the quit
 * guard. The renderer never supplies this — the host reads it itself.
 */
export type AppUpdateInstallOutcome =
  | { readonly kind: "installing" }
  | {
      readonly kind: "wait";
      readonly activeAgentCount: number;
      readonly activityUnconfirmed: boolean;
    }
  | { readonly kind: "not-ready" };

/**
 * One feature announcement a release bundles beside its notes. Desktop reads
 * and bounds it; the picture arrives as a data URL so the renderer never
 * reads disk or fetches anything. A release bundles one to five, in order.
 */
export interface BundledWhatsNewAnnouncement {
  readonly title: string;
  readonly body: string;
  readonly actionLabel?: string;
  readonly picture?: {
    readonly dataUrl: string;
    /** Absent means the picture is decorative. */
    readonly alt?: string;
  };
}

/**
 * Bundled notes for the running desktop build. Absent on a remote client,
 * which must not fetch notes or pretend to update the Machine.
 */
export type BundledWhatsNew =
  | {
      readonly kind: "notes";
      readonly version: string;
      readonly text: string;
      readonly showAfterApply: boolean;
      /**
       * Present only when notes are due and the release bundles at least one
       * valid announcement: one to five, in the order they are shown. All of
       * their pictures arrive here together, at most about 3.5 MB of data
       * URLs once per launch.
       */
      readonly announcements?: ReadonlyArray<BundledWhatsNewAnnouncement>;
    }
  | {
      readonly kind: "empty";
      readonly version: string;
      readonly showAfterApply: false;
    };

export interface BrowserSurfaceTabState {
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
}

export type BrowserSurfacePointSelection =
  | { readonly status: "armed"; readonly requestId: string; readonly selectionId: string }
  | {
      readonly status: "selected";
      readonly requestId: string;
      readonly selectionId: string;
      readonly point: { readonly x: number; readonly y: number };
    };

export interface BrowserSurfaceState {
  /** An explicit person's gesture, scoped to this surface owner. */
  readonly pointSelection?: BrowserSurfacePointSelection;
  readonly contextId: string;
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly control: "idle" | "user" | "agent";
  /**
   * The person's keyboard is in the page. With two pages side by side the
   * window learns from it which one was clicked; older hosts report nothing.
   */
  readonly focused?: boolean;
  /**
   * Every page open in this context. Older hosts report no tabs at all, so a
   * rail reads an absent list as the one page it already shows.
   */
  readonly tabs?: ReadonlyArray<BrowserSurfaceTabState>;
  readonly activeTabId?: string;
  /**
   * The zoom of the page in front, 0.25 to 5. A page keeps its zoom until its
   * tab closes; older hosts report none, read as 100%.
   */
  readonly zoomFactor?: number;
}

export type BrowserSurfaceTabCommand =
  | { readonly kind: "open" }
  | { readonly kind: "select"; readonly tabId: string }
  | { readonly kind: "close"; readonly tabId: string };

export interface BrowserSurfaceRequest {
  readonly contextId: string;
  readonly threadId: string;
  readonly bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

/**
 * One tab's icon as the owning window reads it for its tab strip. The image is
 * display-only: it crosses the window's own IPC and never joins a shared
 * observation, a journal entry, or an agent's tool result.
 */
export interface BrowserSurfaceTabIcon {
  readonly tabId: string;
  readonly revision: number;
  readonly active: boolean;
  /** The changed image; absent while the page has declared none or unchanged. */
  readonly dataUrl?: string;
  /**
   * The context answered without waking: its windows are closed and this is
   * the icon the tab went to sleep with, so the strip shows it dimmed.
   */
  readonly sleeping?: boolean;
}

/**
 * The longest text the Browser's find row sends. The row's field takes the
 * same bound, so the person never meets a refusal the field did not show.
 */
export const MAX_BROWSER_FIND_TEXT = 512;

/**
 * What the person asks of find on their own Browser page. `next` steps to the
 * following match of the text already searched instead of starting over.
 */
export type BrowserSurfaceFindRequest =
  | {
      readonly kind: "search";
      readonly text: string;
      readonly forward: boolean;
      readonly next: boolean;
    }
  | { readonly kind: "stop" };

/**
 * What the host tells the owning window about find on its page. Person-only:
 * it crosses that window's own IPC and never joins an observation, a tool
 * result, a log, or anything the server or an agent can see.
 */
export type BrowserSurfaceFindEvent =
  | { readonly contextId: string; readonly kind: "open" }
  /** The host ended the search: the page navigated, reloaded, or left the front. */
  | { readonly contextId: string; readonly kind: "ended" }
  | {
      readonly contextId: string;
      readonly kind: "matches";
      /** The 1-based match in view; 0 when there is none. */
      readonly active: number;
      readonly total: number;
    };

/** What the owning window asks for its tabs' icons: what it already holds. */
export interface BrowserSurfaceTabIconsRequest {
  readonly contextId: string;
  readonly threadId: string;
  readonly known: ReadonlyArray<{
    readonly tabId: string;
    readonly revision: number;
  }>;
}

export type CanvasPrototypeSurfacePreparation =
  | { readonly status: "ready" }
  | { readonly status: "unavailable"; readonly reason: string };

/**
 * Which prototype host to prepare: the no-route host, or for a connector
 * app's page with declared hosts, the host that routes exactly those.
 */
export interface CanvasPrototypeSurfaceRequest {
  readonly connectorAppHosts?: ReadonlyArray<string>;
}

export interface CanvasPrototypeOpenRequest {
  readonly surfaceId: string;
  readonly src: string;
  readonly width: number;
  readonly height: number;
  readonly scaleFactor: number;
  /**
   * A connector app's page: the hosts and permissions the host's answer
   * declared for it. The main process checks both before it routes a host or
   * grants a permission.
   */
  readonly connectorApp?: {
    readonly hosts: ReadonlyArray<string>;
    readonly permissions: ReadonlyArray<"camera" | "microphone" | "geolocation" | "clipboardWrite">;
  };
}

export type CanvasPrototypeOpenResult =
  | { readonly status: "open" }
  | { readonly status: "refused"; readonly reason: string };

export type PrivateListenerExposureClass = "lan-private" | "tailscale";
export type PrivateListenerControlFailureCode =
  | "local-confirmation-required"
  | "invalid-bind"
  | "invalid-origin"
  | "invalid-tls"
  | "tls-key-exposed"
  | "occupied-port"
  | "interface-unavailable"
  | "bind-failed"
  | "shutdown-failed"
  | "unavailable";

export interface PrivateListenerPublicStatus {
  readonly enabled: boolean;
  readonly state: "disabled" | "ready" | "failed";
  readonly hostname: string | null;
  readonly port: number | null;
  readonly origin: string | null;
  readonly exposureClass: PrivateListenerExposureClass | null;
  readonly certificateFingerprint: string | null;
  readonly certificateReady: boolean;
  /** `self-made`: no browser can verify this listener, so Settings offers no browser link. */
  readonly certificateSource: "self-made" | "pasted" | null;
  /** The self-made certificate's key pin, which a pairing code carries; null otherwise. */
  readonly tlsPin: string | null;
  readonly errorCode?: PrivateListenerControlFailureCode;
  /** Every private address this computer has, the primary first, and whether each is served. */
  readonly addresses?: ReadonlyArray<PrivateListenerAddressStatus>;
}

/**
 * One private address of this computer. `served` is served now; `not-named`
 * is left out because a pasted certificate does not name it; `not-served` is
 * not served yet: the listener is off, or the address did not bind and is
 * tried again.
 */
export interface PrivateListenerAddressStatus {
  readonly address: string;
  /** Null while the listener is off, before a port is chosen. */
  readonly origin: string | null;
  readonly addressClass: PrivateListenerExposureClass;
  readonly primary: boolean;
  readonly serving: "served" | "not-named" | "not-served";
}

/**
 * Both PEMs serve the person's own certificate as pasted; neither asks the
 * host for the certificate it makes itself, which apps pin through a pairing
 * code. One without the other is refused.
 */
export type PrivateListenerEnableRequest = {
  readonly hostname: string;
  readonly port: number;
  readonly origin: string;
  readonly localConfirmation: true;
} & (
  | { readonly certificatePem: string; readonly privateKeyPem: string }
  | { readonly certificatePem?: undefined; readonly privateKeyPem?: undefined }
);

export type RemoteDeviceSourceClass = "loopback" | "lan-private" | "tailscale" | "unknown";
export type RemotePairingTicketSourceClass = Exclude<RemoteDeviceSourceClass, "unknown">;
export type RemoteDeviceState = "active" | "revoked" | "expired";
/** What the person lets a device they paired do on this host. */
export type RemoteDeviceAccessLevel = DeviceAccessLevel;

export interface RemoteMintedPairingTicket {
  readonly ticketId: string;
  readonly ticketProof: string;
  /** Epoch milliseconds. */
  readonly expiresAt: number;
  readonly sourceClass: RemotePairingTicketSourceClass;
}

export interface RemotePendingPairingRequest {
  readonly kind: "pending";
  readonly ticketId: string;
  readonly hostId: string;
  readonly deviceLabel: string;
  readonly deviceKeyFingerprint: string;
  readonly origin: string;
  readonly sourceClass: RemoteDeviceSourceClass;
  readonly comparisonCode: string;
  readonly claimedAt: string;
  readonly expiresAt: string;
}

export interface RemoteDeviceInventoryEntry {
  readonly hostId: string;
  readonly deviceId: string;
  readonly deviceKeyFingerprint: string;
  readonly deviceLabel: string;
  readonly origin: string;
  readonly protocolFloor: number;
  readonly credentialGeneration: number;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly lastSeenAt: string;
  readonly state: RemoteDeviceState;
  readonly revokedAt?: string;
  readonly revokedReason?: string;
  /** What the person lets an active device they paired do; absent for one the hub introduced. */
  readonly accessLevel?: RemoteDeviceAccessLevel;
}

export interface RemoteCredentialOperationReceipt {
  readonly commandId: string;
  readonly result: "applied" | "already-applied";
  readonly occurredAt: string;
}

/** Another computer this desktop app paired with from its app pairing code. */
export interface PairedComputer {
  readonly origin: string;
  readonly displayName: string;
  /** Private routes learned from this computer, in this desktop's dial order. */
  readonly routeOrder?: ReadonlyArray<string>;
  readonly manualRouteOrder?: boolean;
  /** Direct paths that failed on the last connection attempt. */
  readonly offlineRoutes?: ReadonlyArray<string>;
}

/**
 * A computer on the person's tailnet that answered as Octant and is not paired
 * with this app. It is a name and an address to show: finding it pairs, trusts
 * and records nothing.
 */
export interface FoundComputer {
  readonly origin: string;
  readonly displayName: string;
}

export type DiscoverComputersOutcome =
  | {
      readonly status: "searched";
      readonly computers: ReadonlyArray<FoundComputer>;
      /** How many computers were asked. */
      readonly asked: number;
      /** How many on the tailnet this app is already paired with. */
      readonly alreadyPaired: number;
      /** How many more there were than one look asks. */
      readonly leftOut: number;
    }
  | {
      readonly status: "unavailable";
      readonly reason: "no-tailscale" | "not-connected" | "unreadable";
    };

/**
 * Main asks the window that holds the device key to sign one relay admission
 * for one paired computer; the window signs only the exact admission text.
 */
export interface PairedComputerRelaySigningRequest {
  readonly requestId: string;
  readonly origin: string;
  readonly payload: string;
}

/** Main asks the same window which pairing Octant Connect should look for. */
export interface PairedComputerIdentityRequest {
  readonly requestId: string;
  readonly origin: string;
}

export interface PairedComputerIdentity {
  readonly identityFingerprint: string;
  readonly pairingKeyFingerprint: string;
}

export interface PairedComputerRelaySignature {
  readonly signature: string;
  readonly deviceSpki: string;
}

export type ForgetPairedComputerOutcome =
  | { readonly status: "forgotten"; readonly warning?: string }
  | { readonly status: "refused"; readonly message: string };

export type SettlePairedComputerOutcome =
  | { readonly status: "settled" }
  | { readonly status: "refused"; readonly message: string };

export type PairedComputerOutcome =
  | {
      readonly status: "verified";
      readonly computer: PairedComputer;
      /** The single-use ticket the code carried; this window claims it with its own device key. */
      readonly ticket: { readonly ticketId: string; readonly ticketProof: string };
      /** The certificate pin the code carried; public, and recorded with the device. */
      readonly pin: string;
    }
  | { readonly status: "refused"; readonly message: string };

/** One request to a listed paired computer; main checks it against a short allow list. */
export interface PairedComputerRequest {
  readonly origin: string;
  readonly method: string;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
}

export type PairedComputerAnswer =
  | {
      readonly status: "answered";
      readonly httpStatus: number;
      readonly headers: ReadonlyArray<readonly [string, string]>;
      readonly body: Uint8Array;
      /** A relay carried the answer; a diagnosis then names the relay route. */
      readonly relayed?: true;
      /** Which one: Octant Connect, or the computer's public entrance. */
      readonly relay?: "connect" | "entrance";
      /** The computer's other origin that answered, when it was not the one asked. */
      readonly dialledOrigin?: string;
    }
  | { readonly status: "refused"; readonly message: string }
  | {
      readonly status: "unreachable";
      readonly message: string;
      /** The connection stage that stopped the request and its outcome code; never an address. */
      readonly failure?: PairedComputerFailure;
      /** The request failed inside the hub's relay. */
      readonly relayed?: true;
      /** How each of the computer's routes failed, when more than one was tried; never an address. */
      readonly routes?: ReadonlyArray<PairedComputerRouteFailure>;
    };

/** One route to a paired computer that was tried and failed, by kind and address class. */
export interface PairedComputerRouteFailure {
  readonly route: "direct" | "relay";
  readonly addressClass: "lan-private" | "tailscale" | "name" | "other" | "unknown";
  readonly failure?: PairedComputerFailure;
}

/** Stage names a connection report uses, as codes. */
export type PairedComputerFailureStage =
  | "address"
  | "reach"
  | "relay"
  | "certificate"
  | "identity"
  | "session";

export interface PairedComputerFailure {
  readonly stage: PairedComputerFailureStage;
  readonly reason: string;
}

/** The window's guest key, the member id it chose, and its label, for its introduction to the hub. */
export interface HubWindowIntroductionRequest {
  readonly memberId: string;
  readonly devicePublicKey: string;
  readonly deviceLabel: string;
}

/**
 * The host's answer to a window's introduction, as main passes it on after
 * recording the members' pins: no hub, the members the window may reach, or
 * `unavailable` when the host could not be asked.
 */
export type HubWindowIntroductionOutcome =
  | { readonly membership: "none" }
  | { readonly membership: "unavailable" }
  | {
      readonly membership: "member";
      readonly introduction: "introduced" | "unchanged" | "refused" | "hub-unreachable";
      readonly hubMemberId: string;
      readonly members: ReadonlyArray<{
        readonly memberId: string;
        readonly name: string;
        readonly origin: string;
        readonly pin: string;
        readonly identityKeyFingerprint: string;
      }>;
    };

/** Closed human presentation, available only through an authenticated native main. */
export interface EmbeddedBrowserBridge {
  readonly presentBrowser?: (request: HumanBrowserRequest) => Promise<HumanBrowserResult>;
}
