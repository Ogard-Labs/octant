import type { ReactNode } from "react";
import { subagentNeedsReview } from "./buildAgentHierarchyModel";
import { SubagentProviderMark, useProviderMarksShown } from "./subagentProviders";
import {
  isActiveSubagentRow,
  subagentRunTime,
  subagentWaitsOnPerson,
  type SubagentRow,
} from "./subagentRows";
import { SubagentStatusIcon, subagentRoleWord, subagentStatusWord } from "./subagentStatus";
import { subagentLatestLine, subagentModelLabel, subagentName } from "./threadSubagents";
import { OctantButton } from "../ui/base/OctantButton";
import { Bot, Stop } from "../ui/icons";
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
 * What a row of a list of agents or workers draws, in one order: the mark of
 * the provider that runs it, its name with the line under it that says what it
 * does or found, then how long it has run and its state.
 */
export function AgentRowParts(props: {
  /** Absent where the list does not know who runs its rows. */
  readonly provider?:
    | { readonly name: string; readonly driverKind: string | undefined }
    | undefined;
  readonly name: string;
  readonly said: ReactNode;
  /** What it does waits on the person, so the line wears the ember ink. */
  readonly held?: boolean;
  /** The line is read to its end instead of being cut at the row's. */
  readonly wraps?: boolean;
  readonly model?: string | undefined;
  readonly time?: string | undefined;
  readonly state: ReactNode;
}) {
  const { provider } = props;
  const marks = useProviderMarksShown() && provider !== undefined;
  return (
    <>
      {!marks ? null : provider.driverKind === undefined ? (
        <Bot aria-hidden="true" className="agent-list-row__mark" size={16} />
      ) : (
        <SubagentProviderMark
          className="agent-list-row__mark"
          driverKind={provider.driverKind}
          providerName={provider.name}
          size={16}
        />
      )}
      <span className="agent-list-row__words">
        <span className="agent-list-row__first">
          <span className="agent-list-row__name">{props.name}</span>
          {props.time === undefined ? null : (
            <span className="agent-list-row__time">{props.time}</span>
          )}
          {props.state}
        </span>
        <span className="agent-list-row__under">
          <span
            className="agent-list-row__latest"
            data-tone={props.held === true ? "held" : undefined}
            data-wraps={props.wraps === true ? "true" : undefined}
          >
            {props.said}
          </span>
          {props.model === undefined ? null : (
            <span className="agent-list-row__model">{props.model}</span>
          )}
        </span>
      </span>
    </>
  );
}

/**
 * One agent of a thread, in the Agents tool and in the list above the composer.
 * The state in words, the provider and the role are in the control's name.
 */
export function AgentListRow(props: {
  readonly row: SubagentRow;
  readonly now: number;
  readonly onOpen?: ((id: string) => void) | undefined;
  /** The provider's mark stands for the model, which the control's name still says. */
  readonly compact?: boolean;
  /** Stops this agent. Offered under the pointer, over its state. */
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
    <AgentRowParts
      held={asksPerson}
      model={props.compact === true ? undefined : model}
      name={name}
      provider={{ name: row.providerName, driverKind: row.driverKind }}
      said={
        <>
          {needsReview ? <strong>Needs review</strong> : null}
          {latest}
        </>
      }
      state={<SubagentStatusIcon asksPerson={asksPerson} lifecycleStatus={row.lifecycleStatus} />}
      time={ran}
      wraps={waiting}
    />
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
          <Stop aria-hidden="true" size={16} weight="fill" />
        </OctantButton>
      )}
    </div>
  );
}
