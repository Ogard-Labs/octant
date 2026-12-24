import type { ThreadBoardPullRequestState } from "@octant/contracts";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { useMemo } from "react";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import { threadRowShortAge } from "../../../projects/threadRowShortAge";
import { SCRATCH_PROJECT_GROUP_LABEL } from "../../../projects/scratchProject";
import type { BoardEntry } from "../../../threadBoard/readThreadBoard";
import { threadBoardCardGroup } from "../../../threadBoard/threadBoardGrouping";
import { OctantButton } from "../../../ui/base/OctantButton";
import { homeRowProject, type HomeListFact } from "../../homeListModel";
import { threadListId } from "../../homeListRows";
import type { HomeRow, HomeWidgetReading } from "../reading";
import type { HomeReadSources } from "./sources";
import { boardEntryRowId } from "./threads";

const numbers = new Intl.NumberFormat();

function counted(count: number, one: string, many: string): string {
  return `${numbers.format(count)} ${count === 1 ? one : many}`;
}

/** The state in words before a pull request's number, which its colour repeats. */
const PULL_REQUEST_WORDS: { readonly [State in ThreadBoardPullRequestState]: string } = {
  open: "Pull request ",
  unknown: "Pull request ",
  draft: "Draft pull request ",
  merged: "Merged pull request ",
  closed: "Closed pull request ",
};

/**
 * What came out of a finished thread, from the facts the host's board already
 * has: the files it changed and its pull request, or what a Work thread made.
 * A stale or an empty reading is left out rather than said as none.
 */
export function finishedOutcome(card: BoardEntry["card"]): ReadonlyArray<HomeListFact> {
  if ("binding" in card) {
    const { count, latestDisplayName } = card.artifacts;
    if (count === 0) return [];
    return [
      count === 1 && latestDisplayName !== undefined
        ? latestDisplayName
        : counted(count, "file made", "files made"),
    ];
  }
  const facts: HomeListFact[] = [];
  const changed = changedFileCount(card);
  if (changed > 0) facts.push(counted(changed, "file changed", "files changed"));
  const pullRequest = card.pullRequestSummaries.items[0];
  if (pullRequest !== undefined) {
    facts.push({
      prefix: PULL_REQUEST_WORDS[pullRequest.state],
      reference: `#${String(pullRequest.identity.number)}`,
      state: pullRequest.state,
    });
  }
  return facts;
}

function changedFileCount(card: BoardEntry["card"]): number {
  return !("binding" in card) &&
    card.changedFiles.kind === "observed" &&
    card.changedFiles.freshness === "fresh"
    ? card.changedFiles.changedPathCount
    : 0;
}

/**
 * The threads the sidebar counts as Finished: a turn that ended and that the
 * person has not opened since, latest first, of every kind. The window knows
 * them without asking, so the list is full on Home's first frame; the host's
 * board adds what came out of a Work or Code thread once it has answered.
 */
export function useFinishedThreadsReading(sources: HomeReadSources): HomeWidgetReading {
  const { board, finished: source } = sources;
  const now = useMinuteNow(sources.now);
  return useMemo((): HomeWidgetReading => {
    const entries = new Map(board.entries.map((entry) => [boardEntryRowId(entry), entry]));
    const { onMarkDone } = source;
    const { label, tone } = WORK_GROUP_PRESENTATION.finished;
    const rows = source.threads.map((listed): HomeRow => {
      const { mode, thread } = listed;
      const { threadId, title, updatedAt } = thread;
      const id = threadListId(threadId, mode);
      const entry = entries.get(id);
      const project = homeRowProject(thread.projectId, source.projectNames);
      const place =
        project?.name ?? (thread.projectId === undefined ? SCRATCH_PROJECT_GROUP_LABEL : "");
      const open = () => source.onOpenThread(listed);
      const review =
        entry !== undefined && changedFileCount(entry.card) > 0
          ? () => source.onReview(entry)
          : undefined;
      const marksDone =
        onMarkDone !== undefined &&
        mode !== "chat" &&
        entry !== undefined &&
        threadBoardCardGroup(entry) === "finished";
      return {
        id,
        glyph: "thread",
        tone,
        label,
        title,
        project,
        meta: [
          place,
          ...(entry === undefined ? [] : finishedOutcome(entry.card)),
          threadRowShortAge(updatedAt, now) ?? "",
        ],
        ...(updatedAt === undefined ? {} : { at: updatedAt }),
        wholeAge: true,
        onOpen: open,
        controls: (
          <OctantButton
            aria-label={`${review === undefined ? "Open" : "Review"} ${title}`}
            className="home-section__answer window-no-drag"
            onClick={review ?? open}
            size="sm"
            type="button"
            variant="outline"
          >
            {review === undefined ? "Open" : "Review"}
          </OctantButton>
        ),
        menu: [
          { label: "Open thread", onSelect: open },
          ...(marksDone
            ? [
                {
                  label: "Mark done",
                  onSelect: () => {
                    void onMarkDone({ mode, threadId }, board.reread).then((taken) => {
                      if (taken) board.reread();
                    });
                  },
                },
              ]
            : []),
        ],
      };
    });
    return {
      status: "ready",
      rows: rows.toSorted((left, right) => (right.at ?? "").localeCompare(left.at ?? "")),
    };
  }, [board, now, source]);
}
