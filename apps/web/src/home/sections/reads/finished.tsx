import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { useMemo } from "react";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import { threadRowShortAge } from "../../../projects/threadRowShortAge";
import { SCRATCH_PROJECT_GROUP_LABEL } from "../../../projects/scratchProject";
import { changedFileCount, finishedOutcome } from "../../../threadBoard/finishedOutcome";
import { OctantButton } from "../../../ui/base/OctantButton";
import { homeRowProject } from "../../homeListModel";
import { threadListId } from "../../homeListRows";
import type { HomeRow, HomeWidgetReading } from "../reading";
import type { HomeReadSources } from "./sources";
import { boardEntryRowId } from "./threads";

/**
 * The threads the sidebar counts as Finished: a turn that ended and that the
 * person has not opened since, latest first, of every kind. The window knows
 * them without asking, so the list is full on Home's first frame; the host's
 * board adds what came out of a folder or checkout thread once it has answered.
 */
export function useFinishedThreadsReading(sources: HomeReadSources): HomeWidgetReading {
  const { board, finished: source } = sources;
  const now = useMinuteNow(sources.now);
  return useMemo((): HomeWidgetReading => {
    const entries = new Map(board.entries.map((entry) => [boardEntryRowId(entry), entry]));
    const { glyph, label, tone } = WORK_GROUP_PRESENTATION.finished;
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
      return {
        id,
        glyph,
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
        quietControls: true,
        controls: (
          <OctantButton
            aria-label={`${review === undefined ? "Open" : "Review"} ${title}`}
            className="home-section__answer window-no-drag"
            onClick={review ?? open}
            type="button"
            variant="secondary"
          >
            {review === undefined ? "Open" : "Review"}
          </OctantButton>
        ),
      };
    });
    return {
      status: "ready",
      rows: rows.toSorted((left, right) => (right.at ?? "").localeCompare(left.at ?? "")),
    };
  }, [board, now, source]);
}
