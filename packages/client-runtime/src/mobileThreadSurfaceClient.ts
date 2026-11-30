import {
  BrowserAutomationSnapshot,
  BrowserThreadScope,
} from "@octant/contracts/browser-automation-rpc";
import type { ToolActionAuthority } from "@octant/contracts";
import type { BrowserViewportPoint } from "@octant/contracts/browser-automation";
import { decodeHostAnswer } from "@octant/contracts";
import type { PairedBrowserLeaseId } from "@octant/contracts/paired-browser-control";
import { createAppleToolchainClient, type AppleToolchainClient } from "./appleToolchainClient";
import { MobileInboxFailure, type MobileRemoteTransport } from "./mobileInboxClient";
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
    ...(snapshot.pairedLease === undefined ? {} : { pairedLease: snapshot.pairedLease }),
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
  readonly mode: "chat" | "work" | "code";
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
 * The window capability is how a desktop window proves itself; a paired phone
 * proves itself with its session, so the header never travels over it.
 */
const WINDOW_CAPABILITY_HEADER = "x-octant-window-capability";

/**
 * The Apple toolchain client over a phone's paired session: a thread's
 * Simulators, its runtime state and input grants, the actions on a Simulator,
 * and the live screen as a stream of frames.
 *
 * The client builds its requests against a loopback base URL; here that URL
 * only shapes the path, because the session owns the destination, and no
 * window capability is sent.
 */
export function createMobileAppleToolchainClient(
  transport: MobileRemoteTransport,
): AppleToolchainClient {
  return createAppleToolchainClient({
    baseUrl: "http://127.0.0.1",
    windowCapability: "",
    fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((value, key) => {
        headers[key] = value;
      });
      delete headers[WINDOW_CAPABILITY_HEADER];
      const contentType = headers["content-type"];
      delete headers["content-type"];
      const body =
        typeof init?.body === "string" || init?.body instanceof Uint8Array ? init.body : undefined;
      return transport.authenticatedFetch({
        method: init?.method ?? "GET",
        path: url.pathname,
        ...(url.search === "" ? {} : { query: url.search }),
        ...(body === undefined ? {} : { body }),
        ...(Object.keys(headers).length === 0 ? {} : { headers }),
        ...(contentType === undefined ? {} : { contentType }),
        ...(init?.signal == null ? {} : { signal: init.signal }),
      });
    },
  });
}
