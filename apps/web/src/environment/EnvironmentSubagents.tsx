import "../styles/environment-details.css";
import { useContext, useMemo, useState } from "react";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import { decodeAgentRunParentThreadId } from "@octant/contracts/agent-run";
import { Bot, ChevronRight, Ellipsis } from "../ui/icons";
import { useChildRunStatus, type ChildRunStatusController } from "../agents/useChildRunStatus";
import { subagentNeedsReview } from "../agents/buildAgentHierarchyModel";
import { SubagentStatusIcon, subagentStatusWord } from "../agents/subagentStatus";
import type { SubagentProviderIdentity } from "../agents/AgentRunDependencyGraph";
import { useNow } from "../agents/useNow";
import {
  buildSubagentRows,
  isActiveSubagentRow,
  subagentRunTime,
  type SubagentRow,
} from "../agents/subagentRows";
import { SubagentProviderMark, useSubagentProviders } from "../agents/subagentProviders";
import { ThreadSubagentsContext } from "../agents/threadSubagents";
import { ThreadConnectionLostContext } from "../transcript/ThreadConnectionNotice";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { EnvironmentGroup, EnvironmentRow } from "./EnvironmentGroup";

/** Previous agents shown before "Show N more" reveals the next batch. */
const INITIAL_PREVIOUS_ROWS = 3;
const PREVIOUS_ROWS_STEP = 5;

export interface EnvironmentSubagentsProps {
  readonly client: AgentRunClient;
  readonly threadId: string;
  readonly onOpenAgents?: (runId?: string) => void;
  /** Provider instances by id; the app's own when omitted. */
  readonly providers?: ReadonlyMap<string, SubagentProviderIdentity>;
}

/**
 * The thread's agents inside Environment's Session group: active agents first
 * with their state or run time, then Previous agents with how long each ran
 * behind "Show N more". Clicking a row opens that agent; Stop lives in each
 * active row's menu. Requests waiting on the person belong above the composer
 * and never appear in this list.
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
  const previous = useMemo(() => rows.filter((row) => !isActiveSubagentRow(row)), [rows]);
  const [previousLimit, setPreviousLimit] = useState(INITIAL_PREVIOUS_ROWS);
  const visiblePrevious = previous.slice(0, previousLimit);
  const remainingPrevious = previous.length - visiblePrevious.length;
  const stale = controller.reconnecting || connectionLost;
  const now = useNow(controller.status === "ready" && running.length > 0);
  const [stoppingObservedId, setStoppingObservedId] = useState<string | undefined>();

  const summary = controller.status !== "ready" ? "Reading" : subagentRowsSummary(rows);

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

  if (controller.status !== "ready") {
    return (
      <div className="environment-subagents">
        <EnvironmentRow detail={summary} icon={Bot} label="Agents" muted />
        <p className="environment-subagents__empty" role="status">
          Reading agents…
        </p>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="environment-subagents">
        <EnvironmentRow detail="None" icon={Bot} label="Agents" />
      </div>
    );
  }

  return (
    <div className="environment-subagents">
      <EnvironmentRow
        detail={summary}
        icon={Bot}
        label="Agents"
        tool="agents"
        {...(props.onOpenAgents === undefined ? {} : { onClick: () => props.onOpenAgents?.() })}
      />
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
          icon={ChevronRight}
          title="Previous agents"
          summary={String(previous.length)}
        >
          <ul aria-label="Previous agents" className="environment-subagents__list">
            {visiblePrevious.map((row) => (
              <AgentRow
                busy={false}
                canStop={false}
                key={row.id}
                now={now}
                row={row}
                {...(props.onOpenAgents === undefined ? {} : { onOpen: props.onOpenAgents })}
              />
            ))}
          </ul>
          {remainingPrevious > 0 ? (
            <OctantButton
              className="environment-link environment-subagents__more window-no-drag"
              onClick={() => setPreviousLimit((current) => current + PREVIOUS_ROWS_STEP)}
              type="button"
              variant="bare"
            >
              {`Show ${String(remainingPrevious)} more`}
            </OctantButton>
          ) : null}
        </EnvironmentGroup>
      )}
    </div>
  );
}

function AgentRow(props: {
  readonly row: SubagentRow;
  readonly now: number;
  readonly busy: boolean;
  readonly canStop: boolean;
  readonly onOpen?: (runId: string) => void;
  readonly onStop?: () => void;
}) {
  const { row } = props;
  const reported =
    row.kind === "octant-started" ? row.entry.route !== undefined : row.driverKind !== undefined;
  const ranOn = reported ? [row.providerName, row.model] : [];
  const needsReview = row.kind === "octant-started" && subagentNeedsReview(row.entry);
  const word = needsReview ? "To review" : subagentStatusWord(row.lifecycleStatus);
  const elapsed = subagentRunTime(row, props.now);
  const state = elapsed === "" || row.lifecycleStatus !== "running" ? word : undefined;
  const content = (
    <>
      {reported && row.driverKind !== undefined ? (
        <SubagentProviderMark
          className="environment-subagents__mark"
          driverKind={row.driverKind}
          providerName={row.providerName}
          size={16}
        />
      ) : (
        <SubagentStatusIcon lifecycleStatus={row.lifecycleStatus} />
      )}
      <span className="environment-subagents__task">{row.task}</span>
      <span className="environment-subagents__state">
        {state}
        {state !== undefined && elapsed !== "" ? " · " : ""}
        {elapsed}
      </span>
    </>
  );
  const title = [row.task, ...ranOn, word].join(" · ");
  const name = `${row.task}. ${[...ranOn, elapsed === "" ? word : `${word}, ${elapsed}`].join(", ")}`;
  const menuItems = [
    ...(props.onOpen === undefined ? [] : [{ value: "open", label: "Open in Agents" }]),
    ...(props.canStop && props.onStop !== undefined
      ? [{ value: "stop", label: "Stop", destructive: true, disabled: props.busy }]
      : []),
  ];

  return (
    <li className="environment-subagent-item" data-active={isActiveSubagentRow(row)}>
      {props.onOpen === undefined ? (
        <span aria-label={name} className="environment-subagent" role="group" title={title}>
          {content}
        </span>
      ) : (
        <OctantButton
          aria-label={`${name}. Open in Agents`}
          className="environment-subagent window-no-drag"
          onClick={() => props.onOpen?.(row.id)}
          title={title}
          type="button"
          variant="link"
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
export function subagentSummary(
  entries: ReadonlyArray<{
    readonly lifecycleStatus: string;
    readonly resultAcknowledgement: {
      readonly required: boolean;
      readonly acknowledged: boolean;
    };
  }>,
): string {
  if (entries.length === 0) return "None";
  return summarizeStatuses(
    entries.map((entry) => ({
      waiting: entry.lifecycleStatus === "waiting",
      active: isActiveSubagentRow({ lifecycleStatus: entry.lifecycleStatus } as SubagentRow),
      needsReview: subagentNeedsReview(entry as Parameters<typeof subagentNeedsReview>[0]),
    })),
  );
}

function subagentRowsSummary(rows: ReadonlyArray<SubagentRow>): string {
  if (rows.length === 0) return "None";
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
