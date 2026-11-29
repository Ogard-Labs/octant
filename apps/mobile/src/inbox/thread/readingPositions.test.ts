import { describe, expect, it } from "vitest";
import { createReadingPositions } from "./readingPositions";

describe("where a reader left each thread", () => {
  it("keeps the top row and how far past it the reader was, per thread", () => {
    const positions = createReadingPositions();
    positions.keep("mac:chat:a", { rowKey: "chat:m3", offset: 40 });
    positions.keep("mac:chat:b", { rowKey: "chat:m9", offset: 0 });
    expect(positions.read("mac:chat:a")).toEqual({ rowKey: "chat:m3", offset: 40 });
    expect(positions.read("mac:chat:b")).toEqual({ rowKey: "chat:m9", offset: 0 });
    expect(positions.read("mac:chat:c")).toBeUndefined();
  });

  it("forgets a thread whose reader went back to its newest turn", () => {
    const positions = createReadingPositions();
    positions.keep("mac:work:a", { rowKey: "work:t1", offset: 12 });
    positions.keep("mac:work:a", undefined);
    expect(positions.read("mac:work:a")).toBeUndefined();
  });

  it("holds only the threads read most recently", () => {
    const positions = createReadingPositions(2);
    positions.keep("one", { rowKey: "r1", offset: 0 });
    positions.keep("two", { rowKey: "r2", offset: 0 });
    // Reading on in the first makes it the most recent again.
    positions.keep("one", { rowKey: "r1", offset: 80 });
    positions.keep("three", { rowKey: "r3", offset: 0 });
    expect(positions.read("two")).toBeUndefined();
    expect(positions.read("one")).toEqual({ rowKey: "r1", offset: 80 });
    expect(positions.read("three")).toEqual({ rowKey: "r3", offset: 0 });
  });
});
