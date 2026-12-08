import "../../styles/thread-move-computer.css";
import { OctantCollapsible } from "../../ui/base/OctantCollapsible";
import {
  ProjectId,
  type MovedThreadReference,
  type ThreadMoveDestination,
  type ThreadMoveDestinations,
  type ThreadMoveFailureReason,
  type ThreadMovePartKind,
  type ThreadMoveRequestId,
  type ThreadMoveSizes,
  type ThreadMoveThreadStatus,
  type ThreadMoveUnlockChallenge,
  type HandoverOutcome,
  VisitorThreadMode,
} from "@octant/contracts";
import { Schema } from "effect";
import type { DesktopOwnerUnlockPort } from "@octant/client-runtime";
import { ArrowRight, ChevronRight, Globe, Laptop, Server } from "../../ui/icons";
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  getInjectedHostBridge,
  hubAdministrationOf,
  type HubAdministrationBridge,
} from "../../shell/hostBridge";
import { OctantAlert } from "../../ui/base/OctantAlert";
import type { StatusTone } from "@octant/theme/status-presentation";
import { OctantBadge } from "../../ui/base/OctantBadge";
import { OctantStatusChip } from "../../ui/base/OctantStatusChip";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { OctantDialogPresence } from "../../ui/base/OctantDialogPresence";
import { OctantRadioGroup, OctantRadioGroupItem } from "../../ui/base/OctantRadioGroup";
import { OctantSelectField } from "../../ui/base/OctantSelect";
import { OctantSwitch } from "../../ui/base/OctantSwitch";
import { EnvironmentCard, EnvironmentTile } from "../EnvironmentGroup";
import type { ThreadMoveClient } from "./threadMoveClient";
import { percent } from "./threadMoveProgress";
import { partsLeftBehindSentence } from "./ThreadMoveTombstone";
import {
  BULK_PART_KINDS,
  estimateBasis,
  formatBytes,
  rowSize,
  sizeAndEstimate,
} from "./threadMoveSize";
import { useThreadMove } from "./useThreadMove";

export interface ThreadMoveComputerCardProps {
  readonly thread: MovedThreadReference;
  readonly threadTitle: string;
  /** The name of the host the thread runs on, as the window lists it. */
  readonly hostName: string;
  /** Whether that host is the computer this window runs on. */
  readonly isThisComputer: boolean;
  /**
   * The move routes; absent when the window shows another host's thread or
   * is not a local desktop window, which shows where the thread runs and no
   * move.
   */
  readonly client?: ThreadMoveClient;
  /** This Mac's unlock key; absent outside the desktop app. */
  readonly unlock?: Pick<DesktopOwnerUnlockPort, "ownerUnlockSign">;
  /** Opens Settings › Remote access › Hub, for a host that is in no hub. */
  readonly onOpenHubSettings?: () => void;
  /**
   * The loopback hub administration Share with visitor asks; by default the
   * desktop's own. Read only beside `client`, which is present only for a
   * thread on this computer in a local desktop window, so a visitor link is
   * asked of the computer that owns the thread. Read here rather than passed
   * down, so the main chunk carries none of it.
   */
  readonly hubRequest?: HubAdministrationBridge["hubAdministrationRequest"];
}

// Loaded only when a person opens it (hub-and-spokes.md, Visitor links).
const VisitorShareDialog = lazy(() => import("../../host/VisitorShareDialog"));

/** What a thread's Environment needs to show its Computer card, beyond the thread itself. */
export type ThreadMoveEnvironment = Omit<ThreadMoveComputerCardProps, "thread" | "threadTitle">;

/**
 * The Computer card at the top of a thread's Environment: where the thread
 * runs, and the one place a person moves it to another of their computers.
 * Canonical: docs/design/hub-and-spokes.md "Moving a thread: screens".
 */
export function ThreadMoveComputerCard(props: ThreadMoveComputerCardProps) {
  if (props.client === undefined) {
    return (
      <EnvironmentCard caption="Computer">
        <div className="environment-move__row environment-move__row--static">
          <EnvironmentTile icon={Laptop} />
          <span className="environment-move__name">{props.hostName}</span>
          {/* This computer's own name is "This computer": the badge would say it twice. */}
          {!props.isThisComputer || props.hostName !== "This computer" ? (
            <OctantBadge variant="secondary">
              {props.isThisComputer ? "This computer" : props.hostName}
            </OctantBadge>
          ) : null}
        </div>
      </EnvironmentCard>
    );
  }
  return <MovableComputerCard {...props} client={props.client} />;
}

function MovableComputerCard(props: ThreadMoveComputerCardProps & { client: ThreadMoveClient }) {
  const move = useThreadMove(props.client, props.thread);
  const [open, setOpen] = useState(false);
  const [chosenMember, setChosenMember] = useState<string | undefined>(undefined);
  const [chosenProject, setChosenProject] = useState<string | undefined>(undefined);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const canHandOver = props.thread.mode === "code";
  const [takeBackOffered, setTakeBackOffered] = useState(false);
  const [sharing, setSharing] = useState(false);
  const hubRequest =
    props.hubRequest ?? hubAdministrationOf(getInjectedHostBridge())?.hubAdministrationRequest;
  const contentId = useId();
  const status = move.status;
  const live = useLiveAnnouncement(status);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && move.destinations === undefined && !move.destinationsLoading) {
      move.loadDestinations();
    }
  };

  const destinations = useMemo(
    () =>
      [...(move.destinations?.destinations ?? [])].sort(
        (left, right) => Number(eligible(right)) - Number(eligible(left)),
      ),
    [move.destinations],
  );
  const member = destinations.find((entry) => String(entry.memberId) === chosenMember);
  const projectChoices = member === undefined ? [] : projectOptions(member);
  // One fitting Project is chosen for the person.
  const project =
    chosenProject ?? (projectChoices.length === 1 ? projectChoices[0]?.id : undefined);
  const ready = member !== undefined && eligible(member) && project !== undefined;

  const pill = computerPill(status);

  return (
    <>
      <EnvironmentCard caption="Computer">
        <div className="environment-move">
          <OctantButton
            aria-controls={contentId}
            aria-expanded={open}
            className="environment-move__row window-no-drag"
            onClick={toggle}
            type="button"
            variant="bare"
          >
            <EnvironmentTile icon={Laptop} />
            <span className="environment-move__name">{props.hostName}</span>
            {pill.label === props.hostName ? null : (
              <OctantStatusChip tone={pill.tone}>{pill.label}</OctantStatusChip>
            )}
            <ChevronRight aria-hidden="true" className="environment-group__chevron" size={14} />
          </OctantButton>
          {open ? (
            <div className="environment-move__content" id={contentId}>
              <MoveProgress
                client={props.client}
                onChanged={move.refresh}
                onTakeBackOffered={setTakeBackOffered}
                status={status}
                takeBackOffered={takeBackOffered}
                thread={props.thread}
              />
              {/* A thread that is moving, waiting for its turn, still
                  arriving here, or handed over is held, so it offers no
                  other move. */}
              {status?.sending !== undefined ||
              status?.waiting !== undefined ||
              status?.waitingForPhone !== undefined ||
              status?.arriving !== undefined ||
              status?.handedOver !== undefined ? null : (
                <DestinationPicker
                  mode={props.thread.mode}
                  chosenMember={chosenMember}
                  destinations={destinations}
                  loading={move.destinationsLoading}
                  failed={move.destinationsFailed}
                  listing={move.destinations}
                  onChooseMember={(memberId) => {
                    setChosenMember(memberId);
                    setChosenProject(undefined);
                  }}
                  onChooseProject={setChosenProject}
                  onOpenHubSettings={props.onOpenHubSettings}
                  onRetry={move.loadDestinations}
                  onReview={() => setSheetOpen(true)}
                  project={project}
                  projectChoices={projectChoices}
                  ready={ready}
                />
              )}
            </div>
          ) : null}
          {/* Only the kinds of thread the visitor-link contract names can be shared. */}
          {hubRequest === undefined ||
          !(VisitorThreadMode.literals as ReadonlyArray<string>).includes(
            props.thread.mode,
          ) ? null : (
            <OctantButton
              className="environment-move__row window-no-drag"
              onClick={() => setSharing(true)}
              type="button"
              variant="bare"
            >
              <EnvironmentTile icon={Globe} />
              <span className="environment-move__name">Share with visitor…</span>
            </OctantButton>
          )}
        </div>
      </EnvironmentCard>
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
      {status?.failure === undefined ? null : (
        <OctantAlert
          action={
            <span className="environment-move__actions">
              <OctantButton
                onClick={() => {
                  setOpen(true);
                  if (move.destinations === undefined) move.loadDestinations();
                }}
                size="sm"
                variant="outline"
              >
                Choose another computer
              </OctantButton>
              {canHandOver ? (
                <OctantButton onClick={() => setHandoverOpen(true)} size="sm" variant="outline">
                  Hand over instead
                </OctantButton>
              ) : null}
              <OctantButton
                onClick={() => {
                  void props.client.dismiss(props.thread).finally(move.refresh);
                }}
                size="sm"
                variant="ghost"
              >
                Dismiss
              </OctantButton>
            </span>
          }
          title="This thread can't move"
          tone="warning"
        >
          {FAILURE_SENTENCES[status.failure.reason]}
        </OctantAlert>
      )}
      {status?.arriving === undefined ? null : (
        <ArrivingNotice arriving={status.arriving} client={props.client} onChanged={move.refresh} />
      )}
      {status?.departed === undefined ? null : <MovedNotice departed={status.departed} />}
      {status?.handedOver === undefined ? null : (
        <HandedOverNotice
          handedOver={status.handedOver}
          onTakeBack={() =>
            void props.client
              .handoverTakeBack(String(status.handedOver?.handoverId))
              .finally(move.refresh)
          }
        />
      )}
      <OctantDialogPresence>
        {handoverOpen ? (
          <HandoverSheet
            {...(member === undefined || !eligible(member)
              ? {}
              : { destination: { memberId: String(member.memberId), name: member.name } })}
            client={props.client}
            onClose={() => setHandoverOpen(false)}
            onHandedOver={() => {
              setHandoverOpen(false);
              move.refresh();
            }}
            thread={props.thread}
            threadTitle={props.threadTitle}
          />
        ) : null}
      </OctantDialogPresence>
      <p aria-live="polite" className="visually-hidden">
        {live}
      </p>
      <OctantDialogPresence>
        {member === undefined || !sheetOpen ? null : (
          <ThreadMoveSheet
            busy={move.destinations?.busy === true}
            client={props.client}
            hostName={props.hostName}
            member={member}
            onClose={() => setSheetOpen(false)}
            onStarted={() => {
              setSheetOpen(false);
              move.refresh();
            }}
            {...(canHandOver
              ? {
                  onHandOver: () => {
                    setSheetOpen(false);
                    setHandoverOpen(true);
                  },
                }
              : {})}
            {...(status?.request === undefined ? {} : { requestId: status.request.requestId })}
            projectTitle={projectChoices.find((choice) => choice.id === project)?.label}
            projectId={project === NO_PROJECT ? undefined : project}
            thread={props.thread}
            threadTitle={props.threadTitle}
            unlock={props.unlock}
          />
        )}
      </OctantDialogPresence>
    </>
  );
}

const NO_PROJECT = "octant-move:no-project";
const decodeProjectId = Schema.decodeUnknownSync(ProjectId);

function eligible(entry: ThreadMoveDestination): boolean {
  return entry.reachable && entry.refusal === undefined;
}

function projectOptions(
  member: ThreadMoveDestination,
): ReadonlyArray<{ readonly id: string; readonly label: string }> {
  return [
    ...member.projects.map((project) => ({ id: String(project.projectId), label: project.title })),
    ...(member.noProjectAllowed ? [{ id: NO_PROJECT, label: "No Project" }] : []),
  ];
}

/**
 * One word for a member's state. A member that refuses answers every reason
 * (Move in off, Owners off, this computer no longer in its roster) in the same
 * words, so the badge cannot say which; whether this Mac is an owner there is
 * learned at the unlock, and said then.
 */
function memberPill(entry: ThreadMoveDestination, mode: MovedThreadReference["mode"]): string {
  if (!entry.reachable) return "Offline";
  if (entry.refusal === "refused") return "Not accepting moves";
  if (entry.refusal === "no-eligible-project") {
    return mode === "code" ? "No matching repository" : "No matching Project";
  }
  return "Online";
}

function computerPill(status: ThreadMoveThreadStatus | undefined): {
  readonly label: string;
  readonly tone: StatusTone;
} {
  if (status?.sending !== undefined) {
    return { label: `Moving ${String(percent(status.sending))}%`, tone: "progress" };
  }
  if (status?.waiting !== undefined) {
    return {
      label: status.waiting.stopping === true ? "Stopping" : "Moves after this turn",
      tone: "neutral",
    };
  }
  if (status?.waitingForPhone !== undefined) {
    return { label: "Waiting for your phone", tone: "held" };
  }
  if (status?.arriving !== undefined) return { label: "Arriving", tone: "progress" };
  if (status?.handedOver !== undefined) return { label: "Handed over", tone: "neutral" };
  if (status?.failure !== undefined) return { label: "Can't move", tone: "negative" };
  return { label: "This computer", tone: "neutral" };
}

/** One sentence per reason, in the words the design gives each. */
const FAILURE_SENTENCES: Readonly<Record<ThreadMoveFailureReason, string>> = {
  busy: "A turn is running or the thread is waiting on you. Try again when it finishes.",
  delegated: "Another computer delegated this thread here, so it stays with that delegation.",
  "unlock-required":
    "The move wasn't unlocked or confirmed in time, or the device that unlocked it isn't an owner on that computer. Mark it as an owner there in Settings › Remote access › Hub.",
  refused: "That computer doesn't accept moved threads from this one.",
  "no-eligible-project": "That computer has no Project this thread can move into.",
  "destination-unreachable": "That computer couldn't be reached.",
  "transfer-failed": "Part of the thread didn't arrive intact.",
  "no-matching-provider":
    "That computer has no provider of the kind this thread runs on, so it can't continue it.",
  "worktree-set": "Multi-repository worktree threads can't move to another computer yet.",
};

function DestinationPicker(props: {
  readonly mode: MovedThreadReference["mode"];
  readonly listing: ThreadMoveDestinations | undefined;
  readonly destinations: ReadonlyArray<ThreadMoveDestination>;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly chosenMember: string | undefined;
  readonly projectChoices: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly project: string | undefined;
  readonly ready: boolean;
  readonly onChooseMember: (memberId: string) => void;
  readonly onChooseProject: (projectId: string) => void;
  readonly onReview: () => void;
  readonly onRetry: () => void;
  readonly onOpenHubSettings: (() => void) | undefined;
}) {
  const labelId = useId();
  if (props.loading && props.listing === undefined) {
    return <p className="environment-move__sentence">Looking for your other computers…</p>;
  }
  if (props.failed) {
    return (
      <p className="environment-move__sentence">
        Your other computers couldn't be listed.{" "}
        <OctantButton onClick={props.onRetry} size="sm" variant="link">
          Try again
        </OctantButton>
      </p>
    );
  }
  if (props.listing?.blocked === "delegated") {
    return (
      <p className="environment-move__sentence">
        Another computer delegated this thread here, so it stays with that delegation.
      </p>
    );
  }
  if (props.listing?.blocked === "worktree-set") {
    return <p className="environment-move__sentence">{FAILURE_SENTENCES["worktree-set"]}</p>;
  }
  if (props.listing !== undefined && props.destinations.length === 0) {
    return (
      <div className="environment-move__sentence">
        <p>Join a hub to move threads between your computers.</p>
        {props.onOpenHubSettings === undefined ? null : (
          <OctantButton onClick={props.onOpenHubSettings} size="sm" variant="outline">
            Set up
          </OctantButton>
        )}
      </div>
    );
  }
  return (
    <div className="environment-move__picker">
      <p className="environment-move__label" id={labelId}>
        Move to
      </p>
      <OctantRadioGroup
        aria-labelledby={labelId}
        className="environment-move__members"
        onValueChange={props.onChooseMember}
        value={props.chosenMember ?? ""}
      >
        {props.destinations.map((entry) => {
          const chosen = String(entry.memberId) === props.chosenMember;
          return (
            <div key={String(entry.memberId)}>
              <OctantRadioGroupItem
                className="environment-move__member window-no-drag"
                disabled={!eligible(entry)}
                value={String(entry.memberId)}
              >
                <EnvironmentTile icon={entry.role === "hub" ? Server : Laptop} />
                <span className="environment-move__name">{entry.name}</span>
                <OctantStatusChip tone={eligible(entry) ? "positive" : "neutral"}>
                  {memberPill(entry, props.mode)}
                </OctantStatusChip>
              </OctantRadioGroupItem>
              {chosen && props.projectChoices.length > 1 ? (
                <OctantSelectField
                  aria-label={`Project on ${entry.name}`}
                  className="environment-move__project"
                  onValueChange={props.onChooseProject}
                  options={props.projectChoices}
                  placeholder="Choose a Project"
                  // Nothing is chosen until the person picks: a picker that
                  // showed its first Project as chosen left Review move off.
                  value={props.project ?? ""}
                />
              ) : chosen && props.projectChoices.length === 1 ? (
                <p className="environment-move__project-line">
                  Into {props.projectChoices[0]?.label}
                </p>
              ) : null}
            </div>
          );
        })}
      </OctantRadioGroup>
      <OctantButton
        className="environment-move__review"
        disabled={!props.ready}
        onClick={props.onReview}
        variant="secondary"
      >
        Review move
      </OctantButton>
    </div>
  );
}

function MoveProgress(props: {
  readonly client: ThreadMoveClient;
  readonly thread: MovedThreadReference;
  readonly status: ThreadMoveThreadStatus | undefined;
  readonly takeBackOffered: boolean;
  readonly onTakeBackOffered: (offered: boolean) => void;
  readonly onChanged: () => void;
}) {
  const [working, setWorking] = useState(false);
  const sending = props.status?.sending;
  const waiting = props.status?.waiting;
  const waitingForPhone = props.status?.waitingForPhone;
  if (waitingForPhone !== undefined) {
    return (
      <div className="environment-move__progress">
        <p className="environment-move__sentence">
          Confirm on your phone to move this thread to {waitingForPhone.destinationName}. Open
          Octant there; it waits until {formatTime(waitingForPhone.expiresAt)}.
        </p>
        <OctantButton
          onClick={() => void props.client.stopWaiting(props.thread).finally(props.onChanged)}
          size="sm"
          variant="outline"
        >
          Don't move
        </OctantButton>
      </div>
    );
  }
  if (waiting !== undefined) {
    return (
      <div className="environment-move__progress">
        <p className="environment-move__sentence">
          {waiting.stopping === true
            ? `Stopping this turn, then moving to ${waiting.destinationName}.`
            : `Moves to ${waiting.destinationName} when this turn ends.`}
        </p>
        <OctantButton
          onClick={() => void props.client.stopWaiting(props.thread).finally(props.onChanged)}
          size="sm"
          variant="outline"
        >
          Don't move
        </OctantButton>
      </div>
    );
  }
  if (sending === undefined) return null;
  const value = percent(sending);
  return (
    <div className="environment-move__progress">
      <div
        aria-label={`Moving to ${sending.destinationName}`}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={value}
        className="environment-move__bar"
        role="progressbar"
      >
        <span style={{ width: `${String(value)}%` }} />
      </div>
      <p className="environment-move__sentence">
        Moving to {sending.destinationName}
        <span className="environment-move__figures">
          {" "}
          {formatBytes(sending.bytesSent)} of {formatBytes(sending.bytesTotal)}
        </span>
      </p>
      {props.takeBackOffered ? (
        <div className="environment-move__sentence">
          <p>
            {sending.destinationName} can't be reached to confirm. Take it back here and that
            computer may still hold a copy.
          </p>
          <OctantButton
            disabled={working}
            onClick={() => {
              setWorking(true);
              void props.client.takeBack(String(sending.moveId)).finally(() => {
                setWorking(false);
                props.onTakeBackOffered(false);
                props.onChanged();
              });
            }}
            size="sm"
            variant="outline"
          >
            Take back here
          </OctantButton>
        </div>
      ) : (
        <OctantButton
          disabled={working || sending.state === "committed"}
          onClick={() => {
            setWorking(true);
            void props.client
              .cancel(String(sending.moveId))
              .then((outcome) => props.onTakeBackOffered(outcome === "destination-unreachable"))
              .finally(() => {
                setWorking(false);
                props.onChanged();
              });
          }}
          size="sm"
          variant="outline"
        >
          Cancel move
        </OctantButton>
      )}
    </div>
  );
}

function ArrivingNotice(props: {
  readonly arriving: NonNullable<ThreadMoveThreadStatus["arriving"]>;
  readonly client: ThreadMoveClient;
  readonly onChanged: () => void;
}) {
  const [working, setWorking] = useState(false);
  return (
    <OctantAlert
      {...(props.arriving.mayActivateAnyway
        ? {
            action: (
              <OctantButton
                disabled={working}
                onClick={() => {
                  setWorking(true);
                  void props.client.activate(String(props.arriving.moveId)).finally(() => {
                    setWorking(false);
                    props.onChanged();
                  });
                }}
                size="sm"
                variant="outline"
              >
                Activate anyway
              </OctantButton>
            ),
          }
        : {})}
      title={`Arriving from ${props.arriving.originName}`}
      tone="neutral"
    >
      {props.arriving.mayActivateAnyway
        ? `${props.arriving.originName} froze this thread before it went away, so it can't have gone on there.`
        : `This thread opens here once ${props.arriving.originName} confirms the move.`}
    </OctantAlert>
  );
}

function MovedNotice(props: {
  readonly departed: NonNullable<ThreadMoveThreadStatus["departed"]>;
}) {
  const time = new Date(props.departed.movedAt).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  const leftBehind = partsLeftBehindSentence(props.departed);
  return (
    <OctantAlert title={`Moved to ${props.departed.destinationName}`} tone="neutral">
      Moved at {time}.
      {props.departed.keptWorktree !== undefined
        ? ` Its worktree held files that stayed here, so it was kept at ${props.departed.keptWorktree}.`
        : props.departed.keptFolder !== undefined
          ? ` Its folder held files that stayed here, so it was kept at ${props.departed.keptFolder}.`
          : props.departed.changesRemainInCheckout
            ? " Its changes also remain in this Project's checkout."
            : null}
      {leftBehind === undefined ? null : ` ${leftBehind}`}
    </OctantAlert>
  );
}

function ThreadMoveSheet(props: {
  readonly thread: MovedThreadReference;
  readonly threadTitle: string;
  readonly hostName: string;
  readonly member: ThreadMoveDestination;
  readonly projectId: string | undefined;
  readonly projectTitle: string | undefined;
  readonly busy: boolean;
  readonly client: ThreadMoveClient;
  readonly unlock: Pick<DesktopOwnerUnlockPort, "ownerUnlockSign"> | undefined;
  readonly onClose: () => void;
  readonly onStarted: () => void;
  /** For a Code thread: Hand over instead, a quiet button at the sheet's start edge. */
  readonly onHandOver?: () => void;
  /** The agent's move request its card showed as the sheet opened. */
  readonly requestId?: ThreadMoveRequestId;
}) {
  const titleId = useId();
  // The move accepts the request the person saw, not one the agent sends
  // while the sheet is open; the host refuses a request since replaced.
  const [accepts] = useState(() =>
    props.requestId === undefined ? {} : { requestId: props.requestId },
  );
  const primary = useRef<HTMLButtonElement>(null);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  // A busy thread moves after its turn unless the person picks Stop and move.
  const [whenBusy, setWhenBusy] = useState<"after-turn" | "stop-and-move">("after-turn");
  const { member } = props;
  const stopsFirst = props.busy && whenBusy === "stop-and-move";
  const sizes = useMoveSizes(props.client, String(member.memberId), props.thread);
  const size = typeof sizes === "string" ? undefined : sizes.rows[0]?.size;

  // A phone on the destination's owner list unlocks there itself; this
  // computer only holds the move until the phone hands it the ticket.
  const confirmOnPhone = async () => {
    setWorking(true);
    setProblem(undefined);
    try {
      const asked = await props.client.askPhone({
        thread: props.thread,
        destinationMemberId: member.memberId,
        ...(props.projectId === undefined
          ? {}
          : { destinationProjectId: decodeProjectId(props.projectId) }),
        timing: props.busy ? whenBusy : "now",
        ...accepts,
      });
      if (asked.status === "refused") {
        setProblem(FAILURE_SENTENCES[asked.reason]);
        return;
      }
      props.onStarted();
    } catch {
      setProblem("This computer could not ask your phone.");
    } finally {
      setWorking(false);
    }
  };

  // Without an owner's unlock the move goes on the Move in grant that
  // computer gave this one, and arrives as that grant allows.
  const moveOnGrant = async () => {
    setWorking(true);
    setProblem(undefined);
    try {
      const started = await props.client.start({
        thread: props.thread,
        destinationMemberId: member.memberId,
        ...(props.projectId === undefined
          ? {}
          : { destinationProjectId: decodeProjectId(props.projectId) }),
        timing: props.busy ? whenBusy : "now",
        ...accepts,
      });
      if (started.status === "refused") {
        setProblem(FAILURE_SENTENCES[started.reason]);
        return;
      }
      props.onStarted();
    } catch {
      setProblem("This computer could not start the move.");
    } finally {
      setWorking(false);
    }
  };

  const moveWithUnlock = async () => {
    if (props.unlock === undefined) return;
    setWorking(true);
    setProblem(undefined);
    try {
      const asked = await props.client.challenge(String(member.memberId));
      if (asked.status !== "challenge") {
        setProblem(challengeProblem(asked.kind, member.name));
        return;
      }
      const challenge: ThreadMoveUnlockChallenge = asked.challenge;
      const signed = await props.unlock.ownerUnlockSign(challenge);
      if (signed.status !== "done" || signed.signature === undefined) {
        setProblem(
          signed.status === "refused" && signed.kind === "cancelled"
            ? "The move wasn't unlocked. Nothing moved."
            : "Touch ID isn't available on this Mac, so the move can't be unlocked here.",
        );
        return;
      }
      const started = await props.client.start({
        thread: props.thread,
        destinationMemberId: member.memberId,
        ...(props.projectId === undefined
          ? {}
          : { destinationProjectId: decodeProjectId(props.projectId) }),
        timing: props.busy ? whenBusy : "now",
        ...accepts,
        unlock: { challengeId: asked.challenge.challengeId, signature: signed.signature },
      });
      if (started.status === "refused") {
        setProblem(FAILURE_SENTENCES[started.reason]);
        return;
      }
      props.onStarted();
    } catch {
      setProblem("This computer could not start the move.");
    } finally {
      setWorking(false);
    }
  };

  return (
    <OctantDialog
      className="thread-move-sheet"
      initialFocus={primary}
      label={`Move to ${member.name}`}
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <header className="thread-move-sheet__head">
        <h2 className="thread-move-sheet__title" id={titleId}>
          Move to {member.name}
        </h2>
        <p className="thread-move-sheet__meta">{props.threadTitle}</p>
      </header>
      <p className="thread-move-sheet__route">
        <span className="thread-move-sheet__host">
          <EnvironmentTile icon={Laptop} />
          {props.hostName}
        </span>
        <ArrowRight aria-label="to" size={14} />
        <span className="thread-move-sheet__host">
          <EnvironmentTile icon={member.role === "hub" ? Server : Laptop} />
          {member.name}
          {props.projectTitle === undefined || props.projectId === undefined
            ? null
            : ` / ${props.projectTitle}`}
        </span>
      </p>
      <section className="thread-move-sheet__section">
        <h3 className="thread-move-sheet__heading">What moves</h3>
        <ul className="thread-move-sheet__list">
          <li>
            <span>The conversation</span>
            <PartSize kinds={["thread-bundle"]} sizes={sizes} />
          </li>
          <li>
            <span>Its attachments, generated images, Browser captures, and Canvases</span>
            <PartSize kinds={BULK_PART_KINDS} sizes={sizes} />
          </li>
          {props.thread.mode === "code" ? (
            <li>
              <span>The branch, its unpushed commits, and the staged and unstaged changes</span>
              <PartSize kinds={["git-bundle"]} sizes={sizes} />
            </li>
          ) : null}
          {props.thread.mode === "work" ? <WorkFilesRow sizes={sizes} /> : null}
        </ul>
        <p className="thread-move-sheet__total">
          {sizes === "measuring"
            ? "Measuring…"
            : sizes === "unknown" || size === undefined
              ? "Size unknown"
              : sizeAndEstimate([size], sizes.rate)}
        </p>
        {typeof sizes === "string" || size === undefined || size.status === "unknown" ? null : (
          <p className="thread-move-sheet__basis">{estimateBasis(sizes.rate, member.name)}</p>
        )}
      </section>
      <OctantCollapsible
        className="thread-move-sheet__section"
        summary="Stays here"
        summaryClassName="thread-move-sheet__heading"
      >
        <ul className="thread-move-sheet__list">
          <li>Sign-ins and the provider's own session</li>
          <li>Full access and remembered approvals</li>
          <li>Running terminals, previews, and Browser pages</li>
          {props.thread.mode === "code" ? (
            <li>
              Ignored files, such as build output and .env files, and any file holding a secret
            </li>
          ) : null}
          {props.thread.mode === "work" ? (
            <li>
              From its folder: ignored files, links, and any file holding a secret. The folder stays
              here with them.
            </li>
          ) : null}
        </ul>
      </OctantCollapsible>
      <p className="thread-move-sheet__consequence">
        This thread is erased from this computer once {member.name} has it.
        {stopsFirst
          ? " The running turn stops now, and its pending approvals and questions are cancelled."
          : props.busy
            ? " A turn is running, so it moves when the turn ends."
            : ""}
      </p>
      {props.busy ? (
        <OctantRadioGroup
          aria-label="When to move"
          className="thread-move-sheet__timing"
          onValueChange={(next) => {
            if (next === "after-turn" || next === "stop-and-move") setWhenBusy(next);
          }}
          value={whenBusy}
        >
          {(
            [
              ["after-turn", "Move after this turn"],
              ["stop-and-move", "Stop and move"],
            ] as const
          ).map(([value, label]) => (
            <OctantRadioGroupItem
              className="thread-move-sheet__timing-choice window-no-drag"
              key={value}
              size="sm"
              value={value}
              variant={whenBusy === value ? "secondary" : "outline"}
            >
              {label}
            </OctantRadioGroupItem>
          ))}
        </OctantRadioGroup>
      ) : null}
      {problem === undefined ? null : (
        <OctantAlert title="This thread can't move" tone="warning">
          {problem}
        </OctantAlert>
      )}
      <p className="thread-move-sheet__consequence">
        {props.unlock === undefined
          ? `This window has no Touch ID key, so a phone that is an owner on ${member.name} confirms the move.`
          : `Or confirm on a phone that is an owner on ${member.name}.`}{" "}
        {props.thread.mode === "chat"
          ? `Without an unlock, it moves if ${member.name} accepts threads from this computer.`
          : `Without an unlock, it moves if ${member.name} accepts threads from this computer, and below Full access only this computer's agents act on it there until a person there makes it their own.`}
      </p>
      <footer className="thread-move-sheet__foot">
        {props.onHandOver === undefined ? null : (
          <OctantButton
            className="thread-move-sheet__aside"
            onClick={props.onHandOver}
            variant="link"
          >
            Hand over instead
          </OctantButton>
        )}
        <OctantButton onClick={props.onClose} variant="outline">
          Cancel
        </OctantButton>
        <OctantButton disabled={working} onClick={() => void moveOnGrant()} variant="outline">
          Move without unlock
        </OctantButton>
        {props.unlock === undefined ? (
          <OctantButton disabled={working} onClick={() => void confirmOnPhone()} ref={primary}>
            Confirm on your phone
          </OctantButton>
        ) : (
          <>
            <OctantButton
              disabled={working}
              onClick={() => void confirmOnPhone()}
              variant="outline"
            >
              Confirm on your phone
            </OctantButton>
            <OctantButton disabled={working} onClick={() => void moveWithUnlock()} ref={primary}>
              {stopsFirst
                ? "Stop and move with Touch ID"
                : props.busy
                  ? "Move after this turn with Touch ID"
                  : "Move with Touch ID"}
            </OctantButton>
          </>
        )}
      </footer>
    </OctantDialog>
  );
}

function HandedOverNotice(props: {
  readonly handedOver: NonNullable<ThreadMoveThreadStatus["handedOver"]>;
  readonly onTakeBack: () => void;
}) {
  const { handedOver } = props;
  return (
    <OctantAlert
      action={
        <OctantButton onClick={props.onTakeBack} size="sm" variant="outline">
          Take back here
        </OctantButton>
      }
      title="Handed over"
      tone={handedOver.pushed ? "neutral" : "warning"}
    >
      {handedOver.pushed
        ? `The work is committed and pushed on ${handedOver.branch}. Continue it on any computer that can fetch that branch.`
        : handedOver.shortfall === "no-remote"
          ? `The work is committed on ${handedOver.branch}, but the branch has no remote, so it is on no other computer yet.`
          : `The work is committed on ${handedOver.branch}, but the push failed, so it is on no other computer yet.`}
      {handedOver.refusedFiles.length === 0
        ? null
        : ` Left out because they hold a secret: ${handedOver.refusedFiles.join(", ")}.`}
    </OctantAlert>
  );
}

/**
 * Hand over through Git: the branch, where it pushes, and the note, before
 * anything is frozen or written. Committing is the person's act; the push is
 * never forced and never to the default branch.
 */
function HandoverSheet(props: {
  /** The computer chosen in the Computer card, which is told about the handover. */
  readonly destination?: { readonly memberId: string; readonly name: string };
  readonly thread: MovedThreadReference;
  readonly threadTitle: string;
  readonly client: ThreadMoveClient;
  readonly onClose: () => void;
  readonly onHandedOver: () => void;
}) {
  const titleId = useId();
  const summarizeHintId = useId();
  const primary = useRef<HTMLButtonElement>(null);
  const [summarize, setSummarize] = useState(true);
  const [preview, setPreview] = useState<
    Extract<HandoverOutcome, { readonly status: "preview" }> | undefined
  >(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [working, setWorking] = useState(false);
  useEffect(() => {
    let stopped = false;
    props.client
      .handoverPreview(props.thread)
      .then((answer) => {
        if (stopped) return;
        if (answer.status === "preview") setPreview(answer);
        else if (answer.status === "refused") setProblem(HANDOVER_REFUSALS[answer.reason]);
      })
      .catch(() => {
        if (!stopped) setProblem("This computer could not read the checkout.");
      });
    return () => {
      stopped = true;
    };
  }, [props.client, props.thread]);
  useEffect(() => {
    if (preview !== undefined) primary.current?.focus();
  }, [preview]);

  const handOver = async () => {
    setWorking(true);
    setProblem(undefined);
    try {
      const answer = await props.client.handOver(props.thread, props.destination?.memberId, {
        summarize,
      });
      if (answer.status === "refused") {
        setProblem(HANDOVER_REFUSALS[answer.reason]);
        return;
      }
      props.onHandedOver();
    } catch {
      setProblem("This computer could not hand the thread over.");
    } finally {
      setWorking(false);
    }
  };

  return (
    <OctantDialog
      className="thread-move-sheet"
      initialFocus={primary}
      label="Hand over through Git"
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <header className="thread-move-sheet__head">
        <h2 className="thread-move-sheet__title" id={titleId}>
          Hand over through Git
        </h2>
        <p className="thread-move-sheet__meta">{props.threadTitle}</p>
      </header>
      {preview === undefined ? (
        problem === undefined ? (
          <p className="thread-move-sheet__consequence">Reading the checkout…</p>
        ) : null
      ) : (
        <>
          <section className="thread-move-sheet__section">
            <h3 className="thread-move-sheet__heading">
              {preview.newBranch ? "Commits to a new branch" : "Commits to its branch"}
            </h3>
            <code className="thread-move-sheet__branch">{preview.branch}</code>
          </section>
          <p className="thread-move-sheet__consequence">
            {preview.remote === undefined
              ? "This branch has no remote, so the work then stays on this computer."
              : `Then pushes it to ${preview.remote}, never forced. Continue it on any computer that can fetch the branch${props.destination === undefined ? "" : `; ${props.destination.name} is told about it`}.`}
          </p>
          <OctantCollapsible
            className="thread-move-sheet__section"
            summary="The note"
            summaryClassName="thread-move-sheet__heading"
          >
            <pre className="thread-move-sheet__note">{preview.note}</pre>
          </OctantCollapsible>
          <div className="thread-move-sheet__choice">
            <div className="thread-move-sheet__choice-text">
              <span className="thread-move-sheet__choice-label">Ask the agent to summarize</span>
              <span className="thread-move-sheet__choice-hint" id={summarizeHintId}>
                One turn of the thread's agent adds where the work stands and what comes next. If it
                fails or takes over two minutes, the note goes without it.
              </span>
            </div>
            <OctantSwitch
              checked={summarize}
              describedBy={summarizeHintId}
              disabled={working}
              label="Ask the agent to summarize"
              onCheckedChange={setSummarize}
            />
          </div>
          <p className="thread-move-sheet__consequence">
            The thread stays here, frozen, until it is continued elsewhere or you take it back.
          </p>
        </>
      )}
      {working && summarize ? (
        <p className="thread-move-sheet__consequence" role="status">
          Asking the agent to summarize…
        </p>
      ) : null}
      {problem === undefined ? null : (
        <OctantAlert title="This thread can't be handed over" tone="warning">
          {problem}
        </OctantAlert>
      )}
      <footer className="thread-move-sheet__foot">
        <OctantButton onClick={props.onClose} variant="outline">
          Cancel
        </OctantButton>
        <OctantButton
          disabled={preview === undefined || working}
          onClick={() => void handOver()}
          ref={primary}
        >
          {preview?.remote === undefined ? "Commit" : "Commit and push"}
        </OctantButton>
      </footer>
    </OctantDialog>
  );
}

const HANDOVER_REFUSALS: Readonly<
  Record<Extract<HandoverOutcome, { readonly status: "refused" }>["reason"], string>
> = {
  busy: "A turn is running or the thread is waiting on you. Try again when it finishes.",
  delegated: "Another computer delegated this thread here, so it stays with that delegation.",
  refused: "This thread's checkout can't be read here.",
  "nothing-to-hand-over": "There's nothing to hand over: no changes and no branch of its own.",
  "commit-failed": "Git could not write the commit. Nothing was handed over.",
};

function challengeProblem(
  kind: "unlock-required" | "destination-unreachable" | "refused",
  memberName: string,
): string {
  if (kind === "unlock-required") {
    return `This Mac isn't an owner on ${memberName}. Mark it as an owner there in Settings › Remote access › Hub, then try again, or confirm on a phone that is an owner there.`;
  }
  if (kind === "destination-unreachable") return `${memberName} couldn't be reached.`;
  return `${memberName} doesn't accept moved threads from this computer.`;
}

/** Start, each quarter, and the end, never each chunk. */
function useLiveAnnouncement(status: ThreadMoveThreadStatus | undefined): string {
  const [said, setSaid] = useState("");
  const last = useRef<{ readonly moveId?: string; readonly quarter: number }>({ quarter: -1 });
  useEffect(() => {
    const sending = status?.sending;
    if (sending === undefined) {
      if (last.current.moveId !== undefined) {
        setSaid(
          status?.failure !== undefined
            ? "This thread can't move."
            : status?.departed !== undefined
              ? `Moved to ${status.departed.destinationName}.`
              : "The move stopped.",
        );
        last.current = { quarter: -1 };
      }
      return;
    }
    const quarter = Math.floor(percent(sending) / 25);
    if (last.current.moveId !== String(sending.moveId)) {
      setSaid(`Moving to ${sending.destinationName}.`);
      last.current = { moveId: String(sending.moveId), quarter };
      return;
    }
    if (quarter > last.current.quarter) {
      setSaid(`${String(quarter * 25)}% moved.`);
      last.current = { moveId: String(sending.moveId), quarter };
    }
  }, [status]);
  return said;
}

function formatTime(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/**
 * What a move of the thread to the member would send, read when the sheet
 * opens. The sheet opens at once and never waits on it; a failure reads as
 * size unknown and leaves the move as it was.
 */
function useMoveSizes(
  client: ThreadMoveClient,
  memberId: string,
  thread: MovedThreadReference,
): ThreadMoveSizes | "measuring" | "unknown" {
  const [sizes, setSizes] = useState<ThreadMoveSizes | "measuring" | "unknown">("measuring");
  const { mode, threadId } = thread;
  useEffect(() => {
    let stopped = false;
    setSizes("measuring");
    client
      .sizes(memberId, [{ mode, threadId }])
      .then((read) => {
        if (!stopped) setSizes(read);
      })
      .catch(() => {
        if (!stopped) setSizes("unknown");
      });
    return () => {
      stopped = true;
    };
  }, [client, memberId, mode, threadId]);
  return sizes;
}

/**
 * A What moves row's size: Size unknown when one of its parts could not be
 * measured, None when the thread carries none of them, nothing while the
 * thread as a whole is measuring or unknown, which the total line says.
 */
function PartSize(props: {
  readonly sizes: ThreadMoveSizes | "measuring" | "unknown";
  readonly kinds: ReadonlyArray<ThreadMovePartKind>;
}) {
  if (typeof props.sizes === "string") return null;
  const size = props.sizes.rows[0]?.size;
  const row = size === undefined ? undefined : rowSize(size, props.kinds);
  if (row === undefined) return null;
  return (
    <span className="thread-move-sheet__size">
      {row.status === "measured"
        ? formatBytes(row.bytes)
        : row.status === "none"
          ? "None"
          : "Size unknown"}
    </span>
  );
}

/**
 * A Work thread's folder row. The host measures a folder's files only when
 * the thread is its sole user, so a measured size without them means the
 * folder is shared and stays; until the size arrives the row says the rule.
 */
function WorkFilesRow(props: { readonly sizes: ThreadMoveSizes | "measuring" | "unknown" }) {
  const size = typeof props.sizes === "string" ? undefined : props.sizes.rows[0]?.size;
  if (size === undefined || size.status === "unknown") {
    return <li>The files in its own folder, unless the Project or another thread shares it</li>;
  }
  // A folder whose files could not be sized is still the thread's own.
  const ownFolder =
    size.parts.some((part) => part.kind === "work-files") ||
    (size.status === "partly-measured" && size.unknownParts.includes("work-files"));
  if (!ownFolder) {
    return (
      <li>
        Only the thread: its folder is shared with the Project or another thread, so the files stay
        on this computer
      </li>
    );
  }
  return (
    <li>
      <span>The files in its own folder</span>
      <PartSize kinds={["work-files"]} sizes={props.sizes} />
    </li>
  );
}
