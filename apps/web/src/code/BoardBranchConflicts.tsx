import type { CodeClient } from "@octant/client-runtime/code-client";
import type { CodeBranchConflicts } from "@octant/contracts/code-branch-preview";
import { useEffect, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import type { Choice } from "./BoardBranchPreview";

export interface ConflictScope {
  readonly projectId: Choice["projectId"];
  readonly revision: string;
  readonly read: NonNullable<CodeClient["branchConflicts"]>;
}

export interface ConflictPair {
  readonly baseBranch: string;
  readonly sources: readonly [Choice, Choice];
}

interface Props {
  readonly scope: ConflictScope;
  readonly rows: ReadonlyArray<Choice>;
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

function Warnings({ scope, rows, onPreview }: Props) {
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
  }, [projectId, read, sources]);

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
