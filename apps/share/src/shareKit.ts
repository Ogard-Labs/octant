// The exact app modules the share service uses, imported straight from the
// workspace packages. The service reads the same share format and draws blocks
// with the same layout code as the app that publishes, because both import this
// one file. Add a name here when the service needs more of the app.
export {
  CANVAS_DESIGN_VIEWPORT,
  CANVAS_MAX_DECK_BUILDS,
  CanvasDesignAssetMediaType,
  canvasDesignMarkupHasJsx,
  type CanvasDesignKitLibrary,
} from "@octant/contracts/canvas";
export {
  CANVAS_SHARE_SCHEMA_VERSION,
  type CanvasShareDocumentSetup,
  type CanvasShareImage,
  type CanvasStaticExportBlock,
} from "@octant/contracts/canvas-share";
export { canvasDocumentDateLabel } from "@octant/domain/canvas-document-policy";
export {
  CANVAS_PUBLIC_SHARE_MAX_DOCUMENT_BYTES,
  CANVAS_PUBLIC_SHARE_MAX_IMAGES_BODY_BYTES,
  CANVAS_PUBLIC_SHARE_MOST_LINKS_HEADER,
  canvasPublicShareDocumentTextBytes,
  CANVAS_PUBLIC_SHARE_REPORT_DETAIL_MAX_CHARS,
  CANVAS_PUBLIC_SHARE_TOMBSTONE_DAYS,
  CANVAS_PUBLIC_SHARE_WIRE_VERSION,
  decodeCanvasPublicShareCreateRequest,
  decodeCanvasPublicShareIncomingCreateRequest,
  decodeCanvasPublicShareCreated,
  decodeCanvasPublicShareDocument,
  decodeCanvasPublicShareReport,
  decodeCanvasPublicShareRevoked,
  decodeCanvasPublicShareServiceUrl,
  decodeCanvasPublicShareStatus,
  decodeCanvasPublicShareUpdateRequest,
  decodeCanvasPublicShareUpdated,
  type CanvasPublicShareDocument,
  type CanvasPublicShareRefusalCode,
  type CanvasPublicShareReportReason,
} from "@octant/contracts/canvas-public-share";
export {
  CONNECT_SHARE_PASS_HEADER,
  decodeConnectShareEndRequest,
} from "@octant/contracts/octant-connect";
export {
  CONNECT_SHARE_END_PATH,
  connectShareEndPayload,
  connectSharePassIsTimely,
  connectSharePassPayload,
  type ConnectSharePassFacts,
  parseConnectSharePass,
} from "@octant/domain/octant-connect-policy";
export {
  DESIGN_FRAME_KIT,
  defaultWorkspaceFrameTheme,
  designBrandDeclarations,
  designBrandScheme,
  designBrandStyleTags,
  withDrawnDesignAssetAddresses,
} from "@octant/domain/canvas-design-frame-kit";
export { CANVAS_LOOK_FACE_FILES, canvasLookFaceRules } from "@octant/domain/canvas-looks";
export {
  canvasDeckBuildStyles,
  canvasDeckShapeRevealTargets,
  type CanvasDeckRevealShape,
} from "@octant/domain/canvas-deck-kit";
export {
  CANVAS_LIBRARY_KIT,
  canvasLibraryKitOrder,
  canvasLibraryKitScript,
  type CanvasLibraryKitFile,
} from "@octant/domain/canvas-library-kit";
export { layoutCanvasBarList } from "@octant/domain/canvas-bar-list-layout";
export {
  COMPARISON_MATRIX_GLYPH_LABEL,
  formatComparisonMatrixTotal,
  layoutCanvasComparisonMatrix,
  type CanvasMatrixCellLayout,
} from "@octant/domain/canvas-comparison-matrix";
export {
  canvasReadingOrder,
  type CanvasPlacedReadingItem,
} from "@octant/domain/canvas-dashboard-layout";
export { heatmapRowTotals } from "@octant/domain/canvas-heatmap-layout";
export {
  CANVAS_MOCKUP_DEVICE_NAME,
  canvasMockupCallouts,
  canvasMockupFrames,
  canvasMockupNodeReading,
  type CanvasMockupBranch,
} from "@octant/domain/canvas-mockup-outline";
export { formatCanvasNumber } from "@octant/domain/canvas-number-format";
export {
  formatCanvasChartChange,
  formatCanvasChartPercent,
} from "@octant/domain/canvas-chart-readings";
export { canvasBulletBandReading, canvasBulletRows } from "@octant/domain/canvas-bullet-layout";
export { canvasSlopeReadings } from "@octant/domain/canvas-slope-layout";
export { canvasWaterfallSteps } from "@octant/domain/canvas-waterfall-layout";
export { canvasChartStoryStateReading } from "@octant/domain/canvas-chart-story";
export { formatMapCoordinate, layoutCanvasMap } from "@octant/domain/canvas-map-layout";
export {
  layoutCanvasWhiteboard,
  whiteboardOutline,
  WHITEBOARD_PADDING,
  WHITEBOARD_SECTION_LABEL_BAND,
  WHITEBOARD_TYPE,
  wrapWhiteboardText,
} from "@octant/domain/canvas-whiteboard-layout";
export {
  treemapChildren,
  treemapRootId,
  treemapTotals,
} from "@octant/domain/canvas-treemap-layout";
