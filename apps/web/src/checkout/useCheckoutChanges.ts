import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { CodeRelativePath } from "@octant/contracts";
import { decodeCodeOperationId } from "@octant/contracts/code-operations";
import type { CodeCheckoutId } from "@octant/contracts/checkout-threads";
import type { ThreadId } from "@octant/contracts/thread-id";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CodeFileChange } from "./CodeFileExplorer";
import { lineChangesOf, type FileLineChange } from "./fileLineChanges";

/** A longer patch is Review's to show: the open file then says no count and marks no line. */
const OPEN_FILE_PATCH_BYTES = 256 * 1024;

type Reader = Pick<CheckoutThreadClient, "executeOperation" | "operationContent">;

interface Scope {
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
}

type MaybeScope = { readonly [Key in keyof Scope]: Scope[Key] | undefined };

interface Reading {
  readonly byPath: ReadonlyMap<string, CodeFileChange>;
  /** A renamed file's old path: its patch is only whole when both are asked for. */
  readonly renamedFrom: ReadonlyMap<string, CodeRelativePath>;
  readonly open?: Extract<FileLineChange, { readonly kind: "modified" }>;
}

export interface CheckoutChanges {
  /** The files that differ from the last commit. */
  readonly byPath: ReadonlyMap<string, CodeFileChange>;
  /** How the open file differs, once that is known. */
  readonly open: FileLineChange | undefined;
  readonly refresh: () => void;
}

/**
 * The checkout's changed files and the open one's changed lines, from the
 * host's Git reading. Only a file the last commit knows costs a second reading.
 * It is a hint: a host that cannot answer leaves the files unmarked.
 */
export function useCheckoutChanges(
  client: Reader,
  scope: MaybeScope,
  openPath: CodeRelativePath | undefined,
): CheckoutChanges {
  const { threadId, checkoutId } = scope;
  const [reading, setReading] = useState<Reading>(NOTHING);
  const [openLines, setOpenLines] = useState<{
    readonly path: string;
    readonly change: FileLineChange;
  }>();
  const latest = useRef(0);
  const renamedFrom = useRef(reading.renamedFrom);
  renamedFrom.current = reading.renamedFrom;
  const openChange = openPath === undefined ? undefined : reading.byPath.get(String(openPath));
  const wanted = openChange === "modified" ? openPath : undefined;
  const wantedNow = useRef(wanted);
  wantedNow.current = wanted;

  const read = useCallback(
    async (path: CodeRelativePath | undefined) => {
      if (threadId === undefined || checkoutId === undefined) return;
      const asked = (latest.current += 1);
      const place = { threadId, checkoutId };
      const answer =
        path === undefined
          ? await readChanges(client, place)
          : // A host from before one file's patch could be asked for refuses the whole reading.
            ((await readChanges(client, place, path, renamedFrom.current.get(String(path)))) ??
            (await readChanges(client, place)));
      if (answer === undefined || latest.current !== asked) return;
      setReading(answer);
      if (path === undefined) return;
      setOpenLines(
        answer.open === undefined ? undefined : { path: String(path), change: answer.open },
      );
    },
    [checkoutId, client, threadId],
  );
  useEffect(() => {
    void read(undefined);
    return () => {
      latest.current += 1;
    };
  }, [read]);
  useEffect(() => {
    if (wanted !== undefined) void read(wanted);
  }, [read, wanted]);
  const refresh = useCallback(() => void read(wantedNow.current), [read]);

  return {
    byPath: reading.byPath,
    open:
      openChange === "added"
        ? ADDED
        : openChange === "modified" && openLines?.path === String(openPath)
          ? openLines.change
          : undefined,
    refresh,
  };
}

const NOTHING: Reading = { byPath: new Map(), renamedFrom: new Map() };
const ADDED: FileLineChange = { kind: "added" };

async function readChanges(
  client: Reader,
  scope: Scope,
  path?: CodeRelativePath,
  previousPath?: CodeRelativePath,
): Promise<Reading | undefined> {
  try {
    const operationId = decodeCodeOperationId(crypto.randomUUID());
    const result = await client.executeOperation({
      kind: "observe-git",
      operationId,
      gitOperationId: crypto.randomUUID() as never,
      maxDiffBytes: path === undefined ? 1 : OPEN_FILE_PATCH_BYTES,
      ...(path === undefined
        ? {}
        : { diffPaths: previousPath === undefined ? [path] : [path, previousPath] }),
      ...scope,
    });
    if (result.kind !== "git-observed") return undefined;
    const byPath = new Map<string, CodeFileChange>();
    const renamedFrom = new Map<string, CodeRelativePath>();
    for (const entry of result.status) {
      const codes = `${entry.index}${entry.worktree}`;
      if (codes.includes("D")) continue;
      byPath.set(
        String(entry.path),
        codes.includes("?") || codes.includes("A") ? "added" : "modified",
      );
      if (entry.originalPath !== undefined) renamedFrom.set(String(entry.path), entry.originalPath);
    }
    if (path === undefined || result.diff.truncated === true || result.diff.byteLength === 0)
      return { byPath, renamedFrom };
    // The host gives out a patch as part of the operation that read it, and never by its id alone.
    const patch = await client
      .operationContent(scope.threadId, operationId, result.diff.contentId)
      .catch(() => undefined);
    const open =
      patch === undefined
        ? undefined
        : lineChangesOf(new TextDecoder().decode(patch), String(path));
    return { byPath, renamedFrom, ...(open === undefined ? {} : { open }) };
  } catch {
    return undefined;
  }
}
