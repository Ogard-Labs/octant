import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import "../styles/environment.css";
import type { AutomationClient } from "@octant/client-runtime";
import type {
  AutomationFinishWaitRemoteMember,
  AutomationFinishWaitTargetCandidate,
  AutomationFollowUpRequest,
  AutomationSummary,
  AutomationThreadFinishCondition,
} from "@octant/contracts/automation";
import { useEffect, useId, useMemo, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";

type FinishWaitAction = "same-thread" | "new-thread" | "run-routine";

const LOCAL_COMPUTER_ID = "__this-computer__";
const DEFAULT_FINISH_WAIT_PROMPT = "Review what that thread finished and continue from here.";

const TARGET_STATUS_LABEL: Record<AutomationFinishWaitTargetCandidate["status"], string> = {
  working: "working",
  waiting: "waiting for you",
  idle: "idle",
  done: "settled",
  unavailable: "unavailable",
};

function remoteMemberLabel(member: AutomationFinishWaitRemoteMember): string {
  switch (member.status) {
    case "available":
      return member.name;
    case "unreachable":
      return `${member.name} (unreachable)`;
    case "unsupported":
      return `${member.name} (needs update)`;
    case "unauthorized":
      return `${member.name} (no thread access)`;
  }
}

function remoteMemberNotice(member: AutomationFinishWaitRemoteMember): string | undefined {
  switch (member.status) {
    case "available":
      return undefined;
    case "unreachable":
      return `${member.name} is unreachable right now. You can pick a thread once it reconnects.`;
    case "unsupported":
      return `${member.name} does not answer this yet. Update Octant on that computer to wait on its threads.`;
    case "unauthorized":
      return `This computer does not have thread-read access on ${member.name}. Grant thread-read access in Hub settings on that computer.`;
  }
}

function emptyThreadLabel(
  loading: boolean,
  remoteMember: AutomationFinishWaitRemoteMember | undefined,
): string {
  if (loading) return "Loading threads…";
  if (remoteMember === undefined) return "No other threads available on this computer";
  switch (remoteMember.status) {
    case "unreachable":
      return "Computer is unreachable";
    case "unsupported":
      return "Computer does not answer this yet";
    case "unauthorized":
      return "No shared threads on this computer";
    case "available":
      return "No shared threads available on that computer";
  }
}

/**
 * Compact picker for arming a one-shot follow-up or routine run when another
 * thread on this computer or a connected hub computer finishes. Lists only
 * threads the person can open (or read across the hub), excludes this thread
 * itself, and warns if the chosen thread already satisfies the condition so
 * the person can either run now or wait for its next turn.
 */
export function EnvironmentFinishWaitPicker(props: {
  readonly client: AutomationClient;
  readonly threadId: string;
  readonly projectId: string;
  readonly mode: ThreadRoute;
  readonly existingRoutines: ReadonlyArray<AutomationSummary>;
  readonly busy: boolean;
  readonly onSubmit: (request: AutomationFollowUpRequest) => void;
  readonly onRunRoutineNow?: (routine: AutomationSummary) => void;
  readonly onClose: () => void;
}) {
  const { client, threadId, projectId, mode, existingRoutines } = props;
  const ids = {
    computer: useId(),
    target: useId(),
    condition: useId(),
    action: useId(),
    routine: useId(),
    prompt: useId(),
  };
  const [targets, setTargets] = useState<ReadonlyArray<AutomationFinishWaitTargetCandidate>>([]);
  const [remoteMembers, setRemoteMembers] = useState<
    ReadonlyArray<AutomationFinishWaitRemoteMember>
  >([]);
  const [computerId, setComputerId] = useState(LOCAL_COMPUTER_ID);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const [targetId, setTargetId] = useState("");
  const [condition, setCondition] = useState<AutomationThreadFinishCondition>("turn-finished");
  const [action, setAction] = useState<FinishWaitAction>("same-thread");
  const [routineId, setRoutineId] = useState("");
  const [prompt, setPrompt] = useState(DEFAULT_FINISH_WAIT_PROMPT);

  const selectableRoutines = useMemo(
    () =>
      existingRoutines.filter(
        (item) =>
          item.lifecycle === "enabled" &&
          item.targetPolicy !== "same-thread" &&
          item.trigger.kind !== "thread-finished",
      ),
    [existingRoutines],
  );

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(undefined);
    const load = client.listFinishWaitTargets;
    if (load === undefined) {
      setTargets([]);
      setRemoteMembers([]);
      setLoading(false);
      return;
    }
    void load(controller.signal)
      .then((response) => {
        if (!active) return;
        const eligible = response.targets.filter(
          (entry) => !(entry.memberId === undefined && String(entry.threadId) === threadId),
        );
        const membersById = new Map<string, AutomationFinishWaitRemoteMember>();
        for (const member of response.remoteMembers ?? []) {
          membersById.set(String(member.memberId), member);
        }
        for (const entry of eligible) {
          if (entry.memberId !== undefined && !membersById.has(String(entry.memberId))) {
            membersById.set(String(entry.memberId), {
              memberId: entry.memberId,
              name: entry.memberName ?? String(entry.memberId).slice(0, 8),
              status: "available",
            });
          }
        }
        setTargets(eligible);
        setRemoteMembers([...membersById.values()]);
        const localFirst = eligible.find((entry) => entry.memberId === undefined);
        const first = localFirst ?? eligible[0];
        if (first !== undefined) {
          const initialComputer =
            first.memberId === undefined ? LOCAL_COMPUTER_ID : String(first.memberId);
          setComputerId((current) =>
            current === LOCAL_COMPUTER_ID && localFirst === undefined ? initialComputer : current,
          );
          setTargetId((current) => current || String(first.threadId));
        }
      })
      .catch(() => {
        if (!active) return;
        setLoadError("Could not load threads on this computer.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [client, threadId]);

  const visibleTargets = useMemo(
    () =>
      computerId === LOCAL_COMPUTER_ID
        ? targets.filter((entry) => entry.memberId === undefined)
        : targets.filter(
            (entry) => entry.memberId !== undefined && String(entry.memberId) === computerId,
          ),
    [computerId, targets],
  );

  useEffect(() => {
    if (visibleTargets.some((entry) => String(entry.threadId) === targetId)) return;
    setTargetId(visibleTargets[0] === undefined ? "" : String(visibleTargets[0].threadId));
  }, [visibleTargets, targetId]);

  useEffect(() => {
    if (action === "run-routine" && routineId === "" && selectableRoutines[0] !== undefined) {
      setRoutineId(String(selectableRoutines[0].id));
    }
  }, [action, routineId, selectableRoutines]);

  const selectedRemoteMember =
    computerId === LOCAL_COMPUTER_ID
      ? undefined
      : remoteMembers.find((member) => String(member.memberId) === computerId);
  const remoteNotice =
    selectedRemoteMember === undefined ? undefined : remoteMemberNotice(selectedRemoteMember);
  const selectedTarget = visibleTargets.find((entry) => String(entry.threadId) === targetId);
  const selectedRoutine = selectableRoutines.find((item) => String(item.id) === routineId);
  const alreadyMet =
    selectedTarget !== undefined &&
    (condition === "done" ? selectedTarget.alreadyDone : selectedTarget.alreadyTurnFinished);

  const ready =
    selectedTarget !== undefined &&
    (action === "run-routine" ? selectedRoutine !== undefined : prompt.trim().length > 0);

  function handleSubmit() {
    if (!ready || selectedTarget === undefined) return;
    const memberField =
      selectedTarget.memberId === undefined ? {} : { targetMemberId: selectedTarget.memberId };
    if (action === "run-routine") {
      if (selectedRoutine === undefined) return;
      props.onSubmit({
        kind: "arm-routine-finish-wait",
        automationId: selectedRoutine.id,
        expectedVersion: selectedRoutine.version,
        targetThreadId: selectedTarget.threadId as never,
        targetMode: selectedTarget.mode,
        targetProjectId: selectedTarget.projectId,
        ...memberField,
        condition,
      });
      return;
    }
    props.onSubmit({
      kind: "arm-thread-finish-follow-up",
      action,
      threadId: threadId as never,
      mode,
      projectId: projectId as never,
      targetThreadId: selectedTarget.threadId as never,
      targetMode: selectedTarget.mode,
      targetProjectId: selectedTarget.projectId,
      ...memberField,
      condition,
      taskPrompt: prompt.trim(),
    });
  }

  return (
    <form
      aria-label="Wait for another thread"
      className="environment-follow-up-picker"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        handleSubmit();
      }}
    >
      {remoteMembers.length > 0 ? (
        <div className="environment-follow-up-picker__field">
          <label htmlFor={ids.computer}>Computer</label>
          <OctantSelectField
            aria-label="Computer"
            disabled={loading || props.busy}
            id={ids.computer}
            onValueChange={setComputerId}
            options={[
              { id: LOCAL_COMPUTER_ID, label: "This computer" },
              ...remoteMembers.map((member) => ({
                id: String(member.memberId),
                label: remoteMemberLabel(member),
              })),
            ]}
            value={computerId}
          />
        </div>
      ) : null}

      <div className="environment-follow-up-picker__field">
        <label htmlFor={ids.target}>Watch thread</label>
        <OctantSelectField
          aria-label="Watch thread"
          disabled={loading || props.busy || visibleTargets.length === 0}
          id={ids.target}
          onValueChange={setTargetId}
          options={
            visibleTargets.length === 0
              ? [
                  {
                    id: "",
                    label: emptyThreadLabel(loading, selectedRemoteMember),
                  },
                ]
              : visibleTargets.map((entry) => ({
                  id: String(entry.threadId),
                  label: `${entry.title} (${TARGET_STATUS_LABEL[entry.status]})`,
                }))
          }
          value={targetId}
        />
      </div>

      {remoteNotice === undefined ? null : <OctantAlert tone="warning">{remoteNotice}</OctantAlert>}
      {loadError === undefined ? null : <OctantAlert tone="warning">{loadError}</OctantAlert>}

      <div className="environment-follow-up-picker__field">
        <label htmlFor={ids.condition}>When</label>
        <OctantSelectField
          aria-label="When"
          disabled={props.busy}
          id={ids.condition}
          onValueChange={(value) => setCondition(value === "done" ? "done" : "turn-finished")}
          options={[
            { id: "turn-finished", label: "Its next turn finishes" },
            { id: "done", label: "It is settled" },
          ]}
          value={condition}
        />
      </div>

      {alreadyMet ? (
        <OctantAlert tone="neutral">
          <span>
            {condition === "done"
              ? "That thread is already settled. Wait for it to settle again, or act now."
              : "That thread already finished its last turn. Arming waits for its next finished turn, or you can act now."}
          </span>
          {action === "run-routine" &&
          selectedRoutine !== undefined &&
          props.onRunRoutineNow !== undefined ? (
            <OctantButton
              className="window-no-drag"
              disabled={props.busy}
              onClick={() => props.onRunRoutineNow?.(selectedRoutine)}
              size="xs"
              type="button"
              variant="secondary"
            >
              Run now
            </OctantButton>
          ) : null}
        </OctantAlert>
      ) : null}

      {mode === THREAD_ROUTE.text ? null : (
        <div className="environment-follow-up-picker__field">
          <label htmlFor={ids.action}>Then</label>
          <OctantSelectField
            aria-label="Then"
            disabled={props.busy}
            id={ids.action}
            onValueChange={(next) =>
              setAction(next === "new-thread" || next === "run-routine" ? next : "same-thread")
            }
            options={[
              { id: "same-thread", label: "Resume this thread" },
              { id: "new-thread", label: "Start a new thread in this Project" },
              ...(selectableRoutines.length > 0
                ? [{ id: "run-routine", label: "Run an existing automation once more" }]
                : []),
            ]}
            value={action}
          />
        </div>
      )}

      {action === "run-routine" ? (
        <div className="environment-follow-up-picker__field">
          <label htmlFor={ids.routine}>Automation</label>
          <OctantSelectField
            aria-label="Automation"
            disabled={props.busy}
            id={ids.routine}
            onValueChange={setRoutineId}
            options={selectableRoutines.map((item) => ({
              id: String(item.id),
              label: item.displayName,
            }))}
            value={routineId}
          />
        </div>
      ) : (
        <div className="environment-follow-up-picker__field">
          <label htmlFor={ids.prompt}>What to do</label>
          <OctantTextarea
            id={ids.prompt}
            onChange={(event) => setPrompt(event.target.value)}
            rows={2}
            value={prompt}
          />
        </div>
      )}

      <p className="environment-follow-up-picker__note">
        {selectedTarget?.memberId !== undefined
          ? mode === THREAD_ROUTE.text
            ? "Checks that computer periodically. Runs once in this thread using its model and account. Expires after 7 days."
            : "Checks that computer periodically. Runs once at Ask first (no unattended Full access), using this thread's model and account. Expires after 7 days."
          : mode === THREAD_ROUTE.text
            ? "Runs once in this thread using its model and account. Expires after 7 days."
            : "Runs once at Ask first (no unattended Full access), using this thread's model and account. Expires after 7 days."}
      </p>

      <div className="environment-routine__actions">
        <OctantButton
          className="window-no-drag"
          disabled={!ready || props.busy}
          size="sm"
          type="submit"
        >
          Wait for thread
        </OctantButton>
        <OctantButton
          className="window-no-drag"
          onClick={props.onClose}
          size="sm"
          type="button"
          variant="ghost"
        >
          Close
        </OctantButton>
      </div>
    </form>
  );
}
