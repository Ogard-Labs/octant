import { decodeWorkspaceTab, type WorkspaceTab } from "@octant/contracts/shell";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { checkoutShellBootstrap, workShellBootstrap } from "../App.test-fixtures";
import type { WindowPlace } from "../shell/windowHistory";
import { findWorkspacePane } from "../shell/workspaceTabLifecycle";
import { useInboxNavigation } from "./inboxNavigation";

const inbox: WindowPlace = { kind: "page", mode: "work", destination: "inbox" };
const position = {
  filter: "decide",
  filtersOpen: true,
  current: "choice",
  scrollTop: 140,
} as const;
const workspace = workShellBootstrap().workspace;
const destination = checkoutShellBootstrap().workspace.layouts.code;
if (destination.kind !== "pane" || destination.surface.kind !== "thread") {
  throw new Error("Expected a checkout thread");
}
const thread = destination.surface;
const target = { mode: thread.mode, threadId: thread.threadId, position };

function codeTab(surface: WorkspaceTab) {
  const current: WindowPlace = {
    kind: "tab",
    mode: "code",
    paneId: workspace.activePaneIds.code,
    tabId: surface.id,
  };
  return { current, surface };
}

function setup() {
  const restore = vi.fn(async () => true);
  const initial: Parameters<typeof useInboxNavigation>[0] = {
    current: inbox,
    surface: undefined,
    workspace,
    restore,
    paired: undefined,
    refused: false,
  };
  const { result, rerender } = renderHook(useInboxNavigation, { initialProps: initial });
  const show = (props: Partial<typeof initial>) => rerender({ ...initial, ...props });
  return { result, show, restore };
}

describe("returning from a thread to Inbox", () => {
  it("skips both covered surfaces across modes and keeps the destination in Forward", async () => {
    const { result, show, restore } = setup();
    const work = findWorkspacePane(workspace.layouts.work, workspace.activePaneIds.work);
    const code = findWorkspacePane(workspace.layouts.code, workspace.activePaneIds.code);
    if (!work || !code) throw new Error("Expected both layouts");
    act(() => {
      result.current.navigation.visit(target);
      show({
        current: { kind: "page", mode: "work", destination: "projects" },
        surface: work.surface,
      });
    });
    show(codeTab(code.surface));
    expect(result.current.navigation.back).toBeUndefined();
    show(codeTab(thread));
    await act(async () => result.current.navigation.back?.());
    expect(restore).toHaveBeenCalledExactlyOnceWith(inbox);
    show({});
    expect(result.current.navigation.position).toEqual(position);
    await act(async () => result.current.history.goForward());
    expect(restore).toHaveBeenLastCalledWith(codeTab(thread).current);
  });

  it("drops an interrupted open and records the page the user chose instead", async () => {
    const { result, show, restore } = setup();
    const home: WindowPlace = { kind: "page", mode: "work", destination: "home" };
    act(() => {
      result.current.navigation.visit(target);
      show({ current: home });
    });
    show(codeTab(thread));
    expect(result.current.navigation.back).toBeUndefined();
    await act(async () => result.current.history.goBack());
    expect(restore).toHaveBeenCalledExactlyOnceWith(home);
  });

  it("keeps the covered tab in history when a thread cannot open in this window", async () => {
    const { result, show, restore } = setup();
    const pane = findWorkspacePane(workspace.layouts.code, workspace.activePaneIds.code);
    if (!pane) throw new Error("Expected a Code pane");
    const covered = codeTab(pane.surface);
    act(() => {
      result.current.navigation.visit(target);
      show(covered);
    });
    show({ ...covered, refused: true });
    show(codeTab(thread));
    expect(result.current.navigation.back).toBeUndefined();
    await act(async () => result.current.history.goBack());
    expect(restore).toHaveBeenCalledExactlyOnceWith(covered.current);
  });

  it("limits the paired return to the requested thread on the owning host", () => {
    const { result, show } = setup();
    const paired = { hostId: "lab", threadId: target.threadId };
    const draft = decodeWorkspaceTab({
      kind: "draft-thread",
      mode: "code",
      title: "Code",
      id: thread.id,
    });
    act(() => {
      result.current.navigation.visit({ ...target, pairedHostId: paired.hostId });
      show({ ...codeTab(draft), paired });
    });
    expect(result.current.navigation.back).toBeDefined();
    show({ ...codeTab(draft), paired: { ...paired, hostId: "home" } });
    expect(result.current.navigation.back).toBeUndefined();
    show({ ...codeTab(draft), paired });
    expect(result.current.navigation.back).toBeUndefined();
  });
});
