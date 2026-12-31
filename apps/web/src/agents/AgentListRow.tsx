import { subagentNeedsReview } from "./buildAgentHierarchyModel";
import {
  isActiveSubagentRow,
  subagentRunTime,
  subagentWaitsOnPerson,
  type SubagentRow,
} from "./subagentRows";
import { SubagentStatusIcon, subagentRoleWord, subagentStatusWord } from "./subagentStatus";
import { subagentLatestLine, subagentModelLabel, subagentName } from "./threadSubagents";
import { OctantButton } from "../ui/base/OctantButton";
import { Square } from "../ui/icons";
import "./agent-list-row.css";

/** "3 working, 2 waiting, 1 finished": how a thread's agents stand, over their rows. */
export function agentCounts(input: {
  readonly working: number;
  readonly waiting: number;
  readonly finished: number;
}): string {
  const parts = [
    input.working === 0 ? undefined : `${String(input.working)} working`,
    input.waiting === 0 ? undefined : `${String(input.waiting)} waiting`,
    input.finished === 0 ? undefined : `${String(input.finished)} finished`,
  ].filter((part): part is string => part !== undefined);
  return parts.length === 0 ? "0 finished" : parts.join(", ");
}

/**
 * One agent of a thread, in the Agents tool and in the popover above the
 * composer: its state, what it was asked and how long it has run, and under
 * them the line that says what it is doing or found, then the model. The state
 * in words, the provider and the role are in the control's name.
 */
export function AgentListRow(props: {
  readonly row: SubagentRow;
  readonly now: number;
  readonly onOpen?: ((id: string) => void) | undefined;
  /** Stops this agent. Offered under the pointer, over the time it ran. */
  readonly onStop?: (() => void) | undefined;
  readonly stopDisabled?: boolean;
}) {
  const { row } = props;
  const name = subagentName(row);
  const word = subagentStatusWord(row.lifecycleStatus);
  const waiting = row.lifecycleStatus === "waiting";
  const asksPerson = subagentWaitsOnPerson(row);
  const needsReview = row.kind === "octant-started" && subagentNeedsReview(row.entry);
  const latest = subagentLatestLine(row);
  const model = subagentModelLabel(row);
  const ran = subagentRunTime(row, props.now);
  const label = [
    word,
    row.kind === "octant-started"
      ? subagentRoleWord(row.entry.role)
      : `Started by ${row.providerName}`,
    row.kind === "octant-started" ? row.providerName : undefined,
    model === "" ? "Model unknown" : model,
    ran === "" ? undefined : ran,
  ]
    .filter((part): part is string => part !== undefined)
    .join(", ");
  const content = (
    <>
      <SubagentStatusIcon asksPerson={asksPerson} lifecycleStatus={row.lifecycleStatus} />
      <span className="agent-list-row__name">{name}</span>
      <span className="agent-list-row__time">{ran}</span>
      <span className="agent-list-row__under">
        <span
          className="agent-list-row__latest"
          data-tone={asksPerson ? "held" : undefined}
          data-wraps={waiting ? "true" : undefined}
        >
          {needsReview ? <strong>Needs review</strong> : null}
          {latest}
        </span>
        <span className="agent-list-row__model">{model}</span>
      </span>
    </>
  );
  return (
    <div className="agent-list-row" data-active={isActiveSubagentRow(row)}>
      {props.onOpen === undefined ? (
        <div aria-label={`${name}. ${label}`} className="agent-list-row__open" role="group">
          {content}
        </div>
      ) : (
        <OctantButton
          aria-label={`${name}. ${label}. ${needsReview ? "Needs review. " : ""}${latest}`}
          className="agent-list-row__open"
          onClick={() => props.onOpen?.(row.id)}
          title={`${row.task}\n${label}`}
          type="button"
          variant="bare"
        >
          {content}
        </OctantButton>
      )}
      {props.onStop === undefined ? null : (
        <OctantButton
          aria-label={`Stop ${name}`}
          className="agent-list-row__stop"
          disabled={props.stopDisabled === true}
          onClick={props.onStop}
          size="icon-sm"
          title="Stop"
          type="button"
          variant="ghost"
        >
          <Square aria-hidden="true" size={12} />
        </OctantButton>
      )}
    </div>
  );
}
