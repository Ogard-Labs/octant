import {
  DEFAULT_SIDEBAR_ROW_LAYOUTS,
  DEFAULT_SIDEBAR_ROW_PROPERTIES,
  type SidebarRowLayout,
  type SidebarRowLayouts,
} from "@octant/contracts/shell";
import { describe, expect, it } from "vitest";
import {
  addSidebarRowSpacer,
  copySidebarRowLayout,
  groupedSidebarRowLayout,
  hiddenSidebarRowFields,
  hiddenSidebarRowSlotItem,
  isDefaultActivityRow,
  keepHiddenSidebarRowDisplays,
  matchingSidebarRowLayoutPreset,
  moveSidebarRowItem,
  pruneRenderedLineItems,
  removeSidebarRowSpacer,
  resetSidebarRowLayout,
  resolveSidebarRowLayouts,
  restingSidebarRowLayout,
  setHiddenSidebarRowDisplays,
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
  it("opens a list row on its Project and state, then the title, then the computer and linked work", () => {
    const fresh = resolveSidebarRowLayouts({
      sidebarRowProperties: DEFAULT_SIDEBAR_ROW_PROPERTIES,
      showThreadProviderIcons: true,
    });
    expect(fresh.activity).toEqual(DEFAULT_SIDEBAR_ROW_LAYOUTS.activity);
    expect(fresh.projects).toEqual(DEFAULT_SIDEBAR_ROW_LAYOUTS.projects);
    expect(fresh.activity.lines.top).toEqual([
      { kind: "field", field: "project-icon" },
      { kind: "field", field: "project-name" },
      { kind: "spacer" },
      { kind: "field", field: "time-and-status", display: "with-label" },
    ]);
    expect(fresh.activity.lines.middle).toEqual([
      { kind: "field", field: "title", display: "one-line" },
    ]);
    expect(fresh.activity.lines.bottom).toEqual([
      { kind: "field", field: "environment", display: "icon-and-name" },
      { kind: "spacer" },
      { kind: "field", field: "running-subagents" },
      { kind: "field", field: "pull-request", display: "icon-and-number" },
      { kind: "field", field: "linked-issues" },
      { kind: "field", field: "provider" },
    ]);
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

  const oneLineTitle = { kind: "field", field: "title", display: "one-line" } as const;
  const stateWithLabel = {
    kind: "field",
    field: "time-and-status",
    display: "with-label",
  } as const;
  const computer = { kind: "field", field: "environment", display: "icon-and-name" } as const;
  const subagents = { kind: "field", field: "running-subagents" } as const;
  const pullRequest = {
    kind: "field",
    field: "pull-request",
    display: "icon-and-number",
  } as const;
  const issues = { kind: "field", field: "linked-issues" } as const;
  const project = [
    { kind: "field", field: "project-icon" },
    { kind: "field", field: "project-name" },
  ] as const;
  const spacer = { kind: "spacer" } as const;
  const provider = { kind: "field", field: "provider" } as const;

  /** The list's default rows of the past, oldest first. */
  const EARLIER_DEFAULTS: ReadonlyArray<SidebarRowLayout> = [
    {
      lines: {
        top: [...project, spacer, stateWithLabel],
        middle: [oneLineTitle],
        bottom: [computer, subagents, pullRequest, issues, spacer, provider],
      },
      rowHeight: "fit",
    },
    {
      lines: {
        top: [oneLineTitle, spacer, stateWithLabel],
        middle: [...project, computer, subagents, spacer, pullRequest, issues, provider],
        bottom: [],
      },
      rowHeight: "fit",
    },
    {
      lines: {
        top: [oneLineTitle],
        middle: [
          stateWithLabel,
          ...project,
          computer,
          subagents,
          pullRequest,
          issues,
          spacer,
          provider,
        ],
        bottom: [],
      },
      rowHeight: "fit",
    },
  ];

  it("draws the default for a saved copy of a row that was the default before, keeping the provider's mark as the person left it", () => {
    const projects = sidebarRowLayoutPreset("projects", "compact");
    const resolved = (activity: SidebarRowLayout) =>
      resolveSidebarRowLayouts({
        sidebarRowLayouts: { projects, activity },
        sidebarRowProperties: DEFAULT_SIDEBAR_ROW_PROPERTIES,
        showThreadProviderIcons: true,
      });
    for (const saved of EARLIER_DEFAULTS) {
      expect(resolved(saved)).toEqual({
        projects,
        activity: DEFAULT_SIDEBAR_ROW_LAYOUTS.activity,
      });
      const withoutProvider = resolved(
        setSidebarRowProviderVisibility({ projects, activity: saved }, false).activity,
      ).activity;
      expect(sidebarRowLayoutHasField(withoutProvider, "provider")).toBe(false);
      expect(withoutProvider.lines.top).toEqual(DEFAULT_SIDEBAR_ROW_LAYOUTS.activity.lines.top);
      // One change of the person's own makes it their row, which stays.
      const theirs = { ...saved, lines: { ...saved.lines, bottom: [stateWithLabel] } };
      expect(resolved(theirs).activity).toEqual(theirs);
    }
  });

  it("draws the preset for a saved copy of an earlier built-in row, and leaves a person's own row alone", () => {
    const resolved = (saved: SidebarRowLayouts) =>
      resolveSidebarRowLayouts({
        sidebarRowLayouts: saved,
        sidebarRowProperties: DEFAULT_SIDEBAR_ROW_PROPERTIES,
        showThreadProviderIcons: true,
      });
    const detailed = {
      projects: sidebarRowLayoutPreset("projects", "detailed"),
      activity: sidebarRowLayoutPreset("activity", "detailed"),
    };
    const branch = { kind: "field", field: "branch", display: "icon-and-name" } as const;
    const terminals = { kind: "field", field: "running-terminals" } as const;
    // The Project tree's row put its issues before its pull request, beside a title that ended in the state.
    const projects: SidebarRowLayout = {
      lines: {
        top: [oneLineTitle, spacer, stateWithLabel],
        middle: [computer, terminals, subagents, issues, pullRequest, branch, spacer, provider],
        bottom: [],
      },
      rowHeight: "fit",
    };
    const activity = DEFAULT_SIDEBAR_ROW_LAYOUTS.activity;
    expect(resolved({ projects, activity })).toEqual(DEFAULT_SIDEBAR_ROW_LAYOUTS);

    const carried = [
      computer,
      terminals,
      subagents,
      { ...pullRequest, display: "with-checks" },
      issues,
      spacer,
      provider,
    ] as const;
    for (const lines of [
      {
        top: [oneLineTitle, spacer, stateWithLabel],
        middle: [...project, branch],
        bottom: carried,
      },
      { top: [oneLineTitle], middle: [stateWithLabel, ...project, branch], bottom: carried },
    ]) {
      const saved = { projects: detailed.projects, activity: { lines, rowHeight: "fit" as const } };
      expect(resolved(saved)).toEqual(detailed);
    }
    const besideTitle: SidebarRowLayout = {
      ...detailed.projects,
      lines: {
        ...detailed.projects.lines,
        top: [oneLineTitle, spacer, stateWithLabel],
        middle: detailed.projects.lines.middle.slice(1),
      },
    };
    expect(resolved({ ...detailed, projects: besideTitle })).toEqual(detailed);

    const theirs = setSidebarRowTitleDisplay(projects, "two-lines");
    expect(resolved({ projects: theirs, activity }).projects).toEqual(theirs);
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
    expect(resolved.activity.lines.bottom.slice(0, 2)).toEqual([
      { kind: "field", field: "environment", display: "icon-and-name" },
      { kind: "field", field: "branch", display: "icon-and-name" },
    ]);
  });

  it("refuses hiding the title while allowing every other item to move between lines and hidden", () => {
    const start = resetSidebarRowLayout("activity");
    const afterHideTitle = moveSidebarRowItem(
      start,
      { zone: "middle", index: 0 },
      { zone: "hidden" },
    );
    expect(afterHideTitle).toEqual(start);

    const movedProjectIconToTitle = moveSidebarRowItem(
      start,
      { zone: "top", index: 0 },
      { zone: "middle", index: 0 },
    );
    expect(movedProjectIconToTitle.lines.middle[0]).toEqual({
      kind: "field",
      field: "project-icon",
    });
    expect(movedProjectIconToTitle.lines.top[0]).toEqual({
      kind: "field",
      field: "project-name",
    });

    const revealedLiveStep = moveSidebarRowItem(
      movedProjectIconToTitle,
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
    expect(layout.lines.top[0]).toEqual({ kind: "field", field: "project-icon" });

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
    const { bottom } = DEFAULT_SIDEBAR_ROW_LAYOUTS.activity.lines;
    expect(isDefaultActivityRow(resetSidebarRowLayout("activity"))).toBe(true);
    expect(isDefaultActivityRow(sidebarRowLayoutPreset("activity", "detailed"))).toBe(false);
    const populated = (field: string) => field !== "environment" && field !== "running-subagents";
    const drawn = pruneRenderedLineItems(bottom, populated);
    expect(drawn).toEqual([
      { kind: "field", field: "pull-request", display: "icon-and-number" },
      { kind: "field", field: "linked-issues" },
      { kind: "spacer" },
      { kind: "field", field: "provider" },
    ]);
    // A spacer that stood before the provider's mark already draws the same line.
    expect(
      pruneRenderedLineItems(
        [computer, subagents, pullRequest, issues, spacer, provider],
        populated,
      ),
    ).toEqual(drawn);
    // With the computer named, the person's own order stands.
    expect(pruneRenderedLineItems(bottom, () => true)).toEqual(bottom);
    // A pull request alone needs no spacer; a line the person starts with one keeps it.
    const onlyPullRequest = (field: string) => field === "pull-request";
    expect(pruneRenderedLineItems(bottom, onlyPullRequest)).toEqual([pullRequest]);
    expect(pruneRenderedLineItems([spacer, pullRequest], onlyPullRequest)).toEqual([
      spacer,
      pullRequest,
    ]);
  });

  it("updates display styles, row height mode, and legacy boolean projections", () => {
    let activity = resetSidebarRowLayout("activity");
    activity = setSidebarRowTitleDisplay(activity, "two-lines");
    activity = setSidebarRowItemDisplay(activity, "environment", "icon-only");
    activity = setSidebarRowHeightMode(activity, "uniform");

    expect(activity.lines.middle[0]).toEqual({
      kind: "field",
      field: "title",
      display: "two-lines",
    });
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

  it("gives a thread at rest one line: its Project's mark, its title, its linked work and its time", () => {
    for (const view of ["activity", "projects"] as const) {
      for (const preset of ["default", "compact", "detailed"] as const) {
        const resting = restingSidebarRowLayout(sidebarRowLayoutPreset(view, preset), view);
        expect(resting.lines.top.slice(0, 3)).toEqual([
          { kind: "field", field: "project-icon" },
          { kind: "field", field: "title", display: "one-line" },
          { kind: "spacer" },
        ]);
        // The labelled time alone on the second line folds onto the title's.
        expect(resting.lines.middle).toEqual([
          { kind: "field", field: "time-and-status", display: "with-label" },
        ]);
        expect(resting.lines.bottom).toEqual([]);
        expect(resting.rowHeight).toBe("fit");
      }
    }
    expect(
      restingSidebarRowLayout(DEFAULT_SIDEBAR_ROW_LAYOUTS.activity, "activity").lines.top.slice(3),
    ).toEqual([
      { kind: "field", field: "pull-request", display: "icon-and-number" },
      { kind: "field", field: "linked-issues" },
    ]);
  });

  it("keeps the facts a person hid off a thread at rest, and one line under a taller row", () => {
    const layout: SidebarRowLayout = {
      lines: {
        top: [{ kind: "field", field: "title", display: "two-lines" }],
        middle: [{ kind: "field", field: "provider" }],
        bottom: [{ kind: "field", field: "live-step" }],
      },
      rowHeight: "uniform",
    };
    expect(restingSidebarRowLayout(layout, "activity")).toEqual({
      lines: {
        top: [{ kind: "field", field: "title", display: "one-line" }, { kind: "spacer" }],
        middle: [],
        bottom: [],
      },
      rowHeight: "fit",
    });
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
      const [first, ...carried] = detailed.lines.bottom;
      if (first === undefined) throw new Error("The detailed row names the computer.");
      const saved = {
        ...detailed,
        lines: {
          ...detailed.lines,
          bottom: [first, spacer, ...carried.filter((item) => item.kind !== "spacer")],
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

    const shifted = shiftSidebarRowItemInLine(resetSidebarRowLayout("activity"), "top", 0, "right");
    expect(shifted.lines.top[0]).toEqual({ kind: "field", field: "project-name" });
    expect(shifted.lines.top[1]).toEqual({ kind: "field", field: "project-icon" });

    const withNewSpacer = moveSidebarRowItem(
      resetSidebarRowLayout("projects"),
      { zone: "new-spacer" },
      { zone: "bottom", index: 0 },
    );
    expect(withNewSpacer.lines.bottom[0]).toEqual({ kind: "spacer" });

    const withoutPullRequest = moveSidebarRowItem(
      resetSidebarRowLayout("activity"),
      { zone: "bottom", index: 3 },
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
    expect(updatedDisplays.lines.top[3]).toEqual({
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

  it("keeps how a fact was drawn while it is off the row, and only then", () => {
    const row = setSidebarRowPullRequestDisplay(resetSidebarRowLayout("activity"), "with-checks");
    const compact = keepHiddenSidebarRowDisplays(
      row,
      sidebarRowLayoutPreset("activity", "compact"),
    );
    expect(hiddenSidebarRowSlotItem(compact, "pull-request")).toMatchObject({
      display: "with-checks",
    });
    // The kept choice draws nothing, so the row still counts as the preset.
    expect(matchingSidebarRowLayoutPreset(compact, "activity")).toBe("compact");

    const chosen = setHiddenSidebarRowDisplays(compact, { "pull-request": "icon-only" });
    const shown = keepHiddenSidebarRowDisplays(
      chosen,
      moveSidebarRowItem(
        chosen,
        {
          zone: "hidden",
          field: "pull-request",
          item: hiddenSidebarRowSlotItem(chosen, "pull-request"),
        },
        { zone: "bottom", index: 0 },
      ),
    );
    expect(shown.lines.bottom[0]).toMatchObject({ field: "pull-request", display: "icon-only" });
    expect(shown.hiddenDisplays).not.toHaveProperty("pull-request");
  });

  it("draws a thread in a group on two lines, from the fields the person's layout keeps", () => {
    const fields = (line: SidebarRowLayout["lines"]["top"]) =>
      line.map((item) => (item.kind === "spacer" ? "|" : item.field));
    const grouped = groupedSidebarRowLayout(DEFAULT_SIDEBAR_ROW_LAYOUTS.activity);
    expect(fields(grouped.lines.top)).toEqual(["project-icon", "title", "|", "time-and-status"]);
    expect(fields(grouped.lines.middle)).toEqual([
      "environment",
      "|",
      "running-subagents",
      "pull-request",
      "linked-issues",
      "provider",
    ]);
    expect(grouped.lines.bottom).toEqual([]);

    // A field the person took off the row stays off here.
    const bare = groupedSidebarRowLayout({
      lines: {
        top: [{ kind: "field", field: "title", display: "one-line" }],
        middle: [],
        bottom: [],
      },
      rowHeight: "fit",
    });
    expect(fields(bare.lines.top)).toEqual(["title", "|"]);
    expect(fields(bare.lines.middle)).toEqual(["|"]);
  });
});
