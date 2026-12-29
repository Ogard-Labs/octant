import {
  type CanvasActionCancelRequest,
  type CanvasActionRequest,
  CanvasActionResult,
  type CanvasDesignAssetMarks,
  CanvasDesignAssetsOutcome,
  CanvasDesignFontCatalogOutcome,
  CanvasDesignFontDownloadOutcome,
  type CanvasDesignFontDownloadRequest,
  type CanvasFrameTheme,
  CanvasGetOutcome,
  CanvasHistoryOutcome,
  type CanvasId,
  type CanvasVersionId,
  type CanvasCreateRequest,
  CanvasCreateResult,
  type CanvasHtmlImportRequest,
  CanvasHtmlImportResult,
  type CanvasExportDecideRequest,
  CanvasExportDecideResult,
  CanvasExportHistory,
  CanvasExportNoticeDismissResult,
  type CanvasExportNoticeDismissRequest,
  CanvasExportOfferList,
  type CanvasExportPrepareRequest,
  CanvasExportPrepareResult,
  type CanvasHtmlFileRequest,
  CanvasHtmlFileResult,
  CanvasChoiceAnswersOutcome,
  CanvasChoiceAnswersReviseResult,
  type CanvasChoiceAnswersReviseCommand,
  type CanvasCommentCommand,
  CanvasCommentCommandResult,
  CanvasCommentsOutcome,
  type CanvasDiagramLayoutReviseCommand,
  CanvasDiagramLayoutReviseResult,
  type CanvasDocumentReviseCommand,
  type CanvasSpreadsheetImportRequest,
  CanvasSpreadsheetImportResult,
  type CanvasPlanTaskReviseCommand,
  CanvasInventoryList,
  type CanvasReviseRequest,
  CanvasReviseResult,
  type CanvasVersionRestoreCommand,
  CanvasVersionRestoreResult,
  type CanvasRefreshCancelRequest,
  type CanvasRefreshRequest,
  CanvasRefreshResult,
  type CanvasShareAccessRequest,
  CanvasShareAccessResult,
  CanvasShareOverview,
  CanvasShareResult,
  type CanvasShareSnapshotRequest,
  type CanvasShareSnapshotRevokeRequest,
  CanvasThreadReferenceCardsOutcome,
  type ThreadRoute,
  type ProjectId,
  CanvasDesignRunOutcome,
  CanvasVideoTicketOutcome,
  decodeHostAnswer,
  PublishedSnapshotRunOutcome,
  type PublishedSnapshotRunRequest,
} from "@octant/contracts";
import {
  CanvasDocumentImportResult,
  type CanvasDocumentImportRequest,
} from "@octant/contracts/canvas-document-import";
import { DesignSystemList } from "@octant/contracts/design-systems";
import {
  CanvasSuggestionDecideResult,
  CanvasSuggestionsOutcome,
  type CanvasAgentEditsCommand,
  type CanvasSuggestionDecideCommand,
} from "@octant/contracts/canvas-suggestion";
import { CanvasLibraryResult, type CanvasLibraryCommand } from "@octant/contracts/canvas-library";
import type {
  ConnectorAppRunOutcome,
  ConnectorAppRunRequest,
  ConnectorAppHostOutcome,
  ConnectorAppHostRequest,
  ConnectorAppToolCallOutcome,
  ConnectorAppToolCallRequest,
} from "@octant/contracts/connector-apps";
import {
  type CanvasExportFolderCommand,
  CanvasExportFolderResult,
  CanvasExportFolderView,
} from "@octant/contracts/canvas-export-folder";
import { CanvasLookFontsOutcome } from "@octant/contracts/canvas-look-fonts";
import { CanvasProjectFileList } from "@octant/contracts/canvas-project-files";
import {
  CanvasThreadArtifact,
  type ComposerArtifactCommandName,
} from "@octant/contracts/canvas-thread-artifact";
import {
  type CanvasNetworkAccessCommand,
  CanvasNetworkAccessResult,
  CanvasNetworkAccessView,
  type CanvasNetworkPageRenewalCommand,
  CanvasNetworkPageRenewalResult,
} from "@octant/contracts/canvas-network";
import {
  CanvasPublicLinkSettings,
  type CanvasPublicLinkSettingsCommand,
  CanvasPublicLinkSettingsResult,
  CanvasPublicShareList,
  type CanvasPublicShareRevokeRequest,
  CanvasPublicShareRevokeResult,
} from "@octant/contracts/canvas-public-share";
import { CanvasDocumentRecipeCatalog } from "@octant/contracts/canvas-document-recipe";
import type { FolderBrowseRequest, FolderBrowseResult } from "@octant/contracts/folder-browse";
import { createFolderBrowseClient } from "./folderBrowseClient";

export interface CanvasClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

/** Where a running design's page loads from, or why it cannot run. */
export type CanvasDesignRunStart =
  | { readonly kind: "ready"; readonly url: string }
  | { readonly kind: "refused"; readonly reason: string };

/** Where a Canvas video block's ranged clip streams from, or why it is unavailable. */
export type CanvasVideoTicketStart =
  | { readonly kind: "ready"; readonly url: string; readonly expiresAt: string }
  | {
      readonly kind: "unavailable";
      readonly reason: string;
      /** It is still to come from the person's other computer. */
      readonly onItsWay?: true;
    };

/** One opt-in host-proxied raster tile for a Canvas `map` block. */
export type CanvasMapTileOutcome =
  | { readonly kind: "ready"; readonly blob: Blob }
  | {
      readonly kind: "unavailable";
      readonly reason: string;
      readonly retryable?: boolean;
    };

export interface CanvasClient {
  inventory(projectId: ProjectId, query?: string): Promise<CanvasInventoryList>;
  /**
   * The files of a Canvas's own Project whose path holds the words, for `@`
   * in its editor. The host checks the reader and the Canvas's Project before
   * it reads a single name. A host without the route omits it. The signal
   * drops a search the words have moved past, on the host too.
   */
  projectFiles?(
    canvasId: CanvasId,
    query: string,
    signal?: AbortSignal,
  ): Promise<CanvasProjectFileList>;
  get(canvasId: CanvasId, versionId?: string): Promise<CanvasGetOutcome>;
  history(canvasId: CanvasId): Promise<CanvasHistoryOutcome>;
  /**
   * The faces a Canvas version's look declares, resolved by the host for this
   * reader now, so its typed blocks draw in them. A host without the route
   * omits it, and each stack falls back to the faces after them.
   */
  lookFonts?(input: {
    readonly canvasId: CanvasId;
    readonly versionId: string;
  }): Promise<CanvasLookFontsOutcome>;
  /**
   * One design's declared images, resolved by the host for this reader now.
   * Asked again on every draw; a host without the route omits it and designs
   * draw placeholders.
   */
  designAssets?(input: {
    readonly canvasId: CanvasId;
    readonly versionId: string;
    readonly blockId: string;
    readonly marks?: CanvasDesignAssetMarks;
    /**
     * Whether `versionId` is the Canvas's newest version. When an older host
     * rejects the `marks` query parameter with 400, the client retries without
     * it only for the newest version; older versions and preview miniatures
     * fail closed so placeholders are shown instead of replaced files.
     */
    readonly isCurrentVersion?: boolean;
  }): Promise<CanvasDesignAssetsOutcome>;
  /**
   * A single-use page for one running design, asked for just before it is
   * loaded. A ready outcome's `url` is the page on this host; a host without
   * the route omits it and running designs say they cannot run here.
   */
  runDesign?(input: {
    readonly canvasId: CanvasId;
    readonly versionId: string;
    readonly blockId: string;
    readonly frameId?: string;
    readonly frameTheme?: CanvasFrameTheme;
  }): Promise<CanvasDesignRunStart>;
  /**
   * Mints a short-lived ranged clip ticket for a generated video block on this
   * Canvas version. Absent on hosts without video playback.
   */
  videoTicket?(input: {
    readonly canvasId: CanvasId;
    readonly versionId: string;
    readonly blockId: string;
  }): Promise<CanvasVideoTicketStart>;
  /**
   * A single-use page for the snapshot of a page a folder or checkout thread
   * published, built by the host from that thread's own journal. A host
   * without the route omits it and such a page says it cannot run here.
   */
  runPublishedSnapshot?(input: PublishedSnapshotRunRequest): Promise<CanvasDesignRunStart>;
  /**
   * Reads a connector call's kept app and, with `run`, a ticketed address for
   * its page. A host without the route omits it and no app is drawn.
   */
  runConnectorApp?(input: ConnectorAppRunRequest): Promise<ConnectorAppRunOutcome>;
  /**
   * Asks the host for a tool call a connector app's page made. The answer
   * waits while the host asks a person; aborting withdraws the ask.
   */
  callConnectorAppTool?(
    input: ConnectorAppToolCallRequest,
    signal: AbortSignal,
  ): Promise<ConnectorAppToolCallOutcome>;
  /**
   * Asks the host for a connector app page's other request: a read of its
   * server, a note, a message or a save. A message or a save waits while the
   * host asks a person; aborting withdraws the ask.
   */
  askConnectorApp?(
    input: ConnectorAppHostRequest,
    signal: AbortSignal,
  ): Promise<ConnectorAppHostOutcome>;
  /** Lists bundled offline fonts and curated/cached Google Fonts on the host. */
  listDesignFonts?(): Promise<CanvasDesignFontCatalogOutcome>;
  /** Downloads (or returns cached) WOFF2 faces for a Google Font on the host. */
  downloadDesignFont?(
    request: CanvasDesignFontDownloadRequest,
  ): Promise<CanvasDesignFontDownloadOutcome>;
  /**
   * Fetches one opt-in OpenStreetMap raster tile through the host's filtering
   * proxy for a Canvas that holds a `map` block. Absent on hosts or clients
   * without map-tile access, which stay on the offline vector grid.
   */
  mapTile?(input: {
    readonly canvasId: CanvasId;
    readonly z: number;
    readonly x: number;
    readonly y: number;
    readonly signal?: AbortSignal;
  }): Promise<CanvasMapTileOutcome>;
  /** A read-only transport omits editing and creation rather than offering refused controls. */
  revise?(request: CanvasReviseRequest): Promise<CanvasReviseResult>;
  restoreVersion?(command: CanvasVersionRestoreCommand): Promise<CanvasVersionRestoreResult>;
  /**
   * Journal a user's node positions as a new immutable version of a board.
   * Optional like the other board-era methods: a transport whose host serves
   * no layout route leaves the board readable but not draggable.
   */
  reviseDiagramLayout?(
    command: CanvasDiagramLayoutReviseCommand,
  ): Promise<CanvasDiagramLayoutReviseResult>;
  reviseDocument?(command: CanvasDocumentReviseCommand): Promise<CanvasDiagramLayoutReviseResult>;
  importSpreadsheet?(
    request: CanvasSpreadsheetImportRequest,
  ): Promise<CanvasSpreadsheetImportResult>;
  /**
   * Journal a person's change to one plan task's status as a new version.
   * Optional: a host without the route leaves plans readable but fixed.
   */
  revisePlanTask?(command: CanvasPlanTaskReviseCommand): Promise<CanvasDiagramLayoutReviseResult>;
  /** Comments on a Canvas and the commands that change them; host-journaled. */
  comments?(canvasId: CanvasId): Promise<CanvasCommentsOutcome>;
  comment?(command: CanvasCommentCommand): Promise<CanvasCommentCommandResult>;
  /**
   * A person's saved answers to a Canvas decision form, and the write that
   * changes them. Optional: a host without the routes leaves forms unanswerable.
   */
  choiceAnswers?(canvasId: CanvasId): Promise<CanvasChoiceAnswersOutcome>;
  reviseChoiceAnswers?(
    command: CanvasChoiceAnswersReviseCommand,
  ): Promise<CanvasChoiceAnswersReviseResult>;
  refresh?(request: CanvasRefreshRequest, signal?: AbortSignal): Promise<CanvasRefreshResult>;
  cancelRefresh?(request: CanvasRefreshCancelRequest): Promise<CanvasRefreshResult>;
  executeAction?(request: CanvasActionRequest, signal?: AbortSignal): Promise<CanvasActionResult>;
  cancelAction?(request: CanvasActionCancelRequest): Promise<CanvasActionResult>;
  /**
   * Canvas sharing. The host publishes what is shared and who owns it; the
   * client only echoes those values back, and the server re-checks every one of
   * them before a snapshot exists, is revoked, or is served. A transport whose
   * host has no share authority simply omits these methods.
   */
  shareOverview?(canvasId: CanvasId): Promise<CanvasShareOverview>;
  share?(request: CanvasShareSnapshotRequest): Promise<CanvasShareResult>;
  revokeShare?(request: CanvasShareSnapshotRevokeRequest): Promise<CanvasShareResult>;
  accessShare?(request: CanvasShareAccessRequest): Promise<CanvasShareAccessResult>;
  /**
   * The address of a prototype page an allowed share access named
   * (`designPage`), on this client's host. Absent on a transport that cannot
   * load one, where a shared prototype says it cannot run.
   */
  sharedDesignPageUrl?(path: string): string;
  /**
   * Destination export. The host renders and holds an approval card; the client
   * only echoes that card back. A host without the route omits these methods.
   */
  exportOffers?(
    canvasId: CanvasId,
    folderVersionId?: CanvasVersionId,
  ): Promise<CanvasExportOfferList>;
  exportHistory?(
    canvasId: CanvasId,
    scope: CanvasExportHistory["scope"],
  ): Promise<CanvasExportHistory>;
  prepareExport?(request: CanvasExportPrepareRequest): Promise<CanvasExportPrepareResult>;
  decideExport?(request: CanvasExportDecideRequest): Promise<CanvasExportDecideResult>;
  dismissExportNotice?(
    request: CanvasExportNoticeDismissRequest,
  ): Promise<CanvasExportNoticeDismissResult>;
  /**
   * The Canvas as one self-contained HTML file for this window to save or
   * copy. The host renders it under the read check; it goes to no
   * destination. A host without the route omits it.
   */
  htmlFile?(request: CanvasHtmlFileRequest): Promise<CanvasHtmlFileResult>;
  /**
   * One design frame as a PNG, drawn by the host's own browser through the
   * HTML file route's `frame-png` form. The host draws it for this
   * computer's own windows alone, so only a window's client carries it and
   * a paired device is never offered what the host would refuse.
   */
  framePicture?(
    request: Omit<CanvasHtmlFileRequest, "form" | "frame"> & {
      readonly frame: NonNullable<CanvasHtmlFileRequest["frame"]>;
    },
  ): Promise<CanvasHtmlFileResult>;
  /** A person's one click: the host derives and journals a deck from the Canvas. */
  proposeDeck?(body: unknown): Promise<CanvasDiagramLayoutReviseResult>;
  /** The design systems of the Canvas's own Project, for the switch below. */
  listDesignSystems?(canvasId: string): Promise<DesignSystemList>;
  /** Switch the design system the Canvas follows; the host reads the file itself. */
  applyDesignSystem?(body: unknown): Promise<CanvasDiagramLayoutReviseResult>;
  /**
   * The agent's suggestion waiting on a Canvas, the person's decision on it,
   * and their choice of whether the agent suggests or edits directly.
   * Optional: a host without the routes holds no suggestions.
   */
  suggestions?(canvasId: CanvasId): Promise<CanvasSuggestionsOutcome>;
  decideSuggestion?(command: CanvasSuggestionDecideCommand): Promise<CanvasSuggestionDecideResult>;
  setAgentEdits?(command: CanvasAgentEditsCommand): Promise<CanvasDiagramLayoutReviseResult>;
  /** The person's own looks and templates on this host. */
  library?(): Promise<CanvasLibraryResult>;
  /** Save, import, or remove a look or a template; the host reads a saved Canvas itself. */
  changeLibrary?(command: CanvasLibraryCommand): Promise<CanvasLibraryResult>;
  /**
   * The folder a Canvas exports to, and the host identity and browse mode a
   * person chooses one with. A host without the route offers no folder
   * chooser; the folder destination then stays `not-connected`.
   */
  exportFolder?(canvasId: CanvasId): Promise<CanvasExportFolderView>;
  /** Record the folder a person picked in the host's own browser. */
  chooseExportFolder?(command: CanvasExportFolderCommand): Promise<CanvasExportFolderResult>;
  /**
   * One Canvas's "Allow network" switch. Reading fails for a client the host
   * does not offer the switch to, which then shows none.
   */
  networkAccess?(canvasId: CanvasId): Promise<CanvasNetworkAccessView>;
  /** A person turns one Canvas's network on or off; the host decides whether they may. */
  setNetworkAccess?(command: CanvasNetworkAccessCommand): Promise<CanvasNetworkAccessResult>;
  /**
   * Keep the network token of one page this window ran alive for another
   * hour, naming the page by the ticket it was run with.
   */
  renewNetworkPage?(
    command: CanvasNetworkPageRenewalCommand,
  ): Promise<CanvasNetworkPageRenewalResult>;
  /**
   * Public links. The host keeps the record of each link and the owner
   * secret; a window reads the list, revokes one, and reads or changes the
   * Settings switch and service address.
   */
  publicShares?(canvasId: CanvasId): Promise<CanvasPublicShareList>;
  revokePublicShare?(
    request: CanvasPublicShareRevokeRequest,
  ): Promise<CanvasPublicShareRevokeResult>;
  publicLinkSettings?(): Promise<CanvasPublicLinkSettings>;
  setPublicLinkSettings?(
    command: CanvasPublicLinkSettingsCommand,
  ): Promise<CanvasPublicLinkSettingsResult>;
  /**
   * The host's folder browser, reached through this client so a renderer sends
   * the browser's candidate id and never a path of its own.
   */
  browseFolders?(request: FolderBrowseRequest): Promise<FolderBrowseResult>;
  create?(request: CanvasCreateRequest): Promise<CanvasCreateResult>;
  /**
   * A new Canvas from an HTML page the person chose or pasted. A host without
   * the route omits it, and no import is offered.
   */
  importHtml?(request: CanvasHtmlImportRequest): Promise<CanvasHtmlImportResult>;
  /**
   * A new Canvas from a Word document, Markdown file, or PowerPoint file the
   * person chose. A host without the route omits it, and no import is offered.
   */
  importDocument?(request: CanvasDocumentImportRequest): Promise<CanvasDocumentImportResult>;
  /**
   * The recipes a person may start a Canvas from. A host without the route
   * omits it, and the chooser then offers only a blank Canvas.
   */
  recipes?(): Promise<CanvasDocumentRecipeCatalog>;
  threadReferenceCards(input: {
    readonly mode: ThreadRoute;
    readonly threadId: string;
    readonly projectId: ProjectId | null;
  }): Promise<CanvasThreadReferenceCardsOutcome>;
  /**
   * The newest of the Canvases a thread shows of the kind a composer command
   * names, read under the thread's own authority. A host without the route
   * omits it, and the command always asks the agent instead.
   */
  threadArtifact?(input: {
    readonly mode: ThreadRoute;
    readonly threadId: string;
    readonly projectId: ProjectId | null;
    readonly command: ComposerArtifactCommandName;
  }): Promise<CanvasThreadArtifact>;
}

export class CanvasClientFailure extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "CanvasClientFailure";
    this.status = status;
  }
}

export function createCanvasClient(
  options: CanvasClientOptions,
): CanvasClient & Required<Pick<CanvasClient, "create" | "revise">> {
  const headers = { "x-octant-window-capability": options.windowCapability };
  return {
    inventory(projectId, query) {
      const url = new URL("/api/canvas/inventory", options.baseUrl);
      url.searchParams.set("projectId", String(projectId));
      if (query !== undefined && query.trim().length > 0) url.searchParams.set("query", query);
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasInventoryList),
      );
    },
    projectFiles(canvasId, query, signal) {
      const url = new URL("/api/canvas/project-files", options.baseUrl);
      url.searchParams.set("canvasId", String(canvasId));
      url.searchParams.set("query", query);
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
        decodeHostAnswer(CanvasProjectFileList),
      );
    },
    get(canvasId, versionId) {
      const url = new URL("/api/canvas/get", options.baseUrl);
      url.searchParams.set("canvasId", String(canvasId));
      if (versionId !== undefined) url.searchParams.set("versionId", versionId);
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasGetOutcome),
      );
    },
    async lookFonts(input) {
      const url = new URL("/api/canvas/look-fonts", options.baseUrl);
      url.searchParams.set("canvasId", String(input.canvasId));
      url.searchParams.set("versionId", input.versionId);
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers, cache: "no-store" },
        decodeHostAnswer(CanvasLookFontsOutcome),
      );
    },
    async designAssets(input) {
      const fetchAssets = (marks: CanvasDesignAssetMarks | undefined) => {
        const url = new URL("/api/canvas/design-assets", options.baseUrl);
        url.searchParams.set("canvasId", String(input.canvasId));
        url.searchParams.set("versionId", input.versionId);
        url.searchParams.set("blockId", input.blockId);
        if (marks !== undefined) url.searchParams.set("marks", marks);
        return request(
          options.fetch,
          url.toString(),
          { method: "GET", headers, cache: "no-store" },
          decodeHostAnswer(CanvasDesignAssetsOutcome),
        );
      };
      try {
        return await fetchAssets(input.marks);
      } catch (error) {
        if (
          input.marks === "labelled" &&
          input.isCurrentVersion === true &&
          error instanceof CanvasClientFailure &&
          error.status === 400
        ) {
          return fetchAssets(undefined);
        }
        throw error;
      }
    },
    async runDesign(input) {
      const post = (withTheme: boolean) =>
        request(
          options.fetch,
          new URL("/api/canvas/design-run", options.baseUrl).toString(),
          {
            method: "POST",
            headers: { ...headers, "content-type": "application/json" },
            cache: "no-store",
            body: JSON.stringify({
              canvasId: String(input.canvasId),
              versionId: input.versionId,
              blockId: input.blockId,
              ...(input.frameId === undefined ? {} : { frameId: input.frameId }),
              ...(withTheme && input.frameTheme !== undefined
                ? { frameTheme: input.frameTheme }
                : {}),
            }),
          },
          decodeHostAnswer(CanvasDesignRunOutcome),
        );
      let outcome: typeof CanvasDesignRunOutcome.Type;
      try {
        outcome = await post(true);
      } catch (error) {
        if (
          input.frameTheme !== undefined &&
          error instanceof CanvasClientFailure &&
          error.status === 400
        ) {
          outcome = await post(false);
        } else {
          throw error;
        }
      }
      return outcome.kind === "ready"
        ? { kind: "ready", url: new URL(outcome.page, options.baseUrl).toString() }
        : {
            kind: "refused",
            reason:
              outcome.kind === "unavailable"
                ? outcome.reason
                : "This prototype is not available in this workspace.",
          };
    },
    async videoTicket(input) {
      const outcome = await request(
        options.fetch,
        new URL("/api/canvas/video-ticket", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({
            canvasId: String(input.canvasId),
            versionId: input.versionId,
            blockId: input.blockId,
          }),
        },
        decodeHostAnswer(CanvasVideoTicketOutcome),
      );
      return outcome.kind === "ready"
        ? {
            kind: "ready",
            url: new URL(outcome.url, options.baseUrl).toString(),
            expiresAt: outcome.expiresAt,
          }
        : {
            kind: "unavailable",
            reason:
              outcome.kind === "unavailable"
                ? outcome.reason
                : "This video is unavailable in this workspace.",
            ...(outcome.kind === "unavailable" && outcome.onItsWay === true
              ? { onItsWay: true }
              : {}),
          };
    },
    async runConnectorApp(input) {
      // The schema loads with the first app asked for, so a window that never
      // draws one does not carry it in its first load.
      const { ConnectorAppRunOutcome } = await import("@octant/contracts/connector-apps");
      const outcome = await request(
        options.fetch,
        new URL("/api/canvas/connector-app-run", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          cache: "no-store",
          body: JSON.stringify(input),
        },
        decodeHostAnswer(ConnectorAppRunOutcome),
      );
      return outcome.kind === "ready" && outcome.page !== undefined
        ? { ...outcome, page: new URL(outcome.page, options.baseUrl).toString() }
        : outcome;
    },
    async callConnectorAppTool(input, signal) {
      const { ConnectorAppToolCallOutcome } = await import("@octant/contracts/connector-apps");
      return await request(
        options.fetch,
        new URL("/api/extensions/app-tool-calls", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          cache: "no-store",
          body: JSON.stringify(input),
          signal,
        },
        decodeHostAnswer(ConnectorAppToolCallOutcome),
      );
    },
    async askConnectorApp(input, signal) {
      const { ConnectorAppHostOutcome } = await import("@octant/contracts/connector-apps");
      return await request(
        options.fetch,
        new URL("/api/extensions/app-requests", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          cache: "no-store",
          body: JSON.stringify(input),
          signal,
        },
        decodeHostAnswer(ConnectorAppHostOutcome),
      );
    },
    async runPublishedSnapshot(input) {
      const outcome = await request(
        options.fetch,
        new URL("/api/canvas/published-snapshot-run", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          cache: "no-store",
          body: JSON.stringify(input),
        },
        decodeHostAnswer(PublishedSnapshotRunOutcome),
      );
      return outcome.kind === "ready"
        ? { kind: "ready", url: new URL(outcome.page, options.baseUrl).toString() }
        : { kind: "refused", reason: outcome.reason };
    },
    history(canvasId) {
      const url = new URL("/api/canvas/history", options.baseUrl);
      url.searchParams.set("canvasId", String(canvasId));
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasHistoryOutcome),
      );
    },
    revise(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/revise", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasReviseResult),
      );
    },
    restoreVersion(command) {
      return request(
        options.fetch,
        new URL("/api/canvas/version-restore", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(command),
        },
        decodeHostAnswer(CanvasVersionRestoreResult),
      );
    },
    comments(canvasId) {
      const url = new URL("/api/canvas/comments", options.baseUrl);
      url.searchParams.set("canvasId", String(canvasId));
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasCommentsOutcome),
      );
    },
    comment(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/comment", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasCommentCommandResult),
      );
    },
    choiceAnswers(canvasId) {
      const url = new URL("/api/canvas/choice-answers", options.baseUrl);
      url.searchParams.set("canvasId", String(canvasId));
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasChoiceAnswersOutcome),
      );
    },
    reviseChoiceAnswers(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/choice-answers-revise", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasChoiceAnswersReviseResult),
      );
    },
    reviseDiagramLayout(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/layout-revise", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasDiagramLayoutReviseResult),
      );
    },
    reviseDocument(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/document-revise", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasDiagramLayoutReviseResult),
      );
    },
    importSpreadsheet(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/spreadsheet-import", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasSpreadsheetImportResult),
      );
    },
    revisePlanTask(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/plan-revise", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasDiagramLayoutReviseResult),
      );
    },
    proposeDeck(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/deck-propose", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasDiagramLayoutReviseResult),
      );
    },
    listDesignSystems(canvasId) {
      const url = new URL("/api/canvas/design-systems", options.baseUrl);
      url.searchParams.set("canvasId", canvasId);
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(DesignSystemList),
      );
    },
    applyDesignSystem(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/design-system-apply", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasDiagramLayoutReviseResult),
      );
    },
    suggestions(canvasId) {
      const url = new URL("/api/canvas/suggestions", options.baseUrl);
      url.searchParams.set("canvasId", String(canvasId));
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasSuggestionsOutcome),
      );
    },
    decideSuggestion(command) {
      return request(
        options.fetch,
        new URL("/api/canvas/suggestion-decide", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(command),
        },
        decodeHostAnswer(CanvasSuggestionDecideResult),
      );
    },
    setAgentEdits(command) {
      return request(
        options.fetch,
        new URL("/api/canvas/agent-edits", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(command),
        },
        decodeHostAnswer(CanvasDiagramLayoutReviseResult),
      );
    },
    library() {
      return request(
        options.fetch,
        new URL("/api/canvas/library", options.baseUrl).toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasLibraryResult),
      );
    },
    changeLibrary(command) {
      return request(
        options.fetch,
        new URL("/api/canvas/library", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(command),
        },
        decodeHostAnswer(CanvasLibraryResult),
      );
    },
    refresh(body, signal) {
      return request(
        options.fetch,
        new URL("/api/canvas/refresh", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
          ...(signal === undefined ? {} : { signal }),
        },
        decodeHostAnswer(CanvasRefreshResult),
      );
    },
    cancelRefresh(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/refresh-cancel", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasRefreshResult),
      );
    },
    executeAction(body, signal) {
      return request(
        options.fetch,
        new URL("/api/canvas/action", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
          ...(signal === undefined ? {} : { signal }),
        },
        decodeHostAnswer(CanvasActionResult),
      );
    },
    cancelAction(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/action-cancel", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasActionResult),
      );
    },
    shareOverview(canvasId) {
      const url = new URL("/api/canvas/share", options.baseUrl);
      url.searchParams.set("canvasId", String(canvasId));
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasShareOverview),
      );
    },
    share(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/share", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasShareResult),
      );
    },
    revokeShare(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/share-revoke", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasShareResult),
      );
    },
    sharedDesignPageUrl(path) {
      return new URL(path, options.baseUrl).toString();
    },
    accessShare(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/share-access", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasShareAccessResult),
      );
    },
    exportOffers(canvasId, folderVersionId) {
      const url = new URL("/api/canvas/export-targets", options.baseUrl);
      url.searchParams.set("canvasId", String(canvasId));
      if (folderVersionId !== undefined) url.searchParams.set("folderVersionId", folderVersionId);
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasExportOfferList),
      );
    },
    exportHistory(canvasId, scope) {
      const url = new URL("/api/canvas/export-history", options.baseUrl);
      url.searchParams.set("canvasId", canvasId);
      url.searchParams.set("scope", scope);
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasExportHistory),
      );
    },
    prepareExport(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/export-prepare", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasExportPrepareResult),
      );
    },
    decideExport(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/export-decide", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasExportDecideResult),
      );
    },
    dismissExportNotice(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/export-notice-dismiss", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasExportNoticeDismissResult),
      );
    },
    htmlFile(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/html-file", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasHtmlFileResult),
      );
    },
    framePicture(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/html-file", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ ...body, form: "frame-png" }),
        },
        decodeHostAnswer(CanvasHtmlFileResult),
      );
    },
    publicShares(canvasId) {
      const url = new URL("/api/canvas/public-shares", options.baseUrl);
      url.searchParams.set("canvasId", String(canvasId));
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasPublicShareList),
      );
    },
    revokePublicShare(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/public-share-revoke", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasPublicShareRevokeResult),
      );
    },
    publicLinkSettings() {
      return request(
        options.fetch,
        new URL("/api/canvas/public-link-settings", options.baseUrl).toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasPublicLinkSettings),
      );
    },
    setPublicLinkSettings(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/public-link-settings", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasPublicLinkSettingsResult),
      );
    },
    exportFolder(canvasId) {
      const url = new URL("/api/canvas/export-folder", options.baseUrl);
      url.searchParams.set("canvasId", String(canvasId));
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasExportFolderView),
      );
    },
    chooseExportFolder(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/export-folder", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasExportFolderResult),
      );
    },
    networkAccess(canvasId) {
      const url = new URL("/api/canvas/network-access", options.baseUrl);
      url.searchParams.set("canvasId", String(canvasId));
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasNetworkAccessView),
      );
    },
    setNetworkAccess(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/network-access", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasNetworkAccessResult),
      );
    },
    renewNetworkPage(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/network-access/renew", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasNetworkPageRenewalResult),
      );
    },
    browseFolders(body) {
      return createFolderBrowseClient({
        baseUrl: options.baseUrl,
        fetch: options.fetch,
        windowCapability: options.windowCapability,
      }).browse(body);
    },
    create(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/create", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasCreateResult),
      );
    },
    importHtml(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/import-html", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasHtmlImportResult),
      );
    },
    importDocument(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/import-document", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasDocumentImportResult),
      );
    },
    recipes() {
      return request(
        options.fetch,
        new URL("/api/canvas/recipes", options.baseUrl).toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasDocumentRecipeCatalog),
      );
    },
    listDesignFonts() {
      return request(
        options.fetch,
        new URL("/api/canvas/fonts/catalog", options.baseUrl).toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasDesignFontCatalogOutcome),
      );
    },
    downloadDesignFont(body) {
      return request(
        options.fetch,
        new URL("/api/canvas/fonts/download", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(CanvasDesignFontDownloadOutcome),
      );
    },
    async mapTile(input) {
      const url = new URL("/api/canvas/map-tile", options.baseUrl);
      url.searchParams.set("canvasId", String(input.canvasId));
      url.searchParams.set("z", String(input.z));
      url.searchParams.set("x", String(input.x));
      url.searchParams.set("y", String(input.y));
      try {
        const response = await options.fetch(url.toString(), {
          method: "GET",
          headers,
          ...(input.signal === undefined ? {} : { signal: input.signal }),
        });
        if (!response.ok) {
          let message = "Map tile could not be loaded.";
          try {
            const payload = (await response.json()) as { readonly message?: unknown };
            if (typeof payload.message === "string" && payload.message.length > 0) {
              message = payload.message;
            }
          } catch {
            // Fall back to the default message when the error body is not JSON.
          }
          return {
            kind: "unavailable",
            reason: message,
            ...(response.status === 429 || response.status === 503 ? { retryable: true } : {}),
          };
        }
        const blob = await response.blob();
        return { kind: "ready", blob };
      } catch {
        return { kind: "unavailable", reason: "Map tile request was cancelled or unreachable." };
      }
    },
    threadReferenceCards(input) {
      const url = new URL("/api/canvas/thread-reference-cards", options.baseUrl);
      url.searchParams.set("mode", input.mode);
      url.searchParams.set("threadId", input.threadId);
      url.searchParams.set(
        "projectId",
        input.projectId === null ? "null" : String(input.projectId),
      );
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasThreadReferenceCardsOutcome),
      );
    },
    threadArtifact(input) {
      const url = new URL("/api/canvas/thread-artifact", options.baseUrl);
      url.searchParams.set("mode", input.mode);
      url.searchParams.set("threadId", input.threadId);
      url.searchParams.set(
        "projectId",
        input.projectId === null ? "null" : String(input.projectId),
      );
      url.searchParams.set("command", input.command);
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers },
        decodeHostAnswer(CanvasThreadArtifact),
      );
    },
  };
}

async function request<T>(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
  decode: (value: unknown) => T,
): Promise<T> {
  const response = await fetchImpl(url, init);
  const text = await response.text();
  let body: unknown;
  try {
    body = text.length === 0 ? {} : JSON.parse(text);
  } catch {
    throw new CanvasClientFailure("Artifact response was not valid JSON.", response.status);
  }
  if (!response.ok) {
    const message =
      typeof body === "object" &&
      body !== null &&
      "message" in body &&
      typeof (body as { message: unknown }).message === "string"
        ? (body as { message: string }).message
        : "Artifact request failed.";
    throw new CanvasClientFailure(message, response.status);
  }
  try {
    return decode(body);
  } catch {
    throw new CanvasClientFailure("Artifact response did not match the contract.", response.status);
  }
}
