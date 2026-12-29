import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { FolderlessThreadNavigation } from "./folderlessThreads";
import { decodeHostAnswer } from "./hostAnswer";
import { ListChangesQuery, listChangesSchema } from "./listChanges";

const base = "90000000-0000-4000-8000-000000000001";
const cursor = "90000000-0000-4000-8000-000000000002";
const value = { threads: [] };
const delta = { kind: "delta", base, cursor, value, removed: {}, order: {} };
const decode = decodeHostAnswer(listChangesSchema(FolderlessThreadNavigation));

describe("list changes", () => {
  it("requests a first snapshot or sends back an opaque cursor", () => {
    const query = Schema.decodeUnknownSync(ListChangesQuery);
    expect(query("start")).toBe("start");
    expect(query(cursor)).toBe(cursor);
    for (const invalid of ["", "latest", cursor + " ", 2]) expect(() => query(invalid)).toThrow();
  });

  it("requires a cursor and a complete typed list shape in both answers", () => {
    const full = { kind: "full", cursor, value };
    expect(decode(full)).toEqual(full);
    expect(decode(delta)).toEqual(delta);
    for (const answer of [full, delta]) {
      expect(() => decode({ ...answer, cursor: "start" })).toThrow();
      expect(() => decode({ ...answer, value: { threads: [{ id: cursor }] } })).toThrow();
    }
  });

  it("requires the baseline, removals and ordering even for an empty change", () => {
    for (const field of ["base", "removed", "order"]) {
      expect(() => decode({ ...delta, [field]: undefined })).toThrow();
    }
    expect(() => decode({ ...delta, removed: { threads: [1] } })).toThrow();
    expect(() => decode({ ...delta, order: { threads: [""] } })).toThrow();
  });
});
