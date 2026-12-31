import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { requestPersonalMove } from "@octant/client-runtime/thread-move-request-client";
import type {
  PersonalMoveCommand as MoveCommand,
  PersonalMoveResult,
} from "@octant/contracts/thread-move-requests";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { WorkingNowThread } from "../../home/workingNow";
import type { CommandThread } from "../../palette/buildOctantCommands";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantCheckbox } from "../../ui/base/OctantCheckbox";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../../ui/base/OctantDialogParts";
import { OctantSelectField } from "../../ui/base/OctantSelect";
import { MoveProjectPicker } from "./MoveProjectPicker";
import { MoveContentReview } from "./MoveContentReview";
import "../../styles/project-folder-fields.css";
import "./prepare-shutdown.css";

interface PrepareShutdownProps {
  readonly threads: ReadonlyArray<WorkingNowThread>;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly baseUrl: string;
  readonly windowCapability: string;
  readonly hold: { current: boolean };
  readonly onClose: () => void;
  readonly onOpen?: (thread: CommandThread) => void;
}

type Computers = Extract<PersonalMoveResult, { status: "available" }>["computers"];
type Outcome =
  | Exclude<PersonalMoveResult, { status: "available" }>
  | { readonly status: "unknown" }
  | undefined;

function unresolved(result: Outcome) {
  return result?.status === "pending" || result?.status === "unknown";
}
function editable(result: Outcome) {
  return !unresolved(result) && result?.status !== "complete";
}

interface ShutdownRow {
  readonly key: string;
  readonly thread: CommandThread;
  readonly blocked: string | undefined;
  readonly unavailable: boolean;
  readonly activity: number;
}

function moveBlockReason(row: WorkingNowThread["thread"], sharedId: boolean) {
  if (sharedId)
    return "More than one saved thread has this ID. Octant can’t tell which one to move.";
  if (row.toolsOff) return "Threads with tools off stay on this computer.";
  if (row.runningTerminalCount) return "Terminal running on this computer";
  if (row.runningSubagentCount) return "Agents running on this computer";
  if (row.awaitingInput ?? row.activity === "attention") return "Waiting for your answer";
  return row.activity === "working" ? "Running on this computer" : undefined;
}

function candidates(threads: ReadonlyArray<WorkingNowThread>) {
  // Saved links can still open either history. A move addresses just the ID.
  const routes = new Map<string, CommandThread["mode"] | null>();
  for (const { mode, thread } of threads) {
    const previous = routes.get(thread.threadId);
    routes.set(thread.threadId, previous === undefined || previous === mode ? mode : null);
  }
  const rows = new Map<string, ShutdownRow>();
  for (const { mode, thread: row } of threads) {
    if (
      row.archived ||
      row.shelf ||
      row.completedAt ||
      row.snooze ||
      row.markedDone ||
      row.workDone ||
      row.projectConversation ||
      row.coordinator ||
      row.coordinatorThreadId ||
      (mode === THREAD_ROUTE.folder && row.messageWake) ||
      (mode === THREAD_ROUTE.checkout && row.lifecycle !== "active")
    )
      continue;
    const { threadId, title, projectId } = row;
    const key = mode + ":" + threadId;
    const sharedId = routes.get(threadId) === null;
    rows.set(key, {
      key,
      thread: { mode, threadId, title, ...(projectId ? { projectId } : {}) },
      blocked: moveBlockReason(row, sharedId),
      unavailable: sharedId || row.toolsOff === true,
      activity: Date.parse(row.updatedAt ?? row.createdAt ?? "") || 0,
    });
  }
  return rows;
}

type PersonalMoveCommand = Extract<MoveCommand, { threadId: string }>;

/** Hold a stable list while source rows become read-only. The host checks live state at each step. */
export function PrepareShutdown(props: PrepareShutdownProps) {
  const { baseUrl, windowCapability, hold, onClose } = props;
  const heading = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const live = useMemo(() => candidates(props.threads), [props.threads]);
  // Keep rows in place as a running thread finishes or its move is confirmed.
  const [initial] = useState(() =>
    Array.from(live.values()).sort(
      (left, right) =>
        Number(Boolean(right.blocked)) - Number(Boolean(left.blocked)) ||
        right.activity - left.activity,
    ),
  );
  const [selected, setSelected] = useState<ReadonlyMap<string, Outcome>>(() => new Map());
  const threads = initial
    .map((original) => {
      const latest = live.get(original.key);
      // A row keeps its own history for the whole review, even if a second
      // history with the same ID appears or disappears while the dialog is open.
      if (latest) return original.unavailable ? original : latest;
      if (original.unavailable || !selected.has(original.thread.threadId)) return undefined;
      return {
        ...original,
        unavailable: true,
        blocked: "This thread is no longer available to move.",
      };
    })
    .filter((row) => row !== undefined);
  const blockedIds = new Set(
    threads.filter((row) => row.blocked).map((row) => row.thread.threadId),
  );
  const running = threads.some(
    (row) => row.blocked && !row.unavailable && editable(selected.get(row.thread.threadId)),
  );
  const [computers, setComputers] = useState<Computers>();
  const [defaultComputer, setDefaultComputer] = useState("");
  const [destinations, setDestinations] = useState<ReadonlyMap<string, string>>(() => new Map());
  const options = computers?.map(({ memberId, name }) => ({ id: memberId, label: name })) ?? [];
  const defaultLabel = options.find((option) => option.id === defaultComputer)?.label;
  const perThreadOptions = [
    { id: "", label: defaultLabel ? "Default · " + defaultLabel : "Choose a destination" },
    ...options,
  ];
  const [acknowledged, setAcknowledged] = useState(false);
  const [current, setCurrent] = useState<PersonalMoveCommand>();
  const active = useRef<AbortController | undefined>(undefined);
  const busy = current !== undefined;
  useEffect(() => () => active.current?.abort(), []);

  const review: PersonalMoveCommand[] = [];
  const confirm: PersonalMoveCommand[] = [];
  let moved = 0;
  let pending = false;
  let missingDestination: string | undefined;
  for (const [threadId, result] of selected) {
    const destination = destinations.get(threadId) ?? defaultComputer;
    if (unresolved(result)) pending = true;
    else if (result?.status === "complete") moved++;
    else if (blockedIds.has(threadId)) continue;
    else if (!options.some((option) => option.id === destination)) missingDestination ??= threadId;
    else if (result?.status === "preview" && result.destination === destination) {
      if (result.phoneRequired && !result.phoneRequestId) continue;
      confirm.push({
        kind: "confirm",
        ...(result.phoneRequestId ? { phoneRequestId: result.phoneRequestId } : {}),
        threadId,
        destination,
        review: result.review,
        ...(result.projectChoice ? { projectChoice: result.projectChoice } : {}),
        ...(result.selectedUntracked ? { selectedUntracked: result.selectedUntracked } : {}),
      });
    } else if (
      (result?.status !== "projects" && result?.status !== "scratch") ||
      result.destination !== destination
    )
      review.push({ kind: "preview", threadId, destination });
  }

  async function run(commands: ReadonlyArray<PersonalMoveCommand>, selection = selected) {
    if (active.current || !commands.length) return;
    const controller = new AbortController();
    active.current = controller;
    const next = new Map(selection);
    const client = { baseUrl, windowCapability, fetch: globalThis.fetch };
    setAcknowledged(false);
    // Once confirmation begins, only an explicit host response can release the close check.
    hold.current = true;
    for (const command of commands) {
      setCurrent(command);
      const { threadId, kind } = command;
      const result = await requestPersonalMove(client, command, controller.signal);
      if (controller.signal.aborted) return;
      if (result?.status === "available") {
        setComputers(result.computers);
        const first = result.computers[0];
        if (first && !defaultComputer) setDefaultComputer(first.memberId);
        next.set(threadId, undefined);
      } else if (result?.status === "complete") {
        // An inspection can carry earlier conversation text. Keep only the receipt.
        next.set(threadId, {
          status: "complete",
          name: result.name,
          destination: result.destination,
          destinationThreadId: result.destinationThreadId,
        });
      } else if (result?.status === "pending") {
        next.set(threadId, {
          status: "pending",
          name: result.name,
          destination: result.destination,
          canCancel: result.canCancel,
          ...(result.projectTerminalChanged ? { projectTerminalChanged: true } : {}),
          ...(result.schedulesChanged ? { schedulesChanged: true } : {}),
        });
      } else if (
        (result?.status === "preview" ||
          result?.status === "projects" ||
          result?.status === "scratch") &&
        (kind === "preview" || kind === "confirm") &&
        result.destination === command.destination
      ) {
        next.set(threadId, result);
      } else if (unresolved(next.get(threadId)) || (kind === "confirm" && !result)) {
        next.set(threadId, { status: "unknown" });
      } else {
        next.set(
          threadId,
          result?.status === "refused"
            ? result
            : { status: "refused", message: "Could not check this move. Try again." },
        );
      }
      setSelected(new Map(next));
    }
    hold.current = [...next.values()].some(unresolved);
    active.current = undefined;
    setCurrent(undefined);
  }

  function toggle(threadId: string) {
    const next = new Map(selected);
    if (next.has(threadId)) {
      next.delete(threadId);
      const remaining = new Map(destinations);
      remaining.delete(threadId);
      setDestinations(remaining);
    } else {
      next.set(threadId, undefined);
      if (!computers?.length) void run([{ kind: "inspect", threadId }], next);
    }
    setSelected(next);
  }
  function close() {
    if (active.current || (hold.current && !acknowledged)) return;
    hold.current = false;
    onClose();
  }

  return (
    <OctantDialog
      className="project-dialog prepare-shutdown"
      // A list of checkboxes is not where a person starts: focus waits on Close.
      initialFocus={closeRef}
      label="Prepare to shut down"
      labelledBy={heading}
      onClose={close}
      open
      popupId="prepare-shutdown-dialog"
    >
      <OctantDialogHeader title="Prepare to shut down" titleId={heading} />
      <p>
        {threads.length
          ? "Move threads to another computer before you turn this one off. Select idle threads and review each move before anything leaves."
          : "No open threads on this computer need moving, so there is nothing to prepare."}{" "}
        Octant won’t shut down your computer.
      </p>
      {running ? (
        <p>
          Wait for active work to finish, open a thread to stop it, or leave it here. Running
          threads become selectable when idle.
        </p>
      ) : null}
      {computers?.length ? (
        <>
          <span className="project-dialog__field-label">Default destination</span>
          <OctantSelectField
            aria-label="Destination computer"
            value={defaultComputer}
            placeholder="Choose a destination"
            disabled={busy}
            options={options}
            onValueChange={(value) => {
              setDefaultComputer(value);
              const next = new Map(selected);
              for (const [id, result] of next)
                if (editable(result) && !destinations.has(id)) next.set(id, undefined);
              setSelected(next);
            }}
          />
        </>
      ) : selected.size && !busy && missingDestination ? (
        <p>
          {computers
            ? "Allow moves on a linked computer, then check again."
            : "Could not find a destination."}{" "}
          <OctantButton
            variant="secondary"
            size="sm"
            onClick={() => {
              if (missingDestination) void run([{ kind: "inspect", threadId: missingDestination }]);
            }}
          >
            Check computers
          </OctantButton>
        </p>
      ) : null}
      {threads.length ? (
        <ul className="move-thread__list" aria-label="Threads on this computer" aria-busy={busy}>
          {threads.map(({ key, thread, blocked }) => {
            const { threadId, title } = thread;
            const project = thread.projectId && props.projectNames.get(thread.projectId);
            const label = project ? title + " · " + project : title;
            const identity = (
              <span>
                {title}
                {project ? <span className="oct-meta"> · {project}</span> : null}
              </span>
            );
            const result = selected.get(threadId);
            if (blocked && editable(result) && current?.threadId !== threadId)
              return (
                <li className="move-thread__choice" key={key}>
                  {identity}
                  <span role="status">{blocked}</span>
                  {selected.has(threadId) ? (
                    <OctantButton
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => toggle(threadId)}
                    >
                      Leave here
                    </OctantButton>
                  ) : null}
                  {props.onOpen && live.has(key) ? (
                    <OctantButton
                      variant="secondary"
                      size="sm"
                      aria-label={"Open " + label}
                      disabled={busy || pending}
                      onClick={() => {
                        if (active.current || hold.current) return;
                        close();
                        props.onOpen?.(thread);
                      }}
                    >
                      Open thread
                    </OctantButton>
                  ) : null}
                </li>
              );
            return (
              <li className="move-thread__choice" key={key}>
                <label className="move-thread__title">
                  <OctantCheckbox
                    aria-label={"Select " + label}
                    disabled={busy || !editable(result)}
                    checked={selected.has(threadId)}
                    onChange={() => toggle(threadId)}
                  />
                  {identity}
                </label>
                {selected.has(threadId) &&
                editable(result) &&
                options.length > 0 &&
                (options.length > 1 || destinations.has(threadId)) ? (
                  <OctantSelectField
                    aria-label={"Destination for " + label}
                    value={destinations.get(threadId) ?? ""}
                    disabled={busy}
                    placeholder="Choose a destination"
                    options={perThreadOptions}
                    onValueChange={(value) => {
                      const next = new Map(destinations);
                      if (value) next.set(threadId, value);
                      else next.delete(threadId);
                      setDestinations(next);
                      setSelected(new Map(selected).set(threadId, undefined));
                    }}
                  />
                ) : null}
                {current?.threadId === threadId &&
                !(current.kind === "preview" && result?.status === "preview") ? (
                  <span role="status">{current.kind === "confirm" ? "Moving…" : "Checking…"}</span>
                ) : result?.status === "projects" ||
                  (thread.mode === THREAD_ROUTE.folder && result?.status === "scratch") ? (
                  <MoveProjectPicker
                    result={result}
                    disabled={busy}
                    onChoose={(projectChoice) =>
                      void run([
                        {
                          kind: "preview",
                          threadId,
                          destination: result.destination,
                          projectChoice,
                        },
                      ])
                    }
                  />
                ) : result?.status === "preview" ? (
                  <>
                    <span>
                      {result.name} · {result.providerName} · {result.model}
                    </span>
                    <MoveContentReview
                      result={result}
                      disabled={busy}
                      onReview={(action) => void run([{ ...action, threadId }])}
                    />
                    {result.phoneRequired &&
                      (result.phoneRequestId ? (
                        <span>
                          Open Threads on the selected phone, or Overview on an iPad, and approve
                          this thread. Then move it here.
                        </span>
                      ) : (
                        <OctantButton
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            void run([
                              {
                                kind: "preview",
                                threadId,
                                destination: result.destination,
                                askPhone: result.review,
                                ...(result.projectChoice
                                  ? { projectChoice: result.projectChoice }
                                  : {}),
                                ...(result.selectedUntracked
                                  ? { selectedUntracked: result.selectedUntracked }
                                  : {}),
                              },
                            ])
                          }
                        >
                          Ask phone
                        </OctantButton>
                      ))}
                    {current?.threadId === threadId ? <span role="status">Checking…</span> : null}
                  </>
                ) : result?.status === "complete" ? (
                  <span>Confirmed by {result.name}</span>
                ) : result?.status === "refused" ? (
                  <span>{result.message}</span>
                ) : result?.status === "pending" ? (
                  <>
                    {result.projectTerminalChanged ? (
                      <span>
                        Project terminal activity changed. Cancel the move and review it again.
                      </span>
                    ) : result.schedulesChanged ? (
                      <span>Schedules changed. Cancel the move and review it again.</span>
                    ) : (
                      <span>Waiting for {result.name}.</span>
                    )}
                    <div className="move-thread__title">
                      <OctantButton
                        variant="secondary"
                        size="sm"
                        disabled={busy || result.schedulesChanged || result.projectTerminalChanged}
                        onClick={() => void run([{ kind: "retry", threadId }])}
                      >
                        Retry
                      </OctantButton>
                      {result.canCancel ? (
                        <OctantButton
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => void run([{ kind: "cancel", threadId }])}
                        >
                          Cancel move
                        </OctantButton>
                      ) : null}
                    </div>
                  </>
                ) : result?.status === "unknown" ? (
                  <>
                    <span>Lost contact before confirmation.</span>
                    <OctantButton
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => void run([{ kind: "inspect", threadId }])}
                    >
                      Check move
                    </OctantButton>
                  </>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {confirm.length ? (
        <p>
          The originals become read-only. Sign-ins, memory and tool activity stay here. Each
          destination session waits for your next message.
        </p>
      ) : null}
      {selected.size ? (
        <p role="status">
          {moved} of {selected.size} moves confirmed.
          {pending || busy ? " Keep this computer on." : ""}
        </p>
      ) : null}
      {pending && !busy ? (
        <label className="move-thread__title">
          <OctantCheckbox
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
          />
          I’ll keep this computer on until the remaining moves are confirmed.
        </label>
      ) : null}
      {/* With nothing selected Close is the only answer: the footer's leading
          edge says what comes first, where a held step's reason stands. */}
      <OctantDialogFooter
        reason={
          threads.length && !selected.size
            ? "Nothing is selected yet. Select a thread to choose where it goes."
            : undefined
        }
      >
        <OctantButton
          variant="secondary"
          disabled={busy || (pending && !acknowledged)}
          onClick={close}
          ref={closeRef}
        >
          Close
        </OctantButton>
        {(review.length || missingDestination) && computers?.length ? (
          <OctantButton
            variant="secondary"
            disabled={busy || missingDestination !== undefined}
            onClick={() => void run(review)}
          >
            Review moves
          </OctantButton>
        ) : null}
        {confirm.length ? (
          <OctantButton disabled={busy} onClick={() => void run(confirm)}>
            Move {confirm.length} {confirm.length === 1 ? "thread" : "threads"}
          </OctantButton>
        ) : null}
      </OctantDialogFooter>
    </OctantDialog>
  );
}
