import { describe, expect, it } from "vitest";
import { decideAcpFileReview, readAcpFileReview } from "./acpFileReview";

function fixture(options: { readonly scopeId?: string; readonly current?: () => boolean } = {}) {
  const calls: Array<{ method: string; params: Readonly<Record<string, unknown>> }> = [];
  const invoke = (method: string) => {
    if (method === "_review/state")
      return {
        files: [{ path: "sample.txt" }],
        scopes: [{ owner: { kind: "manual", index: 0 }, files: [{ path: "sample.txt" }] }],
      };
    if (method === "_review/baseline") return { content: "checkpoint\n" };
    if (method === "_review/turnDiff")
      return { status: "created", baseline: "", current: "fixture\n" };
    if (method === "_review/hunks")
      return { hunks: [{ side: "additions", line: 0, cwd: "/private/fixture-root", regions: [] }] };
    throw new Error("Unexpected mutation or method");
  };
  return {
    calls,
    input: {
      sourceSessionId: "native-session",
      path: "sample.txt",
      current: options.current ?? (() => true),
      ...(options.scopeId === undefined ? {} : { scopeId: options.scopeId }),
      call: async (method: string, params: Readonly<Record<string, unknown>>) => {
        calls.push({ method, params });
        return invoke(method);
      },
    },
  };
}

describe("supplementary ACP file review reads", () => {
  it("uses only the owned session's read methods and strips native host paths", async () => {
    const f = fixture();
    const result = await readAcpFileReview(f.input);
    expect(result).toEqual({
      status: "ready",
      file: {
        path: "sample.txt",
        checkpoint: "checkpoint\n",
        scopes: [{ id: "manual:0", label: "Manual edit 1", source: "manual-edit" }],
        comparison: { scopeId: "manual:0", change: "created", before: "", after: "fixture\n" },
        anchors: [{ side: "after", line: 1 }],
      },
    });
    expect(f.calls.map((call) => call.method)).toEqual([
      "_review/state",
      "_review/hunks",
      "_review/state",
      "_review/baseline",
      "_review/turnDiff",
      "_review/hunks",
    ]);
    expect(f.calls.every((call) => call.params.sessionId === "native-session")).toBe(true);
    expect(f.calls.find((call) => call.method === "_review/turnDiff")?.params.owner).toEqual({
      kind: "manual",
      index: 0,
    });
    expect(JSON.stringify(result)).not.toContain("/private/");
  });

  it("refuses an escaping path or unobserved scope before scoped reads", async () => {
    const f = fixture({ scopeId: "native-turn:999" });
    expect(await readAcpFileReview({ ...f.input, path: "../secret" })).toEqual({
      status: "refused",
      reason: "path-refused",
    });
    expect(f.calls).toEqual([]);
    expect(await readAcpFileReview(f.input)).toEqual({ status: "refused", reason: "stale" });
    expect(f.calls.some((call) => call.method === "_review/turnDiff")).toBe(false);
  });

  it("does not dispatch a native read cancelled before its queued transport call", async () => {
    const f = fixture();
    const controller = new AbortController();
    const pending = readAcpFileReview({ ...f.input, signal: controller.signal });
    controller.abort();
    expect(await pending).toEqual({ status: "refused", reason: "cancelled" });
    expect(f.calls).toEqual([]);
  });

  it("normalizes a transport that throws before returning a promise", async () => {
    const f = fixture();
    expect(
      await readAcpFileReview({
        ...f.input,
        call: () => {
          throw new Error("closed");
        },
      }),
    ).toEqual({ status: "refused", reason: "unavailable" });
  });

  it("withholds late content after authority changes and distinguishes malformed data", async () => {
    let current = true;
    const f = fixture({ current: () => current });
    expect(
      await readAcpFileReview({
        ...f.input,
        call: async () => {
          current = false;
          return { content: "private" };
        },
      }),
    ).toEqual({ status: "refused", reason: "stale" });
    current = true;
    expect(
      await readAcpFileReview({
        ...f.input,
        call: async () => ({ hunks: [{ side: "additions", line: -1 }] }),
      }),
    ).toEqual({ status: "refused", reason: "malformed" });
    const controller = new AbortController();
    controller.abort();
    expect(await readAcpFileReview({ ...f.input, signal: controller.signal })).toEqual({
      status: "refused",
      reason: "cancelled",
    });
  });
});

describe("Vibe native review decisions", () => {
  function review() {
    const owner = { kind: "agent", turnId: 4 };
    const region = { kind: "text", decision: "pending", owner, dependsOn: [] as unknown[] };
    const history: unknown[] = [];
    const path = "/checkout/sample.txt";
    const calls: Array<{ method: string; params: Readonly<Record<string, unknown>> }> = [];
    let pending = true;
    const input = {
      sourceSessionId: "owned",
      root: "/checkout",
      path: "sample.txt",
      scopeId: "native-turn:4",
      current: () => pending,
      call: async (method: string, params: Readonly<Record<string, unknown>>) => {
        calls.push({ method, params });
        if (method === "_review/state")
          return pending
            ? {
                files: [{ path, regions: [...history, region] }],
                scopes: [{ owner, files: [{ path }] }],
              }
            : { files: [], scopes: [] };
        if (method === "_review/turnDiff")
          return { status: "modified", baseline: "old", current: "new" };
        if (method === "_review/baseline") return { content: "old" };
        if (method === "_review/hunks") return { hunks: [{ side: "additions", line: 0 }] };
        pending = false;
        return {};
      },
    };
    return { input, calls, region, owner, path, history };
  }

  it.each(["approve", "revert"] as const)(
    "binds %s to the exact native spelling and turn without leaking the checkout",
    async (decision) => {
      const { input, calls, owner, path } = review();
      const found = await readAcpFileReview(input);
      expect(found).toMatchObject({ status: "ready", decidable: true });
      if (found.status !== "ready") throw new Error("review absent");
      expect(JSON.stringify(found)).not.toContain("/checkout");
      expect(
        calls.filter((x) => x.method !== "_review/state").every((x) => x.params.path === path),
      ).toBe(true);
      expect(await decideAcpFileReview({ ...input, decision, expected: found.file })).toEqual({
        status: "applied",
      });
      expect(calls.at(-1)).toEqual({
        method: "_review/" + decision,
        params: { sessionId: "owned", target: { kind: "scopeFile", path, owner } },
      });
    },
  );

  it("can review a new edit after reverting an earlier turn on the same file", async () => {
    const { input, history, region } = review();
    const earlier = { ...region, owner: { kind: "agent", turnId: 1 }, decision: "revert" };
    history.push(earlier);
    expect(await readAcpFileReview(input)).toMatchObject({ status: "ready", decidable: true });
    earlier.decision = "pending";
    expect(await readAcpFileReview(input)).not.toHaveProperty("decidable");
  });
  it("refuses changed text, dependencies, mixed ownership and decisions already made", async () => {
    const { input, calls, region } = review();
    const found = await readAcpFileReview(input);
    if (found.status !== "ready") throw new Error("review absent");
    const request = { ...input, decision: "revert" as const, expected: found.file };
    expect(
      await decideAcpFileReview({ ...request, expected: { ...found.file, checkpoint: "changed" } }),
    ).toEqual({ status: "refused", reason: "stale" });
    for (const change of [
      { kind: "opaque" },
      { kind: "text", decision: "keep" },
      { decision: "pending", dependsOn: [{}] },
      { dependsOn: [], owner: { kind: "manual", index: 0 } },
    ]) {
      Object.assign(region, change);
      expect(await decideAcpFileReview(request)).toMatchObject({ status: "refused" });
    }
    expect(calls.some((x) => x.method === "_review/revert")).toBe(false);
  });
  it("does not synthesize a manual checkpoint when the native process has none", async () => {
    const f = fixture();
    let requested = 0;
    expect(
      await readAcpFileReview({
        ...f.input,
        call: async () => {
          requested++;
          return { files: [], scopes: [] };
        },
      }),
    ).toEqual({ status: "refused", reason: "cold-unavailable" });
    expect(requested).toBe(1);
  });
});
