import {
  CanvasDiagramLayoutReviseResult,
  CanvasExportDecideResult,
  CanvasExportOfferList,
  CanvasExportPrepareResult,
  CanvasGetOutcome,
  CanvasHtmlFileResult,
  CanvasThreadReferenceCardsOutcome,
  decodeCanvasDocumentReviseCommand,
  decodeCanvasExportDecideRequest,
  decodeCanvasExportPrepareRequest,
  decodeCanvasHtmlFileRequest,
  decodeCanvasPlanTaskReviseCommand,
  decodeHostAnswer,
  type CanvasDocumentReviseCommand,
  type CanvasExportDecideRequest,
  type CanvasExportPrepareRequest,
  type CanvasHtmlFileRequest,
  type CanvasPlanTaskReviseCommand,
  type OctantMode,
} from "@octant/contracts";
import {
  ArtifactLibraryListing,
  decodeArtifactLibraryQuery,
  type ArtifactLibraryQuery,
} from "@octant/contracts/artifact-library";
import {
  CanvasNetworkAccessResult,
  CanvasNetworkAccessView,
  decodeCanvasNetworkAccessCommand,
  type CanvasNetworkAccessCommand,
} from "@octant/contracts/canvas-network";
import {
  CanvasPublicShareList,
  CanvasPublicShareRevokeResult,
  decodeCanvasPublicShareRevokeRequest,
  type CanvasPublicShareRevokeRequest,
} from "@octant/contracts/canvas-public-share";
import {
  CanvasTagCommandResult,
  decodeCanvasTagCommand,
  type CanvasTagCommand,
} from "@octant/contracts/canvas-tags";
import { MobileInboxFailure, type MobileRemoteTransport } from "./mobileInboxClient";

/**
 * Canvas and Artifact library reads and host-person mutations from a phone,
 * over the routes the server already guards for paired devices. Every mutation
 * carries the host's typed refusal instead of throwing on 401/403 so restricted,
 * watching, and hub-introduced sessions surface the host's own words.
 */

export async function listMobileThreadCanvases(
  transport: MobileRemoteTransport,
  input: {
    readonly mode: OctantMode;
    readonly threadId: string;
    readonly projectId: string | null | undefined;
  },
  signal?: AbortSignal,
): Promise<CanvasThreadReferenceCardsOutcome> {
  const params = new URLSearchParams({
    mode: input.mode,
    threadId: input.threadId,
    projectId: input.projectId ?? "null",
  });
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: `/api/canvas/thread-reference-cards?${params.toString()}`,
    ...(signal === undefined ? {} : { signal }),
  });
  return decodeOkJson(
    response,
    decodeHostAnswer(CanvasThreadReferenceCardsOutcome),
    "Could not load thread Canvases from the host.",
  );
}

export async function listMobileArtifactLibrary(
  transport: MobileRemoteTransport,
  query: ArtifactLibraryQuery = { tab: "all" },
  signal?: AbortSignal,
): Promise<ArtifactLibraryListing> {
  const encoded = decodeArtifactLibraryQuery(query);
  const response = await transport.authenticatedFetch({
    method: "POST",
    path: "/api/artifacts/library",
    body: JSON.stringify(encoded),
    ...(signal === undefined ? {} : { signal }),
  });
  return decodeOkJson(
    response,
    decodeHostAnswer(ArtifactLibraryListing),
    "Could not load the Artifact library from the host.",
  );
}

export async function loadMobileCanvas(
  transport: MobileRemoteTransport,
  canvasId: string,
  versionId?: string,
  signal?: AbortSignal,
): Promise<CanvasGetOutcome> {
  const params = new URLSearchParams({ canvasId });
  if (versionId !== undefined) params.set("versionId", versionId);
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: `/api/canvas/get?${params.toString()}`,
    ...(signal === undefined ? {} : { signal }),
  });
  return decodeOkJson(
    response,
    decodeHostAnswer(CanvasGetOutcome),
    "Could not load this Canvas from the host.",
  );
}

export async function reviseMobileCanvasDocument(
  transport: MobileRemoteTransport,
  command: CanvasDocumentReviseCommand,
  signal?: AbortSignal,
): Promise<CanvasDiagramLayoutReviseResult> {
  const answer = await postJson(
    transport,
    "/api/canvas/document-revise",
    decodeCanvasDocumentReviseCommand(command),
    signal,
  );
  if (answer.status === "refused") {
    return {
      kind: "denied",
      denialCode:
        answer.httpStatus === 401 || answer.httpStatus === 403 ? "unauthorized" : "unavailable",
      message: answer.message,
    };
  }
  return decodeBody(answer.body, decodeHostAnswer(CanvasDiagramLayoutReviseResult), "Canvas edit");
}

export async function reviseMobileCanvasPlanTask(
  transport: MobileRemoteTransport,
  command: CanvasPlanTaskReviseCommand,
  signal?: AbortSignal,
): Promise<CanvasDiagramLayoutReviseResult> {
  const answer = await postJson(
    transport,
    "/api/canvas/plan-revise",
    decodeCanvasPlanTaskReviseCommand(command),
    signal,
  );
  if (answer.status === "refused") {
    return {
      kind: "denied",
      denialCode:
        answer.httpStatus === 401 || answer.httpStatus === 403 ? "unauthorized" : "unavailable",
      message: answer.message,
    };
  }
  return decodeBody(answer.body, decodeHostAnswer(CanvasDiagramLayoutReviseResult), "Plan edit");
}

export async function changeMobileCanvasTag(
  transport: MobileRemoteTransport,
  command: CanvasTagCommand,
  signal?: AbortSignal,
): Promise<CanvasTagCommandResult> {
  const decoded = decodeCanvasTagCommand(command);
  if (decoded._tag !== "Success") {
    return {
      kind: "denied",
      denialCode: "malformed-request",
      message: "Tag command is malformed.",
    };
  }
  const answer = await postJson(transport, "/api/artifacts/tag", decoded.success, signal);
  if (answer.status === "refused") {
    return {
      kind: "denied",
      denialCode:
        answer.httpStatus === 401 || answer.httpStatus === 403 ? "unauthorized" : "unavailable",
      message: answer.message,
    };
  }
  return decodeBody(answer.body, decodeHostAnswer(CanvasTagCommandResult), "Artifact tag");
}

export async function listMobileCanvasPublicShares(
  transport: MobileRemoteTransport,
  canvasId: string,
  signal?: AbortSignal,
): Promise<CanvasPublicShareList> {
  const params = new URLSearchParams({ canvasId });
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: `/api/canvas/public-shares?${params.toString()}`,
    ...(signal === undefined ? {} : { signal }),
  });
  return decodeOkJson(
    response,
    decodeHostAnswer(CanvasPublicShareList),
    "Could not load public links from the host.",
  );
}

export async function loadMobileCanvasExportOffers(
  transport: MobileRemoteTransport,
  canvasId: string,
  signal?: AbortSignal,
): Promise<CanvasExportOfferList> {
  const params = new URLSearchParams({ canvasId });
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: `/api/canvas/export-targets?${params.toString()}`,
    ...(signal === undefined ? {} : { signal }),
  });
  return decodeOkJson(
    response,
    decodeHostAnswer(CanvasExportOfferList),
    "Could not load export destinations from the host.",
  );
}

export async function prepareMobileCanvasExport(
  transport: MobileRemoteTransport,
  request: CanvasExportPrepareRequest,
  signal?: AbortSignal,
): Promise<CanvasExportPrepareResult> {
  const answer = await postJson(
    transport,
    "/api/canvas/export-prepare",
    decodeCanvasExportPrepareRequest(request),
    signal,
  );
  if (answer.status === "refused") {
    return {
      kind: "refused",
      code: answer.httpStatus === 401 || answer.httpStatus === 403 ? "unauthorized" : "unavailable",
      message: answer.message,
    };
  }
  return decodeBody(answer.body, decodeHostAnswer(CanvasExportPrepareResult), "Canvas export");
}

export async function decideMobileCanvasExport(
  transport: MobileRemoteTransport,
  request: CanvasExportDecideRequest,
  signal?: AbortSignal,
): Promise<CanvasExportDecideResult> {
  const answer = await postJson(
    transport,
    "/api/canvas/export-decide",
    decodeCanvasExportDecideRequest(request),
    signal,
  );
  if (answer.status === "refused") {
    return {
      kind: "refused",
      code: answer.httpStatus === 401 || answer.httpStatus === 403 ? "unauthorized" : "unavailable",
      message: answer.message,
    };
  }
  return decodeBody(answer.body, decodeHostAnswer(CanvasExportDecideResult), "Canvas export");
}

export async function revokeMobileCanvasPublicShare(
  transport: MobileRemoteTransport,
  request: CanvasPublicShareRevokeRequest,
  signal?: AbortSignal,
): Promise<CanvasPublicShareRevokeResult> {
  const answer = await postJson(
    transport,
    "/api/canvas/public-share-revoke",
    decodeCanvasPublicShareRevokeRequest(request),
    signal,
  );
  if (answer.status === "refused") {
    return {
      kind: "refused",
      code:
        answer.httpStatus === 401 || answer.httpStatus === 403
          ? "unauthorized"
          : answer.httpStatus === 400
            ? "malformed"
            : "not-found",
      message: answer.message,
    };
  }
  return decodeBody(
    answer.body,
    decodeHostAnswer(CanvasPublicShareRevokeResult),
    "Public link revoke",
  );
}

export async function loadMobileCanvasNetworkAccess(
  transport: MobileRemoteTransport,
  canvasId: string,
  signal?: AbortSignal,
): Promise<CanvasNetworkAccessResult> {
  const params = new URLSearchParams({ canvasId });
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: `/api/canvas/network-access?${params.toString()}`,
    ...(signal === undefined ? {} : { signal }),
  });
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    return {
      kind: "canvas-network-access-refused",
      reason:
        response.status === 401 || response.status === 403
          ? "local-window-required"
          : response.status === 404
            ? "unavailable"
            : "canvas-unavailable",
      message:
        extractMessage(body) ??
        (response.status === 401 || response.status === 403
          ? "Only you can change a Canvas's network, from this computer or a device you paired."
          : "Canvas network access is unavailable on this host."),
    };
  }
  return decodeBody(body, decodeHostAnswer(CanvasNetworkAccessView), "Canvas network access");
}

export async function setMobileCanvasNetworkAccess(
  transport: MobileRemoteTransport,
  command: CanvasNetworkAccessCommand,
  signal?: AbortSignal,
): Promise<CanvasNetworkAccessResult> {
  const answer = await postJson(
    transport,
    "/api/canvas/network-access",
    decodeCanvasNetworkAccessCommand(command),
    signal,
  );
  if (answer.status === "refused") {
    return {
      kind: "canvas-network-access-refused",
      reason:
        answer.httpStatus === 401 || answer.httpStatus === 403
          ? "local-window-required"
          : "unavailable",
      message: answer.message,
    };
  }
  return decodeBody(
    answer.body,
    decodeHostAnswer(CanvasNetworkAccessResult),
    "Canvas network access",
  );
}

export async function loadMobileCanvasHtmlFile(
  transport: MobileRemoteTransport,
  request: CanvasHtmlFileRequest,
  signal?: AbortSignal,
): Promise<CanvasHtmlFileResult> {
  const answer = await postJson(
    transport,
    "/api/canvas/html-file",
    decodeCanvasHtmlFileRequest(request),
    signal,
  );
  if (answer.status === "refused") {
    return {
      kind: "refused",
      code: answer.httpStatus === 401 || answer.httpStatus === 403 ? "unavailable" : "unavailable",
      message: answer.message,
    };
  }
  return decodeBody(answer.body, decodeHostAnswer(CanvasHtmlFileResult), "Canvas HTML snapshot");
}

type PostAnswer =
  | { readonly status: "ok"; readonly body: unknown }
  | { readonly status: "refused"; readonly httpStatus: number; readonly message: string };

async function postJson(
  transport: MobileRemoteTransport,
  path: string,
  payload: unknown,
  signal: AbortSignal | undefined,
): Promise<PostAnswer> {
  const response = await transport.authenticatedFetch({
    method: "POST",
    path,
    body: JSON.stringify(payload),
    ...(signal === undefined ? {} : { signal }),
  });
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    return {
      status: "refused",
      httpStatus: response.status,
      message:
        extractMessage(body) ??
        (response.status === 401 || response.status === 403
          ? "This phone's session cannot make this change on this computer."
          : "This computer could not handle that request."),
    };
  }
  return { status: "ok", body };
}

async function decodeOkJson<T>(
  response: Response,
  decode: (value: unknown) => T,
  failureMessage: string,
): Promise<T> {
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 401 || response.status === 403 ? "rejected" : "unavailable",
      extractMessage(body) ?? failureMessage,
    );
  }
  return decodeBody(body, decode, failureMessage);
}

function decodeBody<T>(body: unknown, decode: (value: unknown) => T, subject: string): T {
  try {
    return decode(body);
  } catch {
    throw new MobileInboxFailure(
      "unavailable",
      `${subject}: the host returned an invalid response.`,
    );
  }
}

function extractMessage(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const record = body as Record<string, unknown>;
  if (typeof record.message === "string" && record.message.trim().length > 0) {
    return record.message;
  }
  if (typeof record.error === "string" && record.error.trim().length > 0) {
    return record.error;
  }
  return undefined;
}
