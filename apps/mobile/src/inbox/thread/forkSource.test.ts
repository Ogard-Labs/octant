import { describe, it, expect } from "vitest";
import { forkSourceRow } from "./forkSource";

describe("returning from a fork", () => {
  const source = {
    hostId: "h",
    mode: "chat",
    threadId: "source",
    title: "Trip",
    status: "active",
    freshness: "t",
  } as const;
  const fork = { ...source, threadId: "fork" };
  const origin = { id: "fork", branchedFrom: { threadId: "source" } };
  it("only names a listed source of the loaded conversation on this computer", () => {
    const others = [
      { ...source, hostId: "other" },
      { ...source, mode: "work" as const },
      { ...source, restored: true as const },
    ];
    expect(forkSourceRow(others, fork, origin)).toBeUndefined();
    expect(forkSourceRow([...others, source], fork, origin)).toBe(source);
    expect(forkSourceRow([source], fork, { ...origin, id: "previous" })).toBeUndefined();
    expect(
      forkSourceRow([fork], fork, { id: "fork", branchedFrom: { threadId: "fork" } }),
    ).toBeUndefined();
  });
  it.each(["work", "code"] as const)(
    "uses the %s origin, never a chat matching the same ID",
    (mode) => {
      const original = { ...source, mode };
      expect(
        forkSourceRow(
          [source, original],
          { ...fork, mode },
          { id: "fork", forkedFrom: origin.branchedFrom },
        ),
      ).toBe(original);
    },
  );
});
