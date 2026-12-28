import type { MobileRemoteTransport } from "@octant/client-runtime";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  readGithubIssues,
  readLinearIssues,
  readLinearTeams,
  readLinearWorkspaces,
  readRecentRepositories,
  type IssueListPage,
  type IssueRead,
  type IssueRepository,
  type LinearTeam,
  type LinearWorkspace,
} from "./issueList";
import type { IssueListChoice } from "./issuesPlace";
import { ISSUES_COPY } from "./issuesCopy";

const SEARCH_PAUSE_MS = 250;

/** What the pills choose between, read once per computer, tracker and workspace. */
interface IssueSources {
  readonly key: string;
  readonly recents: ReadonlyArray<IssueRepository>;
  readonly workspaces: ReadonlyArray<LinearWorkspace>;
  readonly teams: ReadonlyArray<LinearTeam>;
}

type Unread = Extract<IssueRead<never>, { readonly status: "unread" }>;

export interface IssueList {
  readonly recents: ReadonlyArray<IssueRepository>;
  readonly workspaces: ReadonlyArray<LinearWorkspace>;
  readonly workspace: LinearWorkspace | undefined;
  readonly teams: ReadonlyArray<LinearTeam>;
  /** The rows of the current choice, also while they are read again; absent before the first answer. */
  readonly page: IssueListPage | undefined;
  readonly unread: Unread | undefined;
  /** Nothing recent on this computer, so the person has to name a repository first. */
  readonly needsRepository: boolean;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly loadingMore: boolean;
  readonly moreFailed: string | undefined;
  readonly refresh: () => void;
  readonly loadMore: () => void;
}

const NO_SOURCES = { recents: [], workspaces: [], teams: [] } as const;

/**
 * Reads the chosen list of issues through one computer: its recent
 * repositories or its Linear workspaces first, then the issues themselves.
 * Only the newest read lands.
 */
export function useIssueList(input: {
  readonly transport: MobileRemoteTransport | undefined;
  /** False for a phone this computer lets read no issues. */
  readonly allowed: boolean;
  readonly pairing?: string | undefined;
  readonly choice: IssueListChoice;
  readonly query: string;
  /** Changes when the list has to be read again: the page came back, or an answer changed one. */
  readonly freshness: number;
}): IssueList {
  const { transport, allowed, choice, freshness } = input;
  const { tracker, state, repository, accountRef, teamId } = choice;
  const hostId = transport?.hostId;
  const [query, setQuery] = useState(input.query);
  useEffect(() => {
    if (input.query === query) return;
    const timer = setTimeout(() => setQuery(input.query), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [input.query, query]);

  const [refreshes, setRefreshes] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const namedRepository = useRef(repository !== undefined);
  namedRepository.current = repository !== undefined;
  const [sources, setSources] = useState<IssueSources>();
  const [sourcesUnread, setSourcesUnread] = useState<Unread & { readonly key: string }>();
  const sourcesKey = JSON.stringify([
    hostId,
    input.pairing,
    tracker,
    tracker === "linear" ? accountRef : undefined,
  ]);
  useEffect(() => {
    if (transport === undefined || !allowed) return;
    const stop = new AbortController();
    void (async () => {
      const found = await readSources(transport, tracker, accountRef, stop.signal);
      if (stop.signal.aborted) return;
      if (found.status === "read") {
        setSources({ key: sourcesKey, ...found.value });
        setSourcesUnread(undefined);
      } else setSourcesUnread({ ...found, key: sourcesKey });
      // With nothing to list from, the list's own read never runs to end a refresh.
      const lists =
        (tracker === "github" && namedRepository.current) ||
        (found.status === "read" && found.value.recents.length + found.value.workspaces.length > 0);
      if (!lists) setRefreshing(false);
    })();
    return () => stop.abort();
  }, [accountRef, allowed, freshness, refreshes, sourcesKey, tracker, transport]);

  const known = allowed && sources?.key === sourcesKey ? sources : undefined;
  const workspace =
    known?.workspaces.find((entry) => entry.accountRef === accountRef) ?? known?.workspaces[0];
  const recents = known?.recents ?? NO_SOURCES.recents;
  const recentNames = recents
    .map(({ owner, name }) => `${owner}/${name}`)
    .sort()
    .join(" ");
  const needsRepository =
    tracker === "github" && repository === undefined && known !== undefined && recents.length === 0;

  // The list's own identity: rows read for another choice are never shown as this one's.
  const listKey = JSON.stringify([
    sourcesKey,
    state,
    query.trim(),
    tracker === "github"
      ? repository === undefined
        ? "all"
        : `${repository.owner}/${repository.name}`
      : (teamId ?? "all"),
  ]);
  const [kept, setKept] = useState<{ readonly key: string; readonly page: IssueListPage }>();
  const [failed, setFailed] = useState<{ readonly key: string; readonly unread: Unread }>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState<{ readonly key: string; readonly text: string }>();
  const recentsRef = useRef(recents);
  recentsRef.current = recents;
  // A named repository needs no recents, so it does not wait for them.
  const ready =
    tracker === "github"
      ? repository !== undefined || recents.length > 0
      : known !== undefined && workspace !== undefined;
  const readPage = useCallback(
    (
      from: MobileRemoteTransport,
      cursor: string | undefined,
      options: Parameters<typeof readGithubIssues>[2],
    ) =>
      tracker === "github"
        ? readGithubIssues(
            from,
            {
              state,
              query,
              repositories: repository === undefined ? recentsRef.current : [repository],
              merged: repository === undefined,
              cursor,
            },
            options,
          )
        : readLinearIssues(from, {
            state,
            query,
            accountRef: workspace?.accountRef,
            teamId,
            cursor,
          }),
    [query, repository, state, teamId, tracker, workspace?.accountRef],
  );
  const latest = useRef<string | undefined>(undefined);
  latest.current = allowed ? listKey : undefined;
  useEffect(() => {
    if (allowed) return;
    setSources(undefined);
    setSourcesUnread(undefined);
    setKept(undefined);
    setFailed(undefined);
    setMoreFailed(undefined);
    setRefreshing(false);
  }, [allowed]);
  useEffect(() => {
    if (transport === undefined || !allowed || !ready) return;
    const stop = new AbortController();
    setMoreFailed(undefined);
    void readPage(transport, undefined, {
      signal: stop.signal,
      onProgress: (page) => {
        // Rows already shown stay until the whole list is in; a first read fills up.
        if (!stop.signal.aborted)
          setKept((before) => (before?.key === listKey ? before : { key: listKey, page }));
      },
    }).then((answer) => {
      if (stop.signal.aborted) return;
      setRefreshing(false);
      if (answer.status === "read") {
        setKept({ key: listKey, page: answer.value });
        setFailed(undefined);
      } else setFailed({ key: listKey, unread: answer });
    });
    return () => stop.abort();
  }, [allowed, freshness, listKey, readPage, ready, recentNames, refreshes, transport]);

  const page = allowed && kept?.key === listKey ? kept.page : undefined;
  const cursor = page?.cursor;
  const loadMore = useCallback(() => {
    if (!allowed || transport === undefined || cursor === undefined || loadingMore) return;
    setLoadingMore(true);
    setMoreFailed(undefined);
    void readPage(transport, cursor, {}).then((answer) => {
      setLoadingMore(false);
      if (latest.current !== listKey) return;
      if (answer.status !== "read") {
        setMoreFailed({ key: listKey, text: `${ISSUES_COPY.moreFailed} ${answer.text}` });
        return;
      }
      setKept((before) => {
        // A refresh meanwhile started the list over; its own cursor goes on from there.
        if (before?.key !== listKey || before.page.cursor !== cursor) return before;
        const shown = new Set(before.page.rows.map((row) => row.key));
        return {
          key: listKey,
          page: {
            ...answer.value,
            rows: [...before.page.rows, ...answer.value.rows.filter((row) => !shown.has(row.key))],
          },
        };
      });
    });
  }, [allowed, cursor, listKey, loadingMore, readPage, transport]);
  const refresh = useCallback(() => {
    if (transport === undefined || !allowed) return;
    setRefreshing(true);
    setRefreshes((count) => count + 1);
  }, [allowed, transport]);
  const unreadSources =
    sourcesUnread?.key === sourcesKey && (tracker === "linear" || repository === undefined)
      ? sourcesUnread
      : undefined;
  const unread = allowed
    ? (unreadSources ?? (failed?.key === listKey ? failed.unread : undefined))
    : undefined;
  return useMemo(
    () => ({
      recents,
      workspaces: known?.workspaces ?? NO_SOURCES.workspaces,
      workspace,
      teams: known?.teams ?? NO_SOURCES.teams,
      page,
      unread,
      needsRepository,
      loading:
        transport !== undefined &&
        allowed &&
        page === undefined &&
        unread === undefined &&
        !needsRepository,
      refreshing,
      loadingMore,
      moreFailed: allowed && moreFailed?.key === listKey ? moreFailed.text : undefined,
      refresh,
      loadMore,
    }),
    [
      allowed,
      known,
      listKey,
      loadMore,
      loadingMore,
      moreFailed,
      needsRepository,
      page,
      recents,
      refresh,
      refreshing,
      transport,
      unread,
      workspace,
    ],
  );
}

async function readSources(
  transport: MobileRemoteTransport,
  tracker: IssueListChoice["tracker"],
  accountRef: string | undefined,
  signal: AbortSignal,
): Promise<IssueRead<Omit<IssueSources, "key">>> {
  if (tracker === "github") {
    const recents = await readRecentRepositories(transport, signal);
    return recents.status === "read"
      ? { status: "read", value: { ...NO_SOURCES, recents: recents.value } }
      : recents;
  }
  const workspaces = await readLinearWorkspaces(transport);
  if (workspaces.status !== "read") return workspaces;
  const chosen =
    workspaces.value.find((entry) => entry.accountRef === accountRef) ?? workspaces.value[0];
  // Without its teams the list still reads; the team pill is then not offered.
  const teams = await readLinearTeams(transport, chosen?.accountRef);
  return {
    status: "read",
    value: {
      ...NO_SOURCES,
      workspaces: workspaces.value,
      teams: teams.status === "read" ? teams.value : [],
    },
  };
}
