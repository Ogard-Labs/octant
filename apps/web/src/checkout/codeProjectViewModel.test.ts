import { describe, expect, it } from "vitest";
import {
  ALL_CODE_PROJECTS_VIEW_ID,
  ALL_PROJECT_VIEW_PREFERENCES_STORAGE_KEY,
  ALL_PROJECT_VIEWS_STORAGE_KEY,
  CODE_PROJECT_VIEW_ICONS,
  CHECKOUT_PROJECT_VIEW_PREFERENCES_STORAGE_KEY,
  CHECKOUT_PROJECT_VIEWS_STORAGE_KEY,
  SHARED_VIEW_PREFIX,
  FOLDER_PROJECT_VIEW_PREFERENCES_STORAGE_KEY,
  FOLDER_PROJECT_VIEWS_STORAGE_KEY,
  createCodeProjectView,
  defaultProjectViewPreferences,
  deleteCodeProjectView,
  filterProjectViewThreads,
  filterProjectsForView,
  projectViewActivityRangeError,
  projectViewActivityRange,
  projectViewEnvironmentOptionsFromHosts,
  readCodeProjectViewState,
  readProjectViewPreferences,
  readProjectViewState,
  selectCodeProjectView,
  updateCodeProjectViewFilters,
  visibleCodeProjects,
  withSharedProjectViews,
  writeCodeProjectViewState,
  writeProjectViewPreferences,
  writeProjectViewState,
} from "./codeProjectViewModel";

const alpha = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "octant",
};
const beta = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "auroradocs",
};

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key) {
      return map.get(key) ?? null;
    },
    key() {
      return null;
    },
    removeItem(key) {
      map.delete(key);
    },
    setItem(key, value) {
      map.set(key, value);
    },
  };
}

describe("codeProjectViewModel", () => {
  it("defaults to every checkout Project and persists a named subset", () => {
    const storage = memoryStorage();
    expect(readCodeProjectViewState(storage)).toEqual({
      activeViewId: ALL_CODE_PROJECTS_VIEW_ID,
      views: [],
    });
    expect(visibleCodeProjects([alpha, beta], readCodeProjectViewState(storage))).toEqual([
      alpha,
      beta,
    ]);

    const created = createCodeProjectView(readCodeProjectViewState(storage), {
      id: "view-main",
      name: "  Main  ",
      projectIds: [alpha.id, alpha.id, "missing"],
    });
    writeCodeProjectViewState(created, storage);

    expect(storage.getItem(CHECKOUT_PROJECT_VIEWS_STORAGE_KEY)).toContain("Main");
    const restored = readCodeProjectViewState(storage);
    expect(restored.activeViewId).toBe("view-main");
    expect(restored.views).toEqual([
      {
        id: "view-main",
        name: "Main",
        projectIds: [alpha.id, "missing"],
        icon: "folder",
        color: "neutral",
      },
    ]);
    expect(visibleCodeProjects([alpha, beta], restored)).toEqual([alpha]);
  });

  it("falls back to all Projects when the saved view is missing or corrupt", () => {
    const storage = memoryStorage({
      [CHECKOUT_PROJECT_VIEWS_STORAGE_KEY]: "{not-json",
    });
    expect(readCodeProjectViewState(storage).activeViewId).toBe(ALL_CODE_PROJECTS_VIEW_ID);

    const selected = selectCodeProjectView(
      {
        activeViewId: "view-main",
        views: [
          {
            id: "view-main",
            name: "Main",
            projectIds: [alpha.id],
            icon: "folder",
            color: "neutral",
          },
        ],
      },
      "missing",
    );
    expect(selected.activeViewId).toBe(ALL_CODE_PROJECTS_VIEW_ID);
    expect(visibleCodeProjects([alpha, beta], selected)).toEqual([alpha, beta]);
  });

  it("persists a view icon and color and normalizes unknown values to defaults", () => {
    const storage = memoryStorage();
    writeCodeProjectViewState(
      createCodeProjectView(readCodeProjectViewState(storage), {
        id: "view-main",
        name: "Main",
        projectIds: [alpha.id],
        icon: "rocket",
        color: "purple",
      }),
      storage,
    );
    expect(readCodeProjectViewState(storage).views[0]).toMatchObject({
      icon: "rocket",
      color: "purple",
    });

    storage.setItem(
      CHECKOUT_PROJECT_VIEWS_STORAGE_KEY,
      JSON.stringify({
        activeViewId: "view-main",
        views: [{ id: "view-main", name: "Main", projectIds: [alpha.id], icon: "nope", color: 42 }],
      }),
    );
    expect(readCodeProjectViewState(storage).views[0]).toMatchObject({
      icon: "folder",
      color: "neutral",
    });
  });

  it("reads a view saved with the retired Git folder icon as a plain folder", () => {
    const storage = memoryStorage();
    storage.setItem(
      CHECKOUT_PROJECT_VIEWS_STORAGE_KEY,
      JSON.stringify({
        activeViewId: "view-main",
        views: [
          {
            id: "view-main",
            name: "Main",
            projectIds: [alpha.id],
            icon: "folder-git",
            color: "teal",
          },
        ],
      }),
    );

    expect(readCodeProjectViewState(storage).views[0]).toMatchObject({
      name: "Main",
      icon: "folder",
      color: "teal",
    });
    expect(CODE_PROJECT_VIEW_ICONS).not.toContain("folder-git");
  });

  it("rejects the reserved All Projects label", () => {
    const next = createCodeProjectView(readCodeProjectViewState(), {
      id: "view-all",
      name: "All Projects",
      projectIds: [alpha.id],
    });
    expect(next).toEqual({
      activeViewId: ALL_CODE_PROJECTS_VIEW_ID,
      views: [],
    });
  });

  it("deletes a custom view and returns to all Projects", () => {
    const next = deleteCodeProjectView(
      {
        activeViewId: "view-main",
        views: [
          {
            id: "view-main",
            name: "Main",
            projectIds: [alpha.id],
            icon: "folder",
            color: "neutral",
          },
        ],
      },
      "view-main",
    );
    expect(next).toEqual({
      activeViewId: ALL_CODE_PROJECTS_VIEW_ID,
      views: [],
    });
  });

  it("keeps folder and checkout Project View sets separate", () => {
    const storage = memoryStorage();
    const workView = createCodeProjectView(readProjectViewState("work", storage), {
      id: "view-work",
      name: "Writing",
      projectIds: [alpha.id],
    });
    writeProjectViewState("work", workView, storage);

    expect(storage.getItem(FOLDER_PROJECT_VIEWS_STORAGE_KEY)).toContain("Writing");
    expect(storage.getItem(CHECKOUT_PROJECT_VIEWS_STORAGE_KEY)).toBeNull();
    expect(readProjectViewState("work", storage).activeViewId).toBe("view-work");
    expect(readProjectViewState("code", storage).activeViewId).toBe(ALL_CODE_PROJECTS_VIEW_ID);
  });

  it("keeps both local selections addressable when IDs and names collide across lists", () => {
    const storage = memoryStorage();
    const code = createCodeProjectView(readProjectViewState("code", storage), {
      id: "focus",
      name: "Focus",
      icon: "terminal",
      projectIds: [alpha.id],
    });
    const work = createCodeProjectView(readProjectViewState("work", storage), {
      id: "focus",
      name: "FOCUS",
      color: "purple",
      projectIds: [beta.id],
      filters: { ...defaultProjectViewPreferences().filters, sorting: "created" },
    });
    writeProjectViewState("code", code, storage);
    writeProjectViewState("work", work, storage);
    expect(readProjectViewState("all", storage).activeViewId).toBe("all");
    writeProjectViewState("code", selectCodeProjectView(code, "all"), storage);

    const merged = readProjectViewState("all", storage);
    const [first, second] = merged.views;
    expect(merged.views).toMatchObject([
      { name: "Focus", icon: "terminal", projectIds: [alpha.id] },
      { color: "purple", projectIds: [beta.id], filters: { sorting: "created" } },
    ]);
    expect(first?.id).not.toBe(second?.id);
    expect(first?.name.toLowerCase()).not.toBe(second?.name.toLowerCase());
    expect(merged.activeViewId).toBe(second?.id);
    const pinned = { ...beta, pinned: true };
    expect(visibleCodeProjects([alpha, pinned], merged)).toEqual([pinned]);
    expect(readProjectViewState("all", storage)).toEqual(merged);

    const afterDelete = deleteCodeProjectView(merged, merged.activeViewId);
    writeProjectViewState("all", afterDelete, storage);
    expect(storage.getItem(ALL_PROJECT_VIEWS_STORAGE_KEY)).toBeTruthy();
    expect(readProjectViewState("all", storage)).toEqual(afterDelete);
    expect(readProjectViewState("work", storage)).toEqual(work);
    expect(readProjectViewState("code", storage).views).toEqual(code.views);
    writeProjectViewState("all", deleteCodeProjectView(afterDelete, "focus"), storage);
    expect(readProjectViewState("all", storage).views).toEqual([]);
  });

  it("combines legacy All Projects choices until the unified list saves its own", () => {
    const storage = memoryStorage({
      [CHECKOUT_PROJECT_VIEW_PREFERENCES_STORAGE_KEY]: JSON.stringify({
        filters: { sorting: "created", environmentIds: ["local"], statuses: ["working"] },
      }),
      [FOLDER_PROJECT_VIEW_PREFERENCES_STORAGE_KEY]: JSON.stringify({
        filters: { grouping: "status", environmentIds: ["host"], statuses: ["failed"] },
      }),
      [CHECKOUT_PROJECT_VIEWS_STORAGE_KEY]: "{not-json",
      [FOLDER_PROJECT_VIEWS_STORAGE_KEY]: JSON.stringify({
        activeViewId: "only",
        views: [{ id: "only", name: "Notes", projectIds: [beta.id] }],
      }),
    });
    expect(readProjectViewState("all", storage).activeViewId).toBe("only");
    const { filters } = readProjectViewPreferences("all", storage);
    expect(filters).toMatchObject({
      sorting: "created",
      grouping: "status",
      environmentIds: ["local", "host"],
      statuses: expect.arrayContaining(["working", "failed"]),
    });
    writeProjectViewPreferences("all", defaultProjectViewPreferences(), storage);
    expect(storage.getItem(ALL_PROJECT_VIEW_PREFERENCES_STORAGE_KEY)).toBeTruthy();
    expect(readProjectViewPreferences("all", storage)).toEqual(defaultProjectViewPreferences());
    expect(readProjectViewPreferences("code", storage).filters.environmentIds).toEqual(["local"]);
    expect(readProjectViewPreferences("work", storage).filters.environmentIds).toEqual(["host"]);
  });

  it("uses the host's current membership and scope for a shared view in both legacy stores", () => {
    const storage = memoryStorage();
    const projects = [
      { ...alpha, type: "code" },
      { ...beta, type: "chat" },
      { id: "notes", type: "work" },
    ];
    const filter = {
      id: "33333333-3333-4333-8333-333333333333",
      name: "Focus",
      mode: "all" as const,
      projectIds: [alpha.id, beta.id],
    };
    const id = SHARED_VIEW_PREFIX + filter.id;
    const shared = { hidden: { projects: [], activity: [] }, filters: [filter] };
    for (const mode of ["code", "work"] as const) {
      const state = createCodeProjectView(readProjectViewState(mode, storage), {
        ...filter,
        id,
        ...(mode === "code" ? { icon: "terminal" as const } : { color: "purple" as const }),
      });
      writeProjectViewState(mode, state, storage);
    }
    const merged = readProjectViewState("all", storage);
    expect(merged.activeViewId).toBe(id);
    expect(merged.views).toMatchObject([{ id, icon: "terminal", color: "purple" }]);
    const local = createCodeProjectView(merged, {
      id: "focus",
      name: "Focus",
      projectIds: ["notes"],
    });
    const state = withSharedProjectViews(selectCodeProjectView(local, id), shared, "all", projects);
    expect(state.views.map((view) => view.name)).toEqual(["Focus", "Focus · Shared"]);
    expect(visibleCodeProjects(projects, state)).toEqual(projects.slice(0, 2));
    const filtered = updateCodeProjectViewFilters(state, id, {
      ...defaultProjectViewPreferences().filters,
      sorting: "status",
    });
    writeProjectViewState("all", filtered, storage);
    const persisted = readProjectViewState("all", storage);
    const presentation = persisted.views.find((view) => view.id === id);
    expect(presentation).toMatchObject({ name: "Shared", projectIds: [] });
    expect(presentation).not.toHaveProperty("sharedMode");
    const edited = withSharedProjectViews(
      persisted,
      {
        ...shared,
        filters: [
          { ...filter, name: "Today", mode: "chat", projectIds: [beta.id, "notes"] },
          { ...filter, id: "work", name: "Notes", mode: "work", projectIds: ["notes"] },
          { ...filter, id: "code", name: "Build", mode: "code" },
          { ...filter, id: "coord", name: "Workers", mode: "coordinators" },
          { ...filter, id: "empty", name: "Everywhere", projectIds: [] },
          { ...filter, id: "gone", name: "Gone", mode: "work", projectIds: ["missing"] },
        ],
      },
      "all",
      projects,
    );
    expect(edited.views.map((view) => view.name)).toEqual(["Focus", "Today", "Notes", "Build"]);
    expect(edited.views[1]?.filters?.sorting).toBe("status");
    expect(edited.views[1]?.projectIds).toEqual([beta.id, "notes"]);
    expect(visibleCodeProjects(projects, edited)).toEqual([projects[1]]);
    expect(visibleCodeProjects(projects, selectCodeProjectView(edited, "shared:work"))).toEqual([
      projects[2],
    ]);
    expect(withSharedProjectViews(persisted, undefined, "all", projects).activeViewId).toBe("all");
  });

  it("restores colliding local views and a mixed phone view by source and ID", () => {
    const storage = memoryStorage();
    const filter = {
      id: "33333333-3333-4333-8333-333333333333",
      name: "Focus",
      mode: "all" as const,
      projectIds: [alpha.id, beta.id],
    };
    const shared = { hidden: { projects: [], activity: [] }, filters: [filter] };
    const sharedId = SHARED_VIEW_PREFIX + filter.id;
    const sources = [
      { mode: "work", project: alpha, icon: "star", sorting: "alphabetical" },
      { mode: "code", project: beta, icon: "terminal", sorting: "created" },
    ] as const;
    for (const { mode, project, icon, sorting } of sources) {
      const local = createCodeProjectView(readProjectViewState(mode, storage), {
        id: "view-main",
        name: "Focus",
        projectIds: [project.id],
      });
      const mixed = withSharedProjectViews(local, shared, mode, [project]);
      expect(mixed.views.map((view) => view.id)).toEqual(["view-main", sharedId]);
      const selected = createCodeProjectView(mixed, { ...filter, id: sharedId, icon });
      writeProjectViewState(mode, selected, storage);
      writeProjectViewPreferences(
        mode,
        {
          filters: { ...defaultProjectViewPreferences().filters, sorting },
        },
        storage,
      );
    }

    const renamed = { ...shared, filters: [{ ...filter, name: "Today" }] };
    for (const { mode, project, icon, sorting } of sources) {
      const local = readProjectViewState(mode, storage);
      expect(local.views).toMatchObject([
        { id: "view-main", name: "Focus", projectIds: [project.id] },
        { id: sharedId, name: "Shared", projectIds: [], icon },
      ]);
      expect(readProjectViewPreferences(mode, storage).filters.sorting).toBe(sorting);
      const restored = withSharedProjectViews(local, renamed, mode, [project]);
      expect(restored.activeViewId).toBe(sharedId);
      expect(restored.views[1]).toMatchObject({
        name: "Today",
        icon,
        projectIds: filter.projectIds,
      });
      expect(visibleCodeProjects([project, { id: "other" }], restored)).toEqual([project]);
      expect(withSharedProjectViews(local, renamed, mode, [{ id: "other" }]).views).toEqual([
        local.views[0],
      ]);
    }
  });

  it("migrates filters and keeps All Projects preferences separate from saved views", () => {
    const storage = memoryStorage({
      [CHECKOUT_PROJECT_VIEWS_STORAGE_KEY]: JSON.stringify({
        activeViewId: "view-main",
        views: [
          {
            id: "view-main",
            name: "Main",
            projectIds: [alpha.id],
            filters: {
              lifecycle: "all",
              environmentIds: ["local", "devbox", "local"],
              showEmptyProjects: false,
              grouping: "environment",
              sorting: "created",
              activity: "3-days",
            },
          },
        ],
      }),
    });

    const state = readCodeProjectViewState(storage);
    expect(state.views[0]?.filters).toEqual({
      lifecycle: "all",
      environmentIds: ["local", "devbox"],
      showEmptyProjects: false,
      grouping: "environment",
      sorting: "created",
      activity: "3-days",
    });
    expect(readProjectViewPreferences("code", storage)).toEqual(defaultProjectViewPreferences());
  });

  it("keeps the saved Project set when filter JSON is malformed", () => {
    const storage = memoryStorage({
      [CHECKOUT_PROJECT_VIEWS_STORAGE_KEY]: JSON.stringify({
        activeViewId: "view-main",
        views: [
          {
            id: "view-main",
            name: "Main",
            projectIds: [alpha.id, beta.id],
            icon: "rocket",
            color: "purple",
            filters: {
              lifecycle: "nope",
              environmentIds: 12,
              grouping: "provider",
              activity: "unread",
            },
          },
        ],
      }),
    });
    const restored = readCodeProjectViewState(storage);
    expect(restored.views[0]).toMatchObject({
      id: "view-main",
      name: "Main",
      projectIds: [alpha.id, beta.id],
      icon: "rocket",
      color: "purple",
      filters: defaultProjectViewPreferences().filters,
    });
    expect(visibleCodeProjects([alpha, beta], restored)).toEqual([alpha, beta]);
  });

  it("offers Local plus named connected hosts and never a host the window did not report", () => {
    expect(projectViewEnvironmentOptionsFromHosts([])).toEqual([{ id: "local", name: "Local" }]);
    expect(
      projectViewEnvironmentOptionsFromHosts([
        { hostId: "local", displayName: "This Mac" },
        { hostId: "devbox", displayName: "Devbox" },
        { hostId: "gone", displayName: "   " },
      ]),
    ).toEqual([
      { id: "local", name: "Local" },
      { id: "devbox", name: "Devbox" },
    ]);
  });

  it("filters Projects by lifecycle and only passed environment metadata", () => {
    const state = updateCodeProjectViewFilters(
      createCodeProjectView(readCodeProjectViewState(), {
        id: "view-main",
        name: "Main",
        projectIds: [alpha.id, beta.id],
      }),
      "view-main",
      {
        ...defaultProjectViewPreferences().filters,
        lifecycle: "archived",
        environmentIds: ["devbox"],
      },
    );
    const projects = [
      { ...alpha, lifecycle: "active" as const },
      { ...beta, lifecycle: "archived" as const },
      { id: "33333333-3333-4333-8333-333333333333", lifecycle: "archived" as const },
    ];
    expect(
      filterProjectsForView(
        projects,
        state,
        defaultProjectViewPreferences(),
        new Map([[beta.id, { id: "devbox", name: "Devbox" }]]),
      ),
    ).toEqual([projects[1]]);
  });

  it("uses inclusive server updatedAt windows for activity filters", () => {
    const now = new Date("2026-08-23T15:00:00.000Z");
    const filters = {
      ...defaultProjectViewPreferences().filters,
      activity: "3-days" as const,
    };
    expect(
      filterProjectViewThreads(
        [
          { id: "today", updatedAt: "2026-08-23T00:00:00.000Z" },
          { id: "boundary", updatedAt: "2026-08-21T00:00:00.000Z" },
          { id: "old", updatedAt: "2026-08-20T21:59:59.000Z" },
          { id: "unknown" },
        ],
        filters,
        now,
      ),
    ).toEqual([
      { id: "today", updatedAt: "2026-08-23T00:00:00.000Z" },
      { id: "boundary", updatedAt: "2026-08-21T00:00:00.000Z" },
    ]);
    expect(
      projectViewActivityRange(
        { ...filters, activity: "custom", activityRange: { from: "2026-08-22", to: "2026-08-23" } },
        now,
      ),
    ).toMatchObject({
      from: new Date("2026-08-22T00:00:00"),
    });
  });

  it("refuses rollover dates and reversed custom activity ranges", () => {
    const defaults = defaultProjectViewPreferences().filters;
    const rollover = {
      ...defaults,
      activity: "custom" as const,
      activityRange: { from: "2026-02-31", to: "2026-03-03" },
    };
    const reversed = {
      ...defaults,
      activity: "custom" as const,
      activityRange: { from: "2026-08-23", to: "2026-08-22" },
    };

    expect(projectViewActivityRangeError(rollover)).toBe("Choose a valid start date.");
    expect(projectViewActivityRange(rollover)).toBeUndefined();
    expect(
      readProjectViewPreferences(
        "code",
        memoryStorage({
          "octant.code.project-view-preferences.v1": JSON.stringify({ filters: rollover }),
        }),
      ).filters.activityRange,
    ).toEqual({ to: "2026-03-03" });
    expect(projectViewActivityRangeError(reversed)).toBe(
      "Start date must be on or before end date.",
    );
    expect(projectViewActivityRange(reversed)).toBeUndefined();
    expect(
      filterProjectViewThreads([{ id: "kept", updatedAt: "2026-08-22T10:00:00.000Z" }], reversed),
    ).toEqual([{ id: "kept", updatedAt: "2026-08-22T10:00:00.000Z" }]);
  });
});
