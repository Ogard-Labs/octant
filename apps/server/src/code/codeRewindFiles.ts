import { createHash } from "node:crypto";
import type {
  CodeCheckoutId,
  CodeCheckpoint,
  CodeConversationTurn,
  CodeOperationResult,
  CodeRelativePath,
} from "@octant/contracts";
import type { GitTreeSnapshot } from "./gitMutationPort";
import type { GitService } from "./gitService";
import { turnChangedFiles } from "./codeTurnChangedFiles";

type Trees = Pick<GitTreeSnapshot, "worktree" | "index">;
type PathSupport = { readonly unsupportedPaths?: ReadonlySet<string> };
type Preview = Extract<CodeOperationResult, { kind: "rewind-preview" }>["files"];

export function rewindStateToken(
  checkoutId: CodeCheckoutId,
  checkpoint: CodeCheckpoint,
  removed: ReadonlyArray<CodeConversationTurn>,
  now: GitTreeSnapshot,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        checkoutId,
        checkpoint.worktree,
        checkpoint.index,
        removed.map((turn) => turn.operationId),
        now.worktree,
        now.index,
        now.head,
      ]),
    )
    .digest("hex");
}

/**
 * A path must have a continuous history from the rewind point to now. A
 * different blob, mode or staged entry between two observations belongs to
 * somebody else, even when this thread subsequently edited the path again.
 * Only the bounded paths the person can inspect may enter the default.
 */
export async function previewRewindFiles(input: {
  readonly checkoutRoot: string;
  readonly checkoutId: CodeCheckoutId;
  readonly checkpoint: CodeCheckpoint;
  readonly removed: ReadonlyArray<CodeConversationTurn>;
  readonly current: Awaited<ReturnType<GitService["changesSince"]>> & PathSupport;
  readonly compare: GitService["readTreeChanges"];
}): Promise<Preview> {
  const { current, checkpoint, checkoutId, removed } = input;
  const unavailable = { kind: "unavailable", reason: "unreadable" } as const;
  if (current.status !== "ready" || !current.snapshot) return unavailable;
  const now = current.snapshot;
  const compare = (
    from: string,
    to: string,
  ): Promise<Awaited<ReturnType<GitService["readTreeChanges"]>> & PathSupport> =>
    input.compare({ checkoutRoot: input.checkoutRoot, from, to });
  const excluded = new Set(current.unsupportedPaths);
  const changes = new Map(current.changes.map((change) => [change.path, change]));
  if (checkpoint.index !== now.index) {
    const index = await compare(checkpoint.index, now.index);
    if (index.status !== "ready") return unavailable;
    for (const path of index.unsupportedPaths ?? []) excluded.add(path);
    for (const change of index.changes)
      if (!changes.has(change.path)) changes.set(change.path, change);
  }
  const record = turnChangedFiles([...changes.values()]);
  if (!record) return { kind: "unchanged" };

  const candidates = new Map<CodeRelativePath, Trees>();
  const listed = new Set(record.files.map((file) => file.path));
  const gaps = new Map<string, Set<CodeRelativePath>>();
  const checkGap = (path: CodeRelativePath, left: Trees, right: Trees) => {
    for (const key of ["worktree", "index"] as const) {
      if (left[key] === right[key]) continue;
      const pair = left[key] + ":" + right[key];
      const paths = gaps.get(pair) ?? new Set<CodeRelativePath>();
      paths.add(path);
      gaps.set(pair, paths);
    }
  };
  for (const turn of removed) {
    const observed = turn.changedFiles;
    if (!observed) continue;
    for (const file of observed.files) {
      const path = file.path;
      if (!listed.has(path)) continue;
      if (
        !observed.settled ||
        !file.confirmedAt ||
        !turn.checkpoint ||
        turn.checkoutId !== checkoutId ||
        turn.executionPolicy === "plan" ||
        observed.truncated ||
        file.repository !== undefined ||
        file.checkoutId !== undefined ||
        path.includes("\uFFFD")
      ) {
        excluded.add(path);
        continue;
      }
      checkGap(path, candidates.get(path) ?? checkpoint, turn.checkpoint);
      // A personal save after the reported edit but before the turn
      // finished is outside the provider's confirmed version too.
      checkGap(path, file.confirmedAt, observed.settled);
      candidates.set(path, observed.settled);
    }
  }
  for (const [path, end] of candidates) checkGap(path, end, now);
  // Most adjacent turns share the exact tree. Bound work for long histories
  // alternating with other writers and leave unverifiable paths unchecked.
  let remaining = 64;
  for (const [pair, paths] of gaps) {
    const [from, to] = pair.split(":");
    const result = remaining-- > 0 && from && to ? await compare(from, to) : undefined;
    if (result?.status !== "ready") {
      for (const path of paths) excluded.add(path);
    } else {
      const different = new Set(result.changes.map((change) => change.path));
      for (const path of paths) if (different.has(path)) excluded.add(path);
    }
  }
  return {
    kind: "changes",
    changes: record,
    selection: {
      threadPaths: [...listed].filter((path) => candidates.has(path) && !excluded.has(path)),
      stateToken: rewindStateToken(checkoutId, checkpoint, removed, now),
    },
  };
}
