import type { BindingRevisionId, ProjectId, ProjectSummary } from "@octant/contracts/projects";
import { describe, expect, it } from "vitest";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { sidebarProjects, sidebarSearchRows, sidebarThreads } from "./sidebarThreads";

const chat = { id: "chat", type: "chat", lifecycle: "active" } as ProjectSummary;
const work = { id: "work", type: "work", lifecycle: "active" } as ProjectSummary;
const code = { id: "code", type: "code", lifecycle: "active" } as ProjectSummary;
const scratch = { ...code, id: "scratch" as ProjectId, origin: "scratch" } as ProjectSummary;
const archived = { ...work, id: "archived" as ProjectId, lifecycle: "archived" } as ProjectSummary;
const allProjects = [chat, work, code, scratch, archived];
const serverProject = {
  projectId: "remote" as ProjectId,
  name: "Site",
  location: "build:site",
};
const input: Parameters<typeof sidebarThreads>[0] = {
  allProjects,
  readyModes: ["chat", "work", "code"],
  coordinators: false,
  server: { projects: [serverProject], folderProjects: [] },
  navigation: {
    markedFolderlessThreadNavigation: [
      { threadId: "conversation", title: "Discussion", toolsOff: true },
    ],
    folderProjectThreads: [
      { threadId: "brief", title: "Write", projectId: work.id },
      { threadId: "lead", title: "Coordinate", projectId: work.id, coordinator: true },
    ],
    checkoutSidebarThreads: [
      { threadId: "scratch-code", title: "Experiment", projectId: scratch.id },
      { threadId: "build", title: "Build", projectId: serverProject.projectId },
      { threadId: "worker", title: "Child", projectId: code.id, coordinatorThreadId: "parent" },
    ],
    withProviderMark: (row: ThreadNavigationItem) => ({ ...row, providerInstanceId: "agent" }),
  },
};

describe("unified sidebar sources", () => {
  it("lists exactly the enabled real Projects in their lifecycle, keeping scratch threads", () => {
    expect(sidebarProjects(allProjects, input.readyModes)).toEqual({
      active: [chat, work, code],
      archived: [archived],
      authorizedScratchProjectIds: new Set([scratch.id]),
    });
    expect(sidebarProjects(allProjects, ["code"])).toEqual({
      active: [code],
      archived: [],
      authorizedScratchProjectIds: new Set([scratch.id]),
    });
    expect(sidebarProjects(allProjects, ["work"])).toEqual({
      active: [work],
      archived: [archived],
      authorizedScratchProjectIds: new Set(),
    });
    const { local, remote, serverProjects } = sidebarThreads(input);
    expect(local.map((row) => row.threadId)).toEqual([
      "conversation",
      "brief",
      "lead",
      "scratch-code",
      "worker",
    ]);
    expect(local[0]).toMatchObject({ mode: "chat", toolsOff: true });
    expect(local[1]).toMatchObject({ mode: "work", providerInstanceId: "agent" });
    expect(local[3]).toMatchObject({ mode: "code", projectId: scratch.id });
    expect(remote.map((row) => row.threadId)).toEqual(["build"]);
    expect(serverProjects).toEqual([serverProject]);
  });

  it("keeps ready rows when a source is disabled or unavailable and filters coordinators", () => {
    const workOnly = sidebarThreads({ ...input, readyModes: ["work"] });
    expect(workOnly.local.map((row) => row.threadId)).toEqual(["brief", "lead"]);
    expect(workOnly.remote).toEqual([]);
    expect(workOnly.serverProjects).toEqual([]);
    const filtered = sidebarThreads({ ...input, coordinators: true });
    expect(filtered.local.map((row) => row.threadId)).toEqual(["lead", "worker"]);
    expect(filtered.remote).toEqual([]);
  });

  it("keeps server Projects with the same name and different bindings distinct", () => {
    const remoteWork = {
      ...serverProject,
      projectId: "remote-work" as ProjectId,
      bindingRevisionId: "binding" as BindingRevisionId,
      location: "drafts:site",
    };
    const rows = sidebarThreads({
      ...input,
      server: { ...input.server, folderProjects: [remoteWork] },
      navigation: {
        ...input.navigation,
        folderProjectThreads: [
          { threadId: "write", title: "Site", projectId: remoteWork.projectId },
        ],
      },
    });
    expect(rows.serverProjects.map((project) => project.location)).toEqual([
      "build:site",
      "drafts:site",
    ]);
    expect(rows.remote.map((row) => [row.mode, row.projectId])).toEqual([
      ["work", remoteWork.projectId],
      ["code", serverProject.projectId],
    ]);
    expect(rows.local.some((row) => row.threadId === "write")).toBe(false);
  });

  it.each(["loading", "failed"] as const)(
    "never presents a server row as No Project while the catalog is %s",
    (catalog) => {
      const { local } = sidebarThreads({
        ...input,
        server: { catalog, projects: [], folderProjects: [] },
      });
      expect(local.map((row) => row.threadId)).not.toContain("build");
      expect(local.map((row) => row.threadId)).toContain("scratch-code");
    },
  );

  it("scopes local title matches and row state by Project and owning kind", () => {
    const { local, remote } = sidebarThreads(input);
    const rows = [...local, ...remote];
    const all = sidebarSearchRows(rows, undefined);
    expect(all.states.get("chat:conversation")?.toolsOff).toBe(true);
    expect(all.states.get("code:build")?.projectId).toBe(serverProject.projectId);
    expect(all.states.has("work:build")).toBe(false);
    const scoped = sidebarSearchRows(rows, [work.id, code.id]);
    expect(scoped.titles.map((row) => row.threadId)).toEqual(["brief", "lead", "worker"]);
    expect([...scoped.states.keys()]).toEqual(["work:brief", "work:lead", "code:worker"]);
    expect(sidebarSearchRows(rows, []).titles).toEqual([]);
  });
});
