import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import "../styles/canvas-forms.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { useDockBarControls, useDockBarPlacement } from "../shell/dockBarControls";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  CANVAS_LOOK_DESCRIPTION_ID,
  CANVAS_LOOK_TITLE_ID,
  CanvasDesignSystemPanel,
} from "./CanvasDesignSystemPanel";
import {
  CANVAS_SAVE_TEMPLATE_DESCRIPTION_ID,
  CANVAS_SAVE_TEMPLATE_TITLE_ID,
  CanvasSaveTemplatePanel,
} from "./CanvasSaveTemplatePanel";
import { anyOnItsWay } from "./askUntilHere";
import { useCanvasGenerator } from "./canvasGeneratorContext";
import { useCanvasLookFaces } from "./useCanvasLookFaces";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { ProjectId, ThreadId } from "@octant/contracts";
import type { DesignSystemComponentEntry } from "@octant/contracts/design-systems";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasActor,
  decodeCanvasBlock,
  decodeCanvasBlockId,
  decodeCanvasNodeId,
  decodeCanvasPlanTaskId,
  decodeCanvasVersionId,
  type CanvasBlock,
  type CanvasBlockId,
  type CanvasDefinition,
  type CanvasDesignAssetsOutcome,
  type CanvasDesignBlock,
  type CanvasPlanTask,
  type CanvasPlanTaskStatus,
  type CanvasId,
  type CanvasVersion,
  type CanvasVersionId,
} from "@octant/contracts/canvas";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import type {
  CanvasRestoreConflict,
  CanvasRestoreScope,
  CanvasReviseRequest,
  CanvasVersionHistoryEntry,
} from "@octant/contracts/canvas-revision";
import {
  canvasCommentAnchorParts,
  type CanvasCommentCommand,
  type CanvasCommentSingleAnchor,
  type CanvasCommentThread,
  type CanvasDiagramNodePosition,
} from "@octant/contracts/canvas-board";
import {
  decodeCanvasContextSelection,
  type CanvasContextSelection,
  type CanvasContextSelectionId,
} from "@octant/contracts/canvasContext";
import type {
  CanvasRefreshCancelRequest,
  CanvasRefreshRequest,
  CanvasRefreshResult,
  CanvasRefreshSkillOption,
} from "@octant/contracts/canvas-refresh";
import type {
  CanvasShareAccessRequest,
  CanvasShareOverview,
} from "@octant/contracts/canvas-share-access-log";
import type {
  CanvasShareResult,
  CanvasShareSnapshotRequest,
  CanvasShareSnapshotRevokeRequest,
} from "@octant/contracts/canvas-share-snapshot";
import type { WorkspaceTab } from "@octant/contracts/shell";
import {
  BookOpen,
  ChevronDown,
  Ellipsis,
  GitBranch,
  Globe,
  LayoutGrid,
  ListTree,
  MessageSquare,
  Paperclip,
  Share2,
  X,
} from "../ui/icons";
import { groupedCanvasMenu } from "./canvasOverflowMenu";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantMenu, type OctantMenuAction } from "../ui/base/OctantMenu";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { CanvasHistoryButtons } from "./CanvasHistoryButtons";
import {
  CanvasCommentsPanel,
  canvasCommentAnchorChoices,
  canvasCommentAnchorLabel,
} from "./CanvasCommentsPanel";
import { CanvasToolRail } from "./CanvasToolRail";
import { CanvasToolSurface } from "./CanvasToolSurface";
import {
  canvasMarkOfAnchor,
  type CanvasCommentMark,
  type CanvasCommentPick,
  type CanvasTool,
} from "./canvasTools";
import type { CanvasBlockMark } from "./CanvasDocument";
import type { ThreadMessageQueueClient } from "../messageQueue/threadMessageQueueClient";
import {
  canvasCommentAgentPrompt,
  canvasCommentAttemptKey,
  canvasCommentsAgentPrompt,
  canvasCommentsAttemptKey,
  enqueueCanvasCommentTurn,
} from "./canvasCommentAgentTurn";
import type {
  CanvasExportOfferList,
  CanvasExportPrepareRequest,
  CanvasExportPrepareResult,
  CanvasHtmlFileRequest,
  CanvasHtmlFileSlide,
} from "@octant/contracts/canvas-export";
import { CanvasExportPanel, type CanvasExportPanelFrames } from "./CanvasExportPanel";
import {
  CanvasPowerPointDownloadDialog,
  type CanvasPowerPointDownload,
} from "./CanvasPowerPointDownloadDialog";
import {
  CanvasSpreadsheetDownloadDialog,
  type CanvasSpreadsheetDownload,
} from "./CanvasSpreadsheetDownloadDialog";
import { CanvasWordDownloadDialog, type CanvasWordDownload } from "./CanvasWordDownloadDialog";
import { CanvasSaveCopyPanel } from "./CanvasSaveCopyPanel";
import { useCanvasExportFolder } from "./useCanvasExportFolder";
import { CanvasPublicLinksSection } from "./CanvasPublicLinksSection";
import { ArtifactLine } from "./ArtifactParts";
import { CanvasSharePanel } from "./CanvasSharePanel";
import {
  CanvasRefreshPanel,
  deriveCanvasRefreshRecipe,
  type CanvasRefreshRequestBase,
} from "./CanvasRefreshPanel";
import {
  CANVAS_REFINE_DESCRIPTION_ID,
  CANVAS_REFINE_TITLE_ID,
  CanvasVersionHistoryPanel,
  ReviseCanvasDraft,
} from "./CanvasRevisionPanel";
import { useCanvasEditSession } from "./useCanvasEditSession";
import {
  CANVAS_PREVIEW_VIEWPORT_PRESETS,
  DEFAULT_CANVAS_PREVIEW_STRESS,
  type CanvasPreviewStressState,
} from "./canvasPreviewState";
import {
  adoptCanvasDirectionChanges,
  canvasShareActiveBlocks,
  branchCanvasDirection,
  canvasSelectionDisplayName,
  setCanvasDirectionStatus,
  type DirectionAdoptScope,
  type PickerGroup,
} from "@octant/domain";
import { DesignStudioHostContext } from "./studio/designStudioHost";
import {
  buildDesignStudioHost,
  designStudioNewPage,
  designStudioPages,
  type HeldStudioAsk,
} from "./studio/designStudioHostValue";
import type { CanvasAttachElementCallback } from "./blocks/CanvasBlock";
import type { CanvasDocumentEditRuntime } from "./blocks/TextBlocks";
import type { RichTextBlockInsert } from "./editor/RichTextEditor";
import { CanvasInlineReferencesContext } from "./references/canvasInlineReferences";
import {
  CanvasSelectionAskContext,
  CanvasSelectionAttemptsContext,
  CanvasSelectionShownContext,
  createCanvasSelectionAttempts,
  canvasSelectionAskPrompt,
  canvasSelectionLabel,
  type CanvasSelectionAsk,
} from "./selectionAsk/canvasSelectionAsk";
import {
  useCanvasInlineReferences,
  useInlineReferenceSearch,
  type CanvasOpenRequest,
} from "./references/useCanvasInlineReferences";
import type { DiagramBoardLayoutRuntime } from "./blocks/DiagramBoard";
import {
  designFrameDimensions,
  readWorkspaceFrameTheme,
  withWorkspaceFrameTheme,
  type DesignAssetRuntime,
  type DesignFontRuntime,
} from "./blocks/designDocument";
import {
  canvasFramePicture,
  copyCanvasHtml,
  deckSlidePictures,
  deckSlideStills,
  drawCanvasFrame,
  printCanvasHtml,
  saveCanvasHtmlFile,
} from "./canvasHtmlFile";
import { askForExportOnOpen, useExportOnOpen } from "./canvasExportOnOpen";
import { copyPngToClipboard } from "./canvasCopyOut";
import { createCanvasTurnPictures } from "./canvasTurnPictures";
import { studioExportFrames } from "./studio/studioExportFrames";
import {
  stageStudioMarksPictures,
  studioMarksInk,
  studioMarksPicture,
} from "./studio/studioMarksPicture";
import type { StudioMark } from "./studio/studioTypes";
import { designRunRuntimeFor } from "./blocks/designRunningFrame";
import type { CanvasVideoRuntime } from "./blocks/GeneratedVideoBlock";
import type { CanvasMapTileRuntime } from "./blocks/MapBlock";
import type { CanvasWhiteboardAgentRuntime } from "./blocks/WhiteboardBlock";
import { whiteboardSectionPrompt } from "./whiteboardSectionTurn";
import { CanvasNetworkPanel } from "./CanvasNetworkPanel";
import { useCanvasNetworkAccess } from "./useCanvasNetworkAccess";
import type { PlanTaskRuntime } from "./blocks/PlanBlock";
import type { CanvasChoiceKeep, CanvasChoiceRuntime } from "./blocks/ChoiceBlock";
import { canvasChoiceKeeper } from "./blocks/choiceKeeper";
import { canvasChoiceMessage, canvasDecisionFormMessage } from "./canvasChoiceMessage";
import { createCanvasActionRuntime } from "./canvasActionRuntime";
import { MAX_HOME_CARDS } from "@octant/contracts/shell";
import { useHomePinning, type HomePinningPort } from "../home/homePinningContext";
import { WindowNoticeContext } from "../shell/windowNotice";
import { PhoneContinuationContext } from "../continuity/PhoneContinuation";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { pinnedCanvasBlockDefaults } from "./homeCanvasPinning";
import { CanvasView } from "./CanvasView";
import { CanvasVersionCompare } from "./CanvasVersionCompare";
import { canvasMoveBlock } from "./canvasBlockOrder";
import {
  CANVAS_IMAGE_PICKER_DESCRIPTION_ID,
  CANVAS_IMAGE_PICKER_TITLE_ID,
  CanvasImagePicker,
} from "./CanvasImagePicker";
import type { ThreadImageResults } from "@octant/client-runtime/image-generation-client";
import { decodeImageGenerationScopeId, type ImageJobThreadKind } from "@octant/contracts";
import { canvasChartableSheets } from "@octant/domain/canvas-spreadsheet-sheet-tools";
import {
  CANVAS_PAGE_SETUP_DESCRIPTION_ID,
  CANVAS_PAGE_SETUP_TITLE_ID,
  CanvasPageSetupPanel,
  canvasDocumentWithPage,
} from "./CanvasPageSetupPanel";
import type {
  CanvasReviseSuggested,
  CanvasSuggestionDecision,
  CanvasSuggestionScope,
  CanvasSuggestionView,
} from "@octant/contracts/canvas-suggestion";
import {
  CANVAS_SUGGESTION_REVIEW_DESCRIPTION_ID,
  CANVAS_SUGGESTION_REVIEW_TITLE_ID,
  CanvasSuggestionNotice,
  CanvasSuggestionReview,
} from "./CanvasSuggestionReview";
import {
  connectSharedBothWords,
  connectSharedLacksWords,
  connectSharedStandingWords,
} from "@octant/client-runtime/connect-shared-words";
import { ConnectShareArtifactDialog } from "../connect/ConnectShareArtifactDialog";
import { useConnectShares } from "../connect/useConnectShares";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import "../styles/canvas-bar.css";
import "../styles/canvas.css";

const DECK_MADE_NOTICE =
  "The figures, charts, tables and screens moved into slides at the end. Undo puts them back.";
/** The later changes a restore names one by one; the rest it counts. */
const RESTORE_CHANGES_SHOWN = 6;

const CANVAS_TOOL_DIALOGS = [
  "refine",
  "refresh",
  "share",
  "share-person",
  "export",
  "save-copy",
  "save-csv",
  "save-xlsx",
  "save-pptx",
  "save-docx",
  "design-system",
  "page-setup",
  "save-template",
  "network",
  "suggestions",
] as const;

/** Whose pictures a Canvas's thread holds, by the thread's mode. */
const IMAGE_THREAD_KINDS: Readonly<Record<string, ImageJobThreadKind | undefined>> = {
  [THREAD_ROUTE.text]: "thread.text",
  [THREAD_ROUTE.folder]: "thread.folder",
  [THREAD_ROUTE.checkout]: "thread.checkout",
};
type CanvasToolDialog = (typeof CANVAS_TOOL_DIALOGS)[number];

type CanvasLoadResult =
  | { readonly kind: "ready"; readonly version: CanvasVersion }
  | { readonly kind: "failed" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "superseded" };

export interface CanvasWorkspaceTabProps {
  readonly client: CanvasClient | undefined;
  /** Local desktop hub bridge for Connect shared artifacts; absent on remote clients. */
  readonly connectHub?: HubAdministrationBridge | undefined;
  /** Opens Settings › Computers & devices › Octant Connect. */
  readonly onOpenConnectSettings?: (() => void) | undefined;
  /** Opens Settings › Computers & devices › Public links. */
  readonly onOpenPublicLinkSettings?: (() => void) | undefined;
  /**
   * The pictures the Canvas's thread generated, which `/` in the text editor
   * may place as an image block. Absent, the editor offers no picture.
   */
  readonly imageResults?: ThreadImageResults | undefined;
  readonly onAttachContext?: (selection: CanvasContextSelection) => void;
  /**
   * Optional external revision token (for example, the thread card's latest
   * version id when hosted in the Artifacts dock). Changing this softly reloads
   * head metadata without unmounting the editor or discarding dirty drafts.
   */
  readonly revisionKey?: string;
  /**
   * The dock pairs the version picker with the selected snapshot's own title,
   * and the Canvas's tools stand in that same bar: drawing them in the dock's
   * own bar as well stacked two bars above the Canvas.
   */
  readonly renderArtifactHeader?: (
    title: string,
    version: ReactNode,
    tools?: ReactNode,
  ) => ReactNode;
  /**
   * True while an agent turn is actively editing this Canvas. Shows a subtle
   * live "Agent editing" badge and highlights active design frames.
   */
  readonly agentEditing?: boolean;
  /**
   * Live set of running thread IDs in the shell so standalone Canvas tabs can
   * detect when this Canvas's owning thread is actively running an agent turn.
   */
  readonly runningThreadIds?: ReadonlySet<string>;
  /**
   * The message queue of the Canvas's owning thread. Without it no comment
   * offers Send to agent; with it the turn still runs under the thread's own
   * authority, and the host refuses it when the person cannot reach the thread.
   */
  readonly queueClient?: ThreadMessageQueueClient;
  /**
   * Where the owning thread's composer stages pictures, reached with this
   * window's capability. With it Design Studio sends a picture of the
   * person's marks beside their description; without it the marks travel as
   * text alone.
   */
  readonly threadServer?: { readonly serverUrl: string; readonly windowCapability: string };
  readonly tab: Extract<WorkspaceTab, { readonly kind: "canvas" }>;
  readonly onPinCanvasInFocusZone?: (request: {
    readonly canvasId: CanvasId;
    readonly title: string;
  }) => void;
  /** Pin displayable blocks of this saved Canvas onto Home. */
  readonly homePinning?: HomePinningPort;
  /**
   * Opens a new-thread draft in the Canvas's own Project with a plan task
   * written into it. The person still sends it; nothing is created here.
   */
  readonly onStartPlanTask?: (request: {
    readonly mode: FolderBoundRoute;
    readonly projectId: ProjectId;
    readonly prompt: string;
  }) => void;
  /**
   * The picker's groups for the Canvas's own mode, which is its owning
   * thread's: the models a Design Studio direction may run on, and the word
   * on whether the thread's model reads a picture. Absent, Studio offers no
   * directions and sends marks as text unless Sees images can describe them.
   */
  readonly providerGroups?: ReadonlyArray<PickerGroup>;
  /** Opens a Canvas the document names, once the host has said this window may. */
  readonly onOpenCanvas?: ((request: CanvasOpenRequest) => void) | undefined;
  /**
   * Opens a file of the Canvas's Project, by its path in the Project's folder,
   * through the file surface of the thread the Canvas belongs to, which checks
   * the reader before it reads. Absent, a file the document names is its name.
   */
  readonly onOpenProjectFile?: ((threadId: ThreadId, path: string) => void) | undefined;
}

/** The typed block `/` in the text editor adds after the text: a starter, never made-up data. */
function starterBlock(kind: RichTextBlockInsert): CanvasBlock {
  const blockId = `${kind}-${globalThis.crypto.randomUUID()}`;
  return decodeCanvasBlock(
    kind === "callout"
      ? { blockId, schemaVersion: CANVAS_SCHEMA_VERSION, kind, tone: "info", text: "Note" }
      : {
          blockId,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind,
          columns: [
            { id: "column-1", label: "Column 1", type: "text" },
            { id: "column-2", label: "Column 2", type: "text" },
          ],
          rows: [[null, null]],
        },
  );
}

/** Hands the tool's own toolbar up to the bar that hosts it; it never folds. */
function CanvasBarControls(props: { readonly children: ReactNode }) {
  useDockBarControls([{ kind: "node", id: "toolbar", width: 232, node: props.children }]);
  return null;
}

/**
 * The blocks a document of prose alone is made of; such a document is one
 * centred column (canvas.css), and the tool rail keeps to that column's edge.
 */
const PROSE_COLUMN_KINDS: ReadonlySet<string> = new Set([
  "heading",
  "rich-text",
  "callout",
  "link",
  "divider",
  "citation",
]);

export function CanvasWorkspaceTab(props: CanvasWorkspaceTabProps): ReactNode {
  const hosted = useDockBarPlacement() !== undefined;
  const contextHomePinning = useHomePinning();
  const homePinning = props.homePinning ?? contextHomePinning;
  const emitWindowNotice = useContext(WindowNoticeContext);
  const chooseContinuationPhone = useContext(PhoneContinuationContext);
  const [homePinStatus, setHomePinStatus] = useState<string | undefined>(undefined);
  const [definition, setDefinition] = useState<CanvasDefinition | undefined>(undefined);
  const [message, setMessage] = useState("Loading artifact…");
  const [history, setHistory] = useState<ReadonlyArray<CanvasVersionHistoryEntry>>([]);
  const [historyState, setHistoryState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [tipVersionId, setTipVersionId] = useState<string>("");
  const tipVersionIdRef = useRef<string>("");
  const [selectedVersionId, setSelectedVersionId] = useState<CanvasVersionId | undefined>(
    undefined,
  );
  const selectedVersionIdRef = useRef<CanvasVersionId | undefined>(selectedVersionId);
  // Tracks an explicit historical version selection (or an older initialVersionId)
  // so live head revision refreshes update history/head metadata without yanking
  // the person off the historical snapshot they are reviewing or about to restore.
  const pinnedHistoricalVersionRef = useRef<string | undefined>(props.tab.initialVersionId);
  useEffect(() => {
    selectedVersionIdRef.current = selectedVersionId;
  }, [selectedVersionId]);
  const [expectedSequence, setExpectedSequence] = useState(1);
  const [selectedCreatedAt, setSelectedCreatedAt] = useState<CanvasVersion["createdAt"]>();
  const [refreshSkills, setRefreshSkills] = useState<ReadonlyArray<CanvasRefreshSkillOption>>([]);
  const [shares, setShares] = useState<CanvasShareOverview | undefined>(undefined);
  const connectShares = useConnectShares(props.connectHub, { for: "notice" });
  const ownConnectShare = connectShares?.status?.own.find(
    (entry) => entry.canvasId === props.tab.canvasId,
  );
  const exportOffersToken = useRef(0);
  const [exportRefresh, setExportRefresh] = useState<"idle" | "loading" | "failed">("idle");
  const [exportOffers, setExportOffers] = useState<CanvasExportOfferList | undefined>(undefined);
  // Where this Canvas exports to. The host owns the folder; the panel shows it
  // and sends back a candidate the host listed.
  const exportFolder = useCanvasExportFolder({
    client: props.client,
    canvasId: props.tab.canvasId,
  });
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsOpenings, setCommentsOpenings] = useState(0);
  const [focusedBlockId, setFocusedBlockId] = useState<string | undefined>(undefined);
  const [focusedRowId, setFocusedRowId] = useState<string | undefined>(undefined);
  const [focusedPart, setFocusedPart] = useState<
    { readonly kind: "node" | "edge"; readonly id: string } | undefined
  >(undefined);
  const [tool, setTool] = useState<CanvasTool>("select");
  const [draftMark, setDraftMark] = useState<CanvasCommentMark | undefined>(undefined);
  const [commentThreads, setCommentThreads] = useState<ReadonlyArray<CanvasCommentThread>>([]);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  // Reading view sets a long document at a wider measure and larger type. It
  // is this tab's view and changes nothing the Canvas stores.
  const [readingView, setReadingView] = useState(false);
  const [previewStress, setPreviewStress] = useState<CanvasPreviewStressState>(
    DEFAULT_CANVAS_PREVIEW_STRESS,
  );
  const [activeDirectionId, setActiveDirectionId] = useState<string | undefined>(undefined);
  const [studioPageId, setStudioPageId] = useState<string | undefined>(undefined);
  // The version the last save from here made, so a Studio turn sent right
  // after a save names the version the agent will read.
  const lastCommitRef = useRef<
    { readonly versionId: CanvasVersionId; readonly sequence: number } | undefined
  >(undefined);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [directionsOpen, setDirectionsOpen] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<
    | {
        readonly targetVersionId: string;
        readonly scope: CanvasRestoreScope;
        readonly conflicts: ReadonlyArray<CanvasRestoreConflict>;
      }
    | undefined
  >(undefined);
  const [dialog, setDialog] = useState<CanvasToolDialog | undefined>(undefined);
  // Page setup opens on the paper the page is set to.
  const chosenPaperRef = useRef<HTMLButtonElement>(null);
  const canvasGenerator = useCanvasGenerator();
  // Update carries the exact address from Share through the export review.
  const [updateLink, setUpdateLink] = useState<string>();
  // Making a public link from Share opens Export with that destination chosen.
  const [exportTarget, setExportTarget] = useState<string>();
  // Studio opens Export on the frames the person chose; any other way in, and
  // closing the dialog, exports the whole Canvas again.
  const [exportFrames, setExportFrames] = useState<CanvasExportPanelFrames | undefined>(undefined);
  // A delayed Studio save or offers read cannot replace a newer choice.
  const frameExportRequest = useRef(0);
  useEffect(() => {
    frameExportRequest.current++;
    if (dialog !== "export") {
      setExportFrames(undefined);
      setUpdateLink(undefined);
      setExportTarget(undefined);
    }
  }, [dialog]);
  const [compare, setCompare] = useState<
    | {
        readonly kind: "ready";
        readonly earlier: {
          readonly sequence: number;
          readonly versionId?: string;
          readonly definition: CanvasDefinition;
        };
        readonly later: {
          readonly sequence: number;
          readonly versionId?: string;
          readonly definition: CanvasDefinition;
        };
      }
    | { readonly kind: "unavailable" }
    | undefined
  >(undefined);
  const [reviseBase, setReviseBase] = useState<Omit<
    CanvasReviseRequest,
    "schemaVersion" | "kind" | "requestId" | "expectedSequence" | "prompt"
  > | null>(null);

  // A monotonic token lets the newest load — a version selection, the initial
  // load, or a post-revise/refresh reload — supersede a stale `get` response
  // that resolves later, the same idiom CanvasRefreshPanel uses for its
  // refresh/cancel race. Without it, attach and share could target a version
  // the user no longer has selected.
  const loadToken = useRef(0);
  const historyToken = useRef(0);
  // An explicit version pick retires a pending review immediately, even
  // before the host answers and replaces the selected version on screen.
  const versionPick = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const activeClientRef = useRef(props.client);
  activeClientRef.current = props.client;
  const activeCanvasIdRef = useRef(props.tab.canvasId);
  activeCanvasIdRef.current = props.tab.canvasId;
  const definitionRef = useRef(definition);
  definitionRef.current = definition;
  const hasLoadedDefinitionRef = useRef(false);
  hasLoadedDefinitionRef.current = definition !== undefined;
  const reconcileAcceptedVersion = useCallback(
    (savedDefinition: CanvasDefinition, versionId: CanvasVersionId, sequence: number) => {
      hasLoadedDefinitionRef.current = true;
      definitionRef.current = savedDefinition;
      pinnedHistoricalVersionRef.current = undefined;
      selectedVersionIdRef.current = versionId;
      tipVersionIdRef.current = String(versionId);
      setDefinition(savedDefinition);
      setSelectedVersionId(versionId);
      setExpectedSequence(sequence);
      // A save receipt has no timestamp. Use this version's history entry once loaded.
      setSelectedCreatedAt(undefined);
      setTipVersionId(String(versionId));
      setMessage("");
    },
    [],
  );
  // True while the newest load is in flight. Compare names a pair from the
  // version on screen, and a selection still loading is about to replace it:
  // clicking Compare within a second of picking a version compared the
  // earlier pick's neighbour against the version that then arrived.
  const [loading, setLoading] = useState(false);
  const commentsReturnFocus = useRef<HTMLElement | null>(null);
  // The identities of choice sends the host has not confirmed yet, by answer. A
  // retry of the same answer reuses its identity, so the queue recognises the
  // duplicate, whatever was sent from other choices meanwhile; any other send,
  // including the same answer after the tab reopens, takes a fresh one, since
  // the queue keeps identities it has seen and would refuse a reused one.
  const unconfirmedChoiceSends = useRef(new Map<string, string>());
  const closeCommentsButton = useRef<HTMLButtonElement | null>(null);
  // In a side panel 30rem wide or less (the narrow window's sheet) the tools
  // keep one row by sending Comments and Share to the "…" menu, so Directions
  // keeps its word. All three as bare icons said nothing, Directions least of
  // all. A width not measured yet counts as room enough.
  const [toolsFold, setToolsFold] = useState(false);
  const measureTab = useCallback((element: HTMLDivElement | null) => {
    if (element === null || typeof ResizeObserver === "undefined") return undefined;
    const read = () => {
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const width = element.getBoundingClientRect().width;
      setToolsFold(width > 0 && width <= 30 * rem);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const clearCanvas = useCallback((reason: string) => {
    hasLoadedDefinitionRef.current = false;
    definitionRef.current = undefined;
    selectedVersionIdRef.current = undefined;
    setDefinition(undefined);
    setSelectedVersionId(undefined);
    setRefreshSkills([]);
    setMessage(reason);
  }, []);

  const loadCanvas = useCallback(
    async (versionId?: string): Promise<CanvasLoadResult> => {
      if (props.client === undefined) return { kind: "superseded" };
      const previousPinned = pinnedHistoricalVersionRef.current;
      pinnedHistoricalVersionRef.current =
        versionId === undefined ||
        (tipVersionIdRef.current !== "" && versionId === tipVersionIdRef.current)
          ? undefined
          : versionId;
      const current = (loadToken.current += 1);
      setLoading(true);
      let outcome: Awaited<ReturnType<CanvasClient["get"]>>;
      try {
        outcome = await props.client.get(
          props.tab.canvasId,
          versionId === undefined ? undefined : versionId,
        );
      } catch (error) {
        // A failed fetch leaves any already-loaded Canvas on screen as it was,
        // so Compare must not stay held for a version that will never arrive.
        // When initial load fails before any definition arrives, replace
        // "Loading canvas…" with an honest failure explanation.
        if (loadToken.current !== current) return { kind: "superseded" };
        pinnedHistoricalVersionRef.current = previousPinned;
        setLoading(false);
        if (!hasLoadedDefinitionRef.current) {
          const detail = error instanceof Error ? error.message.trim() : "";
          setMessage(
            detail.length > 0
              ? `Could not load this artifact: ${detail}`
              : "Could not load this artifact.",
          );
        }
        return { kind: "failed" };
      }
      if (loadToken.current !== current) return { kind: "superseded" };
      setLoading(false);
      if (outcome.kind === "ready") {
        hasLoadedDefinitionRef.current = true;
        definitionRef.current = outcome.version.definition;
        setDefinition(outcome.version.definition);
        selectedVersionIdRef.current = outcome.version.versionId;
        setSelectedVersionId(outcome.version.versionId);
        setExpectedSequence(outcome.version.sequence);
        setSelectedCreatedAt(outcome.version.createdAt);
        if (versionId === undefined) {
          const headVersionId = String(outcome.version.versionId);
          tipVersionIdRef.current = headVersionId;
          setTipVersionId(headVersionId);
        }
        const provenance = outcome.version.definition.provenance;
        // Only the host knows a Canvas's authoritative workspace scope: a
        // Work root or a Code worktree is durable server state, not
        // something a renderer can derive. Without it the Canvas still reads,
        // but every mutation surface stays closed rather than sending a scope
        // the server would reject.
        if (outcome.workspace === undefined) {
          setReviseBase(null);
          setRefreshSkills([]);
          setMessage("");
          return { kind: "ready", version: outcome.version };
        }
        setRefreshSkills(outcome.refreshSkills ?? []);
        setReviseBase({
          canvasId: props.tab.canvasId,
          hostId: provenance.hostId,
          mode: provenance.mode,
          workspace: outcome.workspace,
          originThreadId: provenance.threadId,
          actor: provenance.actor,
          providerInstanceId: provenance.providerInstanceId,
          modelId: provenance.modelId,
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
        });
        setMessage("");
        return { kind: "ready", version: outcome.version };
      }
      clearCanvas(
        outcome.kind === "unavailable"
          ? outcome.reason
          : "Artifact is not authorized in this workspace.",
      );
      return { kind: "unavailable" };
    },
    [clearCanvas, props.client, props.tab.canvasId],
  );

  // Sharing is host-published state: what is shared, who owns it, and whether
  // this host shares at all all come from the server, and every share request
  // is re-checked there. A host without a share surface publishes nothing and
  // the control never appears.
  const loadShares = useCallback(async () => {
    const shareOverview = props.client?.shareOverview;
    if (shareOverview === undefined) return;
    try {
      setShares(await shareOverview(props.tab.canvasId));
    } catch {
      setShares(undefined);
    }
  }, [props.client, props.tab.canvasId]);

  const loadExportOffers = useCallback(async () => {
    const exportOffersLoader = props.client?.exportOffers;
    if (exportOffersLoader === undefined) return;
    const current = (exportOffersToken.current += 1);
    setExportRefresh("loading");
    try {
      const offers = await exportOffersLoader(props.tab.canvasId);
      if (exportOffersToken.current !== current) return;
      setExportOffers(offers);
      setExportRefresh("idle");
    } catch {
      if (exportOffersToken.current !== current) return;
      // Keep the mounted selection and any receipt, never stale ready targets.
      setExportOffers((previous) => previous && { ...previous, targets: [] });
      setExportRefresh("failed");
    }
  }, [props.client, props.tab.canvasId]);

  const loadHistory = useCallback(async () => {
    if (props.client === undefined) return;
    const current = (historyToken.current += 1);
    setHistoryState("loading");
    let outcome: Awaited<ReturnType<CanvasClient["history"]>>;
    try {
      outcome = await props.client.history(props.tab.canvasId);
    } catch {
      if (historyToken.current === current) setHistoryState("unavailable");
      return;
    }
    if (historyToken.current !== current) return;
    setHistoryState(outcome.kind === "ready" ? "ready" : "unavailable");
    if (outcome.kind === "ready") {
      const nextTipVersionId = String(outcome.history.currentVersionId);
      tipVersionIdRef.current = nextTipVersionId;
      setHistory(outcome.history.entries);
      setTipVersionId(nextTipVersionId);
      if (pinnedHistoricalVersionRef.current === nextTipVersionId) {
        pinnedHistoricalVersionRef.current = undefined;
      }
    } else {
      // For a pinned version this may be the only read on a live update.
      // An older in-flight get must not restore an inaccessible snapshot.
      loadToken.current += 1;
      setLoading(false);
      pinnedHistoricalVersionRef.current = undefined;
      tipVersionIdRef.current = "";
      setTipVersionId("");
      setHistory([]);
      clearCanvas(
        outcome.kind === "unavailable"
          ? outcome.reason
          : "Artifact is not authorized in this workspace.",
      );
    }
  }, [clearCanvas, props.client, props.tab.canvasId]);

  // Export was asked for on the Artifacts page, which opened this artifact to do it.
  const exportAsked = useExportOnOpen(String(props.tab.canvasId));
  const exportOnOpen = exportAsked && definition !== undefined;
  useEffect(() => {
    if (!exportOnOpen) return;
    askForExportOnOpen(undefined);
    if (props.client?.exportOffers === undefined) return;
    void loadExportOffers();
    setDialog("export");
  }, [exportOnOpen, loadExportOffers, props.client]);
  // Opened on a part, the drawer has already put focus in its comment field;
  // opened on them all, or before the field is drawn, it takes focus itself.
  useEffect(() => {
    if (!commentsOpen) return;
    const close = closeCommentsButton.current;
    const drawer = close?.closest(".canvas-workspace-tab__drawer");
    if (drawer?.contains(document.activeElement) !== true) close?.focus();
  }, [commentsOpen, focusedBlockId, focusedRowId]);
  // The drawer takes its own room and the document reflows narrower, which
  // can carry the block the comments are on below the fold: it is brought
  // back into view once the new layout is drawn.
  useEffect(() => {
    if (!commentsOpen || focusedBlockId === undefined) return;
    const body = closeCommentsButton.current?.closest(".canvas-workspace-tab__body");
    const frame = requestAnimationFrame(() => {
      const block = [...(body?.querySelectorAll<HTMLElement>("[data-block-id]") ?? [])].find(
        (candidate) => candidate.dataset.blockId === focusedBlockId,
      );
      if (typeof block?.scrollIntoView === "function") block.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [commentsOpen, focusedBlockId]);
  useEffect(() => {
    let alive = true;
    if (props.client === undefined) {
      // No further load will bump the token here, so retire any in-flight
      // `get` from the previous client explicitly.
      loadToken.current += 1;
      historyToken.current += 1;
      tipVersionIdRef.current = "";
      pinnedHistoricalVersionRef.current = props.tab.initialVersionId;
      hasLoadedDefinitionRef.current = false;
      definitionRef.current = undefined;
      selectedVersionIdRef.current = undefined;
      setLoading(false);
      setDefinition(undefined);
      setSelectedVersionId(undefined);
      setTipVersionId("");
      setMessage("This computer's artifact client is unavailable.");
      return () => {
        alive = false;
        loadToken.current += 1;
        historyToken.current += 1;
      };
    }
    tipVersionIdRef.current = "";
    pinnedHistoricalVersionRef.current = props.tab.initialVersionId;
    hasLoadedDefinitionRef.current = false;
    definitionRef.current = undefined;
    selectedVersionIdRef.current = undefined;
    setDefinition(undefined);
    setSelectedVersionId(undefined);
    setTipVersionId("");
    setHistory([]);
    setMessage("Loading artifact…");
    setShares(undefined);
    setExportOffers(undefined);
    void loadCanvas(props.tab.initialVersionId).then((loaded) => {
      if (!alive || loaded.kind !== "ready") return;
      void loadHistory();
      void loadShares();
      void loadExportOffers();
    });
    return () => {
      alive = false;
      loadToken.current += 1;
      historyToken.current += 1;
      exportOffersToken.current += 1;
      frameExportRequest.current++;
    };
  }, [
    props.client,
    props.tab.canvasId,
    props.tab.initialVersionId,
    loadCanvas,
    loadHistory,
    loadShares,
    loadExportOffers,
  ]);

  const handlePinBlockToHome = useCallback(
    (block: CanvasBlock) => {
      if (homePinning === undefined || definition === undefined) return;
      const defaults = pinnedCanvasBlockDefaults(block, definition.title);
      const outcome = homePinning.pinCanvasBlock({
        canvasId: props.tab.canvasId,
        blockId: block.blockId,
        ...defaults,
      });
      if (!outcome.placed) {
        const detail = `Home holds ${String(MAX_HOME_CARDS)} widgets. ${defaults.title} was saved in Yours.`;
        setHomePinStatus(detail);
        emitWindowNotice?.({ title: "Saved to Yours", detail, tone: "neutral" });
        return;
      }
      const detail = outcome.updated
        ? `${defaults.title} is already pinned to Home.`
        : `${defaults.title} was added to Home.`;
      setHomePinStatus(detail);
      emitWindowNotice?.({ title: "Pinned to Home", detail, tone: "success" });
    },
    [definition, emitWindowNotice, homePinning, props.tab.canvasId],
  );

  const pinToHome = useMemo(
    () =>
      homePinning === undefined || definition === undefined
        ? undefined
        : {
            isPinned: (blockId: CanvasBlockId) => homePinning.isPinned(props.tab.canvasId, blockId),
            onPin: handlePinBlockToHome,
          },
    [definition, handlePinBlockToHome, homePinning, props.tab.canvasId],
  );

  // Softly refresh when the dock or workspace notices a newer version of the
  // same Canvas without clearing `definition` or unmounting `editSession`.
  // Pulses a brief live presence indicator only for external/agent revisions,
  // never for the person's own manual edits, saves, or version restores.
  const localCommittedVersionIdsRef = useRef(new Set<string>());
  // How many versions made elsewhere the tab has followed; a selection held
  // before the latest no longer matches what the Canvas shows.
  const [followedHeads, setFollowedHeads] = useState(0);
  const noteLocalVersionId = useCallback((versionId: string) => {
    const ids = localCommittedVersionIdsRef.current;
    ids.add(versionId);
    if (ids.size > 64) {
      const oldest = ids.values().next().value;
      if (oldest !== undefined) ids.delete(oldest);
    }
  }, []);
  useEffect(() => {
    localCommittedVersionIdsRef.current.clear();
  }, [props.tab.canvasId]);

  const reloadOrReconcileAcceptedVersion = useCallback(
    async (input: {
      readonly client: CanvasClient | undefined;
      readonly canvasId: CanvasId;
      readonly versionId: CanvasVersionId;
      readonly sequence: number;
      readonly savedDefinition: CanvasDefinition | undefined;
    }) => {
      if (
        !mountedRef.current ||
        activeClientRef.current !== input.client ||
        String(activeCanvasIdRef.current) !== String(input.canvasId)
      ) {
        return;
      }
      noteLocalVersionId(String(input.versionId));
      if (pinnedHistoricalVersionRef.current !== undefined) {
        await loadHistory();
        await loadExportOffers();
        return;
      }
      const loaded = await loadCanvas();
      if (
        !mountedRef.current ||
        activeClientRef.current !== input.client ||
        String(activeCanvasIdRef.current) !== String(input.canvasId)
      ) {
        return;
      }
      if (loaded.kind === "failed" && input.savedDefinition !== undefined) {
        // The host already committed this revision, so a transient reload
        // failure reconciles the accepted version locally instead of letting
        // history advance tipVersionId ahead of selectedVersionId or forcing a
        // retry with a stale expectedSequence.
        reconcileAcceptedVersion(input.savedDefinition, input.versionId, input.sequence);
      }
      if (loaded.kind !== "unavailable") {
        await loadHistory();
        await loadExportOffers();
      }
    },
    [loadCanvas, loadExportOffers, loadHistory, noteLocalVersionId, reconcileAcceptedVersion],
  );

  const [recentAgentPulse, setRecentAgentPulse] = useState(false);
  const agentPulseTimerRef = useRef<number | undefined>(undefined);
  const triggerAgentPulse = useCallback(() => {
    if (agentPulseTimerRef.current !== undefined) {
      window.clearTimeout(agentPulseTimerRef.current);
    }
    setRecentAgentPulse(true);
    agentPulseTimerRef.current = window.setTimeout(() => {
      agentPulseTimerRef.current = undefined;
      setRecentAgentPulse(false);
    }, 3500);
  }, []);
  useEffect(
    () => () => {
      if (agentPulseTimerRef.current !== undefined) {
        window.clearTimeout(agentPulseTimerRef.current);
      }
    },
    [],
  );

  const prevRevisionKeyRef = useRef(props.revisionKey);
  useEffect(() => {
    const prev = prevRevisionKeyRef.current;
    prevRevisionKeyRef.current = props.revisionKey;
    if (
      props.revisionKey === undefined ||
      prev === props.revisionKey ||
      props.client === undefined
    ) {
      return;
    }
    if (
      prev === undefined &&
      (selectedVersionIdRef.current === undefined ||
        String(selectedVersionIdRef.current) === props.revisionKey)
    ) {
      return;
    }
    const nextTokens = props.revisionKey
      .split(/[,:]/)
      .map((token) => token.trim())
      .filter((token) => token.length > 0);
    const prevTokenSet = new Set(
      (prev ?? "")
        .split(/[,:]/)
        .map((token) => token.trim())
        .filter((token) => token.length > 0),
    );
    const addedTokens = nextTokens.filter((token) => !prevTokenSet.has(token));
    const isOwnLocalCommit =
      localCommittedVersionIdsRef.current.has(props.revisionKey) ||
      (addedTokens.length > 0 &&
        addedTokens.every((token) => localCommittedVersionIdsRef.current.has(token)));
    if (isOwnLocalCommit) {
      return;
    }
    let alive = true;
    if (pinnedHistoricalVersionRef.current === undefined) {
      void loadCanvas().then((loaded) => {
        if (!alive || loaded.kind !== "ready") return;
        if (localCommittedVersionIdsRef.current.has(String(loaded.version.versionId))) return;
        setFollowedHeads((count) => count + 1);
        const checkpointKind = loaded.version.checkpoint?.kind;
        if (checkpointKind === "manual-edit" || checkpointKind === "restore-point") return;
        triggerAgentPulse();
      });
    }
    void loadHistory();
    void loadExportOffers();
    return () => {
      alive = false;
    };
  }, [
    props.client,
    props.revisionKey,
    loadCanvas,
    loadHistory,
    loadExportOffers,
    triggerAgentPulse,
  ]);

  const owningThreadId =
    definition === undefined ? undefined : String(definition.provenance.threadId);
  const ownerThreadRunning =
    owningThreadId !== undefined && props.runningThreadIds?.has(owningThreadId) === true;
  const isAgentEditing = props.agentEditing === true || ownerThreadRunning || recentAgentPulse;

  // The agent's suggestion waiting on this Canvas. A suggestion writes no
  // version, so the tab asks again whenever the head moves and whenever the
  // agent's turn ends, which is when a suggestion arrives.
  const [suggestion, setSuggestion] = useState<CanvasSuggestionView | undefined>(undefined);
  // The version of the Canvas's suggestions this read saw. A decision names
  // it, so one made on a suggestion the agent has since replaced is refused.
  const [suggestionSequence, setSuggestionSequence] = useState<number | undefined>(undefined);
  const [suggestionBase, setSuggestionBase] = useState<
    | {
        readonly versionId: string;
        readonly definition?: CanvasDefinition;
        readonly error?: string;
      }
    | undefined
  >(undefined);
  const suggestionBaseRef = useRef(suggestionBase);
  suggestionBaseRef.current = suggestionBase;
  const [suggestionBusy, setSuggestionBusy] = useState(false);
  const [suggestionMessage, setSuggestionMessage] = useState<string | undefined>(undefined);
  const suggestionToken = useRef(0);
  const loadSuggestions = useCallback(async () => {
    const read = props.client?.suggestions;
    if (read === undefined) return;
    const current = (suggestionToken.current += 1);
    let outcome: Awaited<ReturnType<NonNullable<CanvasClient["suggestions"]>>>;
    try {
      outcome = await read(props.tab.canvasId);
    } catch {
      return;
    }
    if (suggestionToken.current !== current || !mountedRef.current) return;
    setSuggestion(outcome.kind === "ready" ? outcome.suggestion : undefined);
    setSuggestionSequence(outcome.kind === "ready" ? outcome.sequence : undefined);
  }, [props.client, props.tab.canvasId]);
  useEffect(() => {
    void loadSuggestions();
  }, [loadSuggestions, props.revisionKey, tipVersionId, ownerThreadRunning, props.agentEditing]);
  useEffect(() => {
    if (suggestion === undefined && dialog === "suggestions") setDialog(undefined);
  }, [suggestion, dialog]);
  // The review compares each change with the version the agent started from.
  const suggestionBaseVersionId =
    suggestion === undefined ? undefined : String(suggestion.baseVersionId);
  useEffect(() => {
    const client = props.client;
    if (dialog !== "suggestions" || suggestionBaseVersionId === undefined || client === undefined) {
      return;
    }
    const held = suggestionBaseRef.current;
    if (held?.versionId === suggestionBaseVersionId && held.definition !== undefined) return;
    let alive = true;
    const versionId = suggestionBaseVersionId;
    setSuggestionBase({ versionId });
    const failed = { versionId, error: "The version the agent started from can't be read." };
    client.get(props.tab.canvasId, versionId).then(
      (outcome) => {
        if (!alive) return;
        setSuggestionBase(
          outcome.kind === "ready" ? { versionId, definition: outcome.version.definition } : failed,
        );
      },
      () => {
        if (alive) setSuggestionBase(failed);
      },
    );
    return () => {
      alive = false;
    };
  }, [dialog, props.client, props.tab.canvasId, suggestionBaseVersionId]);

  const decideSuggestion = useCallback(
    async (scope: CanvasSuggestionScope, decision: CanvasSuggestionDecision) => {
      const decide = props.client?.decideSuggestion;
      const pending = suggestion;
      const seen = suggestionSequence;
      if (decide === undefined || pending === undefined || seen === undefined) return;
      setSuggestionBusy(true);
      setSuggestionMessage(undefined);
      let result: Awaited<ReturnType<NonNullable<CanvasClient["decideSuggestion"]>>>;
      try {
        result = await decide({
          kind: "canvas-suggestion-decide",
          canvasId: props.tab.canvasId,
          suggestionId: pending.suggestionId,
          scope,
          decision,
          suggestionSequence: seen,
        });
      } catch {
        if (!mountedRef.current) return;
        setSuggestionBusy(false);
        setSuggestionMessage("The decision didn't reach this computer. Try again.");
        return;
      }
      if (!mountedRef.current) return;
      if (result.kind === "accepted") {
        if (result.applied !== undefined) {
          noteLocalVersionId(String(result.applied.versionId));
          // What the person accepted is the agent's change, so a selection
          // held before it may no longer say what the Canvas shows.
          setFollowedHeads((count) => count + 1);
          const loaded = await loadCanvas();
          if (loaded.kind !== "unavailable") {
            await loadHistory();
            await loadExportOffers();
          }
        }
        await loadSuggestions();
        setSuggestionBusy(false);
        if (result.closed) setDialog(undefined);
        return;
      }
      setSuggestionBusy(false);
      setSuggestionMessage(result.message);
      if (
        result.denialCode === "stale-head" ||
        result.denialCode === "stale-version" ||
        result.denialCode === "no-suggestion"
      ) {
        await loadSuggestions();
      }
    },
    [
      props.client,
      props.tab.canvasId,
      suggestion,
      suggestionSequence,
      loadCanvas,
      loadHistory,
      loadExportOffers,
      loadSuggestions,
      noteLocalVersionId,
    ],
  );

  const handleRevise = useCallback(
    async (request: CanvasReviseRequest): Promise<boolean | CanvasReviseSuggested> => {
      if (props.client?.revise === undefined) return false;
      const result = await props.client.revise(request);
      if (result.kind === "suggested") {
        await loadSuggestions();
        return result.suggestion;
      }
      if (result.kind !== "accepted") return false;
      const loaded = await loadCanvas();
      if (loaded.kind !== "unavailable") {
        await loadHistory();
        await loadExportOffers();
      }
      return true;
    },
    [props.client, loadCanvas, loadExportOffers, loadHistory, loadSuggestions],
  );

  // A drag is a version of the selected head only: editing an older version
  // would fork history the surface has no way to show, and the server would
  // refuse it as stale anyway. When the host moved on, reload so the user
  // drags the version that exists.
  const layoutRuntime = useMemo<DiagramBoardLayoutRuntime | undefined>(() => {
    const reviseDiagramLayout = props.client?.reviseDiagramLayout;
    const reviseFlowDocument = props.client?.reviseDocument;
    if (
      reviseDiagramLayout === undefined ||
      reviseBase === null ||
      selectedVersionId === undefined ||
      String(selectedVersionId) !== tipVersionId
    ) {
      return undefined;
    }
    return {
      onRevise: async (blockId, positions) => {
        const commitClient = props.client;
        const commitCanvasId = props.tab.canvasId;
        const baseDefinition = definitionRef.current;
        const nextVersionId = decodeCanvasVersionId(globalThis.crypto.randomUUID());
        noteLocalVersionId(String(nextVersionId));
        const result = await reviseDiagramLayout({
          kind: "canvas-diagram-layout-revise",
          canvasId: commitCanvasId,
          versionId: nextVersionId,
          blockId,
          positions,
          actor: LOCAL_PERSON,
          expectedSequence,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          issuedAt: decodeUtcTimestamp(new Date().toISOString()),
        });
        if (result.kind === "accepted") {
          await reloadOrReconcileAcceptedVersion({
            client: commitClient,
            canvasId: commitCanvasId,
            versionId: result.versionId,
            sequence: result.sequence,
            savedDefinition:
              baseDefinition === undefined
                ? undefined
                : applyDiagramLayoutPositions(baseDefinition, blockId, positions),
          });
          return { kind: "accepted" };
        }
        if (result.denialCode === "stale-version") {
          const loaded = await loadCanvas();
          if (loaded.kind !== "unavailable") {
            await loadHistory();
            await loadExportOffers();
          }
          return {
            kind: "denied",
            message:
              loaded.kind === "ready"
                ? "The board changed on this computer and was reloaded. Drag again to keep the change."
                : "The board changed on this computer, but reloading it failed. Try again.",
          };
        }
        return { kind: "denied", message: result.message };
      },
      // A link drawn on a flow's board is the person's own document edit:
      // the host checks the flow still holds every screen it joins, and
      // refuses the edit before it writes anything.
      ...(reviseFlowDocument === undefined
        ? {}
        : {
            onReviseFlowEdges: async (blockId, edges) => {
              const commitClient = props.client;
              const commitCanvasId = props.tab.canvasId;
              const baseDefinition = definitionRef.current;
              if (baseDefinition === undefined) {
                return { kind: "denied", message: "The artifact is still loading. Try again." };
              }
              const blocks = baseDefinition.blocks.map((block) =>
                String(block.blockId) === String(blockId) && block.kind === "flow"
                  ? { ...block, edges: [...edges] }
                  : block,
              );
              const nextVersionId = decodeCanvasVersionId(globalThis.crypto.randomUUID());
              noteLocalVersionId(String(nextVersionId));
              const result = await reviseFlowDocument({
                kind: "canvas-document-revise",
                canvasId: commitCanvasId,
                versionId: nextVersionId,
                blocks,
                actor: LOCAL_PERSON,
                expectedSequence,
                schemaVersion: CANVAS_SCHEMA_VERSION,
                issuedAt: decodeUtcTimestamp(new Date().toISOString()),
              });
              if (result.kind === "accepted") {
                await reloadOrReconcileAcceptedVersion({
                  client: commitClient,
                  canvasId: commitCanvasId,
                  versionId: result.versionId,
                  sequence: result.sequence,
                  savedDefinition: { ...baseDefinition, blocks },
                });
                return { kind: "accepted" };
              }
              if (result.denialCode === "stale-version") {
                const loaded = await loadCanvas();
                if (loaded.kind !== "unavailable") {
                  await loadHistory();
                  await loadExportOffers();
                }
                return {
                  kind: "denied",
                  message:
                    loaded.kind === "ready"
                      ? "The flow changed on this computer and was reloaded. Link it again."
                      : "The flow changed on this computer, but reloading it failed. Try again.",
                };
              }
              return { kind: "denied", message: result.message };
            },
          }),
    };
  }, [
    expectedSequence,
    loadCanvas,
    loadExportOffers,
    loadHistory,
    noteLocalVersionId,
    props.client,
    props.tab.canvasId,
    reloadOrReconcileAcceptedVersion,
    reviseBase,
    selectedVersionId,
    tipVersionId,
  ]);

  // A design's images are resolved by the host for the version on screen,
  // each time it is drawn, under that version's own thread authority.
  const [hasUnrecordedProjectImages, setHasUnrecordedProjectImages] = useState(false);
  const activeAssetVersion = useRef("");
  const isCurrentVersion =
    selectedVersionId !== undefined &&
    (tipVersionId === "" || String(selectedVersionId) === tipVersionId);
  useEffect(() => {
    activeAssetVersion.current =
      selectedVersionId === undefined
        ? ""
        : `${String(props.tab.canvasId)}:${String(selectedVersionId)}`;
    setHasUnrecordedProjectImages(false);
  }, [props.tab.canvasId, selectedVersionId]);
  const designAssetRuntime = useMemo<DesignAssetRuntime | undefined>(() => {
    const designAssets = props.client?.designAssets;
    if (designAssets === undefined || selectedVersionId === undefined) return undefined;
    const canvasId = props.tab.canvasId;
    const versionId = String(selectedVersionId);
    const requestKey = `${String(canvasId)}:${versionId}`;
    // Share one POST /api/canvas/design-assets flight per (versionId, blockId)
    // across `resolve` (images) and `resolveFonts` (.woff2 faces) so opening a
    // design block never fires duplicate asset-resolution requests.
    const inFlightByBlock = new Map<string, Promise<CanvasDesignAssetsOutcome | undefined>>();
    const loadBlockAssets = (blockId: string): Promise<CanvasDesignAssetsOutcome | undefined> => {
      const existing = inFlightByBlock.get(blockId);
      if (existing !== undefined) return existing;
      const promise = designAssets({
        canvasId,
        versionId,
        blockId,
        marks: "labelled",
        isCurrentVersion,
      }).then(
        (outcome) => {
          if (
            outcome.kind === "ready" &&
            activeAssetVersion.current === requestKey &&
            outcome.assets.some(
              (asset) => asset.status === "resolved" && asset.mark === "unrecorded",
            )
          ) {
            setHasUnrecordedProjectImages(true);
          }
          // What is still to come is asked for again.
          if (
            outcome.kind === "ready" &&
            (anyOnItsWay(outcome.assets) || anyOnItsWay(outcome.resolvedFonts))
          ) {
            inFlightByBlock.delete(blockId);
          }
          return outcome;
        },
        () => {
          inFlightByBlock.delete(blockId);
          return undefined;
        },
      );
      inFlightByBlock.set(blockId, promise);
      return promise;
    };
    // A slide that runs script is drawn as the still the host takes of its
    // running page, asked for as that slide's picture.
    const htmlFile = props.client?.htmlFile;
    const slideRequest = (slide: CanvasHtmlFileSlide): CanvasHtmlFileRequest => ({
      schemaVersion: 1,
      kind: "canvas-html-file",
      canvasId,
      versionId: selectedVersionId,
      form: "slide-png",
      slide,
      frameTheme: readWorkspaceFrameTheme(document.documentElement),
    });
    return {
      resolve: async (blockId) => {
        const outcome = await loadBlockAssets(blockId);
        return outcome?.kind === "ready" ? outcome.assets : undefined;
      },
      resolveFonts: async (blockId) => {
        const outcome = await loadBlockAssets(blockId);
        return outcome?.kind === "ready" ? outcome.resolvedFonts : undefined;
      },
      ...(htmlFile === undefined
        ? {}
        : {
            slideStill: deckSlideStills(htmlFile, slideRequest),
            // The deck's list copies any slide as the same picture.
            slidePicture: deckSlidePictures(htmlFile, slideRequest),
          }),
    };
  }, [isCurrentVersion, props.client, props.tab.canvasId, selectedVersionId]);

  // Faces the look declares come from the host, for the version on screen.
  useCanvasLookFaces(
    props.client,
    props.tab.canvasId,
    selectedVersionId === undefined ? undefined : String(selectedVersionId),
    definition?.designSystem,
  );

  const designFontRuntime = useMemo<DesignFontRuntime | undefined>(() => {
    const listCatalog = props.client?.listDesignFonts;
    const downloadGoogleFont = props.client?.downloadDesignFont;
    if (listCatalog === undefined || downloadGoogleFont === undefined) return undefined;
    return { listCatalog, downloadGoogleFont };
  }, [props.client]);

  // A Canvas's "Allow network" switch matters only to a prototype. It is the
  // same switch in a browser on the host's machine and in the desktop app,
  // whose main process relays a page's requests to the host's proxy. The host
  // refuses the read to a client it gives no switch.
  const network = useCanvasNetworkAccess({
    client: props.client,
    canvasId: props.tab.canvasId,
    offered:
      definition?.blocks.some((block) => block.kind === "design" && block.runsScript === true) ===
      true,
  });
  // The sidebar is where a person goes to use a Canvas, so a prototype here
  // runs as soon as it is shown, for the version on screen.
  const designRunRuntime = useMemo(
    () =>
      selectedVersionId === undefined
        ? undefined
        : designRunRuntimeFor(props.client, {
            canvasId: props.tab.canvasId,
            versionId: String(selectedVersionId),
            runsOnOpen: true,
            networkOn: network.allowed === true,
          }),
    [props.client, props.tab.canvasId, selectedVersionId, network.allowed],
  );
  const videoRuntime = useMemo<CanvasVideoRuntime | undefined>(() => {
    const fetchTicket = props.client?.videoTicket;
    if (fetchTicket === undefined || selectedVersionId === undefined) return undefined;
    const versionId = String(selectedVersionId);
    return {
      ticket: (blockId) =>
        fetchTicket({
          canvasId: props.tab.canvasId,
          versionId,
          blockId,
        }),
    };
  }, [props.client, props.tab.canvasId, selectedVersionId]);
  const mapTileRuntime = useMemo<CanvasMapTileRuntime | undefined>(() => {
    const fetchTile = props.client?.mapTile;
    if (fetchTile === undefined) return undefined;
    const canvasId = props.tab.canvasId;
    return {
      loadTile: ({ z, x, y, signal }) =>
        fetchTile({
          canvasId,
          z,
          x,
          y,
          ...(signal === undefined ? {} : { signal }),
        }),
    };
  }, [props.client, props.tab.canvasId]);

  // A plan task's status is a version of the selected head only, for the same
  // reasons as a drag: the host refuses an older version as stale.
  const planActions = useMemo<PlanTaskRuntime | undefined>(() => {
    const revisePlanTask = props.client?.revisePlanTask;
    const editable =
      revisePlanTask !== undefined &&
      reviseBase !== null &&
      selectedVersionId !== undefined &&
      String(selectedVersionId) === tipVersionId;
    // A task starts as Work or Code in the Canvas's own Project. A Chat
    // Project has no folder to bind, so a Chat Canvas offers no start.
    const startMode =
      props.tab.mode === THREAD_ROUTE.folder || props.tab.mode === THREAD_ROUTE.checkout
        ? props.tab.mode
        : undefined;
    const startProjectId = props.tab.projectId;
    const onStartPlanTask = props.onStartPlanTask;
    const start: Pick<PlanTaskRuntime, "onStartTask"> =
      onStartPlanTask === undefined || startMode === undefined || startProjectId === null
        ? {}
        : {
            onStartTask: (planTitle, task) =>
              onStartPlanTask({
                mode: startMode,
                projectId: startProjectId,
                prompt: planTaskPrompt(planTitle, task),
              }),
          };
    if (!editable) return start.onStartTask === undefined ? undefined : start;
    return {
      ...start,
      onSetStatus: async (blockId, taskId, status) => {
        const commitClient = props.client;
        const commitCanvasId = props.tab.canvasId;
        const baseDefinition = definitionRef.current;
        const nextVersionId = decodeCanvasVersionId(globalThis.crypto.randomUUID());
        noteLocalVersionId(String(nextVersionId));
        const result = await revisePlanTask({
          kind: "canvas-plan-task-revise",
          canvasId: commitCanvasId,
          versionId: nextVersionId,
          blockId: decodeCanvasBlockId(blockId),
          taskId: decodeCanvasPlanTaskId(taskId),
          status,
          actor: LOCAL_PERSON,
          expectedSequence,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          issuedAt: decodeUtcTimestamp(new Date().toISOString()),
        });
        if (result.kind === "accepted") {
          await reloadOrReconcileAcceptedVersion({
            client: commitClient,
            canvasId: commitCanvasId,
            versionId: result.versionId,
            sequence: result.sequence,
            savedDefinition:
              baseDefinition === undefined
                ? undefined
                : applyPlanTaskStatus(baseDefinition, blockId, taskId, status),
          });
          return { kind: "accepted" };
        }
        const loaded = await loadCanvas();
        if (loaded.kind !== "unavailable") {
          await loadHistory();
          await loadExportOffers();
        }
        return {
          kind: "denied",
          message:
            result.denialCode === "stale-version"
              ? loaded.kind === "ready"
                ? "The plan changed on this computer and was reloaded. Set the status again to keep it."
                : "The plan changed on this computer, but reloading it failed. Try again."
              : result.message,
        };
      },
    };
  }, [
    expectedSequence,
    loadCanvas,
    loadExportOffers,
    loadHistory,
    noteLocalVersionId,
    props.client,
    props.onStartPlanTask,
    props.tab.canvasId,
    props.tab.mode,
    props.tab.projectId,
    reloadOrReconcileAcceptedVersion,
    reviseBase,
    selectedVersionId,
    tipVersionId,
  ]);

  // A decision form's saved answers, when the host serves them; bound once so
  // the form's loading effect does not re-run on every render.
  const choiceAnswers = useMemo(() => {
    const load = props.client?.choiceAnswers;
    if (load === undefined) return undefined;
    const revise = props.client?.reviseChoiceAnswers;
    return {
      canvasId: props.tab.canvasId,
      load: () => load(props.tab.canvasId),
      ...(revise === undefined ? {} : { revise }),
    };
  }, [props.client, props.tab.canvasId]);

  // An option that stands for a look or a template is kept from the person's
  // own window, through their library, as the host pinned it with the answer.
  const changeLibrary = props.client?.changeLibrary;
  const loadChoiceAnswers = props.client?.choiceAnswers;
  const reviseChoiceAnswers = props.client?.reviseChoiceAnswers;
  const keepChoiceCandidate = useMemo<CanvasChoiceKeep | undefined>(
    () =>
      changeLibrary === undefined
        ? undefined
        : canvasChoiceKeeper({
            canvasId: props.tab.canvasId,
            change: changeLibrary,
            load: loadChoiceAnswers,
            revise: reviseChoiceAnswers,
          }),
    [changeLibrary, loadChoiceAnswers, props.tab.canvasId, reviseChoiceAnswers],
  );

  // Comments are offered only when the host journals them; the transport's
  // methods are bound once so the panel's effects do not re-run per render.
  const commentsClient = useMemo(() => {
    const comments = props.client?.comments;
    const comment = props.client?.comment;
    if (comments === undefined || comment === undefined) return undefined;
    return {
      load: (canvasId: CanvasId) => comments(canvasId),
      send: (command: CanvasCommentCommand) => comment(command),
    };
  }, [props.client]);

  // The revise context already carries exactly the provenance a reauthorizable
  // action request needs, so actions reuse it rather than minting a second one.
  // The server re-checks every field before any side effect.
  const actionRuntime = useMemo(() => {
    if (props.client === undefined || reviseBase === null) return undefined;
    return createCanvasActionRuntime(props.client, {
      canvasId: props.tab.canvasId,
      expectedSequence,
      hostId: reviseBase.hostId,
      mode: reviseBase.mode,
      workspace: reviseBase.workspace,
      originThreadId: reviseBase.originThreadId,
      actor: reviseBase.actor,
      providerInstanceId: reviseBase.providerInstanceId,
      modelId: reviseBase.modelId,
      requestedAuthority: reviseBase.requestedAuthority,
    });
  }, [props.client, props.tab.canvasId, reviseBase, expectedSequence]);

  const handleSelectVersion = useCallback(
    (versionId: string) => {
      versionPick.current += 1;
      frameExportRequest.current++;
      void loadCanvas(versionId);
    },
    [loadCanvas],
  );

  // Refresh reuses the same reauthorizable context as revise and typed actions;
  // the recipe adds only the canvas's canonical sources. A canvas without
  // sources has no recipe, and a transport without `refresh` offers no control.
  const refreshBase = useMemo<CanvasRefreshRequestBase | undefined>(() => {
    if (reviseBase === null) return undefined;
    return { ...reviseBase, expectedSequence };
  }, [reviseBase, expectedSequence]);

  const refreshRecipe = useMemo(() => {
    if (definition === undefined || refreshBase === undefined) return undefined;
    if (typeof props.client?.refresh !== "function") return undefined;
    return deriveCanvasRefreshRecipe(definition, refreshBase);
  }, [definition, refreshBase, props.client]);

  // A `ready` receipt means a new version was recorded — on the refresh path
  // and equally on the cancel path when the cancellation lost the race — so
  // the tab reloads the canvas and its history rather than showing stale
  // content while claiming otherwise.
  const reloadIfRefreshRecorded = useCallback(
    async (result: CanvasRefreshResult) => {
      if (result.kind === "accepted" && result.receipt.outcome === "ready") {
        const loaded = await loadCanvas();
        if (loaded.kind !== "unavailable") {
          await loadHistory();
          await loadExportOffers();
        }
      }
    },
    [loadCanvas, loadExportOffers, loadHistory],
  );

  const handleRefresh = useCallback(
    async (request: CanvasRefreshRequest): Promise<CanvasRefreshResult> => {
      const refresh = props.client?.refresh;
      if (refresh === undefined) {
        return {
          kind: "denied",
          denialCode: "unavailable",
          message: "Artifact refresh is unavailable on this computer.",
        };
      }
      const result = await refresh(request);
      await reloadIfRefreshRecorded(result);
      return result;
    },
    [props.client, reloadIfRefreshRecorded],
  );

  const cancelRefresh = props.client?.cancelRefresh;
  const handleCancelRefresh = useCallback(
    async (request: CanvasRefreshCancelRequest): Promise<CanvasRefreshResult> => {
      if (cancelRefresh === undefined) {
        return {
          kind: "denied",
          denialCode: "cancelled",
          message: "Artifact refresh cancellation is unavailable on this computer.",
        };
      }
      const result = await cancelRefresh(request);
      await reloadIfRefreshRecorded(result);
      return result;
    },
    [cancelRefresh, reloadIfRefreshRecorded],
  );

  const isHeadSelected =
    selectedVersionId !== undefined && String(selectedVersionId) === tipVersionId;
  const reviseDocument = props.client?.reviseDocument;
  const editSession = useCanvasEditSession<CanvasDefinition | undefined>({
    baseValue: definition,
    baseSequence: expectedSequence,
    editable: isHeadSelected && reviseBase !== null && reviseDocument !== undefined,
    onCommit: async (draft, sequence) => {
      if (draft === undefined || reviseDocument === undefined) {
        return { kind: "accepted", nextSequence: sequence };
      }
      const commitClient = props.client;
      const commitCanvasId = props.tab.canvasId;
      const nextVersionId = decodeCanvasVersionId(globalThis.crypto.randomUUID());
      noteLocalVersionId(String(nextVersionId));
      const result = await reviseDocument({
        kind: "canvas-document-revise",
        canvasId: commitCanvasId,
        versionId: nextVersionId,
        title: draft.title,
        blocks: draft.blocks,
        ...(draft.directions === undefined ? {} : { directions: draft.directions }),
        // The setup as the person left it: an empty one takes it away.
        document: draft.document ?? {},
        actor: LOCAL_PERSON,
        expectedSequence: sequence,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: decodeUtcTimestamp(new Date().toISOString()),
      });
      if (result.kind === "accepted") {
        lastCommitRef.current = { versionId: result.versionId, sequence: result.sequence };
        await reloadOrReconcileAcceptedVersion({
          client: commitClient,
          canvasId: commitCanvasId,
          versionId: result.versionId,
          sequence: result.sequence,
          savedDefinition: draft,
        });
        return { kind: "accepted", nextSequence: result.sequence };
      }
      if (result.denialCode === "stale-version") {
        return {
          kind: "stale",
          message:
            "This artifact changed while you were editing. Your local edits are still shown—review or reload before saving again.",
        };
      }
      return { kind: "denied", message: result.message };
    },
  });

  const [htmlFileMessage, setHtmlFileMessage] = useState<string | undefined>(undefined);
  const handleReloadAfterConflict = useCallback(() => {
    editSession.discard();
    void loadCanvas();
    void loadHistory();
    void loadExportOffers();
  }, [editSession.discard, loadCanvas, loadExportOffers, loadHistory]);

  // A Work or Code Canvas names the files of its Project's folder; a Chat
  // Canvas has no folder to name.
  const projectFileThreadId =
    definition === undefined || definition.provenance.mode === THREAD_ROUTE.text
      ? undefined
      : definition.provenance.threadId;
  const namesProjectFiles = projectFileThreadId !== undefined;
  const onOpenProjectFile = props.onOpenProjectFile;
  const openProjectFile = useCallback(
    (path: string) => {
      if (projectFileThreadId !== undefined) onOpenProjectFile?.(projectFileThreadId, path);
    },
    [onOpenProjectFile, projectFileThreadId],
  );
  const inlineReferences = useCanvasInlineReferences(
    props.client,
    props.onOpenCanvas,
    namesProjectFiles && onOpenProjectFile !== undefined ? openProjectFile : undefined,
  );
  const searchReferences = useInlineReferenceSearch(
    props.client,
    props.tab.projectId,
    String(props.tab.canvasId),
    namesProjectFiles,
  );
  // The pictures `/` may place are the Canvas's own thread's: the image block
  // names one by id, and the host resolves it under the Canvas's authority.
  const [imageAfter, setImageAfter] = useState<string | undefined>(undefined);
  const imagePicker = useMemo(() => {
    if (props.imageResults === undefined || reviseBase === null) return undefined;
    const threadKind = IMAGE_THREAD_KINDS[reviseBase.mode];
    if (threadKind === undefined) return undefined;
    try {
      return {
        results: props.imageResults,
        threadKind,
        scopeId: decodeImageGenerationScopeId(String(reviseBase.originThreadId)),
      };
    } catch {
      return undefined;
    }
  }, [props.imageResults, reviseBase]);
  // The sheets `/` may chart whole, read from the document as it is being edited.
  const { undo: undoStep } = editSession;
  // Undone, the deck is gone and the note about it goes too.
  const undoEdit = useCallback(() => {
    undoStep();
    setHtmlFileMessage((message) => (message === DECK_MADE_NOTICE ? undefined : message));
  }, [undoStep]);
  const editedBlocks = (editSession.draft ?? definition)?.blocks;
  const chartSources = useMemo(
    () => (editedBlocks === undefined ? [] : canvasChartableSheets(editedBlocks)),
    [editedBlocks],
  );
  const documentEditRuntime = useMemo<CanvasDocumentEditRuntime | undefined>(() => {
    if (!isHeadSelected || reviseBase === null || reviseDocument === undefined) return undefined;
    return {
      canUndo: editSession.canUndo,
      canRedo: editSession.canRedo,
      onUndo: undoEdit,
      onRedo: editSession.redo,
      onSave: () => {
        void editSession.flush();
      },
      allowProjectFonts:
        props.tab.mode === THREAD_ROUTE.folder || props.tab.mode === THREAD_ROUTE.checkout,
      ...(editSession.staleConflict === undefined
        ? {}
        : { staleConflict: editSession.staleConflict, onDiscardReload: handleReloadAfterConflict }),
      ...(editSession.errorMessage === undefined ? {} : { errorMessage: editSession.errorMessage }),
      ...(htmlFileMessage === undefined ? {} : { statusMessage: htmlFileMessage }),
      onUpdateBlock: (updatedBlock, coalesceKey) => {
        editSession.edit((current) => {
          if (current === undefined) return current;
          return {
            ...current,
            blocks: current.blocks.map((block) =>
              String(block.blockId) === String(updatedBlock.blockId) ? updatedBlock : block,
            ),
          };
        }, coalesceKey);
      },
      onDeleteBlock: (blockId) => {
        editSession.edit((current) => {
          if (current === undefined || current.blocks.length <= 1) return current;
          return {
            ...current,
            blocks: current.blocks.filter((block) => String(block.blockId) !== blockId),
          };
        });
      },
      onInsertBlockAfter: (blockId, kind) => {
        editSession.edit((current) => {
          if (current === undefined) return current;
          const index = current.blocks.findIndex((block) => String(block.blockId) === blockId);
          if (index === -1) return current;
          const next = [...current.blocks];
          next.splice(index + 1, 0, starterBlock(kind));
          return { ...current, blocks: next };
        });
      },
      onAddBlockAfter: (blockId, added) => {
        editSession.edit((current) => {
          if (current === undefined) return current;
          const index = current.blocks.findIndex((block) => String(block.blockId) === blockId);
          if (index === -1) return current;
          const next = [...current.blocks];
          next.splice(index + 1, 0, added);
          return { ...current, blocks: next };
        });
      },
      ...(searchReferences === undefined ? {} : { searchReferences }),
      ...(chartSources.length === 0
        ? {}
        : {
            chartSources: chartSources.map((source) => ({ id: source.id, label: source.label })),
            onInsertChartAfter: (blockId: string, sourceId: string) => {
              editSession.edit((current) => {
                if (current === undefined) return current;
                const index = current.blocks.findIndex(
                  (block) => String(block.blockId) === blockId,
                );
                const source = canvasChartableSheets(current.blocks).find(
                  (candidate) => candidate.id === sourceId,
                );
                const chart = source?.chart(`chart-${globalThis.crypto.randomUUID()}`);
                if (index === -1 || chart === undefined) return current;
                const next = [...current.blocks];
                next.splice(index + 1, 0, chart);
                return { ...current, blocks: next };
              });
            },
          }),
      ...(imagePicker === undefined
        ? {}
        : { onPickImageAfter: (blockId: string) => setImageAfter(blockId) }),
      onMoveBlockTo: (blockId, targetBlockId, place) => {
        editSession.edit((current) => {
          if (current === undefined) return current;
          const moved = canvasMoveBlock(current.blocks, blockId, targetBlockId, place);
          return moved === undefined ? current : { ...current, blocks: moved };
        });
      },
      onMoveBlock: (blockId, direction) => {
        editSession.edit((current) => {
          if (current === undefined) return current;
          const index = current.blocks.findIndex((block) => String(block.blockId) === blockId);
          if (index === -1) return current;
          const target = direction === "up" ? index - 1 : index + 1;
          if (target < 0 || target >= current.blocks.length) return current;
          const next = [...current.blocks];
          const moved = next[index];
          const swapped = next[target];
          if (moved === undefined || swapped === undefined) return current;
          next[index] = swapped;
          next[target] = moved;
          return { ...current, blocks: next };
        });
      },
    };
  }, [
    editSession.canRedo,
    editSession.canUndo,
    editSession.edit,
    editSession.errorMessage,
    editSession.flush,
    editSession.redo,
    editSession.staleConflict,
    undoEdit,
    handleReloadAfterConflict,
    htmlFileMessage,
    isHeadSelected,
    props.tab.mode,
    reviseBase,
    reviseDocument,
    searchReferences,
    chartSources,
    imagePicker,
  ]);

  const headSequence = history.reduce(
    (head, entry) => Math.max(head, entry.sequence),
    expectedSequence,
  );

  const handleRestoreVersion = useCallback(
    async (input: {
      readonly targetVersionId: string;
      readonly scope: CanvasRestoreScope;
      readonly acknowledgeConflicts?: boolean;
    }) => {
      const restore = props.client?.restoreVersion;
      if (restore === undefined || reviseBase === null) return;
      setRestoreBusy(true);
      try {
        const nextVersionId = decodeCanvasVersionId(globalThis.crypto.randomUUID());
        noteLocalVersionId(String(nextVersionId));
        const result = await restore({
          kind: "canvas-version-restore",
          canvasId: props.tab.canvasId,
          versionId: nextVersionId,
          targetVersionId: decodeCanvasVersionId(input.targetVersionId),
          scope: input.scope,
          expectedSequence: headSequence,
          acknowledgeConflicts: input.acknowledgeConflicts === true,
          actor: reviseBase.actor,
          issuedAt: decodeUtcTimestamp(new Date().toISOString()),
        });
        if (result.kind === "accepted") {
          noteLocalVersionId(String(result.versionId));
          setPendingRestore(undefined);
          setVersionsOpen(false);
          const loaded = await loadCanvas();
          if (loaded.kind !== "unavailable") {
            await loadHistory();
            await loadExportOffers();
          }
          if (loaded.kind === "failed") {
            setHtmlFileMessage("Version restored, but reloading the latest view failed.");
          }
          return;
        }
        if (result.denialCode === "restore-conflicts" && result.conflicts !== undefined) {
          setVersionsOpen(false);
          setPendingRestore({
            targetVersionId: input.targetVersionId,
            scope: input.scope,
            conflicts: result.conflicts,
          });
          // The question is a dialog of its own, not a box in this list.
          setVersionsOpen(false);
          return;
        }
        setPendingRestore(undefined);
        setHtmlFileMessage(result.message);
        if (result.denialCode === "stale-version") {
          await loadHistory();
        }
      } finally {
        setRestoreBusy(false);
      }
    },
    [
      headSequence,
      loadCanvas,
      loadExportOffers,
      loadHistory,
      noteLocalVersionId,
      props.client,
      props.tab.canvasId,
      reviseBase,
    ],
  );

  const handleShare = useCallback(
    async (request: CanvasShareSnapshotRequest): Promise<CanvasShareResult> => {
      const share = props.client?.share;
      if (share === undefined) {
        return {
          kind: "denied",
          denialCode: "unavailable",
          message: "Artifact sharing is unavailable on this computer.",
        };
      }
      const result = await share(request);
      await loadShares();
      return result;
    },
    [props.client, loadShares],
  );

  const handleRevokeShare = useCallback(
    async (request: CanvasShareSnapshotRevokeRequest): Promise<CanvasShareResult> => {
      const revokeShare = props.client?.revokeShare;
      if (revokeShare === undefined) {
        return {
          kind: "denied",
          denialCode: "unavailable",
          message: "Artifact share revoke is unavailable on this computer.",
        };
      }
      const result = await revokeShare(request);
      await loadShares();
      return result;
    },
    [props.client, loadShares],
  );

  // An exported file has no Octant page to read the theme from, so an HTML
  // export of a Canvas that holds a design carries the tokens this window
  // draws it with. The host bounds them and writes only a frame's own tokens.
  const holdsDesign = definition?.blocks.some((block) => block.kind === "design") === true;
  const prepareExport = props.client?.prepareExport;
  const prepareExportInTheme = useCallback(
    (request: CanvasExportPrepareRequest): Promise<CanvasExportPrepareResult> => {
      if (prepareExport === undefined) {
        return Promise.reject(new Error("Artifact export is unavailable on this computer."));
      }
      return prepareExport(holdsDesign ? withWorkspaceFrameTheme(request) : request);
    },
    [holdsDesign, prepareExport],
  );

  // Save and Copy take one self-contained HTML file of the version on screen.
  // The file reaches only this window, so it names no destination and needs
  // no card; like an HTML export it carries the theme designs are drawn in.
  const htmlFile = props.client?.htmlFile;
  // The host draws a frame's picture for this computer's own windows alone,
  // and only their client carries the call, so a paired device is offered no
  // copy or marks picture the host would refuse.
  const framePicture = props.client?.framePicture;
  const [htmlFileBusy, setHtmlFileBusy] = useState(false);
  const spreadsheetFileInputRef = useRef<HTMLInputElement | null>(null);
  const takeHtmlFile = useCallback(
    async (
      action:
        | "save-html"
        | "copy-html"
        | "print-pdf"
        | "save-tsx"
        | "save-docx"
        | "save-csv"
        | CanvasSpreadsheetDownload
        | CanvasPowerPointDownload
        | CanvasWordDownload
        | "save-pptx"
        | "save-xlsx",
    ) => {
      if (htmlFile === undefined || selectedVersionId === undefined) return;
      setHtmlFileBusy(true);
      setHtmlFileMessage(undefined);
      // Flush any unsaved or in-flight local draft before asking the host for
      // the exported file so the download reflects what is on screen.
      const selection = typeof action === "string" ? undefined : action;
      const requestedPick = versionPick.current;
      if (selection === undefined && isHeadSelected) {
        const saved = await editSession.flush();
        if (!saved) {
          setHtmlFileBusy(false);
          return;
        }
      }
      if (
        action === "save-csv" ||
        action === "save-xlsx" ||
        action === "save-pptx" ||
        action === "save-docx"
      ) {
        setHtmlFileBusy(false);
        // A save can outlive this tab or finish after a different version
        // was selected. Only follow the version that the edit just saved.
        if (
          activeClientRef.current !== props.client ||
          activeCanvasIdRef.current !== props.tab.canvasId
        )
          return;
        const current = selectedVersionIdRef.current;
        if (current === undefined) return;
        if (
          requestedPick !== versionPick.current ||
          (current !== selectedVersionId && current !== lastCommitRef.current?.versionId)
        ) {
          setHtmlFileMessage("The artifact changed. Choose the version to review again.");
          return;
        }
        setDialog(action);
        return;
      }
      const form = action === "save-tsx" ? ("mockups-tsx" as const) : undefined;
      // The review stays in this window. Only its pinned version goes to the host.
      const { preview, ...choice } = {
        preview: undefined,
        ...(selection ?? {
          versionId: selectedVersionIdRef.current ?? selectedVersionId,
          ...(form === undefined ? {} : { form }),
        }),
      };
      const request = {
        schemaVersion: 1 as const,
        kind: "canvas-html-file" as const,
        canvasId: props.tab.canvasId,
        ...choice,
        ...(selection === undefined && form === undefined && holdsDesign
          ? { frameTheme: readWorkspaceFrameTheme(document.documentElement) }
          : {}),
      };
      setHtmlFileMessage(
        action === "copy-html"
          ? await copyCanvasHtml(htmlFile, request)
          : action === "print-pdf"
            ? await printCanvasHtml(htmlFile, request)
            : await saveCanvasHtmlFile(htmlFile, request, preview),
      );
      setHtmlFileBusy(false);
    },
    [
      editSession.flush,
      holdsDesign,
      htmlFile,
      isHeadSelected,
      props.client,
      props.tab.canvasId,
      selectedVersionId,
    ],
  );

  const handleSpreadsheetFileSelected = useCallback(
    async (file: File) => {
      const importer = props.client?.importSpreadsheet;
      if (importer === undefined) return;
      const ext = file.name.split(".").pop()?.toLowerCase();
      const format = ext === "xlsx" ? "xlsx" : ext === "tsv" ? "tsv" : "csv";
      setHtmlFileBusy(true);
      setHtmlFileMessage(undefined);
      try {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = "";
        for (let i = 0; i < bytes.length; i += 1) {
          binary += String.fromCharCode(bytes[i] ?? 0);
        }
        const base64 = globalThis.btoa(binary);
        const result = await importer({
          kind: "canvas-spreadsheet-import",
          canvasId: props.tab.canvasId,
          expectedSequence,
          fileName: file.name,
          format,
          base64,
        });
        if (result.kind === "accepted") {
          noteLocalVersionId(String(result.versionId));
          const loaded = await loadCanvas();
          if (loaded.kind !== "unavailable") {
            await loadHistory();
            await loadExportOffers();
          }
          setHtmlFileMessage(
            loaded.kind === "failed"
              ? `Imported ${file.name}, but reloading the latest view failed.`
              : result.warnings.length > 0
                ? `Imported ${file.name} with ${String(result.warnings.length)} note(s): ${result.warnings[0] ?? ""}`
                : `Imported ${file.name}.`,
          );
        } else {
          setHtmlFileMessage(result.message);
        }
      } catch {
        setHtmlFileMessage("Spreadsheet import failed. Try a smaller CSV, TSV, or XLSX file.");
      } finally {
        setHtmlFileBusy(false);
      }
    },
    [
      expectedSequence,
      loadCanvas,
      loadExportOffers,
      loadHistory,
      noteLocalVersionId,
      props.client,
      props.tab.canvasId,
    ],
  );

  // One click: the host derives a deck from the version on screen and
  // journals it. Like a drag, it targets the head only; on stale the surface
  // reloads, and on nothing-to-present the person learns why.
  const { takeOwnStep } = editSession;
  const proposeDeck = useCallback(async () => {
    const deckPropose = props.client?.proposeDeck;
    if (deckPropose === undefined || selectedVersionId === undefined) return;
    setHtmlFileBusy(true);
    setHtmlFileMessage(undefined);
    // A failed request or reload still frees the menu and says so; the busy
    // flag never outlives the attempt.
    try {
      const nextVersionId = decodeCanvasVersionId(globalThis.crypto.randomUUID());
      noteLocalVersionId(String(nextVersionId));
      const result = await deckPropose({
        kind: "canvas-deck-propose",
        canvasId: props.tab.canvasId,
        versionId: nextVersionId,
        actor: LOCAL_PERSON,
        expectedSequence,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: decodeUtcTimestamp(new Date().toISOString()),
      });
      if (result.kind === "accepted") {
        noteLocalVersionId(String(result.versionId));
        takeOwnStep(result.sequence);
        const loaded = await loadCanvas();
        if (loaded.kind !== "unavailable") {
          await loadHistory();
          await loadExportOffers();
        }
        setHtmlFileMessage(
          loaded.kind === "failed"
            ? "The slides were made, but the artifact could not be read again. Reopen it to see them."
            : DECK_MADE_NOTICE,
        );
      } else {
        setHtmlFileMessage(result.message);
        if (result.denialCode === "stale-version") {
          const loaded = await loadCanvas();
          if (loaded.kind !== "unavailable") {
            await loadHistory();
            await loadExportOffers();
          }
        }
      }
    } catch {
      setHtmlFileMessage("The slides could not be made. Try again.");
    } finally {
      setHtmlFileBusy(false);
    }
  }, [
    expectedSequence,
    loadCanvas,
    loadExportOffers,
    loadHistory,
    noteLocalVersionId,
    props.client,
    props.tab.canvasId,
    selectedVersionId,
    takeOwnStep,
  ]);

  // The person's choice of how the agent's revisions arrive, a version of the
  // head. The host takes it only from the person; the line under the
  // toolbar says what it did.
  const [agentEditsBusy, setAgentEditsBusy] = useState(false);
  const toggleAgentEdits = useCallback(async () => {
    const setAgentEdits = props.client?.setAgentEdits;
    const current = definitionRef.current;
    if (setAgentEdits === undefined || current === undefined) return;
    const agentEdits = current.agentEdits === "suggest" ? "direct" : "suggest";
    setAgentEditsBusy(true);
    setHtmlFileMessage(undefined);
    try {
      const nextVersionId = decodeCanvasVersionId(globalThis.crypto.randomUUID());
      noteLocalVersionId(String(nextVersionId));
      const result = await setAgentEdits({
        kind: "canvas-agent-edits",
        canvasId: props.tab.canvasId,
        versionId: nextVersionId,
        actor: LOCAL_PERSON,
        expectedSequence,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        issuedAt: decodeUtcTimestamp(new Date().toISOString()),
        agentEdits,
      });
      if (result.kind === "accepted") {
        noteLocalVersionId(String(result.versionId));
        const loaded = await loadCanvas();
        if (loaded.kind !== "unavailable") {
          await loadHistory();
          await loadExportOffers();
        }
        setHtmlFileMessage(
          agentEdits === "suggest"
            ? "The agent's changes to this artifact now wait for your review."
            : "The agent now edits this artifact directly.",
        );
        return;
      }
      setHtmlFileMessage(result.message);
      if (result.denialCode === "stale-version") {
        const loaded = await loadCanvas();
        if (loaded.kind !== "unavailable") {
          await loadHistory();
          await loadExportOffers();
        }
      }
    } catch {
      setHtmlFileMessage("The setting could not be saved. Try again.");
    } finally {
      setAgentEditsBusy(false);
    }
  }, [
    expectedSequence,
    loadCanvas,
    loadExportOffers,
    loadHistory,
    noteLocalVersionId,
    props.client,
    props.tab.canvasId,
  ]);

  const handleOpenShare = useCallback(
    async (request: CanvasShareAccessRequest) => {
      const accessShare = props.client?.accessShare;
      if (accessShare === undefined) {
        return {
          kind: "unavailable" as const,
          denialCode: "unavailable" as const,
          message: "Artifact share access is unavailable on this computer.",
        };
      }
      const result = await accessShare(request);
      // The honest outcome is journaled server-side; reload so the owner sees
      // the access they just produced.
      await loadShares();
      return result;
    },
    [props.client, loadShares],
  );

  // The host snapshots only the head version and refuses any other as a scope
  // mismatch, which the share panel could only report as "a different
  // workspace". Until a picked version and the history naming the head have
  // both loaded, which version Share would send is not settled.
  const versionSettled = !loading && tipVersionId !== "";
  const sharingHead = versionSettled && String(selectedVersionId) === tipVersionId;
  // The picker owns the pinned download choice. Once its source disappears,
  // a later successful load must not reopen it with a different default.
  useEffect(() => {
    if (
      (dialog === "save-xlsx" ||
        dialog === "save-csv" ||
        dialog === "save-pptx" ||
        dialog === "save-docx") &&
      (selectedVersionId === undefined || htmlFile === undefined)
    )
      setDialog(undefined);
  }, [dialog, selectedVersionId, htmlFile]);

  // Existing public links belong to the Canvas. A snapshot can only be
  // created from the head, even when the reader can inspect links in history.
  const snapshotOverview = sharingHead ? shares : undefined;
  const publicShares = props.client?.publicShares;
  useEffect(() => {
    if (
      dialog === "share" &&
      publicShares === undefined &&
      props.connectHub === undefined &&
      versionSettled &&
      !sharingHead
    ) {
      setDialog(undefined);
    }
  }, [dialog, props.connectHub, publicShares, versionSettled, sharingHead]);

  // The definition on screen: the selected historical snapshot verbatim when
  // browsing history, or the head with any unsaved Studio or editor draft.
  // Studio's pages and host are worked out before the loading return below,
  // so the hooks run in the same order on every render.
  const shownDefinition =
    definition === undefined
      ? undefined
      : isHeadSelected
        ? (editSession.draft ?? definition)
        : definition;
  const studioPages = useMemo(
    () => (shownDefinition === undefined ? undefined : designStudioPages(shownDefinition)),
    [shownDefinition],
  );
  const activeStudioPage =
    studioPages?.find((block) => String(block.blockId) === studioPageId) ?? studioPages?.[0];
  // Design Studio reaches the Canvas's owning thread the way a comment does:
  // as the person's ordinary message in that thread's queue, run under the
  // thread's own authority. Pages, directions, and hand-off ride along.
  const studioQueue = props.queueClient;
  const studioEditable = documentEditRuntime !== undefined;
  const studioCanSend =
    studioQueue !== undefined &&
    reviseBase !== null &&
    selectedVersionId !== undefined &&
    isHeadSelected &&
    expectedSequence >= headSequence;
  const studioProjectId = props.tab.projectId;
  const onStartCodeTask = props.onStartPlanTask;
  const threadServerUrl = props.threadServer?.serverUrl;
  const threadServerCapability = props.threadServer?.windowCapability;
  // Asks the host never confirmed, kept with their pictures for a retry.
  const [heldStudioAsks] = useState(() => new Map<string, HeldStudioAsk>());
  const turnPictures = useMemo(
    () =>
      threadServerUrl === undefined || threadServerCapability === undefined
        ? undefined
        : createCanvasTurnPictures({
            serverUrl: threadServerUrl,
            windowCapability: threadServerCapability,
          }),
    [threadServerCapability, threadServerUrl],
  );
  const editStudio = editSession.edit;
  const flushStudio = editSession.flush;
  // The Project design system's component catalog, read once a Studio opens
  // on a Canvas with a Project, so Assets can offer its components.
  const [systemComponents, setSystemComponents] = useState<
    | {
        readonly systemName: string;
        readonly components: ReadonlyArray<DesignSystemComponentEntry>;
      }
    | undefined
  >(undefined);
  const listStudioSystems = props.client?.listDesignSystems;
  const studioOpen = studioPages !== undefined;
  useEffect(() => {
    if (!studioOpen || studioProjectId === null || listStudioSystems === undefined) return;
    let alive = true;
    listStudioSystems(String(props.tab.canvasId))
      .then((listed) => {
        const primary = listed.systems.find((system) => system.primary);
        if (!alive) return;
        setSystemComponents(
          primary?.components === undefined || primary.components.length === 0
            ? undefined
            : { systemName: primary.name, components: primary.components },
        );
      })
      .catch(() => {
        if (alive) setSystemComponents(undefined);
      });
    return () => {
      alive = false;
    };
  }, [listStudioSystems, props.tab.canvasId, studioOpen, studioProjectId]);
  const studioHost = useMemo(() => {
    if (shownDefinition === undefined) return undefined;
    if (studioPages === undefined || activeStudioPage === undefined) return undefined;
    if (selectedVersionId === undefined) return undefined;
    const settle = async () => {
      const saved = await flushStudio();
      if (!saved) {
        return {
          ok: false as const,
          message: "Studio could not save your changes, so the thread was not asked. Try again.",
        };
      }
      const committed = lastCommitRef.current;
      return committed !== undefined && committed.sequence > expectedSequence
        ? { ok: true as const, ...committed }
        : { ok: true as const, versionId: selectedVersionId, sequence: expectedSequence };
    };
    return buildDesignStudioHost({
      definition: shownDefinition,
      canvasId: props.tab.canvasId,
      versionId: selectedVersionId,
      sequence: expectedSequence,
      mode: reviseBase?.mode ?? props.tab.mode,
      activeBlockId: String(activeStudioPage.blockId),
      onSelectPage: setStudioPageId,
      heldAsks: heldStudioAsks,
      ...(systemComponents === undefined ? {} : { systemComponents }),
      // Export reads the Canvas's current version, so only Studio on it
      // offers to export some of its frames.
      ...(isHeadSelected &&
      props.client?.prepareExport !== undefined &&
      props.client.decideExport !== undefined
        ? {
            exportFrames: (request: {
              readonly blockId: string;
              readonly frameIds: ReadonlyArray<string>;
            }) => {
              const chosen = studioExportFrames(shownDefinition, request);
              if (chosen === undefined) return;
              const current = ++frameExportRequest.current;
              void (async () => {
                if (!(await flushStudio()) || current !== frameExportRequest.current) return;
                await loadExportOffers();
                if (current !== frameExportRequest.current) return;
                setExportFrames(chosen);
                setDialog("export");
              })();
            },
          }
        : {}),
      ...(framePicture === undefined
        ? {}
        : {
            copyFrame: (request: { readonly blockId: string; readonly frameId: string }) => {
              const block = shownDefinition.blocks.find(
                (entry): entry is CanvasDesignBlock =>
                  entry.kind === "design" && String(entry.blockId) === request.blockId,
              );
              const frame = block?.frames.find(
                (entry) => String(entry.frameId) === request.frameId,
              );
              if (block === undefined || frame === undefined) {
                return Promise.resolve("That frame is no longer in the design.");
              }
              // The clipboard is handed the picture while the host still
              // draws it, so the copy stays inside the click that asked.
              let refusal: string | undefined;
              const png = async () => {
                if (isHeadSelected && !(await flushStudio())) throw new Error("Not saved.");
                const drawn = await drawCanvasFrame(framePicture, {
                  schemaVersion: 1,
                  kind: "canvas-html-file",
                  canvasId: props.tab.canvasId,
                  versionId: selectedVersionIdRef.current ?? selectedVersionId,
                  frame: { blockId: block.blockId, frameId: frame.frameId },
                  frameTheme: readWorkspaceFrameTheme(document.documentElement),
                });
                if (drawn.kind === "refused") {
                  refusal = drawn.message;
                  throw new Error(drawn.message);
                }
                return drawn.picture;
              };
              // A refusal the host gave is said as the host said it.
              return copyPngToClipboard(png).then((copied) =>
                copied
                  ? `Copied ${frame.title} as a PNG.`
                  : (refusal ?? `${frame.title} could not be copied as a PNG.`),
              );
            },
          }),
      ...(studioEditable
        ? {
            settle,
            onAddPage: () => {
              const added = designStudioNewPage(shownDefinition, activeStudioPage);
              if (!added.ok) {
                setHtmlFileMessage(added.message);
                return;
              }
              editStudio((current) =>
                current === undefined ? current : { ...current, blocks: added.blocks },
              );
              setStudioPageId(String(added.page.blockId));
            },
            branchDirections: async (blockId, named) => {
              let next = shownDefinition;
              const made: Array<{ readonly directionId: string; readonly blockId: string }> = [];
              for (const entry of named) {
                const branched = branchCanvasDirection({
                  definition: next,
                  sourceBlockIds: [blockId],
                  directionId: entry.directionId,
                  name: entry.name,
                  originVersionId: selectedVersionId,
                  originSequence: expectedSequence,
                  createdAt: decodeUtcTimestamp(new Date().toISOString()),
                  rationale: entry.brief,
                });
                if (!branched.ok) return { ok: false as const, message: branched.message };
                const copy = branched.direction.blockIds[0];
                if (copy === undefined) {
                  return { ok: false as const, message: "A direction could not copy the design." };
                }
                next = branched.definition;
                made.push({ directionId: entry.directionId, blockId: String(copy) });
              }
              const branchedDefinition = next;
              editStudio(() => branchedDefinition);
              const head = await settle();
              return head.ok ? { ...head, directions: made } : head;
            },
          }
        : {}),
      ...(studioCanSend && studioQueue !== undefined && reviseBase !== null
        ? {
            send: async (turn) => {
              const [first, ...more] = turn.selections;
              if (first === undefined) {
                return {
                  status: "refused" as const,
                  message: "The design is not on the artifact.",
                };
              }
              return enqueueCanvasCommentTurn(studioQueue, {
                mode: reviseBase.mode,
                threadId: String(reviseBase.originThreadId),
                prompt: turn.prompt,
                attemptKey: turn.attemptKey,
                canvasSelection: first,
                moreSelections: more,
                ...(turn.attachmentIds === undefined ? {} : { attachmentIds: turn.attachmentIds }),
              });
            },
            ...(turnPictures === undefined || framePicture === undefined
              ? {}
              : {
                  stageMarksPictures: (request: {
                    readonly versionId: CanvasVersionId;
                    readonly block: CanvasDesignBlock;
                    readonly marks: ReadonlyArray<StudioMark>;
                  }) => {
                    const frameOf = (frameId: string) =>
                      request.block.frames.find((frame) => String(frame.frameId) === frameId);
                    const where = {
                      mode: reviseBase.mode,
                      threadId: String(reviseBase.originThreadId),
                    };
                    const ink = studioMarksInk();
                    // The picker's word for the thread's model, from the
                    // Canvas's own mode; with none, the model counts as one
                    // that cannot read a picture, as the host counts it.
                    const groups = props.providerGroups ?? [];
                    return stageStudioMarksPictures(
                      {
                        // A model that cannot read the picture, with nothing
                        // to describe it, gets the marks as text alone.
                        takesPictures: () => turnPictures.takesPictures({ ...where, groups }),
                        framePicture: (frameId) => {
                          const frame = frameOf(frameId);
                          return frame === undefined
                            ? Promise.resolve(undefined)
                            : canvasFramePicture(framePicture, {
                                schemaVersion: 1,
                                kind: "canvas-html-file",
                                canvasId: props.tab.canvasId,
                                versionId: request.versionId,
                                frame: { blockId: request.block.blockId, frameId: frame.frameId },
                                frameTheme: readWorkspaceFrameTheme(document.documentElement),
                              });
                        },
                        frameWidth: (frameId) =>
                          designFrameDimensions(request.block, frameOf(frameId)).width,
                        draw: (input) => studioMarksPicture({ ...input, colours: ink }),
                        upload: (picture) => turnPictures.upload({ ...where, ...picture }),
                        discard: (attachmentId) => turnPictures.discard({ ...where, attachmentId }),
                      },
                      {
                        frameTitle: (frameId) => frameOf(frameId)?.title ?? "Frame",
                        marks: request.marks,
                      },
                    );
                  },
                }),
            phoneLink: `octant://hosts/${encodeURIComponent(String(reviseBase.hostId))}/threads/${reviseBase.mode}/${encodeURIComponent(String(reviseBase.originThreadId))}`,
            // A phone paired with this computer opens a design this computer
            // holds; the phone reads it under its own pairing.
            ...(chooseContinuationPhone === undefined ||
            String(reviseBase.hostId) !== String(LOCAL_HOST_ID)
              ? {}
              : {
                  sendToPhone: (request: { readonly blockId: string }) => {
                    void (async () => {
                      // The phone reads the saved Canvas, so it gets the edits made so far.
                      if (!(await flushStudio())) return;
                      chooseContinuationPhone({
                        mode: reviseBase.mode,
                        threadId: String(reviseBase.originThreadId),
                        canvas: { canvasId: String(props.tab.canvasId), blockId: request.blockId },
                      });
                    })();
                  },
                }),
            ...(props.providerGroups === undefined ? {} : { providerGroups: props.providerGroups }),
          }
        : {}),
      ...(onStartCodeTask === undefined ||
      studioProjectId === null ||
      props.tab.mode === THREAD_ROUTE.text
        ? {}
        : {
            startCheckoutThread: (prompt: string) =>
              onStartCodeTask({ mode: THREAD_ROUTE.checkout, projectId: studioProjectId, prompt }),
          }),
    });
  }, [
    activeStudioPage,
    chooseContinuationPhone,
    shownDefinition,
    editStudio,
    expectedSequence,
    flushStudio,
    heldStudioAsks,
    isHeadSelected,
    loadExportOffers,
    onStartCodeTask,
    props.client,
    props.providerGroups,
    props.tab.canvasId,
    props.tab.mode,
    studioQueue,
    reviseBase,
    selectedVersionId,
    framePicture,
    turnPictures,
    studioCanSend,
    studioEditable,
    studioPages,
    studioProjectId,
    systemComponents,
  ]);

  // The key each ask about a selection keeps until it is sent, held for the
  // Canvas so a retry outlasts the bar being drawn again. A hook, so it stands
  // before the tab returns early while the Canvas loads.
  const selectionAttempts = useMemo(
    () => createCanvasSelectionAttempts(),
    // A new key store for each Canvas the tab shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.tab.canvasId],
  );

  if (definition === undefined) {
    return (
      <>
        {props.renderArtifactHeader?.(props.tab.title, null)}
        {loading ? (
          <OctantEmpty eyebrow="Artifact" state="loading" title={props.tab.title} />
        ) : (
          <OctantEmpty
            eyebrow="Artifact unavailable"
            message={message}
            state="warning"
            title={props.tab.title}
          />
        )}
      </>
    );
  }

  // Render the selected historical snapshot verbatim when browsing history;
  // preserve any dirty head draft in `editSession` for when the person jumps
  // back to the current version.
  const displayedDefinition = isHeadSelected ? (editSession.draft ?? definition) : definition;
  // Read only the Code Canvas's own saved plan. A draft or a stale history
  // can stay on screen, but neither can speak for the current version.
  const workspace = reviseBase?.workspace;
  const planRuntime: PlanTaskRuntime | undefined =
    props.tab.mode === THREAD_ROUTE.checkout &&
    definition.provenance.mode === THREAD_ROUTE.checkout &&
    definition.provenance.projectId === props.tab.projectId &&
    workspace?.kind === THREAD_WORKSPACE.checkout &&
    workspace.verified &&
    workspace.projectId === props.tab.projectId &&
    selectedVersionId !== undefined
      ? {
          ...planActions,
          preview: {
            selected: { versionId: selectedVersionId, sequence: expectedSequence },
            head:
              historyState === "ready"
                ? history.find(
                    (entry) =>
                      entry.sequence === headSequence && String(entry.versionId) === tipVersionId,
                  )
                : undefined,
            checking: loading || historyState === "loading",
            unsaved: isHeadSelected && (editSession.dirty || editSession.saving),
            refresh: loadHistory,
          },
        }
      : planActions;
  // A Canvas whose sole content is a visual static `design` block opens
  // straight into the inline Design Studio pan/zoom artboard rather than
  // making the person click through a modal first.
  // Several such designs are the pages of one Studio, shown one at a time,
  // and a running design opens there too, with Run beside Design.
  const isStudioDocument = studioPages !== undefined;
  const canvasViewInput =
    studioPages !== undefined && studioPages.length > 1 && activeStudioPage !== undefined
      ? { ...displayedDefinition, blocks: [activeStudioPage] }
      : displayedDefinition;

  const selectedEntry = history.find(
    (entry) => String(entry.versionId) === String(selectedVersionId),
  );
  const previousEntry =
    selectedEntry === undefined
      ? undefined
      : history
          .filter((entry) => entry.sequence < selectedEntry.sequence)
          .reduce<CanvasVersionHistoryEntry | undefined>(
            (best, entry) => (best === undefined || entry.sequence > best.sequence ? entry : best),
            undefined,
          );
  const commentsAvailable = commentsClient !== undefined && reviseBase !== null;
  // The agent works on the head, so a request made from an older version on
  // screen could name blocks the head no longer has.
  const queueClient = props.queueClient;
  const onSendToAgent =
    queueClient === undefined ||
    reviseBase === null ||
    selectedVersionId === undefined ||
    expectedSequence < headSequence
      ? undefined
      : async (thread: CanvasCommentThread, anchorLabel: string) => {
          const sent = await enqueueCanvasCommentTurn(queueClient, {
            mode: reviseBase.mode,
            threadId: String(reviseBase.originThreadId),
            prompt: canvasCommentAgentPrompt({
              definition,
              canvasId: String(props.tab.canvasId),
              sequence: expectedSequence,
              thread,
              anchorLabel,
            }),
            attemptKey: canvasCommentAttemptKey(thread.comment),
            ...(() => {
              // A comment on several parts points the turn at each of them:
              // the first as its selection, the rest beside it, each under
              // its own name.
              const parts = canvasCommentAnchorParts(thread.comment.anchor);
              const choices = parts.length > 1 ? canvasCommentAnchorChoices(definition) : [];
              const selectionOf = (anchor: CanvasCommentSingleAnchor) => {
                const label =
                  parts.length > 1 ? canvasCommentAnchorLabel(anchor, choices) : anchorLabel;
                if (anchor.kind === "frame") {
                  return {
                    canvasId: props.tab.canvasId,
                    versionId: selectedVersionId,
                    sequence: expectedSequence,
                    displayName: definition.title,
                    scope: "element" as const,
                    target: {
                      kind: "frame" as const,
                      blockId: anchor.blockId,
                      frameId: anchor.frameId,
                      label,
                    },
                  };
                }
                if (anchor.kind === "node") {
                  return {
                    canvasId: props.tab.canvasId,
                    versionId: selectedVersionId,
                    sequence: expectedSequence,
                    displayName: definition.title,
                    scope: "element" as const,
                    target: {
                      kind: "node" as const,
                      blockId: anchor.blockId,
                      nodeId: decodeCanvasNodeId(String(anchor.nodeId)),
                      label,
                    },
                  };
                }
                return {
                  canvasId: props.tab.canvasId,
                  versionId: selectedVersionId,
                  sequence: expectedSequence,
                  displayName: definition.title,
                  scope: "element" as const,
                  target: {
                    kind: "block" as const,
                    blockId: anchor.blockId,
                    label,
                  },
                };
              };
              const [first, ...more] = parts;
              return {
                canvasSelection: selectionOf(first),
                ...(more.length === 0 ? {} : { moreSelections: more.map(selectionOf) }),
              };
            })(),
          });
          return sent.status === "sent"
            ? ({ status: "sent", canvasSequence: expectedSequence } as const)
            : sent;
        };

  // A whiteboard section is turned into another kind by the Canvas's own
  // thread, as the person's ordinary message, the way a comment is sent. What
  // the person moved on the board is saved first, so the agent reads it.
  const whiteboardRuntime: CanvasWhiteboardAgentRuntime | undefined =
    queueClient === undefined ||
    reviseBase === null ||
    selectedVersionId === undefined ||
    !isHeadSelected ||
    expectedSequence < headSequence
      ? undefined
      : {
          turnSection: async ({ blockId, sectionId, into }) => {
            const saved = await flushStudio();
            if (!saved) {
              return {
                status: "refused",
                message: "The board could not save your changes, so the thread was not asked.",
              };
            }
            const committed = lastCommitRef.current;
            const head =
              committed !== undefined && committed.sequence > expectedSequence
                ? committed
                : { versionId: selectedVersionId, sequence: expectedSequence };
            const board = (shownDefinition ?? definition).blocks.find(
              (candidate) => String(candidate.blockId) === blockId,
            );
            const section =
              board?.kind === "whiteboard"
                ? board.sections?.find((candidate) => String(candidate.sectionId) === sectionId)
                : undefined;
            if (board?.kind !== "whiteboard" || section === undefined) {
              return { status: "refused", message: "That section is no longer on the board." };
            }
            return enqueueCanvasCommentTurn(queueClient, {
              mode: reviseBase.mode,
              threadId: String(reviseBase.originThreadId),
              prompt: whiteboardSectionPrompt({
                title: definition.title,
                canvasId: String(props.tab.canvasId),
                sequence: head.sequence,
                block: board,
                sectionId,
                into,
                pictures: (imageBlockId) =>
                  (shownDefinition ?? definition).blocks
                    .filter((candidate) => candidate.kind === "image")
                    .find((candidate) => String(candidate.blockId) === imageBlockId)?.alt,
              }),
              attemptKey: [
                "whiteboard-section",
                String(props.tab.canvasId),
                String(head.sequence),
                blockId,
                sectionId,
                into,
              ].join("\n"),
              canvasSelection: {
                canvasId: props.tab.canvasId,
                versionId: head.versionId,
                sequence: head.sequence,
                displayName: definition.title,
                scope: "element",
                target: { kind: "block", blockId: board.blockId, label: section.label },
              },
            });
          },
        };

  // A passage, a range of cells, or a slide the person selected, asked about
  // as the Canvas's own thread's next turn, the way a comment is sent. What
  // the person changed is saved first, so the agent reads what they see.
  const askAboutSelection: CanvasSelectionAsk | undefined =
    queueClient === undefined ||
    reviseBase === null ||
    selectedVersionId === undefined ||
    !isHeadSelected ||
    expectedSequence < headSequence
      ? undefined
      : async (part, request, attemptKey) => {
          const saved = await editSession.flush();
          if (!saved) {
            return {
              status: "refused",
              message: "The artifact could not save your changes, so the thread was not asked.",
            };
          }
          const committed = lastCommitRef.current;
          const head =
            committed !== undefined && committed.sequence > expectedSequence
              ? committed
              : { versionId: selectedVersionId, sequence: expectedSequence };
          return enqueueCanvasCommentTurn(queueClient, {
            mode: reviseBase.mode,
            threadId: String(reviseBase.originThreadId),
            prompt: canvasSelectionAskPrompt({
              title: definition.title,
              canvasId: String(props.tab.canvasId),
              sequence: head.sequence,
              part,
              request,
            }),
            // The bar keeps one key for a selection and a request until it
            // is sent, so a retry finds the turn the first press queued.
            attemptKey: ["selection-ask", String(props.tab.canvasId), attemptKey].join("\n"),
            canvasSelection: {
              canvasId: props.tab.canvasId,
              versionId: head.versionId,
              sequence: head.sequence,
              displayName: definition.title,
              scope: "element",
              target: {
                kind: "block",
                blockId: part.blockId,
                label: canvasSelectionLabel(part),
              },
            },
          });
        };

  // Every open comment in one turn, with the whole Canvas as its context.
  const onAddressComments =
    onSendToAgent === undefined ||
    queueClient === undefined ||
    reviseBase === null ||
    selectedVersionId === undefined
      ? undefined
      : async (
          threads: ReadonlyArray<{
            readonly thread: CanvasCommentThread;
            readonly anchorLabel: string;
          }>,
        ) => {
          const sent = await enqueueCanvasCommentTurn(queueClient, {
            mode: reviseBase.mode,
            threadId: String(reviseBase.originThreadId),
            prompt: canvasCommentsAgentPrompt({
              definition,
              canvasId: String(props.tab.canvasId),
              sequence: expectedSequence,
              threads,
            }),
            attemptKey: canvasCommentsAttemptKey(threads.map(({ thread }) => thread.comment)),
            canvasSelection: {
              canvasId: props.tab.canvasId,
              versionId: selectedVersionId,
              sequence: expectedSequence,
              displayName: definition.title,
              scope: "whole-canvas" as const,
            },
          });
          return sent.status === "sent"
            ? ({ status: "sent", canvasSequence: expectedSequence } as const)
            : sent;
        };
  // A choice is answered from the head, in the Canvas's own thread, as the
  // person's ordinary message: the same queue a composer send uses, so it runs
  // now on an idle thread or waits behind a running turn, under that thread's
  // own authority. Where the window holds no queue or the host gave no scope
  // for the Canvas, its thread cannot be reached from here, and the choice
  // says so instead of offering a send the host would refuse.
  const answersField = {
    ...(choiceAnswers === undefined ? {} : { answers: choiceAnswers }),
    ...(keepChoiceCandidate === undefined ? {} : { keep: keepChoiceCandidate }),
  };
  const choiceRuntime: CanvasChoiceRuntime =
    queueClient === undefined
      ? {
          kind: "read-only",
          reason: "This window cannot send to this artifact's thread.",
          ...answersField,
        }
      : reviseBase === null || selectedVersionId === undefined
        ? {
            kind: "read-only",
            reason: "This artifact's thread cannot be reached from here.",
            ...answersField,
          }
        : String(selectedVersionId) !== tipVersionId || expectedSequence < headSequence
          ? {
              kind: "read-only",
              reason: "An older version is on screen; answer on the current one.",
              ...answersField,
            }
          : {
              kind: "can-send",
              threadLabel: "this thread",
              ...answersField,
              onSendForm: async (block, answers) => {
                const answer = [
                  String(props.tab.canvasId),
                  String(block.blockId),
                  JSON.stringify(answers),
                ].join(":");
                const id = unconfirmedChoiceSends.current.get(answer) ?? crypto.randomUUID();
                unconfirmedChoiceSends.current.set(answer, id);
                const sent = await enqueueCanvasCommentTurn(queueClient, {
                  mode: reviseBase.mode,
                  threadId: String(reviseBase.originThreadId),
                  prompt: canvasDecisionFormMessage({
                    canvasTitle: definition.title,
                    canvasId: String(props.tab.canvasId),
                    block,
                    answers,
                  }),
                  attemptKey: `${answer}:${id}`,
                  canvasSelection: {
                    canvasId: props.tab.canvasId,
                    versionId: selectedVersionId,
                    sequence: expectedSequence,
                    displayName: definition.title,
                    scope: "whole-canvas",
                  },
                });
                if (sent.status === "sent") unconfirmedChoiceSends.current.delete(answer);
                return sent;
              },
              onSend: async (block, response) => {
                const answer = [
                  String(props.tab.canvasId),
                  String(block.blockId),
                  JSON.stringify(response),
                ].join(":");
                const id = unconfirmedChoiceSends.current.get(answer) ?? crypto.randomUUID();
                unconfirmedChoiceSends.current.set(answer, id);
                const attemptKey = `${answer}:${id}`;
                const sent = await enqueueCanvasCommentTurn(queueClient, {
                  mode: reviseBase.mode,
                  threadId: String(reviseBase.originThreadId),
                  prompt: canvasChoiceMessage({
                    canvasTitle: definition.title,
                    canvasId: String(props.tab.canvasId),
                    block,
                    response,
                  }),
                  attemptKey,
                  canvasSelection: {
                    canvasId: props.tab.canvasId,
                    versionId: selectedVersionId,
                    sequence: expectedSequence,
                    displayName: definition.title,
                    scope: "whole-canvas",
                  },
                });
                if (sent.status === "sent") unconfirmedChoiceSends.current.delete(answer);
                return sent;
              },
            };
  // Refine and Refresh write the next version on top of the head, and the host
  // refuses either from an older version as stale. Comments anchor to blocks of
  // the Canvas rather than to a version, so the host takes them from any
  // version and the drawer stays open to them.
  const viewingOlderVersion = String(selectedVersionId) !== tipVersionId;
  const openThreads = commentThreads.filter((thread) => thread.comment.resolvedAt === undefined);
  const openCounts = new Map<string, number>();
  const openRowCounts = new Map<string, Map<string, number>>();
  const openNodeCounts = new Map<string, Map<string, number>>();
  const marks = new Map<string, ReadonlyArray<CanvasBlockMark>>();
  for (const thread of openThreads) {
    // A comment on several parts counts once on each block it names, and on
    // each row and node.
    const counted = new Set<string>();
    for (const part of canvasCommentAnchorParts(thread.comment.anchor)) {
      const partBlockId = String(part.blockId);
      if (!counted.has(partBlockId)) {
        counted.add(partBlockId);
        openCounts.set(partBlockId, (openCounts.get(partBlockId) ?? 0) + 1);
      }
      if (part.kind === "row") {
        const rows = openRowCounts.get(partBlockId) ?? new Map<string, number>();
        rows.set(String(part.rowId), (rows.get(String(part.rowId)) ?? 0) + 1);
        openRowCounts.set(partBlockId, rows);
      }
      if (part.kind === "node") {
        const nodes = openNodeCounts.get(partBlockId) ?? new Map<string, number>();
        nodes.set(String(part.nodeId), (nodes.get(String(part.nodeId)) ?? 0) + 1);
        openNodeCounts.set(partBlockId, nodes);
      }
    }
    const anchor = thread.comment.anchor;
    const blockId = String(anchor.blockId);
    const mark = canvasMarkOfAnchor(anchor);
    if (mark !== undefined) {
      marks.set(blockId, [
        ...(marks.get(blockId) ?? []),
        {
          key: String(thread.comment.commentId),
          mark,
          // A note's words are drawn where it is pinned.
          ...(mark.kind === "note" ? { text: thread.comment.body } : {}),
        },
      ]);
    }
  }
  if (draftMark !== undefined) {
    marks.set(draftMark.blockId, [
      ...(marks.get(draftMark.blockId) ?? []),
      { key: "draft", mark: draftMark, draft: true },
    ]);
  }
  // Share stands in the toolbar beside the menu: it is how a Canvas leaves
  // this window, so it is not one row among the file exports.
  const shareItem: { readonly disabled?: boolean; readonly description?: string } | undefined =
    (shares !== undefined || publicShares !== undefined || props.connectHub !== undefined) &&
    selectedVersionId !== undefined
      ? publicShares !== undefined || props.connectHub !== undefined || sharingHead
        ? {}
        : {
            disabled: true,
            description: versionSettled
              ? "Older versions can't be shared."
              : "Loading this version…",
          }
      : undefined;
  // Pinning and attaching are occasional, so they wait in the menu rather
  // than standing in the toolbar beside the version and the Canvas's tools.
  const tabActions: ReadonlyArray<OctantMenuAction> =
    props.onAttachContext === undefined || selectedVersionId === undefined
      ? []
      : [
          {
            label: "Attach to the message",
            icon: <Paperclip aria-hidden="true" size={16} />,
            onSelect: () =>
              props.onAttachContext?.({
                id: crypto.randomUUID() as CanvasContextSelectionId,
                canvasId: props.tab.canvasId,
                versionId: selectedVersionId,
                sequence: expectedSequence,
                displayName: canvasSelectionDisplayName(definition.title),
                scope: "whole-canvas",
              }),
          },
          ...(props.onPinCanvasInFocusZone === undefined
            ? []
            : [
                {
                  label: "Pin in Zen",
                  icon: <LayoutGrid aria-hidden="true" size={16} />,
                  onSelect: () =>
                    props.onPinCanvasInFocusZone?.({
                      canvasId: props.tab.canvasId,
                      title: definition.title,
                    }),
                },
              ]),
        ];
  const foldsTools = toolsFold && props.renderArtifactHeader !== undefined;
  const activeBlocks = canvasShareActiveBlocks(definition);
  const workbooks = activeBlocks.filter((block) => block.kind === "spreadsheet");
  const decks = activeBlocks.filter((block) => block.kind === "deck");
  const overflowItems = groupedCanvasMenu([
    ...(foldsTools && commentsAvailable
      ? [
          {
            label:
              openThreads.length === 0
                ? "Comments"
                : `Comments, ${String(openThreads.length)} open`,
            value: "comments",
          },
        ]
      : []),
    ...(foldsTools && shareItem !== undefined
      ? [
          {
            label: "Share…",
            value: "share",
            ...(shareItem.disabled === true ? { disabled: true } : {}),
            ...(shareItem.description === undefined ? {} : { description: shareItem.description }),
          },
        ]
      : []),
    ...(props.client?.revise !== undefined &&
    reviseBase !== null &&
    reviseBase.mode === THREAD_ROUTE.text
      ? [
          {
            label: "Refine…",
            value: "refine",
            ...(viewingOlderVersion
              ? { disabled: true, description: "Older versions can't be refined." }
              : {}),
          },
        ]
      : []),
    ...(refreshRecipe !== undefined && refreshBase !== undefined
      ? [
          {
            label: "Refresh…",
            value: "refresh",
            ...(viewingOlderVersion
              ? { disabled: true, description: "Older versions can't be refreshed." }
              : {}),
          },
        ]
      : []),
    // A switch is a version of the head, like a drag; an older version on
    // screen offers none. A look needs no Project, so a Canvas without one
    // offers the looks alone.
    ...(props.client?.applyDesignSystem === undefined ||
    definition === undefined ||
    selectedVersionId === undefined ||
    String(selectedVersionId) !== tipVersionId
      ? []
      : [{ label: "Look…", value: "design-system" }]),
    // How the head prints: an edit like any other, so it needs the editable head.
    ...(documentEditRuntime === undefined || definition === undefined
      ? []
      : [{ label: "Page setup…", value: "page-setup" }]),
    // How the agent's revisions arrive: a setting of the head, like a look.
    ...(props.client?.setAgentEdits === undefined ||
    definition === undefined ||
    selectedVersionId === undefined ||
    String(selectedVersionId) !== tipVersionId
      ? []
      : [
          {
            label:
              definition.agentEdits === "suggest"
                ? "Let the agent edit directly"
                : "Have the agent suggest changes",
            value: "agent-edits",
            ...(agentEditsBusy ? { disabled: true, description: "Saving the setting…" } : {}),
          },
        ]),
    // The host keeps the head version, so an older one on screen offers none.
    ...(props.client?.changeLibrary === undefined ||
    definition === undefined ||
    selectedVersionId === undefined ||
    String(selectedVersionId) !== tipVersionId
      ? []
      : [{ label: "Save as template…", value: "save-template" }]),
    ...(selectedVersionId !== undefined &&
    props.client?.exportOffers !== undefined &&
    props.client.prepareExport !== undefined &&
    props.client.decideExport !== undefined &&
    props.client.exportFolder !== undefined
      ? [
          {
            label: "Save a copy…",
            value: "save-copy",
            ...(!versionSettled || editSession.dirty
              ? {
                  disabled: true,
                  description: editSession.dirty
                    ? "Save your edits first."
                    : "Loading this version…",
                }
              : {}),
          },
        ]
      : []),
    ...(exportOffers !== undefined &&
    exportRefresh !== "failed" &&
    selectedVersionId !== undefined &&
    String(selectedVersionId) === String(exportOffers.versionId)
      ? [
          {
            label: "Export…",
            value: "export",
            ...(exportOffers.targets.length === 0
              ? {
                  disabled: true,
                  description: "No export destination is installed yet.",
                }
              : {}),
          },
        ]
      : []),
    // Shown only when the host answered that this Canvas has a switch here.
    ...(network.allowed === undefined ? [] : [{ label: "Allow network…", value: "network" }]),
    // One file of the version on screen, to this device only. A Canvas with
    // mockups also offers their TSX handoff: the same one-file flow, as
    // dependency-free components.
    ...(htmlFile !== undefined && selectedVersionId !== undefined
      ? [
          ...(["save-html", "copy-html"] as const).map((value) => ({
            label: value === "save-html" ? "Save as HTML file" : "Copy HTML",
            value,
            ...(htmlFileBusy || !versionSettled
              ? {
                  disabled: true,
                  description: htmlFileBusy ? "Making the HTML file…" : "Loading this version…",
                }
              : {}),
          })),
          {
            label: "Save as Word (.docx)…",
            value: "save-docx" as const,
            ...(htmlFileBusy || !versionSettled
              ? {
                  disabled: true,
                  description: htmlFileBusy ? "Making the Word document…" : "Loading this version…",
                }
              : {}),
          },
          {
            label: "Print / Save PDF",
            value: "print-pdf" as const,
          },
          ...(decks.length === 0
            ? []
            : [
                {
                  label: "Save as PowerPoint (.pptx)…",
                  value: "save-pptx" as const,
                  ...(htmlFileBusy || !versionSettled ? { disabled: true } : {}),
                },
              ]),
          ...(workbooks.length === 0
            ? []
            : [
                {
                  label: "Save as CSV…",
                  value: "save-csv" as const,
                  ...(htmlFileBusy || !versionSettled ? { disabled: true } : {}),
                },
                {
                  label: "Save as Excel (.xlsx)…",
                  value: "save-xlsx" as const,
                  ...(htmlFileBusy || !versionSettled ? { disabled: true } : {}),
                },
              ]),
          ...(props.client?.importSpreadsheet === undefined ||
          !isHeadSelected ||
          reviseBase === null
            ? []
            : [
                {
                  label: "Import CSV / Excel…",
                  value: "import-spreadsheet" as const,
                  ...(htmlFileBusy ? { disabled: true } : {}),
                },
              ]),
          ...(definition?.blocks.some((block) => block.kind === "mockup") !== true
            ? []
            : [
                {
                  label: "Save mockups as TSX",
                  value: "save-tsx" as const,
                  ...(htmlFileBusy || !versionSettled
                    ? {
                        disabled: true,
                        description: htmlFileBusy ? "Making the file…" : "Loading this version…",
                      }
                    : {}),
                },
              ]),
          ...(props.client?.proposeDeck === undefined ||
          selectedVersionId === undefined ||
          !versionSettled ||
          definition?.blocks.some((block) => block.kind === "deck") === true
            ? []
            : [
                {
                  label: "Propose a deck",
                  value: "propose-deck" as const,
                  ...(htmlFileBusy ? { disabled: true, description: "Making the deck…" } : {}),
                },
              ]),
        ]
      : []),
  ]);

  const openCommentsOn = (blockId: string | undefined, rowId?: string) => {
    // A tool's pick moves no focus, so with the drawer already open focus is
    // still inside it. The drawer is hidden on close and cannot take focus
    // back; the place remembered when it opened stays the one to return to.
    const active = document.activeElement;
    const inDrawer = active?.closest(".canvas-workspace-tab__drawer") ?? null;
    if (inDrawer === null) {
      commentsReturnFocus.current = active instanceof HTMLElement ? active : null;
    }
    setFocusedBlockId(blockId);
    setFocusedRowId(rowId);
    setFocusedPart(undefined);
    setDraftMark(undefined);
    setCommentsOpen(true);
    setCommentsOpenings((count) => count + 1);
  };
  // The Comment tool: the drawer opens on the part the person pointed at.
  const openCommentsOnPick = (pick: CanvasCommentPick) => {
    openCommentsOn(pick.blockId, pick.part?.kind === "row" ? pick.part.id : undefined);
    if (pick.part !== undefined && pick.part.kind !== "row") {
      setFocusedPart({ kind: pick.part.kind, id: pick.part.id });
    }
  };
  // The Area, Pen, and Text tools: the drawer opens on the block, with the
  // mark waiting for its comment.
  const openCommentsOnMark = (mark: CanvasCommentMark) => {
    openCommentsOn(mark.blockId);
    setDraftMark(mark);
  };
  // Every tool but Select ends in a comment, so a Canvas that takes none
  // keeps the pointer it always had and shows no rail.
  const activeTool: CanvasTool = commentsAvailable ? tool : "select";
  const anchorChoices = canvasCommentAnchorChoices(definition);
  const anchorIds = new Set(anchorChoices.map((choice) => choice.id));
  const blockNames = new Map(
    anchorChoices.flatMap(({ anchor, label }) =>
      anchor.kind === "block" ? [[String(anchor.blockId), label] as const] : [],
    ),
  );
  const closeComments = () => {
    setDraftMark(undefined);
    setCommentsOpen(false);
    commentsReturnFocus.current?.focus();
    commentsReturnFocus.current = null;
  };

  const openComparePair = async (earlierVersionId: string, laterVersionId: string) => {
    setVersionsOpen(false);
    if (props.client === undefined) return;
    const [earlierOutcome, laterOutcome] = await Promise.all([
      props.client.get(props.tab.canvasId, earlierVersionId),
      props.client.get(props.tab.canvasId, laterVersionId),
    ]);
    setCompare(
      earlierOutcome.kind === "ready" && laterOutcome.kind === "ready"
        ? {
            kind: "ready",
            earlier: {
              sequence: earlierOutcome.version.sequence,
              versionId: String(earlierOutcome.version.versionId),
              definition: earlierOutcome.version.definition,
            },
            later: {
              sequence: laterOutcome.version.sequence,
              versionId: String(laterOutcome.version.versionId),
              definition: laterOutcome.version.definition,
            },
          }
        : { kind: "unavailable" },
    );
  };

  const openShowChangeForVersion = async (targetVersionId: string) => {
    const target = history.find((entry) => String(entry.versionId) === targetVersionId);
    if (target === undefined) return;
    const prev = history
      .filter((entry) => entry.sequence < target.sequence)
      .reduce<CanvasVersionHistoryEntry | undefined>(
        (best, entry) => (best === undefined || entry.sequence > best.sequence ? entry : best),
        undefined,
      );
    if (prev === undefined) return;
    await openComparePair(String(prev.versionId), String(target.versionId));
  };

  const openCompare = async () => {
    setVersionsOpen(false);
    if (props.client === undefined || previousEntry === undefined) return;
    // The pair is the one the button named: the version on screen and the one
    // before it, fixed at the click so a later load cannot swap one side.
    const later = {
      sequence: expectedSequence,
      ...(selectedVersionId === undefined ? {} : { versionId: String(selectedVersionId) }),
      definition,
    };
    const outcome = await props.client.get(props.tab.canvasId, String(previousEntry.versionId));
    setCompare(
      outcome.kind === "ready"
        ? {
            kind: "ready",
            earlier: {
              sequence: outcome.version.sequence,
              versionId: String(outcome.version.versionId),
              definition: outcome.version.definition,
            },
            later,
          }
        : { kind: "unavailable" },
    );
  };

  // The toolbar's controls are the tool's own, so a tile's bar, the single row
  // or the bottom panel's bar hosts them when there is one. The tool draws them
  // itself (a version popover, a menu), so they go up as one control that never
  // folds. A note about a file just taken stays in the tool, under them.
  const versionPicker = (
    <OctantPopover
      align="start"
      className="canvas-workspace-tab__versions"
      onOpenChange={setVersionsOpen}
      open={versionsOpen}
      title="Version history"
      trigger={
        <>
          <span>v{expectedSequence}</span>
          {String(selectedVersionId) === tipVersionId ? null : (
            <span className="canvas-workspace-tab__older">older</span>
          )}
          <ChevronDown aria-hidden="true" size={12} />
        </>
      }
      triggerLabel={`Version history, v${String(expectedSequence)}`}
      triggerVariant="ghost"
    >
      <CanvasVersionHistoryPanel
        entries={history}
        selectedVersionId={selectedVersionId === undefined ? "" : String(selectedVersionId)}
        currentVersionId={tipVersionId}
        onSelect={(versionId) => {
          setVersionsOpen(false);
          handleSelectVersion(versionId);
        }}
        onShowChange={(versionId) => void openShowChangeForVersion(versionId)}
        {...(props.client?.restoreVersion !== undefined && reviseBase !== null
          ? {
              onRestore: (input) => void handleRestoreVersion(input),
              restoreBusy,
            }
          : {})}
      />
      {previousEntry === undefined ? null : (
        <OctantButton
          disabled={loading}
          onClick={() => void openCompare()}
          className="canvas-workspace-tab__compare"
          size="sm"
          type="button"
          variant="secondary"
        >
          Compare with v{previousEntry.sequence}
        </OctantButton>
      )}
    </OctantPopover>
  );
  const shareWithPeople =
    props.connectHub === undefined ? undefined : (
      <ArtifactLine
        detail={
          ownConnectShare === undefined
            ? "Invite named people on Octant Connect to view or edit this artifact."
            : ownConnectShare.people === 0
              ? "Invitation open on Octant Connect."
              : `Shared with ${String(ownConnectShare.people)} ${ownConnectShare.people === 1 ? "person" : "people"} on Octant Connect.`
        }
        title="Share with a person"
      >
        <OctantButton onClick={() => setDialog("share-person")} type="button" variant="secondary">
          {ownConnectShare === undefined ? "With a person…" : "Manage people…"}
        </OctantButton>
      </ArtifactLine>
    );
  const publicLinks =
    publicShares !== undefined && props.client !== undefined ? (
      <CanvasPublicLinksSection
        canvasId={props.tab.canvasId}
        headSequence={headSequence}
        onList={publicShares}
        onOpenSettings={props.onOpenPublicLinkSettings}
        {...(props.client.revokePublicShare === undefined
          ? {}
          : { onRevoke: props.client.revokePublicShare })}
        {...(!sharingHead ||
        props.client.exportOffers === undefined ||
        props.client.prepareExport === undefined ||
        props.client.decideExport === undefined
          ? {}
          : {
              onUpdate: (url: string) => {
                setUpdateLink(url);
                void loadExportOffers();
                setDialog("export");
              },
              onCreate: () => {
                setExportTarget("public-link");
                void loadExportOffers();
                setDialog("export");
              },
            })}
        revision={headSequence}
      />
    ) : null;
  const restoreEntry = history.find(
    (entry) => String(entry.versionId) === pendingRestore?.targetVersionId,
  );
  const restoreQuestion =
    pendingRestore === undefined ? null : (
      <OctantConfirmDialog
        confirmLabel={pendingRestore.scope.kind === "agent-turn" ? "Undo change" : "Go back"}
        details={
          <ul className="canvas-version-history__replaced">
            {pendingRestore.conflicts.slice(0, RESTORE_CHANGES_SHOWN).map((conflict) => (
              <li
                key={`${String(conflict.blockId)}:${String(conflict.frameId ?? "")}:${String(conflict.modifiedAtSequence)}`}
              >
                {conflict.reason}
              </li>
            ))}
            {pendingRestore.conflicts.length > RESTORE_CHANGES_SHOWN ? (
              <li>{`And ${String(pendingRestore.conflicts.length - RESTORE_CHANGES_SHOWN)} more`}</li>
            ) : null}
          </ul>
        }
        onCancel={() => setPendingRestore(undefined)}
        onConfirm={() =>
          void handleRestoreVersion({
            targetVersionId: pendingRestore.targetVersionId,
            scope: pendingRestore.scope,
            acknowledgeConflicts: true,
          })
        }
        pending={restoreBusy}
        title={
          pendingRestore.scope.kind === "agent-turn"
            ? "Undo the agent’s change?"
            : `Go back to version ${String(restoreEntry?.sequence ?? "")}?`
        }
      >
        These later changes leave the artifact. They stay in the version history, so you can bring
        them back.
      </OctantConfirmDialog>
    );
  // What reaches other people, in one part of Share; nothing where neither is offered.
  const waysToShare =
    shareWithPeople === undefined && publicLinks === null ? undefined : (
      <>
        {shareWithPeople}
        {publicLinks}
      </>
    );
  // A Canvas's tools for what it holds sit in the one toolbar beside its
  // version: the preview width (with the rarer stress tests behind it) and the
  // design directions. Each was a bar of its own over the document, so a
  // mockup opened under four stacked bars before its content.
  const showsPreviewControls =
    !isStudioDocument &&
    displayedDefinition.blocks.some(
      (block) => block.kind === "mockup" || block.kind === "design" || block.kind === "flow",
    );
  const showsDirections =
    (displayedDefinition.directions ?? []).length > 0 ||
    (displayedDefinition.blocks.some(
      (block) => block.kind === "mockup" || block.kind === "design",
    ) &&
      documentEditRuntime !== undefined);
  const previewWidthLabel =
    previewStress.viewportWidth === undefined
      ? "Auto"
      : `${String(previewStress.viewportWidth)} px`;
  const activeDirection = (displayedDefinition.directions ?? []).find(
    (dir) => String(dir.directionId) === activeDirectionId,
  );
  const kindTools = (
    <>
      {showsPreviewControls ? (
        <OctantPopover
          align="start"
          className="canvas-workspace-tab__tool-popover"
          onOpenChange={setPreviewOpen}
          open={previewOpen}
          title="Preview"
          trigger={
            <>
              <span>{`Width ${previewWidthLabel}`}</span>
              <ChevronDown aria-hidden="true" size={12} />
            </>
          }
          triggerLabel={`Preview width, ${previewWidthLabel}`}
          triggerVariant="ghost"
        >
          <div
            aria-label="Preview and stress-test controls"
            className="canvas-workspace-tab__tool-group"
            data-testid="canvas-preview-stress-bar"
            role="toolbar"
          >
            <span className="canvas-workspace-tab__tool-label">Width</span>
            <div className="canvas-workspace-tab__tool-row">
              {CANVAS_PREVIEW_VIEWPORT_PRESETS.map((preset) => (
                <OctantButton
                  key={preset.label}
                  aria-pressed={previewStress.viewportWidth === preset.width}
                  onClick={() =>
                    setPreviewStress((prev) => ({ ...prev, viewportWidth: preset.width }))
                  }
                  size="sm"
                  type="button"
                  variant={previewStress.viewportWidth === preset.width ? "secondary" : "ghost"}
                >
                  {preset.label}
                </OctantButton>
              ))}
            </div>
            <span className="canvas-workspace-tab__tool-label">Text size</span>
            <div className="canvas-workspace-tab__tool-row">
              {([1, 1.25, 1.5] as const).map((scale) => (
                <OctantButton
                  key={String(scale)}
                  aria-pressed={previewStress.textScale === scale}
                  onClick={() => setPreviewStress((prev) => ({ ...prev, textScale: scale }))}
                  size="sm"
                  type="button"
                  variant={previewStress.textScale === scale ? "secondary" : "ghost"}
                >
                  {String(Math.round(scale * 100))}%
                </OctantButton>
              ))}
            </div>
            <span className="canvas-workspace-tab__tool-label">Stress test</span>
            <div className="canvas-workspace-tab__tool-row">
              <OctantButton
                aria-pressed={previewStress.longLabels}
                onClick={() =>
                  setPreviewStress((prev) => ({ ...prev, longLabels: !prev.longLabels }))
                }
                size="sm"
                type="button"
                variant={previewStress.longLabels ? "secondary" : "ghost"}
              >
                Long labels
              </OctantButton>
              <OctantButton
                aria-pressed={previewStress.emptyData}
                onClick={() =>
                  setPreviewStress((prev) => ({ ...prev, emptyData: !prev.emptyData }))
                }
                size="sm"
                type="button"
                variant={previewStress.emptyData ? "secondary" : "ghost"}
              >
                Empty data
              </OctantButton>
            </div>
          </div>
        </OctantPopover>
      ) : null}
      {showsDirections ? (
        <OctantPopover
          align="start"
          className="canvas-workspace-tab__tool-popover"
          onOpenChange={setDirectionsOpen}
          open={directionsOpen}
          title="Design directions"
          trigger={
            <>
              <GitBranch aria-hidden="true" size={16} />
              <span className="canvas-workspace-tab__tool-word">
                {activeDirection === undefined ? "Directions" : activeDirection.name}
              </span>
              <ChevronDown aria-hidden="true" size={12} />
            </>
          }
          triggerLabel={
            activeDirection === undefined
              ? "Design directions"
              : `Design directions, ${activeDirection.name}`
          }
          triggerTooltip={
            activeDirection === undefined
              ? "Other versions of this design to compare"
              : `Design directions, ${activeDirection.name}`
          }
          triggerVariant="ghost"
        >
          <div
            aria-label="Design directions"
            className="canvas-workspace-tab__tool-group"
            data-testid="canvas-directions-bar"
            role="toolbar"
          >
            {(displayedDefinition.directions ?? []).length > 0 ? null : (
              <span className="canvas-workspace-tab__tool-label">
                A direction is another version of this design, kept beside it to compare.
              </span>
            )}
            {(displayedDefinition.directions ?? []).map((dir) => (
              <span key={dir.directionId} className="canvas-workspace-tab__direction-chip">
                <OctantButton
                  aria-pressed={activeDirectionId === String(dir.directionId)}
                  onClick={() =>
                    setActiveDirectionId((prev) =>
                      prev === String(dir.directionId) ? undefined : String(dir.directionId),
                    )
                  }
                  size="sm"
                  type="button"
                  variant={activeDirectionId === String(dir.directionId) ? "secondary" : "ghost"}
                >
                  {`${dir.name}, ${dir.status}`}
                </OctantButton>
                {documentEditRuntime !== undefined && dir.status !== "chosen" ? (
                  <OctantButton
                    onClick={() =>
                      editSession.edit((current) =>
                        current === undefined
                          ? current
                          : setCanvasDirectionStatus(
                              current,
                              String(dir.directionId),
                              "chosen",
                              decodeUtcTimestamp(new Date().toISOString()),
                            ),
                      )
                    }
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Choose
                  </OctantButton>
                ) : null}
                {props.onStartPlanTask !== undefined &&
                props.tab.projectId !== null &&
                (props.tab.mode === THREAD_ROUTE.folder ||
                  props.tab.mode === THREAD_ROUTE.checkout) ? (
                  <OctantButton
                    onClick={() => {
                      if (
                        props.tab.projectId === null ||
                        (props.tab.mode !== THREAD_ROUTE.folder &&
                          props.tab.mode !== THREAD_ROUTE.checkout)
                      ) {
                        return;
                      }
                      props.onStartPlanTask?.({
                        mode: props.tab.mode,
                        projectId: props.tab.projectId,
                        prompt: `Continue from direction "${dir.name}" (${String(dir.directionId)}) in artifact "${definition.title}" at v${String(expectedSequence)}.`,
                      });
                    }}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Continue in new thread…
                  </OctantButton>
                ) : null}
              </span>
            ))}
            {documentEditRuntime !== undefined && selectedVersionId !== undefined ? (
              <OctantButton
                onClick={() => {
                  const currentDef = displayedDefinition;
                  const nextIndex = (currentDef.directions ?? []).length + 1;
                  const firstTarget = currentDef.blocks.find(
                    (b) => b.kind === "mockup" || b.kind === "design",
                  );
                  if (firstTarget === undefined) return;
                  const branched = branchCanvasDirection({
                    definition: currentDef,
                    sourceBlockIds: [String(firstTarget.blockId)],
                    directionId: `dir-${String(nextIndex)}`,
                    name: `Direction ${String.fromCharCode(64 + nextIndex)}`,
                    originVersionId: selectedVersionId,
                    originSequence: expectedSequence,
                    createdAt: decodeUtcTimestamp(new Date().toISOString()),
                  });
                  if (branched.ok) {
                    editSession.edit(branched.definition);
                    setActiveDirectionId(String(branched.direction.directionId));
                  }
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                Branch direction
              </OctantButton>
            ) : null}
            {documentEditRuntime !== undefined &&
            (displayedDefinition.directions ?? []).length >= 2 ? (
              <>
                {(
                  ["copy", "style", "layout"] as const satisfies ReadonlyArray<DirectionAdoptScope>
                ).map((scope) => (
                  <OctantButton
                    key={scope}
                    onClick={() => {
                      const currentDef = displayedDefinition;
                      const dirs = currentDef.directions ?? [];
                      const fromDir = dirs.at(-1);
                      const toDir = dirs[0];
                      if (fromDir === undefined || toDir === undefined) return;
                      const adopted = adoptCanvasDirectionChanges({
                        definition: currentDef,
                        fromDirectionId: String(fromDir.directionId),
                        toDirectionId: String(toDir.directionId),
                        scope,
                      });
                      if (adopted.ok) editSession.edit(adopted.definition);
                    }}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Adopt {scope}
                  </OctantButton>
                ))}
              </>
            ) : null}
          </div>
        </OctantPopover>
      ) : null}
    </>
  );
  const toolbarControls = (
    <>
      {props.renderArtifactHeader === undefined ? versionPicker : null}
      {/* History keeps its place while there is nothing to undo. The Design
          Studio draws its own beside its zoom, on the bar under this one. */}
      {isHeadSelected && documentEditRuntime !== undefined && !isStudioDocument ? (
        <CanvasHistoryButtons
          canRedo={editSession.canRedo}
          canUndo={editSession.canUndo}
          onRedo={editSession.redo}
          onUndo={undoEdit}
        />
      ) : null}
      {displayedDefinition.blocks.filter((block) => block.kind === "heading").length >= 2 ? (
        <OctantTooltip label="Outline" side="bottom">
          <OctantButton
            aria-expanded={outlineOpen}
            aria-label="Outline"
            onClick={() => setOutlineOpen((open) => !open)}
            size="icon"
            type="button"
            variant={outlineOpen ? "secondary" : "ghost"}
          >
            <ListTree aria-hidden="true" size={16} />
          </OctantButton>
        </OctantTooltip>
      ) : null}
      {!isStudioDocument &&
      displayedDefinition.blocks.some((block) => block.kind === "rich-text") ? (
        <OctantTooltip label="Reading view" side="bottom">
          <OctantButton
            aria-label="Reading view"
            aria-pressed={readingView}
            onClick={() => setReadingView((on) => !on)}
            size="icon"
            type="button"
            variant={readingView ? "secondary" : "ghost"}
          >
            <BookOpen aria-hidden="true" size={16} />
          </OctantButton>
        </OctantTooltip>
      ) : null}
      {kindTools}
      {/* What comes and goes stands after what stays, so nothing before it moves. */}
      {isHeadSelected && editSession.dirty ? (
        <OctantButton
          disabled={editSession.saving}
          onClick={() => void editSession.flush()}
          type="button"
          variant="secondary"
        >
          {editSession.saving ? "Saving…" : "Save"}
        </OctantButton>
      ) : null}
      {network.allowed === true ? (
        <OctantButton onClick={() => setDialog("network")} type="button" variant="ghost">
          <Globe aria-hidden="true" size={16} />
          Network on
        </OctantButton>
      ) : null}
      {/* On the Canvas for as long as it holds, and the way back to the switch. */}
      {isAgentEditing ? (
        <span
          className="canvas-workspace-tab__agent-pill"
          data-testid="canvas-agent-editing-badge"
          role="status"
        >
          <span aria-hidden="true" className="canvas-workspace-tab__agent-dot" />
          Agent editing
        </span>
      ) : null}
      <span className="canvas-workspace-tab__spacer" />
      {/* Comments and Share show their words, so they carry no tooltip that
          repeats them; a held Share says why in its own title. */}
      {commentsAvailable && !foldsTools ? (
        <OctantButton
          aria-expanded={commentsOpen}
          aria-label={
            openThreads.length === 0 ? "Comments" : `Comments, ${String(openThreads.length)} open`
          }
          onClick={() => (commentsOpen ? closeComments() : openCommentsOn(undefined))}
          type="button"
          variant={commentsOpen ? "secondary" : "ghost"}
        >
          <MessageSquare aria-hidden="true" size={16} />
          <span className="canvas-workspace-tab__tool-word">Comments</span>
          {openThreads.length === 0 ? null : (
            <span className="canvas-workspace-tab__count">{openThreads.length}</span>
          )}
        </OctantButton>
      ) : null}
      {shareItem === undefined || foldsTools ? null : (
        <OctantButton
          disabled={shareItem.disabled === true}
          onClick={() => setDialog("share")}
          title={shareItem.description}
          type="button"
          variant="ghost"
        >
          <Share2 aria-hidden="true" size={16} />
          <span className="canvas-workspace-tab__tool-word">Share</span>
        </OctantButton>
      )}
      {overflowItems.length === 0 && tabActions.length === 0 ? null : (
        <OctantMenu
          actions={tabActions}
          align="end"
          items={overflowItems}
          onValueChange={(value) => {
            if (value === "comments") {
              if (commentsOpen) closeComments();
              else openCommentsOn(undefined);
              return;
            }
            if (value === "share") {
              setDialog("share");
              return;
            }
            if (
              value === "save-html" ||
              value === "copy-html" ||
              value === "save-tsx" ||
              value === "save-docx" ||
              value === "save-pptx" ||
              value === "save-csv" ||
              value === "save-xlsx"
            ) {
              void takeHtmlFile(value);
              return;
            }
            if (value === "import-spreadsheet") {
              spreadsheetFileInputRef.current?.click();
              return;
            }
            if (value === "print-pdf") {
              globalThis.print?.();
              return;
            }
            if (value === "propose-deck") {
              void proposeDeck();
              return;
            }
            if (value === "agent-edits") {
              void toggleAgentEdits();
              return;
            }
            const chosen = CANVAS_TOOL_DIALOGS.find((candidate) => candidate === value);
            if (chosen === undefined) return;
            setDialog(chosen);
          }}
          selectionMode="action"
          trigger={<Ellipsis aria-hidden="true" size={16} />}
          triggerClassName="canvas-workspace-tab__overflow"
          triggerLabel="More artifact actions"
          value=""
        />
      )}
    </>
  );
  const htmlFileNotice = (
    <>
      {suggestion === undefined ? null : (
        <CanvasSuggestionNotice
          onReview={() => {
            setSuggestionMessage(undefined);
            setDialog("suggestions");
          }}
          suggestion={suggestion}
        />
      )}
      {hasUnrecordedProjectImages ? (
        <p
          className="canvas-workspace-tab__notice"
          data-testid="canvas-unrecorded-images-notice"
          role="status"
        >
          Project images are shown as they are now
        </p>
      ) : null}
      {editSession.errorMessage === undefined && editSession.staleConflict === undefined ? null : (
        <p className="canvas-workspace-tab__notice" data-testid="canvas-edit-status" role="status">
          {editSession.staleConflict ?? editSession.errorMessage}
          {editSession.staleConflict === undefined ? null : (
            <>
              {" "}
              <OctantButton
                data-testid="canvas-reload-discard"
                onClick={handleReloadAfterConflict}
                size="sm"
                type="button"
                variant="secondary"
              >
                Reload latest
              </OctantButton>
            </>
          )}
        </p>
      )}
      {htmlFileMessage === undefined ? null : (
        <p
          className="canvas-workspace-tab__notice"
          data-testid="canvas-html-file-status"
          role="status"
        >
          {htmlFileMessage}
        </p>
      )}
      {ownConnectShare === undefined ||
      (ownConnectShare.standing.kind === "in-step" &&
        ownConnectShare.both === undefined &&
        ownConnectShare.lacks === undefined &&
        ownConnectShare.isNearlyFull !== true) ? null : (
        <p className="canvas-workspace-tab__notice" role="status">
          {[
            ownConnectShare.standing.kind !== "in-step"
              ? connectSharedStandingWords(ownConnectShare.standing, { isOwner: true }).detail
              : undefined,
            ownConnectShare.both !== undefined
              ? connectSharedBothWords(ownConnectShare.both)
              : undefined,
            ownConnectShare.lacks !== undefined
              ? connectSharedLacksWords(ownConnectShare.lacks)
              : undefined,
            ownConnectShare.isNearlyFull === true
              ? "This share's book is 90% full. Begin it anew to keep adding changes."
              : undefined,
          ]
            .filter((part): part is string => part !== undefined)
            .join(" ")}{" "}
          <OctantButton
            onClick={() => setDialog("share-person")}
            size="sm"
            type="button"
            variant="secondary"
          >
            Manage sharing…
          </OctantButton>
          {ownConnectShare.both !== undefined && connectShares !== undefined ? (
            <>
              {" "}
              <OctantButton
                onClick={() =>
                  void connectShares.run({ kind: "both-seen", share: ownConnectShare.share })
                }
                size="sm"
                type="button"
                variant="ghost"
              >
                Dismiss
              </OctantButton>
            </>
          ) : null}
        </p>
      )}
    </>
  );

  return (
    <div
      className={
        isStudioDocument
          ? "canvas-workspace-tab canvas-workspace-tab--studio"
          : "canvas-workspace-tab"
      }
      data-studio={isStudioDocument ? "true" : undefined}
      ref={measureTab}
    >
      {props.renderArtifactHeader?.(displayedDefinition.title, versionPicker, toolbarControls)}
      {restoreQuestion}
      <input
        accept=".csv,.tsv,.xlsx"
        aria-label="Import CSV or Excel spreadsheet"
        hidden
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = "";
          if (picked !== undefined) void handleSpreadsheetFileSelected(picked);
        }}
        ref={spreadsheetFileInputRef}
        type="file"
      />
      {hosted && props.renderArtifactHeader === undefined ? (
        <CanvasBarControls>
          <span className="canvas-workspace-tab__controls">{toolbarControls}</span>
        </CanvasBarControls>
      ) : null}
      {hosted || props.renderArtifactHeader !== undefined ? (
        htmlFileNotice
      ) : (
        <header className="canvas-bar canvas-workspace-tab__toolbar">
          {toolbarControls}
          {htmlFileNotice}
        </header>
      )}
      <div
        className="canvas-workspace-tab__body"
        data-drawer={commentsAvailable && commentsOpen ? "open" : undefined}
        data-tools={commentsAvailable && !isStudioDocument ? "true" : "false"}
        data-reading={readingView && !isStudioDocument ? "true" : undefined}
        data-column={
          displayedDefinition.blocks.every((block) => PROSE_COLUMN_KINDS.has(block.kind))
            ? "prose"
            : undefined
        }
        onBlur={(event) => {
          if (
            editSession.dirty &&
            isHeadSelected &&
            !event.currentTarget.contains(event.relatedTarget)
          ) {
            void editSession.flush();
          }
        }}
        onKeyDown={(event) => {
          if (event.defaultPrevented) return;
          if (event.key === "Escape" && activeTool !== "select") {
            setTool("select");
            return;
          }
          if (!isHeadSelected) return;
          const target = event.target;
          const editingText =
            target instanceof HTMLElement &&
            (target.tagName === "INPUT" ||
              target.tagName === "TEXTAREA" ||
              target.isContentEditable);
          if (editingText && event.key.toLowerCase() !== "s") return;
          editSession.handleKeyDown(event);
        }}
      >
        {/* The Studio's floating bar is a Studio document's one tool bar, its
            Comment tool included; the rail would be a second column of the
            same tools and push the artboard past a narrow pane. */}
        {commentsAvailable && !isStudioDocument ? (
          <CanvasToolRail onToolChange={setTool} tool={activeTool} />
        ) : null}
        {selectedVersionId !== undefined &&
        tipVersionId !== "" &&
        String(selectedVersionId) !== tipVersionId ? (
          <div
            className="canvas-workspace-tab__historical-banner"
            data-testid="canvas-historical-banner"
            role="status"
          >
            <span>You are viewing version {String(expectedSequence)}, an older version</span>
            <OctantButton
              onClick={() => {
                void loadCanvas();
                void loadHistory();
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Jump to current
            </OctantButton>
          </div>
        ) : null}
        {/* The document scrolls on its own so the drawer beside it stays put,
            and it is its own stacking context so a sticky table header stays
            inside it rather than painting over the drawer's controls. */}
        {outlineOpen ? (
          <nav
            aria-label="Document outline"
            className="canvas-workspace-tab__outline"
            data-testid="canvas-document-outline"
          >
            <strong>Outline</strong>
            <ul>
              {displayedDefinition.blocks
                .filter(
                  (
                    block,
                  ): block is Extract<
                    CanvasDefinition["blocks"][number],
                    { readonly kind: "heading" }
                  > => block.kind === "heading",
                )
                .map((heading) => (
                  <li key={heading.blockId} data-level={heading.level}>
                    <OctantButton
                      onClick={() => {
                        const target = document.querySelector(
                          `[data-block-id="${CSS.escape(String(heading.blockId))}"]`,
                        );
                        if (target instanceof HTMLElement) {
                          target.scrollIntoView({ behavior: "smooth", block: "start" });
                        }
                      }}
                      size="sm"
                      type="button"
                      variant="bare"
                    >
                      {heading.text}
                    </OctantButton>
                  </li>
                ))}
            </ul>
          </nav>
        ) : null}
        <CanvasToolSurface
          isAnchor={(choiceId) => anchorIds.has(choiceId)}
          onMark={openCommentsOnMark}
          onPick={openCommentsOnPick}
          tool={activeTool}
        >
          <DesignStudioHostContext.Provider value={studioHost}>
            <CanvasInlineReferencesContext.Provider value={inlineReferences}>
              <CanvasSelectionAskContext.Provider value={askAboutSelection}>
                <CanvasSelectionAttemptsContext.Provider value={selectionAttempts}>
                  <CanvasSelectionShownContext.Provider value={followedHeads}>
                    <CanvasView
                      input={canvasViewInput}
                      {...(actionRuntime === undefined ? {} : { actionRuntime })}
                      {...(layoutRuntime === undefined ? {} : { layoutRuntime })}
                      {...(planRuntime === undefined ? {} : { planRuntime })}
                      {...(designAssetRuntime === undefined ? {} : { designAssetRuntime })}
                      {...(designFontRuntime === undefined ? {} : { designFontRuntime })}
                      {...(designRunRuntime === undefined ? {} : { designRunRuntime })}
                      {...(videoRuntime === undefined ? {} : { videoRuntime })}
                      {...(mapTileRuntime === undefined ? {} : { mapTileRuntime })}
                      {...(documentEditRuntime === undefined ? {} : { documentEditRuntime })}
                      agentEditing={isAgentEditing}
                      {...(isStudioDocument ? { inlineStudio: true, compactStudio: hosted } : {})}
                      {...(htmlFile === undefined
                        ? {}
                        : {
                            onQuickExport: (format) => {
                              void takeHtmlFile(format === "print-pdf" ? "print-pdf" : "save-html");
                            },
                          })}
                      previewStress={previewStress}
                      {...(props.onAttachContext !== undefined && selectedVersionId !== undefined
                        ? {
                            onAttachElement: ((target) => {
                              props.onAttachContext?.(
                                decodeCanvasContextSelection({
                                  id: globalThis.crypto.randomUUID(),
                                  canvasId: props.tab.canvasId,
                                  versionId: selectedVersionId,
                                  sequence: expectedSequence,
                                  displayName: canvasSelectionDisplayName(definition.title),
                                  scope: "element",
                                  target:
                                    target.kind === "node"
                                      ? {
                                          kind: "node",
                                          blockId: target.blockId,
                                          nodeId: target.nodeId,
                                          label: canvasSelectionDisplayName(target.label),
                                        }
                                      : {
                                          kind: "frame",
                                          blockId: target.blockId,
                                          frameId: target.frameId,
                                          label: canvasSelectionDisplayName(target.label),
                                        },
                                }),
                              );
                            }) satisfies CanvasAttachElementCallback,
                          }
                        : {})}
                      choiceRuntime={choiceRuntime}
                      {...(whiteboardRuntime === undefined ? {} : { whiteboardRuntime })}
                      {...(pinToHome === undefined ? {} : { pinToHome })}
                      {...(commentsAvailable
                        ? {
                            comments: {
                              names: blockNames,
                              openCounts,
                              openRowCounts,
                              openNodeCounts,
                              marks,
                              onOpen: openCommentsOn,
                            },
                          }
                        : {})}
                    />
                  </CanvasSelectionShownContext.Provider>
                </CanvasSelectionAttemptsContext.Provider>
              </CanvasSelectionAskContext.Provider>
            </CanvasInlineReferencesContext.Provider>
          </DesignStudioHostContext.Provider>
          {homePinStatus === undefined ? null : (
            <p className="sr-only" role="status">
              {homePinStatus}
            </p>
          )}
        </CanvasToolSurface>
        {commentsClient !== undefined && reviseBase !== null ? (
          <aside
            aria-label="Comments"
            className="canvas-workspace-tab__drawer"
            hidden={!commentsOpen}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              // In the narrow dock the Canvas sits inside a modal sheet that
              // also closes on Escape; one press closes the drawer alone.
              event.stopPropagation();
              closeComments();
            }}
          >
            <div className="canvas-workspace-tab__drawer-header">
              <h2>Comments</h2>
              <OctantButton
                aria-label="Close comments"
                onClick={closeComments}
                ref={closeCommentsButton}
                size="icon"
                type="button"
                variant="ghost"
              >
                <X aria-hidden="true" size={16} />
              </OctantButton>
            </div>
            <CanvasCommentsPanel
              author={LOCAL_PERSON}
              canvasId={props.tab.canvasId}
              definition={definition}
              load={commentsClient.load}
              onShowAllBlocks={() => {
                setFocusedBlockId(undefined);
                setFocusedRowId(undefined);
                setFocusedPart(undefined);
              }}
              onDraftMarkDone={() => setDraftMark(undefined)}
              onThreadsChange={setCommentThreads}
              send={commentsClient.send}
              history={history}
              {...(selectedVersionId === undefined
                ? {}
                : { currentVersionId: selectedVersionId, currentSequence: expectedSequence })}
              onOpenInContext={(ctx) => {
                handleSelectVersion(String(ctx.versionId));
              }}
              onShowChange={(versionId) => void openShowChangeForVersion(versionId)}
              {...(onSendToAgent === undefined ? {} : { onSendToAgent })}
              {...(onAddressComments === undefined ? {} : { onAddressComments })}
              {...(focusedBlockId === undefined ? {} : { focusedBlockId })}
              {...(focusedRowId === undefined ? {} : { focusedRowId })}
              {...(focusedPart === undefined ? {} : { focusedPart })}
              openings={commentsOpenings}
              {...(draftMark === undefined ? {} : { draftMark })}
            />
          </aside>
        ) : null}
      </div>
      <OctantDialogPresence>
        {dialog === "refine" ? (
          <OctantDialog
            describedBy={CANVAS_REFINE_DESCRIPTION_ID}
            label="Refine artifact"
            labelledBy={CANVAS_REFINE_TITLE_ID}
            onClose={() => setDialog(undefined)}
            open
          >
            {reviseBase !== null && reviseBase.mode === THREAD_ROUTE.text ? (
              <ReviseCanvasDraft
                expectedSequence={expectedSequence}
                onCancel={() => setDialog(undefined)}
                requestBase={reviseBase}
                onRevise={handleRevise}
              />
            ) : null}
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {dialog === "network" ? (
          <OctantDialog
            label="Artifact network"
            labelledBy="canvas-network-title"
            onClose={() => setDialog(undefined)}
            open
          >
            {/* No answers to give: the switch is the dialog, so the close mark ends it. */}
            <OctantDialogHeader
              onClose={() => setDialog(undefined)}
              title="Artifact network"
              titleId="canvas-network-title"
            />
            <CanvasNetworkPanel network={network} />
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {dialog === "design-system" ? (
          <OctantDialog
            className="canvas-look-dialog"
            describedBy={CANVAS_LOOK_DESCRIPTION_ID}
            label="Look"
            labelledBy={CANVAS_LOOK_TITLE_ID}
            onClose={() => setDialog(undefined)}
            open
          >
            {props.client === undefined || definition === undefined ? null : (
              <CanvasDesignSystemPanel
                canvasId={props.tab.canvasId}
                client={props.client}
                current={definition.designSystem}
                expectedSequence={expectedSequence}
                hasProject={definition.provenance.projectId !== null}
                onClose={() => setDialog(undefined)}
                {...(canvasGenerator === undefined
                  ? {}
                  : {
                      onGenerate: () => {
                        setDialog(undefined);
                        canvasGenerator.open("look");
                      },
                    })}
                onApplied={async () => {
                  const loaded = await loadCanvas();
                  if (loaded.kind !== "unavailable") {
                    await loadHistory();
                    await loadExportOffers();
                  }
                }}
              />
            )}
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {imageAfter !== undefined && imagePicker !== undefined ? (
          <OctantDialog
            describedBy={CANVAS_IMAGE_PICKER_DESCRIPTION_ID}
            label="Insert a picture"
            labelledBy={CANVAS_IMAGE_PICKER_TITLE_ID}
            onClose={() => setImageAfter(undefined)}
            open
          >
            <CanvasImagePicker
              onClose={() => setImageAfter(undefined)}
              onPick={(pick) => {
                const afterBlockId = imageAfter;
                editSession.edit((current) => {
                  if (current === undefined) return current;
                  const index = current.blocks.findIndex(
                    (block) => String(block.blockId) === afterBlockId,
                  );
                  if (index === -1) return current;
                  const next = [...current.blocks];
                  next.splice(
                    index + 1,
                    0,
                    decodeCanvasBlock({
                      blockId: `image-${globalThis.crypto.randomUUID()}`,
                      schemaVersion: CANVAS_SCHEMA_VERSION,
                      kind: "image",
                      generatedImageId: pick.attachmentId,
                      alt: pick.alt,
                    }),
                  );
                  return { ...current, blocks: next };
                });
              }}
              results={imagePicker.results}
              scopeId={imagePicker.scopeId}
              threadKind={imagePicker.threadKind}
            />
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {dialog === "suggestions" && suggestion !== undefined ? (
          <OctantDialog
            className="canvas-suggestion-dialog"
            describedBy={CANVAS_SUGGESTION_REVIEW_DESCRIPTION_ID}
            label="Suggested changes"
            labelledBy={CANVAS_SUGGESTION_REVIEW_TITLE_ID}
            onClose={() => setDialog(undefined)}
            open
          >
            <CanvasSuggestionReview
              base={
                suggestionBase?.versionId === String(suggestion.baseVersionId)
                  ? suggestionBase.definition
                  : undefined
              }
              baseError={
                suggestionBase?.versionId === String(suggestion.baseVersionId)
                  ? suggestionBase.error
                  : undefined
              }
              busy={suggestionBusy}
              message={suggestionMessage}
              onClose={() => setDialog(undefined)}
              onDecide={(scope, decision) => {
                void decideSuggestion(scope, decision);
              }}
              suggestion={suggestion}
            />
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {dialog === "page-setup" && definition !== undefined ? (
          <OctantDialog
            describedBy={CANVAS_PAGE_SETUP_DESCRIPTION_ID}
            initialFocus={chosenPaperRef}
            label="Page setup"
            labelledBy={CANVAS_PAGE_SETUP_TITLE_ID}
            onClose={() => setDialog(undefined)}
            open
          >
            <CanvasPageSetupPanel
              chosenPaperRef={chosenPaperRef}
              onApply={(page) => {
                editSession.edit((current) => {
                  if (current === undefined) return current;
                  const { document: _previous, ...rest } = current;
                  const document = canvasDocumentWithPage(current.document, page);
                  return document === undefined ? rest : { ...rest, document };
                });
                void editSession.flush();
              }}
              onClose={() => setDialog(undefined)}
              page={(editSession.draft ?? definition).document?.page}
            />
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {dialog === "save-template" ? (
          <OctantDialog
            describedBy={CANVAS_SAVE_TEMPLATE_DESCRIPTION_ID}
            label="Save as template"
            labelledBy={CANVAS_SAVE_TEMPLATE_TITLE_ID}
            onClose={() => setDialog(undefined)}
            open
          >
            {props.client === undefined || definition === undefined ? null : (
              <CanvasSaveTemplatePanel
                canvasId={props.tab.canvasId}
                client={props.client}
                definition={definition}
                onClose={() => setDialog(undefined)}
              />
            )}
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {dialog === "refresh" ? (
          <OctantDialog
            describedBy="canvas-refresh-description"
            label="Refresh artifact"
            labelledBy="canvas-refresh-title"
            onClose={() => setDialog(undefined)}
            open
          >
            {refreshRecipe !== undefined && refreshBase !== undefined ? (
              <CanvasRefreshPanel
                recipe={refreshRecipe}
                requestBase={refreshBase}
                onClose={() => setDialog(undefined)}
                onRefresh={handleRefresh}
                skillOptions={refreshSkills}
                {...(cancelRefresh === undefined ? {} : { onCancel: handleCancelRefresh })}
              />
            ) : null}
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {dialog === "share" ? (
          <OctantDialog
            className="canvas-workspace-tab__share-dialog"
            label="Share artifact"
            labelledBy="canvas-share-title"
            // The panel's sentence describes the dialog only while the panel
            // stands.
            {...(snapshotOverview !== undefined && selectedVersionId !== undefined
              ? { describedBy: "canvas-share-description" }
              : {})}
            onClose={() => setDialog(undefined)}
            open
          >
            {snapshotOverview !== undefined && selectedVersionId !== undefined ? (
              <CanvasSharePanel
                canvasId={props.tab.canvasId}
                expectedSequence={expectedSequence}
                holdsDesign={holdsDesign}
                onClose={() => setDialog(undefined)}
                {...(overflowItems.some((item) => item.value === "export" && !item.disabled)
                  ? {
                      onExport: () => {
                        void loadExportOffers();
                        setDialog("export");
                      },
                    }
                  : {})}
                onOpen={handleOpenShare}
                onRevoke={handleRevokeShare}
                onShare={handleShare}
                overview={snapshotOverview}
                versionId={selectedVersionId}
                {...(props.client?.sharedDesignPageUrl === undefined
                  ? {}
                  : { resolveDesignPage: props.client.sharedDesignPageUrl })}
              >
                {waysToShare}
              </CanvasSharePanel>
            ) : (
              // With only the public links drawn the panel's title is not
              // there, so the dialog draws it: the name it is called by is
              // one a person can see.
              <div className="artifact-panel">
                <OctantDialogHeader
                  onClose={() => setDialog(undefined)}
                  title="Share"
                  titleId="canvas-share-title"
                />
                {waysToShare}
              </div>
            )}
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {dialog === "share-person" && props.connectHub !== undefined ? (
          <ConnectShareArtifactDialog
            artifactTitle={definition.title}
            canvasId={props.tab.canvasId}
            hub={props.connectHub}
            onClose={() => setDialog(undefined)}
            onOpenConnectSettings={props.onOpenConnectSettings}
          />
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {dialog === "save-docx" && selectedVersionId !== undefined && htmlFile !== undefined ? (
          <CanvasWordDownloadDialog
            versionId={selectedVersionId}
            sequence={expectedSequence}
            definition={definition}
            headVersionId={tipVersionId}
            onClose={() => setDialog(undefined)}
            onDownload={(choice) => {
              setDialog(undefined);
              void takeHtmlFile(choice);
            }}
          />
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {dialog === "save-pptx" && selectedVersionId !== undefined && htmlFile !== undefined ? (
          <CanvasPowerPointDownloadDialog
            source={{
              versionId: selectedVersionId,
              sequence: expectedSequence,
              definition,
              createdAt: selectedCreatedAt ?? selectedEntry?.createdAt,
              decks,
            }}
            headVersionId={tipVersionId}
            onClose={() => setDialog(undefined)}
            onDownload={(choice) => {
              setDialog(undefined);
              void takeHtmlFile(choice);
            }}
            onPrint={() => {
              setDialog(undefined);
              globalThis.print?.();
            }}
          />
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {(dialog === "save-csv" || dialog === "save-xlsx") &&
        selectedVersionId !== undefined &&
        htmlFile !== undefined ? (
          <CanvasSpreadsheetDownloadDialog
            format={dialog === "save-xlsx" ? "xlsx" : "csv"}
            source={{
              versionId: selectedVersionId,
              sequence: expectedSequence,
              workbooks,
              definition,
            }}
            headVersionId={tipVersionId}
            onClose={() => setDialog(undefined)}
            onDownload={(choice) => {
              setDialog(undefined);
              void takeHtmlFile(choice);
            }}
          />
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {dialog === "export" || dialog === "save-copy" ? (
          <OctantDialog
            className="canvas-workspace-tab__share-dialog"
            describedBy="canvas-export-description"
            label={dialog === "save-copy" ? "Save a copy" : "Export artifact"}
            labelledBy="canvas-export-title"
            onClose={() => setDialog(undefined)}
            open
          >
            {dialog === "save-copy" ? (
              selectedVersionId !== undefined &&
              props.client?.exportOffers !== undefined &&
              props.client.decideExport !== undefined ? (
                <CanvasSaveCopyPanel
                  key={String(props.tab.canvasId)}
                  canvasId={props.tab.canvasId}
                  versionId={selectedVersionId}
                  sequence={expectedSequence}
                  folder={exportFolder}
                  headVersionId={tipVersionId}
                  loadOffers={props.client.exportOffers}
                  onClose={() => setDialog(undefined)}
                  loadHistory={props.client.exportHistory}
                  onDecide={props.client.decideExport}
                  {...(props.client.dismissExportNotice === undefined
                    ? {}
                    : { onDismissNotice: props.client.dismissExportNotice })}
                  onPrepare={prepareExportInTheme}
                />
              ) : null
            ) : exportOffers !== undefined &&
              props.client?.prepareExport !== undefined &&
              props.client.decideExport !== undefined ? (
              <CanvasExportPanel
                key={`${String(exportOffers.canvasId)}:${updateLink ?? ""}:${exportFrames?.frameIds.join(",") ?? ""}`}
                folder={exportFolder}
                headVersionId={
                  exportOffers.sequence > headSequence ? exportOffers.versionId : tipVersionId
                }
                versionMismatch={
                  updateLink === undefined && selectedVersionId !== exportOffers.versionId
                }
                {...(exportFrames === undefined ? {} : { frames: exportFrames })}
                {...(updateLink === undefined ? {} : { updateLink })}
                {...(exportTarget === undefined ? {} : { startTarget: exportTarget })}
                publicLinks={publicShares !== undefined}
                onOpenPublicLinkSettings={props.onOpenPublicLinkSettings}
                offers={exportOffers}
                refreshing={exportRefresh === "loading"}
                {...(exportRefresh === "failed"
                  ? { onRetryOffers: () => void loadExportOffers() }
                  : {})}
                onClose={() => setDialog(undefined)}
                loadHistory={props.client.exportHistory}
                onDecide={props.client.decideExport}
                {...(props.client.dismissExportNotice === undefined
                  ? {}
                  : { onDismissNotice: props.client.dismissExportNotice })}
                onExportFolderChosen={() => void loadExportOffers()}
                onPrepare={prepareExportInTheme}
              />
            ) : (
              <div className="artifact-panel">
                <OctantDialogHeader
                  onClose={() => setDialog(undefined)}
                  title="Export"
                  titleId="canvas-export-title"
                />
                <p id="canvas-export-description" className="artifact-panel__note" role="status">
                  {exportRefresh === "loading"
                    ? "Checking destinations…"
                    : "Octant couldn’t read where this artifact can go."}
                </p>
              </div>
            )}
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {compare !== undefined ? (
          <OctantDialog
            label="Compare versions"
            className="canvas-compare"
            labelledBy="canvas-compare-title"
            onClose={() => setCompare(undefined)}
            open
          >
            <OctantDialogHeader
              onClose={() => setCompare(undefined)}
              title="Compare versions"
              titleId="canvas-compare-title"
            />
            {compare?.kind === "ready" ? (
              <CanvasVersionCompare
                earlier={compare.earlier}
                later={compare.later}
                history={history}
                onPickVersions={(earlierId, laterId) => void openComparePair(earlierId, laterId)}
              />
            ) : compare?.kind === "unavailable" ? (
              <p className="artifact-panel__note">The earlier version is unavailable.</p>
            ) : null}
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
    </div>
  );
}

/**
 * Comments and drags are the person's, not the agent that made the Canvas.
 * The host stamps its own local person on both and ignores what is sent; this
 * is that same identity, so the request no longer claims to be the agent, as
 * it did when the creating agent's provenance was copied straight in.
 */
const LOCAL_PERSON = decodeCanvasActor({
  kind: "local-user",
  actorId: "00000000-0000-4000-8000-000000000002",
});

/** What a new thread is asked to do when a person starts a plan task. */
function planTaskPrompt(planTitle: string, task: CanvasPlanTask): string {
  const notes = task.notes?.trim();
  return [
    `Work on this task from the plan "${planTitle}": ${task.title}`,
    ...(notes === undefined || notes === "" ? [] : [`Done when: ${notes}`]),
  ].join("\n");
}

function applyDiagramLayoutPositions(
  definition: CanvasDefinition,
  blockId: CanvasBlockId,
  positions: ReadonlyArray<CanvasDiagramNodePosition>,
): CanvasDefinition {
  const positionMap = new Map(positions.map((position) => [String(position.nodeId), position]));
  return {
    ...definition,
    blocks: definition.blocks.map((block) => {
      if (String(block.blockId) !== String(blockId)) return block;
      if (block.kind === "diagram") {
        return {
          ...block,
          layout: "manual",
          // `as const` keeps the literal the schema requires: left to
          // inference it widened to boolean once the block union grew, and
          // whether it did depended on the order types were first read.
          nodes: block.nodes.map((node) => {
            const position = positionMap.get(String(node.nodeId));
            return position === undefined
              ? node
              : { ...node, x: position.x, y: position.y, positioned: true as const };
          }),
        };
      }
      if (block.kind === "flow") {
        return {
          ...block,
          layout: "manual",
          screens: block.screens.map((screen) => {
            const position = positionMap.get(String(screen.screenId));
            return position === undefined
              ? screen
              : { ...screen, x: position.x, y: position.y, positioned: true as const };
          }),
        };
      }
      return block;
    }),
  };
}

function applyPlanTaskStatus(
  definition: CanvasDefinition,
  blockId: string,
  taskId: string,
  status: CanvasPlanTaskStatus,
): CanvasDefinition {
  return {
    ...definition,
    blocks: definition.blocks.map((block) =>
      block.kind === "plan" && String(block.blockId) === blockId
        ? {
            ...block,
            tasks: block.tasks.map((task) =>
              String(task.taskId) === taskId ? { ...task, status } : task,
            ),
          }
        : block,
    ),
  };
}
