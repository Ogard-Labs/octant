import { describe, expect, it } from "vitest";
import { fitSidePanelTabs, namedTabWidth, shownSidePanelTabs } from "./sidePanelTabFit";

// Terminal, Review, Navigator, Files and Browser at the interface's text size.
const FIVE_TOOLS = [58, 47, 66, 30, 55];

describe("the side panel's tool tabs", () => {
  it("show every whole name when the names fit", () => {
    expect(fitSidePanelTabs({ available: 900, labelWidths: FIVE_TOOLS, selectedIndex: 0 })).toEqual(
      {
        kind: "names",
      },
    );
  });

  it("turn the idle tabs to icons together, never cutting a name, when the names do not fit", () => {
    const named = FIVE_TOOLS.map((width) => namedTabWidth(width)).reduce(
      (sum, width) => sum + width,
      0,
    );
    const fit = fitSidePanelTabs({
      available: named - 1,
      labelWidths: FIVE_TOOLS,
      selectedIndex: 2,
    });
    expect(fit).toEqual({ kind: "icons", named: true });
  });

  it("keep the open tool's name beside the menu alone, and drop it only when the two do not fit", () => {
    const fit = (available: number) =>
      fitSidePanelTabs({ available, labelWidths: FIVE_TOOLS, selectedIndex: 2 });
    expect(fit(220)).toEqual({ kind: "overflow", shown: 2, named: true });
    // Five icons fit here too, and named nothing.
    expect(fit(160)).toEqual({ kind: "overflow", shown: 0, named: true });
    expect(fit(130)).toEqual({ kind: "overflow", shown: 2, named: false });
    // The open tool's own short name still fits where the widest would not.
    expect(fitSidePanelTabs({ available: 140, labelWidths: FIVE_TOOLS, selectedIndex: 3 })).toEqual(
      { kind: "overflow", shown: 0, named: true },
    );
  });

  it("move the tabs that still do not fit into one menu, keeping a slot for an open tool from it", () => {
    expect(fitSidePanelTabs({ available: 120, labelWidths: FIVE_TOOLS, selectedIndex: 0 })).toEqual(
      { kind: "overflow", shown: 1, named: false },
    );
  });

  it("keep the open tool's name and fold the idle tabs that do not fit beside it", () => {
    const tenTools = [...FIVE_TOOLS, ...FIVE_TOOLS];
    const fits = [0, 4, 7].map((selectedIndex) =>
      fitSidePanelTabs({ available: 360, labelWidths: tenTools, selectedIndex }),
    );
    // The same number of tabs stays whichever tool is open.
    expect(fits).toEqual([0, 4, 7].map(() => ({ kind: "overflow", shown: 6, named: true })));
  });

  it("leave room for the close beside every name on a touch screen", () => {
    const named = FIVE_TOOLS.map((width) => namedTabWidth(width));
    const available = named.reduce((sum, width) => sum + width, 0) + 4 * (named.length - 1);
    const fit = (touch: boolean) =>
      fitSidePanelTabs({ available, labelWidths: FIVE_TOOLS, selectedIndex: 0, touch });
    expect(fit(false)).toEqual({ kind: "names" });
    expect(fit(true)).toEqual({ kind: "icons", named: true });
  });

  it("show names before the bar has been measured", () => {
    expect(fitSidePanelTabs({ available: 0, labelWidths: FIVE_TOOLS, selectedIndex: 0 })).toEqual({
      kind: "names",
    });
  });

  it("give an open tool from the menu a slot of its own after the first tabs, which stay", () => {
    const tabs = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
    const { visible, folded } = shownSidePanelTabs(tabs, "e", 2);
    expect(visible.map((tab) => tab.id)).toEqual(["a", "b", "e"]);
    expect(folded.map((tab) => tab.id)).toEqual(["c", "d"]);
    expect(shownSidePanelTabs(tabs, "b", 2).visible.map((tab) => tab.id)).toEqual(["a", "b"]);
  });
});
