import { createCanvasClient } from "@octant/client-runtime/canvas-client";
import { decodeCanvasDocumentRecipeCatalog } from "@octant/contracts/canvas-skill";
import { decodeCanvasDocumentImportResult } from "@octant/contracts/canvas-document-import";
import {
  CANVAS_HTML_FILE_IMAGES_MAX_BYTES,
  decodeCanvasHtmlFileResult,
} from "@octant/contracts/canvas-export";
import {
  decodeCanvasSpreadsheetBlock,
  decodeCanvasVersion,
  type CanvasBlock,
} from "@octant/contracts/canvas";
import { readCanvasPowerPointImport } from "@octant/domain/canvas-powerpoint-import";
import { readCanvasWordImport } from "@octant/domain/canvas-word-import";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Schema } from "effect";
import {
  CANVAS_CHOICE_ANSWER_SET,
  CANVAS_SCHEMA_VERSION,
  CanvasActionReceiptRecorded,
  CanvasCreated,
  CanvasRefreshReceiptRecorded,
  CanvasVersionAppended,
  decodeCanvasActionResult,
  decodeCanvasBlock,
  decodeCanvasBlockId,
  decodeCanvasHistoryOutcome,
  decodeCanvasCreateResult,
  decodeCanvasHtmlImportResult,
  decodeCanvasThreadReferenceCardsOutcome,
  decodeCanvasId,
  decodeCanvasVersionId,
  decodeCanvasInventoryList,
  decodeCanvasReviseResult,
  decodeCanvasRefreshResult,
  decodeCanvasShareAccessResult,
  decodeCanvasShareOverview,
  decodeCanvasShareResult,
  decodeProjectId,
  decodeWindowId,
  type ShellBootstrap,
} from "@octant/contracts";
import { EventActor, ReplayCursor } from "@octant/contracts/events";
import {
  buildCanvasDocx,
  buildCanvasSpreadsheetXlsx,
  canvasChoiceQuestionFingerprint,
  canvasDocxPreview,
  canvasEditablePptxPreview,
  canvasLookDesignSystem,
  canvasPaperLook,
  canvasSpreadsheetCsvPreview,
  canvasSpreadsheetXlsxPreview,
  defaultShellSettings,
  defaultWindowWorkspace,
  parseCanvasSpreadsheetCsv,
  parseCanvasSpreadsheetXlsx,
} from "@octant/domain";
import { AggregateHeadsProjection } from "./persistence/aggregateHeadsProjection";
import { EventRegistry } from "./persistence/eventRegistry";
import { Journal } from "./persistence/journal";
import { CanvasShareImageStore } from "./canvas/canvasShareImageStore";
import { applyMigrations, MIGRATIONS } from "./persistence/migrations";
import { ProjectionRegistry } from "./persistence/projection";
import { openSqlite } from "./persistence/sqlitePort";
import { CanvasEventStore } from "./canvas/canvasEventStore";
import {
  canvasOutsideContentWriters,
  registerCanvasOutsideContentEvents,
} from "./canvas/canvasOutsideContentMark";
import {
  CanvasVersionImageStore,
  registerCanvasVersionImagesEvents,
} from "./canvas/canvasVersionImages";
import {
  readCanvasDesignAssetFile,
  resolveCanvasDesignAssets,
  type CanvasDesignAssetPorts,
  type CanvasDesignAssetVersionContext,
} from "./canvas/canvasDesignAssets";
import { liveWorkFilesystem } from "./work/workFilesystemPort";
import { writeWorkZip } from "./work/workZipPort";
import { CanvasProjection } from "./canvas/canvasProjection";
import { CanvasService } from "./canvas/canvasService";
import { CanvasLibraryService, registerCanvasLibraryEvents } from "./canvas/canvasLibraryService";
import { transformCanvasJsx } from "./canvas/canvasDesignJsx";
import { CanvasDesignRunTickets } from "./canvas/canvasDesignPage";
import { CanvasShareEventStore, registerCanvasShareEvents } from "./canvas/canvasShareEventStore";
import {
  CANVAS_CHOICE_ANSWER_AGGREGATE_TYPE,
  CanvasChoiceAnswerService,
  registerCanvasChoiceAnswerEvents,
} from "./canvas/canvasChoiceAnswerService";
import { CanvasCommentService, registerCanvasCommentEvents } from "./canvas/canvasCommentService";
import {
  CanvasSuggestionStore,
  registerCanvasSuggestionEvents,
} from "./canvas/canvasSuggestionStore";
import { CanvasShareService } from "./canvas/canvasShareService";
import { CanvasExportFolderService } from "./canvas/canvasExportFolderService";
import {
  CanvasNetworkAccessService,
  registerCanvasNetworkAccessEvents,
} from "./canvas/canvasNetworkAccessService";
import { CanvasNetworkProxy } from "./canvas/canvasNetworkProxy";
import { registerCanvasExportFolderEvents } from "./canvas/canvasExportFolderEventStore";
import { createCanvasExportFilePort } from "./canvas/canvasExportFilePort";
import {
  CanvasExportEventStore,
  registerCanvasExportEvents,
} from "./canvas/canvasExportEventStore";
import { CanvasExportService } from "./canvas/canvasExportService";
import { canvasExportTargetBindings } from "./canvas/canvasExportTargets";
import {
  CANVAS_ACTION_RECEIPT_RECORDED,
  CANVAS_CREATED,
  CANVAS_REFRESH_RECEIPT_RECORDED,
  CANVAS_VERSION_APPENDED,
} from "./canvas/canvasEventStore";
import {
  CanvasPublicShareService,
  registerCanvasPublicShareEvents,
} from "./canvas/canvasPublicShareService";
import {
  createCanvasRouteHandler,
  resolveCanvasActiveContext,
  type CanvasActiveContext,
  type CanvasRouteDependencies,
} from "./canvasRoutes";
import { createThreadReadAuthority, type ThreadReadAuthority } from "./threadReadAuthority";
import { createFolderBrowseRouteHandler } from "./folderBrowseRoutes";
import { FolderBrowseService } from "./folderBrowseService";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "./clientPrincipal";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { makeConnectorAppSource } from "./connectorAppSource";
import { connectorAppPageDigest } from "./persistence/threadConnectorAppStore";

const directories: Array<string> = [];
afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

const windowCapability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000203");
const projectId = decodeProjectId("77777777-7777-4777-8777-777777777777");
const otherProjectId = decodeProjectId("88888888-8888-4888-8888-888888888888");
const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");
const threadId = "99999999-9999-4999-8999-999999999999";
const now = "2026-08-01T21:00:00.000Z";
const later = "2026-08-01T21:01:00.000Z";
const shareOwnerId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const remoteDeviceId = "16161616-1616-4161-8161-161616161616";

function createRevisionRoute(
  projection = new CanvasProjection(),
  options: {
    /** Seed the Canvas as owned by its thread, with no Project, and open the window on no Project. */
    readonly threadOwned?: boolean;
    readonly activeMode?: "chat" | "work";
    /** Handed the route's journal, for a test that reads what it recorded. */
    readonly journal?: (journal: Journal) => void;
    readonly findPublishedSnapshot?: Parameters<
      typeof createCanvasRouteHandler
    >[0]["findPublishedSnapshot"];
    readonly findConnectorApp?: Parameters<typeof createCanvasRouteHandler>[0]["findConnectorApp"];
    /** Blocks the seeded Canvas holds after its heading and diagram. */
    readonly extraBlocks?: ReadonlyArray<unknown>;
    /** Each reader's active Project and mode; every reader shares the window's by default. */
    readonly activeContextResolver?: CanvasRouteDependencies["activeContextResolver"];
    readonly threadReadAuthority?: ThreadReadAuthority;
    readonly resolveDesignSystem?: CanvasRouteDependencies["resolveDesignSystem"];
    /** Handed each page the link destination was asked to publish. */
    readonly publishedPages?: string[];
    readonly refreshCanvasExportTargets?: () => Promise<void>;
    readonly exportHome?: string;
    /** The secret the desktop's main process proves itself with; absent, no desktop is attached. */
    readonly desktopBridgeSecret?: string;
    /** Handed the route's network switch and every connection its proxy made. */
    readonly network?: (parts: {
      readonly access: CanvasNetworkAccessService;
      readonly connections: ReadonlyArray<{
        readonly url: string;
        readonly headers: Readonly<Record<string, string>>;
        readonly method?: "POST";
        readonly body?: string;
      }>;
      /** Moves the clock the network tokens age by. */
      readonly advance: (ms: number) => void;
    }) => void;
    readonly canvasExportService?: CanvasRouteDependencies["canvasExportService"];
    readonly resolveShareImages?: CanvasRouteDependencies["resolveShareImages"];
    readonly shareImages?: CanvasRouteDependencies["shareImages"];
    readonly canvasMapTileService?: CanvasRouteDependencies["canvasMapTileService"];
    /** Give the route the person's library, on the route's own journal. */
    readonly library?: true;
    /** What trusted, enabled skills offer beside the person's library. */
    readonly canvasSkillOffers?: CanvasRouteDependencies["canvasSkillOffers"];
  } = {},
) {
  const canvasProjectId = options.threadOwned === true ? null : projectId;
  const versionEnvelope = {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId,
    versionId: "22222222-2222-4222-8222-222222222222" as never,
    sequence: 1,
    definition: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Quarterly summary",
      provenance: {
        mode: "chat",
        hostId: "local" as never,
        projectId: canvasProjectId,
        threadId: threadId as never,
        actor: {
          kind: "local-user",
          actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as never,
        },
        providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
        modelId: "octant-test-model" as never,
        createdAt: now as never,
      },
      sourceManifest: [],
      blocks: [
        {
          blockId: "block-1" as never,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "heading",
          level: 1,
          text: "A bounded Canvas",
        },
        {
          blockId: "board-1" as never,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "diagram",
          nodes: [
            { nodeId: "api" as never, label: "API" },
            { nodeId: "db" as never, label: "Database" },
          ],
          edges: [{ edgeId: "api-db" as never, source: "api" as never, target: "db" as never }],
        },
        ...(options.extraBlocks ?? []),
      ],
    },
    createdBy: {
      kind: "local-user",
      actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as never,
    },
    createdAt: now as never,
  };
  seedProjection(projection, canvasProjectId, options.extraBlocks);
  const directory = mkdtempSync(join(tmpdir(), "octant-canvas-route-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const registry = registerCanvasLibraryEvents(
    registerCanvasOutsideContentEvents(
      registerCanvasExportEvents(
        registerCanvasNetworkAccessEvents(
          registerCanvasExportFolderEvents(
            registerCanvasChoiceAnswerEvents(
              registerCanvasCommentEvents(
                registerCanvasShareEvents(
                  registerCanvasPublicShareEvents(
                    registerCanvasSuggestionEvents(new EventRegistry()),
                  )
                    .register(CANVAS_CREATED, 1, CanvasCreated)
                    .register(CANVAS_VERSION_APPENDED, 1, CanvasVersionAppended)
                    .register(CANVAS_REFRESH_RECEIPT_RECORDED, 1, CanvasRefreshReceiptRecorded)
                    .register(CANVAS_ACTION_RECEIPT_RECORDED, 1, CanvasActionReceiptRecorded),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
  const projections = new ProjectionRegistry()
    .register(new AggregateHeadsProjection())
    .register(projection);
  const journal = new Journal({
    connection,
    registry,
    projections,
    clock: () => now as never,
  });
  options.journal?.(journal);
  const actor = Schema.decodeUnknownSync(EventActor)({
    kind: "local-user",
    actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  });
  let counter = 0;
  const eventStore = new CanvasEventStore({
    journal,
    uuid: () => {
      counter += 1;
      return `cccccccc-cccc-4ccc-8ccc-${counter.toString(16).padStart(12, "0")}`;
    },
    actor,
  });
  const canvasService = new CanvasService(
    {
      projection,
      eventStore,
      uuid: () => `dddddddd-dddd-4ddd-8ddd-${(counter += 1).toString(16).padStart(12, "0")}`,
      clock: () => later as never,
      suggestions: new CanvasSuggestionStore({
        journal,
        uuid: () => `adadadad-adad-4dad-8dad-${(counter += 1).toString(16).padStart(12, "0")}`,
        actor,
      }),
    },
    {
      authorize: () => true,
      ...(options.threadOwned === true ? { threadMayOwnCanvas: () => true } : {}),
    },
  );
  const canvasShareService = new CanvasShareService(
    {
      projection,
      eventStore: new CanvasShareEventStore({
        journal,
        uuid: () => `eeeeeeee-eeee-4eee-8eee-${(counter += 1).toString(16).padStart(12, "0")}`,
        actor,
      }),
      uuid: () => `ffffffff-ffff-4fff-8fff-${(counter += 1).toString(16).padStart(12, "0")}`,
      clock: () => later as never,
      hostId: "local",
      owner: { kind: "local-user", actorId: shareOwnerId },
    },
    { authorize: () => true },
  );
  eventStore.appendCreate({
    canvasId,
    version: versionEnvelope as never,
    occurredAt: now as never,
  });
  const canvasCommentService = new CanvasCommentService(
    {
      journal,
      projection,
      uuid: () => `abababab-abab-4bab-8bab-${(counter += 1).toString(16).padStart(12, "0")}`,
      actor,
    },
    { authorize: () => true },
  );
  const canvasChoiceAnswerService = new CanvasChoiceAnswerService(
    {
      journal,
      projection,
      uuid: () => `acacacac-acac-4cac-8cac-${(counter += 1).toString(16).padStart(12, "0")}`,
      actor,
      now: () => later as never,
    },
    { authorize: () => true },
  );
  const home = options.exportHome ?? directory;
  const browser = new FolderBrowseService({
    homeDir: home,
    bindingReceiptStore: {
      issue: () => {
        throw new Error("Export cannot bind a Project.");
      },
    },
    projectRootPort: {
      validate: async () => {
        throw new Error("Export cannot bind a Project.");
      },
    },
  });
  const canvasExportFolderService = new CanvasExportFolderService({
    journal,
    uuid: () => `cdcdcdcd-cdcd-4dcd-8dcd-${(counter += 1).toString(16).padStart(12, "0")}`,
    actor,
    clock: () => later as never,
    files: createCanvasExportFilePort(),
    home,
    standingOutsideApproval: false,
  });
  // The destinations as the host binds them: the chosen folder and
  // a link destination that needs no account, with its upload recorded.
  const publishedPages = options.publishedPages;
  const canvasExportService = new CanvasExportService({
    load: (id, versionId) => {
      const entry = projection.getById(id);
      const version =
        versionId === undefined
          ? entry?.currentVersion
          : entry?.versions.find((item) => item.versionId === versionId);
      return version === undefined
        ? undefined
        : {
            canvasId: version.canvasId,
            versionId: version.versionId,
            sequence: version.sequence,
            createdAt: version.createdAt,
            title: version.definition.title,
            blocks: version.definition.blocks,
            definition: version.definition,
          };
    },
    targets: (id) =>
      canvasExportTargetBindings(
        {
          folderAvailability: () =>
            canvasExportFolderService.availabilityFor(canvasProjectId ?? undefined),
          files: createCanvasExportFilePort(),
          newTempId: () => "temp",
          sharehtml: {
            pages: {
              createPage: async (html) => {
                publishedPages?.push(html);
                return {
                  kind: "created",
                  id: "2b6f0c1e-7d2a-4d5a-9b1c-4f2e8a9d3c71",
                  url: "https://k3x9q2a.sharehtml.org/",
                  manageUrl: "https://sharehtml.org/m/manage-key",
                };
              },
            },
          },
        },
        id,
      ),
    eventStore: new CanvasExportEventStore({
      journal,
      uuid: () => `acacacac-acac-4cac-8cac-${(counter += 1).toString(16).padStart(12, "0")}`,
    }),
    uuid: () => `adadadad-adad-4dad-8dad-${(counter += 1).toString(16).padStart(12, "0")}`,
    clock: () => later as never,
  });
  const networkConnections: Array<{
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly method?: "POST";
    readonly body?: string;
  }> = [];
  let networkTime = 1;
  const canvasNetworkAccess = new CanvasNetworkAccessService({
    journal,
    uuid: () => `acacacac-acac-4cac-8cac-${(counter += 1).toString(16).padStart(12, "0")}`,
    actor,
    clock: () => later as never,
    now: () => networkTime,
  });
  options.network?.({
    access: canvasNetworkAccess,
    connections: networkConnections,
    advance: (ms) => {
      networkTime += ms;
    },
  });
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability: windowCapability, now: 0 });
  const route = createCanvasRouteHandler({
    canvasProjection: projection,
    canvasService,
    canvasExportService,
    designRunTickets: new CanvasDesignRunTickets(() => 1),
    ...(options.desktopBridgeSecret === undefined
      ? {}
      : { desktopBridgeSecret: options.desktopBridgeSecret }),
    canvasNetwork: {
      access: canvasNetworkAccess,
      proxy: new CanvasNetworkProxy({
        reserved: () => ({ addresses: [], hosts: [] }),
        resolveAll: async () => ["93.184.216.34"],
        connect: async (url, connection) => {
          networkConnections.push({
            url: url.toString(),
            headers: connection.headers,
            ...(connection.method === "POST"
              ? { method: "POST" as const, body: new TextDecoder().decode(connection.body) }
              : {}),
          });
          const far = /\.(png|woff2|html)$/.exec(url.pathname)?.[1];
          return new Response("fetched for the page", {
            headers: {
              "content-type":
                far === "png"
                  ? "image/png"
                  : far === "woff2"
                    ? "font/woff2"
                    : far === "html"
                      ? "text/html"
                      : "text/plain",
              "set-cookie": "session=far",
            },
          });
        },
      }),
    },
    ...(options.findPublishedSnapshot === undefined
      ? {}
      : { findPublishedSnapshot: options.findPublishedSnapshot }),
    ...(options.findConnectorApp === undefined
      ? {}
      : { findConnectorApp: options.findConnectorApp }),
    ...(options.resolveShareImages === undefined
      ? {}
      : { resolveShareImages: options.resolveShareImages }),
    ...(options.shareImages === undefined ? {} : { shareImages: options.shareImages }),
    ...(options.resolveDesignSystem === undefined
      ? {}
      : { resolveDesignSystem: options.resolveDesignSystem }),
    ...(options.canvasExportService === undefined
      ? {}
      : { canvasExportService: options.canvasExportService }),
    ...(options.canvasMapTileService === undefined
      ? {}
      : { canvasMapTileService: options.canvasMapTileService }),
    ...(options.library === true
      ? {
          canvasLibrary: new CanvasLibraryService({
            journal,
            uuid: () => `e1e1e1e1-e1e1-4e1e-8e1e-${(counter += 1).toString(16).padStart(12, "0")}`,
            clock: () => later as never,
            actor,
          }),
          canvasCarriesOutsideContent: () => false,
        }
      : {}),
    ...(options.canvasSkillOffers === undefined
      ? {}
      : { canvasSkillOffers: options.canvasSkillOffers }),
    canvasShareService,
    canvasPublicShareService: new CanvasPublicShareService({
      journal,
      service: {
        create: async () => ({ kind: "unreachable" }),
        update: async () => ({ kind: "unreachable" }),
        revoke: async () => ({ kind: "unreachable" }),
      },
      secrets: undefined,
      uuid: () => `efefefef-efef-4fef-8fef-${(counter += 1).toString(16).padStart(12, "0")}`,
      clock: () => later as never,
      actor,
    }),
    ...(options.refreshCanvasExportTargets === undefined
      ? {}
      : { refreshCanvasExportTargets: options.refreshCanvasExportTargets }),
    canvasExportFolderService,
    resolveFolderCandidate: (id, input) =>
      browser.resolveCandidate(id, input, { requireOriginalPath: true }),
    canvasCommentService,
    canvasChoiceAnswerService,
    windowAuthorityStore: store,
    projects: {
      bootstrap: async () => ({
        active: [
          {
            id: projectId,
            name: "Chat Project",
            type: "chat",
            lifecycle: "active",
            pinned: false,
            rank: "0/1" as never,
            version: 1 as never,
            createdAt: now as never,
            updatedAt: now as never,
          },
        ],
        archived: [],
        availability: [],
        memory: [],
      }),
    },
    activeContextResolver:
      options.activeContextResolver ??
      (async () => ({
        mode: options.activeMode ?? "chat",
        projectId: options.threadOwned === true ? null : projectId,
      })),
    ...(options.threadReadAuthority === undefined
      ? {}
      : { threadReadAuthority: options.threadReadAuthority }),
    now: () => 1,
  });
  const folders = createFolderBrowseRouteHandler({
    service: browser,
    windowAuthorityStore: store,
    now: () => 1,
  });
  return async (request: Request) => (await route(request)) ?? folders(request);
}

function reviseBody(expectedSequence = 1) {
  return {
    schemaVersion: 1,
    kind: "canvas-revise",
    requestId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    canvasId: String(canvasId),
    expectedSequence,
    prompt: "Add a summary section",
    hostId: "local",
    mode: "chat",
    workspace: { kind: "chat-virtual", projectId: null },
    originThreadId: threadId,
    actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
    providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    modelId: "octant-revise-model",
    requestedAuthority: {
      filesystem: false,
      shell: false,
      git: false,
      network: false,
      tools: true,
      subagents: false,
      executionPolicy: "plan",
      permissionPersistence: "current-session",
    },
  };
}

function shareBody() {
  return {
    schemaVersion: 1,
    kind: "canvas-share-snapshot",
    snapshotId: "1a1a1a1a-1a1a-4a1a-8a1a-1a1a1a1a1a1a",
    exportId: "2b2b2b2b-2b2b-4b2b-8b2b-2b2b2b2b2b2b",
    canvasId: String(canvasId),
    versionId: "22222222-2222-4222-8222-222222222222",
    expectedSequence: 1,
    hostId: "local",
    projectId: String(projectId),
    audience: {
      ownerActorId: shareOwnerId,
      principals: [
        { label: "This device", principalKind: "local-user", principalId: shareOwnerId },
      ],
    },
    expiresAt: "2026-08-02T21:00:00.000Z",
    refreshPolicy: "manual-only",
    consent: {
      acknowledgedAuthenticatedSnapshot: true,
      acknowledgedOwnerVisibleAudience: true,
      acknowledgedAt: later,
      acknowledgedBy: { kind: "local-user", actorId: shareOwnerId },
    },
  };
}

function revokeBody() {
  return {
    schemaVersion: 1,
    kind: "canvas-share-snapshot-revoke",
    snapshotId: "1a1a1a1a-1a1a-4a1a-8a1a-1a1a1a1a1a1a",
    canvasId: String(canvasId),
    hostId: "local",
    projectId: String(projectId),
    actor: { kind: "local-user", actorId: shareOwnerId },
    revokedAt: "2026-08-01T21:02:00.000Z",
  };
}

function accessBody() {
  return {
    schemaVersion: 1,
    kind: "canvas-share-access",
    snapshotId: "1a1a1a1a-1a1a-4a1a-8a1a-1a1a1a1a1a1a",
    canvasId: String(canvasId),
    hostId: "local",
    projectId: String(projectId),
  };
}

function createBody() {
  return {
    schemaVersion: 1,
    kind: "canvas-create",
    requestId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    intent: "prompt",
    hostId: "local",
    mode: "chat",
    workspace: { kind: "chat-virtual", projectId: String(projectId) },
    originThreadId: threadId,
    title: "Created canvas",
    prompt: "Summarize the current thread.",
    sourceManifest: [],
    requestedAuthority: {
      filesystem: false,
      shell: false,
      git: false,
      network: false,
      tools: true,
      subagents: false,
      executionPolicy: "plan",
      permissionPersistence: "current-session",
    },
  };
}

function refreshBody() {
  return {
    schemaVersion: 1,
    kind: "canvas-refresh",
    requestId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    canvasId: String(canvasId),
    recipe: {
      schemaVersion: 1,
      kind: "canvas-refresh-recipe",
      recipeId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      canvasId: String(canvasId),
      hostId: "local",
      mode: "chat",
      workspace: { kind: "chat-virtual", projectId: null },
      originThreadId: threadId,
      providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      modelId: "octant-test-model",
      parameters: [{ key: "range", value: "opaque:current" }],
      sourceManifest: [],
    },
    expectedSequence: 1,
    hostId: "local",
    mode: "chat",
    workspace: { kind: "chat-virtual", projectId: null },
    originThreadId: threadId,
    actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
    providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    modelId: "octant-test-model",
    requestedAuthority: {
      filesystem: false,
      shell: false,
      git: false,
      network: false,
      tools: true,
      subagents: false,
      executionPolicy: "plan",
      permissionPersistence: "current-session",
    },
  };
}

function actionBody(command: unknown, overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    kind: "canvas-action",
    requestId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    canvasId: String(canvasId),
    block: {
      blockId: "action-1",
      schemaVersion: 1,
      kind: "action",
      label: "Do a thing",
      command,
    },
    expectedSequence: 1,
    hostId: "local",
    mode: "chat",
    workspace: { kind: "chat-virtual", projectId: null },
    originThreadId: threadId,
    actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
    providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    modelId: "octant-test-model",
    requestedAuthority: {
      filesystem: false,
      shell: false,
      git: false,
      network: false,
      tools: true,
      subagents: false,
      executionPolicy: "plan",
      permissionPersistence: "current-session",
    },
    approval: { kind: "not-required" },
    ...overrides,
  };
}

function bootstrapFor(project: typeof projectId): ShellBootstrap {
  const workspace = {
    ...defaultWindowWorkspace(windowId),
    activeMode: "chat" as const,
    contextByMode: {
      chat: {
        host: "local" as never,
        mode: "chat" as const,
        projectId: project,
        boundRoot: null,
      },
      work: defaultWindowWorkspace(windowId).contextByMode.work,
      code: defaultWindowWorkspace(windowId).contextByMode.code,
    },
  };
  return {
    settings: defaultShellSettings(),
    workspace,
    availableSurfaces: { chat: [], work: [], code: [] },
    connectionStatus: "connected",
    settingsVersion: 0 as never,
    workspaceVersion: 0 as never,
    environmentPresentation: {
      byTab: [],
      byMode: defaultShellSettings().environmentPresentationByMode,
    },
    presentationVersion: 0 as never,
  };
}

function seedProjection(
  projection: CanvasProjection,
  canvasProjectId: typeof projectId | null = projectId,
  extraBlocks: ReadonlyArray<unknown> = [],
) {
  projection.applyCreated({
    canvasId,
    version: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId,
      versionId: "22222222-2222-4222-8222-222222222222" as never,
      sequence: 1,
      definition: {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        title: "Quarterly summary",
        provenance: {
          mode: "chat",
          hostId: "local" as never,
          projectId: canvasProjectId,
          threadId: threadId as never,
          actor: {
            kind: "local-user",
            actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as never,
          },
          providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
          modelId: "octant-test-model" as never,
          createdAt: now as never,
        },
        sourceManifest: [],
        blocks: [
          {
            blockId: "block-1" as never,
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "heading",
            level: 1,
            text: "A bounded Canvas",
          },
          {
            blockId: "board-1" as never,
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "diagram",
            nodes: [
              { nodeId: "api" as never, label: "API" },
              { nodeId: "db" as never, label: "Database" },
            ],
            edges: [{ edgeId: "api-db" as never, source: "api" as never, target: "db" as never }],
          },
          ...(extraBlocks as ReadonlyArray<never>),
        ],
      },
      createdBy: {
        kind: "local-user",
        actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as never,
      },
      createdAt: now as never,
    },
  });
}

describe("resolveCanvasActiveContext", () => {
  it("reads the active mode Project binding and admits split-pane Projects while refusing unadmitted ones", () => {
    const context = resolveCanvasActiveContext(bootstrapFor(projectId));
    expect(context.mode).toBe("chat");
    expect(context.projectId).toBe(projectId);
    expect(context.admitsProject?.(projectId)).toBe(true);
    expect(context.admitsProject?.(otherProjectId)).toBe(false);

    const thirdProjectId = decodeProjectId("66666666-6666-4666-8666-666666666666");
    const base = bootstrapFor(projectId);
    const leadPane = base.workspace.layouts.chat;
    if (leadPane.kind !== "pane") throw new Error("expected single pane");
    const splitPaneId = "00000000-0000-4000-8000-000000000902" as never;
    const splitBootstrap: ShellBootstrap = {
      ...base,
      workspace: {
        ...base.workspace,
        activePaneIds: { ...base.workspace.activePaneIds, chat: splitPaneId },
        layouts: {
          ...base.workspace.layouts,
          chat: {
            kind: "split",
            nodeId: "00000000-0000-4000-8000-000000000901" as never,
            orientation: "horizontal",
            ratio: 0.5,
            first: leadPane,
            second: {
              kind: "pane",
              nodeId: "00000000-0000-4000-8000-000000000904" as never,
              paneId: splitPaneId,
              surface: {
                kind: "chat-thread",
                id: "00000000-0000-4000-8000-000000000903" as never,
                mode: "chat",
                title: "Second project thread",
                threadId: threadId as never,
              },
              context: {
                host: "local" as never,
                mode: "chat",
                projectId: otherProjectId,
                boundRoot: null,
              },
            },
          },
        },
      },
    };
    const splitContext = resolveCanvasActiveContext(splitBootstrap);
    expect(splitContext.mode).toBe("chat");
    // Active pane's own Project becomes activeContext.projectId.
    expect(splitContext.projectId).toBe(otherProjectId);
    // Both the lead Project and the split-pane Project are admitted; an unrelated Project is not.
    expect(splitContext.admitsProject?.(projectId)).toBe(true);
    expect(splitContext.admitsProject?.(otherProjectId)).toBe(true);
    expect(splitContext.admitsProject?.(thirdProjectId)).toBe(false);
  });

  it("allows Canvas inventory, get, and thread reference cards for a second Project admitted in a split pane", async () => {
    const thirdProjectId = decodeProjectId("66666666-6666-4666-8666-666666666666");
    const secondCanvasId = decodeCanvasId("12121212-1212-4121-8121-121212121212");
    const thirdCanvasId = decodeCanvasId("13131313-1313-4131-8131-131313131313");
    const projection = new CanvasProjection();
    seedProjection(projection, projectId);
    const seedExtra = (
      targetCanvasId: typeof canvasId,
      targetProjectId: typeof projectId,
      title: string,
    ) => {
      projection.applyCreated({
        canvasId: targetCanvasId,
        version: {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          canvasId: targetCanvasId,
          versionId: "23232323-2323-4232-8232-232323232323" as never,
          sequence: 1,
          definition: {
            schemaVersion: CANVAS_SCHEMA_VERSION,
            title,
            provenance: {
              mode: "chat",
              hostId: "local" as never,
              projectId: targetProjectId,
              threadId: threadId as never,
              actor: {
                kind: "local-user",
                actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as never,
              },
              providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
              modelId: "octant-test-model" as never,
              createdAt: now as never,
            },
            sourceManifest: [],
            blocks: [
              {
                blockId: "heading" as never,
                schemaVersion: CANVAS_SCHEMA_VERSION,
                kind: "heading",
                level: 1,
                text: title,
              },
            ],
          },
          createdBy: {
            kind: "local-user",
            actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as never,
          },
          createdAt: now as never,
        },
      });
    };
    seedExtra(secondCanvasId, otherProjectId, "Split pane canvas");
    seedExtra(thirdCanvasId, thirdProjectId, "Unadmitted canvas");
    const base = bootstrapFor(projectId);
    const leadPane = base.workspace.layouts.chat;
    if (leadPane.kind !== "pane") throw new Error("expected single pane");
    // Lead pane remains focused (projectId), while second split pane admits otherProjectId.
    const splitBootstrap: ShellBootstrap = {
      ...base,
      workspace: {
        ...base.workspace,
        layouts: {
          ...base.workspace.layouts,
          chat: {
            kind: "split",
            nodeId: "00000000-0000-4000-8000-000000000901" as never,
            orientation: "horizontal",
            ratio: 0.5,
            first: leadPane,
            second: {
              kind: "pane",
              nodeId: "00000000-0000-4000-8000-000000000904" as never,
              paneId: "00000000-0000-4000-8000-000000000902" as never,
              surface: {
                kind: "chat-thread",
                id: "00000000-0000-4000-8000-000000000903" as never,
                mode: "chat",
                title: "Second project thread",
                threadId: threadId as never,
              },
              context: {
                host: "local" as never,
                mode: "chat",
                projectId: otherProjectId,
                boundRoot: null,
              },
            },
          },
        },
      },
    };
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability: windowCapability, now: 0 });
    const canvasService = new CanvasService(
      {
        projection,
        eventStore: {
          appendVersion: () => {
            throw new Error("not used");
          },
        } as never,
        uuid: () => "ffffffff-ffff-4fff-8fff-ffffffffffff",
        clock: () => later as never,
      },
      {
        authorize: (entry, context, project) =>
          project !== undefined &&
          String(entry.currentVersion.definition.provenance.projectId) ===
            String(context.projectId),
      },
    );
    const route = createCanvasRouteHandler({
      canvasProjection: projection,
      canvasService,
      windowAuthorityStore: store,
      projects: {
        bootstrap: async () => ({
          active: [
            {
              id: projectId,
              name: "Lead Chat Project",
              type: "chat",
              lifecycle: "active",
              pinned: false,
              rank: "0/1" as never,
              version: 1 as never,
              createdAt: now as never,
              updatedAt: now as never,
            },
            {
              id: otherProjectId,
              name: "Split Chat Project",
              type: "chat",
              lifecycle: "active",
              pinned: false,
              rank: "1/1" as never,
              version: 1 as never,
              createdAt: now as never,
              updatedAt: now as never,
            },
            {
              id: thirdProjectId,
              name: "Unadmitted Chat Project",
              type: "chat",
              lifecycle: "active",
              pinned: false,
              rank: "2/1" as never,
              version: 1 as never,
              createdAt: now as never,
              updatedAt: now as never,
            },
          ],
          archived: [],
          availability: [],
          memory: [],
        }),
      },
      activeContextResolver: async () => resolveCanvasActiveContext(splitBootstrap),
      now: () => 1,
    });

    const splitInventory = await route(
      new Request(`http://127.0.0.1/api/canvas/inventory?projectId=${String(otherProjectId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    expect(splitInventory?.status).toBe(200);
    const list = decodeCanvasInventoryList(await splitInventory?.json());
    expect(list.entries.map((entry) => entry.canvasId)).toEqual([secondCanvasId]);

    const splitGet = await route(
      new Request(`http://127.0.0.1/api/canvas/get?canvasId=${String(secondCanvasId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    expect(splitGet?.status).toBe(200);
    expect((await splitGet?.json()) as { kind: string }).toMatchObject({ kind: "ready" });

    const splitCards = await route(
      new Request(
        `http://127.0.0.1/api/canvas/thread-reference-cards?mode=chat&threadId=${threadId}&projectId=${String(otherProjectId)}`,
        {
          method: "GET",
          headers: { "x-octant-window-capability": windowCapability },
        },
      ),
    );
    expect(splitCards?.status).toBe(200);
    expect(decodeCanvasThreadReferenceCardsOutcome(await splitCards?.json()).cards).toHaveLength(1);

    // A third Project not shown in any pane remains refused (empty inventory + unauthorized get).
    const unadmittedInventory = await route(
      new Request(`http://127.0.0.1/api/canvas/inventory?projectId=${String(thirdProjectId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    expect(unadmittedInventory?.status).toBe(200);
    expect(decodeCanvasInventoryList(await unadmittedInventory?.json()).entries).toEqual([]);

    const unadmittedGet = await route(
      new Request(`http://127.0.0.1/api/canvas/get?canvasId=${String(thirdCanvasId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    expect(unadmittedGet?.status).toBe(200);
    expect((await unadmittedGet?.json()) as { kind: string }).toMatchObject({
      kind: "unauthorized",
    });
  });
});

describe("canvas routes", () => {
  it("lists inventory for the active Project and fails closed cross-Project", async () => {
    const projection = new CanvasProjection();
    seedProjection(projection);
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability: windowCapability, now: 0 });
    const canvasService = new CanvasService(
      {
        projection,
        eventStore: {
          appendVersion: () => {
            throw new Error("not used");
          },
        } as never,
        uuid: () => "ffffffff-ffff-4fff-8fff-ffffffffffff",
        clock: () => later as never,
      },
      { authorize: () => true },
    );
    const route = createCanvasRouteHandler({
      canvasProjection: projection,
      canvasService,
      windowAuthorityStore: store,
      projects: {
        bootstrap: async () => ({
          active: [
            {
              id: projectId,
              name: "Chat Project",
              type: "chat",
              lifecycle: "active",
              pinned: false,
              rank: "0/1" as never,
              version: 1 as never,
              createdAt: now as never,
              updatedAt: now as never,
            },
          ],
          archived: [],
          availability: [],
          memory: [],
        }),
      },
      activeContextResolver: async () =>
        ({ mode: "chat", projectId }) satisfies CanvasActiveContext,
      now: () => 1,
    });

    const inventory = await route(
      new Request(`http://127.0.0.1/api/canvas/inventory?projectId=${String(projectId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    expect(inventory?.status).toBe(200);
    const listed = decodeCanvasInventoryList(JSON.parse(await inventory!.text()));
    expect(listed.entries.map((entry) => entry.title)).toEqual(["Quarterly summary"]);

    const denied = await route(
      new Request(`http://127.0.0.1/api/canvas/inventory?projectId=${String(otherProjectId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    const deniedList = decodeCanvasInventoryList(JSON.parse(await denied!.text()));
    expect(deniedList.entries).toEqual([]);
  });

  it("returns ready get-by-id with the host-resolved workspace scope", async () => {
    const projection = new CanvasProjection();
    seedProjection(projection);
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability: windowCapability, now: 0 });
    const canvasService = new CanvasService(
      {
        projection,
        eventStore: {
          appendVersion: () => {
            throw new Error("not used");
          },
        } as never,
        uuid: () => "ffffffff-ffff-4fff-8fff-ffffffffffff",
        clock: () => later as never,
      },
      {
        authorize: () => true,
        resolveWorkspace: () => ({ kind: "chat-virtual", projectId: null }),
      },
    );
    const route = createCanvasRouteHandler({
      canvasProjection: projection,
      canvasService,
      windowAuthorityStore: store,
      projects: {
        bootstrap: async () => ({
          active: [
            {
              id: projectId,
              name: "Chat Project",
              type: "chat",
              lifecycle: "active",
              pinned: false,
              rank: "0/1" as never,
              version: 1 as never,
              createdAt: now as never,
              updatedAt: now as never,
            },
          ],
          archived: [],
          availability: [],
          memory: [],
        }),
      },
      activeContextResolver: async () => ({ mode: "chat", projectId }),
      now: () => 1,
    });
    const response = await route(
      new Request(`http://127.0.0.1/api/canvas/get?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    expect(response?.status).toBe(200);
    const body = JSON.parse(await response!.text());
    expect(body.kind).toBe("ready");
    expect(body.version.definition.title).toBe("Quarterly summary");
    // The scope crosses the wire through the strict outcome schema, so a
    // client can echo it on a mutation instead of inferring one.
    expect(body.workspace).toEqual({ kind: "chat-virtual", projectId: null });
  });

  it("hands an authorized window its Canvas as one HTML file with its images and its JSX as script, and another Project's window nothing", async () => {
    // Nothing in this file has loaded the JSX transform yet, so the file is
    // drawn by a server that has not.
    expect(transformCanvasJsx("<b />").ok).toBe(false);
    const projection = new CanvasProjection();
    seedProjection(projection);
    const current = projection.getById(canvasId)?.currentVersion;
    if (current === undefined) throw new Error("expected a seeded Canvas");
    const versionId = "33333333-3333-4333-8333-333333333333";
    projection.applyVersionAppended({
      canvasId,
      version: {
        ...current,
        versionId: versionId as never,
        sequence: 2,
        definition: {
          ...current.definition,
          blocks: [
            ...current.definition.blocks,
            {
              blockId: "phone" as never,
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "design",
              title: "Onboarding",
              size: "phone",
              assets: [
                {
                  assetId: "hero" as never,
                  source: {
                    kind: "generated-image",
                    imageId: "44444444-4444-4444-8444-444444444444" as never,
                  },
                },
              ],
              frames: [
                {
                  frameId: "home" as never,
                  title: "Home",
                  html: '<img src="octant-asset:hero" alt="">',
                },
              ],
            },
            {
              blockId: "counter" as never,
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "design",
              title: "Counter",
              size: "phone",
              runsScript: true,
              libraries: ["react"],
              frames: [
                {
                  frameId: "start" as never,
                  title: "Start",
                  html: '<div id="root"></div><script type="text/jsx">ReactDOM.createRoot(document.getElementById("root")).render(<b>Hi</b>);</script>',
                },
              ],
            },
          ],
        },
      },
    });
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability: windowCapability, now: 0 });
    const canvasService = new CanvasService(
      {
        projection,
        eventStore: {
          appendVersion: () => {
            throw new Error("not used");
          },
        } as never,
        uuid: () => "ffffffff-ffff-4fff-8fff-ffffffffffff",
        clock: () => later as never,
      },
      {
        authorize: () => true,
        resolveWorkspace: () => ({ kind: "chat-virtual", projectId: null }),
      },
    );
    const resolveDesignAssets = vi.fn(async () => [
      {
        assetId: "hero" as never,
        status: "resolved" as const,
        mediaType: "image/png" as const,
        data: "iVBORw0KGgo=",
      },
    ]);
    let active = projectId;
    const slidePicture = vi.fn(async () => ({
      kind: "drawn" as const,
      png: Uint8Array.of(137, 80, 78, 71),
      position: 2,
    }));
    const route = createCanvasRouteHandler({
      canvasProjection: projection,
      canvasService,
      windowAuthorityStore: store,
      resolveDesignAssets,
      canvasExportService: { slidePicture } as never,
      projects: {
        bootstrap: async () => ({
          active: [
            {
              id: projectId,
              name: "Chat Project",
              type: "chat",
              lifecycle: "active",
              pinned: false,
              rank: "0/1" as never,
              version: 1 as never,
              createdAt: now as never,
              updatedAt: now as never,
            },
          ],
          archived: [],
          availability: [],
          memory: [],
        }),
      },
      activeContextResolver: async () => ({ mode: "chat", projectId: active }),
      now: () => 1,
    });
    const ask = async (body: unknown) => {
      const response = await route(
        new Request("http://127.0.0.1/api/canvas/html-file", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": windowCapability,
          },
          body: JSON.stringify(body),
        }),
      );
      return { status: response?.status, body: JSON.parse((await response?.text()) ?? "{}") };
    };
    const request = {
      schemaVersion: 1,
      kind: "canvas-html-file",
      canvasId: String(canvasId),
      versionId,
    };

    const ready = await ask(request);
    expect(ready.status).toBe(200);
    expect(ready.body).toMatchObject({
      kind: "ready",
      canvasId: String(canvasId),
      versionId,
      fileName: "Quarterly summary.html",
      writesDesignMarkup: true,
      imagesLeftOut: 0,
    });
    const html: string = ready.body.html;
    expect(html).toContain("<h1>Quarterly summary</h1>");
    expect(html).toContain('sandbox=""');
    expect(html).toContain("data:image/png;base64,iVBORw0KGgo=");
    // The running design's JSX is written as script, not as a page that
    // throws because the transform had not loaded.
    expect(html).toContain("React.createElement(");
    expect(html).not.toContain("text/jsx");
    expect(html).not.toContain("has not loaded");
    // The file is the reader's; none of the host's identities travel in it.
    for (const leak of [
      String(projectId),
      threadId,
      String(canvasId),
      versionId,
      "octant-asset:",
    ]) {
      expect(html).not.toContain(leak);
    }
    expect(resolveDesignAssets).toHaveBeenCalledWith(
      expect.objectContaining({ blockId: "phone" }),
      expect.objectContaining({ mode: "chat", projectId, threadId }),
      { canvasId, versionId, marks: "labelled" },
    );

    // One slide as a picture goes through the same read check, drawn by the
    // host's browser and sent back to the window that asked.
    const slide = { deckBlockId: "deck", slideId: "b" };
    expect((await ask({ ...request, form: "slide-png", slide })).body).toMatchObject({
      kind: "ready-binary",
      versionId,
      fileName: "Quarterly summary-slide-2.png",
      mimeType: "image/png",
      base64: "iVBORw==",
    });
    expect(slidePicture).toHaveBeenCalledWith({
      canvasId,
      versionId,
      deckBlockId: "deck",
      slideId: "b",
      frameTheme: undefined,
    });
    // A slide is named with that form, and the form names a slide.
    expect((await ask({ ...request, slide })).body).toMatchObject({
      kind: "refused",
      code: "malformed",
    });
    expect((await ask({ ...request, form: "slide-png" })).body).toMatchObject({
      kind: "refused",
      code: "malformed",
    });

    // A request the contract does not admit is refused as a value.
    expect((await ask({ ...request, path: "/etc/hosts" })).body).toMatchObject({
      kind: "refused",
      code: "malformed",
    });

    // A window looking at another Project is told nothing and resolves nothing.
    resolveDesignAssets.mockClear();
    slidePicture.mockClear();
    active = otherProjectId;
    expect((await ask(request)).body).toMatchObject({ kind: "refused", code: "unauthorized" });
    expect(resolveDesignAssets).not.toHaveBeenCalled();
    expect((await ask({ ...request, form: "slide-png", slide })).body).toMatchObject({
      kind: "refused",
      code: "unauthorized",
    });
    expect(slidePicture).not.toHaveBeenCalled();

    // A request without the window credential is refused before anything is read.
    const anonymous = await route(
      new Request("http://127.0.0.1/api/canvas/html-file", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request),
      }),
    );
    expect(anonymous?.status).toBe(401);
  });

  it("resolves a design's images for an authorized window from the version's own provenance, and nothing for another Project", async () => {
    const projection = new CanvasProjection();
    seedProjection(projection);
    const current = projection.getById(canvasId)?.currentVersion;
    if (current === undefined) throw new Error("expected a seeded Canvas");
    const versionId = "33333333-3333-4333-8333-333333333333";
    projection.applyVersionAppended({
      canvasId,
      version: {
        ...current,
        versionId: versionId as never,
        sequence: 2,
        definition: {
          ...current.definition,
          blocks: [
            {
              blockId: "phone" as never,
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "design",
              title: "Onboarding",
              size: "phone",
              assets: [
                {
                  assetId: "hero" as never,
                  source: {
                    kind: "generated-image",
                    imageId: "44444444-4444-4444-8444-444444444444" as never,
                  },
                },
              ],
              frames: [
                {
                  frameId: "home" as never,
                  title: "Home",
                  html: '<img src="octant-asset:hero" alt="">',
                },
              ],
            },
            {
              blockId: "cover" as never,
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "image",
              generatedImageId: "55555555-5555-4555-8555-555555555555" as never,
              alt: "A lighthouse at dusk",
            },
          ],
        },
      },
    });
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability: windowCapability, now: 0 });
    const canvasService = new CanvasService(
      {
        projection,
        eventStore: {
          appendVersion: () => {
            throw new Error("not used");
          },
        } as never,
        uuid: () => "ffffffff-ffff-4fff-8fff-ffffffffffff",
        clock: () => later as never,
      },
      {
        authorize: () => true,
        resolveWorkspace: () => ({ kind: "chat-virtual", projectId: null }),
      },
    );
    const resolveDesignAssets = vi.fn(async () => [
      {
        assetId: "hero" as never,
        status: "resolved" as const,
        mediaType: "image/png" as const,
        data: "iVBORw0KGgo=",
      },
    ]);
    let active = projectId;
    const route = createCanvasRouteHandler({
      canvasProjection: projection,
      canvasService,
      windowAuthorityStore: store,
      resolveDesignAssets,
      projects: {
        bootstrap: async () => ({
          active: [
            {
              id: projectId,
              name: "Chat Project",
              type: "chat",
              lifecycle: "active",
              pinned: false,
              rank: "0/1" as never,
              version: 1 as never,
              createdAt: now as never,
              updatedAt: now as never,
            },
          ],
          archived: [],
          availability: [],
          memory: [],
        }),
      },
      activeContextResolver: async () => ({ mode: "chat", projectId: active }),
      now: () => 1,
    });
    const ask = async (query: string) => {
      const response = await route(
        new Request(`http://127.0.0.1/api/canvas/design-assets?${query}`, {
          method: "GET",
          headers: { "x-octant-window-capability": windowCapability },
        }),
      );
      return { status: response?.status, body: JSON.parse((await response?.text()) ?? "{}") };
    };
    const query = `canvasId=${String(canvasId)}&versionId=${versionId}&blockId=phone`;

    const ready = await ask(query);
    expect(ready.status).toBe(200);
    expect(ready.body).toEqual({
      kind: "ready",
      canvasId: String(canvasId),
      versionId,
      blockId: "phone",
      assets: [
        { assetId: "hero", status: "resolved", mediaType: "image/png", data: "iVBORw0KGgo=" },
      ],
    });
    expect(resolveDesignAssets).toHaveBeenCalledWith(
      expect.objectContaining({ blockId: "phone" }),
      expect.objectContaining({ mode: "chat", projectId, threadId }),
      { canvasId, versionId, legacyClient: true },
    );

    // An image block that draws a generated image is read as that one image,
    // under the same version provenance.
    resolveDesignAssets.mockClear();
    expect(
      (await ask(`canvasId=${String(canvasId)}&versionId=${versionId}&blockId=cover`)).body,
    ).toMatchObject({ kind: "ready", blockId: "cover" });
    expect(resolveDesignAssets).toHaveBeenCalledWith(
      {
        blockId: "cover",
        assets: [
          {
            assetId: "image",
            source: { kind: "generated-image", imageId: "55555555-5555-4555-8555-555555555555" },
          },
        ],
      },
      expect.objectContaining({ mode: "chat", projectId, threadId }),
      { canvasId, versionId, legacyClient: true },
    );

    // A block that is not a design, and a request that names more than it should.
    expect(
      (await ask(`canvasId=${String(canvasId)}&versionId=${versionId}&blockId=nope`)).body,
    ).toMatchObject({ kind: "unavailable" });
    expect((await ask(`${query}&path=/etc/hosts`)).status).toBe(400);
    expect((await ask(`${query}&marks=invalid`)).status).toBe(400);
    expect((await ask(`${query}&marks=labelled&marks=recorded`)).status).toBe(400);

    // A window looking at another Project is told nothing and resolves nothing.
    resolveDesignAssets.mockClear();
    active = otherProjectId;
    expect((await ask(query)).body).toEqual({ kind: "unauthorized", canvasId: String(canvasId) });
    expect(resolveDesignAssets).not.toHaveBeenCalled();
  });

  it("serves the faces a Canvas's look declares to a window that may read it, and nothing to another Project", async () => {
    const projection = new CanvasProjection();
    seedProjection(projection);
    const current = projection.getById(canvasId)?.currentVersion;
    if (current === undefined) throw new Error("expected a seeded Canvas");
    const versionId = "33333333-3333-4333-8333-333333333333";
    const fonts = [
      { family: "Source Serif 4", source: { kind: "google-font" as const } },
      {
        family: "House Sans",
        source: { kind: "project-file" as const, path: "fonts/house.woff2" },
      },
    ];
    projection.applyVersionAppended({
      canvasId,
      version: {
        ...current,
        versionId: versionId as never,
        sequence: 2,
        definition: {
          ...current.definition,
          designSystem: {
            name: "House",
            brand: { "color-scheme": "light", "font-heading": "'Source Serif 4', serif" },
            fonts,
          },
        },
      },
    });
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability: windowCapability, now: 0 });
    const canvasService = new CanvasService(
      {
        projection,
        eventStore: {
          appendVersion: () => {
            throw new Error("not used");
          },
        } as never,
        uuid: () => "ffffffff-ffff-4fff-8fff-ffffffffffff",
        clock: () => later as never,
      },
      {
        authorize: () => true,
        resolveWorkspace: () => ({ kind: "chat-virtual", projectId: null }),
      },
    );
    const face = {
      family: "Source Serif 4",
      status: "resolved" as const,
      weight: "400",
      style: "normal" as const,
      mediaType: "font/woff2" as const,
      data: "d09GMgABAAAAAA==",
    };
    const resolveDesignFonts = vi.fn(async () => [face]);
    let active = projectId;
    const route = createCanvasRouteHandler({
      canvasProjection: projection,
      canvasService,
      windowAuthorityStore: store,
      resolveDesignFonts,
      projects: {
        bootstrap: async () => ({
          active: [
            {
              id: projectId,
              name: "Chat Project",
              type: "chat",
              lifecycle: "active",
              pinned: false,
              rank: "0/1" as never,
              version: 1 as never,
              createdAt: now as never,
              updatedAt: now as never,
            },
          ],
          archived: [],
          availability: [],
          memory: [],
        }),
      },
      activeContextResolver: async () => ({ mode: "chat", projectId: active }),
      now: () => 1,
    });
    const ask = async (query: string, headers: Record<string, string> = {}) => {
      const response = await route(
        new Request(`http://127.0.0.1/api/canvas/look-fonts?${query}`, {
          method: "GET",
          headers: { "x-octant-window-capability": windowCapability, ...headers },
        }),
      );
      return { status: response?.status, body: JSON.parse((await response?.text()) ?? "{}") };
    };
    const query = `canvasId=${String(canvasId)}&versionId=${versionId}`;

    expect(await ask(query)).toEqual({
      status: 200,
      body: { kind: "ready", canvasId: String(canvasId), versionId, resolvedFonts: [face] },
    });
    expect(resolveDesignFonts).toHaveBeenCalledWith(
      { fonts },
      expect.objectContaining({ mode: "chat", projectId, threadId }),
    );
    // A request that names more than the version is refused.
    expect((await ask(`${query}&blockId=cover`)).status).toBe(400);
    expect((await ask(`canvasId=${String(canvasId)}`)).status).toBe(400);
    // Without a window's capability the route answers nothing.
    const anonymous = await route(
      new Request(`http://127.0.0.1/api/canvas/look-fonts?${query}`, { method: "GET" }),
    );
    expect(anonymous?.status).toBe(401);

    // A window looking at another Project is told nothing and resolves nothing.
    resolveDesignFonts.mockClear();
    active = otherProjectId;
    expect((await ask(query)).body).toEqual({ kind: "unauthorized", canvasId: String(canvasId) });
    expect(resolveDesignFonts).not.toHaveBeenCalled();
  });

  it("bounds combined design-assets image and font JSON payload below the 8 MiB remote gateway cap", async () => {
    const projection = new CanvasProjection();
    seedProjection(projection);
    const current = projection.getById(canvasId)?.currentVersion;
    if (current === undefined) throw new Error("expected a seeded Canvas");
    const versionId = "33333333-3333-4333-8333-333333333333";
    projection.applyVersionAppended({
      canvasId,
      version: {
        ...current,
        versionId: versionId as never,
        sequence: 2,
        definition: {
          ...current.definition,
          blocks: [
            {
              blockId: "heavy" as never,
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "design",
              title: "Heavy",
              size: "desktop",
              assets: [
                {
                  assetId: "img-a" as never,
                  source: {
                    kind: "generated-image",
                    imageId: "55555555-5555-4555-8555-555555555555" as never,
                  },
                },
                {
                  assetId: "img-b" as never,
                  source: {
                    kind: "generated-image",
                    imageId: "55555555-5555-4555-8555-555555555556" as never,
                  },
                },
              ],
              fonts: [
                { family: "Fraunces", source: { kind: "google-font" } },
                { family: "Plus Jakarta Sans", source: { kind: "google-font" } },
                { family: "Small Face", source: { kind: "google-font" } },
              ],
              frames: [{ frameId: "home" as never, title: "Home", html: "<p>Heavy</p>" }],
            },
          ],
        },
      },
    });
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability: windowCapability, now: 0 });
    const canvasService = new CanvasService(
      {
        projection,
        eventStore: {
          appendVersion: () => {
            throw new Error("not used");
          },
        } as never,
        uuid: () => "ffffffff-ffff-4fff-8fff-ffffffffffff",
        clock: () => later as never,
      },
      {
        authorize: () => true,
        resolveWorkspace: () => ({ kind: "chat-virtual", projectId: null }),
      },
    );
    const largeImageA = "A".repeat(3_900_000);
    const largeImageB = "B".repeat(2_900_000);
    const largeFontData = "C".repeat(660_000);
    const smallFontData = "d09GMgABAAAAAA==";
    const route = createCanvasRouteHandler({
      canvasProjection: projection,
      canvasService,
      windowAuthorityStore: store,
      resolveDesignAssets: async () => [
        {
          assetId: "img-a" as never,
          status: "resolved",
          mediaType: "image/png",
          data: largeImageA,
        },
        {
          assetId: "img-b" as never,
          status: "resolved",
          mediaType: "image/png",
          data: largeImageB,
        },
      ],
      resolveDesignFonts: async () => [
        {
          family: "Fraunces",
          status: "resolved",
          weight: "400",
          style: "normal",
          mediaType: "font/woff2",
          data: largeFontData,
        },
        {
          family: "Fraunces",
          status: "resolved",
          weight: "700",
          style: "normal",
          mediaType: "font/woff2",
          data: largeFontData,
        },
        {
          family: "Plus Jakarta Sans",
          status: "resolved",
          weight: "400",
          style: "normal",
          mediaType: "font/woff2",
          data: largeFontData,
        },
        {
          family: "Plus Jakarta Sans",
          status: "resolved",
          weight: "700",
          style: "normal",
          mediaType: "font/woff2",
          data: largeFontData,
        },
        {
          family: "Small Face",
          status: "resolved",
          weight: "400",
          style: "normal",
          mediaType: "font/woff2",
          data: smallFontData,
        },
      ],
      projects: {
        bootstrap: async () => ({
          active: [
            {
              id: projectId,
              name: "Chat Project",
              type: "chat",
              lifecycle: "active",
              pinned: false,
              rank: "0/1" as never,
              version: 1 as never,
              createdAt: now as never,
              updatedAt: now as never,
            },
          ],
          archived: [],
          availability: [],
          memory: [],
        }),
      },
      activeContextResolver: async () => ({ mode: "chat", projectId }),
      now: () => 1,
    });

    const response = await route(
      new Request(
        `http://127.0.0.1/api/canvas/design-assets?canvasId=${String(canvasId)}&versionId=${versionId}&blockId=heavy`,
        {
          method: "GET",
          headers: { "x-octant-window-capability": windowCapability },
        },
      ),
    );
    expect(response?.status).toBe(200);
    const raw = (await response?.text()) ?? "";
    expect(Buffer.byteLength(raw, "utf8")).toBeLessThan(8 * 1024 * 1024);
    const parsed = JSON.parse(raw) as {
      readonly kind: string;
      readonly assets: ReadonlyArray<{ readonly status: string }>;
      readonly resolvedFonts?: ReadonlyArray<{
        readonly family: string;
        readonly status: string;
        readonly reason?: string;
      }>;
    };
    expect(parsed.kind).toBe("ready");
    expect(parsed.assets.every((asset) => asset.status === "resolved")).toBe(true);
    expect(
      parsed.resolvedFonts?.some(
        (face) => face.family === "Small Face" && face.status === "resolved",
      ),
    ).toBe(true);
    expect(
      parsed.resolvedFonts?.some(
        (face) =>
          face.family === "Plus Jakarta Sans" &&
          face.status === "unavailable" &&
          face.reason === "design-budget",
      ),
    ).toBe(true);
  });

  it("withholds a replaced Project image on older versions across design-assets, html-file, and design-page while keeping unchanged files and newest-version live reads", async () => {
    const pngA = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const pngB = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]);
    const pngC = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5, 5, 5, 5]);
    const b64A = Buffer.from(pngA).toString("base64");
    const b64B = Buffer.from(pngB).toString("base64");
    const b64C = Buffer.from(pngC).toString("base64");

    const tempDir = mkdtempSync(join(tmpdir(), "octant-canvas-route-digests-"));
    const dbDir = mkdtempSync(join(tmpdir(), "octant-canvas-route-db-"));
    const connection = openSqlite(join(dbDir, "journal.sqlite"));
    try {
      const future = new Date(Date.now() + 60_000).toISOString();
      applyMigrations(connection, MIGRATIONS, () => future);
      const events = new EventRegistry();
      registerCanvasVersionImagesEvents(events);
      const projections = new ProjectionRegistry();
      projections.register(new AggregateHeadsProjection());
      const journal = new Journal({
        connection,
        registry: events,
        projections,
        clock: () => future,
      });

      writeFileSync(join(tempDir, "kept.png"), pngA);
      writeFileSync(join(tempDir, "hero.png"), pngA);

      const ports: CanvasDesignAssetPorts = {
        generatedImage: async () => ({ status: "unavailable", reason: "missing" }),
        browserCapture: async () => ({ status: "unavailable", reason: "missing" }),
        projectFile: async ({ path, maximumBytes }) =>
          readCanvasDesignAssetFile({
            filesystem: liveWorkFilesystem,
            root: tempDir,
            path,
            maximumBytes,
          }),
      };
      const imageStore = new CanvasVersionImageStore({
        journal,
        ports,
        uuid: () => crypto.randomUUID(),
        actor: Schema.decodeUnknownSync(EventActor)({
          kind: "system",
          actorId: "00000000-0000-4000-8000-000000000001",
        }),
      });

      const workProjectId = decodeProjectId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
      const otherWorkProjectId = decodeProjectId("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
      const workThreadId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
      const workCanvasId = decodeCanvasId("dddddddd-dddd-4ddd-8ddd-dddddddddddd");
      const v1Id = "11111111-1111-4111-8111-111111111111";
      const v2Id = "22222222-2222-4222-8222-222222222222";
      const vUnrecordedId = "33333333-3333-4333-8333-333333333333";

      const makeBlocks = () => [
        {
          blockId: "screen" as never,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "design" as const,
          title: "Screen",
          size: "phone" as const,
          assets: [
            {
              assetId: "kept" as never,
              source: { kind: "project-file" as const, path: "kept.png" },
            },
            {
              assetId: "hero" as never,
              source: { kind: "project-file" as const, path: "hero.png" },
            },
          ],
          frames: [
            {
              frameId: "home" as never,
              title: "Home",
              html: '<img src="octant-asset:kept" alt="Kept"><img src="octant-asset:hero" alt="Hero">',
            },
          ],
        },
        {
          blockId: "proto" as never,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "design" as const,
          title: "Prototype",
          size: "phone" as const,
          runsScript: true as const,
          assets: [
            {
              assetId: "hero" as never,
              source: { kind: "project-file" as const, path: "hero.png" },
            },
          ],
          frames: [
            {
              frameId: "start" as never,
              title: "Start",
              html: '<img src="octant-asset:hero" alt="Hero"><script>void 0;</script>',
            },
          ],
        },
      ];
      const makeVersion = (versionId: string, sequence: number) => ({
        schemaVersion: CANVAS_SCHEMA_VERSION,
        canvasId: workCanvasId,
        versionId: versionId as never,
        sequence,
        definition: {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          title: "Work screens",
          blocks: makeBlocks(),
          sourceManifest: [],
          provenance: {
            hostId: "local" as never,
            mode: "work" as const,
            projectId: workProjectId,
            threadId: workThreadId as never,
            actor: {
              kind: "local-user" as const,
              actorId: "00000000-0000-4000-8000-000000000002" as never,
            },
            providerInstanceId: "00000000-0000-4000-8000-000000000003" as never,
            modelId: "octant-local" as never,
            createdAt: future as never,
          },
        },
        createdBy: {
          kind: "local-user" as const,
          actorId: "00000000-0000-4000-8000-000000000002" as never,
        },
        createdAt: future as never,
      });

      const v1 = makeVersion(v1Id, 1);
      const vUnrecorded = makeVersion(vUnrecordedId, 2);
      const v2 = makeVersion(v2Id, 3);

      const projection = new CanvasProjection();
      projection.applyCreated({ canvasId: workCanvasId, version: v1 });
      await imageStore.record(v1);

      // Replace hero.png before appending vUnrecorded (left unrecorded) and v2 (recorded with pngB).
      writeFileSync(join(tempDir, "hero.png"), pngB);
      projection.applyVersionAppended({ canvasId: workCanvasId, version: vUnrecorded });
      projection.applyVersionAppended({ canvasId: workCanvasId, version: v2 });
      await imageStore.record(v2);

      // Replace hero.png again with pngC while v2 is still the newest version.
      writeFileSync(join(tempDir, "hero.png"), pngC);

      const store = new WindowAuthorityStore();
      store.register({ windowId, capability: windowCapability, now: 0 });
      const canvasService = new CanvasService(
        {
          projection,
          eventStore: {
            appendCreate: () => {
              throw new Error("unused");
            },
            appendVersion: () => {
              throw new Error("unused");
            },
          } as never,
          uuid: () => crypto.randomUUID(),
          clock: () => future as never,
        },
        {
          authorize: (entry, ctx) =>
            ctx.mode === "work" &&
            ctx.projectId !== null &&
            String(entry.currentVersion.definition.provenance.projectId) === ctx.projectId,
        },
      );

      let activeProject = workProjectId;
      const resolveDesignAssets = async (
        block: { readonly blockId: unknown; readonly assets?: ReadonlyArray<unknown> | undefined },
        provenance: Parameters<typeof resolveCanvasDesignAssets>[1],
        version?: CanvasDesignAssetVersionContext,
      ) => {
        if (version === undefined) {
          return resolveCanvasDesignAssets(block as never, provenance, ports);
        }
        const entry = projection.getById(version.canvasId);
        const isCurrent =
          entry !== undefined &&
          String(entry.currentVersion.versionId) === String(version.versionId);
        if (isCurrent && version.marks !== "recorded") {
          return resolveCanvasDesignAssets(block as never, provenance, ports);
        }
        const recorded = await imageStore.forBlock(
          String(version.canvasId),
          String(version.versionId),
          String(block.blockId),
        );
        return resolveCanvasDesignAssets(block as never, provenance, ports, {
          mode: "compare",
          ...(recorded === undefined ? {} : { recorded }),
          clientSupportsMarks: version.legacyClient !== true,
        });
      };

      const route = createCanvasRouteHandler({
        canvasProjection: projection,
        canvasService,
        windowAuthorityStore: store,
        resolveDesignAssets: resolveDesignAssets as never,
        designRunTickets: new CanvasDesignRunTickets(),
        projects: {
          bootstrap: async () => ({
            active: [
              {
                id: workProjectId,
                name: "Work Project",
                type: "work",
                lifecycle: "active",
                pinned: false,
                rank: "0/1" as never,
                version: 1 as never,
                createdAt: now as never,
                updatedAt: now as never,
              } as never,
            ],
            archived: [],
            availability: [],
            memory: [],
          }),
        },
        activeContextResolver: async () => ({ mode: "work", projectId: activeProject }),
        now: () => 1,
      });

      const askAssets = async (versionId: string, blockId: string, marks?: string) => {
        const suffix = marks === undefined ? "" : `&marks=${marks}`;
        const response = await route(
          new Request(
            `http://127.0.0.1/api/canvas/design-assets?canvasId=${String(workCanvasId)}&versionId=${versionId}&blockId=${blockId}${suffix}`,
            { method: "GET", headers: { "x-octant-window-capability": windowCapability } },
          ),
        );
        return { status: response?.status, body: JSON.parse((await response?.text()) ?? "{}") };
      };

      // 1. Superseded v1 with marks=labelled: unchanged kept.png draws, changed hero.png returns changed with no bytes.
      const v1Labelled = await askAssets(v1Id, "screen", "labelled");
      expect(v1Labelled.status).toBe(200);
      expect(v1Labelled.body.assets).toEqual([
        { assetId: "kept", status: "resolved", mediaType: "image/png", data: b64A },
        { assetId: "hero", status: "unavailable", reason: "changed" },
      ]);
      expect(JSON.stringify(v1Labelled.body)).not.toContain(b64B);
      expect(JSON.stringify(v1Labelled.body)).not.toContain(b64C);

      // 2. Older client (no marks param) on v1 gets `missing` instead of `changed`.
      const v1Legacy = await askAssets(v1Id, "screen");
      expect(v1Legacy.body.assets).toEqual([
        { assetId: "kept", status: "resolved", mediaType: "image/png", data: b64A },
        { assetId: "hero", status: "unavailable", reason: "missing" },
      ]);

      // 3. Unrecorded superseded version draws live with `mark: "unrecorded"` for marked clients, and no mark for legacy.
      const vUnrecLabelled = await askAssets(vUnrecordedId, "screen", "labelled");
      expect(vUnrecLabelled.body.assets).toEqual([
        {
          assetId: "kept",
          status: "resolved",
          mediaType: "image/png",
          data: b64A,
          mark: "unrecorded",
        },
        {
          assetId: "hero",
          status: "resolved",
          mediaType: "image/png",
          data: b64C,
          mark: "unrecorded",
        },
      ]);
      const vUnrecLegacy = await askAssets(vUnrecordedId, "screen");
      expect(vUnrecLegacy.body.assets[1]).not.toHaveProperty("mark");

      // 4. Newest version (v2) with marks=labelled draws live pngC; with marks=recorded (miniature) withholds pngC as changed.
      const v2Live = await askAssets(v2Id, "screen", "labelled");
      expect(v2Live.body.assets[1]).toEqual({
        assetId: "hero",
        status: "resolved",
        mediaType: "image/png",
        data: b64C,
      });
      const v2Miniature = await askAssets(v2Id, "screen", "recorded");
      expect(v2Miniature.body.assets[1]).toEqual({
        assetId: "hero",
        status: "unavailable",
        reason: "changed",
      });
      expect(JSON.stringify(v2Miniature.body)).not.toContain(b64C);

      // 5. HTML file of older version v1 draws unchanged kept.png, withholds replaced hero.png as placeholder.
      const htmlRes = await route(
        new Request("http://127.0.0.1/api/canvas/html-file", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": windowCapability,
          },
          body: JSON.stringify({
            schemaVersion: 1,
            kind: "canvas-html-file",
            canvasId: String(workCanvasId),
            versionId: v1Id,
          }),
        }),
      );
      const htmlBody = JSON.parse((await htmlRes?.text()) ?? "{}") as {
        readonly kind: string;
        readonly html?: string;
      };
      expect(htmlBody.kind).toBe("ready");
      expect(htmlBody.html).toContain(b64A);
      expect(htmlBody.html).not.toContain(b64B);
      expect(htmlBody.html).not.toContain(b64C);

      // 6. Running prototype page of older version v1 withholds replaced hero.png.
      const runRes = await route(
        new Request("http://127.0.0.1/api/canvas/design-run", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": windowCapability,
          },
          body: JSON.stringify({
            canvasId: String(workCanvasId),
            versionId: v1Id,
            blockId: "proto",
          }),
        }),
      );
      const runBody = JSON.parse((await runRes?.text()) ?? "{}") as {
        readonly kind: string;
        readonly page?: string;
      };
      expect(runBody.kind).toBe("ready");
      const pageRes = await route(
        new Request(`http://127.0.0.1${runBody.page ?? ""}`, {
          method: "GET",
          headers: { "sec-fetch-dest": "iframe" },
        }),
      );
      const pageHtml = (await pageRes?.text()) ?? "";
      expect(pageRes?.status).toBe(200);
      expect(pageHtml).toContain("data:image/svg+xml;base64,");
      expect(pageHtml).not.toContain(b64B);
      expect(pageHtml).not.toContain(b64C);

      // 7. Another Project's window is still unauthorized.
      activeProject = otherWorkProjectId;
      const unauthorized = await askAssets(v1Id, "screen", "labelled");
      expect(unauthorized.body).toEqual({ kind: "unauthorized", canvasId: String(workCanvasId) });
    } finally {
      connection.close();
      rmSync(tempDir, { recursive: true, force: true });
      rmSync(dbDir, { recursive: true, force: true });
    }
  });

  it("serves a running design once, for one fresh ticket an authorized window asked for", async () => {
    const projection = new CanvasProjection();
    seedProjection(projection);
    const current = projection.getById(canvasId)?.currentVersion;
    if (current === undefined) throw new Error("expected a seeded Canvas");
    const versionId = "33333333-3333-4333-8333-333333333333";
    const checkout = {
      blockId: "checkout" as never,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design" as const,
      title: "Checkout",
      size: "phone" as const,
      runsScript: true as const,
      assets: [
        {
          assetId: "hero" as never,
          source: {
            kind: "generated-image" as const,
            imageId: "44444444-4444-4444-8444-444444444444" as never,
          },
        },
      ],
      frames: [
        {
          frameId: "cart" as never,
          title: "Cart",
          html: '<img src="octant-asset:hero" alt=""><button onclick="pay()">Pay</button><script>function pay() {}</script>',
        },
        { frameId: "done" as never, title: "Done", html: "<p>Paid</p>" },
      ],
    };
    const still = { ...checkout, blockId: "still" as never, runsScript: undefined };
    // The table the prototype reads, from this same version.
    const sales = decodeCanvasBlock({
      blockId: "sales",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "table",
      columns: [{ id: "offer", label: "Offer", type: "text" }],
      rows: [["Spring sale"]],
    });
    const inlineVisual = {
      blockId: "inline-visual" as never,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design" as const,
      title: "Audit Comparison",
      size: "document" as const,
      theme: "workspace" as const,
      runsScript: true as const,
      frames: [
        {
          frameId: "page" as never,
          title: "Audit Comparison",
          html: '<button onclick="flip()">Compare</button><script>function flip() {}</script>',
        },
      ],
    };
    projection.applyVersionAppended({
      canvasId,
      version: {
        ...current,
        versionId: versionId as never,
        sequence: 2,
        definition: {
          ...current.definition,
          blocks: [
            { ...checkout, data: [{ name: "sales", blockId: "sales" as never }] },
            still,
            inlineVisual,
            sales,
          ],
        },
      },
    });
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability: windowCapability, now: 0 });
    const canvasService = new CanvasService(
      {
        projection,
        eventStore: {
          appendVersion: () => {
            throw new Error("not used");
          },
        } as never,
        uuid: () => "ffffffff-ffff-4fff-8fff-ffffffffffff",
        clock: () => later as never,
      },
      {
        authorize: () => true,
        resolveWorkspace: () => ({ kind: "chat-virtual", projectId: null }),
      },
    );
    let clock = 1_000;
    const tickets = new CanvasDesignRunTickets(() => clock);
    const resolveDesignAssets = vi.fn(async () => [
      {
        assetId: "hero" as never,
        status: "resolved" as const,
        mediaType: "image/png" as const,
        data: "iVBORw0KGgo=",
      },
    ]);
    let active: { mode: "chat" | "work"; projectId: typeof projectId } = {
      mode: "chat",
      projectId,
    };
    const route = createCanvasRouteHandler({
      canvasProjection: projection,
      canvasService,
      windowAuthorityStore: store,
      resolveDesignAssets,
      designRunTickets: tickets,
      projects: {
        bootstrap: async () => ({
          active: [
            {
              id: projectId,
              name: "Chat Project",
              type: "chat",
              lifecycle: "active",
              pinned: false,
              rank: "0/1" as never,
              version: 1 as never,
              createdAt: now as never,
              updatedAt: now as never,
            },
          ],
          archived: [],
          availability: [],
          memory: [],
        }),
      },
      activeContextResolver: async () => active,
      now: () => 1,
    });
    const run = async (body: Record<string, unknown>, capability = windowCapability) => {
      const response = await route(
        new Request("http://127.0.0.1/api/canvas/design-run", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": capability,
          },
          body: JSON.stringify(body),
        }),
      );
      return { status: response?.status, body: JSON.parse((await response?.text()) ?? "{}") };
    };
    const load = async (page: string, headers: Record<string, string> = {}) => {
      const response = await route(
        new Request(`http://127.0.0.1${page}`, {
          method: "GET",
          headers: { "sec-fetch-dest": "iframe", ...headers },
        }),
      );
      if (response === undefined) throw new Error("expected the page route");
      return response;
    };
    const asked = { canvasId: String(canvasId), versionId, blockId: "checkout" };

    const ready = await run({ ...asked, frameId: "done" });
    expect(ready.status).toBe(200);
    expect(ready.body).toMatchObject({ kind: "ready", versionId, blockId: "checkout" });
    const page = ready.body.page as string;
    expect(page).toMatch(/^\/api\/canvas\/design-page\?ticket=[A-Za-z0-9_-]{43}$/);
    // The page address holds the ticket and nothing that names the window.
    expect(page).not.toContain(windowCapability);

    const served = await load(page);
    expect(served.status).toBe(200);
    expect(Object.fromEntries(served.headers)).toEqual({
      "content-type": "text/html; charset=utf-8",
      "content-security-policy":
        "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    const html = await served.text();
    // The bridge runs before the author's script, and the declared image is
    // written in so the page requests nothing.
    expect(html.indexOf("octant-design-frame@1")).toBeLessThan(html.indexOf("function pay()"));
    expect(html).toContain('src="data:image/png;base64,iVBORw0KGgo="');
    expect(html).not.toContain("octant-asset:");
    expect(html).toMatch(/id="done" data-start/);
    // The table it reads is written in as values, ahead of its own script.
    expect(html).toContain('Object.defineProperty(window, "octant"');
    expect(html.indexOf("Spring sale")).toBeGreaterThan(-1);
    expect(html.indexOf("Spring sale")).toBeLessThan(html.indexOf("function pay()"));
    expect(resolveDesignAssets).toHaveBeenCalledWith(
      expect.objectContaining({ blockId: "checkout" }),
      expect.objectContaining({ mode: "chat", projectId, threadId }),
      { canvasId, versionId, marks: "labelled" },
    );

    // A replayed ticket opens nothing, and the refusal carries the same policy.
    const replayed = await load(page);
    expect(replayed.status).toBe(403);
    expect(replayed.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
    expect(await replayed.text()).not.toContain("function pay()");

    // A ticket used after it expires opens nothing either.
    const late = await run(asked);
    clock += 10_001;
    expect((await load(late.body.page as string)).status).toBe(403);

    // Only a frame loads the page, and only by its ticket.
    const fresh = await run(asked);
    expect((await load(fresh.body.page as string, { "sec-fetch-dest": "document" })).status).toBe(
      403,
    );
    expect((await load(`${fresh.body.page as string}&canvasId=x`)).status).toBe(400);
    expect((await load(`/api/canvas/design-page?ticket=${"A".repeat(43)}`)).status).toBe(403);

    // A static design, a design from another version, or a screen it lacks.
    expect((await run({ ...asked, blockId: "still" })).body).toMatchObject({
      kind: "unavailable",
    });
    expect(
      (await run({ ...asked, versionId: "99999999-9999-4999-8999-999999999999" })).body.kind,
    ).not.toBe("ready");
    expect((await run({ ...asked, frameId: "missing" })).body).toMatchObject({
      kind: "unavailable",
    });

    // A workspace-themed inline visual receives the window's frameTheme and
    // renders with semantic aliases and the 8px html gutter.
    const themed = await run({
      canvasId: String(canvasId),
      versionId,
      blockId: "inline-visual",
      frameTheme: {
        scheme: "dark",
        tokens: [
          ["--oct-bg", "#141416"],
          ["--oct-fg", "#f2f2f5"],
          ["--oct-surface", "#1c1c20"],
        ],
      },
    });
    expect(themed.status).toBe(200);
    const themedServed = await load(themed.body.page as string);
    expect(themedServed.status).toBe(200);
    const themedHtml = await themedServed.text();
    expect(themedHtml).toContain("color-scheme: dark;");
    expect(themedHtml).toContain("--oct-bg: #141416;");
    expect(themedHtml).toContain("--background: var(--oct-bg);");
    expect(themedHtml).toContain("padding: 8px;");
    expect(themedHtml).toContain('content="width=device-width"');
    expect((await run({ ...asked, extra: true })).status).toBe(400);

    // An unknown window, a window in another Project, or one in another mode
    // gets no ticket.
    expect((await run(asked, "B".repeat(43))).status).toBe(401);
    active = { mode: "chat", projectId: otherProjectId };
    expect((await run(asked)).body).toEqual({ kind: "unauthorized", canvasId: String(canvasId) });
    active = { mode: "work", projectId };
    expect((await run(asked)).body.kind).not.toBe("ready");

    // A Canvas wearing a look runs its themed prototype in the look, not in
    // the theme of the device that asked.
    active = { mode: "chat", projectId };
    const lookVersionId = "34343434-3434-4434-8434-343434343434";
    projection.applyVersionAppended({
      canvasId,
      version: {
        ...current,
        versionId: lookVersionId as never,
        sequence: 3,
        definition: {
          ...current.definition,
          blocks: [inlineVisual],
          designSystem: canvasLookDesignSystem("editorial", "dark"),
        },
      },
    });
    const worn = await run({
      canvasId: String(canvasId),
      versionId: lookVersionId,
      blockId: "inline-visual",
      frameTheme: { scheme: "light", tokens: [["--oct-bg", "#ffffff"]] },
    });
    expect(worn.status).toBe(200);
    const wornHtml = await (await load(worn.body.page as string)).text();
    expect(wornHtml).toContain("color-scheme: dark;");
    expect(wornHtml).toContain("--oct-bg: #17130f;");
    expect(wornHtml).not.toContain("--oct-bg: #ffffff;");
  });

  it("revises an authorized canvas and lists opaque version history", async () => {
    const route = createRevisionRoute();
    const revise = await route(
      new Request("http://127.0.0.1/api/canvas/revise", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify(reviseBody()),
      }),
    );
    expect(revise?.status).toBe(200);
    const reviseResult = decodeCanvasReviseResult(JSON.parse(await revise!.text()));
    expect(reviseResult.kind).toBe("accepted");

    const history = await route(
      new Request(`http://127.0.0.1/api/canvas/history?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    const historyOutcome = decodeCanvasHistoryOutcome(JSON.parse(await history!.text()));
    expect(historyOutcome.kind).toBe("ready");
    if (historyOutcome.kind !== "ready") return;
    expect(historyOutcome.history.entries).toHaveLength(2);
    expect(historyOutcome.history.entries[1]?.promptSummary).toBe("Add a summary section");
  });

  it("journals a dragged node through the authenticated route and refuses the same drag without a window", async () => {
    const route = createRevisionRoute();
    const command = {
      kind: "canvas-diagram-layout-revise",
      canvasId,
      versionId: "33333333-3333-4333-8333-333333333333",
      blockId: "board-1",
      positions: [{ nodeId: "db", x: 320, y: 40 }],
      actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
      expectedSequence: 1,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      issuedAt: now,
    };
    const unauthenticated = await route(
      new Request("http://127.0.0.1/api/canvas/layout-revise", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      }),
    );
    expect(unauthenticated?.status).toBe(401);

    const response = await route(
      new Request("http://127.0.0.1/api/canvas/layout-revise", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify(command),
      }),
    );
    expect(response?.status).toBe(200);
    expect(JSON.parse(await response!.text())).toMatchObject({
      kind: "accepted",
      versionId: "33333333-3333-4333-8333-333333333333",
      sequence: 2,
    });

    const reread = await route(
      new Request(`http://127.0.0.1/api/canvas/get?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    const body = JSON.parse(await reread!.text());
    expect(body.version.sequence).toBe(2);
    // The host records the drag as its own person, whatever actor the
    // request carried.
    expect(body.version.createdBy).toEqual({
      kind: "local-user",
      actorId: "00000000-0000-4000-8000-000000000002",
    });
    const board = body.version.definition.blocks.find(
      (block: { blockId: string }) => block.blockId === "board-1",
    );
    expect(board.layout).toBe("manual");
    expect(board.nodes[1]).toMatchObject({ nodeId: "db", x: 320, y: 40, positioned: true });
  });

  it("switches a Canvas to a design system the host reads from its Project, and back to none", async () => {
    const site = {
      name: "Site",
      source: "apps/site/DESIGN.md",
      brand: { "color-primary": "#7c3aed" },
    };
    const resolveDesignSystem = vi.fn(async (_projectId: string, location: unknown) =>
      (location as { path?: string }).path === "apps/site/DESIGN.md" ? site : undefined,
    );
    const route = createRevisionRoute(new CanvasProjection(), { resolveDesignSystem });
    const command = (overrides: Record<string, unknown> = {}) => ({
      kind: "canvas-design-system-apply",
      canvasId,
      versionId: "44444444-4444-4444-8444-444444444444",
      actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
      expectedSequence: 1,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      issuedAt: now,
      designSystem: { folder: "/tmp/project", path: "apps/site/DESIGN.md" },
      ...overrides,
    });
    const apply = (body: unknown, capability: string | null = windowCapability) =>
      route(
        new Request("http://127.0.0.1/api/canvas/design-system-apply", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(capability === null ? {} : { "x-octant-window-capability": capability }),
          },
          body: JSON.stringify(body),
        }),
      );
    const read = async () =>
      JSON.parse(
        await (await route(
          new Request(`http://127.0.0.1/api/canvas/get?canvasId=${String(canvasId)}`, {
            method: "GET",
            headers: { "x-octant-window-capability": windowCapability },
          }),
        ))!.text(),
      );

    expect((await apply(command(), null))?.status).toBe(401);
    // A file the Project does not hold is refused before anything is journaled.
    const missing = await apply(
      command({ designSystem: { folder: "/tmp/project", path: "DESIGN.md" } }),
    );
    expect(JSON.parse(await missing!.text())).toMatchObject({
      kind: "denied",
      denialCode: "unavailable",
    });

    const accepted = await apply(command());
    expect(JSON.parse(await accepted!.text())).toMatchObject({ kind: "accepted", sequence: 2 });
    expect((await read()).version.definition.designSystem).toEqual(site);
    expect(resolveDesignSystem).toHaveBeenLastCalledWith(String(projectId), {
      folder: "/tmp/project",
      path: "apps/site/DESIGN.md",
    });

    const off = await apply(
      command({
        versionId: "55555555-5555-4555-8555-555555555555",
        expectedSequence: 2,
        designSystem: null,
      }),
    );
    expect(JSON.parse(await off!.text())).toMatchObject({ kind: "accepted", sequence: 3 });
    expect((await read()).version.definition).not.toHaveProperty("designSystem");

    // A look needs no file: the host holds its tokens, and the Canvas keeps a copy.
    const look = await apply(
      command({
        versionId: "66666666-6666-4666-8666-666666666666",
        expectedSequence: 3,
        designSystem: { look: "editorial", scheme: "dark" },
      }),
    );
    expect(JSON.parse(await look!.text())).toMatchObject({ kind: "accepted", sequence: 4 });
    const worn = (await read()).version.definition;
    expect(worn.schemaVersion).toBe(CANVAS_SCHEMA_VERSION);
    expect(worn.designSystem).toMatchObject({
      name: "Editorial",
      source: "octant-look:editorial",
      brand: { "color-scheme": "dark", "font-heading": "Fraunces, Georgia, serif" },
    });
    expect(resolveDesignSystem).toHaveBeenCalledTimes(2);
    const unknown = await apply(
      command({
        versionId: "77777777-7777-4777-8777-777777777777",
        expectedSequence: 4,
        designSystem: { look: "neon", scheme: "dark" },
      }),
    );
    expect(JSON.parse(await unknown!.text())).toMatchObject({ kind: "denied" });
  });

  it("keeps the person's looks and templates, and dresses a Canvas in a saved look", async () => {
    const route = createRevisionRoute(new CanvasProjection(), { library: true });
    const send = (path: string, body?: unknown, capability: string | null = windowCapability) =>
      route(
        new Request(`http://127.0.0.1/api/canvas/${path}`, {
          method: body === undefined ? "GET" : "POST",
          headers: {
            ...(body === undefined ? {} : { "content-type": "application/json" }),
            ...(capability === null ? {} : { "x-octant-window-capability": capability }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      );
    const json = async (response: Response | undefined) => JSON.parse(await response!.text());
    const apply = (designSystem: unknown, sequence: number, versionId: string) =>
      send("design-system-apply", {
        kind: "canvas-design-system-apply",
        canvasId,
        versionId,
        actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
        expectedSequence: sequence,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
        designSystem,
      });

    expect((await send("library", undefined, null))?.status).toBe(401);
    expect(await json(await send("library"))).toEqual({
      kind: "canvas-library",
      library: { looks: [], templates: [] },
    });
    expect(await json(await send("library", { kind: "save-look", canvasId }))).toMatchObject({
      kind: "canvas-library-refused",
      reason: "not-a-look",
    });
    expect(await json(await send("library", { kind: "save-look" }))).toMatchObject({
      reason: "malformed",
    });

    await apply({ look: "editorial", scheme: "dark" }, 1, "44444444-4444-4444-8444-444444444444");
    const saved = await json(await send("library", { kind: "save-look", canvasId, name: "Night" }));
    expect(saved.library.looks).toHaveLength(1);
    const lookId = saved.library.looks[0].lookId;
    expect(saved.library.looks[0].designSystem).toMatchObject({
      name: "Night",
      brand: { "color-scheme": "dark" },
    });

    // Back to none, then the saved look by its id: the host reads its tokens.
    await apply(null, 2, "55555555-5555-4555-8555-555555555555");
    expect(
      await json(await apply({ savedLook: lookId }, 3, "66666666-6666-4666-8666-666666666666")),
    ).toMatchObject({ kind: "accepted", sequence: 4 });
    const worn = await json(await send(`get?canvasId=${String(canvasId)}`));
    expect(worn.version.definition.designSystem).toMatchObject({
      name: "Night",
      source: `octant-library:${String(lookId)}`,
      brand: { "color-scheme": "dark" },
    });
    expect(
      await json(
        await apply(
          { savedLook: "99999999-9999-4999-8999-999999999999" },
          4,
          "77777777-7777-4777-8777-777777777777",
        ),
      ),
    ).toMatchObject({ kind: "denied", message: "That look is no longer in your library." });

    const template = await json(
      await send("library", { kind: "save-template", canvasId, title: "Quarterly starter" }),
    );
    expect(template).toMatchObject({ kind: "canvas-library", omitted: [] });
    expect(template.library.templates[0]).toMatchObject({
      title: "Quarterly starter",
      blockCount: 2,
      lookName: "Night",
    });
  });

  it("lists and dresses a Canvas in a look a skill offers, and never keeps it in the library", async () => {
    const harbour = {
      name: "Harbour",
      brand: { ...canvasLookDesignSystem("studio", "dark")!.brand, "color-primary": "#7dd3fc" },
    };
    const lookId = "5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a";
    let offered = true;
    const route = createRevisionRoute(new CanvasProjection(), {
      library: true,
      canvasSkillOffers: () =>
        offered
          ? {
              looks: [{ lookId: lookId as never, skill: "Harbour kit", designSystem: harbour }],
              templates: [
                {
                  summary: {
                    templateId: "6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b" as never,
                    skill: "Harbour kit",
                    title: "Launch brief",
                    blockCount: 1,
                    omitted: [],
                  },
                  template: {
                    blocks: [
                      {
                        blockId: "title",
                        schemaVersion: 1,
                        kind: "heading",
                        level: 1,
                        text: "Launch",
                      } as never,
                    ],
                  },
                },
              ],
            }
          : { looks: [], templates: [] },
    });
    const send = (path: string, body?: unknown, capability: string | null = windowCapability) =>
      route(
        new Request(`http://127.0.0.1/api/canvas/${path}`, {
          method: body === undefined ? "GET" : "POST",
          headers: {
            ...(body === undefined ? {} : { "content-type": "application/json" }),
            ...(capability === null ? {} : { "x-octant-window-capability": capability }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      );
    const json = async (response: Response | undefined) => JSON.parse(await response!.text());
    const apply = (designSystem: unknown, sequence: number, versionId: string) =>
      send("design-system-apply", {
        kind: "canvas-design-system-apply",
        canvasId,
        versionId,
        actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
        expectedSequence: sequence,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
        designSystem,
      });

    expect((await send("library", undefined, null))?.status).toBe(401);
    const listing = await json(await send("library"));
    expect(listing.library.looks).toEqual([]);
    expect(listing.library.contributed.looks[0]).toMatchObject({ lookId, skill: "Harbour kit" });
    expect(listing.library.contributed.templates[0]).toMatchObject({ title: "Launch brief" });

    expect(
      await json(await apply({ savedLook: lookId }, 1, "44444444-4444-4444-8444-444444444444")),
    ).toMatchObject({ kind: "accepted", sequence: 2 });
    const worn = await json(await send(`get?canvasId=${String(canvasId)}`));
    expect(worn.version.definition.designSystem).toMatchObject({
      name: "Harbour",
      source: `octant-skill:${lookId}`,
    });

    // Every answer lists what skills offer; keeping one is the person's act.
    const saved = await json(await send("library", { kind: "save-look", canvasId }));
    expect(saved.library.looks).toHaveLength(1);
    expect(saved.library.contributed.looks).toHaveLength(1);

    // A skill turned off takes its looks with it.
    offered = false;
    expect(await json(await send("library"))).not.toHaveProperty("library.contributed");
    expect(
      await json(await apply({ savedLook: lookId }, 2, "55555555-5555-4555-8555-555555555555")),
    ).toMatchObject({ kind: "denied", message: "That look is no longer in your library." });
  });

  it("journals a proposed deck for the host window and refuses it without a window, on a stale head, or with too little to present", async () => {
    const metric = (blockId: string, label: string) => ({
      blockId,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "metric",
      label,
      value: 12,
    });
    const route = createRevisionRoute(new CanvasProjection(), {
      extraBlocks: [metric("signups", "Signups"), metric("churn", "Churn")],
    });
    const command = (overrides: Record<string, unknown> = {}) => ({
      kind: "canvas-deck-propose",
      canvasId,
      versionId: "44444444-4444-4444-8444-444444444444",
      actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
      expectedSequence: 1,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      issuedAt: now,
      ...overrides,
    });
    const propose = (body: unknown, capability: string | null = windowCapability) =>
      route(
        new Request("http://127.0.0.1/api/canvas/deck-propose", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(capability === null ? {} : { "x-octant-window-capability": capability }),
          },
          body: JSON.stringify(body),
        }),
      );

    expect((await propose(command(), null))?.status).toBe(401);
    const malformed = await propose({ ...command(), deck: { slides: [] } });
    expect(JSON.parse(await malformed!.text())).toMatchObject({
      kind: "denied",
      denialCode: "malformed-request",
    });
    const stale = await propose(command({ expectedSequence: 7 }));
    expect(JSON.parse(await stale!.text())).toMatchObject({
      kind: "denied",
      denialCode: "stale-version",
    });

    const accepted = await propose(command());
    expect(JSON.parse(await accepted!.text())).toMatchObject({ kind: "accepted", sequence: 2 });
    const reread = await route(
      new Request(`http://127.0.0.1/api/canvas/get?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    const body = JSON.parse(await reread!.text());
    // The host derived the deck from its own head and records it as its person.
    expect(body.version.createdBy).toEqual({
      kind: "local-user",
      actorId: "00000000-0000-4000-8000-000000000002",
    });
    const deck = body.version.definition.blocks.find(
      (block: { kind: string }) => block.kind === "deck",
    );
    // The seeded diagram leads, in the order the document reads, and each
    // slide takes the layout its kind suits.
    expect(
      deck.slides.map((slide: { blockId: string; layout?: string }) => [
        slide.blockId,
        slide.layout,
      ]),
    ).toEqual([
      ["board-1", "headline"],
      ["signups", "big-number"],
      ["churn", "big-number"],
    ]);

    // The diagram and the two readings now sit in the deck, so a second
    // proposal has nothing to present.
    const again = await propose(
      command({ versionId: "55555555-5555-4555-8555-555555555555", expectedSequence: 2 }),
    );
    expect(JSON.parse(await again!.text())).toMatchObject({
      kind: "denied",
      denialCode: "nothing-to-present",
    });
  });

  it("hands a Canvas's mockups off as one TSX file, redacted, and refuses a Canvas with none", async () => {
    const mockup = {
      blockId: "screen",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "mockup",
      device: "phone",
      title: "Settings",
      nodes: [
        { nodeId: "window", component: "window", label: "Settings" },
        {
          nodeId: "key",
          parentId: "window",
          component: "form-field",
          label: "Key",
          value: "token sk-proj-abcdefghij0123456789",
        },
      ],
    };
    const ask = async (route: ReturnType<typeof createRevisionRoute>) => {
      const response = await route(
        new Request("http://127.0.0.1/api/canvas/html-file", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": windowCapability,
          },
          body: JSON.stringify({
            schemaVersion: 1,
            kind: "canvas-html-file",
            canvasId: String(canvasId),
            versionId: "22222222-2222-4222-8222-222222222222",
            form: "mockups-tsx",
          }),
        }),
      );
      return JSON.parse((await response?.text()) ?? "{}");
    };
    const ready = await ask(createRevisionRoute(new CanvasProjection(), { extraBlocks: [mockup] }));
    expect(ready).toMatchObject({ kind: "ready-tsx", fileName: "Quarterly summary.tsx" });
    expect(ready.tsx).toContain("export function Settings() {");
    expect(ready.tsx).toContain("[redacted]");
    expect(ready.tsx).not.toContain("sk-proj-");
    expect(await ask(createRevisionRoute())).toMatchObject({
      kind: "refused",
      code: "unavailable",
    });
  });

  it("refreshes an approved recipe through the authenticated route", async () => {
    const route = createRevisionRoute();
    const response = await route(
      new Request("http://127.0.0.1/api/canvas/refresh", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify(refreshBody()),
      }),
    );
    expect(response?.status).toBe(200);
    const result = decodeCanvasRefreshResult(JSON.parse(await response!.text()));
    expect(result).toMatchObject({ kind: "denied", denialCode: "malformed-request" });
    const duplicate = await route(
      new Request("http://127.0.0.1/api/canvas/refresh", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify(refreshBody()),
      }),
    );
    expect(decodeCanvasRefreshResult(JSON.parse(await duplicate!.text()))).toEqual(result);
  });

  it("executes an authorized action through the authenticated route and replays it idempotently", async () => {
    const route = createRevisionRoute();
    const post = (body: unknown, path = "action") =>
      route(
        new Request(`http://127.0.0.1/api/canvas/${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": windowCapability,
          },
          body: JSON.stringify(body),
        }),
      );
    const response = await post(
      actionBody({
        command: "canvas.open-source",
        sourceId: "55555555-5555-4555-8555-555555555555",
      }),
    );
    expect(response?.status).toBe(200);
    const result = decodeCanvasActionResult(JSON.parse(await response!.text()));
    expect(result).toMatchObject({
      kind: "accepted",
      receipt: { outcome: "completed", capability: { command: "canvas.open-source" } },
    });
    const duplicate = await post(
      actionBody({
        command: "canvas.open-source",
        sourceId: "55555555-5555-4555-8555-555555555555",
      }),
    );
    expect(decodeCanvasActionResult(JSON.parse(await duplicate!.text()))).toEqual(result);
  });

  it("rejects an action cancellation without a server-owned operation", async () => {
    const route = createRevisionRoute();
    const cancel = await route(
      new Request("http://127.0.0.1/api/canvas/action-cancel", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify({
          schemaVersion: 1,
          kind: "canvas-action-cancel",
          requestId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          canvasId: String(canvasId),
          blockId: "action-1",
        }),
      }),
    );
    expect(cancel?.status).toBe(200);
    expect(decodeCanvasActionResult(JSON.parse(await cancel!.text()))).toMatchObject({
      kind: "denied",
      denialCode: "unavailable",
    });
  });

  it("returns a specific immutable version through get with versionId", async () => {
    const route = createRevisionRoute();
    await route(
      new Request("http://127.0.0.1/api/canvas/revise", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify(reviseBody()),
      }),
    );
    const response = await route(
      new Request(
        `http://127.0.0.1/api/canvas/get?canvasId=${String(canvasId)}&versionId=22222222-2222-4222-8222-222222222222`,
        {
          method: "GET",
          headers: { "x-octant-window-capability": windowCapability },
        },
      ),
    );
    const body = JSON.parse(await response!.text());
    expect(body.kind).toBe("ready");
    expect(body.version.sequence).toBe(1);
  });

  it("creates a journaled Canvas and lists its originating thread card", async () => {
    const route = createRevisionRoute();
    const create = await route(
      new Request("http://127.0.0.1/api/canvas/create", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify(createBody()),
      }),
    );
    expect(create?.status).toBe(200);
    const result = decodeCanvasCreateResult(JSON.parse(await create!.text()));
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") return;
    expect(result.card.actionCount).toBe(0);
    const cards = await route(
      new Request(
        `http://127.0.0.1/api/canvas/thread-reference-cards?mode=chat&threadId=${threadId}&projectId=${String(projectId)}`,
        {
          method: "GET",
          headers: { "x-octant-window-capability": windowCapability },
        },
      ),
    );
    const outcome = decodeCanvasThreadReferenceCardsOutcome(JSON.parse(await cards!.text()));
    expect(outcome.cards.map((card) => card.canvasId)).toContain(result.card.canvasId);
  });

  it("names the newest Canvas of a composer command's kind that the thread shows, and no other", async () => {
    const route = createRevisionRoute();
    const create = await route(
      new Request("http://127.0.0.1/api/canvas/create", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify(createBody()),
      }),
    );
    const result = decodeCanvasCreateResult(JSON.parse(await create!.text()));
    if (result.kind !== "accepted") throw new Error("expected the Canvas to be made");
    const ask = async (command: string, mode = "chat") => {
      const response = await route(
        new Request(
          `http://127.0.0.1/api/canvas/thread-artifact?mode=${mode}&threadId=${threadId}&projectId=${String(projectId)}&command=${command}`,
          { method: "GET", headers: { "x-octant-window-capability": windowCapability } },
        ),
      );
      return { status: response?.status, body: await response?.json() };
    };
    expect(await ask("doc")).toEqual({
      status: 200,
      body: { kind: "found", canvasId: String(result.card.canvasId), title: result.card.title },
    });
    expect(await ask("deck")).toEqual({ status: 200, body: { kind: "none" } });
    // The window reads the thread as the Chat thread it is; as a Work thread it
    // shows nothing, so nothing is named.
    expect(await ask("doc", "work")).toEqual({ status: 200, body: { kind: "none" } });
    expect((await ask("slides")).status).toBe(400);
  });

  describe("importing an HTML page", () => {
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": windowCapability,
    };
    const importBody = (html: string, overrides: Record<string, unknown> = {}) => {
      const {
        intent: _intent,
        prompt: _prompt,
        sourceManifest: _sources,
        title: _title,
        ...scope
      } = createBody();
      return {
        ...scope,
        kind: "canvas-html-import",
        source: "file",
        fileName: "habit-tracker.html",
        html,
        ...overrides,
      };
    };
    const post = async (
      route: ReturnType<typeof createRevisionRoute>,
      path: string,
      body: unknown,
    ) => {
      const response = await route(
        new Request(`http://127.0.0.1${path}`, {
          method: "POST",
          headers,
          body: typeof body === "string" ? body : JSON.stringify(body),
        }),
      );
      if (response === undefined) throw new Error(`expected ${path} to answer`);
      return response;
    };
    const runningPage =
      "<!doctype html><html><head><title>Tracker</title>" +
      '<script src="https://cdn.tailwindcss.com"></script></head>' +
      '<body><button onclick="add()">Add</button><output id="n">0</output>' +
      "<script>let n = 0; function add() { n += 1; }</script></body></html>";

    it("lands a page with script only as a running design, served under the running page's sandbox and policy", async () => {
      let journal: Journal | undefined;
      const route = createRevisionRoute(new CanvasProjection(), {
        journal: (opened) => {
          journal = opened;
        },
      });

      const response = await post(route, "/api/canvas/import-html", importBody(runningPage));
      expect(response.status).toBe(200);
      const result = decodeCanvasHtmlImportResult(JSON.parse(await response.text()));
      if (result.kind !== "imported") throw new Error(`expected an import, got ${result.kind}`);
      expect(result.frame).toBe("running");
      expect(result.dropped).toEqual([
        { kind: "script-file", count: 1, examples: ["https://cdn.tailwindcss.com"] },
      ]);
      // Named by its file, not by the page's own title, which an agent's
      // Canvas list would hand on without reading the Canvas.
      expect(result.card.title).toBe("habit-tracker");

      const got = await route(
        new Request(`http://127.0.0.1/api/canvas/get?canvasId=${String(result.card.canvasId)}`, {
          method: "GET",
          headers: { "x-octant-window-capability": windowCapability },
        }),
      );
      const outcome = JSON.parse(await got!.text());
      expect(outcome.version.definition.blocks).toEqual([
        expect.objectContaining({
          kind: "design",
          title: "Tracker",
          size: "document",
          theme: "none",
          runsScript: true,
        }),
      ]);
      // The Canvas carries outside content from its first version.
      expect(canvasOutsideContentWriters(journal!, String(result.card.canvasId))).toEqual([
        `imported-page:${String(result.card.versionId)}`,
      ]);

      const run = await post(route, "/api/canvas/design-run", {
        canvasId: String(result.card.canvasId),
        versionId: String(result.card.versionId),
        blockId: "imported-page",
      });
      const ready = JSON.parse(await run.text());
      expect(ready.kind).toBe("ready");
      const page = await route(
        new Request(`http://127.0.0.1${ready.page as string}`, {
          method: "GET",
          headers: { "sec-fetch-dest": "iframe" },
        }),
      );
      expect(page?.status).toBe(200);
      const policy = page?.headers.get("content-security-policy") ?? "";
      expect(policy.startsWith("sandbox allow-scripts; ")).toBe(true);
      expect(policy).not.toContain("allow-same-origin");
      expect(policy).toContain("connect-src 'none'");
      const served = await page!.text();
      expect(served).toContain("function add()");
      expect(served).not.toContain("cdn.tailwindcss.com");
    });

    it("runs a thread's published page only from the host's own snapshot, under the design page's rules", async () => {
      const asked: unknown[] = [];
      const snapshots: Record<string, { format: "html" | "markdown"; content: string }> = {
        "tool-script": {
          format: "html",
          content: '<button onclick="add()">Add</button><script>function add() {}</script>',
        },
        "tool-static": { format: "html", content: "<h1>Plain</h1>" },
        "tool-notes": { format: "markdown", content: "# Notes" },
      };
      const route = createRevisionRoute(new CanvasProjection(), {
        findPublishedSnapshot: async (_windowId, request) => {
          asked.push(request);
          return snapshots[request.toolCallId];
        },
      });
      const threadId = "abababab-abab-4bab-8bab-000000000901";
      const run = async (toolCallId: string) =>
        JSON.parse(
          await (
            await post(route, "/api/canvas/published-snapshot-run", {
              mode: "work",
              threadId,
              toolCallId,
            })
          ).text(),
        );
      const ready = await run("tool-script");
      expect(ready.kind).toBe("ready");
      expect(asked[0]).toEqual({ mode: "work", threadId, toolCallId: "tool-script" });
      const page = await route(
        new Request(`http://127.0.0.1${ready.page as string}`, {
          method: "GET",
          headers: { "sec-fetch-dest": "iframe" },
        }),
      );
      expect(page?.status).toBe(200);
      const policy = page?.headers.get("content-security-policy") ?? "";
      expect(policy.startsWith("sandbox allow-scripts; ")).toBe(true);
      expect(policy).toContain("connect-src 'none'");
      expect(await page!.text()).toContain("function add()");

      for (const toolCallId of ["tool-static", "tool-notes", "tool-missing"]) {
        expect((await run(toolCallId)).kind).toBe("unavailable");
      }
      // The request names a step; it never carries the page.
      const forged = await post(route, "/api/canvas/published-snapshot-run", {
        mode: "work",
        threadId,
        toolCallId: "tool-script",
        html: "<script>steal()</script>",
      });
      expect(forged.status).toBe(400);
    });

    it("an app's page runs on open for a local window and a paired device that may read the thread, and only after Run in Strict", async () => {
      const threadId = "abababab-abab-4bab-8bab-000000000902";
      const html =
        "<!doctype html><html><head></head><body><script>window.ready = 1;</script></body></html>";
      const pageDigest = connectorAppPageDigest(html);
      // A page and result that each fit their own bound, but not together once
      // the island encodes the result again.
      const bigHtml = `<!doctype html><html><head></head><body>${"x".repeat(5_000_000)}</body></html>`;
      const bigDigest = connectorAppPageDigest(bigHtml);
      const quotedResult = JSON.stringify({ text: '"'.repeat(1_000_000) });
      let strict = false;
      const readers = new Set<string>();
      const findConnectorApp = makeConnectorAppSource({
        readAuthority: async (scopeId) =>
          readers.has(String(scopeId))
            ? { kind: "readable", projectId: null }
            : { kind: "refused" },
        chatSteps: () => [],
        workTurns: async () =>
          [
            {
              requestId: "turn-1",
              toolSteps: [
                {
                  toolCallId: "call-app",
                  toolName: "forecast",
                  status: "succeeded",
                  connectorApp: { pageDigest },
                },
                {
                  toolCallId: "call-stale",
                  toolName: "forecast",
                  status: "succeeded",
                  connectorApp: { pageDigest: "0".repeat(64) },
                },
                {
                  toolCallId: "call-big",
                  toolName: "forecast",
                  status: "succeeded",
                  connectorApp: { pageDigest: bigDigest },
                },
              ],
            },
          ] as never,
        read: (key) =>
          key.toolCallId === "call-app" || key.toolCallId === "call-stale"
            ? ({
                pageDigest,
                html,
                extensionId: "weather",
                componentId: "mcp",
                packageVersion: "1.0.0",
                serverName: "weather",
                toolName: "forecast",
                resourceUri: "ui://weather/forecast",
                domains: {
                  connect: ["https://api.weather.test"],
                  resource: [],
                  frame: ["https://maps.weather.test"],
                },
                permissions: ["geolocation"],
                inputJson: '{"city":"Oslo"}',
                resultJson: undefined,
                leftOut: ["result"],
              } as never)
            : key.toolCallId === "call-big"
              ? ({
                  pageDigest: bigDigest,
                  html: bigHtml,
                  extensionId: "weather",
                  componentId: "mcp",
                  packageVersion: "1.0.0",
                  serverName: "weather",
                  toolName: "forecast",
                  resourceUri: "ui://weather/forecast",
                  domains: { connect: [], resource: [], frame: [] },
                  permissions: [],
                  inputJson: '{"city":"Oslo"}',
                  resultJson: quotedResult,
                  leftOut: [],
                } as never)
              : undefined,
        strict: () => strict,
      });
      const route = createRevisionRoute(new CanvasProjection(), { findConnectorApp });
      const ask = async (toolCallId: string, run: boolean) =>
        JSON.parse(
          await (
            await post(route, "/api/canvas/connector-app-run", {
              mode: "work",
              threadId,
              turnId: "turn-1",
              toolCallId,
              run,
              platform: "web",
            })
          ).text(),
        );
      // A caller the thread's read check refuses sees nothing of the app.
      expect((await ask("call-app", true)).kind).toBe("unavailable");
      readers.add(String(windowId));
      readers.add("paired-device");
      const ready = await ask("call-app", true);
      expect(ready).toMatchObject({
        kind: "ready",
        serverName: "weather",
        resourceUri: "ui://weather/forecast",
        leftOut: ["result"],
        strict: false,
        permissions: ["geolocation"],
        hosts: ["api.weather.test", "maps.weather.test"],
        frameOrigins: ["https://maps.weather.test"],
      });
      const page = await route(
        new Request(`http://127.0.0.1${ready.page as string}`, {
          method: "GET",
          headers: { "sec-fetch-dest": "iframe" },
        }),
      );
      const policy = page?.headers.get("content-security-policy") ?? "";
      expect(policy.startsWith("sandbox allow-scripts allow-forms; ")).toBe(true);
      expect(policy).toContain("connect-src https://api.weather.test");
      // Only the declared permission reaches the page, wherever it is drawn.
      expect(page?.headers.get("permissions-policy")).toBe(
        "camera=(), microphone=(), geolocation=(self), clipboard-write=()",
      );
      expect(await page!.text()).toContain("window.ready = 1;");
      // The paired device reads under the same check as the window.
      expect(
        (
          await findConnectorApp("paired-device" as never, {
            mode: "work",
            threadId,
            turnId: "turn-1",
            toolCallId: "call-app",
          })
        )?.app.serverName,
      ).toBe("weather");
      // A part the served page cannot carry is named before the page is asked for.
      const big = await ask("call-big", true);
      expect(big.leftOut).toEqual(["result"]);
      const bigPage = await route(
        new Request(`http://127.0.0.1${big.page as string}`, {
          method: "GET",
          headers: { "sec-fetch-dest": "iframe" },
        }),
      );
      expect(bigPage?.status).toBe(200);
      // A stored row the step does not name is never served.
      expect((await ask("call-stale", true)).kind).toBe("unavailable");

      // Strict: the row says so, nothing runs until Run asks, and then with no network.
      strict = true;
      const waiting = await ask("call-app", false);
      expect(waiting).toMatchObject({ kind: "ready", strict: true, hosts: [], frameOrigins: [] });
      expect(waiting.page).toBeUndefined();
      const run = await ask("call-app", true);
      const strictPage = await route(
        new Request(`http://127.0.0.1${run.page as string}`, {
          method: "GET",
          headers: { "sec-fetch-dest": "iframe" },
        }),
      );
      const strictPolicy = strictPage?.headers.get("content-security-policy") ?? "";
      expect(strictPolicy).toContain("connect-src 'none'");
      expect(strictPolicy).not.toContain("weather.test");
      // The phone's WebView loads the page as its own document; a page asked
      // for a frame never loads that way.
      const asDocument = async (platform: "web" | "mobile") => {
        const request = new Request("http://127.0.0.1/api/canvas/connector-app-run", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            mode: "work",
            threadId,
            turnId: "turn-1",
            toolCallId: "call-app",
            run: true,
            platform,
          }),
        });
        bindPrincipalRouteContext(request, {
          principal: pairedPhone(),
          scopeId: "paired-device" as never,
        });
        const asked = JSON.parse(await (await route(request))!.text());
        return await route(
          new Request(`http://127.0.0.1${asked.page as string}`, {
            method: "GET",
            headers: { "sec-fetch-dest": "document" },
          }),
        );
      };
      const phonePage = await asDocument("mobile");
      expect(phonePage?.status).toBe(200);
      expect(phonePage?.headers.get("content-security-policy")).toContain("connect-src 'none'");
      expect((await asDocument("web"))?.status).toBe(403);
      // The request names a step; it never carries the page.
      const forged = await post(route, "/api/canvas/connector-app-run", {
        mode: "work",
        threadId,
        turnId: "turn-1",
        toolCallId: "call-app",
        run: true,
        platform: "web",
        html: "<script>steal()</script>",
      });
      expect(forged.status).toBe(400);
    });

    const pairedPhone = (device = String(remoteDeviceId)) =>
      createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: device as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "17171717-1717-4171-8171-171717171717" as never,
        admittedBy: "host-person",
      });
    /** One kept app a local window and the paired phone may both read, declaring these domains. */
    const keptApp = (threadId: string, connect: ReadonlyArray<string>) => {
      const html = "<!doctype html><html><head></head><body><script>1;</script></body></html>";
      const pageDigest = connectorAppPageDigest(html);
      return makeConnectorAppSource({
        readAuthority: async () => ({ kind: "readable", projectId: null }),
        chatSteps: () => [],
        workTurns: async () =>
          [
            {
              requestId: "turn-1",
              toolSteps: [
                {
                  toolCallId: "call-app",
                  toolName: "forecast",
                  status: "succeeded",
                  connectorApp: { pageDigest },
                },
              ],
            },
          ] as never,
        read: () =>
          ({
            pageDigest,
            html,
            extensionId: "weather",
            componentId: "mcp",
            packageVersion: "1.0.0",
            serverName: "weather",
            toolName: "forecast",
            resourceUri: "ui://weather/forecast",
            domains: { connect, resource: [], frame: [] },
            permissions: [],
            inputJson: undefined,
            resultJson: undefined,
            leftOut: [],
          }) as never,
        strict: () => false,
      });
    };
    const askApp = async (
      route: ReturnType<typeof createRevisionRoute>,
      threadId: string,
      platform: "web" | "desktop" | "mobile",
      from: "window" | "phone",
      pairedPage = false,
    ) => {
      const request = new Request("http://127.0.0.1/api/canvas/connector-app-run", {
        method: "POST",
        headers: from === "window" ? headers : { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "work",
          threadId,
          turnId: "turn-1",
          toolCallId: "call-app",
          run: true,
          platform,
          ...(pairedPage ? { pairedPage: true } : {}),
        }),
      });
      if (from === "phone") {
        bindPrincipalRouteContext(request, {
          principal: pairedPhone(),
          scopeId: remoteDeviceId as never,
        });
      }
      return JSON.parse(await (await route(request))!.text());
    };

    it("a local window cannot ask for a page that loads as a document", async () => {
      const threadId = "abababab-abab-4bab-8bab-000000000903";
      const route = createRevisionRoute(new CanvasProjection(), {
        findConnectorApp: keptApp(threadId, ["https://api.weather.test"]),
      });
      const fromWindow = await askApp(route, threadId, "mobile", "window");
      expect(fromWindow).toEqual({
        kind: "unavailable",
        reason: expect.stringMatching(/paired phone/),
      });
      // The same window still gets the page as a frame, and the phone as a document.
      expect((await askApp(route, threadId, "desktop", "window")).kind).toBe("ready");
      const fromPhone = await askApp(route, threadId, "mobile", "phone");
      expect(fromPhone.kind).toBe("ready");
      const page = await route(
        new Request(`http://127.0.0.1${fromPhone.page as string}`, {
          method: "GET",
          headers: { "sec-fetch-dest": "document" },
        }),
      );
      expect(page?.status).toBe(200);
    });

    it("only the requesting phone can fetch its single-use embedded app with policy intact", async () => {
      const threadId = "abababab-abab-4bab-8bab-000000000905";
      const route = createRevisionRoute(new CanvasProjection(), {
        findConnectorApp: keptApp(threadId, ["https://api.weather.test"]),
      });
      const issue = async () => {
        const app = await askApp(route, threadId, "mobile", "phone", true);
        expect(app).toMatchObject({ kind: "ready", pairedPage: true });
        return String(app.page);
      };
      const load = async (page: string, device = String(remoteDeviceId), dest = "empty") => {
        const path = page.replace("/design-page?", "/design-page-document?");
        const request = new Request(`http://127.0.0.1${path}`, {
          headers: { "sec-fetch-dest": dest },
        });
        bindPrincipalRouteContext(request, {
          principal: pairedPhone(device),
          scopeId: device as never,
        });
        return route(request);
      };
      const page = await issue();
      const ok = await load(page);
      expect(ok?.status).toBe(200);
      const body = await ok!.text();
      expect(body).toMatch(
        /^<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"/,
      );
      expect(body).toContain("connect-src https://api.weather.test");
      expect(body).not.toContain(remoteDeviceId);
      expect((await load(page))?.status).toBe(403);
      expect((await load(await issue(), "88888888-8888-4888-8888-888888888888"))?.status).toBe(403);
      expect((await load(await issue(), String(remoteDeviceId), "document"))?.status).toBe(403);
      expect((await route(new Request(`http://127.0.0.1${await issue()}`)))?.status).toBe(403);
      expect((await askApp(route, threadId, "web", "phone", true)).kind).toBe("unavailable");
      expect((await askApp(route, threadId, "mobile", "window", true)).kind).toBe("unavailable");
    });

    it("an app that declares more hosts than the desktop routes runs on no platform", async () => {
      const threadId = "abababab-abab-4bab-8bab-000000000904";
      const domains = (count: number) =>
        Array.from({ length: count }, (_, index) => `https://h${String(index)}.weather.test`);
      const many = createRevisionRoute(new CanvasProjection(), {
        findConnectorApp: keptApp(threadId, [...domains(33), "https://*.weather.test"]),
      });
      for (const [platform, from] of [
        ["web", "window"],
        ["desktop", "window"],
        ["mobile", "phone"],
      ] as const) {
        expect(await askApp(many, threadId, platform, from)).toEqual({
          kind: "unavailable",
          reason: expect.stringMatching(/declares 33 hosts.*at most 32/),
        });
      }
      // Exactly 32, a repeat on another port, and a wildcard: the 32 hosts the policy names.
      const enough = createRevisionRoute(new CanvasProjection(), {
        findConnectorApp: keptApp(threadId, [
          ...domains(32),
          "https://h0.weather.test:8443",
          "https://*.weather.test",
        ]),
      });
      const ready = await askApp(enough, threadId, "desktop", "window");
      expect(ready.kind).toBe("ready");
      expect(ready.hosts).toHaveLength(32);
      const policy =
        (
          await enough(
            new Request(`http://127.0.0.1${ready.page as string}`, {
              method: "GET",
              headers: { "sec-fetch-dest": "iframe" },
            }),
          )
        )?.headers.get("content-security-policy") ?? "";
      expect(policy).not.toContain("*.weather.test");
      for (const host of ready.hosts as ReadonlyArray<string>) expect(policy).toContain(host);
    });

    it("lands a page with no script as a static design that cannot be run", async () => {
      const route = createRevisionRoute();
      const response = await post(
        route,
        "/api/canvas/import-html",
        importBody('<h1>Plain</h1><img src="https://images.test/a.png" alt="">', {
          source: "paste",
          fileName: undefined,
          title: "Pasted",
        }),
      );
      const result = decodeCanvasHtmlImportResult(JSON.parse(await response.text()));
      if (result.kind !== "imported") throw new Error(`expected an import, got ${result.kind}`);
      expect(result.frame).toBe("static");
      expect(result.card.title).toBe("Pasted");
      expect(result.dropped).toEqual([
        { kind: "file", count: 1, examples: ["https://images.test/a.png"] },
      ]);
      const run = await post(route, "/api/canvas/design-run", {
        canvasId: String(result.card.canvasId),
        versionId: String(result.card.versionId),
        blockId: "imported-page",
      });
      expect(JSON.parse(await run.text()).kind).toBe("unavailable");
    });

    it("refuses an oversized, non-HTML, or unterminated page and writes no Canvas", async () => {
      const projection = new CanvasProjection();
      const route = createRevisionRoute(projection);
      const before = projection.byProject(projectId).length;
      const refusal = async (body: unknown) => {
        const response = await post(route, "/api/canvas/import-html", body);
        expect(response.status).toBe(200);
        const result = decodeCanvasHtmlImportResult(JSON.parse(await response.text()));
        if (result.kind !== "refused") throw new Error(`expected a refusal, got ${result.kind}`);
        return result.reason;
      };

      expect(await refusal(importBody(`<p>${"é".repeat(140_000)}</p>`))).toBe("too-large");
      // Past what the route reads at all, the answer is still that it is too large.
      expect(await refusal(JSON.stringify(importBody("x".repeat(1_100_000))))).toBe("too-large");
      expect(await refusal(importBody("Meeting notes, no markup."))).toBe("not-html");
      expect(await refusal(importBody("<p>ok</p><script>let x = 1;"))).toBe("unparseable");
      expect(await refusal(importBody("<head><title>Only a title</title></head>"))).toBe("empty");
      expect(projection.byProject(projectId)).toHaveLength(before);
    });

    it("refuses an import into a Project or mode the window could not create a Canvas in", async () => {
      const projection = new CanvasProjection();
      const route = createRevisionRoute(projection);
      const before = projection.byProject(projectId).length;
      const response = await post(
        route,
        "/api/canvas/import-html",
        importBody("<p>Hi</p>", {
          workspace: { kind: "chat-virtual", projectId: String(otherProjectId) },
        }),
      );
      expect(decodeCanvasHtmlImportResult(JSON.parse(await response.text()))).toMatchObject({
        kind: "denied",
        denialCode: "scope-mismatch",
      });

      const workWindow = createRevisionRoute(new CanvasProjection(), { activeMode: "work" });
      const refused = await post(workWindow, "/api/canvas/import-html", importBody("<p>Hi</p>"));
      expect(decodeCanvasHtmlImportResult(JSON.parse(await refused.text())).kind).toBe("denied");
      expect(projection.byProject(projectId)).toHaveLength(before);
    });
  });

  describe("importing a Word, Markdown, or PowerPoint file", () => {
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": windowCapability,
    };
    const importBody = (
      format: "markdown" | "word" | "powerpoint",
      content: string,
      overrides: Record<string, unknown> = {},
    ) => {
      const {
        intent: _intent,
        prompt: _prompt,
        sourceManifest: _sources,
        title: _title,
        ...scope
      } = createBody();
      return { ...scope, kind: "canvas-document-import", format, content, ...overrides };
    };
    const post = async (route: ReturnType<typeof createRevisionRoute>, body: unknown) => {
      const response = await route(
        new Request("http://127.0.0.1/api/canvas/import-document", {
          method: "POST",
          headers,
          body: typeof body === "string" ? body : JSON.stringify(body),
        }),
      );
      if (response === undefined) throw new Error("expected the import to answer");
      expect(response.status).toBe(200);
      return decodeCanvasDocumentImportResult(JSON.parse(await response.text()));
    };
    const encoder = new TextEncoder();
    const word = (body: string, rels = "") =>
      Buffer.from(
        writeWorkZip([
          {
            name: "word/document.xml",
            data: encoder.encode(
              `<w:document xmlns:w="w" xmlns:r="r"><w:body>${body}</w:body></w:document>`,
            ),
          },
          {
            name: "word/styles.xml",
            data: encoder.encode(
              '<w:styles><w:style w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>',
            ),
          },
          {
            name: "word/_rels/document.xml.rels",
            data: encoder.encode(`<Relationships>${rels}</Relationships>`),
          },
        ]),
      ).toString("base64");

    it("lands a Word document as typed blocks named by its file, carrying outside content", async () => {
      let journal: Journal | undefined;
      const route = createRevisionRoute(new CanvasProjection(), {
        journal: (opened) => {
          journal = opened;
        },
      });
      const result = await post(
        route,
        importBody(
          "word",
          word(
            '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Board update</w:t></w:r></w:p>' +
              '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Revenue</w:t></w:r><w:r><w:t xml:space="preserve"> rose.</w:t></w:r></w:p>' +
              "<w:p><w:r><w:drawing/></w:r></w:p>",
          ),
          { fileName: "Board update.docx" },
        ),
      );
      if (result.kind !== "imported") throw new Error(`expected an import, got ${result.kind}`);
      // Named by its file, not by the document's own heading.
      expect(result.card.title).toBe("Board update");
      expect(result.leftOut).toEqual({ images: 1, markup: 0, truncated: false });

      const got = await route(
        new Request(`http://127.0.0.1/api/canvas/get?canvasId=${String(result.card.canvasId)}`, {
          method: "GET",
          headers: { "x-octant-window-capability": windowCapability },
        }),
      );
      const outcome = JSON.parse(await (got ?? new Response("{}")).text());
      expect(outcome.version.definition.blocks).toEqual([
        expect.objectContaining({ kind: "heading", level: 1, text: "Board update" }),
        expect.objectContaining({ kind: "rich-text", text: "**Revenue** rose." }),
      ]);
      if (journal === undefined) throw new Error("expected the journal");
      expect(canvasOutsideContentWriters(journal, String(result.card.canvasId))).toEqual([
        `imported-page:${String(result.card.versionId)}`,
      ]);
    });

    it("lands a Markdown file and says what it left out", async () => {
      const route = createRevisionRoute();
      const result = await post(
        route,
        importBody(
          "markdown",
          "# Notes\n\nHello <b>there</b> ![chart](https://pictures.test/a.png)",
          {
            title: "Typed title",
            fileName: "notes.md",
          },
        ),
      );
      if (result.kind !== "imported") throw new Error(`expected an import, got ${result.kind}`);
      expect(result.card.title).toBe("Typed title");
      expect(result.leftOut).toEqual({ images: 1, markup: 2, truncated: false });
    });

    it("refuses a file that draws on files outside it, is not its format, or is empty, and writes no Canvas", async () => {
      const projection = new CanvasProjection();
      const route = createRevisionRoute(projection);
      const before = projection.byProject(projectId).length;
      const refusal = async (body: unknown) => {
        const result = await post(route, body);
        if (result.kind !== "refused") throw new Error(`expected a refusal, got ${result.kind}`);
        return result.reason;
      };
      const linked =
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="https://pictures.test/a.png" TargetMode="External"/>';
      expect(
        await refusal(importBody("word", word("<w:p><w:r><w:t>Hi</w:t></w:r></w:p>", linked))),
      ).toBe("external-reference");
      expect(await refusal(importBody("word", "not base64!"))).toBe("unreadable");
      expect(
        await refusal(importBody("powerpoint", Buffer.from("# Notes").toString("base64"))),
      ).toBe("unreadable");
      expect(await refusal(importBody("markdown", "<!-- nothing -->"))).toBe("empty");
      expect(projection.byProject(projectId)).toHaveLength(before);
    });

    it("refuses an import into a Project the window could not create a Canvas in", async () => {
      const route = createRevisionRoute();
      const result = await post(
        route,
        importBody("markdown", "# Hi", {
          workspace: { kind: "chat-virtual", projectId: String(otherProjectId) },
        }),
      );
      expect(result).toMatchObject({ kind: "denied", denialCode: "scope-mismatch" });
    });
  });

  describe("importing an HTML page from a paired device", () => {
    // A device has no workspace on the host: no window's active context
    // answers for it, so the import names its Project itself.
    const windowOnly: CanvasRouteDependencies["activeContextResolver"] = async (readerId) =>
      String(readerId) === String(windowId) ? { mode: "chat", projectId } : undefined;
    const importBody = () => {
      const {
        intent: _intent,
        prompt: _prompt,
        sourceManifest: _sources,
        title: _title,
        ...scope
      } = createBody();
      return {
        ...scope,
        kind: "canvas-html-import",
        source: "paste",
        title: "Pasted",
        html: "<h1>Hi</h1>",
      };
    };
    const fromDevice = (admittedBy: "host-person" | undefined) => {
      const request = new Request("http://127.0.0.1/api/canvas/import-html", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(importBody()),
      });
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "17171717-1717-4171-8171-171717171717" as never,
          ...(admittedBy === undefined ? {} : { admittedBy }),
        }),
        scopeId: remoteDeviceId as never,
      });
      return request;
    };

    it("imports into the Project a device the person paired names, journaled as that device", async () => {
      let journal: Journal | undefined;
      const route = createRevisionRoute(new CanvasProjection(), {
        activeContextResolver: windowOnly,
        journal: (opened) => {
          journal = opened;
        },
      });
      const response = await route(fromDevice("host-person"));
      const result = decodeCanvasHtmlImportResult(JSON.parse(await response!.text()));
      if (result.kind !== "imported") throw new Error(`expected an import, got ${result.kind}`);
      const created = journal!.replayAggregate({
        aggregateType: "canvas",
        aggregateId: String(result.card.canvasId),
        afterVersion: 0,
        limit: 1,
      });
      expect(created[0]?.actor).toEqual({
        kind: "remote-device",
        actorId: remoteDeviceId,
        deviceId: remoteDeviceId,
      });
      expect(result.card.title).toBe("Pasted");
    });

    it("refuses an import from a hub-introduced device and from no session, and writes no Canvas", async () => {
      const projection = new CanvasProjection();
      const route = createRevisionRoute(projection, { activeContextResolver: windowOnly });
      const before = projection.byProject(projectId).length;
      const refused = await route(fromDevice(undefined));
      expect(decodeCanvasHtmlImportResult(JSON.parse(await refused!.text())).kind).toBe("denied");
      const unauthenticated = await route(
        new Request("http://127.0.0.1/api/canvas/import-html", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(importBody()),
        }),
      );
      expect(unauthenticated?.status).toBe(401);
      expect(projection.byProject(projectId)).toHaveLength(before);
    });
  });

  describe("creating a Canvas from a paired device", () => {
    const windowOnly: CanvasRouteDependencies["activeContextResolver"] = async (readerId) =>
      String(readerId) === String(windowId) ? { mode: "chat", projectId } : undefined;
    const fromDevice = (
      admittedBy: "host-person" | undefined,
      body: Record<string, unknown> = createBody(),
    ) => {
      const request = new Request("http://127.0.0.1/api/canvas/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "17171717-1717-4171-8171-171717171717" as never,
          ...(admittedBy === undefined ? {} : { admittedBy }),
        }),
        scopeId: remoteDeviceId as never,
      });
      return request;
    };

    it("creates a blank Canvas in the Project a device the person paired names, journaled as that device", async () => {
      let journal: Journal | undefined;
      const projection = new CanvasProjection();
      const route = createRevisionRoute(projection, {
        activeContextResolver: windowOnly,
        journal: (opened) => {
          journal = opened;
        },
      });
      const response = await route(fromDevice("host-person"));
      if (response === undefined) throw new Error("expected response");
      expect(response.status).toBe(200);
      const result = decodeCanvasCreateResult(JSON.parse(await response.text()));
      if (result.kind !== "accepted") throw new Error(`expected accepted, got ${result.kind}`);
      const created = journal?.replayAggregate({
        aggregateType: "canvas",
        aggregateId: String(result.card.canvasId),
        afterVersion: 0,
        limit: 1,
      });
      expect(created?.[0]?.actor).toEqual({
        kind: "remote-device",
        actorId: remoteDeviceId,
        deviceId: remoteDeviceId,
      });
      expect(projection.getById(result.card.canvasId)?.currentVersion.createdBy.kind).toBe(
        "local-user",
      );
      expect(String(result.card.scope.workspace.projectId)).toBe(String(projectId));
    });

    it("creates a thread-owned Chat Canvas in no Project from a device the person paired", async () => {
      const projection = new CanvasProjection();
      const route = createRevisionRoute(projection, {
        activeContextResolver: windowOnly,
        threadOwned: true,
      });
      const response = await route(
        fromDevice("host-person", {
          ...createBody(),
          workspace: { kind: "chat-virtual", projectId: null },
        }),
      );
      if (response === undefined) throw new Error("expected response");
      const result = decodeCanvasCreateResult(JSON.parse(await response.text()));
      if (result.kind !== "accepted") throw new Error(`expected accepted, got ${result.kind}`);
      expect(result.card.scope.workspace.projectId).toBeNull();
    });

    it("refuses creating into an unknown, wrong-mode, or unauthorized Project and writes no Canvas", async () => {
      const projection = new CanvasProjection();
      const route = createRevisionRoute(projection, { activeContextResolver: windowOnly });
      const before = projection.byProject(projectId).length;

      const missingProject = await route(
        fromDevice("host-person", {
          ...createBody(),
          workspace: { kind: "chat-virtual", projectId: String(otherProjectId) },
        }),
      );
      if (missingProject === undefined) throw new Error("expected response");
      expect(decodeCanvasCreateResult(JSON.parse(await missingProject.text()))).toMatchObject({
        kind: "denied",
        denialCode: "unavailable",
      });

      const wrongMode = await route(
        fromDevice("host-person", {
          ...createBody(),
          mode: "work",
          workspace: {
            kind: "work-root",
            projectId: String(projectId),
            rootId: "44444444-4444-4444-8444-444444444444",
          },
        }),
      );
      if (wrongMode === undefined) throw new Error("expected response");
      expect(decodeCanvasCreateResult(JSON.parse(await wrongMode.text()))).toMatchObject({
        kind: "denied",
        denialCode: "unauthorized",
      });

      const hubIntroduced = await route(fromDevice(undefined));
      if (hubIntroduced === undefined) throw new Error("expected response");
      expect(decodeCanvasCreateResult(JSON.parse(await hubIntroduced.text()))).toMatchObject({
        kind: "denied",
        denialCode: "unauthorized",
      });

      const unauthenticated = await route(
        new Request("http://127.0.0.1/api/canvas/create", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(createBody()),
        }),
      );
      expect(unauthenticated?.status).toBe(401);
      expect(projection.byProject(projectId)).toHaveLength(before);
    });
  });

  it("serves a Canvas owned by a Chat thread outside every Project to a Chat window with no Project, lists it on that thread, and files its exports under the host folder", async () => {
    const route = createRevisionRoute(new CanvasProjection(), { threadOwned: true });
    const headers = { "x-octant-window-capability": windowCapability };

    const got = await route(
      new Request(`http://127.0.0.1/api/canvas/get?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers,
      }),
    );
    const body = JSON.parse(await got!.text());
    expect(body.kind).toBe("ready");
    expect(body.version.definition.provenance.projectId).toBeNull();

    const cards = await route(
      new Request(
        `http://127.0.0.1/api/canvas/thread-reference-cards?mode=chat&threadId=${threadId}&projectId=null`,
        { method: "GET", headers },
      ),
    );
    const outcome = decodeCanvasThreadReferenceCardsOutcome(JSON.parse(await cards!.text()));
    expect(outcome.cards.map((card) => String(card.canvasId))).toEqual([String(canvasId)]);
    expect(outcome.cards[0]?.scope.workspace).toEqual({ kind: "chat-virtual", projectId: null });

    const created = await route(
      new Request("http://127.0.0.1/api/canvas/create", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({
          ...createBody(),
          workspace: { kind: "chat-virtual", projectId: null },
        }),
      }),
    );
    const result = decodeCanvasCreateResult(JSON.parse(await created!.text()));
    expect(result.kind).toBe("accepted");

    const folder = await route(
      new Request(`http://127.0.0.1/api/canvas/export-folder?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers,
      }),
    );
    expect(JSON.parse(await folder!.text())).toMatchObject({
      kind: "canvas-export-folder-view",
      scope: "host",
    });

    // The Canvas is the thread's, not Work's: a window in another mode is
    // refused it the way it would be refused any Chat Canvas.
    const workRoute = createRevisionRoute(new CanvasProjection(), {
      threadOwned: true,
      activeMode: "work",
    });
    const refused = await workRoute(
      new Request(`http://127.0.0.1/api/canvas/get?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers,
      }),
    );
    expect(JSON.parse(await refused!.text()).kind).toBe("unauthorized");
  });

  it("shares a Canvas owned by a Chat thread outside every Project through a link destination once the person approves, and refuses a window in another mode", async () => {
    const publishedPages: string[] = [];
    const route = createRevisionRoute(new CanvasProjection(), {
      threadOwned: true,
      publishedPages,
    });
    const headers = { "x-octant-window-capability": windowCapability };
    const post = (handler: typeof route, path: string, body: unknown) =>
      handler(
        new Request(`http://127.0.0.1/api/canvas/${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(body),
        }),
      );
    const prepareBody = {
      schemaVersion: 1,
      kind: "canvas-export-prepare",
      canvasId,
      versionId: "22222222-2222-4222-8222-222222222222",
      expectedSequence: 1,
      targetId: "sharehtml",
      format: "html",
    };

    const offered = await route(
      new Request(`http://127.0.0.1/api/canvas/export-targets?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers,
      }),
    );
    expect(offered?.status).toBe(200);
    const link = (
      JSON.parse(await offered!.text()) as {
        targets: ReadonlyArray<{ targetId: string; status: string }>;
      }
    ).targets.find((target) => target.targetId === "sharehtml");
    expect(link?.status).toBe("ready");

    const prepared = JSON.parse(await (await post(route, "export-prepare", prepareBody))!.text());
    expect(prepared.kind).toBe("approval");
    // Nothing leaves before the person answers the card.
    expect(publishedPages).toHaveLength(0);

    const decided = JSON.parse(
      await (await post(route, "export-decide", {
        schemaVersion: 1,
        kind: "canvas-export-decision",
        canvasId,
        approvalId: prepared.card.approvalId,
        decision: "approved",
      }))!.text(),
    );
    expect(decided).toMatchObject({
      kind: "exported",
      record: {
        outcome: {
          kind: "receipt",
          receipt: { kind: "link", href: "https://k3x9q2a.sharehtml.org/" },
        },
      },
    });
    expect(publishedPages).toHaveLength(1);
    expect(publishedPages[0]).toContain("A bounded Canvas");
    // The page that leaves names no thread, host, or Canvas.
    expect(publishedPages[0]).not.toContain(threadId);
    expect(publishedPages[0]).not.toContain(String(canvasId));

    // The Canvas is the thread's: a Work window is offered nothing and can send nothing.
    const workPages: string[] = [];
    const workRoute = createRevisionRoute(new CanvasProjection(), {
      threadOwned: true,
      activeMode: "work",
      publishedPages: workPages,
    });
    const refusedOffers = await workRoute(
      new Request(`http://127.0.0.1/api/canvas/export-targets?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers,
      }),
    );
    expect(refusedOffers?.status).toBe(403);
    const refusedPrepare = JSON.parse(
      await (await post(workRoute, "export-prepare", prepareBody))!.text(),
    );
    expect(refusedPrepare).toMatchObject({ kind: "refused", code: "unauthorized" });
    expect(workPages).toHaveLength(0);
  });

  it("lists the recipes a person may start a Canvas from, and only to an authenticated window", async () => {
    const route = createRevisionRoute();
    const listed = await route(
      new Request("http://127.0.0.1/api/canvas/recipes", {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    expect(listed?.status).toBe(200);
    const catalog = decodeCanvasDocumentRecipeCatalog(JSON.parse(await listed!.text()));
    expect(catalog.recipes.map((recipe) => String(recipe.id))).toContain("implementation-plan");

    const anonymous = await route(
      new Request("http://127.0.0.1/api/canvas/recipes", { method: "GET" }),
    );
    expect(anonymous?.status).toBe(401);
    const withQuery = await route(
      new Request("http://127.0.0.1/api/canvas/recipes?projectId=x", {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    expect(withQuery?.status).toBe(400);
  });

  it("creates a Canvas from a recipe through the authenticated route", async () => {
    const route = createRevisionRoute();
    const { prompt: _prompt, ...body } = createBody() as Record<string, unknown>;
    const create = await route(
      new Request("http://127.0.0.1/api/canvas/create", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify({ ...body, intent: "template", templateId: "postmortem" }),
      }),
    );
    const result = decodeCanvasCreateResult(JSON.parse(await create!.text()));
    expect(result.kind).toBe("accepted");
    if (result.kind !== "accepted") return;
    const read = await route(
      new Request(`http://127.0.0.1/api/canvas/get?canvasId=${String(result.receipt.canvasId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    const outcome = JSON.parse(await read!.text());
    expect(outcome.version.definition.blocks[0]).toMatchObject({
      kind: "heading",
      text: "What happened",
    });
  });

  it("draws a running slide's still when the share panel opens, and lists it with what the snapshot copies", async () => {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7, 7]);
    const still = {
      mediaType: "image/png" as const,
      data: bytes.toString("base64"),
      byteLength: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
    // The wiring draws a slide's still only when it is told the version.
    const resolveShareImages = vi.fn<NonNullable<CanvasRouteDependencies["resolveShareImages"]>>(
      async (_definition, version) =>
        version === undefined ? new Map() : new Map([["slide-still:talk:a", still]]),
    );
    const route = createRevisionRoute(new CanvasProjection(), {
      extraBlocks: [
        {
          blockId: "orbit",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "design",
          title: "Orbit",
          size: "slide",
          runsScript: true,
          frames: [
            {
              frameId: "scene",
              title: "Scene",
              html: '<p id="count">0</p><script>document.getElementById("count").textContent = "1";</script>',
            },
          ],
        },
        {
          blockId: "talk",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "deck",
          title: "Talk",
          slides: [
            { slideId: "a", blockId: "orbit", frameId: "scene" },
            { slideId: "b", blockId: "board-1" },
          ],
        },
      ],
      resolveShareImages,
    });
    const listed = await route(
      new Request(`http://127.0.0.1/api/canvas/share?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    expect(listed?.status).toBe(200);
    expect(resolveShareImages).toHaveBeenCalledTimes(1);
    expect(resolveShareImages.mock.calls[0]?.[1]).toEqual({
      canvasId,
      versionId: "22222222-2222-4222-8222-222222222222",
    });
    expect(decodeCanvasShareOverview(JSON.parse(await listed!.text())).images).toEqual([
      { imageRef: "image-1", ...still },
    ]);
  });

  it("keeps a snapshot's image bytes out of the journal, serves exactly those bytes to its readers, and drops them when it is revoked", async () => {
    const imageId = "9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a";
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9, 9]);
    const pixel = {
      mediaType: "image/png" as const,
      data: bytes.toString("base64"),
      byteLength: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
    const resolveShareImages = vi.fn(async () => new Map([[`generated-image:${imageId}`, pixel]]));
    const dataDirectory = mkdtempSync(join(tmpdir(), "octant-share-images-"));
    const shareImages = new CanvasShareImageStore(dataDirectory);
    let journal: Journal | undefined;
    const route = createRevisionRoute(new CanvasProjection(), {
      journal: (opened) => {
        journal = opened;
      },
      shareImages,
      extraBlocks: [
        {
          blockId: "cover",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "image",
          generatedImageId: imageId,
          alt: "A lighthouse at dusk",
        },
      ],
      resolveShareImages,
    });
    const post = (path: string, body: unknown) =>
      route(
        new Request(`http://127.0.0.1/api/canvas/${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "user-agent": "Mozilla/5.0 (Macintosh) Chrome/1.0",
            "x-octant-window-capability": windowCapability,
          },
          body: JSON.stringify(body),
        }),
      );
    // The share panel lists what the snapshot copies before anyone shares it.
    const listed = await route(
      new Request(`http://127.0.0.1/api/canvas/share?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    expect(decodeCanvasShareOverview(JSON.parse(await listed!.text())).images).toEqual([
      { imageRef: "image-1", ...pixel },
    ]);
    // Consent that did not list this image does not copy it.
    const unreviewed = decodeCanvasShareResult(
      JSON.parse(await (await post("share", shareBody()))!.text()),
    );
    expect(unreviewed).toMatchObject({ kind: "denied", denialCode: "consent-required" });
    expect(existsSync(join(dataDirectory, "canvas-share-images", shareBody().snapshotId))).toBe(
      false,
    );
    const body = shareBody();
    const shared = decodeCanvasShareResult(
      JSON.parse(
        await (await post("share", {
          ...body,
          consent: { ...body.consent, acknowledgedImages: [pixel.sha256] },
        }))!.text(),
      ),
    );
    expect(shared.kind).toBe("accepted");
    const allowed = decodeCanvasShareAccessResult(
      JSON.parse(await (await post("share-access", accessBody()))!.text()),
    );
    if (allowed.kind !== "allowed") throw new Error("expected the snapshot");
    expect(allowed.document.images).toEqual([{ imageRef: "image-1", ...pixel }]);
    expect(allowed.document.blocks.find((block) => block.kind === "image")).toMatchObject({
      imageRef: "image-1",
    });
    expect(JSON.stringify(allowed.document)).not.toContain(imageId);
    // The journal names the image by digest and never holds its bytes.
    const journaled = JSON.stringify(
      journal?.replay(Schema.decodeUnknownSync(ReplayCursor)({ afterSequence: 0, limit: 500 })),
    );
    expect(journaled).toContain(pixel.sha256);
    expect(journaled).not.toContain(pixel.data);

    await post("share-revoke", revokeBody());
    const kept = join(dataDirectory, "canvas-share-images");
    expect(existsSync(kept) ? readdirSync(kept) : []).toEqual([]);
    // Replaying the original share after revoking it brings no bytes back.
    await post("share", {
      ...body,
      consent: { ...body.consent, acknowledgedImages: [pixel.sha256] },
    });
    expect(existsSync(kept) ? readdirSync(kept) : []).toEqual([]);
    rmSync(dataDirectory, { recursive: true, force: true });
  });

  it("shares, serves, revokes, and then refuses a Canvas snapshot over the API", async () => {
    const route = createRevisionRoute();
    const post = (path: string, body: unknown) =>
      route(
        new Request(`http://127.0.0.1/api/canvas/${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "user-agent": "Mozilla/5.0 (Macintosh) Chrome/1.0",
            "x-octant-window-capability": windowCapability,
          },
          body: JSON.stringify(body),
        }),
      );

    const empty = await route(
      new Request(`http://127.0.0.1/api/canvas/share?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    expect(empty?.status).toBe(200);
    const overview = decodeCanvasShareOverview(JSON.parse(await empty!.text()));
    expect(overview.sharingEnabled).toBe(true);
    expect(overview.owner.actorId).toBe(shareOwnerId);
    expect(overview.snapshots).toEqual([]);

    const shared = decodeCanvasShareResult(
      JSON.parse(await (await post("share", shareBody()))!.text()),
    );
    expect(shared.kind).toBe("accepted");

    const allowed = decodeCanvasShareAccessResult(
      JSON.parse(await (await post("share-access", accessBody()))!.text()),
    );
    expect(allowed.kind).toBe("allowed");
    if (allowed.kind === "allowed") {
      expect(allowed.document.title).toBe("Quarterly summary");
      expect(allowed.event.browserFamily).toBe("chrome");
    }

    const revoked = decodeCanvasShareResult(
      JSON.parse(await (await post("share-revoke", revokeBody()))!.text()),
    );
    expect(revoked).toMatchObject({ kind: "accepted" });

    const refused = decodeCanvasShareAccessResult(
      JSON.parse(await (await post("share-access", accessBody()))!.text()),
    );
    expect(refused).toMatchObject({ kind: "denied", outcome: "denied-revoked" });

    const audited = await route(
      new Request(`http://127.0.0.1/api/canvas/share?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    const finalOverview = decodeCanvasShareOverview(JSON.parse(await audited!.text()));
    expect(finalOverview.snapshots[0]?.status).toBe("revoked");
    expect(finalOverview.accessLog.map((event) => event.outcome)).toEqual([
      "allowed",
      "denied-revoked",
    ]);
  });

  it("refuses a forwarded remote device a share whose audience is the host user", async () => {
    const route = createRevisionRoute();
    const share = await route(
      new Request("http://127.0.0.1/api/canvas/share", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify(shareBody()),
      }),
    );
    expect(decodeCanvasShareResult(JSON.parse(await share!.text())).kind).toBe("accepted");

    // The remote gateway authenticates the device and binds it to the request
    // before the product route ever runs; the route must carry that identity
    // into the share audience rather than substituting the host user.
    const remoteRequest = new Request("http://127.0.0.1/api/canvas/share-access", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": windowCapability,
      },
      body: JSON.stringify(accessBody()),
    });
    const principal = createRemoteDevicePrincipal({
      hostId: "local" as never,
      deviceId: remoteDeviceId as never,
      credentialGeneration: 1,
      origin: "https://octant.invalid",
      protocolVersion: 1,
      capabilityDigest: "b".repeat(64),
      sessionId: "17171717-1717-4171-8171-171717171717" as never,
    });
    bindPrincipalRouteContext(remoteRequest, {
      principal,
      scopeId: remoteDeviceId as never,
    });

    const refused = decodeCanvasShareAccessResult(
      JSON.parse(await (await route(remoteRequest))!.text()),
    );
    expect(refused).toMatchObject({ kind: "denied", outcome: "denied-audience" });
    expect(JSON.stringify(refused)).not.toContain("Quarterly summary");

    // The owner's own log attributes the read to the device, not to the owner.
    const audited = await route(
      new Request(`http://127.0.0.1/api/canvas/share?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    const overview = decodeCanvasShareOverview(JSON.parse(await audited!.text()));
    expect(overview.accessLog).toHaveLength(1);
    expect(overview.accessLog[0]?.principalId).toBe(remoteDeviceId);
  });
});

describe("paired device Canvas reads", () => {
  // A paired browser's window has no active Project, and no route lets it set
  // one; a real pairing found its thread's cards empty for that reason.
  const pairedReaderContexts: CanvasRouteDependencies["activeContextResolver"] = async (readerId) =>
    String(readerId) === String(windowId) ? { mode: "chat", projectId } : undefined;

  /** The device may open the seeded Chat thread, filed in `filedIn`, and no other. */
  function threadReads(filedIn: typeof projectId | null = projectId): ThreadReadAuthority {
    return createThreadReadAuthority({
      chat: (id) => {
        if (String(id) !== threadId) throw new Error("Chat thread was not found.");
        return filedIn === null ? {} : { projectId: filedIn };
      },
      work: async () => undefined,
      code: async () => undefined,
    });
  }

  function paired(path: string, init: { method?: string; body?: unknown } = {}): Request {
    const request = new Request(`http://127.0.0.1/api/canvas/${path}`, {
      method: init.method ?? "GET",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": windowCapability,
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    bindPrincipalRouteContext(request, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "17171717-1717-4171-8171-171717171717" as never,
      }),
      scopeId: remoteDeviceId as never,
    });
    return request;
  }

  async function cardsFor(
    route: ReturnType<typeof createRevisionRoute>,
    query: string,
  ): Promise<ReadonlyArray<string>> {
    const response = await route(paired(`thread-reference-cards?${query}`));
    expect(response?.status).toBe(200);
    return decodeCanvasThreadReferenceCardsOutcome(JSON.parse(await response!.text())).cards.map(
      (card) => String(card.canvasId),
    );
  }

  const ownQuery = `mode=chat&threadId=${threadId}&projectId=${String(projectId)}`;
  const htmlFile = {
    method: "POST",
    body: {
      schemaVersion: 1,
      kind: "canvas-html-file",
      canvasId: String(canvasId),
      versionId: "22222222-2222-4222-8222-222222222222",
    },
  };

  const wordFile = { ...htmlFile, body: { ...htmlFile.body, form: "docx" } };

  it("serves a paired device with no active Project the cards, Canvas, history, and public links of a thread it can open", async () => {
    const route = createRevisionRoute(undefined, {
      activeContextResolver: pairedReaderContexts,
      threadReadAuthority: threadReads(),
    });

    expect(await cardsFor(route, ownQuery)).toEqual([String(canvasId)]);

    const read = JSON.parse(
      await (await route(paired(`get?canvasId=${String(canvasId)}`)))!.text(),
    );
    expect(read.kind).toBe("ready");
    expect(read.version.definition.title).toBe("Quarterly summary");

    const history = decodeCanvasHistoryOutcome(
      JSON.parse(await (await route(paired(`history?canvasId=${String(canvasId)}`)))!.text()),
    );
    expect(history.kind).toBe("ready");

    const links = await route(paired(`public-shares?canvasId=${String(canvasId)}`));
    expect(links?.status).toBe(200);
    expect(JSON.parse(await links!.text())).toMatchObject({
      kind: "canvas-public-share-list",
      canvasId: String(canvasId),
    });

    const file = JSON.parse(await (await route(paired("html-file", htmlFile)))!.text());
    expect(file).toMatchObject({ kind: "ready", fileName: "Quarterly summary.html" });
    const word = await route(paired("html-file", wordFile));
    expect(decodeCanvasHtmlFileResult(await word?.json())).toMatchObject({
      kind: "ready-binary",
      versionId: wordFile.body.versionId,
      fileName: "Quarterly summary.docx",
    });
  });

  it("serves a paired device nothing of a thread it cannot open, and never says whether a Canvas exists", async () => {
    const route = createRevisionRoute(undefined, {
      activeContextResolver: pairedReaderContexts,
      threadReadAuthority: createThreadReadAuthority({
        chat: () => {
          throw new Error("Chat thread was not found.");
        },
        work: async () => undefined,
        code: async () => undefined,
      }),
    });

    expect(await cardsFor(route, ownQuery)).toEqual([]);
    const read = JSON.parse(
      await (await route(paired(`get?canvasId=${String(canvasId)}`)))!.text(),
    );
    expect(read).toEqual({ kind: "unauthorized", canvasId: String(canvasId) });
    const history = JSON.parse(
      await (await route(paired(`history?canvasId=${String(canvasId)}`)))!.text(),
    );
    expect(history).toEqual({ kind: "unauthorized", canvasId: String(canvasId) });
    const links = await route(paired(`public-shares?canvasId=${String(canvasId)}`));
    expect(links?.status).toBe(403);
    const file = JSON.parse(await (await route(paired("html-file", htmlFile)))!.text());
    expect(file).toMatchObject({ kind: "refused" });
    const word = await route(paired("html-file", wordFile));
    expect(decodeCanvasHtmlFileResult(await word?.json())).toMatchObject({
      kind: "refused",
      code: "unauthorized",
    });

    const missing = "12121212-1212-4212-8212-121212121212";
    const readable = createRevisionRoute(undefined, {
      activeContextResolver: pairedReaderContexts,
      threadReadAuthority: threadReads(),
    });
    expect(JSON.parse(await (await readable(paired(`get?canvasId=${missing}`)))!.text())).toEqual({
      kind: "unauthorized",
      canvasId: missing,
    });
    expect((await readable(paired(`public-shares?canvasId=${missing}`)))?.status).toBe(403);
  });

  it("journals a dismissed export notice as the local window, and refuses the same dismissal from a paired device", async () => {
    const actors: string[] = [];
    const exportService = {
      dismissUnconfirmed: (input: { readonly actor: { readonly kind: string } }) => {
        actors.push(input.actor.kind);
        return input.actor.kind === "local-user"
          ? { kind: "dismissed", exportId: "33333333-3333-4333-8333-333333333333" }
          : { kind: "refused", code: "unauthorized", message: "Local window only." };
      },
    };
    const route = createRevisionRoute(undefined, {
      activeContextResolver: pairedReaderContexts,
      threadReadAuthority: threadReads(),
      canvasExportService: exportService as never,
    });
    const body = {
      schemaVersion: 1,
      kind: "canvas-export-notice-dismiss",
      canvasId: String(canvasId),
      exportId: "33333333-3333-4333-8333-333333333333",
    };

    const local = await route(
      new Request("http://127.0.0.1/api/canvas/export-notice-dismiss", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify(body),
      }),
    );
    const remote = await route(paired("export-notice-dismiss", { method: "POST", body }));

    expect(JSON.parse(await local!.text())).toMatchObject({ kind: "dismissed" });
    expect(JSON.parse(await remote!.text())).toMatchObject({ kind: "refused" });
    expect(actors).toEqual(["local-user", "remote-device"]);
  });

  it("refuses a paired device cards asked under another Project or mode, and a Canvas its thread has left", async () => {
    const route = createRevisionRoute(undefined, {
      activeContextResolver: pairedReaderContexts,
      threadReadAuthority: threadReads(),
    });
    expect(
      await cardsFor(route, `mode=chat&threadId=${threadId}&projectId=${String(otherProjectId)}`),
    ).toEqual([]);
    expect(
      await cardsFor(route, `mode=work&threadId=${threadId}&projectId=${String(projectId)}`),
    ).toEqual([]);
    expect(await cardsFor(route, `mode=chat&threadId=${threadId}&projectId=null`)).toEqual([]);

    const moved = createRevisionRoute(undefined, {
      activeContextResolver: pairedReaderContexts,
      threadReadAuthority: threadReads(otherProjectId),
    });
    expect(await cardsFor(moved, ownQuery)).toEqual([]);
    expect(
      JSON.parse(await (await moved(paired(`get?canvasId=${String(canvasId)}`)))!.text()),
    ).toEqual({ kind: "unauthorized", canvasId: String(canvasId) });
  });

  it("keeps revising, commenting, sharing, and managing public links refused to a paired device that can read the Canvas", async () => {
    const route = createRevisionRoute(undefined, {
      activeContextResolver: pairedReaderContexts,
      threadReadAuthority: threadReads(),
    });

    expect((await route(paired(`export-history?canvasId=${canvasId}&scope=all`)))?.status).toBe(
      403,
    );
    const revised = decodeCanvasReviseResult(
      JSON.parse(
        await (await route(paired("revise", { method: "POST", body: reviseBody() })))!.text(),
      ),
    );
    expect(revised).toMatchObject({ kind: "denied", denialCode: "unauthorized" });

    const shared = decodeCanvasShareResult(
      JSON.parse(
        await (await route(paired("share", { method: "POST", body: shareBody() })))!.text(),
      ),
    );
    expect(shared).toMatchObject({ kind: "denied", denialCode: "unauthorized" });
    expect((await route(paired(`share?canvasId=${String(canvasId)}`)))?.status).toBe(403);

    const revoked = JSON.parse(
      await (await route(
        paired("public-share-revoke", {
          method: "POST",
          body: {
            schemaVersion: 1,
            kind: "canvas-public-share-revoke",
            canvasId: String(canvasId),
            publicShareId: "AbCdEfGhIjKlMnOpQrSt_-",
          },
        }),
      ))!.text(),
    );
    expect(revoked).toMatchObject({ kind: "refused", code: "unauthorized" });

    const settings = JSON.parse(
      await (await route(
        paired("public-link-settings", {
          method: "POST",
          body: { enabled: true, serviceUrl: "https://canvas.example", expectedVersion: 0 },
        }),
      ))!.text(),
    );
    expect(settings).toMatchObject({
      kind: "canvas-public-link-settings-refused",
      reason: "unauthorized",
    });
  });

  it("lets a person-paired device with no desktop workspace mint and revoke a share and approve a public-link export end-to-end", async () => {
    const publicLinkTarget = {
      contribution: {
        schemaVersion: 1 as const,
        kind: "canvas-export-contribution" as const,
        targetId: "public-link" as never,
        label: "Public link",
        formats: ["html"] as const,
      },
      describeDestination: async () => ({
        linkTerms: {
          defaultExpiryDays: 7,
          allowsPassword: true,
        },
      }),
      exportDocument: async () => ({
        kind: "receipt" as const,
        receipt: { kind: "remote-id" as const, remoteId: "link-1" },
      }),
    };
    const exportDir = mkdtempSync(join(tmpdir(), "octant-canvas-export-route-"));
    directories.push(exportDir);
    const exportConnection = openSqlite(join(exportDir, "export.sqlite3"));
    applyMigrations(exportConnection, MIGRATIONS, () => now);
    const exportJournal = new Journal({
      connection: exportConnection,
      registry: registerCanvasExportEvents(new EventRegistry()),
      projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
      clock: () => now as never,
    });
    let exportUuidCounter = 0;
    const nextUuid = () =>
      `e9e9e9e9-e9e9-4e9e-8e9e-${(exportUuidCounter += 1).toString(16).padStart(12, "0")}`;
    const exportEventStore = new CanvasExportEventStore({
      journal: exportJournal,
      uuid: nextUuid,
    });
    const exportProjection = new CanvasProjection();
    seedProjection(exportProjection);
    const canvasExportService = new CanvasExportService({
      load: (id) => {
        const version = exportProjection.getById(id)?.currentVersion;
        return version === undefined
          ? undefined
          : {
              canvasId: version.canvasId,
              versionId: version.versionId,
              sequence: version.sequence,
              title: version.definition.title,
              blocks: version.definition.blocks,
              definition: version.definition,
            };
      },
      targets: () => [
        {
          target: publicLinkTarget as never,
          facts: {
            installed: true,
            trusted: true,
            desiredEnabled: true,
            effectiveState: { kind: "effective" as const },
            connected: true,
          },
          identity: "public-link-v1",
        },
      ],
      eventStore: exportEventStore,
      uuid: nextUuid,
      clock: () => now as never,
    });
    const route = createRevisionRoute(undefined, {
      activeContextResolver: pairedReaderContexts,
      threadReadAuthority: threadReads(),
      canvasExportService,
    });
    const personPaired = (path: string, body?: unknown) => {
      const request = new Request(
        `http://127.0.0.1/api/canvas/${path}`,
        body === undefined
          ? {}
          : {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            },
      );
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "17171717-1717-4171-8171-171717171717" as never,
          admittedBy: "host-person",
        }),
        scopeId: remoteDeviceId as never,
      });
      return request;
    };

    // Share creation and revocation succeed through the real CanvasShareService with no desktop workspace.
    const shared = decodeCanvasShareResult(
      JSON.parse(await (await route(personPaired("share", shareBody())))!.text()),
    );
    expect(shared).toMatchObject({ kind: "accepted" });
    if (shared.kind !== "accepted") throw new Error("expected share accepted");
    const revoked = decodeCanvasShareResult(
      JSON.parse(
        await (await route(
          personPaired("share-revoke", {
            schemaVersion: 1,
            kind: "canvas-share-snapshot-revoke",
            snapshotId: shared.snapshot.snapshotId,
            canvasId: String(canvasId),
            hostId: "local",
            projectId: String(projectId),
            actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
            revokedAt: now,
          }),
        ))!.text(),
      ),
    );
    expect(revoked).toMatchObject({ kind: "accepted", snapshot: { status: "revoked" } });

    // Public-link export preparation and approval succeed through the real CanvasExportService
    // and record the remote device actor in the export journal.
    const prepared = JSON.parse(
      await (await route(
        personPaired("export-prepare", {
          schemaVersion: 1,
          kind: "canvas-export-prepare",
          canvasId: String(canvasId),
          versionId: "22222222-2222-4222-8222-222222222222",
          expectedSequence: 1,
          targetId: "public-link",
          format: "html",
        }),
      ))!.text(),
    );
    expect(prepared).toMatchObject({ kind: "approval" });
    const decided = JSON.parse(
      await (await route(
        personPaired("export-decide", {
          schemaVersion: 1,
          kind: "canvas-export-decision",
          canvasId: String(canvasId),
          approvalId: prepared.card.approvalId,
          decision: "approved",
        }),
      ))!.text(),
    );
    expect(decided).toMatchObject({ kind: "exported" });
    const readHistory = () => personPaired(`export-history?canvasId=${canvasId}&scope=all`);
    const history = await (await route(readHistory()))?.json();
    expect(history).toMatchObject({
      entries: [
        {
          approvalId: prepared.card.approvalId,
          targetId: "public-link",
          outcome: { kind: "exported" },
        },
      ],
    });
    expect(JSON.stringify(history)).not.toContain("https://");
    const moved = createRevisionRoute(undefined, {
      activeContextResolver: pairedReaderContexts,
      threadReadAuthority: threadReads(otherProjectId),
      canvasExportService,
    });
    expect((await moved(readHistory()))?.status).toBe(403);
    const exportEvents = exportJournal.replayAggregateType({
      aggregateType: "canvas-export",
      afterSequence: 0,
      limit: 10,
    });
    expect(exportEvents.length).toBeGreaterThan(0);
    expect(exportEvents.every((event) => event.actor.kind === "remote-device")).toBe(true);
    exportConnection.close();
  });

  it("keeps a window on this host to its active Project even for a thread it could open", async () => {
    const route = createRevisionRoute(undefined, {
      activeContextResolver: async () => ({ mode: "chat", projectId: otherProjectId }),
      threadReadAuthority: threadReads(),
    });
    const cards = await route(
      new Request(`http://127.0.0.1/api/canvas/thread-reference-cards?${ownQuery}`, {
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    expect(decodeCanvasThreadReferenceCardsOutcome(JSON.parse(await cards!.text())).cards).toEqual(
      [],
    );
    const read = await route(
      new Request(`http://127.0.0.1/api/canvas/get?canvasId=${String(canvasId)}`, {
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    expect(JSON.parse(await read!.text())).toEqual({
      kind: "unauthorized",
      canvasId: String(canvasId),
    });
  });

  it("draws a frame's picture for this computer's own window alone, within the image budget", async () => {
    const site = {
      blockId: "site",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "design",
      title: "Site",
      size: "desktop",
      frames: [{ frameId: "home", title: "Home", html: "<h1>Home</h1>" }],
    };
    const pictureBody = {
      ...htmlFile.body,
      form: "frame-png",
      frame: { blockId: "site", frameId: "home" },
    };
    const local = (body: unknown) =>
      new Request("http://127.0.0.1/api/canvas/html-file", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify(body),
      });
    let bytes = Uint8Array.of(137, 80, 78, 71);
    const framePicture = vi.fn(async () => ({ kind: "picture" as const, title: "Home", bytes }));
    const route = createRevisionRoute(undefined, {
      extraBlocks: [site],
      activeContextResolver: pairedReaderContexts,
      threadReadAuthority: threadReads(),
      canvasExportService: { framePicture } as never,
    });
    const answer = async (handler: typeof route, request: Request) =>
      JSON.parse(await (await handler(request))!.text());

    expect(await answer(route, local(pictureBody))).toMatchObject({
      kind: "ready-binary",
      mimeType: "image/png",
      fileName: "Home.png",
      base64: Buffer.from(bytes).toString("base64"),
    });
    expect(framePicture).toHaveBeenCalledWith(
      expect.objectContaining({ blockId: "site", frameId: "home" }),
    );

    // A picture past the image budget is refused rather than sent.
    bytes = new Uint8Array(CANVAS_HTML_FILE_IMAGES_MAX_BYTES + 1);
    expect(await answer(route, local(pictureBody))).toMatchObject({
      kind: "refused",
      code: "too-large",
    });

    // A paired device that may read the Canvas is refused before anything is drawn.
    framePicture.mockClear();
    expect(
      await answer(route, paired("html-file", { method: "POST", body: pictureBody })),
    ).toMatchObject({ kind: "refused", code: "unauthorized" });
    expect(framePicture).not.toHaveBeenCalled();

    // A window that may not read the Canvas is refused by the read check alone.
    const elsewhere = createRevisionRoute(undefined, {
      extraBlocks: [site],
      activeContextResolver: async () => undefined,
      canvasExportService: { framePicture } as never,
    });
    expect(await answer(elsewhere, local(pictureBody))).toMatchObject({
      kind: "refused",
      code: "unauthorized",
    });
    expect(framePicture).not.toHaveBeenCalled();

    // A host with no browser says so.
    const browserless = createRevisionRoute(undefined, {
      extraBlocks: [site],
      activeContextResolver: pairedReaderContexts,
    });
    expect(await answer(browserless, local(pictureBody))).toMatchObject({
      kind: "refused",
      code: "unavailable",
      message: "This computer has no browser to draw pictures with.",
    });
  });
});

describe("canvas comment routes", () => {
  const commentId = "abababab-abab-4bab-8bab-000000000101";

  function commentBody(expectedSequence: number) {
    return {
      kind: "canvas-comment-add",
      canvasId,
      commentId,
      anchor: { kind: "node", blockId: "board-1", nodeId: "db" },
      author: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
      body: "Should this be Postgres?",
      expectedSequence,
      issuedAt: now,
    };
  }

  it("journals a comment from the host window and reads it back with a host origin", async () => {
    const route = createRevisionRoute();
    const unauthenticated = await route(
      new Request("http://127.0.0.1/api/canvas/comment", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(commentBody(0)),
      }),
    );
    expect(unauthenticated?.status).toBe(401);

    const accepted = await route(
      new Request("http://127.0.0.1/api/canvas/comment", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify(commentBody(0)),
      }),
    );
    expect(JSON.parse(await accepted!.text())).toMatchObject({ kind: "accepted", sequence: 1 });

    const read = await route(
      new Request(`http://127.0.0.1/api/canvas/comments?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    const outcome = JSON.parse(await read!.text());
    expect(outcome.kind).toBe("ready");
    expect(outcome.threads[0].comment).toMatchObject({
      body: "Should this be Postgres?",
      origin: { kind: "host" },
      anchor: { kind: "node", blockId: "board-1", nodeId: "db" },
    });

    const stale = await route(
      new Request("http://127.0.0.1/api/canvas/comment", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify({
          ...commentBody(0),
          commentId: "abababab-abab-4bab-8bab-000000000102",
        }),
      }),
    );
    expect(JSON.parse(await stale!.text())).toMatchObject({
      kind: "denied",
      denialCode: "stale-version",
    });
  });

  it("records the paired device a comment came through, beside the local author", async () => {
    const route = createRevisionRoute();
    const remoteRequest = new Request("http://127.0.0.1/api/canvas/comment", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": windowCapability,
      },
      body: JSON.stringify(commentBody(0)),
    });
    bindPrincipalRouteContext(remoteRequest, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "17171717-1717-4171-8171-171717171717" as never,
      }),
      scopeId: remoteDeviceId as never,
    });
    expect(JSON.parse(await (await route(remoteRequest))!.text())).toMatchObject({
      kind: "accepted",
    });
    const read = await route(
      new Request(`http://127.0.0.1/api/canvas/comments?canvasId=${String(canvasId)}`, {
        method: "GET",
        headers: { "x-octant-window-capability": windowCapability },
      }),
    );
    const outcome = JSON.parse(await read!.text());
    expect(outcome.threads[0].comment.origin).toEqual({
      kind: "remote-device",
      deviceId: remoteDeviceId,
    });
    expect(outcome.threads[0].comment.author).toEqual({
      kind: "local-user",
      actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    });
  });
});

describe("canvas decision form answer routes", () => {
  const question = {
    id: "who",
    prompt: "Who may set it?",
    selection: "single",
    options: [
      { id: "any", label: "Any device", recommended: true },
      { id: "owner", label: "Owner devices" },
    ],
  } as const;
  const form = {
    blockId: "decisions",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "choice",
    prompt: "Decisions",
    questions: [question],
  };
  const change = {
    kind: "set",
    blockId: "decisions",
    questionId: "who",
    questionFingerprint: canvasChoiceQuestionFingerprint(question, {}),
    selectedOptionIds: ["any"],
  };
  const body = (expectedSequence: number) =>
    JSON.stringify({
      kind: "canvas-choice-answers-revise",
      canvasId: String(canvasId),
      expectedSequence,
      changes: [change],
    });
  const post = (payload: string) =>
    new Request("http://127.0.0.1/api/canvas/choice-answers-revise", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": windowCapability,
      },
      body: payload,
    });
  const read = () =>
    new Request(`http://127.0.0.1/api/canvas/choice-answers?canvasId=${String(canvasId)}`, {
      method: "GET",
      headers: { "x-octant-window-capability": windowCapability },
    });

  it("saves a window's answer, reads it back, and refuses a stale write", async () => {
    const route = createRevisionRoute(new CanvasProjection(), { extraBlocks: [form] });
    const unauthenticated = await route(
      new Request("http://127.0.0.1/api/canvas/choice-answers-revise", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: body(0),
      }),
    );
    expect(unauthenticated?.status).toBe(401);
    expect(JSON.parse(await (await route(post(body(0))))!.text())).toMatchObject({
      kind: "accepted",
      sequence: 1,
    });
    const outcome = JSON.parse(await (await route(read()))!.text());
    expect(outcome).toMatchObject({ kind: "ready", sequence: 1 });
    expect(outcome.answers[0]).toMatchObject({
      questionId: "who",
      selectedOptionIds: ["any"],
      author: { kind: "local-user" },
    });
    expect(JSON.parse(await (await route(post(body(0))))!.text())).toMatchObject({
      kind: "denied",
      denialCode: "stale-version",
    });
  });

  it("lets a paired device read saved answers but never save one", async () => {
    const route = createRevisionRoute(new CanvasProjection(), { extraBlocks: [form] });
    const principal = {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "17171717-1717-4171-8171-171717171717" as never,
      }),
      scopeId: remoteDeviceId as never,
    };
    const write = post(body(0));
    bindPrincipalRouteContext(write, principal);
    expect(JSON.parse(await (await route(write))!.text())).toMatchObject({
      kind: "denied",
      denialCode: "unauthorized",
    });
    const reading = read();
    bindPrincipalRouteContext(reading, principal);
    expect(JSON.parse(await (await route(reading))!.text())).toMatchObject({
      kind: "ready",
      sequence: 0,
      answers: [],
    });
  });
});

describe("keeping what a person chose", () => {
  const look = {
    id: "look",
    prompt: "Which look?",
    selection: "single",
    options: [
      { id: "calm", label: "Calm" },
      { id: "bold", label: "Bold" },
    ],
  } as const;
  const elsewhere = "5c5c5c5c-5c5c-4c5c-8c5c-5c5c5c5c5c5c";
  // This Canvas is both the form and the Calm specimen, so its look is what
  // Calm stands for.
  const pick = {
    blockId: "pick-look",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "choice",
    prompt: "Which look?",
    questions: [look],
    candidates: [
      { questionId: "look", optionId: "calm", canvasId, keep: "look" as const },
      { questionId: "look", optionId: "calm", canvasId, keep: "template" as const },
    ],
  };
  const fixture = (journal?: (journal: Journal) => void) => {
    const route = createRevisionRoute(new CanvasProjection(), {
      library: true,
      extraBlocks: [pick],
      ...(journal === undefined ? {} : { journal }),
    });
    const send = async (path: string, body?: unknown) =>
      JSON.parse(
        await (await route(
          new Request(`http://127.0.0.1/api/canvas/${path}`, {
            method: body === undefined ? "GET" : "POST",
            headers: {
              ...(body === undefined ? {} : { "content-type": "application/json" }),
              "x-octant-window-capability": windowCapability,
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          }),
        ))!.text(),
      );
    const apply = (designSystem: unknown, sequence: number, versionId: string) =>
      send("design-system-apply", {
        kind: "canvas-design-system-apply",
        canvasId,
        versionId,
        actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
        expectedSequence: sequence,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: now,
        designSystem,
      });
    const choose = (optionId: string, expectedSequence: number) =>
      send("choice-answers-revise", {
        kind: "canvas-choice-answers-revise",
        canvasId: String(canvasId),
        expectedSequence,
        changes: [
          {
            kind: "set",
            blockId: "pick-look",
            questionId: "look",
            questionFingerprint: canvasChoiceQuestionFingerprint(look, pick),
            selectedOptionIds: [optionId],
          },
        ],
      });
    const keep = (optionId: string, kept: "look" | "template") =>
      send("library", {
        kind: "keep-chosen",
        canvasId: String(canvasId),
        blockId: "pick-look",
        questionId: "look",
        optionId,
        keep: kept,
      });
    return { send, apply, choose, keep };
  };
  const night = canvasLookDesignSystem("editorial", "dark")!;
  const day = canvasLookDesignSystem("studio", "light")!;

  it("keeps the Canvas as it stood when the person answered, after the agent reworks it", async () => {
    const { send, apply, choose, keep } = fixture();
    expect(
      await apply({ look: "editorial", scheme: "dark" }, 1, "44444444-4444-4444-8444-444444444444"),
    ).toMatchObject({ kind: "accepted", sequence: 2 });
    expect(await choose("calm", 0)).toMatchObject({ kind: "accepted", sequence: 1 });
    const answers = await send(`choice-answers?canvasId=${String(canvasId)}`);
    expect(answers.answers[0].keeps).toEqual([
      {
        optionId: "calm",
        label: "Calm",
        canvasId: String(canvasId),
        versionId: "44444444-4444-4444-8444-444444444444",
        keep: "look",
      },
      {
        optionId: "calm",
        label: "Calm",
        canvasId: String(canvasId),
        versionId: "44444444-4444-4444-8444-444444444444",
        keep: "template",
      },
    ]);
    // The agent reworks the specimen after the answer.
    expect(
      await apply({ look: "studio", scheme: "light" }, 2, "55555555-5555-4555-8555-555555555555"),
    ).toMatchObject({ kind: "accepted", sequence: 3 });
    // A retried send records the same answer again; the pins stay.
    expect(await choose("calm", 1)).toMatchObject({ kind: "accepted", sequence: 2 });
    const again = await send(`choice-answers?canvasId=${String(canvasId)}`);
    expect(again.answers[0].keeps).toEqual(answers.answers[0].keeps);
    const kept = await keep("calm", "look");
    expect(kept.kind).toBe("canvas-library");
    expect(kept.library.looks).toHaveLength(1);
    expect(kept.library.looks[0].designSystem).toMatchObject({
      name: night.name,
      brand: { "color-scheme": "dark" },
    });
    expect(kept.library.looks[0].designSystem.name).not.toBe(day.name);
    const template = await keep("calm", "template");
    expect(template.library.templates[0]).toMatchObject({ lookName: night.name });
  });

  it("keeps the pinned Canvas when the agent points the option somewhere else after the answer", async () => {
    const { send, apply, choose, keep } = fixture();
    await apply({ look: "editorial", scheme: "dark" }, 1, "44444444-4444-4444-8444-444444444444");
    await choose("calm", 0);
    const head = await send(`get?canvasId=${String(canvasId)}`);
    const repointed = head.version.definition.blocks.map((block: { readonly blockId: string }) =>
      block.blockId === "pick-look"
        ? {
            ...block,
            candidates: [
              { questionId: "look", optionId: "calm", canvasId: elsewhere, keep: "look" },
            ],
          }
        : block,
    );
    expect(
      await send("document-revise", {
        kind: "canvas-document-revise",
        schemaVersion: CANVAS_SCHEMA_VERSION,
        canvasId: String(canvasId),
        versionId: "66666666-6666-4666-8666-666666666666",
        expectedSequence: 2,
        actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
        issuedAt: now,
        blocks: repointed,
      }),
    ).toMatchObject({ kind: "accepted" });
    const kept = await keep("calm", "look");
    expect(kept).toMatchObject({ kind: "canvas-library" });
    expect(kept.library.looks[0].designSystem.name).toBe(night.name);
  });

  it("refuses, and never keeps the Canvas as it is now, when the pinned version can no longer be read", async () => {
    const handed: { journal?: Journal } = {};
    const { send, apply, keep } = fixture((journal) => {
      handed.journal = journal;
    });
    const { journal } = handed;
    if (journal === undefined) throw new Error("No journal.");
    // The Canvas wears a look now, so falling back to it would keep one.
    expect(
      await apply({ look: "editorial", scheme: "dark" }, 1, "44444444-4444-4444-8444-444444444444"),
    ).toMatchObject({ kind: "accepted" });
    // An answer whose pin names a version this host does not hold.
    journal.append({
      aggregate: {
        aggregateType: CANVAS_CHOICE_ANSWER_AGGREGATE_TYPE,
        aggregateId: String(canvasId),
      },
      expectedVersion: 0,
      events: [
        {
          eventId: "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1",
          eventName: CANVAS_CHOICE_ANSWER_SET,
          eventVersion: 1,
          correlationId: "a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2",
          actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
          occurredAt: now,
          payload: {
            canvasId: String(canvasId),
            sequence: 1,
            answer: {
              blockId: "pick-look",
              questionId: "look",
              questionFingerprint: canvasChoiceQuestionFingerprint(look, pick),
              selectedOptionIds: ["calm"],
              keeps: [
                {
                  optionId: "calm",
                  label: "Calm",
                  canvasId: String(canvasId),
                  versionId: "77777777-7777-4777-8777-777777777777",
                  keep: "look",
                },
              ],
              author: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
              answeredAt: now,
            },
          },
        },
      ],
    });
    expect(await keep("calm", "look")).toEqual({
      kind: "canvas-library-refused",
      reason: "unavailable",
      message: "What you chose can no longer be read as it was. Choose again, then keep it.",
    });
    const library = await send("library");
    expect(library.library.looks).toEqual([]);
  });

  it("refuses, and asks the person to choose again, when nothing was pinned or the option is not chosen now", async () => {
    const { choose, keep } = fixture();
    const chooseAgain = {
      kind: "canvas-library-refused",
      reason: "not-found",
      message: "This choice wasn't recorded with what it stood for. Choose it again, then keep it.",
    };
    expect(await keep("calm", "look")).toEqual(chooseAgain);
    expect(await choose("bold", 0)).toMatchObject({ kind: "accepted" });
    expect(await keep("bold", "look")).toEqual(chooseAgain);
    expect(await keep("calm", "look")).toEqual(chooseAgain);
    expect(await choose("calm", 1)).toMatchObject({ kind: "accepted" });
    // Pinned, but this Canvas wore no look then: the library's own check says so.
    expect(await keep("calm", "look")).toMatchObject({
      kind: "canvas-library-refused",
      reason: "not-a-look",
    });
  });
});

describe("editable Canvas downloads", () => {
  function setup(extraBlocks: ReadonlyArray<CanvasBlock> = [], title = "Costs: Q3") {
    const projection = new CanvasProjection();
    const refreshCanvasExportTargets = vi.fn(async () => {});
    let active = projectId;
    let journal: Journal | undefined;
    const route = createRevisionRoute(projection, {
      activeContextResolver: async () => ({ mode: "chat", projectId: active }),
      refreshCanvasExportTargets,
      journal: (store) => {
        journal = store;
      },
    });
    const first = projection.getById(canvasId)?.currentVersion;
    if (first === undefined || journal === undefined) throw new Error("Expected a seeded Canvas.");
    const budget = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "budget",
      kind: "spreadsheet",
      title: "Budget",
      sheets: [
        {
          sheetId: "costs",
          name: "Costs",
          columns: [
            { id: "item", label: "Item", type: "text" },
            { id: "cost", label: "Cost", type: "number" },
          ],
          rows: [
            { id: "rent", cells: ["Café, Oslo", 40] },
            { id: "extra", cells: ["=literal", { formula: "=B1+Rates!A1", cached: 42 }] },
            { id: "private", cells: ["/private/notes.txt", 0] },
          ],
        },
        {
          sheetId: "rates",
          name: "Rates",
          columns: [{ id: "fee", label: "Fee", type: "number" }],
          rows: [{ id: "base", cells: [2] }],
        },
      ],
    });
    const selected = decodeCanvasVersion({
      ...first,
      sequence: 2,
      versionId: "33333333-3333-4333-8333-333333333333",
      createdAt: later,
      definition: {
        ...first.definition,
        title,
        document: { subtitle: "Selected budget" },
        designSystem: canvasLookDesignSystem("editorial", "dark"),
        blocks: [
          ...first.definition.blocks,
          {
            ...budget,
            blockId: "old-budget",
            sheets: [{ ...budget.sheets[0], rows: [{ id: "old", cells: ["Discarded", 999] }] }],
          },
          budget,
          ...extraBlocks,
        ],
        directions: [
          {
            directionId: "old",
            name: "Old plan",
            status: "discarded",
            origin: { versionId: first.versionId, sequence: 1, blockId: "block-1" },
            blockIds: ["old-budget"],
            createdAt: now,
          },
        ],
      },
    });
    projection.applyVersionAppended({ canvasId, version: selected });
    const head = decodeCanvasVersion({
      ...selected,
      versionId: "44444444-4444-4444-8444-444444444444",
      sequence: 3,
      createdAt: "2026-08-02T12:00:00.000Z",
      definition: {
        ...selected.definition,
        title: "New head /private/notes.txt",
        designSystem: canvasLookDesignSystem("studio", "light"),
        blocks: selected.definition.blocks.filter((block) => block.blockId !== budget.blockId),
      },
    });
    projection.applyVersionAppended({ canvasId, version: head });
    const download = async (
      form: string,
      versionId = selected.versionId,
      choice: { readonly csv?: unknown; readonly xlsx?: unknown; readonly pptx?: unknown } = {},
    ) => {
      const response = await route(
        new Request("http://127.0.0.1/api/canvas/html-file", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": windowCapability,
          },
          body: JSON.stringify({
            schemaVersion: 1,
            kind: "canvas-html-file",
            canvasId,
            versionId,
            form,
            ...choice,
          }),
        }),
      );
      expect(response?.status).toBe(200);
      return decodeCanvasHtmlFileResult(await response?.json());
    };
    return {
      budget,
      first,
      selected,
      head,
      download,
      journal,
      projection,
      refreshCanvasExportTargets,
      switchProject: () => {
        active = otherProjectId;
      },
    };
  }

  it("uses the reviewed CSV fallback when filename normalization exposes a credential", async () => {
    const { budget, selected, download } = setup([], "Bearer:abcdefghijklm");
    const csv = { blockId: budget.blockId, sheetId: "costs" };
    const preview = canvasSpreadsheetCsvPreview(budget, csv.sheetId, selected.definition.title);
    if (preview.kind !== "ready") throw new Error("Expected a CSV preview.");
    const file = await download("csv", selected.versionId, { csv });
    if (file.kind !== "ready-binary") throw new Error("Expected a CSV file.");
    expect(file.fileName).toBe("canvas.csv");
    expect(file.fileName).toBe(preview.fileName);
    expect(preview.matches(Buffer.from(file.base64, "base64"))).toBe(true);
  });

  it("decodes the reviewed Excel fallback when filename normalization exposes a credential", async () => {
    const { budget, selected, download } = setup([], "Bearer:abcdefghijklm");
    const preview = canvasSpreadsheetXlsxPreview(budget, selected.definition);
    if (preview.kind !== "ready") throw new Error("Expected an Excel preview.");
    const file = await download("xlsx", selected.versionId, { xlsx: { blockId: budget.blockId } });
    if (file.kind !== "ready-binary") throw new Error("Expected an Excel workbook.");
    expect(file.fileName).toBe("canvas.xlsx");
    expect(file.fileName).toBe(preview.fileName);
    expect(file.versionId).toBe(selected.versionId);
    expect(preview.matches(Buffer.from(file.base64, "base64"))).toBe(true);
  });

  it("reopens the selected version's exact Word, workbook and CSV bytes without discarded blocks", async () => {
    const { budget, first, selected, download, journal, refreshCanvasExportTargets } = setup();
    const before = journal.headSequence();
    const folder = mkdtempSync(join(realpathSync(tmpdir()), "octant-editable-"));
    directories.push(folder);
    const reopen = async (form: string, mimeType: string, expected: Uint8Array) => {
      const file = await download(form);
      if (file.kind !== "ready-binary") throw new Error(`Expected a ${form} file.`);
      expect(file).toMatchObject({
        canvasId,
        versionId: selected.versionId,
        mimeType,
        fileName: `Costs Q3.${form}`,
      });
      const path = join(folder, file.fileName);
      writeFileSync(path, Buffer.from(file.base64, "base64"), { flag: "wx" });
      const bytes = readFileSync(path);
      expect(bytes.equals(expected)).toBe(true);
      for (const omitted of ["Discarded", "New head", "/private/notes.txt", threadId, canvasId]) {
        expect(bytes.includes(omitted)).toBe(false);
      }
      return bytes;
    };
    const date = new Date(selected.createdAt);
    const look = canvasPaperLook(selected.definition.designSystem);
    const docx = await reopen(
      "docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buildCanvasDocx(
        { ...selected.definition, blocks: [...first.definition.blocks, budget] },
        date,
        look,
      ),
    );
    const preview = canvasDocxPreview(selected.definition);
    if (preview.kind !== "ready") throw new Error("Expected a Word preview.");
    expect(preview.fileName).toBe("Costs Q3.docx");
    expect(preview.byteLength).toBe(docx.byteLength);
    expect(preview.matches(docx)).toBe(true);
    expect(preview.discarded).toBe(1);
    // This version has only plain paragraphs and tables. Compare every visible
    // run in the downloaded package, including the redaction and cached total.
    const runs = [...docx.toString("utf8").matchAll(/<w:t xml:space="preserve">([^<]*)<\/w:t>/g)];
    expect(preview.text.split(/\n| \| /)).toEqual(runs.map((match) => match[1]));
    expect(preview.text).toContain("=literal | 42\n[redacted] | 0");
    const word = readCanvasWordImport(docx, undefined);
    if (!word.ok) throw new Error(word.message);
    expect(word.parts).toContainEqual({ kind: "heading", level: 1, text: "A bounded Canvas" });
    expect(word.parts).toContainEqual({ kind: "text", markdown: "Selected budget" });
    expect(word.parts).toContainEqual(
      expect.objectContaining({
        kind: "table",
        header: ["Item", "Cost"],
        rows: expect.arrayContaining([["Café, Oslo", "40"]]),
      }),
    );

    const xlsx = await reopen(
      "xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buildCanvasSpreadsheetXlsx(budget, date, look),
    );
    const options = { blockId: "reopened", title: "Reopened" };
    const book = parseCanvasSpreadsheetXlsx(xlsx, options);
    if (!book.ok) throw new Error(book.message);
    expect(book.warnings).toEqual([]);
    expect(book.block.sheets.map((sheet) => sheet.name)).toEqual(["Costs", "Rates"]);
    expect(book.block.sheets[0]?.rows[1]?.cells).toEqual([
      "=literal",
      { formula: "=B1+Rates!A1", cached: 42 },
    ]);

    const csv = await reopen(
      "csv",
      "text/csv;charset=utf-8",
      Buffer.from('Item,Cost\r\n"Café, Oslo",40\r\n\'=literal,42\r\n[redacted],0\r\n'),
    );
    const sheet = parseCanvasSpreadsheetCsv(csv.toString("utf8"), options);
    if (!sheet.ok) throw new Error(sheet.message);
    expect(sheet.block.sheets[0]?.rows[0]?.cells).toEqual(["Café, Oslo", 40]);
    expect(sheet.block.sheets[0]?.rows[1]?.cells[1]).toBe(42);
    expect(journal.headSequence()).toBe(before);
    expect(refreshCanvasExportTargets).not.toHaveBeenCalled();
  });

  it("reopens all sheets and formats of just the chosen historical workbook", async () => {
    const forecast = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "forecast",
      kind: "spreadsheet",
      title: "Budget",
      sheets: [
        {
          sheetId: "inputs",
          name: "Inputs",
          columns: [
            { id: "team", label: "Team", type: "text", widthPx: 160 },
            { id: "net", label: "Net", type: "currency", currencyCode: "EUR", total: "sum" },
          ],
          rows: [
            { id: "design", cells: ["Design", 1250.5] },
            { id: "private", cells: ["/private/forecast.txt", 250] },
          ],
          frozenColumns: 1,
          banded: true,
        },
        {
          sheetId: "rates",
          name: "Rates",
          columns: [{ id: "projected", label: "Projected", type: "number" }],
          rows: [{ id: "cost", cells: [{ formula: "=Inputs!B1*2" }] }],
          cellFormats: [{ range: "A1", format: "currency", currencyCode: "EUR" }],
        },
        {
          sheetId: "pending",
          name: "Pending",
          columns: [{ id: "net", label: "Net", type: "text" }],
          rows: [],
        },
      ],
    });
    const { budget, download, selected, projection, journal, refreshCanvasExportTargets } = setup([
      forecast,
    ]);
    const before = journal.headSequence();
    const legacy = await download("xlsx", selected.versionId);
    if (legacy.kind !== "ready-binary") throw new Error("Expected the first active workbook.");
    const date = new Date(selected.createdAt);
    const look = canvasPaperLook(selected.definition.designSystem);
    expect(
      Buffer.from(legacy.base64, "base64").equals(buildCanvasSpreadsheetXlsx(budget, date, look)),
    ).toBe(true);
    const file = await download("xlsx", selected.versionId, {
      xlsx: { blockId: forecast.blockId },
    });
    if (file.kind !== "ready-binary") throw new Error("Expected the selected workbook.");
    expect(file).toMatchObject({
      canvasId,
      versionId: selected.versionId,
      fileName: "Costs Q3.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const folder = mkdtempSync(join(realpathSync(tmpdir()), "octant-xlsx-"));
    directories.push(folder);
    const path = join(folder, file.fileName);
    writeFileSync(path, Buffer.from(file.base64, "base64"), { flag: "wx" });
    const bytes = readFileSync(path);
    const expected = buildCanvasSpreadsheetXlsx(forecast, date, look);
    expect(bytes.equals(expected)).toBe(true);
    for (const omitted of [
      "Discarded",
      "Café, Oslo",
      "/private/",
      "New head",
      threadId,
      canvasId,
    ]) {
      expect(bytes.includes(omitted)).toBe(false);
    }
    const reopened = parseCanvasSpreadsheetXlsx(bytes, { blockId: "reopened", title: "Reopened" });
    if (!reopened.ok) throw new Error(reopened.message);
    expect(reopened.warnings).toEqual([]);
    expect(reopened.block.sheets).toMatchObject([
      {
        name: "Inputs",
        frozenColumns: 1,
        banded: true,
        columns: [{ widthPx: 160 }, { type: "currency", currencyCode: "EUR", total: "sum" }],
        rows: [{ cells: ["Design", 1250.5] }, { cells: ["[redacted]", 250] }],
      },
      {
        name: "Rates",
        cellFormats: forecast.sheets[1]?.cellFormats,
        rows: [{ cells: [{ formula: "=Inputs!B1*2", cached: 2501 }] }],
      },
      { name: "Pending", columns: [{ label: "Net" }], rows: [] },
    ]);
    expect(projection.getById(canvasId)?.currentVersion.sequence).toBe(3);
    expect(journal.headSequence()).toBe(before);
    expect(refreshCanvasExportTargets).not.toHaveBeenCalled();
  });

  function setupPresentation(title?: string) {
    const schemaVersion = CANVAS_SCHEMA_VERSION;
    const blocks = [
      { kind: "rich-text", blockId: "intro", text: "Sales & support" },
      { kind: "metric", blockId: "ratio", label: "Volume", value: 0.45, format: "percent" },
      { kind: "rich-text", blockId: "other", text: "Other deck" },
      { kind: "metric", blockId: "other-ratio", label: "Old ratio", value: 0 },
      {
        kind: "deck",
        blockId: "other-deck",
        title: "Quarter",
        slides: [
          { slideId: "a", blockId: "other" },
          { slideId: "b", blockId: "other-ratio" },
        ],
      },
      {
        kind: "deck",
        blockId: "deck",
        title: "Quarter",
        slides: [
          { slideId: "c", blockId: "intro", title: "First", notes: "Private notes" },
          { slideId: "d", blockId: "ratio", title: "Second", takeaway: "/private/plan.txt" },
        ],
      },
    ].map((block) => decodeCanvasBlock({ schemaVersion, ...block }));
    return setup(blocks, title);
  }

  it("uses the reviewed PowerPoint name when normalizing the title reveals a credential", async () => {
    const { download, selected } = setupPresentation("Bearer:abcdefghijklm");
    const pptx = { blockId: decodeCanvasBlockId("deck") };
    const preview = canvasEditablePptxPreview(selected, pptx.blockId);
    expect(preview).toMatchObject({ kind: "ready", fileName: "canvas.pptx" });
    expect(await download("pptx", selected.versionId, { pptx })).toMatchObject({
      kind: "ready-binary",
      fileName: "canvas.pptx",
    });
  });

  it("reopens only the selected historical deck and keeps edits to the download independent", async () => {
    const {
      download,
      selected,
      head,
      projection,
      journal,
      refreshCanvasExportTargets,
      switchProject,
    } = setupPresentation();
    const before = journal.headSequence();
    const choice = { pptx: { blockId: decodeCanvasBlockId("deck") } };
    const preview = canvasEditablePptxPreview(selected, choice.pptx.blockId);
    if (preview.kind !== "ready") throw new Error("Expected a PowerPoint preview.");
    expect(preview.fileName).toBe("Costs Q3.pptx");
    const file = await download("pptx", selected.versionId, choice);
    if (file.kind !== "ready-binary") throw new Error("Expected an editable deck.");
    expect(file).toMatchObject({
      canvasId,
      versionId: selected.versionId,
      fileName: preview.fileName,
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    });
    const folder = mkdtempSync(join(realpathSync(tmpdir()), "octant-deck-"));
    directories.push(folder);
    const path = join(folder, file.fileName);
    writeFileSync(path, Buffer.from(file.base64, "base64"), { flag: "wx" });
    const bytes = readFileSync(path);
    expect(preview.byteLength).toBe(bytes.byteLength);
    expect(preview.matches(bytes)).toBe(true);
    for (const omitted of [
      "Other deck",
      "Old ratio",
      "Private notes",
      "Café",
      "/private/",
      threadId,
      canvasId,
    ]) {
      expect(bytes.includes(omitted)).toBe(false);
    }
    const reopened = readCanvasPowerPointImport(bytes, undefined);
    expect(reopened).toMatchObject({
      ok: true,
      found: { images: 0 },
      parts: [
        { kind: "heading", text: "Slide 1: First" },
        { kind: "text", markdown: expect.stringContaining("Sales & support") },
        { kind: "heading", text: "Slide 2: Second" },
        { kind: "text", markdown: expect.stringContaining("45%") },
      ],
    });
    expect(bytes.includes("[redacted]")).toBe(true);
    const replacement = await download("pptx", selected.versionId, {
      pptx: { blockId: "other-deck" },
    });
    if (replacement.kind !== "ready-binary") throw new Error("Expected a second deck.");
    expect(preview.matches(Buffer.from(replacement.base64, "base64"))).toBe(false);
    writeFileSync(path, Buffer.from(replacement.base64, "base64"));
    expect(readFileSync(path).includes("Other deck")).toBe(true);
    expect(await download("pptx", selected.versionId, choice)).toEqual(file);
    expect(projection.getById(canvasId)?.currentVersion).toEqual(head);
    const unavailable = { kind: "refused", code: "unavailable" };
    expect(
      await download("pptx", selected.versionId, { pptx: { blockId: "budget" } }),
    ).toMatchObject(unavailable);
    const mixedDeck = selected.definition.blocks.map((block) =>
      block.blockId === "ratio"
        ? decodeCanvasBlock({
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "progress",
            blockId: "ratio",
            label: "Volume",
            value: 0.45,
          })
        : block,
    );
    vi.spyOn(projection, "getVersion").mockReturnValueOnce({
      ...selected,
      definition: { ...selected.definition, blocks: mixedDeck },
    });
    expect(await download("pptx", selected.versionId, choice)).toMatchObject({
      ...unavailable,
      message: expect.stringMatching(/Slide 2.*PDF/),
    });
    vi.spyOn(projection, "getVersion").mockReturnValueOnce(head);
    expect(await download("pptx", selected.versionId, choice)).toMatchObject(unavailable);
    switchProject();
    expect(await download("pptx", selected.versionId, choice)).toMatchObject({
      kind: "refused",
      code: "unauthorized",
    });
    expect(journal.headSequence()).toBe(before);
    expect(refreshCanvasExportTargets).not.toHaveBeenCalled();
  });

  it("refuses an invalid Excel choice without switching workbooks or versions", async () => {
    const { budget, download, head, selected, switchProject, projection } = setup();
    const unavailable = { kind: "refused", code: "unavailable" };
    for (const blockId of ["missing", "old-budget", "block-1"]) {
      expect(await download("xlsx", selected.versionId, { xlsx: { blockId } })).toMatchObject(
        unavailable,
      );
    }
    const choice = { xlsx: { blockId: "budget" } };
    expect(await download("xlsx", head.versionId, choice)).toMatchObject(unavailable);
    vi.spyOn(projection, "getVersion").mockReturnValueOnce(head);
    expect(await download("xlsx", selected.versionId, choice)).toMatchObject(unavailable);
    expect(await download("csv", selected.versionId, choice)).toMatchObject({
      kind: "refused",
      code: "malformed",
    });
    vi.spyOn(projection, "getVersion").mockReturnValueOnce({
      ...selected,
      definition: { ...selected.definition, blocks: [...selected.definition.blocks, budget] },
    });
    expect(await download("xlsx", selected.versionId, choice)).toMatchObject(unavailable);
    switchProject();
    expect(await download("xlsx", selected.versionId, choice)).toMatchObject({
      kind: "refused",
      code: "unauthorized",
    });
  });

  it("downloads only the chosen historical worksheet and never falls back for an invalid choice", async () => {
    const other = decodeCanvasSpreadsheetBlock({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "other",
      kind: "spreadsheet",
      title: "Budget",
      sheets: [
        {
          sheetId: "inputs",
          name: "Inputs",
          columns: [{ id: "net", label: "Net", type: "number" }],
          rows: [{ id: "base", cells: [25] }],
        },
        {
          sheetId: "rates",
          name: "Rates",
          columns: [{ id: "fee", label: "Fee", type: "number" }],
          rows: [{ id: "adjusted", cells: [{ formula: "=Inputs!A1*2" }] }],
        },
      ],
    });
    const { download, selected, head, journal, refreshCanvasExportTargets, switchProject } = setup([
      other,
    ]);
    const before = journal.headSequence();
    const csv = { blockId: "other", sheetId: "rates" };
    const file = await download("csv", selected.versionId, { csv });
    expect(file).toMatchObject({
      kind: "ready-binary",
      versionId: selected.versionId,
      fileName: "Costs Q3.csv",
      mimeType: "text/csv;charset=utf-8",
      base64: Buffer.from("Fee\r\n50\r\n").toString("base64"),
    });
    for (const invalid of [
      { blockId: "old-budget", sheetId: "costs" },
      { blockId: "missing", sheetId: "rates" },
      { blockId: "budget", sheetId: "inputs" },
      { blockId: "other", sheetId: "missing" },
    ]) {
      expect(await download("csv", selected.versionId, { csv: invalid })).toMatchObject({
        kind: "refused",
        code: "unavailable",
      });
    }
    expect(
      await download("csv", head.versionId, { csv: { ...csv, blockId: "budget" } }),
    ).toMatchObject({
      kind: "refused",
      code: "unavailable",
    });
    expect(await download("xlsx", selected.versionId, { csv })).toMatchObject({
      kind: "refused",
      code: "malformed",
    });
    switchProject();
    expect(await download("csv", selected.versionId, { csv })).toMatchObject({
      kind: "refused",
      code: "unauthorized",
    });
    expect(journal.headSequence()).toBe(before);
    expect(refreshCanvasExportTargets).not.toHaveBeenCalled();
  });

  it("keeps paths out of file names and refuses a different version returned by the reader", async () => {
    const { head, projection, download } = setup();
    expect(await download("docx", head.versionId)).toMatchObject({
      kind: "ready-binary",
      fileName: "canvas.docx",
      versionId: head.versionId,
    });
    vi.spyOn(projection, "getVersion").mockReturnValueOnce(head);
    expect(await download("docx")).toMatchObject({ kind: "refused", code: "unavailable" });
  });

  it("refuses missing versions, a discarded-only workbook and another Project's window", async () => {
    const { head, download, switchProject } = setup();
    const missing = decodeCanvasVersionId("99999999-9999-4999-8999-999999999999");
    const unavailable = { kind: "refused", code: "unavailable" };
    expect(await download("docx", missing)).toMatchObject(unavailable);
    expect(await download("xlsx", head.versionId)).toMatchObject(unavailable);
    expect(await download("csv", head.versionId)).toMatchObject(unavailable);
    switchProject();
    for (const form of ["docx", "xlsx", "csv"]) {
      expect(await download(form)).toMatchObject({ kind: "refused", code: "unauthorized" });
    }
  });
});

describe("canvas export folder routes", () => {
  function chooseRequest(expectedVersion: number, candidateId: string) {
    return new Request("http://127.0.0.1/api/canvas/export-folder", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": windowCapability,
      },
      body: JSON.stringify({
        schemaVersion: 1,
        kind: "choose-canvas-export-folder",
        canvasId: String(canvasId),
        mode: "work",
        candidateId,
        scope: "project",
        expectedVersion,
      }),
    });
  }

  function readRequest() {
    return new Request(`http://127.0.0.1/api/canvas/export-folder?canvasId=${String(canvasId)}`, {
      method: "GET",
      headers: { "x-octant-window-capability": windowCapability },
    });
  }

  it("reports no chosen folder and the Project scope a Canvas would remember", async () => {
    const route = createRevisionRoute();

    const response = await route(readRequest());
    const view = JSON.parse(await response!.text());

    expect(view.kind).toBe("canvas-export-folder-view");
    expect(view.scope).toBe("project");
    expect(view.folder).toBeUndefined();
    expect(view.settings.version).toBe(0);
  });

  async function pickFolder(label: string, loseReply = false) {
    const home = mkdtempSync(join(realpathSync(tmpdir()), "octant-export-route-"));
    directories.push(home);
    const parent = join(home, "Custom mount", label);
    const folder = join(parent, "Reports");
    const other = join(parent, "Personal");
    mkdirSync(folder, { recursive: true });
    mkdirSync(other);
    const projection = new CanvasProjection();
    const refreshCanvasExportTargets = vi.fn(async () => {});
    const publishedPages: string[] = [];
    const route = createRevisionRoute(projection, {
      exportHome: home,
      refreshCanvasExportTargets,
      publishedPages,
    });
    const first = projection.getById(canvasId)?.currentVersion;
    if (first === undefined) throw new Error("Expected a seeded Canvas.");
    projection.applyVersionAppended({
      canvasId,
      version: {
        ...first,
        versionId: decodeCanvasVersionId("33333333-3333-4333-8333-333333333333"),
        sequence: 2,
        definition: { ...first.definition, title: "Later title" },
      },
    });
    const client = createCanvasClient({
      baseUrl: "http://127.0.0.1",
      windowCapability,
      fetch: Object.assign(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const request = new Request(input, init);
          const response = await route(request);
          if (!response) throw new Error("Unexpected route");
          if (loseReply && request.url.endsWith("/export-decide")) {
            loseReply = false;
            throw new Error("Disconnected after dispatch");
          }
          return response;
        },
        { preconnect: () => undefined },
      ),
    });
    const {
      exportFolder,
      browseFolders,
      chooseExportFolder,
      exportOffers,
      prepareExport,
      decideExport,
      exportHistory,
    } = client;
    if (
      !exportFolder ||
      !browseFolders ||
      !chooseExportFolder ||
      !exportOffers ||
      !prepareExport ||
      !decideExport ||
      !exportHistory
    )
      throw new Error("Expected the Canvas folder client.");
    const view = await exportFolder(canvasId);
    const { mode, hostId, scope } = view;
    const mount = (await browseFolders({ hostId, mode })).candidates[0];
    if (mount?.displayName !== "Custom mount") throw new Error("Missing mount.");
    const root = (await browseFolders({ hostId, mode, parentCandidateId: mount.candidateId }))
      .candidates[0];
    if (root?.displayName !== label) throw new Error("Missing sync folder.");
    const candidates = (await browseFolders({ hostId, mode, parentCandidateId: root.candidateId }))
      .candidates;
    const choose = (name: string, expectedVersion = view.settings.version) => {
      const candidate = candidates.find((item) => item.displayName === name);
      if (!candidate?.isSelectable) throw new Error("Missing destination.");
      return chooseExportFolder({
        schemaVersion: 1,
        kind: "choose-canvas-export-folder",
        canvasId,
        mode,
        scope,
        candidateId: candidate.candidateId,
        expectedVersion,
      });
    };
    expect(await choose("Reports")).toMatchObject({
      kind: "canvas-export-folder-settings",
      settings: { overrides: [{ projectId, folder }] },
    });
    const selected = await exportFolder(canvasId);
    expect(selected.folder).toBe(folder);
    const offers = () => exportOffers(canvasId, first.versionId);
    const offered = await offers();
    expect(offered).toMatchObject({
      versionId: first.versionId,
      sequence: 1,
      targets: [{ targetId: "folder-on-this-mac", status: "ready" }],
    });
    const target = offered.targets[0];
    if (!target) throw new Error("Missing folder offer.");
    const prepare = () =>
      prepareExport({
        schemaVersion: 1,
        kind: "canvas-export-prepare",
        canvasId,
        versionId: offered.versionId,
        expectedSequence: offered.sequence,
        targetId: target.targetId,
        format: "markdown",
      });
    const prepared = await prepare();
    if (prepared.kind !== "approval") throw new Error("Expected an approval.");
    const { card } = prepared;
    expect(card).toMatchObject({
      versionId: first.versionId,
      title: first.definition.title,
      sequence: 1,
      destinationPath: join(folder, "Quarterly summary.md"),
      replacesExisting: false,
    });
    expect(card.payload).not.toContain("Later title");
    expect(readdirSync(folder)).toEqual([]);
    const decide = () =>
      decideExport({
        schemaVersion: 1,
        kind: "canvas-export-decision",
        canvasId,
        approvalId: card.approvalId,
        decision: "approved",
      });
    const history = () => exportHistory(canvasId, "folder");
    return {
      folder,
      other,
      first,
      card,
      projection,
      htmlFile: client.htmlFile,
      exportOffers,
      prepareExport,
      decideExport,
      refreshCanvasExportTargets,
      publishedPages,
      choose,
      selected,
      offers,
      prepare,
      decide,
      history,
    };
  }

  it("saves one historical editable deck without a browser and recovers a lost reply by path", async () => {
    const {
      folder,
      first,
      projection,
      htmlFile,
      exportOffers,
      prepareExport,
      decideExport,
      history,
      refreshCanvasExportTargets,
      publishedPages,
    } = await pickFolder("Studio", true);
    const selected = decodeCanvasVersion({
      ...first,
      sequence: 3,
      versionId: "44444444-4444-4444-8444-444444444444",
      createdAt: later,
      definition: {
        ...first.definition,
        title: "Quarter",
        designSystem: canvasLookDesignSystem("editorial", "dark"),
        blocks: [
          { kind: "rich-text", blockId: "intro", text: "Sales & support" },
          { kind: "metric", blockId: "ratio", label: "Growth", value: 0.45, format: "percent" },
          {
            kind: "table",
            blockId: "results",
            columns: [
              { id: "region", label: "Region", type: "text" },
              { id: "rate", label: "Rate", type: "number", format: "percent" },
            ],
            rows: [
              ["East", 0.12],
              ["/private/notes.txt", 0.09],
            ],
          },
          { kind: "rich-text", blockId: "other", text: "Unrelated text" },
          {
            kind: "deck",
            blockId: "old",
            title: "Discarded",
            slides: [
              { slideId: "one", blockId: "intro" },
              { slideId: "two", blockId: "ratio" },
            ],
          },
          {
            kind: "deck",
            blockId: "other-deck",
            title: "Review",
            slides: [
              { slideId: "a", blockId: "other" },
              { slideId: "b", blockId: "ratio" },
            ],
          },
          {
            kind: "deck",
            blockId: "selected",
            title: "Review",
            slides: [
              { slideId: "c", blockId: "intro", title: "Highlights", notes: "Private notes" },
              { slideId: "d", blockId: "ratio", takeaway: "sk-proj-0123456789abcdef" },
              { slideId: "e", blockId: "results", title: "Regional" },
            ],
          },
        ].map((block) => ({ schemaVersion: CANVAS_SCHEMA_VERSION, ...block })),
        directions: [
          {
            directionId: "old",
            name: "Old plan",
            status: "discarded",
            origin: { versionId: first.versionId, sequence: 1, blockId: "block-1" },
            blockIds: ["old"],
            createdAt: now,
          },
        ],
      },
    });
    projection.applyVersionAppended({ canvasId, version: selected });
    const head = decodeCanvasVersion({
      ...first,
      sequence: 4,
      versionId: "55555555-5555-4555-8555-555555555555",
    });
    projection.applyVersionAppended({ canvasId, version: head });
    const offer = (await exportOffers(canvasId, selected.versionId)).targets[0];
    if (!offer) throw new Error("Missing folder offer.");
    expect(offer.formats).not.toContain("pptx");
    expect(offer.editableDecks).toEqual([
      { blockId: "other-deck", title: "Review" },
      { blockId: "selected", title: "Review" },
    ]);
    const prepare = (blockId: string) =>
      prepareExport({
        schemaVersion: 1,
        kind: "canvas-export-prepare",
        canvasId,
        versionId: selected.versionId,
        expectedSequence: selected.sequence,
        targetId: offer.targetId,
        format: "pptx",
        editableDeck: { blockId: decodeCanvasBlockId(blockId) },
      });
    for (const id of ["old", "intro", "missing"]) {
      expect(await prepare(id)).toMatchObject({ kind: "refused", code: "unavailable" });
    }
    const existing = join(folder, "Quarter.pptx");
    writeFileSync(existing, "Existing copy");
    const prepared = await prepare("selected");
    if (prepared.kind !== "approval") throw new Error("Expected an editable deck approval.");
    const { card } = prepared;
    const path = join(folder, "Quarter (2).pptx");
    expect(card).toMatchObject({
      sequence: 3,
      versionId: selected.versionId,
      destinationPath: path,
      replacesExisting: false,
      format: "pptx",
      files: [{ name: "Quarter (2).pptx", byteLength: card.byteLength }],
      editableDeck: { blockId: "selected", title: "Review", slideCount: 3 },
    });
    for (const included of ["Sales & support", "45%", "East · 12%", "[redacted] · 9%"]) {
      expect(card.editableDeck?.preview).toContain(included);
    }
    expect(readdirSync(folder)).toEqual(["Quarter.pptx"]);
    const approve = () =>
      decideExport({
        schemaVersion: 1,
        kind: "canvas-export-decision",
        canvasId,
        approvalId: card.approvalId,
        decision: "approved",
      });
    await expect(approve()).rejects.toThrow("Disconnected after dispatch");
    expect((await history()).entries).toMatchObject([
      {
        versionId: selected.versionId,
        sequence: 3,
        approvalId: card.approvalId,
        format: "pptx",
        outcome: { kind: "saved", path },
      },
    ]);
    expect(await approve()).toMatchObject({ kind: "refused", code: "approval-required" });
    expect(readdirSync(folder)).toHaveLength(2);
    expect(readFileSync(existing, "utf8")).toBe("Existing copy");
    const bytes = readFileSync(path);
    expect(bytes.length).toBe(card.byteLength);
    const download = await htmlFile?.({
      schemaVersion: 1,
      kind: "canvas-html-file",
      canvasId,
      versionId: selected.versionId,
      form: "pptx",
      pptx: { blockId: decodeCanvasBlockId("selected") },
    });
    if (download?.kind !== "ready-binary") throw new Error("Expected a direct download.");
    expect(bytes.equals(Buffer.from(download.base64, "base64"))).toBe(true);
    expect(card.payloadDigest).toBe(
      `sha256:${createHash("sha256").update("Quarter (2).pptx\0").update(bytes).update("\0").digest("hex")}`,
    );
    expect(bytes.includes("<a:tbl>")).toBe(true);
    expect(bytes.includes('<p:ph type="body"')).toBe(true);
    expect(bytes.includes(later.replace(".000Z", "Z"))).toBe(true);
    for (const omitted of [
      "Unrelated text",
      "Discarded",
      "Private notes",
      "/private/",
      "0123456789abcdef",
      "ppt/media/",
      "<p:pic>",
      threadId,
      canvasId,
    ]) {
      expect(bytes.includes(omitted)).toBe(false);
      expect(card.editableDeck?.preview).not.toContain(omitted);
    }
    const reopened = readCanvasPowerPointImport(bytes, undefined);
    expect(reopened).toMatchObject({ ok: true, found: { images: 0 } });
    if (!reopened.ok) throw new Error("Expected to open the saved presentation.");
    expect(reopened.parts.filter((part) => part.kind === "heading")).toHaveLength(3);
    expect(reopened.parts.find((part) => part.kind === "table")).toMatchObject({
      rows: [
        ["East", "12%"],
        ["[redacted]", "9%"],
      ],
    });
    writeFileSync(path, "External edit");
    expect(projection.getById(canvasId)?.currentVersion).toEqual(head);
    expect(projection.getVersion(canvasId, selected.versionId)).toEqual(selected);
    expect(refreshCanvasExportTargets).not.toHaveBeenCalled();
    expect(publishedPages).toEqual([]);
  });

  it.each([
    "Google Drive",
    "OneDrive",
    "kDrive",
    "Jottacloud Sync",
    "Dropbox",
    "Nextcloud",
    "iCloud Drive",
  ])(
    "saves the reviewed version under a custom %s path and returns one matching receipt",
    async (label) => {
      const {
        folder,
        other,
        first,
        card,
        projection,
        refreshCanvasExportTargets,
        publishedPages,
        decide,
        history,
      } = await pickFolder(label);
      const path = join(folder, "Quarterly summary.md");
      expect(await decide()).toMatchObject({
        kind: "exported",
        record: {
          approvalId: card.approvalId,
          versionId: first.versionId,
          outcome: { kind: "receipt", receipt: { kind: "path", path } },
        },
      });
      expect(await history()).toMatchObject({
        canvasId,
        currentSequence: 2,
        scope: "folder",
        entries: [
          {
            sequence: 1,
            versionId: first.versionId,
            format: "markdown",
            approvalId: card.approvalId,
            outcome: { kind: "saved", path },
          },
        ],
      });
      expect(refreshCanvasExportTargets).not.toHaveBeenCalled();
      expect(publishedPages).toEqual([]);
      expect(readdirSync(folder)).toEqual(["Quarterly summary.md"]);
      expect(readdirSync(other)).toEqual([]);
      expect(readFileSync(path, "utf8")).toBe(card.payload);
      writeFileSync(path, "External changes");
      expect(projection.getById(canvasId)?.versions).toHaveLength(2);
      expect(projection.getById(canvasId)?.currentVersion.definition.title).toBe("Later title");
      expect(projection.getById(canvasId)?.versions[0]).toEqual(first);
    },
  );

  it("recovers a lost reply from history without saving another copy", async () => {
    const { folder, card, decide, history } = await pickFolder("Team files", true);
    await expect(decide()).rejects.toThrow();
    const recovered = await history();
    expect(recovered.entries).toMatchObject([
      {
        approvalId: card.approvalId,
        versionId: card.versionId,
        outcome: { kind: "saved", path: card.destinationPath },
      },
    ]);
    expect(await decide()).toMatchObject({ kind: "refused", code: "approval-required" });
    expect(await history()).toEqual(recovered);
    expect(readdirSync(folder)).toEqual(["Quarterly summary.md"]);
  });

  it.each(["missing", "relinked", "read-only", "replaced"])(
    "refuses a %s root after review without changing destinations or recording a save",
    async (state) => {
      const {
        folder,
        other,
        decide,
        offers,
        prepare,
        history,
        publishedPages,
        refreshCanvasExportTargets,
      } = await pickFolder("Team files");
      const moved = folder + "-offline";
      if (state === "read-only") chmodSync(folder, 0o500);
      else {
        renameSync(folder, moved);
        if (state === "relinked") symlinkSync(other, folder, "dir");
        if (state === "replaced") mkdirSync(folder);
      }
      expect(await decide()).toMatchObject({ kind: "refused", code: "not-offered" });
      expect(await offers()).toMatchObject({
        targets: [{ targetId: "folder-on-this-mac", status: "refused" }],
      });
      expect(await prepare()).toMatchObject({ kind: "refused" });
      expect((await history()).entries).toEqual([]);
      expect(publishedPages).toEqual([]);
      expect(refreshCanvasExportTargets).not.toHaveBeenCalled();
      if (state === "missing") expect(existsSync(folder)).toBe(false);
      else expect(readdirSync(folder)).toEqual([]);
      if (state !== "read-only") expect(readdirSync(moved)).toEqual([]);
      expect(readdirSync(other)).toEqual([]);
    },
  );

  it("requires a fresh review when another window changes the folder", async () => {
    const { choose, selected, folder, other, decide, history } = await pickFolder("Team files");
    expect(await choose("Personal")).toMatchObject({
      kind: "canvas-export-folder-refused",
      reason: "stale-version",
    });
    expect(await choose("Personal", selected.settings.version)).toMatchObject({
      kind: "canvas-export-folder-settings",
    });
    expect(await decide()).toMatchObject({
      kind: "exported",
      record: { outcome: { kind: "refused" } },
    });
    expect((await history()).entries).toMatchObject([{ outcome: { kind: "refused" } }]);
    expect(readdirSync(folder)).toEqual([]);
    expect(readdirSync(other)).toEqual([]);
  });

  it("refuses malformed version and history queries", async () => {
    const route = createRevisionRoute();
    const read = (query: string) =>
      route(
        new Request(`http://127.0.0.1/api/canvas/${query}`, {
          headers: { "x-octant-window-capability": windowCapability },
        }),
      );
    expect((await read(`export-targets?canvasId=${canvasId}&folderVersionId=bad`))?.status).toBe(
      400,
    );
    expect(
      (
        await read(
          `export-targets?canvasId=${canvasId}&folderVersionId=99999999-9999-4999-8999-999999999999`,
        )
      )?.status,
    ).toBe(404);
    expect((await read(`export-history?canvasId=${canvasId}&scope=unknown`))?.status).toBe(400);
    expect((await read(`export-history?canvasId=${canvasId}&scope=folder&scope=all`))?.status).toBe(
      400,
    );
  });

  it("refuses a choice that names a folder the host never listed", async () => {
    const route = createRevisionRoute();

    const refused = JSON.parse(
      await (await route(chooseRequest(0, "00000000-0000-4000-8000-00000000dead")))!.text(),
    );

    expect(refused).toMatchObject({
      kind: "canvas-export-folder-refused",
      reason: "candidate-unavailable",
    });
    const view = JSON.parse(await (await route(readRequest()))!.text());
    expect(view.folder).toBeUndefined();
  });

  it("refuses to remember a folder for a window this host never authenticated", async () => {
    const route = createRevisionRoute();

    const response = await route(
      new Request("http://127.0.0.1/api/canvas/export-folder", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          schemaVersion: 1,
          kind: "choose-canvas-export-folder",
          canvasId: String(canvasId),
          mode: "work",
          candidateId: "88888888-8888-4888-8888-888888888888",
          scope: "project",
          expectedVersion: 0,
        }),
      }),
    );

    expect(response?.status).toBe(401);
  });

  it("refuses a malformed choose as a value rather than a failure", async () => {
    const route = createRevisionRoute();

    const response = await route(
      new Request("http://127.0.0.1/api/canvas/export-folder", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": windowCapability,
        },
        body: JSON.stringify({ kind: "choose-canvas-export-folder" }),
      }),
    );

    expect(JSON.parse(await response!.text())).toMatchObject({
      kind: "canvas-export-folder-refused",
      reason: "malformed",
    });
  });
});

describe("canvas network routes", () => {
  const BASE_POLICY =
    "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";
  const prototype = {
    blockId: "live" as never,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "design" as const,
    title: "Live board",
    size: "document" as const,
    runsScript: true as const,
    frames: [
      {
        frameId: "board" as never,
        title: "Board",
        html: '<p id="out"></p><script>function load() {}</script>',
      },
    ],
  };
  const versionId = "22222222-2222-4222-8222-222222222222";
  const windowHeaders = {
    "content-type": "application/json",
    "x-octant-window-capability": windowCapability,
  };

  function networkRoute(options: Parameters<typeof createRevisionRoute>[1] = {}) {
    let access: CanvasNetworkAccessService | undefined;
    let connections: ReadonlyArray<{
      readonly url: string;
      readonly headers: Readonly<Record<string, string>>;
      readonly method?: "POST";
      readonly body?: string;
    }> = [];
    let advance: (ms: number) => void = () => undefined;
    let journal: Journal | undefined;
    const projection = new CanvasProjection();
    const route = createRevisionRoute(projection, {
      extraBlocks: [prototype],
      journal: (opened) => {
        journal = opened;
      },
      network: (parts) => {
        access = parts.access;
        connections = parts.connections;
        advance = parts.advance;
      },
      ...options,
    });
    if (access === undefined || journal === undefined) throw new Error("expected the switch");
    return { route, access, journal, projection, connections: () => connections, advance };
  }

  async function answer(route: ReturnType<typeof createRevisionRoute>, request: Request) {
    const response = await route(request);
    if (response === undefined) throw new Error(`expected ${request.url} to answer`);
    return response;
  }

  const setSwitch = (route: ReturnType<typeof createRevisionRoute>, allowed: unknown) =>
    answer(
      route,
      new Request("http://127.0.0.1/api/canvas/network-access", {
        method: "POST",
        headers: windowHeaders,
        body: JSON.stringify({
          schemaVersion: 1,
          kind: "set-canvas-network-access",
          canvasId: String(canvasId),
          allowed,
        }),
      }),
    );

  const readSwitch = async (route: ReturnType<typeof createRevisionRoute>) =>
    JSON.parse(
      await (
        await answer(
          route,
          new Request(`http://127.0.0.1/api/canvas/network-access?canvasId=${String(canvasId)}`, {
            method: "GET",
            headers: { "x-octant-window-capability": windowCapability },
          }),
        )
      ).text(),
    );

  /** Runs the prototype as a local window and loads its page the way `headers` say. */
  async function runPage(
    route: ReturnType<typeof createRevisionRoute>,
    headers: Record<string, string> = { "sec-fetch-dest": "iframe" },
  ) {
    const run = await answer(
      route,
      new Request("http://127.0.0.1/api/canvas/design-run", {
        method: "POST",
        headers: windowHeaders,
        body: JSON.stringify({ canvasId: String(canvasId), versionId, blockId: "live" }),
      }),
    );
    const ready = JSON.parse(await run.text());
    expect(ready.kind).toBe("ready");
    const page = await answer(
      route,
      new Request(`http://127.0.0.1${ready.page as string}`, { method: "GET", headers }),
    );
    const policy = page.headers.get("content-security-policy") ?? "";
    const html = await page.text();
    const token =
      /connect-src http:\/\/127\.0\.0\.1\/api\/canvas\/network\/([A-Za-z0-9_-]{43})\/;/.exec(
        policy,
      )?.[1];
    const ticket = new URL(ready.page as string, "http://127.0.0.1").searchParams.get("ticket");
    return { policy, html, token, ticket: ticket ?? "" };
  }

  const networkPolicy = (base: string) =>
    BASE_POLICY.replace("connect-src 'none'", `connect-src ${base}`)
      .replace("img-src data: blob:", `img-src data: blob: ${base}image`)
      .replace("font-src data:", `font-src data: ${base}font`);

  const renew = (
    route: ReturnType<typeof createRevisionRoute>,
    ticket: unknown,
    headers: Record<string, string> = windowHeaders,
  ) =>
    answer(
      route,
      new Request("http://127.0.0.1/api/canvas/network-access/renew", {
        method: "POST",
        headers,
        body: JSON.stringify({ schemaVersion: 1, kind: "renew-canvas-network-page", ticket }),
      }),
    );

  const viaProxy = (
    route: ReturnType<typeof createRevisionRoute>,
    token: string,
    init: {
      readonly method?: string;
      readonly headers?: Record<string, string>;
      readonly query?: string;
      readonly resource?: string;
      readonly body?: string;
    } = {},
  ) =>
    answer(
      route,
      new Request(
        `http://127.0.0.1/api/canvas/network/${token}/${init.resource ?? "fetch"}?${
          init.query ?? `url=${encodeURIComponent("https://api.example.com/data")}`
        }`,
        {
          method: init.method ?? "GET",
          headers: { origin: "null", "sec-fetch-dest": "empty", ...init.headers },
          ...(init.body === undefined ? {} : { body: init.body }),
        },
      ),
    );

  it("keeps a Canvas's network off until a person at a local window turns it on, and journals it", async () => {
    const { route, journal } = networkRoute();
    expect(await readSwitch(route)).toEqual({
      kind: "canvas-network-access",
      canvasId: String(canvasId),
      allowed: false,
    });

    const turnedOn = await setSwitch(route, true);
    expect(JSON.parse(await turnedOn.text())).toEqual({
      kind: "canvas-network-access",
      canvasId: String(canvasId),
      allowed: true,
    });
    expect((await readSwitch(route)).allowed).toBe(true);
    const events = journal.replayAggregate({
      aggregateType: "canvas-network-access",
      aggregateId: canvasId,
      afterVersion: 0,
      limit: 10,
    });
    expect(events.map((event) => [event.eventName, event.actor.kind, event.payload])).toEqual([
      [
        "canvas.network-access-changed@1",
        "local-user",
        { canvasId: String(canvasId), allowed: true },
      ],
    ]);
  });

  it("serves a running page that names no proxy while the switch is off", async () => {
    const { route } = networkRoute();
    const page = await runPage(route);
    expect(page.policy).toBe(BASE_POLICY);
    expect(page.html).not.toContain("/api/canvas/network/");
  });

  it("names the page's own proxy paths in its policy while the switch is on, and changes nothing else", async () => {
    const { route } = networkRoute();
    await setSwitch(route, true);
    const page = await runPage(route);
    expect(page.token).toBeDefined();
    const base = `http://127.0.0.1/api/canvas/network/${page.token ?? ""}/`;
    expect(page.policy).toBe(networkPolicy(base));
    expect(page.html).toContain(JSON.stringify(base));
    // The bridge still comes first, and the author's script after the host's.
    expect(page.html.indexOf("octant-design-frame@1")).toBeLessThan(page.html.indexOf(base));
    expect(page.html.indexOf(base)).toBeLessThan(page.html.indexOf("function load()"));
    // Each page gets a token of its own.
    expect((await runPage(route)).token).not.toBe(page.token);
  });

  it("fetches for a page's token and forwards no cookie, credential, or Octant header", async () => {
    const { route, connections } = networkRoute();
    await setSwitch(route, true);
    const { token } = await runPage(route);
    const response = await viaProxy(route, token ?? "", {
      headers: {
        cookie: "octant-session=secret",
        authorization: "Bearer secret",
        "x-octant-window-capability": windowCapability,
        "x-octant-session-proof": "proof",
        referer: "http://127.0.0.1/api/canvas/design-page?ticket=x",
      },
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("fetched for the page");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    expect(connections()).toEqual([
      { url: "https://api.example.com/data", headers: { accept: "*/*" } },
    ]);
  });

  it("holds the page's request to the destination rule", async () => {
    const { route, connections } = networkRoute();
    await setSwitch(route, true);
    const { token } = await runPage(route);
    for (const target of [
      "http://127.0.0.1/api/canvas/get",
      "http://localhost/",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.1/",
      "file:///etc/passwd",
      "https://api.example.com:8443/",
    ]) {
      const response = await viaProxy(route, token ?? "", {
        query: `url=${encodeURIComponent(target)}`,
      });
      expect([target, response.status]).toEqual([target, 403]);
    }
    expect(connections()).toEqual([]);
  });

  it("refuses the proxy to a token it did not mint, and to every token while the switch is off", async () => {
    const { route, access, connections } = networkRoute();
    const guessed = await viaProxy(route, "A".repeat(43));
    expect(guessed.status).toBe(403);
    expect(await guessed.json()).toEqual({ refused: "token-not-live" });
    // No token is minted while the switch is off, whoever asks the service.
    expect(access.issueToken(canvasId)).toBeUndefined();
    await setSwitch(route, true);
    expect((await viaProxy(route, "B".repeat(43))).status).toBe(403);
    expect(connections()).toEqual([]);
  });

  it("revokes a running page's token the moment the switch is turned off", async () => {
    const { route, connections } = networkRoute();
    await setSwitch(route, true);
    const { token } = await runPage(route);
    expect((await viaProxy(route, token ?? "")).status).toBe(200);

    expect(JSON.parse(await (await setSwitch(route, false)).text()).allowed).toBe(false);
    const after = await viaProxy(route, token ?? "");
    expect(after.status).toBe(403);
    expect(await after.json()).toEqual({ refused: "token-not-live" });

    // Turning it on again does not bring the old page's token back.
    await setSwitch(route, true);
    expect((await viaProxy(route, token ?? "")).status).toBe(403);
    expect(connections()).toHaveLength(1);
  });

  it("refuses the proxy to a page whose Canvas no longer exists, live token or not", async () => {
    const { route, projection, connections } = networkRoute();
    await setSwitch(route, true);
    const { token } = await runPage(route);
    expect((await viaProxy(route, token ?? "")).status).toBe(200);
    // The Canvas was erased; nothing told the switch.
    projection.evict([String(canvasId)]);
    const response = await viaProxy(route, token ?? "");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ refused: "token-not-live" });
    expect(connections()).toHaveLength(1);
  });

  it("answers only a script's request, never a document, another method, or another query", async () => {
    const { route, connections } = networkRoute();
    await setSwitch(route, true);
    const { token } = await runPage(route);
    for (const destination of ["document", "iframe", "image", "font", "script", "websocket"]) {
      const response = await viaProxy(route, token ?? "", {
        headers: { "sec-fetch-dest": destination },
      });
      expect([destination, response.status]).toEqual([destination, 403]);
    }
    for (const method of ["PUT", "DELETE", "PATCH", "HEAD"]) {
      const response = await viaProxy(route, token ?? "", { method });
      expect([method, response.status]).toEqual([method, 405]);
    }
    expect((await viaProxy(route, token ?? "", { query: "" })).status).toBe(400);
    expect(
      (await viaProxy(route, token ?? "", { query: "url=https%3A%2F%2Fa.example%2F&x=1" })).status,
    ).toBe(400);
    // No path under the token but the three the host names.
    expect((await viaProxy(route, token ?? "", { resource: "media" })).status).toBe(400);
    expect((await viaProxy(route, token ?? "", { resource: "socket" })).status).toBe(400);
    expect(connections()).toEqual([]);
  });

  it("sends a page's JSON POST as JSON and forwards no header or credential the page set", async () => {
    const { route, connections } = networkRoute();
    await setSwitch(route, true);
    const { token } = await runPage(route);
    const response = await viaProxy(route, token ?? "", {
      method: "POST",
      body: '{"ask":1}',
      headers: {
        "content-type": "application/json; charset=utf-8",
        cookie: "octant-session=secret",
        authorization: "Bearer secret",
        "x-api-key": "page-chosen",
        "x-octant-window-capability": windowCapability,
      },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(connections()).toEqual([
      {
        url: "https://api.example.com/data",
        headers: { accept: "*/*", "content-type": "application/json" },
        method: "POST",
        body: '{"ask":1}',
      },
    ]);
  });

  it("refuses a POST that is not JSON, is too large, or names a private address", async () => {
    const { route, connections } = networkRoute();
    await setSwitch(route, true);
    const { token } = await runPage(route);
    const json = { "content-type": "application/json" };
    const post = (init: Parameters<typeof viaProxy>[2]) =>
      viaProxy(route, token ?? "", { method: "POST", ...init });

    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"]) {
      const response = await post({ body: "a=1", headers: { "content-type": type } });
      expect([type, response.status, await response.json()]).toEqual([
        type,
        415,
        { refused: "request-type-not-allowed" },
      ]);
    }
    expect((await post({ body: "{}", headers: { "content-type": "" } })).status).toBe(415);
    const notJson = await post({ body: "{not json", headers: json });
    expect([notJson.status, await notJson.json()]).toEqual([400, { refused: "invalid-request" }]);
    const large = await post({ body: JSON.stringify("x".repeat(256 * 1024)), headers: json });
    expect([large.status, await large.json()]).toEqual([413, { refused: "request-too-large" }]);
    const declared = await post({
      body: "{}",
      headers: { ...json, "content-length": String(256 * 1024 + 1) },
    });
    expect(declared.status).toBe(413);
    for (const target of [
      "http://127.0.0.1/api/canvas/get",
      "http://169.254.169.254/",
      "http://10.0.0.1/",
    ]) {
      const response = await post({
        body: "{}",
        headers: json,
        query: `url=${encodeURIComponent(target)}`,
      });
      expect([target, response.status]).toEqual([target, 403]);
    }
    // An image or a font is never asked for with a body.
    expect((await post({ body: "{}", headers: json, resource: "image" })).status).toBe(405);
    expect((await post({ body: "{}", headers: json, resource: "font" })).status).toBe(405);
    expect(connections()).toEqual([]);
  });

  it("answers a browser's preflight for a JSON POST of a live token, and offers nothing wider", async () => {
    const { route, connections } = networkRoute();
    await setSwitch(route, true);
    const { token } = await runPage(route);
    const preflight = await viaProxy(route, token ?? "", {
      method: "OPTIONS",
      headers: {
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
    expect(preflight.headers.get("access-control-allow-methods")).toBe("GET, POST");
    expect(preflight.headers.get("access-control-allow-headers")).toBe("content-type");
    expect(preflight.headers.get("access-control-allow-credentials")).toBeNull();
    expect((await viaProxy(route, "A".repeat(43), { method: "OPTIONS" })).status).toBe(403);
    expect(
      (await viaProxy(route, token ?? "", { method: "OPTIONS", resource: "image" })).status,
    ).toBe(405);
    expect(connections()).toEqual([]);
  });

  it("serves an image and a font from their own paths, only to that kind of load and only as that type", async () => {
    const { route, connections } = networkRoute();
    await setSwitch(route, true);
    const { token } = await runPage(route);
    const load = (resource: string, target: string, destination: string | undefined) =>
      viaProxy(route, token ?? "", {
        resource,
        query: `url=${encodeURIComponent(target)}`,
        headers:
          destination === undefined
            ? { "sec-fetch-dest": "", cookie: "octant-session=secret" }
            : { "sec-fetch-dest": destination, cookie: "octant-session=secret" },
      });

    const image = await load("image", "https://cdn.example.com/logo.png", "image");
    expect([image.status, image.headers.get("content-type")]).toEqual([200, "image/png"]);
    expect(image.headers.get("x-content-type-options")).toBe("nosniff");
    expect(image.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    const font = await load("font", "https://cdn.example.com/face.woff2", "font");
    expect([font.status, font.headers.get("content-type")]).toEqual([200, "font/woff2"]);
    expect(connections()).toEqual([
      { url: "https://cdn.example.com/logo.png", headers: { accept: "*/*" } },
      { url: "https://cdn.example.com/face.woff2", headers: { accept: "*/*" } },
    ]);

    // Markup, or the other kind, is not passed on from either path.
    for (const [resource, target, destination] of [
      ["image", "https://cdn.example.com/page.html", "image"],
      ["image", "https://cdn.example.com/face.woff2", "image"],
      ["font", "https://cdn.example.com/page.html", "font"],
      ["font", "https://cdn.example.com/logo.png", "font"],
    ] as const) {
      const response = await load(resource, target, destination);
      expect([resource, target, response.status, await response.json()]).toEqual([
        resource,
        target,
        502,
        { refused: "response-type-not-allowed" },
      ]);
    }
    const before = connections().length;
    // Neither path is a document's, a frame's, or the other kind's.
    for (const [resource, destination] of [
      ["image", "document"],
      ["image", "iframe"],
      ["image", "font"],
      ["font", "image"],
      ["font", "document"],
      ["image", "video"],
    ] as const) {
      const response = await load(resource, "https://cdn.example.com/logo.png", destination);
      expect([resource, destination, response.status]).toEqual([resource, destination, 403]);
    }
    // The destination rule holds on both.
    for (const resource of ["image", "font"]) {
      for (const target of ["http://127.0.0.1/logo.png", "http://192.168.1.1/face.woff2"]) {
        const response = await load(resource, target, resource);
        expect([resource, target, response.status]).toEqual([resource, target, 403]);
      }
    }
    expect(connections()).toHaveLength(before);
  });

  it("lets a page's token age out in an hour unless the window that ran it keeps it alive", async () => {
    const { route, advance, connections } = networkRoute();
    await setSwitch(route, true);
    const kept = await runPage(route);
    const closed = await runPage(route);
    const fiftyMinutes = 50 * 60 * 1_000;

    advance(fiftyMinutes);
    const renewed = await renew(route, kept.ticket);
    expect(JSON.parse(await renewed.text())).toEqual({ kind: "canvas-network-page-renewed" });
    advance(fiftyMinutes);
    // The page nobody renewed is past its hour; the one kept open is not.
    expect((await viaProxy(route, closed.token ?? "")).status).toBe(403);
    expect((await viaProxy(route, kept.token ?? "")).status).toBe(200);
    // Using the token did not renew it.
    advance(fiftyMinutes);
    expect((await viaProxy(route, kept.token ?? "")).status).toBe(403);
    expect(JSON.parse(await (await renew(route, kept.ticket)).text())).toEqual({
      kind: "canvas-network-page-renewal-refused",
      reason: "not-live",
    });
    expect(connections()).toHaveLength(1);
  });

  it("renews a page only for the window that ran it: not for its token, a page, or a paired device", async () => {
    const { route, advance } = networkRoute();
    await setSwitch(route, true);
    const page = await runPage(route);
    const refusal = async (response: Response) => JSON.parse(await response.text());

    // A leaked token names no page, with or without a window's credential.
    expect(await refusal(await renew(route, page.token))).toEqual({
      kind: "canvas-network-page-renewal-refused",
      reason: "not-live",
    });
    // What the page itself could send: its ticket, an opaque origin, no credential.
    const fromPage = await renew(route, page.ticket, {
      "content-type": "application/json",
      origin: "null",
    });
    expect(fromPage.status).toBeGreaterThanOrEqual(400);
    expect(await refusal(await renew(route, "short"))).toMatchObject({ reason: "malformed" });

    const paired = new Request("http://127.0.0.1/api/canvas/network-access/renew", {
      method: "POST",
      headers: windowHeaders,
      body: JSON.stringify({
        schemaVersion: 1,
        kind: "renew-canvas-network-page",
        ticket: page.ticket,
      }),
    });
    bindPrincipalRouteContext(paired, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "17171717-1717-4171-8171-171717171717" as never,
      }),
      scopeId: remoteDeviceId as never,
    });
    expect(await refusal(await answer(route, paired))).toEqual({
      kind: "canvas-network-page-renewal-refused",
      reason: "local-window-required",
    });

    // None of that kept it alive.
    advance(60 * 60 * 1_000);
    expect((await viaProxy(route, page.token ?? "")).status).toBe(403);

    // Turning the switch off ends renewal with the token.
    const next = await runPage(route);
    await setSwitch(route, false);
    await setSwitch(route, true);
    expect(await refusal(await renew(route, next.ticket))).toMatchObject({ reason: "not-live" });
  });

  it("refuses the switch to a paired device and gives its page no proxy", async () => {
    const threadReadAuthority = createThreadReadAuthority({
      chat: (id) => {
        if (String(id) !== threadId) throw new Error("Chat thread was not found.");
        return { projectId };
      },
      work: async () => undefined,
      code: async () => undefined,
    });
    const { route, access } = networkRoute({
      threadReadAuthority,
      activeContextResolver: async (readerId) =>
        String(readerId) === String(windowId) ? { mode: "chat", projectId } : undefined,
    });
    const paired = (path: string, init: { method?: string; body?: unknown } = {}) => {
      const request = new Request(`http://127.0.0.1/api/canvas/${path}`, {
        method: init.method ?? "GET",
        headers: windowHeaders,
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "17171717-1717-4171-8171-171717171717" as never,
        }),
        scopeId: remoteDeviceId as never,
      });
      return request;
    };

    const refused = await answer(
      route,
      paired("network-access", {
        method: "POST",
        body: {
          schemaVersion: 1,
          kind: "set-canvas-network-access",
          canvasId: String(canvasId),
          allowed: true,
        },
      }),
    );
    expect(JSON.parse(await refused.text())).toMatchObject({
      kind: "canvas-network-access-refused",
      reason: "local-window-required",
    });
    expect(access.isAllowed(canvasId)).toBe(false);

    // The person turned it on at the host; the device's page still gets no proxy.
    await setSwitch(route, true);
    const run = await answer(
      route,
      paired("design-run", {
        method: "POST",
        body: { canvasId: String(canvasId), versionId, blockId: "live" },
      }),
    );
    const ready = JSON.parse(await run.text());
    expect(ready.kind).toBe("ready");
    const page = await answer(
      route,
      new Request(`http://127.0.0.1${ready.page as string}`, {
        method: "GET",
        headers: { "sec-fetch-dest": "iframe" },
      }),
    );
    expect(page.headers.get("content-security-policy")).toBe(BASE_POLICY);
    expect(await page.text()).not.toContain("/api/canvas/network/");
  });

  it("serves authenticated design-page-document only to the principal that minted the ticket and refuses browser document destinations", async () => {
    const threadReadAuthority = createThreadReadAuthority({
      chat: (id) => {
        if (String(id) !== threadId) throw new Error("Chat thread was not found.");
        return { projectId };
      },
      work: async () => undefined,
      code: async () => undefined,
    });
    const { route } = networkRoute({
      threadReadAuthority,
      activeContextResolver: async (readerId) =>
        String(readerId) === String(windowId) ? { mode: "chat", projectId } : undefined,
    });
    const otherDeviceId = "88888888-8888-4888-8888-888888888888";
    const asDevice = (
      deviceId: string,
      path: string,
      init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
    ) => {
      const request = new Request(`http://127.0.0.1/api/canvas/${path}`, {
        method: init.method ?? "GET",
        headers: { ...windowHeaders, ...(init.headers ?? {}) },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: deviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "17171717-1717-4171-8171-171717171717" as never,
        }),
        scopeId: deviceId as never,
      });
      return request;
    };

    const issue = async () => {
      const run = await answer(
        route,
        asDevice(remoteDeviceId, "design-run", {
          method: "POST",
          body: { canvasId: String(canvasId), versionId, blockId: "live" },
        }),
      );
      const ready = JSON.parse(await run.text()) as { kind: string; page: string };
      expect(ready.kind).toBe("ready");
      return new URL(`http://127.0.0.1${ready.page}`).search;
    };

    // Same device can fetch the HTML with Sec-Fetch-Dest: empty and gets the offline sandboxed policy.
    const query1 = await issue();
    const ok = await answer(
      route,
      asDevice(remoteDeviceId, `design-page-document${query1}`, {
        headers: { "sec-fetch-dest": "empty" },
      }),
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-security-policy")).toBe(BASE_POLICY);
    expect(await ok.text()).not.toContain("/api/canvas/network/");

    // Another paired device cannot redeem the first device's ticket.
    const query2 = await issue();
    const wrongDevice = await answer(
      route,
      asDevice(otherDeviceId, `design-page-document${query2}`, {
        headers: { "sec-fetch-dest": "empty" },
      }),
    );
    expect(wrongDevice.status).toBe(403);

    // Browser navigation (`Sec-Fetch-Dest: document`) is refused even for the owning device.
    const query3 = await issue();
    const browserDoc = await answer(
      route,
      asDevice(remoteDeviceId, `design-page-document${query3}`, {
        headers: { "sec-fetch-dest": "document" },
      }),
    );
    expect(browserDoc.status).toBe(403);
  });

  it("refuses the proxy to a request a paired device's session carried, live token or not", async () => {
    const { route, connections } = networkRoute();
    await setSwitch(route, true);
    const { token } = await runPage(route);
    const forwarded = new Request(
      `http://127.0.0.1/api/canvas/network/${token ?? ""}/fetch?url=https%3A%2F%2Fapi.example.com%2F`,
      { method: "GET", headers: { "sec-fetch-dest": "empty" } },
    );
    bindPrincipalRouteContext(forwarded, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "17171717-1717-4171-8171-171717171717" as never,
      }),
      scopeId: remoteDeviceId as never,
    });
    const response = await answer(route, forwarded);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ refused: "token-not-live" });
    expect(connections()).toEqual([]);
  });

  it("cannot be turned on from a Canvas page: without a window credential nothing is set", async () => {
    const { route, access } = networkRoute();
    // What a page's script could send: its opaque origin and no credential.
    const fromPage = await answer(
      route,
      new Request("http://127.0.0.1/api/canvas/network-access", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "null" },
        body: JSON.stringify({
          schemaVersion: 1,
          kind: "set-canvas-network-access",
          canvasId: String(canvasId),
          allowed: true,
        }),
      }),
    );
    expect(fromPage.status).toBeGreaterThanOrEqual(400);
    expect(access.isAllowed(canvasId)).toBe(false);
    const malformed = await setSwitch(route, "yes");
    expect(JSON.parse(await malformed.text())).toMatchObject({
      kind: "canvas-network-access-refused",
      reason: "malformed",
    });
    expect(access.isAllowed(canvasId)).toBe(false);
  });

  it("mints no token for a page that is not loaded by a browser frame", async () => {
    const { route } = networkRoute();
    await setSwitch(route, true);
    // A request with no fetch destination and no proof of who sent it.
    const page = await runPage(route, {});
    expect(page.policy).toBe(BASE_POLICY);
    expect(page.html).not.toContain("/api/canvas/network/");
  });

  describe("for the desktop app's prototype host", () => {
    const secret = "desktop-bridge-secret-for-this-test";
    const surfaceId = "9f3c2a10-5b7e-4c1d-8e2f-0a1b2c3d4e5f";
    const relayBase = `octant-prototype://network/${surfaceId}/`;
    const proof = { "x-octant-desktop-secret": secret, "x-octant-prototype-surface": surfaceId };
    const runRequest = () =>
      new Request("http://127.0.0.1/api/canvas/design-run", {
        method: "POST",
        headers: windowHeaders,
        body: JSON.stringify({ canvasId: String(canvasId), versionId, blockId: "live" }),
      });
    const device = () => ({
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "17171717-1717-4171-8171-171717171717" as never,
      }),
      scopeId: remoteDeviceId as never,
    });

    /** Runs the prototype as a local window and asks for its page as the desktop's main process does. */
    async function desktopPage(
      route: ReturnType<typeof createRevisionRoute>,
      headers: Record<string, string>,
      address = "http://127.0.0.1",
    ) {
      const ready = JSON.parse(await (await answer(route, runRequest())).text());
      expect(ready.kind).toBe("ready");
      const page = await answer(
        route,
        new Request(`${address}${ready.page as string}`, { method: "GET", headers }),
      );
      return {
        policy: page.headers.get("content-security-policy") ?? "",
        token: page.headers.get("x-octant-canvas-network-token"),
        html: await page.text(),
      };
    }

    it("mints a token for the desktop's main process and keeps it out of the page", async () => {
      const { route, connections } = networkRoute({ desktopBridgeSecret: secret });
      await setSwitch(route, true);
      const page = await desktopPage(route, proof);
      expect(page.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      // The page is told the prototype host's own address, never the host's or the token.
      expect(page.policy).toBe(networkPolicy(relayBase));
      expect(page.html).toContain(JSON.stringify(relayBase));
      expect(page.html).not.toContain(page.token ?? "missing");
      expect(page.html).not.toContain("/api/canvas/network/");
      expect(page.policy).not.toContain("127.0.0.1");

      // What the main process relays: the token's path and nothing else.
      const relayed = await answer(
        route,
        new Request(
          `http://127.0.0.1/api/canvas/network/${page.token ?? ""}/fetch?url=${encodeURIComponent("https://api.example.com/data")}`,
          { method: "GET" },
        ),
      );
      expect(relayed.status).toBe(200);
      expect(connections().map((connection) => connection.url)).toEqual([
        "https://api.example.com/data",
      ]);
    });

    it("mints nothing without the desktop's proof, and the page keeps the policy that names nothing", async () => {
      const { route } = networkRoute({ desktopBridgeSecret: secret });
      await setSwitch(route, true);
      const unproven: ReadonlyArray<Record<string, string>> = [
        { "x-octant-prototype-surface": surfaceId },
        { ...proof, "x-octant-desktop-secret": "another-secret" },
        // A browser's script cannot send the secret unseen: it says where it is from.
        { ...proof, origin: "http://127.0.0.1" },
        { "x-octant-desktop-secret": secret },
        { ...proof, "x-octant-prototype-surface": "not-a-surface" },
        { ...proof, "x-octant-prototype-surface": `${surfaceId}/../x` },
      ];
      for (const headers of unproven) {
        const page = await desktopPage(route, headers);
        expect(page.token).toBeNull();
        expect(page.policy).toBe(BASE_POLICY);
        expect(page.html).not.toContain("octant-prototype://network/");
      }
      // The proof counts only on the loopback address the desktop reaches.
      const elsewhere = await desktopPage(route, proof, "http://octant.example");
      expect(elsewhere.token).toBeNull();
      expect(elsewhere.policy).not.toContain("octant-prototype:");
      expect(elsewhere.html).not.toContain("octant-prototype://network/");
    });

    it("mints nothing on a host no desktop is attached to", async () => {
      const { route } = networkRoute();
      await setSwitch(route, true);
      const page = await desktopPage(route, proof);
      expect(page.token).toBeNull();
      expect(page.policy).toBe(BASE_POLICY);
    });

    it("mints nothing while the switch is off, or once it went off after the ticket", async () => {
      const { route, access } = networkRoute({ desktopBridgeSecret: secret });
      const off = await desktopPage(route, proof);
      expect(off.token).toBeNull();
      expect(off.policy).toBe(BASE_POLICY);

      await setSwitch(route, true);
      const ready = JSON.parse(await (await answer(route, runRequest())).text());
      access.set(canvasId, false);
      const late = await answer(
        route,
        new Request(`http://127.0.0.1${ready.page as string}`, { method: "GET", headers: proof }),
      );
      expect(late.headers.get("x-octant-canvas-network-token")).toBeNull();
      expect(late.headers.get("content-security-policy")).toBe(BASE_POLICY);
    });

    it("mints nothing for a page a paired device asked for, whoever redeems its ticket", async () => {
      const threadReadAuthority = createThreadReadAuthority({
        chat: (id) => {
          if (String(id) !== threadId) throw new Error("Chat thread was not found.");
          return { projectId };
        },
        work: async () => undefined,
        code: async () => undefined,
      });
      const { route } = networkRoute({
        desktopBridgeSecret: secret,
        threadReadAuthority,
        activeContextResolver: async (readerId) =>
          String(readerId) === String(windowId) ? { mode: "chat", projectId } : undefined,
      });
      await setSwitch(route, true);
      // The device's ticket, redeemed with the desktop's own proof.
      const asked = runRequest();
      bindPrincipalRouteContext(asked, device());
      const ready = JSON.parse(await (await answer(route, asked)).text());
      expect(ready.kind).toBe("ready");
      const redeemed = await answer(
        route,
        new Request(`http://127.0.0.1${ready.page as string}`, { method: "GET", headers: proof }),
      );
      expect(redeemed.headers.get("x-octant-canvas-network-token")).toBeNull();
      expect(redeemed.headers.get("content-security-policy")).toBe(BASE_POLICY);

      // A local window's ticket, redeemed by a request a device's session carried.
      const local = JSON.parse(await (await answer(route, runRequest())).text());
      const forwarded = new Request(`http://127.0.0.1${local.page as string}`, {
        method: "GET",
        headers: proof,
      });
      bindPrincipalRouteContext(forwarded, device());
      const carried = await answer(route, forwarded);
      expect(carried.headers.get("x-octant-canvas-network-token")).toBeNull();
      expect(carried.headers.get("content-security-policy")).toBe(BASE_POLICY);
    });

    it("revokes the desktop page's token the moment the switch is turned off", async () => {
      const { route, connections } = networkRoute({ desktopBridgeSecret: secret });
      await setSwitch(route, true);
      const { token } = await desktopPage(route, proof);
      expect(token).not.toBeNull();
      await setSwitch(route, false);
      const refused = await answer(
        route,
        new Request(
          `http://127.0.0.1/api/canvas/network/${token ?? ""}/fetch?url=https%3A%2F%2Fapi.example.com%2F`,
          { method: "GET" },
        ),
      );
      expect(refused.status).toBe(403);
      expect(await refused.json()).toEqual({ refused: "token-not-live" });
      expect(connections()).toEqual([]);
    });
  });

  it("gives a thread's published page no proxy, whatever any Canvas's switch says", async () => {
    const { route } = networkRoute({
      findPublishedSnapshot: async () => ({
        format: "html",
        content: '<button onclick="add()">Add</button><script>function add() {}</script>',
      }),
    });
    await setSwitch(route, true);
    const run = await answer(
      route,
      new Request("http://127.0.0.1/api/canvas/published-snapshot-run", {
        method: "POST",
        headers: windowHeaders,
        body: JSON.stringify({
          mode: "work",
          threadId: "abababab-abab-4bab-8bab-000000000901",
          toolCallId: "tool-script",
        }),
      }),
    );
    const ready = JSON.parse(await run.text());
    expect(ready.kind).toBe("ready");
    const page = await answer(
      route,
      new Request(`http://127.0.0.1${ready.page as string}`, {
        method: "GET",
        headers: { "sec-fetch-dest": "iframe" },
      }),
    );
    expect(page.headers.get("content-security-policy")).toBe(BASE_POLICY);
  });

  it("lets a person-paired device without a local workspace read and toggle Canvas network access while refusing hub-introduced devices", async () => {
    const threadReadAuthority = createThreadReadAuthority({
      chat: (id) => {
        if (String(id) !== threadId) throw new Error("Chat thread was not found.");
        return { projectId };
      },
      work: async () => undefined,
      code: async () => undefined,
    });
    const { route } = networkRoute({
      threadReadAuthority,
      activeContextResolver: async (readerId) =>
        String(readerId) === String(windowId) ? { mode: "chat", projectId } : undefined,
    });
    const bindAs = (request: Request, admittedBy: "host-person" | "hub-roster") => {
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "17171717-1717-4171-8171-171717171717" as never,
          admittedBy,
        }),
        scopeId: remoteDeviceId as never,
      });
      return request;
    };

    const blockedRead = bindAs(
      new Request(`http://127.0.0.1/api/canvas/network-access?canvasId=${String(canvasId)}`),
      "hub-roster",
    );
    expect((await answer(route, blockedRead)).status).toBe(403);

    const blockedPost = bindAs(
      new Request("http://127.0.0.1/api/canvas/network-access", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          schemaVersion: 1,
          kind: "set-canvas-network-access",
          canvasId: String(canvasId),
          allowed: true,
        }),
      }),
      "hub-roster",
    );
    expect(await (await answer(route, blockedPost)).json()).toMatchObject({
      kind: "canvas-network-access-refused",
      reason: "local-window-required",
    });

    const pairedRead = bindAs(
      new Request(`http://127.0.0.1/api/canvas/network-access?canvasId=${String(canvasId)}`),
      "host-person",
    );
    expect((await answer(route, pairedRead)).status).toBe(200);

    const pairedAllow = bindAs(
      new Request("http://127.0.0.1/api/canvas/network-access", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          schemaVersion: 1,
          kind: "set-canvas-network-access",
          canvasId: String(canvasId),
          allowed: true,
        }),
      }),
      "host-person",
    );
    expect(await (await answer(route, pairedAllow)).json()).toMatchObject({
      kind: "canvas-network-access",
      allowed: true,
    });
  });

  it("proxies map tiles only for the host person on a Canvas that holds a map block", async () => {
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const fetchTile = vi.fn(async () => ({
      status: "ready" as const,
      mediaType: "image/png" as const,
      bytes: pngBytes,
      cached: false,
    }));

    // A Canvas without a map block refuses tile fetches before touching the tile service.
    const withoutMap = createRevisionRoute(new CanvasProjection(), {
      canvasMapTileService: { fetchTile },
    });
    const noMapRes = await answer(
      withoutMap,
      new Request(
        `http://127.0.0.1/api/canvas/map-tile?canvasId=${String(canvasId)}&z=12&x=3592&y=1621`,
        { headers: { "x-octant-window-capability": windowCapability } },
      ),
    );
    expect(noMapRes.status).toBe(400);
    expect(fetchTile).not.toHaveBeenCalled();

    // A Canvas with a map block serves tiles to the local host window and a person-paired device,
    // while refusing a hub-introduced remote browser.
    const mapBlock = {
      blockId: "map-1",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "map",
      markers: [{ markerId: "m1", label: "Kyoto", lat: 35.0116, lng: 135.7681 }],
    };
    const withMap = createRevisionRoute(new CanvasProjection(), {
      extraBlocks: [mapBlock],
      canvasMapTileService: { fetchTile },
    });

    const localRes = await answer(
      withMap,
      new Request(
        `http://127.0.0.1/api/canvas/map-tile?canvasId=${String(canvasId)}&z=12&x=3592&y=1621`,
        { headers: { "x-octant-window-capability": windowCapability } },
      ),
    );
    expect(localRes.status).toBe(200);
    expect(localRes.headers.get("content-type")).toBe("image/png");
    expect(localRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(fetchTile).toHaveBeenCalledWith({ z: 12, x: 3592, y: 1621 });

    const hubRequest = new Request(
      `http://127.0.0.1/api/canvas/map-tile?canvasId=${String(canvasId)}&z=12&x=3592&y=1621`,
    );
    bindPrincipalRouteContext(hubRequest, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "17171717-1717-4171-8171-171717171717" as never,
        admittedBy: "hub-roster",
      }),
      scopeId: remoteDeviceId as never,
    });
    expect((await answer(withMap, hubRequest)).status).toBe(403);
  });

  it("admits Canvas board revisions for a host-person paired device with device actor attribution and refuses hub-introduced and restricted devices", async () => {
    const projection = new CanvasProjection();
    let capturedJournal: Journal | undefined;
    const planBlock = {
      blockId: "plan-1",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "plan" as const,
      title: "Launch board",
      view: "kanban" as const,
      phases: [{ phaseId: "phase-1", title: "Ready" }],
      tasks: [
        {
          taskId: "task-1",
          phaseId: "phase-1",
          title: "Write release note",
          status: "todo" as const,
        },
      ],
    };
    const threadReadAuthority = createThreadReadAuthority({
      chat: (id) => {
        if (String(id) !== threadId) throw new Error("Chat thread was not found.");
        return { projectId };
      },
      work: async () => undefined,
      code: async () => undefined,
    });
    const route = createRevisionRoute(projection, {
      extraBlocks: [planBlock],
      threadReadAuthority,
      activeContextResolver: async (readerId) =>
        String(readerId) === String(windowId) ? { mode: "chat", projectId } : undefined,
      journal: (journal) => {
        capturedJournal = journal;
      },
    });
    const body = {
      kind: "canvas-document-revise",
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId: String(canvasId),
      versionId: "00000000-0000-4000-8000-000000000777",
      expectedSequence: 1,
      actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000001" },
      issuedAt: "2026-11-24T12:00:00.000Z",
      blocks: [
        {
          ...planBlock,
          phases: [...planBlock.phases, { phaseId: "phase-2", title: "Done" }],
          tasks: [
            {
              taskId: "task-1",
              phaseId: "phase-2",
              title: "Write release note",
              status: "done" as const,
            },
          ],
        },
      ],
    };
    const makeRequest = (
      admittedBy: "host-person" | "hub-roster",
      accessLevel?: "full" | "read-only" | "approve-and-steer",
    ) => {
      const request = new Request("http://127.0.0.1/api/canvas/document-revise", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      bindPrincipalRouteContext(request, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "17171717-1717-4171-8171-171717171717" as never,
          admittedBy,
          ...(accessLevel === undefined ? {} : { accessLevel }),
        }),
        scopeId: remoteDeviceId as never,
      });
      return request;
    };

    for (const denied of [
      makeRequest("hub-roster"),
      makeRequest("host-person", "read-only"),
      makeRequest("host-person", "approve-and-steer"),
    ]) {
      expect(await (await answer(route, denied)).json()).toMatchObject({
        kind: "denied",
        denialCode: "unauthorized",
      });
    }

    expect(await (await answer(route, makeRequest("host-person", "full"))).json()).toMatchObject({
      kind: "accepted",
      sequence: 2,
    });
    const replayed = capturedJournal?.replayAggregate({
      aggregateType: "canvas",
      aggregateId: String(canvasId),
      afterVersion: 0,
      limit: 100,
    });
    expect(replayed?.at(-1)?.actor).toEqual({
      kind: "remote-device",
      actorId: remoteDeviceId,
      deviceId: remoteDeviceId,
    });
  });
});

describe("canvas suggestion routes", () => {
  const agentActor = { kind: "agent", actorId: "acacacac-0000-4000-8000-000000000001" };

  async function send(route: ReturnType<typeof createRevisionRoute>, request: Request) {
    const response = await route(request);
    if (response === undefined) throw new Error(`expected ${request.url} to answer`);
    return response.json();
  }

  const fromWindow = (path: string, body?: unknown) =>
    new Request(
      `http://127.0.0.1/api/canvas/${path}`,
      body === undefined
        ? { headers: { "x-octant-window-capability": windowCapability } }
        : {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-octant-window-capability": windowCapability,
            },
            body: JSON.stringify(body),
          },
    );

  /** Who let a device on: its person at a level, the hub alone, or an agent's grant. */
  type Admission =
    | {
        readonly admittedBy: "host-person";
        readonly accessLevel: "full" | "read-only" | "approve-and-steer";
      }
    | { readonly admittedBy: "hub-roster" }
    | { readonly agentGrant: true };

  const fromAdmitted = (path: string, admission: Admission, body?: unknown) => {
    const request = new Request(
      `http://127.0.0.1/api/canvas/${path}`,
      body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
    );
    bindPrincipalRouteContext(request, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "17171717-1717-4171-8171-171717171717" as never,
        ...("agentGrant" in admission ? { origin: AGENT_ACCESS_ORIGIN } : admission),
      }),
      scopeId: remoteDeviceId as never,
    });
    return request;
  };

  const fromDevice = (
    path: string,
    accessLevel: "full" | "read-only" | "approve-and-steer",
    body?: unknown,
  ) => fromAdmitted(path, { admittedBy: "host-person", accessLevel }, body);

  it("lets only the Canvas's person turn suggestions on, read them and decide them", async () => {
    const route = createRevisionRoute(new CanvasProjection(), {
      threadReadAuthority: createThreadReadAuthority({
        chat: (id) => {
          if (String(id) !== threadId) throw new Error("Chat thread was not found.");
          return { projectId };
        },
        work: async () => undefined,
        code: async () => undefined,
      }),
      activeContextResolver: async (readerId) =>
        String(readerId) === String(windowId) ? { mode: "chat", projectId } : undefined,
    });
    const setting = {
      kind: "canvas-agent-edits",
      canvasId: String(canvasId),
      versionId: "00000000-0000-4000-8000-000000000555",
      actor: { kind: "local-user", actorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
      expectedSequence: 1,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      issuedAt: later,
      agentEdits: "suggest",
    };
    // A device its person did not pair at Full cannot change the setting.
    expect(await send(route, fromDevice("agent-edits", "read-only", setting))).toMatchObject({
      kind: "denied",
      denialCode: "unauthorized",
    });
    expect(await send(route, fromWindow("agent-edits", setting))).toMatchObject({
      kind: "accepted",
      sequence: 2,
    });

    // The agent's revision waits as a suggestion, and the Canvas stays at 2.
    const suggested = await send(
      route,
      fromWindow("revise", { ...reviseBody(2), actor: agentActor }),
    );
    expect(suggested).toMatchObject({
      kind: "suggested",
      suggestion: { baseSequence: 2, changes: 1, replaced: false },
    });
    const decision = {
      kind: "canvas-suggestion-decide",
      canvasId: String(canvasId),
      suggestionId: suggested.suggestion.suggestionId,
      scope: { kind: "all" },
      decision: "accepted",
      suggestionSequence: 1,
    };

    // A device only the hub introduced, and an agent's grant, are not the
    // person: neither changes the setting, reads the suggestion or decides it.
    for (const stranger of [{ admittedBy: "hub-roster" }, { agentGrant: true }] as const) {
      expect(
        await send(
          route,
          fromAdmitted("agent-edits", stranger, {
            ...setting,
            expectedSequence: 2,
            agentEdits: "direct",
          }),
        ),
      ).toMatchObject({ kind: "denied", denialCode: "unauthorized" });
      expect(
        await send(route, fromAdmitted(`suggestions?canvasId=${String(canvasId)}`, stranger)),
      ).toEqual({ kind: "unauthorized", canvasId: String(canvasId) });
      expect(
        await send(route, fromAdmitted("suggestion-decide", stranger, decision)),
      ).toMatchObject({ kind: "denied", denialCode: "unauthorized" });
    }

    // A restricted device reads and decides nothing.
    for (const level of ["read-only", "approve-and-steer"] as const) {
      expect(
        await send(route, fromDevice(`suggestions?canvasId=${String(canvasId)}`, level)),
      ).toEqual({ kind: "unauthorized", canvasId: String(canvasId) });
      expect(await send(route, fromDevice("suggestion-decide", level, decision))).toMatchObject({
        kind: "denied",
        denialCode: "unauthorized",
      });
    }

    const read = await send(route, fromWindow(`suggestions?canvasId=${String(canvasId)}`));
    expect(read).toMatchObject({
      kind: "ready",
      sequence: 1,
      suggestion: { stale: false, baseSequence: 2, changes: [{ kind: "added" }] },
    });

    // The person's own paired device accepts it, as one version of the agent's.
    expect(await send(route, fromDevice("suggestion-decide", "full", decision))).toMatchObject({
      kind: "accepted",
      closed: true,
      applied: { sequence: 3 },
    });
    expect(
      await send(route, fromWindow(`suggestions?canvasId=${String(canvasId)}`)),
    ).not.toHaveProperty("suggestion");
  });
});
