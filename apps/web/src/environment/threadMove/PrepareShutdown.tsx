import { requestPersonalMove } from "@octant/client-runtime/thread-move-request-client";
import type {
  PersonalMoveCommand as MoveCommand,
  PersonalMoveResult,
} from "@octant/contracts/thread-move-requests";
import { useEffect, useId, useRef, useState } from "react";
import type { CodeThreadNavigationItem } from "../../code/useCodeController";
import type { ChatThreadNavigationItem } from "../../shell/navigationModel";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantCheckbox } from "../../ui/base/OctantCheckbox";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { OctantSelectField } from "../../ui/base/OctantSelect";
import { MoveProjectPicker } from "./MoveProjectPicker";
import { MoveContentReview } from "./MoveContentReview";
import "./prepare-shutdown.css";

interface PrepareShutdownProps {
  readonly chat: ReadonlyArray<ChatThreadNavigationItem>;
  readonly work: ReadonlyArray<ChatThreadNavigationItem>;
  readonly code: ReadonlyArray<CodeThreadNavigationItem>;
  readonly baseUrl: string;
  readonly windowCapability: string;
  readonly hold: { current: boolean };
  readonly onClose: () => void;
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

function candidates({ chat, code, work }: PrepareShutdownProps) {
  return [
    ...chat
      .filter((row) => row.activity !== "working" && row.activity !== "attention" && !row.shelf)
      .map((row) => ({ ...row, mode: "Chat" })),
    ...work
      .filter(
        (row) =>
          row.activity !== "working" &&
          row.activity !== "attention" &&
          !row.shelf &&
          !row.workDone &&
          !row.runningTerminalCount &&
          !row.coordinator &&
          !row.coordinatorThreadId &&
          !row.messageWake,
      )
      .map((row) => ({ ...row, mode: "Work" })),
    ...code
      .filter(
        (row) =>
          row.lifecycle === "active" &&
          !row.executing &&
          !row.awaitingInput &&
          !row.projectConversation &&
          !row.coordinator &&
          !row.coordinatorThreadId &&
          !row.runningTerminalCount,
      )
      .map((row) => ({ ...row, mode: "Code" })),
  ]
    .filter(
      (row) => !row.completedAt && !row.snooze && !row.markedDone && !row.runningSubagentCount,
    )
    .map(({ title, threadId, mode }) => ({ title, threadId: String(threadId), mode }));
}

type PersonalMoveCommand = Extract<MoveCommand, { threadId: string }>;

/** Hold a stable list while source rows become read-only. The host checks live state at each step. */
export function PrepareShutdown(props: PrepareShutdownProps) {
  const { baseUrl, windowCapability, hold, onClose } = props;
  const heading = useId();
  const [threads] = useState(() => candidates(props));
  const [selected, setSelected] = useState<ReadonlyMap<string, Outcome>>(() => new Map());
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
      label="Prepare to shut down"
      labelledBy={heading}
      onClose={close}
      open
      popupId="prepare-shutdown-dialog"
    >
      <div className="project-dialog__header">
        <h1 id={heading}>Prepare to shut down</h1>
      </div>
      <p>
        {threads.length
          ? "Select idle threads on this computer. Review each move before continuing."
          : "There are no idle threads to move."}{" "}
        Octant won’t shut down your computer.
      </p>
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
            variant="outline"
            size="sm"
            onClick={() => {
              if (missingDestination) void run([{ kind: "inspect", threadId: missingDestination }]);
            }}
          >
            Check computers
          </OctantButton>
        </p>
      ) : null}
      <ul className="move-thread__list" aria-busy={busy}>
        {threads.map(({ threadId, mode, title }) => {
          const result = selected.get(threadId);
          return (
            <li className="move-thread__choice" key={threadId}>
              <label className="move-thread__title">
                <OctantCheckbox
                  aria-label={"Select " + title}
                  disabled={busy || !editable(result)}
                  checked={selected.has(threadId)}
                  onChange={() => toggle(threadId)}
                />
                <span>
                  {mode} · {title}
                </span>
              </label>
              {selected.has(threadId) &&
              editable(result) &&
              options.length > 0 &&
              (options.length > 1 || destinations.has(threadId)) ? (
                <OctantSelectField
                  aria-label={"Destination for " + title}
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
                (mode === "Work" && result?.status === "scratch") ? (
                <MoveProjectPicker
                  result={result}
                  disabled={busy}
                  onChoose={(projectChoice) =>
                    void run([
                      { kind: "preview", threadId, destination: result.destination, projectChoice },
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
                        Approve this thread on the selected phone in Home, then move it here.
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
                      variant="outline"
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
                    variant="outline"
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
      <div className="project-dialog__actions">
        <OctantButton
          size="sm"
          variant="ghost"
          disabled={busy || (pending && !acknowledged)}
          onClick={close}
        >
          Close
        </OctantButton>
        {(review.length || missingDestination) && computers?.length ? (
          <OctantButton
            size="sm"
            variant="outline"
            disabled={busy || missingDestination !== undefined}
            onClick={() => void run(review)}
          >
            Review moves
          </OctantButton>
        ) : null}
        {confirm.length ? (
          <OctantButton size="sm" disabled={busy} onClick={() => void run(confirm)}>
            Move {confirm.length} {confirm.length === 1 ? "thread" : "threads"}
          </OctantButton>
        ) : null}
      </div>
    </OctantDialog>
  );
}
