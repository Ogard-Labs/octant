import {
  decodeCodeNativeSessionId,
  type CodeNativeSession,
  type CodeNativeSessionsBefore,
} from "@octant/contracts";
import type { ProviderNativeSession, ProviderNativeSessionsPage } from "@octant/provider-sdk";
import {
  MAX_OFFERED_NATIVE_SESSIONS,
  compareNativeSessionsNewestFirst,
  isNativeSessionAfterBound,
} from "../providers/nativeSessionPaging";

const MAX_CONCURRENT_TARGET_LISTS = 4;
const MAX_MERGE_REFINEMENT_ROUNDS = 16;

export type NativeSessionScanTarget =
  | Readonly<{
      kind: "project-main";
      canonicalPath: string;
    }>
  | Readonly<{
      kind: "linked-worktree";
      canonicalPath: string;
      worktreeBranch: string;
    }>;

export interface MergedNativeSession {
  readonly session: CodeNativeSession;
  readonly target: NativeSessionScanTarget;
}

export type NativeSessionTargetListResult =
  | Readonly<{ status: "ok"; page: ProviderNativeSessionsPage }>
  | Readonly<{ status: "failed"; message: string }>;

export type NativeSessionTargetLister = (
  target: NativeSessionScanTarget,
  before: CodeNativeSessionsBefore | undefined,
) => Promise<NativeSessionTargetListResult>;

export type MergedNativeSessionsPageResult =
  | Readonly<{
      status: "ok";
      sessions: ReadonlyArray<MergedNativeSession>;
      more: boolean;
    }>
  | Readonly<{ status: "unreached" }>
  | Readonly<{ status: "failed"; message: string }>;

export type MergedListedSessionMatch =
  | Readonly<{
      status: "listed";
      title: string | undefined;
      target: NativeSessionScanTarget;
    }>
  | Readonly<{ status: "absent" }>
  | Readonly<{ status: "unreached" }>
  | Readonly<{ status: "failed"; message: string }>;

function decodeDriverSession(
  raw: ProviderNativeSession,
  target: NativeSessionScanTarget,
): MergedNativeSession | undefined {
  try {
    const nativeSessionId = decodeCodeNativeSessionId(raw.nativeSessionId);
    const session: CodeNativeSession = {
      nativeSessionId,
      lastModified: Math.max(0, raw.lastModified),
      ...(raw.title === undefined ? {} : { title: raw.title.slice(0, 200) }),
      ...(raw.gitBranch === undefined ? {} : { gitBranch: raw.gitBranch.slice(0, 256) }),
      ...(target.kind === "linked-worktree"
        ? { worktreeBranch: target.worktreeBranch.slice(0, 256) }
        : {}),
    };
    return { session, target };
  } catch {
    return undefined;
  }
}

function cursorOfRaw(raw: ProviderNativeSession): CodeNativeSessionsBefore | undefined {
  try {
    return {
      lastModified: Math.max(0, raw.lastModified),
      nativeSessionId: decodeCodeNativeSessionId(raw.nativeSessionId),
    };
  } catch {
    return undefined;
  }
}

/**
 * Deterministic deduplication when the same `nativeSessionId` is reported under
 * multiple scan targets: the Project's main folder always wins over linked
 * worktrees; between two linked worktrees, the newer `lastModified` wins, with
 * ties broken by canonical path ascending so completion order never changes the
 * merged page.
 */
function candidateReplacesExisting(
  existing: MergedNativeSession,
  candidate: MergedNativeSession,
): boolean {
  if (existing.target.kind === "project-main" && candidate.target.kind !== "project-main") {
    return false;
  }
  if (candidate.target.kind === "project-main" && existing.target.kind !== "project-main") {
    return true;
  }
  if (candidate.session.lastModified !== existing.session.lastModified) {
    return candidate.session.lastModified > existing.session.lastModified;
  }
  return candidate.target.canonicalPath < existing.target.canonicalPath;
}

async function runBounded<T, R>(
  items: ReadonlyArray<T>,
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<ReadonlyArray<R>> {
  const results: R[] = [];
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = nextIndex;
      if (index >= items.length) return;
      nextIndex += 1;
      const item = items[index];
      if (item === undefined) return;
      results[index] = await worker(item);
    }
  });
  await Promise.all(workers);
  return results;
}

interface TargetCursorState {
  readonly target: NativeSessionScanTarget;
  cursor: CodeNativeSessionsBefore | undefined;
  exhausted: boolean;
  waterline: CodeNativeSessionsBefore | undefined;
}

/**
 * Lists one merged, newest-first page across the Project's main folder and its
 * discovered non-managed linked worktrees, honoring `before` deterministically
 * without duplicates or dropped sessions.
 */
export async function listMergedNativeSessionsPage(input: {
  readonly targets: ReadonlyArray<NativeSessionScanTarget>;
  readonly before?: CodeNativeSessionsBefore | undefined;
  readonly pageSize?: number | undefined;
  readonly listTarget: NativeSessionTargetLister;
}): Promise<MergedNativeSessionsPageResult> {
  const pageSize = input.pageSize ?? MAX_OFFERED_NATIVE_SESSIONS;
  const targets = input.targets;
  if (targets.length === 0) {
    return { status: "ok", sessions: [], more: false };
  }

  // Fast path: a Project with no user-created linked worktrees (or a thread not
  // on the Project's main folder) performs one direct driver call.
  if (targets.length === 1) {
    const only = targets[0];
    if (only === undefined) return { status: "ok", sessions: [], more: false };
    const listed = await input.listTarget(only, input.before);
    if (listed.status === "failed") return listed;
    const { sessions, more } = listed.page;
    if (more && sessions.length === 0) return { status: "unreached" };
    const decoded: MergedNativeSession[] = [];
    for (const raw of sessions.slice(0, pageSize)) {
      const entry = decodeDriverSession(raw, only);
      if (entry !== undefined) decoded.push(entry);
    }
    return {
      status: "ok",
      sessions: decoded,
      more: more || sessions.length > pageSize,
    };
  }

  const states: TargetCursorState[] = targets.map((target) => ({
    target,
    cursor: input.before,
    exhausted: false,
    waterline: undefined,
  }));
  const byId = new Map<string, MergedNativeSession>();

  for (let round = 0; round < MAX_MERGE_REFINEMENT_ROUNDS; round += 1) {
    const sortedSoFar = [...byId.values()].sort((left, right) =>
      compareNativeSessionsNewestFirst(left.session, right.session),
    );
    const cutoff = sortedSoFar[pageSize - 1]?.session;
    const toFetch =
      round === 0
        ? states
        : states.filter((state) => {
            if (state.exhausted) return false;
            if (cutoff === undefined) return true;
            if (state.waterline === undefined) return true;
            return compareNativeSessionsNewestFirst(state.waterline, cutoff) < 0;
          });

    if (toFetch.length === 0) {
      return {
        status: "ok",
        sessions: sortedSoFar.slice(0, pageSize),
        more: sortedSoFar.length > pageSize || states.some((state) => !state.exhausted),
      };
    }

    const fetched = await runBounded(toFetch, MAX_CONCURRENT_TARGET_LISTS, async (state) => ({
      state,
      result: await input.listTarget(state.target, state.cursor),
    }));

    for (const { state, result } of fetched) {
      if (result.status === "failed") return result;
      const { sessions, more } = result.page;
      if (more && sessions.length === 0) return { status: "unreached" };

      for (const raw of sessions) {
        const entry = decodeDriverSession(raw, state.target);
        if (entry === undefined) continue;
        if (!isNativeSessionAfterBound(entry.session, input.before)) continue;
        const id = String(entry.session.nativeSessionId);
        const existing = byId.get(id);
        if (existing === undefined || candidateReplacesExisting(existing, entry)) {
          byId.set(id, entry);
        }
      }

      if (!more) {
        state.exhausted = true;
      } else {
        const rawLast = sessions.at(-1);
        const nextCursor = rawLast === undefined ? undefined : cursorOfRaw(rawLast);
        if (
          nextCursor === undefined ||
          (state.cursor !== undefined && !isNativeSessionAfterBound(nextCursor, state.cursor))
        ) {
          return { status: "unreached" };
        }
        state.cursor = nextCursor;
        state.waterline = nextCursor;
      }
    }

    const sorted = [...byId.values()].sort((left, right) =>
      compareNativeSessionsNewestFirst(left.session, right.session),
    );
    const nextCutoff = sorted[pageSize - 1]?.session;
    const allPastCutoff =
      nextCutoff !== undefined
        ? states.every(
            (state) =>
              state.exhausted ||
              (state.waterline !== undefined &&
                compareNativeSessionsNewestFirst(state.waterline, nextCutoff) >= 0),
          )
        : states.every((state) => state.exhausted);

    if (allPastCutoff) {
      return {
        status: "ok",
        sessions: sorted.slice(0, pageSize),
        more: sorted.length > pageSize || states.some((state) => !state.exhausted),
      };
    }
  }

  return { status: "unreached" };
}

/**
 * Finds `nativeSessionId` in the merged newest-first listing across `targets`,
 * trying the page after `hint` first and falling back to walking from the
 * newest page. Returns the authoritative server-discovered scan target where
 * the session lives so import never trusts any client-supplied path.
 */
export async function findMergedListedSession(input: {
  readonly targets: ReadonlyArray<NativeSessionScanTarget>;
  readonly nativeSessionId: string;
  readonly hint?: CodeNativeSessionsBefore | undefined;
  readonly pageSize?: number | undefined;
  readonly listTarget: NativeSessionTargetLister;
}): Promise<MergedListedSessionMatch> {
  if (input.hint !== undefined) {
    const hinted = await listMergedNativeSessionsPage({
      targets: input.targets,
      before: input.hint,
      pageSize: input.pageSize,
      listTarget: input.listTarget,
    });
    if (hinted.status === "failed") return hinted;
    if (hinted.status === "ok") {
      const match = hinted.sessions.find(
        (entry) => String(entry.session.nativeSessionId) === input.nativeSessionId,
      );
      if (match !== undefined) {
        return { status: "listed", title: match.session.title, target: match.target };
      }
    }
  }

  let before: CodeNativeSessionsBefore | undefined;
  for (;;) {
    const page = await listMergedNativeSessionsPage({
      targets: input.targets,
      before,
      pageSize: input.pageSize,
      listTarget: input.listTarget,
    });
    if (page.status === "failed") return page;
    if (page.status === "unreached") return { status: "unreached" };
    const match = page.sessions.find(
      (entry) => String(entry.session.nativeSessionId) === input.nativeSessionId,
    );
    if (match !== undefined) {
      return { status: "listed", title: match.session.title, target: match.target };
    }
    if (!page.more) return { status: "absent" };
    const last = page.sessions.at(-1);
    if (
      last === undefined ||
      (before !== undefined && !isNativeSessionAfterBound(last.session, before))
    ) {
      return { status: "unreached" };
    }
    before = {
      lastModified: last.session.lastModified,
      nativeSessionId: last.session.nativeSessionId,
    };
  }
}
