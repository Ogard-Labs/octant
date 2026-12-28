import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  BrowserAutomationSnapshot,
  BrowserThreadScope,
} from "@octant/contracts/browser-automation-rpc";
import {
  BrowserCaptureImage,
  BrowserCapturesResponse,
  BrowserDownloadsResponse,
  decodeBrowserCaptureImageCommand,
  decodeBrowserCapturesCommand,
  decodeBrowserDownloadsCommand,
  type BrowserCapture,
  type ToolActionAuthority,
} from "@octant/contracts";
import type { BrowserViewportPoint } from "@octant/contracts/browser-automation";
import { decodeHostAnswer } from "@octant/contracts";
import type { PairedBrowserLeaseId } from "@octant/contracts/paired-browser-control";
import {
  BrowserCredentialResult,
  decodeBrowserCredentialCommand,
  type BrowserCredentialCommand,
} from "@octant/contracts/browser-credential-use";
import {
  createAndroidToolchainClient,
  type AndroidToolchainClient,
} from "./androidToolchainClient";
import { createAppleToolchainClient, type AppleToolchainClient } from "./appleToolchainClient";
import { MobileInboxFailure, type MobileRemoteTransport } from "./mobileInboxClient";
import { createMobileProductFetch, MOBILE_PRODUCT_BASE_URL } from "./mobileProductFetch";
import {
  createCodeOperationApprovalClient,
  type CodeOperationApprovalClient,
} from "./codeOperationApprovalClient";
import {
  createPairedBrowserControlClient,
  type PairedBrowserControlClient,
} from "./pairedBrowserControlClient";

/**
 * What the host's browser is showing for one thread, reduced to what a phone
 * can put on screen.
 *
 * The host owns the picture. This view never renders a page itself: it shows
 * the screenshot the host captured, says when that picture is stale, and says
 * plainly when there is nothing to show rather than pretending the surface is
 * loading forever.
 */
export interface MobileBrowserPageEntry {
  readonly contextId: string;
  readonly url?: string;
  readonly title?: string;
  readonly active: boolean;
}

export interface MobileBrowserSurfaceView {
  readonly status: "showing" | "waiting" | "idle" | "unavailable";
  readonly screenshotDataUrl?: string;
  readonly url?: string;
  readonly title?: string;
  readonly stale: boolean;
  readonly observedAt?: string;
  /** Present only while the host holds a live context this device may act in. */
  readonly action?: MobileBrowserActionHandle;
  readonly waitingForPerson?: BrowserAutomationSnapshot["waitingForPerson"];
  readonly remoteHolder?: BrowserAutomationSnapshot["remoteHolder"];
  readonly pairedLease?: BrowserAutomationSnapshot["pairedLease"];
  /** How the host shows the page: a headless page has no saved-login fill. */
  readonly presentation?: NonNullable<BrowserAutomationSnapshot["context"]>["presentation"];
  /** Active or recently ended Browser recording state reported by the host. */
  readonly recording?: BrowserAutomationSnapshot["recording"];
  /** Open pages/contexts belonging to this thread's Browser. */
  readonly pages?: ReadonlyArray<MobileBrowserPageEntry>;
}

/**
 * Everything an action needs, as the host reported it. The phone never invents
 * an identity: without a live context there is no handle, and without a handle
 * there is no gesture to send.
 */
export interface MobileBrowserActionHandle {
  readonly actionId: string;
  readonly contextId: string;
  readonly correlationId: string;
  readonly authority: ToolActionAuthority;
  readonly observationRevision?: number;
}

async function decodeSnapshot(
  response: Response,
  message: string,
): Promise<BrowserAutomationSnapshot> {
  if (response.status === 401 || response.status === 403) {
    throw new MobileInboxFailure("rejected", message);
  }
  if (!response.ok) throw new MobileInboxFailure("unavailable", message);
  try {
    return decodeHostAnswer(BrowserAutomationSnapshot)(await response.json());
  } catch {
    throw new MobileInboxFailure("unavailable", message);
  }
}

function viewFrom(
  snapshot: BrowserAutomationSnapshot,
  authority: ToolActionAuthority | undefined,
): MobileBrowserSurfaceView {
  const observation = snapshot.observation;
  const context = snapshot.context;
  const handle =
    context === undefined || authority === undefined
      ? undefined
      : {
          actionId: String(context.actionId),
          contextId: String(context.contextId),
          correlationId: String(context.correlationId),
          authority,
          ...(observation?.revision === undefined
            ? {}
            : { observationRevision: observation.revision }),
        };
  const status: MobileBrowserSurfaceView["status"] =
    observation?.screenshotDataUrl !== undefined
      ? "showing"
      : context === undefined
        ? "idle"
        : "waiting";
  const activeContextId = context === undefined ? undefined : String(context.contextId);
  const pages: ReadonlyArray<MobileBrowserPageEntry> | undefined =
    snapshot.contexts === undefined || snapshot.contexts.length === 0
      ? undefined
      : snapshot.contexts.map((entry) => ({
          contextId: String(entry.context.contextId),
          ...(entry.observation?.url === undefined ? {} : { url: entry.observation.url }),
          ...(entry.observation?.title === undefined ? {} : { title: entry.observation.title }),
          active: String(entry.context.contextId) === activeContextId,
        }));
  return {
    status,
    ...(observation?.screenshotDataUrl === undefined
      ? {}
      : { screenshotDataUrl: observation.screenshotDataUrl }),
    ...(observation?.url === undefined ? {} : { url: observation.url }),
    ...(observation?.title === undefined ? {} : { title: observation.title }),
    stale: observation?.stale ?? true,
    ...(observation?.observedAt === undefined ? {} : { observedAt: observation.observedAt }),
    ...(handle === undefined ? {} : { action: handle }),
    ...(snapshot.waitingForPerson === undefined
      ? {}
      : { waitingForPerson: snapshot.waitingForPerson }),
    ...(snapshot.remoteHolder === undefined ? {} : { remoteHolder: snapshot.remoteHolder }),
    ...(context?.presentation === undefined ? {} : { presentation: context.presentation }),
    ...(snapshot.pairedLease === undefined ? {} : { pairedLease: snapshot.pairedLease }),
    ...(snapshot.recording === undefined ? {} : { recording: snapshot.recording }),
    ...(pages === undefined ? {} : { pages }),
  };
}

/**
 * Read what the host's browser is showing for a thread.
 *
 * A device the host will not let watch this thread gets `unavailable` rather
 * than an error the screen has to interpret: the surface simply is not on
 * offer, which is the same answer the surface matrix gives before the request
 * is even made.
 */
export async function loadMobileBrowserSurface(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly mode: ThreadRoute;
  readonly signal?: AbortSignal;
}): Promise<MobileBrowserSurfaceView> {
  const { transport, threadId, mode, signal } = input;
  let authority: ToolActionAuthority | undefined;
  try {
    const scopeResponse = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/browser/scope",
      body: JSON.stringify({ threadId, mode }),
      contentType: "application/json",
      ...(signal === undefined ? {} : { signal }),
    });
    if (scopeResponse.status === 401 || scopeResponse.status === 403) {
      return { status: "unavailable", stale: true };
    }
    if (scopeResponse.ok) {
      authority = decodeHostAnswer(BrowserThreadScope)(await scopeResponse.json()).authority;
    }
  } catch {
    return { status: "unavailable", stale: true };
  }

  const response = await transport.authenticatedFetch({
    method: "POST",
    path: "/api/browser/contexts/current",
    body: JSON.stringify({ threadId }),
    contentType: "application/json",
    ...(signal === undefined ? {} : { signal }),
  });
  if (response.status === 401 || response.status === 403) {
    return { status: "unavailable", stale: true };
  }
  return viewFrom(await decodeSnapshot(response, "Browser surface is unavailable."), authority);
}

/**
 * Land a tap in the page the host is showing.
 *
 * The point is normalized to the picture the phone drew, so the host maps it to
 * its own viewport rather than trusting device pixels. The host refuses any
 * gesture it does not consider a remote action, and refuses one computed
 * against a picture that has since moved on.
 */
export async function tapMobileBrowserSurface(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly handle: MobileBrowserActionHandle;
  readonly point: BrowserViewportPoint;
  readonly signal?: AbortSignal;
}): Promise<MobileBrowserSurfaceView> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: "/api/browser/actions",
    body: JSON.stringify({
      actionId: input.handle.actionId,
      contextId: input.handle.contextId,
      correlationId: input.handle.correlationId,
      authority: input.handle.authority,
      kind: "click",
      point: input.point,
      ...(input.handle.observationRevision === undefined
        ? {}
        : { expectedObservationRevision: input.handle.observationRevision }),
    }),
    contentType: "application/json",
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (response.status === 401 || response.status === 403) {
    throw new MobileInboxFailure("rejected", "The host refused this gesture.");
  }
  if (response.status === 409) {
    throw new MobileInboxFailure("stale", "The page moved on; refresh and try again.");
  }
  return viewFrom(
    await decodeSnapshot(response, "The gesture could not be sent."),
    input.handle.authority,
  );
}

/**
 * Ask the host to hold the thread's live Browser page for this person-paired
 * phone and issue a live touch/key control lease.
 */
export async function takeOverMobileBrowserSurface(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly authority?: ToolActionAuthority;
  readonly signal?: AbortSignal;
}): Promise<MobileBrowserSurfaceView> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: "/api/browser/contexts/take-over",
    body: JSON.stringify({ threadId: input.threadId }),
    contentType: "application/json",
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  return viewFrom(
    await decodeSnapshot(response, "Only a person-paired device can hold this Browser page."),
    input.authority,
  );
}

/**
 * Hand back the held Browser page to the agent, releasing this device's paired
 * control lease.
 */
export async function handBackMobileBrowserSurface(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly leaseId?: PairedBrowserLeaseId;
  readonly authority?: ToolActionAuthority;
  readonly signal?: AbortSignal;
}): Promise<MobileBrowserSurfaceView> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: "/api/browser/contexts/hand-back",
    body: JSON.stringify({
      threadId: input.threadId,
      ...(input.leaseId === undefined ? {} : { leaseId: input.leaseId }),
    }),
    contentType: "application/json",
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  return viewFrom(
    await decodeSnapshot(response, "Could not hand the Browser page back."),
    input.authority,
  );
}

/** Starts or stops a person Browser recording on the live context. */
export async function sendMobileBrowserRecordingAction(input: {
  readonly transport: MobileRemoteTransport;
  readonly handle: MobileBrowserActionHandle;
  readonly kind: "record-start" | "record-stop";
  readonly signal?: AbortSignal;
}): Promise<MobileBrowserSurfaceView> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: "/api/browser/actions",
    body: JSON.stringify({
      actionId: input.handle.actionId,
      contextId: input.handle.contextId,
      correlationId: input.handle.correlationId,
      authority: input.handle.authority,
      kind: input.kind,
    }),
    contentType: "application/json",
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  return viewFrom(
    await decodeSnapshot(
      response,
      input.kind === "record-start"
        ? "Could not start recording this Browser page."
        : "Could not stop recording this Browser page.",
    ),
    input.handle.authority,
  );
}

/** Inspects a specific open Browser page/context for this thread. */
export async function inspectMobileBrowserPage(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly contextId: string;
  readonly authority?: ToolActionAuthority;
  readonly signal?: AbortSignal;
}): Promise<MobileBrowserSurfaceView> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: "/api/browser/contexts/inspect",
    body: JSON.stringify({
      threadId: input.threadId,
      contextId: input.contextId,
      freshPicture: true,
    }),
    contentType: "application/json",
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  return viewFrom(
    await decodeSnapshot(response, "Could not inspect that Browser page."),
    input.authority,
  );
}

/** Lists kept Browser captures (screenshots and WebM recordings) for a thread. */
export async function loadMobileBrowserCaptures(
  transport: MobileRemoteTransport,
  threadId: string,
  signal?: AbortSignal,
): Promise<ReadonlyArray<BrowserCapture>> {
  try {
    const response = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/browser/captures",
      body: JSON.stringify(decodeBrowserCapturesCommand({ threadId })),
      contentType: "application/json",
      ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok) return [];
    return decodeHostAnswer(BrowserCapturesResponse)(await response.json()).captures;
  } catch {
    return [];
  }
}

/** Reads one kept Browser capture's base64 data URL (image or WebM video). */
export async function readMobileBrowserCaptureMedia(
  transport: MobileRemoteTransport,
  input: { readonly threadId: string; readonly captureId: string; readonly poster?: boolean },
  signal?: AbortSignal,
): Promise<BrowserCaptureImage | undefined> {
  try {
    const response = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/browser/captures/image",
      body: JSON.stringify(
        decodeBrowserCaptureImageCommand({
          threadId: input.threadId,
          captureId: input.captureId,
          ...(input.poster === true ? { poster: true } : {}),
        }),
      ),
      contentType: "application/json",
      ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok) return undefined;
    return decodeHostAnswer(BrowserCaptureImage)(await response.json());
  } catch {
    return undefined;
  }
}

export type MobileBrowserDownloadEntry = BrowserDownloadsResponse["downloads"][number];

/** Lists Browser downloads recorded for a thread. */
export async function loadMobileBrowserDownloads(
  transport: MobileRemoteTransport,
  threadId: string,
  signal?: AbortSignal,
): Promise<ReadonlyArray<MobileBrowserDownloadEntry>> {
  try {
    const response = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/browser/downloads",
      body: JSON.stringify(decodeBrowserDownloadsCommand({ threadId })),
      contentType: "application/json",
      ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok) return [];
    return decodeHostAnswer(BrowserDownloadsResponse)(await response.json()).downloads;
  } catch {
    return [];
  }
}

/**
 * One Login permission command for the page this phone holds: list the saved
 * logins for its site, review one, allow or revoke it, and the fill steps.
 * The host answers only a phone that acts as the person and holds the page,
 * and types the value into the page itself, so no value comes back here.
 */
export async function manageMobileBrowserCredentialUse(input: {
  readonly transport: MobileRemoteTransport;
  readonly command: BrowserCredentialCommand;
  readonly signal?: AbortSignal;
}): Promise<BrowserCredentialResult> {
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: "/api/browser/credential-use",
    body: JSON.stringify(decodeBrowserCredentialCommand(input.command)),
    contentType: "application/json",
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (response.status === 401 || response.status === 403)
    throw new MobileInboxFailure(
      "rejected",
      "Only your own phone holding this page can use a saved login.",
    );
  if (!response.ok) throw new MobileInboxFailure("unavailable", "Saved logins are unavailable.");
  try {
    return decodeHostAnswer(BrowserCredentialResult)(await response.json());
  } catch {
    throw new MobileInboxFailure("unavailable", "Saved logins are unavailable.");
  }
}

/** Adapt a mobile remote transport for paired Browser frame streaming and touch/key input. */
export function createMobilePairedBrowserControlClient(
  transport: MobileRemoteTransport,
): PairedBrowserControlClient {
  return createPairedBrowserControlClient({
    fetch: (path, init) => {
      const headers: Record<string, string> = {};
      if (init.headers !== undefined) {
        const parsed = new Headers(init.headers);
        parsed.forEach((value, key) => {
          headers[key] = value;
        });
      }
      const contentType = headers["content-type"];
      const body =
        typeof init.body === "string" || init.body instanceof Uint8Array ? init.body : undefined;
      return transport.authenticatedFetch({
        method: init.method ?? "POST",
        path,
        ...(body === undefined ? {} : { body }),
        ...(Object.keys(headers).length === 0 ? {} : { headers }),
        ...(contentType === undefined ? {} : { contentType }),
        ...(init.signal == null ? {} : { signal: init.signal }),
      });
    },
  });
}

/**
 * The Apple toolchain client over a phone's paired session: a thread's
 * Simulators, its runtime state and input grants, the actions on a Simulator,
 * and the live screen as a stream of frames. No window capability is sent.
 */
export function createMobileAppleToolchainClient(
  transport: MobileRemoteTransport,
): AppleToolchainClient {
  return createAppleToolchainClient({
    baseUrl: MOBILE_PRODUCT_BASE_URL,
    windowCapability: "",
    fetch: createMobileProductFetch(transport),
  });
}

/**
 * The Android toolchain client over a phone's paired session: a thread's
 * emulators, its runtime state and input grants, the actions on an emulator,
 * and the live screen stream. No window capability is sent.
 */
export function createMobileAndroidToolchainClient(
  transport: MobileRemoteTransport,
): AndroidToolchainClient {
  return createAndroidToolchainClient({
    baseUrl: MOBILE_PRODUCT_BASE_URL,
    windowCapability: "",
    fetch: createMobileProductFetch(transport),
  });
}

/**
 * The phone's confirmation of an action it asked for, such as Allow input on
 * a Simulator: the same one-use approval a window confirms natively, bound to
 * this phone. No window capability is sent.
 */
export function createMobileCodeOperationApprovalClient(
  transport: MobileRemoteTransport,
): CodeOperationApprovalClient {
  return createCodeOperationApprovalClient({
    baseUrl: MOBILE_PRODUCT_BASE_URL,
    windowCapability: "",
    fetch: createMobileProductFetch(transport),
  });
}
