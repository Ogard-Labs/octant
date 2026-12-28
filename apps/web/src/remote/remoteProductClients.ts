import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  createThreadReadPositionClient,
  type ThreadReadPositionClient,
} from "@octant/client-runtime/thread-read-position-client";
import {
  createDesktopPaneClient,
  type DesktopPaneClient,
} from "@octant/client-runtime/desktop-pane-client";
import {
  createAppleToolchainClient,
  type AppleToolchainClient,
} from "@octant/client-runtime/apple-toolchain-client";
import {
  createThreadVideoResults,
  type ThreadVideoResults,
} from "@octant/client-runtime/video-generation-client";
import {
  createConversationInputClient,
  type ConversationInputClient,
} from "@octant/client-runtime/conversation-input-client";
import {
  createCodeFileListingClient,
  createCodeOperationApprovalClient,
  createDefaultDeviceKeyStore,
  createRemoteProductFetch,
  type CodeFileListingClient,
  type CodeOperationApprovalClient,
  type RemoteSessionBridge,
  type RemoteSessionStanding,
} from "@octant/client-runtime";
import {
  createAgentGrantClient,
  createAgentSignInClient,
  type AgentGrantClient,
  type AgentSignInClient,
} from "@octant/client-runtime/agent-grant-client";
import {
  createExtensionClient,
  type ExtensionClient,
} from "@octant/client-runtime/extension-client";
import {
  createDiagnosticsExportClient,
  type DiagnosticsExportClient,
} from "@octant/client-runtime/diagnostics-export-client";
import {
  createBrowserAutomationClient,
  type BrowserAutomationClient,
} from "@octant/client-runtime/browser-automation-client";
import {
  ContextClientFailure,
  createContextClient,
  type ContextClient,
} from "@octant/client-runtime/context-client";
import {
  createFolderlessThreadClient,
  type FolderlessThreadClient,
} from "@octant/client-runtime/folderless-thread-client";
import {
  createThreadImageResults,
  type ThreadImageResults,
} from "@octant/client-runtime/image-generation-client";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import { createLazyCanvasClient } from "../app/lazyCanvasClient";
import {
  createNativeHarnessClient,
  type NativeHarnessClient,
} from "@octant/client-runtime/native-harness-client";
import {
  createCheckoutThreadClient,
  type CheckoutThreadClient,
} from "@octant/client-runtime/checkout-thread-client";
import { createPlaybookClient, type PlaybookClient } from "@octant/client-runtime/playbook-client";
import {
  createFolderBrowseClient,
  type FolderBrowseClient,
} from "@octant/client-runtime/folder-browse-client";
import { createGithubClient, type GithubClient } from "@octant/client-runtime/github-client";
import {
  createGithubCloneClient,
  type GithubCloneClient,
} from "@octant/client-runtime/github-clone-client";
import { createProjectClient, type ProjectClient } from "@octant/client-runtime/project-client";
import {
  createProjectBrowserClient,
  type ProjectBrowserClient,
} from "@octant/client-runtime/project-browser-client";
import {
  createProjectTerminalClient,
  type ProjectTerminalClient,
} from "@octant/client-runtime/project-terminal-client";
import { createProviderClient, type ProviderClient } from "@octant/client-runtime/provider-client";
import {
  createDiscoveryClient,
  type DiscoveryClient,
} from "@octant/client-runtime/discovery-client";
import {
  createProviderCloudSessionClient,
  type ProviderCloudSessionClient,
} from "@octant/client-runtime/provider-cloud-session-client";
import {
  createPairedDeviceAdministrationClient,
  type PairedDeviceAdministrationClient,
} from "@octant/client-runtime/paired-device-administration-client";
import {
  createProviderCredentialClient,
  type ProviderCredentialClient,
} from "@octant/client-runtime/provider-credential-client";
import {
  createWorkMutationClient,
  type WorkMutationClient,
} from "@octant/client-runtime/work-mutation-client";
import {
  createWorkRequestClient,
  type WorkRequestClient,
} from "@octant/client-runtime/work-request-client";
import {
  createFolderThreadClient,
  type FolderThreadClient,
} from "@octant/client-runtime/folder-thread-client";
import {
  createServerProjectsClient,
  type ServerProjectsClient,
} from "@octant/client-runtime/server-projects-client";
import {
  createReplicaMembershipClient,
  type ReplicaMembershipClient,
} from "@octant/client-runtime/replica-membership-client";
import {
  createTerminalSessionClient,
  type TerminalSessionClient,
} from "@octant/client-runtime/terminal-session-client";
import {
  createReplicaSyncStatusClient,
  type ReplicaSyncStatusClient,
} from "@octant/client-runtime/replica-sync-status-client";
import {
  createThreadExportClient,
  type ThreadExportClient,
} from "@octant/client-runtime/thread-export-client";
import {
  createFolderTurnClient,
  type FolderTurnClient,
} from "@octant/client-runtime/folder-turn-client";
import {
  createServiceOfferClient,
  type ServiceOfferClient,
} from "@octant/client-runtime/service-offer-client";
import {
  createReplyDetailClient,
  type ReplyDetailClient,
} from "@octant/client-runtime/reply-detail-client";
import {
  createNewDeviceAlertsClient,
  type NewDeviceAlertsClient,
} from "@octant/client-runtime/new-device-alerts-client";
import type { PairedThreadSecretsPort } from "@octant/client-runtime/paired-thread-secrets-client";
import type { PairedCredentialRequestsPort } from "@octant/client-runtime/paired-credential-requests-client";
import {
  createCommandCredentialsClient,
  type CommandCredentialsClient,
} from "@octant/client-runtime/command-credentials-client";
import { createBrowserHostRegistryStorage } from "../host/browserHostRegistryStorage";
import { browserOwnerMergeUnlock, createBrowserGuestStore } from "../host/browserHubGuest";
import { platformPasskeys } from "../host/ownerPasskey";
import { runProviderOAuthCommand } from "../providers/providerOAuthClient";
import type { ProviderOAuthCommand } from "../providers/ProviderOAuthSignIn";
import type { ProviderDeviceSignInBridge } from "../shell/hostBridge";

/**
 * What the host takes on a Canvas only from its own person, at a window or on
 * a device that person paired: creating a Canvas, board and document edits,
 * version restore, spreadsheet/HTML import, actions, refresh, shares, HTML
 * file render, running designs, network switch, public link review, export
 * approval, comments, and the Project design-system switch. The folder picker
 * is the host's own native dialog, so a browser is never offered it.
 */
const PERSON_CANVAS_CONTROLS = [
  "create",
  "revise",
  "restoreVersion",
  "reviseDiagramLayout",
  "reviseDocument",
  "revisePlanTask",
  "proposeDeck",
  "importSpreadsheet",
  "reviseChoiceAnswers",
  "importHtml",
  "recipes",
  "htmlFile",
  "runDesign",
  "videoTicket",
  "refresh",
  "cancelRefresh",
  "executeAction",
  "cancelAction",
  "shareOverview",
  "share",
  "revokeShare",
  "accessShare",
  "networkAccess",
  "setNetworkAccess",
  "renewNetworkPage",
  "exportOffers",
  "exportHistory",
  "prepareExport",
  "decideExport",
  "dismissExportNotice",
  "revokePublicShare",
  "publicLinkSettings",
  "setPublicLinkSettings",
  "comments",
  "comment",
  "mapTile",
  "listDesignSystems",
  "applyDesignSystem",
] as const;

export type PersonPairedCanvasControls = Pick<
  CanvasClient,
  (typeof PERSON_CANVAS_CONTROLS)[number]
>;

function pickPersonCanvasControls(canvas: CanvasClient): PersonPairedCanvasControls {
  return Object.fromEntries(
    PERSON_CANVAS_CONTROLS.flatMap((key) => {
      const method = canvas[key];
      return method === undefined ? [] : [[key, method]];
    }),
  ) as PersonPairedCanvasControls;
}

/**
 * The Canvas client a session is offered: the whitelist every paired browser
 * reads, and the host person's controls only when the host says this browser
 * acts as that person. The host refuses them to any other session regardless.
 */
export function canvasClientFor(
  clients: Pick<RemoteProductClients, "canvas" | "canvasHostPerson">,
  actsAsHostPerson: boolean,
): RemoteProductClients["canvas"] {
  if (!actsAsHostPerson) return clients.canvas;
  return { ...clients.canvas, ...clients.canvasHostPerson };
}

/**
 * Replica membership administration is offered only when this browser acts as
 * the host's person at Full access; any other session is handed nothing and the
 * host refuses the routes anyway.
 */
export function replicaMembershipClientFor(
  clients: Pick<RemoteProductClients, "replicaMembership">,
  actsAsHostPerson: boolean,
): ReplicaMembershipClient | undefined {
  return actsAsHostPerson ? clients.replicaMembership : undefined;
}

/**
 * Structured Chat and Work tool-call records are offered only when this browser
 * acts as the host's person at Full access; any other session sees summaries
 * alone and the host refuses the route anyway.
 */
export function toolCallRecordsClientFor(
  clients: Pick<RemoteProductClients, "toolCallRecords">,
  actsAsHostPerson: boolean,
): Pick<ThreadExportClient, "readToolCallRecords"> | undefined {
  return actsAsHostPerson ? clients.toolCallRecords : undefined;
}

function disableExternalContent(client: ContextClient): ContextClient {
  const unavailable = () =>
    Promise.reject(
      new ContextClientFailure(
        "unavailable",
        "A thread's outside content is reviewed only by this computer's own person.",
      ),
    );
  return {
    ...client,
    externalContentAvailable: false,
    readExternalContent: unavailable,
    clearExternalContent: unavailable,
  };
}

export interface ExternalContentClientSource {
  readonly externalContent?: ContextClient | undefined;
  readonly externalContentHostPerson?: ContextClient | undefined;
}

/**
 * The outside-content client a session is offered: enabled only when the host
 * says this browser acts as its own person (`actsAsHostPerson === true`). Any
 * other session receives a client with `externalContentAvailable: false` that
 * sends no request; the host enforces the same rule server-side.
 */
export function externalContentClientFor(
  clients: ExternalContentClientSource,
  actsAsHostPerson: boolean,
): ContextClient | undefined {
  if (!actsAsHostPerson) {
    const base = clients.externalContent;
    if (base === undefined) return undefined;
    return base.externalContentAvailable ? disableExternalContent(base) : base;
  }
  return clients.externalContentHostPerson ?? clients.externalContent;
}

export interface RemoteProductClients {
  readonly conversationInputs?: ConversationInputClient;
  readonly serviceOffers?: ServiceOfferClient;
  readonly imageResults?: ThreadImageResults;
  readonly videoResults?: ThreadVideoResults;
  readonly [THREAD_ROUTE.text]: FolderlessThreadClient;
  /** Carries this browser's reads to the host that keeps them for its person. */
  readonly threadReadPositionClient?: ThreadReadPositionClient;
  readonly canvas: CanvasClient;
  readonly desktop?: DesktopPaneClient;
  readonly [THREAD_ROUTE.checkout]: CheckoutThreadClient;
  /** Coordinator playbooks read and control over a paired host-person session. */
  readonly playbooks?: Pick<PlaybookClient, "read" | "execute">;
  readonly harnessQuestions?: Pick<NativeHarnessClient, "session" | "answerQuestion">;
  /**
   * A checkout thread's files, listed, searched and watched for the Files panel.
   * The host judges every read: its folder for any session that can open the
   * thread, a file elsewhere on the host for its own person alone.
   */
  readonly codeFileListing?: CodeFileListingClient;
  /**
   * A checkout thread's iOS Simulator: its destinations, its live screen and its
   * input. The host takes it from a device its own person paired at Full or
   * at Approve and steer.
   */
  readonly appleToolchain?: AppleToolchainClient;
  /**
   * Confirms on this page an action this device asked for, where a window
   * would confirm natively. The host takes it from a device its own person
   * paired at Full or at Approve and steer.
   */
  readonly codeOperationApprovals?: CodeOperationApprovalClient;
  readonly project: ProjectClient;
  /** The host's folders, for a new Project there; the host admits only its own person. */
  readonly folderBrowse: FolderBrowseClient;
  /**
   * The host's GitHub accounts and clone queue, for cloning repositories there;
   * the host admits only its own person and runs the clones itself.
   */
  readonly github?: GithubClient;
  readonly githubClone?: GithubCloneClient;
  readonly provider: ProviderClient;
  readonly folderThread: FolderThreadClient;
  readonly folderTurn: FolderTurnClient;
  readonly workMutation: WorkMutationClient;
  readonly workRequest: WorkRequestClient;
  /** Read-only sync status; setting up, joining, and revoking require Full access. */
  readonly syncStatus: ReplicaSyncStatusClient;
  /**
   * Replica membership reads and commands; offered only when this browser acts
   * as the host's person at Full access, and refused by the host otherwise.
   */
  readonly replicaMembership?: ReplicaMembershipClient;
  /** Only a writable Full session may prepare a thread snapshot. */
  readonly shareSnapshot?: ThreadExportClient["shareSnapshot"];
  /**
   * Bounded, redacted structured tool-call records for folderless and folder turns;
   * offered only when this browser acts as the host's person at Full access.
   */
  readonly toolCallRecords?: Pick<ThreadExportClient, "readToolCallRecords">;
  /** Read-only Reply detail; changing a level stays with a window on the host. */
  readonly replyDetail: ReplyDetailClient;
  /**
   * Importing an HTML page into a new Canvas, which the host takes only from
   * a device its own person paired; the shell offers it to no other session.
   */
  readonly canvasImportHtml: NonNullable<CanvasClient["importHtml"]>;
  /**
   * The rest of what the host takes on a Canvas from its own person; the
   * shell offers it to no other session, and the host refuses it to them.
   */
  readonly canvasHostPerson: PersonPairedCanvasControls;
  /**
   * A thread's Browser over the session: its page, drawn live, taken over and
   * handed back, its captures and the prompts it waits on. The shell hands it
   * only to a session that acts as the host's person.
   */
  readonly browserAutomation?: BrowserAutomationClient;
  /**
   * A shell in a local or server Project, and the person's running shells to
   * pick up; the host refuses any session that does not act as the person.
   */
  readonly projectTerminal: ProjectTerminalClient;
  /** The device's own Private page for a Project; a profile page stays at a window. */
  readonly projectBrowser: ProjectBrowserClient;
  /** Server Projects catalog, setup checks, relayed previews, vitals, and cloud machines. */
  readonly serverProjects?: ServerProjectsClient;
  /**
   * Claude Code and Codex sessions in a Project's folder on the host, and the
   * imported history of a thread started from one. The host admits only a
   * device its own person paired at Full.
   */
  readonly terminalSessions?: TerminalSessionClient;
  /**
   * The session's port for a thread's secret cards, read and answered for a
   * session the host takes as its person; the host refuses every other
   * session. The client is built where it is used, so a first load carries none.
   */
  readonly threadSecrets?: PairedThreadSecretsPort;
  /** The session's port for one-use credential cards on this host. */
  readonly credentialRequests?: PairedCredentialRequestsPort;
  /** Saved-command credential runs on this host; save/remove remain local-window only. */
  readonly commandCredentials?: CommandCredentialsClient;
  /**
   * Reads and clears a thread's outside-content mark over the session.
   * Kept unavailable (`externalContentAvailable: false`) on the base client;
   * `externalContentClientFor(clients, actsAsHostPerson)` opens it only for a
   * session that acts as the host's person. The host refuses any other session
   * regardless.
   */
  readonly externalContent?: ContextClient;
  /**
   * The host-person outside-content client (`externalContentAvailable: true`),
   * offered only through `externalContentClientFor(clients, true)`.
   */
  readonly externalContentHostPerson?: ContextClient;
}

// The Work and Code clients refuse a non-loopback base URL because the window
// capability they normally attach must never leave the machine. Over the
// remote session no capability is attached and the connection owns the
// destination, so the base URL only shapes the path; see
// `createRemoteProductFetch`.
export interface RemoteProductPort {
  readonly baseUrl: string;
  readonly fetch: ReturnType<typeof createRemoteProductFetch>;
  readonly windowCapability: string;
}

const REMOTE_CLIENT_BASE_URL = "http://127.0.0.1";
const NO_WINDOW_CAPABILITY = "";

/** What a product client needs to send over the session, for one built where it is used. */
export function remoteProductPort(bridge: RemoteSessionBridge): RemoteProductPort {
  return {
    baseUrl: REMOTE_CLIENT_BASE_URL,
    fetch: createRemoteProductFetch({ bridge }),
    windowCapability: NO_WINDOW_CAPABILITY,
  };
}

/**
 * The extension client over the session: a thread's waiting tool prompts and
 * their answers for every paired browser, and what the host takes only from
 * its own person (remembering an answer, remembered approvals) when `session`
 * says this browser acts as that person. Built apart from the other clients
 * because the host's word on the session arrives after they exist.
 */
export function createRemoteExtensionClient(
  bridge: RemoteSessionBridge,
  session: RemoteSessionStanding,
  options: {
    /**
     * Told when that computer answers 404: its gateway has no such route, so
     * its Octant is older than this window's.
     */
    readonly onMissingRoute?: () => void;
  } = {},
): ExtensionClient {
  const fetch = createRemoteProductFetch({ bridge });
  const { onMissingRoute } = options;
  return createExtensionClient({
    baseUrl: REMOTE_CLIENT_BASE_URL,
    fetch:
      onMissingRoute === undefined
        ? fetch
        : async (input, init) => {
            const response = await fetch(input, init);
            if (response.status === 404) onMissingRoute();
            return response;
          },
    windowCapability: NO_WINDOW_CAPABILITY,
    session,
  });
}

/** The host's new-device alerts over the session, which every connected device reads. */
export function createRemoteNewDeviceAlertsClient(
  bridge: RemoteSessionBridge,
): NewDeviceAlertsClient {
  return createNewDeviceAlertsClient({
    baseUrl: REMOTE_CLIENT_BASE_URL,
    fetch: createRemoteProductFetch({ bridge }),
  });
}

/** The host's paired devices and pairing requests, administered over the session. */
export function createRemotePairedDeviceAdministrationClient(
  bridge: RemoteSessionBridge,
): PairedDeviceAdministrationClient {
  return createPairedDeviceAdministrationClient({
    baseUrl: REMOTE_CLIENT_BASE_URL,
    fetch: createRemoteProductFetch({ bridge }),
  });
}

/**
 * Outside agents' grants over the session: listed and revoked by every paired
 * browser, and made and changed by one the host's own person paired.
 */
export function createRemoteAgentGrantClient(bridge: RemoteSessionBridge): AgentGrantClient {
  return createAgentGrantClient({
    baseUrl: REMOTE_CLIENT_BASE_URL,
    fetch: createRemoteProductFetch({ bridge }),
    windowCapability: NO_WINDOW_CAPABILITY,
  });
}

/** A paired browser's answers to an app's pending sign-in, over the session. */
export function createRemoteAgentSignInClient(bridge: RemoteSessionBridge): AgentSignInClient {
  return createAgentSignInClient({
    baseUrl: REMOTE_CLIENT_BASE_URL,
    fetch: createRemoteProductFetch({ bridge }),
    windowCapability: NO_WINDOW_CAPABILITY,
  });
}

/**
 * The diagnostics bundle, failure report and journal growth over the session.
 * The host takes them only from a device its own person paired at Full.
 */
export function createRemoteDiagnosticsExportClient(
  bridge: RemoteSessionBridge,
): DiagnosticsExportClient {
  return createDiagnosticsExportClient({
    baseUrl: REMOTE_CLIENT_BASE_URL,
    fetch: createRemoteProductFetch({ bridge }),
    windowCapability: NO_WINDOW_CAPABILITY,
  });
}

/**
 * A paired computer's provider client. Probes run through the forwarded
 * `probe-provider` command on `POST /api/providers/commands` because the
 * private listener keeps `POST /api/providers/:id/probe` local-only.
 */
export function createRemoteProviderClient(bridge: RemoteSessionBridge): ProviderClient {
  return createProviderClient({ ...remoteProductPort(bridge), probeViaCommand: true });
}

/**
 * Scans a paired computer for installed provider CLIs and connects found
 * runtimes over the authenticated session.
 */
export function createRemoteDiscoveryClient(bridge: RemoteSessionBridge): DiscoveryClient {
  return createDiscoveryClient(remoteProductPort(bridge));
}

/** Provider cloud-session opt-in and management over the paired session. */
export function createRemoteProviderCloudSessionClient(
  bridge: RemoteSessionBridge,
): ProviderCloudSessionClient {
  return createProviderCloudSessionClient(remoteProductPort(bridge));
}

/** A provider's key on its way to the host's credential store, over the session. */
export function createRemoteProviderCredentialClient(
  bridge: RemoteSessionBridge,
): ProviderCredentialClient {
  return createProviderCredentialClient({
    baseUrl: REMOTE_CLIENT_BASE_URL,
    fetch: createRemoteProductFetch({ bridge }),
  });
}

/**
 * A provider sign-in's start and status over the session, where the local
 * window's own sender would use the window's fetch and capability.
 */
export function createRemoteProviderOAuth(bridge: RemoteSessionBridge) {
  const fetch = createRemoteProductFetch({ bridge });
  return (command: ProviderOAuthCommand) =>
    runProviderOAuthCommand({
      baseUrl: REMOTE_CLIENT_BASE_URL,
      windowCapability: NO_WINDOW_CAPABILITY,
      fetch,
      command,
    }).catch(() => undefined);
}

/**
 * Organization device-code sign-in (Amazon Bedrock and opted-in Azure AI
 * Foundry) over the paired session. The host admits only a Full host-person
 * paired device and refuses restricted, read-only, and hub-introduced sessions.
 */
export function createRemoteProviderDeviceSignIn(
  bridge: RemoteSessionBridge,
): ProviderDeviceSignInBridge["providerDeviceSignIn"] {
  const fetch = createRemoteProductFetch({ bridge });
  return async (request) => {
    const path =
      request.kind === "begin"
        ? "/api/providers/device-sign-in/begin"
        : "/api/providers/device-sign-in/poll";
    const payload =
      request.kind === "begin"
        ? { instance: request.instance, acknowledgeTerms: request.acknowledgeTerms }
        : { instance: request.instance, attemptId: request.attemptId };
    const response = await fetch(new URL(path, REMOTE_CLIENT_BASE_URL), {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body: unknown = await response.json().catch(() => undefined);
    return { status: response.status, body };
  };
}

function withoutServerListeners(client: ServerProjectsClient): ServerProjectsClient {
  const { listeners: _listeners, ...rest } = client;
  return rest;
}

/**
 * The ordinary product clients, carried over the paired device's
 * authenticated session. Nothing here knows about the desktop window.
 */
export function createRemoteProductClients(
  bridge: RemoteSessionBridge,
  options: { readonly threadEvents?: "poll" } = {},
): RemoteProductClients {
  const port = {
    baseUrl: REMOTE_CLIENT_BASE_URL,
    fetch: createRemoteProductFetch({ bridge }),
    windowCapability: NO_WINDOW_CAPABILITY,
  };
  const { session, answerQuestion } = createNativeHarnessClient(port);
  const canvas = createLazyCanvasClient(port);
  const threadExport = createThreadExportClient(port);
  // A server Project's port forward listens on the loopback of the computer
  // that runs the host, not this browser's, so only a window there is offered
  // one; the host refuses every device too.
  const {
    forwardRead: _forwardRead,
    forwardCommand: _forwardCommand,
    ...serverProjects
  } = createServerProjectsClient(port);
  return {
    harnessQuestions: { session, answerQuestion },
    conversationInputs: createConversationInputClient(port),
    serviceOffers: createServiceOfferClient(port),
    imageResults: createThreadImageResults(port),
    videoResults: createThreadVideoResults(port),
    [THREAD_ROUTE.text]: createFolderlessThreadClient(port),
    threadReadPositionClient: createThreadReadPositionClient(port),
    // Reading a Canvas never grants a paired browser the host's export,
    // credential, editing or share-management authority.
    canvas: {
      inventory: canvas.inventory,
      get: canvas.get,
      history: canvas.history,
      threadReferenceCards: canvas.threadReferenceCards,
      // A person's saved decision-form answers are readable here; the write
      // is the host window's own act and is never handed to a paired browser.
      ...(canvas.choiceAnswers === undefined ? {} : { choiceAnswers: canvas.choiceAnswers }),
      ...(canvas.designAssets === undefined ? {} : { designAssets: canvas.designAssets }),
      ...(canvas.publicShares === undefined ? {} : { publicShares: canvas.publicShares }),
    },
    // A host may ask this paired browser's merge for an owner unlock first;
    // the browser gives it with its passkey if it is an owner of that host.
    [THREAD_ROUTE.checkout]: createCheckoutThreadClient({
      ...port,
      ...(options.threadEvents === undefined ? {} : { threadEvents: options.threadEvents }),
      ownerMergeUnlock: browserOwnerMergeUnlock({
        store: createBrowserGuestStore(createBrowserHostRegistryStorage()),
        deviceKeyStore: createDefaultDeviceKeyStore(),
        credentials: platformPasskeys,
        pageOrigin: globalThis.location.origin,
      }),
    }),
    codeFileListing: createCodeFileListingClient(port),
    playbooks: createPlaybookClient(port),
    appleToolchain: createAppleToolchainClient(port),
    codeOperationApprovals: createCodeOperationApprovalClient(port),
    desktop: createDesktopPaneClient(port),
    project: createProjectClient(port),
    folderBrowse: createFolderBrowseClient(port),
    github: createGithubClient(port),
    githubClone: createGithubCloneClient(port),
    provider: createProviderClient({ ...port, probeViaCommand: true }),
    folderThread: createFolderThreadClient(port),
    folderTurn: createFolderTurnClient(port),
    workMutation: createWorkMutationClient(port),
    workRequest: createWorkRequestClient(port),
    replyDetail: createReplyDetailClient(port),
    syncStatus: createReplicaSyncStatusClient(port),
    replicaMembership: createReplicaMembershipClient(port),
    shareSnapshot: threadExport.shareSnapshot,
    toolCallRecords: { readToolCallRecords: threadExport.readToolCallRecords },
    canvasImportHtml: (request) =>
      canvas.importHtml?.(request) ?? Promise.reject(new Error("Import is unavailable.")),
    canvasHostPerson: pickPersonCanvasControls(canvas),
    browserAutomation: createBrowserAutomationClient(port),
    projectTerminal: createProjectTerminalClient(port),
    projectBrowser: createProjectBrowserClient(port),
    threadSecrets: port,
    credentialRequests: port,
    commandCredentials: createCommandCredentialsClient(port),
    externalContent: createContextClient({ ...port, externalContentAvailable: false }),
    externalContentHostPerson: createContextClient({ ...port, externalContentAvailable: true }),
    // Listing what a server serves is a window-on-this-computer read the remote
    // gateway refuses, so a paired browser is not offered it.
    serverProjects: withoutServerListeners(serverProjects),
    terminalSessions: createTerminalSessionClient(port),
  };
}
