import type { CanvasClient, CanvasClientOptions } from "@octant/client-runtime/canvas-client";

/**
 * Loads the Canvas wire client and its schemas on first Canvas call so the
 * initial shell chunk does not pay for Canvas codecs until an artifact opens.
 */
export function createLazyCanvasClient(options: CanvasClientOptions): CanvasClient {
  let clientPromise: Promise<CanvasClient> | undefined;
  const load = (): Promise<CanvasClient> => {
    clientPromise ??= import("@octant/client-runtime/canvas-client")
      .then(({ createCanvasClient }) => createCanvasClient(options))
      .catch((error: unknown) => {
        clientPromise = undefined;
        throw error;
      });
    return clientPromise;
  };
  const callOptional = <K extends keyof CanvasClient>(key: K, unavailable: string) => {
    return (...args: ReadonlyArray<unknown>): Promise<unknown> =>
      load().then((client) => {
        const fn = client[key];
        if (typeof fn !== "function") throw new Error(unavailable);
        return (fn as (...inner: ReadonlyArray<unknown>) => unknown)(...args);
      });
  };
  return {
    inventory: (projectId, query) => load().then((c) => c.inventory(projectId, query)),
    projectFiles: callOptional(
      "projectFiles",
      "Project file search is unavailable.",
    ) as NonNullable<CanvasClient["projectFiles"]>,
    get: (canvasId, versionId) => load().then((c) => c.get(canvasId, versionId)),
    history: (canvasId) => load().then((c) => c.history(canvasId)),
    designAssets: callOptional(
      "designAssets",
      "Canvas design assets are unavailable.",
    ) as NonNullable<CanvasClient["designAssets"]>,
    listDesignFonts: callOptional(
      "listDesignFonts",
      "Canvas design fonts are unavailable.",
    ) as NonNullable<CanvasClient["listDesignFonts"]>,
    downloadDesignFont: callOptional(
      "downloadDesignFont",
      "Canvas design font downloads are unavailable.",
    ) as NonNullable<CanvasClient["downloadDesignFont"]>,
    runDesign: (input) =>
      load().then((c) =>
        c.runDesign === undefined
          ? { kind: "refused" as const, reason: "Design execution is unavailable." }
          : c.runDesign(input),
      ),
    videoTicket: (input) =>
      load().then((c) =>
        c.videoTicket === undefined
          ? { kind: "unavailable" as const, reason: "Video playback is unavailable." }
          : c.videoTicket(input),
      ),
    mapTile: (input) =>
      load().then((c) =>
        c.mapTile === undefined
          ? { kind: "unavailable" as const, reason: "Map tiles are unavailable." }
          : c.mapTile(input),
      ),
    runPublishedSnapshot: (input) =>
      load().then((c) =>
        c.runPublishedSnapshot === undefined
          ? { kind: "refused" as const, reason: "Published snapshot execution is unavailable." }
          : c.runPublishedSnapshot(input),
      ),
    revise: callOptional("revise", "Canvas revision is unavailable.") as NonNullable<
      CanvasClient["revise"]
    >,
    restoreVersion: callOptional(
      "restoreVersion",
      "Canvas version restore is unavailable.",
    ) as NonNullable<CanvasClient["restoreVersion"]>,
    reviseDiagramLayout: callOptional(
      "reviseDiagramLayout",
      "Diagram layout revision is unavailable.",
    ) as NonNullable<CanvasClient["reviseDiagramLayout"]>,
    reviseDocument: callOptional(
      "reviseDocument",
      "Document revision is unavailable.",
    ) as NonNullable<CanvasClient["reviseDocument"]>,
    importSpreadsheet: callOptional(
      "importSpreadsheet",
      "Spreadsheet import is unavailable.",
    ) as NonNullable<CanvasClient["importSpreadsheet"]>,
    revisePlanTask: callOptional(
      "revisePlanTask",
      "Plan item revision is unavailable.",
    ) as NonNullable<CanvasClient["revisePlanTask"]>,
    comments: callOptional("comments", "Canvas comments are unavailable.") as NonNullable<
      CanvasClient["comments"]
    >,
    comment: callOptional("comment", "Canvas comments are unavailable.") as NonNullable<
      CanvasClient["comment"]
    >,
    choiceAnswers: callOptional(
      "choiceAnswers",
      "Canvas choice answers are unavailable.",
    ) as NonNullable<CanvasClient["choiceAnswers"]>,
    reviseChoiceAnswers: callOptional(
      "reviseChoiceAnswers",
      "Canvas choice answers are unavailable.",
    ) as NonNullable<CanvasClient["reviseChoiceAnswers"]>,
    refresh: callOptional("refresh", "Canvas refresh is unavailable.") as NonNullable<
      CanvasClient["refresh"]
    >,
    cancelRefresh: callOptional("cancelRefresh", "Canvas refresh is unavailable.") as NonNullable<
      CanvasClient["cancelRefresh"]
    >,
    executeAction: callOptional("executeAction", "Canvas actions are unavailable.") as NonNullable<
      CanvasClient["executeAction"]
    >,
    cancelAction: callOptional("cancelAction", "Canvas actions are unavailable.") as NonNullable<
      CanvasClient["cancelAction"]
    >,
    shareOverview: callOptional("shareOverview", "Canvas sharing is unavailable.") as NonNullable<
      CanvasClient["shareOverview"]
    >,
    share: callOptional("share", "Canvas sharing is unavailable.") as NonNullable<
      CanvasClient["share"]
    >,
    revokeShare: callOptional("revokeShare", "Canvas sharing is unavailable.") as NonNullable<
      CanvasClient["revokeShare"]
    >,
    accessShare: callOptional("accessShare", "Canvas sharing is unavailable.") as NonNullable<
      CanvasClient["accessShare"]
    >,
    sharedDesignPageUrl: (path) => new URL(path, options.baseUrl).toString(),
    exportOffers: callOptional("exportOffers", "Canvas exports are unavailable.") as NonNullable<
      CanvasClient["exportOffers"]
    >,
    exportHistory: callOptional(
      "exportHistory",
      "Canvas export history is unavailable.",
    ) as NonNullable<CanvasClient["exportHistory"]>,
    prepareExport: callOptional("prepareExport", "Canvas exports are unavailable.") as NonNullable<
      CanvasClient["prepareExport"]
    >,
    decideExport: callOptional("decideExport", "Canvas exports are unavailable.") as NonNullable<
      CanvasClient["decideExport"]
    >,
    dismissExportNotice: callOptional(
      "dismissExportNotice",
      "Canvas exports are unavailable.",
    ) as NonNullable<CanvasClient["dismissExportNotice"]>,
    htmlFile: callOptional("htmlFile", "Canvas HTML export is unavailable.") as NonNullable<
      CanvasClient["htmlFile"]
    >,
    framePicture: callOptional("framePicture", "Frame pictures are unavailable.") as NonNullable<
      CanvasClient["framePicture"]
    >,
    proposeDeck: callOptional("proposeDeck", "Deck proposal is unavailable.") as NonNullable<
      CanvasClient["proposeDeck"]
    >,
    listDesignSystems: callOptional(
      "listDesignSystems",
      "Design systems are unavailable.",
    ) as NonNullable<CanvasClient["listDesignSystems"]>,
    applyDesignSystem: callOptional(
      "applyDesignSystem",
      "Design systems are unavailable.",
    ) as NonNullable<CanvasClient["applyDesignSystem"]>,
    suggestions: callOptional("suggestions", "Suggestions are unavailable.") as NonNullable<
      CanvasClient["suggestions"]
    >,
    decideSuggestion: callOptional(
      "decideSuggestion",
      "Suggestions are unavailable.",
    ) as NonNullable<CanvasClient["decideSuggestion"]>,
    setAgentEdits: callOptional("setAgentEdits", "Suggestions are unavailable.") as NonNullable<
      CanvasClient["setAgentEdits"]
    >,
    exportFolder: callOptional("exportFolder", "Export folders are unavailable.") as NonNullable<
      CanvasClient["exportFolder"]
    >,
    chooseExportFolder: callOptional(
      "chooseExportFolder",
      "Export folders are unavailable.",
    ) as NonNullable<CanvasClient["chooseExportFolder"]>,
    networkAccess: callOptional("networkAccess", "Network access is unavailable.") as NonNullable<
      CanvasClient["networkAccess"]
    >,
    setNetworkAccess: callOptional(
      "setNetworkAccess",
      "Network access is unavailable.",
    ) as NonNullable<CanvasClient["setNetworkAccess"]>,
    renewNetworkPage: callOptional(
      "renewNetworkPage",
      "Network access is unavailable.",
    ) as NonNullable<CanvasClient["renewNetworkPage"]>,
    publicShares: callOptional("publicShares", "Public links are unavailable.") as NonNullable<
      CanvasClient["publicShares"]
    >,
    revokePublicShare: callOptional(
      "revokePublicShare",
      "Public links are unavailable.",
    ) as NonNullable<CanvasClient["revokePublicShare"]>,
    publicLinkSettings: callOptional(
      "publicLinkSettings",
      "Public link settings are unavailable.",
    ) as NonNullable<CanvasClient["publicLinkSettings"]>,
    setPublicLinkSettings: callOptional(
      "setPublicLinkSettings",
      "Public link settings are unavailable.",
    ) as NonNullable<CanvasClient["setPublicLinkSettings"]>,
    browseFolders: callOptional("browseFolders", "Folder browsing is unavailable.") as NonNullable<
      CanvasClient["browseFolders"]
    >,
    create: callOptional("create", "Canvas creation is unavailable.") as NonNullable<
      CanvasClient["create"]
    >,
    importHtml: callOptional("importHtml", "HTML import is unavailable.") as NonNullable<
      CanvasClient["importHtml"]
    >,
    importDocument: callOptional(
      "importDocument",
      "Document import is unavailable.",
    ) as NonNullable<CanvasClient["importDocument"]>,
    recipes: callOptional("recipes", "Canvas recipes are unavailable.") as NonNullable<
      CanvasClient["recipes"]
    >,
    threadReferenceCards: (input) => load().then((c) => c.threadReferenceCards(input)),
    threadArtifact: callOptional(
      "threadArtifact",
      "Opening a thread's artifact is unavailable.",
    ) as NonNullable<CanvasClient["threadArtifact"]>,
  };
}
