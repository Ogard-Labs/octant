import {
  canvasImageBlockDrawsPicture,
  type CanvasBlock,
  type CanvasImageBlock,
} from "@octant/contracts/canvas";
import { CodeBlocks } from "./CodeBlocks";
import { DataBlocks } from "./DataBlocks";
import { PlanBlock, type PlanTaskRuntime } from "./PlanBlock";
import { ReferenceBlocks } from "./ReferenceBlocks";
import type { DiagramBoardLayoutRuntime } from "./DiagramBoard";
import {
  ErDiagram,
  MindmapDiagram,
  SequenceDiagram,
  StateDiagram,
  SwimlaneDiagram,
} from "./KindDiagrams";
import { DesignBlock } from "./DesignBlock";
import { MockupBlock } from "./MockupBlock";
import { SheetMetric } from "./SheetReadings";
import { StructuredBlocks } from "./StructuredBlocks";
import type { TableRowComments } from "./TableBlock";
import type { MockupNodeComments } from "./MockupBlock";
import { TextBlocks, type CanvasDocumentEditRuntime } from "./TextBlocks";
import { TreemapBlock } from "./TreemapBlock";
import { HeatmapBlock } from "./HeatmapBlock";
import { BarListBlock } from "./BarListBlock";
import { ComparisonMatrixBlock } from "./ComparisonMatrixBlock";
import { MathBlock } from "./MathBlock";
import { MapBlock, type CanvasMapTileRuntime } from "./MapBlock";
import { WhiteboardBlock, type CanvasWhiteboardAgentRuntime } from "./WhiteboardBlock";
import type { CanvasActionRuntime } from "../canvasActionRuntime";
import type { DesignAssetRuntime, DesignFontRuntime } from "./designDocument";
import { ImageBlock } from "./ImageBlock";
import { GeneratedVideoBlock, type CanvasVideoRuntime } from "./GeneratedVideoBlock";
import { SpreadsheetBlock } from "./SpreadsheetBlock";
import { SpreadsheetPaper } from "./SpreadsheetPaper";
import { useCanvasPaper } from "../canvasPaper";
import type { DesignRunRuntime } from "./designRunningFrame";
import { ChoiceBlock, type CanvasChoiceRuntime } from "./ChoiceBlock";
import type { CanvasPreviewStressState } from "../canvasPreviewState";

export type CanvasAttachElementCallback = (
  target:
    | {
        readonly kind: "node";
        readonly blockId: string;
        readonly nodeId: string;
        readonly label: string;
      }
    | {
        readonly kind: "frame";
        readonly blockId: string;
        readonly frameId: string;
        readonly label: string;
      },
) => void;

export function CanvasBlockRenderer({
  block,
  allBlocks,
  layoutRuntime,
  planRuntime,
  actionRuntime,
  designAssetRuntime,
  designFontRuntime,
  designRunRuntime,
  videoRuntime,
  mapTileRuntime,
  documentEditRuntime,
  agentEditing,
  inlineStudio,
  compactStudio,
  inlineVisual,
  previewStress,
  onAttachElement,
  onQuickExport,
  choiceRuntime,
  whiteboardRuntime,
  placement,
  rowComments,
  nodeComments,
}: {
  readonly block: CanvasBlock;
  /** All blocks in the Canvas so linked charts can resolve spreadsheet ranges. */
  readonly allBlocks?: ReadonlyArray<CanvasBlock>;
  /** Lets a diagram journal a drag; absent on surfaces that cannot. */
  readonly layoutRuntime?: DiagramBoardLayoutRuntime;
  /** Lets a plan journal a task's status; absent on surfaces that cannot. */
  readonly planRuntime?: PlanTaskRuntime;
  /**
   * Lets a block offer an allowlisted action, such as a treemap leaf opening
   * its file; absent on surfaces that cannot dispatch one.
   */
  readonly actionRuntime?: CanvasActionRuntime;
  /** Reaches the host for a design's images; absent, they draw as placeholders. */
  readonly designAssetRuntime?: DesignAssetRuntime;
  /** Reaches the host for bundled/Google `.woff2` fonts in Design Studio. */
  readonly designFontRuntime?: DesignFontRuntime;
  /** Reaches the host to run a prototype; absent, a prototype cannot run here. */
  readonly designRunRuntime?: DesignRunRuntime;
  /** Reaches the host for a generated video's ranged clip ticket. */
  readonly videoRuntime?: CanvasVideoRuntime;
  /** Reaches the host for opt-in proxied map tiles; absent, maps stay offline. */
  readonly mapTileRuntime?: CanvasMapTileRuntime;
  /** Local-first document editing callbacks when editing head directly. */
  readonly documentEditRuntime?: CanvasDocumentEditRuntime;
  /** True while an agent turn is actively updating this Canvas. */
  readonly agentEditing?: boolean;
  /** Renders static non-document designs inline as Design Studio artboards. */
  readonly inlineStudio?: boolean;
  /** Starts inline Design Studio sidebars collapsed for narrow dock panes. */
  readonly compactStudio?: boolean;
  /** Renders a thread inline HTML visual chromeless on the conversation surface. */
  readonly inlineVisual?: boolean;
  /** Non-destructive viewport/text-scale/stress preview state. */
  readonly previewStress?: CanvasPreviewStressState;
  /** Attach a specific mockup node or design frame element into the thread composer. */
  readonly onAttachElement?: CanvasAttachElementCallback;
  /** Quick export shortcut from Design Studio. */
  readonly onQuickExport?: (format: "save-html" | "print-pdf") => void;
  /** Sends a choice to the Canvas's thread; absent, a choice reads only. */
  readonly choiceRuntime?: CanvasChoiceRuntime;
  /** Asks the Canvas's thread to turn a whiteboard section into another kind; absent, it cannot. */
  readonly whiteboardRuntime?: CanvasWhiteboardAgentRuntime;
  /** Where the document is drawn (`thread` uses compact quick-reply bars for inline choices). */
  readonly placement?: "document" | "thread";
  /** Comment markers on a table's rows that carry an id; absent where comments are not journaled. */
  readonly rowComments?: TableRowComments;
  /** Comment markers on a mockup's nodes; absent where comments are not journaled. */
  readonly nodeComments?: MockupNodeComments;
}) {
  const paper = useCanvasPaper();
  switch (block.kind) {
    case "heading":
    case "rich-text":
    case "callout":
    case "link":
    case "divider":
    case "citation":
      return (
        <TextBlocks
          block={block}
          {...(documentEditRuntime === undefined ? {} : { editRuntime: documentEditRuntime })}
        />
      );
    case "metric":
      return block.sourceSheet !== undefined && allBlocks !== undefined ? (
        <SheetMetric allBlocks={allBlocks} block={block} />
      ) : (
        <DataBlocks block={block} />
      );
    case "progress":
    case "status":
    case "key-value":
      return <DataBlocks block={block} />;
    case "table":
    case "chart":
    case "timeline":
    case "diagram":
      return (
        <StructuredBlocks
          block={block}
          {...(allBlocks === undefined ? {} : { allBlocks })}
          {...(layoutRuntime === undefined ? {} : { layoutRuntime })}
          {...(rowComments === undefined ? {} : { rowComments })}
        />
      );
    case "sequence":
      return <SequenceDiagram block={block} />;
    case "state":
      return <StateDiagram block={block} />;
    case "er":
      return <ErDiagram block={block} />;
    case "swimlane":
      return <SwimlaneDiagram block={block} />;
    case "mindmap":
      return <MindmapDiagram block={block} />;
    case "mockup":
      return (
        <MockupBlock
          block={block}
          {...(nodeComments === undefined ? {} : { nodeComments })}
          {...(documentEditRuntime === undefined ? {} : { editRuntime: documentEditRuntime })}
          {...(previewStress === undefined ? {} : { previewStress })}
          {...(onAttachElement === undefined ? {} : { onAttachElement })}
        />
      );
    case "treemap":
      return (
        <TreemapBlock block={block} {...(actionRuntime === undefined ? {} : { actionRuntime })} />
      );
    case "heatmap":
      return <HeatmapBlock block={block} />;
    case "design":
      return (
        <DesignBlock
          block={block}
          {...(designAssetRuntime === undefined ? {} : { assetRuntime: designAssetRuntime })}
          {...(designFontRuntime === undefined ? {} : { fontRuntime: designFontRuntime })}
          {...(designRunRuntime === undefined ? {} : { runRuntime: designRunRuntime })}
          {...(documentEditRuntime === undefined ? {} : { editRuntime: documentEditRuntime })}
          {...(agentEditing === undefined ? {} : { agentEditing })}
          {...(inlineStudio === undefined ? {} : { inlineStudio })}
          {...(compactStudio === undefined ? {} : { compactStudio })}
          {...(inlineVisual === undefined ? {} : { inlineVisual })}
          {...(previewStress === undefined ? {} : { previewStress })}
          {...(onAttachElement === undefined ? {} : { onAttachDesignElement: onAttachElement })}
          {...(onQuickExport === undefined ? {} : { onQuickExport })}
        />
      );
    case "bar-list":
      return (
        <BarListBlock block={block} {...(actionRuntime === undefined ? {} : { actionRuntime })} />
      );
    case "comparison-matrix":
      return <ComparisonMatrixBlock block={block} />;
    case "math":
      return <MathBlock block={block} />;
    case "map":
      return (
        <MapBlock
          block={block}
          {...(mapTileRuntime === undefined ? {} : { tileRuntime: mapTileRuntime })}
        />
      );
    case "whiteboard":
      return (
        <WhiteboardBlock
          block={block}
          {...(documentEditRuntime === undefined ? {} : { editRuntime: documentEditRuntime })}
          {...(whiteboardRuntime === undefined ? {} : { agentRuntime: whiteboardRuntime })}
          {...(allBlocks === undefined
            ? {}
            : {
                images: allBlocks.filter(
                  (candidate): candidate is CanvasImageBlock => candidate.kind === "image",
                ),
              })}
          {...(designAssetRuntime === undefined ? {} : { assetRuntime: designAssetRuntime })}
        />
      );
    case "code-excerpt":
    case "pseudocode":
    case "diff":
      return <CodeBlocks block={block} />;
    case "source-reference":
    case "summary":
    case "artifact-reference":
    case "file-reference":
    case "preview-reference":
    case "browser-reference":
    case "evidence-reference":
      return <ReferenceBlocks block={block} />;
    case "image":
      return !canvasImageBlockDrawsPicture(block) ? (
        <ReferenceBlocks block={block} />
      ) : (
        <ImageBlock block={block} runtime={designAssetRuntime} />
      );
    case "video":
      return <GeneratedVideoBlock block={block} runtime={videoRuntime} />;
    case "spreadsheet":
      return paper ? (
        <SpreadsheetPaper block={block} />
      ) : (
        <SpreadsheetBlock
          block={block}
          {...(documentEditRuntime === undefined ? {} : { editRuntime: documentEditRuntime })}
        />
      );
    case "plan":
      return (
        <PlanBlock block={block} {...(planRuntime === undefined ? {} : { runtime: planRuntime })} />
      );
    case "choice":
      return (
        <ChoiceBlock
          block={block}
          {...(choiceRuntime === undefined ? {} : { runtime: choiceRuntime })}
          {...(placement === undefined ? {} : { placement })}
        />
      );
    default:
      return null;
  }
}
