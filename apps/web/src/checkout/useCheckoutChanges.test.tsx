import type { CodeRelativePath } from "@octant/contracts";
import type { CodeCheckoutId } from "@octant/contracts/checkout-threads";
import type { ThreadId } from "@octant/contracts/thread-id";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useCheckoutChanges } from "./useCheckoutChanges";

const scope = {
  threadId: "00000000-0000-4000-8000-000000000911" as ThreadId,
  checkoutId: "00000000-0000-4000-8000-000000000912" as CodeCheckoutId,
};
const path = (value: string) => value as CodeRelativePath;

interface Asked {
  readonly operationId: string;
  readonly diffPaths?: ReadonlyArray<string>;
  readonly maxDiffBytes: number;
}

const status = [
  { path: "src/a.ts", index: " ", worktree: "M" },
  { path: "src/new.ts", index: "?", worktree: "?" },
  { path: "src/gone.ts", index: " ", worktree: "D" },
  { path: "src/moved.ts", originalPath: "src/before.ts", index: "R", worktree: "M" },
];

const patchOf = (name: string) => `diff --git a/${name} b/${name}
index 1111111..2222222 100644
--- a/${name}
+++ b/${name}
@@ -1,2 +1,3 @@
 const a = 1;
+const b = 2;
 export { a };
`;

function client(answer?: (asked: Asked) => unknown) {
  const made = new Map<string, string>();
  const executeOperation = vi.fn(async (asked: Asked) => {
    const own = answer?.(asked);
    if (own !== undefined) return own;
    made.set(asked.operationId, asked.diffPaths?.[0] ?? "none");
    return {
      kind: "git-observed",
      status,
      diff: {
        byteLength: asked.diffPaths === undefined ? 0 : 200,
        contentId: asked.diffPaths?.[0] ?? "none",
        truncated: false,
      },
    };
  });
  // As the host does it: a patch belongs to the operation that read it.
  const operationContent = vi.fn(async (thread: string, operation: string, id: string) => {
    if (thread !== scope.threadId || made.get(operation) !== id) throw new Error("401");
    return new TextEncoder().encode(patchOf(id));
  });
  return { executeOperation, operationContent } as never as Parameters<
    typeof useCheckoutChanges
  >[0] & {
    readonly executeOperation: typeof executeOperation;
    readonly operationContent: typeof operationContent;
  };
}

describe("the checkout's changed files", () => {
  it("are what the host's Git says, without those that are gone", async () => {
    const host = client();
    const { result } = renderHook(() => useCheckoutChanges(host, scope, undefined));
    await waitFor(() => expect(result.current.byPath.size).toBe(3));
    expect([...result.current.byPath]).toEqual([
      ["src/a.ts", "modified"],
      ["src/new.ts", "added"],
      ["src/moved.ts", "modified"],
    ]);
    // Marks alone need no patch.
    expect(host.executeOperation).toHaveBeenCalledTimes(1);
    expect(host.executeOperation.mock.calls[0]?.[0]).not.toHaveProperty("diffPaths");
    expect(host.operationContent).not.toHaveBeenCalled();
  });

  it("stay unmarked where the host cannot answer", async () => {
    const host = client(() => {
      throw new Error("gone");
    });
    const { result } = renderHook(() => useCheckoutChanges(host, scope, path("src/a.ts")));
    await waitFor(() => expect(host.executeOperation).toHaveBeenCalled());
    expect(result.current.byPath.size).toBe(0);
    expect(result.current.open).toBeUndefined();
  });
});

describe("the open file's changed lines", () => {
  it("come from that file's patch alone", async () => {
    const host = client();
    const { result } = renderHook(() => useCheckoutChanges(host, scope, path("src/a.ts")));
    await waitFor(() =>
      expect(result.current.open).toEqual({
        kind: "modified",
        additions: 1,
        deletions: 0,
        lines: [{ start: 2, end: 2 }],
      }),
    );
    expect(host.executeOperation.mock.lastCall?.[0].diffPaths).toEqual(["src/a.ts"]);
  });

  it("ask for a renamed file under both its names, or the patch is a whole new file", async () => {
    const host = client();
    const { result } = renderHook(() => useCheckoutChanges(host, scope, path("src/moved.ts")));
    await waitFor(() => expect(result.current.open).toBeDefined());
    expect(host.executeOperation.mock.lastCall?.[0].diffPaths).toEqual([
      "src/moved.ts",
      "src/before.ts",
    ]);
  });

  it("cost no reading for a file that is new or as it was", async () => {
    const host = client();
    const { result, rerender } = renderHook(
      (props: { readonly open: string }) => useCheckoutChanges(host, scope, path(props.open)),
      { initialProps: { open: "src/new.ts" } },
    );
    await waitFor(() => expect(result.current.open).toEqual({ kind: "added" }));
    rerender({ open: "src/untouched.ts" });
    expect(result.current.open).toBeUndefined();
    expect(host.executeOperation).toHaveBeenCalledTimes(1);
  });

  it("are left out for a patch too long to hold here, and the marks stay", async () => {
    const host = client((asked) =>
      asked.diffPaths === undefined
        ? undefined
        : {
            kind: "git-observed",
            status,
            diff: { byteLength: 9, contentId: "x", truncated: true },
          },
    );
    const { result } = renderHook(() => useCheckoutChanges(host, scope, path("src/a.ts")));
    await waitFor(() => expect(host.executeOperation).toHaveBeenCalledTimes(2));
    expect(result.current.byPath.get("src/a.ts")).toBe("modified");
    expect(result.current.open).toBeUndefined();
    expect(host.operationContent).not.toHaveBeenCalled();
  });

  it("leave the marks standing on a host that cannot be asked for one file", async () => {
    const host = client((asked) => {
      if (asked.diffPaths !== undefined) throw new Error("unknown field: diffPaths");
      return undefined;
    });
    const { result } = renderHook(() => useCheckoutChanges(host, scope, path("src/a.ts")));
    await waitFor(() => expect(host.executeOperation).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(result.current.byPath.get("src/a.ts")).toBe("modified"));
    expect(result.current.open).toBeUndefined();
  });

  it("never belong to the file that was open before", async () => {
    const first = Promise.withResolvers<Uint8Array>();
    const host = client();
    host.operationContent.mockReturnValueOnce(first.promise as never);
    const { result, rerender } = renderHook(
      (props: { readonly open: string }) => useCheckoutChanges(host, scope, path(props.open)),
      { initialProps: { open: "src/a.ts" } },
    );
    await waitFor(() => expect(host.operationContent).toHaveBeenCalledTimes(1));
    rerender({ open: "src/moved.ts" });
    expect(result.current.open).toBeUndefined();
    await waitFor(() => expect(result.current.open).toMatchObject({ kind: "modified" }));
    const shown = result.current.open;
    // The slow answer about the earlier file comes last and changes nothing.
    await act(async () => first.resolve(new TextEncoder().encode(patchOf("src/a.ts"))));
    expect(result.current.open).toBe(shown);
  });

  it("are read again when the files on disk changed", async () => {
    const host = client();
    const { result } = renderHook(() => useCheckoutChanges(host, scope, path("src/a.ts")));
    await waitFor(() => expect(result.current.open).toBeDefined());
    const before = host.executeOperation.mock.calls.length;
    act(() => result.current.refresh());
    await waitFor(() => expect(host.executeOperation.mock.calls.length).toBe(before + 1));
    expect(host.executeOperation.mock.lastCall?.[0].diffPaths).toEqual(["src/a.ts"]);
  });
});
