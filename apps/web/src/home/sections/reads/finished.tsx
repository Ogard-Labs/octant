import type { ThreadBoardPullRequestState } from "@octant/contracts";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { useMemo } from "react";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import { threadRowShortAge } from "../../../projects/threadRowShortAge";
import { boardListsEntry, type BoardEntry } from "../../../threadBoard/readThreadBoard";
import { threadBoardCardGroup } from "../../../threadBoard/threadBoardGrouping";
import { OctantButton } from "../../../ui/base/OctantButton";
import { homeRowProject, type HomeListFact } from "../../homeListModel";
import { LOADING, type HomeRow, type HomeWidgetReading } from "../reading";
import type { HomeReadSources } from "./sources";
import { boardEntryRowId, busyThreadIds, listedThreadTimes } from "./threads";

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
 * The threads whose turn ended and which nobody has marked Done, latest first,
 * as the Board and the Inbox list them. One that runs again, or asks for
 * something, is on Home above this list already.
 */
export function useFinishedThreadsReading(sources: HomeReadSources): HomeWidgetReading {
  const { board, finished: source } = sources;
  const now = useMinuteNow(sources.now);
  return useMemo((): HomeWidgetReading => {
    if (board.status === "loading") return LOADING;
    const busy = busyThreadIds(source.threads);
    const listedAt = listedThreadTimes(source.threads);
    const { onMarkDone } = source;
    const { label, tone } = WORK_GROUP_PRESENTATION.finished;
    const rows = board.entries
      .filter(
        (entry) =>
          !entry.executing &&
          threadBoardCardGroup(entry) === "finished" &&
          boardListsEntry(entry, { work: source.work, coordinators: source.coordinators }) &&
          !busy.has(boardEntryRowId(entry)),
      )
      .map((entry): HomeRow => {
        const { card } = entry;
        const id = boardEntryRowId(entry);
        const project = homeRowProject(String(card.projectId), source.projectNames);
        const at = listedAt.get(id) ?? entry.lastMeaningfulActivityAt ?? undefined;
        const open = () => board.onOpenEntry(entry);
        const reviews = changedFileCount(card) > 0;
        const target = {
          mode: "binding" in card ? ("work" as const) : ("code" as const),
          threadId: String(card.threadId),
        };
        return {
          id,
          glyph: "thread",
          tone,
          label,
          title: card.title,
          project,
          meta: [project?.name ?? "", ...finishedOutcome(card), threadRowShortAge(at, now) ?? ""],
          ...(at === undefined ? {} : { at }),
          wholeAge: true,
          onOpen: open,
          controls: (
            <OctantButton
              aria-label={`${reviews ? "Review" : "Open"} ${card.title}`}
              className="home-section__answer window-no-drag"
              onClick={reviews ? () => source.onReview(entry) : open}
              size="sm"
              type="button"
              variant="outline"
            >
              {reviews ? "Review" : "Open"}
            </OctantButton>
          ),
          menu: [
            { label: "Open thread", onSelect: open },
            ...(onMarkDone === undefined
              ? []
              : [
                  {
                    label: "Mark done",
                    onSelect: () => {
                      void onMarkDone(target, board.reread).then((taken) => {
                        if (taken) board.reread();
                      });
                    },
                  },
                ]),
          ],
        };
      })
      .toSorted((left, right) => (right.at ?? "").localeCompare(left.at ?? ""));
    if (rows.length === 0 && board.status === "failed") {
      return { status: "failed", sentence: "Octant could not read your finished threads." };
    }
    return { status: "ready", rows };
  }, [board, now, source]);
}
