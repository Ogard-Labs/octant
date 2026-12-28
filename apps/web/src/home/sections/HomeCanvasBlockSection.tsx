import type { CanvasGetOutcome } from "@octant/contracts";
import type { CanvasBlock, CanvasDesignSystem } from "@octant/contracts/canvas";
import type { HomeCustomCanvasBlockWidget } from "@octant/contracts/home-widgets";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectId } from "@octant/contracts/projects";
import { lazy, Suspense, useEffect, useState } from "react";
import { decodeCanvasForRender } from "../../canvas/canvasRuntime";
import { isHomePinnableCanvasBlock } from "../../canvas/homeCanvasPinning";
import { HomeRowsSkeleton } from "../HomeRowsSkeleton";
import { HomeNote, HomeSection } from "./HomeSection";
import type { HomeSectionArrange } from "./HomeSectionArrange";
import { LOADING, type HomeAction, type HomeWidgetReading } from "./reading";
import type { HomeReadSources, HomeSharedReads } from "./reads/sources";

const LazyHomeCanvasBlockBody = lazy(() =>
  import("./HomeCanvasBlockBody").then((module) => ({ default: module.HomeCanvasBlockBody })),
);

interface CanvasProvenanceTarget {
  readonly mode: ThreadRoute;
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
    return { status: "unavailable", sentence: "This artifact is not authorized in this window." };
  }
  if (outcome.kind === "unavailable") {
    return { status: "unavailable", sentence: "This artifact is no longer available." };
  }
  const gate = decodeCanvasForRender(outcome.version.definition);
  if (!gate.ok) {
    return { status: "failed", sentence: "This artifact block could not be shown." };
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
      sentence: "This artifact block is no longer in the artifact.",
      target,
    };
  }
  if (!isHomePinnableCanvasBlock(block)) {
    return {
      status: "unavailable",
      sentence: "This artifact block cannot be shown on Home.",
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
 * A section that reads one pinned Canvas block read-only through the window's
 * authorized Canvas client. It never executes prototype scripts or actions. A
 * block that cannot be shown says why in one line with one button, and where
 * there is no button to give (its Canvas is gone), Customize says so instead.
 */
export function HomeCanvasBlockSection(props: {
  readonly widget: HomeCustomCanvasBlockWidget;
  readonly arrange: HomeSectionArrange | undefined;
  /** Makes Home read again: what Try again does. */
  readonly onRefresh: () => void;
  readonly sources: HomeReadSources;
  readonly shared: HomeSharedReads;
}) {
  const { widget } = props;
  const loadDocument = props.shared.canvasDocument;
  const [state, setState] = useState<PinnedCanvasBlockState>(() =>
    loadDocument === undefined
      ? { status: "unavailable", sentence: "Artifacts are unavailable in this window." }
      : { status: "loading" },
  );

  useEffect(() => {
    if (loadDocument === undefined) {
      setState({ status: "unavailable", sentence: "Artifacts are unavailable in this window." });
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
        setState({ status: "failed", sentence: "Octant could not read this artifact." });
      },
    );
    return () => {
      active = false;
    };
  }, [loadDocument, widget]);

  const onOpenCanvas = props.sources.canvas?.onOpenCanvas;
  const target = state.status === "loading" ? undefined : state.target;
  const openAction: HomeAction | undefined =
    onOpenCanvas === undefined || target === undefined
      ? undefined
      : {
          label: "Open artifact",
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
      <Suspense fallback={<HomeRowsSkeleton rows={3} />}>
        <LazyHomeCanvasBlockBody
          allBlocks={state.allBlocks}
          block={state.block}
          {...(state.designSystem === undefined ? {} : { designSystem: state.designSystem })}
        />
      </Suspense>
    );

  if (props.arrange === undefined) {
    if (reading.status === "loading") return null;
    if (reading.status !== "ready") {
      const action =
        reading.action ??
        (reading.status === "failed"
          ? { label: "Try again", onSelect: props.onRefresh }
          : undefined);
      return action === undefined ? null : (
        <HomeNote action={action} sentence={`${widget.title}: ${reading.sentence}`} />
      );
    }
  }
  return (
    <HomeSection
      arrange={props.arrange}
      body={body}
      emptySentence=""
      id={widget.id}
      name={widget.title}
      reading={reading}
      seeAll={
        openAction === undefined ? undefined : { label: "Open", onSelect: openAction.onSelect }
      }
    />
  );
}
