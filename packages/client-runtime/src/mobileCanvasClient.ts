import {
  CANVAS_IMAGE_BLOCK_ASSET_ID,
  CanvasChoiceAnswersOutcome,
  CanvasChoiceAnswersReviseCommand as CanvasChoiceAnswersReviseCommandSchema,
  CanvasChoiceAnswersReviseResult,
  CanvasCreateResult,
  CanvasDesignAssetsOutcome,
  CanvasDesignRunOutcome,
  CanvasDiagramLayoutReviseResult,
  CanvasExportDecideResult,
  CanvasExportOfferList,
  CanvasExportPrepareResult,
  CanvasGetOutcome,
  CanvasHistoryOutcome,
  CanvasHtmlFileResult,
  CanvasHtmlImportResult,
  CanvasThreadReferenceCardsOutcome,
  CanvasVideoTicketOutcome,
  decodeCanvasCreateRequest,
  decodeCanvasDesignRunRequest,
  decodeCanvasDocumentReviseCommand,
  decodeCanvasExportDecideRequest,
  decodeCanvasExportPrepareRequest,
  decodeCanvasHtmlFileRequest,
  decodeCanvasPlanTaskReviseCommand,
  decodeHostAnswer,
  type CanvasChoiceAnswersReviseCommand,
  type CanvasCreateRequest,
  type CanvasDesignRunRequest,
  type CanvasDocumentReviseCommand,
  type CanvasExportDecideRequest,
  type CanvasExportPrepareRequest,
  type CanvasHtmlFileRequest,
  type CanvasPlanTaskReviseCommand,
  type ThreadRoute,
} from "@octant/contracts";
import { Schema } from "effect";
import {
  ArtifactLibraryClaudeSnapshotResult,
  ArtifactLibraryListing,
  decodeArtifactLibraryClaudeCopyRequest,
  decodeArtifactLibraryClaudeSnapshotRequest,
  decodeArtifactLibraryQuery,
  type ArtifactLibraryClaudeCopyRequest,
  type ArtifactLibraryClaudeSnapshotRequest,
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
import { readMobileVideoRanges } from "./videoGenerationClient";

/**
 * Canvas and Artifact library reads and host-person mutations from a phone,
 * over the routes the server already guards for paired devices. Every mutation
 * carries the host's typed refusal instead of throwing on 401/403 so restricted,
 * watching, and hub-introduced sessions surface the host's own words.
 */

export async function listMobileThreadCanvases(
  transport: MobileRemoteTransport,
  input: {
    readonly mode: ThreadRoute;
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
    "Could not load the thread's artifacts from the host.",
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
  const outcome = await decodeOkJson(
    response,
    decodeHostAnswer(CanvasGetOutcome),
    "Could not load this artifact from the host.",
  );
  if (
    outcome.kind === "ready" &&
    (outcome.version.canvasId !== canvasId ||
      (versionId !== undefined && outcome.version.versionId !== versionId))
  ) {
    throw new MobileInboxFailure(
      "unavailable",
      "The computer returned a different artifact version.",
    );
  }
  return outcome;
}

export async function loadMobileCanvasHistory(
  transport: MobileRemoteTransport,
  canvasId: string,
  signal?: AbortSignal,
): Promise<CanvasHistoryOutcome> {
  const params = new URLSearchParams({ canvasId });
  const answer = await decodeOkJson(
    await transport.authenticatedFetch({
      method: "GET",
      path: `/api/canvas/history?${params.toString()}`,
      ...(signal === undefined ? {} : { signal }),
    }),
    decodeHostAnswer(CanvasHistoryOutcome),
    "Could not load the artifact history.",
  );
  if (answer.kind === "ready" && answer.history.canvasId !== canvasId) {
    throw new MobileInboxFailure(
      "unavailable",
      "The computer returned a different artifact history.",
    );
  }
  return answer;
}

/** Use block identity, never a job, file path or URL supplied by a document. */
type MobileCanvasBlockRef = Pick<CanvasDesignRunRequest, "canvasId" | "versionId" | "blockId">;

function sameBlock(a: MobileCanvasBlockRef, b: MobileCanvasBlockRef): boolean {
  return a.canvasId === b.canvasId && a.versionId === b.versionId && a.blockId === b.blockId;
}

export async function loadMobileCanvasImage(
  transport: MobileRemoteTransport,
  block: MobileCanvasBlockRef,
  signal: AbortSignal,
): Promise<string | undefined> {
  const { canvasId, versionId, blockId } = block;
  const params = new URLSearchParams({ canvasId, versionId, blockId, marks: "recorded" });
  const outcome = await decodeOkJson(
    await transport.authenticatedFetch({
      method: "GET",
      path: `/api/canvas/design-assets?${params.toString()}`,
      signal,
    }),
    decodeHostAnswer(CanvasDesignAssetsOutcome),
    "Could not load the artifact image.",
  );
  if (outcome.kind !== "ready" || !sameBlock(outcome, block)) return undefined;
  const asset = outcome.assets.find((entry) => entry.assetId === CANVAS_IMAGE_BLOCK_ASSET_ID);
  return asset?.status === "resolved" &&
    asset.mark === undefined &&
    asset.mediaType.startsWith("image/") &&
    asset.data.length > 0
    ? `data:${asset.mediaType};base64,${asset.data}`
    : undefined;
}

export async function readMobileCanvasVideo(
  transport: MobileRemoteTransport,
  block: MobileCanvasBlockRef,
  signal: AbortSignal,
  write: (bytes: Uint8Array) => void,
): Promise<void> {
  if (signal.aborted) throw new Error("The clip was closed.");
  const { canvasId, versionId, blockId } = block;
  const outcome = await decodeOkJson(
    await transport.authenticatedFetch({
      method: "POST",
      path: "/api/canvas/video-ticket",
      contentType: "application/json",
      body: JSON.stringify({ canvasId, versionId, blockId }),
      signal,
    }),
    decodeHostAnswer(CanvasVideoTicketOutcome),
    "Could not open the artifact video.",
  );
  if (outcome.kind !== "ready" || !sameBlock(outcome, block)) {
    throw new MobileInboxFailure("unavailable", "This video is unavailable.");
  }
  await readMobileVideoRanges(
    transport,
    { url: outcome.url, expiresAt: outcome.expiresAt },
    { signal, write },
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
  return decodeBody(
    answer.body,
    decodeHostAnswer(CanvasDiagramLayoutReviseResult),
    "Artifact edit",
  );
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
  const result = await decodeOkJson(
    response,
    decodeHostAnswer(CanvasPublicShareList),
    "Could not load public links from the host.",
  );
  if (result.canvasId !== canvasId || result.shares.some((share) => share.canvasId !== canvasId)) {
    throw new MobileInboxFailure(
      "unavailable",
      "The computer returned public links for a different artifact.",
    );
  }
  return result;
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
  return decodeBody(answer.body, decodeHostAnswer(CanvasExportPrepareResult), "Artifact export");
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
  return decodeBody(answer.body, decodeHostAnswer(CanvasExportDecideResult), "Artifact export");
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
          ? "Only you can change an artifact's network, from this computer or a device you paired."
          : "Artifact network access is unavailable on this host."),
    };
  }
  return decodeBody(body, decodeHostAnswer(CanvasNetworkAccessView), "Artifact network access");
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
    "Artifact network access",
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
      code: "unavailable",
      message: answer.message,
    };
  }
  const result = decodeBody(
    answer.body,
    decodeHostAnswer(CanvasHtmlFileResult),
    "Artifact HTML snapshot",
  );
  if (
    result.kind !== "refused" &&
    (result.canvasId !== request.canvasId || result.versionId !== request.versionId)
  ) {
    throw new MobileInboxFailure(
      "unavailable",
      "The computer returned a different artifact version.",
    );
  }
  return result;
}

/** Creates a blank or prompt-seeded Canvas on the host (`POST /api/canvas/create`). */
export async function createMobileCanvas(
  transport: MobileRemoteTransport,
  request: CanvasCreateRequest,
  signal?: AbortSignal,
): Promise<CanvasCreateResult> {
  const answer = await postJson(
    transport,
    "/api/canvas/create",
    decodeCanvasCreateRequest(request),
    signal,
  );
  if (answer.status === "refused") {
    return {
      kind: "denied",
      denialCode:
        answer.httpStatus === 401 || answer.httpStatus === 403 ? "unauthorized" : "card-not-ready",
      message: answer.message,
    };
  }
  return decodeBody(answer.body, decodeHostAnswer(CanvasCreateResult), "Artifact creation");
}

/** Requests a single-use ticketed URL for an interactive design or inline HTML visual block. */
export async function runMobileCanvasDesign(
  transport: MobileRemoteTransport,
  request: CanvasDesignRunRequest,
  signal?: AbortSignal,
): Promise<CanvasDesignRunOutcome> {
  const decoded = decodeCanvasDesignRunRequest(request);
  const answer = await postJson(transport, "/api/canvas/design-run", decoded, signal);
  if (answer.status === "refused") {
    if (answer.httpStatus === 401 || answer.httpStatus === 403) {
      return { kind: "unauthorized", canvasId: decoded.canvasId };
    }
    return { kind: "unavailable", canvasId: decoded.canvasId, reason: answer.message };
  }
  const result = decodeBody(
    answer.body,
    decodeHostAnswer(CanvasDesignRunOutcome),
    "Artifact design preview",
  );
  if (result.kind === "ready" && !sameBlock(result, decoded)) {
    throw new MobileInboxFailure(
      "unavailable",
      "The computer returned a different artifact preview.",
    );
  }
  return result;
}

const DESIGN_PAGE_PATH_PATTERN = /^(\/api\/canvas\/design-page)(\?ticket=[A-Za-z0-9_-]{43})$/;
const AUTHENTICATED_DESIGN_PAGE_PATH = "/api/canvas/design-page-document";
/** Matches the server's 8 MiB remote gateway response cap (`DESIGN_PAGE_MAX_BYTES`). */
const MAX_DESIGN_PAGE_HTML_BYTES = 8 * 1_024 * 1_024;

export type MobileCanvasDesignPageHtmlOutcome =
  | { readonly kind: "ready"; readonly html: string }
  | { readonly kind: "unavailable"; readonly reason: string; readonly status?: number };

/**
 * Fetches a single-use ticketed Canvas design page HTML document through the
 * paired transport (honoring pinned self-signed host TLS certificates and
 * working over both direct connections and the hub device relay) so native
 * WebViews can render the page inside an isolated `sandbox="allow-scripts"`
 * `srcdoc` iframe without relying on platform WebView certificate trust.
 * Paired connector tickets are issued for the authenticated read alone and
 * must never be retried through the older public page route.
 */
export async function fetchMobileCanvasDesignPageHtml(
  transport: MobileRemoteTransport,
  pagePath: string,
  signal?: AbortSignal,
  purpose: "canvas" | "paired-app" = "canvas",
): Promise<MobileCanvasDesignPageHtmlOutcome> {
  const matched = DESIGN_PAGE_PATH_PATTERN.exec(pagePath);
  if (matched === null) {
    return { kind: "unavailable", reason: "The host returned an unexpected visual path." };
  }
  const [, fallbackPath, query] = matched;
  if (fallbackPath === undefined || query === undefined) {
    return { kind: "unavailable", reason: "The host returned an unexpected visual path." };
  }
  let response = await transport.authenticatedFetch({
    method: "GET",
    path: AUTHENTICATED_DESIGN_PAGE_PATH,
    query,
    ...(signal === undefined ? {} : { signal }),
  });
  // Older hosts expose only the pre-auth `/api/canvas/design-page` route;
  // fall back once when the authenticated route is absent on that host.
  if (purpose === "canvas" && response.status === 404) {
    response = await transport.authenticatedFetch({
      method: "GET",
      path: fallbackPath,
      query,
      ...(signal === undefined ? {} : { signal }),
    });
  }
  if (!response.ok) {
    return {
      kind: "unavailable",
      status: response.status,
      reason:
        response.status === 403
          ? "The computer refused this visual preview."
          : "Could not load this visual from the computer.",
    };
  }
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (contentType.split(";", 1)[0]?.trim() !== "text/html") {
    return { kind: "unavailable", reason: "The computer returned an unexpected visual format." };
  }
  const html = await response.text();
  const htmlBytes = new TextEncoder().encode(html).byteLength;
  if (htmlBytes === 0) {
    return { kind: "unavailable", reason: "Could not load this visual from the computer." };
  }
  if (htmlBytes > MAX_DESIGN_PAGE_HTML_BYTES) {
    return { kind: "unavailable", reason: "This visual preview is too large to display here." };
  }
  return { kind: "ready", html };
}

/** Loads the person's recorded choice answers for a Canvas (`GET /api/canvas/choice-answers`). */
export async function loadMobileCanvasChoiceAnswers(
  transport: MobileRemoteTransport,
  canvasId: string,
  signal?: AbortSignal,
): Promise<CanvasChoiceAnswersOutcome> {
  const params = new URLSearchParams({ canvasId });
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: `/api/canvas/choice-answers?${params.toString()}`,
    ...(signal === undefined ? {} : { signal }),
  });
  const result = await decodeOkJson(
    response,
    decodeHostAnswer(CanvasChoiceAnswersOutcome),
    "Could not load the artifact's choice answers from the host.",
  );
  if (result.kind === "ready" && result.canvasId !== canvasId) {
    throw new MobileInboxFailure(
      "unavailable",
      "The computer returned answers for a different artifact.",
    );
  }
  return result;
}

/** Records or clears choice block answers (`POST /api/canvas/choice-answers-revise`). */
export async function reviseMobileCanvasChoiceAnswers(
  transport: MobileRemoteTransport,
  command: CanvasChoiceAnswersReviseCommand,
  signal?: AbortSignal,
): Promise<CanvasChoiceAnswersReviseResult> {
  const answer = await postJson(
    transport,
    "/api/canvas/choice-answers-revise",
    Schema.decodeUnknownSync(CanvasChoiceAnswersReviseCommandSchema)(command),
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
  const result = decodeBody(
    answer.body,
    decodeHostAnswer(CanvasChoiceAnswersReviseResult),
    "Artifact choice answer",
  );
  if (result.kind === "accepted" && result.canvasId !== command.canvasId) {
    throw new MobileInboxFailure(
      "unavailable",
      "The computer confirmed answers for a different artifact.",
    );
  }
  return result;
}

/** Reads the host's kept snapshot of a Claude artifact (`POST /api/artifacts/claude-snapshot`). */
export async function loadMobileClaudeArtifactSnapshot(
  transport: MobileRemoteTransport,
  request: ArtifactLibraryClaudeSnapshotRequest,
  signal?: AbortSignal,
): Promise<ArtifactLibraryClaudeSnapshotResult> {
  const answer = await postJson(
    transport,
    "/api/artifacts/claude-snapshot",
    decodeArtifactLibraryClaudeSnapshotRequest(request),
    signal,
  );
  if (answer.status === "refused") {
    return { kind: "unavailable" };
  }
  return decodeBody(
    answer.body,
    decodeHostAnswer(ArtifactLibraryClaudeSnapshotResult),
    "Claude artifact snapshot",
  );
}

/** Copies a Claude artifact's kept snapshot into a Canvas (`POST /api/artifacts/claude-copy`). */
export async function copyMobileClaudeArtifactToCanvas(
  transport: MobileRemoteTransport,
  request: ArtifactLibraryClaudeCopyRequest,
  signal?: AbortSignal,
): Promise<CanvasHtmlImportResult> {
  const answer = await postJson(
    transport,
    "/api/artifacts/claude-copy",
    decodeArtifactLibraryClaudeCopyRequest(request),
    signal,
  );
  if (answer.status === "refused") {
    return {
      kind: "denied",
      denialCode:
        answer.httpStatus === 401 || answer.httpStatus === 403 ? "unauthorized" : "card-not-ready",
      message: answer.message,
    };
  }
  return decodeBody(answer.body, decodeHostAnswer(CanvasHtmlImportResult), "Copy Claude artifact");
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
