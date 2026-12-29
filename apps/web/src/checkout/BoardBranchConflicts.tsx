import type { CodeCheckoutIdentity, ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import type { CheckoutThreadNavigationItem } from "./useCheckoutThreadController";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { CodeBranchConflicts } from "@octant/contracts/code-branch-preview";
import { useEffect, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import type { Choice } from "./BoardBranchPreview";

export interface ConflictScope {
  readonly projectId: Choice["projectId"];
  readonly revision: string;
  readonly current?: {
    readonly navigation: ReadonlyArray<
      Pick<
        CheckoutThreadNavigationItem,
        | "threadId"
        | "projectId"
        | "checkoutChip"
        | "executing"
        | "awaitingInput"
        | "runningSubagentCount"
        | "runningTerminalCount"
      >
    >;
    readonly threads: ReadonlyArray<
      Pick<
        ThreadWithCheckout,
        | "id"
        | "projectId"
        | "checkoutId"
        | "linkedCheckouts"
        | "version"
        | "lifecycle"
        | "snooze"
        | "completedAt"
        | "markedDoneAt"
      >
    >;
    readonly checkouts: ReadonlyArray<
      Pick<CodeCheckoutIdentity, "id" | "kind" | "availability" | "head">
    >;
  };
  readonly read: NonNullable<CheckoutThreadClient["branchConflicts"]>;
}

/** Navigation observes starts and stops without another Board bootstrap. A
 * checkout switch is independent of the thread version. The branch chip can
 * already reflect it while the last checkout snapshot still has the old head. */
export function boardBranchActivity(scope?: ConflictScope) {
  if (!scope?.current) return undefined;
  const { navigation, threads, checkouts } = scope.current;
  const listed = new Map(threads.map((thread) => [thread.id, thread]));
  const byCheckout = new Map(checkouts.map((checkout) => [checkout.id, checkout]));
  // Match the host's idle check before filtering to cards. A sibling or a
  // coordinator with no visible branch can occupy a primary or linked checkout.
  const busy = new Set<Choice["checkoutId"]>();
  for (const row of navigation) {
    if (row.projectId !== scope.projectId) continue;
    if (
      !row.executing &&
      !row.awaitingInput &&
      !row.runningSubagentCount &&
      !row.runningTerminalCount
    )
      continue;
    const thread = listed.get(row.threadId);
    if (!thread || thread.projectId !== scope.projectId) continue;
    busy.add(thread.checkoutId);
    for (const linked of thread.linkedCheckouts ?? []) busy.add(linked.checkoutId);
  }
  const activity = new Map<
    Choice["threadId"],
    {
      checkoutId: Choice["checkoutId"];
      kind: Choice["kind"];
      branch: string;
      checkoutRevision: string;
      version: number;
      idle: boolean;
    }
  >();
  for (const row of navigation) {
    if (row.projectId !== scope.projectId) continue;
    const thread = listed.get(row.threadId);
    if (!thread || thread.projectId !== scope.projectId || thread.lifecycle !== "active") continue;
    const checkout = byCheckout.get(thread.checkoutId);
    if (checkout && checkout.availability !== "available") continue;
    const branch =
      row.checkoutChip?.label ??
      (checkout?.head.kind === "branch" ? checkout.head.name : undefined);
    const kind = row.checkoutChip?.checkoutKind ?? checkout?.kind;
    if (!branch || !kind) continue;
    activity.set(row.threadId, {
      checkoutId: thread.checkoutId,
      kind,
      branch,
      // Keep both observations in the invalidation key. Either may change
      // first, and neither can replace the Board's own pinned source.
      checkoutRevision: JSON.stringify([checkout?.kind, checkout?.head, row.checkoutChip?.headOid]),
      version: thread.version,
      idle:
        !busy.has(thread.checkoutId) &&
        !thread.completedAt &&
        !thread.markedDoneAt &&
        !thread.snooze,
    });
  }
  return activity;
}

export interface ConflictPair {
  readonly baseBranch: string;
  readonly sources: readonly [Choice, Choice];
}

interface Props {
  readonly scope: ConflictScope;
  readonly rows: ReadonlyArray<Choice>;
  readonly manualCheck?: number;
  readonly onPreview: (pair: ConflictPair, trigger: HTMLButtonElement) => void;
}

/** Remount for a different snapshot so an old reply can never label new cards. */
export function BoardBranchConflicts(props: Props) {
  const rows: Choice[] = [];
  for (const row of props.rows) {
    if (
      !row.idle ||
      rows.some((other) => other.branch === row.branch || other.checkoutId === row.checkoutId)
    )
      continue;
    rows.push(row);
    if (rows.length === 6) break;
  }
  if (rows.length < 2) return null;
  return <Warnings {...props} rows={rows} key={JSON.stringify([props.scope.revision, rows])} />;
}

function Warnings({ scope, rows, onPreview, manualCheck }: Props) {
  // A manual check is newer evidence than this automatic pass, even if
  // access was refused. Wait for the next selection or refresh to run again.
  const [atStart] = useState(manualCheck);
  const superseded = manualCheck !== atStart;
  const [warnings, setWarnings] = useState<CodeBranchConflicts>([]);
  const { read, projectId } = scope;
  // The owner keys this component by the complete visible selection. Ordinary
  // shell renders must not restart a Git pass while another thread streams.
  const [sources] = useState(() =>
    rows.map(({ threadId, checkoutId, branch }) => ({
      threadId,
      checkoutId,
      branch,
    })),
  );
  useEffect(() => {
    if (superseded) return;
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function stop() {
      request?.abort();
      clearTimeout(timer);
    }
    function refresh() {
      stop();
      setWarnings([]);
      if (document.hidden) return;
      const controller = new AbortController();
      request = controller;
      timer = setTimeout(async () => {
        try {
          const answer = await read({ projectId, sources }, controller.signal);
          if (controller.signal.aborted || !answer.length) return;
          setWarnings(answer);
          timer = setTimeout(() => setWarnings([]), 60_000);
        } catch {
          // Older hosts, restricted devices and unavailable Git give no evidence.
        }
      }, 350);
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [projectId, read, sources, superseded]);
  if (superseded) return null;

  const pairs = new Map<string, ConflictPair & { readonly paths: Set<string> }>();
  for (const { threads, paths, baseBranch } of warnings) {
    const a = rows.find((row) => row.threadId === threads[0]);
    const b = rows.find((row) => row.threadId === threads[1]);
    if (!a || !b || a === b || a.branch === baseBranch || b.branch === baseBranch) continue;
    const key = threads.toSorted().join("/");
    const pair = pairs.get(key) ?? {
      baseBranch,
      sources: [a, b] as const,
      paths: new Set<string>(),
    };
    for (const path of paths) pair.paths.add(path);
    pairs.set(key, pair);
  }
  if (!pairs.size) return null;
  return (
    <OctantAlert
      layout="row"
      tone="warning"
      role="status"
      label="Branch conflicts"
      className="board-branch-conflicts"
    >
      {[...pairs].map(([key, pair]) => {
        const [a, b] = pair.sources;
        return (
          <div key={key}>
            <strong>{a.title}</strong> and <strong>{b.title}</strong> conflict when combined on{" "}
            <code>{pair.baseBranch}</code>
            {Array.from(pair.paths, (path) => (
              <span key={path}>
                {" "}
                · <code>{path}</code>
              </span>
            ))}
            <OctantButton
              variant="link"
              size="sm"
              aria-haspopup="dialog"
              aria-label={`Preview branches for ${a.title} and ${b.title}`}
              onClick={(event) => onPreview(pair, event.currentTarget)}
            >
              Preview branches
            </OctantButton>
          </div>
        );
      })}
    </OctantAlert>
  );
}
