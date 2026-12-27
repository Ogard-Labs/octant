import {
  DEFAULT_SIDEBAR_ROW_LAYOUTS,
  DEFAULT_SIDEBAR_ROW_PROPERTIES,
  PROJECT_FIRST_ACTIVITY_ROW_LAYOUT,
  type SidebarRowLayout,
  type SidebarRowLayouts,
} from "@octant/contracts/shell";
import { describe, expect, it } from "vitest";
import {
  addSidebarRowSpacer,
  copySidebarRowLayout,
  hiddenSidebarRowFields,
  isDefaultActivityRow,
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
  it("gives the title its whole line, over the state, where the thread lives and what it carries", () => {
    const fresh = resolveSidebarRowLayouts({
      sidebarRowProperties: DEFAULT_SIDEBAR_ROW_PROPERTIES,
      showThreadProviderIcons: true,
    });
    expect(fresh.activity).toEqual(DEFAULT_SIDEBAR_ROW_LAYOUTS.activity);
    expect(fresh.projects).toEqual(DEFAULT_SIDEBAR_ROW_LAYOUTS.projects);
    expect(fresh.activity.lines.top).toEqual([
      { kind: "field", field: "title", display: "one-line" },
    ]);
    expect(fresh.activity.lines.middle).toEqual([
      { kind: "field", field: "time-and-status", display: "with-label" },
      { kind: "field", field: "project-icon" },
      { kind: "field", field: "project-name" },
      { kind: "field", field: "environment", display: "icon-and-name" },
      { kind: "field", field: "running-subagents" },
      { kind: "field", field: "pull-request", display: "icon-and-number" },
      { kind: "field", field: "linked-issues" },
      { kind: "spacer" },
      { kind: "field", field: "provider" },
    ]);
    expect(fresh.activity.lines.bottom).toEqual([]);
    expect(matchingSidebarRowLayoutPreset(fresh.activity, "activity")).toBe("default");
    // The other presets stay their own layouts.
    for (const view of ["activity", "projects"] as const) {
      expect(sidebarRowLayoutPreset(view, "compact")).not.toEqual(
        sidebarRowLayoutPreset(view, "default"),
      );
      expect(sidebarRowLayoutPreset(view, "detailed")).not.toEqual(
        sidebarRowLayoutPreset(view, "default"),
      );
    }
  });

  it("keeps a layout the person saved", () => {
    const saved = {
      projects: sidebarRowLayoutPreset("projects", "compact"),
      activity: sidebarRowLayoutPreset("activity", "detailed"),
    };
    expect(
      resolveSidebarRowLayouts({
        sidebarRowLayouts: saved,
        sidebarRowProperties: DEFAULT_SIDEBAR_ROW_PROPERTIES,
        showThreadProviderIcons: true,
      }),
    ).toBe(saved);
  });

  it("draws the default for a saved copy of the row that was the default before, keeping the provider's mark as the person left it", () => {
    const projects = sidebarRowLayoutPreset("projects", "compact");
    const resolved = (activity: typeof PROJECT_FIRST_ACTIVITY_ROW_LAYOUT) =>
      resolveSidebarRowLayouts({
        sidebarRowLayouts: { projects, activity },
        sidebarRowProperties: DEFAULT_SIDEBAR_ROW_PROPERTIES,
        showThreadProviderIcons: true,
      });
    const { lines } = PROJECT_FIRST_ACTIVITY_ROW_LAYOUT;
    const [computer, ...carried] = lines.bottom;
    if (computer === undefined) throw new Error("The earlier row names the computer.");
    // The same row was saved with its spacer after the computer for a while.
    const earlierSpacer = {
      ...PROJECT_FIRST_ACTIVITY_ROW_LAYOUT,
      lines: {
        ...lines,
        bottom: [
          computer,
          { kind: "spacer" as const },
          ...carried.filter((item) => item.kind !== "spacer"),
        ],
      },
    };
    for (const saved of [PROJECT_FIRST_ACTIVITY_ROW_LAYOUT, earlierSpacer]) {
      expect(resolved(saved)).toEqual({
        projects,
        activity: DEFAULT_SIDEBAR_ROW_LAYOUTS.activity,
      });
    }
    const withoutProvider = resolved({
      ...PROJECT_FIRST_ACTIVITY_ROW_LAYOUT,
      lines: {
        ...lines,
        bottom: lines.bottom.filter((item) => item.kind !== "field" || item.field !== "provider"),
      },
    }).activity;
    expect(sidebarRowLayoutHasField(withoutProvider, "provider")).toBe(false);
    expect(withoutProvider.lines.top).toEqual(DEFAULT_SIDEBAR_ROW_LAYOUTS.activity.lines.top);
    // One change of the person's own makes it their row, which stays.
    const theirs = {
      ...PROJECT_FIRST_ACTIVITY_ROW_LAYOUT,
      lines: { ...lines, top: lines.top.toReversed() },
    };
    expect(resolved(theirs).activity).toEqual(theirs);
  });

  it("moves the state under the title in a saved copy of a built-in row, and leaves a person's own row alone", () => {
    const besideTitle = (layout: SidebarRowLayout): SidebarRowLayout => ({
      ...layout,
      lines: {
        ...layout.lines,
        top: [
          { kind: "field", field: "title", display: "one-line" },
          { kind: "spacer" },
          { kind: "field", field: "time-and-status", display: "with-label" },
        ],
        middle: layout.lines.middle.slice(1),
      },
    });
    const resolved = (saved: SidebarRowLayouts) =>
      resolveSidebarRowLayouts({
        sidebarRowLayouts: saved,
        sidebarRowProperties: DEFAULT_SIDEBAR_ROW_PROPERTIES,
        showThreadProviderIcons: true,
      });
    // The list's default kept its linked work after the spacer.
    const activity = besideTitle(DEFAULT_SIDEBAR_ROW_LAYOUTS.activity);
    // The Project tree's put its issues before its pull request.
    const projects = besideTitle(DEFAULT_SIDEBAR_ROW_LAYOUTS.projects);
    const [computer, terminals, subagents, pullRequest, issues, ...rest] = projects.lines.middle;
    if (!computer || !terminals || !subagents || !pullRequest || !issues) {
      throw new Error("The Project tree's row names its linked work.");
    }
    const spacer = activity.lines.middle.findIndex((item) => item.kind === "spacer");
    const saved = {
      projects: {
        ...projects,
        lines: {
          ...projects.lines,
          middle: [computer, terminals, subagents, issues, pullRequest, ...rest],
        },
      },
      activity: {
        ...activity,
        lines: {
          ...activity.lines,
          middle: [
            ...activity.lines.middle.slice(0, spacer - 2),
            { kind: "spacer" as const },
            ...activity.lines.middle.slice(spacer - 2, spacer),
            ...activity.lines.middle.slice(spacer + 1),
          ],
        },
      },
    };
    expect(resolved(saved)).toEqual(DEFAULT_SIDEBAR_ROW_LAYOUTS);
    const detailed = {
      projects: sidebarRowLayoutPreset("projects", "detailed"),
      activity: sidebarRowLayoutPreset("activity", "detailed"),
    };
    expect(
      resolved({
        projects: besideTitle(detailed.projects),
        activity: besideTitle(detailed.activity),
      }),
    ).toEqual(detailed);
    const theirs = setSidebarRowTitleDisplay(saved.projects, "two-lines");
    expect(resolved({ ...saved, projects: theirs }).projects).toEqual(theirs);
  });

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
    // A branch enabled before layouts existed stands beside the computer.
    expect(resolved.activity.lines.middle.slice(1, 3)).toEqual([
      { kind: "field", field: "environment", display: "icon-and-name" },
      { kind: "field", field: "branch", display: "icon-and-name" },
    ]);
  });

  it("refuses hiding the title while allowing every other item to move between lines and hidden", () => {
    const start = resetSidebarRowLayout("activity");
    const afterHideTitle = moveSidebarRowItem(start, { zone: "top", index: 0 }, { zone: "hidden" });
    expect(afterHideTitle).toEqual(start);

    const movedProjectIconToTop = moveSidebarRowItem(
      start,
      { zone: "middle", index: 1 },
      { zone: "top", index: 0 },
    );
    expect(movedProjectIconToTop.lines.top[0]).toEqual({
      kind: "field",
      field: "project-icon",
    });
    expect(movedProjectIconToTop.lines.middle[1]).toEqual({
      kind: "field",
      field: "project-name",
    });

    const revealedLiveStep = moveSidebarRowItem(
      movedProjectIconToTop,
      { zone: "hidden", field: "live-step" },
      { zone: "bottom", index: 0 },
    );
    expect(revealedLiveStep.lines.bottom[0]).toEqual({ kind: "field", field: "live-step" });
    expect(hiddenSidebarRowFields(revealedLiveStep, "activity")).not.toContain("live-step");
  });

  it("adds, removes, and collapses spacers while keeping right-alignment spacers intact", () => {
    let layout = resetSidebarRowLayout("activity");
    layout = addSidebarRowSpacer(layout, "top", 0);
    expect(layout.lines.top[0]).toEqual({ kind: "spacer" });
    layout = removeSidebarRowSpacer(layout, "top", 0);
    expect(layout.lines.top[0]).toEqual({
      kind: "field",
      field: "title",
      display: "one-line",
    });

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

  it("starts a line at the left edge when only absent facts stood before its spacer", () => {
    const saved = {
      ...PROJECT_FIRST_ACTIVITY_ROW_LAYOUT,
      lines: {
        ...PROJECT_FIRST_ACTIVITY_ROW_LAYOUT.lines,
        bottom: [
          { kind: "field", field: "environment", display: "icon-and-name" },
          { kind: "spacer" },
          { kind: "field", field: "running-subagents" },
          { kind: "field", field: "pull-request", display: "icon-and-number" },
          { kind: "field", field: "linked-issues" },
          { kind: "field", field: "provider" },
        ],
      },
    } as const;
    expect(isDefaultActivityRow(resetSidebarRowLayout("activity"))).toBe(true);
    expect(isDefaultActivityRow(sidebarRowLayoutPreset("activity", "detailed"))).toBe(false);
    const populated = (field: string) => field !== "environment" && field !== "running-subagents";
    const drawn = pruneRenderedLineItems(saved.lines.bottom, populated);
    expect(drawn).toEqual([
      { kind: "field", field: "pull-request", display: "icon-and-number" },
      { kind: "field", field: "linked-issues" },
      { kind: "spacer" },
      { kind: "field", field: "provider" },
    ]);
    expect(
      pruneRenderedLineItems(PROJECT_FIRST_ACTIVITY_ROW_LAYOUT.lines.bottom, populated),
    ).toEqual(drawn);
    // With the computer named, the person's own order stands.
    expect(pruneRenderedLineItems(saved.lines.bottom, () => true)).toEqual(saved.lines.bottom);
    // A pull request alone needs no spacer; a line the person starts with one keeps it.
    const pullRequest = { kind: "field", field: "pull-request" } as const;
    const onlyPullRequest = (field: string) => field === "pull-request";
    expect(pruneRenderedLineItems(saved.lines.bottom, onlyPullRequest)).toEqual([
      { ...pullRequest, display: "icon-and-number" },
    ]);
    expect(pruneRenderedLineItems([{ kind: "spacer" }, pullRequest], onlyPullRequest)).toEqual([
      { kind: "spacer" },
      pullRequest,
    ]);
  });

  it("updates display styles, row height mode, and legacy boolean projections", () => {
    let activity = resetSidebarRowLayout("activity");
    activity = setSidebarRowTitleDisplay(activity, "two-lines");
    activity = setSidebarRowItemDisplay(activity, "environment", "icon-only");
    activity = setSidebarRowHeightMode(activity, "uniform");

    expect(activity.lines.top[0]).toEqual({
      kind: "field",
      field: "title",
      display: "two-lines",
    });
    expect(activity.lines.middle[3]).toEqual({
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

    // A copy saved while the spacer stood after the computer is still the preset it was picked as.
    for (const view of ["projects", "activity"] as const) {
      const detailed = sidebarRowLayoutPreset(view, "detailed");
      const [computer, ...carried] = detailed.lines.bottom;
      if (computer === undefined) throw new Error("The detailed row names the computer.");
      const saved = {
        ...detailed,
        lines: {
          ...detailed.lines,
          bottom: [
            computer,
            { kind: "spacer" as const },
            ...carried.filter((item) => item.kind !== "spacer"),
          ],
        },
      };
      expect(matchingSidebarRowLayoutPreset(saved, view)).toBe("detailed");
      expect(
        matchingSidebarRowLayoutPreset(
          { ...saved, lines: { ...saved.lines, bottom: saved.lines.bottom.toReversed() } },
          view,
        ),
      ).toBeUndefined();
    }

    const copiedToProjects = copySidebarRowLayout(detailedActivity, "projects");
    expect(sidebarRowLayoutHasField(copiedToProjects, "project-icon")).toBe(false);
    expect(sidebarRowLayoutHasField(copiedToProjects, "project-name")).toBe(false);
    expect(sidebarRowLayoutHasField(copiedToProjects, "running-terminals")).toBe(true);

    const shifted = shiftSidebarRowItemInLine(
      resetSidebarRowLayout("activity"),
      "middle",
      1,
      "right",
    );
    expect(shifted.lines.middle[1]).toEqual({ kind: "field", field: "project-name" });
    expect(shifted.lines.middle[2]).toEqual({ kind: "field", field: "project-icon" });

    const withNewSpacer = moveSidebarRowItem(
      resetSidebarRowLayout("projects"),
      { zone: "new-spacer" },
      { zone: "bottom", index: 0 },
    );
    expect(withNewSpacer.lines.bottom[0]).toEqual({ kind: "spacer" });

    const withoutPullRequest = moveSidebarRowItem(
      resetSidebarRowLayout("activity"),
      { zone: "middle", index: 5 },
      { zone: "hidden" },
    );
    expect(sidebarRowLayoutHasField(withoutPullRequest, "pull-request")).toBe(false);
    const restoredWithDisplay = moveSidebarRowItem(
      withoutPullRequest,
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
      setSidebarRowTimeDisplay(restoredWithDisplay, "compact"),
      "icon-only",
    );
    expect(updatedDisplays.lines.middle[0]).toEqual({
      kind: "field",
      field: "time-and-status",
      display: "compact",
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
