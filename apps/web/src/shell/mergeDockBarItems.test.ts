import { describe, expect, it } from "vitest";
import { Ellipsis, ListTree, RefreshCw } from "../ui/icons";
import { mergeDockBarItems, type DockBarItem } from "./dockBarControls";

const button = (id: string, icon: typeof RefreshCw, order?: number): DockBarItem => ({
  kind: "button",
  id,
  label: id,
  icon,
  onSelect: () => {},
  ...(order === undefined ? {} : { order }),
});

describe("mergeDockBarItems", () => {
  it("keeps the buttons of a tool in one order, whichever part of it was drawn first", () => {
    const refresh = button("refresh", RefreshCw, 1);
    const tree = button("files-tree", ListTree, 2);
    const actions = button("file-actions", Ellipsis, 3);
    const ids = (lists: ReadonlyArray<ReadonlyArray<DockBarItem>>) =>
      (mergeDockBarItems(new Map(lists.map((list, index) => [String(index), list]))) ?? []).map(
        (item) => item.id,
      );

    expect(ids([[actions], [tree], [refresh]])).toEqual(["refresh", "files-tree", "file-actions"]);
    expect(ids([[refresh], [actions], [tree]])).toEqual(["refresh", "files-tree", "file-actions"]);
    // Without a place, a control stays where it came.
    expect(ids([[button("b", RefreshCw)], [button("a", RefreshCw)]])).toEqual(["b", "a"]);
  });
});
