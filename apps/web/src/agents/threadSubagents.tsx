import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import { decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import { toolDisplayName } from "@octant/domain/tool-kinds";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { OctantButton } from "../ui/base/OctantButton";
import { readableModelId, resolvedModelName } from "../providers/providerModelLabel";
import {
  agentRunRecoveryLabel,
  agentRunResultHeldLine,
  agentRunWaitingLine,
} from "./agentsCenterModel";
import { isActiveAgentHierarchyStatus } from "./buildAgentHierarchyModel";
import { useSubagentProviders } from "./subagentProviders";
import {
  buildSubagentRows,
  subagentRunTime,
  subagentStartedAt,
  subagentWaitsOnPerson,
  type OctantStartedSubagentRow,
  type SubagentRow,
} from "./subagentRows";
import { SubagentStatusIcon, subagentStatusWord } from "./subagentStatus";
import { useChildRunStatus, type ChildRunStatusController } from "./useChildRunStatus";
import "./thread-subagents.css";

/**
 * One read of a thread's subagents, shared by everything in its pane: the
 * composer's tray and the rows in the transcript. Each used to be its own
 * one-second poll of the same parent summary.
 */
export const ThreadSubagentsContext = createContext<ChildRunStatusController | undefined>(
  undefined,
);

/**
 * Opens a subagent's conversation in Agents by its row id: the run id for one
 * Octant started, the observation's selection id for a provider's own. The
 * pane passes the handler the composer's card already uses, so a transcript
 * row and a card row open a child the same way. Without an id it opens the
 * list.
 */
export const ThreadSubagentOpenContext = createContext<((id?: string) => void) | undefined>(
  undefined,
);

export function ThreadSubagentsProvider(props: {
  readonly client: AgentRunClient;
  readonly threadId: string;
  readonly onOpenSubagent?: ((id?: string) => void) | undefined;
  readonly children: ReactNode;
}) {
  const subagents = useChildRunStatus({
    client: props.client,
    parentThreadId: decodeAgentRunParentThreadId(props.threadId),
  });
  return (
    <ThreadSubagentsContext value={subagents}>
      <ThreadSubagentOpenContext value={props.onOpenSubagent}>
        {props.children}
      </ThreadSubagentOpenContext>
    </ThreadSubagentsContext>
  );
}

/**
 * The span of the thread a turn owns: from its start until the next turn
 * starts. A subagent belongs to the turn that was running when it started,
 * because the host links a subagent to its parent thread, not to a turn.
 */
export interface TurnSubagentWindow {
  readonly from: string;
  /** Absent for the thread's latest turn, which owns everything after it. */
  readonly until?: string;
}

export function subagentRowsInWindow(
  rows: ReadonlyArray<SubagentRow>,
  window: TurnSubagentWindow,
): ReadonlyArray<SubagentRow> {
  const from = Date.parse(window.from);
  const until = window.until === undefined ? Number.POSITIVE_INFINITY : Date.parse(window.until);
  if (!Number.isFinite(from)) return [];
  return rows.filter((row) => {
    const started = Date.parse(subagentStartedAt(row));
    return Number.isFinite(started) && started >= from && started < until;
  });
}

const EFFORT_WORDS: Readonly<Record<string, string>> = {
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

/**
 * "Sonnet 5.5 High": the model, then the effort the run was asked for when the
 * host recorded one. A model no catalogue named reads as words rather than an
 * id. A run that reported no model shows none, never its parent's, and the
 * row says nothing in that place rather than "Model unknown".
 */
export function subagentModelLabel(row: SubagentRow): string {
  if (row.model === MODEL_UNKNOWN) return "";
  const effort =
    row.kind === "octant-started" && row.entry.normalizedReasoning !== undefined
      ? (EFFORT_WORDS[row.entry.normalizedReasoning] ?? row.entry.normalizedReasoning)
      : undefined;
  // It ran on the model behind the provider's default entry, so that is its name here.
  const model = resolvedModelName(readableModelId(row.model));
  return effort === undefined ? model : `${model} ${effort}`;
}

/** What the shared row model says when the host reported no model. */
const MODEL_UNKNOWN = "Model unknown";

/**
 * The one line under the name: what the subagent is doing, what it found, or
 * why it stopped. An observed child reports its own progress. A run Octant
 * started names the step it is on while it works, what it waits for while it
 * waits, then its result, or the host's recorded reason when it failed or was
 * interrupted; its state stands in where the host has none of these. A result
 * that cannot reach the thread says that first.
 */
export function subagentLatestLine(row: SubagentRow): string {
  const text =
    row.kind === "provider-started"
      ? (row.child.finalSummary ?? row.child.latestSummary)
      : managedRunLine(row.entry);
  const line = text
    ?.split("\n")
    .map((part) => part.trim())
    .find((part) => part !== "");
  return line ?? subagentStatusWord(row.lifecycleStatus);
}

function managedRunLine(entry: OctantStartedSubagentRow["entry"]): string | undefined {
  const { latestStep, lifecycleStatus } = entry;
  if (lifecycleStatus === "running" && latestStep !== undefined) {
    const name = toolDisplayName(latestStep.toolName);
    return latestStep.summary === undefined ? name : `${name} · ${latestStep.summary}`;
  }
  const reason =
    lifecycleStatus === "failed" || lifecycleStatus === "interrupted"
      ? agentRunRecoveryLabel(entry.recoveryReason)
      : undefined;
  return (
    agentRunResultHeldLine(entry) ?? agentRunWaitingLine(entry) ?? reason ?? entry.result?.text
  );
}

/** The task's first line, the row's name, as the agent that started it put it. */
export function subagentName(row: SubagentRow): string {
  return (
    row.task
      .split("\n")
      .map((part) => part.trim())
      .find((part) => part !== "") ?? row.task
  );
}

/**
 * The subagents a turn started, one quiet row each, under the turn's own
 * activity: its state, what it was asked, its latest line, the model and
 * effort, and how long it ran. They are read from the pane's shared read, so a
 * turn outside a pane that has one draws nothing.
 */
export function TurnSubagentRows(props: {
  readonly window: TurnSubagentWindow;
  /** Lists only the subagents this keeps, as Answers only does. */
  readonly only?: (row: SubagentRow) => boolean;
  /**
   * The window's rows, when the caller already built them to count them; the
   * thread's whole list is not built again for the same turn.
   */
  readonly rows?: ReadonlyArray<SubagentRow>;
}) {
  const subagents = useContext(ThreadSubagentsContext);
  const onOpen = useContext(ThreadSubagentOpenContext);
  const providers = useSubagentProviders();
  const windowRows =
    props.rows ??
    (subagents === undefined || subagents.status !== "ready"
      ? []
      : subagentRowsInWindow(
          buildSubagentRows({
            entries: subagents.entries,
            observations: subagents.observations,
            ...(providers === undefined ? {} : { providers }),
          }),
          props.window,
        ));
  const rows = windowRows.filter((row) => props.only?.(row) ?? true);
  const live = rows.some((row) => isActiveAgentHierarchyStatus(row.lifecycleStatus));
  const now = useNow(live);
  if (rows.length === 0) return null;
  return (
    <ul aria-label="Agents" className="turn-subagents">
      {rows.map((row) => {
        const name = subagentName(row);
        const latest = subagentLatestLine(row);
        const model = subagentModelLabel(row);
        const ran = subagentRunTime(row, now);
        const status = subagentStatusWord(row.lifecycleStatus);
        const label = [
          name,
          model === "" ? row.providerName : `${row.providerName} ${model}`,
          status,
          ran,
        ]
          .filter((part) => part !== "")
          .join(", ");
        const content = (
          <>
            <span aria-hidden="true" className="turn-subagents__status">
              <SubagentStatusIcon
                asksPerson={subagentWaitsOnPerson(row)}
                lifecycleStatus={row.lifecycleStatus}
              />
            </span>
            {/* Beside each other once it ended; while it is under way the
                line stands under the task, where a long task cannot cut it. */}
            <span aria-hidden="true" className="turn-subagents__text">
              <span className="turn-subagents__name" title={row.task}>
                {name}
              </span>
              <span className="turn-subagents__latest" title={latest}>
                {latest}
              </span>
            </span>
            <span
              aria-hidden="true"
              className="turn-subagents__model"
              title={model === "" ? undefined : `${row.providerName} · ${model}`}
            >
              {model}
            </span>
            <span aria-hidden="true" className="turn-subagents__time">
              {ran}
            </span>
          </>
        );
        return (
          <li
            className="turn-subagents__row"
            data-active={isActiveAgentHierarchyStatus(row.lifecycleStatus)}
            data-status={row.lifecycleStatus}
            key={row.id}
            {...(onOpen === undefined ? { "aria-label": label } : {})}
          >
            {onOpen === undefined ? (
              content
            ) : (
              <OctantButton
                aria-label={label}
                className="turn-subagents__open"
                onClick={() => onOpen(row.id)}
                type="button"
                variant="bare"
              >
                {content}
              </OctantButton>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The current time, ticking once a second while a subagent is still running. */
function useNow(live: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    return scheduleVisibleInterval(() => setNow(Date.now()), 1_000);
  }, [live]);
  return now;
}
