import "../styles/environment.css";
import { useContext, useMemo, useState } from "react";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import { decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import { Bot, Ellipsis, History, PanelRight } from "../ui/icons";
import { useChildRunStatus, type ChildRunStatusController } from "../agents/useChildRunStatus";
import { subagentNeedsReview } from "../agents/buildAgentHierarchyModel";
import { SubagentStatusIcon, subagentStatusWord } from "../agents/subagentStatus";
import type { SubagentProviderIdentity } from "../agents/AgentRunDependencyGraph";
import { useNow } from "../agents/useNow";
import {
  buildSubagentRows,
  isActiveSubagentRow,
  subagentRunTime,
  subagentWaitsOnPerson,
  type SubagentRow,
} from "../agents/subagentRows";
import {
  SubagentProviderMark,
  useProviderMarksShown,
  useSubagentProviders,
} from "../agents/subagentProviders";
import { ThreadSubagentsContext } from "../agents/threadSubagents";
import { ThreadConnectionLostContext } from "../transcript/ThreadConnectionNotice";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import {
  EnvironmentGroup,
  EnvironmentHead,
  EnvironmentMore,
  EnvironmentTile,
} from "./EnvironmentGroup";

/** Previous agents always in view; the rest stand behind "Show N more". */
const PREVIOUS_IN_VIEW = 6;

export interface EnvironmentSubagentsProps {
  readonly client: AgentRunClient;
  readonly threadId: string;
  readonly onOpenAgents?: (runId?: string) => void;
  /** Provider instances by id; the app's own when omitted. */
  readonly providers?: ReadonlyMap<string, SubagentProviderIdentity>;
}

/**
 * The thread's agents in Environment, under their small name with the button
 * that opens the Agents tool: the ones at work or waiting first, with their
 * state and time so far, then Previous agents, newest first, with how each
 * ended and how long it ran. A press on a row opens that agent; Stop lives in
 * an active row's menu. A thread with no agents has no group. Requests waiting
 * on the person belong above the composer and never appear in this list.
 */
export function EnvironmentSubagents(props: EnvironmentSubagentsProps) {
  const shared = useContext(ThreadSubagentsContext);
  return shared === undefined ? (
    <OwnEnvironmentSubagents {...props} />
  ) : (
    <EnvironmentSubagentsBody {...props} controller={shared} />
  );
}

function OwnEnvironmentSubagents(props: EnvironmentSubagentsProps) {
  const controller = useChildRunStatus({
    client: props.client,
    parentThreadId: decodeAgentRunParentThreadId(props.threadId),
  });
  return <EnvironmentSubagentsBody {...props} controller={controller} />;
}

function EnvironmentSubagentsBody(
  props: EnvironmentSubagentsProps & { readonly controller: ChildRunStatusController },
) {
  const { controller } = props;
  const connectionLost = useContext(ThreadConnectionLostContext);
  const providers = useSubagentProviders(props.providers);
  const rows = useMemo(
    () =>
      buildSubagentRows({
        entries: controller.entries,
        observations: controller.observations,
        ...(providers === undefined ? {} : { providers }),
      }),
    [controller.entries, controller.observations, providers],
  );
  const running = useMemo(
    () =>
      rows
        .filter(isActiveSubagentRow)
        .sort(
          (a, b) =>
            Number(b.lifecycleStatus === "waiting") - Number(a.lifecycleStatus === "waiting"),
        ),
    [rows],
  );
  const previous = useMemo(
    () =>
      rows
        .filter((row) => !isActiveSubagentRow(row))
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    [rows],
  );
  const [showingAll, setShowingAll] = useState(false);
  const foldedCount = previous.length - PREVIOUS_IN_VIEW;
  const stale = controller.reconnecting || connectionLost;
  const now = useNow(controller.status === "ready" && running.length > 0);
  const [stoppingObservedId, setStoppingObservedId] = useState<string | undefined>();

  const stopRow = async (row: SubagentRow) => {
    if (row.kind === "octant-started") {
      await controller.cancelRun(row.id);
      return;
    }
    if (row.child.control === "stop" && props.client.stopObserved !== undefined) {
      setStoppingObservedId(row.id);
      try {
        await props.client.stopObserved({
          parentThreadId: row.child.parentThreadId,
          observationId: row.child.observationId,
        });
      } finally {
        setStoppingObservedId((current) => (current === row.id ? undefined : current));
      }
    }
  };

  // A list still being read says nothing yet: a row that came and went with
  // every thread opened moved the ones under it.
  if (controller.status !== "ready" || rows.length === 0) return null;

  const previousRows = (shown: ReadonlyArray<SubagentRow>) =>
    shown.map((row) => (
      <AgentRow
        busy={false}
        canStop={false}
        key={row.id}
        now={now}
        row={row}
        {...(props.onOpenAgents === undefined ? {} : { onOpen: props.onOpenAgents })}
      />
    ));
  const summary = subagentRowsSummary(rows);
  return (
    <div aria-label="Agents" className="environment-section environment-subagents" role="group">
      <EnvironmentHead title="Agents">
        {props.onOpenAgents === undefined ? null : (
          <OctantTooltip align="end" label={`Open Agents \u00b7 ${summary}`}>
            <OctantIconButton
              label={`Open Agents, ${summary}`}
              onClick={() => props.onOpenAgents?.()}
              title=""
            >
              <PanelRight aria-hidden="true" size={16} />
            </OctantIconButton>
          </OctantTooltip>
        )}
      </EnvironmentHead>
      {running.length === 0 ? null : (
        <ul aria-label="Working agents" className="environment-subagents__list">
          {running.map((row) => (
            <AgentRow
              busy={controller.busy || stale || stoppingObservedId === row.id}
              canStop={
                row.kind === "octant-started"
                  ? row.entry.executionKind === "octant-managed"
                  : row.child.control === "stop" && props.client.stopObserved !== undefined
              }
              key={row.id}
              now={now}
              onStop={() => void stopRow(row)}
              row={row}
              {...(props.onOpenAgents === undefined ? {} : { onOpen: props.onOpenAgents })}
            />
          ))}
        </ul>
      )}
      {previous.length === 0 ? null : (
        <EnvironmentGroup
          ariaLabel={`Previous agents, ${String(previous.length)}`}
          arrow
          body="list"
          defaultOpen
          icon={History}
          title="Previous agents"
        >
          <ul aria-label="Previous agents" className="environment-subagents__list">
            {previousRows(previous.slice(0, PREVIOUS_IN_VIEW))}
          </ul>
          {foldedCount <= 0 ? null : (
            <EnvironmentMore
              count={foldedCount}
              of={["agent", "agents"]}
              onToggle={() => setShowingAll((current) => !current)}
              open={showingAll}
            />
          )}
          {foldedCount > 0 && showingAll ? (
            <ul aria-label="Earlier agents" className="environment-subagents__list">
              {previousRows(previous.slice(PREVIOUS_IN_VIEW))}
            </ul>
          ) : null}
        </EnvironmentGroup>
      )}
    </div>
  );
}

/** The time on a row, to its largest units: "4m" where the Agents tool says "4m 09s". */
function shortRunTime(time: string): string {
  return time.replace(/^(\d+m) \d+s$/, "$1");
}

/** One agent: who runs it, what it was asked, its state and how long it has run. */
function AgentRow(props: {
  readonly row: SubagentRow;
  readonly now: number;
  readonly busy: boolean;
  readonly canStop: boolean;
  readonly onOpen?: (runId: string) => void;
  readonly onStop?: () => void;
}) {
  const { row } = props;
  const marks = useProviderMarksShown();
  const reported =
    row.kind === "octant-started" ? row.entry.route !== undefined : row.driverKind !== undefined;
  const ranOn = reported ? [row.providerName, row.model] : [];
  const needsReview = row.kind === "octant-started" && subagentNeedsReview(row.entry);
  const word = needsReview ? "To review" : subagentStatusWord(row.lifecycleStatus);
  const elapsed = subagentRunTime(row, props.now);
  // The sign says at work, finished, failed and stopped. A word stands only for
  // what asks something of the person, or where there is no time to show.
  const said =
    needsReview || row.lifecycleStatus === "waiting" || elapsed === "" ? word : undefined;
  const content = (
    <>
      {marks && reported && row.driverKind !== undefined ? (
        <SubagentProviderMark
          className="environment-subagents__mark"
          driverKind={row.driverKind}
          providerName={row.providerName}
          size={16}
        />
      ) : (
        <EnvironmentTile icon={Bot} />
      )}
      <span className="environment-subagents__task">{row.task}</span>
      <span className="environment-subagents__state">
        <SubagentStatusIcon
          asksPerson={subagentWaitsOnPerson(row)}
          lifecycleStatus={row.lifecycleStatus}
        />
        {said === undefined ? null : <span>{said}</span>}
        {elapsed === "" ? null : (
          <span className="environment-subagents__time">{shortRunTime(elapsed)}</span>
        )}
      </span>
    </>
  );
  const title = [row.task, ...ranOn, word, ...(elapsed === "" ? [] : [elapsed])].join(" \u00b7 ");
  const name = `${row.task}. ${[...ranOn, elapsed === "" ? word : `${word}, ${elapsed}`].join(", ")}`;
  const menuItems =
    props.canStop && props.onStop !== undefined
      ? [
          ...(props.onOpen === undefined ? [] : [{ value: "open", label: "Open in Agents" }]),
          { value: "stop", label: "Stop", destructive: true, disabled: props.busy },
        ]
      : [];

  return (
    <li className="environment-subagent-item" data-active={isActiveSubagentRow(row)}>
      {props.onOpen === undefined ? (
        <span aria-label={name} className="environment-row" role="group" title={title}>
          {content}
        </span>
      ) : (
        <OctantButton
          aria-label={`${name}. Open in Agents`}
          className="environment-row environment-link window-no-drag"
          onClick={() => props.onOpen?.(row.id)}
          title={title}
          type="button"
          variant="bare"
        >
          {content}
        </OctantButton>
      )}
      {menuItems.length === 0 ? null : (
        <span className="environment-subagent-item__more">
          <OctantMenu
            items={menuItems}
            onValueChange={(value) => {
              if (value === "open") props.onOpen?.(row.id);
              else if (value === "stop") props.onStop?.();
            }}
            selectionMode="action"
            trigger={<Ellipsis aria-hidden="true" size={16} />}
            triggerClassName="environment-menu-trigger"
            triggerLabel={`More for ${row.task}`}
            value=""
          />
        </span>
      )}
    </li>
  );
}

/** "1 working · 2 to review", in the order a reader acts on them. */
function subagentRowsSummary(rows: ReadonlyArray<SubagentRow>): string {
  return summarizeStatuses(
    rows.map((row) => ({
      waiting: row.lifecycleStatus === "waiting",
      active: isActiveSubagentRow(row),
      needsReview: row.kind === "octant-started" && subagentNeedsReview(row.entry),
    })),
  );
}

function summarizeStatuses(
  items: ReadonlyArray<{
    readonly waiting: boolean;
    readonly active: boolean;
    readonly needsReview: boolean;
  }>,
): string {
  let waiting = 0;
  let working = 0;
  let toReview = 0;
  let done = 0;
  for (const item of items) {
    if (item.waiting) waiting += 1;
    else if (item.active) working += 1;
    else if (item.needsReview) toReview += 1;
    else done += 1;
  }
  const parts: string[] = [];
  if (waiting > 0) parts.push(`${String(waiting)} waiting`);
  if (working > 0) parts.push(`${String(working)} working`);
  if (toReview > 0) parts.push(`${String(toReview)} to review`);
  if (done > 0) parts.push(`${String(done)} done`);
  return parts.join(" · ");
}
