import type { CanvasBlock, CanvasDesignSystem } from "@octant/contracts/canvas";
import { Component, type ReactNode } from "react";
import { CanvasBlockRenderer } from "../../canvas/blocks/CanvasBlock";
import { canvasDesignSystemStyle } from "../../canvas/canvasDesignSystemStyle";
import "../../styles/canvas.css";

interface CanvasBlockErrorBoundaryState {
  readonly failed: boolean;
}

class CanvasBlockErrorBoundary extends Component<
  { readonly children: ReactNode },
  CanvasBlockErrorBoundaryState
> {
  override state: CanvasBlockErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): CanvasBlockErrorBoundaryState {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) {
      return <p className="home-section__quiet">This artifact block could not be shown.</p>;
    }
    return this.props.children;
  }
}

/**
 * Read-only renderer for a pinned Canvas block in its Home section.
 * Omits all action, editing, layout, prototype, video, asset, and map runtimes
 * so a pinned block can never execute scripts or mutate Canvas state.
 */
export function HomeCanvasBlockBody(props: {
  readonly block: CanvasBlock;
  readonly allBlocks: ReadonlyArray<CanvasBlock>;
  readonly designSystem?: CanvasDesignSystem;
}) {
  const designSystemStyle = canvasDesignSystemStyle(props.designSystem);
  return (
    <CanvasBlockErrorBoundary>
      <div
        className="home-canvas-block"
        data-block-kind={props.block.kind}
        data-look={designSystemStyle?.colorScheme}
        style={designSystemStyle}
      >
        <CanvasBlockRenderer allBlocks={props.allBlocks} block={props.block} />
      </div>
    </CanvasBlockErrorBoundary>
  );
}
