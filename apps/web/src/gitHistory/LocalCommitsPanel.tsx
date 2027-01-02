import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { useContext, useEffect, useMemo, useState } from "react";
import type { GitHistoryClient } from "@octant/client-runtime/git-history-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CodeCheckoutId } from "@octant/contracts/checkout-threads";
import type { GitHistoryCommit, GitHistoryDetail } from "@octant/contracts/git-history";
import { useCodeDiffIgnoreWhitespace } from "../checkout/codeDiffWhitespacePreference";
import { DIFF_MENU_LABEL, diffViewMenu } from "../checkout/diffViewMenu";
import { ReviewViewShownContext } from "../checkout/reviewToolbarSlot";
import { useDockBarControls } from "../shell/dockBarControls";
import { parseUnifiedDiff } from "../checkout/unifiedDiff";
import { UnifiedDiffList } from "../checkout/UnifiedDiffList";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantIconButton } from "../ui/base/OctantButton";
import { Ellipsis, RefreshCw } from "../ui/icons";
import { CommitCells } from "./CommitCells";
import { WhitespaceToggle } from "./CommitDetail";

export interface LocalCommitsPanelProps {
  readonly reader: GitHistoryClient;
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
}

type Listing =
  | { readonly kind: "loading" }
  | {
      readonly kind: "ready";
      readonly commits: ReadonlyArray<GitHistoryCommit>;
      readonly comparedWith: string | undefined;
      readonly truncated: boolean;
    }
  | { readonly kind: "unavailable"; readonly message: string };

/**
 * Commits on the thread's branch that its upstream, or its base branch when it
 * has no upstream, does not have yet: the work that exists only on this
 * machine. Read-only; a row opens that commit's own diff.
 */
export function LocalCommitsPanel(props: LocalCommitsPanelProps) {
  const [listing, setListing] = useState<Listing>({ kind: "loading" });
  const [refresh, setRefresh] = useState(0);
  const [ignoreWhitespace, setIgnoreWhitespace] = useCodeDiffIgnoreWhitespace();
  const shown = useContext(ReviewViewShownContext);
  const readAgain = () => setRefresh((value) => value + 1);
  const hosted =
    useDockBarControls(
      shown
        ? [
            {
              ...diffViewMenu({
                whitespace: { value: ignoreWhitespace, onChange: setIgnoreWhitespace },
              }),
              kind: "menu",
              id: "local-more",
              label: DIFF_MENU_LABEL,
              icon: Ellipsis,
            },
            {
              kind: "button",
              id: "local-refresh",
              label: "Refresh local commits",
              icon: RefreshCw,
              onSelect: readAgain,
            },
          ]
        : [],
    ) !== undefined;
  useEffect(() => {
    const controller = new AbortController();
    setListing({ kind: "loading" });
    props.reader
      .read(
        { kind: "local-commits", threadId: props.threadId, checkoutId: props.checkoutId },
        controller.signal,
      )
      .then(
        (result) => {
          if (controller.signal.aborted) return;
          setListing(
            result.status === "history"
              ? {
                  kind: "ready",
                  commits: result.commits,
                  comparedWith: result.comparedWith,
                  truncated: result.commitsTruncated === true,
                }
              : {
                  kind: "unavailable",
                  message:
                    result.status === "unavailable"
                      ? result.message
                      : "Local commits could not be loaded.",
                },
          );
        },
        () => {
          if (!controller.signal.aborted)
            setListing({
              kind: "unavailable",
              message: "Local commits could not be loaded. Retry the request.",
            });
        },
      );
    return () => controller.abort();
  }, [props.reader, props.threadId, props.checkoutId, refresh]);

  return (
    <section className="git-history" aria-label="Local commits">
      {hosted ? null : (
        <div className="git-history__toolbar">
          <WhitespaceToggle value={ignoreWhitespace} onChange={setIgnoreWhitespace} />
          <OctantIconButton label="Refresh local commits" onClick={readAgain}>
            <RefreshCw aria-hidden="true" size={16} />
          </OctantIconButton>
        </div>
      )}
      {listing.kind === "loading" ? <OctantEmpty state="loading" title="Loading commits" /> : null}
      {listing.kind === "unavailable" ? (
        <OctantAlert className="git-history__notice" tone="warning">
          {listing.message}
        </OctantAlert>
      ) : null}
      {listing.kind === "ready" ? (
        <>
          {/* With nothing to list the count said "0 local commits · not on
              main" over a line saying every commit is on main: one state says
              it once. */}
          {listing.commits.length === 0 ? null : (
            <div className="git-history__status" role="status">
              {listing.commits.length.toLocaleString("en")}
              {listing.truncated ? "+ " : " "}
              {listing.commits.length === 1 ? "local commit" : "local commits"}
              {listing.comparedWith === undefined ? "" : ` · not on ${listing.comparedWith}`}
            </div>
          )}
          {listing.truncated ? (
            <p className="git-history__notice" role="note">
              Showing the newest {listing.commits.length.toLocaleString("en")}. Older local commits
              are not listed.
            </p>
          ) : null}
          {listing.commits.length === 0 ? (
            <OctantEmpty
              message={
                listing.comparedWith === undefined
                  ? "There is no upstream or base branch to compare against."
                  : `Every commit on this branch is already on ${listing.comparedWith}.`
              }
              role="status"
              state="neutral"
              title="No local commits"
            />
          ) : (
            <ul className="git-history__detail git-history__local">
              {listing.commits.map((commit) => (
                <LocalCommit
                  key={commit.oid}
                  commit={commit}
                  checkoutId={props.checkoutId}
                  ignoreWhitespace={ignoreWhitespace}
                  reader={props.reader}
                  threadId={props.threadId}
                />
              ))}
            </ul>
          )}
        </>
      ) : null}
    </section>
  );
}

function LocalCommit(props: {
  readonly commit: GitHistoryCommit;
  readonly reader: GitHistoryClient;
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly ignoreWhitespace: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <OctantCollapsible
        onToggle={(event) => setOpen(event.currentTarget.open)}
        open={open}
        summary={<CommitCells commit={props.commit} />}
        summaryClassName="git-history__local-head"
      >
        {open ? <LocalCommitDiff {...props} /> : null}
      </OctantCollapsible>
    </li>
  );
}

function LocalCommitDiff(props: {
  readonly commit: GitHistoryCommit;
  readonly reader: GitHistoryClient;
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
  readonly ignoreWhitespace: boolean;
}) {
  const [detail, setDetail] = useState<GitHistoryDetail>();
  const [message, setMessage] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    setMessage(undefined);
    props.reader
      .read(
        {
          kind: "commit",
          threadId: props.threadId,
          checkoutId: props.checkoutId,
          oid: props.commit.oid,
          parent: 0,
          ...(props.ignoreWhitespace ? { ignoreWhitespace: true } : {}),
        },
        controller.signal,
      )
      .then(
        (result) => {
          if (controller.signal.aborted) return;
          if (result.status === "commit") setDetail(result);
          else
            setMessage(
              result.status === "unavailable" ? result.message : "The commit could not be loaded.",
            );
        },
        () => {
          if (!controller.signal.aborted) setMessage("The commit could not be loaded.");
        },
      );
    return () => controller.abort();
  }, [props.reader, props.threadId, props.checkoutId, props.commit.oid, props.ignoreWhitespace]);
  const files = useMemo(() => parseUnifiedDiff(detail?.diff ?? ""), [detail?.diff]);
  if (message !== undefined) return <p className="git-history__notice">{message}</p>;
  if (detail === undefined) return <OctantEmpty state="loading" title="Loading commit" />;
  return (
    <>
      {detail.truncated ? (
        <p className="git-history__notice" role="note">
          This commit exceeds the preview limit. The diff is incomplete.
        </p>
      ) : null}
      {files.length === 0 ? (
        <p className="git-history__notice">No file changes against its parent.</p>
      ) : (
        <UnifiedDiffList files={files} />
      )}
    </>
  );
}
