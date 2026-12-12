import { describe, expect, it } from "vitest";
import { decodeCodeNativeSessionId } from "@octant/contracts";
import {
  findMergedListedSession,
  listMergedNativeSessionsPage,
  type NativeSessionScanTarget,
} from "./nativeSessionMerge";

const mainTarget: NativeSessionScanTarget = {
  kind: "project-main",
  canonicalPath: "/repo",
};
const wtAlpha: NativeSessionScanTarget = {
  kind: "linked-worktree",
  canonicalPath: "/repo-wt-alpha",
  worktreeBranch: "feat/alpha",
};
const wtBeta: NativeSessionScanTarget = {
  kind: "linked-worktree",
  canonicalPath: "/repo-wt-beta",
  worktreeBranch: "feat/beta",
};

describe("merged multi-worktree native session pagination", () => {
  it("refines non-exhausted targets whose waterline is newer than the page cutoff when a driver returns short pages", async () => {
    const byPath = new Map<
      string,
      ReadonlyArray<{ readonly nativeSessionId: string; readonly lastModified: number }>
    >([
      [
        mainTarget.canonicalPath,
        Array.from({ length: 10 }, (_, index) => ({
          nativeSessionId: `main-${String(index).padStart(2, "0")}`,
          lastModified: 100 - index,
        })),
      ],
      [
        wtAlpha.canonicalPath,
        [
          { nativeSessionId: "alpha-01", lastModified: 1_000 },
          { nativeSessionId: "alpha-02", lastModified: 999 },
          { nativeSessionId: "alpha-03", lastModified: 998 },
          { nativeSessionId: "alpha-04", lastModified: 997 },
        ],
      ],
    ]);

    const page = await listMergedNativeSessionsPage({
      targets: [mainTarget, wtAlpha],
      pageSize: 6,
      listTarget: async (target, before) => {
        const all = byPath.get(target.canonicalPath) ?? [];
        const after = all.filter(
          (entry) =>
            before === undefined ||
            entry.lastModified < before.lastModified ||
            (entry.lastModified === before.lastModified &&
              entry.nativeSessionId > before.nativeSessionId),
        );
        // Simulate a driver returning at most 2 items per call for wtAlpha.
        const cap = target.canonicalPath === wtAlpha.canonicalPath ? 2 : 10;
        return {
          status: "ok",
          page: { sessions: after.slice(0, cap), more: after.length > cap },
        };
      },
    });

    expect(page.status).toBe("ok");
    if (page.status !== "ok") return;
    expect(page.more).toBe(true);
    expect(page.sessions.map((entry) => entry.session.nativeSessionId)).toEqual([
      "alpha-01",
      "alpha-02",
      "alpha-03",
      "alpha-04",
      "main-00",
      "main-01",
    ]);
  });

  it("stops and reports unreached instead of looping when a multi-worktree driver ignores the before cursor", async () => {
    const page = await listMergedNativeSessionsPage({
      targets: [mainTarget, wtAlpha],
      pageSize: 4,
      listTarget: async (target) =>
        target.kind === "project-main"
          ? {
              status: "ok",
              page: {
                sessions: [{ nativeSessionId: "m-1", lastModified: 10 }],
                more: false,
              },
            }
          : {
              status: "ok",
              page: {
                sessions: [{ nativeSessionId: "stuck-1", lastModified: 500 }],
                more: true,
              },
            },
    });

    expect(page).toEqual({ status: "unreached" });
  });

  it("uses the hint fast path when only the Project's main folder is scanned", async () => {
    const calls: string[] = [];
    const found = await findMergedListedSession({
      targets: [mainTarget],
      nativeSessionId: "main-target",
      hint: {
        lastModified: 500,
        nativeSessionId: decodeCodeNativeSessionId("prev-session"),
      },
      pageSize: 10,
      listTarget: async (target, before) => {
        calls.push(`${target.canonicalPath}@${String(before?.lastModified ?? "start")}`);
        return {
          status: "ok",
          page: {
            sessions: [{ nativeSessionId: "main-target", lastModified: 400, title: "Main work" }],
            more: false,
          },
        };
      },
    });

    expect(found).toEqual({
      status: "listed",
      title: "Main work",
      target: mainTarget,
    });
    expect(calls).toEqual(["/repo@500"]);
  });

  it("never resurfaces a losing duplicate session on later pages or lets a hint select the losing worktree", async () => {
    const byPath = new Map<
      string,
      ReadonlyArray<{
        readonly nativeSessionId: string;
        readonly lastModified: number;
        readonly title?: string;
      }>
    >([
      [
        mainTarget.canonicalPath,
        [
          { nativeSessionId: "shared", lastModified: 500, title: "Main copy" },
          { nativeSessionId: "mid-1", lastModified: 400, title: "Mid 1" },
          { nativeSessionId: "mid-2", lastModified: 300, title: "Mid 2" },
          { nativeSessionId: "main-older", lastModified: 150, title: "Main older copy" },
        ],
      ],
      [
        wtAlpha.canonicalPath,
        [
          { nativeSessionId: "main-older", lastModified: 450, title: "Worktree newer copy" },
          { nativeSessionId: "shared", lastModified: 100, title: "Worktree losing copy" },
          { nativeSessionId: "alpha-only", lastModified: 50, title: "Alpha only" },
        ],
      ],
    ]);

    const listTarget = async (
      target: NativeSessionScanTarget,
      before: { readonly lastModified: number; readonly nativeSessionId: string } | undefined,
    ) => {
      const all = byPath.get(target.canonicalPath) ?? [];
      const after = all.filter(
        (entry) =>
          before === undefined ||
          entry.lastModified < before.lastModified ||
          (entry.lastModified === before.lastModified &&
            entry.nativeSessionId > before.nativeSessionId),
      );
      return {
        status: "ok" as const,
        page: { sessions: after.slice(0, 2), more: after.length > 2 },
      };
    };

    const page1 = await listMergedNativeSessionsPage({
      targets: [mainTarget, wtAlpha],
      pageSize: 3,
      listTarget,
    });
    expect(page1.status).toBe("ok");
    if (page1.status !== "ok") return;
    expect(page1.more).toBe(true);
    expect(
      page1.sessions.map((entry) => ({
        id: entry.session.nativeSessionId,
        target: entry.target.canonicalPath,
      })),
    ).toEqual([
      { id: "shared", target: "/repo" },
      { id: "mid-1", target: "/repo" },
      { id: "mid-2", target: "/repo" },
    ]);

    const last1 = page1.sessions.at(-1)?.session;
    expect(last1).toBeDefined();
    if (last1 === undefined) return;
    const page2 = await listMergedNativeSessionsPage({
      targets: [mainTarget, wtAlpha],
      before: { lastModified: last1.lastModified, nativeSessionId: last1.nativeSessionId },
      pageSize: 3,
      listTarget,
    });
    expect(page2.status).toBe("ok");
    if (page2.status !== "ok") return;
    expect(page2.more).toBe(false);
    expect(
      page2.sessions.map((entry) => ({
        id: entry.session.nativeSessionId,
        target: entry.target.canonicalPath,
      })),
    ).toEqual([
      { id: "main-older", target: "/repo" },
      { id: "alpha-only", target: "/repo-wt-alpha" },
    ]);

    // A later-page hint pointing past `shared@500` must still resolve `shared`
    // to its authoritative main-folder target, never the losing linked worktree.
    const foundShared = await findMergedListedSession({
      targets: [mainTarget, wtAlpha],
      nativeSessionId: "shared",
      hint: {
        lastModified: 200,
        nativeSessionId: decodeCodeNativeSessionId("mid-2"),
      },
      pageSize: 3,
      listTarget,
    });
    expect(foundShared).toEqual({
      status: "listed",
      title: "Main copy",
      target: mainTarget,
    });

    const foundAlpha = await findMergedListedSession({
      targets: [mainTarget, wtAlpha, wtBeta],
      nativeSessionId: "alpha-only",
      listTarget,
    });
    expect(foundAlpha).toEqual({
      status: "listed",
      title: "Alpha only",
      target: wtAlpha,
    });
  });
});
