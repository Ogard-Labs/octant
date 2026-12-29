import type { FirstRunOnboardingStatus } from "@octant/contracts/shell";
import { memo, useEffect, useRef, useSyncExternalStore } from "react";
import { lazyOr } from "../lib/lazyOr";
import {
  closeGuidedTour,
  isGuidedTourOpen,
  markGuidedTourDue,
  openGuidedTour,
  readGuidedTourRecord,
  subscribeGuidedTour,
} from "./guidedTourState";

// Seen once per install, so the card stays out of the first bundle; the offer
// above it is all the window needs at start.
const GuidedTourSurface = lazyOr<object>(
  async () => (await import("./GuidedTourSurface")).GuidedTourSurface,
  () => null,
);

export interface GuidedTourProps {
  /** Host state. `undefined` until it arrives, which keeps the tour away. */
  readonly firstRunStatus: FirstRunOnboardingStatus | undefined;
  /**
   * Another modal surface owns the window (Settings, a dialog, Zen). The tour
   * neither starts automatically nor stays open over it.
   */
  readonly blocked: boolean;
  /**
   * A background surface (such as a thread waiting for an answer) should defer
   * the automatic first-run offer without blocking an explicit "Take the tour".
   */
  readonly offerBlocked?: boolean;
  /**
   * Given while Settings is what blocks. Take the tour stands in the account
   * menu beside Settings, so choosing it there leaves Settings first: the tour
   * points at controls Settings covers.
   */
  readonly onLeaveSettings?: () => void;
}

/** How often a tour that is owed checks whether the window has gone quiet. */
const OFFER_CHECK_MS = 400;

/**
 * The first-start tour. It is offered once, after first-run setup has been
 * completed in this installation and nothing else needs the person; the menu
 * opens it again any time. The offer is withheld, not skipped, while a dialog,
 * Settings or a waiting thread is up: it comes when the window is quiet.
 */
export const GuidedTour = memo(function GuidedTour(props: GuidedTourProps) {
  const open = useSyncExternalStore(subscribeGuidedTour, isGuidedTourOpen);
  const { firstRunStatus, blocked, offerBlocked = false } = props;

  useEffect(() => {
    if (firstRunStatus === "pending") markGuidedTourDue();
  }, [firstRunStatus]);

  // Skip keeps the link on New thread, even across mode changes.
  const owed = firstRunStatus === "completed" && readGuidedTourRecord() === "due";
  useEffect(() => {
    if (!owed || open || blocked || offerBlocked) return;
    let live = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    // The steps and their words are wanted once per install, when a tour is
    // owed, so they load then and stay out of the first bundle with the card.
    void (async () => {
      let steps: typeof import("./guidedTourSteps");
      try {
        steps = await import("./guidedTourSteps");
      } catch {
        return;
      }
      if (!live) return;
      const offer = () => {
        if (readGuidedTourRecord() !== "due") return;
        if (steps.surfaceShowing(steps.ANSWER_SURFACES)) return;
        if (steps.resolveSteps().length === 0) return;
        openGuidedTour();
      };
      offer();
      timer = setInterval(offer, OFFER_CHECK_MS);
    })();
    return () => {
      live = false;
      if (timer !== undefined) clearInterval(timer);
    };
  }, [blocked, offerBlocked, open, owed]);

  // A surface that covers the window takes it over the tour. A tour the person
  // started with Settings already open is the other way round: Settings goes.
  const wasOpen = useRef(false);
  const leaveSettings = useRef(props.onLeaveSettings);
  leaveSettings.current = props.onLeaveSettings;
  useEffect(() => {
    const starting = open && !wasOpen.current;
    wasOpen.current = open;
    if (!open || !blocked) return;
    if (starting && leaveSettings.current !== undefined) leaveSettings.current();
    else closeGuidedTour();
  }, [blocked, open]);

  return open && !blocked ? <GuidedTourSurface /> : null;
});
