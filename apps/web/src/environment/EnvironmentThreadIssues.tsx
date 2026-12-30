import "../styles/environment.css";
import { useMemo, useState } from "react";
import type { ThreadLinkedIssue, ThreadTouchedIssues } from "@octant/contracts";
import { useResolvedTrackerReferences } from "../tracker/TrackerReferenceContext";
import type { IssueForgeState } from "../ui/forgeState";
import { markHolds } from "../ui/holds";
import { CircleCheck, CircleSlash, Ellipsis, Issue, type IconComponent } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import {
  environmentIssueRows,
  linkedIssueTrackerReference,
  type EnvironmentIssueRow,
} from "./environmentIssueRows";

/** Rows shown before the list folds, as the thread's pull requests fold. */
const FOLDED_ISSUES = 5;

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
 * The issues of a thread under its pull requests, in the same two-line row:
 * the ones it is linked to, then the others its tool calls created, commented
 * on, edited, closed or reopened, on GitHub or Linear, open ones first. A link
 * holds no title or state, so a linked issue is read from its connected
 * tracker; until it answers, and where none is connected, the row says the
 * reference alone.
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
  const folds = rows.length > FOLDED_ISSUES + 1;
  const shown = folds && !showingAll ? rows.slice(0, FOLDED_ISSUES) : rows;
  const hiddenCount = issues?.hiddenCount ?? 0;
  return (
    <div aria-label="Issues" className="environment-thread-prs" role="group">
      <ul className="environment-thread-prs__list">
        {shown.map((row) => (
          <IssueRow
            key={row.key}
            onManageLinked={props.onManageLinked}
            onOpen={props.onOpen}
            row={row}
          />
        ))}
      </ul>
      {folds ? (
        <OctantButton
          aria-expanded={showingAll}
          className="environment-link environment-thread-prs__fold window-no-drag"
          onClick={() => setShowingAll((current) => !current)}
          type="button"
          variant="bare"
        >
          {showingAll ? "Show less" : `Show more (${String(rows.length - FOLDED_ISSUES)})`}
        </OctantButton>
      ) : null}
      {(folds && !showingAll) || hiddenCount === 0 ? null : (
        <p className="environment-thread-prs__more">{`${String(hiddenCount)} more not shown`}</p>
      )}
    </div>
  );
}

function IssueRow(props: {
  readonly row: EnvironmentIssueRow;
  readonly onOpen: EnvironmentThreadIssuesProps["onOpen"];
  readonly onManageLinked: EnvironmentThreadIssuesProps["onManageLinked"];
}) {
  const { row, onOpen, onManageLinked } = props;
  const { url } = row;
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
    row.title === undefined ? undefined : row.reference,
    // The owner is in the row's name; the short one tells two repositories apart.
    row.repository?.split("/").at(-1),
    row.linked ? "Linked" : undefined,
  ].filter((part) => part !== undefined);
  return (
    <li className="environment-thread-pr" data-kind="issue">
      {onOpen === undefined || url === undefined ? (
        <div aria-label={row.name} className="environment-thread-pr__open" role="group">
          {content}
        </div>
      ) : (
        <OctantButton
          aria-label={row.name}
          className="environment-link environment-thread-pr__open window-no-drag"
          onClick={() => onOpen(url)}
          title={row.title ?? row.reference}
          type="button"
          variant="bare"
        >
          {content}
        </OctantButton>
      )}
      <div className="environment-thread-pr__line">
        {/* The row's name says all of this in one sentence. */}
        <span aria-hidden="true" className="environment-thread-pr__meta">
          {row.state === undefined ? null : (
            <span data-forge-state={row.forgeState}>{row.state}</span>
          )}
          {row.state === undefined || words.length === 0 ? null : " \u00b7 "}
          {words.join(" \u00b7 ")}
        </span>
      </div>
      <span className="environment-thread-pr__more" ref={markHolds}>
        {menu.length === 0 ? null : (
          <OctantMenu
            items={menu}
            onValueChange={(value) => menu.find((entry) => entry.value === value)?.run()}
            selectionMode="action"
            trigger={<Ellipsis aria-hidden="true" size={16} />}
            triggerClassName="environment-menu-trigger"
            triggerLabel={`More for ${row.forge === "github" ? "GitHub" : "Linear"} issue ${row.reference}`}
            value=""
          />
        )}
      </span>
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
