import type { ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import { describe, expect, it } from "vitest";
import { keepArchivedThreads, rememberThreads } from "./keptArchivedThreads";

const row = (id: string, lifecycle: ThreadWithCheckout["lifecycle"] = "active") =>
  ({ id, lifecycle, title: id }) as unknown as ThreadWithCheckout;

describe("the archived threads a window keeps", () => {
  it("keeps a thread it knew archived when a list read no longer lists it", () => {
    const next = keepArchivedThreads([row("a", "archived"), row("b")], [row("b"), row("c")]);

    expect(next.map((thread) => String(thread.id))).toEqual(["b", "c", "a"]);
  });

  it("drops a thread once a list read lists it again, so a restored thread shows as restored", () => {
    const next = keepArchivedThreads([row("a", "archived")], [row("a")]);

    expect(next.map((thread) => thread.lifecycle)).toEqual(["active"]);
  });

  it("does not keep a thread that left the list without being archived", () => {
    expect(keepArchivedThreads([row("a")], [row("b")]).map((thread) => String(thread.id))).toEqual([
      "b",
    ]);
  });

  it("adds a remembered thread the list does not hold and leaves one it holds as it is", () => {
    const known = [row("a")];

    const next = rememberThreads(known, [row("a", "archived"), row("z", "archived")]);

    expect(next.map((thread) => `${String(thread.id)}:${thread.lifecycle}`)).toEqual([
      "a:active",
      "z:archived",
    ]);
    expect(rememberThreads(known, [row("a")])).toBe(known);
  });
});
