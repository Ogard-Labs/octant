import {
  decodeDesktopCredentialRef,
  decodeDesktopMachineId,
  decodeDesktopPlacementId,
  decodeDesktopRecipe,
  decodeLeasableDesktopProvider,
} from "@octant/contracts/desktop-lease";
import type { UtcTimestamp } from "@octant/contracts/events";
import {
  decodeBindingRevisionId,
  decodeProject,
  decodeProjectAction,
  decodeProjectId,
  decodeProjectRank,
  type CanonicalProjectBinding,
  type Project,
  type ProjectActor,
} from "@octant/contracts/projects";
import { describe, expect, it, vi } from "vitest";
import {
  ProjectPolicyRejected,
  addProjectExtraFolder,
  extraFolderIsHome,
  extraFolderRefusal,
  folderContainsPath,
  projectExtraFolderRoots,
  removeProjectExtraFolder,
  changeCodeProjectAccess,
  changeCodeProjectActions,
  changeCodeProjectPermissionMode,
  changeCodeProjectAutoReviewer,
  changeWorkProjectAutoReviewer,
  changeCodeProjectDesktopRecipe,
  changeWorkProjectDesktopRecipe,
  changeCodeProjectAgentDefaultBranchPush,
  changeCodeProjectAgentOwnBranchReplace,
  changeCodeProjectAgentMerge,
  codeProjectAgentsMayComment,
  codeProjectAgentsMayReplaceOwnBranch,
  codeProjectAgentsMayMerge,
  codeProjectAgentsMayUpdateIssues,
  changeCodeProjectDelegatedCode,
  changeCodeProjectIssueUpdates,
  changeCodeProjectOwnToolchain,
  changeCodeProjectAgentPullRequestComments,
  changeCodeProjectPullRequestBackgroundRefresh,
  changeProjectAccessLimit,
  changeProjectAgentMemoryWrites,
  changeProjectCrossProjectThreadReads,
  changeProjectImageGenerationChoice,
  changeProjectBrandKit,
  changeProjectColor,
  changeProjectDesignSystem,
  changeProjectLifecycle,
  changeProjectNativeProviders,
  changeWorkProjectPermissionMode,
  changeWorkProjectStatusFile,
  compareProjectOrder,
  createProject,
  moveProject,
  rankBetween,
  relinkProject,
  renameProject,
  projectAgentsMayWriteMemory,
  promoteScratchProject,
  workProjectKeepsStatusFile,
} from "./projectPolicy";

const ids = {
  chat: decodeProjectId("11111111-1111-4111-8111-111111111111"),
  work: decodeProjectId("22222222-2222-4222-8222-222222222222"),
  code: decodeProjectId("33333333-3333-4333-8333-333333333333"),
  later: decodeProjectId("44444444-4444-4444-8444-444444444444"),
  revision1: decodeBindingRevisionId("55555555-5555-4555-8555-555555555555"),
  revision2: decodeBindingRevisionId("66666666-6666-4666-8666-666666666666"),
} as const;

const createdAt = "2026-07-14T08:00:00.000Z" as UtcTimestamp;
const updatedAt = "2026-07-14T09:00:00.000Z" as UtcTimestamp;
const actor = {
  kind: "local-user",
  actorId: "77777777-7777-4777-8777-777777777777",
} as ProjectActor;
const root = { canonicalRoot: "/Users/example/Workspace" } as CanonicalProjectBinding;
const home = "/Users/example";

function makeProject(
  id: Project["id"],
  rank: string,
  options: {
    readonly type?: Project["type"];
    readonly pinned?: boolean;
    readonly lifecycle?: Project["lifecycle"];
    readonly name?: string;
    readonly binding?: CanonicalProjectBinding;
  } = {},
): Project {
  const type = options.type ?? "chat";
  const common = {
    id,
    name: options.name ?? `Project ${id.slice(0, 4)}`,
    lifecycle: options.lifecycle ?? "active",
    pinned: options.pinned ?? false,
    rank: decodeProjectRank(rank),
    version: 1,
    createdAt,
    updatedAt: createdAt,
  } as const;
  if (type === "chat") return decodeProject({ ...common, type });
  const binding = options.binding ?? root;
  const bound = {
    ...common,
    type,
    binding,
    bindingHistory: [
      {
        revisionId: ids.revision1,
        revision: 1,
        currentBinding: binding,
        actor,
        changedAt: createdAt,
      },
    ],
  } as const;
  return decodeProject(
    type === "code" ? { ...bound, codeAccessPersistence: "current-session" } : bound,
  );
}

describe("Project creation and lifecycle", () => {
  it("creates strict Chat, Work, and Code variants with safe defaults", () => {
    const chat = createProject({
      type: "chat",
      id: ids.chat,
      name: "  Product notes  ",
      rank: decodeProjectRank("0/1"),
      createdAt,
    });
    const work = createProject({
      type: "work",
      id: ids.work,
      name: "Workspace",
      rank: decodeProjectRank("0/1"),
      binding: root,
      revisionId: ids.revision1,
      actor,
      createdAt,
    });
    const code = createProject({
      type: "code",
      id: ids.code,
      name: "Repository",
      rank: decodeProjectRank("0/1"),
      binding: root,
      revisionId: ids.revision1,
      actor,
      createdAt,
    });

    expect(chat).toEqual({
      id: ids.chat,
      type: "chat",
      name: "Product notes",
      lifecycle: "active",
      pinned: false,
      rank: decodeProjectRank("0/1"),
      version: 1,
      createdAt,
      updatedAt: createdAt,
    });
    expect(work).toMatchObject({ type: "work", binding: root });
    expect(code).toMatchObject({
      type: "code",
      binding: root,
      codeAccessPersistence: "current-session",
    });
    expect(work.id).not.toBe(code.id);
    expect(work.bindingHistory).not.toBe(code.bindingHistory);
  });

  it("rejects empty names and binding inputs on virtual memory Projects", () => {
    expect(() =>
      createProject({
        type: "chat",
        id: ids.chat,
        name: "   ",
        rank: decodeProjectRank("0/1"),
        createdAt,
      }),
    ).toThrow(ProjectPolicyRejected);
    expect(() =>
      createProject({
        type: "chat",
        id: ids.chat,
        name: "Chat",
        rank: decodeProjectRank("0/1"),
        binding: root,
        revisionId: ids.revision1,
        actor,
        createdAt,
      } as never),
    ).toThrow(ProjectPolicyRejected);
  });

  it("changes only the canonical checkout Project access policy", () => {
    const project = makeProject(ids.code, "0/1", { type: "code" });
    const changed = changeCodeProjectAccess(project, "project-default", updatedAt);
    expect(changed).toMatchObject({
      type: "code",
      codeAccessPersistence: "project-default",
      version: 2,
    });
    expect(() =>
      changeCodeProjectAccess(makeProject(ids.chat, "0/1"), "project-default", updatedAt),
    ).toThrow(ProjectPolicyRejected);
  });

  it("sets a checkout Project's Auto reviewer and returns it to Settings, refusing a non-change", () => {
    const project = makeProject(ids.code, "0/1", { type: "code" });
    const shield = changeCodeProjectAutoReviewer(project, "octant-shield", updatedAt);
    expect(shield).toMatchObject({ autoReviewer: "octant-shield", version: project.version + 1 });
    const back = changeCodeProjectAutoReviewer(shield, undefined, updatedAt);
    expect(back).not.toHaveProperty("autoReviewer");
    expect(() => changeCodeProjectAutoReviewer(back, undefined, updatedAt)).toThrow();
  });

  it("sets a folder Project's Auto reviewer and returns it to Settings, refusing archived or non-Work Projects", () => {
    const project = makeProject(ids.work, "0/1", { type: "work" });
    const shield = changeWorkProjectAutoReviewer(project, "octant-shield", updatedAt);
    expect(shield).toMatchObject({ autoReviewer: "octant-shield", version: project.version + 1 });
    const back = changeWorkProjectAutoReviewer(shield, undefined, updatedAt);
    expect(back).not.toHaveProperty("autoReviewer");
    expect(() => changeWorkProjectAutoReviewer(back, undefined, updatedAt)).toThrow();
    expect(() =>
      changeWorkProjectAutoReviewer(
        { ...project, lifecycle: "archived" },
        "octant-shield",
        updatedAt,
      ),
    ).toThrow(ProjectPolicyRejected);
    expect(() =>
      changeWorkProjectAutoReviewer(
        makeProject(ids.code, "0/1", { type: "code" }),
        "octant-shield",
        updatedAt,
      ),
    ).toThrow(ProjectPolicyRejected);
  });

  it("sets a Project's sandbox at Full access beside its mode, and returns it to Settings when not named", () => {
    const project = makeProject(ids.code, "0/1", { type: "code" });
    const sandboxed = changeCodeProjectPermissionMode(project, "full-access", updatedAt, true);
    expect(sandboxed).toMatchObject({
      defaultPermissionMode: "full-access",
      defaultFullAccessSandbox: true,
    });
    // Only the sandbox changing is still a change.
    const open = changeCodeProjectPermissionMode(sandboxed, "full-access", updatedAt, false);
    expect(open.defaultFullAccessSandbox).toBe(false);
    expect(changeCodeProjectPermissionMode(open, "full-access", updatedAt)).not.toHaveProperty(
      "defaultFullAccessSandbox",
    );
    expect(() => changeCodeProjectPermissionMode(open, "full-access", updatedAt, false)).toThrow(
      ProjectPolicyRejected,
    );
  });

  it("sets a checkout Project's default mode and keeps its remembered Full access in step", () => {
    const project = makeProject(ids.code, "0/1", { type: "code" });
    const full = changeCodeProjectPermissionMode(project, "full-access", updatedAt);
    expect(full).toMatchObject({
      defaultPermissionMode: "full-access",
      codeAccessPersistence: "project-default",
      version: 2,
    });
    const followsSettings = changeCodeProjectPermissionMode(full, undefined, updatedAt);
    expect(followsSettings).not.toHaveProperty("defaultPermissionMode");
    expect(followsSettings.codeAccessPersistence).toBe("current-session");
    expect(() => changeCodeProjectPermissionMode(full, "full-access", updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
    expect(() =>
      changeCodeProjectPermissionMode(makeProject(ids.chat, "0/1"), "auto", updatedAt),
    ).toThrow(ProjectPolicyRejected);
    // A Project that remembered Full access before Project modes existed has no
    // mode of its own; returning it to Settings must still clear the memory.
    const legacyFull = changeCodeProjectAccess(project, "project-default", updatedAt);
    expect(legacyFull).not.toHaveProperty("defaultPermissionMode");
    expect(changeCodeProjectPermissionMode(legacyFull, undefined, updatedAt)).toMatchObject({
      codeAccessPersistence: "current-session",
    });
    // The older remembered-access switch speaks for the whole mode when used.
    expect(changeCodeProjectAccess(full, "current-session", updatedAt)).not.toHaveProperty(
      "defaultPermissionMode",
    );
  });

  it("enables background pull-request refresh on a checkout Project and bumps its version", () => {
    const project = makeProject(ids.code, "0/1", { type: "code" });
    const enabled = changeCodeProjectPullRequestBackgroundRefresh(project, "enabled", updatedAt);
    expect(enabled).toMatchObject({
      type: "code",
      pullRequestBackgroundRefresh: "enabled",
      version: 2,
    });
    // Absence reads as disabled, so a "disable" of an untouched Project is a
    // no-op the journal must never record.
    expect(() =>
      changeCodeProjectPullRequestBackgroundRefresh(project, "disabled", updatedAt),
    ).toThrow(ProjectPolicyRejected);
    expect(() =>
      changeCodeProjectPullRequestBackgroundRefresh(
        makeProject(ids.chat, "0/1"),
        "enabled",
        updatedAt,
      ),
    ).toThrow(ProjectPolicyRejected);
  });

  it("lets a checkout Project use its own toolchain for language services, which starts off for every Project", () => {
    const project = makeProject(ids.code, "0/1", { type: "code" });
    const own = changeCodeProjectOwnToolchain(project, "enabled", updatedAt);
    expect(own).toMatchObject({ type: "code", ownToolchain: "enabled", version: 2 });
    expect(changeCodeProjectOwnToolchain(own, "disabled", updatedAt)).toMatchObject({
      ownToolchain: "disabled",
      version: 3,
    });
    expect(() => changeCodeProjectOwnToolchain(project, "disabled", updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
    expect(() =>
      changeCodeProjectOwnToolchain(
        makeProject(ids.work, "0/1", { type: "work" }),
        "enabled",
        updatedAt,
      ),
    ).toThrow(ProjectPolicyRejected);
  });

  it("marks a checkout Project as taking delegated Code work with its confirmed target, and takes the mark off", () => {
    const project = makeProject(ids.code, "0/1", { type: "code" });
    const target = {
      remoteName: "origin",
      baseBranch: "main",
      outcomeKind: "opened-pr" as const,
      confirmedAt: updatedAt,
    };
    const marked = changeCodeProjectDelegatedCode(project, target, updatedAt);
    expect(marked).toMatchObject({ delegatedCode: target, version: 2 });
    const unmarked = changeCodeProjectDelegatedCode(marked, undefined, updatedAt);
    expect(unmarked.delegatedCode).toBeUndefined();
    expect(unmarked.version).toBe(3);
    expect(() => changeCodeProjectDelegatedCode(project, undefined, updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
    expect(() =>
      changeCodeProjectDelegatedCode(
        makeProject(ids.work, "0/1", { type: "work" }),
        target,
        updatedAt,
      ),
    ).toThrow(ProjectPolicyRejected);
  });

  it("lets a checkout Project turn agents' merging off and back on, which starts on for every Project", () => {
    const project = makeProject(ids.code, "0/1", { type: "code" });
    expect(() => changeCodeProjectAgentMerge(project, "enabled", updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
    const stopped = changeCodeProjectAgentMerge(project, "disabled", updatedAt);
    expect(stopped).toMatchObject({ type: "code", agentMerge: "disabled", version: 2 });
    expect(changeCodeProjectAgentMerge(stopped, "enabled", updatedAt)).toMatchObject({
      agentMerge: "enabled",
      version: 3,
    });
    expect(() =>
      changeCodeProjectAgentMerge(
        makeProject(ids.work, "0/1", { type: "work" }),
        "enabled",
        updatedAt,
      ),
    ).toThrow(ProjectPolicyRejected);
  });

  it("reads a checkout Project that never set Agents may merge as letting agents merge", () => {
    const project = makeProject(ids.code, "0/1", { type: "code" });
    expect(codeProjectAgentsMayMerge(project)).toBe(true);
    const stopped = changeCodeProjectAgentMerge(project, "disabled", updatedAt);
    expect(codeProjectAgentsMayMerge(stopped)).toBe(false);
    expect(
      codeProjectAgentsMayMerge(changeCodeProjectAgentMerge(stopped, "enabled", updatedAt)),
    ).toBe(true);
    expect(codeProjectAgentsMayMerge(makeProject(ids.work, "0/1", { type: "work" }))).toBe(false);
    expect(codeProjectAgentsMayMerge(undefined)).toBe(false);
  });

  it("keeps, replaces, and drops a Project's image generation choice, and refuses a change that changes nothing", () => {
    const choice = {
      profileInstanceId: "a3000000-0000-4000-8000-000000000001",
      modelId: "gpt-image-2",
    } as never;
    for (const type of ["chat", "work", "code"] as const) {
      const project = makeProject(ids[type], "0/1", { type });
      const kept = changeProjectImageGenerationChoice(project, choice, updatedAt);
      expect(kept).toMatchObject({ type, imageGenerationChoice: choice, version: 2 });
      expect(() => changeProjectImageGenerationChoice(kept, choice, updatedAt)).toThrow(
        ProjectPolicyRejected,
      );
      const dropped = changeProjectImageGenerationChoice(kept, undefined, updatedAt);
      expect(dropped.version).toBe(3);
      expect("imageGenerationChoice" in dropped).toBe(false);
      // Dropping is the person's Ask again; keeping a choice again clears it.
      expect(dropped.imageGenerationAskAgain).toBe(true);
      expect(
        "imageGenerationAskAgain" in changeProjectImageGenerationChoice(dropped, choice, updatedAt),
      ).toBe(false);
      expect(() => changeProjectImageGenerationChoice(project, undefined, updatedAt)).toThrow(
        ProjectPolicyRejected,
      );
    }
  });

  it("keeps a Project's video choice beside its image choice, by the same rule", () => {
    const image = {
      profileInstanceId: "a3000000-0000-4000-8000-000000000001",
      modelId: "gpt-image-2",
    } as never;
    const video = {
      profileInstanceId: "a3000000-0000-4000-8000-000000000002",
      modelId: "gemini-omni-1.2-flash",
    } as never;
    const project = changeProjectImageGenerationChoice(
      makeProject(ids.work, "0/1", { type: "work" }),
      image,
      updatedAt,
    );
    const both = changeProjectImageGenerationChoice(project, video, updatedAt, "video");
    expect(both).toMatchObject({ imageGenerationChoice: image, videoGenerationChoice: video });
    expect(() => changeProjectImageGenerationChoice(both, video, updatedAt, "video")).toThrow(
      ProjectPolicyRejected,
    );
    const askAgain = changeProjectImageGenerationChoice(both, undefined, updatedAt, "video");
    expect(askAgain.videoGenerationAskAgain).toBe(true);
    expect(askAgain.imageGenerationChoice).toEqual(image);
    expect("imageGenerationAskAgain" in askAgain).toBe(false);
  });

  it("lets a Project of any mode stop agents writing its memory without asking, which starts on", () => {
    for (const type of ["chat", "work", "code"] as const) {
      const project = makeProject(ids[type], "0/1", { type });
      expect(projectAgentsMayWriteMemory(project)).toBe(true);
      const stopped = changeProjectAgentMemoryWrites(project, "disabled", updatedAt);
      expect(stopped).toMatchObject({ type, agentMemoryWrites: "disabled", version: 2 });
      expect(projectAgentsMayWriteMemory(stopped)).toBe(false);
      expect(changeProjectAgentMemoryWrites(stopped, "enabled", updatedAt)).toMatchObject({
        agentMemoryWrites: "enabled",
        version: 3,
      });
      expect(() => changeProjectAgentMemoryWrites(project, "enabled", updatedAt)).toThrow(
        ProjectPolicyRejected,
      );
    }
    expect(projectAgentsMayWriteMemory(undefined)).toBe(false);
  });

  it("lets a folder or checkout Project's person turn a never-set cross-Project switch off or pin it on, and refuses memory Projects", () => {
    for (const type of ["work", "code"] as const) {
      const project = makeProject(ids[type], "0/1", { type });
      const allowed = changeProjectCrossProjectThreadReads(project, "enabled", updatedAt);
      expect(allowed).toMatchObject({ type, crossProjectThreadReads: "enabled", version: 2 });
      expect(changeProjectCrossProjectThreadReads(allowed, "disabled", updatedAt)).toMatchObject({
        crossProjectThreadReads: "disabled",
        version: 3,
      });
      expect(changeProjectCrossProjectThreadReads(project, "disabled", updatedAt)).toMatchObject({
        crossProjectThreadReads: "disabled",
        version: 2,
      });
      expect(() => changeProjectCrossProjectThreadReads(allowed, "enabled", updatedAt)).toThrow(
        ProjectPolicyRejected,
      );
    }
    const chat = makeProject(ids.chat, "0/1", { type: "chat" });
    expect(() => changeProjectCrossProjectThreadReads(chat, "enabled", updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
  });

  it("sets and lifts a folder or checkout Project's highest level, and refuses Chat, archived and unchanged ones", () => {
    for (const type of ["work", "code"] as const) {
      const project = makeProject(ids[type], "0/1", { type });
      const limited = changeProjectAccessLimit(project, "no-full-access", updatedAt);
      expect(limited).toMatchObject({ type, accessLimit: "no-full-access", version: 2 });
      expect(limited).not.toHaveProperty("defaultPermissionMode");
      const lifted = changeProjectAccessLimit(limited, undefined, updatedAt);
      expect(lifted).not.toHaveProperty("accessLimit");
      expect(lifted.version).toBe(3);
      for (const refused of [
        () => changeProjectAccessLimit(limited, "no-full-access", updatedAt),
        () => changeProjectAccessLimit(project, undefined, updatedAt),
        () =>
          changeProjectAccessLimit({ ...project, lifecycle: "archived" }, "ask-first", updatedAt),
      ]) {
        expect(refused).toThrow(ProjectPolicyRejected);
      }
    }
    const chat = makeProject(ids.chat, "0/1", { type: "chat" });
    expect(() => changeProjectAccessLimit(chat, "ask-first", updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
  });

  it("moves a start level above the new highest to Ask first, forgets remembered Full access, and restores neither", () => {
    const code = changeCodeProjectAccess(
      makeProject(ids.code, "0/1", { type: "code" }),
      "project-default",
      updatedAt,
    );
    const limited = changeProjectAccessLimit(code, "no-full-access", updatedAt);
    expect(limited).toMatchObject({ codeAccessPersistence: "current-session" });
    expect(changeProjectAccessLimit(limited, undefined, updatedAt)).toMatchObject({
      codeAccessPersistence: "current-session",
    });

    const work = changeWorkProjectPermissionMode(
      makeProject(ids.work, "0/1", { type: "work" }),
      "auto",
      updatedAt,
    );
    expect(changeProjectAccessLimit(work, "no-full-access", updatedAt)).toMatchObject({
      defaultPermissionMode: "auto",
    });
    expect(changeProjectAccessLimit(work, "ask-first", updatedAt)).toMatchObject({
      defaultPermissionMode: "ask-first",
    });
  });

  it("refuses a start level above the highest, in both kinds of Project, and takes one within it", () => {
    const code = changeProjectAccessLimit(
      makeProject(ids.code, "0/1", { type: "code" }),
      "no-full-access",
      updatedAt,
    );
    const work = changeProjectAccessLimit(
      makeProject(ids.work, "0/1", { type: "work" }),
      "ask-first",
      updatedAt,
    );
    expect(() => changeCodeProjectPermissionMode(code, "full-access", updatedAt)).toThrow(
      /above this Project's highest level/,
    );
    expect(() => changeCodeProjectAccess(code, "project-default", updatedAt)).toThrow(
      /above this Project's highest level/,
    );
    expect(() => changeWorkProjectPermissionMode(work, "auto", updatedAt)).toThrow(
      /above this Project's highest level/,
    );
    expect(changeCodeProjectPermissionMode(code, "auto", updatedAt)).toMatchObject({
      defaultPermissionMode: "auto",
      accessLimit: "no-full-access",
    });
    expect(changeWorkProjectPermissionMode(work, "plan", updatedAt)).toMatchObject({
      defaultPermissionMode: "plan",
      accessLimit: "ask-first",
    });
  });

  it("lets agents comment on a checkout Project's pull requests until the person turns it off, and push to its default branch only once chosen", () => {
    const project = makeProject(ids.code, "0/1", { type: "code" });
    expect(codeProjectAgentsMayComment(project)).toBe(true);
    const comments = changeCodeProjectAgentPullRequestComments(project, "disabled", updatedAt);
    expect(comments).toMatchObject({ agentPullRequestComments: "disabled", version: 2 });
    expect(codeProjectAgentsMayComment(comments)).toBe(false);
    expect(comments).not.toHaveProperty("agentDefaultBranchPush");
    const pushes = changeCodeProjectAgentDefaultBranchPush(comments, "enabled", updatedAt);
    expect(pushes).toMatchObject({
      agentPullRequestComments: "disabled",
      agentDefaultBranchPush: "enabled",
      version: 3,
    });
    expect(() => changeCodeProjectAgentPullRequestComments(project, "enabled", updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
    expect(() => changeCodeProjectAgentDefaultBranchPush(project, "disabled", updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
    const work = makeProject(ids.work, "0/1", { type: "work" });
    expect(codeProjectAgentsMayComment(work)).toBe(false);
    expect(() => changeCodeProjectAgentPullRequestComments(work, "enabled", updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
    expect(() => changeCodeProjectAgentDefaultBranchPush(work, "enabled", updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
  });

  it("lets agents replace their own branch in a checkout Project only once the person chose it", () => {
    const project = makeProject(ids.code, "0/1", { type: "code" });
    expect(codeProjectAgentsMayReplaceOwnBranch(undefined)).toBe(false);
    expect(codeProjectAgentsMayReplaceOwnBranch(project)).toBe(false);
    const on = changeCodeProjectAgentOwnBranchReplace(project, "enabled", updatedAt);
    expect(on).toMatchObject({ agentOwnBranchReplace: "enabled", version: 2 });
    expect(codeProjectAgentsMayReplaceOwnBranch(on)).toBe(true);
    expect(
      codeProjectAgentsMayReplaceOwnBranch(
        changeCodeProjectAgentOwnBranchReplace(on, "disabled", updatedAt),
      ),
    ).toBe(false);
    const work = makeProject(ids.work, "0/1", { type: "work" });
    for (const change of [
      () => changeCodeProjectAgentOwnBranchReplace(project, "disabled", updatedAt),
      () => changeCodeProjectAgentOwnBranchReplace(on, "enabled", updatedAt),
      () => changeCodeProjectAgentOwnBranchReplace(work, "enabled", updatedAt),
    ])
      expect(change).toThrow(ProjectPolicyRejected);
  });

  it("lets agents update a checkout Project's linked issues until the person turns it off, keeping the host's own updates off until chosen", () => {
    const project = makeProject(ids.code, "0/1", { type: "code" });
    expect(codeProjectAgentsMayUpdateIssues(project)).toBe(true);
    const stopped = changeCodeProjectIssueUpdates(
      project,
      { agentsMayUpdateIssues: false },
      updatedAt,
    );
    expect(stopped).toMatchObject({
      agentsMayUpdateIssues: false,
      keepLinkedIssuesCurrent: false,
      version: 2,
    });
    expect(codeProjectAgentsMayUpdateIssues(stopped)).toBe(false);
    // Turning the host's own updates on leaves an agent's never-set switch on.
    const kept = changeCodeProjectIssueUpdates(
      project,
      { keepLinkedIssuesCurrent: true },
      updatedAt,
    );
    expect(codeProjectAgentsMayUpdateIssues(kept)).toBe(true);
    expect(() =>
      changeCodeProjectIssueUpdates(project, { agentsMayUpdateIssues: true }, updatedAt),
    ).toThrow(ProjectPolicyRejected);
    expect(codeProjectAgentsMayUpdateIssues(makeProject(ids.work, "0/1", { type: "work" }))).toBe(
      false,
    );
  });

  it("lets a folder Project opt into a status file, which starts off for every Project", () => {
    const project = makeProject(ids.work, "0/1", { type: "work" });
    expect(workProjectKeepsStatusFile(project)).toBe(false);
    const enabled = changeWorkProjectStatusFile(project, "enabled", updatedAt);
    expect(enabled).toMatchObject({ type: "work", statusFile: "enabled", version: 2 });
    expect(workProjectKeepsStatusFile(enabled)).toBe(true);
    expect(() => changeWorkProjectStatusFile(project, "disabled", updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
    expect(() =>
      changeWorkProjectStatusFile(
        makeProject(ids.code, "0/1", { type: "code" }),
        "enabled",
        updatedAt,
      ),
    ).toThrow(ProjectPolicyRejected);
  });

  it("keeps a brand kit on any Project type and clears it with an empty kit", () => {
    const kit = { "color-primary": "#0a7d5a", "font-heading": "georgia, serif" };
    for (const [id, type] of [
      [ids.chat, "chat"],
      [ids.work, "work"],
      [ids.code, "code"],
    ] as const) {
      const project = makeProject(id, "0/1", { type });
      const withKit = changeProjectBrandKit(project, kit, updatedAt);
      expect(withKit).toMatchObject({ brandKit: kit, version: 2 });
      const cleared = changeProjectBrandKit(withKit, {}, updatedAt);
      expect(cleared).not.toHaveProperty("brandKit");
    }
  });

  it("refuses a brand kit value that could end a declaration or load something", () => {
    const project = makeProject(ids.work, "0/1", { type: "work" });
    for (const kit of [
      { "color-primary": "red; } body { display: none" },
      { "color-primary": "url(https://example.com/x.png)" },
      { "font-body": "Some Web Font, sans-serif" },
      { "radius-card": "10px; color: red" },
    ]) {
      expect(() => changeProjectBrandKit(project, kit, updatedAt)).toThrow(ProjectPolicyRejected);
    }
  });

  it("swaps the design system a Project follows, turns it off, and returns to the automatic rule", () => {
    const project = makeProject(ids.code, "0/1", { type: "code" });
    if (project.type === "chat") throw new Error("expected a bound Project");
    const folder = project.binding.canonicalRoot;
    const chosen = changeProjectDesignSystem(
      project,
      { kind: "file", folder, path: "apps/site/DESIGN.md" },
      updatedAt,
    );
    expect(chosen).toMatchObject({
      designSystem: { kind: "file", folder, path: "apps/site/DESIGN.md" },
      version: 2,
    });
    const off = changeProjectDesignSystem(chosen, { kind: "none" }, updatedAt);
    expect(off).toMatchObject({ designSystem: { kind: "none" }, version: 3 });
    const automatic = changeProjectDesignSystem(off, null, updatedAt);
    expect(automatic).not.toHaveProperty("designSystem");
    expect(() => changeProjectDesignSystem(automatic, null, updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
  });

  it("refuses a design system outside the Project's folders, and any for a memory Project", () => {
    const project = makeProject(ids.work, "0/1", { type: "work" });
    expect(() =>
      changeProjectDesignSystem(
        project,
        { kind: "file", folder: "/somewhere/else", path: "DESIGN.md" },
        updatedAt,
      ),
    ).toThrow(ProjectPolicyRejected);
    expect(() =>
      changeProjectDesignSystem(makeProject(ids.chat, "0/1"), { kind: "none" }, updatedAt),
    ).toThrow(ProjectPolicyRejected);
  });

  it("refuses to save the brand kit a Project already has", () => {
    const kit = { "color-primary": "#0a7d5a" };
    const project = changeProjectBrandKit(
      makeProject(ids.work, "0/1", { type: "work" }),
      kit,
      updatedAt,
    );
    expect(() => changeProjectBrandKit(project, kit, updatedAt)).toThrow(ProjectPolicyRejected);
    expect(() =>
      changeProjectBrandKit(makeProject(ids.work, "0/1", { type: "work" }), {}, updatedAt),
    ).toThrow(ProjectPolicyRejected);
  });

  describe("a checkout Project's terminal actions", () => {
    const action = (name: string, command: string) =>
      decodeProjectAction({
        id: crypto.randomUUID(),
        name,
        command,
        directory: ".",
      });

    it("are replaced as a whole list and cleared by an empty one", () => {
      const project = makeProject(ids.code, "0/1", { type: "code" });
      const dev = action("Dev", "bun run dev");
      const saved = changeCodeProjectActions(project, [dev], updatedAt);
      expect(saved).toMatchObject({ actions: [dev], version: 2 });
      const cleared = changeCodeProjectActions(saved, [], updatedAt);
      expect(cleared).not.toHaveProperty("actions");
      expect(cleared.version).toBe(3);
    });

    it("refuse a folder Project, an archived Project, and a list that changes nothing", () => {
      const dev = action("Dev", "bun run dev");
      expect(() =>
        changeCodeProjectActions(makeProject(ids.work, "0/1", { type: "work" }), [dev], updatedAt),
      ).toThrow(ProjectPolicyRejected);
      expect(() =>
        changeCodeProjectActions(
          makeProject(ids.code, "0/1", { type: "code", lifecycle: "archived" }),
          [dev],
          updatedAt,
        ),
      ).toThrow(ProjectPolicyRejected);
      const saved = changeCodeProjectActions(
        makeProject(ids.code, "0/1", { type: "code" }),
        [dev],
        updatedAt,
      );
      expect(() => changeCodeProjectActions(saved, [dev], updatedAt)).toThrow(
        ProjectPolicyRejected,
      );
    });
  });

  describe("a checkout Project's desktop recipe", () => {
    const hostLocal = decodeLeasableDesktopProvider({
      providerId: "host-local",
      displayName: "This host",
      locality: "host-local",
      billed: false,
    });
    const recipe = decodeDesktopRecipe({
      providerId: "host-local",
      screen: { width: 1280, height: 800 },
      network: "none",
      leaseMinutes: 30,
      maximumLeaseMinutes: 240,
      idleMinutes: 15,
    });

    it("is set, replaced, and removed on a checkout Project", () => {
      const project = makeProject(ids.code, "0/1", { type: "code" });
      const set = changeCodeProjectDesktopRecipe(project, recipe, [hostLocal], updatedAt);
      expect(set).toMatchObject({ desktopRecipe: recipe, version: 2 });
      const wider = { ...recipe, screen: { width: 1920, height: 1080 } };
      expect(
        changeCodeProjectDesktopRecipe(set, wider, [hostLocal], updatedAt).desktopRecipe,
      ).toEqual(wider);
      // Removing needs no offered provider: a Project can always drop its recipe.
      const removed = changeCodeProjectDesktopRecipe(set, null, [], updatedAt);
      expect(removed).not.toHaveProperty("desktopRecipe");
      expect(removed.version).toBe(3);
    });

    it("refuses a provider this host does not offer, and allows filtered outbound network on a host-local desktop", () => {
      const project = makeProject(ids.code, "0/1", { type: "code" });
      expect(() => changeCodeProjectDesktopRecipe(project, recipe, [], updatedAt)).toThrow(
        ProjectPolicyRejected,
      );
      const allowed = changeCodeProjectDesktopRecipe(
        project,
        { ...recipe, network: "allow" },
        [hostLocal],
        updatedAt,
      );
      expect(allowed.desktopRecipe?.network).toBe("allow");
    });

    it("refuses a recipe moving to a provider that needs setup, and lets one already on it be edited or removed", () => {
      const cloud = decodeLeasableDesktopProvider({
        providerId: "e2b",
        displayName: "E2B",
        locality: "cloud",
        billed: true,
        needsSetup: "no-credential-store",
      });
      const keyed = {
        ...recipe,
        providerId: cloud.providerId,
        hourlyCostUsdCents: 25,
        credentialRef: decodeDesktopCredentialRef("5f0c6f7e-7b0a-4d43-9a3c-2f1d8f4e6a10"),
      };
      const project = makeProject(ids.code, "0/1", { type: "code" });
      expect(() => changeCodeProjectDesktopRecipe(project, keyed, [cloud], updatedAt)).toThrow(
        ProjectPolicyRejected,
      );
      const onCloud = { ...project, desktopRecipe: keyed } as typeof project;
      const edited = { ...keyed, idleMinutes: 30 };
      expect(
        changeCodeProjectDesktopRecipe(onCloud, edited, [cloud], updatedAt).desktopRecipe,
      ).toEqual(edited);
      expect(changeCodeProjectDesktopRecipe(onCloud, null, [cloud], updatedAt)).not.toHaveProperty(
        "desktopRecipe",
      );
    });

    it("keeps a cloud recipe only when it names a credential, and lets it reach the network", () => {
      const cloud = decodeLeasableDesktopProvider({
        providerId: "e2b",
        displayName: "E2B",
        locality: "cloud",
        billed: true,
      });
      const project = makeProject(ids.code, "0/1", { type: "code" });
      const keyless = {
        ...recipe,
        providerId: cloud.providerId,
        network: "allow" as const,
        hourlyCostUsdCents: 25,
      };
      expect(() => changeCodeProjectDesktopRecipe(project, keyless, [cloud], updatedAt)).toThrow(
        ProjectPolicyRejected,
      );
      const keyed = {
        ...keyless,
        credentialRef: decodeDesktopCredentialRef("5f0c6f7e-7b0a-4d43-9a3c-2f1d8f4e6a10"),
      };
      expect(
        changeCodeProjectDesktopRecipe(project, keyed, [cloud], updatedAt).desktopRecipe,
      ).toEqual(keyed);
    });

    it("lets a person remove a cloud recipe's key in place, but never move to the provider without one", () => {
      const cloud = decodeLeasableDesktopProvider({
        providerId: "e2b",
        displayName: "E2B",
        locality: "cloud",
        billed: true,
      });
      const keyed = {
        ...recipe,
        providerId: cloud.providerId,
        credentialRef: decodeDesktopCredentialRef("5f0c6f7e-7b0a-4d43-9a3c-2f1d8f4e6a10"),
        hourlyCostUsdCents: 25,
      };
      const { credentialRef: _removed, ...keyless } = keyed;
      const saved = changeCodeProjectDesktopRecipe(
        makeProject(ids.code, "0/1", { type: "code" }),
        keyed,
        [cloud, hostLocal],
        updatedAt,
      );
      const removed = changeCodeProjectDesktopRecipe(saved, keyless, [cloud], updatedAt);
      expect(removed.desktopRecipe).toEqual(keyless);
      // The keyless recipe stays editable on the same provider.
      const wider = { ...keyless, screen: { width: 1920, height: 1080 } };
      expect(
        changeCodeProjectDesktopRecipe(removed, wider, [cloud], updatedAt).desktopRecipe,
      ).toEqual(wider);
      const onThisHost = changeCodeProjectDesktopRecipe(saved, recipe, [hostLocal], updatedAt);
      expect(() =>
        changeCodeProjectDesktopRecipe(onThisHost, keyless, [cloud, hostLocal], updatedAt),
      ).toThrow(ProjectPolicyRejected);
    });

    it("asks a new billed recipe for the person's hourly cost, and keeps none on one that does not bill", () => {
      const cloud = decodeLeasableDesktopProvider({
        providerId: "e2b",
        displayName: "E2B",
        locality: "cloud",
        billed: true,
      });
      const project = makeProject(ids.code, "0/1", { type: "code" });
      const keyed = {
        ...recipe,
        providerId: cloud.providerId,
        credentialRef: decodeDesktopCredentialRef("5f0c6f7e-7b0a-4d43-9a3c-2f1d8f4e6a10"),
      };
      expect(() => changeCodeProjectDesktopRecipe(project, keyed, [cloud], updatedAt)).toThrow(
        "Enter what an hour of this desktop costs you",
      );
      const priced = { ...keyed, hourlyCostUsdCents: 25 };
      expect(
        changeCodeProjectDesktopRecipe(project, priced, [cloud], updatedAt).desktopRecipe,
      ).toEqual(priced);
      expect(() =>
        changeCodeProjectDesktopRecipe(
          project,
          { ...recipe, hourlyCostUsdCents: 25 },
          [hostLocal],
          updatedAt,
        ),
      ).toThrow("Only a desktop that bills you takes a cost per hour");
    });

    it("refuses a recipe that names a placement its provider does not offer", () => {
      const project = makeProject(ids.code, "0/1", { type: "code" });
      expect(() =>
        changeCodeProjectDesktopRecipe(
          project,
          { ...recipe, placementId: decodeDesktopPlacementId("this-machine") },
          [hostLocal],
          updatedAt,
        ),
      ).toThrow(ProjectPolicyRejected);
    });

    describe("for a provider whose daemon holds the person's sign-in", () => {
      const daemonRun = decodeLeasableDesktopProvider({
        providerId: "cua",
        displayName: "Cua Spaces",
        locality: "host-local",
        billed: false,
        daemon: true,
        placements: [
          {
            placementId: "this-machine",
            displayName: "This machine",
            locality: "host-local",
            billed: false,
          },
          {
            placementId: "other-machine",
            displayName: "Your other computer",
            locality: "cloud",
            billed: false,
            choosesMachine: true,
          },
        ],
      });
      const studio = {
        machineId: decodeDesktopMachineId("host-studio"),
        displayName: "studio",
      };
      const onDaemon = { ...recipe, providerId: daemonRun.providerId };
      const project = makeProject(ids.code, "0/1", { type: "code" });
      const save = (next: typeof recipe) =>
        changeCodeProjectDesktopRecipe(project, next, [daemonRun], updatedAt);

      it("keeps a recipe on one of its placements, on that placement's network rule", () => {
        const here = { ...onDaemon, placementId: decodeDesktopPlacementId("this-machine") };
        expect(save(here).desktopRecipe).toEqual(here);
        expect(() => save({ ...here, network: "allow" })).toThrow(ProjectPolicyRejected);
        expect(() => save(onDaemon)).toThrow(ProjectPolicyRejected);
        expect(() =>
          save({ ...onDaemon, placementId: decodeDesktopPlacementId("elsewhere") }),
        ).toThrow(ProjectPolicyRejected);
      });

      it("takes a placement off this machine in place of a credential, and refuses any key", () => {
        const away = {
          ...onDaemon,
          placementId: decodeDesktopPlacementId("other-machine"),
          machine: studio,
        };
        expect(save(away).desktopRecipe).toEqual(away);
        expect(() =>
          save({
            ...away,
            credentialRef: decodeDesktopCredentialRef("5f0c6f7e-7b0a-4d43-9a3c-2f1d8f4e6a10"),
          }),
        ).toThrow(ProjectPolicyRejected);
      });

      it("refuses network on a placement off this machine, whose loopback holds the person's own services", () => {
        const away = {
          ...onDaemon,
          placementId: decodeDesktopPlacementId("other-machine"),
          machine: studio,
        };
        expect(() => save({ ...away, network: "allow" })).toThrow(ProjectPolicyRejected);
      });

      it("names the machine a placement that runs on one of the person's machines uses, and only there", () => {
        const away = { ...onDaemon, placementId: decodeDesktopPlacementId("other-machine") };
        expect(() => save(away)).toThrow(ProjectPolicyRejected);
        expect(save({ ...away, machine: studio }).desktopRecipe?.machine).toEqual(studio);
        const here = { ...onDaemon, placementId: decodeDesktopPlacementId("this-machine") };
        expect(() => save({ ...here, machine: studio })).toThrow(ProjectPolicyRejected);
        expect(() =>
          changeCodeProjectDesktopRecipe(
            project,
            { ...recipe, machine: studio },
            [hostLocal],
            updatedAt,
          ),
        ).toThrow(ProjectPolicyRejected);
      });
    });

    it("refuses a folder or memory Project and a change that changes nothing", () => {
      for (const [id, type] of [
        [ids.chat, "chat"],
        [ids.work, "work"],
      ] as const) {
        expect(() =>
          changeCodeProjectDesktopRecipe(
            makeProject(id, "0/1", { type }),
            recipe,
            [hostLocal],
            updatedAt,
          ),
        ).toThrow(ProjectPolicyRejected);
      }
      const project = makeProject(ids.code, "0/1", { type: "code" });
      expect(() => changeCodeProjectDesktopRecipe(project, null, [hostLocal], updatedAt)).toThrow(
        ProjectPolicyRejected,
      );
      const set = changeCodeProjectDesktopRecipe(project, recipe, [hostLocal], updatedAt);
      expect(() => changeCodeProjectDesktopRecipe(set, recipe, [hostLocal], updatedAt)).toThrow(
        ProjectPolicyRejected,
      );
    });

    it("stores, updates, and removes a desktop recipe on a folder Project while refusing Chat and Code", () => {
      const workProject = makeProject(ids.work, "0/1", { type: "work" });
      const saved = changeWorkProjectDesktopRecipe(workProject, recipe, [hostLocal], updatedAt);
      expect(saved).toMatchObject({ type: "work", desktopRecipe: recipe, version: 2 });
      const removed = changeWorkProjectDesktopRecipe(saved, null, [], updatedAt);
      expect(removed).not.toHaveProperty("desktopRecipe");
      for (const [id, type] of [
        [ids.chat, "chat"],
        [ids.code, "code"],
      ] as const) {
        expect(() =>
          changeWorkProjectDesktopRecipe(
            makeProject(id, "0/1", { type }),
            recipe,
            [hostLocal],
            updatedAt,
          ),
        ).toThrow(ProjectPolicyRejected);
      }
    });
  });

  it("refuses to give the default-folder Project a status file", () => {
    const project = decodeProject({
      ...makeProject(ids.work, "0/1", { type: "work" }),
      origin: "default-folder",
    });
    expect(() => changeWorkProjectStatusFile(project, "enabled", updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
    // Even a record that somehow carries the setting keeps nothing in the folder.
    expect(workProjectKeepsStatusFile({ ...project, statusFile: "enabled" } as Project)).toBe(
      false,
    );
  });

  it("renames and archives/restores without mutating the previous snapshot or type", () => {
    const original = makeProject(ids.code, "0/1", { type: "code", name: "Old name" });
    const renamed = renameProject(original, "  New name  ", updatedAt);
    const archived = changeProjectLifecycle(renamed, "archived", updatedAt);
    const restored = changeProjectLifecycle(archived, "active", updatedAt);

    expect(renamed).toMatchObject({ name: "New name", type: "code", version: 2 });
    expect(archived).toMatchObject({ lifecycle: "archived", type: "code", version: 3 });
    expect(restored).toMatchObject({ lifecycle: "active", type: "code", version: 4 });
    expect(original).toMatchObject({ name: "Old name", lifecycle: "active", version: 1 });
    expect(() => renameProject(original, "  ", updatedAt)).toThrow(ProjectPolicyRejected);
    expect(() => changeProjectLifecycle(original, "active", updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
  });
});

describe("Project colour", () => {
  it("sets a colour, then clears it so the Project reads as one that never had one", () => {
    const original = makeProject(ids.work, "0/1", { type: "work" });
    const coloured = changeProjectColor(original, "teal", updatedAt);
    const cleared = changeProjectColor(coloured, null, updatedAt);

    expect(coloured).toMatchObject({ color: "teal", type: "work", version: 2 });
    expect(cleared).toMatchObject({ type: "work", version: 3 });
    expect("color" in cleared).toBe(false);
    expect(original.color).toBeUndefined();
  });

  it("refuses a colour change on an archived Project", () => {
    const archived = makeProject(ids.code, "0/1", { type: "code", lifecycle: "archived" });

    expect(() => changeProjectColor(archived, "red", updatedAt)).toThrow(ProjectPolicyRejected);
  });

  it("refuses a change that would leave the colour as it is", () => {
    const coloured = changeProjectColor(makeProject(ids.chat, "0/1"), "blue", updatedAt);

    expect(() => changeProjectColor(coloured, "blue", updatedAt)).toThrow(ProjectPolicyRejected);
    expect(() => changeProjectColor(makeProject(ids.chat, "0/1"), null, updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
  });
});

describe("Project binding relink", () => {
  it("preserves identity, type, memory boundary, and order while appending audit history", () => {
    const original = makeProject(ids.work, "2/3", { type: "work", pinned: true });
    const replacement = { canonicalRoot: "/Users/example/New Workspace" } as const;
    const relinked = relinkProject(original, {
      previousBindingRevision: 1,
      binding: replacement,
      revisionId: ids.revision2,
      actor,
      changedAt: updatedAt,
    });

    expect(relinked).toMatchObject({
      id: original.id,
      type: "work",
      name: original.name,
      lifecycle: original.lifecycle,
      pinned: original.pinned,
      rank: original.rank,
      binding: replacement,
      version: 2,
      updatedAt,
    });
    expect(relinked.bindingHistory).toHaveLength(2);
    expect(relinked.bindingHistory[1]).toEqual({
      revisionId: ids.revision2,
      revision: 2,
      previousBinding: root,
      currentBinding: replacement,
      actor,
      changedAt: updatedAt,
    });
    expect(original.type).toBe("work");
    if (original.type !== "work") throw new Error("expected Work Project");
    expect(original.binding).toEqual(root);
    expect(original.bindingHistory).toHaveLength(1);
  });

  it("drops the scratch mark, since a folder the person chose is never the host's to remove", () => {
    const scratch = decodeProject({
      ...makeProject(ids.work, "0/1", { type: "work" }),
      origin: "scratch",
    });
    const relinked = relinkProject(scratch, {
      previousBindingRevision: 1,
      binding: { canonicalRoot: "/Users/example/Chosen" },
      revisionId: ids.revision2,
      actor,
      changedAt: updatedAt,
    });
    expect(relinked.type).toBe("work");
    if (relinked.type !== "work") throw new Error("expected Work Project");
    expect(relinked.origin).toBeUndefined();
  });

  it("rejects Chat relinks, stale binding revisions, and unchanged roots", () => {
    const work = makeProject(ids.work, "0/1", { type: "work" });
    const input = {
      previousBindingRevision: 1,
      binding: { canonicalRoot: "/Users/example/New Workspace" } as CanonicalProjectBinding,
      revisionId: ids.revision2,
      actor,
      changedAt: updatedAt,
    };

    expect(() => relinkProject(makeProject(ids.chat, "0/1"), input)).toThrow(ProjectPolicyRejected);
    expect(() => relinkProject(work, { ...input, previousBindingRevision: 0 })).toThrow(
      ProjectPolicyRejected,
    );
    expect(() => relinkProject(work, { ...input, binding: root })).toThrow(ProjectPolicyRejected);
  });

  it("refuses a new main folder that overlaps an extra folder", () => {
    const work = addProjectExtraFolder(makeProject(ids.work, "0/1", { type: "work" }), {
      canonicalRoot: "/Users/example/Notes",
      actor,
      addedAt: updatedAt,
      homeDirectory: home,
    }).project;
    const relinkTo = (canonicalRoot: string) =>
      relinkProject(work, {
        previousBindingRevision: 1,
        binding: { canonicalRoot } as CanonicalProjectBinding,
        revisionId: ids.revision2,
        actor,
        changedAt: updatedAt,
      });
    for (const overlapping of ["/Users/example/Notes", "/Users/example/Notes/Drafts"]) {
      expect(() => relinkTo(overlapping)).toThrow(/extra folders/);
    }
    expect(relinkTo("/Users/example/Other").extraFolders).toHaveLength(1);
  });
});

describe("Project extra folders", () => {
  const work = () => makeProject(ids.work, "0/1", { type: "work" });
  const add = (project: Project, canonicalRoot: string) =>
    addProjectExtraFolder(project, {
      canonicalRoot,
      actor,
      addedAt: updatedAt,
      homeDirectory: home,
    });

  it("adds a folder with who added it and when, and counts it as inside the Project", () => {
    const { project, folder } = add(work(), "/Users/example/Notes");
    expect(folder).toEqual({
      canonicalRoot: "/Users/example/Notes",
      addedRevision: 2,
      addedBy: actor,
      addedAt: updatedAt,
    });
    expect(project).toMatchObject({ version: 2, updatedAt, extraFolders: [folder] });
    expect(projectExtraFolderRoots(project)).toEqual(["/Users/example/Notes"]);
  });

  it("refuses the main folder, a folder inside or around it, and a duplicate or nested extra", () => {
    const withNotes = add(work(), "/Users/example/Notes").project;
    for (const candidate of [
      "/Users/example/Workspace",
      "/Users/example/Workspace/docs",
      "/Users/example/Notes",
      "/Users/example/Notes/Drafts",
    ]) {
      expect(() => add(withNotes, candidate)).toThrow(ProjectPolicyRejected);
    }
    const around = makeProject(ids.work, "0/1", {
      type: "work",
      binding: { canonicalRoot: "/Users/example/Work/Workspace" } as CanonicalProjectBinding,
    });
    expect(() => add(around, "/Users/example/Work")).toThrow(/main folder/);
  });

  it("adds the home folder only once the person confirms it, keeping folders above it refused", () => {
    expect(() => add(work(), "/Users/example")).toThrow(/needs your confirmation/);
    const confirmed = addProjectExtraFolder(work(), {
      canonicalRoot: "/Users/example",
      actor,
      addedAt: updatedAt,
      homeDirectory: home,
      homeFolderConfirmed: true,
    });
    expect(projectExtraFolderRoots(confirmed.project)).toEqual(["/Users/example"]);
    // A confirmation covers the home folder alone, never a folder above it or a credential folder.
    for (const candidate of ["/Users", "/Users/example/.ssh"]) {
      expect(() =>
        addProjectExtraFolder(work(), {
          canonicalRoot: candidate,
          actor,
          addedAt: updatedAt,
          homeDirectory: home,
          homeFolderConfirmed: true,
        }),
      ).toThrow(ProjectPolicyRejected);
    }
  });

  it("refuses the home folder under Strict even once the person confirms it", () => {
    expect(() =>
      addProjectExtraFolder(work(), {
        canonicalRoot: "/Users/example",
        actor,
        addedAt: updatedAt,
        homeDirectory: home,
        homeFolderConfirmed: true,
        strict: true,
      }),
    ).toThrow(/Strict/);
  });

  it("refuses the home folder, anything above it, system folders and secret folders", () => {
    for (const candidate of [
      "/Users/example",
      "/Users",
      "/System/Library",
      "/usr/local/share",
      "/etc",
      "/Applications",
      "/Users/example/.ssh",
      "/Users/example/.aws/sso",
      "/Users/example/.config",
      "/Users/example/Library",
      "/Users/example/Library/Keychains",
    ]) {
      expect(() => add(work(), candidate), candidate).toThrow(ProjectPolicyRejected);
    }
    expect(add(work(), "/Volumes/Shared/Specs").project.extraFolders).toHaveLength(1);
    expect(add(work(), "/Users/example/.config/nvim").project.extraFolders).toHaveLength(1);
  });

  it("refuses memory Projects, archived Projects and lists past the limit", () => {
    expect(() => add(makeProject(ids.chat, "0/1"), "/Users/example/Notes")).toThrow(
      ProjectPolicyRejected,
    );
    expect(() =>
      add(
        makeProject(ids.work, "0/1", { type: "work", lifecycle: "archived" }),
        "/Users/example/N",
      ),
    ).toThrow(ProjectPolicyRejected);
    let project: Project = work();
    for (let index = 0; index < 16; index += 1) {
      project = add(project, `/Users/example/Folder ${index}`).project;
    }
    expect(() => add(project, "/Users/example/One more")).toThrow(/at most 16/);
  });

  it("removes only an extra folder and leaves a Project with none as it was before", () => {
    const withNotes = add(work(), "/Users/example/Notes").project;
    const removed = removeProjectExtraFolder(withNotes, "/Users/example/Notes", updatedAt);
    expect(removed.extraFolders).toBeUndefined();
    expect(removed.version).toBe(3);
    expect(() =>
      removeProjectExtraFolder(withNotes, "/Users/example/Workspace", updatedAt),
    ).toThrow(/main folder/);
    expect(() => removeProjectExtraFolder(withNotes, "/Users/example/Other", updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
  });

  it("judges a candidate without a Project for the folder picker to explain", () => {
    expect(
      extraFolderRefusal({
        mainRoot: "/Users/example/Workspace",
        extraFolders: [],
        candidate: "/Users/example/Notes",
        homeDirectory: home,
      }),
    ).toBeUndefined();
    expect(
      extraFolderRefusal({
        mainRoot: "/Users/example/Workspace",
        extraFolders: [],
        candidate: "/",
        homeDirectory: home,
      }),
    ).toMatch(/whole disk/);
  });

  it("matches folder containment across Windows drive and UNC paths without confusing siblings or path families", () => {
    expect(folderContainsPath("C:\\", "C:\\Users\\person")).toBe(true);
    expect(folderContainsPath("C:/", "c:\\users\\person")).toBe(true);
    expect(folderContainsPath("C:\\", "D:\\Users\\person")).toBe(false);
    expect(folderContainsPath("C:\\Users\\person", "c:/users/person/Notes")).toBe(true);
    expect(folderContainsPath("C:\\Users\\person\\Notes", "C:\\Users\\person\\Notes-old")).toBe(
      false,
    );
    expect(folderContainsPath("\\\\fileserver\\share", "\\\\FILESERVER\\Share\\Specs")).toBe(true);
    expect(
      folderContainsPath("\\\\fileserver\\share\\Specs", "\\\\fileserver\\share\\specs\\Drafts"),
    ).toBe(true);
    expect(folderContainsPath("\\\\fileserver\\share", "\\\\fileserver\\share-old")).toBe(false);
    expect(folderContainsPath("/", "C:\\Users\\person")).toBe(false);
    expect(folderContainsPath("C:\\", "\\\\fileserver\\share\\Specs")).toBe(false);
  });

  it("adds and removes canonical Windows drive and UNC extra folders", () => {
    const windowsHome = "C:\\Users\\person";
    const windowsProject = makeProject(ids.work, "0/1", {
      type: "work",
      binding: { canonicalRoot: "C:\\Users\\person\\Workspace" } as CanonicalProjectBinding,
    });
    const withDrive = addProjectExtraFolder(windowsProject, {
      canonicalRoot: "C:\\Users\\person\\Notes",
      actor,
      addedAt: updatedAt,
      homeDirectory: windowsHome,
    }).project;
    const withUnc = addProjectExtraFolder(withDrive, {
      canonicalRoot: "\\\\fileserver\\share\\Specs",
      actor,
      addedAt: updatedAt,
      homeDirectory: windowsHome,
    }).project;
    const withSecondDrive = addProjectExtraFolder(withUnc, {
      canonicalRoot: "D:\\Shared Drive\\Specs",
      actor,
      addedAt: updatedAt,
      homeDirectory: windowsHome,
    }).project;

    expect(projectExtraFolderRoots(withSecondDrive)).toEqual([
      "C:\\Users\\person\\Notes",
      "\\\\fileserver\\share\\Specs",
      "D:\\Shared Drive\\Specs",
    ]);
    expect(decodeProject(withSecondDrive)).toEqual(withSecondDrive);

    const removed = removeProjectExtraFolder(withDrive, "c:\\users\\person\\notes", updatedAt);
    expect(removed.extraFolders).toBeUndefined();
    expect(() =>
      removeProjectExtraFolder(withDrive, "c:\\users\\person\\workspace", updatedAt),
    ).toThrow(/main folder/);
  });

  it("refuses Windows drive roots, UNC share roots, and malformed or relative paths", () => {
    const windowsHome = "C:\\Users\\person";
    for (const candidate of [
      "C:\\",
      "D:\\",
      "C:/",
      "\\\\fileserver\\share",
      "\\\\fileserver\\share\\",
      "\\\\fileserver",
      "notes",
      "C:",
      "C:Users\\person",
      "\\Users\\person",
      "C:\\Users\\person\\Notes\\",
      "C:\\Users\\person\\..\\Notes",
      "\\\\?\\C:\\Users\\person\\Notes",
      "\\\\.\\pipe\\notes",
      "C:\\Users\\person\\.ssh.",
    ]) {
      expect(
        extraFolderRefusal({
          mainRoot: "C:\\Users\\person\\Workspace",
          extraFolders: [],
          candidate,
          homeDirectory: windowsHome,
        }),
        candidate,
      ).toBe("Choose a folder, not the whole disk.");
    }
  });

  it("enforces Windows home confirmation, Strict refusal, and ancestor rejection case-insensitively", () => {
    const windowsHome = "C:\\Users\\person";
    const windowsProject = makeProject(ids.work, "0/1", {
      type: "work",
      binding: { canonicalRoot: "C:\\Users\\person\\Workspace" } as CanonicalProjectBinding,
    });

    expect(extraFolderIsHome("c:\\users\\person", windowsHome)).toBe(true);
    expect(extraFolderIsHome("c:/users/person", windowsHome)).toBe(true);
    expect(extraFolderIsHome("/users/example", home)).toBe(false);

    for (const ancestor of ["C:\\Users", "c:\\users"]) {
      expect(
        extraFolderRefusal({
          mainRoot: "C:\\Users\\person\\Workspace",
          extraFolders: [],
          candidate: ancestor,
          homeDirectory: windowsHome,
        }),
        ancestor,
      ).toBe("Choose your home folder or a folder inside it, not one above it.");
    }

    expect(
      extraFolderRefusal({
        mainRoot: "C:\\Users\\person\\Workspace",
        extraFolders: [],
        candidate: "c:\\users\\person",
        homeDirectory: windowsHome,
      }),
    ).toBe("Adding your home folder needs your confirmation.");

    expect(
      extraFolderRefusal({
        mainRoot: "C:\\Users\\person\\Workspace",
        extraFolders: [],
        candidate: "c:\\users\\person",
        homeDirectory: windowsHome,
        homeFolderConfirmed: true,
        strict: true,
      }),
    ).toBe("Strict keeps your home folder out of a Project. Choose a folder inside it.");

    const confirmed = addProjectExtraFolder(windowsProject, {
      canonicalRoot: "c:\\users\\person",
      actor,
      addedAt: updatedAt,
      homeDirectory: windowsHome,
      homeFolderConfirmed: true,
    });
    expect(projectExtraFolderRoots(confirmed.project)).toEqual(["c:\\users\\person"]);

    for (const candidate of ["C:\\Users", "C:\\Users\\person\\.ssh"]) {
      expect(() =>
        addProjectExtraFolder(windowsProject, {
          canonicalRoot: candidate,
          actor,
          addedAt: updatedAt,
          homeDirectory: windowsHome,
          homeFolderConfirmed: true,
        }),
      ).toThrow(ProjectPolicyRejected);
    }
  });

  it("refuses Windows system folders and system-owned trees case-insensitively", () => {
    const windowsHome = "D:\\Users\\person";
    const judge = (candidate: string) =>
      extraFolderRefusal({
        mainRoot: "D:\\Users\\person\\Workspace",
        extraFolders: [],
        candidate,
        homeDirectory: windowsHome,
      });

    for (const systemFolder of [
      "C:\\Users",
      "c:\\users",
      "C:\\ProgramData",
      "c:\\windows",
      "C:\\Program Files",
      "C:\\Program Files (x86)",
      "C:\\System Volume Information",
      "C:\\$Recycle.Bin",
      "C:\\Recovery",
    ]) {
      expect(judge(systemFolder), systemFolder).toBe(
        "A system folder cannot be added to a Project.",
      );
    }

    for (const systemTree of [
      "C:\\Windows\\System32",
      "c:/windows/system32/drivers",
      "C:\\Program Files\\App",
      "c:\\program files\\app",
      "C:\\Program Files (x86)\\App",
      "C:\\ProgramData\\Foo",
      "d:\\programdata\\ssh",
      "C:\\System Volume Information\\Snap",
      "C:\\$Recycle.Bin\\S-1-5-21",
      "C:\\Recovery\\WindowsRE",
    ]) {
      expect(judge(systemTree), systemTree).toBe(
        "A folder the system owns cannot be added to a Project.",
      );
    }

    expect(judge("C:\\WindowsBackup")).toBeUndefined();
    expect(judge("D:\\Users\\person\\Windows")).toBeUndefined();
  });

  it("refuses Windows credential folders and their ancestors while allowing sibling folders", () => {
    const windowsHome = "C:\\Users\\person";
    const judge = (candidate: string) =>
      extraFolderRefusal({
        mainRoot: "C:\\Users\\person\\Workspace",
        extraFolders: [],
        candidate,
        homeDirectory: windowsHome,
      });

    for (const secretPath of [
      "C:\\Users\\person\\.ssh",
      "c:\\users\\person\\.aws\\credentials",
      "C:\\Users\\person\\.config\\gh",
      "c:/users/person/.config",
      "C:\\Users\\person\\.gnupg",
      "C:\\Users\\person\\AppData",
      "C:\\Users\\person\\AppData\\Local",
      "C:\\Users\\person\\AppData\\Roaming",
      "C:\\Users\\person\\AppData\\Roaming\\Microsoft",
      "c:\\users\\person\\appdata\\roaming\\microsoft\\credentials",
      "C:\\Users\\person\\AppData\\Roaming\\Microsoft\\Protect",
      "C:\\Users\\person\\AppData\\Local\\Microsoft\\Vault",
      "C:\\Users\\person\\AppData\\Roaming\\gcloud",
      "c:\\users\\person\\appdata\\roaming\\github cli",
      "C:\\Users\\person\\AppData\\Local\\1Password",
      "C:\\Users\\person\\AppData\\Roaming\\Bitwarden",
      "C:\\Users\\person\\AppData\\Roaming\\gnupg",
    ]) {
      expect(judge(secretPath), secretPath).toBe(
        "A folder that holds keys or credentials cannot be added to a Project.",
      );
    }

    expect(judge("C:\\Users\\person\\.config\\nvim")).toBeUndefined();
    expect(judge("C:\\Users\\person\\AppData\\Local\\MyApp\\Notes")).toBeUndefined();
  });

  it("detects case-insensitive and separator-insensitive overlaps with Windows main and extra folders", () => {
    const windowsHome = "C:\\Users\\person";
    const judge = (candidate: string, overrides?: { mainRoot?: string; extraFolders?: string[] }) =>
      extraFolderRefusal({
        mainRoot: overrides?.mainRoot ?? "C:\\Users\\person\\Work\\Workspace",
        extraFolders: overrides?.extraFolders ?? [
          "C:\\Users\\person\\Notes",
          "\\\\fileserver\\share\\Specs",
        ],
        candidate,
        homeDirectory: windowsHome,
      });

    expect(judge("c:\\users\\person\\work\\workspace")).toBe(
      "That folder is already the Project's main folder.",
    );
    expect(judge("c:/users/person/work/workspace/docs")).toBe(
      "That folder overlaps the Project's main folder.",
    );
    expect(judge("c:\\users\\person\\work")).toBe(
      "That folder overlaps the Project's main folder.",
    );
    expect(judge("c:/users/person/notes")).toBe("That folder is already in the Project.");
    expect(judge("c:\\users\\person\\notes\\sub")).toBe(
      "That folder overlaps another folder in the Project.",
    );
    expect(judge("\\\\FILESERVER\\Share\\specs")).toBe("That folder is already in the Project.");
    expect(judge("\\\\fileserver\\share\\Specs\\Drafts")).toBe(
      "That folder overlaps another folder in the Project.",
    );
    expect(judge("C:\\Users\\person\\Notes-old")).toBeUndefined();
    expect(judge("\\\\fileserver\\share\\Specs-old")).toBeUndefined();
  });
});

describe("deterministic Project ranks", () => {
  it.each([
    [undefined, undefined, "0/1"],
    ["2/3", undefined, "5/3"],
    [undefined, "2/3", "-1/3"],
    ["1/3", "2/3", "1/2"],
    ["1/2", "2/3", "3/5"],
  ] as const)("places a rank between %s and %s as %s", (left, right, expected) => {
    expect(
      rankBetween(
        left === undefined ? undefined : decodeProjectRank(left),
        right === undefined ? undefined : decodeProjectRank(right),
      ),
    ).toBe(decodeProjectRank(expected));
  });

  it("reduces generated tokens and rejects malformed or non-ascending neighbors", () => {
    expect(rankBetween(decodeProjectRank("1/3"), decodeProjectRank("1/1"))).toBe(
      decodeProjectRank("1/2"),
    );
    expect(() => rankBetween(decodeProjectRank("1/1"), decodeProjectRank("1/1"))).toThrow(
      ProjectPolicyRejected,
    );
    expect(() => rankBetween(decodeProjectRank("2/1"), decodeProjectRank("1/1"))).toThrow(
      ProjectPolicyRejected,
    );
    expect(() => rankBetween("2/4" as never, undefined)).toThrow(ProjectPolicyRejected);
  });

  it("orders pinned first, then rational rank, then stable Project ID", () => {
    const unpinned = makeProject(ids.chat, "-100/1");
    const pinned = makeProject(ids.work, "100/1", { pinned: true });
    const equalA = makeProject(ids.chat, "1/2");
    const equalB = makeProject(ids.later, "1/2");
    const larger = makeProject(ids.code, "2/3");

    expect(compareProjectOrder(pinned, unpinned)).toBeLessThan(0);
    expect(compareProjectOrder(equalA, larger)).toBeLessThan(0);
    expect(compareProjectOrder(equalA, equalB)).toBeLessThan(0);
    expect(compareProjectOrder(equalB, equalA)).toBeGreaterThan(0);
    expect(compareProjectOrder(equalA, equalA)).toBe(0);
  });

  it("uses locale-independent code-unit ordering for equal-rank Project IDs", () => {
    const equalA = makeProject(ids.chat, "1/2");
    const equalB = makeProject(ids.later, "1/2");
    const localeCompare = vi.spyOn(String.prototype, "localeCompare").mockImplementation(() => {
      throw new Error("locale-dependent ordering must not participate in replay");
    });

    try {
      expect(compareProjectOrder(equalA, equalB)).toBe(-1);
      expect(compareProjectOrder(equalB, equalA)).toBe(1);
      expect(compareProjectOrder(equalA, equalA)).toBe(0);
    } finally {
      localeCompare.mockRestore();
    }
  });
});

describe("Project moves", () => {
  it("moves between pin lanes and computes rank only from neighbors in the target lane", () => {
    const current = makeProject(ids.chat, "0/1");
    const before = makeProject(ids.work, "1/3", { pinned: true });
    const after = makeProject(ids.code, "2/3", { pinned: true });
    const moved = moveProject(current, {
      pinned: true,
      beforeProject: before,
      afterProject: after,
      updatedAt,
    });

    expect(moved).toMatchObject({ pinned: true, rank: decodeProjectRank("1/2"), version: 2 });
    expect(current).toMatchObject({ pinned: false, rank: decodeProjectRank("0/1"), version: 1 });
  });

  it("moves from the pinned lane into the unpinned lane", () => {
    const current = makeProject(ids.chat, "5/1", { pinned: true });
    const before = makeProject(ids.work, "-1/1");
    const moved = moveProject(current, {
      pinned: false,
      beforeProject: before,
      updatedAt,
    });

    expect(moved).toMatchObject({ pinned: false, rank: decodeProjectRank("0/1"), version: 2 });
    expect(current).toMatchObject({ pinned: true, rank: decodeProjectRank("5/1"), version: 1 });
  });

  it("rejects the moving Project as either neighbor", () => {
    const current = makeProject(ids.chat, "0/1");

    expect(() =>
      moveProject(current, { pinned: false, beforeProject: current, updatedAt }),
    ).toThrow(ProjectPolicyRejected);
    expect(() => moveProject(current, { pinned: false, afterProject: current, updatedAt })).toThrow(
      ProjectPolicyRejected,
    );
  });

  it("rejects the same neighboring Project on both sides", () => {
    const current = makeProject(ids.chat, "0/1");
    const neighbor = makeProject(ids.work, "1/1");

    expect(() =>
      moveProject(current, {
        pinned: false,
        beforeProject: neighbor,
        afterProject: neighbor,
        updatedAt,
      }),
    ).toThrow(ProjectPolicyRejected);
  });

  it("rejects neighbors from another mode, lifecycle, lane, or invalid order", () => {
    const current = makeProject(ids.chat, "0/1");
    const good = makeProject(ids.work, "1/3");
    const wrongMode = makeProject(ids.code, "2/3", { type: "code" });
    const archived = makeProject(ids.code, "2/3", { lifecycle: "archived" });
    const pinned = makeProject(ids.code, "2/3", { pinned: true });
    const earlier = makeProject(ids.code, "1/4");

    expect(() =>
      moveProject(current, { pinned: false, beforeProject: wrongMode, updatedAt }),
    ).toThrow(ProjectPolicyRejected);
    expect(() =>
      moveProject(current, {
        pinned: false,
        beforeProject: good,
        afterProject: archived,
        updatedAt,
      }),
    ).toThrow(ProjectPolicyRejected);
    expect(() =>
      moveProject(current, { pinned: false, beforeProject: good, afterProject: pinned, updatedAt }),
    ).toThrow(ProjectPolicyRejected);
    expect(() =>
      moveProject(current, {
        pinned: false,
        beforeProject: good,
        afterProject: earlier,
        updatedAt,
      }),
    ).toThrow(ProjectPolicyRejected);
  });

  it("replays concurrent moves deterministically with equal-rank ID tie-breaking", () => {
    const before = makeProject(ids.chat, "0/1");
    const after = makeProject(ids.later, "1/1");
    const first = moveProject(makeProject(ids.work, "2/1"), {
      pinned: false,
      beforeProject: before,
      afterProject: after,
      updatedAt,
    });
    const second = moveProject(makeProject(ids.code, "3/1"), {
      pinned: false,
      beforeProject: before,
      afterProject: after,
      updatedAt,
    });

    expect(first.rank).toBe(decodeProjectRank("1/2"));
    expect(second.rank).toBe(first.rank);
    expect([second, first].sort(compareProjectOrder).map((project) => project.id)).toEqual([
      ids.work,
      ids.code,
    ]);
  });
});

describe("a Project's trust in key providers", () => {
  it("is set for a folder or checkout Project, replaced as a whole list, and cleared by an empty one", () => {
    for (const type of ["work", "code"] as const) {
      const project = makeProject(type === "work" ? ids.work : ids.code, "0/1", { type });
      const trusted = changeProjectNativeProviders(project, ["claude", "opencode"], updatedAt);
      expect(trusted).toMatchObject({ nativeProviders: ["claude", "opencode"], version: 2 });
      expect(decodeProject(trusted)).toEqual(trusted);
      const cleared = changeProjectNativeProviders(trusted, [], updatedAt);
      expect(cleared).not.toHaveProperty("nativeProviders");
    }
  });

  it("refuses a memory Project, which has no folder of its own code, and a list that changes nothing", () => {
    expect(() =>
      changeProjectNativeProviders(makeProject(ids.chat, "0/1"), ["codex"], updatedAt),
    ).toThrow(ProjectPolicyRejected);
    const trusted = changeProjectNativeProviders(
      makeProject(ids.code, "0/1", { type: "code" }),
      ["codex", "claude"],
      updatedAt,
    );
    expect(() => changeProjectNativeProviders(trusted, ["claude", "codex"], updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
  });

  it("names only key providers, each once, in the journal", () => {
    const project = makeProject(ids.code, "0/1", { type: "code" });
    expect(() => decodeProject({ ...project, nativeProviders: ["pi"] })).toThrow();
    expect(() => decodeProject({ ...project, nativeProviders: ["codex", "codex"] })).toThrow();
  });
});

describe("Turning a scratch Project into a Project", () => {
  function scratchProject(): Project {
    return decodeProject({ ...makeProject(ids.work, "0/1", { type: "work" }), origin: "scratch" });
  }

  it("keeps Code scratch access private and the binding unchanged through promotion", () => {
    const scratch = createProject({
      type: "code",
      origin: "scratch",
      id: ids.code,
      name: "Prototype",
      rank: decodeProjectRank("0/1"),
      binding: root,
      revisionId: ids.revision1,
      actor,
      createdAt,
    });
    expect(scratch.codeAccessPersistence).toBe("current-session");
    expect(scratch.crossProjectThreadReads).toBe("disabled");
    expect(scratch.extraFolders).toBeUndefined();
    const { origin: _origin, ...kept } = scratch;
    const promoted = promoteScratchProject(scratch, "  App  ", updatedAt);
    expect(promoted).toEqual({ ...kept, name: "App", version: 2, updatedAt });
    expect(promoted.bindingHistory).toBe(scratch.bindingHistory);
    expect(() => promoteScratchProject(promoted, "Again", updatedAt)).toThrow(
      ProjectPolicyRejected,
    );
  });

  it("keeps the folder, its binding history and every setting, and drops only the scratch mark", () => {
    const scratch = scratchProject();
    if (scratch.type !== "work") throw new Error("Expected a Work Project");
    const promoted = promoteScratchProject(scratch, "  Trip plans  ", updatedAt);
    expect(promoted.origin).toBeUndefined();
    expect(promoted.name).toBe("Trip plans");
    expect(promoted.version).toBe(scratch.version + 1);
    expect(promoted.updatedAt).toBe(updatedAt);
    const { origin: _origin, name: _name, version: _version, updatedAt: _at, ...kept } = scratch;
    expect(promoted).toMatchObject(kept);
  });

  it("refuses a Project the host did not make as a scratch folder, and an archived one", () => {
    expect(() =>
      promoteScratchProject(makeProject(ids.work, "0/1", { type: "work" }), "Trip", updatedAt),
    ).toThrow(ProjectPolicyRejected);
    expect(() =>
      promoteScratchProject(
        decodeProject({
          ...makeProject(ids.work, "0/1", { type: "work" }),
          origin: "default-folder",
        }),
        "Trip",
        updatedAt,
      ),
    ).toThrow(ProjectPolicyRejected);
    expect(() =>
      promoteScratchProject({ ...scratchProject(), lifecycle: "archived" }, "Trip", updatedAt),
    ).toThrow(ProjectPolicyRejected);
  });
});
