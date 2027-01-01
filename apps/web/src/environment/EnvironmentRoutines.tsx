import type { ThreadRoute } from "@octant/contracts/thread-route";
import "../styles/environment.css";
import "../styles/automation.css";
import type { AutomationClient } from "@octant/client-runtime";
import type {
  AutomationCommandResult,
  AutomationFollowUpRequest,
  AutomationSummary,
  AutomationThreadRoutineRequest,
} from "@octant/contracts/automation";
import { CalendarClock, Ellipsis } from "../ui/icons";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { automationLifecycleLabel } from "@octant/domain/automation-center-model";
import {
  followUpWhenLabel,
  routineCadence,
  routineScheduleLine,
} from "@octant/domain/routine-presentation";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { useWatchedThreadTitle } from "../automation/watchedThreadTitle";
import { samePollingData } from "../polling/samePollingData";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { EnvironmentGroup, EnvironmentRow } from "./EnvironmentGroup";
import { focusAfterMenu } from "./focusAfterMenu";
import { FollowUpPicker, scheduledAtOf, type Editing } from "./EnvironmentFollowUpPicker";
import { EnvironmentRoutineForm } from "./EnvironmentRoutineForm";

const LazyEnvironmentFinishWaitPicker = lazy(() =>
  import("./EnvironmentFinishWaitPicker").then((module) => ({
    default: module.EnvironmentFinishWaitPicker,
  })),
);

const IDLE_ROUTINES_POLL_MS = 5_000;
const ROUTINE_PAGE_LIMIT = 100;
/**
 * A Project's whole list is read, page by page, because the host orders it by
 * last change and counts archived routines too: one page let a busy Project's
 * older active routine drop out of its own thread's row. The bound keeps a
 * pathological Project from turning one poll into an unbounded walk.
 */
const MAX_ROUTINE_PAGES = 10;
/** Past this many the row shows the first few and a Show all. */
const COLLAPSED_ROUTINE_COUNT = 5;

type Place =
  | "follow-up-here"
  | "runs-here"
  | "from-here"
  | "follow-up-elsewhere"
  | "runs-elsewhere"
  | "project";
type Opened = (
  | { readonly kind: "follow-up"; readonly editing: Editing }
  | { readonly kind: "finish-wait" }
  | { readonly kind: "new" }
) & {
  /** Which press of the Add menu opened it; absent from a row's own menu. */
  readonly asked?: number;
};

/**
 * Where a routine stands to this thread: what runs in it first (its
 * follow-ups and the routines that run each time in it), then what it
 * created.
 */
function placeOf(summary: AutomationSummary, threadId: string): Place {
  const here = String(summary.originThreadId) === threadId;
  if (summary.targetPolicy === "same-thread") {
    if (routineCadence(summary.trigger) === "recurring")
      return here ? "runs-here" : "runs-elsewhere";
    return here ? "follow-up-here" : "follow-up-elsewhere";
  }
  return here ? "from-here" : "project";
}

const PLACE_ORDER: Record<Place, number> = {
  "follow-up-here": 0,
  "runs-here": 0,
  "from-here": 1,
  "follow-up-elsewhere": 2,
  "runs-elsewhere": 2,
  project: 2,
};

const PLACE_LABEL: Record<Place, string | undefined> = {
  "follow-up-here": "Follow-up here",
  "runs-here": "Runs in this thread",
  "from-here": "From this thread",
  "follow-up-elsewhere": "Follow-up in another thread",
  "runs-elsewhere": "Runs in another thread",
  project: undefined,
};

/** Something the Add menu asks this group to start, once for each time it is asked. */
export interface RoutineRequest {
  readonly kind: "follow-up" | "finish-wait" | "new";
  readonly asked: number;
}

/** The routines this row lists, in the order it lists them. */
export function arrangeThreadRoutines(
  items: ReadonlyArray<AutomationSummary>,
  threadId: string,
): ReadonlyArray<AutomationSummary> {
  return items
    .filter(
      (item) =>
        (item.lifecycle === "enabled" || item.lifecycle === "paused") &&
        // A follow-up whose one run has started is no longer still to come;
        // the routine ends once that run settles. Keep a missed/armed finish
        // wait visible so the person can act on it.
        !(
          item.targetPolicy === "same-thread" &&
          routineCadence(item.trigger) === "one-time" &&
          item.latestRunLifecycle !== undefined &&
          item.finishWait?.state !== "armed" &&
          item.finishWait?.state !== "missed" &&
          item.finishWait?.state !== "unavailable"
        ),
    )
    .map((item, index) => ({ item, index, place: PLACE_ORDER[placeOf(item, threadId)] }))
    .sort(
      (left, right) =>
        left.place - right.place ||
        dueOrder(left.item) - dueOrder(right.item) ||
        left.index - right.index,
    )
    .map((entry) => entry.item);
}

function dueOrder(summary: AutomationSummary): number {
  return summary.nextDueAt === null ? Number.POSITIVE_INFINITY : Date.parse(summary.nextDueAt);
}

/**
 * Every active and paused routine of this thread's Project, so a person sees
 * from the thread what already runs in its folder: this thread's own
 * follow-ups first, then the routines it created, then the rest. Each one can
 * be paused, resumed, or opened in Automations from its "…" menu, and a follow-up here
 * moved or cancelled. With none there is no row, unless the first read failed
 * and nobody knows: Environment's Add menu starts one, and the form it asks for
 * opens here. Follow up later and New automation are built by the host from
 * this thread's Project and mode. A text thread's new automation runs in that
 * thread; a Chat routine that starts a new thread per run is made in
 * Automations.
 *
 * The read lives outside the collapsible group because the group mounts its
 * body only while open, and a closed row could otherwise never show its count.
 */
export function EnvironmentRoutines(props: {
  readonly client: AutomationClient;
  readonly threadId: string;
  readonly projectId: string;
  readonly mode: ThreadRoute;
  readonly onOpenRoutine?: (automationId: string) => void;
  /** The form the Add menu asked for; each new request opens it here. */
  readonly request?: RoutineRequest | undefined;
  /** Called once the asked form is open, so the request is not answered again. */
  readonly onRequestTaken?: (() => void) | undefined;
  /** True on a coordinator thread, whose automations may start a playbook. */
  readonly coordinator?: boolean;
}) {
  const { client, threadId, projectId, mode } = props;
  const [routines, setRoutines] = useState<ReadonlyArray<AutomationSummary>>([]);
  // Whether an empty list means none, or that no read has succeeded yet.
  const [answer, setAnswer] = useState<"reading" | "read" | "failed">("reading");
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState<Opened>();
  const [showAll, setShowAll] = useState(false);
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const revision = useThreadActivityRevision("toolApprovals");
  const watchedTitle = useWatchedThreadTitle();

  const read = useCallback(
    async (signal?: AbortSignal) => {
      const items: AutomationSummary[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_ROUTINE_PAGES; page += 1) {
        const listed = await client.list(
          {
            mode,
            projectId,
            limit: ROUTINE_PAGE_LIMIT,
            ...(cursor === undefined ? {} : { cursor }),
          },
          signal,
        );
        if (signal?.aborted === true) return;
        items.push(...listed.items);
        if (listed.nextCursor === undefined || listed.nextCursor === null) break;
        cursor = listed.nextCursor;
      }
      const next = arrangeThreadRoutines(items, threadId);
      setRoutines((current) => (samePollingData(current, next) ? current : next));
      setAnswer("read");
    },
    [client, mode, projectId, threadId],
  );
  const refresh = useCallback(
    async (signal: AbortSignal) => {
      try {
        await read(signal);
      } catch {
        // A failed read keeps the last answer; nothing changes until one succeeds.
        if (!signal.aborted) setAnswer((current) => (current === "read" ? current : "failed"));
      }
    },
    [read],
  );
  useVisibleRefresh(
    refresh,
    revision,
    revision === undefined ? IDLE_ROUTINES_POLL_MS : THREAD_ACTIVITY_RECOVERY_MS,
  );

  async function act(run: () => Promise<AutomationCommandResult>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await run();
      if (result.kind === "automation-command-failed") {
        setMessage(result.message);
        return false;
      }
      await read();
      return true;
    } catch {
      setMessage("The change did not reach this computer. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submitFollowUp(editing: Editing, scheduledAt: string, taskPrompt: string) {
    const done = await act(() =>
      editing.kind === "new"
        ? client.followUp({
            kind: "schedule-follow-up",
            threadId: threadId as never,
            mode,
            projectId: projectId as never,
            scheduledAt: scheduledAt as never,
            taskPrompt,
          })
        : client.followUp({
            kind: "reschedule-follow-up",
            automationId: editing.summary.id,
            expectedVersion: editing.summary.version,
            scheduledAt: scheduledAt as never,
          }),
    );
    if (done) setOpened(undefined);
  }

  async function submitRoutine(request: AutomationThreadRoutineRequest) {
    if (await act(() => client.createThreadRoutine(request))) setOpened(undefined);
  }

  async function submitFinishWait(request: AutomationFollowUpRequest) {
    if (await act(() => client.followUp(request))) setOpened(undefined);
  }

  async function runRoutineNow(routine: AutomationSummary) {
    const requestId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `run-now-${Date.now()}`;
    if (
      await act(() =>
        client.execute({
          kind: "run-now-automation",
          automationId: routine.id,
          expectedVersion: routine.version,
          runNowRequestId: requestId as never,
        }),
      )
    ) {
      setOpened(undefined);
    }
  }

  function start(next: Opened) {
    setOpen(true);
    setOpened(next);
  }

  function close() {
    setOpened(undefined);
    setMessage(undefined);
  }

  const { onRequestTaken, request } = props;
  useEffect(() => {
    if (request === undefined) return;
    setOpen(true);
    setMessage(undefined);
    setOpened(
      request.kind === "follow-up"
        ? { kind: "follow-up", editing: { kind: "new" }, asked: request.asked }
        : { kind: request.kind, asked: request.asked },
    );
    onRequestTaken?.();
  }, [onRequestTaken, request]);

  const nowIso = new Date().toISOString();
  const shown =
    showAll || routines.length <= COLLAPSED_ROUTINE_COUNT
      ? routines
      : routines.slice(0, COLLAPSED_ROUTINE_COUNT);
  if (routines.length === 0 && opened === undefined && message === undefined) {
    // No row would claim that nothing runs here, which nobody has said yet.
    return answer === "failed" ? (
      <EnvironmentRow detail="Not available" icon={CalendarClock} label="Automations" />
    ) : null;
  }
  return (
    <EnvironmentGroup
      icon={CalendarClock}
      onOpenChange={setOpen}
      open={open}
      {...(routines.length === 0 ? {} : { summary: String(routines.length) })}
      title="Automations"
    >
      {opened === undefined ? null : (
        // Keyed, so a form that is still loading takes the keyboard when it arrives.
        <Suspense fallback={null} key={opened.kind}>
          <AskedForm asked={opened.asked}>
            {opened.kind === "follow-up" ? (
              <FollowUpPicker
                busy={busy}
                editing={opened.editing}
                onClose={close}
                onSubmit={(scheduledAt, taskPrompt) =>
                  void submitFollowUp(opened.editing, scheduledAt, taskPrompt)
                }
              />
            ) : opened.kind === "finish-wait" ? (
              <LazyEnvironmentFinishWaitPicker
                busy={busy}
                client={client}
                existingRoutines={routines}
                mode={mode}
                onClose={close}
                onRunRoutineNow={(routine) => void runRoutineNow(routine)}
                onSubmit={(request) => void submitFinishWait(request)}
                projectId={projectId}
                threadId={threadId}
              />
            ) : (
              <EnvironmentRoutineForm
                busy={busy}
                {...(props.coordinator === true ? { coordinator: true } : {})}
                mode={mode}
                onClose={close}
                onSubmit={(request) => void submitRoutine(request)}
                projectId={projectId}
                threadId={threadId}
              />
            )}
          </AskedForm>
        </Suspense>
      )}
      {message === undefined ? null : <OctantAlert tone="warning">{message}</OctantAlert>}
      {shown.length === 0 ? null : (
        <ul aria-label="Automations in this Project" className="environment-routines__list">
          {shown.map((summary) => {
            const place = placeOf(summary, threadId);
            const label = PLACE_LABEL[place];
            const paused = summary.lifecycle === "paused";
            const followUpHere = place === "follow-up-here";
            const isThreadFinished = summary.trigger.kind === "thread-finished";
            const finishWait = summary.finishWait;
            const remoteComputer =
              finishWait?.targetMemberId === undefined
                ? undefined
                : (finishWait.targetMemberName ?? String(finishWait.targetMemberId).slice(0, 8));
            const onRemote = remoteComputer === undefined ? "" : ` on ${remoteComputer}`;
            const watched = finishWait === undefined ? undefined : watchedTitle(finishWait);
            const finishWaitLabel =
              finishWait === undefined
                ? undefined
                : finishWait.state === "missed"
                  ? `Missed${onRemote} — needs your decision`
                  : finishWait.state === "unavailable"
                    ? `Cannot be checked${onRemote}`
                    : finishWait.state === "expired"
                      ? `Expired${onRemote}`
                      : finishWait.state === "armed"
                        ? `Waiting on ${
                            watched === undefined
                              ? `thread ${String(finishWait.targetThreadId).slice(0, 8)}`
                              : `“${watched}”`
                          }${onRemote}`
                        : undefined;
            const schedule = isThreadFinished
              ? (finishWaitLabel ?? routineScheduleLine(summary.trigger, summary.nextDueAt, nowIso))
              : followUpHere
                ? followUpWhenLabel(scheduledAtOf(summary), nowIso)
                : finishWaitLabel !== undefined
                  ? `${routineScheduleLine(summary.trigger, summary.nextDueAt, nowIso)} · ${finishWaitLabel}`
                  : routineScheduleLine(summary.trigger, summary.nextDueAt, nowIso);
            return (
              <li
                aria-label={summary.displayName}
                className="environment-routine"
                key={String(summary.id)}
              >
                <div className="environment-routine__text">
                  <span className="environment-routine__name">{summary.displayName}</span>
                  <p className="environment-routine__schedule">
                    {[
                      label === undefined ? undefined : <span key="place">{label}</span>,
                      <span key="when">
                        {summary.trigger.kind === "weekly-local"
                          ? `${schedule} (${summary.trigger.timeZone})`
                          : schedule}
                      </span>,
                      summary.lifecycle === "enabled" ? undefined : (
                        <span key="state">
                          {paused ? "Paused" : automationLifecycleLabel(summary.lifecycle)}
                        </span>
                      ),
                    ]
                      .filter((part) => part !== undefined)
                      .flatMap((part, index) =>
                        index === 0
                          ? [part]
                          : [
                              <span aria-hidden="true" key={`dot-${String(index)}`}>
                                {" · "}
                              </span>,
                              part,
                            ],
                      )}
                  </p>
                </div>
                {/* One "…" slot at the row's end, drawn at rest, so nothing
                    moves when a row is pointed at (maintainer request
                    2026-11-17: the four lines and two or three ghost buttons
                    per routine were the loudest thing in the panel). */}
                <OctantMenu
                  items={[
                    ...(finishWait?.state === "missed"
                      ? [
                          { value: "run-missed", label: "Run now", disabled: busy },
                          {
                            value: isThreadFinished ? "cancel" : "cancel-wait",
                            label: "Cancel wait",
                            destructive: true,
                            disabled: busy,
                          },
                        ]
                      : followUpHere && !isThreadFinished
                        ? [
                            { value: "change-time", label: "Change time", disabled: busy },
                            {
                              value: "cancel",
                              label: "Cancel follow-up",
                              destructive: true,
                              disabled: busy,
                            },
                          ]
                        : isThreadFinished
                          ? [
                              {
                                value: "cancel",
                                label: "Cancel follow-up",
                                destructive: true,
                                disabled: busy,
                              },
                            ]
                          : [
                              ...(finishWait?.state === "armed"
                                ? [
                                    {
                                      value: "cancel-wait",
                                      label: "Cancel thread wait",
                                      destructive: true,
                                      disabled: busy,
                                    },
                                  ]
                                : []),
                              {
                                value: "pause-resume",
                                label: paused ? "Resume" : "Pause",
                                disabled: busy,
                              },
                            ]),
                    ...(props.onOpenRoutine === undefined
                      ? []
                      : [{ value: "open", label: "Open in Automations" }]),
                  ]}
                  onValueChange={(value) => {
                    if (value === "change-time") {
                      start({ kind: "follow-up", editing: { kind: "move", summary } });
                    } else if (value === "run-missed" && finishWait !== undefined) {
                      const requestId =
                        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
                          ? crypto.randomUUID()
                          : `run-missed-${Date.now()}`;
                      void act(() =>
                        client.execute({
                          kind: "run-missed-finish-wait",
                          automationId: summary.id,
                          expectedVersion: summary.version,
                          waitId: finishWait.waitId,
                          runNowRequestId: requestId as never,
                        }),
                      );
                    } else if (value === "cancel-wait" && finishWait !== undefined) {
                      void act(() =>
                        client.execute({
                          kind: "cancel-finish-wait",
                          automationId: summary.id,
                          expectedVersion: summary.version,
                          waitId: finishWait.waitId,
                        }),
                      );
                    } else if (value === "cancel") {
                      void act(() =>
                        client.execute({
                          kind: "archive-automation",
                          automationId: summary.id,
                          expectedVersion: summary.version,
                        }),
                      );
                    } else if (value === "pause-resume") {
                      void act(() =>
                        client.execute({
                          kind: paused ? "resume-automation" : "pause-automation",
                          automationId: summary.id,
                          expectedVersion: summary.version,
                        }),
                      );
                    } else {
                      props.onOpenRoutine?.(String(summary.id));
                    }
                  }}
                  selectionMode="action"
                  trigger={<Ellipsis aria-hidden="true" size={16} />}
                  triggerClassName="environment-menu-trigger"
                  triggerLabel={`Actions for ${summary.displayName}`}
                  value=""
                />
              </li>
            );
          })}
        </ul>
      )}
      {routines.length > shown.length ? (
        <OctantButton
          className="environment-group__action window-no-drag"
          onClick={() => setShowAll(true)}
          size="sm"
          type="button"
          variant="ghost"
        >
          Show all {String(routines.length)}
        </OctantButton>
      ) : null}
    </EnvironmentGroup>
  );
}

/**
 * A form the row opened. The Add menu stands at the panel's foot, so the form
 * it asks for may be out of view: it comes into view and takes the keyboard.
 * Done or given up, it hands the keyboard back to what it took it from.
 */
function AskedForm(props: { readonly asked: number | undefined; readonly children: ReactNode }) {
  const { asked } = props;
  const form = useRef<HTMLDivElement>(null);
  const cameFrom = useRef<HTMLElement>(undefined);
  useEffect(() => {
    if (asked === undefined) return;
    return focusAfterMenu(() =>
      // A field that waits for its choices takes no keyboard yet; the next one does.
      form.current?.querySelector<HTMLElement>(
        ":is(input, textarea, select, button):not(:disabled)",
      ),
    );
  }, [asked]);
  useLayoutEffect(() => {
    const own = form.current;
    return () => {
      const active = document.activeElement;
      if (active === document.body || own?.contains(active) === true) cameFrom.current?.focus();
    };
  }, []);
  return (
    <div
      onFocus={(event) => {
        const from = event.relatedTarget;
        if (from instanceof HTMLElement && !event.currentTarget.contains(from)) {
          cameFrom.current ??= from;
        }
      }}
      ref={form}
    >
      {props.children}
    </div>
  );
}
