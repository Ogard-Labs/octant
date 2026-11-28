import type { CanvasBlock } from "@octant/contracts/canvas";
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
import { StructuredBlocks } from "./StructuredBlocks";
import type { TableRowComments } from "./TableBlock";
import type { MockupNodeComments } from "./MockupBlock";
import { TextBlocks, type CanvasDocumentEditRuntime } from "./TextBlocks";
import { TreemapBlock } from "./TreemapBlock";
import { HeatmapBlock } from "./HeatmapBlock";
import { BarListBlock } from "./BarListBlock";
import { ComparisonMatrixBlock } from "./ComparisonMatrixBlock";
import { MathBlock } from "./MathBlock";
import type { CanvasActionRuntime } from "../canvasActionRuntime";
import type { DesignAssetRuntime } from "./designDocument";
import { GeneratedImageBlock } from "./GeneratedImageBlock";
import { GeneratedVideoBlock, type CanvasVideoRuntime } from "./GeneratedVideoBlock";
import type { DesignRunRuntime } from "./designRunningFrame";
import { ChoiceBlock, type CanvasChoiceRuntime } from "./ChoiceBlock";

export function CanvasBlockRenderer({
  block,
  layoutRuntime,
  planRuntime,
  actionRuntime,
  designAssetRuntime,
  designRunRuntime,
  videoRuntime,
  documentEditRuntime,
  choiceRuntime,
  rowComments,
  nodeComments,
}: {
  readonly block: CanvasBlock;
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
  /** Reaches the host to run a prototype; absent, a prototype cannot run here. */
  readonly designRunRuntime?: DesignRunRuntime;
  /** Reaches the host for a generated video's ranged clip ticket. */
  readonly videoRuntime?: CanvasVideoRuntime;
  /** Local-first document editing callbacks when editing head directly. */
  readonly documentEditRuntime?: CanvasDocumentEditRuntime;
  /** Sends a choice to the Canvas's thread; absent, a choice reads only. */
  readonly choiceRuntime?: CanvasChoiceRuntime;
  /** Comment markers on a table's rows that carry an id; absent where comments are not journaled. */
  readonly rowComments?: TableRowComments;
  /** Comment markers on a mockup's nodes; absent where comments are not journaled. */
  readonly nodeComments?: MockupNodeComments;
}) {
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
        <MockupBlock block={block} {...(nodeComments === undefined ? {} : { nodeComments })} />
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
          {...(designRunRuntime === undefined ? {} : { runRuntime: designRunRuntime })}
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
      return block.generatedImageId === undefined ? (
        <ReferenceBlocks block={block} />
      ) : (
        <GeneratedImageBlock block={block} runtime={designAssetRuntime} />
      );
    case "video":
      return <GeneratedVideoBlock block={block} runtime={videoRuntime} />;
    case "spreadsheet":
      return (
        <div className="canvas-block__spreadsheet" data-block-id={block.blockId}>
          {block.title === undefined ? null : <h3>{block.title}</h3>}
          {block.sheets.map((sheet) => (
            <div key={sheet.sheetId}>
              <h4>{sheet.name}</h4>
              <table>
                <thead>
                  <tr>
                    {sheet.columns.map((column) => (
                      <th key={column.id}>{column.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sheet.rows.map((row) => (
                    <tr key={row.id}>
                      {row.cells.map((cell, index) => (
                        <td key={`${row.id}-${String(index)}`}>
                          {cell === null
                            ? ""
                            : typeof cell === "object" && "formula" in cell
                              ? String(cell.error ?? cell.cached ?? cell.formula)
                              : String(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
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
        />
      );
    default:
      return null;
  }
}
