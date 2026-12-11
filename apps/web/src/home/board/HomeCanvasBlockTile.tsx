import type { CanvasGetOutcome } from "@octant/contracts";
import type { CanvasBlock, CanvasDesignSystem } from "@octant/contracts/canvas";
import type { HomeCustomCanvasBlockWidget, HomeWidgetSize } from "@octant/contracts/home-widgets";
import type { OctantMode } from "@octant/contracts/modes";
import type { ProjectId } from "@octant/contracts/projects";
import { lazy, Suspense, useEffect, useState } from "react";
import { decodeCanvasForRender } from "../../canvas/canvasRuntime";
import { isHomePinnableCanvasBlock } from "../../canvas/homeCanvasPinning";
import { HomeTileSkeletonSlots } from "../HomeTileSkeleton";
import { HomeTile } from "./HomeTile";
import type { HomeTileArrange } from "./HomeTileArrange";
import { LOADING, type HomeTileAction, type HomeWidgetReading } from "./reading";
import type { HomeBoardSources, HomeSharedReads } from "./reads/sources";

const LazyHomeCanvasBlockBody = lazy(() =>
  import("./HomeCanvasBlockBody").then((module) => ({ default: module.HomeCanvasBlockBody })),
);

interface CanvasProvenanceTarget {
  readonly mode: OctantMode;
  readonly projectId: ProjectId | null;
  readonly title: string;
}

type PinnedCanvasBlockState =
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      readonly block: CanvasBlock;
      readonly allBlocks: ReadonlyArray<CanvasBlock>;
      readonly designSystem?: CanvasDesignSystem;
      readonly target: CanvasProvenanceTarget;
    }
  | {
      readonly status: "unavailable" | "failed";
      readonly sentence: string;
      readonly target?: CanvasProvenanceTarget;
    };

function resolvePinnedCanvasBlock(
  outcome: CanvasGetOutcome,
  widget: HomeCustomCanvasBlockWidget,
): PinnedCanvasBlockState {
  if (outcome.kind === "unauthorized") {
    return { status: "unavailable", sentence: "This Canvas is not authorized in this window." };
  }
  if (outcome.kind === "unavailable") {
    return { status: "unavailable", sentence: "This Canvas is no longer available." };
  }
  const gate = decodeCanvasForRender(outcome.version.definition);
  if (!gate.ok) {
    return { status: "failed", sentence: "This Canvas block could not be shown." };
  }
  const { definition } = gate;
  const target: CanvasProvenanceTarget = {
    mode: definition.provenance.mode,
    projectId: definition.provenance.projectId,
    title: definition.title,
  };
  const block = definition.blocks.find(
    (candidate) => String(candidate.blockId) === String(widget.blockId),
  );
  if (block === undefined) {
    return {
      status: "unavailable",
      sentence: "This Canvas block is no longer in the Canvas.",
      target,
    };
  }
  if (!isHomePinnableCanvasBlock(block)) {
    return {
      status: "unavailable",
      sentence: "This Canvas block cannot be shown on Home.",
      target,
    };
  }
  return {
    status: "ready",
    block,
    allBlocks: definition.blocks,
    ...(definition.designSystem === undefined ? {} : { designSystem: definition.designSystem }),
    target,
  };
}

/**
 * A Home tile that reads one pinned Canvas block read-only through the
 * window's authorized Canvas client. Never executes prototype scripts or
 * actions, never changes tile geometry, and never draws a failure as empty.
 */
export function HomeCanvasBlockTile(props: {
  readonly widget: HomeCustomCanvasBlockWidget;
  readonly size: HomeWidgetSize;
  readonly arrange: HomeTileArrange | undefined;
  readonly sources: HomeBoardSources;
  readonly shared: HomeSharedReads;
}) {
  const { widget } = props;
  const loadDocument = props.shared.canvasDocument;
  const [state, setState] = useState<PinnedCanvasBlockState>(() =>
    loadDocument === undefined
      ? { status: "unavailable", sentence: "Canvases are unavailable in this window." }
      : { status: "loading" },
  );

  useEffect(() => {
    if (loadDocument === undefined) {
      setState({ status: "unavailable", sentence: "Canvases are unavailable in this window." });
      return;
    }
    let active = true;
    void loadDocument(widget.canvasId).then(
      (outcome) => {
        if (!active) return;
        setState(resolvePinnedCanvasBlock(outcome, widget));
      },
      () => {
        if (!active) return;
        setState({ status: "failed", sentence: "Octant could not read this Canvas." });
      },
    );
    return () => {
      active = false;
    };
  }, [loadDocument, widget]);

  const onOpenCanvas = props.sources.canvas?.onOpenCanvas;
  const target = state.status === "loading" ? undefined : state.target;
  const openAction: HomeTileAction | undefined =
    onOpenCanvas === undefined || target === undefined
      ? undefined
      : {
          label: "Open Canvas",
          onSelect: () =>
            onOpenCanvas({
              canvasId: widget.canvasId,
              mode: target.mode,
              projectId: target.projectId,
              title: target.title,
            }),
        };

  const reading: HomeWidgetReading =
    state.status === "loading"
      ? LOADING
      : state.status === "ready"
        ? { status: "ready", rows: [] }
        : {
            status: state.status,
            sentence: state.sentence,
            ...(openAction === undefined ? {} : { action: openAction }),
          };

  const body =
    state.status !== "ready" ? undefined : (
      <Suspense fallback={<HomeTileSkeletonSlots size={props.size} />}>
        <LazyHomeCanvasBlockBody
          allBlocks={state.allBlocks}
          block={state.block}
          {...(state.designSystem === undefined ? {} : { designSystem: state.designSystem })}
        />
      </Suspense>
    );

  return (
    <HomeTile
      arrange={props.arrange}
      body={body}
      emptySentence=""
      glyph={widget.icon ?? "pin"}
      id={widget.id}
      name={widget.title}
      reading={reading}
      seeAll={
        openAction === undefined ? undefined : { label: "Open", onSelect: openAction.onSelect }
      }
      size={props.size}
    />
  );
}
