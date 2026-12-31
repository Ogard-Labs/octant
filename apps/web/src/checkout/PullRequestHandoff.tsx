import { Suspense, lazy, useEffect, useRef, useState } from "react";
import type { CheckoutThreadClient } from "@octant/client-runtime";
import {
  AUTO_FIX_OFFER,
  PULL_REQUEST_HANDOFF_HEADING,
  pullRequestOfferTarget,
  readyPullRequestNotice,
} from "@octant/domain/code-pull-request-switch-policy";
import type {
  CodeProjectPullRequestMergeMethod,
  CodeProjectPullRequestRow,
  CheckoutThreadFollowUp,
  ThreadId,
  ProjectId,
} from "@octant/contracts";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { GitPullRequest } from "../ui/icons";
import { type BabysitClient, targetFor } from "./BulkBabysitDialog";
import { useMergeConfirmationSkips } from "./mergeConfirmationSkips";
import { NewTestSkipNotice } from "./NewTestSkipNotice";
import {
  projectPullRequestKey,
  pullRequestRef,
  pullRequestReference,
} from "./projectPullRequestKey";
import {
  isMergeMethod,
  mergeOutcomeCopy,
  pullRequestControlsLoadMessage,
  switchRefusalCopy,
} from "./ProjectPullRequestSupport";

const AutoFixOffer = lazy(() =>
  import("./AutoFixOffer").then((module) => ({ default: module.AutoFixOffer })),
);
const MergeWhenReadyOffer = lazy(() =>
  import("./MergeWhenReadyOffer").then((module) => ({ default: module.MergeWhenReadyOffer })),
);

const MERGE_METHODS = [
  { id: "squash", label: "Squash and merge" },
  { id: "merge", label: "Create merge commit" },
  { id: "rebase", label: "Rebase and merge" },
] as const;

type ReadyMergeClient = BabysitClient &
  Partial<Pick<CheckoutThreadClient, "queryProjectPullRequestDetail">>;

function ReadyMerge({
  row,
  headSha,
  client,
  onMerged,
}: {
  row: CodeProjectPullRequestRow;
  headSha: string;
  client: ReadyMergeClient;
  onMerged?: (() => void) | undefined;
}) {
  const [methods, setMethods] = useState<ReadonlyArray<CodeProjectPullRequestMergeMethod>>();
  const [method, setMethod] = useState<CodeProjectPullRequestMergeMethod>("squash");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState("");
  const running = useRef(false);
  const { readCached, inspect, evidence, clear } = useMergeConfirmationSkips(
    targetFor(row),
    headSha,
  );
  const gitlab = row.forge === "gitlab";
  if (!client.mergeProjectPullRequest || (gitlab && !client.refreshProjectPullRequestDetail))
    return null;
  // A draft cached before the watch's ready observation may already have been marked ready.
  if (
    row.state === "open" &&
    row.draft &&
    row.babysit?.stoppedAt &&
    Date.parse(row.updatedAt) > Date.parse(row.babysit.stoppedAt)
  ) {
    return <span>Returned to draft after the ready check.</span>;
  }
  const ref = pullRequestRef(row);
  async function review() {
    if (running.current) return;
    if (!gitlab) {
      setMethods(MERGE_METHODS.map((option) => option.id));
      void readCached(client);
      return;
    }
    if (!client.refreshProjectPullRequestDetail) return;
    running.current = true;
    setBusy(true);
    setMessage("");
    try {
      // GitLab's allowed methods belong to one head. A refresh may invalidate
      // the handoff, but cannot replace the commit the watch declared ready.
      const view = await client.refreshProjectPullRequestDetail(targetFor(row));
      const { detail } = view;
      if (
        projectPullRequestKey(view.query) !== projectPullRequestKey(row) ||
        view.freshness.status !== "fresh" ||
        detail.state !== "observed" ||
        detail.freshness !== "fresh" ||
        detail.ambiguous ||
        detail.pullRequestState !== "open" ||
        detail.headSha !== headSha ||
        detail.mergeability !== "mergeable" ||
        !detail.mergeOptions ||
        detail.mergeOptions.viewerMayMerge === false ||
        detail.mergeOptions.rebaseNeeded
      ) {
        setMessage(
          `Octant could not confirm that ${ref} can still merge. Review the merge request again.`,
        );
        return;
      }
      const allowed = detail.mergeOptions.methods;
      inspect(view);
      setMethod(allowed.includes("squash") ? "squash" : (allowed[0] ?? "merge"));
      setMethods(allowed);
    } catch (error) {
      setMessage(
        pullRequestControlsLoadMessage(error) ??
          "Octant could not refresh the merge request from GitLab.",
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  function close() {
    clear();
    setMethods(undefined);
  }
  async function confirm() {
    if (running.current || !client.mergeProjectPullRequest || !methods?.includes(method)) return;
    running.current = true;
    setBusy(true);
    try {
      const outcome = await client.mergeProjectPullRequest({
        ...targetFor(row),
        headSha,
        method,
        confirmed: true,
      });
      setDone(outcome.status === "merged" || outcome.status === "queued");
      setMessage(
        outcome.status === "merged"
          ? `Merged ${ref}.`
          : mergeOutcomeCopy(outcome, gitlab ? row : undefined),
      );
      if (outcome.status === "merged") onMerged?.();
    } catch (error) {
      setMessage(
        pullRequestControlsLoadMessage(error) ??
          `Octant could not confirm the merge. Check the ${gitlab ? "merge request" : "pull request"} before retrying.`,
      );
    } finally {
      setBusy(false);
      running.current = false;
      close();
    }
  }
  return (
    <>
      <OctantButton
        type="button"
        variant="secondary"
        aria-label={`Merge ${ref}`}
        disabled={done || busy}
        onClick={() => void review()}
      >
        Merge…
      </OctantButton>
      {message && <p role="status">{message}</p>}
      {methods && (
        <OctantConfirmDialog
          confirmLabel={`Merge ${pullRequestReference(row)}`}
          details={
            <div className="grid gap-1">
              {evidence && (
                <NewTestSkipNotice skips={evidence.skips} truncated={evidence.truncated} />
              )}
              <OctantSelectField
                aria-label="Merge method"
                value={method}
                disabled={busy}
                onValueChange={(value) => {
                  if (isMergeMethod(value)) setMethod(value);
                }}
                options={MERGE_METHODS.filter(({ id }) => methods.includes(id))}
              />
            </div>
          }
          onCancel={close}
          onConfirm={() => void confirm()}
          pending={busy}
          title={`Merge ${ref}?`}
        >
          Octant checks once more that <code title={headSha}>{headSha.slice(0, 7)}</code> meets the
          repository’s merge requirements.
        </OctantConfirmDialog>
      )}
    </>
  );
}

export function RowWatchHandoff({
  row,
  client,
  onUpdated,
}: {
  row: CodeProjectPullRequestRow;
  client: ReadyMergeClient;
  onUpdated: () => void;
}) {
  const watch = row.babysit;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);
  if (!watch) return null;
  if (watch.status === "ready" && watch.readyHeadSha)
    return (
      <ReadyMerge
        key={watch.readyHeadSha}
        row={row}
        client={client}
        headSha={watch.readyHeadSha}
        onMerged={onUpdated}
      />
    );
  if (
    !["needs-help", "feedback-limit", "attempt-limit"].includes(watch.status) ||
    !watch.stoppedAt ||
    !watch.checks
  )
    return null;
  const command = {
    kind: "enable" as const,
    target: targetFor(row),
    threadId: watch.threadId,
    expectedStoppedAt: watch.stoppedAt,
    babysit: {
      checks: watch.checks,
      ...(watch.requiredLabel && { requiredLabel: watch.requiredLabel }),
    },
  };
  async function resume() {
    if (running.current || !client.setProjectPullRequestAutoFix) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const outcome = await client.setProjectPullRequestAutoFix(command);
      if (outcome.status !== "applied") setError(switchRefusalCopy("auto-fix", outcome, row.forge));
      onUpdated();
    } catch (error) {
      setError(pullRequestControlsLoadMessage(error) ?? "Octant could not resume this watch.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <OctantButton
        type="button"
        variant="secondary"
        disabled={busy}
        aria-label={`Resume babysitting ${pullRequestRef(row)}`}
        onClick={() => void resume()}
      >
        Resume
      </OctantButton>
      {error && (
        <OctantAlert tone="warning" layout="row">
          {error}
        </OctantAlert>
      )}
    </>
  );
}

type HandoffClient = Pick<
  CheckoutThreadClient,
  | "queryProjectPullRequests"
  | "queryProjectPullRequestDetail"
  | "refreshProjectPullRequestDetail"
  | "setProjectPullRequestMergeWhenReady"
> &
  BabysitClient;

type OfferActions = {
  /**
   * What each line came to, kept by the thread: the notice stands in a
   * transcript row, which leaves the page when it scrolls far enough away.
   */
  readonly receipts?: Map<string, string> | undefined;
  readonly mayStartAutoFix: boolean;
  readonly onDismissLine: (line: string) => Promise<boolean>;
};

type ReadyHandoff = { readonly row: CodeProjectPullRequestRow; readonly sha: string };

function ThreadHandoffLine({
  client,
  headed,
  line,
  match,
  projectId,
  threadId,
  receipts,
  mayStartAutoFix,
  onDismissLine,
}: OfferActions & {
  readonly client: HandoffClient;
  /** The card has a heading of its own above this line. */
  readonly headed: boolean;
  readonly line: string;
  readonly match: ReadyHandoff | undefined;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
}) {
  // A successful merge removes the row from the open-PR list. The receipt belongs to the notice.
  const [receipt, setReceipt] = useState(() => receipts?.get(line));
  if (receipt)
    return (
      <li className="reply-card__row">
        <span role="status" title={line}>
          {receipt}
        </span>
      </li>
    );
  const autoFix = line.endsWith(AUTO_FIX_OFFER);
  const offered = pullRequestOfferTarget(line);
  if (offered !== undefined) {
    const target = { projectId, ...offered };
    return (
      <li className={autoFix ? "pull-request-offers__ask" : "reply-card__row"}>
        {autoFix ? null : <span>{line} </span>}
        <Suspense fallback={null}>
          {autoFix ? (
            <AutoFixOffer
              client={client}
              headed={headed}
              target={target}
              threadId={threadId}
              mayStartAutoFix={mayStartAutoFix}
              onAnswered={() => onDismissLine(line)}
            />
          ) : (
            <MergeWhenReadyOffer client={client} target={target} />
          )}
        </Suspense>
      </li>
    );
  }
  if (!match)
    return (
      <li className="reply-card__row">
        <span>{line.replace(` ${readyPullRequestNotice("")}`, " was ready to merge at ")}</span>
      </li>
    );
  const { row, sha } = match;
  const ref = pullRequestRef(row);
  return (
    <li className="reply-card__row">
      <span title={line}>
        {ref} {readyPullRequestNotice(sha.slice(0, 12))}
      </span>{" "}
      <ReadyMerge
        row={row}
        headSha={sha}
        client={client}
        onMerged={() => {
          const merged = `Merged ${ref} from ${sha.slice(0, 12)}.`;
          receipts?.set(line, merged);
          setReceipt(merged);
        }}
      />
    </li>
  );
}

/**
 * What a watched pull request came to and what Octant offers next, in the
 * hairline receipt frame at the end of the turn it belongs to. It asks nothing
 * the thread waits on, so it is never a card above the composer.
 */
export function ThreadWatchHandoff({
  client,
  projectId,
  threadId,
  followUp,
  receipts,
  mayStartAutoFix,
  onDismissLine,
}: OfferActions & {
  client: HandoffClient;
  projectId: ProjectId;
  threadId: ThreadId;
  followUp: CheckoutThreadFollowUp | undefined;
}) {
  const reason =
    followUp?.origin === "automatic" &&
    followUp.state === "open" &&
    String(followUp.threadId) === String(threadId) &&
    followUp.reason.startsWith(PULL_REQUEST_HANDOFF_HEADING)
      ? followUp.reason
      : undefined;
  const [rows, setRows] = useState<ReadonlyArray<CodeProjectPullRequestRow>>([]);
  const [loadMessage, setLoadMessage] = useState<string>();
  useEffect(() => {
    setRows([]);
    setLoadMessage(undefined);
    if (!reason?.includes(readyPullRequestNotice("")) || !client.mergeProjectPullRequest) return;
    let live = true;
    let reading = false;
    // The overview and thread share the host's cached PR rows. A visible handoff follows updates
    // without restarting its stopped watch or polling the forge.
    const readRows = async () => {
      if (reading) return;
      reading = true;
      try {
        const view = await client.queryProjectPullRequests({
          version: 1,
          threadId,
          ...(/!\d+ /.test(reason) ? { forges: ["gitlab"] } : {}),
        });
        if (live) {
          setLoadMessage(undefined);
          setRows(
            view.rows.filter(
              (row) =>
                String(row.projectId) === String(projectId) &&
                row.babysit?.status === "ready" &&
                String(row.babysit.threadId) === String(threadId) &&
                row.linkedThreads.some((link) => String(link.threadId) === String(threadId)),
            ),
          );
        }
      } catch (error) {
        if (live) {
          setRows([]);
          setLoadMessage(pullRequestControlsLoadMessage(error));
        }
      } finally {
        reading = false;
      }
    };
    const cancel = scheduleVisibleInterval(() => void readRows(), 20_000, { runImmediately: true });
    return () => {
      live = false;
      cancel();
    };
  }, [client, reason, projectId, threadId]);
  if (!reason) return null;
  const actions = new Map<string, ReadyHandoff>(
    rows.flatMap((row) => {
      const sha = row.babysit?.readyHeadSha;
      return sha
        ? [[`${pullRequestRef(row)} ${readyPullRequestNotice(sha)}`, { row, sha }] as const]
        : [];
    }),
  );
  const heading = /!\d+ /.test(reason)
    ? /#\d+ /.test(reason)
      ? "Pull and merge request updates"
      : "Merge request updates"
    : "Pull request updates";
  const lines = reason.slice(PULL_REQUEST_HANDOFF_HEADING.length).split("\n");
  // A question comes after what happened, so its answers end the card. Alone,
  // it is the card's heading.
  const asks = lines.filter((line) => line.endsWith(AUTO_FIX_OFFER));
  const told = lines.filter((line) => !line.endsWith(AUTO_FIX_OFFER));
  const headed = told.length > 0;
  return (
    <section aria-label={heading} className="reply-card pull-request-offers">
      {headed ? (
        <p className="reply-card__head">
          <GitPullRequest aria-hidden="true" size={16} />
          <strong className="reply-card__title">{heading}</strong>
        </p>
      ) : null}
      {loadMessage && <OctantAlert tone="warning">{loadMessage}</OctantAlert>}
      <ul className="reply-card__rows">
        {[...told, ...asks].map((line) => (
          <ThreadHandoffLine
            key={`${projectId}:${threadId}:${line}`}
            line={line}
            headed={headed}
            match={actions.get(line)}
            client={client}
            threadId={threadId}
            receipts={receipts}
            mayStartAutoFix={mayStartAutoFix}
            onDismissLine={onDismissLine}
            projectId={projectId}
          />
        ))}
      </ul>
    </section>
  );
}
