import type { HomeCustomReadWidget } from "@octant/contracts/home-widgets";
import type { HomeCardCustomization, HomeSections } from "@octant/contracts/shell";
import { DEFAULT_HOME_ACTIVITY } from "@octant/domain/activity-range-policy";
import { deleteCustomHomeWidget, hideHomeSection, resetHomeSections } from "@octant/domain";
import { addHomeSection, homeSectionsOf, saveCustomHomeWidget } from "@octant/domain/home-sections";
import { useEffect, useRef, useState } from "react";
import { offerUndo } from "../app/threadRestUndoStore";
import { useMinuteTick } from "../polling/useMinuteTick";
import { Surface, SurfaceHeader } from "../surface/SurfaceHeader";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { Plus, SlidersHorizontal, SquarePen } from "../ui/icons";
import { ActivityTimeframeField } from "./CodeHomeActivity";
import { homeDetail, homeGreeting, type HomeThreadCounts } from "./homeCounts";
import { waitingRequestCount } from "./homeOutline";
import { HomeSectionsView, type HomeArranging } from "./sections/HomeSectionsView";
import { HomeWidgetGallery } from "./sections/HomeWidgetGallery";
import type { HomeReadSources } from "./sections/reads/sources";
import { HomeScenery } from "../theme/Scenery";

export interface HomePageProps {
  readonly sources: HomeReadSources;
  /** The person's Home choices: the sections, their order and the activity timeframe. */
  readonly customization: HomeCardCustomization;
  readonly onCustomizationChange: (next: HomeCardCustomization) => void;
  /** The rail's own counts, so the two never disagree. */
  readonly counts: HomeThreadCounts;
  /** Starts a thread, as the sidebar's New thread does. */
  readonly onNewThread: () => void;
  /** The person's name from their profile, which the greeting takes the first of. */
  readonly displayName?: string | undefined;
}

function sameSections(left: HomeSections, right: HomeSections): boolean {
  return (
    left.length === right.length &&
    left.every(
      (section, index) =>
        section.id === right[index]?.id &&
        section.column === right[index]?.column &&
        section.width === right[index]?.width,
    )
  );
}

/**
 * Home is one page, the same in every mode and Project: a greeting over what
 * the window counts, then what needs the person, what works and what
 * finished, with the plan's limits and the week's numbers beside them. It is
 * read, not written in: New thread opens the page to write on. Customize
 * arranges that same page rather than another view of it.
 */
export function HomePage(props: HomePageProps) {
  // The sections as they stood when the page opened, and then as the person
  // arranges them. New readings change the contents and leave the order alone.
  const [sections, setSections] = useState(() => homeSectionsOf(props.customization));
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
  const arrange = (next: HomeSections) => {
    if (next === sections) return;
    setSections(next);
    change({ ...choices, sections: next });
  };
  const add = (widget: Parameters<typeof addHomeSection>[1]) => {
    const added = addHomeSection(sections, widget);
    if (added.status === "added") arrange(added.sections);
  };
  const createCustomWidget = (widget: HomeCustomReadWidget) => {
    const result = saveCustomHomeWidget({ ...choices, sections }, widget);
    setSections(homeSectionsOf(result.customization));
    change(result.customization);
    return { placed: result.placed };
  };
  const [arranging, setArranging] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [updatedAt, setUpdatedAt] = useState<number | undefined>(undefined);
  // What the page still shows after a refresh that failed is from before it,
  // whatever else that refresh did bring in. A fetch that fails brings in no
  // new time, so what it leaves is as old as the page already says.
  const [updatedBefore, setUpdatedBefore] = useState<number | undefined>(undefined);
  const [fetchFailed, setFetchFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [stale, setStale] = useState(false);
  const refresh = () => {
    setRefreshing(true);
    if (!stale) setUpdatedBefore(updatedAt);
    setGeneration((count) => count + 1);
    props.sources.board.reread();
  };
  const now = useMinuteTick().getTime();
  // Opened by the chord in a composer, focus sat in the workspace this page
  // hides and fell to the body: Tab started again at the window's top and a
  // screen reader heard nothing of the page. The title takes it then; focus
  // anywhere still shown (the rail's Home) stays.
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
  const reset = resetHomeSections(choices);
  const resetTo = homeSectionsOf(reset);
  const activity = choices.activity ?? DEFAULT_HOME_ACTIVITY;
  const { needsYou } = props.sources;
  const requests = waitingRequestCount(needsYou?.shared, needsYou);
  const arrangingSections: HomeArranging = {
    onArrange: arrange,
    addRef,
    activitySource:
      props.sources.activity === undefined
        ? undefined
        : {
            value: activity.source,
            onChange: (source) => change({ ...choices, activity: { ...activity, source } }),
          },
  };
  const page = (
    <Surface
      ariaLabel="Home"
      className="home-page"
      foot={arranging ? "Home shows a section when it has something in it." : undefined}
      header={
        arranging ? (
          <>
            <SurfaceHeader
              actions={
                <>
                  {sameSections(sections, resetTo) ? null : (
                    <OctantButton
                      onClick={() => {
                        // Reset leaves the header with the order it undid.
                        doneRef.current?.focus({ preventScroll: true });
                        const before = { ...choices, sections };
                        setSections(resetTo);
                        change(reset);
                        offerUndo({
                          title: "Home reset",
                          detail: "The sections are back to how Octant starts.",
                          undo: () => {
                            setSections(before.sections);
                            change(before);
                          },
                        });
                      }}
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
                    type="button"
                    variant="secondary"
                  >
                    <Plus aria-hidden="true" size={16} />
                    Add a widget
                  </OctantButton>
                  <OctantButton
                    onClick={() => switchArranging(false)}
                    ref={doneRef}
                    type="button"
                    variant="secondary"
                  >
                    Done
                  </OctantButton>
                </>
              }
              title="Customize Home"
              titleRef={titleRef}
            />
            <OctantDialogPresence>
              {galleryOpen ? (
                <HomeWidgetGallery
                  customWidgets={choices.customWidgets ?? []}
                  onAdd={(widget) => add({ id: widget.id, read: widget.declaration.read })}
                  onAddCustomWidget={(widget) =>
                    add({ id: widget.id, read: widget.kind === "read" ? widget.read : undefined })
                  }
                  onClose={closeGallery}
                  onCreateCustomWidget={createCustomWidget}
                  onDeleteCustomWidget={(id) => {
                    setSections((current) => hideHomeSection(current, id));
                    change(deleteCustomHomeWidget({ ...choices, sections }, id));
                  }}
                  placed={new Set(sections.map(({ id }) => id))}
                />
              ) : null}
            </OctantDialogPresence>
          </>
        ) : (
          <SurfaceHeader
            actions={
              <>
                <OctantIconButton
                  label="Customize Home"
                  onClick={() => switchArranging(true)}
                  ref={customizeRef}
                  type="button"
                >
                  <SlidersHorizontal aria-hidden="true" size={16} />
                </OctantIconButton>
                <OctantButton onClick={props.onNewThread} type="button" variant="secondary">
                  <SquarePen aria-hidden="true" size={16} />
                  <span>New thread</span>
                </OctantButton>
              </>
            }
            detail={homeDetail(now, props.counts, requests)}
            refresh={{
              label: "Refresh Home",
              updatedAt: stale && !fetchFailed ? updatedBefore : updatedAt,
              busy: refreshing,
              failed: stale,
              onRefresh: refresh,
            }}
            title={homeGreeting(now, props.displayName)}
            titleRef={titleRef}
          />
        )
      }
      measure="list"
    >
      <HomeSectionsView
        arranging={arranging ? arrangingSections : undefined}
        counts={props.counts}
        {...(choices.customWidgets === undefined ? {} : { customWidgets: choices.customWidgets })}
        generation={generation}
        onAnswered={(at) => {
          setRefreshing(false);
          setFetchFailed(at === undefined);
          if (at !== undefined) setUpdatedAt(at);
        }}
        onStale={setStale}
        onRefresh={refresh}
        sections={sections}
        sources={props.sources}
        timeframe={
          props.sources.activity === undefined ? undefined : (
            <ActivityTimeframeField customization={choices} onCustomizationChange={change} />
          )
        }
      />
    </Surface>
  );
  return (
    <>
      <HomeScenery />
      {page}
    </>
  );
}
