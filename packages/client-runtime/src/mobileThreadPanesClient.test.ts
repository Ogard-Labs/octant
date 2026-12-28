import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  loadMobileCheckoutEnvironment,
  loadMobileContextMeter,
  loadMobileLocalServers,
  loadMobileWorkingTreeFileDiff,
  loadMobileWorkingTreeReview,
  MOBILE_REVIEW_DIFF_BYTES,
  parseMobileUnifiedDiff,
} from "./mobileThreadPanesClient";

const threadId = "84000000-0000-4000-8000-000000000001";
const checkoutId = "85000000-0000-4000-8000-000000000001";
const projectId = "20000000-0000-4000-8000-000000000002";
const contentId = "86000000-0000-4000-8000-000000000001";

const DIFF = [
  "diff --git a/src/app.ts b/src/app.ts",
  "index 1111111..2222222 100644",
  "--- a/src/app.ts",
  "+++ b/src/app.ts",
  "@@ -1,3 +1,3 @@",
  " import { start } from './start';",
  "-start(false);",
  "+start(true);",
  "+// ready",
  "diff --git a/logo.png b/logo.png",
  "Binary files a/logo.png and b/logo.png differ",
].join("\n");

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function transportAnswering(
  answer: (request: { readonly path: string; readonly body?: string }) => Response,
): MobileRemoteTransport {
  return {
    hostId: "host-1",
    authenticatedFetch: (async (request: { path: string; body?: string }) =>
      answer(request)) as MobileRemoteTransport["authenticatedFetch"],
  };
}

/** Answers an `observe-git` and its operation-scoped evidence read. */
function observingTransport(
  status: ReadonlyArray<{
    readonly path: string;
    readonly originalPath?: string;
    readonly index: string;
    readonly worktree: string;
  }>,
  truncated: boolean,
  text = DIFF,
): MobileRemoteTransport {
  const digest = createHash("sha256").update(text).digest("hex");
  const byteLength = Buffer.byteLength(text);
  let operationId: string | undefined;
  return transportAnswering(({ path, body }) => {
    const sent = JSON.parse(body ?? "{}") as {
      readonly operationId?: string;
      readonly gitOperationId?: string;
      readonly items?: ReadonlyArray<{ readonly operationId: string }>;
    };
    if (path === "/api/code/evidence/batch") {
      return jsonResponse({
        threadId,
        items: [{ operationId: sent.items?.[0]?.operationId, contentId, text }],
      });
    }
    if (path === `/api/code/threads/${threadId}/operations/${operationId}/evidence/${contentId}`) {
      return new Response(text, {
        headers: {
          "content-type": "application/octet-stream",
          "x-octant-content-length": String(byteLength),
          "x-octant-content-digest": digest,
        },
      });
    }
    operationId = sent.operationId;
    return jsonResponse({
      kind: "git-observed",
      operationId: sent.operationId,
      gitOperationId: sent.gitOperationId,
      head: { kind: "branch", name: "feature/panes", oid: "b".repeat(40) },
      stateToken: "a".repeat(64),
      status,
      changedPaths: [
        ...new Set(
          status.flatMap((entry) =>
            entry.originalPath === undefined ? [entry.path] : [entry.path, entry.originalPath],
          ),
        ),
      ],
      diff: { contentId, digest, byteLength, truncated },
      remotes: [],
      upstream: null,
      worktrees: [],
    });
  });
}

describe("phone thread panes", () => {
  it("counts each file's added and removed lines without reading headers as changes", () => {
    const files = parseMobileUnifiedDiff(DIFF);
    expect(files.map((file) => [file.path, file.additions, file.deletions, file.binary])).toEqual([
      ["src/app.ts", 2, 1, false],
      ["logo.png", 0, 0, true],
    ]);
    expect(files[0]?.lines.map((line) => line.kind)).toEqual([
      "hunk",
      "context",
      "removed",
      "added",
      "added",
    ]);
  });

  it("decodes tab-delimited space paths, quoted Git paths, and final-newline markers", () => {
    const specialDiff = [
      "diff --git a/docs/Getting Started.md b/docs/Getting Started.md",
      "index 1111111..2222222 100644",
      "--- a/docs/Getting Started.md\t",
      "+++ b/docs/Getting Started.md\t",
      "@@ -1,1 +1,1 @@",
      "-old",
      "\\ No newline at end of file",
      "+old",
      'diff --git "a/notes/caf\\303\\251.txt" "b/notes/caf\\303\\251.txt"',
      "index 1111111..2222222 100644",
      '--- "a/notes/caf\\303\\251.txt"',
      '+++ "b/notes/caf\\303\\251.txt"',
      "@@ -1,1 +1,2 @@",
      " hello",
      "+world",
    ].join("\n");
    const files = parseMobileUnifiedDiff(specialDiff);
    expect(files.map((file) => file.path)).toEqual(["docs/Getting Started.md", "notes/café.txt"]);
    expect(files[0]?.lines).toEqual([
      { kind: "hunk", text: "@@ -1,1 +1,1 @@" },
      { kind: "removed", text: "-old" },
      { kind: "meta", text: "\\ No newline at end of file" },
      { kind: "added", text: "+old" },
    ]);
  });

  it("distinguishes mode-only, empty-file, and truncated text patches from real binary patches", () => {
    const metadataAndBinary = [
      "diff --git a/scripts/run.sh b/scripts/run.sh",
      "old mode 100644",
      "new mode 100755",
      "diff --git a/empty.txt b/empty.txt",
      "new file mode 100644",
      "index 0000000..e69de29",
      "diff --git a/removed-empty.txt b/removed-empty.txt",
      "deleted file mode 100644",
      "index e69de29..0000000",
      "diff --git a/assets/icon.png b/assets/icon.png",
      "Binary files a/assets/icon.png and b/assets/icon.png differ",
      "diff --git a/src/truncated.ts b/src/truncated.ts",
      "index 1111111..2222222 100644",
      "diff --git a/src/truncated-new.ts b/src/truncated-new.ts",
      "new file mode 100644",
      "diff --git a/src/truncated-deleted.ts b/src/truncated-deleted.ts",
      "deleted file mode 100644",
    ].join("\n");
    const files = parseMobileUnifiedDiff(metadataAndBinary);
    expect(files.map((file) => [file.path, file.binary, file.lines])).toEqual([
      ["scripts/run.sh", false, [{ kind: "meta", text: "Mode changed: 100644 → 100755" }]],
      ["empty.txt", false, [{ kind: "meta", text: "Empty file added" }]],
      ["removed-empty.txt", false, [{ kind: "meta", text: "Empty file deleted" }]],
      ["assets/icon.png", true, []],
      ["src/truncated.ts", false, []],
      ["src/truncated-new.ts", false, []],
      ["src/truncated-deleted.ts", false, []],
    ]);
  });

  it("reads uncommitted changes by observing Git and resolving the diff it handed back", async () => {
    const paths: string[] = [];
    const transport = transportAnswering(({ path, body }) => {
      paths.push(path);
      const sent = JSON.parse(body ?? "{}") as {
        readonly kind?: string;
        readonly operationId?: string;
        readonly gitOperationId?: string;
      };
      if (path === "/api/code/commands") {
        expect(sent.kind).toBe("observe-git");
        return jsonResponse({
          kind: "git-observed",
          operationId: sent.operationId,
          gitOperationId: sent.gitOperationId,
          head: { kind: "branch", name: "feature/panes", oid: "b".repeat(40) },
          stateToken: "a".repeat(64),
          status: [{ path: "src/app.ts", index: " ", worktree: "M" }],
          changedPaths: ["src/app.ts"],
          diff: { contentId, digest: "d".repeat(64), byteLength: DIFF.length, truncated: false },
          remotes: [],
          upstream: null,
          worktrees: [],
        });
      }
      const asked = JSON.parse(body ?? "{}") as {
        readonly items: ReadonlyArray<{ readonly operationId: string }>;
      };
      return jsonResponse({
        threadId,
        items: [{ operationId: asked.items[0]?.operationId, contentId, text: DIFF }],
      });
    });

    const read = await loadMobileWorkingTreeReview(transport, { threadId, checkoutId });

    expect(paths).toEqual(["/api/code/commands", "/api/code/evidence/batch"]);
    expect(read).toMatchObject({
      status: "ready",
      value: { branch: "feature/panes", truncated: false },
    });
    expect(read.status === "ready" ? read.value.files.length : 0).toBe(2);
  });

  it("lists new untracked files Git reports even when the diff is empty", async () => {
    const transport = transportAnswering(({ body }) => {
      const sent = JSON.parse(body ?? "{}") as {
        readonly operationId?: string;
        readonly gitOperationId?: string;
      };
      return jsonResponse({
        kind: "git-observed",
        operationId: sent.operationId,
        gitOperationId: sent.gitOperationId,
        head: { kind: "branch", name: "feature/panes", oid: "b".repeat(40) },
        stateToken: "a".repeat(64),
        status: [{ path: "src/new.ts", index: "?", worktree: "?" }],
        changedPaths: ["src/new.ts"],
        diff: { contentId, digest: "d".repeat(64), byteLength: 0, truncated: false },
        remotes: [],
        upstream: null,
        worktrees: [],
      });
    });

    const read = await loadMobileWorkingTreeReview(transport, { threadId, checkoutId });

    expect(read.status === "ready" ? read.value.files : []).toEqual([
      expect.objectContaining({ path: "src/new.ts", withoutDiff: true }),
    ]);
  });

  it("requests only cut or missing tracked patches on demand, with both paths for a rename", async () => {
    const status = [
      { path: "src/app.ts", index: " ", worktree: "M" },
      { path: "cut.ts", index: "M", worktree: " " },
      { path: "moved.ts", originalPath: "old.ts", index: "R", worktree: " " },
      { path: "new.ts", index: "?", worktree: "?" },
    ];
    const cut = "diff --git a/cut.ts b/cut.ts\n@@ -1 +1 @@\n-a\n+part";
    const renamed = "diff --git a/old.ts b/moved.ts\nrename from old.ts\nrename to moved.ts\n";
    const initial = observingTransport(status, true, DIFF + "\n" + cut);
    const request = vi.spyOn(initial, "authenticatedFetch");
    const scope = { threadId, checkoutId };
    const review = await loadMobileWorkingTreeReview(initial, scope);
    if (review.status !== "ready") throw new Error(review.message);
    expect(request).toHaveBeenCalledTimes(2);
    expect(review.value.files.map((file) => [file.path, file.pendingDiffPaths])).toEqual([
      ["src/app.ts", undefined],
      ["logo.png", undefined],
      ["cut.ts", ["cut.ts"]],
      ["moved.ts", ["old.ts", "moved.ts"]],
      ["new.ts", undefined],
    ]);
    for (const file of review.value.files) {
      if (!file.pendingDiffPaths) continue;
      const transport = observingTransport(
        status,
        false,
        file.path === "cut.ts" ? cut + " two\n" : renamed,
      );
      const fetch = vi.spyOn(transport, "authenticatedFetch");
      const read = await loadMobileWorkingTreeFileDiff(transport, scope, file.pendingDiffPaths);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(JSON.parse(String(fetch.mock.calls[0]?.[0].body))).toMatchObject({
        kind: "observe-git",
        ...scope,
        maxDiffBytes: 262_144,
        diffPaths: file.pendingDiffPaths,
      });
      expect(fetch.mock.calls[1]?.[0].path).toBe("/api/code/evidence/batch");
      expect(read).toMatchObject({
        status: "ready",
        value: {
          file: {
            path: file.path,
            lines: expect.arrayContaining([
              expect.objectContaining({
                text: file.path === "cut.ts" ? "+part two" : "Renamed from old.ts",
              }),
            ]),
          },
          truncated: false,
        },
      });
    }
  });

  it("does not invent a path or re-read a complete file when the next header is cut", async () => {
    const status = ["first", "second"].map((path) => ({ path, index: "M", worktree: " " }));
    const first = "diff --git a/first b/first\n@@ -1 +1 @@\n-a\n+b\n";
    for (const tail of [
      "dif",
      "diff --git a/second b/sec",
      "diff --git a/second b/second\n--- a/second\n+++ b/sec",
    ]) {
      const read = await loadMobileWorkingTreeReview(
        observingTransport(status, true, first + tail),
        { threadId, checkoutId },
      );
      if (read.status !== "ready") throw new Error(read.message);
      expect(read.value.files.map((file) => [file.path, file.pendingDiffPaths])).toEqual([
        ["first", undefined],
        ["second", ["second"]],
      ]);
    }
  });

  it("uses status when a cut rename header does not yet disambiguate names with spaces", async () => {
    const status = [
      { path: "first", index: "M", worktree: " " },
      { path: "new name", originalPath: "old name", index: "R", worktree: " " },
    ];
    const text =
      "diff --git a/first b/first\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/old name b/new name\nsimilarity index 100%\nrename from old n";
    const read = await loadMobileWorkingTreeReview(observingTransport(status, true, text), {
      threadId,
      checkoutId,
    });
    if (read.status !== "ready") throw new Error(read.message);
    expect(read.value.files.map((file) => [file.path, file.pendingDiffPaths])).toEqual([
      ["first", undefined],
      ["new name", ["old name", "new name"]],
    ]);
  });

  it("reads the bounded 256 KiB of a larger file as verified evidence and marks the cut", async () => {
    const text = "diff --git a/big b/big\n@@ -1 +1 @@\n-a\n+".padEnd(MOBILE_REVIEW_DIFF_BYTES, "b");
    const transport = observingTransport([{ path: "big", index: "M", worktree: " " }], true, text);
    const fetch = vi.spyOn(transport, "authenticatedFetch");
    const scope = { threadId, checkoutId };
    const review = await loadMobileWorkingTreeReview(transport, scope);
    expect(review).toMatchObject({
      status: "ready",
      value: { files: [{ pendingDiffPaths: ["big"] }] },
    });
    const read = await loadMobileWorkingTreeFileDiff(transport, scope, ["big"]);
    if (read.status !== "ready") throw new Error("Missing patch");
    expect(read.value.truncated).toBe(true);
    expect(read.value.file.lines.at(-1)?.text).toBe(text.slice(text.lastIndexOf("+")));
    expect(fetch.mock.calls.map(([request]) => request.method)).toEqual([
      "POST",
      "GET",
      "POST",
      "GET",
    ]);
  });

  it("reads just the new path if the deleted side of a rewritten rename uses the whole patch", async () => {
    const status = [{ path: "z.txt", originalPath: "a.txt", index: "R", worktree: "M" }];
    const deletion = observingTransport(
      status,
      true,
      "diff --git a/a.txt b/a.txt\ndeleted file mode 100644\n--- a/a.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-removed",
    );
    const addition = observingTransport(
      status,
      false,
      "diff --git a/z.txt b/z.txt\nnew file mode 100644\n--- /dev/null\n+++ b/z.txt\n@@ -0,0 +1 @@\n+rewritten\n",
    );
    const paths: string[][] = [];
    let current = deletion;
    const transport: MobileRemoteTransport = {
      ...deletion,
      authenticatedFetch: async (request) => {
        if (request.path === "/api/code/commands") {
          const { diffPaths } = JSON.parse(String(request.body)) as { diffPaths: string[] };
          paths.push(diffPaths);
          current = diffPaths.length === 1 ? addition : deletion;
        }
        return current.authenticatedFetch(request);
      },
    };
    const read = await loadMobileWorkingTreeFileDiff(transport, { threadId, checkoutId }, [
      "a.txt",
      "z.txt",
    ]);
    expect(read).toMatchObject({
      status: "ready",
      value: { file: { path: "z.txt", additions: 1 }, truncated: false },
    });
    expect(paths).toEqual([["a.txt", "z.txt"], ["z.txt"]]);
  });

  it("reports an older computer only for a refused filter and never returns a different patch", async () => {
    const scope = { threadId, checkoutId };
    const old = transportAnswering(() =>
      jsonResponse({ message: "Thread command is invalid." }, 400),
    );
    const fetch = vi.spyOn(old, "authenticatedFetch");
    expect(await loadMobileWorkingTreeFileDiff(old, scope, ["later"])).toEqual({
      status: "update-required",
    });
    expect(fetch).toHaveBeenCalledOnce();
    const forbidden = transportAnswering(() => jsonResponse({}, 403));
    expect(await loadMobileWorkingTreeFileDiff(forbidden, scope, ["later"])).toMatchObject({
      status: "refused",
    });
    expect(
      await loadMobileWorkingTreeFileDiff(observingTransport([], false), scope, [
        "src/app.ts",
        "later",
      ]),
    ).toMatchObject({ status: "unavailable" });
  });

  it("a tracked file after the cut is not called a new file", async () => {
    const transport = observingTransport(
      [
        { path: "src/app.ts", index: " ", worktree: "M" },
        { path: "src/gone.ts", index: " ", worktree: "D" },
        { path: "src/later.ts", index: "M", worktree: " " },
      ],
      true,
    );

    const read = await loadMobileWorkingTreeReview(transport, { threadId, checkoutId });

    const files = read.status === "ready" ? read.value.files : [];
    expect(files.map((file) => file.path)).toEqual(
      expect.arrayContaining(["src/gone.ts", "src/later.ts"]),
    );
    expect(files.filter((file) => file.withoutDiff === true)).toEqual([]);
  });

  it("lists a renamed file once when the cut left it out of the diff", async () => {
    const transport = observingTransport(
      [
        { path: "src/app.ts", index: " ", worktree: "M" },
        { path: "src/moved.ts", originalPath: "src/old.ts", index: "R", worktree: " " },
      ],
      true,
    );

    const read = await loadMobileWorkingTreeReview(transport, { threadId, checkoutId });

    const files = read.status === "ready" ? read.value.files : [];
    expect(files.map((file) => file.path)).toEqual(["src/app.ts", "logo.png", "src/moved.ts"]);
    expect(files.filter((file) => file.withoutDiff === true)).toEqual([]);
  });

  it("keeps a new file made where a renamed file used to be", async () => {
    const transport = observingTransport(
      [
        { path: "src/app.ts", originalPath: "src/main.ts", index: "R", worktree: " " },
        { path: "src/main.ts", index: "?", worktree: "?" },
      ],
      false,
    );

    const read = await loadMobileWorkingTreeReview(transport, { threadId, checkoutId });

    const files = read.status === "ready" ? read.value.files : [];
    expect(files.map((file) => file.path)).toEqual(["src/app.ts", "logo.png", "src/main.ts"]);
    expect(files.filter((file) => file.withoutDiff === true).map((file) => file.path)).toEqual([
      "src/main.ts",
    ]);
  });

  it("an untracked file is still called a new file", async () => {
    const transport = observingTransport(
      [
        { path: "src/app.ts", index: " ", worktree: "M" },
        { path: "src/later.ts", index: " ", worktree: "M" },
        { path: "src/new.ts", index: "?", worktree: "?" },
      ],
      true,
    );

    const read = await loadMobileWorkingTreeReview(transport, { threadId, checkoutId });

    const files = read.status === "ready" ? read.value.files : [];
    expect(files.filter((file) => file.withoutDiff === true).map((file) => file.path)).toEqual([
      "src/new.ts",
    ]);
  });

  it("lists a renamed file once when the diff holds it under its new name", async () => {
    const transport = observingTransport(
      [{ path: "src/app.ts", originalPath: "src/main.ts", index: "R", worktree: "M" }],
      true,
    );

    const read = await loadMobileWorkingTreeReview(transport, { threadId, checkoutId });

    expect(read.status === "ready" ? read.value.files.map((file) => file.path) : []).toEqual([
      "src/app.ts",
      "logo.png",
    ]);
  });

  it("says the host refused a read instead of failing when a paired device may not have it", async () => {
    const read = await loadMobileCheckoutEnvironment(
      transportAnswering(() => jsonResponse({ category: "unauthorized" }, 403)),
      { threadId, projectId },
    );
    expect(read).toEqual({
      status: "refused",
      message:
        "The environment could not be read. This host does not share it with paired devices.",
    });
  });

  it("shows a local-server refusal in the host's own words", async () => {
    const transport = transportAnswering(({ body }) => {
      const sent = JSON.parse(body ?? "{}") as { readonly requestId?: string };
      return jsonResponse({
        kind: "local-server-rejected",
        requestId: sent.requestId,
        failure: { category: "unauthorized", message: "Local servers stay on the host." },
      });
    });
    await expect(loadMobileLocalServers(transport, { threadId, projectId })).resolves.toEqual({
      status: "refused",
      message: "Local servers stay on the host.",
    });
  });

  it("takes a checkout thread's context fill from the newest turn that reported one", async () => {
    const turn = (operationId: string, usage?: Record<string, number>) => ({
      operationId,
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      sessionId: "87000000-0000-4000-8000-000000000001",
      prompt: { contentId, digest: "d".repeat(64), byteLength: 4 },
      assistant: [],
      status: "completed",
      startedAt: "2026-11-14T09:00:00.000Z",
      updatedAt: "2026-11-14T09:01:00.000Z",
      ...(usage === undefined ? {} : { usage }),
    });
    const transport = transportAnswering(() =>
      jsonResponse({
        version: 1,
        threadId,
        turns: [
          turn("88000000-0000-4000-8000-000000000001", {
            inputTokens: 10,
            outputTokens: 2,
            contextWindow: 200_000,
            contextTokens: 41_000,
          }),
          turn("88000000-0000-4000-8000-000000000002"),
        ],
        hasEarlier: false,
        hasLater: false,
      }),
    );
    await expect(loadMobileContextMeter(transport, { mode: "code", threadId })).resolves.toEqual({
      status: "ready",
      value: {
        kind: "measured",
        usedTokens: 41_000,
        windowTokens: 200_000,
        source: "provider-reported",
      },
    });
  });
});
