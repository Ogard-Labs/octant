import { decodeWorkspaceLayoutNode } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  activeCheckoutThreadTabId,
  openConversationIds,
  openLocalCheckoutThreadIds,
  openThreadIds,
  workspaceSurfaceTitle,
} from "./workspaceTabLifecycle";

describe("workspace tab lifecycle", () => {
  it("tells a thread whose conversation is on screen from one only its review is open of", () => {
    const thread = (n: number) => `00000000-0000-4000-8000-00000000070${String(n)}`;
    const pane = (n: number, kind: string) => ({
      kind: "pane",
      nodeId: `00000000-0000-4000-8000-00000000061${String(n)}`,
      paneId: `00000000-0000-4000-8000-00000000062${String(n)}`,
      surface: {
        kind,
        id: `00000000-0000-4000-8000-00000000063${String(n)}`,
        threadId: thread(n),
        mode: "code",
        title: "Thread",
      },
    });
    const layout = decodeWorkspaceLayoutNode({
      kind: "split",
      nodeId: "00000000-0000-4000-8000-000000000610",
      orientation: "horizontal",
      ratio: 0.5,
      first: pane(1, "code-overview"),
      second: pane(2, "code-local-review"),
    });

    expect(openThreadIds(layout)).toEqual([thread(1), thread(2)]);
    expect(openConversationIds(layout)).toEqual([thread(1)]);
  });

  /**
   * Split view: activating the Browser pane must not unload the Code thread
   * shown in the sibling pane. A utility surface has no thread of its own, so
   * the visible Code thread stays active; a Welcome pane still yields none.
   */
  it("keeps the sibling pane's Code thread active while a utility pane is active", () => {
    const threadId = "00000000-0000-4000-8000-000000000701";
    const utilityPaneId = "00000000-0000-4000-8000-000000000622";
    const layout = (surface: Record<string, unknown>) =>
      decodeWorkspaceLayoutNode({
        kind: "split",
        nodeId: "00000000-0000-4000-8000-000000000610",
        orientation: "horizontal",
        ratio: 0.5,
        first: {
          kind: "pane",
          nodeId: "00000000-0000-4000-8000-000000000611",
          paneId: "00000000-0000-4000-8000-000000000612",
          surface: {
            kind: "code-overview",
            id: "00000000-0000-4000-8000-000000000613",
            threadId,
            mode: "code",
            title: "Thread",
          },
        },
        second: {
          kind: "pane",
          nodeId: "00000000-0000-4000-8000-000000000621",
          paneId: utilityPaneId,
          surface,
        },
      });

    expect(
      activeCheckoutThreadTabId(
        layout({
          kind: "browser",
          id: "00000000-0000-4000-8000-000000000623",
          mode: "code",
          title: "Browser",
        }),
        utilityPaneId as never,
      ),
    ).toBe(threadId);
    expect(
      activeCheckoutThreadTabId(
        layout({
          kind: "welcome",
          id: "00000000-0000-4000-8000-000000000624",
          mode: "code",
          title: "Welcome",
        }),
        utilityPaneId as never,
      ),
    ).toBeUndefined();
  });

  it("collects every open Code thread once, however many surfaces it has open", () => {
    const threadA = "00000000-0000-4000-8000-000000000631";
    const threadB = "00000000-0000-4000-8000-000000000632";
    const pane = (ordinal: number, surface: Record<string, unknown>) => ({
      kind: "pane",
      nodeId: `00000000-0000-4000-8000-00000000065${ordinal}`,
      paneId: `00000000-0000-4000-8000-00000000066${ordinal}`,
      surface,
    });
    const layout = {
      kind: "split",
      nodeId: "00000000-0000-4000-8000-000000000633",
      orientation: "horizontal",
      ratio: 0.5,
      first: {
        kind: "split",
        nodeId: "00000000-0000-4000-8000-000000000634",
        orientation: "vertical",
        ratio: 0.5,
        first: pane(1, {
          kind: "code-overview",
          id: "00000000-0000-4000-8000-000000000636",
          threadId: threadA,
          mode: "code",
          title: "Overview",
        }),
        second: pane(2, {
          kind: "code-terminal",
          id: "00000000-0000-4000-8000-000000000637",
          threadId: threadA,
          mode: "code",
          title: "Terminal",
        }),
      },
      second: {
        kind: "split",
        nodeId: "00000000-0000-4000-8000-000000000639",
        orientation: "vertical",
        ratio: 0.5,
        first: pane(3, {
          kind: "apple-workbench",
          id: "00000000-0000-4000-8000-000000000638",
          threadId: threadB,
          mode: "code",
          title: "Apple workbench",
          projectPath: "Fixture.xcodeproj",
        }),
        second: pane(4, {
          kind: "code-git",
          id: "00000000-0000-4000-8000-000000000641",
          threadId: threadB,
          mode: "code",
          title: "Git",
        }),
      },
    } as never;

    expect(openLocalCheckoutThreadIds(layout).map(String)).toEqual([threadA, threadB]);
  });

  it("follows a renamed local thread but not a thread on another host or a utility surface", () => {
    const threadId = "00000000-0000-4000-8000-000000000701";
    const titles = new Map([[threadId, "Renamed"]]);
    const surface = (fields: Record<string, unknown>) =>
      decodeWorkspaceLayoutNode({
        kind: "pane",
        nodeId: "00000000-0000-4000-8000-000000000611",
        paneId: "00000000-0000-4000-8000-000000000612",
        surface: {
          id: "00000000-0000-4000-8000-000000000613",
          threadId,
          mode: "code",
          title: "Original",
          ...fields,
        },
      }) as { readonly surface: Parameters<typeof workspaceSurfaceTitle>[0] };

    expect(workspaceSurfaceTitle(surface({ kind: "code-overview" }).surface, titles)).toBe(
      "Renamed",
    );
    expect(
      workspaceSurfaceTitle(
        surface({ kind: "code-overview", hostId: "00000000-0000-4000-8000-000000000999" }).surface,
        titles,
      ),
    ).toBe("Original");
    expect(
      workspaceSurfaceTitle(
        surface({ kind: "code-terminal", terminalId: undefined }).surface,
        titles,
      ),
    ).toBe("Original");
  });
});
