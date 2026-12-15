import type { GithubRepositoryVisibility } from "@octant/contracts";
import { useMemo } from "react";
import { compactRelativeTimeLabel } from "../../../lib/relativeTime";
import { useMinuteNow } from "../../../polling/useMinuteTick";
import { OctantButton } from "../../../ui/base/OctantButton";
import { filterRepositoriesNotOnComputer, normalizeRepositoryKey } from "../../repositories";
import { LOADING, readyReading, type HomeBoardRow, type HomeWidgetReading } from "../reading";
import { useLoaded, type HomeBoardSources, type HomeSharedReads } from "./sources";

const REPOSITORY_VISIBILITY_LABELS: Readonly<Record<GithubRepositoryVisibility, string>> = {
  public: "Public",
  private: "Private",
  internal: "Internal",
};

/**
 * GitHub repositories the person's connected accounts can reach that are not
 * yet on this computer, newest activity first, each with a Clone button that
 * opens Octant's existing clone flow with that repository pre-selected.
 */
export function useYourRepositoriesReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.repositories;
  const now = useMinuteNow(sources.now);
  const loaded = useLoaded(shared.repositories);
  const { availability, client, localRepositoryKeys, onClone, onOpenAll } = source;
  return useMemo(() => {
    if (availability.status === "loading") return LOADING;
    if (availability.status === "unavailable") return availability;
    if (client === undefined) {
      return {
        status: "unavailable",
        sentence: "GitHub repositories are unavailable on this computer.",
      };
    }
    if (loaded.status === "loading") return LOADING;
    if (loaded.status === "failed") {
      return { status: "failed", sentence: "Octant could not load your repositories." };
    }
    const result = loaded.value;
    if (result.status === "unavailable") {
      return { status: "unavailable", sentence: result.sentence };
    }
    if (result.status === "failed") {
      return { status: "failed", sentence: "Octant could not load your repositories." };
    }
    const remaining = filterRepositoriesNotOnComputer(
      result.rows,
      localRepositoryKeys,
      result.completedCloneKeys,
    );
    const rows: ReadonlyArray<HomeBoardRow> = remaining.map((row) => ({
      id: `repo:${normalizeRepositoryKey(row)}`,
      glyph: "repository",
      tone: "neutral",
      label: "Repository",
      title: `${row.owner}/${row.name}`,
      meta: [
        REPOSITORY_VISIBILITY_LABELS[row.visibility],
        row.host !== undefined && row.host.toLowerCase() !== "github.com" ? row.host : "",
        row.pushedAt === undefined ? "" : compactRelativeTimeLabel(row.pushedAt, now),
      ],
      ...(row.pushedAt === undefined ? {} : { at: row.pushedAt }),
      controls: (
        <OctantButton
          aria-label={`Clone ${row.owner}/${row.name}`}
          className="window-no-drag"
          onClick={() => onClone(row)}
          size="sm"
          type="button"
          variant="outline"
        >
          Clone
        </OctantButton>
      ),
    }));
    if (result.rows.length > 0 && rows.length === 0) {
      return readyReading(rows, {
        sentence: result.hasMore
          ? "Your most recent repositories are already on this computer."
          : "All of your repositories are already on this computer.",
        ...(result.hasMore && onOpenAll !== undefined
          ? { action: { label: "Browse repositories", onSelect: onOpenAll } }
          : {}),
      });
    }
    return readyReading(rows);
  }, [availability, client, loaded, localRepositoryKeys, now, onClone, onOpenAll]);
}
