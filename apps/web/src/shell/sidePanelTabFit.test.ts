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
    const named = FIVE_TOOLS.map(namedTabWidth).reduce((sum, width) => sum + width, 0);
    const fit = fitSidePanelTabs({
      available: named - 1,
      labelWidths: FIVE_TOOLS,
      selectedIndex: 2,
    });
    expect(fit).toEqual({ kind: "icons", named: true });
  });

  it("turn the open tool to its icon as well before any tab leaves the strip", () => {
    expect(fitSidePanelTabs({ available: 180, labelWidths: FIVE_TOOLS, selectedIndex: 2 })).toEqual(
      { kind: "icons", named: false },
    );
  });

  it("move the tabs that still do not fit into one menu", () => {
    expect(fitSidePanelTabs({ available: 120, labelWidths: FIVE_TOOLS, selectedIndex: 0 })).toEqual(
      { kind: "overflow", shown: 2 },
    );
  });

  it("show names before the bar has been measured", () => {
    expect(fitSidePanelTabs({ available: 0, labelWidths: FIVE_TOOLS, selectedIndex: 0 })).toEqual({
      kind: "names",
    });
  });

  it("keep the open tool in the strip when the tabs after the first few fold", () => {
    const tabs = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
    const { visible, folded } = shownSidePanelTabs(tabs, "e", 2);
    expect(visible.map((tab) => tab.id)).toEqual(["a", "e"]);
    expect(folded.map((tab) => tab.id)).toEqual(["b", "c", "d"]);
  });
});
