import { decodeProjectId, decodeWindowId, type ProjectId } from "@octant/contracts";
import { decodeWorkspaceTab } from "@octant/contracts/shell";
import { contextKeyForProject, defaultWindowWorkspace } from "@octant/domain";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { describe, expect, it } from "vitest";
import {
  windowCanAccessCheckoutProject,
  windowCanAccessFolderProject,
} from "./windowCodeProjectAccess";

const ids = {
  window: decodeWindowId("00000000-0000-4000-8000-00000000c001"),
  bound: decodeProjectId("00000000-0000-4000-8000-00000000c010"),
  other: decodeProjectId("00000000-0000-4000-8000-00000000c011"),
};

function activeCheckoutProjects(...projectIds: ReadonlyArray<ProjectId>) {
  const allowed = new Set(projectIds.map(String));
  return (projectId: ProjectId) => allowed.has(String(projectId));
}

describe("windowCanAccessCheckoutProject", () => {
  it("refuses a window bound to one checkout Project from accessing a different active checkout Project", () => {
    const workspace = defaultWindowWorkspace(ids.window);
    const bound = {
      ...workspace,
      contextByMode: {
        ...workspace.contextByMode,
        code: contextKeyForProject("code", LOCAL_HOST_ID, ids.bound, "/repo"),
      },
    };

    expect(
      windowCanAccessCheckoutProject({
        workspace: bound,
        projectId: ids.other,
        hasActiveCheckoutProject: activeCheckoutProjects(ids.bound, ids.other),
      }),
    ).toBe(false);
  });

  it("allows a bound window to access its own active checkout Project", () => {
    const workspace = defaultWindowWorkspace(ids.window);
    const bound = {
      ...workspace,
      contextByMode: {
        ...workspace.contextByMode,
        code: contextKeyForProject("code", LOCAL_HOST_ID, ids.bound, "/repo"),
      },
    };

    expect(
      windowCanAccessCheckoutProject({
        workspace: bound,
        projectId: ids.bound,
        hasActiveCheckoutProject: activeCheckoutProjects(ids.bound, ids.other),
      }),
    ).toBe(true);
  });

  it("refuses an unbound window access to an active checkout Project until that window binds one", () => {
    expect(
      windowCanAccessCheckoutProject({
        workspace: defaultWindowWorkspace(ids.window),
        projectId: ids.other,
        hasActiveCheckoutProject: activeCheckoutProjects(ids.bound, ids.other),
      }),
    ).toBe(false);
    expect(
      windowCanAccessCheckoutProject({
        workspace: undefined,
        projectId: ids.other,
        hasActiveCheckoutProject: activeCheckoutProjects(ids.other),
      }),
    ).toBe(false);
  });

  it("never grants a bound window an inactive checkout Project even when the ids match", () => {
    const workspace = defaultWindowWorkspace(ids.window);
    const bound = {
      ...workspace,
      contextByMode: {
        ...workspace.contextByMode,
        code: contextKeyForProject("code", LOCAL_HOST_ID, ids.bound, "/repo"),
      },
    };

    expect(
      windowCanAccessCheckoutProject({
        workspace: bound,
        projectId: ids.bound,
        hasActiveCheckoutProject: activeCheckoutProjects(),
      }),
    ).toBe(false);
  });
});

describe("a window showing panes of several Projects", () => {
  const third = decodeProjectId("00000000-0000-4000-8000-00000000c012");
  const withPane = (mode: "code" | "work", projectId: ProjectId | undefined) => {
    const workspace = defaultWindowWorkspace(ids.window);
    const pane = workspace.layouts[mode];
    if (pane.kind !== "pane") throw new Error("expected pane");
    return {
      ...workspace,
      layouts: {
        ...workspace.layouts,
        [mode]:
          projectId === undefined
            ? pane
            : {
                ...pane,
                // A pane showing that Project's own tab; a welcome reaches nothing.
                surface: decodeWorkspaceTab({
                  kind: "project",
                  id: pane.surface.id,
                  projectId,
                  mode,
                  title: "Other Project",
                }),
                context: contextKeyForProject(mode, LOCAL_HOST_ID, projectId, "/other"),
              },
      },
      contextByMode: {
        ...workspace.contextByMode,
        [mode]: contextKeyForProject(mode, LOCAL_HOST_ID, ids.bound, "/repo"),
      },
    };
  };

  it("reaches a Project shown in one of its Code panes, and no Project it does not show", () => {
    const active = activeCheckoutProjects(ids.bound, ids.other, third);
    const shown = withPane("code", ids.other);
    for (const [projectId, expected] of [
      [ids.bound, true],
      [ids.other, true],
      [third, false],
    ] as const) {
      expect(
        windowCanAccessCheckoutProject({
          workspace: shown,
          projectId,
          hasActiveCheckoutProject: active,
        }),
      ).toBe(expected);
    }
    // Once the pane shows the lead's Project again, the other is out of reach.
    expect(
      windowCanAccessCheckoutProject({
        workspace: withPane("code", undefined),
        projectId: ids.other,
        hasActiveCheckoutProject: active,
      }),
    ).toBe(false);
  });

  it("reaches a server folder Project shown beside a local one only while its pane shows it", () => {
    const shown = withPane("work", ids.other);
    const pane = shown.layouts.work;
    if (pane.kind !== "pane") throw new Error("expected pane");
    // A server Project holds no folder on this host: its pane's context has no bound root.
    const serverPane = {
      ...shown,
      layouts: {
        ...shown.layouts,
        work: {
          ...pane,
          context: {
            ...contextKeyForProject("work", LOCAL_HOST_ID, ids.other, "/x"),
            boundRoot: null,
          },
        },
      },
    };
    expect(windowCanAccessFolderProject({ workspace: serverPane, projectId: ids.other })).toBe(
      true,
    );
    expect(windowCanAccessFolderProject({ workspace: serverPane, projectId: ids.bound })).toBe(
      true,
    );
    expect(
      windowCanAccessFolderProject({
        workspace: withPane("work", undefined),
        projectId: ids.other,
      }),
    ).toBe(false);
  });

  it("reaches a folder Project shown in one of its Work panes only while the pane shows it", () => {
    expect(
      windowCanAccessFolderProject({
        workspace: withPane("work", ids.other),
        projectId: ids.other,
      }),
    ).toBe(true);
    expect(
      windowCanAccessFolderProject({
        workspace: withPane("work", undefined),
        projectId: ids.other,
      }),
    ).toBe(false);
  });
});
