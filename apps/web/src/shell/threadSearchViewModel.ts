import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { Thread } from "@octant/contracts/thread";
import type { ThreadId } from "@octant/contracts/thread-id";
import { threadActivityTime } from "@octant/domain/thread-completion-policy";
import { PROJECT_CONVERSATION_TITLE } from "../checkout/threadDirection";
import { matchesSidebarSearch, type SidebarActivityMode } from "./activityViewModel";

export type ThreadSearchLifecycle = "active" | "archived" | "deleting" | "deleted";

/**
 * One thread the host already listed for this window. The caller supplies
 * the lists available to this window. Message hits arrive separately from the host.
 */
export interface ThreadSearchThread {
  readonly mode: SidebarActivityMode;
  readonly threadId: string;
  readonly title: string;
  readonly projectId?: string;
  readonly lifecycle: ThreadSearchLifecycle;
  readonly updatedAt?: string;
  /** Code only: the title of the coordinator this thread is a worker of. */
  readonly workerOf?: string;
  /** Code only: the title of the coordinator a person put this thread under. */
  readonly directedBy?: string;
}

type SearchRecord = Pick<
  Thread,
  "id" | "title" | "projectId" | "lifecycle" | "updatedAt" | "quietUpdate" | "coordinatorThreadId"
> & { readonly coordinatorDirection?: { readonly coordinatorThreadId: string } | undefined };

/** Merge each authorized listing separately. An archive read replaces a
 * stale live entry only on its own route, even when old ids coincide. */
export function listedSearchThreads(input: {
  readonly mode: SidebarActivityMode;
  readonly current: readonly SearchRecord[];
  readonly archived: readonly SearchRecord[];
  readonly projectConversationIds?: ReadonlySet<string>;
  readonly lastTurns?: ReadonlyMap<string, string>;
}): readonly ThreadSearchThread[] {
  const { mode, current, archived } = input;
  const byId = new Map(current.map((thread) => [thread.id, thread]));
  const coordinators =
    mode === THREAD_ROUTE.checkout
      ? new Map(current.map((thread) => [thread.id, thread.title]))
      : undefined;
  const titleOf = (coordinatorId: string): string =>
    input.projectConversationIds?.has(coordinatorId) === true
      ? PROJECT_CONVERSATION_TITLE
      : (coordinators?.get(coordinatorId as ThreadId) ?? "its coordinator");
  for (const thread of archived) byId.set(thread.id, thread);
  const rows: ThreadSearchThread[] = [];
  for (const thread of byId.values()) {
    if (input.projectConversationIds?.has(thread.id)) continue;
    const { lifecycle, coordinatorDirection, coordinatorThreadId } = thread;
    rows.push({
      mode,
      threadId: thread.id,
      title: thread.title,
      ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
      ...(coordinators === undefined || coordinatorThreadId === undefined
        ? {}
        : { workerOf: coordinators.get(coordinatorThreadId) ?? "its coordinator" }),
      ...(coordinators === undefined || coordinatorDirection === undefined
        ? {}
        : { directedBy: titleOf(coordinatorDirection.coordinatorThreadId) }),
      lifecycle: lifecycle === "waiting" || lifecycle === "interrupted" ? "active" : lifecycle,
      updatedAt: threadActivityTime<string>({
        updatedAt: thread.updatedAt,
        quietUpdate: thread.quietUpdate,
        lastTurnAt: input.lastTurns?.get(thread.id),
      }),
    });
  }
  return rows;
}

export interface ThreadSearchProject {
  readonly id: string;
  readonly name: string;
}

/** The folder word shown beside a thread. A label, never a filter. */
export type ThreadSearchUnfiledLabel = "No Project" | "Recents";

export interface ThreadSearchMatchRange {
  readonly start: number;
  readonly end: number;
}

/**
 * One Search row. Title hits come from the host's listed threads; content hits
 * come from the authenticated transcript-search route and carry a snippet plus
 * the turn to reveal.
 */
export interface ThreadSearchHit {
  readonly threadId: string;
  readonly mode: SidebarActivityMode;
  readonly title: string;
  /**
   * The source thread's own Project. Opening a hit must pass this through, or
   * a cross-Project open dispatches a plain open-tab that the
   * server-authoritative workspace policy rightly rejects.
   */
  readonly projectId?: string;
  readonly folderLabel: string;
  readonly archived: boolean;
  /** The result is a worker of the coordinator with this title; it wears the worker mark. */
  readonly workerOf?: string;
  /** The coordinator a person put it under, by title. */
  readonly directedBy?: string;
  readonly turnId?: string;
  /** Where the host found the text; absent on a title match made from the listed threads. */
  readonly field?: ThreadSearchField;
  /** The Canvas whose words matched, on a `canvas` hit, and its own title. */
  readonly canvasId?: string;
  readonly canvasTitle?: string;
  /** The match is in a provider session's earlier conversation the thread imported. */
  readonly imported?: boolean;
  readonly snippet?: string;
  readonly matchRanges?: ReadonlyArray<ThreadSearchMatchRange>;
}

/** Where in a thread the host matched the text. */
export type ThreadSearchField = "title" | "prompt" | "reply" | "tool" | "canvas";

/** One authorized hit from the host's search. */
export interface ThreadSearchContentHit {
  /** Opening a hit always uses the source thread's kind. */
  readonly mode: SidebarActivityMode;
  readonly threadId: string;
  readonly title: string;
  readonly projectId?: string;
  readonly lifecycle: "active" | "archived";
  /** Absent on a title or Canvas match, which names no turn. */
  readonly turnId?: string;
  readonly field?: ThreadSearchField;
  readonly canvasId?: string;
  readonly canvasTitle?: string;
  /** The match is in a provider session's earlier conversation the thread imported. */
  readonly imported?: boolean;
  readonly snippet: string;
  readonly matchRanges?: ReadonlyArray<ThreadSearchMatchRange>;
  readonly updatedAt?: string;
}

export type ThreadSearchGroupId = "threads" | "archived";

export interface ThreadSearchGroup {
  readonly id: ThreadSearchGroupId;
  readonly label: string;
  readonly hits: ReadonlyArray<ThreadSearchHit>;
}

export interface ThreadSearchResults {
  readonly groups: ReadonlyArray<ThreadSearchGroup>;
  readonly hitCount: number;
  /** True when a group was truncated, so the overlay can say so plainly. */
  readonly truncated: boolean;
}

/** Bound on hits rendered per group; the overlay reports truncation in words. */
export const THREAD_SEARCH_GROUP_LIMIT = 50;

export interface BuildThreadSearchResultsInput {
  readonly query: string;
  readonly threads: ReadonlyArray<ThreadSearchThread>;
  readonly projects: ReadonlyArray<ThreadSearchProject>;
  readonly contentHits?: ReadonlyArray<ThreadSearchContentHit>;
  readonly contentTruncated?: boolean;
  readonly unfiledLabel?: ThreadSearchUnfiledLabel;
  readonly limit?: number;
}

/**
 * Full search groups listed titles and authorized host hits by lifecycle.
 * Keep the source kind and Project for routing, even across Project views.
 */
export function buildThreadSearchResults(
  input: BuildThreadSearchResultsInput,
): ThreadSearchResults {
  const needle = normalize(input.query);
  const limit = input.limit ?? THREAD_SEARCH_GROUP_LIMIT;
  const projectNames = new Map(input.projects.map((project) => [project.id, project.name]));
  const unfiledLabel = input.unfiledLabel ?? "No Project";

  const titleMatches = input.threads
    .filter((thread) => thread.lifecycle === "active" || thread.lifecycle === "archived")
    .filter(
      (thread) =>
        needle === "" ||
        normalize(thread.title).includes(needle) ||
        normalize(thread.directedBy ?? "").includes(needle),
    )
    .sort(compareThreads);

  // A host title match for a thread the listed titles already matched would
  // print the same row twice.
  const listedTitles = new Set(titleMatches.map((thread) => rowKey(thread.mode, thread.threadId)));
  const contentMatches =
    needle !== ""
      ? (input.contentHits ?? []).filter(
          (hit) =>
            (hit.lifecycle === "active" || hit.lifecycle === "archived") &&
            !(hit.field === "title" && listedTitles.has(rowKey(hit.mode, hit.threadId))),
        )
      : [];

  const liveTitle = titleMatches.filter((thread) => thread.lifecycle !== "archived");
  const archivedTitle = titleMatches.filter((thread) => thread.lifecycle === "archived");
  const liveContent = contentMatches.filter((hit) => hit.lifecycle !== "archived");
  const archivedContent = contentMatches.filter((hit) => hit.lifecycle === "archived");

  const groups: ThreadSearchGroup[] = [];
  const liveHits = mergeGroupHits(liveTitle, liveContent, projectNames, unfiledLabel, limit);
  if (liveHits.hits.length > 0) {
    groups.push({ id: "threads", label: "Threads", hits: liveHits.hits });
  }
  const archivedHits = mergeGroupHits(
    archivedTitle,
    archivedContent,
    projectNames,
    unfiledLabel,
    limit,
  );
  if (archivedHits.hits.length > 0) {
    groups.push({ id: "archived", label: "Archived", hits: archivedHits.hits });
  }
  const hitCount = groups.reduce((total, group) => total + group.hits.length, 0);
  const truncated =
    liveHits.truncated ||
    archivedHits.truncated ||
    input.contentTruncated === true ||
    hitCount <
      liveTitle.length + archivedTitle.length + liveContent.length + archivedContent.length;
  return { groups, hitCount, truncated };
}

/** Flat hit order for arrow-key navigation across both groups. */
export function flattenThreadSearchHits(
  results: ThreadSearchResults,
): ReadonlyArray<ThreadSearchHit> {
  return results.groups.flatMap((group) => group.hits);
}

function mergeGroupHits(
  titleThreads: ReadonlyArray<ThreadSearchThread>,
  contentHits: ReadonlyArray<ThreadSearchContentHit>,
  projectNames: ReadonlyMap<string, string>,
  unfiledLabel: ThreadSearchUnfiledLabel,
  limit: number,
): { readonly hits: ReadonlyArray<ThreadSearchHit>; readonly truncated: boolean } {
  const titleHits = titleThreads.map((thread) => toTitleHit(thread, projectNames, unfiledLabel));
  const bodyHits = contentHits.map((hit) => toContentHit(hit, projectNames, unfiledLabel));
  // Title rows first so a known thread stays easy to open; content rows follow
  // with their snippets rather than replacing the title match.
  const merged = [...titleHits, ...bodyHits];
  return { hits: merged.slice(0, limit), truncated: merged.length > limit };
}

function toTitleHit(
  thread: ThreadSearchThread,
  projectNames: ReadonlyMap<string, string>,
  unfiledLabel: ThreadSearchUnfiledLabel,
): ThreadSearchHit {
  const folderLabel =
    thread.projectId === undefined
      ? unfiledLabel
      : (projectNames.get(thread.projectId) ?? unfiledLabel);
  return {
    threadId: thread.threadId,
    mode: thread.mode,
    title: thread.title,
    ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
    folderLabel,
    archived: thread.lifecycle === "archived",
    ...(thread.workerOf === undefined ? {} : { workerOf: thread.workerOf }),
    ...(thread.directedBy === undefined ? {} : { directedBy: thread.directedBy }),
  };
}

function toContentHit(
  hit: ThreadSearchContentHit,
  projectNames: ReadonlyMap<string, string>,
  unfiledLabel: ThreadSearchUnfiledLabel,
): ThreadSearchHit {
  const folderLabel =
    hit.projectId === undefined ? unfiledLabel : (projectNames.get(hit.projectId) ?? unfiledLabel);
  return {
    threadId: hit.threadId,
    mode: hit.mode,
    title: hit.title,
    ...(hit.projectId === undefined ? {} : { projectId: hit.projectId }),
    folderLabel,
    archived: hit.lifecycle === "archived",
    ...(hit.turnId === undefined ? {} : { turnId: hit.turnId }),
    ...(hit.field === undefined ? {} : { field: hit.field }),
    ...(hit.canvasId === undefined ? {} : { canvasId: hit.canvasId }),
    ...(hit.canvasTitle === undefined ? {} : { canvasTitle: hit.canvasTitle }),
    ...(hit.imported === true ? { imported: true } : {}),
    // A title match's snippet is the title the row already shows.
    ...(hit.field === "title" ? {} : { snippet: hit.snippet }),
    ...(hit.field === "title" || hit.matchRanges === undefined || hit.matchRanges.length === 0
      ? {}
      : { matchRanges: hit.matchRanges }),
  };
}

function compareThreads(left: ThreadSearchThread, right: ThreadSearchThread): number {
  const leftStamp = left.updatedAt ?? "";
  const rightStamp = right.updatedAt ?? "";
  if (leftStamp !== rightStamp) return rightStamp.localeCompare(leftStamp);
  return left.title.localeCompare(right.title, undefined, { sensitivity: "base" });
}

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

/** How far into an excerpt its first match may end and still stand in the sidebar's one line, in characters. */
const LINE_ROOM = 32;
/** How much of the text before the match a line begun later keeps, in characters. */
const LINE_LEAD = 16;

/**
 * An excerpt that shows the first word it matched. The sidebar draws one line,
 * and an excerpt whose match came later was cut before the words the person
 * searched for, so it begins near them: at a word, or at the match itself where
 * the text before it has no space to start after.
 */
function lineFromMatch(
  text: string,
  matchRanges: ReadonlyArray<ThreadSearchMatchRange>,
): Pick<SidebarSearchLine, "text" | "matchRanges"> {
  const match = matchRanges[0];
  if (match === undefined || match.end <= LINE_ROOM || match.end > text.length) {
    return { text, matchRanges };
  }
  const first = match.start;
  if (first <= LINE_LEAD) return { text, matchRanges };
  const space = text.slice(first - LINE_LEAD, first).search(/\s/u);
  const from = space === -1 ? first : first - LINE_LEAD + space + 1;
  return {
    text: `…${text.slice(from)}`,
    matchRanges: matchRanges.map(({ start, end }) => ({
      start: start - from + 1,
      end: end - from + 1,
    })),
  };
}

/** One line the host found inside a thread, with the words it matched. */
export interface SidebarSearchLine {
  readonly text: string;
  readonly matchRanges: ReadonlyArray<ThreadSearchMatchRange>;
  /** Where the line comes from when it is not the conversation itself. */
  readonly source?: "Tool output" | "Artifact" | "Imported";
}

/** One thread in the sidebar's search results. */
export interface SidebarSearchRow {
  /** `mode:threadId`, which names the row to the keyboard and to the open thread. */
  readonly key: string;
  readonly mode: SidebarActivityMode;
  readonly threadId: string;
  readonly title: string;
  readonly titleMatches: ReadonlyArray<ThreadSearchMatchRange>;
  readonly projectId?: string;
  readonly folderLabel: string;
  readonly archived: boolean;
  readonly updatedAt?: string;
  /** At most two lines, in the host's order. */
  readonly lines: ReadonlyArray<SidebarSearchLine>;
  /** Further matches the host's answer holds for this thread. */
  readonly moreMatches: number;
  /** What opening the row lands on: its first line's turn, or the thread alone. */
  readonly opens: ThreadSearchHit;
  /** The words Find marks once the thread opens at that turn. */
  readonly findText?: string;
}

export interface SidebarSearchResults {
  readonly live: ReadonlyArray<SidebarSearchRow>;
  /** Archived threads, listed after the live ones under their own heading. */
  readonly archived: ReadonlyArray<SidebarSearchRow>;
  readonly threadCount: number;
  /** Title matches and the host's hits; a cut-off answer holds more. */
  readonly matchCount: number;
  readonly truncated: boolean;
}

export interface BuildSidebarSearchResultsInput {
  readonly query: string;
  /**
   * The threads the sidebar already lists in its mode and Project scope. A
   * title or Project name that holds the text matches at once, before the
   * host answers.
   */
  readonly threads: ReadonlyArray<ThreadSearchThread>;
  readonly projects: ReadonlyArray<ThreadSearchProject>;
  /** The host's hits in its own order; absent until it answers. */
  readonly contentHits?: ReadonlyArray<ThreadSearchContentHit>;
  readonly contentTruncated?: boolean;
  readonly unfiledLabel?: ThreadSearchUnfiledLabel;
}

/** A row's lines stop at two: a third would push the next thread off a short list. */
const SIDEBAR_SEARCH_LINES = 2;

/**
 * The sidebar's search results: one row a thread. The host answers one hit a
 * turn, so a thread that matched in ten turns would otherwise fill the list
 * with itself; its first two lines show and the rest are counted.
 *
 * Title and Project-name matches among the threads already listed come first,
 * newest first, as they did when the field only filtered. The host's hits
 * follow in its order (titles, then messages, then tool text), each joining
 * its thread's row, so a listed thread that also matched inside gains lines
 * rather than a second row.
 */
export function buildSidebarSearchResults(
  input: BuildSidebarSearchResultsInput,
): SidebarSearchResults {
  const projectNames = new Map(input.projects.map((project) => [project.id, project.name]));
  const unfiledLabel = input.unfiledLabel ?? "No Project";
  const folderLabelOf = (projectId: string | undefined) =>
    projectId === undefined ? unfiledLabel : (projectNames.get(projectId) ?? unfiledLabel);
  const rows = new Map<string, MutableSidebarSearchRow>();
  let matchCount = 0;

  const listed = input.threads
    .filter((thread) => thread.lifecycle === "active" || thread.lifecycle === "archived")
    .filter((thread) =>
      matchesSidebarSearch(
        input.query,
        thread.title,
        folderLabelOf(thread.projectId),
        ...(thread.directedBy === undefined ? [] : [thread.directedBy]),
      ),
    )
    .sort(compareThreads);
  for (const thread of listed) {
    const opens = toTitleHit(thread, projectNames, unfiledLabel);
    rows.set(rowKey(thread.mode, thread.threadId), {
      opens,
      ...(thread.updatedAt === undefined ? {} : { updatedAt: thread.updatedAt }),
      titleMatched: true,
      lines: [],
      moreMatches: 0,
    });
    matchCount += 1;
  }

  for (const hit of input.contentHits ?? []) {
    if (hit.lifecycle !== "active" && hit.lifecycle !== "archived") continue;
    const key = rowKey(hit.mode, hit.threadId);
    const content = toContentHit(hit, projectNames, unfiledLabel);
    let row = rows.get(key);
    if (row === undefined) {
      row = {
        opens: hit.field === "title" ? withoutAnchor(content) : content,
        ...(hit.updatedAt === undefined ? {} : { updatedAt: hit.updatedAt }),
        titleMatched: false,
        lines: [],
        moreMatches: 0,
      };
      rows.set(key, row);
    }
    if (hit.field === "title") {
      // The listed title already counted this thread's name.
      if (!row.titleMatched) matchCount += 1;
      row.titleMatched = true;
      // The host matches separate terms and clips long titles around the hit.
      // Keep its offsets on the title, even if a later message supplies opens.
      const offset = hit.title.indexOf(hit.snippet);
      if (offset >= 0 && hit.matchRanges?.length) {
        row.titleMatches = hit.matchRanges.map(({ start, end }) => ({
          start: offset + start,
          end: offset + end,
        }));
      }
      continue;
    }
    matchCount += 1;
    if (row.lines.length >= SIDEBAR_SEARCH_LINES) {
      row.moreMatches += 1;
      continue;
    }
    if (row.lines.length === 0) {
      row.opens = content;
      const findText = firstMarkedRun(hit);
      if (findText !== undefined && hit.turnId !== undefined) {
        row.findText = findText;
      }
    }
    const source = lineSource(hit);
    row.lines.push({
      ...lineFromMatch(hit.snippet, hit.matchRanges ?? []),
      ...(source === undefined ? {} : { source }),
    });
  }

  // Keep the marks with this answer while a later query is still loading.
  // Match the local title search's case and whitespace folding in the original text.
  const words = input.query
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+");
  const titlePattern = words === "" ? undefined : new RegExp(words, "giu");
  const all = [...rows.entries()].map(([key, row]): SidebarSearchRow => {
    const opens = row.opens;
    return {
      key,
      mode: opens.mode,
      threadId: opens.threadId,
      title: opens.title,
      titleMatches:
        row.titleMatches ??
        (titlePattern === undefined
          ? []
          : Array.from(opens.title.matchAll(titlePattern), (match) => ({
              start: match.index,
              end: match.index + match[0].length,
            }))),
      ...(opens.projectId === undefined ? {} : { projectId: opens.projectId }),
      folderLabel: opens.folderLabel,
      archived: opens.archived,
      ...(row.updatedAt === undefined ? {} : { updatedAt: row.updatedAt }),
      lines: row.lines,
      moreMatches: row.moreMatches,
      opens,
      ...(row.findText === undefined ? {} : { findText: row.findText }),
    };
  });
  const live = all.filter((row) => !row.archived);
  const archived = all.filter((row) => row.archived);
  const liveShown = live.slice(0, THREAD_SEARCH_GROUP_LIMIT);
  const archivedShown = archived.slice(0, THREAD_SEARCH_GROUP_LIMIT);
  return {
    live: liveShown,
    archived: archivedShown,
    threadCount: liveShown.length + archivedShown.length,
    matchCount,
    truncated:
      input.contentTruncated === true ||
      liveShown.length < live.length ||
      archivedShown.length < archived.length,
  };
}

interface MutableSidebarSearchRow {
  opens: ThreadSearchHit;
  readonly updatedAt?: string;
  titleMatched: boolean;
  titleMatches?: ReadonlyArray<ThreadSearchMatchRange>;
  readonly lines: SidebarSearchLine[];
  moreMatches: number;
  findText?: string;
}

function rowKey(mode: SidebarActivityMode, threadId: string): string {
  return `${mode}:${threadId}`;
}

/** A title hit opens its thread; it names no turn to land on. */
function withoutAnchor(hit: ThreadSearchHit): ThreadSearchHit {
  const { turnId: _turnId, snippet: _snippet, matchRanges: _ranges, ...thread } = hit;
  return thread;
}

function lineSource(hit: ThreadSearchContentHit): SidebarSearchLine["source"] {
  if (hit.imported === true) return "Imported";
  if (hit.field === "tool") return "Tool output";
  if (hit.field === "canvas") return "Artifact";
  return undefined;
}

/** The first words the host marked, which Find then looks for in the thread. */
function firstMarkedRun(hit: ThreadSearchContentHit): string | undefined {
  const range = hit.matchRanges?.[0];
  if (range === undefined) return undefined;
  const text = hit.snippet.slice(range.start, range.end).trim();
  return text === "" ? undefined : text;
}
