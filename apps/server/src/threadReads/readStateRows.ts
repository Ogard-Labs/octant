import type { ThreadReadState } from "@octant/domain/thread-read-policy";
import { boundPrincipalSharesReadState } from "../principalRouteContext";

export type RowWithReadState<T> = T & {
  readonly readThrough: number;
  readonly markedUnread?: true;
};

/**
 * Adds the host's read position to list rows. `readThrough` 0 means the host
 * has no position for the thread yet.
 */
export function withReadState<T extends object>(
  rows: ReadonlyArray<T>,
  idOf: (row: T) => string,
  positions: ReadonlyMap<string, ThreadReadState>,
): ReadonlyArray<RowWithReadState<T>> {
  if (positions.size === 0) return rows.map((row) => ({ ...row, readThrough: 0 }));
  return rows.map((row) => {
    const position = positions.get(idOf(row));
    const readThrough = position?.readThrough ?? 0;
    return position?.markedUnread
      ? { ...row, readThrough, markedUnread: true as const }
      : { ...row, readThrough };
  });
}

/**
 * Decorates rows only for a caller that shares the host person's read state; for
 * any other caller the rows come back untouched, byte for byte as before, and
 * the positions are never looked up, since each lookup is a query.
 */
export function withReadStateForRequest<T extends object>(
  request: Request,
  rows: ReadonlyArray<T>,
  idOf: (row: T) => string,
  readPositions: () => ReadonlyMap<string, ThreadReadState> | undefined,
): ReadonlyArray<T> {
  if (!boundPrincipalSharesReadState(request)) return rows;
  const positions = readPositions();
  if (positions === undefined) return rows;
  return withReadState(rows, idOf, positions);
}
