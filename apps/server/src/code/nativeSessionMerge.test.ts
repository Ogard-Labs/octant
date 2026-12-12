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

  it("finds a session in a linked worktree via hint first and returns its authoritative server target", async () => {
    const calls: string[] = [];
    const found = await findMergedListedSession({
      targets: [mainTarget, wtAlpha, wtBeta],
      nativeSessionId: "beta-target",
      hint: {
        lastModified: 500,
        nativeSessionId: decodeCodeNativeSessionId("prev-session"),
      },
      pageSize: 10,
      listTarget: async (target, before) => {
        calls.push(`${target.canonicalPath}@${String(before?.lastModified ?? "start")}`);
        if (target.canonicalPath === wtBeta.canonicalPath) {
          return {
            status: "ok",
            page: {
              sessions: [{ nativeSessionId: "beta-target", lastModified: 400, title: "Beta work" }],
              more: false,
            },
          };
        }
        return { status: "ok", page: { sessions: [], more: false } };
      },
    });

    expect(found).toEqual({
      status: "listed",
      title: "Beta work",
      target: wtBeta,
    });
    expect(calls).toEqual(["/repo@500", "/repo-wt-alpha@500", "/repo-wt-beta@500"]);
  });
});
