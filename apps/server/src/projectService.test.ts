import { ROUTINE_HOST_SCOPE_ID } from "./routineHostScope";
import {
  decodeThreadId,
  decodeLeasableDesktopProvider,
  decodeProjectExtraFolder,
  decodeMemoryEntryId,
  decodeProjectId,
  decodeWindowId,
  type LeasableDesktopProvider,
  type MemoryEntry,
  type Project,
} from "@octant/contracts";
import { compareProjectOrder } from "@octant/domain";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BindingReceiptStore } from "./bindingReceiptStore";
import { ConcurrencyConflict } from "./persistence/journalErrors";
import {
  Persistence,
  makePersistenceLive,
  type PersistenceService,
} from "./persistence/persistenceService";
import { OCTANT_LOCAL_ACTOR_ID } from "./shellService";
import {
  type CodeProjectRepositoryObservation,
  type ProjectServiceOptions,
  ProjectService,
} from "./projectService";
import { WorkProjectStatusFiles } from "./folder/workProjectStatusFiles";
import { approvedWorkingFolderChoices, approvedWorkingFolderRoot } from "./approvedWorkingFolders";
import { createScratchFolderPort, type ScratchFolderPort } from "./scratchFolders";
import { eventActorForPrincipal } from "./principalEventActor";
import { resolveCodeCheckoutRoot } from "./checkout/codeCheckoutRootResolver";
import { createExistingWorktreeCodeCheckoutObservation } from "./wiring/checkoutThreads";
import { ProjectRootPort } from "./projectRootPort";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000601");
const folderlessThreadId = decodeProjectId("00000000-0000-4000-8000-000000000602");
const workId = decodeProjectId("00000000-0000-4000-8000-000000000603");
const entryId = decodeMemoryEntryId("00000000-0000-4000-8000-000000000610");
const successorId = decodeMemoryEntryId("00000000-0000-4000-8000-000000000611");
const transferId = decodeMemoryEntryId("00000000-0000-4000-8000-000000000612");
const now = "2026-07-14T10:00:00.000Z";

it("issues stable folder choices and refuses removed or relinked choices without changing checkout identity", () => {
  const original = codeProject();
  const extraFolder = decodeProjectExtraFolder({
    canonicalRoot: "/approved/extra",
    addedBy: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    addedAt: now,
  });
  const project = { ...original, extraFolders: [extraFolder] };
  const choices = approvedWorkingFolderChoices(project);
  const extra = choices.find((folder) => folder.kind === "extra");
  const main = choices.find((folder) => folder.kind === "main");
  if (extra === undefined || main === undefined) throw new Error("Missing folder choices");
  expect(approvedWorkingFolderChoices(project)).toEqual(choices);
  expect(approvedWorkingFolderRoot(project, undefined, "/checkout/child")).toBe("/checkout/child");
  expect(approvedWorkingFolderRoot(project, main.id, "/checkout/child")).toBe("/checkout/child");
  expect(approvedWorkingFolderRoot(project, extra.id, "/checkout/child")).toBe("/approved/extra");
  expect(approvedWorkingFolderRoot({ ...project, extraFolders: [] }, extra.id)).toBeUndefined();
  expect(
    approvedWorkingFolderRoot(
      {
        ...project,
        extraFolders: [
          decodeProjectExtraFolder({
            ...extraFolder,
            canonicalRoot: "/approved/replaced",
            addedAt: "2026-11-06T12:00:00.000Z",
          }),
        ],
      },
      extra.id,
    ),
  ).toBeUndefined();
});

it("disambiguates approved folders that have the same final name", () => {
  const base = workProject();
  if (base.type !== "work") throw new Error("Expected Work Project");
  const folder = decodeProjectExtraFolder({
    canonicalRoot: "/approved/one/notes",
    addedAt: now,
    addedBy: base.bindingHistory[0]?.actor,
  });
  const project = {
    ...base,
    extraFolders: [folder, { ...folder, canonicalRoot: "/approved/two/notes" }],
  };
  const choices = approvedWorkingFolderChoices(project);
  expect(choices.filter((choice) => choice.kind === "extra").map((choice) => choice.label)).toEqual(
    ["/approved/one/notes", "/approved/two/notes"],
  );
});

describe("a thread started without a Project", () => {
  const defaultProjectId = decodeProjectId("00000000-0000-4000-8000-000000000620");

  it("provisions the mode's subfolder of the default folder as an ordinary Project once", async () => {
    const ensureDirectory = vi.fn(async () => undefined);
    const fixture = fixtureService({
      defaultFolder: () => "/home/ada/Documents/Octant",
      ensureDirectory,
    });

    const first = await fixture.service.executeProject(windowId, {
      kind: "ensure-default-project",
      projectId: defaultProjectId,
      expectedVersion: 0,
      projectType: "work",
      hostId: "local",
    });
    expect(first).toMatchObject({
      kind: "default-project-ensured",
      created: true,
      project: {
        id: defaultProjectId,
        type: "work",
        name: "Octant folder",
        origin: "default-folder",
        binding: { canonicalRoot: "/home/ada/Documents/Octant/Work" },
      },
    });
    expect(ensureDirectory).toHaveBeenCalledWith("/home/ada/Documents/Octant/Work");
    expect(fixture.append).toHaveBeenCalledTimes(1);

    const again = await fixture.service.executeProject(windowId, {
      kind: "ensure-default-project",
      projectId: decodeProjectId("00000000-0000-4000-8000-000000000621"),
      expectedVersion: 0,
      projectType: "work",
      hostId: "local",
    });
    expect(again).toMatchObject({
      kind: "default-project-ensured",
      created: false,
      project: { id: defaultProjectId },
    });
    expect(fixture.append).toHaveBeenCalledTimes(1);
  });

  it("keeps Work and Code default Projects apart and leaves the old one when the folder moves", async () => {
    let folder = "/home/ada/Documents/Octant";
    const fixture = fixtureService({
      defaultFolder: () => folder,
      ensureDirectory: async () => {},
      checkoutSettings: { requireGitRepository: false },
    });
    const ensure = (projectType: "work" | "code", suffix: string) =>
      fixture.service.executeProject(windowId, {
        kind: "ensure-default-project",
        projectId: decodeProjectId(`00000000-0000-4000-8000-0000000006${suffix}`),
        expectedVersion: 0,
        projectType,
        hostId: "local",
      });

    await expect(ensure("code", "30")).resolves.toMatchObject({
      created: true,
      project: { type: "code", binding: { canonicalRoot: "/home/ada/Documents/Octant/Code" } },
    });
    await expect(ensure("work", "31")).resolves.toMatchObject({
      created: true,
      project: { type: "work", binding: { canonicalRoot: "/home/ada/Documents/Octant/Work" } },
    });

    folder = "/home/ada/Octant";
    await expect(ensure("work", "32")).resolves.toMatchObject({
      created: true,
      project: { binding: { canonicalRoot: "/home/ada/Octant/Work" } },
    });
    const bootstrap = await fixture.service.bootstrap(windowId);
    expect(bootstrap.active.map((project) => project.name)).toEqual([
      "Octant folder",
      "Octant folder",
      "Octant folder",
    ]);
  });

  it("refuses a Code default Project when requireGitRepository is turned on", async () => {
    const ensureDirectory = vi.fn(async () => undefined);
    const fixture = fixtureService({
      defaultFolder: () => "/home/ada/Documents/Octant",
      ensureDirectory,
      checkoutSettings: { requireGitRepository: true },
    });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "ensure-default-project",
        projectId: defaultProjectId,
        expectedVersion: 0,
        projectType: "code",
        hostId: "local",
      }),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    expect(fixture.append).not.toHaveBeenCalled();
    // Nothing is created on disk for a refused ask.
    expect(ensureDirectory).not.toHaveBeenCalled();
  });

  it("refuses when the default folder cannot be created", async () => {
    const fixture = fixtureService({
      defaultFolder: () => "/home/ada/Documents/Octant",
      ensureDirectory: async () => {
        throw new Error("EACCES");
      },
    });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "ensure-default-project",
        projectId: defaultProjectId,
        expectedVersion: 0,
        projectType: "work",
        hostId: "local",
      }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(fixture.append).not.toHaveBeenCalled();
  });
});

describe("a thread started with No project", () => {
  const scratchId = decodeProjectId("1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d");
  const otherScratchId = decodeProjectId("1a2b3c4d-9999-4a7b-8c9d-0e1f2a3b4c5d");
  let base: string;
  beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), "octant-scratch-service-")));
  });
  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  function port(options: { readonly insideGitRepository?: boolean } = {}) {
    return createScratchFolderPort({
      resolveRoot: () => ({ status: "available", root: join(base, ".octant", "scratch") }),
      home: () => base,
      uid: process.getuid?.() ?? 0,
      today: () => "2026-12-09",
      insideGitRepository: async () => options.insideGitRepository ?? false,
    });
  }

  const person = eventActorForPrincipal(undefined);
  const create = (projectId: typeof scratchId, title = "Plan the trip") => ({
    kind: "create-scratch-project",
    projectId,
    expectedVersion: 0,
    hostId: "local",
    title,
  });
  const createCode = (projectId = scratchId) => ({ ...create(projectId), projectType: "code" });

  it("binds a private Code folder and keeps the thread's plain checkout through promotion", async () => {
    const initializeGitRepository = vi.fn(async () => ({ status: "initialized" as const }));
    const observeCodeProjectRepository = vi.fn(async () => undefined);
    const fixture = fixtureService({
      scratchFolders: port(),
      settings: { textThreadsEnabled: true, folderThreadsEnabled: false },
      initializeGitRepository,
      observeCodeProjectRepository,
    });
    const created = await fixture.service.executeProject(windowId, createCode(), person);
    if (created.kind !== "scratch-project-created" || created.project.type !== "code") {
      throw new Error("Expected a Code scratch Project");
    }
    const folder = join(base, ".octant", "scratch", "2026-12-09-plan-the-trip-1a2b3c4d");
    expect(created.project).toMatchObject({
      origin: "scratch",
      binding: { canonicalRoot: folder },
      codeAccessPersistence: "current-session",
      crossProjectThreadReads: "disabled",
    });
    expect(created.project.extraFolders).toBeUndefined();
    expect(readdirSync(folder)).toEqual([]);
    const observer = createExistingWorktreeCodeCheckoutObservation({
      projects: fixture.service,
      readProject: fixture.readProject,
      repository: {
        observe: async () => ({ status: "unavailable", reason: "not-repository" }),
      },
      clock: () => now,
      homeDirectory: () => base,
      requireGitRepository: () => false,
    });
    const { bindingRevisionId, checkout, linkedCheckouts } = await observer.observe(
      windowId,
      scratchId,
    );
    expect(checkout).toMatchObject({ kind: "plain-folder", head: { kind: "none" } });
    expect(linkedCheckouts).toBeUndefined();
    expect(observeCodeProjectRepository).not.toHaveBeenCalled();
    const thread = {
      id: decodeThreadId("00000000-0000-4000-8000-000000000901"),
      projectId: scratchId,
      bindingRevisionId,
      checkoutId: checkout.id,
      repositoryId: checkout.repositoryId,
    };
    const resolve = () =>
      resolveCodeCheckoutRoot({ thread, checkout, project: fixture.readProject(scratchId) });
    expect(await resolve()).toEqual({ kind: "plain-folder", rootPath: folder });
    const promoted = await fixture.service.executeProject(
      windowId,
      { kind: "promote-scratch-project", projectId: scratchId, expectedVersion: 1, name: "Trip" },
      person,
    );
    const { origin: _origin, ...kept } = created.project;
    expect(promoted).toEqual({
      kind: "scratch-project-promoted",
      project: { ...kept, name: "Trip", version: 2 },
    });
    expect(await resolve()).toEqual({ kind: "plain-folder", rootPath: folder });
    expect(initializeGitRepository).not.toHaveBeenCalled();
    expect(fixture.append).toHaveBeenCalledTimes(2);
  });

  it("refuses Code scratch creation before disk access for Git-required, non-owner or reused IDs", async () => {
    const scratchFolders = port();
    const prepare = vi.spyOn(scratchFolders, "prepare");
    const checkoutSettings = { requireGitRepository: true };
    const fixture = fixtureService({ scratchFolders, checkoutSettings, projects: [codeProject()] });
    await expect(
      fixture.service.executeProject(windowId, createCode(), person),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    checkoutSettings.requireGitRepository = false;
    await expect(fixture.service.executeProject(windowId, createCode())).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    await expect(
      fixture.service.executeProject(
        windowId,
        { ...createCode(workId), expectedVersion: 1 },
        person,
      ),
    ).rejects.toMatchObject({ failure: { category: "conflict" } });
    expect(prepare).not.toHaveBeenCalled();
    expect(fixture.append).not.toHaveBeenCalled();
    expect(readdirSync(base)).toEqual([]);
  });

  it("rechecks the owner after preparation before creating a private folder", async () => {
    const scratchFolders = port();
    const make = vi.spyOn(scratchFolders, "make");
    const fixture = fixtureService({ scratchFolders });
    const admissionCurrent = vi.fn(() => false).mockReturnValueOnce(true);
    await expect(
      fixture.service.executeProject(windowId, createCode(), person, { admissionCurrent }),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    expect(make).not.toHaveBeenCalled();
    expect(fixture.append).not.toHaveBeenCalled();
  });

  it("never gives Code an enclosing Git checkout, even with Work Strict off", async () => {
    const scratchFolders = port({ insideGitRepository: true });
    const make = vi.spyOn(scratchFolders, "make");
    const fixture = fixtureService({ scratchFolders, workStrict: false });
    await expect(
      fixture.service.executeProject(windowId, createCode(), person),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    expect(make).not.toHaveBeenCalled();
    expect(fixture.append).not.toHaveBeenCalled();
  });

  it("requires promotion before changing a Code scratch binding or sharing it with other agents", async () => {
    const receipts = new BindingReceiptStore();
    const { receiptId } = receipts.issue({
      windowId,
      projectType: "code",
      canonicalBinding: { canonicalRoot: "/picked/extra" },
      now: 0,
    });
    const consume = vi.spyOn(receipts, "consume");
    const fixture = fixtureService({ scratchFolders: port(), receipts, nowMs: 1 });
    await fixture.service.executeProject(windowId, createCode(), person);
    const add = { kind: "add-project-extra-folder", receiptId };
    const share = {
      kind: "change-project-cross-project-thread-reads",
      crossProjectThreadReads: "enabled",
    };
    for (const command of [
      add,
      { kind: "relink-project", receiptId },
      share,
      {
        kind: "change-code-project-delegated-code",
        delegatedCode: {
          remoteName: "origin",
          baseBranch: "main",
          outcomeKind: "opened-pr",
          confirmedAt: now,
        },
      },
    ]) {
      await expect(
        fixture.service.executeProject(
          windowId,
          { ...command, projectId: scratchId, expectedVersion: 1 },
          person,
        ),
      ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    }
    expect(consume).not.toHaveBeenCalled();
    expect(fixture.append).toHaveBeenCalledTimes(1);
    await fixture.service.executeProject(
      windowId,
      { kind: "promote-scratch-project", projectId: scratchId, expectedVersion: 1, name: "Trip" },
      person,
    );
    await expect(
      fixture.service.executeProject(
        windowId,
        { ...add, projectId: scratchId, expectedVersion: 2 },
        person,
      ),
    ).resolves.toMatchObject({ kind: "project-extra-folder-added" });
    await expect(
      fixture.service.executeProject(
        windowId,
        { ...share, projectId: scratchId, expectedVersion: 3 },
        person,
      ),
    ).resolves.toMatchObject({ project: { crossProjectThreadReads: "enabled" } });
  });

  it("refuses promotion or Git initialization after a Code scratch root becomes a link", async () => {
    const roots = new ProjectRootPort();
    const initializeGitRepository = vi.fn(async () => ({ status: "initialized" as const }));
    const fixture = fixtureService({
      scratchFolders: port(),
      validate: (type, path) => roots.validate(type, path),
      initializeGitRepository,
    });
    const created = await fixture.service.executeProject(windowId, createCode(), person);
    if (created.kind !== "scratch-project-created") throw new Error("Expected a scratch Project");
    const root = created.project.binding.canonicalRoot;
    renameSync(root, join(base, "original"));
    symlinkSync(base, root);
    const command = {
      kind: "promote-scratch-project",
      projectId: scratchId,
      expectedVersion: 1,
      name: "Trip",
    };
    for (const input of [command, { ...command, initializeGit: true }]) {
      await expect(fixture.service.executeProject(windowId, input, person)).rejects.toMatchObject({
        failure: { category: "unavailable" },
      });
    }
    expect(initializeGitRepository).not.toHaveBeenCalled();
    expect(fixture.append).toHaveBeenCalledTimes(1);
  });

  it("makes one new folder per thread named by date, title and id, and journals it as a scratch Project", async () => {
    const fixture = fixtureService({ scratchFolders: port() });
    const result = await fixture.service.executeProject(windowId, create(scratchId), person);
    const folder = join(base, ".octant", "scratch", "2026-12-09-plan-the-trip-1a2b3c4d");
    expect(result).toMatchObject({
      kind: "scratch-project-created",
      project: {
        id: scratchId,
        type: "work",
        name: "Plan the trip",
        origin: "scratch",
        binding: { canonicalRoot: folder },
      },
    });
    expect(result).not.toHaveProperty("warning");
    expect(readdirSync(join(base, ".octant", "scratch"))).toEqual([
      "2026-12-09-plan-the-trip-1a2b3c4d",
    ]);
    expect(fixture.append).toHaveBeenCalledTimes(1);
    expect(fixture.append.mock.calls[0]?.[0].events[0]).toMatchObject({
      eventName: "project.created@1",
      actor: { kind: "local-user" },
    });
  });

  it("gives two threads with the same title on the same day two folders, even when their ids start alike", async () => {
    const fixture = fixtureService({ scratchFolders: port() });
    await fixture.service.executeProject(windowId, create(scratchId), person);
    const second = await fixture.service.executeProject(
      windowId,
      createCode(otherScratchId),
      person,
    );
    expect(second).toMatchObject({
      project: {
        type: "code",
        binding: {
          canonicalRoot: join(base, ".octant", "scratch", "2026-12-09-plan-the-trip-1a2b3c4d9999"),
        },
      },
    });
    expect(readdirSync(join(base, ".octant", "scratch")).sort()).toEqual([
      "2026-12-09-plan-the-trip-1a2b3c4d",
      "2026-12-09-plan-the-trip-1a2b3c4d9999",
    ]);
  });

  it("refuses when links already stand at both names the folder could take, and follows neither", async () => {
    const root = join(base, ".octant", "scratch");
    mkdirSync(root, { recursive: true, mode: 0o700 });
    mkdirSync(join(base, "target"));
    symlinkSync(join(base, "target"), join(root, "2026-12-09-plan-the-trip-1a2b3c4d"));
    symlinkSync(join(base, "target"), join(root, "2026-12-09-plan-the-trip-1a2b3c4d5e6f"));
    const fixture = fixtureService({ scratchFolders: port() });
    await expect(
      fixture.service.executeProject(windowId, create(scratchId), person),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(fixture.append).not.toHaveBeenCalled();
    expect(readdirSync(join(base, "target"))).toEqual([]);
  });

  it("refuses a scratch root reached through a symbolic link", async () => {
    mkdirSync(join(base, "elsewhere"));
    symlinkSync(join(base, "elsewhere"), join(base, ".octant"));
    const fixture = fixtureService({ scratchFolders: port() });
    await expect(
      fixture.service.executeProject(windowId, create(scratchId), person),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(readdirSync(join(base, "elsewhere"))).toEqual([]);
  });

  it("refuses while Work is off, and makes nothing on disk", async () => {
    const fixture = fixtureService({
      scratchFolders: port(),
      settings: { textThreadsEnabled: true, folderThreadsEnabled: false },
    });
    await expect(
      fixture.service.executeProject(windowId, create(scratchId), person),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    expect(readdirSync(base)).toEqual([]);
  });

  it("under Strict refuses a scratch root inside a Git repository; outside Strict it starts and says so", async () => {
    const strict = fixtureService({
      scratchFolders: port({ insideGitRepository: true }),
      workStrict: true,
    });
    await expect(
      strict.service.executeProject(windowId, create(scratchId), person),
    ).rejects.toMatchObject({
      failure: { category: "unsupported" },
    });
    expect(strict.append).not.toHaveBeenCalled();

    const relaxed = fixtureService({
      scratchFolders: port({ insideGitRepository: true }),
      workStrict: false,
    });
    await expect(
      relaxed.service.executeProject(windowId, create(scratchId), person),
    ).resolves.toMatchObject({
      kind: "scratch-project-created",
      warning: expect.stringContaining("Git repository"),
    });
  });

  it("refuses an agent, routine, unverified remote device, and a host with no scratch folders", async () => {
    const fixture = fixtureService({ scratchFolders: port() });
    // Agent tools ask the Project service with no actor at all.
    await expect(fixture.service.executeProject(windowId, create(scratchId))).rejects.toMatchObject(
      { failure: { category: "unauthorized" } },
    );
    const scratchProject = { ...workProject(), origin: "scratch" as const };
    const scratch = fixtureService({
      projects: [scratchProject],
    });
    await expect(
      scratch.service.executeProject(windowId, {
        kind: "promote-scratch-project",
        projectId: workId,
        expectedVersion: 1,
        name: "Trip",
      }),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    expect(scratch.append).not.toHaveBeenCalled();
    await expect(
      fixture.service.executeProject(ROUTINE_HOST_SCOPE_ID, create(scratchId), person),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    const deviceActor = eventActorForPrincipal({
      kind: "remote-device",
      deviceId: "00000000-0000-4000-8000-0000000000aa",
    });
    // A remote device actor without confirmed actsAsHostPerson fails closed.
    await expect(
      fixture.service.executeProject(windowId, create(scratchId), deviceActor),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    // Even with actsAsHostPerson, a routine host scope stays refused.
    await expect(
      fixture.service.executeProject(ROUTINE_HOST_SCOPE_ID, create(scratchId), deviceActor, {
        actsAsHostPerson: true,
      }),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    const without = fixtureService({});
    await expect(
      without.service.executeProject(windowId, create(scratchId), person),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    expect(fixture.append).not.toHaveBeenCalled();
    expect(readdirSync(base)).toEqual([]);
  });

  it("admits scratch folder creation and promotion for a host-person paired device and records the device actor", async () => {
    const fixture = fixtureService({ scratchFolders: port() });
    const deviceActor = eventActorForPrincipal({
      kind: "remote-device",
      deviceId: "00000000-0000-4000-8000-0000000000aa",
    });
    const created = await fixture.service.executeProject(windowId, create(scratchId), deviceActor, {
      actsAsHostPerson: true,
    });
    expect(created).toMatchObject({
      kind: "scratch-project-created",
      project: { id: scratchId, origin: "scratch", type: "work" },
    });
    if (created.kind !== "scratch-project-created") throw new Error("Expected a scratch Project");
    expect(fixture.append.mock.calls.at(-1)?.[0].events[0]).toMatchObject({
      eventName: "project.created@1",
      actor: deviceActor,
    });

    const promoted = await fixture.service.executeProject(
      windowId,
      {
        kind: "promote-scratch-project",
        projectId: scratchId,
        expectedVersion: created.project.version,
        name: "Phone trip",
      },
      deviceActor,
      { actsAsHostPerson: true },
    );
    expect(promoted).toMatchObject({
      kind: "scratch-project-promoted",
      project: { name: "Phone trip" },
    });
    expect(fixture.append.mock.calls.at(-1)?.[0].events[0]).toMatchObject({
      eventName: "project.scratch-promoted@1",
      actor: deviceActor,
    });
  });

  it("turns into a Project in place: same folder, binding and binding history, the scratch mark gone", async () => {
    const fixture = fixtureService({ scratchFolders: port() });
    const created = await fixture.service.executeProject(windowId, create(scratchId), person);
    if (created.kind !== "scratch-project-created") throw new Error("Expected a scratch Project");
    const promoted = await fixture.service.executeProject(
      windowId,
      {
        kind: "promote-scratch-project",
        projectId: scratchId,
        expectedVersion: created.project.version,
        name: "Trip",
      },
      person,
    );
    expect(promoted).toMatchObject({ kind: "scratch-project-promoted", project: { name: "Trip" } });
    if (promoted.kind !== "scratch-project-promoted") throw new Error("Expected a promotion");
    expect(promoted.project.origin).toBeUndefined();
    expect(promoted.project.type).toBe("work");
    expect(promoted.project.binding).toEqual(created.project.binding);
    expect(promoted.project.bindingHistory).toEqual(created.project.bindingHistory);
    expect(fixture.append.mock.calls.at(-1)?.[0].events[0]).toMatchObject({
      eventName: "project.scratch-promoted@1",
      actor: { kind: "local-user" },
    });
  });

  it("refuses to turn a Project that is not a scratch folder into one", async () => {
    const fixture = fixtureService({ projects: [workProject()] });
    await expect(
      fixture.service.executeProject(
        windowId,
        {
          kind: "promote-scratch-project",
          projectId: workId,
          expectedVersion: 1,
          name: "Trip",
        },
        person,
      ),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.append).not.toHaveBeenCalled();
  });

  it("initialises Git before journaling the promotion, and journals nothing when Git fails", async () => {
    const scratch = { ...workProject(), origin: "scratch" as const };
    const failing = fixtureService({
      projects: [scratch],
      initializeGitRepository: async () => ({ status: "failed", message: "git is missing" }),
    });
    await expect(
      failing.service.executeProject(
        windowId,
        {
          kind: "promote-scratch-project",
          projectId: workId,
          expectedVersion: 1,
          name: "Trip",
          initializeGit: true,
        },
        person,
      ),
    ).rejects.toMatchObject({ failure: { category: "unavailable", message: "git is missing" } });
    expect(failing.append).not.toHaveBeenCalled();

    const initializeGitRepository = vi.fn(async () => ({ status: "initialized" as const }));
    const working = fixtureService({ projects: [scratch], initializeGitRepository });
    await expect(
      working.service.executeProject(
        windowId,
        {
          kind: "promote-scratch-project",
          projectId: workId,
          expectedVersion: 1,
          name: "Trip",
          initializeGit: true,
        },
        person,
      ),
    ).resolves.toMatchObject({ kind: "scratch-project-promoted", project: { type: "work" } });
    expect(initializeGitRepository).toHaveBeenCalledWith("/canonical/work");
  });

  it("leaves the default folder's Project and its threads where they are", async () => {
    const fixture = fixtureService({
      scratchFolders: port(),
      defaultFolder: () => "/home/ada/Octant",
      ensureDirectory: async () => {},
    });
    const ensured = await fixture.service.executeProject(windowId, {
      kind: "ensure-default-project",
      projectId: decodeProjectId("00000000-0000-4000-8000-000000000640"),
      expectedVersion: 0,
      projectType: "work",
      hostId: "local",
    });
    await fixture.service.executeProject(windowId, create(scratchId), person);
    const again = await fixture.service.executeProject(windowId, {
      kind: "ensure-default-project",
      projectId: decodeProjectId("00000000-0000-4000-8000-000000000641"),
      expectedVersion: 0,
      projectType: "work",
      hostId: "local",
    });
    expect(again).toMatchObject({ created: false, project: { id: ensured.project.id } });
    expect(again.project).toMatchObject({
      origin: "default-folder",
      binding: { canonicalRoot: "/home/ada/Octant/Work" },
    });
  });
});

describe("ProjectService", () => {
  it("observes a shared Code folder once and shows its credential-free identity on both Projects", async () => {
    const project = codeProject();
    const other = {
      ...project,
      id: decodeProjectId("00000000-0000-4000-8000-000000000642"),
      name: "Second Project",
    };
    const observeCodeProjectRepository = vi.fn(async (root: string) => {
      expect(root).toBe(project.binding.canonicalRoot);
      return {
        connectedRepository: { host: "github.com" as const, owner: "acme", repository: "octant" },
      };
    });
    const fixture = fixtureService({ projects: [project, other], observeCodeProjectRepository });

    const bootstrap = await fixture.service.bootstrap(windowId);

    expect(bootstrap.active).toMatchObject(
      [project, other].map(({ id }) => ({
        id,
        type: "code",
        connectedRepository: { host: "github.com", owner: "acme", repository: "octant" },
      })),
    );
    expect(JSON.stringify(bootstrap)).not.toContain("https://");
    expect(observeCodeProjectRepository).toHaveBeenCalledTimes(1);
  });

  it("keeps the checkout Project usable when remote identity is ambiguous", async () => {
    const project = codeProject();
    const fixture = fixtureService({
      projects: [project],
      observeCodeProjectRepository: async () => undefined,
    });

    const bootstrap = await fixture.service.bootstrap(windowId);

    expect(bootstrap.active[0]).not.toHaveProperty("connectedRepository");
  });

  it("names the one GitHub host a fork's remotes share, so its pull requests' links stay on it", async () => {
    const project = codeProject();
    const fixture = fixtureService({
      projects: [project],
      observeCodeProjectRepository: async () => ({ repositoryHost: "github.com" }),
    });

    const bootstrap = await fixture.service.bootstrap(windowId);

    expect(bootstrap.active[0]).not.toHaveProperty("connectedRepository");
    expect(bootstrap.active[0]).toMatchObject({ repositoryHost: "github.com" });
  });

  it("checks active Project identity for route authorization without probing the filesystem", () => {
    const validate = vi.fn(async (_type: "work" | "code", path: string) => ({
      canonicalRoot: path,
    }));
    const fixture = fixtureService({
      projects: [codeProject(), { ...memoryProject(), lifecycle: "archived" }],
      validate,
    });

    expect(fixture.service.hasActiveProject(workId, "code")).toBe(true);
    expect(fixture.service.hasActiveProject(workId, "work")).toBe(false);
    expect(fixture.service.hasActiveProject(folderlessThreadId, "chat")).toBe(false);
    expect(validate).not.toHaveBeenCalled();
    expect(fixture.status).not.toHaveBeenCalled();
  });

  it("validates only the requested Code root and drops changed or abandoned bindings", async () => {
    const selected = codeProject();
    const other = {
      ...codeProject(),
      id: folderlessThreadId,
      binding: { canonicalRoot: "/other" },
    };
    const validate = vi.fn(async (_type: "work" | "code", path: string) => ({
      canonicalRoot: path,
    }));
    const observeCodeProjectRepository = vi.fn();
    const fixture = fixtureService({
      projects: [selected, other],
      validate,
      observeCodeProjectRepository,
    });
    const controller = new AbortController();
    const read = () => fixture.service.validatedCodeRoot(selected.id, controller.signal);
    await expect(read()).resolves.toBe(selected.binding.canonicalRoot);
    expect(validate).toHaveBeenCalledExactlyOnceWith(
      "code",
      selected.binding.canonicalRoot,
      controller.signal,
    );
    validate.mockResolvedValueOnce({ canonicalRoot: "/moved" });
    await expect(read()).resolves.toBeUndefined();
    const pending = read();
    controller.abort();
    await expect(pending).resolves.toBeUndefined();
    await expect(read()).resolves.toBeUndefined();
    expect(validate).toHaveBeenCalledTimes(3);
    expect(observeCodeProjectRepository).not.toHaveBeenCalled();
    expect(fixture.append).not.toHaveBeenCalled();
  });

  it("bootstraps empty state and never journals availability observations", async () => {
    const fixture = fixtureService();
    await expect(fixture.service.bootstrap(windowId)).resolves.toEqual({
      active: [],
      archived: [],
      availability: [],
      memory: [],
    });
    expect(fixture.append).not.toHaveBeenCalled();
  });

  it("answers every reader within a second from one bootstrap and recomputes after a command", async () => {
    const validate = vi.fn(async (_type: "work" | "code", path: string) => ({
      canonicalRoot: path,
    }));
    const fixture = fixtureService({ projects: [codeProject()], validate });

    await fixture.service.bootstrap(windowId);
    await fixture.service.bootstrap(windowId);
    expect(validate).toHaveBeenCalledTimes(1);

    await fixture.service.executeProject(windowId, {
      kind: "create-chat-project",
      projectId: folderlessThreadId,
      expectedVersion: 0,
      name: "Research",
      hostId: "local",
    });
    const bootstrap = await fixture.service.bootstrap(windowId);
    expect(validate).toHaveBeenCalledTimes(2);
    expect(bootstrap.active.map((project) => project.name)).toContain("Research");
  });

  it("creates and mutates Projects with local-user events and optimistic versions", async () => {
    const fixture = fixtureService();
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "create-chat-project",
        projectId: folderlessThreadId,
        expectedVersion: 0,
        name: "Research",
        hostId: "local",
      }),
    ).resolves.toMatchObject({
      kind: "chat-project-created",
      project: { id: folderlessThreadId, name: "Research", type: "chat", version: 1, rank: "0/1" },
    });
    expect(fixture.append.mock.calls[0]?.[0]).toMatchObject({
      aggregate: { aggregateType: "project", aggregateId: folderlessThreadId },
      expectedVersion: 0,
      events: [
        {
          eventName: "project.created@1",
          actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        },
      ],
    });

    await expect(
      fixture.service.executeProject(windowId, {
        kind: "rename-project",
        projectId: folderlessThreadId,
        expectedVersion: 1,
        name: "Signals",
      }),
    ).resolves.toMatchObject({ kind: "project-renamed", project: { name: "Signals", version: 2 } });

    await expect(
      fixture.service.executeProject(windowId, {
        kind: "change-project-lifecycle",
        projectId: folderlessThreadId,
        expectedVersion: 2,
        lifecycle: "archived",
      }),
    ).resolves.toMatchObject({
      kind: "project-lifecycle-changed",
      project: { lifecycle: "archived", version: 3 },
    });
  });

  it("notifies server-internal listeners after an active folder Project is archived", async () => {
    const fixture = fixtureService({ projects: [workProject()] });
    const archived = vi.fn();
    fixture.service.onWorkProjectArchived(archived);

    await fixture.service.executeProject(windowId, {
      kind: "change-project-lifecycle",
      projectId: workId,
      expectedVersion: 1,
      lifecycle: "archived",
    });

    expect(archived).toHaveBeenCalledWith(
      expect.objectContaining({ id: workId, type: "work", lifecycle: "archived" }),
    );
  });

  it("notifies onProjectArchived listeners when either a Work or Code Project is archived", async () => {
    const code = {
      ...codeProject(),
      id: decodeProjectId("00000000-0000-4000-8000-000000000699"),
    };
    const fixture = fixtureService({ projects: [workProject(), code] });
    const archivedIds: Array<string> = [];
    fixture.service.onProjectArchived((project) => archivedIds.push(String(project.id)));

    await fixture.service.executeProject(windowId, {
      kind: "change-project-lifecycle",
      projectId: code.id,
      expectedVersion: code.version,
      lifecycle: "archived",
    });
    await fixture.service.executeProject(windowId, {
      kind: "change-project-lifecycle",
      projectId: workId,
      expectedVersion: 1,
      lifecycle: "archived",
    });

    expect(archivedIds).toEqual([String(code.id), String(workId)]);
  });

  it("rejects duplicate IDs and stale versions before appending", async () => {
    const fixture = fixtureService({ projects: [memoryProject()] });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "create-chat-project",
        projectId: folderlessThreadId,
        expectedVersion: 0,
        name: "Duplicate",
        hostId: "local",
      }),
    ).rejects.toMatchObject({ failure: { category: "conflict", currentVersion: 1 } });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "rename-project",
        projectId: folderlessThreadId,
        expectedVersion: 0,
        name: "Stale",
      }),
    ).rejects.toMatchObject({ failure: { category: "conflict", currentVersion: 1 } });
    expect(fixture.append).not.toHaveBeenCalled();

    const raced = fixtureService({
      projects: [memoryProject()],
      appendError: new ConcurrencyConflict({
        aggregateType: "project",
        aggregateId: folderlessThreadId,
        expectedVersion: 1,
        actualVersion: 2,
      }),
    });
    await expect(
      raced.service.executeProject(windowId, {
        kind: "rename-project",
        projectId: folderlessThreadId,
        expectedVersion: 1,
        name: "Race",
      }),
    ).rejects.toMatchObject({ failure: { category: "conflict", currentVersion: 2 } });
  });

  it("validates all bound create state before consuming and uses only the receipt binding", async () => {
    const receipts = new BindingReceiptStore(() => Buffer.alloc(32));
    const issued = receipts.issue({
      windowId,
      projectType: "work",
      canonicalBinding: { canonicalRoot: "/canonical/work" },
      now: 0,
    });
    const fixture = fixtureService({ receipts, nowMs: 1 });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "create-work-project",
        projectId: workId,
        expectedVersion: 0,
        name: "Work",
        receiptId: issued.receiptId,
        hostId: "local",
      }),
    ).resolves.toMatchObject({
      kind: "work-project-created",
      project: { binding: { canonicalRoot: "/canonical/work" }, bindingHistory: [{ revision: 1 }] },
    });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "create-work-project",
        projectId: decodeProjectId("00000000-0000-4000-8000-000000000604"),
        expectedVersion: 0,
        name: "Reuse",
        receiptId: issued.receiptId,
        hostId: "local",
      }),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
  });

  it("refuses to create a Project for another host and leaves its folder receipt unspent", async () => {
    const receipts = new BindingReceiptStore(() => Buffer.alloc(32));
    const issued = receipts.issue({
      windowId,
      projectType: "work",
      canonicalBinding: { canonicalRoot: "/canonical/work" },
      now: 0,
    });
    const fixture = fixtureService({ receipts, nowMs: 1 });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "create-work-project",
        projectId: workId,
        expectedVersion: 0,
        name: "Work",
        receiptId: issued.receiptId,
        hostId: "22222222-2222-4222-8222-222222222222",
      }),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    expect(fixture.append).not.toHaveBeenCalled();
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "create-work-project",
        projectId: workId,
        expectedVersion: 0,
        name: "Work",
        receiptId: issued.receiptId,
        hostId: "local",
      }),
    ).resolves.toMatchObject({ kind: "work-project-created" });
  });

  it("rejects disabled modes and archived mutations", async () => {
    const fixture = fixtureService({
      settings: { textThreadsEnabled: false, folderThreadsEnabled: false },
    });
    const archived = fixtureService({ projects: [{ ...memoryProject(), lifecycle: "archived" }] });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "create-chat-project",
        projectId: decodeProjectId("00000000-0000-4000-8000-000000000605"),
        expectedVersion: 0,
        name: "Disabled",
        hostId: "local",
      }),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    await expect(
      archived.service.executeProject(windowId, {
        kind: "rename-project",
        projectId: folderlessThreadId,
        expectedVersion: 1,
        name: "No",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("observes missing roots ephemerally and searches only committed display fields", async () => {
    const project = workProject();
    const fixture = fixtureService({
      projects: [project],
      validate: vi.fn(async () => {
        throw new Error("missing");
      }),
    });
    await expect(fixture.service.bootstrap(windowId)).resolves.toMatchObject({
      availability: [{ projectId: workId, status: "unavailable", reason: "Relink required." }],
    });
    expect(await fixture.service.search(" CANONICAL ")).toHaveLength(1);
    expect(await fixture.service.search("secret memory")).toHaveLength(0);
    expect(fixture.append).not.toHaveBeenCalled();
  });

  it("initializes Git before journaling a checkout Project when create asks for it", async () => {
    const codeReceipts = new BindingReceiptStore(() => Buffer.alloc(32, 9));
    const codeReceipt = codeReceipts.issue({
      windowId,
      projectType: "code",
      canonicalBinding: { canonicalRoot: "/fresh" },
      now: 0,
    });
    const codeId = decodeProjectId("00000000-0000-4000-8000-000000000677");
    const initializeGitRepository = vi.fn(async (canonicalRoot: string) => {
      expect(canonicalRoot).toBe("/fresh");
      return { status: "initialized" as const };
    });
    const codeFixture = fixtureService({
      receipts: codeReceipts,
      nowMs: 1,
      initializeGitRepository,
    });
    await expect(
      codeFixture.service.executeProject(windowId, {
        kind: "create-code-project",
        projectId: codeId,
        expectedVersion: 0,
        name: "Fresh",
        receiptId: codeReceipt.receiptId,
        hostId: "local",
        initializeGit: true,
      }),
    ).resolves.toMatchObject({
      kind: "code-project-created",
      project: { id: codeId, binding: { canonicalRoot: "/fresh" } },
    });
    expect(initializeGitRepository).toHaveBeenCalledWith("/fresh");
    expect(codeFixture.append).toHaveBeenCalled();
  });

  it("names the checkout Project already on a folder instead of adding it twice when asked to skip", async () => {
    const codeReceipts = new BindingReceiptStore(() => Buffer.alloc(32, 11));
    const issue = () =>
      codeReceipts.issue({
        windowId,
        projectType: "code",
        canonicalBinding: { canonicalRoot: "/canonical/work" },
        now: 0,
      });
    const initializeGitRepository = vi.fn(async () => ({ status: "initialized" as const }));
    const existing = codeProject();
    const codeFixture = fixtureService({
      projects: [existing],
      receipts: codeReceipts,
      nowMs: 1,
      initializeGitRepository,
    });
    await expect(
      codeFixture.service.executeProject(windowId, {
        kind: "create-code-project",
        projectId: decodeProjectId("00000000-0000-4000-8000-000000000679"),
        expectedVersion: 0,
        name: "Again",
        receiptId: issue().receiptId,
        hostId: "local",
        initializeGit: true,
        skipIfAlreadyAProject: true,
      }),
    ).resolves.toMatchObject({
      kind: "code-project-already-added",
      project: { id: existing.id, name: existing.name },
    });
    expect(initializeGitRepository).not.toHaveBeenCalled();
    expect(codeFixture.append).not.toHaveBeenCalled();

    await expect(
      codeFixture.service.executeProject(windowId, {
        kind: "create-code-project",
        projectId: decodeProjectId("00000000-0000-4000-8000-000000000680"),
        expectedVersion: 0,
        name: "Second",
        receiptId: issue().receiptId,
        hostId: "local",
      }),
    ).resolves.toMatchObject({ kind: "code-project-created" });
  });

  it("names the folder Project already on a folder when asked to skip", async () => {
    const existing = workProject();
    const folderReceipts = new BindingReceiptStore(() => Buffer.alloc(32, 13));
    const fixture = fixtureService({ projects: [existing], receipts: folderReceipts, nowMs: 1 });
    const { receiptId } = folderReceipts.issue({
      windowId,
      projectType: "work",
      canonicalBinding: { canonicalRoot: "/canonical/work" },
      now: 0,
    });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "create-work-project",
        projectId: decodeProjectId("00000000-0000-4000-8000-000000000681"),
        expectedVersion: 0,
        name: "Again",
        receiptId,
        hostId: "local",
        skipIfAlreadyAProject: true,
      }),
    ).resolves.toMatchObject({
      kind: "work-project-already-added",
      project: { id: existing.id, name: existing.name },
    });
    expect(fixture.append).not.toHaveBeenCalled();
  });

  it("makes one Project when two picked folders turn out to be one folder while Git is set up", async () => {
    const codeReceipts = new BindingReceiptStore(() => Buffer.alloc(32, 12));
    const receipt = () =>
      codeReceipts.issue({
        windowId,
        projectType: "code",
        canonicalBinding: { canonicalRoot: "/canonical/shared" },
        now: 0,
      }).receiptId;
    const gitSetUp: Array<() => void> = [];
    const codeFixture = fixtureService({
      receipts: codeReceipts,
      nowMs: 1,
      initializeGitRepository: () =>
        new Promise((resolve) => gitSetUp.push(() => resolve({ status: "initialized" }))),
    });
    const create = (projectId: string, receiptId: ReturnType<typeof receipt>) =>
      codeFixture.service.executeProject(windowId, {
        kind: "create-code-project",
        projectId: decodeProjectId(projectId),
        expectedVersion: 0,
        name: "shared",
        receiptId,
        hostId: "local",
        initializeGit: true,
        skipIfAlreadyAProject: true,
      });
    const first = create("00000000-0000-4000-8000-000000000681", receipt());
    const second = create("00000000-0000-4000-8000-000000000682", receipt());
    await vi.waitFor(() => expect(gitSetUp).toHaveLength(2));
    gitSetUp[0]?.();
    await expect(first).resolves.toMatchObject({ kind: "code-project-created" });
    gitSetUp[1]?.();
    await expect(second).resolves.toMatchObject({
      kind: "code-project-already-added",
      project: { id: "00000000-0000-4000-8000-000000000681" },
    });
  });

  it("refuses checkout Project creation when requested Git initialization fails", async () => {
    const codeReceipts = new BindingReceiptStore(() => Buffer.alloc(32, 10));
    const codeReceipt = codeReceipts.issue({
      windowId,
      projectType: "code",
      canonicalBinding: { canonicalRoot: "/blocked" },
      now: 0,
    });
    const codeId = decodeProjectId("00000000-0000-4000-8000-000000000678");
    const codeFixture = fixtureService({
      receipts: codeReceipts,
      nowMs: 1,
      initializeGitRepository: async () => ({
        status: "failed",
        message: "Octant could not initialize a Git repository in the chosen folder.",
      }),
    });
    await expect(
      codeFixture.service.executeProject(windowId, {
        kind: "create-code-project",
        projectId: codeId,
        expectedVersion: 0,
        name: "Blocked",
        receiptId: codeReceipt.receiptId,
        hostId: "local",
        initializeGit: true,
      }),
    ).rejects.toMatchObject({
      failure: {
        category: "unavailable",
        message: "Octant could not initialize a Git repository in the chosen folder.",
      },
    });
    expect(codeFixture.append).not.toHaveBeenCalled();
  });

  it("creates Code, reorders, restores, and relinks without changing Project identity", async () => {
    const codeReceipts = new BindingReceiptStore(() => Buffer.alloc(32, 1));
    const codeReceipt = codeReceipts.issue({
      windowId,
      projectType: "code",
      canonicalBinding: { canonicalRoot: "/repo" },
      now: 0,
    });
    const codeId = decodeProjectId("00000000-0000-4000-8000-000000000607");
    const codeFixture = fixtureService({ receipts: codeReceipts, nowMs: 1 });
    await expect(
      codeFixture.service.executeProject(windowId, {
        kind: "create-code-project",
        projectId: codeId,
        expectedVersion: 0,
        name: "Code",
        receiptId: codeReceipt.receiptId,
        hostId: "local",
      }),
    ).resolves.toMatchObject({
      kind: "code-project-created",
      project: {
        id: codeId,
        codeAccessPersistence: "current-session",
        binding: { canonicalRoot: "/repo" },
      },
    });

    const neighbor = {
      ...memoryProject(),
      id: decodeProjectId("00000000-0000-4000-8000-000000000608"),
      rank: "2/1" as never,
    };
    const moveFixture = fixtureService({ projects: [memoryProject(), neighbor] });
    await expect(
      moveFixture.service.executeProject(windowId, {
        kind: "move-project",
        projectId: folderlessThreadId,
        expectedVersion: 1,
        pinned: false,
        afterProjectId: neighbor.id,
      }),
    ).resolves.toMatchObject({ kind: "project-moved", project: { rank: "1/1", version: 2 } });

    const archived = { ...memoryProject(), lifecycle: "archived" as const };
    const restoreFixture = fixtureService({ projects: [archived] });
    await expect(
      restoreFixture.service.executeProject(windowId, {
        kind: "change-project-lifecycle",
        projectId: folderlessThreadId,
        expectedVersion: 1,
        lifecycle: "active",
      }),
    ).resolves.toMatchObject({ project: { lifecycle: "active", version: 2 } });

    const relinkReceipts = new BindingReceiptStore(() => Buffer.alloc(32, 2));
    const relinkReceipt = relinkReceipts.issue({
      windowId,
      projectType: "work",
      canonicalBinding: { canonicalRoot: "/replacement" },
      now: 0,
    });
    const relinkFixture = fixtureService({
      projects: [workProject()],
      receipts: relinkReceipts,
      nowMs: 1,
    });
    await expect(
      relinkFixture.service.executeProject(windowId, {
        kind: "relink-project",
        projectId: workId,
        expectedVersion: 1,
        receiptId: relinkReceipt.receiptId,
      }),
    ).resolves.toMatchObject({
      kind: "project-relinked",
      project: {
        id: workId,
        binding: { canonicalRoot: "/replacement" },
        bindingHistory: [
          { revision: 1 },
          { revision: 2, previousBinding: { canonicalRoot: "/canonical/work" } },
        ],
        version: 2,
      },
    });
  });

  it("does not burn a relink receipt when durable binding history is inconsistent", async () => {
    const consume = vi.fn();
    const valid = workProject();
    if (valid.type === "chat") throw new Error("expected bound Project");
    const corrupt = {
      ...valid,
      bindingHistory: [
        {
          ...valid.bindingHistory[0],
          currentBinding: { canonicalRoot: "/other" },
        },
      ],
    } as Project;
    const fixture = fixtureService({ projects: [corrupt], receipts: { consume } as never });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "relink-project",
        projectId: workId,
        expectedVersion: 1,
        receiptId: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" as never,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(consume).not.toHaveBeenCalled();
  });

  it("pins and unpins through authoritative move transitions", async () => {
    const fixture = fixtureService({ projects: [memoryProject()] });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "move-project",
        projectId: folderlessThreadId,
        expectedVersion: 1,
        pinned: true,
      }),
    ).resolves.toMatchObject({
      kind: "project-moved",
      project: { pinned: true, version: 2 },
    });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "move-project",
        projectId: folderlessThreadId,
        expectedVersion: 2,
        pinned: false,
      }),
    ).resolves.toMatchObject({
      kind: "project-moved",
      project: { pinned: false, version: 3 },
    });
    expect(fixture.append).toHaveBeenCalledTimes(2);
  });

  it("returns equal-rank Projects in deterministic ProjectId order", async () => {
    const lowerId = decodeProjectId("00000000-0000-4000-8000-000000000600");
    const higherId = decodeProjectId("00000000-0000-4000-8000-000000000699");
    const fixture = fixtureService({
      projects: [
        { ...memoryProject(), id: higherId, name: "Higher" },
        { ...memoryProject(), id: lowerId, name: "Lower" },
      ],
      sortProjects: true,
    });
    await expect(fixture.service.bootstrap(windowId)).resolves.toMatchObject({
      active: [{ id: lowerId }, { id: higherId }],
    });
  });

  it("says the paired device wrote a memory entry and added a folder, where a local window's still say the local user", async () => {
    const deviceId = "92000000-0000-4000-8000-0000000000d6";
    const device = { kind: "remote-device", actorId: deviceId, deviceId } as never;
    const namedBy = async (actor?: never) => {
      const memory = fixtureService({ projects: [memoryProject()] });
      const created = await memory.service.executeMemory(
        {
          kind: "create-memory-entry",
          projectId: folderlessThreadId,
          entryId: successorId,
          memoryKind: "fact",
          content: "Releases ship from main only.",
          expectedVersion: 0,
        },
        actor,
      );
      const receipts = new BindingReceiptStore(() => Buffer.alloc(32, 3));
      const receipt = receipts.issue({
        windowId,
        projectType: "work",
        canonicalBinding: { canonicalRoot: "/canonical/notes" },
        now: 0,
      });
      const folders = fixtureService({ projects: [workProject()], receipts, nowMs: 1 });
      const added = await folders.service.executeProject(
        windowId,
        {
          kind: "add-project-extra-folder",
          projectId: workId,
          expectedVersion: 1,
          receiptId: receipt.receiptId,
        },
        actor,
      );
      return [
        created.kind === "memory-entry-created" ? created.entry.author : undefined,
        added.kind === "project-extra-folder-added"
          ? added.project.extraFolders?.[0]?.addedBy
          : undefined,
      ];
    };
    const local = { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID };

    expect(await namedBy(device)).toEqual([device, device]);
    expect(await namedBy()).toEqual([local, local]);
  });

  it("creates every explicit memory kind and returns active history separately", async () => {
    const fixture = fixtureService({ projects: [memoryProject()] });
    const kinds = ["decision", "fact", "preference", "summary", "outcome"] as const;
    for (const [index, memoryKind] of kinds.entries()) {
      const id = decodeMemoryEntryId(
        `00000000-0000-4000-8000-${String(620 + index).padStart(12, "0")}`,
      );
      await expect(
        fixture.service.executeMemory({
          kind: "create-memory-entry",
          projectId: folderlessThreadId,
          entryId: id,
          memoryKind,
          content: `${memoryKind} content`,
          expectedVersion: index,
        }),
      ).resolves.toMatchObject({
        kind: "memory-entry-created",
        entry: { id, kind: memoryKind, content: `${memoryKind} content`, version: index + 1 },
      });
    }
    await expect(fixture.service.memory(folderlessThreadId)).resolves.toMatchObject({
      projectId: folderlessThreadId,
      active: kinds.map((kind) => ({ kind })),
      history: [],
    });
    expect(fixture.append.mock.calls[0]?.[0]).toMatchObject({
      aggregate: { aggregateType: "project-memory", aggregateId: folderlessThreadId },
      expectedVersion: 0,
      events: [
        {
          eventName: "memory.entry-created@1",
          actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        },
      ],
    });
  });

  it("rejects memory mutations when the destination or transfer source mode is disabled", async () => {
    const disabledChat = fixtureService({
      projects: [memoryProject(), workProject()],
      memory: [activeMemory()],
      settings: { textThreadsEnabled: false, folderThreadsEnabled: true },
    });
    await expect(
      disabledChat.service.executeMemory({
        kind: "create-memory-entry",
        projectId: folderlessThreadId,
        entryId: successorId,
        memoryKind: "fact",
        content: "Must remain unavailable",
        expectedVersion: 1,
      }),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    await expect(
      disabledChat.service.executeMemory({
        kind: "transfer-memory-entry",
        sourceProjectId: folderlessThreadId,
        sourceEntryId: entryId,
        destinationProjectId: workId,
        destinationEntryId: transferId,
        expectedVersion: 0,
      }),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    expect(disabledChat.append).not.toHaveBeenCalled();

    const disabledWork = fixtureService({
      projects: [memoryProject(), workProject()],
      memory: [activeMemory()],
      settings: { textThreadsEnabled: true, folderThreadsEnabled: false },
    });
    await expect(
      disabledWork.service.executeMemory({
        kind: "transfer-memory-entry",
        sourceProjectId: folderlessThreadId,
        sourceEntryId: entryId,
        destinationProjectId: workId,
        destinationEntryId: transferId,
        expectedVersion: 0,
      }),
    ).rejects.toMatchObject({ failure: { category: "unsupported" } });
    expect(disabledWork.append).not.toHaveBeenCalled();
  });

  it("supersedes and retracts only active entries in the command Project", async () => {
    const fixture = fixtureService({ projects: [memoryProject()], memory: [activeMemory()] });
    await expect(
      fixture.service.executeMemory({
        kind: "supersede-memory-entry",
        projectId: folderlessThreadId,
        entryId,
        successorEntryId: successorId,
        content: "Corrected",
        expectedVersion: 1,
      }),
    ).resolves.toMatchObject({
      kind: "memory-entry-superseded",
      previousEntry: { id: entryId, status: "superseded", supersededBy: successorId },
      entry: { id: successorId, status: "active", content: "Corrected", version: 2 },
    });
    await expect(
      fixture.service.executeMemory({
        kind: "retract-memory-entry",
        projectId: folderlessThreadId,
        entryId: successorId,
        reason: "No longer true",
        expectedVersion: 2,
      }),
    ).resolves.toMatchObject({
      kind: "memory-entry-retracted",
      entry: { id: successorId, status: "retracted", retractionReason: "No longer true" },
    });
    await expect(fixture.service.memory(folderlessThreadId)).resolves.toMatchObject({
      active: [],
      history: [
        { id: entryId, status: "superseded" },
        { id: successorId, status: "retracted" },
      ],
    });
    await expect(
      fixture.service.executeMemory({
        kind: "supersede-memory-entry",
        projectId: folderlessThreadId,
        entryId,
        successorEntryId: transferId,
        content: "Cannot reactivate",
        expectedVersion: 3,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    await expect(
      fixture.service.executeMemory({
        kind: "retract-memory-entry",
        projectId: workId,
        entryId,
        reason: "Wrong scope",
        expectedVersion: 0,
      }),
    ).rejects.toMatchObject({ failure: { category: "not-found" } });
  });

  it("loads transfer content server-side and mutates only an active destination aggregate", async () => {
    const archivedSource = { ...memoryProject(), lifecycle: "archived" as const };
    const fixture = fixtureService({
      projects: [archivedSource, workProject()],
      memory: [activeMemory()],
    });
    await expect(
      fixture.service.executeMemory({
        kind: "transfer-memory-entry",
        sourceProjectId: folderlessThreadId,
        sourceEntryId: entryId,
        destinationProjectId: workId,
        destinationEntryId: transferId,
        expectedVersion: 0,
      }),
    ).resolves.toMatchObject({
      kind: "memory-entry-transferred",
      entry: {
        id: transferId,
        projectId: workId,
        content: "Source truth",
        provenance: {
          sourceProjectId: folderlessThreadId,
          sourceEntryId: entryId,
          destinationProjectId: workId,
          selectedContent: "Source truth",
        },
      },
    });
    expect(fixture.append).toHaveBeenCalledTimes(1);
    expect(fixture.append.mock.calls[0]?.[0]).toMatchObject({
      aggregate: { aggregateType: "project-memory", aggregateId: workId },
      expectedVersion: 0,
      events: [{ eventName: "memory.entry-transferred@1" }],
    });
    await expect(fixture.service.memory(folderlessThreadId)).resolves.toMatchObject({
      active: [{ id: entryId, content: "Source truth" }],
    });
    await expect(fixture.service.memory(workId)).resolves.toMatchObject({
      active: [{ id: transferId, content: "Source truth" }],
    });

    const independent = fixtureService({
      projects: [memoryProject(), workProject()],
      memory: [activeMemory()],
    });
    await independent.service.executeMemory({
      kind: "transfer-memory-entry",
      sourceProjectId: folderlessThreadId,
      sourceEntryId: entryId,
      destinationProjectId: workId,
      destinationEntryId: transferId,
      expectedVersion: 0,
    });
    await independent.service.executeMemory({
      kind: "supersede-memory-entry",
      projectId: folderlessThreadId,
      entryId,
      successorEntryId: successorId,
      content: "Source changed",
      expectedVersion: 1,
    });
    await expect(independent.service.memory(workId)).resolves.toMatchObject({
      active: [{ id: transferId, content: "Source truth" }],
    });

    const archivedDestination = fixtureService({
      projects: [memoryProject(), { ...workProject(), lifecycle: "archived" }],
      memory: [activeMemory()],
    });
    await expect(
      archivedDestination.service.executeMemory({
        kind: "transfer-memory-entry",
        sourceProjectId: folderlessThreadId,
        sourceEntryId: entryId,
        destinationProjectId: workId,
        destinationEntryId: transferId,
        expectedVersion: 0,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("rejects malformed memory commands, archived mutations, stale versions, and missing reads", async () => {
    const archived = fixtureService({
      projects: [{ ...memoryProject(), lifecycle: "archived" }],
      memory: [activeMemory()],
    });
    await expect(archived.service.memory(folderlessThreadId)).resolves.toMatchObject({
      active: [{ id: entryId }],
    });
    await expect(
      archived.service.executeMemory({
        kind: "create-memory-entry",
        projectId: folderlessThreadId,
        entryId: successorId,
        memoryKind: "fact",
        content: "No",
        expectedVersion: 1,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    await expect(archived.service.memory("bad-id")).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    await expect(
      archived.service.memory(decodeProjectId("00000000-0000-4000-8000-000000000699")),
    ).rejects.toMatchObject({ failure: { category: "not-found" } });

    const stale = fixtureService({ projects: [memoryProject()], memory: [activeMemory()] });
    await expect(
      stale.service.executeMemory({
        kind: "create-memory-entry",
        projectId: folderlessThreadId,
        entryId: successorId,
        memoryKind: "fact",
        content: "Stale",
        expectedVersion: 0,
      }),
    ).rejects.toMatchObject({ failure: { category: "conflict", currentVersion: 1 } });
    await expect(
      stale.service.executeMemory({
        kind: "transfer-memory-entry",
        sourceProjectId: folderlessThreadId,
        sourceEntryId: entryId,
        destinationProjectId: workId,
        destinationEntryId: transferId,
        expectedVersion: 0,
        content: "forged",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });

    const raced = fixtureService({
      projects: [memoryProject()],
      memory: [activeMemory()],
      appendError: new ConcurrencyConflict({
        aggregateType: "project-memory",
        aggregateId: folderlessThreadId,
        expectedVersion: 1,
        actualVersion: 2,
      }),
    });
    await expect(
      raced.service.executeMemory({
        kind: "create-memory-entry",
        projectId: folderlessThreadId,
        entryId: successorId,
        memoryKind: "fact",
        content: "Raced",
        expectedVersion: 1,
      }),
    ).rejects.toMatchObject({ failure: { category: "conflict", currentVersion: 2 } });
  });

  it("reads authoritative memory after closing and reopening persistent storage", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-project-memory-service-"));
    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const persistence = yield* Persistence;
            const service = persistentService(persistence);
            yield* Effect.promise(() =>
              service.executeProject(windowId, {
                kind: "create-chat-project",
                projectId: folderlessThreadId,
                expectedVersion: 0,
                name: "Persistent",
                hostId: "local",
              }),
            );
            yield* Effect.promise(() =>
              service.executeMemory({
                kind: "create-memory-entry",
                projectId: folderlessThreadId,
                entryId,
                memoryKind: "outcome",
                content: "Survives restart",
                expectedVersion: 0,
              }),
            );
          }).pipe(
            Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
          ),
        ),
      );

      const restored = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const persistence = yield* Persistence;
            return yield* Effect.promise(() =>
              persistentService(persistence).memory(folderlessThreadId),
            );
          }).pipe(
            Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
          ),
        ),
      );
      expect(restored).toMatchObject({
        projectId: folderlessThreadId,
        active: [{ id: entryId, content: "Survives restart", version: 1 }],
        history: [],
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("refuses background pull-request refresh on a memory Project and a stale expected version", async () => {
    const fixture = fixtureService({ projects: [memoryProject(), codeProject()] });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "change-code-project-pull-request-background-refresh",
        projectId: folderlessThreadId,
        expectedVersion: 1,
        pullRequestBackgroundRefresh: "enabled",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.append).not.toHaveBeenCalled();

    await expect(
      fixture.service.executeProject(windowId, {
        kind: "change-code-project-pull-request-background-refresh",
        projectId: workId,
        expectedVersion: 0,
        pullRequestBackgroundRefresh: "enabled",
      }),
    ).rejects.toMatchObject({ failure: { category: "conflict" } });
  });

  it("enables background pull-request refresh through the authoritative command and journals one event", async () => {
    const fixture = fixtureService({ projects: [codeProject()] });
    const result = await fixture.service.executeProject(windowId, {
      kind: "change-code-project-pull-request-background-refresh",
      projectId: workId,
      expectedVersion: 1,
      pullRequestBackgroundRefresh: "enabled",
    });
    expect(result).toMatchObject({
      kind: "code-project-pull-request-background-refresh-changed",
      project: { pullRequestBackgroundRefresh: "enabled", version: 2 },
    });
    expect(fixture.append).toHaveBeenCalledTimes(1);
    expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
      "project.code-pull-request-background-refresh-changed@1",
    );
  });

  it("journals one event when a checkout Project turns agents' merging off, and refuses a memory Project", async () => {
    const fixture = fixtureService({ projects: [memoryProject(), codeProject()] });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "change-code-project-agent-merge",
        projectId: folderlessThreadId,
        expectedVersion: 1,
        agentMerge: "disabled",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.append).not.toHaveBeenCalled();

    const result = await fixture.service.executeProject(windowId, {
      kind: "change-code-project-agent-merge",
      projectId: workId,
      expectedVersion: 1,
      agentMerge: "disabled",
    });
    expect(result).toMatchObject({
      kind: "code-project-agent-merge-changed",
      project: { agentMerge: "disabled", version: 2 },
    });
    expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
      "project.code-agent-merge-changed@1",
    );
  });

  it("journals one event when a checkout Project turns on its own toolchain and refuses a memory Project", async () => {
    const fixture = fixtureService({ projects: [memoryProject(), codeProject()] });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "change-code-project-own-toolchain",
        projectId: folderlessThreadId,
        expectedVersion: 1,
        ownToolchain: "enabled",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.append).not.toHaveBeenCalled();

    const result = await fixture.service.executeProject(windowId, {
      kind: "change-code-project-own-toolchain",
      projectId: workId,
      expectedVersion: 1,
      ownToolchain: "enabled",
    });
    expect(result).toMatchObject({
      kind: "code-project-own-toolchain-changed",
      project: { ownToolchain: "enabled", version: 2 },
    });
    expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
      "project.code-own-toolchain-changed@1",
    );
  });

  it("journals one event when a Project keeps an image generation choice and one when it drops it", async () => {
    const fixture = fixtureService({ projects: [memoryProject()] });
    const imageGenerationChoice = {
      profileInstanceId: "a3000000-0000-4000-8000-000000000001",
      modelId: "gpt-image-2",
    };
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "change-project-image-generation-choice",
        projectId: folderlessThreadId,
        expectedVersion: 1,
        imageGenerationChoice,
      }),
    ).resolves.toMatchObject({
      kind: "project-image-generation-choice-changed",
      project: { imageGenerationChoice, version: 2 },
    });
    const dropped = await fixture.service.executeProject(windowId, {
      kind: "change-project-image-generation-choice",
      projectId: folderlessThreadId,
      expectedVersion: 2,
    });
    expect(dropped).toMatchObject({ kind: "project-image-generation-choice-changed" });
    expect("imageGenerationChoice" in dropped.project).toBe(false);
    expect(fixture.append.mock.calls.map((call) => call[0]?.events?.[0]?.eventName)).toEqual([
      "project.image-generation-choice-changed@1",
      "project.image-generation-choice-changed@1",
    ]);
  });

  it("journals one event when a Project of any mode stops agents writing its memory without asking", async () => {
    const fixture = fixtureService({ projects: [memoryProject(), codeProject()] });
    for (const [index, id] of [folderlessThreadId, workId].entries()) {
      await expect(
        fixture.service.executeProject(windowId, {
          kind: "change-project-agent-memory-writes",
          projectId: id,
          expectedVersion: 1,
          agentMemoryWrites: "disabled",
        }),
      ).resolves.toMatchObject({
        kind: "project-agent-memory-writes-changed",
        project: { agentMemoryWrites: "disabled", version: 2 },
      });
      expect(fixture.append.mock.calls[index]?.[0]?.events?.[0]?.eventName).toBe(
        "project.agent-memory-writes-changed@1",
      );
    }
    expect(fixture.append).toHaveBeenCalledTimes(2);
  });

  it("journals one event when a folder or checkout Project lets agents in other Projects read threads here, and refuses Chat", async () => {
    const fixture = fixtureService({ projects: [memoryProject(), codeProject()] });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "change-project-cross-project-thread-reads",
        projectId: folderlessThreadId,
        expectedVersion: 1,
        crossProjectThreadReads: "enabled",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.append).not.toHaveBeenCalled();

    await expect(
      fixture.service.executeProject(windowId, {
        kind: "change-project-cross-project-thread-reads",
        projectId: workId,
        expectedVersion: 1,
        crossProjectThreadReads: "enabled",
      }),
    ).resolves.toMatchObject({
      kind: "project-cross-project-thread-reads-changed",
      project: { crossProjectThreadReads: "enabled", version: 2 },
    });
    expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
      "project.cross-project-thread-reads-changed@1",
    );
  });

  it("sets a Project's highest level as one event, and tells its observers once it is kept", async () => {
    const fixture = fixtureService({ projects: [memoryProject(), codeProject()] });
    const observed: unknown[] = [];
    fixture.service.onAccessLimitChanged((project, actor) => {
      // The limit is kept before anyone is told of it.
      observed.push([project.accessLimit, fixture.append.mock.calls.length, actor?.kind]);
      throw new Error("a thread could not be moved");
    });
    const device = {
      kind: "remote-device",
      actorId: "55000000-0000-4000-8000-000000000001",
      deviceId: "55000000-0000-4000-8000-000000000001",
    } as never;
    const change = (projectId: typeof workId, accessLimit: "ask-first" | null) =>
      fixture.service.executeProject(
        windowId,
        { kind: "change-project-access-limit", projectId, expectedVersion: 1, accessLimit },
        device,
      );
    await expect(change(folderlessThreadId, "ask-first")).rejects.toMatchObject({
      failure: { category: "invalid" },
    });
    // There is no limit to lift yet.
    await expect(change(workId, null)).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.append).not.toHaveBeenCalled();
    expect(observed).toEqual([]);

    await expect(change(workId, "ask-first")).resolves.toMatchObject({
      kind: "project-access-limit-changed",
      project: { accessLimit: "ask-first", version: 2 },
    });
    expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
      "project.access-limit-changed@1",
    );
    expect(observed).toEqual([["ask-first", 1, "remote-device"]]);
  });

  it("journals one event when a checkout Project stops agents commenting on pull requests, or lets them push to the default branch or replace their own", async () => {
    const fixture = fixtureService({ projects: [memoryProject(), codeProject()] });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "change-code-project-agent-pull-request-comments",
        projectId: folderlessThreadId,
        expectedVersion: 1,
        agentPullRequestComments: "disabled",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.append).not.toHaveBeenCalled();

    expect(
      await fixture.service.executeProject(windowId, {
        kind: "change-code-project-agent-pull-request-comments",
        projectId: workId,
        expectedVersion: 1,
        agentPullRequestComments: "disabled",
      }),
    ).toMatchObject({
      kind: "code-project-agent-pull-request-comments-changed",
      project: { agentPullRequestComments: "disabled", version: 2 },
    });
    expect(
      await fixture.service.executeProject(windowId, {
        kind: "change-code-project-agent-default-branch-push",
        projectId: workId,
        expectedVersion: 2,
        agentDefaultBranchPush: "enabled",
      }),
    ).toMatchObject({
      kind: "code-project-agent-default-branch-push-changed",
      project: {
        agentPullRequestComments: "disabled",
        agentDefaultBranchPush: "enabled",
        version: 3,
      },
    });
    expect(
      await fixture.service.executeProject(windowId, {
        kind: "change-code-project-agent-own-branch-replace",
        projectId: workId,
        expectedVersion: 3,
        agentOwnBranchReplace: "enabled",
      }),
    ).toMatchObject({
      kind: "code-project-agent-own-branch-replace-changed",
      project: { agentOwnBranchReplace: "enabled", version: 4 },
    });
    expect(fixture.append.mock.calls.map((call) => call[0]?.events?.[0]?.eventName)).toEqual([
      "project.code-agent-pull-request-comments-changed@1",
      "project.code-agent-default-branch-push-changed@1",
      "project.code-agent-own-branch-replace-changed@1",
    ]);
  });

  it("journals hooks only from a local window that holds the Project", async () => {
    const fixture = fixtureService({ projects: [codeProject()], hookProjectWindow: windowId });
    const command = {
      kind: "set-project-hooks",
      projectId: workId,
      expectedVersion: 1,
      hooks: [
        {
          id: "92000000-0000-4000-8000-000000000002",
          name: "Lint",
          event: "after-turn",
          enabled: true,
          action: { kind: "command", command: "bun run lint", timeoutSeconds: 90 },
          onFailure: "report",
        },
      ],
    };
    await expect(
      fixture.service.executeProject(ROUTINE_HOST_SCOPE_ID, command),
    ).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    await expect(
      fixture.service.executeProject(
        decodeWindowId("00000000-0000-4000-8000-000000000699"),
        command,
      ),
    ).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    expect(fixture.append).not.toHaveBeenCalled();
    await expect(fixture.service.executeProject(windowId, command)).resolves.toMatchObject({
      kind: "project-hooks-changed",
      project: { version: 2, hooks: command.hooks },
    });
    expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
      "project.hooks-changed@1",
    );
    expect(
      (await fixture.service.search("")).find((project) => project.id === workId),
    ).toMatchObject({
      hooks: command.hooks,
    });
  });

  it("saves a checkout Project's terminal actions as one journaled event and refuses a folder Project", async () => {
    const fixture = fixtureService({ projects: [codeProject()] });
    const actions = [
      {
        id: "92000000-0000-4000-8000-000000000001",
        name: "Dev",
        command: "bun run dev",
        directory: "apps/web",
      },
    ];
    const result = await fixture.service.executeProject(windowId, {
      kind: "change-code-project-actions",
      projectId: workId,
      expectedVersion: 1,
      actions,
    } as never);
    expect(result).toMatchObject({
      kind: "code-project-actions-changed",
      project: { actions, version: 2 },
    });
    expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
      "project.code-actions-changed@1",
    );

    const work = fixtureService({ projects: [memoryProject()] });
    await expect(
      work.service.executeProject(windowId, {
        kind: "change-code-project-actions",
        projectId: folderlessThreadId,
        expectedVersion: 1,
        actions,
      } as never),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("adds an extra folder only from a picker receipt and journals who added it and when", async () => {
    const receipts = new BindingReceiptStore(() => Buffer.alloc(32, 3));
    const receipt = receipts.issue({
      windowId,
      projectType: "work",
      canonicalBinding: { canonicalRoot: "/canonical/notes" },
      now: 0,
    });
    const fixture = fixtureService({ projects: [workProject()], receipts, nowMs: 1 });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "add-project-extra-folder",
        projectId: workId,
        expectedVersion: 1,
        receiptId: receipt.receiptId,
      }),
    ).resolves.toMatchObject({
      kind: "project-extra-folder-added",
      project: { version: 2, extraFolders: [{ canonicalRoot: "/canonical/notes" }] },
    });
    const event = fixture.append.mock.calls[0]?.[0]?.events?.[0];
    expect(event?.eventName).toBe("project.extra-folder-added@1");
    expect(event?.actor).toEqual({ kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID });
    expect(event?.payload.folder).toEqual({
      canonicalRoot: "/canonical/notes",
      addedRevision: 2,
      addedBy: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      addedAt: now,
    });

    // The receipt is spent: a second add with it is refused and journals nothing.
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "add-project-extra-folder",
        projectId: workId,
        expectedVersion: 2,
        receiptId: receipt.receiptId,
      }),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    expect(fixture.append).toHaveBeenCalledTimes(1);
  });

  it("asks the person to confirm the home folder and adds it only from a confirmed resend in the same window", async () => {
    let seed = 10;
    const receipts = new BindingReceiptStore(() => Buffer.alloc(32, seed++));
    const picked = receipts.issue({
      windowId,
      projectType: "work",
      canonicalBinding: { canonicalRoot: "/Users/example" },
      now: 0,
    });
    const fixture = fixtureService({
      projects: [workProject()],
      receipts,
      nowMs: 1,
      homeDirectory: "/Users/example",
    });
    const send = (receiptId: string, confirm: boolean, from = windowId) =>
      fixture.service.executeProject(from, {
        kind: "add-project-extra-folder",
        projectId: workId,
        expectedVersion: 1,
        receiptId: receiptId as never,
        ...(confirm ? { confirmHomeFolder: true as const } : {}),
      });
    const held = await send(picked.receiptId, false);
    expect(held).toMatchObject({
      kind: "project-extra-folder-needs-confirmation",
      canonicalRoot: "/Users/example",
      warning: expect.stringMatching(/stay protected/),
    });
    expect(fixture.append).not.toHaveBeenCalled();
    if (held.kind !== "project-extra-folder-needs-confirmation") throw new Error("not held");
    expect(String(held.receiptId)).not.toBe(String(picked.receiptId));
    // The first receipt is spent; the fresh one is this window's alone.
    await expect(send(picked.receiptId, true)).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    await expect(
      send(held.receiptId, true, decodeWindowId("00000000-0000-4000-8000-000000000602")),
    ).rejects.toMatchObject({ failure: { category: "unauthorized" } });
    expect(fixture.append).not.toHaveBeenCalled();
  });

  it("adds the home folder from a confirmed resend", async () => {
    let seed = 20;
    const receipts = new BindingReceiptStore(() => Buffer.alloc(32, seed++));
    const picked = receipts.issue({
      windowId,
      projectType: "work",
      canonicalBinding: { canonicalRoot: "/Users/example" },
      now: 0,
    });
    const fixture = fixtureService({
      projects: [workProject()],
      receipts,
      nowMs: 1,
      homeDirectory: "/Users/example",
    });
    const held = await fixture.service.executeProject(windowId, {
      kind: "add-project-extra-folder",
      projectId: workId,
      expectedVersion: 1,
      receiptId: picked.receiptId,
    });
    if (held.kind !== "project-extra-folder-needs-confirmation") throw new Error("not held");
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "add-project-extra-folder",
        projectId: workId,
        expectedVersion: 1,
        receiptId: held.receiptId,
        confirmHomeFolder: true,
      }),
    ).resolves.toMatchObject({
      kind: "project-extra-folder-added",
      project: { extraFolders: [{ canonicalRoot: "/Users/example" }] },
    });
  });

  it("refuses the home folder under Strict without a warning, confirmed or not, and adds a folder inside it", async () => {
    let seed = 30;
    const receipts = new BindingReceiptStore(() => Buffer.alloc(32, seed++));
    const fixture = fixtureService({
      projects: [workProject()],
      receipts,
      nowMs: 1,
      homeDirectory: "/Users/example",
      strict: true,
    });
    const send = (canonicalRoot: string, confirm: boolean) =>
      fixture.service.executeProject(windowId, {
        kind: "add-project-extra-folder",
        projectId: workId,
        expectedVersion: 1,
        receiptId: receipts.issue({
          windowId,
          projectType: "work",
          canonicalBinding: { canonicalRoot },
          now: 0,
        }).receiptId,
        ...(confirm ? { confirmHomeFolder: true as const } : {}),
      });
    for (const confirm of [false, true]) {
      await expect(send("/Users/example", confirm)).rejects.toMatchObject({
        failure: { category: "invalid", message: expect.stringMatching(/Strict/) },
      });
    }
    expect(fixture.append).not.toHaveBeenCalled();
    await expect(send("/Users/example/Notes", false)).resolves.toMatchObject({
      kind: "project-extra-folder-added",
    });
  });

  it("refuses the confirmed resend of the home folder when Strict turned on after the warning", async () => {
    let seed = 40;
    let strict = false;
    const receipts = new BindingReceiptStore(() => Buffer.alloc(32, seed++));
    const picked = receipts.issue({
      windowId,
      projectType: "work",
      canonicalBinding: { canonicalRoot: "/Users/example" },
      now: 0,
    });
    const fixture = fixtureService({
      projects: [workProject()],
      receipts,
      nowMs: 1,
      homeDirectory: "/Users/example",
      strict: () => strict,
    });
    const held = await fixture.service.executeProject(windowId, {
      kind: "add-project-extra-folder",
      projectId: workId,
      expectedVersion: 1,
      receiptId: picked.receiptId,
    });
    if (held.kind !== "project-extra-folder-needs-confirmation") throw new Error("not held");
    strict = true;
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "add-project-extra-folder",
        projectId: workId,
        expectedVersion: 1,
        receiptId: held.receiptId,
        confirmHomeFolder: true,
      }),
    ).rejects.toMatchObject({
      failure: { category: "invalid", message: expect.stringMatching(/Strict/) },
    });
    expect(fixture.append).not.toHaveBeenCalled();
  });

  it("refuses an extra folder that overlaps the main folder or names a secret folder", async () => {
    for (const canonicalRoot of ["/canonical/work/docs", "/canonical", "/Users/example/.ssh"]) {
      const receipts = new BindingReceiptStore(() => Buffer.alloc(32, 4));
      const receipt = receipts.issue({
        windowId,
        projectType: "work",
        canonicalBinding: { canonicalRoot },
        now: 0,
      });
      const fixture = fixtureService({
        projects: [workProject()],
        receipts,
        nowMs: 1,
        homeDirectory: "/Users/example",
      });
      await expect(
        fixture.service.executeProject(windowId, {
          kind: "add-project-extra-folder",
          projectId: workId,
          expectedVersion: 1,
          receiptId: receipt.receiptId,
        }),
      ).rejects.toMatchObject({ failure: { category: "invalid" } });
      expect(fixture.append).not.toHaveBeenCalled();
    }
  });

  it("replays added and removed extra folders across persistence restart, and none for older Projects", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-project-extra-folders-"));
    const projectId = decodeProjectId("00000000-0000-4000-8000-000000000694");
    const olderId = decodeProjectId("00000000-0000-4000-8000-000000000693");
    const roots = [
      "/Users/example/Work",
      "/Users/example/Older",
      "/Users/example/Notes",
      "/Volumes/Specs",
    ];
    const consume = () => ({ canonicalRoot: roots.shift() ?? "/unused" });
    const run = <A>(body: (service: ProjectService) => Promise<A>) =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const persistence = yield* Persistence;
            return yield* Effect.promise(() =>
              body(
                new ProjectService({
                  persistence,
                  bindingReceiptStore: { consume } as never,
                  projectRootPort: { validate: async (_type, path) => ({ canonicalRoot: path }) },
                  uuid: uuidSequence(),
                  clock: () => now,
                  homeDirectory: () => "/Users/example",
                }),
              ),
            );
          }).pipe(
            Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
          ),
        ),
      );
    const receiptId = "VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVA";
    try {
      await run(async (service) => {
        for (const id of [projectId, olderId]) {
          await service.executeProject(windowId, {
            kind: "create-work-project",
            projectId: id,
            expectedVersion: 0,
            name: "Folders",
            receiptId,
            hostId: "local",
          });
        }
        for (const expectedVersion of [1, 2]) {
          await service.executeProject(windowId, {
            kind: "add-project-extra-folder",
            projectId,
            expectedVersion,
            receiptId,
          });
        }
        await service.executeProject(windowId, {
          kind: "remove-project-extra-folder",
          projectId,
          expectedVersion: 3,
          canonicalRoot: "/Users/example/Notes",
        });
      });

      const restored = await run((service) => service.bootstrap(windowId));
      const byId = new Map(restored.active.map((project) => [String(project.id), project]));
      const project = byId.get(String(projectId));
      expect(project?.type === "work" ? project.extraFolders : undefined).toEqual([
        {
          canonicalRoot: "/Volumes/Specs",
          addedRevision: 3,
          addedBy: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
          addedAt: now,
        },
      ]);
      expect(project?.version).toBe(4);
      const older = byId.get(String(olderId));
      expect(older?.type === "work" ? older.extraFolders : "wrong type").toBeUndefined();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("journals a person turning a folder Project's Developer tools on, with who and when, and refuses a checkout Project", async () => {
    const fixture = fixtureService({ projects: [workProject()] });
    const result = await fixture.service.executeProject(windowId, {
      kind: "change-work-project-developer-tools",
      projectId: workId,
      expectedVersion: 1,
      enabled: true,
    });
    expect(result).toMatchObject({
      kind: "work-project-developer-tools-changed",
      project: {
        developerTools: { enabled: true, changedBy: { kind: "local-user" } },
        version: 2,
      },
    });
    const event = fixture.append.mock.calls[0]?.[0]?.events?.[0];
    expect(event?.eventName).toBe("project.work-developer-tools-changed@1");
    expect(event?.payload).toMatchObject({
      project: { developerTools: { enabled: true, changedAt: expect.any(String) } },
    });

    const code = fixtureService({ projects: [codeProject()] });
    await expect(
      code.service.executeProject(windowId, {
        kind: "change-work-project-developer-tools",
        projectId: workId,
        expectedVersion: 1,
        enabled: true,
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
  });

  it("journals a paired device's Project changes with the device as their actor, and a local window's as the local user", async () => {
    const deviceId = "92000000-0000-4000-8000-0000000000d1";
    const device = { kind: "remote-device", actorId: deviceId, deviceId } as never;
    const local = { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" };
    const commands = [
      {
        kind: "change-work-project-permission-mode",
        projectId: workId,
        expectedVersion: 1,
        permissionMode: "full-access",
      },
      {
        kind: "change-work-project-developer-tools",
        projectId: workId,
        expectedVersion: 1,
        enabled: true,
      },
    ];
    const actorsBy = async (actor?: never) => {
      const actors: Array<unknown> = [];
      for (const command of commands) {
        const fixture = fixtureService({ projects: [workProject()] });
        const result = await fixture.service.executeProject(windowId, command as never, actor);
        for (const call of fixture.append.mock.calls) actors.push(call[0]?.events?.[0]?.actor);
        if (result.kind === "work-project-developer-tools-changed") {
          actors.push(result.project.developerTools?.changedBy);
        }
      }
      return actors;
    };

    // The level change, its lowering record, the switch, and who the Project
    // itself says turned the switch.
    expect(await actorsBy(device)).toEqual([device, device, device, device]);
    expect(await actorsBy()).toEqual([local, local, local, local]);
  });

  it("saves a folder Project's actions as one journaled event, since Work has the shell", async () => {
    const fixture = fixtureService({ projects: [workProject()] });
    const actions = [
      {
        id: "92000000-0000-4000-8000-000000000002",
        name: "Build",
        command: "make pdf",
        directory: ".",
      },
    ];
    const result = await fixture.service.executeProject(windowId, {
      kind: "change-work-project-actions",
      projectId: workId,
      expectedVersion: 1,
      actions,
    } as never);
    expect(result).toMatchObject({
      kind: "work-project-actions-changed",
      project: { actions, version: 2 },
    });
    expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
      "project.work-actions-changed@1",
    );
  });

  it("lets a folder Project override the mode new threads start in and journals a lowering with its scope", async () => {
    const fixture = fixtureService({ projects: [workProject()] });
    const result = await fixture.service.executeProject(windowId, {
      kind: "change-work-project-permission-mode",
      projectId: workId,
      expectedVersion: 1,
      permissionMode: "full-access",
    } as never);
    expect(result).toMatchObject({
      kind: "work-project-permission-mode-changed",
      project: { defaultPermissionMode: "full-access", version: 2 },
    });
    const names = fixture.append.mock.calls.map((call) => call[0]?.events?.[0]?.eventName);
    expect(names).toEqual(["project.work-permission-mode-changed@1", "guardrail.level-lowered@1"]);
    expect(fixture.append.mock.calls[1]?.[0]?.events?.[0]?.payload).toEqual({
      scope: "project",
      surface: "work",
      to: "full-access",
      projectId: workId,
    });
  });

  it("does not journal a lowering when a folder Project returns to Ask first or to the Settings default", async () => {
    const fixture = fixtureService({ projects: [workProject()] });
    await fixture.service.executeProject(windowId, {
      kind: "change-work-project-permission-mode",
      projectId: workId,
      expectedVersion: 1,
      permissionMode: "ask-first",
    } as never);
    expect(fixture.append).toHaveBeenCalledTimes(1);
  });

  it("starts a folder Project in Plan without journaling a lowering", async () => {
    const fixture = fixtureService({ projects: [workProject()] });
    const result = await fixture.service.executeProject(windowId, {
      kind: "change-work-project-permission-mode",
      projectId: workId,
      expectedVersion: 1,
      permissionMode: "plan",
    } as never);
    expect(result).toMatchObject({
      kind: "work-project-permission-mode-changed",
      project: { defaultPermissionMode: "plan" },
    });
    expect(fixture.append).toHaveBeenCalledTimes(1);
  });

  it("writes STATUS.md and never AGENTS.md into the folder when a folder Project opts into a status file", async () => {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "octant-status-opt-in-")));
    try {
      const files = new WorkProjectStatusFiles();
      const project = workProject();
      if (project.type !== "work") throw new Error("Expected Work Project fixture.");
      const fixture = fixtureService({
        projects: [{ ...project, binding: { canonicalRoot: folder } }],
        seedWorkProjectStatusFile: async (root, name, today) => {
          await files.seed(root, name, today);
        },
      });
      const result = await fixture.service.executeProject(windowId, {
        kind: "change-work-project-status-file",
        projectId: workId,
        expectedVersion: 1,
        statusFile: "enabled",
      });
      expect(result).toMatchObject({
        kind: "work-project-status-file-changed",
        project: { statusFile: "enabled", version: 2 },
      });
      expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
        "project.work-status-file-changed@1",
      );
      expect(readdirSync(folder)).toEqual(["STATUS.md"]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("writes no status file when the bound folder no longer resolves to its stored root", async () => {
    const seedWorkProjectStatusFile = vi.fn(async () => undefined);
    const fixture = fixtureService({
      projects: [workProject()],
      // The folder was renamed and its old path now links elsewhere.
      validate: async () => ({ canonicalRoot: "/somewhere/else" }),
      seedWorkProjectStatusFile,
    });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "change-work-project-status-file",
        projectId: workId,
        expectedVersion: 1,
        statusFile: "enabled",
      }),
    ).resolves.toMatchObject({ kind: "work-project-status-file-changed" });
    expect(seedWorkProjectStatusFile).not.toHaveBeenCalled();
  });

  it("refuses to give the default-folder Project a status file and writes nothing", async () => {
    const project = workProject();
    if (project.type !== "work") throw new Error("Expected Work Project fixture.");
    const seedWorkProjectStatusFile = vi.fn(async () => undefined);
    const fixture = fixtureService({
      projects: [{ ...project, origin: "default-folder" }],
      seedWorkProjectStatusFile,
    });
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "change-work-project-status-file",
        projectId: workId,
        expectedVersion: 1,
        statusFile: "enabled",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.append).not.toHaveBeenCalled();
    expect(seedWorkProjectStatusFile).not.toHaveBeenCalled();
  });

  it("changes a bound Project provider policy through one journaled event", async () => {
    const fixture = fixtureService({ projects: [codeProject()] });
    const result = await fixture.service.executeProject(windowId, {
      kind: "change-project-provider-policy",
      projectId: workId,
      expectedVersion: 1,
      policy: {
        mode: "whitelist",
        providerInstanceIds: ["00000000-0000-0000-0000-000000000607"],
      },
    });
    expect(result).toMatchObject({
      kind: "project-provider-policy-changed",
      project: {
        providerPolicy: {
          mode: "whitelist",
          providerInstanceIds: ["00000000-0000-0000-0000-000000000607"],
        },
        version: 2,
      },
    });
    expect(fixture.append).toHaveBeenCalledTimes(1);
    expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
      "project.provider-policy-changed@1",
    );
  });

  it("saves a memory Project's brand kit through one journaled event and refuses an unsafe value", async () => {
    const fixture = fixtureService({ projects: [memoryProject()] });
    const result = await fixture.service.executeProject(windowId, {
      kind: "change-project-brand-kit",
      projectId: folderlessThreadId,
      expectedVersion: 1,
      brandKit: { "color-primary": "#0a7d5a" },
    });
    expect(result).toMatchObject({
      kind: "project-brand-kit-changed",
      project: { brandKit: { "color-primary": "#0a7d5a" }, version: 2 },
    });
    expect(fixture.append).toHaveBeenCalledTimes(1);
    expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
      "project.brand-kit-changed@1",
    );
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "change-project-brand-kit",
        projectId: folderlessThreadId,
        expectedVersion: 2,
        brandKit: { "color-primary": "red; } body { display: none" },
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.append).toHaveBeenCalledTimes(1);
  });

  it("journals a person's swap of the Project's design system and refuses one outside its folders", async () => {
    const project = codeProject();
    const fixture = fixtureService({ projects: [project] });
    const folder = project.binding.canonicalRoot;
    const result = await fixture.service.executeProject(windowId, {
      kind: "change-project-design-system",
      projectId: project.id,
      expectedVersion: 1,
      designSystem: { kind: "file", folder, path: "apps/site/DESIGN.md" },
    });
    expect(result).toMatchObject({
      kind: "project-design-system-changed",
      project: { designSystem: { kind: "file", folder, path: "apps/site/DESIGN.md" }, version: 2 },
    });
    expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
      "project.design-system-changed@1",
    );
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "change-project-design-system",
        projectId: project.id,
        expectedVersion: 2,
        designSystem: { kind: "file", folder: "/elsewhere", path: "DESIGN.md" },
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.append).toHaveBeenCalledTimes(1);
  });

  it("authorizes only a local choice with repository access and can clear a signed-out login offline", async () => {
    const project = codeProject();
    const profile = { host: "github.com", login: "work" };
    const repository = { host: profile.host, owner: "acme", repository: "app" };
    const choices = vi.fn(async () => ({ status: "ready" as const, profiles: [profile] }));
    const fixture = fixtureService({
      projects: [project],
      githubAccounts: { choices },
      observeCodeProjectRepository: async () => ({ connectedRepository: repository }),
    });
    const command = {
      kind: "change-code-project-github-profile",
      projectId: project.id,
      expectedVersion: 1,
      githubProfile: profile,
    };
    const changed = vi.fn();
    fixture.service.onGithubProfileChanged(changed);
    const local = { kind: "local-user" as const, actorId: OCTANT_LOCAL_ACTOR_ID };
    await expect(fixture.service.executeProject(windowId, command)).rejects.toMatchObject({
      failure: { category: "unauthorized" },
    });
    expect(choices).not.toHaveBeenCalled();
    await expect(
      fixture.service.executeProject(
        windowId,
        { ...command, githubProfile: { ...profile, login: "other" } },
        local,
      ),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(fixture.append).not.toHaveBeenCalled();
    expect(await fixture.service.executeProject(windowId, command, local)).toMatchObject({
      kind: "code-project-github-profile-changed",
      project: { githubProfile: profile, version: 2 },
    });
    expect(choices).toHaveBeenLastCalledWith(
      repository,
      undefined,
      expect.any(AbortSignal),
      profile,
    );
    expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
      "project.code-github-profile-changed@1",
    );
    expect(changed).toHaveBeenCalledExactlyOnceWith(project.id, profile);
    choices.mockClear();
    const cleared = await fixture.service.executeProject(
      windowId,
      { ...command, githubProfile: null, expectedVersion: 2 },
      local,
    );
    expect(cleared).toMatchObject({
      kind: "code-project-github-profile-changed",
      project: { version: 3 },
    });
    expect(
      cleared.kind === "code-project-github-profile-changed" && cleared.project.githubProfile,
    ).toBeUndefined();
    expect(changed).toHaveBeenLastCalledWith(project.id, undefined);
    expect(choices).not.toHaveBeenCalled();
  });

  it("journals a Project's Linear team and project binding and clears it cleanly", async () => {
    const project = codeProject();
    const fixture = fixtureService({ projects: [project] });
    const target = {
      teamId: "team-oct",
      teamKey: "OCT",
      teamName: "Octant",
      projectId: "proj-preview",
      projectName: "Preview 1",
    };
    const bound = await fixture.service.executeProject(windowId, {
      kind: "change-project-linear-target",
      projectId: project.id,
      expectedVersion: 1,
      linearTarget: target,
    });
    expect(bound).toMatchObject({
      kind: "project-linear-target-changed",
      project: { linearTarget: target, version: 2 },
    });
    expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
      "project.linear-target-changed@1",
    );
    const cleared = await fixture.service.executeProject(windowId, {
      kind: "change-project-linear-target",
      projectId: project.id,
      expectedVersion: 2,
      linearTarget: null,
    });
    expect(cleared).toMatchObject({
      kind: "project-linear-target-changed",
      project: { version: 3 },
    });
    expect(cleared.kind === "project-linear-target-changed" && cleared.project.linearTarget).toBe(
      undefined,
    );
  });

  it("refuses a desktop recipe the recipe schema refuses and journals nothing", async () => {
    // The host offers the recipe's provider, so only the schema can refuse.
    const fixture = fixtureService({
      projects: [codeProject()],
      offeredDesktopProviders: () => [
        decodeLeasableDesktopProvider({
          providerId: "host-local",
          displayName: "This host",
          locality: "host-local",
          billed: false,
        }),
      ],
    });
    const recipe = {
      providerId: "host-local",
      screen: { width: 1280, height: 800 },
      network: "none",
      leaseMinutes: 30,
      maximumLeaseMinutes: 240,
      idleMinutes: 15,
    };
    for (const invalid of [
      { ...recipe, leaseMinutes: 60, maximumLeaseMinutes: 30 },
      { ...recipe, maximumLeaseMinutes: 241 },
      { ...recipe, screen: { width: 100, height: 800 } },
      { ...recipe, providerId: "Host Local" },
      { ...recipe, command: "rm -rf /" },
    ]) {
      await expect(
        fixture.service.executeProject(windowId, {
          kind: "change-code-project-desktop-recipe",
          projectId: workId,
          expectedVersion: 1,
          recipe: invalid,
        }),
      ).rejects.toMatchObject({ failure: { category: "invalid" } });
    }
    expect(fixture.append).not.toHaveBeenCalled();
    await expect(
      fixture.service.executeProject(windowId, {
        kind: "change-code-project-desktop-recipe",
        projectId: workId,
        expectedVersion: 1,
        recipe,
      }),
    ).resolves.toMatchObject({ project: { desktopRecipe: recipe, version: 2 } });
    expect(fixture.append).toHaveBeenCalledTimes(1);
  });

  it("journals one event per Project colour change and refuses it on an archived Project", async () => {
    const fixture = fixtureService({ projects: [memoryProject()] });
    const result = await fixture.service.executeProject(windowId, {
      kind: "change-project-color",
      projectId: folderlessThreadId,
      expectedVersion: 1,
      color: "purple",
    });
    expect(result).toMatchObject({
      kind: "project-color-changed",
      project: { color: "purple", version: 2 },
    });
    expect(fixture.append).toHaveBeenCalledTimes(1);
    expect(fixture.append.mock.calls[0]?.[0]?.events?.[0]?.eventName).toBe(
      "project.color-changed@1",
    );

    const archived = fixtureService({ projects: [{ ...memoryProject(), lifecycle: "archived" }] });
    await expect(
      archived.service.executeProject(windowId, {
        kind: "change-project-color",
        projectId: folderlessThreadId,
        expectedVersion: 1,
        color: "red",
      }),
    ).rejects.toMatchObject({ failure: { category: "invalid" } });
    expect(archived.append).not.toHaveBeenCalled();
  });

  it("replays a Project colour and its clearing across persistence restart", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-project-color-service-"));
    const projectId = decodeProjectId("00000000-0000-4000-8000-000000000697");
    const coloured = decodeProjectId("00000000-0000-4000-8000-000000000696");
    const run = <A>(body: (service: ProjectService) => Promise<A>) =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const persistence = yield* Persistence;
            return yield* Effect.promise(() => body(persistentService(persistence)));
          }).pipe(
            Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
          ),
        ),
      );
    try {
      await run(async (service) => {
        for (const id of [projectId, coloured]) {
          await service.executeProject(windowId, {
            kind: "create-chat-project",
            projectId: id,
            expectedVersion: 0,
            name: "Colour replay",
            hostId: "local",
          });
        }
        await service.executeProject(windowId, {
          kind: "change-project-color",
          projectId,
          expectedVersion: 1,
          color: "green",
        });
        await service.executeProject(windowId, {
          kind: "change-project-color",
          projectId,
          expectedVersion: 2,
          color: null,
        });
        await service.executeProject(windowId, {
          kind: "change-project-color",
          projectId: coloured,
          expectedVersion: 1,
          color: "orange",
        });
      });

      const restored = await run((service) => service.bootstrap(windowId));
      const byId = new Map(restored.active.map((project) => [project.id, project]));
      expect(byId.get(coloured)?.color).toBe("orange");
      expect(byId.get(projectId)?.color).toBeUndefined();
      expect(byId.get(projectId)?.version).toBe(3);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("replays the pull-request background refresh opt-in across persistence restart", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-project-pr-cadence-service-"));
    const codeId = decodeProjectId("00000000-0000-4000-8000-000000000698");
    const receiptId = `${"A".repeat(42)}A` as never;
    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const persistence = yield* Persistence;
            const service = persistentService(persistence);
            yield* Effect.promise(() =>
              service.executeProject(windowId, {
                kind: "create-code-project",
                projectId: codeId,
                expectedVersion: 0,
                name: "Persistent cadence",
                receiptId,
                hostId: "local",
              }),
            );
            yield* Effect.promise(() =>
              service.executeProject(windowId, {
                kind: "change-code-project-pull-request-background-refresh",
                projectId: codeId,
                expectedVersion: 1,
                pullRequestBackgroundRefresh: "enabled",
              }),
            );
          }).pipe(
            Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
          ),
        ),
      );

      const restored = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const persistence = yield* Persistence;
            return yield* Effect.promise(() => persistentService(persistence).bootstrap(windowId));
          }).pipe(
            Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
          ),
        ),
      );
      expect(restored.active).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: codeId, pullRequestBackgroundRefresh: "enabled" }),
        ]),
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("replays a checkout Project access policy across persistence restart", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-project-access-service-"));
    const codeId = decodeProjectId("00000000-0000-4000-8000-000000000699");
    const receiptId = `${"A".repeat(42)}A` as never;
    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const persistence = yield* Persistence;
            const service = persistentService(persistence);
            yield* Effect.promise(() =>
              service.executeProject(windowId, {
                kind: "create-code-project",
                projectId: codeId,
                expectedVersion: 0,
                name: "Persistent Code",
                receiptId,
                hostId: "local",
              }),
            );
            yield* Effect.promise(() =>
              service.executeProject(windowId, {
                kind: "change-code-project-access",
                projectId: codeId,
                expectedVersion: 1,
                codeAccessPersistence: "project-default",
              }),
            );
          }).pipe(
            Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
          ),
        ),
      );

      const restored = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const persistence = yield* Persistence;
            return yield* Effect.promise(() => persistentService(persistence).bootstrap(windowId));
          }).pipe(
            Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
          ),
        ),
      );
      expect(restored.active).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: codeId, codeAccessPersistence: "project-default" }),
        ]),
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("replays a checkout Project's delegated Code target and its removal across persistence restart", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-project-delegated-code-service-"));
    const codeId = decodeProjectId("00000000-0000-4000-8000-00000000069a");
    const receiptId = `${"A".repeat(42)}A` as never;
    const delegatedCode = {
      remoteName: "origin",
      baseBranch: "main",
      outcomeKind: "opened-pr",
      confirmedAt: now,
    } as const;
    const run = <A>(body: (service: ReturnType<typeof persistentService>) => Promise<A>) =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const persistence = yield* Persistence;
            return yield* Effect.promise(() => body(persistentService(persistence)));
          }).pipe(
            Effect.provide(makePersistenceLive({ dataDirectory: directory, clock: () => now })),
          ),
        ),
      );
    const restoredProject = async () =>
      (await run((service) => service.bootstrap(windowId))).active.find(
        (project) => String(project.id) === String(codeId),
      );
    try {
      await run(async (service) => {
        await service.executeProject(windowId, {
          kind: "create-code-project",
          projectId: codeId,
          expectedVersion: 0,
          name: "Delegated Code",
          receiptId,
          hostId: "local",
        });
        await service.executeProject(windowId, {
          kind: "change-code-project-delegated-code",
          projectId: codeId,
          expectedVersion: 1,
          delegatedCode,
        });
      });
      expect(await restoredProject()).toMatchObject({ delegatedCode });

      await run((service) =>
        service.executeProject(windowId, {
          kind: "change-code-project-delegated-code",
          projectId: codeId,
          expectedVersion: 2,
        }),
      );
      const cleared = await restoredProject();
      expect(cleared?.version).toBe(3);
      expect(cleared).not.toHaveProperty("delegatedCode");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

function activeMemory(): MemoryEntry {
  return {
    id: entryId,
    projectId: folderlessThreadId,
    kind: "decision",
    content: "Source truth",
    provenance: { kind: "user-authored" },
    author: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    status: "active",
    version: 1 as never,
    createdAt: now as never,
    updatedAt: now as never,
  };
}

function memoryProject(): Project {
  return {
    id: folderlessThreadId,
    type: "chat",
    name: "Chat",
    lifecycle: "active",
    pinned: false,
    rank: "0/1" as never,
    version: 1 as never,
    createdAt: now as never,
    updatedAt: now as never,
  };
}

function workProject(): Project {
  return {
    id: workId,
    type: "work",
    name: "Work",
    lifecycle: "active",
    pinned: false,
    rank: "0/1" as never,
    version: 1 as never,
    createdAt: now as never,
    updatedAt: now as never,
    binding: { canonicalRoot: "/canonical/work" },
    bindingHistory: [
      {
        revisionId: "00000000-0000-4000-8000-000000000606" as never,
        revision: 1,
        currentBinding: { canonicalRoot: "/canonical/work" },
        actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        changedAt: now as never,
      },
    ],
  };
}

function codeProject(): Extract<Project, { readonly type: "code" }> {
  const project = workProject();
  if (project.type !== "work") throw new Error("Expected Work Project fixture.");
  return {
    ...project,
    type: "code",
    codeAccessPersistence: "current-session",
  };
}

function fixtureService(
  options: {
    githubAccounts?: ProjectServiceOptions["githubAccounts"];
    projects?: Project[];
    hookProjectWindow?: typeof windowId;
    receipts?: BindingReceiptStore;
    nowMs?: number;
    settings?: { textThreadsEnabled: boolean; folderThreadsEnabled: boolean };
    appendError?: Error;
    sortProjects?: boolean;
    memory?: MemoryEntry[];
    validate?: (type: "work" | "code", path: string) => Promise<{ canonicalRoot: string }>;
    observeCodeProjectRepository?: (
      canonicalRoot: string,
    ) => Promise<CodeProjectRepositoryObservation | undefined>;
    initializeGitRepository?: (
      canonicalRoot: string,
    ) => Promise<
      | { readonly status: "initialized" }
      | { readonly status: "already-repository" }
      | { readonly status: "failed"; readonly message: string }
    >;
    defaultFolder?: () => string;
    ensureDirectory?: (path: string) => Promise<void>;
    checkoutSettings?: { requireGitRepository: boolean };
    seedWorkProjectStatusFile?: (
      canonicalRoot: string,
      projectName: string,
      today: string,
    ) => Promise<void>;
    offeredDesktopProviders?: () => ReadonlyArray<LeasableDesktopProvider>;
    homeDirectory?: string;
    /** The Project's Strict, read at each add; a function reads it as it changes. */
    strict?: boolean | (() => boolean);
    scratchFolders?: ScratchFolderPort;
    /** Work's Strict default in Settings, read as a scratch Project is made. */
    workStrict?: boolean;
  } = {},
) {
  const projects = [...(options.projects ?? [])];
  const memory = [...(options.memory ?? [])];
  const status = vi.fn(() => ({ state: "current" as const, integrity: "ok" as const }));
  const append = vi.fn((request: any) => {
    if (options.appendError !== undefined) throw options.appendError;
    const payload = request.events[0].payload as Record<string, unknown>;
    if (request.aggregate.aggregateType === "project") {
      const project = payload.project as Project;
      const index = projects.findIndex((candidate) => candidate.id === project.id);
      if (index === -1) projects.push(project);
      else projects[index] = project;
      return { aggregateVersion: project.version };
    }
    const entries = [payload.previousEntry, payload.entry].filter(Boolean) as MemoryEntry[];
    for (const entry of entries) {
      const index = memory.findIndex(
        (candidate) => candidate.projectId === entry.projectId && candidate.id === entry.id,
      );
      if (index === -1) memory.push(entry);
      else memory[index] = entry;
    }
    return { aggregateVersion: entries.at(-1)?.version };
  });
  const persistence = {
    journal: { append, transaction: <A>(body: () => A): A => body() },
    readProject: (id: typeof folderlessThreadId) => projects.find((project) => project.id === id),
    readWindowWorkspace: (id: typeof windowId) =>
      options.hookProjectWindow === id
        ? {
            workspace: {
              activePaneIds: { code: "fixture-active-pane" },
              layouts: { code: { kind: "pane", id: "fixture-inactive-pane" } },
              contextByMode: { code: { host: "local", projectId: workId } },
            },
          }
        : undefined,
    readProjects: (filter?: { lifecycle?: string }) => {
      const result = projects.filter(
        (project) => filter?.lifecycle === undefined || project.lifecycle === filter.lifecycle,
      );
      return options.sortProjects ? result.sort(compareProjectOrder) : result;
    },
    searchProjects: (query: string) =>
      projects.filter((project) =>
        [
          project.name,
          project.type,
          project.type === "chat" ? "" : project.binding.canonicalRoot,
        ].some((value) => value.toLowerCase().includes(query.trim().toLowerCase())),
      ),
    readMemoryEntry: (projectId: typeof folderlessThreadId, id: typeof entryId) =>
      memory.find((entry) => entry.projectId === projectId && entry.id === id),
    readProjectMemory: (projectId: typeof folderlessThreadId) => ({
      projectId,
      active: memory.filter((entry) => entry.projectId === projectId && entry.status === "active"),
      history: memory.filter((entry) => entry.projectId === projectId && entry.status !== "active"),
    }),
    readShellSettings: () => ({
      settings: {
        ...(options.settings ?? { textThreadsEnabled: true, folderThreadsEnabled: true }),
        sidebarWidth: 280,
        contextSidebarWidth: 360,
        lastContextSurface: null,
        sidebarMaterial: "system",
      },
      aggregateVersion: 0,
    }),
    readCheckoutSettings: () =>
      options.checkoutSettings === undefined ? undefined : { settings: options.checkoutSettings },
    status,
  } as unknown as PersistenceService;
  return {
    append,
    status,
    readProject: persistence.readProject,
    service: new ProjectService({
      persistence,
      bindingReceiptStore:
        options.receipts ?? ({ consume: () => ({ canonicalRoot: "/unused" }) } as never),
      projectRootPort: {
        validate: options.validate ?? (async (_type, path) => ({ canonicalRoot: path })),
      },
      uuid: uuidSequence(),
      clock: () => now,
      now: () => options.nowMs ?? 0,
      ...(options.githubAccounts && { githubAccounts: options.githubAccounts }),
      ...(options.observeCodeProjectRepository === undefined
        ? {}
        : { observeCodeProjectRepository: options.observeCodeProjectRepository }),
      ...(options.initializeGitRepository === undefined
        ? {}
        : { initializeGitRepository: options.initializeGitRepository }),
      ...(options.defaultFolder === undefined ? {} : { defaultFolder: options.defaultFolder }),
      ...(options.ensureDirectory === undefined
        ? {}
        : { ensureDirectory: options.ensureDirectory }),
      ...(options.seedWorkProjectStatusFile === undefined
        ? {}
        : { seedWorkProjectStatusFile: options.seedWorkProjectStatusFile }),
      ...(options.offeredDesktopProviders === undefined
        ? {}
        : { offeredDesktopProviders: options.offeredDesktopProviders }),
      ...(options.homeDirectory === undefined
        ? {}
        : { homeDirectory: () => options.homeDirectory ?? "" }),
      resolveProjectStrict: () =>
        typeof options.strict === "function" ? options.strict() : (options.strict ?? false),
      ...(options.scratchFolders === undefined ? {} : { scratchFolders: options.scratchFolders }),
      resolveWorkStrictDefault: () => options.workStrict ?? false,
    }),
  };
}

function persistentService(persistence: PersistenceService): ProjectService {
  return new ProjectService({
    persistence,
    bindingReceiptStore: { consume: () => ({ canonicalRoot: "/unused" }) } as never,
    projectRootPort: { validate: async (_type, path) => ({ canonicalRoot: path }) },
    uuid: uuidSequence(),
    clock: () => now,
  });
}

function uuidSequence() {
  let value = 700;
  return () => `00000000-0000-4000-8000-${String(value++).padStart(12, "0")}`;
}
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
