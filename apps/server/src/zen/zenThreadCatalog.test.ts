import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  LOCAL_HOST_ID,
  type ThreadWithoutFolder,
  type CodeCheckoutIdentity,
  type ThreadWithCheckout,
  type ThreadWithFolderGrant,
  type ProductSurfaceSettings,
  type ProjectBootstrap,
  type WindowId,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { ZenThreadCatalog } from "./zenThreadCatalog";

const ids = {
  window: "00000000-0000-4000-8000-000000000001" as WindowId,
  memoryProject: "00000000-0000-4000-8000-000000000011",
  workProject: "00000000-0000-4000-8000-000000000012",
  codeProject: "00000000-0000-4000-8000-000000000013",
  archivedProject: "00000000-0000-4000-8000-000000000014",
  folderlessThread: "00000000-0000-4000-8000-000000000021",
  folderThread: "00000000-0000-4000-8000-000000000022",
  checkoutThread: "00000000-0000-4000-8000-000000000023",
  hiddenThread: "00000000-0000-4000-8000-000000000024",
  binding: "00000000-0000-4000-8000-000000000031",
  repository: "00000000-0000-4000-8000-000000000032",
  checkout: "00000000-0000-4000-8000-000000000033",
  provider: "00000000-0000-4000-8000-000000000034",
} as const;

const timestamp = "2026-07-28T12:00:00.000Z";

function projectBootstrap(): ProjectBootstrap {
  return {
    active: [
      project(ids.memoryProject, "chat", "Release"),
      project(ids.workProject, "work", "Research"),
      project(ids.codeProject, "code", "Octant"),
    ],
    archived: [project(ids.archivedProject, "chat", "Archived")],
    availability: [
      { projectId: ids.workProject, status: "available", observedAt: timestamp },
      { projectId: ids.codeProject, status: "available", observedAt: timestamp },
    ],
    memory: [],
  } as unknown as ProjectBootstrap;
}

function project(id: string, type: ThreadRoute, name: string) {
  return {
    id,
    type,
    name,
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...(type === "chat" ? {} : { binding: { canonicalRoot: `/tmp/${name}` } }),
    ...(type === "code" ? { codeAccessPersistence: "current-session" } : {}),
  };
}

function folderlessThread(
  id: string = ids.folderlessThread,
  projectId: string = ids.memoryProject,
): ThreadWithoutFolder {
  return {
    id,
    projectId,
    title: "Release blocker",
    lifecycle: "active",
    providerInstanceId: ids.provider,
    modelId: "model-local",
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be concise.",
    version: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
  } as unknown as ThreadWithoutFolder;
}

function folderThread(): ThreadWithFolderGrant {
  return {
    id: ids.folderThread,
    access: "ask-first",
    projectId: ids.workProject,
    title: "Release blocker",
    lifecycle: "archived",
    providerInstanceId: ids.provider,
    modelId: "model-local",
    version: 1,
    createdAt: timestamp,
    updatedAt: "2026-07-28T12:01:00.000Z",
  } as unknown as ThreadWithFolderGrant;
}

function checkoutThread(): ThreadWithCheckout {
  return {
    id: ids.checkoutThread,
    projectId: ids.codeProject,
    bindingRevisionId: ids.binding,
    repositoryId: ids.repository,
    checkoutId: ids.checkout,
    title: "Release blocker",
    lifecycle: "waiting",
    providerInstanceId: ids.provider,
    modelId: "model-local",
    executionPolicy: "approval-gated",
    permissionPersistence: "session-only",
    deliveryTarget: {
      branchIntent: "feature/release",
      remoteName: "origin",
      proposedBaseRepository: "octant",
      proposedBaseBranch: "development",
      outcomeKind: "opened-pr",
      confirmedAt: timestamp,
    },
    version: 1,
    createdAt: timestamp,
    updatedAt: "2026-07-28T12:02:00.000Z",
  } as unknown as ThreadWithCheckout;
}

function checkout(): CodeCheckoutIdentity {
  return {
    id: ids.checkout,
    repositoryId: ids.repository,
    kind: "existing-worktree",
    availability: "available",
    head: { kind: "branch", name: "development", oid: "a".repeat(40) },
    observedAt: timestamp,
  } as unknown as CodeCheckoutIdentity;
}

function catalog(
  options: {
    readonly settings?: ProductSurfaceSettings;
    readonly projects?: ProjectBootstrap;
    readonly codeCheckout?: CodeCheckoutIdentity;
  } = {},
) {
  return new ZenThreadCatalog({
    localHostId: LOCAL_HOST_ID,
    localHostDisplayName: "This computer",
    readSettings: () =>
      options.settings ?? { textThreadsEnabled: true, folderThreadsEnabled: true },
    readProjects: async () => options.projects ?? projectBootstrap(),
    readThreads: () => [
      folderThread(),
      checkoutThread(),
      folderlessThread(),
      folderlessThread(ids.hiddenThread, ids.archivedProject),
      {
        ...folderlessThread("00000000-0000-4000-8000-000000000025"),
        projectId: undefined,
        toolsOff: true,
        restartContinuationOff: true,
        title: "Private question",
      },
    ],
    readCodeCheckout: () => options.codeCheckout ?? checkout(),
  });
}

describe("ZenThreadCatalog", () => {
  it("omits Tools off titles from assistant search", async () => {
    expect(await catalog().search(ids.window, "Private question")).toEqual([]);
  });

  it("aggregates source-qualified duplicate titles across authorized Projects and modes", async () => {
    const entries = await catalog().search(ids.window, "release blocker");

    expect(entries).toHaveLength(3);
    expect(entries.map((entry) => entry.catalogRef)).toEqual([
      `code:${ids.checkoutThread}`,
      `work:${ids.folderThread}`,
      `chat:${ids.folderlessThread}`,
    ]);
    expect(entries.map((entry) => [entry.mode, entry.projectLabel, entry.status])).toEqual([
      ["code", "Octant", "waiting"],
      ["work", "Research", "archived"],
      ["chat", "Release", "active"],
    ]);
    expect(entries.every((entry) => entry.hostId === LOCAL_HOST_ID)).toBe(true);
  });

  it("offers a checkout thread whose folder is not checked yet, and none whose folder is gone", async () => {
    const offered = async (availability: CodeCheckoutIdentity["availability"]) =>
      (await catalog({ codeCheckout: { ...checkout(), availability } }).search(ids.window)).some(
        (entry) => entry.mode === "code",
      );
    expect(await offered("available")).toBe(true);
    expect(await offered("waiting")).toBe(true);
    expect(await offered("unavailable")).toBe(false);
  });

  it("omits disabled modes and inaccessible project/thread metadata", async () => {
    const projects = projectBootstrap();
    const entries = await catalog({
      settings: { textThreadsEnabled: true, folderThreadsEnabled: false },
      projects: {
        ...projects,
        availability: projects.availability.map((availability) =>
          availability.projectId === ids.codeProject
            ? { ...availability, status: "unavailable" as const, reason: "Relink required." }
            : availability,
        ),
      },
    }).search(ids.window);

    expect(entries.map((entry) => entry.catalogRef)).toEqual([`chat:${ids.folderlessThread}`]);
    expect(JSON.stringify(entries)).not.toContain(ids.hiddenThread);
    expect(JSON.stringify(entries)).not.toContain(ids.folderThread);
    expect(JSON.stringify(entries)).not.toContain(ids.checkoutThread);
  });
});
