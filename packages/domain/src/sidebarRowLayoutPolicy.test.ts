import {
  DEFAULT_SIDEBAR_ROW_LAYOUTS,
  DEFAULT_SIDEBAR_ROW_PROPERTIES,
} from "@octant/contracts/shell";
import { describe, expect, it } from "vitest";
import {
  addSidebarRowSpacer,
  copySidebarRowLayout,
  hiddenSidebarRowFields,
  matchingSidebarRowLayoutPreset,
  moveSidebarRowItem,
  pruneRenderedLineItems,
  removeSidebarRowSpacer,
  resetSidebarRowLayout,
  resolveSidebarRowLayouts,
  setSidebarRowHeightMode,
  setSidebarRowItemDisplay,
  setSidebarRowProviderVisibility,
  setSidebarRowPullRequestDisplay,
  setSidebarRowTimeDisplay,
  setSidebarRowTitleDisplay,
  shiftSidebarRowItemInLine,
  sidebarRowLayoutHasField,
  sidebarRowLayoutPreset,
  sidebarRowPropertiesFromLayouts,
} from "./sidebarRowLayoutPolicy";

describe("sidebarRowLayoutPolicy", () => {
  it("derives per-view layouts from legacy row properties when no slot layout was saved", () => {
    const resolved = resolveSidebarRowLayouts({
      sidebarRowProperties: {
        projects: { ...DEFAULT_SIDEBAR_ROW_PROPERTIES.projects, branch: false, lastUpdated: false },
        activity: {
          ...DEFAULT_SIDEBAR_ROW_PROPERTIES.activity,
          project: false,
          branch: true,
          pullRequest: true,
        },
      },
      showThreadProviderIcons: false,
    });

    expect(sidebarRowLayoutHasField(resolved.projects, "branch")).toBe(false);
    expect(sidebarRowLayoutHasField(resolved.projects, "time-and-status")).toBe(false);
    expect(sidebarRowLayoutHasField(resolved.projects, "provider")).toBe(false);

    expect(sidebarRowLayoutHasField(resolved.activity, "project-icon")).toBe(false);
    expect(sidebarRowLayoutHasField(resolved.activity, "project-name")).toBe(false);
    expect(sidebarRowLayoutHasField(resolved.activity, "branch")).toBe(true);
    expect(sidebarRowLayoutHasField(resolved.activity, "pull-request")).toBe(true);
    expect(sidebarRowLayoutHasField(resolved.activity, "linked-issues")).toBe(true);
    expect(sidebarRowLayoutHasField(resolved.activity, "provider")).toBe(false);
  });

  it("refuses hiding the title while allowing every other item to move between lines and hidden", () => {
    const start = resetSidebarRowLayout("activity");
    const afterHideTitle = moveSidebarRowItem(start, { zone: "top", index: 0 }, { zone: "hidden" });
    expect(afterHideTitle).toEqual(start);

    const movedProjectIconToTop = moveSidebarRowItem(
      start,
      { zone: "middle", index: 0 },
      { zone: "top", index: 0 },
    );
    expect(movedProjectIconToTop.lines.top[0]).toEqual({ kind: "field", field: "project-icon" });
    expect(movedProjectIconToTop.lines.middle[0]).toEqual({ kind: "field", field: "project-name" });

    const revealedBranch = moveSidebarRowItem(
      movedProjectIconToTop,
      { zone: "hidden", field: "branch" },
      { zone: "bottom", index: 0 },
    );
    expect(revealedBranch.lines.bottom[0]).toEqual({
      kind: "field",
      field: "branch",
      display: "icon-and-name",
    });
    expect(hiddenSidebarRowFields(revealedBranch, "activity")).not.toContain("branch");
  });

  it("adds, removes, and collapses spacers while keeping right-alignment spacers intact", () => {
    let layout = resetSidebarRowLayout("activity");
    layout = addSidebarRowSpacer(layout, "bottom", 0);
    expect(layout.lines.bottom[0]).toEqual({ kind: "spacer" });
    layout = removeSidebarRowSpacer(layout, "bottom", 0);
    expect(layout.lines.bottom[0]).toEqual({ kind: "field", field: "live-step" });

    const pruned = pruneRenderedLineItems(
      [
        { kind: "field", field: "branch", display: "icon-and-name" },
        { kind: "spacer" },
        { kind: "spacer" },
        { kind: "field", field: "provider" },
        { kind: "spacer" },
      ],
      (field) => field === "provider",
    );
    expect(pruned).toEqual([{ kind: "spacer" }, { kind: "field", field: "provider" }]);

    const empty = pruneRenderedLineItems(
      [{ kind: "spacer" }, { kind: "field", field: "branch", display: "icon-and-name" }],
      () => false,
    );
    expect(empty).toEqual([]);
  });

  it("updates display styles, row height mode, and legacy boolean projections", () => {
    let activity = resetSidebarRowLayout("activity");
    activity = moveSidebarRowItem(
      activity,
      { zone: "hidden", field: "environment" },
      { zone: "bottom", index: 0 },
    );
    activity = setSidebarRowTitleDisplay(activity, "two-lines");
    activity = setSidebarRowItemDisplay(activity, "environment", "icon-only");
    activity = setSidebarRowHeightMode(activity, "uniform");

    expect(activity.lines.top[0]).toEqual({ kind: "field", field: "title", display: "two-lines" });
    expect(activity.lines.bottom[0]).toEqual({
      kind: "field",
      field: "environment",
      display: "icon-only",
    });
    expect(activity.rowHeight).toBe("uniform");

    const projected = sidebarRowPropertiesFromLayouts({
      projects: DEFAULT_SIDEBAR_ROW_LAYOUTS.projects,
      activity,
    });
    expect(projected.activity.project).toBe(true);
    expect(projected.activity.branch).toBe(false);
    expect(projected.projects.branch).toBe(true);
    expect(projected.projects.project).toBe(false);
  });

  it("supports presets, copying across views, in-line shifting, draggable spacers, and display variants", () => {
    const detailedActivity = sidebarRowLayoutPreset("activity", "detailed");
    expect(matchingSidebarRowLayoutPreset(detailedActivity, "activity")).toBe("detailed");
    expect(matchingSidebarRowLayoutPreset(resetSidebarRowLayout("projects"), "projects")).toBe(
      "default",
    );

    const copiedToProjects = copySidebarRowLayout(detailedActivity, "projects");
    expect(sidebarRowLayoutHasField(copiedToProjects, "project-icon")).toBe(false);
    expect(sidebarRowLayoutHasField(copiedToProjects, "project-name")).toBe(false);
    expect(sidebarRowLayoutHasField(copiedToProjects, "running-terminals")).toBe(true);

    const shifted = shiftSidebarRowItemInLine(resetSidebarRowLayout("activity"), "top", 0, "right");
    expect(shifted.lines.top[0]).toEqual({ kind: "spacer" });
    expect(shifted.lines.top[1]).toEqual({ kind: "field", field: "title", display: "one-line" });

    const withNewSpacer = moveSidebarRowItem(
      resetSidebarRowLayout("projects"),
      { zone: "new-spacer" },
      { zone: "bottom", index: 0 },
    );
    expect(withNewSpacer.lines.bottom[0]).toEqual({ kind: "spacer" });

    const restoredWithDisplay = moveSidebarRowItem(
      resetSidebarRowLayout("activity"),
      {
        zone: "hidden",
        field: "pull-request",
        item: { kind: "field", field: "pull-request", display: "with-checks" },
      },
      { zone: "bottom", index: 0 },
    );
    expect(restoredWithDisplay.lines.bottom[0]).toEqual({
      kind: "field",
      field: "pull-request",
      display: "with-checks",
    });

    const updatedDisplays = setSidebarRowPullRequestDisplay(
      setSidebarRowTimeDisplay(restoredWithDisplay, "with-label"),
      "icon-only",
    );
    expect(updatedDisplays.lines.top[2]).toEqual({
      kind: "field",
      field: "time-and-status",
      display: "with-label",
    });
    expect(updatedDisplays.lines.bottom[0]).toEqual({
      kind: "field",
      field: "pull-request",
      display: "icon-only",
    });

    const compactLayouts = {
      projects: sidebarRowLayoutPreset("projects", "compact"),
      activity: sidebarRowLayoutPreset("activity", "compact"),
    };
    const withProviderRestored = setSidebarRowProviderVisibility(compactLayouts, true);
    expect(sidebarRowLayoutHasField(withProviderRestored.projects, "provider")).toBe(true);
    expect(sidebarRowLayoutHasField(withProviderRestored.activity, "provider")).toBe(true);
    const withProviderRemoved = setSidebarRowProviderVisibility(withProviderRestored, false);
    expect(sidebarRowLayoutHasField(withProviderRemoved.projects, "provider")).toBe(false);
    expect(sidebarRowLayoutHasField(withProviderRemoved.activity, "provider")).toBe(false);
  });
});
