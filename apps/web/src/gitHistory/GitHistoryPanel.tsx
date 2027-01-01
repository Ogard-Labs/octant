import { OctantEmpty } from "../ui/base/OctantEmpty";
import { useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { GitHistoryReader } from "@octant/plugin-host/ports/git-history";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CodeCheckoutId } from "@octant/contracts/checkout-threads";
import type { GitHistoryPage, GitHistoryQuery } from "@octant/contracts/git-history";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { RefreshCw, Search, X } from "../ui/icons";
import { OctantInput } from "../ui/base/OctantInput";
import { ReviewViewShownContext } from "../checkout/reviewToolbarSlot";
import { useNarrowerThan } from "../lib/useElementWidth";
import { useDockBarControls } from "../shell/dockBarControls";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { CommitCells } from "./CommitCells";
import { CommitDetail } from "./CommitDetail";
import { layoutCommitGraph } from "./commitGraph";
import "./git-history.css";
import { OctantAlert } from "../ui/base/OctantAlert";

const ROW = 32;
/**
 * The first lane's centre: its dot starts on the pane's 12px inset, where the
 * toolbar and the status line start. Lanes stand whole pixels apart, so every
 * line is as sharp as the one beside it.
 */
const GRAPH_INSET = 16;
const LANE = 12;
const GRAPH_MAX = 160;
/** From this width of the pane the list keeps its place beside an open commit. */
const BESIDE_FROM = 840;
const EMPTY_COMMITS: GitHistoryPage["commits"] = [];

export interface GitHistoryPanelProps {
  readonly reader: GitHistoryReader;
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
}

/**
 * The branches Octant makes for its own work: an agent's copy, a handover and a
 * move. Their names are long ids, and a row is for what a person named.
 */
function isWorkingBranch(ref: string): boolean {
  return /^refs\/(heads|remotes\/[^/]+)\/octant\/(agent-run\/|handover\/|move-)/.test(ref);
}

/** One line between two commits: straight down its lane, or one bend into another. */
function edgePath(fromX: number, fromY: number, toX: number, toY: number): string {
  if (fromX === toX) return `M ${fromX} ${fromY} V ${toY}`;
  const middle = (fromY + toY) / 2;
  return `M ${fromX} ${fromY} C ${fromX} ${middle} ${toX} ${middle} ${toX} ${toY}`;
}

export function GitHistoryPanel(props: GitHistoryPanelProps) {
  return <BoundHistory key={`${props.threadId}:${props.checkoutId}`} {...props} />;
}

function BoundHistory(props: GitHistoryPanelProps) {
  const [page, setPage] = useState<GitHistoryPage>();
  const [revision, setRevision] = useState("HEAD");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const selection = useRef<string | undefined>(undefined);
  const restoreFocus = useRef(false);
  const request = useRef<AbortController | undefined>(undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLElement>(null);
  const beside = !useNarrowerThan(pane, BESIDE_FROM);
  const listed = selected === undefined || beside;
  const shown = useContext(ReviewViewShownContext);
  const readAgain = () => setRefresh((value) => value + 1);
  const hosted =
    useDockBarControls(
      shown && listed
        ? [
            {
              kind: "button",
              id: "history-refresh",
              label: "Refresh history",
              icon: RefreshCw,
              onSelect: readAgain,
              // The bar's last, after an open commit's menu, as over the working tree.
              order: 1,
            },
          ]
        : [],
    ) !== undefined;
  const query = useMemo(
    (): Extract<GitHistoryQuery, { kind: "history" }> => ({
      kind: "history",
      threadId: props.threadId,
      checkoutId: props.checkoutId,
      ...(revision === "" ? {} : { revision }),
      ...(search === "" ? {} : { search }),
    }),
    [props.threadId, props.checkoutId, revision, search],
  );

  useEffect(() => {
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setBusy(true);
    setPage(undefined);
    setMessage(undefined);
    setSelected(undefined);
    if (scroller.current) scroller.current.scrollTop = 0;
    props.reader
      .read(query, controller.signal)
      .then(
        (result) => {
          if (controller.signal.aborted) return;
          if (result.status === "history") setPage(result);
          else
            setMessage(
              result.status === "unavailable" ? result.message : "History returned no commits.",
            );
        },
        () => {
          if (!controller.signal.aborted)
            setMessage("Git history could not be loaded. Retry the request.");
        },
      )
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => {
      controller.abort();
      request.current?.abort();
    };
  }, [props.reader, query, refresh]);

  async function loadMore() {
    if (busy || page?.nextCursor == null) return;
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await props.reader.read(
        { ...query, cursor: page.nextCursor },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (result.status === "history")
        setPage((previous) =>
          previous === undefined
            ? result
            : { ...result, commits: [...previous.commits, ...result.commits] },
        );
      else
        setMessage(
          result.status === "unavailable" ? result.message : "Older commits could not be loaded.",
        );
    } catch {
      if (!controller.signal.aborted)
        setMessage("Older commits could not be loaded. Retry the request.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const commits = page?.commits ?? EMPTY_COMMITS;
  const { graph, lanes } = useMemo(() => {
    const laidOut = layoutCommitGraph(commits);
    let maxWidth = 1;
    for (const row of laidOut) {
      if (row.width > maxWidth) maxWidth = row.width;
    }
    return { graph: laidOut, lanes: maxWidth };
  }, [commits]);
  const lanesWide = search === "" ? lanes - 1 : 0;
  const graphWidth = Math.min(GRAPH_MAX, GRAPH_INSET * 2 + lanesWide * LANE);
  const room = (GRAPH_MAX - GRAPH_INSET * 2) / Math.max(1, lanesWide);
  const spacing = Math.min(LANE, room < 1 ? room : Math.floor(room));
  const virtual = useVirtualizer({
    count: commits.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    overscan: 12,
    initialRect: { width: 640, height: 480 },
  });
  const rows = virtual.getVirtualItems();
  useEffect(() => {
    if (selected !== undefined || !restoreFocus.current) return;
    const button = scroller.current?.querySelector<HTMLButtonElement>(
      `[data-commit="${selection.current ?? ""}"]`,
    );
    if (button) {
      button.focus();
      restoreFocus.current = false;
    }
  }, [selected, rows]);

  const options = useMemo(
    () => [
      { id: "HEAD", label: "Current branch" },
      { id: "", label: "All branches" },
      ...(page?.refs ?? []).map((ref) => ({
        id: ref.name,
        label:
          ref.name.replace(/^refs\/(heads|remotes|tags)\//, "") +
          (ref.kind === "tag" ? " (tag)" : ""),
      })),
    ],
    [page?.refs],
  );
  return (
    <section
      aria-label="Git history"
      className="git-history git-history--commits"
      data-reading={selected === undefined ? undefined : "true"}
      ref={pane}
    >
      <div className="git-history__list" hidden={!listed}>
        {/* One toolbar row: search takes the width, then the branch. */}
        <form
          className="git-history__toolbar git-history__search"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(searchInput.trim());
          }}
        >
          <label className="git-history__search-field">
            <Search aria-hidden="true" size={16} />
            <OctantInput
              aria-label="Search commit history"
              placeholder="Search message, author or SHA"
              type="search"
              value={searchInput}
              maxLength={200}
              onChange={(event) => {
                setSearchInput(event.target.value);
                // Emptying the field returns the whole history.
                if (event.target.value === "" && search !== "") setSearch("");
              }}
            />
            {search === "" && searchInput === "" ? null : (
              <OctantIconButton
                className="git-history__search-clear"
                label="Clear search"
                onClick={() => {
                  setSearch("");
                  setSearchInput("");
                }}
                size="icon-sm"
              >
                <X aria-hidden="true" size={16} />
              </OctantIconButton>
            )}
          </label>
          <div className="git-history__branch">
            <OctantSelectField
              aria-label="History branch"
              value={revision}
              onValueChange={setRevision}
              options={options}
            />
          </div>
          {hosted ? null : (
            <OctantIconButton disabled={busy} label="Refresh history" onClick={readAgain}>
              <RefreshCw aria-hidden="true" size={16} />
            </OctantIconButton>
          )}
        </form>
        <div className="git-history__status" role="status">
          {busy
            ? "Loading commits…"
            : `${commits.length.toLocaleString("en")} ${search === "" ? (commits.length === 1 ? "commit" : "commits") : commits.length === 1 ? "match" : "matches"}`}
          {page?.branch ? ` · ${page.branch}` : page?.head ? " · Detached HEAD" : ""}
        </div>
        {page?.shallow ? (
          <p className="git-history__notice">
            This is a shallow clone. Earlier history may be missing.
          </p>
        ) : null}
        {page?.refsTruncated ? (
          <p className="git-history__notice">Some repository refs are outside the history limit.</p>
        ) : null}
        {message === undefined ? null : (
          <OctantAlert
            className="git-history__notice"
            onRetry={() => (page?.nextCursor ? void loadMore() : readAgain())}
            retryDisabled={busy}
            tone="danger"
          >
            {message}
          </OctantAlert>
        )}
        {page === undefined && busy ? (
          <OctantEmpty state="loading" title="Loading history" />
        ) : null}
        {page !== undefined && commits.length === 0 ? (
          <p className="git-history__notice">
            {search !== ""
              ? "No matches in the scanned history."
              : "This branch has no commits yet."}
          </p>
        ) : null}
        <div className="git-history__scroller" ref={scroller}>
          <table className="git-history__table" aria-label="Commits">
            <thead className="sr-only">
              <tr>
                <th
                  className="git-history__graph-column"
                  scope="col"
                  style={{ "--git-history-graph-width": `${graphWidth}px` } as CSSProperties}
                >
                  Graph
                </th>
                <th scope="col">Commit</th>
              </tr>
            </thead>
            <colgroup>
              <col style={{ width: graphWidth }} />
              <col />
            </colgroup>
            <tbody>
              {rows[0] && rows[0].start > 0 ? (
                <tr aria-hidden="true">
                  <td
                    className="git-history__spacer"
                    colSpan={1}
                    style={{ "--git-history-spacer-height": `${rows[0].start}px` } as CSSProperties}
                  />
                </tr>
              ) : null}
              {rows.map((row) => {
                const commit = commits[row.index];
                const drawing = graph[row.index];
                if (commit === undefined || drawing === undefined) return null;

                return (
                  <tr
                    className="git-history__row"
                    data-selected={selected === commit.oid ? "true" : undefined}
                    key={commit.oid}
                  >
                    <td className="git-history__graph">
                      <svg aria-hidden="true" width={graphWidth} height={ROW}>
                        {search === ""
                          ? drawing.edges.map((edge, index) => (
                              <path
                                key={index}
                                data-lane={edge.toLane % 4}
                                d={edgePath(
                                  GRAPH_INSET + edge.fromLane * spacing,
                                  edge.from * ROW,
                                  GRAPH_INSET + edge.toLane * spacing,
                                  edge.to * ROW,
                                )}
                              />
                            ))
                          : null}
                        <circle
                          data-lane={drawing.lane % 4}
                          cx={search === "" ? GRAPH_INSET + drawing.lane * spacing : GRAPH_INSET}
                          cy={ROW / 2}
                          data-head={commit.oid === page?.head ? "true" : undefined}
                          r={4}
                        />
                      </svg>
                    </td>
                    <td className="git-history__subject">
                      <OctantButton
                        className="git-history__commit"
                        variant="bare"
                        data-commit={commit.oid}
                        onClick={() => {
                          selection.current = commit.oid;
                          setSelected(commit.oid);
                        }}
                        title={commit.subject}
                        aria-current={selected === commit.oid ? "true" : undefined}
                        aria-label={`Open commit ${commit.oid.slice(0, 7)}: ${commit.subject}`}
                      >
                        <CommitCells
                          commit={commit}
                          refs={(page?.refs ?? []).filter(
                            (ref) =>
                              ref.oid === commit.oid &&
                              !isWorkingBranch(ref.name) &&
                              // The remote's pointer to its own main branch, listed beside it.
                              !/^refs\/remotes\/[^/]+\/HEAD$/.test(ref.name),
                          )}
                        />
                      </OctantButton>
                    </td>
                  </tr>
                );
              })}
              {rows.length > 0 ? (
                <tr aria-hidden="true">
                  <td
                    className="git-history__spacer"
                    colSpan={1}
                    style={
                      {
                        "--git-history-spacer-height": `${Math.max(0, virtual.getTotalSize() - (rows.at(-1)?.end ?? 0))}px`,
                      } as CSSProperties
                    }
                  />
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        {page?.nextCursor == null ? null : (
          <div className="git-history__more">
            <OctantButton
              variant="ghost"
              disabled={busy || commits.length >= 5000}
              onClick={() => void loadMore()}
            >
              {busy ? "Loading…" : "Load older commits"}
            </OctantButton>
            {commits.length >= 5000 ? (
              <p>Showing 5,000 commits. Choose a branch or search to narrow history.</p>
            ) : null}
          </div>
        )}
      </div>
      {selected === undefined ? null : (
        <CommitDetail
          key={selected}
          reader={props.reader}
          threadId={props.threadId}
          checkoutId={props.checkoutId}
          oid={selected}
          subject={commits.find((commit) => commit.oid === selected)?.subject ?? ""}
          beside={beside}
          onBack={() => {
            restoreFocus.current = true;
            setSelected(undefined);
          }}
        />
      )}
    </section>
  );
}
