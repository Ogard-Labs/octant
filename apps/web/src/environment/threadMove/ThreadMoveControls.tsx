import "../../styles/thread-move-computer.css";
import { type MovedThreadReference, ThreadRoute } from "@octant/contracts";
import { Share2 } from "../../ui/icons";
import { lazy, Suspense, useState, type Ref } from "react";
import {
  getInjectedHostBridge,
  hubAdministrationOf,
  type HubAdministrationBridge,
} from "../../shell/hostBridge";
import { PersonalMoveControls } from "./PersonalMoveControls";
import type { PersonalMoveControl } from "./usePersonalMove";
import { EnvironmentRow } from "../EnvironmentGroup";

/** Where a thread runs and what can move it, beyond the thread itself. */
export interface ThreadMoveEnvironment {
  readonly transfer?: PersonalMoveControl | undefined;
  readonly onReviewMove?: (() => void) | undefined;
  /** The name of the host the thread runs on, as the window lists it. */
  readonly hostName: string;
  /** Whether that host is the computer this window runs on. */
  readonly isThisComputer: boolean;
  /**
   * The loopback hub administration Share with visitor asks; by default the
   * desktop's own when this thread runs on this computer. Read here rather than
   * passed down, so the main chunk carries none of it.
   */
  readonly hubRequest?: HubAdministrationBridge["hubAdministrationRequest"];
}

export interface ThreadMoveControlsProps extends ThreadMoveEnvironment {
  readonly thread: MovedThreadReference;
  readonly threadTitle: string;
  /** The group itself, which takes the keyboard when the move is asked for from outside. */
  readonly controlsRef?: Ref<HTMLDivElement>;
}

// Loaded only when a person opens it (hub-and-spokes.md, Visitor links).
const VisitorShareDialog = lazy(() => import("../../host/VisitorShareDialog"));

/**
 * A move that waits on something the person must see: it holds the thread, or
 * its outcome is unknown. The composer's notice sends them to Environment, so
 * the rows these controls are folded under open for it.
 */
export function moveNeedsAttention(transfer: PersonalMoveControl | undefined): boolean {
  const status = transfer?.result?.status;
  return transfer?.uncertain === true || status === "pending" || status === "complete";
}

/** The hub administration Share with visitor asks, where this thread can be shared at all. */
function sharingHub(
  environment: ThreadMoveEnvironment,
  mode: MovedThreadReference["mode"],
): HubAdministrationBridge["hubAdministrationRequest"] | undefined {
  if (
    !environment.isThisComputer ||
    !(ThreadRoute.literals as ReadonlyArray<string>).includes(mode)
  ) {
    return undefined;
  }
  return (
    environment.hubRequest ?? hubAdministrationOf(getInjectedHostBridge())?.hubAdministrationRequest
  );
}

/** Whether {@link ThreadMoveControls} has anything to draw, so no row opens to nothing. */
export function offersThreadMove(
  environment: ThreadMoveEnvironment,
  mode: MovedThreadReference["mode"],
): boolean {
  if (sharingHub(environment, mode) !== undefined) return true;
  const { transfer } = environment;
  if (!environment.isThisComputer || transfer === undefined) return false;
  const { result } = transfer;
  return (
    transfer.preparingPrompt === true ||
    transfer.uncertain === true ||
    (result !== undefined && (result.status !== "available" || result.computers.length > 0))
  );
}

/**
 * Moving the thread to another of the person's computers, and Share with
 * visitor for a thread on this computer in the desktop app. They are the rare
 * things about a place, so they close the folder row's fold.
 */
export function ThreadMoveControls(props: ThreadMoveControlsProps) {
  const [sharing, setSharing] = useState(false);
  const hubRequest = sharingHub(props, props.thread.mode);

  return (
    <>
      <div
        aria-label="Move and share"
        className="environment-move"
        ref={props.controlsRef}
        role="group"
        tabIndex={-1}
      >
        {props.isThisComputer && props.transfer && !props.transfer.inline ? (
          <PersonalMoveControls mode={props.thread.mode} transfer={props.transfer} />
        ) : null}
        {hubRequest === undefined ? null : (
          <EnvironmentRow
            icon={Share2}
            label="Share with visitor…"
            onClick={() => setSharing(true)}
          />
        )}
      </div>
      {!sharing || hubRequest === undefined ? null : (
        <Suspense fallback={null}>
          <VisitorShareDialog
            mode={props.thread.mode}
            onClose={() => setSharing(false)}
            request={hubRequest}
            threadId={props.thread.threadId}
            title={props.threadTitle}
          />
        </Suspense>
      )}
    </>
  );
}
