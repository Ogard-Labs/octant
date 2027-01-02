import type { AggregateVersion, CoordinatorDirectionRefusal } from "@octant/contracts";
import type { ThreadId } from "@octant/contracts/thread-id";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type {
  ThreadDirectionPreview,
  ThreadsDirectedRefusal,
} from "../checkout/useCheckoutThreadController";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { scrollFadeRef } from "../ui/scrollFade";
import "./thread-direction-dialog.css";

/** Why a thread stays as it is, in the words its row says it with. */
export const DIRECTION_REFUSAL_WORDS: Readonly<Record<CoordinatorDirectionRefusal, string>> = {
  unavailable: "This window cannot read it.",
  "other-project": "It is in another Project.",
  archived: "It is archived.",
  done: "It is marked Done.",
  coordinator: "It is a coordinator itself.",
  "project-conversation": "It is a Project conversation.",
  planner: "It is its Project’s planner.",
  worker: "A coordinator started it.",
  directed: "A coordinator directs it already.",
  "provider-rule": "A Project this coordinator works in does not allow its model.",
};

const STATE_WORDS = {
  idle: "Idle",
  working: "Working. Its turn goes on.",
  "waiting-for-person": "Waiting for you. Its question stays with it.",
} as const;

const NO_ANSWER = "This computer did not answer. Nothing was changed.";

export interface ThreadDirectionChoice {
  readonly coordinatorId: string;
  /** The coordinator's version the person reviewed. */
  readonly version: AggregateVersion;
  /** The versions the person reviewed. */
  readonly threads: ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly expectedVersion: AggregateVersion;
  }>;
  readonly wake: boolean;
}

/**
 * Coordinate: the coordinator, what the host says of each thread and what
 * follows, before anything changes (docs/design/coordinator-threads.md,
 * Directing an existing thread). A menu, a selection and a drop all open it.
 */
export function ThreadDirectionDialog(props: {
  readonly threads: ReadonlyArray<{ readonly id: ThreadId; readonly title: string }>;
  readonly destinations: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  /** The coordinator the threads were dropped on; otherwise the first one stands. */
  readonly destination?: string;
  readonly preview: (coordinatorId: string) => Promise<ThreadDirectionPreview>;
  /** Resolves with why the host refused, and with nothing once it is done. */
  readonly onCoordinate: (
    choice: ThreadDirectionChoice,
  ) => Promise<ThreadsDirectedRefusal | undefined>;
  readonly onClose: () => void;
}) {
  const [chosen, setChosen] = useState(props.destination);
  const coordinator =
    props.destinations.find(({ id }) => id === chosen) ??
    // A coordinator dropped on that is gone is not swapped for another one.
    (props.destination === undefined ? props.destinations[0] : undefined);
  const coordinatorId = coordinator?.id;
  const [review, setReview] = useState<{
    readonly of: string;
    readonly answer: ThreadDirectionPreview;
  }>();
  const [wake, setWake] = useState(false);
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<ThreadsDirectedRefusal>();
  const titleId = useId();
  const detailId = useId();
  const wakeId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const asked = useRef(0);
  const { preview } = props;
  const previewNow = useRef(preview);
  previewNow.current = preview;
  const coordinatorNow = useRef(coordinatorId);
  coordinatorNow.current = coordinatorId;

  const check = useCallback(async (of: string) => {
    asked.current += 1;
    const turn = asked.current;
    setReview(undefined);
    const answer = await previewNow
      .current(of)
      .catch((): ThreadDirectionPreview => ({ status: "refused", message: NO_ANSWER }));
    if (turn === asked.current) setReview({ of, answer });
  }, []);
  useEffect(() => {
    if (coordinatorId !== undefined) void check(coordinatorId);
    return () => {
      // An answer that comes after another choice, or after Cancel, is not read.
      asked.current += 1;
    };
  }, [check, coordinatorId]);

  const answer = review !== undefined && review.of === coordinatorId ? review.answer : undefined;
  const ready = answer?.status === "ready" ? answer : undefined;
  const eligible = (ready?.threads ?? []).flatMap((entry) =>
    entry.status === "eligible"
      ? [{ threadId: entry.threadId, expectedVersion: entry.version }]
      : [],
  );
  const wakes = ready?.wake === "available";
  const problem = refusal?.message ?? (answer?.status === "refused" ? answer.message : undefined);
  const checking = coordinatorId !== undefined && answer === undefined;

  const standing = (threadId: ThreadId): { readonly words: string; readonly stays: boolean } => {
    const entry = ready?.threads.find((candidate) => candidate.threadId === threadId);
    if (entry === undefined) {
      return { words: checking ? "Checking…" : "Not checked", stays: true };
    }
    // The save that failed was for this thread: another change of it came first.
    const changed = refusal?.threadIds?.includes(threadId) === true;
    return entry.status === "eligible"
      ? {
          words: `${changed ? "Changed since you reviewed it. " : ""}${STATE_WORDS[entry.state]}`,
          stays: false,
        }
      : { words: `Stays as it is. ${DIRECTION_REFUSAL_WORDS[entry.reason]}`, stays: true };
  };

  const coordinate = async () => {
    if (coordinatorId === undefined || ready === undefined || eligible.length === 0) return;
    setPending(true);
    setRefusal(undefined);
    // Cancel and Escape wait meanwhile, so the person always sees the answer.
    const refused = await props
      .onCoordinate({
        coordinatorId,
        version: ready.version,
        threads: eligible,
        wake: wake && wakes,
      })
      .catch(() => ({ message: NO_ANSWER }));
    setPending(false);
    if (refused === undefined) {
      props.onClose();
      return;
    }
    setRefusal(refused);
    if (coordinatorNow.current !== undefined) void check(coordinatorNow.current);
  };
  const close = () => {
    if (!pending) props.onClose();
  };

  const one = props.threads.length === 1;
  return (
    <OctantDialog
      className="thread-direction-dialog"
      describedBy={detailId}
      initialFocus={title}
      label="Coordinate"
      labelledBy={titleId}
      onClose={close}
      open
    >
      <OctantDialogHeader
        description="Nothing changes until you confirm."
        descriptionId={detailId}
        title={
          one ? "Coordinate this thread?" : `Coordinate ${String(props.threads.length)} threads?`
        }
        titleId={titleId}
        titleRef={title}
      />
      <div className="thread-direction-dialog__destination">
        <span>Coordinator</span>
        <OctantSelectField
          aria-label="Coordinator"
          disabled={pending || props.destinations.length === 0}
          onValueChange={(value) => {
            setRefusal(undefined);
            setChosen(value);
          }}
          options={props.destinations.map(({ id, label }) => ({ id, label }))}
          value={coordinatorId ?? ""}
        />
      </div>
      <ul
        aria-busy={checking}
        aria-label="Threads"
        className="thread-direction-dialog__threads scroll-fade"
        ref={scrollFadeRef}
      >
        {props.threads.map((thread) => {
          const { stays, words } = standing(thread.id);
          return (
            <li data-stays={stays ? "" : undefined} key={String(thread.id)}>
              <span title={thread.title}>{thread.title}</span>
              <span className="oct-row-detail" title={words}>
                {words}
              </span>
            </li>
          );
        })}
      </ul>
      {/* What follows and what went wrong share one place, so an answer moves
          nothing under the pointer. */}
      <div aria-live="polite" className="thread-direction-dialog__follows">
        {coordinatorId === undefined || problem !== undefined ? (
          <OctantAlert layout="row" tone="danger">
            {problem ??
              (props.destinations.length === 0
                ? "No coordinator is left that can take these threads."
                : "This coordinator takes on no threads now.")}{" "}
            {coordinatorId === undefined || answer?.status !== "refused" ? null : (
              <OctantButton
                onClick={() => {
                  setRefusal(undefined);
                  void check(coordinatorId);
                }}
                type="button"
                variant="link"
              >
                Check again
              </OctantButton>
            )}
          </OctantAlert>
        ) : (
          <ul className="oct-row-detail">
            <li>
              The coordinator sees progress, questions, results and pull requests, and may send
              instructions.
            </li>
            <li>Work under way goes on. No work is started twice.</li>
            <li>
              {one ? "The thread keeps" : "Each thread keeps"} its conversation, checkout, model and
              access. Approvals stay with you.
            </li>
          </ul>
        )}
      </div>
      <label className="thread-direction-dialog__wake">
        <OctantCheckbox
          aria-describedby={wakeId}
          checked={wake && (wakes || ready === undefined)}
          disabled={pending || !wakes}
          onChange={() => setWake((current) => !current)}
        />
        <span>
          <span>Wake automatically</span>
          <span className="oct-row-detail" id={wakeId}>
            {ready?.wake === "switched-off"
              ? "Not available. Turn on Wake when a message arrives for this coordinator first."
              : "Let the coordinator and these threads start each other’s turns, within the coordinator’s limits."}
          </span>
        </span>
      </label>
      <OctantDialogFooter>
        <OctantButton disabled={pending} onClick={close} type="button" variant="secondary">
          Cancel
        </OctantButton>
        <OctantButton
          disabled={pending || eligible.length === 0}
          onClick={() => void coordinate()}
          type="button"
        >
          Coordinate
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
