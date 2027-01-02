import type { HomeListRow } from "../../homeListModel";
import type { HomeBoard } from "../../useHomeBoard";
import type { HomeRow } from "../reading";

/** What marks a row that says something of the host's board, while the board fails. */
export function ofBoard({ status, readAt }: HomeBoard): Pick<HomeRow, "keptFrom"> {
  return status === "failed" && readAt !== undefined ? { keptFrom: readAt } : {};
}

/** A row as Home's row builders write it, as a row of a list section. */
export function homeRowOf(row: HomeListRow): HomeRow {
  return {
    id: row.id,
    glyph: row.glyph,
    tone: row.tone,
    ...(row.pullRequestState === undefined ? {} : { pullRequestState: row.pullRequestState }),
    label: row.label,
    title: row.title,
    project: row.project,
    meta: row.meta,
    ...(row.doing === undefined ? {} : { doing: row.doing }),
    ...(row.at === undefined ? {} : { at: row.at }),
    ...(row.trailing === undefined ? {} : { chip: row.trailing }),
    ...(row.trailingGlyph === undefined ? {} : { chipGlyph: row.trailingGlyph }),
    ...(row.since === undefined ? {} : { since: row.since }),
    ...(row.onOpen === undefined ? {} : { onOpen: row.onOpen }),
    ...(row.custom === undefined ? {} : { custom: () => row.custom }),
  };
}
