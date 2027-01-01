import {
  decodeTrackerReference,
  type LinkedIssueRef,
  type ThreadLinkedIssue,
  type ThreadTouchedIssue,
  type ThreadTouchedIssues,
  type TrackerReference,
} from "@octant/contracts";
import { linkedIssueKey, linkedIssueReference, sameIssue } from "../projects/threadRowPullRequests";
import {
  trackerReferenceIdentity,
  type TrackerIssueFacts,
  type TrackerReferenceDisplay,
} from "../tracker/trackerReferenceResolve";
import { issueForgeState, type IssueForgeState } from "../ui/forgeState";
import { PRIORITY_WORD } from "./IssueMarks";
import {
  touchedIssueIsFinished,
  touchedIssueKey,
  touchedIssueReference,
  touchedIssueUrl,
} from "./touchedIssues";

/** One issue of Environment's list, whether linked, written to, or both. */
export interface EnvironmentIssueRow extends TrackerIssueFacts {
  readonly key: string;
  readonly forge: "github" | "linear";
  /** `#12` or `ENG-12`. */
  readonly reference: string;
  /** The GitHub repository it lives in; a Linear key says its own place. */
  readonly repository?: string;
  /** Absent while neither the tracker nor a tool call has said it. */
  readonly title?: string;
  readonly state?: string;
  readonly forgeState: IssueForgeState;
  readonly url?: string;
  readonly linked: boolean;
  /** The whole row in words. */
  readonly name: string;
}

/**
 * How a linked issue is asked of its tracker. The reader reads github.com, so
 * an issue on another GitHub host has none: the same reference there names a
 * different issue.
 */
export function linkedIssueTrackerReference(issue: LinkedIssueRef): TrackerReference | undefined {
  if (issue.forge === "github" && issue.host !== undefined && issue.host !== "github.com") {
    return undefined;
  }
  try {
    return decodeTrackerReference(
      issue.forge === "github"
        ? {
            patternKind: "github-issue-or-pull",
            raw: `${issue.owner}/${issue.repository}#${String(issue.number)}`,
            owner: issue.owner,
            name: issue.repository,
            number: issue.number,
          }
        : { patternKind: "tracker-key", raw: issue.identifier, key: issue.identifier },
    );
  } catch {
    // A key the reader does not recognize is shown by its reference alone.
    return undefined;
  }
}

/**
 * The linked issues first, then the others the thread's tool calls wrote to.
 * What the tracker says now wins over what a tool call said when it ran; only
 * linked issues are asked for, so a thread that wrote to dozens asks nothing.
 */
export function environmentIssueRows(input: {
  readonly linkedIssues?: ReadonlyArray<ThreadLinkedIssue> | undefined;
  readonly touchedIssues?: ThreadTouchedIssues | undefined;
  readonly resolved: ReadonlyMap<string, TrackerReferenceDisplay>;
}): ReadonlyArray<EnvironmentIssueRow> {
  const linked = input.linkedIssues ?? [];
  const touched = input.touchedIssues?.items ?? [];
  return [
    ...linked.map((link) =>
      linkedRow(
        link,
        touched.find((issue) => sameIssue(link, issue)),
        input.resolved,
      ),
    ),
    ...touched
      .filter((issue) => !linked.some((link) => sameIssue(link, issue)))
      .map((issue) => named(touchedFacts(issue), false)),
  ];
}

type IssueFacts = Omit<EnvironmentIssueRow, "linked" | "name">;

function touchedFacts(issue: ThreadTouchedIssue): IssueFacts {
  const url = touchedIssueUrl(issue);
  const said = issueForgeState(issue.state);
  return {
    key: touchedIssueKey(issue),
    forge: issue.forge,
    reference: touchedIssueReference(issue),
    ...(issue.forge === "github" ? { repository: `${issue.owner}/${issue.repository}` } : {}),
    ...(issue.title === undefined ? {} : { title: issue.title }),
    ...(issue.state === undefined ? {} : { state: sentenceCase(issue.state) }),
    // A team's own word for a finished state still draws as a closed issue.
    forgeState: said === "unknown" && touchedIssueIsFinished(issue) ? "closed" : said,
    ...(url === undefined ? {} : { url }),
  };
}

function linkedRow(
  link: ThreadLinkedIssue,
  touched: ThreadTouchedIssue | undefined,
  resolved: ReadonlyMap<string, TrackerReferenceDisplay>,
): EnvironmentIssueRow {
  const issue = link.issue;
  const facts: IssueFacts =
    touched === undefined
      ? {
          key: linkedIssueKey(link),
          forge: issue.forge,
          reference: linkedIssueReference(link),
          ...(issue.forge === "github"
            ? {
                repository: `${issue.owner}/${issue.repository}`,
                url: `https://${issue.host ?? "github.com"}/${issue.owner}/${issue.repository}/issues/${String(issue.number)}`,
              }
            : {}),
          forgeState: "unknown",
        }
      : touchedFacts(touched);
  const asked = linkedIssueTrackerReference(issue);
  const answer = asked === undefined ? undefined : resolved.get(trackerReferenceIdentity(asked));
  if (answer?.status !== "resolved") return named(facts, true);
  const forgeState = answer.issueState ?? issueForgeState(answer.state);
  return named(
    {
      ...facts,
      title: answer.title,
      state: answer.stateName ?? STATE_WORD[forgeState] ?? sentenceCase(answer.state),
      forgeState,
      url: answer.url,
      ...(answer.priority === undefined ? {} : { priority: answer.priority }),
      ...(answer.assignees === undefined ? {} : { assignees: answer.assignees }),
    },
    true,
  );
}

const STATE_WORD: Readonly<Partial<Record<IssueForgeState, string>>> = {
  open: "Open",
  closed: "Closed",
  completed: "Closed",
  "not-planned": "Not planned",
};

function named(facts: IssueFacts, linked: boolean): EnvironmentIssueRow {
  return {
    ...facts,
    linked,
    name: [
      `${facts.forge === "github" ? "GitHub" : "Linear"} issue ${facts.reference}`,
      facts.title,
      facts.repository,
      facts.state,
      facts.priority === undefined ? undefined : PRIORITY_WORD[facts.priority].toLowerCase(),
      facts.assignees === undefined ? undefined : `assigned to ${facts.assignees.join(", ")}`,
      linked ? "linked to this thread" : undefined,
    ]
      .filter((part): part is string => part !== undefined)
      .join(", "),
  };
}

/** Rows always in view; the rest stand behind "Show N more". */
const ISSUES_IN_VIEW = 3;

/** Closed, done or given up: whatever its tracker calls it, nothing is left to do. */
export function issueIsSettled(row: EnvironmentIssueRow): boolean {
  return row.forgeState !== "open" && row.forgeState !== "unknown";
}

/**
 * The issues a person works on stand in view: the linked ones, then those the
 * thread wrote to that are still open. With neither, the newest one says that
 * the thread has issues at all.
 */
export function foldIssueRows(rows: ReadonlyArray<EnvironmentIssueRow>): {
  readonly inView: ReadonlyArray<EnvironmentIssueRow>;
  readonly folded: ReadonlyArray<EnvironmentIssueRow>;
} {
  const current = rows.filter((row) => row.linked || !issueIsSettled(row));
  const inView = (current.length === 0 ? rows.slice(0, 1) : current).slice(0, ISSUES_IN_VIEW);
  return { inView, folded: rows.filter((row) => !inView.includes(row)) };
}

/** GitHub says "closed" where a team's workflow says "In Progress". */
function sentenceCase(state: string): string {
  return `${state.charAt(0).toUpperCase()}${state.slice(1)}`;
}
