import { isAgentGrantSession, principalActsAsHostPerson } from "./clientPrincipal";
import type { FoundConnectorApp } from "./connectorAppSource";
import { eventActorForPrincipal } from "./principalEventActor";
import type { EventActor } from "@octant/contracts";
import { decodeCanvasDocumentRecipeCatalog } from "@octant/contracts/canvas-skill";
import {
  CANVAS_DOCUMENT_IMPORT_MAX_CHARS,
  decodeCanvasDocumentImportRequest,
  decodeCanvasDocumentImportResult,
} from "@octant/contracts/canvas-document-import";
import type { DesignSystemList } from "@octant/contracts/design-systems";
import {
  canvasImageBlockAssets,
  canvasImageBlockDrawsPicture,
  decodeCanvasDesignFontCatalogOutcome,
  decodeCanvasDesignFontDownloadOutcome,
  decodeCanvasDesignFontDownloadRequest,
  decodeCanvasVideoTicketOutcome,
  decodeCanvasVideoTicketRequest,
  type CanvasDesignFontFaceResolution,
  type CanvasDesignSystem,
  type CanvasVideoBlock,
  type CanvasVideoTicketOutcome,
  type CanvasVideoTicketRequest,
} from "@octant/contracts/canvas";
import type { CanvasShareImageStore } from "./canvas/canvasShareImageStore";
import {
  buildCanvasDocx,
  buildCanvasSpreadsheetXlsx,
  canvasDesignPageData,
  canvasMockupsTsx,
  canvasExportStem,
  importCanvasHtmlPage,
  canvasShareImagesFor,
  serializeCanvasSpreadsheetCsv,
  type CanvasShareResolvedImages,
} from "@octant/domain";
import {
  decodeConnectorAppRunOutcome,
  decodeConnectorAppRunRequest,
  type ConnectorAppRunOutcome,
  type ConnectorAppRunRequest,
} from "@octant/contracts/connector-apps";
import {
  type CanvasId,
  type CanvasVersionId,
  decodeUtcTimestamp,
  decodeCanvasActionResult,
  decodeCanvasBlockId,
  decodeCanvasDesignAssetMarks,
  decodeCanvasDesignAssetsOutcome,
  decodeCanvasDesignRunOutcome,
  decodeCanvasDesignRunRequest,
  decodePublishedSnapshotRunOutcome,
  decodePublishedSnapshotRunRequest,
  type PublishedSnapshotRunOutcome,
  type PublishedSnapshotRunRequest,
  type ThreadPublishedSnapshot,
  decodeCanvasGetOutcome,
  decodeCanvasHistoryOutcome,
  decodeCanvasId,
  decodeCanvasInventoryList,
  decodeCanvasOriginThreadId,
  decodeCanvasThreadReferenceCardsOutcome,
  decodeCanvasCreateRequest,
  decodeCanvasCreateResult,
  decodeCanvasHtmlImportRequest,
  decodeCanvasHtmlImportResult,
  CANVAS_HTML_IMPORT_MAX_BYTES,
  decodeCanvasCommentCommandResult,
  decodeCanvasCommentsOutcome,
  decodeCanvasChoiceAnswersOutcome,
  decodeCanvasChoiceAnswersReviseResult,
  decodeCanvasDiagramLayoutReviseResult,
  decodeCanvasSpreadsheetImportResult,
  decodeCanvasReviseResult,
  decodeCanvasVersionRestoreResult,
  decodeCanvasRefreshResult,
  decodeCanvasExportDecideRequest,
  decodeCanvasExportNoticeDismissRequest,
  decodeCanvasExportNoticeDismissResult,
  decodeCanvasExportDecideResult,
  decodeCanvasExportOfferList,
  decodeCanvasExportPrepareRequest,
  decodeCanvasExportPrepareResult,
  decodeCanvasShareAccessRequest,
  decodeCanvasShareAccessResult,
  type CanvasShareAccessRequest,
  decodeCanvasShareOverview,
  decodeCanvasShareResult,
  decodeCanvasVersionId,
  decodeProjectId,
  type CanvasDesignAssetMarks,
  type CanvasDesignAssetResolution,
  type CanvasDesignAssetsOutcome,
  type CanvasDefinition,
  type CanvasDesignBlock,
  type CanvasDesignRunOutcome,
  type CanvasDesignRunRequest,
  type CanvasGetOutcome,
  type CanvasProvenance,
  type CanvasInventoryEntry,
  type ProjectId,
  type ShellBootstrap,
  type WindowId,
} from "@octant/contracts";
import {
  CANVAS_HTML_FILE_IMAGES_MAX_BYTES,
  CANVAS_HTML_FILE_MAX_BYTES,
  canvasExportBodyByteLength,
  decodeCanvasHtmlFileRequest,
  decodeCanvasHtmlFileResult,
  type CanvasHtmlFileRequest,
  type CanvasHtmlFileResult,
} from "@octant/contracts/canvas-export";
import {
  decodeCanvasExportFolderCommand,
  decodeCanvasExportFolderResult,
  decodeCanvasExportFolderView,
  type CanvasExportFolderRefusalReason,
  type CanvasExportFolderScope,
} from "@octant/contracts/canvas-export-folder";
import {
  artifactKindForBlocks,
  authorizeCanvasInventoryAccess,
  canvasContributedLookSource,
  canvasExportPlannedName,
  canvasLookChoiceOf,
  canvasLookDesignSystem,
  canvasPaperLook,
  canvasSavedLookSource,
  filterCanvasInventoryEntries,
  projectInventoryEntryFromProjection,
  referencedBundledDesignFonts,
} from "@octant/domain";
import { activePaneContext, windowAdmitsProject } from "@octant/domain/shell-policy";
import {
  decodeCanvasLookFontsOutcome,
  type CanvasLookFontsOutcome,
} from "@octant/contracts/canvas-look-fonts";
import { canvasLookFrameTheme } from "@octant/domain/canvas-design-system-policy";
import { readableMockup, renderCanvasHtmlFile } from "./canvas/artifactDocumentRender";
import type { CanvasDesignAssetVersionContext } from "./canvas/canvasDesignAssets";
import type {
  CanvasDesignFontResolutionTarget,
  CanvasFontCatalogService,
} from "./canvas/canvasFontCatalogService";
import type { CanvasMapTileService } from "./canvas/canvasMapTileService";
import { parseCanvasMapTileCoords } from "@octant/domain/canvas-map-tile-policy";
import type { CanvasService } from "./canvas/canvasService";
import type { CanvasLibraryService } from "./canvas/canvasLibraryService";
import type { CanvasSkillOffers } from "./canvas/canvasSkillContributionLoader";
import {
  decodeCanvasLibraryCommand,
  decodeCanvasLibraryResult,
  type CanvasLibraryCommand,
  type CanvasLibraryResult,
} from "@octant/contracts/canvas-library";
import type { CanvasChoiceAnswerService } from "./canvas/canvasChoiceAnswerService";
import type { CanvasCommentService } from "./canvas/canvasCommentService";
import type { CanvasShareService } from "./canvas/canvasShareService";
import { FOLDER_EXPORT_TARGET_ID } from "./canvas/folderExportTarget";
import type { CanvasExportService } from "./canvas/canvasExportService";
import type { CanvasExportFolderService } from "./canvas/canvasExportFolderService";
import type { CanvasPublicShareService } from "./canvas/canvasPublicShareService";
import {
  decodeCanvasPublicLinkSettingsCommand,
  decodeCanvasPublicLinkSettingsResult,
  decodeCanvasPublicShareRevokeRequest,
  decodeCanvasPublicShareRevokeResult,
} from "@octant/contracts/canvas-public-share";
import { canvasExportEventActor } from "./canvas/canvasExportActor";
import {
  CANVAS_PROJECT_FILE_QUERY_MAX,
  decodeCanvasProjectFileList,
  type CanvasProjectFileList,
} from "@octant/contracts/canvas-project-files";
import { searchCanvasProjectFiles } from "./canvas/canvasProjectFiles";
import type { CanvasProjectFileOwner } from "./canvas/canvasProjectFileRoot";
import {
  decodeCanvasSuggestionDecideResult,
  decodeCanvasSuggestionsOutcome,
} from "@octant/contracts/canvas-suggestion";
import {
  ComposerArtifactCommandName,
  decodeCanvasThreadArtifact,
  type CanvasThreadArtifact,
} from "@octant/contracts/canvas-thread-artifact";
import { composerArtifactCommandOpens } from "@octant/domain/composer-artifact-command";
import {
  canvasDesignPageHeaders,
  canvasDesignPageNetworkBase,
  canvasDesignPagePath,
  canvasDesignPageRefusal,
  issueSharedDesignRun,
  CONNECTOR_APP_MAX_DECLARED_HOSTS,
  connectorAppDeclaredHosts,
  connectorAppFrameOrigins,
  connectorAppPagePolicy,
  connectorAppPermissionsPolicy,
  isConnectorAppRunGrant,
  renderCanvasDesignPage,
  renderConnectorAppPage,
  type CanvasConnectorAppRunGrant,
  type CanvasDesignRunTickets,
} from "./canvas/canvasDesignPage";
import { loadCanvasJsxTransform } from "./canvas/canvasDesignJsx";
import type { CanvasNetworkAccessService } from "./canvas/canvasNetworkAccessService";
import {
  canvasNetworkPreflightResponse,
  canvasNetworkProxyResponse,
  readWithin,
  type CanvasNetworkProxy,
} from "./canvas/canvasNetworkProxy";
import {
  CANVAS_NETWORK_MAX_REQUEST_BODY_BYTES,
  type CanvasNetworkResource,
} from "@octant/domain/canvas-network-policy";
import {
  CANVAS_NETWORK_PROXY_PATH_PREFIX,
  CANVAS_NETWORK_TOKEN_HEADER,
  CANVAS_PROTOTYPE_NETWORK_RELAY_PREFIX,
  CANVAS_PROTOTYPE_SURFACE_HEADER,
  decodeCanvasNetworkAccessCommand,
  decodeCanvasNetworkAccessResult,
  decodeCanvasNetworkAccessView,
  decodeCanvasNetworkPageRenewalCommand,
  decodeCanvasNetworkPageRenewalResult,
  type CanvasNetworkAccessRefusalReason,
  type CanvasNetworkPageRenewalResult,
} from "@octant/contracts/canvas-network";
import { admitDesktopBroker } from "./desktopBrokerAdmission";
import { OCTANT_LOCAL_ACTOR_ID } from "./shellService";
import type { CanvasProjection, CanvasProjectionEntry } from "./canvas/canvasProjection";
import type { ClientPrincipal } from "./clientPrincipal";
import { authenticateRouteWindowId, readPrincipalRouteContext } from "./principalRouteContext";
import { isLoopbackHostname } from "./shellRoutes";
import type { ProjectService } from "./projectService";
import type { ThreadReadAuthority } from "./threadReadAuthority";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const BODY_LIMIT = 1_048_576;

export interface CanvasRouteDependencies {
  readonly canvasProjection: CanvasProjection;
  readonly canvasService: CanvasService;
  /**
   * Canvas sharing authority. A host that cannot journal shares serves no share
   * surface at all rather than a surface whose revocation would be decorative.
   */
  readonly canvasShareService?: CanvasShareService;
  /** Destination export. Absent when the host cannot journal an export. */
  readonly canvasExportService?: CanvasExportService;
  /**
   * Public links: the Settings switch, each Canvas's links, and revoke.
   * Publishing goes through the export routes, never here.
   */
  readonly canvasPublicShareService?: CanvasPublicShareService;
  /** Host-side Google Fonts catalog, download cache, and Project woff2 resolution. */
  readonly canvasFontCatalog?: CanvasFontCatalogService;
  /** The person's own looks and templates on this host. */
  readonly canvasLibrary?: CanvasLibraryService;
  /**
   * The looks and templates trusted, enabled skills offer beside the
   * person's own, read again from the skills each time.
   */
  readonly canvasSkillOffers?: () => CanvasSkillOffers;
  /** Whether a Canvas carries outside content, so a template saved from it says so. */
  readonly canvasCarriesOutsideContent?: (canvasId: string) => boolean;
  /** Host-controlled opt-in OpenStreetMap tile proxy for Canvas `map` blocks. */
  readonly canvasMapTileService?: CanvasMapTileService;
  readonly resolveDesignFonts?: (
    block: CanvasDesignFontResolutionTarget,
    provenance: CanvasProvenance | undefined,
  ) => Promise<ReadonlyArray<CanvasDesignFontFaceResolution>>;
  /**
   * Brings the export destinations' connection state current before they are
   * listed or prepared. The offer list itself is synchronous, so a destination
   * whose state needs an external read (the gist's GitHub connection) is read
   * here, on demand, rather than when the host starts.
   */
  readonly refreshCanvasExportTargets?: () => Promise<void>;
  /**
   * Which folder a Project's exports are written to. Absent when the host
   * cannot journal the choice, which also leaves the folder destination
   * `not-connected`.
   */
  readonly canvasExportFolderService?: CanvasExportFolderService;
  /**
   * The canonical path behind a folder-browser candidate. The renderer sends a
   * candidate id and this resolves it host-side, so a renderer never names a
   * path itself. Rejects when the candidate is expired, foreign, or off-mode,
   * or when its path no longer resolves inside the authorized root.
   */
  readonly resolveFolderCandidate?: (windowId: WindowId, input: unknown) => Promise<string>;
  /**
   * Reads one of a Project's design systems as a Canvas carries it: its name,
   * where it came from, and its tokens. Absent on a host without design
   * systems, which refuses every switch to one; undefined when the file is
   * not there or not in a folder the Project lends.
   */
  readonly resolveDesignSystem?: (
    projectId: string,
    location: unknown,
  ) => Promise<CanvasDesignSystem | undefined>;
  /** The design systems of a Project, for a Canvas in it to switch between. */
  readonly listDesignSystems?: (projectId: string) => Promise<DesignSystemList | undefined>;
  /** Comment journal; a host without it serves boards without a conversation. */
  readonly canvasCommentService?: CanvasCommentService;
  /** A person's saved answers to decision forms; a host without it serves forms unanswerable. */
  readonly canvasChoiceAnswerService?: CanvasChoiceAnswerService;
  /**
   * Resolves a design's declared images under the authority of the Canvas
   * version holding it. Absent on a host that cannot, and every design is then
   * drawn with placeholders: the route answers that the images are
   * unavailable rather than guessing.
   */
  readonly resolveDesignAssets?: (
    block: Pick<CanvasDesignBlock, "blockId" | "assets">,
    provenance: CanvasProvenance,
    version?: CanvasDesignAssetVersionContext,
  ) => Promise<ReadonlyArray<CanvasDesignAssetResolution>>;
  /**
   * Issues a short-lived ranged clip ticket for a video block after the
   * caller's Canvas read has been reauthorized and the video job's ownership
   * has been checked against the Canvas version's provenance.
   */
  readonly issueCanvasVideoTicket?: (input: {
    readonly jobId: CanvasVideoBlock["generatedVideoJobId"];
    readonly provenance: CanvasProvenance;
    readonly windowId: WindowId;
    readonly principal: ClientPrincipal;
    readonly sessionNow?: () => number;
  }) => { readonly url: string; readonly expiresAt: string } | undefined;
  /**
   * Where a shared snapshot's image bytes are kept, apart from the journal.
   * Absent, a snapshot is served with the images its journaled copy names
   * but no bytes, and readers see each as missing.
   */
  readonly shareImages?: Pick<
    CanvasShareImageStore,
    "keepResolved" | "keepOnly" | "withBytes" | "forget"
  >;
  /**
   * The images a share of a Canvas version carries, resolved under
   * that version's provenance. Absent, a share carries none.
   */
  readonly resolveShareImages?: (
    definition: Pick<CanvasDefinition, "blocks" | "provenance">,
    version?: { readonly canvasId: CanvasId; readonly versionId: CanvasVersionId },
  ) => Promise<CanvasShareResolvedImages>;
  /**
   * Single-use tickets for running designs' pages. Absent on a host that does
   * not serve them, and a running design then answers that it cannot run here.
   */
  readonly designRunTickets?: CanvasDesignRunTickets;
  /**
   * The per-Canvas **Allow network** switch and the proxy a running page's
   * requests go through. Absent, no Canvas has a switch and no page a proxy.
   */
  readonly canvasNetwork?: {
    readonly access: CanvasNetworkAccessService;
    readonly proxy: Pick<CanvasNetworkProxy, "fetch">;
  };
  /**
   * The secret the desktop's main process proves itself with. With it, a
   * network-capable design page the desktop asks for its prototype host is
   * served with a token; absent, only a browser frame's page is.
   */
  readonly desktopBridgeSecret?: string;
  /**
   * The host's snapshot of a page a Work or Code thread published, when the
   * window may read that thread. Absent leaves published pages unrunnable.
   */
  readonly findPublishedSnapshot?: (
    windowId: WindowId,
    request: PublishedSnapshotRunRequest,
  ) => Promise<ThreadPublishedSnapshot | undefined>;
  /**
   * The folder `@` in a Canvas document lists, for the Canvas's own thread:
   * the one a file cited there opens from first, so a listed path opens the
   * same file (see `canvasProjectFileRoot`). Absent, nothing is searched.
   */
  readonly projectFiles?: {
    readonly folder: (
      owner: CanvasProjectFileOwner,
    ) => Promise<string | undefined> | string | undefined;
    readonly search?: typeof searchCanvasProjectFiles;
  };
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly projects: Pick<ProjectService, "bootstrap">;
  readonly activeContextResolver: (
    windowId: WindowId,
  ) => CanvasActiveContext | undefined | Promise<CanvasActiveContext | undefined>;
  /**
   * Whether a caller may open a thread. A paired device reads a Canvas under
   * this rule, through the thread the Canvas belongs to: it has no active
   * Project and no way to set one. Absent, a paired device reads no Canvas.
   */
  readonly threadReadAuthority?: ThreadReadAuthority;
  /**
   * Finds the app a connector call kept, for a caller that may open its
   * thread, where the call's step carries its digest. Absent, no app runs.
   */
  readonly findConnectorApp?: (
    windowId: WindowId,
    request: ConnectorAppRunRequest,
  ) => Promise<FoundConnectorApp | undefined>;
  readonly now?: () => number;
}

export interface CanvasActiveContext {
  readonly mode: ShellBootstrap["workspace"]["activeMode"];
  readonly projectId: ProjectId | null;
  /**
   * Whether the window admits `projectId` in `mode` (via its lead or any
   * visible split pane). Absent on simplified stubs, which match `projectId`.
   */
  readonly admitsProject?: (projectId: ProjectId | null) => boolean;
}

/** What it takes to decide whether one window may read one Canvas. */
export interface CanvasWindowReadDependencies {
  readonly canvasProjection: Pick<CanvasProjection, "getById">;
  readonly projects: Pick<ProjectService, "bootstrap">;
  readonly activeContextResolver: CanvasRouteDependencies["activeContextResolver"];
}

/**
 * May this window read this Canvas, and what is it called?
 *
 * The same authorization the read route performs, offered to surfaces that
 * need to know a Canvas is reachable before they address it — Zen pins a card
 * by naming a canvas, and whether the caller may reach it stays this decision
 * rather than becoming a second one kept somewhere else. Returns nothing when
 * the answer is no, for either reason: a surface that pins a canvas has no use
 * for the difference, and repeating it would say more about the host's
 * contents than the caller was authorized to learn.
 */
export async function readCanvasForWindow(
  dependencies: CanvasWindowReadDependencies,
  windowId: WindowId,
  canvasId: CanvasId,
): Promise<{ readonly title: string } | undefined> {
  const context = await resolveAuthorizedContext(dependencies, windowId, canvasId);
  if (context.kind !== "ok") return undefined;
  const entry = dependencies.canvasProjection.getById(canvasId);
  return entry === undefined ? undefined : { title: entry.currentVersion.definition.title };
}

export function resolveCanvasActiveContext(bootstrap: ShellBootstrap): CanvasActiveContext {
  const { workspace } = bootstrap;
  const mode = workspace.activeMode;
  const active = activePaneContext(workspace, mode);
  return {
    mode,
    projectId: active.projectId,
    admitsProject: (projectId) => windowAdmitsProject(workspace, mode, projectId),
  };
}

export function createCanvasRouteHandler(dependencies: CanvasRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/canvas/")) return undefined;
    const route = url.pathname.slice("/api/canvas/".length);
    if (
      route !== "inventory" &&
      route !== "get" &&
      route !== "project-files" &&
      route !== "design-assets" &&
      route !== "look-fonts" &&
      route !== "fonts/catalog" &&
      route !== "fonts/download" &&
      route !== "design-run" &&
      route !== "video-ticket" &&
      route !== "published-snapshot-run" &&
      route !== "connector-app-run" &&
      route !== "design-page" &&
      route !== "design-page-document" &&
      route !== "history" &&
      route !== "revise" &&
      route !== "version-restore" &&
      route !== "layout-revise" &&
      route !== "document-revise" &&
      route !== "spreadsheet-import" &&
      route !== "plan-revise" &&
      route !== "deck-propose" &&
      route !== "design-system-apply" &&
      route !== "agent-edits" &&
      route !== "suggestions" &&
      route !== "suggestion-decide" &&
      route !== "design-systems" &&
      route !== "library" &&
      route !== "comments" &&
      route !== "comment" &&
      route !== "choice-answers" &&
      route !== "choice-answers-revise" &&
      route !== "refresh" &&
      route !== "refresh-cancel" &&
      route !== "action" &&
      route !== "action-cancel" &&
      route !== "create" &&
      route !== "import-html" &&
      route !== "import-document" &&
      route !== "recipes" &&
      route !== "share" &&
      route !== "share-revoke" &&
      route !== "share-access" &&
      route !== "export-targets" &&
      route !== "export-history" &&
      route !== "export-prepare" &&
      route !== "export-decide" &&
      route !== "export-notice-dismiss" &&
      route !== "export-folder" &&
      route !== "html-file" &&
      route !== "public-shares" &&
      route !== "public-share-revoke" &&
      route !== "public-link-settings" &&
      route !== "thread-reference-cards" &&
      route !== "thread-artifact" &&
      route !== "network-access" &&
      route !== "network-access/renew" &&
      route !== "map-tile" &&
      !route.startsWith(NETWORK_PROXY_ROUTE_PREFIX)
    ) {
      return undefined;
    }

    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failureResponse("Canvas API requests must use loopback.", 400, null);
    }
    // A frame loads a running design's page by address alone, so it carries
    // no window credential; the single-use ticket is the whole authority, and
    // it was issued only after the same read check as the Canvas itself.
    if (route === "design-page") return serveDesignPage(dependencies, request, url);
    // A running page asks for a fetch the same way: its origin is opaque and
    // it holds no window credential, so the token in the path is the whole
    // authority, and nothing else the request carries is read.
    if (route.startsWith(NETWORK_PROXY_ROUTE_PREFIX)) {
      return serveNetworkRequest(dependencies, request, url, route);
    }
    if (origin !== null && !isAllowedOrigin(origin)) {
      return failureResponse("Renderer origin is not allowed.", 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    let authenticatedWindowId: WindowId;
    try {
      authenticatedWindowId = authenticateRouteWindowId({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failureResponse("Canvas request is unauthorized.", 401, origin);
      }
      return failureResponse("Canvas request is invalid.", 400, origin);
    }
    const principal = requestPrincipal(request, authenticatedWindowId);

    try {
      if (route === "inventory" && request.method === "GET") {
        if (![...url.searchParams.keys()].every((key) => key === "projectId" || key === "query")) {
          return failureResponse("Canvas inventory request is invalid.", 400, origin);
        }
        let projectId: ProjectId;
        try {
          projectId = decodeProjectId(url.searchParams.get("projectId") ?? "");
        } catch {
          return failureResponse("Project ID is invalid.", 400, origin);
        }
        const query = url.searchParams.get("query") ?? undefined;
        const authority = await resolveInventoryAuthority(
          dependencies,
          authenticatedWindowId,
          projectId,
        );
        if (authority.kind !== "ok") {
          return jsonResponse(decodeCanvasInventoryList({ projectId, entries: [] }), 200, origin);
        }
        const entries = inventoryEntriesForProject(
          dependencies.canvasProjection,
          projectId,
          authority.mode,
        );
        const filtered = filterCanvasInventoryEntries(entries, query);
        return jsonResponse(
          decodeCanvasInventoryList({ projectId, entries: filtered }),
          200,
          origin,
        );
      }

      if (route === "get" && request.method === "GET") {
        if (!url.searchParams.has("canvasId")) {
          return failureResponse("Canvas get request is invalid.", 400, origin);
        }
        const keys = [...url.searchParams.keys()];
        if (!keys.every((key) => key === "canvasId" || key === "versionId")) {
          return failureResponse("Canvas get request is invalid.", 400, origin);
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
        } catch {
          return failureResponse("Canvas ID is invalid.", 400, origin);
        }
        let versionId: ReturnType<typeof decodeCanvasVersionId> | undefined;
        if (url.searchParams.has("versionId")) {
          try {
            versionId = decodeCanvasVersionId(url.searchParams.get("versionId") ?? "");
          } catch {
            return failureResponse("Canvas version ID is invalid.", 400, origin);
          }
        }
        const outcome = await resolveCanvasGet(
          dependencies,
          canvasReaderFor(principal, authenticatedWindowId),
          canvasId,
          versionId,
        );
        return jsonResponse(decodeCanvasGetOutcome(outcome), 200, origin);
      }

      if (route === "project-files" && request.method === "GET") {
        const keys = [...url.searchParams.keys()];
        const query = (url.searchParams.get("query") ?? "").trim();
        if (
          new Set(keys).size !== keys.length ||
          !keys.every((key) => key === "canvasId" || key === "query") ||
          !url.searchParams.has("canvasId") ||
          query === "" ||
          query.length > CANVAS_PROJECT_FILE_QUERY_MAX
        ) {
          return failureResponse("Canvas Project file search is invalid.", 400, origin);
        }
        let canvasId: CanvasId;
        try {
          canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
        } catch {
          return failureResponse("Canvas ID is invalid.", 400, origin);
        }
        const found = await searchProjectFilesForWindow(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
          query,
          request.signal,
        );
        return jsonResponse(decodeCanvasProjectFileList(found), 200, origin);
      }

      if (route === "design-assets" && request.method === "GET") {
        const keys = [...url.searchParams.keys()];
        const uniqueKeys = new Set(keys);
        if (
          uniqueKeys.size !== keys.length ||
          !keys.every(
            (key) =>
              key === "canvasId" || key === "versionId" || key === "blockId" || key === "marks",
          ) ||
          !url.searchParams.has("canvasId") ||
          !url.searchParams.has("versionId") ||
          !url.searchParams.has("blockId")
        ) {
          return failureResponse("Canvas design assets request is invalid.", 400, origin);
        }
        let parsed: {
          readonly canvasId: CanvasId;
          readonly versionId: ReturnType<typeof decodeCanvasVersionId>;
          readonly blockId: ReturnType<typeof decodeCanvasBlockId>;
          readonly marks?: CanvasDesignAssetMarks;
        };
        try {
          const marksParam = url.searchParams.get("marks");
          parsed = {
            canvasId: decodeCanvasId(url.searchParams.get("canvasId") ?? ""),
            versionId: decodeCanvasVersionId(url.searchParams.get("versionId") ?? ""),
            blockId: decodeCanvasBlockId(url.searchParams.get("blockId") ?? ""),
            ...(marksParam === null ? {} : { marks: decodeCanvasDesignAssetMarks(marksParam) }),
          };
        } catch {
          return failureResponse("Canvas design assets request is invalid.", 400, origin);
        }
        const outcome = await resolveDesignAssetsForReader(
          dependencies,
          canvasReaderFor(principal, authenticatedWindowId),
          parsed,
        );
        return jsonResponse(decodeCanvasDesignAssetsOutcome(outcome), 200, origin);
      }

      if (route === "look-fonts" && request.method === "GET") {
        const keys = [...url.searchParams.keys()];
        if (
          new Set(keys).size !== keys.length ||
          !keys.every((key) => key === "canvasId" || key === "versionId") ||
          keys.length !== 2
        ) {
          return failureResponse("Canvas look fonts request is invalid.", 400, origin);
        }
        let canvasId: CanvasId;
        let versionId: ReturnType<typeof decodeCanvasVersionId>;
        try {
          canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
          versionId = decodeCanvasVersionId(url.searchParams.get("versionId") ?? "");
        } catch {
          return failureResponse("Canvas look fonts request is invalid.", 400, origin);
        }
        const outcome = await resolveLookFontsForReader(
          dependencies,
          canvasReaderFor(principal, authenticatedWindowId),
          canvasId,
          versionId,
        );
        return jsonResponse(decodeCanvasLookFontsOutcome(outcome), 200, origin);
      }

      if (route === "library" && (request.method === "GET" || request.method === "POST")) {
        // The library is the person's own: a window here or a device they
        // paired reads and changes it, and nothing an agent runs reaches it.
        if (!principalActsAsHostPerson(principal)) {
          return jsonResponse(
            libraryRefused("unauthorized", "Your library opens only in your own windows."),
            200,
            origin,
          );
        }
        const library = dependencies.canvasLibrary;
        if (request.method === "GET") {
          return jsonResponse(
            withSkillOffers(
              decodeCanvasLibraryResult({
                kind: "canvas-library",
                library: library?.listing() ?? { looks: [], templates: [] },
              }),
              dependencies.canvasSkillOffers,
            ),
            200,
            origin,
          );
        }
        if (library === undefined) {
          return jsonResponse(
            libraryRefused("unavailable", "Your library is unavailable on this host."),
            200,
            origin,
          );
        }
        const body = await readJson(request);
        let command: CanvasLibraryCommand;
        try {
          if (body.kind !== "ok") throw new Error("invalid");
          command = decodeCanvasLibraryCommand(body.value);
        } catch {
          return jsonResponse(
            libraryRefused("malformed", "That change to your library is malformed."),
            200,
            origin,
          );
        }
        const deviceActor =
          principal.kind === "remote-device" ? eventActorForPrincipal(principal) : undefined;
        return jsonResponse(
          withSkillOffers(
            await changeCanvasLibrary(
              dependencies,
              library,
              canvasReaderFor(principal, authenticatedWindowId),
              command,
              deviceActor,
            ),
            dependencies.canvasSkillOffers,
          ),
          200,
          origin,
        );
      }

      if (route === "fonts/catalog" && request.method === "GET") {
        if (!principalActsAsHostPerson(principal)) {
          return failureResponse("Design font catalog requires host-person access.", 403, origin);
        }
        if (dependencies.canvasFontCatalog === undefined) {
          return jsonResponse(
            decodeCanvasDesignFontCatalogOutcome({ kind: "ready", fonts: [] }),
            200,
            origin,
          );
        }
        const catalog = await dependencies.canvasFontCatalog.listCatalog();
        return jsonResponse(decodeCanvasDesignFontCatalogOutcome(catalog), 200, origin);
      }

      if (route === "fonts/download" && request.method === "POST") {
        if (!principalActsAsHostPerson(principal)) {
          return failureResponse(
            "Downloading design fonts requires host-person access.",
            403,
            origin,
          );
        }
        if (dependencies.canvasFontCatalog === undefined) {
          return jsonResponse(
            decodeCanvasDesignFontDownloadOutcome({
              kind: "unavailable",
              reason: "Font catalog is not enabled on this host.",
            }),
            200,
            origin,
          );
        }
        const body = await readJson(request);
        let parsed;
        try {
          if (body.kind !== "ok") throw new Error("invalid");
          parsed = decodeCanvasDesignFontDownloadRequest(body.value);
        } catch {
          return failureResponse("Canvas font download request is invalid.", 400, origin);
        }
        const outcome = await dependencies.canvasFontCatalog.downloadGoogleFont(parsed);
        return jsonResponse(decodeCanvasDesignFontDownloadOutcome(outcome), 200, origin);
      }

      if (route === "map-tile" && request.method === "GET") {
        if (!principalActsAsHostPerson(principal)) {
          return failureResponse("Map tiles require host-person access.", 403, origin);
        }
        if (dependencies.canvasMapTileService === undefined) {
          return failureResponse("Map tiles are unavailable on this host.", 404, origin);
        }
        const keys = [...url.searchParams.keys()];
        const uniqueKeys = new Set(keys);
        if (
          uniqueKeys.size !== 4 ||
          keys.length !== 4 ||
          !url.searchParams.has("canvasId") ||
          !url.searchParams.has("z") ||
          !url.searchParams.has("x") ||
          !url.searchParams.has("y")
        ) {
          return failureResponse("Canvas map tile request is invalid.", 400, origin);
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
        } catch {
          return failureResponse("Canvas ID is invalid.", 400, origin);
        }
        const coords = parseCanvasMapTileCoords({
          z: url.searchParams.get("z"),
          x: url.searchParams.get("x"),
          y: url.searchParams.get("y"),
        });
        if (coords.status === "invalid") {
          return failureResponse(coords.reason, 400, origin);
        }
        const canvasOutcome = await resolveCanvasGet(
          dependencies,
          canvasReaderFor(principal, authenticatedWindowId),
          canvasId,
        );
        if (canvasOutcome.kind === "unauthorized") {
          return failureResponse(
            "Canvas map tiles are not authorized in this workspace.",
            403,
            origin,
          );
        }
        if (canvasOutcome.kind !== "ready") {
          return failureResponse("Canvas could not be found.", 404, origin);
        }
        if (!canvasOutcome.version.definition.blocks.some((block) => block.kind === "map")) {
          return failureResponse("This Canvas does not contain a map block.", 400, origin);
        }
        const tile = await dependencies.canvasMapTileService.fetchTile({
          z: coords.z,
          x: coords.x,
          y: coords.y,
        });
        if (tile.status === "refused") {
          const status =
            tile.reason === "rate-limited" || tile.reason === "too-many-at-once"
              ? 429
              : tile.reason === "invalid-coords"
                ? 400
                : 502;
          return failureResponse(tile.message, status, origin);
        }
        return new Response(tile.bytes, {
          status: 200,
          headers: {
            "content-type": tile.mediaType,
            "x-content-type-options": "nosniff",
            "cache-control": "private, max-age=86400",
            "content-security-policy": "sandbox; default-src 'none'",
            ...corsHeaders(origin),
          },
        });
      }

      if (route === "design-run" && request.method === "POST") {
        const body = await readJson(request);
        let parsed: CanvasDesignRunRequest;
        try {
          if (body.kind !== "ok") throw new Error("invalid");
          parsed = decodeCanvasDesignRunRequest(body.value);
        } catch {
          return failureResponse("Canvas design run request is invalid.", 400, origin);
        }
        const outcome = await issueDesignRun(
          dependencies,
          canvasReaderFor(principal, authenticatedWindowId),
          parsed,
          designRunPrincipalKey(principal, authenticatedWindowId),
        );
        return jsonResponse(decodeCanvasDesignRunOutcome(outcome), 200, origin);
      }

      if (route === "design-page-document" && request.method === "GET") {
        return serveDesignPage(dependencies, request, url, {
          authenticatedPrincipalKey: designRunPrincipalKey(principal, authenticatedWindowId),
        });
      }

      if (route === "video-ticket" && request.method === "POST") {
        const body = await readJson(request);
        let parsed: CanvasVideoTicketRequest;
        try {
          if (body.kind !== "ok") throw new Error("invalid");
          parsed = decodeCanvasVideoTicketRequest(body.value);
        } catch {
          return failureResponse("Canvas video ticket request is invalid.", 400, origin);
        }
        const bound = readPrincipalRouteContext(request);
        const outcome = await issueCanvasVideoTicket(
          dependencies,
          canvasReaderFor(principal, authenticatedWindowId),
          {
            request: parsed,
            windowId: authenticatedWindowId,
            principal,
            ...(bound?.sessionNow === undefined ? {} : { sessionNow: bound.sessionNow }),
          },
        );
        return jsonResponse(decodeCanvasVideoTicketOutcome(outcome), 200, origin);
      }

      if (route === "published-snapshot-run" && request.method === "POST") {
        const body = await readJson(request);
        let parsed: PublishedSnapshotRunRequest;
        try {
          if (body.kind !== "ok") throw new Error("invalid");
          parsed = decodePublishedSnapshotRunRequest(body.value);
        } catch {
          return failureResponse("Published page run request is invalid.", 400, origin);
        }
        const outcome = await issuePublishedSnapshotRun(
          dependencies,
          authenticatedWindowId,
          parsed,
        );
        return jsonResponse(decodePublishedSnapshotRunOutcome(outcome), 200, origin);
      }

      if (route === "connector-app-run" && request.method === "POST") {
        const body = await readJson(request);
        let parsed: ConnectorAppRunRequest;
        try {
          if (body.kind !== "ok") throw new Error("invalid");
          parsed = decodeConnectorAppRunRequest(body.value);
        } catch {
          return failureResponse("Connector app request is invalid.", 400, origin);
        }
        const outcome = await issueConnectorAppRun(
          dependencies,
          authenticatedWindowId,
          principal,
          parsed,
        );
        return jsonResponse(decodeConnectorAppRunOutcome(outcome), 200, origin);
      }

      // The design systems a Canvas may switch to: its own Project's. The host
      // window and a person-paired device reach this; a hub-introduced or
      // restricted device does not, and the Project is the Canvas's, never one
      // the caller names.
      if (route === "design-systems" && request.method === "GET") {
        if (url.searchParams.size !== 1 || !url.searchParams.has("canvasId")) {
          return failureResponse("Canvas design systems request is invalid.", 400, origin);
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
        } catch {
          return failureResponse("Canvas ID is invalid.", 400, origin);
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        const projectId = context.kind === "ok" ? context.activeContext.projectId : null;
        const listed =
          projectId === null || dependencies.listDesignSystems === undefined
            ? undefined
            : await dependencies.listDesignSystems(String(projectId)).catch(() => undefined);
        return jsonResponse(listed ?? { systems: [], truncated: false }, 200, origin);
      }

      if (route === "history" && request.method === "GET") {
        if (url.searchParams.size !== 1 || !url.searchParams.has("canvasId")) {
          return failureResponse("Canvas history request is invalid.", 400, origin);
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
        } catch {
          return failureResponse("Canvas ID is invalid.", 400, origin);
        }
        const context = await resolveReadContext(
          dependencies,
          canvasReaderFor(principal, authenticatedWindowId),
          canvasId,
        );
        if (context.kind === "unauthorized") {
          return jsonResponse(
            decodeCanvasHistoryOutcome({ kind: "unauthorized", canvasId }),
            200,
            origin,
          );
        }
        if (context.kind === "unavailable") {
          return jsonResponse(
            decodeCanvasHistoryOutcome({
              kind: "unavailable",
              canvasId,
              reason: context.reason,
            }),
            200,
            origin,
          );
        }
        const outcome = dependencies.canvasService.history(
          canvasId,
          {
            mode: context.activeContext.mode,
            projectId:
              context.activeContext.projectId === null
                ? null
                : String(context.activeContext.projectId),
          },
          context.project,
        );
        return jsonResponse(decodeCanvasHistoryOutcome(outcome), 200, origin);
      }

      if (route === "revise" && request.method === "POST") {
        const body = await readJson(request);
        if (body.kind === "too-large") {
          return failureResponse("Canvas revise request is too large.", 413, origin);
        }
        if (body.kind === "invalid") {
          return failureResponse("Canvas revise request is invalid.", 400, origin);
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId(
            (body.value as { canvasId?: unknown }).canvasId ??
              (() => {
                throw new Error("missing");
              })(),
          );
        } catch {
          return jsonResponse(
            decodeCanvasReviseResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Canvas revise request is malformed.",
            }),
            200,
            origin,
          );
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind === "unauthorized") {
          return jsonResponse(
            decodeCanvasReviseResult({
              kind: "denied",
              denialCode: "unauthorized",
              message: "Canvas revise is not authorized in this workspace.",
            }),
            200,
            origin,
          );
        }
        if (context.kind === "unavailable") {
          return jsonResponse(
            decodeCanvasReviseResult({
              kind: "denied",
              denialCode: "unavailable",
              message: context.reason,
            }),
            200,
            origin,
          );
        }
        const result = dependencies.canvasService.revise(
          body.value,
          {
            mode: context.activeContext.mode,
            projectId:
              context.activeContext.projectId === null
                ? null
                : String(context.activeContext.projectId),
          },
          context.project,
        );
        return jsonResponse(decodeCanvasReviseResult(result), 200, origin);
      }

      // A drag on a diagram, a person's change to a plan task, and a person's
      // one-click deck proposal are all board revisions: the same
      // authorization, the same answer shape. A window or a device the host's
      // own person paired may make each; a hub-introduced or restricted device
      // is refused by the person context below.
      if (route === "version-restore" && request.method === "POST") {
        const body = await readJson(request);
        if (body.kind === "too-large") {
          return failureResponse("Canvas version restore request is too large.", 413, origin);
        }
        if (body.kind === "invalid") {
          return failureResponse("Canvas version restore request is invalid.", 400, origin);
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId(
            (body.value as { canvasId?: unknown }).canvasId ??
              (() => {
                throw new Error("missing");
              })(),
          );
        } catch {
          return jsonResponse(
            decodeCanvasVersionRestoreResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Canvas version restore command is malformed.",
            }),
            200,
            origin,
          );
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind === "unauthorized") {
          return jsonResponse(
            decodeCanvasVersionRestoreResult({
              kind: "denied",
              denialCode: "unauthorized",
              message: "Artifact restore is not authorized in this workspace.",
            }),
            200,
            origin,
          );
        }
        if (context.kind === "unavailable") {
          return jsonResponse(
            decodeCanvasVersionRestoreResult({
              kind: "denied",
              denialCode: "unavailable",
              message: context.reason,
            }),
            200,
            origin,
          );
        }
        const deviceActor =
          principal.kind === "remote-device" && principalActsAsHostPerson(principal)
            ? eventActorForPrincipal(principal)
            : undefined;
        const result = dependencies.canvasService.restoreVersion(
          body.value,
          {
            mode: context.activeContext.mode,
            projectId:
              context.activeContext.projectId === null
                ? null
                : String(context.activeContext.projectId),
          },
          context.project,
          deviceActor,
        );
        return jsonResponse(decodeCanvasVersionRestoreResult(result), 200, origin);
      }

      if (
        (route === "layout-revise" ||
          route === "document-revise" ||
          route === "plan-revise" ||
          route === "deck-propose" ||
          route === "design-system-apply" ||
          route === "agent-edits") &&
        request.method === "POST"
      ) {
        const what =
          route === "document-revise"
            ? "document revision"
            : route === "plan-revise"
              ? "plan revision"
              : route === "deck-propose"
                ? "deck proposal"
                : route === "design-system-apply"
                  ? "design system switch"
                  : route === "agent-edits"
                    ? "setting for the agent's edits"
                    : "layout revision";
        const body = await readJson(request);
        const malformed = () =>
          jsonResponse(
            decodeCanvasDiagramLayoutReviseResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: `Canvas ${what} is malformed.`,
            }),
            200,
            origin,
          );
        if (body.kind === "too-large" || body.kind === "invalid") return malformed();
        let canvasId;
        try {
          canvasId = decodeCanvasId((body.value as { canvasId?: unknown }).canvasId ?? "");
        } catch {
          return malformed();
        }
        const unauthorized = () =>
          jsonResponse(
            decodeCanvasDiagramLayoutReviseResult({
              kind: "denied",
              denialCode: "unauthorized",
              message: `Canvas ${what} is not authorized in this workspace.`,
            }),
            200,
            origin,
          );
        // How the agent edits is the person's alone, settled before anything
        // about the Canvas is, as for its suggestions.
        if (route === "agent-edits" && !principalActsAsHostPerson(principal)) {
          return unauthorized();
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind === "unauthorized") return unauthorized();
        if (context.kind === "unavailable") {
          return jsonResponse(
            decodeCanvasDiagramLayoutReviseResult({
              kind: "denied",
              denialCode: "unavailable",
              message: context.reason,
            }),
            200,
            origin,
          );
        }
        const authorization = {
          mode: context.activeContext.mode,
          projectId:
            context.activeContext.projectId === null
              ? null
              : String(context.activeContext.projectId),
        };
        const deviceActor =
          principal.kind === "remote-device" ? eventActorForPrincipal(principal) : undefined;
        if (route === "design-system-apply") {
          // The host reads the chosen file itself, under the Canvas's own
          // Project, so a window names a location and never hands over tokens.
          // A look needs no Project: the host holds its tokens.
          const location = (body.value as { designSystem?: unknown }).designSystem;
          let designSystem: CanvasDesignSystem | undefined;
          const look = canvasLookChoiceOf(location);
          const savedLookId =
            typeof location === "object" &&
            location !== null &&
            typeof (location as { savedLook?: unknown }).savedLook === "string"
              ? (location as { savedLook: string }).savedLook
              : undefined;
          if (look !== undefined) {
            designSystem = canvasLookDesignSystem(look.look, look.scheme);
          } else if (savedLookId !== undefined) {
            // One of the person's saved looks, read from the host's library,
            // or one a trusted, enabled skill offers, read from the skill.
            const saved = dependencies.canvasLibrary?.look(savedLookId);
            const offered =
              saved === undefined
                ? dependencies
                    .canvasSkillOffers?.()
                    .looks.find((look) => String(look.lookId) === savedLookId)
                : undefined;
            if (saved !== undefined) {
              designSystem = {
                ...saved.designSystem,
                source: canvasSavedLookSource(saved.lookId),
              };
            } else if (offered !== undefined) {
              designSystem = {
                ...offered.designSystem,
                source: canvasContributedLookSource(offered.lookId),
              };
            } else {
              return jsonResponse(
                decodeCanvasDiagramLayoutReviseResult({
                  kind: "denied",
                  denialCode: "unavailable",
                  message: "That look is no longer in your library.",
                }),
                200,
                origin,
              );
            }
          } else if (location !== null) {
            const projectId = context.activeContext.projectId;
            designSystem =
              projectId === null || dependencies.resolveDesignSystem === undefined
                ? undefined
                : await dependencies
                    .resolveDesignSystem(String(projectId), location)
                    .catch(() => undefined);
            if (designSystem === undefined) {
              return jsonResponse(
                decodeCanvasDiagramLayoutReviseResult({
                  kind: "denied",
                  denialCode: "unavailable",
                  message: "That design system cannot be read from this Project.",
                }),
                200,
                origin,
              );
            }
          }
          return jsonResponse(
            decodeCanvasDiagramLayoutReviseResult(
              dependencies.canvasService.applyDesignSystem(
                body.value,
                authorization,
                context.project,
                designSystem,
                deviceActor,
              ),
            ),
            200,
            origin,
          );
        }
        if (route === "agent-edits") {
          // How the agent edits is the person's own choice: the person context
          // above admits this host's windows and the devices its person paired,
          // and no agent operation reaches this route.
          return jsonResponse(
            decodeCanvasDiagramLayoutReviseResult(
              dependencies.canvasService.setAgentEdits(
                body.value,
                authorization,
                context.project,
                deviceActor,
              ),
            ),
            200,
            origin,
          );
        }
        const result =
          route === "document-revise"
            ? dependencies.canvasService.reviseDocument(
                body.value,
                authorization,
                context.project,
                deviceActor,
              )
            : route === "plan-revise"
              ? dependencies.canvasService.revisePlanTask(
                  body.value,
                  authorization,
                  context.project,
                  deviceActor,
                )
              : route === "deck-propose"
                ? dependencies.canvasService.proposeDeck(
                    body.value,
                    authorization,
                    context.project,
                    deviceActor,
                  )
                : dependencies.canvasService.reviseDiagramLayout(
                    body.value,
                    authorization,
                    context.project,
                    deviceActor,
                  );
        return jsonResponse(decodeCanvasDiagramLayoutReviseResult(result), 200, origin);
      }

      if (route === "spreadsheet-import" && request.method === "POST") {
        const body = await readJson(request, 8_000_000);
        if (body.kind === "too-large") {
          return jsonResponse(
            decodeCanvasSpreadsheetImportResult({
              kind: "denied",
              denialCode: "oversized-payload",
              message: "Uploaded spreadsheet exceeds the 5 MiB size limit.",
            }),
            200,
            origin,
          );
        }
        if (body.kind === "invalid") {
          return jsonResponse(
            decodeCanvasSpreadsheetImportResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Spreadsheet import request is malformed.",
            }),
            200,
            origin,
          );
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId((body.value as { canvasId?: unknown }).canvasId ?? "");
        } catch {
          return jsonResponse(
            decodeCanvasSpreadsheetImportResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Spreadsheet import request is missing a valid canvasId.",
            }),
            200,
            origin,
          );
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind !== "ok") {
          return jsonResponse(
            decodeCanvasSpreadsheetImportResult({
              kind: "denied",
              denialCode: context.kind === "unauthorized" ? "unauthorized" : "unavailable",
              message:
                context.kind === "unavailable"
                  ? context.reason
                  : "Spreadsheet import is not authorized in this workspace.",
            }),
            200,
            origin,
          );
        }
        const result = dependencies.canvasService.importSpreadsheet(
          body.value,
          {
            mode: context.activeContext.mode,
            projectId:
              context.activeContext.projectId === null
                ? null
                : String(context.activeContext.projectId),
          },
          context.project,
        );
        return jsonResponse(decodeCanvasSpreadsheetImportResult(result), 200, origin);
      }

      // An agent's suggestions are the person's to review and decide: the
      // person context admits this host's windows and the devices its person
      // paired, and refuses every other device before anything is read.
      if (route === "suggestions" && request.method === "GET") {
        if (url.searchParams.size !== 1 || !url.searchParams.has("canvasId")) {
          return failureResponse("Canvas suggestions request is invalid.", 400, origin);
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
        } catch {
          return failureResponse("Canvas ID is invalid.", 400, origin);
        }
        const unauthorized = () =>
          jsonResponse(
            decodeCanvasSuggestionsOutcome({ kind: "unauthorized", canvasId }),
            200,
            origin,
          );
        // Who may read is settled before anything about the Canvas is.
        if (!principalActsAsHostPerson(principal)) return unauthorized();
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind === "unauthorized") return unauthorized();
        if (context.kind === "unavailable") {
          return jsonResponse(
            decodeCanvasSuggestionsOutcome({
              kind: "unavailable",
              canvasId,
              reason: context.reason,
            }),
            200,
            origin,
          );
        }
        return jsonResponse(
          dependencies.canvasService.suggestions(
            canvasId,
            {
              mode: context.activeContext.mode,
              projectId:
                context.activeContext.projectId === null
                  ? null
                  : String(context.activeContext.projectId),
            },
            context.project,
          ),
          200,
          origin,
        );
      }

      if (route === "suggestion-decide" && request.method === "POST") {
        const denied = (
          denialCode: "malformed-request" | "unauthorized" | "unavailable",
          message: string,
        ) =>
          jsonResponse(
            decodeCanvasSuggestionDecideResult({ kind: "denied", denialCode, message }),
            200,
            origin,
          );
        const body = await readJson(request);
        if (body.kind === "too-large" || body.kind === "invalid") {
          return denied("malformed-request", "The decision on a suggestion is malformed.");
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId((body.value as { canvasId?: unknown }).canvasId ?? "");
        } catch {
          return denied("malformed-request", "The decision on a suggestion is malformed.");
        }
        if (!principalActsAsHostPerson(principal)) {
          return denied("unauthorized", "Only the Canvas's person decides its suggestions.");
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind === "unauthorized") {
          return denied(
            "unauthorized",
            "Deciding suggestions is not authorized in this workspace.",
          );
        }
        if (context.kind === "unavailable") return denied("unavailable", context.reason);
        const deviceActor =
          principal.kind === "remote-device" ? eventActorForPrincipal(principal) : undefined;
        return jsonResponse(
          decodeCanvasSuggestionDecideResult(
            dependencies.canvasService.decideSuggestion(
              body.value,
              {
                mode: context.activeContext.mode,
                projectId:
                  context.activeContext.projectId === null
                    ? null
                    : String(context.activeContext.projectId),
              },
              context.project,
              deviceActor,
            ),
          ),
          200,
          origin,
        );
      }

      if (route === "comments" && request.method === "GET") {
        if (url.searchParams.size !== 1 || !url.searchParams.has("canvasId")) {
          return failureResponse("Canvas comments request is invalid.", 400, origin);
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
        } catch {
          return failureResponse("Canvas ID is invalid.", 400, origin);
        }
        const comments = dependencies.canvasCommentService;
        if (comments === undefined) {
          return jsonResponse(
            decodeCanvasCommentsOutcome({
              kind: "unavailable",
              canvasId,
              reason: "Canvas comments are unavailable on this host.",
            }),
            200,
            origin,
          );
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind === "unauthorized") {
          return jsonResponse(
            decodeCanvasCommentsOutcome({ kind: "unauthorized", canvasId }),
            200,
            origin,
          );
        }
        if (context.kind === "unavailable") {
          return jsonResponse(
            decodeCanvasCommentsOutcome({ kind: "unavailable", canvasId, reason: context.reason }),
            200,
            origin,
          );
        }
        return jsonResponse(
          comments.comments(
            canvasId,
            {
              mode: context.activeContext.mode,
              projectId:
                context.activeContext.projectId === null
                  ? null
                  : String(context.activeContext.projectId),
            },
            context.project,
          ),
          200,
          origin,
        );
      }

      if (route === "choice-answers" && request.method === "GET") {
        if (url.searchParams.size !== 1 || !url.searchParams.has("canvasId")) {
          return failureResponse("Canvas answers request is invalid.", 400, origin);
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
        } catch {
          return failureResponse("Canvas ID is invalid.", 400, origin);
        }
        const answers = dependencies.canvasChoiceAnswerService;
        const outcome = (value: unknown) =>
          jsonResponse(decodeCanvasChoiceAnswersOutcome(value), 200, origin);
        if (answers === undefined) {
          return outcome({
            kind: "unavailable",
            canvasId,
            reason: "Canvas answers are unavailable on this host.",
          });
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind === "unauthorized") return outcome({ kind: "unauthorized", canvasId });
        if (context.kind === "unavailable") {
          return outcome({ kind: "unavailable", canvasId, reason: context.reason });
        }
        return jsonResponse(
          answers.answers(
            canvasId,
            {
              mode: context.activeContext.mode,
              projectId:
                context.activeContext.projectId === null
                  ? null
                  : String(context.activeContext.projectId),
            },
            context.project,
          ),
          200,
          origin,
        );
      }

      // A person's answers are the host window's own act: the remote classifier
      // names no write for a paired device, and this refuses one too.
      if (route === "choice-answers-revise" && request.method === "POST") {
        const denied = (denialCode: string, message: string) =>
          jsonResponse(
            decodeCanvasChoiceAnswersReviseResult({ kind: "denied", denialCode, message }),
            200,
            origin,
          );
        const body = await readJson(request);
        if (body.kind === "too-large" || body.kind === "invalid") {
          return denied("malformed-request", "Canvas answers change is malformed.");
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId((body.value as { canvasId?: unknown }).canvasId ?? "");
        } catch {
          return denied("malformed-request", "Canvas answers change is malformed.");
        }
        const answers = dependencies.canvasChoiceAnswerService;
        if (answers === undefined) {
          return denied("unavailable", "Canvas answers are unavailable on this host.");
        }
        if (!principalActsAsHostPerson(principal)) {
          return denied("unauthorized", "Answers are saved from a window on the host.");
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind === "unauthorized") {
          return denied("unauthorized", "Canvas answers are not authorized in this workspace.");
        }
        if (context.kind === "unavailable") return denied("unavailable", context.reason);
        return jsonResponse(
          decodeCanvasChoiceAnswersReviseResult(
            answers.revise(
              body.value,
              {
                mode: context.activeContext.mode,
                projectId:
                  context.activeContext.projectId === null
                    ? null
                    : String(context.activeContext.projectId),
              },
              context.project,
            ),
          ),
          200,
          origin,
        );
      }

      if (route === "comment" && request.method === "POST") {
        const body = await readJson(request);
        const denied = (
          denialCode: "malformed-request" | "unauthorized" | "unavailable",
          message: string,
        ) =>
          jsonResponse(
            decodeCanvasCommentCommandResult({ kind: "denied", denialCode, message }),
            200,
            origin,
          );
        if (body.kind === "too-large" || body.kind === "invalid") {
          return denied("malformed-request", "Canvas comment command is malformed.");
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId((body.value as { canvasId?: unknown }).canvasId ?? "");
        } catch {
          return denied("malformed-request", "Canvas comment command is malformed.");
        }
        const comments = dependencies.canvasCommentService;
        if (comments === undefined) {
          return denied("unavailable", "Canvas comments are unavailable on this host.");
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind === "unauthorized") {
          return denied("unauthorized", "Canvas comments are not authorized in this workspace.");
        }
        if (context.kind === "unavailable") return denied("unavailable", context.reason);
        // The device is what this host authenticated the request from, never a
        // field the client wrote; a comment from a paired phone says so.
        const commentOrigin =
          principal.kind === "remote-device"
            ? { kind: "remote-device" as const, deviceId: String(principal.deviceId) }
            : { kind: "host" as const };
        const result = comments.comment(
          body.value,
          {
            mode: context.activeContext.mode,
            projectId:
              context.activeContext.projectId === null
                ? null
                : String(context.activeContext.projectId),
          },
          context.project,
          commentOrigin,
        );
        return jsonResponse(decodeCanvasCommentCommandResult(result), 200, origin);
      }

      if ((route === "refresh" || route === "refresh-cancel") && request.method === "POST") {
        const body = await readJson(request);
        if (body.kind === "too-large" || body.kind === "invalid") {
          return jsonResponse(
            decodeCanvasRefreshResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Canvas refresh request is malformed.",
            }),
            200,
            origin,
          );
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId((body.value as { canvasId?: unknown }).canvasId ?? "");
        } catch {
          return jsonResponse(
            decodeCanvasRefreshResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Canvas refresh request is malformed.",
            }),
            200,
            origin,
          );
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind === "unauthorized") {
          return jsonResponse(
            decodeCanvasRefreshResult({
              kind: "denied",
              denialCode: "unauthorized",
              message: "Canvas refresh is not authorized in this workspace.",
            }),
            200,
            origin,
          );
        }
        if (context.kind === "unavailable") {
          return jsonResponse(
            decodeCanvasRefreshResult({
              kind: "denied",
              denialCode: "unavailable",
              message: context.reason,
            }),
            200,
            origin,
          );
        }
        const result =
          route === "refresh"
            ? await dependencies.canvasService.refresh(
                body.value,
                {
                  mode: context.activeContext.mode,
                  projectId:
                    context.activeContext.projectId === null
                      ? null
                      : String(context.activeContext.projectId),
                },
                context.project,
              )
            : await dependencies.canvasService.cancelRefresh(body.value);
        return jsonResponse(decodeCanvasRefreshResult(result), 200, origin);
      }

      if ((route === "action" || route === "action-cancel") && request.method === "POST") {
        const body = await readJson(request);
        if (body.kind === "too-large" || body.kind === "invalid") {
          return jsonResponse(
            decodeCanvasActionResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Canvas action request is malformed.",
            }),
            200,
            origin,
          );
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId((body.value as { canvasId?: unknown }).canvasId ?? "");
        } catch {
          return jsonResponse(
            decodeCanvasActionResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Canvas action request is malformed.",
            }),
            200,
            origin,
          );
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind === "unauthorized") {
          return jsonResponse(
            decodeCanvasActionResult({
              kind: "denied",
              denialCode: "unauthorized",
              message: "Canvas action is not authorized in this workspace.",
            }),
            200,
            origin,
          );
        }
        if (context.kind === "unavailable") {
          return jsonResponse(
            decodeCanvasActionResult({
              kind: "denied",
              denialCode: "unavailable",
              message: context.reason,
            }),
            200,
            origin,
          );
        }
        const result =
          route === "action"
            ? await dependencies.canvasService.executeAction(
                body.value,
                {
                  mode: context.activeContext.mode,
                  projectId:
                    context.activeContext.projectId === null
                      ? null
                      : String(context.activeContext.projectId),
                },
                context.project,
              )
            : await dependencies.canvasService.cancelAction(body.value);
        return jsonResponse(decodeCanvasActionResult(result), 200, origin);
      }

      // The recipes a person may start a Canvas from. A recipe is a starting
      // shape and carries no Project data, so any authenticated window may
      // read the list; create re-resolves the chosen id against it.
      if (route === "recipes" && request.method === "GET") {
        if (url.searchParams.size !== 0) {
          return failureResponse("Canvas recipes request is invalid.", 400, origin);
        }
        return jsonResponse(
          decodeCanvasDocumentRecipeCatalog({
            recipes: dependencies.canvasService.documentRecipes(),
          }),
          200,
          origin,
        );
      }

      if (route === "create" && request.method === "POST") {
        const body = await readJson(request);
        if (body.kind === "too-large") {
          return jsonResponse(
            decodeCanvasCreateResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Canvas create request is too large.",
            }),
            200,
            origin,
          );
        }
        if (body.kind === "invalid") {
          return jsonResponse(
            decodeCanvasCreateResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Canvas create request is malformed.",
            }),
            200,
            origin,
          );
        }
        // A device the host's own person paired has no workspace on the host,
        // so create names its Project in its own workspace scope, which the
        // host checks is an active Project of that mode (or a thread-owned
        // Chat Canvas in no Project) before anything is journaled; the journal
        // names the device while the version keeps the person as author.
        const pairedPerson =
          principal.kind === "remote-device" && principalActsAsHostPerson(principal);
        const context = pairedPerson
          ? await resolveNamedCreateContext(dependencies, authenticatedWindowId, body.value)
          : await resolveCreateContext(
              dependencies,
              authenticatedWindowId,
              requestedWorkspaceProjectId(body.value),
            );
        if (context.kind === "malformed") {
          return jsonResponse(
            decodeCanvasCreateResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Canvas create request is malformed.",
            }),
            200,
            origin,
          );
        }
        if (context.kind === "unauthorized") {
          return jsonResponse(
            decodeCanvasCreateResult({
              kind: "denied",
              denialCode: "unauthorized",
              message: "Canvas create is not authorized in this workspace.",
            }),
            200,
            origin,
          );
        }
        if (context.kind === "unavailable") {
          return jsonResponse(
            decodeCanvasCreateResult({
              kind: "denied",
              denialCode: "unavailable",
              message: context.reason,
            }),
            200,
            origin,
          );
        }
        const result = dependencies.canvasService.create(
          body.value,
          {
            mode: context.activeContext.mode,
            projectId:
              context.activeContext.projectId === null
                ? null
                : String(context.activeContext.projectId),
          },
          context.project,
          undefined,
          undefined,
          undefined,
          undefined,
          pairedPerson ? eventActorForPrincipal(principal) : undefined,
        );
        return jsonResponse(decodeCanvasCreateResult(result), 200, origin);
      }

      // A person's page, imported into a new Canvas. It is a create in every
      // respect the window's authority sees: the same context, the same Project
      // check, and no route a create does not have. The page is read and
      // bounded on the host before anything is journaled.
      if (route === "import-html" && request.method === "POST") {
        const body = await readJson(request);
        if (body.kind === "too-large") {
          return jsonResponse(
            decodeCanvasHtmlImportResult({
              kind: "refused",
              reason: "too-large",
              message: `This page is larger than ${String(CANVAS_HTML_IMPORT_MAX_BYTES / 1024)} KB, the most Octant imports.`,
            }),
            200,
            origin,
          );
        }
        if (body.kind === "invalid") {
          return jsonResponse(
            decodeCanvasHtmlImportResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Canvas import request is malformed.",
            }),
            200,
            origin,
          );
        }
        // A device the host's own person paired has no workspace on the host,
        // so the import names its Project in its own workspace scope, which
        // the host checks is an active Project of that mode before anything
        // is journaled; the journal names the device.
        const pairedPerson =
          principal.kind === "remote-device" && principalActsAsHostPerson(principal);
        const context = pairedPerson
          ? await resolveNamedImportContext(dependencies, authenticatedWindowId, body.value)
          : await resolveCreateContext(
              dependencies,
              authenticatedWindowId,
              requestedWorkspaceProjectId(body.value),
            );
        if (context.kind !== "ok") {
          return jsonResponse(
            decodeCanvasHtmlImportResult({
              kind: "denied",
              denialCode: context.kind,
              message:
                context.kind === "unavailable"
                  ? context.reason
                  : "Canvas create is not authorized in this workspace.",
            }),
            200,
            origin,
          );
        }
        const result = dependencies.canvasService.importHtml(
          body.value,
          {
            mode: context.activeContext.mode,
            projectId:
              context.activeContext.projectId === null
                ? null
                : String(context.activeContext.projectId),
          },
          context.project,
          pairedPerson ? eventActorForPrincipal(principal) : undefined,
        );
        return jsonResponse(decodeCanvasHtmlImportResult(result), 200, origin);
      }

      // A Word document, Markdown file, or PowerPoint file, imported into a
      // new Canvas. Authorized exactly as a page import is; the file is read
      // within its format's bounds on the host, before anything is journaled.
      if (route === "import-document" && request.method === "POST") {
        const body = await readJson(request, CANVAS_DOCUMENT_IMPORT_MAX_CHARS);
        if (body.kind === "too-large") {
          return jsonResponse(
            decodeCanvasDocumentImportResult({
              kind: "refused",
              reason: "too-large",
              message: "This file is larger than 20 MB, the most Octant imports.",
            }),
            200,
            origin,
          );
        }
        if (body.kind === "invalid") {
          return jsonResponse(
            decodeCanvasDocumentImportResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Canvas import request is malformed.",
            }),
            200,
            origin,
          );
        }
        const pairedPerson =
          principal.kind === "remote-device" && principalActsAsHostPerson(principal);
        const context = pairedPerson
          ? await resolveNamedDocumentImportContext(dependencies, authenticatedWindowId, body.value)
          : await resolveCreateContext(
              dependencies,
              authenticatedWindowId,
              requestedWorkspaceProjectId(body.value),
            );
        if (context.kind !== "ok") {
          return jsonResponse(
            decodeCanvasDocumentImportResult({
              kind: "denied",
              denialCode: context.kind,
              message:
                context.kind === "unavailable"
                  ? context.reason
                  : "Canvas create is not authorized in this workspace.",
            }),
            200,
            origin,
          );
        }
        const result = dependencies.canvasService.importDocument(
          body.value,
          {
            mode: context.activeContext.mode,
            projectId:
              context.activeContext.projectId === null
                ? null
                : String(context.activeContext.projectId),
          },
          context.project,
          pairedPerson ? eventActorForPrincipal(principal) : undefined,
        );
        return jsonResponse(decodeCanvasDocumentImportResult(result), 200, origin);
      }

      if (route === "share" && request.method === "GET") {
        const shareService = dependencies.canvasShareService;
        if (shareService === undefined) {
          return failureResponse("Canvas sharing is unavailable on this host.", 404, origin);
        }
        if (url.searchParams.size !== 1 || !url.searchParams.has("canvasId")) {
          return failureResponse("Canvas share request is invalid.", 400, origin);
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
        } catch {
          return failureResponse("Canvas ID is invalid.", 400, origin);
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind !== "ok") {
          return failureResponse(
            "Canvas sharing is not available for this canvas.",
            context.kind === "unauthorized" ? 403 : 404,
            origin,
          );
        }
        const overview = shareService.overview(
          canvasId,
          {
            mode: context.activeContext.mode,
            projectId:
              context.activeContext.projectId === null
                ? null
                : String(context.activeContext.projectId),
          },
          context.project,
        );
        if (overview === undefined) {
          return failureResponse("Canvas sharing is not authorized for this canvas.", 403, origin);
        }
        // The panel shows the images a snapshot of this version would copy,
        // exactly as they would leave, before the person agrees to share.
        const current = dependencies.canvasProjection.getById(canvasId)?.currentVersion;
        const images =
          current === undefined || dependencies.resolveShareImages === undefined
            ? []
            : canvasShareImagesFor(
                current.definition,
                await dependencies.resolveShareImages(current.definition, {
                  canvasId: current.canvasId,
                  versionId: current.versionId,
                }),
              );
        return jsonResponse(
          decodeCanvasShareOverview(images.length === 0 ? overview : { ...overview, images }),
          200,
          origin,
        );
      }

      if ((route === "share" || route === "share-revoke") && request.method === "POST") {
        const shareService = dependencies.canvasShareService;
        if (shareService === undefined) {
          return jsonResponse(
            decodeCanvasShareResult({
              kind: "denied",
              denialCode: "unavailable",
              message: "Canvas sharing is unavailable on this host.",
            }),
            200,
            origin,
          );
        }
        const body = await readJson(request);
        if (body.kind === "too-large" || body.kind === "invalid") {
          return jsonResponse(
            decodeCanvasShareResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Canvas share request is malformed.",
            }),
            200,
            origin,
          );
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId((body.value as { canvasId?: unknown }).canvasId ?? "");
        } catch {
          return jsonResponse(
            decodeCanvasShareResult({
              kind: "denied",
              denialCode: "malformed-request",
              message: "Canvas share request is malformed.",
            }),
            200,
            origin,
          );
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind !== "ok") {
          return jsonResponse(
            decodeCanvasShareResult({
              kind: "denied",
              denialCode: context.kind === "unauthorized" ? "unauthorized" : "unavailable",
              message:
                context.kind === "unauthorized"
                  ? "Canvas sharing is not authorized in this workspace."
                  : context.reason,
            }),
            200,
            origin,
          );
        }
        const authorizationContext = {
          mode: context.activeContext.mode,
          projectId:
            context.activeContext.projectId === null
              ? null
              : String(context.activeContext.projectId),
        };
        // A share carries the images its version displays, resolved
        // under that version's provenance once the caller may share it.
        const shared =
          route === "share" && dependencies.resolveShareImages !== undefined
            ? shareService.versionToShare(
                body.value,
                authorizationContext,
                context.project,
                principal,
              )
            : undefined;
        const images =
          shared === undefined || dependencies.resolveShareImages === undefined
            ? undefined
            : await dependencies.resolveShareImages(shared.version.definition, {
                canvasId: shared.version.canvasId,
                versionId: shared.version.versionId,
              });
        // The bytes are kept before the snapshot is recorded, so a recorded
        // snapshot never names an image that was not kept; a host that stops
        // in between leaves only unnamed bytes, which the next start removes.
        // A replay of a recorded snapshot keeps nothing new: its bytes are
        // already kept, or it was revoked and must not get them back.
        const shareImages = dependencies.shareImages;
        const keepsNewImages = shared !== undefined && !shared.recorded && images !== undefined;
        if (keepsNewImages && shareImages !== undefined) {
          await shareImages.keepResolved(shared.snapshotId, images);
        }
        const result =
          route === "share"
            ? shareService.share(
                body.value,
                authorizationContext,
                context.project,
                principal,
                images,
              )
            : shareService.revoke(body.value, authorizationContext, context.project, principal);
        // The journaled snapshot names its images by digest; it keeps only
        // those, a refused share keeps none, and a revoked one loses them.
        if (shareImages !== undefined) {
          if (route === "share" && keepsNewImages) {
            if (result.kind === "accepted") {
              await shareImages.keepOnly(
                shared.snapshotId,
                shareService.imagesOf(shared.snapshotId),
              );
            } else {
              await shareImages.forget(shared.snapshotId);
            }
          } else if (route === "share-revoke" && result.kind === "accepted") {
            await shareImages.forget(String(result.snapshot.snapshotId));
          }
        }
        return jsonResponse(decodeCanvasShareResult(result), 200, origin);
      }

      if (route === "share-access" && request.method === "POST") {
        const shareService = dependencies.canvasShareService;
        if (shareService === undefined) {
          return jsonResponse(
            decodeCanvasShareAccessResult({
              kind: "unavailable",
              denialCode: "unavailable",
              message: "Canvas sharing is unavailable on this host.",
            }),
            200,
            origin,
          );
        }
        const body = await readJson(request);
        if (body.kind === "too-large" || body.kind === "invalid") {
          return jsonResponse(
            decodeCanvasShareAccessResult({
              kind: "unavailable",
              denialCode: "malformed-request",
              message: "Canvas share access request is malformed.",
            }),
            200,
            origin,
          );
        }
        // A snapshot is authorized by its own audience and lifecycle, not by the
        // reader's current Canvas authority, and it serves only the sanitized
        // document already admitted when the share was created. The audience is
        // evaluated against the transport principal this host authenticated, so
        // a paired device is decided and journaled as that device. The raw
        // user-agent stops here: policy reduces it to a coarse browser family.
        const userAgent = request.headers.get("user-agent");
        const result = shareService.access({
          request: body.value,
          principal,
          ...(userAgent === null ? {} : { userAgent }),
        });
        // A reader allowed to open the snapshot may run a prototype it holds:
        // the page is ticketed from the snapshot's own design, after the same
        // decision and the same access-log entry as the read itself.
        const allowed =
          result.kind === "allowed" && dependencies.shareImages !== undefined
            ? {
                ...result,
                document: await dependencies.shareImages.withBytes(
                  String(result.event.snapshotId),
                  result.document,
                ),
              }
            : result;
        const run = result.kind === "allowed" ? sharedDesignRunAsked(body.value) : undefined;
        const designPage =
          result.kind === "allowed" && run !== undefined
            ? issueSharedDesignRun(
                dependencies.designRunTickets,
                allowed.kind === "allowed" ? allowed.document : result.document,
                run,
                designRunPrincipalKey(principal, authenticatedWindowId),
              )
            : undefined;
        return jsonResponse(
          decodeCanvasShareAccessResult(
            designPage === undefined ? allowed : { ...allowed, designPage },
          ),
          200,
          origin,
        );
      }

      if (route === "html-file" && request.method === "POST") {
        const body = await readJson(request);
        let parsed: CanvasHtmlFileRequest;
        try {
          if (body.kind !== "ok") throw new Error("invalid");
          parsed = decodeCanvasHtmlFileRequest(body.value);
        } catch {
          return jsonResponse(
            decodeCanvasHtmlFileResult({
              kind: "refused",
              code: "malformed",
              message: "Canvas HTML file request is malformed.",
            }),
            200,
            origin,
          );
        }
        return jsonResponse(
          decodeCanvasHtmlFileResult(
            await renderCanvasHtmlFileForReader(
              dependencies,
              canvasReaderFor(principal, authenticatedWindowId),
              parsed,
            ),
          ),
          200,
          origin,
        );
      }

      if (route === "export-history" && request.method === "GET") {
        const scope = url.searchParams.get("scope");
        if (url.searchParams.size !== 2 || (scope !== "all" && scope !== "folder")) {
          return failureResponse("Canvas export history request is invalid.", 400, origin);
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
        } catch {
          return failureResponse("Canvas ID is invalid.", 400, origin);
        }
        if (!principalActsAsHostPerson(principal)) {
          return failureResponse("Canvas export history is unavailable.", 403, origin);
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind !== "ok") {
          return failureResponse(
            "Canvas export history is unavailable.",
            context.kind === "unauthorized" ? 403 : 404,
            origin,
          );
        }
        const history = dependencies.canvasExportService?.history(canvasId, scope);
        return history === undefined
          ? failureResponse("Canvas export history is unavailable.", 404, origin)
          : jsonResponse(history, 200, origin);
      }

      if (route === "export-targets" && request.method === "GET") {
        const exportService = dependencies.canvasExportService;
        if (exportService === undefined) {
          return failureResponse("Canvas export is unavailable on this host.", 404, origin);
        }
        const folderVersion = url.searchParams.get("folderVersionId");
        if (
          url.searchParams.size !== (folderVersion === null ? 1 : 2) ||
          !url.searchParams.has("canvasId")
        ) {
          return failureResponse("Canvas export request is invalid.", 400, origin);
        }
        let canvasId;
        let folderVersionId;
        try {
          canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
          if (folderVersion !== null) folderVersionId = decodeCanvasVersionId(folderVersion);
        } catch {
          return failureResponse("Canvas ID is invalid.", 400, origin);
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          canvasId,
        );
        if (context.kind !== "ok") {
          return failureResponse(
            "Canvas export is not available for this canvas.",
            context.kind === "unauthorized" ? 403 : 404,
            origin,
          );
        }
        if (folderVersionId === undefined) await dependencies.refreshCanvasExportTargets?.();
        const offers = await exportService.offers(canvasId, folderVersionId);
        if (offers === undefined) {
          return failureResponse("Canvas export is not available for this canvas.", 404, origin);
        }
        return jsonResponse(decodeCanvasExportOfferList(offers), 200, origin);
      }

      if ((route === "export-prepare" || route === "export-decide") && request.method === "POST") {
        const exportService = dependencies.canvasExportService;
        const malformed =
          route === "export-prepare"
            ? decodeCanvasExportPrepareResult({
                kind: "refused",
                code: "malformed",
                message: "Canvas export request is malformed.",
              })
            : decodeCanvasExportDecideResult({
                kind: "refused",
                code: "malformed",
                message: "Canvas export request is malformed.",
              });
        if (exportService === undefined) {
          return jsonResponse(
            route === "export-prepare"
              ? decodeCanvasExportPrepareResult({
                  kind: "refused",
                  code: "unavailable",
                  message: "Canvas export is unavailable on this host.",
                })
              : decodeCanvasExportDecideResult({
                  kind: "refused",
                  code: "unavailable",
                  message: "Canvas export is unavailable on this host.",
                }),
            200,
            origin,
          );
        }
        const body = await readJson(request);
        if (body.kind === "too-large" || body.kind === "invalid") {
          return jsonResponse(malformed, 200, origin);
        }
        if (route === "export-prepare") {
          let requestBody;
          try {
            requestBody = decodeCanvasExportPrepareRequest(body.value);
          } catch {
            return jsonResponse(malformed, 200, origin);
          }
          const context = await resolvePersonCanvasContext(
            dependencies,
            principal,
            authenticatedWindowId,
            requestBody.canvasId,
          );
          if (context.kind === "ok" && requestBody.targetId !== FOLDER_EXPORT_TARGET_ID) {
            await dependencies.refreshCanvasExportTargets?.();
          }
          return jsonResponse(
            decodeCanvasExportPrepareResult(
              await exportService.prepare(
                requestBody,
                context.kind === "ok",
                principalActsAsHostPerson(principal) ? "local-window" : "remote-device",
              ),
            ),
            200,
            origin,
          );
        }
        let requestBody;
        try {
          requestBody = decodeCanvasExportDecideRequest(body.value);
        } catch {
          return jsonResponse(malformed, 200, origin);
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          requestBody.canvasId,
        );
        return jsonResponse(
          decodeCanvasExportDecideResult(
            await exportService.decide({
              canvasId: requestBody.canvasId,
              approvalId: requestBody.approvalId,
              decision: requestBody.decision,
              permitted: context.kind === "ok",
              ...(principal.kind === "remote-device" && principalActsAsHostPerson(principal)
                ? { personPairedDevice: true }
                : {}),
              ...(requestBody.visibility === undefined
                ? {}
                : { visibility: requestBody.visibility }),
              ...(requestBody.link === undefined ? {} : { link: requestBody.link }),
              // The envelope names the transport principal this host
              // authenticated for the approval, never a fixed local user.
              actor: canvasExportEventActor(principal, OCTANT_LOCAL_ACTOR_ID),
            }),
          ),
          200,
          origin,
        );
      }

      if (route === "export-notice-dismiss" && request.method === "POST") {
        const exportService = dependencies.canvasExportService;
        if (exportService === undefined) {
          return jsonResponse(
            decodeCanvasExportNoticeDismissResult({
              kind: "refused",
              code: "unavailable",
              message: "Canvas export is unavailable on this host.",
            }),
            200,
            origin,
          );
        }
        const malformed = decodeCanvasExportNoticeDismissResult({
          kind: "refused",
          code: "malformed",
          message: "Canvas export request is malformed.",
        });
        const body = await readJson(request);
        if (body.kind === "too-large" || body.kind === "invalid") {
          return jsonResponse(malformed, 200, origin);
        }
        let requestBody;
        try {
          requestBody = decodeCanvasExportNoticeDismissRequest(body.value);
        } catch {
          return jsonResponse(malformed, 200, origin);
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          requestBody.canvasId,
        );
        return jsonResponse(
          decodeCanvasExportNoticeDismissResult(
            exportService.dismissUnconfirmed({
              canvasId: requestBody.canvasId,
              exportId: requestBody.exportId,
              permitted: context.kind === "ok",
              actor: canvasExportEventActor(principal, OCTANT_LOCAL_ACTOR_ID),
              personPairedDevice:
                principal.kind === "remote-device" && principalActsAsHostPerson(principal),
            }),
          ),
          200,
          origin,
        );
      }

      if (
        route === "public-shares" ||
        route === "public-share-revoke" ||
        route === "public-link-settings"
      ) {
        const links = dependencies.canvasPublicShareService;
        if (links === undefined) {
          return failureResponse("Public links are unavailable on this host.", 404, origin);
        }
        if (route === "public-link-settings" && request.method === "GET") {
          if (url.searchParams.size !== 0) {
            return failureResponse("Public link settings request is invalid.", 400, origin);
          }
          return jsonResponse(links.settings(), 200, origin);
        }
        if (route === "public-link-settings" && request.method === "POST") {
          // Turning public links on or pointing them at another service is
          // the person's choice, at a window or on a device they paired.
          if (!principalActsAsHostPerson(principal)) {
            return jsonResponse(
              decodeCanvasPublicLinkSettingsResult({
                kind: "canvas-public-link-settings-refused",
                reason: "unauthorized",
                message:
                  "Only you can change public links, from a window on this computer or a device you paired.",
              }),
              200,
              origin,
            );
          }
          const body = await readJson(request);
          let command;
          try {
            if (body.kind !== "ok") throw new Error("malformed");
            command = decodeCanvasPublicLinkSettingsCommand(body.value);
          } catch {
            return jsonResponse(
              decodeCanvasPublicLinkSettingsResult({
                kind: "canvas-public-link-settings-refused",
                reason: "malformed",
                message: "Public link settings request is malformed.",
              }),
              200,
              origin,
            );
          }
          return jsonResponse(
            links.changeSettings(command, eventActorForPrincipal(principal)),
            200,
            origin,
          );
        }
        if (route === "public-shares" && request.method === "GET") {
          if (url.searchParams.size !== 1 || !url.searchParams.has("canvasId")) {
            return failureResponse("Public links request is invalid.", 400, origin);
          }
          let canvasId;
          try {
            canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
          } catch {
            return failureResponse("Canvas ID is invalid.", 400, origin);
          }
          const context = await resolveReadContext(
            dependencies,
            canvasReaderFor(principal, authenticatedWindowId),
            canvasId,
          );
          if (context.kind !== "ok") {
            return failureResponse(
              "Public links are not available for this canvas.",
              context.kind === "unauthorized" ? 403 : 404,
              origin,
            );
          }
          return jsonResponse(links.list(canvasId), 200, origin);
        }
        if (route === "public-share-revoke" && request.method === "POST") {
          const refusedRevoke = (code: "unauthorized" | "malformed", message: string) =>
            jsonResponse(
              decodeCanvasPublicShareRevokeResult({ kind: "refused", code, message }),
              200,
              origin,
            );
          // Revoking is recorded as the owner's act, like an authenticated share's.
          if (!principalActsAsHostPerson(principal)) {
            return refusedRevoke(
              "unauthorized",
              "A public link can be revoked only from a window on this computer.",
            );
          }
          const body = await readJson(request);
          let revokeRequest;
          try {
            if (body.kind !== "ok") throw new Error("malformed");
            revokeRequest = decodeCanvasPublicShareRevokeRequest(body.value);
          } catch {
            return refusedRevoke("malformed", "Public link revoke request is malformed.");
          }
          const context = await resolvePersonCanvasContext(
            dependencies,
            principal,
            authenticatedWindowId,
            revokeRequest.canvasId,
          );
          if (context.kind !== "ok") {
            return refusedRevoke("unauthorized", "Public links are not available for this canvas.");
          }
          return jsonResponse(
            await links.revoke(
              revokeRequest.canvasId,
              revokeRequest.publicShareId,
              eventActorForPrincipal(principal),
            ),
            200,
            origin,
          );
        }
        return failureResponse("Public links request is invalid.", 405, origin);
      }

      if (route === "network-access" && (request.method === "GET" || request.method === "POST")) {
        const access = dependencies.canvasNetwork?.access;
        if (request.method === "GET") {
          if (url.searchParams.size !== 1 || !url.searchParams.has("canvasId")) {
            return failureResponse("Canvas network request is invalid.", 400, origin);
          }
          let canvasId;
          try {
            canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
          } catch {
            return failureResponse("Canvas ID is invalid.", 400, origin);
          }
          if (!principalActsAsHostPerson(principal)) {
            return failureResponse("Canvas network is not available for this canvas.", 403, origin);
          }
          const context = await resolvePersonCanvasContext(
            dependencies,
            principal,
            authenticatedWindowId,
            canvasId,
          );
          if (context.kind !== "ok" || access === undefined) {
            return failureResponse(
              "Canvas network is not available for this canvas.",
              context.kind === "unauthorized" ? 403 : 404,
              origin,
            );
          }
          return jsonResponse(
            decodeCanvasNetworkAccessView({
              kind: "canvas-network-access",
              canvasId,
              allowed: access.isAllowed(canvasId),
            }),
            200,
            origin,
          );
        }

        const refusedNetwork = (reason: CanvasNetworkAccessRefusalReason, message: string) =>
          jsonResponse(
            decodeCanvasNetworkAccessResult({
              kind: "canvas-network-access-refused",
              reason,
              message,
            }),
            200,
            origin,
          );
        // Letting a Canvas's pages reach the internet is the host's own
        // person's choice, at a local window or on a device they paired. A
        // hub-introduced device and an agent grant stay refused.
        if (!principalActsAsHostPerson(principal)) {
          return refusedNetwork(
            "local-window-required",
            "Only a person at this machine can change a Canvas's network.",
          );
        }
        const body = await readJson(request);
        if (body.kind !== "ok") {
          return refusedNetwork("malformed", "Canvas network request is malformed.");
        }
        let command;
        try {
          command = decodeCanvasNetworkAccessCommand(body.value);
        } catch {
          return refusedNetwork("malformed", "Canvas network request is malformed.");
        }
        if (access === undefined) {
          return refusedNetwork("unavailable", "This host does not offer a Canvas network.");
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          command.canvasId,
        );
        if (
          context.kind !== "ok" ||
          dependencies.canvasProjection.getById(command.canvasId) === undefined
        ) {
          return refusedNetwork(
            "canvas-unavailable",
            "That Canvas is not available in this workspace.",
          );
        }
        access.set(command.canvasId, command.allowed, eventActorForPrincipal(principal));
        return jsonResponse(
          decodeCanvasNetworkAccessResult({
            kind: "canvas-network-access",
            canvasId: command.canvasId,
            allowed: access.isAllowed(command.canvasId),
          }),
          200,
          origin,
        );
      }

      if (route === "network-access/renew" && request.method === "POST") {
        const answerRenewal = (result: CanvasNetworkPageRenewalResult) =>
          jsonResponse(decodeCanvasNetworkPageRenewalResult(result), 200, origin);
        const refusedRenewal = (
          reason: Extract<
            CanvasNetworkPageRenewalResult,
            { kind: "canvas-network-page-renewal-refused" }
          >["reason"],
        ) => answerRenewal({ kind: "canvas-network-page-renewal-refused", reason });
        // A page's token is kept alive only by the host's own person (at a
        // local window or on a device they paired), naming the page by its
        // ticket; hub-introduced and restricted devices are refused.
        if (!principalActsAsHostPerson(principal)) return refusedRenewal("local-window-required");
        const body = await readJson(request);
        let command;
        try {
          command = decodeCanvasNetworkPageRenewalCommand(body.kind === "ok" ? body.value : null);
        } catch {
          return refusedRenewal("malformed");
        }
        const access = dependencies.canvasNetwork?.access;
        const pageCanvasId = access?.canvasForPage(command.ticket);
        if (
          access === undefined ||
          pageCanvasId === undefined ||
          dependencies.canvasProjection.getById(pageCanvasId) === undefined ||
          (
            await resolvePersonCanvasContext(
              dependencies,
              principal,
              authenticatedWindowId,
              pageCanvasId,
            )
          ).kind !== "ok" ||
          access.renewPage(command.ticket) === undefined
        ) {
          return refusedRenewal("not-live");
        }
        return answerRenewal({ kind: "canvas-network-page-renewed" });
      }

      if (route === "export-folder" && (request.method === "GET" || request.method === "POST")) {
        const folders = dependencies.canvasExportFolderService;
        // Reading where a Canvas exports to and choosing it are the same
        // surface: a host without it has no folder destination at all, so it
        // says so rather than offering a chooser that cannot store anything.
        if (folders === undefined) {
          return request.method === "GET"
            ? failureResponse("Canvas export folders are unavailable on this host.", 404, origin)
            : jsonResponse(
                decodeCanvasExportFolderResult({
                  kind: "canvas-export-folder-refused",
                  reason: "canvas-unavailable",
                  message: "Canvas export folders are unavailable on this host.",
                }),
                200,
                origin,
              );
        }

        if (request.method === "GET") {
          if (url.searchParams.size !== 1 || !url.searchParams.has("canvasId")) {
            return failureResponse("Canvas export folder request is invalid.", 400, origin);
          }
          let canvasId;
          try {
            canvasId = decodeCanvasId(url.searchParams.get("canvasId") ?? "");
          } catch {
            return failureResponse("Canvas ID is invalid.", 400, origin);
          }
          const context = await resolvePersonCanvasContext(
            dependencies,
            principal,
            authenticatedWindowId,
            canvasId,
          );
          if (context.kind !== "ok") {
            return failureResponse(
              "Canvas export is not available for this canvas.",
              context.kind === "unauthorized" ? 403 : 404,
              origin,
            );
          }
          const entry = dependencies.canvasProjection.getById(canvasId);
          if (entry === undefined) {
            return failureResponse("Canvas export is not available for this canvas.", 404, origin);
          }
          // A Canvas carries its Project, so a choice made here is remembered
          // for that Project. The host folder is the same choice made for a
          // thread filed nowhere, and travels through the same command; a
          // Canvas owned by a Chat thread outside every Project uses it.
          const provenance = entry.currentVersion.definition.provenance;
          const scope: CanvasExportFolderScope = provenance.projectId === null ? "host" : "project";
          const folder = folders.folderFor(
            provenance.projectId === null ? undefined : String(provenance.projectId),
          );
          const view = {
            kind: "canvas-export-folder-view",
            settings: folders.settings(),
            ...(folder === undefined ? {} : { folder }),
            scope,
            hostId: String(provenance.hostId),
            // Chat and Work browse the same folders; only Code is offered a
            // mode of its own, and the browser records the mode a candidate
            // was listed under.
            mode: provenance.mode === "code" ? "code" : "work",
          };
          return jsonResponse(decodeCanvasExportFolderView(view), 200, origin);
        }

        const refusedFolder = (reason: CanvasExportFolderRefusalReason, message: string) =>
          jsonResponse(
            decodeCanvasExportFolderResult({
              kind: "canvas-export-folder-refused",
              reason,
              message,
            }),
            200,
            origin,
          );
        const body = await readJson(request);
        if (body.kind !== "ok") {
          return refusedFolder("malformed", "Canvas export folder request is malformed.");
        }
        let command;
        try {
          command = decodeCanvasExportFolderCommand(body.value);
        } catch {
          return refusedFolder("malformed", "Canvas export folder request is malformed.");
        }
        const context = await resolvePersonCanvasContext(
          dependencies,
          principal,
          authenticatedWindowId,
          command.canvasId,
        );
        if (context.kind !== "ok") {
          return refusedFolder(
            "canvas-unavailable",
            "That Canvas is not available in this workspace.",
          );
        }
        const entry = dependencies.canvasProjection.getById(command.canvasId);
        if (entry === undefined) {
          return refusedFolder(
            "canvas-unavailable",
            "That Canvas is not available in this workspace.",
          );
        }
        if (dependencies.resolveFolderCandidate === undefined) {
          return refusedFolder(
            "candidate-unavailable",
            "This host cannot resolve a chosen folder.",
          );
        }
        let folder: string;
        try {
          // The renderer sent a candidate id; the path is resolved here, from
          // the record the host made when it listed the folder.
          folder = await dependencies.resolveFolderCandidate(authenticatedWindowId, {
            hostId: String(entry.currentVersion.definition.provenance.hostId),
            mode: command.mode,
            candidateId: command.candidateId,
          });
        } catch {
          return refusedFolder(
            "candidate-unavailable",
            "That folder is no longer available to choose.",
          );
        }
        const exportProjectId = entry.currentVersion.definition.provenance.projectId;
        if (command.scope === "project" && exportProjectId === null) {
          return refusedFolder(
            "malformed",
            "This Canvas belongs to no Project; choose the folder for the host instead.",
          );
        }
        return jsonResponse(
          await folders.choose({
            scope: command.scope,
            ...(command.scope === "host" || exportProjectId === null
              ? {}
              : { projectId: String(exportProjectId) }),
            folder,
            expectedVersion: command.expectedVersion,
          }),
          200,
          origin,
        );
      }

      if (route === "thread-reference-cards" && request.method === "GET") {
        const keys = [...url.searchParams.keys()];
        if (
          keys.length !== 3 ||
          !keys.includes("mode") ||
          !keys.includes("threadId") ||
          !keys.includes("projectId")
        ) {
          return failureResponse("Canvas thread card request is invalid.", 400, origin);
        }
        const mode = url.searchParams.get("mode");
        const threadId = url.searchParams.get("threadId") ?? "";
        const projectParam = url.searchParams.get("projectId");
        if (mode !== "chat" && mode !== "work" && mode !== "code") {
          return failureResponse("Canvas thread card mode is invalid.", 400, origin);
        }
        try {
          decodeCanvasOriginThreadId(threadId);
        } catch {
          return failureResponse("Canvas thread ID is invalid.", 400, origin);
        }
        let projectId: ProjectId | null;
        if (projectParam === "null") {
          projectId = null;
        } else {
          try {
            projectId = decodeProjectId(projectParam ?? "");
          } catch {
            return failureResponse("Canvas Project ID is invalid.", 400, origin);
          }
        }
        const cards = await resolveThreadReferenceCards(
          dependencies,
          canvasReaderFor(principal, authenticatedWindowId),
          mode,
          threadId,
          projectId,
        );
        return jsonResponse(
          decodeCanvasThreadReferenceCardsOutcome({
            mode,
            threadId,
            projectId,
            cards,
          }),
          200,
          origin,
        );
      }

      if (route === "thread-artifact" && request.method === "GET") {
        const keys = [...url.searchParams.keys()];
        const expected = ["command", "mode", "projectId", "threadId"];
        if (keys.length !== expected.length || !expected.every((key) => keys.includes(key))) {
          return failureResponse("Canvas thread artifact request is invalid.", 400, origin);
        }
        const mode = url.searchParams.get("mode");
        const threadId = url.searchParams.get("threadId") ?? "";
        const projectParam = url.searchParams.get("projectId");
        const command = ComposerArtifactCommandName.literals.find(
          (candidate) => candidate === url.searchParams.get("command"),
        );
        if ((mode !== "chat" && mode !== "work" && mode !== "code") || command === undefined) {
          return failureResponse("Canvas thread artifact request is invalid.", 400, origin);
        }
        try {
          decodeCanvasOriginThreadId(threadId);
        } catch {
          return failureResponse("Canvas thread ID is invalid.", 400, origin);
        }
        let projectId: ProjectId | null;
        if (projectParam === "null") {
          projectId = null;
        } else {
          try {
            projectId = decodeProjectId(projectParam ?? "");
          } catch {
            return failureResponse("Canvas Project ID is invalid.", 400, origin);
          }
        }
        // The same read, under the same authority, as the Canvases the
        // thread shows: a thread the reader may not open shows none.
        const cards = await resolveThreadReferenceCards(
          dependencies,
          canvasReaderFor(principal, authenticatedWindowId),
          mode,
          threadId,
          projectId,
        );
        return jsonResponse(
          decodeCanvasThreadArtifact(
            newestThreadArtifact(dependencies.canvasProjection, cards, command),
          ),
          200,
          origin,
        );
      }

      return failureResponse("Canvas request is invalid.", 400, origin);
    } catch {
      return failureResponse("Canvas request is invalid.", 400, origin);
    }
  };
}

type InventoryAuthority =
  | { readonly kind: "ok"; readonly mode: CanvasActiveContext["mode"] }
  | { readonly kind: "denied" };

type AuthorizedCanvasContext =
  | {
      readonly kind: "ok";
      readonly activeContext: CanvasActiveContext;
      /** Absent for a Canvas owned by a Chat thread outside every Project. */
      readonly project:
        | {
            readonly id: string;
            readonly type: "chat" | "work" | "code";
            readonly lifecycle: "active" | "archived";
          }
        | undefined;
    }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "unavailable"; readonly reason: string };

function requestedWorkspaceProjectId(body: unknown): ProjectId | null | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  const workspace = (body as { readonly workspace?: unknown }).workspace;
  if (typeof workspace !== "object" || workspace === null) return undefined;
  const projectId = (workspace as { readonly projectId?: unknown }).projectId;
  if (projectId === null) return null;
  if (typeof projectId !== "string") return undefined;
  try {
    return decodeProjectId(projectId);
  } catch {
    return undefined;
  }
}

async function resolveInventoryAuthority(
  dependencies: CanvasRouteDependencies,
  windowId: WindowId,
  projectId: ProjectId,
): Promise<InventoryAuthority> {
  let activeContext: CanvasActiveContext | undefined;
  try {
    activeContext = await dependencies.activeContextResolver(windowId);
  } catch {
    return { kind: "denied" };
  }
  if (activeContext === undefined) return { kind: "denied" };
  const bootstrap = await dependencies.projects.bootstrap(windowId);
  const project = bootstrap.active.find((candidate) => candidate.id === projectId);
  if (project === undefined || project.lifecycle !== "active") return { kind: "denied" };
  const admittedProjectId =
    activeContext.admitsProject?.(projectId) === true ? projectId : activeContext.projectId;
  if (
    admittedProjectId === null ||
    !authorizeCanvasInventoryAccess({
      requestedProjectId: projectId,
      activeProjectId: admittedProjectId,
      activeMode: activeContext.mode,
      projectMode: project.type,
    })
  ) {
    return { kind: "denied" };
  }
  return { kind: "ok", mode: project.type };
}

async function resolveCreateContext(
  dependencies: CanvasRouteDependencies,
  windowId: WindowId,
  requestedProjectId?: ProjectId | null,
): Promise<AuthorizedCanvasContext> {
  let activeContext: CanvasActiveContext | undefined;
  try {
    activeContext = await dependencies.activeContextResolver(windowId);
  } catch {
    return { kind: "unauthorized" };
  }
  if (activeContext === undefined) return { kind: "unauthorized" };
  const targetProjectId =
    requestedProjectId !== undefined && activeContext.admitsProject?.(requestedProjectId) === true
      ? requestedProjectId
      : activeContext.projectId;
  const resolvedContext: CanvasActiveContext =
    targetProjectId === activeContext.projectId
      ? activeContext
      : { ...activeContext, projectId: targetProjectId };
  // A Chat window with no Project open creates a Canvas owned by the thread
  // the request names; the service checks that thread before anything is
  // journaled. Every other mode needs an admitted Project.
  if (resolvedContext.projectId === null) {
    return resolvedContext.mode === "chat"
      ? { kind: "ok", activeContext: resolvedContext, project: undefined }
      : { kind: "unauthorized" };
  }
  const bootstrap = await dependencies.projects.bootstrap(windowId);
  const project = bootstrap.active.find((candidate) => candidate.id === resolvedContext.projectId);
  if (project === undefined || project.lifecycle !== "active") {
    return { kind: "unavailable", reason: "The active Canvas Project is unavailable." };
  }
  if (project.type !== resolvedContext.mode) return { kind: "unauthorized" };
  return {
    kind: "ok",
    activeContext: resolvedContext,
    project: {
      id: String(project.id),
      type: project.type,
      lifecycle: project.lifecycle,
    },
  };
}

/**
 * The create context of a create or import a device the host's own person
 * paired sends, read from the Project and mode its request names. That device
 * reaches every active Project, as it does when it opens a thread there; a
 * Chat create or import in no Project is owned by the thread it names, which
 * the service checks.
 */
async function resolveNamedScopeContext(
  dependencies: CanvasRouteDependencies,
  scopeId: WindowId,
  mode: CanvasActiveContext["mode"],
  projectId: ProjectId | null,
): Promise<AuthorizedCanvasContext> {
  if (projectId === null) {
    return mode === "chat"
      ? { kind: "ok", activeContext: { mode: "chat", projectId: null }, project: undefined }
      : { kind: "unauthorized" };
  }
  const bootstrap = await dependencies.projects.bootstrap(scopeId);
  const project = bootstrap.active.find((candidate) => String(candidate.id) === String(projectId));
  if (project === undefined || project.lifecycle !== "active") {
    return { kind: "unavailable", reason: "The Canvas Project is unavailable." };
  }
  if (project.type !== mode) return { kind: "unauthorized" };
  return {
    kind: "ok",
    activeContext: { mode, projectId: project.id },
    project: { id: String(project.id), type: project.type, lifecycle: project.lifecycle },
  };
}

async function resolveNamedCreateContext(
  dependencies: CanvasRouteDependencies,
  scopeId: WindowId,
  requestInput: unknown,
): Promise<AuthorizedCanvasContext | { readonly kind: "malformed" }> {
  let request;
  try {
    request = decodeCanvasCreateRequest(requestInput);
  } catch {
    return { kind: "malformed" };
  }
  return resolveNamedScopeContext(dependencies, scopeId, request.mode, request.workspace.projectId);
}

async function resolveNamedImportContext(
  dependencies: CanvasRouteDependencies,
  scopeId: WindowId,
  requestInput: unknown,
): Promise<AuthorizedCanvasContext> {
  let request;
  try {
    request = decodeCanvasHtmlImportRequest(requestInput);
  } catch {
    return { kind: "unauthorized" };
  }
  return resolveNamedScopeContext(dependencies, scopeId, request.mode, request.workspace.projectId);
}

async function resolveNamedDocumentImportContext(
  dependencies: CanvasRouteDependencies,
  scopeId: WindowId,
  requestInput: unknown,
): Promise<AuthorizedCanvasContext> {
  let request;
  try {
    request = decodeCanvasDocumentImportRequest(requestInput);
  } catch {
    return { kind: "unauthorized" };
  }
  return resolveNamedScopeContext(dependencies, scopeId, request.mode, request.workspace.projectId);
}

async function resolveThreadReferenceCards(
  dependencies: CanvasRouteDependencies,
  reader: CanvasReader,
  mode: CanvasActiveContext["mode"],
  threadId: string,
  projectId: ProjectId | null,
) {
  if (reader.kind === "paired-device") {
    return resolvePairedThreadReferenceCards(
      dependencies,
      reader.scopeId,
      mode,
      threadId,
      projectId,
    );
  }
  const { windowId } = reader;
  // A Chat thread in no Project lists the Canvases it owns itself; they are
  // read wherever the thread is, so a window in Chat is all it takes.
  if (projectId === null) {
    if (mode !== "chat") return [];
    let activeContext: CanvasActiveContext | undefined;
    try {
      activeContext = await dependencies.activeContextResolver(windowId);
    } catch {
      return [];
    }
    if (activeContext?.mode !== "chat") return [];
    return dependencies.canvasService.threadReferenceCards({ mode, threadId, projectId: null });
  }
  const authority = await resolveInventoryAuthority(dependencies, windowId, projectId);
  if (authority.kind !== "ok" || authority.mode !== mode) return [];
  return dependencies.canvasService.threadReferenceCards({
    mode,
    threadId,
    projectId: String(projectId),
  });
}

/**
 * The newest of the Canvases a thread shows whose artifact is of the kind the
 * command names, read the way the library reads a kind. `cards` come oldest
 * first, as the thread lists them.
 */
function newestThreadArtifact(
  projection: Pick<CanvasProjection, "getById">,
  cards: ReadonlyArray<{ readonly canvasId: CanvasId; readonly title: string }>,
  command: ComposerArtifactCommandName,
): CanvasThreadArtifact {
  for (let index = cards.length - 1; index >= 0; index -= 1) {
    const card = cards[index];
    if (card === undefined) continue;
    const entry = projection.getById(card.canvasId);
    if (entry === undefined) continue;
    const blocks = entry.currentVersion.definition.blocks;
    if (composerArtifactCommandOpens(command, artifactKindForBlocks(blocks))) {
      return { kind: "found", canvasId: card.canvasId, title: card.title };
    }
  }
  return { kind: "none" };
}

async function resolveAuthorizedContext(
  dependencies: CanvasWindowReadDependencies,
  windowId: WindowId,
  canvasId: ReturnType<typeof decodeCanvasId>,
): Promise<AuthorizedCanvasContext> {
  const entry = dependencies.canvasProjection.getById(canvasId);
  if (entry === undefined) {
    return {
      kind: "unavailable",
      reason: "Canvas is unavailable. Reopen it from the Project.",
    };
  }
  let activeContext: CanvasActiveContext | undefined;
  try {
    activeContext = await dependencies.activeContextResolver(windowId);
  } catch {
    return { kind: "unauthorized" };
  }
  if (activeContext === undefined) return { kind: "unauthorized" };
  const provenance = entry.currentVersion.definition.provenance;
  // A Canvas owned by a Chat thread outside every Project has no Project to
  // match the window against: any window in Chat reaches it, and the Canvas
  // authority itself checks that its thread still exists.
  if (provenance.projectId === null) {
    return activeContext.mode === "chat"
      ? { kind: "ok", activeContext, project: undefined }
      : { kind: "unauthorized" };
  }
  const admittedProjectId =
    activeContext.admitsProject?.(provenance.projectId) === true
      ? provenance.projectId
      : activeContext.projectId;
  if (admittedProjectId === null) return { kind: "unauthorized" };
  const bootstrap = await dependencies.projects.bootstrap(windowId);
  const project = bootstrap.active.find((candidate) => candidate.id === provenance.projectId);
  if (project === undefined || project.lifecycle !== "active") {
    return {
      kind: "unavailable",
      reason: "Canvas is unavailable. Reopen it from the Project.",
    };
  }
  if (
    !authorizeCanvasInventoryAccess({
      requestedProjectId: provenance.projectId,
      activeProjectId: admittedProjectId,
      activeMode: activeContext.mode,
      projectMode: project.type,
    }) ||
    provenance.mode !== project.type
  ) {
    return { kind: "unauthorized" };
  }
  const resolvedContext: CanvasActiveContext =
    admittedProjectId === activeContext.projectId
      ? activeContext
      : { ...activeContext, projectId: admittedProjectId };
  return {
    kind: "ok",
    activeContext: resolvedContext,
    project: {
      id: String(project.id),
      type: project.type,
      lifecycle: project.lifecycle,
    },
  };
}

/**
 * The files of a Canvas's own Project whose path holds the words, for `@` in
 * its editor. Everything that decides whether the reader may see the folder's
 * names is checked before anything is read: the caller is this computer's own
 * person (a paired device or an agent reaches a Canvas through its thread,
 * never a Project's folder), the window may read the Canvas, and the Canvas
 * belongs to a Work or Code Project with a folder. The search reads names
 * alone, never a file's bytes, and offers no protected file.
 */
export async function searchProjectFilesForWindow(
  dependencies: CanvasWindowReadDependencies & Pick<CanvasRouteDependencies, "projectFiles">,
  principal: ClientPrincipal,
  windowId: WindowId,
  canvasId: CanvasId,
  query: string,
  signal: AbortSignal,
): Promise<CanvasProjectFileList> {
  const refused = (
    reason: "no-project" | "unauthorized" | "unavailable",
    message: string,
  ): CanvasProjectFileList => ({ kind: "refused", reason, message });
  if (!principalActsAsHostPerson(principal)) {
    return refused("unauthorized", "Only this computer's own person can search a Project's files.");
  }
  const context = await resolveAuthorizedContext(dependencies, windowId, canvasId);
  if (context.kind === "unauthorized") {
    return refused("unauthorized", "This window cannot open this Canvas.");
  }
  if (context.kind !== "ok") return refused("unavailable", "This Canvas is unavailable.");
  const provenance =
    dependencies.canvasProjection.getById(canvasId)?.currentVersion.definition.provenance;
  if (
    context.project === undefined ||
    context.project.type === "chat" ||
    provenance === undefined ||
    provenance.mode === "chat"
  ) {
    return refused("no-project", "This Canvas is in no Project with a folder.");
  }
  // The folder the Canvas's thread opens a cited file from, so a listed path
  // opens that same file.
  const folder = await dependencies.projectFiles?.folder({
    projectId: decodeProjectId(context.project.id),
    mode: provenance.mode,
    threadId: String(provenance.threadId),
  });
  if (folder === undefined) {
    return refused("unavailable", "This Project's files cannot be searched here.");
  }
  const found = await (dependencies.projectFiles?.search ?? searchCanvasProjectFiles)({
    root: folder,
    query,
    signal,
  });
  return found.kind === "listed"
    ? { kind: "listed", paths: found.paths, truncated: found.truncated }
    : refused("unavailable", "This Project's folder cannot be read now.");
}

/**
 * A library answer with what trusted, enabled skills offer beside the
 * person's own, so every answer lists the same looks and templates.
 */
function withSkillOffers(
  result: CanvasLibraryResult,
  offers: CanvasRouteDependencies["canvasSkillOffers"],
): CanvasLibraryResult {
  if (result.kind !== "canvas-library" || offers === undefined) return result;
  const offered = offers();
  if (offered.looks.length === 0 && offered.templates.length === 0) return result;
  return decodeCanvasLibraryResult({
    ...result,
    library: {
      ...result.library,
      contributed: {
        looks: offered.looks,
        templates: offered.templates.map((template) => template.summary),
      },
    },
  });
}

/**
 * Authorize a Canvas action for the host's own person: a local window uses its
 * workspace context; a device the host's own person paired has no workspace on
 * the host, so when `resolveAuthorizedContext` has no workspace it falls back
 * to the Canvas's thread read authority. Hub-introduced and restricted devices
 * do not fall back and stay refused.
 */
function libraryRefused(
  reason: Extract<CanvasLibraryResult, { readonly kind: "canvas-library-refused" }>["reason"],
  message: string,
): CanvasLibraryResult {
  return decodeCanvasLibraryResult({ kind: "canvas-library-refused", reason, message });
}

/**
 * A person's change to their library. Saving reads the Canvas's newest
 * version the way this reader may read it, so a window can keep only a Canvas
 * it can open, and the host takes the look and blocks from its own record.
 */
async function changeCanvasLibrary(
  dependencies: CanvasRouteDependencies,
  library: CanvasLibraryService,
  reader: CanvasReader,
  command: CanvasLibraryCommand,
  deviceActor: EventActor | undefined,
): Promise<CanvasLibraryResult> {
  switch (command.kind) {
    case "save-look":
    case "save-template": {
      const read = await resolveCanvasGet(dependencies, reader, command.canvasId);
      if (read.kind !== "ready") {
        return libraryRefused("unavailable", "This Canvas is not available to this window.");
      }
      const definition = read.version.definition;
      if (command.kind === "save-look") {
        return library.saveLook({ definition }, command.name, deviceActor);
      }
      return library.saveTemplate(
        {
          definition,
          outsideContent:
            dependencies.canvasCarriesOutsideContent?.(String(command.canvasId)) ?? false,
        },
        command.title,
        deviceActor,
      );
    }
    case "keep-chosen": {
      // The answer is read only once its Canvas is one this reader may open,
      // and what is kept is the Canvas the host pinned when it admitted the
      // answer, at that version: never what the option names now.
      const form = await resolveCanvasGet(dependencies, reader, command.canvasId);
      if (form.kind !== "ready") {
        return libraryRefused("unavailable", "This Canvas is not available to this window.");
      }
      const pinned = dependencies.canvasChoiceAnswerService?.pinnedKeep(command.canvasId, {
        blockId: String(command.blockId),
        questionId: command.questionId,
        optionId: command.optionId,
        keep: command.keep,
      });
      if (pinned === undefined) {
        return libraryRefused(
          "not-found",
          "This choice wasn't recorded with what it stood for. Choose it again, then keep it.",
        );
      }
      const read = await resolveCanvasGet(dependencies, reader, pinned.canvasId, pinned.versionId);
      if (read.kind !== "ready") {
        return libraryRefused(
          "unavailable",
          "What you chose can no longer be read as it was. Choose again, then keep it.",
        );
      }
      const definition = read.version.definition;
      if (pinned.keep === "look") {
        return library.saveLook({ definition }, undefined, deviceActor);
      }
      return library.saveTemplate(
        {
          definition,
          outsideContent:
            dependencies.canvasCarriesOutsideContent?.(String(pinned.canvasId)) ?? false,
        },
        undefined,
        deviceActor,
      );
    }
    case "import-look":
      return library.importLook(command.text, deviceActor);
    case "remove-look":
      return library.removeLook(String(command.lookId), deviceActor);
    case "remove-template":
      return library.removeTemplate(String(command.templateId), deviceActor);
  }
}

async function resolvePersonCanvasContext(
  dependencies: CanvasRouteDependencies,
  principal: ClientPrincipal,
  windowId: WindowId,
  canvasId: ReturnType<typeof decodeCanvasId>,
): Promise<AuthorizedCanvasContext> {
  const local = await resolveAuthorizedContext(dependencies, windowId, canvasId);
  if (local.kind === "ok") return local;
  if (principal.kind === "remote-device" && principalActsAsHostPerson(principal)) {
    return resolvePairedReadContext(dependencies, windowId, canvasId);
  }
  return local;
}

/**
 * Who reads a Canvas, and under which rule. A window on this host reads under
 * its active Project and mode. A paired device has neither (the shell route
 * that sets them is local-only), so it reads under thread read authority: a
 * Canvas whose thread it may open. A route that changes, publishes, exports,
 * or shares a Canvas admits a device the host's own person paired through
 * `resolvePersonCanvasContext`, since that device is the person; every other
 * device keeps the window rule.
 */
type CanvasReader =
  | { readonly kind: "window"; readonly windowId: WindowId }
  | { readonly kind: "paired-device"; readonly scopeId: WindowId };

function canvasReaderFor(principal: ClientPrincipal, windowId: WindowId): CanvasReader {
  return principal.kind === "remote-device"
    ? { kind: "paired-device", scopeId: windowId }
    : { kind: "window", windowId };
}

function designRunPrincipalKey(principal: ClientPrincipal, windowId: WindowId): string {
  return principal.kind === "remote-device"
    ? `remote-device:${String(principal.deviceId)}`
    : `local-window:${String(windowId)}`;
}

function resolveReadContext(
  dependencies: CanvasRouteDependencies,
  reader: CanvasReader,
  canvasId: CanvasId,
): Promise<AuthorizedCanvasContext> {
  return reader.kind === "window"
    ? resolveAuthorizedContext(dependencies, reader.windowId, canvasId)
    : resolvePairedReadContext(dependencies, reader.scopeId, canvasId);
}

/**
 * A paired device reads a Canvas when it may open the thread the Canvas
 * belongs to, and that thread is still filed in the Canvas's Project. A
 * missing Canvas answers exactly as one the device may not read, so a refusal
 * never tells the device which Canvases exist.
 */
async function resolvePairedReadContext(
  dependencies: CanvasRouteDependencies,
  scopeId: WindowId,
  canvasId: CanvasId,
): Promise<AuthorizedCanvasContext> {
  const threadReadAuthority = dependencies.threadReadAuthority;
  const entry = dependencies.canvasProjection.getById(canvasId);
  if (threadReadAuthority === undefined || entry === undefined) return { kind: "unauthorized" };
  const provenance = entry.currentVersion.definition.provenance;
  const thread = await threadReadAuthority(scopeId, {
    mode: provenance.mode,
    threadId: String(provenance.threadId),
  });
  if (thread.kind !== "readable") return { kind: "unauthorized" };
  // The Canvas service still applies its own check to the context it is
  // handed; this one is the Canvas's own scope, admitted by its thread.
  const activeContext: CanvasActiveContext = {
    mode: provenance.mode,
    projectId: provenance.projectId,
  };
  // A Chat thread's own Canvas, from before the thread was filed anywhere,
  // stays the thread's wherever it is filed now.
  if (provenance.projectId === null) return { kind: "ok", activeContext, project: undefined };
  if (thread.projectId === null || String(thread.projectId) !== String(provenance.projectId)) {
    return { kind: "unauthorized" };
  }
  const project = await activeProjectOfMode(
    dependencies,
    scopeId,
    provenance.projectId,
    provenance.mode,
  );
  if (project === undefined) return { kind: "unauthorized" };
  return { kind: "ok", activeContext, project };
}

async function resolvePairedThreadReferenceCards(
  dependencies: CanvasRouteDependencies,
  scopeId: WindowId,
  mode: CanvasActiveContext["mode"],
  threadId: string,
  projectId: ProjectId | null,
) {
  const threadReadAuthority = dependencies.threadReadAuthority;
  if (threadReadAuthority === undefined) return [];
  const thread = await threadReadAuthority(scopeId, { mode, threadId });
  if (thread.kind !== "readable") return [];
  if (thread.projectId === null) {
    if (projectId !== null) return [];
    return dependencies.canvasService.threadReferenceCards({ mode, threadId, projectId: null });
  }
  if (projectId === null || String(thread.projectId) !== String(projectId)) return [];
  const project = await activeProjectOfMode(dependencies, scopeId, projectId, mode);
  if (project === undefined) return [];
  return dependencies.canvasService.threadReferenceCards({
    mode,
    threadId,
    projectId: String(projectId),
  });
}

/**
 * The Project a paired device reads a Canvas under: active, and of the
 * Canvas's mode. Continue on phone applies the same check before it offers or
 * opens a design, so it never names a place the phone's read would refuse.
 */
export async function activeProjectOfMode(
  dependencies: Pick<CanvasRouteDependencies, "projects">,
  scopeId: WindowId,
  projectId: ProjectId,
  mode: CanvasActiveContext["mode"],
) {
  const bootstrap = await dependencies.projects.bootstrap(scopeId);
  const project = bootstrap.active.find((candidate) => String(candidate.id) === String(projectId));
  if (project === undefined || project.lifecycle !== "active" || project.type !== mode) {
    return undefined;
  }
  return { id: String(project.id), type: project.type, lifecycle: project.lifecycle };
}

function inventoryEntriesForProject(
  projection: CanvasProjection,
  projectId: ProjectId,
  mode: CanvasActiveContext["mode"],
): ReadonlyArray<CanvasInventoryEntry> {
  return projection
    .byProject(projectId)
    .filter((entry) => entry.currentVersion.definition.provenance.mode === mode)
    .flatMap((entry) => {
      const inventoryProjectId = entry.currentVersion.definition.provenance.projectId;
      return inventoryProjectId === null ? [] : [toInventoryEntry(entry, inventoryProjectId)];
    });
}

async function resolveCanvasGet(
  dependencies: CanvasRouteDependencies,
  reader: CanvasReader,
  canvasId: ReturnType<typeof decodeCanvasId>,
  versionId?: ReturnType<typeof decodeCanvasVersionId>,
): Promise<CanvasGetOutcome> {
  const context = await resolveReadContext(dependencies, reader, canvasId);
  if (context.kind === "unauthorized") {
    return { kind: "unauthorized", canvasId };
  }
  if (context.kind === "unavailable") {
    return { kind: "unavailable", canvasId, reason: context.reason };
  }
  return dependencies.canvasService.get(
    canvasId,
    {
      mode: context.activeContext.mode,
      projectId:
        context.activeContext.projectId === null ? null : String(context.activeContext.projectId),
    },
    context.project,
    versionId,
  );
}

/**
 * One design's images for this reader, now. The read runs the same
 * authorization `get` does, for the version the reader is drawing, and the
 * images resolve under that version's own provenance: its mode, Project, and
 * thread. Nothing is cached, so a paired device or a window asks through the
 * same checks every time it draws the design.
 */
/**
 * Combined wire-size cap for `/api/canvas/design-assets` so images plus
 * declared fonts stay strictly below the 8 MiB remote gateway response limit
 * (`remoteRoutePolicy.ts`). Resolved images keep priority so image-heavy
 * designs remain readable remotely; font faces are appended while they fit.
 */
const DESIGN_ASSETS_RESPONSE_MAX_BYTES = 8 * 1_024 * 1_024 - 64 * 1_024;

function fitResolvedFontsToResponseBudget(
  baseOutcome: object,
  resolvedFonts: ReadonlyArray<CanvasDesignFontFaceResolution> | undefined,
): ReadonlyArray<CanvasDesignFontFaceResolution> | undefined {
  if (resolvedFonts === undefined || resolvedFonts.length === 0) return undefined;
  const baseBytes = Buffer.byteLength(JSON.stringify(baseOutcome), "utf8");
  let spent = baseBytes + Buffer.byteLength(',"resolvedFonts":[]', "utf8");
  const kept: CanvasDesignFontFaceResolution[] = [];
  const omittedFamilies = new Set<string>();
  for (const face of resolvedFonts) {
    const faceBytes = Buffer.byteLength(JSON.stringify(face), "utf8") + (kept.length > 0 ? 1 : 0);
    if (spent + faceBytes <= DESIGN_ASSETS_RESPONSE_MAX_BYTES) {
      spent += faceBytes;
      kept.push(face);
      continue;
    }
    if (face.status === "resolved" && !omittedFamilies.has(face.family)) {
      const unavailable: CanvasDesignFontFaceResolution = {
        family: face.family,
        status: "unavailable",
        reason: "design-budget",
      };
      const unavailableBytes =
        Buffer.byteLength(JSON.stringify(unavailable), "utf8") + (kept.length > 0 ? 1 : 0);
      if (spent + unavailableBytes <= DESIGN_ASSETS_RESPONSE_MAX_BYTES) {
        spent += unavailableBytes;
        kept.push(unavailable);
        omittedFamilies.add(face.family);
      }
    }
  }
  return kept.length === 0 ? undefined : kept;
}

async function resolveDesignAssetsForReader(
  dependencies: CanvasRouteDependencies,
  reader: CanvasReader,
  input: {
    readonly canvasId: CanvasId;
    readonly versionId: ReturnType<typeof decodeCanvasVersionId>;
    readonly blockId: ReturnType<typeof decodeCanvasBlockId>;
    readonly marks?: CanvasDesignAssetMarks;
  },
): Promise<CanvasDesignAssetsOutcome> {
  const read = await resolveCanvasGet(dependencies, reader, input.canvasId, input.versionId);
  if (read.kind === "unauthorized") return { kind: "unauthorized", canvasId: input.canvasId };
  if (read.kind !== "ready") {
    return {
      kind: "unavailable",
      canvasId: input.canvasId,
      reason: "Canvas is unavailable. Reopen it from the Project.",
    };
  }
  const definition = read.version.definition;
  // An image block that draws a generated image, a Project file, or a capture
  // is read the same way, as a design declaring that one image, so it keeps
  // the same authority, caps, and version digests.
  const found = definition.blocks.find(
    (candidate) => String(candidate.blockId) === String(input.blockId),
  );
  const block =
    found?.kind === "design"
      ? found
      : found?.kind === "image" && canvasImageBlockDrawsPicture(found)
        ? { blockId: found.blockId, assets: canvasImageBlockAssets(found) }
        : undefined;
  if (block === undefined) {
    return {
      kind: "unavailable",
      canvasId: input.canvasId,
      reason: "That design is not in this Canvas version.",
    };
  }
  const resolve = dependencies.resolveDesignAssets;
  const assets =
    resolve === undefined
      ? (block.assets ?? []).map((asset) => ({
          assetId: asset.assetId,
          status: "unavailable" as const,
          reason: "refused" as const,
        }))
      : await resolve(block, definition.provenance, {
          canvasId: input.canvasId,
          versionId: read.version.versionId,
          ...(input.marks === undefined ? { legacyClient: true as const } : { marks: input.marks }),
        });
  const resolvedFonts =
    found?.kind === "design" &&
    (found.fonts?.length ?? 0) > 0 &&
    dependencies.resolveDesignFonts !== undefined
      ? await dependencies.resolveDesignFonts({ fonts: found.fonts }, definition.provenance)
      : undefined;
  const baseOutcome: Extract<CanvasDesignAssetsOutcome, { readonly kind: "ready" }> = {
    kind: "ready",
    canvasId: input.canvasId,
    versionId: read.version.versionId,
    blockId: block.blockId,
    assets,
  };
  const boundedFonts = fitResolvedFontsToResponseBudget(baseOutcome, resolvedFonts);
  return {
    ...baseOutcome,
    ...(boundedFonts === undefined ? {} : { resolvedFonts: boundedFonts }),
  };
}

/**
 * The faces the look of a Canvas version declares, resolved for this reader
 * under the version's provenance, as a design's declared faces are: a Google
 * face from the host's cache, a Project `.woff2` file only under its Project.
 * The same read authority as `get` applies, and the same response budget.
 */
async function resolveLookFontsForReader(
  dependencies: CanvasRouteDependencies,
  reader: CanvasReader,
  canvasId: CanvasId,
  versionId: ReturnType<typeof decodeCanvasVersionId>,
): Promise<CanvasLookFontsOutcome> {
  const read = await resolveCanvasGet(dependencies, reader, canvasId, versionId);
  if (read.kind === "unauthorized") return { kind: "unauthorized", canvasId };
  if (read.kind !== "ready") {
    return {
      kind: "unavailable",
      canvasId,
      reason: "Canvas is unavailable. Reopen it from the Project.",
    };
  }
  const definition = read.version.definition;
  const fonts = definition.designSystem?.fonts ?? [];
  const base = { kind: "ready" as const, canvasId, versionId: read.version.versionId };
  const resolved =
    fonts.length === 0 || dependencies.resolveDesignFonts === undefined
      ? undefined
      : await dependencies.resolveDesignFonts({ fonts }, definition.provenance);
  return { ...base, resolvedFonts: fitResolvedFontsToResponseBudget(base, resolved) ?? [] };
}

/**
 * The Canvas as one HTML file for this reader. It is a read: the same window
 * authorization `get` runs, for the version the reader is drawing, and each
 * design's declared images resolve under that version's own provenance, as
 * they do when the reader draws the design. Nothing is sent anywhere and
 * nothing is journaled; the file goes back to the window that asked.
 */
async function renderCanvasHtmlFileForReader(
  dependencies: CanvasRouteDependencies,
  reader: CanvasReader,
  input: CanvasHtmlFileRequest,
): Promise<CanvasHtmlFileResult> {
  // A frame's picture starts this host's browser, so it is drawn for this
  // computer's own windows alone, before anything is read.
  if (input.form === "frame-png" && reader.kind !== "window") {
    return {
      kind: "refused",
      code: "unauthorized",
      message: "Pictures of a frame are drawn for this computer's own windows.",
    };
  }
  const read = await resolveCanvasGet(dependencies, reader, input.canvasId, input.versionId);
  if (read.kind === "unauthorized") {
    return {
      kind: "refused",
      code: "unauthorized",
      message: "This Canvas is not available to this window.",
    };
  }
  if (read.kind !== "ready") {
    return {
      kind: "refused",
      code: "unavailable",
      message: "Canvas is unavailable. Reopen it from the Project.",
    };
  }
  const definition = read.version.definition;
  // One slide as a picture goes back to the reader that asked, as the other
  // forms do: drawn in the host's browser as the PNG export draws it, under
  // the read check above, naming no destination and journaling nothing.
  if (input.form === "slide-png" && input.slide !== undefined) {
    const exporter = dependencies.canvasExportService;
    if (exporter === undefined) {
      return {
        kind: "refused",
        code: "unavailable",
        message: "This computer cannot draw slides.",
      };
    }
    const drawn = await exporter.slidePicture({
      canvasId: input.canvasId,
      versionId: read.version.versionId,
      deckBlockId: input.slide.deckBlockId,
      slideId: String(input.slide.slideId),
      frameTheme: input.frameTheme,
    });
    if (drawn.kind !== "drawn") {
      return { kind: "refused", code: "unavailable", message: drawn.message };
    }
    if (drawn.png.byteLength > CANVAS_HTML_FILE_MAX_BYTES) {
      return { kind: "refused", code: "too-large", message: "This slide's picture is too large." };
    }
    return {
      kind: "ready-binary",
      canvasId: input.canvasId,
      versionId: read.version.versionId,
      fileName: `${canvasExportStem(definition.title)}-slide-${String(drawn.position)}.png`,
      mimeType: "image/png",
      base64: Buffer.from(drawn.png).toString("base64"),
    };
  }
  // The TSX handoff names no destination and journals nothing, exactly as the
  // document form: the file goes back to the window that asked, generated
  // from the share-filtered mockups as the HTML form is.
  if (input.form === "mockups-tsx") {
    const tsx = canvasMockupsTsx(
      definition.blocks.map((block) => (block.kind === "mockup" ? readableMockup(block) : block)),
    );
    if (tsx === undefined) {
      return {
        kind: "refused",
        code: "unavailable",
        message: "This Canvas holds no mockup to hand off.",
      };
    }
    if (canvasExportBodyByteLength(tsx) > CANVAS_HTML_FILE_MAX_BYTES) {
      return {
        kind: "refused",
        code: "too-large",
        message: `The mockup components are too large for one file (over ${String(CANVAS_HTML_FILE_MAX_BYTES / (1024 * 1024))} MB).`,
      };
    }
    return {
      kind: "ready-tsx",
      canvasId: input.canvasId,
      versionId: read.version.versionId,
      fileName: `${canvasExportStem(definition.title)}.tsx`,
      tsx,
    };
  }
  if (input.form === "frame-png" && input.frame !== undefined) {
    // A picture of one frame for this window alone, as Studio draws it. A
    // local window's read check above is the whole authority; nothing is
    // journaled, and the host's browser draws it in turn with every other
    // picture it draws.
    const exportService = dependencies.canvasExportService;
    if (exportService === undefined) {
      return {
        kind: "refused",
        code: "unavailable",
        message: "This computer cannot draw pictures.",
      };
    }
    const drawn = await exportService.framePicture({
      canvasId: input.canvasId,
      versionId: read.version.versionId,
      blockId: String(input.frame.blockId),
      frameId: String(input.frame.frameId),
      frameTheme: input.frameTheme,
    });
    if (drawn.kind === "refused") return drawn;
    // Within the image budget, so the answer fits what a paired device is served.
    if (drawn.bytes.byteLength > CANVAS_HTML_FILE_IMAGES_MAX_BYTES) {
      return {
        kind: "refused",
        code: "too-large",
        message: "The frame's picture is too large to send to this window.",
      };
    }
    return {
      kind: "ready-binary",
      canvasId: input.canvasId,
      versionId: read.version.versionId,
      fileName: `${canvasExportStem(drawn.title)}.png`,
      mimeType: "image/png",
      base64: Buffer.from(drawn.bytes).toString("base64"),
    };
  }
  if (input.form === "docx") {
    const bytes = buildCanvasDocx(
      definition,
      new Date(read.version.createdAt),
      canvasPaperLook(definition.designSystem),
    );
    if (bytes.byteLength > CANVAS_HTML_FILE_MAX_BYTES) {
      return {
        kind: "refused",
        code: "too-large",
        message: `The Word document exceeds the ${String(CANVAS_HTML_FILE_MAX_BYTES / (1024 * 1024))} MB limit.`,
      };
    }
    return {
      kind: "ready-binary",
      canvasId: input.canvasId,
      versionId: read.version.versionId,
      fileName: `${canvasExportStem(definition.title)}.docx`,
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      base64: Buffer.from(bytes).toString("base64"),
    };
  }
  if (input.form === "csv" || input.form === "xlsx") {
    const spreadsheet = definition.blocks.find((block) => block.kind === "spreadsheet");
    if (spreadsheet === undefined) {
      return {
        kind: "refused",
        code: "unavailable",
        message: "This Canvas holds no spreadsheet to export.",
      };
    }
    if (input.form === "csv") {
      const csv = serializeCanvasSpreadsheetCsv(spreadsheet);
      const bytes = new TextEncoder().encode(csv);
      if (bytes.byteLength > CANVAS_HTML_FILE_MAX_BYTES) {
        return {
          kind: "refused",
          code: "too-large",
          message: `The CSV file exceeds the ${String(CANVAS_HTML_FILE_MAX_BYTES / (1024 * 1024))} MB limit.`,
        };
      }
      return {
        kind: "ready-binary",
        canvasId: input.canvasId,
        versionId: read.version.versionId,
        fileName: `${canvasExportStem(definition.title)}.csv`,
        mimeType: "text/csv;charset=utf-8",
        base64: Buffer.from(bytes).toString("base64"),
      };
    }
    const bytes = buildCanvasSpreadsheetXlsx(
      spreadsheet,
      new Date(read.version.createdAt),
      canvasPaperLook(definition.designSystem),
    );
    if (bytes.byteLength > CANVAS_HTML_FILE_MAX_BYTES) {
      return {
        kind: "refused",
        code: "too-large",
        message: `The Excel workbook exceeds the ${String(CANVAS_HTML_FILE_MAX_BYTES / (1024 * 1024))} MB limit.`,
      };
    }
    return {
      kind: "ready-binary",
      canvasId: input.canvasId,
      versionId: read.version.versionId,
      fileName: `${canvasExportStem(definition.title)}.xlsx`,
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      base64: Buffer.from(bytes).toString("base64"),
    };
  }
  const designAssets = new Map<string, ReadonlyArray<CanvasDesignAssetResolution>>();
  const resolve = dependencies.resolveDesignAssets;
  if (resolve !== undefined) {
    for (const block of definition.blocks) {
      // An image block's generated image resolves as a design declaring it.
      const declaring =
        block.kind === "design"
          ? block
          : block.kind === "image"
            ? { blockId: block.blockId, assets: canvasImageBlockAssets(block) }
            : undefined;
      if (declaring === undefined || (declaring.assets ?? []).length === 0) continue;
      designAssets.set(
        String(block.blockId),
        await resolve(declaring, definition.provenance, {
          canvasId: input.canvasId,
          versionId: read.version.versionId,
          marks: "labelled",
        }),
      );
    }
  }
  // A Canvas wearing a look draws its themed designs in the look, so the
  // faces the look names are resolved with the ones each design names.
  const frameTheme = canvasLookFrameTheme(definition.designSystem) ?? input.frameTheme;
  const designFonts = new Map<string, ReadonlyArray<CanvasDesignFontFaceResolution>>();
  const resolveFonts = dependencies.resolveDesignFonts;
  if (resolveFonts !== undefined) {
    for (const block of definition.blocks) {
      if (block.kind !== "design") continue;
      const target = frameTheme === undefined ? block : { ...block, frameTheme };
      if ((block.fonts?.length ?? 0) === 0 && referencedBundledDesignFonts(target).length === 0) {
        continue;
      }
      const faces = await resolveFonts(target, definition.provenance);
      if (faces.length > 0) designFonts.set(String(block.blockId), faces);
    }
  }
  // A running design's JSX is written as script, so the transform loads
  // before the file is drawn, as on every other path that draws one.
  await loadCanvasJsxTransform(definition.blocks);
  const rendered = renderCanvasHtmlFile(definition, {
    frames: "as-written",
    ...(frameTheme === undefined ? {} : { frameTheme }),
    designAssets,
    ...(designFonts.size === 0 ? {} : { designFonts }),
  });
  if (rendered.kind === "too-large") {
    return {
      kind: "refused",
      code: "too-large",
      message: `This Canvas is too large for one HTML file (over ${String(CANVAS_HTML_FILE_MAX_BYTES / (1024 * 1024))} MB).`,
    };
  }
  return {
    kind: "ready",
    canvasId: input.canvasId,
    versionId: read.version.versionId,
    fileName: canvasExportPlannedName(rendered.title, "html"),
    html: rendered.body,
    writesDesignMarkup: rendered.writesDesignMarkup,
    imagesLeftOut: rendered.imagesLeftOut,
  };
}

/**
 * A ticket for one running design's page. Issuing one runs the same read
 * check `get` does, for the version the reader is drawing, so a window or a
 * paired device can run only a design it could already read. The design must
 * declare that it runs script; a static design is never served this way.
 */
async function issueDesignRun(
  dependencies: CanvasRouteDependencies,
  reader: CanvasReader,
  input: CanvasDesignRunRequest,
  issuedTo?: string,
): Promise<CanvasDesignRunOutcome> {
  const unavailable = (reason: string): CanvasDesignRunOutcome => ({
    kind: "unavailable",
    canvasId: input.canvasId,
    reason,
  });
  const tickets = dependencies.designRunTickets;
  if (tickets === undefined) return unavailable("This host does not run prototypes.");
  const read = await resolveCanvasGet(dependencies, reader, input.canvasId, input.versionId);
  if (read.kind === "unauthorized") return { kind: "unauthorized", canvasId: input.canvasId };
  if (read.kind !== "ready")
    return unavailable("Canvas is unavailable. Reopen it from the Project.");
  const definition = read.version.definition;
  const block = definition.blocks.find(
    (candidate): candidate is CanvasDesignBlock =>
      candidate.kind === "design" && String(candidate.blockId) === String(input.blockId),
  );
  if (block === undefined || block.runsScript !== true) {
    return unavailable("That prototype is not in this Canvas version.");
  }
  const startFrameId = input.frameId ?? block.frames[0]?.frameId;
  if (
    startFrameId === undefined ||
    !block.frames.some((frame) => String(frame.frameId) === String(startFrameId))
  ) {
    return unavailable("That screen is not in this prototype.");
  }
  const runTheme = canvasLookFrameTheme(definition.designSystem) ?? input.frameTheme;
  const ticket = tickets.issue({
    canvasId: input.canvasId,
    versionId: read.version.versionId,
    blockId: block.blockId,
    startFrameId: String(startFrameId),
    // A frame the reader named is drawn alone, as a deck slide shows it.
    ...(input.frameId === undefined ? {} : { soleFrame: true as const }),
    block,
    provenance: definition.provenance,
    // The tables and sheets it reads come from this same version, which the
    // reader was just allowed to read.
    ...(block.data === undefined ? {} : { data: canvasDesignPageData(block, definition.blocks) }),
    // A paired device's page never carries the mark, whatever the switch says:
    // the proxy answers on this machine's loopback host, for a frame here.
    ...(reader.kind === "window" && dependencies.canvasNetwork?.access.isAllowed(input.canvasId)
      ? { network: true as const }
      : {}),
    // A Canvas wearing a look runs its themed prototypes in the look, on
    // every device, rather than in the theme of the one that asked.
    ...(runTheme === undefined ? {} : { frameTheme: runTheme }),
    ...(issuedTo === undefined ? {} : { issuedTo }),
  });
  return {
    kind: "ready",
    canvasId: input.canvasId,
    versionId: read.version.versionId,
    blockId: block.blockId,
    page: canvasDesignPagePath(ticket),
  };
}

async function issueCanvasVideoTicket(
  dependencies: CanvasRouteDependencies,
  reader: CanvasReader,
  input: {
    readonly request: CanvasVideoTicketRequest;
    readonly windowId: WindowId;
    readonly principal: ClientPrincipal;
    readonly sessionNow?: () => number;
  },
): Promise<CanvasVideoTicketOutcome> {
  const unavailable = (reason: string): CanvasVideoTicketOutcome => ({
    kind: "unavailable",
    canvasId: input.request.canvasId,
    reason,
  });
  if (dependencies.issueCanvasVideoTicket === undefined) {
    return unavailable("Video playback is unavailable on this host.");
  }
  const read = await resolveCanvasGet(
    dependencies,
    reader,
    input.request.canvasId,
    input.request.versionId,
  );
  if (read.kind === "unauthorized") {
    return { kind: "unauthorized", canvasId: input.request.canvasId };
  }
  if (read.kind !== "ready") {
    return unavailable("Artifact is unavailable. Reopen it from the Project.");
  }
  const block = read.version.definition.blocks.find(
    (candidate): candidate is CanvasVideoBlock =>
      candidate.kind === "video" && String(candidate.blockId) === String(input.request.blockId),
  );
  if (block === undefined) {
    return unavailable("That video is not in this artifact version.");
  }
  const ticket = dependencies.issueCanvasVideoTicket({
    jobId: block.generatedVideoJobId,
    provenance: read.version.definition.provenance,
    windowId: input.windowId,
    principal: input.principal,
    ...(input.sessionNow === undefined ? {} : { sessionNow: input.sessionNow }),
  });
  if (ticket === undefined) {
    return unavailable("Video unavailable.");
  }
  return {
    kind: "ready",
    canvasId: input.request.canvasId,
    versionId: read.version.versionId,
    blockId: block.blockId,
    url: ticket.url,
    expiresAt: decodeUtcTimestamp(ticket.expiresAt),
  };
}

/**
 * A running page for the snapshot of a page a thread published. The snapshot
 * is read from the thread's own journal under the window's read authority,
 * and drawn through the same importer and design policy an HTML page brought
 * into a Canvas goes through, so it runs under the running tier's page,
 * sandbox, and policy. Nothing the request carries becomes the page.
 */
async function issuePublishedSnapshotRun(
  dependencies: CanvasRouteDependencies,
  windowId: WindowId,
  input: PublishedSnapshotRunRequest,
): Promise<PublishedSnapshotRunOutcome> {
  const unavailable = (reason: string): PublishedSnapshotRunOutcome => ({
    kind: "unavailable",
    reason,
  });
  const tickets = dependencies.designRunTickets;
  const find = dependencies.findPublishedSnapshot;
  if (tickets === undefined || find === undefined) {
    return unavailable("This host does not run published pages.");
  }
  let snapshot: ThreadPublishedSnapshot | undefined;
  try {
    snapshot = await find(windowId, input);
  } catch {
    snapshot = undefined;
  }
  if (snapshot?.format !== "html") return unavailable("That published page is not in this thread.");
  const imported = importCanvasHtmlPage(snapshot.content);
  if (imported.status !== "imported" || imported.block.runsScript !== true) {
    return unavailable("That published page has no script to run.");
  }
  const startFrameId = imported.block.frames[0]?.frameId;
  if (startFrameId === undefined) return unavailable("That published page has nothing to run.");
  const ticket = tickets.issue({
    blockId: imported.block.blockId,
    startFrameId: String(startFrameId),
    block: imported.block,
  });
  return { kind: "ready", page: canvasDesignPagePath(ticket) };
}

/**
 * A connector app's row facts and, when asked to run, a ticket for its page.
 * The app is found under the thread's own read authority, for a local window
 * or a paired device alike. Outside Strict it runs as soon as its page loads
 * and reaches the domains it declared; in Strict it waits for Run and has no
 * network, which the page's ticket and policy carry.
 *
 * A `mobile` ticket is the one page the route serves as a top-level document
 * (the phone's WebView loads it as its own), so only a remote device's session
 * may ask for one. A local window, which draws the page in a frame or the
 * desktop's prototype host, is refused, and so is an agent grant's session:
 * neither has a reason to hold a page that loads outside a frame.
 */
async function issueConnectorAppRun(
  dependencies: CanvasRouteDependencies,
  windowId: WindowId,
  principal: ClientPrincipal,
  input: ConnectorAppRunRequest,
): Promise<ConnectorAppRunOutcome> {
  const unavailable = (reason: string): ConnectorAppRunOutcome => ({ kind: "unavailable", reason });
  const tickets = dependencies.designRunTickets;
  const find = dependencies.findConnectorApp;
  if (tickets === undefined || find === undefined) {
    return unavailable("This computer does not run connector apps.");
  }
  if (
    input.platform === "mobile" &&
    (principal.kind !== "remote-device" || isAgentGrantSession(principal))
  ) {
    return unavailable("Only a paired phone draws an app's page as its own document.");
  }
  let found: FoundConnectorApp | undefined;
  try {
    found = await find(windowId, input);
  } catch {
    found = undefined;
  }
  if (found === undefined) return unavailable("That app is not kept in this thread.");
  const { app, strict } = found;
  // Outside Strict the policy names every declared host, and the desktop
  // routes at most 32; more would leave a page that runs in a browser but
  // not on desktop, so it runs nowhere.
  const declared = connectorAppDeclaredHosts(app.domains);
  if (!strict && declared.kind === "too-many") {
    return unavailable(
      `This app declares ${String(declared.count)} hosts; Octant runs an app that declares at most ${String(CONNECTOR_APP_MAX_DECLARED_HOSTS)}.`,
    );
  }
  const grant: CanvasConnectorAppRunGrant = {
    kind: "connector-app",
    html: app.html,
    inputJson: app.inputJson,
    resultJson: app.resultJson,
    domains: app.domains,
    permissions: app.permissions,
    strict,
    platform: input.platform,
    ...(input.scheme === undefined ? {} : { scheme: input.scheme }),
  };
  // The served page must fit what the remote gateway carries, and the island
  // re-encodes the input and result, so a part can be left out here although
  // it was kept. The fit is decided now, so the row says what the app lacks.
  const fitted = renderConnectorAppPage(grant).leftOut;
  const leftOut = (["input", "result"] as const).filter(
    (part) => app.leftOut.includes(part) || fitted.includes(part),
  );
  const page = input.run
    ? canvasDesignPagePath(
        tickets.issue({
          ...grant,
          inputJson: leftOut.includes("input") ? undefined : grant.inputJson,
          resultJson: leftOut.includes("result") ? undefined : grant.resultJson,
        }),
      )
    : undefined;
  return {
    kind: "ready",
    serverName: app.serverName,
    resourceUri: app.resourceUri,
    pageBytes: Buffer.byteLength(app.html, "utf8"),
    leftOut,
    strict,
    permissions: app.permissions,
    hosts: strict || declared.kind !== "declared" ? [] : declared.hosts,
    frameOrigins: strict ? [] : connectorAppFrameOrigins(app.domains),
    ...(page === undefined ? {} : { page }),
  };
}

/** The prototype a share access asked to run, when it asked for one. */
function sharedDesignRunAsked(body: unknown): CanvasShareAccessRequest["runDesign"] {
  try {
    return decodeCanvasShareAccessRequest(body).runDesign;
  } catch {
    return undefined;
  }
}

/**
 * A running design's page, for the one load its ticket allows. Anything but a
 * plain load of a fresh ticket by a frame is refused with a page that runs
 * nothing, under the same policy.
 */
async function serveDesignPage(
  dependencies: CanvasRouteDependencies,
  request: Request,
  url: URL,
  options?: { readonly authenticatedPrincipalKey?: string },
): Promise<Response> {
  const refuse = (status: number) =>
    new Response(request.method === "HEAD" ? null : canvasDesignPageRefusal(), {
      status,
      headers: canvasDesignPageHeaders("text/html; charset=utf-8"),
    });
  if (request.method !== "GET") return refuse(405);
  const keys = [...url.searchParams.keys()];
  const ticket = url.searchParams.get("ticket");
  if (keys.length !== 1 || ticket === null || !/^[A-Za-z0-9_-]{43}$/.test(ticket)) {
    return refuse(400);
  }
  const authenticatedPrincipalKey = options?.authenticatedPrincipalKey;
  const destination = request.headers.get("sec-fetch-dest");
  if (authenticatedPrincipalKey !== undefined) {
    // Authenticated HTML retrieval is strictly for fetch clients (native mobile
    // WebView srcdoc shells over direct or relayed sessions), never browser
    // navigations or subresource loads.
    if (destination !== null && destination !== "empty") {
      return refuse(403);
    }
  } else if (destination !== null && destination !== "iframe" && destination !== "document") {
    // A browser names what it is loading; the page is a frame, except a
    // connector app's page asked for by the phone, which its WebView loads as
    // its own document (the page is its own parent there).
    return refuse(403);
  }
  const redeemed = dependencies.designRunTickets?.redeem(ticket);
  if (redeemed === undefined) return refuse(403);
  if (authenticatedPrincipalKey !== undefined) {
    if (isConnectorAppRunGrant(redeemed) || redeemed.issuedTo !== authenticatedPrincipalKey) {
      return refuse(403);
    }
  }
  if (
    authenticatedPrincipalKey === undefined &&
    destination === "document" &&
    !(isConnectorAppRunGrant(redeemed) && redeemed.platform === "mobile")
  ) {
    return refuse(403);
  }
  // A connector app's page is its own kind: served as its server wrote it,
  // never through the design importer, under a policy of its own.
  if (isConnectorAppRunGrant(redeemed)) {
    const rendered = renderConnectorAppPage(redeemed);
    return new Response(rendered.html, {
      status: 200,
      headers: {
        ...canvasDesignPageHeaders(
          "text/html; charset=utf-8",
          undefined,
          connectorAppPagePolicy(redeemed.strict ? undefined : redeemed.domains),
        ),
        "permissions-policy": connectorAppPermissionsPolicy(redeemed.permissions),
      },
    });
  }
  const grant = redeemed;
  const assets =
    grant.sharedAssets ??
    ((grant.block.assets ?? []).length === 0 ||
    grant.provenance === undefined ||
    dependencies.resolveDesignAssets === undefined
      ? []
      : await dependencies.resolveDesignAssets(
          grant.block,
          grant.provenance,
          grant.canvasId !== undefined && grant.versionId !== undefined
            ? { canvasId: grant.canvasId, versionId: grant.versionId, marks: "labelled" }
            : undefined,
        ));
  // A token is minted for a frame a browser on this machine is loading, and
  // for a page the desktop's main process asks for its prototype host. The
  // switch is read again here, since it may have gone off after the ticket
  // was issued.
  const desktopSurface =
    authenticatedPrincipalKey === undefined && destination === null
      ? desktopPrototypeSurface(dependencies, request, url)
      : undefined;
  const token =
    authenticatedPrincipalKey === undefined &&
    grant.network === true &&
    grant.canvasId !== undefined &&
    (destination === "iframe" || desktopSurface !== undefined)
      ? // The ticket names the page from here on: the window that ran it
        // renews the token by it.
        dependencies.canvasNetwork?.access.issueToken(grant.canvasId, ticket)
      : undefined;
  // A browser's page is told the proxy path under its token. A desktop page
  // is told an address of the prototype host's own scheme, and the token goes
  // to the main process in a header, so that page holds nothing to send out.
  const networkBase =
    token === undefined
      ? undefined
      : desktopSurface === undefined
        ? canvasDesignPageNetworkBase(url.origin, token)
        : `${CANVAS_PROTOTYPE_NETWORK_RELAY_PREFIX}${desktopSurface}/`;
  // A themed prototype runs in the grant's theme, a look's faces and all.
  const fontTarget =
    grant.frameTheme === undefined ? grant.block : { ...grant.block, frameTheme: grant.frameTheme };
  const fonts =
    ((grant.block.fonts?.length ?? 0) > 0 || referencedBundledDesignFonts(fontTarget).length > 0) &&
    dependencies.resolveDesignFonts !== undefined
      ? await dependencies.resolveDesignFonts(fontTarget, grant.provenance)
      : undefined;
  await loadCanvasJsxTransform([grant.block]);
  return new Response(
    renderCanvasDesignPage(
      grant.block,
      grant.startFrameId,
      assets,
      networkBase,
      fonts,
      grant.frameTheme,
      grant.data,
      grant.soleFrame === true,
    ),
    {
      status: 200,
      headers: {
        ...canvasDesignPageHeaders("text/html; charset=utf-8", networkBase),
        ...(token === undefined || desktopSurface === undefined
          ? {}
          : { [CANVAS_NETWORK_TOKEN_HEADER]: token }),
      },
    },
  );
}

const PROTOTYPE_SURFACE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The prototype-host surface a design page is asked for, when the desktop's
 * own main process is asking: the request carries the desktop bridge secret,
 * on the loopback address the desktop reaches this host at. The admission
 * refuses a request with an `Origin` (a browser's script), one a session
 * carried here (a paired device's), and a native window's main, which this
 * route is not brokered to. Anything else is not the desktop.
 */
function desktopPrototypeSurface(
  dependencies: CanvasRouteDependencies,
  request: Request,
  url: URL,
): string | undefined {
  const surface = request.headers.get(CANVAS_PROTOTYPE_SURFACE_HEADER);
  if (surface === null || !PROTOTYPE_SURFACE_ID.test(surface)) return undefined;
  if (dependencies.desktopBridgeSecret === undefined || url.hostname !== "127.0.0.1") {
    return undefined;
  }
  const admission = admitDesktopBroker({
    request,
    desktopBridgeSecret: dependencies.desktopBridgeSecret,
    now: Date.now(),
  });
  return admission.status === "admitted" && admission.kind === "desktop-bridge"
    ? surface
    : undefined;
}

const NETWORK_PROXY_ROUTE_PREFIX = CANVAS_NETWORK_PROXY_PATH_PREFIX.slice("/api/canvas/".length);
const NETWORK_PROXY_ROUTE = /^network\/([A-Za-z0-9_-]{43})\/(fetch|image|font)$/;
/** What a browser says it is loading from each path; any other load is not answered. */
const NETWORK_FETCH_DESTINATION: Readonly<Record<CanvasNetworkResource, string>> = {
  fetch: "empty",
  image: "image",
  font: "font",
};

/**
 * One fetch on behalf of a running page. The token names the Canvas and is
 * live only while that Canvas's switch is on. The request's cookies, origin,
 * and headers are not read and nothing of them is passed on; the page chooses
 * the address, which the proxy holds to the destination rule, and for a
 * `POST` a JSON body, which is bounded and read as JSON here.
 */
async function serveNetworkRequest(
  dependencies: CanvasRouteDependencies,
  request: Request,
  url: URL,
  route: string,
): Promise<Response> {
  const match = NETWORK_PROXY_ROUTE.exec(route);
  const token = match?.[1];
  const resource = match?.[2] as CanvasNetworkResource | undefined;
  if (token === undefined || resource === undefined) {
    return canvasNetworkProxyResponse({ status: "refused", reason: "invalid-request" });
  }
  const network = dependencies.canvasNetwork;
  // A page's request arrives by address alone. One a session carried here (a
  // paired device's, forwarded by the remote gateway) is not a frame on this
  // machine, whatever token it names.
  const canvasId =
    readPrincipalRouteContext(request) === undefined
      ? network?.access.canvasForToken(token)
      : undefined;
  // A token outlives its Canvas for no request: one whose Canvas has been
  // erased is refused here even if nothing told the switch.
  if (
    network === undefined ||
    canvasId === undefined ||
    dependencies.canvasProjection.getById(canvasId) === undefined
  ) {
    return canvasNetworkProxyResponse({ status: "refused", reason: "token-not-live" });
  }
  // An image or a font is only ever loaded; a script may also send JSON.
  const posts = resource === "fetch" && request.method === "POST";
  const preflight = resource === "fetch" && request.method === "OPTIONS";
  if (request.method !== "GET" && !posts && !preflight) {
    return canvasNetworkProxyResponse({ status: "refused", reason: "method-not-allowed" });
  }
  // A browser names what it is loading. Each path answers the one kind of
  // load it is for, so a fetched page is never drawn as a document or a
  // frame on this origin.
  const destination = request.headers.get("sec-fetch-dest");
  if (destination !== null && destination !== NETWORK_FETCH_DESTINATION[resource]) {
    return canvasNetworkProxyResponse({ status: "refused", reason: "not-a-script-request" });
  }
  // A browser asks before a page's JSON `POST` from another origin. The
  // answer admits that one request shape and no credential.
  if (preflight) return canvasNetworkPreflightResponse();
  const target = url.searchParams.get("url");
  if (url.searchParams.size !== 1 || target === null) {
    return canvasNetworkProxyResponse({ status: "refused", reason: "invalid-request" });
  }
  if (!posts) {
    return canvasNetworkProxyResponse(await network.proxy.fetch(canvasId, target, { resource }));
  }
  const declaredType = (request.headers.get("content-type") ?? "").split(";")[0] ?? "";
  if (declaredType.trim().toLowerCase() !== "application/json") {
    return canvasNetworkProxyResponse({ status: "refused", reason: "request-type-not-allowed" });
  }
  if (
    Number(request.headers.get("content-length") ?? "0") > CANVAS_NETWORK_MAX_REQUEST_BODY_BYTES
  ) {
    return canvasNetworkProxyResponse({ status: "refused", reason: "request-too-large" });
  }
  let body: Uint8Array | undefined;
  try {
    body = await readWithin(request, CANVAS_NETWORK_MAX_REQUEST_BODY_BYTES);
  } catch {
    return canvasNetworkProxyResponse({ status: "refused", reason: "invalid-request" });
  }
  if (body === undefined) {
    return canvasNetworkProxyResponse({ status: "refused", reason: "request-too-large" });
  }
  // The host declares the body as JSON to the far side, so it sends only
  // what reads as JSON.
  try {
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    return canvasNetworkProxyResponse({ status: "refused", reason: "invalid-request" });
  }
  return canvasNetworkProxyResponse(
    await network.proxy.fetch(canvasId, target, { resource, body }),
  );
}

function toInventoryEntry(
  entry: CanvasProjectionEntry,
  projectId: ProjectId,
): CanvasInventoryEntry {
  const version = entry.currentVersion;
  const provenance = version.definition.provenance;
  return projectInventoryEntryFromProjection({
    canvasId: entry.canvasId,
    projectId,
    mode: provenance.mode,
    title: version.definition.title,
    versionCount: entry.versionCount,
    currentVersionId: version.versionId,
    currentSequence: version.sequence,
    updatedAt: entry.updatedAt,
  });
}

/**
 * The transport principal is authoritative. A request the remote gateway
 * authenticated carries a bound remote-device principal and stays that device,
 * so the share audience is evaluated and journaled against the device rather
 * than this host's user. Anything without a bound context reached this handler
 * on the loopback listener under a proven window capability.
 */
function requestPrincipal(request: Request, authenticatedWindowId: WindowId): ClientPrincipal {
  const bound = readPrincipalRouteContext(request)?.principal;
  if (bound !== undefined) return bound;
  return {
    kind: "local-window",
    windowId: String(authenticatedWindowId),
    capabilityGeneration: 0,
  };
}

async function readJson(
  request: Request,
  limit = BODY_LIMIT,
): Promise<
  | { readonly kind: "ok"; readonly value: unknown }
  | { readonly kind: "invalid" }
  | { readonly kind: "too-large" }
> {
  const raw = await request.arrayBuffer();
  if (raw.byteLength > limit) return { kind: "too-large" };
  try {
    return { kind: "ok", value: JSON.parse(new TextDecoder().decode(raw)) as unknown };
  } catch {
    return { kind: "invalid" };
  }
}

function jsonResponse(value: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      ...corsHeaders(origin),
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function failureResponse(message: string, status: number, origin: string | null): Response {
  return jsonResponse({ category: "invalid", message }, status, origin);
}

function corsHeaders(origin: string | null): Record<string, string> {
  return origin === null
    ? {}
    : {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": METHODS,
        "access-control-allow-headers": HEADERS,
      };
}

function isAllowedOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return isLoopbackHostname(parsed.hostname);
  } catch {
    return false;
  }
}
