import type { ThreadBoardFinishedMark } from "@octant/contracts";
import type { ThreadBoardGroup } from "@octant/domain/thread-board-policy";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import type { ReactNode } from "react";
import { absoluteTimeFormatter, elapsedLabel } from "../lib/relativeTime";
import { ProjectMark } from "../projects/ProjectMark";
import { SCRATCH_PROJECT_GROUP_LABEL } from "../projects/scratchProject";
import { threadRowShortAge } from "../projects/threadRowShortAge";
import { Check, GitBranch } from "../ui/icons";
import { StatusMark } from "../ui/StatusMark";
import type { CardFact } from "./threadBoardState";
import { ProviderGlyph } from "../providers/ProviderGlyph";

export interface ThreadBoardCardMetaProps {
  readonly projectId: string;
  readonly projectName?: string;
  /** The provider that runs the thread; the glyph is decoration, the name is read aloud. */
  readonly provider?: { readonly label: string; readonly driverKind: string };
  readonly branch?: string;
  readonly diff?: { readonly insertions: number; readonly deletions: number };
  readonly activity: string | null;
  /** The question the card carries: the card is then as old as its wait. */
  readonly waiting?: { readonly since: string; readonly now: number } | undefined;
  /** A finished card's Settle, which takes the age's place. */
  readonly settle?: ReactNode;
}

/**
 * A card's one line of facts under its title: the Project, the branch and how
 * much it changed, who runs it, and its age at the end.
 */
export function ThreadBoardCardMeta(props: ThreadBoardCardMetaProps) {
  // A thread started with no Project says so, as its sidebar row does.
  const place = props.projectName ?? SCRATCH_PROJECT_GROUP_LABEL;
  return (
    <span className="board-card-meta">
      <span className="board-card-meta__project" title={place}>
        <ProjectMark
          name={place}
          {...(props.projectName === undefined ? {} : { projectId: props.projectId })}
        />
        <span className="board-card-meta__name">{place}</span>
      </span>
      {props.branch === undefined ? null : (
        <span className="board-card-meta__branch" title={props.branch}>
          <GitBranch aria-hidden="true" className="icon" size={16} />
          <span className="board-card-meta__name">{props.branch}</span>
        </span>
      )}
      {props.diff === undefined ? null : (
        <ThreadBoardDiff insertions={props.diff.insertions} deletions={props.diff.deletions} />
      )}
      {props.provider === undefined ? null : (
        <span className="board-card-meta__provider" title={props.provider.label}>
          <ProviderGlyph
            displayName={props.provider.label}
            driverKind={props.provider.driverKind}
            size={16}
          />
          <span className="sr-only">{props.provider.label}</span>
        </span>
      )}
      {props.waiting !== undefined ? (
        <time
          dateTime={props.waiting.since}
          title={`Waiting ${elapsedLabel(props.waiting.since, props.waiting.now)}`}
        >
          <span className="sr-only">Waiting </span>
          {elapsedLabel(props.waiting.since, props.waiting.now)}
        </time>
      ) : props.activity === null ? null : (
        <time
          dateTime={props.activity}
          title={absoluteTimeFormatter.format(new Date(props.activity))}
        >
          {threadRowShortAge(props.activity)}
        </time>
      )}
      {props.settle}
    </span>
  );
}

/**
 * The state of a card whose heading does not say it, as a mark and its word.
 * Under a lane that does, the word is for assistive technology alone.
 */
export function ThreadBoardCardState(props: {
  readonly group: ThreadBoardGroup;
  readonly presentation: "visible" | "screen-reader";
  readonly running: boolean;
}) {
  const label = WORK_GROUP_PRESENTATION[props.group].label;
  if (props.presentation === "screen-reader") return <span className="sr-only">{label}</span>;
  return (
    <span className="board-card-state">
      <StatusMark state={WORK_GROUP_PRESENTATION[props.group]} still={!props.running} />
      {label}
    </span>
  );
}

export function ThreadBoardDiff(props: {
  readonly insertions: number;
  readonly deletions: number;
}) {
  return (
    <span className="board-card-meta__diff">
      <span className="board-card-meta__added" data-diff-kind="addition">
        +{props.insertions.toLocaleString("en")}
      </span>
      <span className="board-card-meta__removed" data-diff-kind="deletion">
        {"−"}
        {props.deletions.toLocaleString("en")}
      </span>
    </span>
  );
}

/**
 * What an executing thread is doing right now, under its title: the latest
 * sub-agent line. Its lane or its state already says it works, so it carries
 * no mark of its own, and a thread nobody has reported on yet says nothing.
 */
export function ThreadBoardCardLive(props: { readonly summary: string | undefined }) {
  if (props.summary === undefined) return null;
  return (
    <span className="board-card-live" title={props.summary}>
      {props.summary}
    </span>
  );
}

/**
 * How many of its claims a thread's fresh finished-with-proof receipt proves.
 * That the thread is finished is its lane's word, so a receipt with nothing
 * proven adds nothing. It never changes the card's lane, and goes when later
 * file changes mark the receipt stale.
 */
export function ThreadBoardCardFinishedMark(props: {
  readonly mark: ThreadBoardFinishedMark | undefined;
}) {
  if (props.mark === undefined || props.mark.provenCount === 0) return null;
  return (
    <span className="board-card-finished" data-board-finished-mark="true">
      <Check aria-hidden="true" size={12} />
      <span>{`${props.mark.provenCount.toLocaleString("en")} proven`}</span>
    </span>
  );
}

/** The facts every row has, each in a column of its own on a wide board. */
const ROW_COLUMNS: Readonly<Record<string, string>> = {
  project: "project",
  branch: "place",
  binding: "place",
  "provider-model": "agent",
  activity: "age",
};

/**
 * A List row's facts. The ones every thread has stand in columns the whole board
 * shares; what only some have follows under the title. A narrow board runs them
 * on in one line.
 */
export function ThreadBoardRowFacts(props: { readonly facts: ReadonlyArray<CardFact<ReactNode>> }) {
  const extra = props.facts.filter((fact) => ROW_COLUMNS[fact.key] === undefined);
  const draw = (fact: CardFact<ReactNode>) => (
    <span
      className={fact.className ?? "fact"}
      data-column={ROW_COLUMNS[fact.key]}
      key={fact.key}
      title={fact.title ?? fact.text}
    >
      {fact.icon}
      {/* An ellipsis never applies to a flex row's bare text, so the words are
          cut in a box of their own. */}
      <span className="fact__text">{fact.content ?? fact.text}</span>
    </span>
  );
  return (
    <span className="issuerow-meta">
      {extra.length === 0 ? null : <span className="issuerow-extra">{extra.map(draw)}</span>}
      {props.facts.filter((fact) => ROW_COLUMNS[fact.key] !== undefined).map(draw)}
    </span>
  );
}
