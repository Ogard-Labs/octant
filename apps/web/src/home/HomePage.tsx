import type { HomeCustomReadWidget, HomeCustomWidget } from "@octant/contracts/home-widgets";
import type { HomeBoardPlacements, HomeCardCustomization } from "@octant/contracts/shell";
import { DEFAULT_HOME_ACTIVITY } from "@octant/domain/activity-range-policy";
import {
  addHomeWidget,
  deleteCustomHomeWidget,
  moveHomeWidget,
  removeHomeWidget,
  resetHomeBoard,
  resizeHomeWidget,
  saveCustomHomeWidget,
} from "@octant/domain/home-board";
import { useEffect, useRef, useState } from "react";
import { useMinuteTick } from "../polling/useMinuteTick";
import { IconButton } from "../shell/IconButton";
import { Surface, SurfaceHeader } from "../surface/SurfaceHeader";
import { OctantButton } from "../ui/base/OctantButton";
import { Plus, RefreshCw, SlidersHorizontal, SquarePen } from "../ui/icons";
import { HomeBoard, homeWidgetName, type HomeBoardArranging } from "./board/HomeBoard";
import { HomeWidgetGallery } from "./board/HomeWidgetGallery";
import type { HomeBoardSources } from "./board/reads/sources";
import { ActivityTimeframeField } from "./CodeHomeActivity";
import { homeBoardLayout } from "./homeBoardOutline";
import { homeDateLabel } from "./homeDate";
import type { HomeThreadCounts } from "./HomeStatusLine";

export interface HomePageProps {
  readonly sources: HomeBoardSources;
  /** The person's Home choices: the board and its timeframe. */
  readonly customization: HomeCardCustomization;
  readonly onCustomizationChange: (next: HomeCardCustomization) => void;
  readonly onNewThread?: () => void;
  /** The counts New thread's foot line shows, so the two never disagree. */
  readonly counts: HomeThreadCounts;
  /** Whether the status line says how many pull requests are open: GitHub is on. */
  readonly pullRequestsPart: boolean;
  /**
   * Back to the workspace Home covers, where New thread's unsent text still
   * is. Home draws no Back of its own: it is the top of the app, left by the
   * rail or the sidebar, and an arrow there pointed nowhere a person had come from.
   */
  readonly onClose: () => void;
}

/**
 * Home leads with decisions and work until the person arranges a board.
 * New thread hands off to the same draft flow as the sidebar.
 */
export function HomePage(props: HomePageProps) {
  const boardWindow = {};
  // The board as it stood when the page opened, and then as the person
  // arranges it. A read that answers, or a plugin that turns out to be off,
  // changes what a tile says and never which tiles there are: the page moved
  // under the pointer when a tile left.
  const [layout, setLayout] = useState(() => homeBoardLayout(props.customization));
  const { placements } = layout;
  // The choices each change starts from: the person's own last change until
  // the settings bring it back. Two quick changes both started from the
  // settings before the first came back, and the second undid the first.
  const [choices, setChoices] = useState(props.customization);
  const [seenChoices, setSeenChoices] = useState(props.customization);
  if (seenChoices !== props.customization) {
    setSeenChoices(props.customization);
    setChoices(props.customization);
  }
  const change = (next: HomeCardCustomization) => {
    setChoices(next);
    props.onCustomizationChange(next);
  };
  const arrange = (next: HomeBoardPlacements) => {
    if (next === placements) return;
    setLayout({ placements: next, overview: false });
    change({ ...choices, board: next });
  };
  const customWidgets = choices.customWidgets ?? [];
  const createCustomWidget = (widget: HomeCustomReadWidget) => {
    const result = saveCustomHomeWidget(
      {
        ...choices,
        ...(choices.board === undefined || choices.board === null ? {} : { board: placements }),
      },
      boardWindow,
      widget,
    );
    if (result.placed) {
      setLayout(homeBoardLayout(result.customization));
    }
    change(result.customization);
    return { placed: result.placed };
  };
  const addCustomWidget = (widget: HomeCustomWidget) => {
    const added = addHomeWidget(placements, {
      id: widget.id,
      defaultSize: widget.defaultSize,
    });
    if (added.status === "added") arrange(added.board);
  };
  const deleteCustomWidget = (id: string) => {
    const nextChoices = deleteCustomHomeWidget(
      {
        ...choices,
        ...(choices.board === undefined || choices.board === null ? {} : { board: placements }),
      },
      id,
    );
    setLayout((current) => ({ ...current, placements: removeHomeWidget(current.placements, id) }));
    change(nextChoices);
  };
  const [arranging, setArranging] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [updatedAt, setUpdatedAt] = useState<number | undefined>(undefined);
  useMinuteTick();
  const now = Date.now();
  const detail =
    updatedAt === undefined
      ? homeDateLabel(now)
      : `${homeDateLabel(now)} · Updated ${updatedAgo(updatedAt, now)}`;
  // Opened from New thread's foot or by the chord in its composer, focus sat
  // in the workspace this page hides and fell to the body: Tab started again
  // at the window's top and a screen reader heard nothing of the page. The
  // title takes it then; focus anywhere still shown (the rail's Home) stays.
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const focused = document.activeElement;
    if (focused === null || focused === document.body || focused.closest("[hidden]") !== null) {
      titleRef.current?.focus({ preventScroll: true });
    }
  }, []);
  // The control that switched the header over is gone with it, so focus goes
  // to the one that switches it back.
  const customizeRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const switched = useRef(false);
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    (arranging ? doneRef : customizeRef).current?.focus({ preventScroll: true });
  }, [arranging]);
  const switchArranging = (next: boolean) => {
    switched.current = true;
    setArranging(next);
    if (!next) setGalleryOpen(false);
  };
  const closeGallery = () => {
    setGalleryOpen(false);
    addRef.current?.focus({ preventScroll: true });
  };
  const activity = choices.activity ?? DEFAULT_HOME_ACTIVITY;
  const overview = !arranging && layout.overview;
  const timeframe =
    props.sources.activity === undefined ? undefined : (
      <ActivityTimeframeField
        customization={choices}
        onCustomizationChange={change}
        overview={overview}
      />
    );
  const arrangingBoard: HomeBoardArranging = {
    onMove: (id, toIndex) => arrange(moveHomeWidget(placements, id, toIndex)),
    onResize: (id, size) => arrange(resizeHomeWidget(placements, id, size)),
    onRemove: (id) => arrange(removeHomeWidget(placements, id)),
    addRef,
    activitySource:
      props.sources.activity === undefined
        ? undefined
        : {
            value: activity.source,
            onChange: (source) => change({ ...choices, activity: { ...activity, source } }),
          },
  };
  return (
    <Surface
      ariaLabel="Home"
      className={
        arranging
          ? "home-page home-page--arranging"
          : overview
            ? "home-page home-page--overview"
            : "home-page"
      }
      header={
        arranging ? (
          <>
            <SurfaceHeader
              actions={
                <>
                  {layout.overview ? null : (
                    <OctantButton
                      onClick={() => {
                        const reset = resetHomeBoard(choices);
                        setLayout(homeBoardLayout(reset));
                        change(reset);
                      }}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Reset
                    </OctantButton>
                  )}
                  <OctantButton
                    aria-expanded={galleryOpen}
                    onClick={() => (galleryOpen ? closeGallery() : setGalleryOpen(true))}
                    ref={addRef}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <Plus aria-hidden="true" size={16} />
                    Add a widget
                  </OctantButton>
                  <OctantButton
                    onClick={() => switchArranging(false)}
                    ref={doneRef}
                    size="sm"
                    type="button"
                  >
                    Done
                  </OctantButton>
                </>
              }
              detail="Drag widgets to reorder them or choose a size."
              title="Customize Home"
              titleRef={titleRef}
            />
            {galleryOpen ? (
              <HomeWidgetGallery
                customWidgets={customWidgets}
                nameOf={(widget) => homeWidgetName(widget, props.sources)}
                onAdd={(widget) => {
                  const added = addHomeWidget(placements, {
                    id: widget.id,
                    defaultSize: widget.declaration.defaultSize,
                  });
                  if (added.status === "added") arrange(added.board);
                }}
                onAddCustomWidget={addCustomWidget}
                onClose={closeGallery}
                onCreateCustomWidget={createCustomWidget}
                onDeleteCustomWidget={deleteCustomWidget}
                placed={new Map(placements.map(({ id, size }) => [id, size]))}
              />
            ) : null}
          </>
        ) : (
          <SurfaceHeader
            actions={
              <>
                {overview ? null : timeframe}
                <IconButton
                  icon={RefreshCw}
                  label="Refresh Home"
                  onClick={() => setGeneration((count) => count + 1)}
                  type="button"
                />
                <OctantButton
                  aria-label="Customize Home"
                  className="home-page__action home-page__customize window-no-drag"
                  onClick={() => switchArranging(true)}
                  ref={customizeRef}
                  title="Customize Home"
                  type="button"
                  variant={overview ? "ghost" : "outline"}
                >
                  <SlidersHorizontal aria-hidden="true" size={16} />
                  <span>Customize</span>
                </OctantButton>
                {props.onNewThread === undefined ? null : (
                  <OctantButton
                    aria-label="New thread"
                    className="home-page__action window-no-drag"
                    onClick={props.onNewThread}
                    title="New thread"
                    type="button"
                    variant="solid"
                  >
                    <SquarePen aria-hidden="true" size={16} />
                    <span>New thread</span>
                  </OctantButton>
                )}
              </>
            }
            detail={detail}
            title="Home"
            titleRef={titleRef}
          />
        )
      }
      measure="wide"
    >
      <HomeBoard
        arranging={arranging ? arrangingBoard : undefined}
        counts={props.counts}
        customWidgets={customWidgets}
        generation={generation}
        onAnswered={setUpdatedAt}
        onNewThread={props.onNewThread}
        overview={overview}
        overviewTimeframe={overview ? timeframe : undefined}
        placements={placements}
        pullRequestsPart={props.pullRequestsPart}
        sources={props.sources}
      />
    </Surface>
  );
}

/** "just now", "3 minutes ago", "2 hours ago", "4 days ago". */
function updatedAgo(at: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${String(minutes)} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  return `${String(days)} ${days === 1 ? "day" : "days"} ago`;
}
