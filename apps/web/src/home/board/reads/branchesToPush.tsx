import { useMemo } from "react";
import { OctantButton } from "../../../ui/base/OctantButton";
import { LOADING, readyReading, type HomeBoardRow, type HomeWidgetReading } from "../reading";
import { useLoaded, type HomeBoardSources, type HomeSharedReads } from "./sources";

/**
 * Local branches across this computer's active Code Projects and active Code
 * threads whose tracking upstream is behind `HEAD`. Pushing always opens the
 * existing Commit/push pane or Project — Home never pushes on its own.
 */
export function useBranchesToPushReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.branchesToPush;
  const loaded = useLoaded(shared.branchesToPush);
  const { availability, onPush, read } = source;
  return useMemo(() => {
    if (availability.status === "loading") return LOADING;
    if (availability.status === "unavailable") return availability;
    if (read === undefined) {
      return {
        status: "unavailable",
        sentence: "Branches with work to push are only checked on this computer.",
      };
    }
    if (loaded.status === "loading") return LOADING;
    if (loaded.status === "failed") {
      return { status: "failed", sentence: "Octant could not check local branches." };
    }
    const result = loaded.value;
    if (result.status === "unavailable") {
      return { status: "unavailable", sentence: result.sentence };
    }
    if (result.status === "failed") {
      return { status: "failed", sentence: "Octant could not check local branches." };
    }
    if (result.view.branches.length === 0 && result.view.incomplete === true) {
      return { status: "failed", sentence: "Octant could not check all local branches." };
    }
    const rows: ReadonlyArray<HomeBoardRow> = result.view.branches.map((branch) => ({
      id: `branch:${String(branch.checkoutId)}:${branch.branch}`,
      glyph: "branch",
      tone: "neutral",
      label: "Branch",
      title: branch.branch,
      meta: [
        `${String(branch.commitsAhead)} ${branch.commitsAhead === 1 ? "commit" : "commits"} ahead`,
        branch.projectName,
        branch.threadTitle ?? "",
      ],
      controls: (
        <OctantButton
          aria-label={`Push ${branch.branch} in ${branch.projectName}`}
          className="window-no-drag"
          onClick={() => onPush(branch)}
          size="sm"
          type="button"
          variant="outline"
        >
          Push
        </OctantButton>
      ),
    }));
    return readyReading(rows);
  }, [availability, loaded, onPush, read]);
}
