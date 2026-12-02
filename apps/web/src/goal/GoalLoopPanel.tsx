import "../styles/thread-goal.css";
import type { GoalLoopClient, GoalLoopProjection } from "@octant/client-runtime/goal-loop-client";
import {
  decodeAggregateVersion,
  decodeGoalLoopId,
  type GoalLoop,
  type ThreadGoal,
} from "@octant/contracts";
import { WORK_GOAL_LOOP_CEILING, goalLoopBurnDown, goalLoopPauseText } from "@octant/domain";
import { useCallback, useEffect, useRef, useState } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { OctantButton } from "../ui/base/OctantButton";

/**
 * How often an open panel re-reads an active loop. A running loop advances its
 * rounds and aggregate version in the background, so a panel left open without
 * polling would show stale round counts and fail Pause/Stop on stale-version.
 */
export const GOAL_LOOP_REFRESH_INTERVAL_MS = 5_000;

const READ_ERROR_NOTICE = "The loop could not be read.";

export interface GoalLoopPanelProps {
  readonly client?: GoalLoopClient;
  readonly threadId: string;
  /** The goal the loop works on; absent means there is nothing to loop over. */
  readonly goal: ThreadGoal | null;
}

const LIMIT_LABEL = {
  tokens: "tokens",
  time: "time",
  turns: "turns",
  none: "nothing",
} as const;

/**
 * What a loop is doing, and how to stop it.
 *
 * The two things a person needs while something works unattended are how much
 * of the budget is left and a way to end it. Both are here and neither is
 * behind a disclosure: a loop you cannot see the end of is a loop you cannot
 * supervise.
 *
 * Every control is a host command. Nothing renders as changed before the host
 * accepted it, and a refusal is shown in the host's own words rather than
 * re-derived here.
 */
export function GoalLoopPanel(props: GoalLoopPanelProps) {
  const { client, goal, threadId } = props;
  const goalId = goal === null ? undefined : String(goal.id);
  const goalVersion = goal?.version;
  const [projection, setProjection] = useState<GoalLoopProjection>({ loop: null, rounds: [] });
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const generationRef = useRef(0);
  const inFlightTokenRef = useRef<number | undefined>(undefined);

  const reload = useCallback(
    async (options?: { readonly skipIfInFlight?: boolean }) => {
      if (client === undefined || goalId === undefined) return;
      if (
        options?.skipIfInFlight === true &&
        inFlightTokenRef.current !== undefined &&
        inFlightTokenRef.current === generationRef.current
      ) {
        return;
      }
      const token = ++generationRef.current;
      inFlightTokenRef.current = token;
      try {
        const next = await client.read(threadId);
        if (token !== generationRef.current) return;
        setProjection(next);
        setNotice((current) => (current === READ_ERROR_NOTICE ? undefined : current));
      } catch {
        if (token !== generationRef.current) return;
        setNotice(READ_ERROR_NOTICE);
      } finally {
        if (inFlightTokenRef.current === token) {
          inFlightTokenRef.current = undefined;
        }
      }
    },
    [client, goalId, threadId],
  );

  useEffect(() => {
    void reload();
    return () => {
      generationRef.current += 1;
      inFlightTokenRef.current = undefined;
    };
  }, [goalVersion, reload]);

  const loop = projection.loop;
  const loopStatus = loop?.status;
  const refreshing =
    !busy &&
    client !== undefined &&
    goal !== null &&
    (loopStatus === "running" || loopStatus === "paused" || loopStatus === "awaiting-approval");
  useEffect(() => {
    if (!refreshing) return;
    return scheduleVisibleInterval(() => {
      void reload({ skipIfInFlight: true });
    }, GOAL_LOOP_REFRESH_INTERVAL_MS);
  }, [refreshing, reload]);

  if (client === undefined || goal === null) return null;

  const run = async (command: Parameters<GoalLoopClient["execute"]>[0]) => {
    setBusy(true);
    const token = ++generationRef.current;
    inFlightTokenRef.current = token;
    try {
      const result = await client.execute(command);
      if (token !== generationRef.current) return;
      if (result.kind === "goal-loop-refused") {
        setNotice(result.message);
        if (result.reason === "stale-version") {
          await reload();
        }
        return;
      }
      setNotice(undefined);
      setProjection({ loop: result.loop, rounds: result.rounds });
    } catch (error) {
      if (token !== generationRef.current) return;
      setNotice(error instanceof Error ? error.message : "The loop command failed.");
    } finally {
      if (inFlightTokenRef.current === token) {
        inFlightTokenRef.current = undefined;
      }
      setBusy(false);
    }
  };

  const startLoop = (expectedVersion: GoalLoop["version"]) =>
    void run({
      kind: "start-goal-loop",
      threadId,
      expectedVersion,
      loopId: decodeGoalLoopId(crypto.randomUUID()),
      goalId: goal.id,
      ceiling: WORK_GOAL_LOOP_CEILING,
      trigger: { kind: "continuous" },
    });

  if (loop === null) {
    return (
      <section aria-label="Goal loop" className="goal-loop">
        <h4 className="goal-loop__title">Work on this on its own</h4>
        <p className="goal-loop__note">
          Each round is an ordinary turn in this thread. A folder has no checkpoint to go back to,
          so every round asks before each edit. It stops at the budget, at any approval, and if this
          thread&rsquo;s access widens.
        </p>
        <OctantButton
          disabled={busy}
          onClick={() => startLoop(decodeAggregateVersion(0))}
          type="button"
          variant="secondary"
        >
          Start loop
        </OctantButton>
        {notice === undefined ? null : (
          <p className="goal-loop__notice" role="status">
            {notice}
          </p>
        )}
      </section>
    );
  }

  const burn = goalLoopBurnDown(goal.budget, goal.usage);
  const percent = Math.round(burn.fractionSpent * 100);
  const terminal = loop.status === "stopped" || loop.status === "complete";

  return (
    <section aria-label="Goal loop" className="goal-loop">
      <h4 className="goal-loop__title">Loop</h4>
      <p className="goal-loop__state" data-status={loop.status}>
        <span className="goal-loop__status">{statusLabel(loop)}</span>
        <span className="goal-loop__rounds">
          {loop.roundsRun === 1 ? "1 round" : `${String(loop.roundsRun)} rounds`}
        </span>
      </p>

      <p className="goal-loop__burn">
        <span
          aria-label={`Budget spent: ${String(percent)} percent`}
          className="goal-loop__burn-bar"
          role="img"
        >
          <span className="goal-loop__burn-fill" style={{ inlineSize: `${String(percent)}%` }} />
        </span>
        <span className="goal-loop__burn-text">
          {burn.limiting === "none"
            ? "No budget set"
            : `${String(percent)}% of ${LIMIT_LABEL[burn.limiting]} spent`}
        </span>
      </p>

      {loop.pauseReason === undefined ? null : (
        <p className="goal-loop__reason" role="status">
          {goalLoopPauseText(loop.pauseReason)}
        </p>
      )}

      <div className="goal-loop__actions">
        {terminal ? (
          <OctantButton
            disabled={busy}
            onClick={() => startLoop(loop.version)}
            type="button"
            variant="secondary"
          >
            Start loop
          </OctantButton>
        ) : loop.status === "running" ? (
          <OctantButton
            disabled={busy}
            onClick={() =>
              void run({ kind: "pause-goal-loop", threadId, expectedVersion: loop.version })
            }
            type="button"
            variant="secondary"
          >
            Pause
          </OctantButton>
        ) : (
          <OctantButton
            disabled={busy}
            onClick={() =>
              void run({ kind: "resume-goal-loop", threadId, expectedVersion: loop.version })
            }
            type="button"
            variant="secondary"
          >
            Resume
          </OctantButton>
        )}
        {terminal ? null : (
          <OctantButton
            disabled={busy}
            onClick={() =>
              void run({ kind: "stop-goal-loop", threadId, expectedVersion: loop.version })
            }
            type="button"
            variant="ghost"
          >
            Stop
          </OctantButton>
        )}
        {terminal ? null : (
          <OctantButton
            disabled={busy || loop.ceiling.tools === false}
            onClick={() =>
              void run({
                kind: "narrow-goal-loop-ceiling",
                threadId,
                expectedVersion: loop.version,
                ceiling: { ...loop.ceiling, tools: false },
              })
            }
            type="button"
            variant="ghost"
          >
            Withhold tools
          </OctantButton>
        )}
      </div>

      {notice === undefined ? null : (
        <p className="goal-loop__notice" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}

function statusLabel(loop: GoalLoop): string {
  switch (loop.status) {
    case "running":
      return "Running";
    case "paused":
      return "Paused";
    case "awaiting-approval":
      return "Waiting for an approval";
    case "budget-limited":
      return "Budget spent";
    case "stopped":
      return "Stopped";
    case "complete":
      return "Complete";
  }
}
