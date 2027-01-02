import "../styles/environment.css";
import { useMemo, useState } from "react";
import type { ThreadLinkedIssue, ThreadTouchedIssues } from "@octant/contracts";
import { useResolvedTrackerReferences } from "../tracker/TrackerReferenceContext";
import type { IssueForgeState } from "../ui/forgeState";
import { CircleCheck, CircleSlash, Ellipsis, Issue, type IconComponent } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { EnvironmentMore, EnvironmentNotShown } from "./EnvironmentGroup";
import {
  environmentIssueRows,
  foldIssueRows,
  issueIsSettled,
  linkedIssueTrackerReference,
  type EnvironmentIssueRow,
} from "./environmentIssueRows";
import { assignedTo, AssigneeMark, PRIORITY_WORD, PriorityMark } from "./IssueMarks";

export interface EnvironmentThreadIssuesProps {
  /** The issues the thread's tool calls wrote to, as the host joined them. */
  readonly issues?: ThreadTouchedIssues | undefined;
  /** The issues this thread works on. */
  readonly linkedIssues?: ReadonlyArray<ThreadLinkedIssue> | undefined;
  /** Opens an issue's page outside Octant. Absent leaves the rows as plain facts. */
  readonly onOpen?: ((url: string) => void) | undefined;
  /** Opens the dialog that links and unlinks. Absent leaves it out of the rows' menus. */
  readonly onManageLinked?: (() => void) | undefined;
}

const ISSUE_ICON: Readonly<Record<IssueForgeState, IconComponent>> = {
  open: Issue,
  unknown: Issue,
  closed: CircleCheck,
  completed: CircleCheck,
  "not-planned": CircleSlash,
};

/**
 * The issues of a thread under its pull requests, in the same row: the ones it
 * is linked to, then the others its tool calls created, commented on, edited,
 * closed or reopened, on GitHub or Linear, open ones first. A link holds no
 * title or state, so a linked issue is read from its connected tracker; until
 * it answers, and where none is connected, the row says the reference alone.
 */
export function EnvironmentThreadIssues(props: EnvironmentThreadIssuesProps) {
  const [showingAll, setShowingAll] = useState(false);
  const { issues, linkedIssues } = props;
  const references = useMemo(
    () =>
      (linkedIssues ?? [])
        .map((link) => linkedIssueTrackerReference(link.issue))
        .filter((reference) => reference !== undefined),
    [linkedIssues],
  );
  // A tool call that wrote to an issue may have changed what the tracker says.
  const written = issues?.items.map((issue) => issue.observedAt).join(" ");
  const resolved = useResolvedTrackerReferences(references, written);
  const rows = environmentIssueRows({ linkedIssues, touchedIssues: issues, resolved });
  if (rows.length === 0) return null;
  const { inView, folded } = foldIssueRows(rows);
  // The repository is worth its room only where it tells two issues apart.
  const repositories = new Set(rows.flatMap((row) => row.repository ?? []));
  const list = (shown: ReadonlyArray<EnvironmentIssueRow>) =>
    shown.map((row) => (
      <IssueRow
        compact={issueIsSettled(row) && !inView.includes(row)}
        key={row.key}
        namesRepository={repositories.size > 1}
        onManageLinked={props.onManageLinked}
        onOpen={props.onOpen}
        row={row}
      />
    ));
  const hiddenCount = issues?.hiddenCount ?? 0;
  return (
    <div aria-label="Issues" className="environment-thread-prs" role="group">
      <ul className="environment-thread-prs__list">{list(inView)}</ul>
      {folded.length === 0 ? null : (
        <EnvironmentMore
          count={folded.length}
          of={["issue", "issues"]}
          onToggle={() => setShowingAll((current) => !current)}
          open={showingAll}
        />
      )}
      {folded.length > 0 && showingAll ? (
        <ul aria-label="More issues" className="environment-thread-prs__list">
          {list(folded)}
        </ul>
      ) : null}
      {folded.length > 0 && !showingAll ? null : <EnvironmentNotShown count={hiddenCount} />}
    </div>
  );
}

function IssueRow(props: {
  readonly row: EnvironmentIssueRow;
  /** One line, for an issue that is done and stands in the opened fold. */
  readonly compact: boolean;
  readonly namesRepository: boolean;
  readonly onOpen: EnvironmentThreadIssuesProps["onOpen"];
  readonly onManageLinked: EnvironmentThreadIssuesProps["onManageLinked"];
}) {
  const { row, onOpen, onManageLinked } = props;
  const { assignees, priority, url } = row;
  const Icon = ISSUE_ICON[row.forgeState];
  const menu = [
    ...(onOpen === undefined || url === undefined
      ? []
      : [
          {
            value: "open",
            label: row.forge === "github" ? "Open on GitHub" : "Open in Linear",
            run: () => onOpen(url),
          },
        ]),
    ...(url === undefined
      ? []
      : [{ value: "copy", label: "Copy link", run: () => void copyText(url) }]),
    ...(!row.linked || onManageLinked === undefined
      ? []
      : [{ value: "linked", label: "Linked issues…", run: onManageLinked }]),
  ];
  // What the row draws as marks, for the pointer. Its name says the same.
  const facts = [
    row.title ?? row.reference,
    row.state,
    priority === undefined ? undefined : PRIORITY_WORD[priority],
    assignees === undefined ? undefined : assignedTo(assignees),
    row.linked ? "Linked to this thread" : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(" \u00b7 ");
  const content = (
    <>
      <span
        aria-hidden="true"
        className="environment-tile environment-thread-pr__state"
        data-forge-state={row.forgeState}
      >
        <Icon size={16} />
      </span>
      <span className="environment-thread-pr__title">{row.title ?? row.reference}</span>
    </>
  );
  const words = [
    // A row whose title is not known yet is named by its reference already.
    row.title === undefined ? undefined : row.reference,
    // The owner is in the row's name; the short one tells two repositories apart.
    props.namesRepository ? row.repository?.split("/").at(-1) : undefined,
  ].filter((part) => part !== undefined);
  const more =
    menu.length === 0 ? null : (
      <span className="environment-thread-pr__more">
        <OctantMenu
          items={menu}
          onValueChange={(value) => menu.find((entry) => entry.value === value)?.run()}
          selectionMode="action"
          trigger={<Ellipsis aria-hidden="true" size={16} />}
          triggerClassName="environment-menu-trigger"
          triggerLabel={`More for ${row.forge === "github" ? "GitHub" : "Linear"} issue ${row.reference}`}
          value=""
        />
      </span>
    );
  return (
    <li
      className="environment-thread-pr"
      data-compact={props.compact || undefined}
      data-kind="issue"
    >
      {onOpen === undefined || url === undefined ? (
        <div
          aria-label={row.name}
          className="environment-thread-pr__open"
          role="group"
          title={facts}
        >
          {content}
        </div>
      ) : (
        <OctantButton
          aria-label={row.name}
          className="environment-link environment-thread-pr__open window-no-drag"
          onClick={() => onOpen(url)}
          title={facts}
          type="button"
          variant="bare"
        >
          {content}
        </OctantButton>
      )}
      <div className="environment-thread-pr__line">
        {/* The row's name says all of this in one sentence. */}
        {words.length === 0 ? null : (
          <span aria-hidden="true" className="environment-thread-pr__meta">
            {words.join(" \u00b7 ")}
          </span>
        )}
        {props.compact || priority === undefined ? null : <PriorityMark priority={priority} />}
        {props.compact || assignees === undefined ? null : <AssigneeMark names={assignees} />}
        {more === null ? null : <span className="environment-thread-pr__end">{more}</span>}
      </div>
    </li>
  );
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // No clipboard in this window: the link stays reachable through the menu's Open.
  }
}
