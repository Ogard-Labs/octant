import type { HomeCardCustomization } from "@octant/contracts/shell";
import type { OctantMode } from "@octant/contracts/modes";
import { homeBoardOf } from "@octant/domain/home-board";
import { useEffect, useRef, useState } from "react";
import { useMinuteTick } from "../polling/useMinuteTick";
import { IconButton } from "../shell/IconButton";
import type { CodeHomeActivitySource } from "../shell/HomeStart";
import { Surface, SurfaceHeader } from "../surface/SurfaceHeader";
import { RefreshCw } from "../ui/icons";
import { HomeBoard } from "./board/HomeBoard";
import type { HomeBoardSources } from "./board/reads/sources";
import { ActivityTimeframeField, CodeHomeActivity } from "./CodeHomeActivity";
import { homeDateLabel } from "./homeDate";
import type { HomeThreadCounts } from "./HomeStatusLine";

export interface HomePageProps {
  readonly mode: OctantMode;
  readonly sources: HomeBoardSources;
  /** The person's Home choices: the board, and in Code the activity panel's. */
  readonly customization: HomeCardCustomization;
  readonly onCustomizationChange: (next: HomeCardCustomization) => void;
  /** Whether this window can continue a handover, which decides Octant's default board. */
  readonly continuesHandovers: boolean;
  /** The counts New thread's foot line shows, so the two never disagree. */
  readonly counts: HomeThreadCounts;
  /** Whether the status line says how many pull requests are open: GitHub is on. */
  readonly pullRequestsPart: boolean;
  /** The activity panel's read and navigation, in Code only. */
  readonly codeActivity?: CodeHomeActivitySource | undefined;
  /**
   * Back to the workspace Home covers, where New thread's unsent text still
   * is; focus goes back there too.
   */
  readonly onClose: () => void;
}

/**
 * Home: what waits on the person and what is working, as a board of fixed
 * tiles on a page of its own. It starts nothing itself; a row that starts
 * work hands it to New thread, and Back returns to the workspace under it.
 */
export function HomePage(props: HomePageProps) {
  const { mode } = props;
  // The board as it stood when the page opened. A read that answers, or a
  // plugin that turns out to be off, changes what a tile says and never which
  // tiles there are: the page moved under the pointer when a tile left.
  const [placements] = useState(() =>
    homeBoardOf(props.customization, { continuesHandovers: props.continuesHandovers }),
  );
  const [generation, setGeneration] = useState(0);
  const [updatedAt, setUpdatedAt] = useState<number | undefined>(undefined);
  useMinuteTick();
  const now = Date.now();
  const detail =
    updatedAt === undefined
      ? homeDateLabel(now)
      : `${homeDateLabel(now)} · Updated ${updatedAgo(updatedAt, now)}`;
  const codeActivity = mode === "code" ? props.codeActivity : undefined;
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
  return (
    <Surface
      ariaLabel="Home"
      className="home-page"
      header={
        <SurfaceHeader
          actions={
            <>
              {codeActivity === undefined ? null : (
                <ActivityTimeframeField
                  customization={props.customization}
                  onCustomizationChange={props.onCustomizationChange}
                />
              )}
              <IconButton
                icon={RefreshCw}
                label="Refresh Home"
                onClick={() => setGeneration((count) => count + 1)}
                type="button"
              />
            </>
          }
          detail={detail}
          onBack={props.onClose}
          title="Home"
          titleRef={titleRef}
        />
      }
      measure="wide"
    >
      <HomeBoard
        counts={props.counts}
        generation={generation}
        onAnswered={setUpdatedAt}
        placements={placements}
        pullRequestsPart={props.pullRequestsPart}
        sources={props.sources}
      />
      {codeActivity === undefined ? null : (
        <CodeHomeActivity
          customization={props.customization}
          onCustomizationChange={props.onCustomizationChange}
          onOpenThread={codeActivity.openThread}
          {...(codeActivity.openExternal === undefined
            ? {}
            : { onOpenExternal: codeActivity.openExternal })}
          read={codeActivity.read}
          refreshCount={generation}
          timeframeInPageHeader
        />
      )}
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
