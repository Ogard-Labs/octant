import {
  decodeWorkspaceOperation,
  decodeWorkspaceTab,
  type WindowWorkspace,
} from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { applyWorkspaceOperation } from "@octant/domain/shell-policy";
import { describe, expect, it } from "vitest";
import { folderlessShellBootstrap } from "../App.test-fixtures";
import { rememberWorkspaceContent, settleThreadPreview } from "./workspaceContentTabs";
import { encodeWorkspaceContent, decodeWorkspaceContent } from "./workspaceContentPersistence";

const THREADS = [
  "00000000-0000-4000-8000-000000000901",
  "00000000-0000-4000-8000-000000000902",
  "00000000-0000-4000-8000-000000000903",
] as const;

function open(workspace: WindowWorkspace, index: number): WindowWorkspace {
  const layout = workspace.layouts[THREAD_ROUTE.text];
  if (layout.kind !== "pane") throw new Error("Expected one folderless pane.");
  return applyWorkspaceOperation(
    workspace,
    decodeWorkspaceOperation({
      kind: "open-surface",
      mode: THREAD_ROUTE.text,
      paneId: String(layout.paneId),
      surface: {
        kind: "thread",
        id: `00000000-0000-4000-8000-00000000091${String(index)}`,
        threadId: THREADS[index],
        mode: THREAD_ROUTE.text,
        title: `Thread ${String(index)}`,
      },
    }),
  );
}

/** Opens threads in order, each through `rememberWorkspaceContent`, and returns the tab titles. */
function tabsAfter(opens: ReadonlyArray<number>) {
  let workspace = folderlessShellBootstrap().workspace;
  let tabs: ReturnType<typeof rememberWorkspaceContent> = new Map();
  for (const index of opens) {
    const next = open(workspace, index);
    tabs = rememberWorkspaceContent(tabs, workspace, next);
    workspace = next;
  }
  return [...tabs.values()].flat().map((tab) => tab.title);
}

describe("what a pane keeps in its row", () => {
  it("upgrades old kept tabs without adopting a different pane's authority", () => {
    const workspace = open(folderlessShellBootstrap().workspace, 0);
    const pane = workspace.layouts[THREAD_ROUTE.text];
    if (pane.kind !== "pane") throw new Error("Expected one pane");
    const saved = (kind: string) =>
      JSON.stringify({
        version: 1,
        contexts: workspace.contextByMode,
        panes: [
          { paneId: pane.paneId, mode: THREAD_ROUTE.text, tabs: [{ ...pane.surface, kind }] },
        ],
      });
    const upgraded = decodeWorkspaceContent(saved("chat-thread"), workspace);
    expect(upgraded.get(pane.paneId)).toEqual([pane.surface]);
    const rewritten = encodeWorkspaceContent(workspace, upgraded, new Set());
    expect(JSON.parse(rewritten)).toMatchObject({
      version: 2,
      panes: expect.arrayContaining([
        expect.objectContaining({
          tabs: [expect.objectContaining({ kind: "thread", threadId: THREADS[0] })],
        }),
      ]),
    });
    expect(decodeWorkspaceContent(rewritten, workspace).get(pane.paneId)).toEqual([pane.surface]);
    expect(decodeWorkspaceContent(saved("work-thread"), workspace).size).toBe(0);
  });

  it.each([
    ["work-thread", THREAD_ROUTE.folder],
    ["code-overview", THREAD_ROUTE.checkout],
  ] as const)("restores a saved %s tab as a thread in the same pane", (kind, mode) => {
    const workspace = folderlessShellBootstrap().workspace;
    const pane = workspace.layouts[mode];
    if (pane.kind !== "pane") throw new Error("Expected one pane");
    const tab = { kind, mode, id: THREADS[0], title: "Budget", threadId: THREADS[1] };
    const saved = JSON.stringify({
      version: 1,
      contexts: workspace.contextByMode,
      panes: [{ paneId: pane.paneId, mode, tabs: [tab] }],
    });
    const restored = decodeWorkspaceContent(saved, workspace);
    expect(restored.get(pane.paneId)).toEqual([{ ...tab, kind: "thread" }]);
    const current = encodeWorkspaceContent(workspace, restored, new Set());
    expect(current).not.toContain(kind);
    expect(decodeWorkspaceContent(current, workspace).get(pane.paneId)).toEqual(
      restored.get(pane.paneId),
    );
  });

  it("upgrades one saved preview reference without replacing a conflicting checkout", () => {
    const workspace = folderlessShellBootstrap().workspace;
    const mode = THREAD_ROUTE.checkout;
    const pane = workspace.layouts[mode];
    if (pane.kind !== "pane") throw new Error("Expected one pane");
    const preview = {
      kind: "preview",
      mode,
      id: THREADS[0],
      title: "report.pdf",
      targetId: "11111111-2222-4333-8444-555555555555",
      projectId: "00000000-0000-4000-8000-000000000899",
      hostId: "22222222-3333-4444-8555-666666666666",
      targetKind: "file",
      opaqueRef: "opaque-token",
      displayName: "report.pdf",
    };
    const saved = (keys: object, version = 1) =>
      JSON.stringify({
        version,
        contexts: workspace.contextByMode,
        panes: [{ paneId: pane.paneId, mode, tabs: [{ ...preview, ...keys }] }],
      });
    const old = { boundCodeThreadId: THREADS[1] };
    const restored = decodeWorkspaceContent(saved(old), workspace);
    expect(restored.get(pane.paneId)).toEqual([{ ...preview, checkoutThreadId: THREADS[1] }]);
    const current = encodeWorkspaceContent(workspace, restored, new Set());
    expect(current).not.toContain("boundCodeThreadId");
    expect(decodeWorkspaceContent(current, workspace).get(pane.paneId)).toEqual(
      restored.get(pane.paneId),
    );
    expect(
      decodeWorkspaceContent(saved({ ...old, checkoutThreadId: THREADS[2] }), workspace).size,
    ).toBe(0);
    expect(decodeWorkspaceContent(saved(old, 2), workspace).size).toBe(0);
  });

  it("restores a kept reference only in the same authority context and omits a temporary preview", () => {
    const first = open(folderlessShellBootstrap().workspace, 0);
    const second = open(first, 1);
    const tabs = rememberWorkspaceContent(
      rememberWorkspaceContent(new Map(), first, first),
      first,
      second,
    );
    const kept = encodeWorkspaceContent(second, tabs, new Set());
    expect(
      [...decodeWorkspaceContent(kept, second).values()].flat().map((tab) => tab.title),
    ).toEqual(["Thread 1"]);
    const previewed = encodeWorkspaceContent(second, tabs, new Set([THREADS[1]]));
    expect([...decodeWorkspaceContent(previewed, second).values()].flat()).toEqual([]);
    const moved = {
      ...second,
      contextByMode: {
        ...second.contextByMode,
        [THREAD_ROUTE.text]: {
          ...second.contextByMode[THREAD_ROUTE.text],
          boundRoot: "/another/root",
        },
      },
    };
    expect([...decodeWorkspaceContent(kept, moved).values()].flat()).toEqual([]);
    expect([...decodeWorkspaceContent("invalid", second).values()]).toEqual([]);
    expect(
      [
        ...decodeWorkspaceContent(
          encodeWorkspaceContent(second, new Map(), new Set()),
          second,
        ).values(),
      ].flat(),
    ).toEqual([]);
    expect(second.layouts[THREAD_ROUTE.text]).toEqual(open(first, 1).layouts[THREAD_ROUTE.text]);
  });

  it("keeps one conversation: the thread the pane shows and no other", () => {
    expect(tabsAfter([0, 1, 2])).toEqual(["Thread 2"]);
    expect(tabsAfter([0, 1, 0])).toEqual(["Thread 0"]);
  });

  it("keeps the conversation in the row when a canvas opens over it", () => {
    const first = open(folderlessShellBootstrap().workspace, 0);
    const pane = first.layouts[THREAD_ROUTE.text];
    if (pane.kind !== "pane") throw new Error("Expected one folderless pane.");
    const withCanvas = applyWorkspaceOperation(
      first,
      decodeWorkspaceOperation({
        kind: "open-surface",
        mode: THREAD_ROUTE.text,
        paneId: String(pane.paneId),
        surface: {
          kind: "canvas",
          id: "00000000-0000-4000-8000-000000000930",
          mode: THREAD_ROUTE.text,
          title: "Plan",
          canvasId: "00000000-0000-4000-8000-000000000931",
          projectId: null,
        },
      }),
    );
    const row = rememberWorkspaceContent(
      rememberWorkspaceContent(new Map(), first, first),
      first,
      withCanvas,
    );
    expect([...row.values()].flat().map((tab) => tab.title)).toEqual(["Thread 0", "Plan"]);
  });

  it("keeps the conversation in the row when a pull request the thread worked on opens over it", () => {
    const base = folderlessShellBootstrap().workspace;
    const checkoutPane = base.layouts[THREAD_ROUTE.checkout];
    if (checkoutPane.kind !== "pane") throw new Error("Expected one checkout pane.");
    const threadId = "00000000-0000-4000-8000-000000000940";
    const surface = (kind: "thread" | "code-pr", id: string, title: string) =>
      decodeWorkspaceTab({
        kind,
        id,
        mode: THREAD_ROUTE.checkout,
        threadId,
        title,
        ...(kind === "code-pr"
          ? {
              pullRequest: {
                projectId: "00000000-0000-4000-8000-000000000941",
                repositoryOwner: "acme",
                repositoryName: "app",
                number: 917,
              },
            }
          : {}),
      });
    const openSurface = (workspace: WindowWorkspace, tab: ReturnType<typeof surface>) =>
      applyWorkspaceOperation(
        workspace,
        decodeWorkspaceOperation({
          kind: "open-surface",
          mode: THREAD_ROUTE.checkout,
          paneId: String(checkoutPane.paneId),
          surface: tab,
        }),
      );
    const conversation = openSurface(
      base,
      surface("thread", "00000000-0000-4000-8000-000000000942", "Fix flakes"),
    );
    const withPullRequest = openSurface(
      conversation,
      surface("code-pr", "00000000-0000-4000-8000-000000000943", "#917"),
    );
    const row = rememberWorkspaceContent(
      rememberWorkspaceContent(new Map(), conversation, conversation),
      conversation,
      withPullRequest,
    );
    expect(row.get(checkoutPane.paneId)?.map((tab) => tab.title)).toEqual(["Fix flakes", "#917"]);

    // Back on the conversation a single click opened, a reload drops that
    // conversation's reference and keeps the pull request the person opened.
    const back = openSurface(
      withPullRequest,
      surface("thread", "00000000-0000-4000-8000-000000000942", "Fix flakes"),
    );
    const stored = encodeWorkspaceContent(
      back,
      rememberWorkspaceContent(row, withPullRequest, back),
      new Set([threadId]),
    );
    const restored = decodeWorkspaceContent(stored, back);
    expect([...restored.values()].flat().map((tab) => tab.title)).toEqual(["#917"]);
    expect(
      rememberWorkspaceContent(restored, back, back)
        .get(checkoutPane.paneId)
        ?.map((tab) => tab.title)
        .sort(),
    ).toEqual(["#917", "Fix flakes"]);
  });

  it("keeps a canvas beside the conversation, where it stood, when another thread opens", () => {
    const first = open(folderlessShellBootstrap().workspace, 0);
    const pane = first.layouts[THREAD_ROUTE.text];
    if (pane.kind !== "pane") throw new Error("Expected one folderless pane.");
    const canvas = decodeWorkspaceTab({
      kind: "canvas",
      id: "00000000-0000-4000-8000-000000000920",
      mode: THREAD_ROUTE.text,
      title: "Plan",
      canvasId: "00000000-0000-4000-8000-000000000921",
      projectId: null,
    });
    const row = new Map([[pane.paneId, [pane.surface, canvas]]]);
    const second = open(first, 1);
    expect(
      [...rememberWorkspaceContent(row, first, second).values()].flat().map((tab) => tab.title),
    ).toEqual(["Thread 1", "Plan"]);
  });

  it("prunes a restored row that still holds several conversations", () => {
    const first = open(folderlessShellBootstrap().workspace, 0);
    const second = open(first, 1);
    const third = open(second, 2);
    const pane = third.layouts[THREAD_ROUTE.text];
    const earlier = [first, second].map((workspace) => {
      const layout = workspace.layouts[THREAD_ROUTE.text];
      if (layout.kind !== "pane") throw new Error("Expected one folderless pane.");
      return layout.surface;
    });
    if (pane.kind !== "pane") throw new Error("Expected one folderless pane.");
    const stored = new Map([[pane.paneId, [...earlier, pane.surface]]]);
    expect(
      [...rememberWorkspaceContent(stored, third, third).values()].flat().map((tab) => tab.title),
    ).toEqual(["Thread 2"]);
  });
});

describe("which thread is the single-click preview", () => {
  it("passes the preview to the thread a single click just opened", () => {
    const opened = open(folderlessShellBootstrap().workspace, 1);
    expect(settleThreadPreview({ current: THREADS[0], pending: THREADS[1] }, opened)).toEqual({
      current: THREADS[1],
    });
  });

  it("forgets a replaced preview, so opening it again another way keeps its tab", () => {
    // Thread 0 was the preview; a search opened thread 2 over it.
    const opened = open(folderlessShellBootstrap().workspace, 2);
    expect(settleThreadPreview({ current: THREADS[0] }, opened)).toEqual({});
  });

  it("keeps the preview while its thread is still showing", () => {
    const opened = open(folderlessShellBootstrap().workspace, 0);
    expect(settleThreadPreview({ current: THREADS[0] }, opened)).toEqual({ current: THREADS[0] });
  });
});
