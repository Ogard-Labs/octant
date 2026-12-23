import type { HomeListRow } from "../../homeListModel";
import type { HomeBoardRow } from "../reading";

/** A row as Home's row builders write it, as a row of a list tile. */
export function boardRowOf(
  row: HomeListRow,
  chip: string | undefined = row.trailing,
): HomeBoardRow {
  return {
    id: row.id,
    glyph: row.glyph,
    tone: row.tone,
    ...(row.pullRequestState === undefined ? {} : { pullRequestState: row.pullRequestState }),
    label: row.label,
    title: row.title,
    project: row.project,
    meta: row.meta,
    ...(row.at === undefined ? {} : { at: row.at }),
    ...(chip === undefined ? {} : { chip }),
    ...(row.onOpen === undefined ? {} : { onOpen: row.onOpen }),
    ...(row.custom === undefined ? {} : { custom: () => row.custom }),
  };
}
