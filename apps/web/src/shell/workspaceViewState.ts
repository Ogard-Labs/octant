import { currentTranscriptViewKey } from "../threads/threadPreferenceMigration";
import { Schema } from "effect";
import { createContext, useEffect, useMemo } from "react";

const offset = Schema.Number.pipe(
  Schema.check(Schema.isBetween({ minimum: 0, maximum: 100_000_000 })),
);
const position = Schema.Int.pipe(
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 10_000_000 })),
);
const rowKey = Schema.String.pipe(Schema.check(Schema.isMaxLength(1024)));
const ViewState = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("editor"),
    lineNumber: position,
    column: position,
    scrollTop: offset,
    scrollLeft: offset,
  }),
  Schema.Struct({
    kind: Schema.Literal("review"),
    path: Schema.optional(Schema.String.pipe(Schema.check(Schema.isMaxLength(4096)))),
    scrollTop: offset,
  }),
  Schema.Struct({
    kind: Schema.Literal("transcript"),
    offset,
    following: Schema.Boolean,
    firstKey: rowKey,
    // The previous end of the last row when following, or the reader's
    // offset into the row at the top of the frame when detached.
    anchor: Schema.optional(Schema.Struct({ key: rowKey, offset })),
    width: offset,
  }),
]);
export type WorkspaceViewState = typeof ViewState.Type;
export interface WorkspaceViewStore {
  readonly read: (key: string) => WorkspaceViewState | undefined;
  readonly write: (key: string, value: WorkspaceViewState) => void;
}
export const WorkspaceViewStateContext = createContext<WorkspaceViewStore | undefined>(undefined);
const Saved = Schema.Array(
  Schema.Struct({
    key: Schema.String.pipe(Schema.check(Schema.isMaxLength(8192))),
    value: ViewState,
  }),
).pipe(Schema.check(Schema.isMaxLength(64)));
const MAX_BYTES = 128 * 1024;
const IDLE_FLUSH_MS = 300;

/** Only bounded presentation references; host state and document contents never enter this store. */
export function createWorkspaceViewStore(namespace: string) {
  const key = `octant.workspace.views.v1:${namespace}`;
  const entries = new Map<string, WorkspaceViewState>();
  try {
    const saved = globalThis.localStorage.getItem(key);
    if (saved !== null && saved.length <= MAX_BYTES)
      for (const entry of Schema.decodeUnknownSync(Saved)(JSON.parse(saved))) {
        const current =
          entry.value.kind === "transcript" ? currentTranscriptViewKey(entry.key) : entry.key;
        if (current === entry.key || !entries.has(current)) entries.set(current, entry.value);
      }
  } catch {
    /* Unavailable or invalid local state is a fresh view. */
  }
  let pending: ReturnType<typeof setTimeout> | undefined;
  // Scrolling writes on every frame. Validation and serialization wait until
  // the view has been still for a moment (or the page hides), and only the
  // entries written since the last flush are validated.
  const unvalidated = new Set<string>();
  const flush = () => {
    if (pending !== undefined) clearTimeout(pending);
    pending = undefined;
    for (const entryKey of unvalidated) {
      const value = entries.get(entryKey);
      if (value === undefined) continue;
      try {
        entries.set(entryKey, Schema.decodeUnknownSync(ViewState)(value));
      } catch {
        entries.delete(entryKey);
      }
    }
    unvalidated.clear();
    try {
      let saved = JSON.stringify([...entries].map(([key, value]) => ({ key, value })));
      while (saved.length > MAX_BYTES && entries.size > 0) {
        const first = entries.keys().next().value;
        if (first === undefined) break;
        entries.delete(first);
        saved = JSON.stringify([...entries].map(([key, value]) => ({ key, value })));
      }
      globalThis.localStorage.setItem(key, saved);
    } catch {
      /* A full local store must not interrupt reading or navigation. */
    }
  };
  return {
    read: (key: string) => entries.get(key),
    write: (key: string, value: WorkspaceViewState) => {
      if (key.length > 8192) return;
      entries.delete(key);
      entries.set(key, value);
      unvalidated.add(key);
      while (entries.size > 64) {
        const first = entries.keys().next().value;
        if (first === undefined) break;
        entries.delete(first);
        unvalidated.delete(first);
      }
      if (pending !== undefined) clearTimeout(pending);
      pending = setTimeout(flush, IDLE_FLUSH_MS);
    },
    flush,
  };
}
export function useWorkspaceViewStore(
  namespace: string | undefined,
  scope: string,
): WorkspaceViewStore | undefined {
  const store = useMemo(
    () => (namespace === undefined ? undefined : createWorkspaceViewStore(namespace)),
    [namespace],
  );
  useEffect(() => {
    if (store === undefined) return;
    window.addEventListener("pagehide", store.flush);
    return () => {
      window.removeEventListener("pagehide", store.flush);
      store.flush();
    };
  }, [store]);
  return useMemo(
    () =>
      store === undefined
        ? undefined
        : {
            read: (key) => store.read(`${scope}:${key}`),
            write: (key, value) => store.write(`${scope}:${key}`, value),
          },
    [store, scope],
  );
}
