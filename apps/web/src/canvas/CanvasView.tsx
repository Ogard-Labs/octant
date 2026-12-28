import "../styles/canvas-forms.css";
import {
  Component,
  Fragment,
  lazy,
  Suspense,
  useMemo,
  type ComponentProps,
  type ReactNode,
} from "react";
import type { CanvasDocumentComments, CanvasDocumentHomePin } from "./CanvasDocument";
import type { CanvasActionRuntime } from "./canvasActionRuntime";
import type { DiagramBoardLayoutRuntime } from "./blocks/DiagramBoard";
import type { PlanTaskRuntime } from "./blocks/PlanBlock";
import type { CanvasChoiceRuntime } from "./blocks/ChoiceBlock";
import type { DesignAssetRuntime, DesignFontRuntime } from "./blocks/designDocument";
import type { DesignRunRuntime } from "./blocks/designRunningFrame";
import type { CanvasVideoRuntime } from "./blocks/GeneratedVideoBlock";
import type { CanvasMapTileRuntime } from "./blocks/MapBlock";
import type { CanvasWhiteboardAgentRuntime } from "./blocks/WhiteboardBlock";
import type { CanvasDocumentEditRuntime } from "./blocks/TextBlocks";
import type { CanvasAttachElementCallback } from "./blocks/CanvasBlock";
import type { CanvasPreviewStressState } from "./canvasPreviewState";
import { decodeCanvasForRender } from "./canvasRuntime";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";

const lazyCanvasDocument = () =>
  lazy(() => import("./CanvasDocument").then((module) => ({ default: module.CanvasDocument })));

// A lazy component remembers a rejected import for good, so a retry needs a new one.
let LazyCanvasDocument = lazyCanvasDocument();

function CanvasDocument(props: ComponentProps<typeof LazyCanvasDocument>) {
  return <LazyCanvasDocument {...props} />;
}

interface CanvasLoadBoundaryState {
  readonly failed: boolean;
  readonly attempt: number;
}

/** A Canvas that fails to load or render (a host updated under a remote client) cannot blank its thread. */
class CanvasLoadBoundary extends Component<
  { readonly children: ReactNode },
  CanvasLoadBoundaryState
> {
  override state = { failed: false, attempt: 0 };

  static getDerivedStateFromError(): Pick<CanvasLoadBoundaryState, "failed"> {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) {
      return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
    }
    return (
      <OctantAlert
        action={
          <OctantButton
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => {
              LazyCanvasDocument = lazyCanvasDocument();
              this.setState(({ attempt }) => ({ failed: false, attempt: attempt + 1 }));
            }}
          >
            Try again
          </OctantButton>
        }
        tone="warning"
      >
        Artifact could not be shown.
      </OctantAlert>
    );
  }
}

export interface CanvasViewProps {
  readonly input: unknown;
  /** Host-owned typed-action dispatch; omitted when actions are unavailable. */
  readonly actionRuntime?: CanvasActionRuntime;
  /** Host-owned journaling for a board drag; omitted when the host has none. */
  readonly layoutRuntime?: DiagramBoardLayoutRuntime;
  /** Host-owned journaling for a plan task's status; omitted when the host has none. */
  readonly planRuntime?: PlanTaskRuntime;
  /** Host-owned resolution of a design's images; omitted when the host has none. */
  readonly designAssetRuntime?: DesignAssetRuntime;
  /** Host-owned font catalog & Google Fonts download runtime for Design Studio. */
  readonly designFontRuntime?: DesignFontRuntime;
  /** Host-owned tickets for a prototype's page; omitted when the host has none. */
  readonly designRunRuntime?: DesignRunRuntime;
  /** Host-owned clip tickets for generated video blocks. */
  readonly videoRuntime?: CanvasVideoRuntime;
  /** Host-owned opt-in map tile proxy; absent, maps draw offline only. */
  readonly mapTileRuntime?: CanvasMapTileRuntime;
  /** Local-first document editing callbacks when editing head directly. */
  readonly documentEditRuntime?: CanvasDocumentEditRuntime;
  /** True while an agent turn is actively revising this Canvas. */
  readonly agentEditing?: boolean;
  /** Renders a single static visual design Artifact edge-to-edge in Design Studio. */
  readonly inlineStudio?: boolean;
  /** Starts inline Design Studio sidebars collapsed in narrow dock panes. */
  readonly compactStudio?: boolean;
  /** Non-destructive viewport/text-scale/stress preview state. */
  readonly previewStress?: CanvasPreviewStressState;
  /** Attach an element inside a mockup or static design into the thread composer. */
  readonly onAttachElement?: CanvasAttachElementCallback;
  /** Quick export shortcut from Design Studio. */
  readonly onQuickExport?: (format: "save-html" | "print-pdf") => void;
  /** Sends a choice to the Canvas's thread, or says why not; omitted, a choice reads only. */
  readonly choiceRuntime?: CanvasChoiceRuntime;
  /** Asks the Canvas's thread to turn a whiteboard section into another kind; omitted, it cannot. */
  readonly whiteboardRuntime?: CanvasWhiteboardAgentRuntime;
  readonly comments?: CanvasDocumentComments;
  readonly pinToHome?: CanvasDocumentHomePin;
  readonly placement?: "document" | "thread";
}

export function CanvasView({
  input,
  actionRuntime,
  layoutRuntime,
  planRuntime,
  designAssetRuntime,
  designFontRuntime,
  designRunRuntime,
  videoRuntime,
  mapTileRuntime,
  documentEditRuntime,
  agentEditing,
  inlineStudio,
  compactStudio,
  previewStress,
  onAttachElement,
  onQuickExport,
  choiceRuntime,
  whiteboardRuntime,
  comments,
  pinToHome,
  placement,
}: CanvasViewProps) {
  // Validating builds a new definition, block by block. Doing it on every
  // draw handed each block a new identity whenever anything around the Canvas
  // redrew, which a running prototype read as a new version and restarted.
  const gate = useMemo(() => decodeCanvasForRender(input), [input]);
  if (!gate.ok) {
    return (
      <OctantAlert className="canvas-view__denied" tone="warning">
        <h2 className="canvas-view__denied-title">Unable to render artifact</h2>
        <p>The artifact did not pass the safety check, so its content was not rendered.</p>
      </OctantAlert>
    );
  }
  return (
    <CanvasLoadBoundary>
      <Suspense
        fallback={
          <p className="canvas-view__loading" role="status">
            Opening artifact…
          </p>
        }
      >
        <CanvasDocument
          definition={gate.definition}
          {...(actionRuntime === undefined ? {} : { actionRuntime })}
          {...(layoutRuntime === undefined ? {} : { layoutRuntime })}
          {...(planRuntime === undefined ? {} : { planRuntime })}
          {...(designAssetRuntime === undefined ? {} : { designAssetRuntime })}
          {...(designFontRuntime === undefined ? {} : { designFontRuntime })}
          {...(designRunRuntime === undefined ? {} : { designRunRuntime })}
          {...(videoRuntime === undefined ? {} : { videoRuntime })}
          {...(mapTileRuntime === undefined ? {} : { mapTileRuntime })}
          {...(documentEditRuntime === undefined ? {} : { documentEditRuntime })}
          {...(agentEditing === undefined ? {} : { agentEditing })}
          {...(inlineStudio === undefined ? {} : { inlineStudio })}
          {...(compactStudio === undefined ? {} : { compactStudio })}
          {...(previewStress === undefined ? {} : { previewStress })}
          {...(onAttachElement === undefined ? {} : { onAttachElement })}
          {...(onQuickExport === undefined ? {} : { onQuickExport })}
          {...(choiceRuntime === undefined ? {} : { choiceRuntime })}
          {...(whiteboardRuntime === undefined ? {} : { whiteboardRuntime })}
          {...(comments === undefined ? {} : { comments })}
          {...(pinToHome === undefined ? {} : { pinToHome })}
          {...(placement === undefined ? {} : { placement })}
        />
      </Suspense>
    </CanvasLoadBoundary>
  );
}
