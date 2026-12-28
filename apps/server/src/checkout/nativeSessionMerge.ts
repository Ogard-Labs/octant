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
const MAX_TARGET_SCAN_PAGES = 64;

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
      ...(raw.sizeBytes === undefined || !(raw.sizeBytes >= 0) ? {} : { sizeBytes: raw.sizeBytes }),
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

type TargetDrainResult =
  | Readonly<{ status: "ok"; entries: ReadonlyArray<MergedNativeSession> }>
  | Readonly<{ status: "unreached" }>
  | Readonly<{ status: "failed"; message: string }>;

type AuthoritativeMergedSessionsResult =
  | Readonly<{ status: "ok"; byId: ReadonlyMap<string, MergedNativeSession> }>
  | Readonly<{ status: "unreached" }>
  | Readonly<{ status: "failed"; message: string }>;

async function drainTargetSessions(
  target: NativeSessionScanTarget,
  listTarget: NativeSessionTargetLister,
): Promise<TargetDrainResult> {
  const entries: MergedNativeSession[] = [];
  let cursor: CodeNativeSessionsBefore | undefined;
  for (let pageIndex = 0; pageIndex < MAX_TARGET_SCAN_PAGES; pageIndex += 1) {
    const listed = await listTarget(target, cursor);
    if (listed.status === "failed") return listed;
    const { sessions, more } = listed.page;
    if (more && sessions.length === 0) return { status: "unreached" };
    for (const raw of sessions) {
      const entry = decodeDriverSession(raw, target);
      if (entry !== undefined) entries.push(entry);
    }
    if (!more) return { status: "ok", entries };
    const rawLast = sessions.at(-1);
    const nextCursor = rawLast === undefined ? undefined : cursorOfRaw(rawLast);
    if (
      nextCursor === undefined ||
      (cursor !== undefined && !isNativeSessionAfterBound(nextCursor, cursor))
    ) {
      return { status: "unreached" };
    }
    cursor = nextCursor;
  }
  return { status: "unreached" };
}

/**
 * Collects the authoritative deduplicated winner for every `nativeSessionId`
 * across all scan targets independently of any page bound or client hint, so
 * a losing duplicate copy in another worktree can never resurface on a later
 * page or override the winning checkout during import.
 */
async function collectAuthoritativeMergedSessions(
  targets: ReadonlyArray<NativeSessionScanTarget>,
  listTarget: NativeSessionTargetLister,
): Promise<AuthoritativeMergedSessionsResult> {
  const drained = await runBounded(targets, MAX_CONCURRENT_TARGET_LISTS, (target) =>
    drainTargetSessions(target, listTarget),
  );
  const byId = new Map<string, MergedNativeSession>();
  for (const result of drained) {
    if (result.status !== "ok") return result;
    for (const entry of result.entries) {
      const id = String(entry.session.nativeSessionId);
      const existing = byId.get(id);
      if (existing === undefined || candidateReplacesExisting(existing, entry)) {
        byId.set(id, entry);
      }
    }
  }
  return { status: "ok", byId };
}

/**
 * Lists one merged, newest-first page across the Project's main folder and its
 * discovered non-managed linked worktrees, resolving authoritative duplicate
 * winners before applying `before` so pagination never resurfaces losing copies.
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

  const collected = await collectAuthoritativeMergedSessions(targets, input.listTarget);
  if (collected.status !== "ok") return collected;

  const afterBound = [...collected.byId.values()]
    .filter((entry) => isNativeSessionAfterBound(entry.session, input.before))
    .sort((left, right) => compareNativeSessionsNewestFirst(left.session, right.session));

  return {
    status: "ok",
    sessions: afterBound.slice(0, pageSize),
    more: afterBound.length > pageSize,
  };
}

/**
 * Finds `nativeSessionId` in the merged newest-first listing across `targets`,
 * returning its authoritative server-discovered scan target so import never
 * trusts any client-supplied path or lets a pagination hint select a losing
 * duplicate copy from another worktree.
 */
export async function findMergedListedSession(input: {
  readonly targets: ReadonlyArray<NativeSessionScanTarget>;
  readonly nativeSessionId: string;
  readonly hint?: CodeNativeSessionsBefore | undefined;
  readonly pageSize?: number | undefined;
  readonly listTarget: NativeSessionTargetLister;
}): Promise<MergedListedSessionMatch> {
  const targets = input.targets;
  if (targets.length === 0) return { status: "absent" };

  if (targets.length === 1) {
    if (input.hint !== undefined) {
      const hinted = await listMergedNativeSessionsPage({
        targets,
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
        targets,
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

  const collected = await collectAuthoritativeMergedSessions(targets, input.listTarget);
  if (collected.status !== "ok") return collected;
  const match = collected.byId.get(input.nativeSessionId);
  if (match === undefined) return { status: "absent" };
  return { status: "listed", title: match.session.title, target: match.target };
}
