// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { MobileInboxRow } from "@octant/client-runtime";
import { expect, it, vi } from "vitest";
import type { GoToAction } from "../navigation/goToHits";
import {
  ThreadSearchProvider,
  usePublishThreadSearch,
  useThreadSearchActions,
} from "./threadSearchActions";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("keeps actions stable during streaming, and revokes choices on dismissal, focus changes and re-pairing", async () => {
  const row: MobileInboxRow = {
    hostId: "studio",
    threadId: "thread",
    mode: "code",
    title: "Build",
    status: "active",
    freshness: "",
  };
  const root = createRoot(document.createElement("div"));
  const openPane = vi.fn();
  const openActions = vi.fn();
  let actions: ReadonlyArray<GoToAction> = [];
  function Surface(props: {
    identity: string | undefined;
    permitted: boolean;
    restricted: boolean;
    title: string;
  }) {
    usePublishThreadSearch({
      identity: props.identity,
      row: { ...row, title: props.title },
      files: true,
      changes: true,
      actions: props.permitted,
      openPane,
      openActions,
    });
    actions = useThreadSearchActions([], props.restricted);
    return null;
  }
  const render = async (
    identity: string | undefined,
    permitted = true,
    restricted = false,
    title = "Build",
  ) =>
    act(async () =>
      root.render(
        createElement(ThreadSearchProvider, {
          children: createElement(Surface, { identity, permitted, restricted, title }),
        }),
      ),
    );
  try {
    await render("a");
    const first = actions;
    expect(first.map((item) => item.label)).toEqual(["Files", "Changes", "Project actions"]);
    await render("a", true, false, "Building");
    expect(actions).toBe(first);
    actions[0]?.onPress();
    expect(openPane).toHaveBeenCalledWith("files");
    await render("a", true, true);
    expect(actions).toEqual([]);
    await render("b", false);
    expect(actions.map((item) => item.label)).toEqual(["Files", "Changes"]);
    first[2]?.onPress();
    expect(openActions).not.toHaveBeenCalled();
    const previous = actions;
    await render(undefined);
    previous[1]?.onPress();
    expect(openPane).toHaveBeenCalledTimes(1);
    expect(actions).toEqual([]);
  } finally {
    await act(async () => root.unmount());
  }
});
