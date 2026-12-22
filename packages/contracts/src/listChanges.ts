import { Schema } from "effect";
import { GuidString, NonEmptyTrimmedString } from "./schemaPrimitives";

/** An ordinary list response advertises support with the value "1". */
export const LIST_CHANGES_HEADER = "x-octant-list-changes";

/** Opaque to the reader and separate from cursors for older pages. */
export const ListChangesCursor = GuidString;
export type ListChangesCursor = typeof ListChangesCursor.Type;

export const ListChangesQuery = Schema.Union([Schema.Literal("start"), ListChangesCursor]);
export type ListChangesQuery = typeof ListChangesQuery.Type;

const Keys = Schema.Array(NonEmptyTrimmedString);

/** Thread id for each navigation table, mode:threadId for the combined phone list. */
export const ListChangesKeys = Schema.Struct({
  threads: Schema.optional(Keys),
  runtime: Schema.optional(Keys),
  activity: Schema.optional(Keys),
  rows: Schema.optional(Keys),
});
export type ListChangesKeys = typeof ListChangesKeys.Type;

/**
 * Both answers use the route's own list schema. A delta carries only new or
 * changed rows in each table and replaces every other field. Without an order
 * for a table, surviving rows keep their places and new rows follow them.
 */
export function listChangesSchema<S extends Schema.Top>(value: S) {
  return Schema.Union([
    Schema.Struct({ kind: Schema.Literal("full"), cursor: ListChangesCursor, value }),
    Schema.Struct({
      kind: Schema.Literal("delta"),
      base: ListChangesCursor,
      cursor: ListChangesCursor,
      value,
      removed: ListChangesKeys,
      order: ListChangesKeys,
    }),
  ]);
}

export type ListChanges<T> = ReturnType<typeof listChangesSchema<Schema.Schema<T>>>["Type"];
