import "../../styles/thread-move-computer.css";
import { type MovedThreadReference, VisitorThreadMode } from "@octant/contracts";
import { HostTower, Share2 } from "../../ui/icons";
import { lazy, Suspense, useState } from "react";
import {
  getInjectedHostBridge,
  hubAdministrationOf,
  type HubAdministrationBridge,
} from "../../shell/hostBridge";
import { OctantBadge } from "../../ui/base/OctantBadge";
import { OctantButton } from "../../ui/base/OctantButton";
import { PersonalMoveControls } from "./PersonalMoveControls";
import type { PersonalMoveControl } from "./usePersonalMove";
import { EnvironmentTile } from "../EnvironmentGroup";

export interface ThreadMoveComputerCardProps {
  readonly thread: MovedThreadReference;
  readonly transfer?: PersonalMoveControl | undefined;
  readonly threadTitle: string;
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

// Loaded only when a person opens it (hub-and-spokes.md, Visitor links).
const VisitorShareDialog = lazy(() => import("../../host/VisitorShareDialog"));

/** What a thread's Environment needs to show its Computer card, beyond the thread itself. */
export type ThreadMoveEnvironment = Omit<ThreadMoveComputerCardProps, "thread" | "threadTitle">;

/**
 * The Computer card at the top of a thread's Environment: where the thread
 * runs, and Share with visitor for threads on this computer in the desktop app.
 */
export function ThreadMoveComputerCard(props: ThreadMoveComputerCardProps) {
  const [sharing, setSharing] = useState(false);
  const hubRequest = props.isThisComputer
    ? (props.hubRequest ?? hubAdministrationOf(getInjectedHostBridge())?.hubAdministrationRequest)
    : undefined;
  const canShare =
    hubRequest !== undefined &&
    (VisitorThreadMode.literals as ReadonlyArray<string>).includes(props.thread.mode);

  return (
    <>
      <div aria-label="Computer" className="environment-move" role="group">
        <div className="environment-move__row environment-move__row--host">
          <EnvironmentTile icon={HostTower} />
          <span className="environment-move__name" title={props.hostName}>
            {props.hostName}
          </span>
          {props.isThisComputer && props.hostName !== "This computer" ? (
            <OctantBadge variant="secondary">This computer</OctantBadge>
          ) : null}
        </div>
        {props.isThisComputer && props.thread.mode !== "work" && props.transfer ? (
          <PersonalMoveControls mode={props.thread.mode} transfer={props.transfer} />
        ) : null}
        {!canShare ? null : (
          <OctantButton
            className="environment-move__row window-no-drag"
            onClick={() => setSharing(true)}
            type="button"
            variant="bare"
          >
            <EnvironmentTile icon={Share2} />
            <span className="environment-move__name">Share with visitor…</span>
          </OctantButton>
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
