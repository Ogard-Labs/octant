import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { HomeWidgetId, homeWidgetFitsItsRead } from "@octant/contracts/home-widgets";
import { octantHomeWidgets } from "./octantHomeWidgets";

describe("Home widgets", () => {
  it("keeps the built-in names, order and stored IDs with valid read choices", () => {
    const widgets = octantHomeWidgets();
    expect(widgets.map((widget) => [widget.id, widget.displayName])).toEqual([
      ["needs-you", "Needs you"],
      ["working-now", "Working"],
      ["finished", "Finished since you looked"],
      ["recent-work", "Recent work"],
      ["pull-requests", "Pull requests"],
      ["usage", "Plan limits"],
      ["activity", "Today and this week"],
      ["new-issues", "New issues"],
      ["running-services", "Local servers"],
      ["computers", "Computers"],
      ["automations", "Automations"],
      ["handovers", "Handovers"],
      ["open-issues", "Open issues"],
      ["ci-failures", "CI failures"],
      ["your-repositories", "Your repositories"],
      ["branches-to-push", "Branches with work to push"],
      ["routines-due-today", "Automations due today"],
      ["pinned-threads", "Pinned threads"],
    ]);
    // The start screen's cards stored these ids; a widget that replaces a
    // card keeps its id, so a stored choice still names it.
    for (const stored of [
      "needs-you",
      "working-now",
      "running-services",
      "pull-requests",
      "ci-failures",
      "computers",
    ]) {
      expect(widgets.some((widget) => widget.id === stored)).toBe(true);
    }
    for (const widget of widgets) {
      expect(homeWidgetFitsItsRead(widget.declaration)).toBe(true);
      expect(Schema.decodeUnknownSync(HomeWidgetId)(widget.id)).toBe(widget.id);
    }
  });

  it("reads new issues for New issues and open issues for Open issues", () => {
    const declaration = (id: string) =>
      octantHomeWidgets().find((widget) => widget.id === id)?.declaration;
    expect(declaration("new-issues")?.read).toBe("new-issues");
    expect(declaration("open-issues")?.read).toBe("open-issues");
  });
});
