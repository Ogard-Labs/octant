import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decodeBindingReceiptId,
  decodeMemoryCommand,
  decodeMemoryCommandResult,
  decodeMemoryEntry,
  decodeMemoryEntryCreated,
  decodeMemoryEntryRetracted,
  decodeMemoryEntrySuperseded,
  decodeMemoryEntryTransferred,
  decodeMemoryEntryId,
  decodeProjectMemoryProposal,
  decodeProject,
  decodeProjectAvailability,
  decodeProjectBindingRelinked,
  decodeCodeProjectAccessChanged,
  decodeProjectBootstrap,
  decodeProjectColorChanged,
  decodeProjectCommand,
  decodeProjectCommandResult,
  decodeProjectCreated,
  decodeProjectFailure,
  decodeProjectLifecycleChanged,
  decodeProjectOrderChanged,
  decodeProjectRank,
  decodeProjectRenamed,
  decodeProjectSummary,
  decodeProjectAction,
  decodeProjectActions,
  decodeProjectFolderPath,
  decodeProjectExtraFolderAdded,
  decodeProjectExtraFolderRemoved,
  decodeScratchProjectPromoted,
} from "./projects";

const ids = {
  project: "11111111-1111-4111-8111-111111111111",
  otherProject: "22222222-2222-4222-8222-222222222222",
  entry: "33333333-3333-4333-8333-333333333333",
  successor: "44444444-4444-4444-8444-444444444444",
  receipt: "VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVA",
  revision: "66666666-6666-4666-8666-666666666666",
  previousRevision: "77777777-7777-4777-8777-777777777777",
  actor: "88888888-8888-4888-8888-888888888888",
} as const;

const actor = { kind: "local-user", actorId: ids.actor } as const;
const createdAt = "2026-07-14T08:00:00.000Z";
const updatedAt = "2026-07-14T09:00:00.000Z";

describe("BindingReceiptId", () => {
  it("accepts the canonical unpadded base64url encoding of exactly 32 random bytes", () => {
    const receiptId = randomBytes(32).toString("base64url");

    expect(receiptId).toHaveLength(43);
    expect(decodeBindingReceiptId(receiptId)).toBe(receiptId);
  });

  it.each([
    "55555555-5555-4555-8555-555555555555",
    "short",
    "A".repeat(42),
    "A".repeat(44),
    `${"A".repeat(42)}=`,
    `${"A".repeat(41)}+/`,
    `${"A".repeat(42)} `,
  ])("rejects noncanonical receipt identity %s", (receiptId) => {
    expect(() => decodeBindingReceiptId(receiptId)).toThrow();
  });
});

const commonProject = {
  id: ids.project,
  name: "Project Atlas",
  lifecycle: "active",
  pinned: false,
  rank: "0/1",
  version: 1,
  createdAt,
  updatedAt,
} as const;

const initialBindingRevision = {
  revisionId: ids.revision,
  revision: 1,
  currentBinding: { canonicalRoot: "/Users/example/Project Atlas" },
  actor,
  changedAt: createdAt,
} as const;

const binding = initialBindingRevision.currentBinding;

const memoryProject = { ...commonProject, type: "chat" } as const;
const workProject = {
  ...commonProject,
  type: "work",
  binding,
  bindingHistory: [initialBindingRevision],
} as const;
const codeProject = {
  ...commonProject,
  type: "code",
  binding,
  bindingHistory: [initialBindingRevision],
  codeAccessPersistence: "current-session",
} as const;

const userMemory = {
  id: ids.entry,
  projectId: ids.project,
  kind: "decision",
  content: "Use an append-only event journal.",
  provenance: { kind: "user-authored" },
  author: actor,
  status: "active",
  version: 1,
  createdAt,
  updatedAt: createdAt,
} as const;

const transferredMemory = {
  ...userMemory,
  provenance: {
    kind: "transferred",
    sourceProjectId: ids.otherProject,
    sourceEntryId: ids.successor,
    destinationProjectId: ids.project,
    transferredBy: actor,
    transferredAt: updatedAt,
    selectedContent: userMemory.content,
  },
} as const;

describe("Project identity and rank contracts", () => {
  it("accepts branded identities and rejects malformed values", () => {
    expect(decodeMemoryEntryId(ids.entry)).toBe(ids.entry);
    expect(decodeBindingReceiptId(ids.receipt)).toBe(ids.receipt);
    expect(() => decodeMemoryEntryId("not-a-uuid")).toThrow();
    expect(() => decodeBindingReceiptId("not-a-uuid")).toThrow();
  });

  it.each(["0/1", "-1/2", "17/9"])("accepts canonical rank %s", (rank) => {
    expect(decodeProjectRank(rank)).toBe(rank);
  });

  it.each(["1/0", "2/4", "-0/1", "01/2", "1/-2", "1", " 1/2 "])(
    "rejects non-canonical rank %s",
    (rank) => expect(() => decodeProjectRank(rank)).toThrow(),
  );
});

describe("Project read contracts", () => {
  it.each([memoryProject, workProject, codeProject])(
    "decodes a strict $type Project",
    (project) => {
      expect(decodeProject(project)).toMatchObject(project);
      expect(() => decodeProject({ ...project, privateValue: true })).toThrow();
    },
  );

  it.each([memoryProject, workProject, codeProject])(
    "decodes a $type Project with and without a colour",
    (project) => {
      expect(decodeProject(project).color).toBeUndefined();
      expect(decodeProject({ ...project, color: "teal" }).color).toBe("teal");
      expect(() => decodeProject({ ...project, color: "#ff0000" })).toThrow();
    },
  );

  it.each([memoryProject, workProject, codeProject])(
    "decodes a $type Project with a brand kit and refuses a token name outside the brand vocabulary",
    (project) => {
      const brandKit = { "color-primary": "#0a7d5a", "font-heading": "georgia, serif" };
      expect(decodeProject({ ...project, brandKit }).brandKit).toEqual(brandKit);
      expect(() => decodeProject({ ...project, brandKit: { "x-evil": "#000000" } })).toThrow();
      expect(() => decodeProject({ ...project, brandKit: { "color-primary": "" } })).toThrow();
    },
  );

  it("reads a scratch Project and its summary, and still reads Projects with no origin or the default folder's", () => {
    const originOf = (value: unknown) => {
      const project = decodeProject(value);
      return project.type === "chat" ? "chat" : project.origin;
    };
    expect(originOf({ ...workProject, origin: "scratch" })).toBe("scratch");
    expect(originOf(workProject)).toBeUndefined();
    expect(originOf({ ...workProject, origin: "default-folder" })).toBe("default-folder");
    expect(() => decodeProject({ ...workProject, origin: "elsewhere" })).toThrow();
    const { bindingHistory: _history, ...summary } = workProject;
    expect(
      decodeProjectSummary({ ...summary, bindingRevisionId: ids.revision, origin: "scratch" }),
    ).toMatchObject({ origin: "scratch" });
  });

  it("carries a Project colour into the compact summary", () => {
    const { bindingHistory: _history, ...summary } = codeProject;
    expect(
      decodeProjectSummary({ ...summary, bindingRevisionId: ids.revision, color: "pink" }),
    ).toMatchObject({ color: "pink" });
  });

  it("carries a person's design system choice into the compact summary a window reads", () => {
    for (const project of [codeProject, workProject]) {
      const { bindingHistory: _history, ...summary } = project;
      const designSystem = {
        kind: "file",
        folder: binding.canonicalRoot,
        path: "apps/site/DESIGN.md",
      };
      expect(
        decodeProjectSummary({ ...summary, bindingRevisionId: ids.revision, designSystem }),
      ).toMatchObject({ designSystem });
      expect(
        decodeProjectSummary({
          ...summary,
          bindingRevisionId: ids.revision,
          designSystem: { kind: "none" },
        }),
      ).toMatchObject({ designSystem: { kind: "none" } });
    }
  });

  it("separates virtual memory Projects from bound Projects", () => {
    expect(() => decodeProject({ ...memoryProject, binding, bindingHistory: [] })).toThrow();
    expect(() => decodeProject({ ...workProject, bindingHistory: [] })).toThrow();
    expect(
      decodeProject({ ...codeProject, codeAccessPersistence: "project-default" }),
    ).toMatchObject({ codeAccessPersistence: "project-default" });
  });

  it("reads a checkout Project stored before agents could be let to comment, push to the default branch or replace their own", () => {
    const stored = decodeProject(codeProject);
    expect(stored).not.toHaveProperty("agentPullRequestComments");
    expect(stored).not.toHaveProperty("agentDefaultBranchPush");
    expect(stored).not.toHaveProperty("agentOwnBranchReplace");
    expect(
      decodeProject({
        ...codeProject,
        agentPullRequestComments: "enabled",
        agentDefaultBranchPush: "disabled",
        agentOwnBranchReplace: "enabled",
      }),
    ).toMatchObject({
      agentPullRequestComments: "enabled",
      agentDefaultBranchPush: "disabled",
      agentOwnBranchReplace: "enabled",
    });
    expect(() => decodeProject({ ...codeProject, agentPullRequestComments: "always" })).toThrow();
    expect(() => decodeProject({ ...workProject, agentDefaultBranchPush: "enabled" })).toThrow();
    expect(() => decodeProject({ ...codeProject, agentOwnBranchReplace: true })).toThrow();
    expect(() => decodeProject({ ...workProject, agentOwnBranchReplace: "enabled" })).toThrow();
    for (const setting of [
      {
        kind: "change-code-project-agent-pull-request-comments",
        agentPullRequestComments: "enabled",
      },
      { kind: "change-code-project-agent-default-branch-push", agentDefaultBranchPush: "enabled" },
      { kind: "change-code-project-agent-own-branch-replace", agentOwnBranchReplace: "enabled" },
    ] as const) {
      const command = { ...setting, projectId: ids.project, expectedVersion: 1 };
      expect(decodeProjectCommand(command)).toMatchObject(command);
    }
  });

  it("keeps binding audit history out of compact Project summaries", () => {
    const { bindingHistory: _, ...summary } = workProject;
    expect(decodeProjectSummary({ ...summary, bindingRevisionId: ids.revision })).toMatchObject({
      type: "work",
      binding,
      bindingRevisionId: ids.revision,
    });
    expect(() => decodeProjectSummary(workProject)).toThrow();
    const { bindingHistory: _codeHistory, ...codeSummary } = codeProject;
    expect(
      decodeProjectSummary({
        ...codeSummary,
        bindingRevisionId: ids.revision,
        codeAccessPersistence: "project-default",
      }),
    ).toMatchObject({
      type: "code",
      bindingRevisionId: ids.revision,
      codeAccessPersistence: "project-default",
    });
  });

  it("decodes immutable relink revisions with previous and current bindings", () => {
    const revision = {
      revisionId: ids.revision,
      revision: 2,
      previousBinding: { canonicalRoot: "/Users/example/Old Atlas" },
      currentBinding: binding,
      actor,
      changedAt: updatedAt,
    } as const;
    expect(
      decodeProject({ ...workProject, bindingHistory: [initialBindingRevision, revision] }),
    ).toMatchObject({ bindingHistory: [initialBindingRevision, revision] });
  });

  it.each([
    { projectId: ids.project, status: "available", observedAt: updatedAt },
    {
      projectId: ids.project,
      status: "unavailable",
      observedAt: updatedAt,
      reason: "Select the Project root again.",
    },
    {
      projectId: ids.project,
      status: "unverified",
      observedAt: updatedAt,
      reason: "The host could not verify this root.",
    },
  ] as const)("decodes a strict $status availability observation", (availability) => {
    expect(decodeProjectAvailability(availability)).toEqual(availability);
  });

  it("rejects misleading availability reasons and decodes bootstrap read models", () => {
    expect(() =>
      decodeProjectAvailability({
        projectId: ids.project,
        status: "available",
        observedAt: updatedAt,
        reason: "This must not be shown.",
      }),
    ).toThrow();

    const { bindingHistory: _, ...archivedCodeSummary } = codeProject;
    expect(
      decodeProjectBootstrap({
        active: [memoryProject],
        archived: [
          {
            ...archivedCodeSummary,
            bindingRevisionId: ids.revision,
            lifecycle: "archived",
          },
        ],
        availability: [{ projectId: ids.project, status: "available", observedAt: updatedAt }],
        memory: [{ projectId: ids.project, active: [userMemory], history: [] }],
      }),
    ).toMatchObject({ active: [{ type: "chat" }], archived: [{ lifecycle: "archived" }] });
  });
});

describe("Project command contracts", () => {
  const commands = [
    {
      kind: "create-chat-project",
      projectId: ids.project,
      name: "Project Atlas",
      expectedVersion: 0,
      hostId: "local",
    },
    {
      kind: "create-work-project",
      projectId: ids.project,
      name: "Project Atlas",
      receiptId: ids.receipt,
      expectedVersion: 0,
      hostId: "local",
    },
    {
      kind: "create-code-project",
      projectId: ids.project,
      name: "Project Atlas",
      receiptId: ids.receipt,
      expectedVersion: 0,
      hostId: "local",
    },
    { kind: "rename-project", projectId: ids.project, name: "Atlas", expectedVersion: 1 },
    { kind: "change-project-color", projectId: ids.project, color: "blue", expectedVersion: 1 },
    { kind: "change-project-color", projectId: ids.project, color: null, expectedVersion: 1 },
    {
      kind: "move-project",
      projectId: ids.project,
      pinned: true,
      beforeProjectId: ids.otherProject,
      expectedVersion: 1,
    },
    {
      kind: "change-project-lifecycle",
      projectId: ids.project,
      lifecycle: "archived",
      expectedVersion: 1,
    },
    {
      kind: "relink-project",
      projectId: ids.project,
      receiptId: ids.receipt,
      expectedVersion: 1,
    },
  ] as const;

  it("decodes create-code-project with initializeGit", () => {
    expect(
      decodeProjectCommand({
        kind: "create-code-project",
        projectId: ids.project,
        name: "Project Atlas",
        receiptId: ids.receipt,
        expectedVersion: 0,
        hostId: "local",
        initializeGit: true,
      }),
    ).toMatchObject({ kind: "create-code-project", initializeGit: true });
  });

  it.each(commands)("decodes $kind", (command) => {
    expect(decodeProjectCommand(command)).toMatchObject(command);
  });

  it("decodes the commands that make a scratch Project and turn it into a Project", () => {
    expect(
      decodeProjectCommand({
        kind: "create-scratch-project",
        projectId: ids.project,
        expectedVersion: 0,
        hostId: "local",
        title: "Plan the trip",
      }),
    ).toMatchObject({ kind: "create-scratch-project", title: "Plan the trip" });
    expect(
      decodeProjectCommand({
        kind: "promote-scratch-project",
        projectId: ids.project,
        expectedVersion: 3,
        name: "Trip",
        initializeGit: true,
      }),
    ).toMatchObject({ kind: "promote-scratch-project", initializeGit: true });
    // A renderer cannot name the folder; the host makes it.
    expect(() =>
      decodeProjectCommand({
        kind: "create-scratch-project",
        projectId: ids.project,
        expectedVersion: 0,
        hostId: "local",
        title: "Plan",
        canonicalRoot: "/tmp/elsewhere",
      }),
    ).toThrow();
    expect(() =>
      decodeProjectCommand({
        kind: "promote-scratch-project",
        projectId: ids.project,
        expectedVersion: 3,
        name: "Trip",
        initializeGit: false,
      }),
    ).toThrow();
  });

  it("admits Code scratch folders only by type, with no caller-supplied path or grants", () => {
    const command = {
      kind: "create-scratch-project",
      projectId: ids.project,
      expectedVersion: 0,
      hostId: "local",
      title: "Prototype",
      projectType: "code",
    };
    expect(decodeProjectCommand(command)).toEqual(command);
    for (const change of [
      { projectType: "chat" },
      { canonicalRoot: "/tmp/elsewhere" },
      { initializeGit: true },
      { codeAccessPersistence: "project-default" },
      { extraFolders: [] },
    ]) {
      expect(() => decodeProjectCommand({ ...command, ...change })).toThrow();
    }
    for (const project of [workProject, codeProject]) {
      const created = {
        kind: "scratch-project-created",
        project: { ...project, origin: "scratch" },
      };
      const promoted = { kind: "scratch-project-promoted", project };
      expect(decodeProjectCommandResult(created)).toEqual(created);
      expect(decodeProjectCommandResult(promoted)).toEqual(promoted);
      expect(decodeScratchProjectPromoted({ project })).toEqual({ project });
    }
    for (const kind of ["scratch-project-created", "scratch-project-promoted"]) {
      expect(() => decodeProjectCommandResult({ kind, project: memoryProject })).toThrow();
    }
  });

  it("rejects a colour outside the theme palette roles", () => {
    expect(() =>
      decodeProjectCommand({
        kind: "change-project-color",
        projectId: ids.project,
        color: "chartreuse",
        expectedVersion: 1,
      }),
    ).toThrow();
  });

  it("accepts receipts rather than renderer paths or window identities", () => {
    const bound = commands[1];
    expect(() => decodeProjectCommand({ ...bound, path: "/tmp/project" })).toThrow();
    expect(() => decodeProjectCommand({ ...bound, windowId: ids.otherProject })).toThrow();
    expect(() => decodeProjectCommand({ ...commands[0], receiptId: ids.receipt })).toThrow();
  });

  it.each([
    { kind: "chat-project-created", project: memoryProject },
    { kind: "work-project-created", project: workProject },
    { kind: "code-project-created", project: codeProject },
    { kind: "project-renamed", project: memoryProject },
    { kind: "project-moved", project: memoryProject },
    { kind: "project-lifecycle-changed", project: { ...memoryProject, lifecycle: "archived" } },
    { kind: "project-relinked", project: workProject },
  ] as const)("decodes $kind result", (result) => {
    expect(decodeProjectCommandResult(result)).toMatchObject(result);
  });

  it("rejects a virtual Chat snapshot as a relink result", () => {
    expect(() =>
      decodeProjectCommandResult({ kind: "project-relinked", project: memoryProject }),
    ).toThrow();
  });

  it.each([
    { category: "invalid", message: "Invalid command" },
    { category: "unauthorized", message: "Window authority is invalid" },
    { category: "unsupported", message: "Chat is disabled" },
    { category: "unavailable", message: "The selected root is unavailable" },
    { category: "not-found", message: "Project not found" },
    { category: "conflict", message: "Project changed", currentVersion: 2 },
  ] as const)("decodes $category failures", (failure) => {
    expect(decodeProjectFailure(failure)).toMatchObject(failure);
  });
});

describe("Project memory contracts", () => {
  it("names the paired device that wrote an entry, bound a folder or added one, and still reads records that name the local user", () => {
    const deviceId = "71000000-0000-4000-8000-0000000000db";
    const device = { kind: "remote-device", actorId: deviceId, deviceId } as const;
    expect(decodeMemoryEntry({ ...userMemory, author: device })).toMatchObject({
      author: device,
    });
    expect(
      decodeProject({
        ...workProject,
        bindingHistory: [{ ...initialBindingRevision, actor: device }],
      }),
    ).toMatchObject({ bindingHistory: [{ actor: device }] });
    expect(decodeMemoryEntry(userMemory)).toMatchObject({ author: actor });
    // A device is named by its id; an actor that only claims the kind is refused.
    expect(() =>
      decodeMemoryEntry({ ...userMemory, author: { kind: "remote-device", actorId: deviceId } }),
    ).toThrow();
    expect(() => decodeMemoryEntry({ ...userMemory, author: { ...actor, deviceId } })).toThrow();
  });

  it.each(["decision", "fact", "preference", "summary", "outcome"] as const)(
    "decodes active %s memory",
    (kind) => expect(decodeMemoryEntry({ ...userMemory, kind })).toMatchObject({ kind }),
  );

  it("preserves strict superseded and retracted history", () => {
    expect(
      decodeMemoryEntry({ ...userMemory, status: "superseded", supersededBy: ids.successor }),
    ).toMatchObject({ status: "superseded", supersededBy: ids.successor });
    const oldRetractedShape = {
      ...userMemory,
      status: "retracted",
      retractionReason: "No longer true",
    } as const;
    expect(() => decodeMemoryEntry(oldRetractedShape)).toThrow();
    const retracted = {
      ...oldRetractedShape,
      retractedBy: actor,
      retractedAt: updatedAt,
    } as const;
    expect(decodeMemoryEntry(retracted)).toMatchObject({
      author: userMemory.author,
      status: "retracted",
      retractionReason: "No longer true",
      retractedBy: actor,
      retractedAt: updatedAt,
    });
    expect(() => decodeMemoryEntry({ ...retracted, retractedAt: "not-a-timestamp" })).toThrow();
    expect(() =>
      decodeMemoryEntry({ ...retracted, retractedBy: { kind: "agent", actorId: ids.actor } }),
    ).toThrow();
    expect(() =>
      decodeMemoryEntry({ ...retracted, retractedBy: { ...actor, unexpectedAuditField: true } }),
    ).toThrow();
    expect(() => decodeMemoryEntry({ ...retracted, unexpectedAuditField: true })).toThrow();
    expect(() => decodeMemoryEntry({ ...userMemory, supersededBy: ids.successor })).toThrow();
  });

  it("requires complete immutable transfer provenance", () => {
    const provenance = {
      kind: "transferred",
      sourceProjectId: ids.otherProject,
      sourceEntryId: ids.successor,
      destinationProjectId: ids.project,
      transferredBy: actor,
      transferredAt: updatedAt,
      selectedContent: userMemory.content,
    } as const;
    expect(decodeMemoryEntry({ ...userMemory, provenance })).toMatchObject({ provenance });
    const { transferredAt: _, ...missingTimestamp } = provenance;
    expect(() => decodeMemoryEntry({ ...userMemory, provenance: missingTimestamp })).toThrow();
  });

  it("keeps an agent-written entry's mode and thread, and decodes it once a purge removed the thread", () => {
    const provenance = { kind: "agent-authored", mode: "code", threadId: ids.successor } as const;
    const created = decodeMemoryEntryCreated({ entry: { ...userMemory, provenance } });
    expect(created.entry.provenance).toEqual(provenance);
    expect(
      decodeMemoryEntry({ ...userMemory, provenance: { kind: "agent-authored", mode: "work" } })
        .provenance,
    ).toEqual({ kind: "agent-authored", mode: "work" });
    // A write nobody was asked about says so, and only as `true`.
    const unasked = { ...provenance, unconfirmed: true } as const;
    expect(decodeMemoryEntry({ ...userMemory, provenance: unasked }).provenance).toEqual(unasked);
    expect(() =>
      decodeMemoryEntry({ ...userMemory, provenance: { ...provenance, unconfirmed: false } }),
    ).toThrow();
    expect(() =>
      decodeMemoryEntry({ ...userMemory, provenance: { ...provenance, mode: "plan" } }),
    ).toThrow();
    expect(() =>
      decodeMemoryEntry({ ...userMemory, provenance: { ...provenance, approvedBy: actor } }),
    ).toThrow();
  });

  it("replays memory events journaled before agents could write memory unchanged", () => {
    expect(decodeMemoryEntryCreated({ entry: userMemory }).entry).toEqual(userMemory);
    expect(decodeMemoryEntryTransferred({ entry: transferredMemory }).entry).toEqual(
      transferredMemory,
    );
    const previousEntry = {
      ...userMemory,
      status: "superseded",
      supersededBy: ids.successor,
      version: 2,
    } as const;
    const entry = { ...userMemory, id: ids.successor, version: 2 } as const;
    expect(decodeMemoryEntrySuperseded({ previousEntry, entry })).toEqual({ previousEntry, entry });
  });

  it("carries an agent's proposed change for the person without letting it name an author", () => {
    const proposal = {
      proposalId: ids.otherProject,
      projectId: ids.project,
      mode: "chat",
      threadId: ids.successor,
      change: { kind: "create", memoryKind: "fact", content: "The API is versioned." },
      expectedVersion: 0,
      requestedAt: createdAt,
    } as const;
    expect(decodeProjectMemoryProposal(proposal)).toEqual(proposal);
    expect(() =>
      decodeProjectMemoryProposal({
        ...proposal,
        change: { ...proposal.change, content: "x".repeat(2_001) },
      }),
    ).toThrow();
    expect(() => decodeProjectMemoryProposal({ ...proposal, author: actor })).toThrow();
  });

  const commands = [
    {
      kind: "create-memory-entry",
      projectId: ids.project,
      entryId: ids.entry,
      memoryKind: "decision",
      content: userMemory.content,
      expectedVersion: 0,
    },
    {
      kind: "supersede-memory-entry",
      projectId: ids.project,
      entryId: ids.entry,
      successorEntryId: ids.successor,
      content: "Use a durable event journal.",
      expectedVersion: 1,
    },
    {
      kind: "retract-memory-entry",
      projectId: ids.project,
      entryId: ids.entry,
      reason: "The decision changed.",
      expectedVersion: 1,
    },
    {
      kind: "transfer-memory-entry",
      sourceProjectId: ids.otherProject,
      sourceEntryId: ids.successor,
      destinationProjectId: ids.project,
      destinationEntryId: ids.entry,
      expectedVersion: 0,
    },
  ] as const;

  it.each(commands)("decodes $kind without inferred memory or transfer content", (command) => {
    expect(decodeMemoryCommand(command)).toMatchObject(command);
  });

  it("rejects client-supplied content on a transfer command", () => {
    expect(() => decodeMemoryCommand({ ...commands[3], content: "Forged content" })).toThrow();
  });

  it.each([
    { kind: "memory-entry-created", entry: userMemory },
    {
      kind: "memory-entry-superseded",
      previousEntry: { ...userMemory, status: "superseded", supersededBy: ids.successor },
      entry: { ...userMemory, id: ids.successor, content: "Use a durable event journal." },
    },
    {
      kind: "memory-entry-retracted",
      entry: {
        ...userMemory,
        status: "retracted",
        retractionReason: "No longer true",
        retractedBy: actor,
        retractedAt: updatedAt,
      },
    },
    { kind: "memory-entry-transferred", entry: transferredMemory },
  ] as const)("decodes $kind result", (result) => {
    expect(decodeMemoryCommandResult(result)).toMatchObject(result);
  });

  it("requires transferred provenance on a transfer result", () => {
    expect(() =>
      decodeMemoryCommandResult({ kind: "memory-entry-transferred", entry: userMemory }),
    ).toThrow();
  });
});

describe("Project and memory event payload contracts", () => {
  it("decodes complete Project snapshots for every Project event payload", () => {
    expect(decodeProjectCreated({ project: memoryProject })).toMatchObject({
      project: memoryProject,
    });
    expect(decodeProjectRenamed({ project: memoryProject })).toMatchObject({
      project: memoryProject,
    });
    expect(
      decodeProjectColorChanged({ project: { ...memoryProject, color: "red" } }),
    ).toMatchObject({
      project: { color: "red" },
    });
    expect(decodeProjectOrderChanged({ project: memoryProject })).toMatchObject({
      project: memoryProject,
    });
    expect(decodeProjectLifecycleChanged({ project: memoryProject })).toMatchObject({
      project: memoryProject,
    });
    expect(decodeProjectBindingRelinked({ project: workProject })).toMatchObject({
      project: workProject,
    });
    expect(() => decodeProjectBindingRelinked({ project: memoryProject })).toThrow();
    const scratch = { ...workProject, origin: "scratch" };
    expect(decodeProjectCreated({ project: scratch })).toMatchObject({ project: scratch });
    expect(decodeScratchProjectPromoted({ project: workProject })).toMatchObject({
      project: workProject,
    });
    expect(() => decodeScratchProjectPromoted({ project: memoryProject })).toThrow();
    expect(
      decodeCodeProjectAccessChanged({
        project: { ...codeProject, codeAccessPersistence: "project-default" },
      }),
    ).toMatchObject({ project: { ...codeProject, codeAccessPersistence: "project-default" } });
  });

  it("decodes complete memory snapshots for all four memory event payloads", () => {
    const superseded = {
      ...userMemory,
      status: "superseded",
      supersededBy: ids.successor,
    } as const;
    const successor = { ...userMemory, id: ids.successor } as const;
    const retracted = {
      ...userMemory,
      status: "retracted",
      retractionReason: "No longer true",
      retractedBy: actor,
      retractedAt: updatedAt,
    } as const;
    expect(decodeMemoryEntryCreated({ entry: userMemory })).toMatchObject({ entry: userMemory });
    expect(
      decodeMemoryEntrySuperseded({ previousEntry: superseded, entry: successor }),
    ).toMatchObject({
      previousEntry: superseded,
      entry: successor,
    });
    expect(decodeMemoryEntryRetracted({ entry: retracted })).toMatchObject({ entry: retracted });
    expect(decodeMemoryEntryTransferred({ entry: transferredMemory })).toMatchObject({
      entry: transferredMemory,
    });
    expect(() => decodeMemoryEntryTransferred({ entry: userMemory })).toThrow();
  });
});

describe("Project actions", () => {
  const action = (overrides: Record<string, unknown> = {}) => ({
    id: "81000000-0000-4000-8000-000000000001",
    name: "Dev",
    command: "bun run dev",
    directory: "apps/web",
    ...overrides,
  });

  it("keeps one reviewed worktree setup recipe and refuses multiple automatic recipes", () => {
    const setup = action({ preparesWorktrees: true });
    expect(decodeProjectActions([setup])).toMatchObject([{ preparesWorktrees: true }]);
    expect(() =>
      decodeProjectActions([
        setup,
        action({
          id: "81000000-0000-4000-8000-000000000002",
          name: "Other",
          preparesWorktrees: true,
        }),
      ]),
    ).toThrow();
  });

  it("keeps a folder inside the Project root and a command on one line", () => {
    expect(decodeProjectAction(action())).toMatchObject({ directory: "apps/web" });
    for (const directory of ["../outside", "/etc", "a/../b", "a\\b", "a/"]) {
      expect(() => decodeProjectAction(action({ directory }))).toThrow();
    }
    expect(() => decodeProjectAction(action({ command: "echo a\nrm -rf b" }))).toThrow();
  });

  it("refuses duplicate names, however they are cased, and lists past the limit", () => {
    const second = action({ id: "81000000-0000-4000-8000-000000000002", name: "dev" });
    expect(() => decodeProjectActions([action(), second])).toThrow();
    const many = Array.from({ length: 13 }, (_, index) =>
      action({
        id: `81000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        name: `Action ${index}`,
      }),
    );
    expect(() => decodeProjectActions(many)).toThrow();
  });
});

describe("Project extra folders", () => {
  const folder = (canonicalRoot: string) => ({ canonicalRoot, addedBy: actor, addedAt: updatedAt });

  it("reads a Project made before extra folders existed as having none", () => {
    const decoded = decodeProject(workProject);
    expect(decoded.type === "work" ? decoded.extraFolders : "wrong type").toBeUndefined();
  });

  it("keeps who added each folder and when on the Project and its summary", () => {
    const project = { ...codeProject, extraFolders: [folder("/Users/person/Notes")] };
    expect(decodeProject(project)).toMatchObject({
      extraFolders: [{ canonicalRoot: "/Users/person/Notes", addedBy: actor, addedAt: updatedAt }],
    });
    const { bindingHistory: _history, ...summary } = project;
    expect(decodeProjectSummary({ ...summary, bindingRevisionId: ids.revision })).toMatchObject({
      extraFolders: [{ canonicalRoot: "/Users/person/Notes" }],
    });
  });

  it("refuses a relative, non-canonical or root path", () => {
    for (const path of ["notes", "/", "/a/", "/a//b", "/a/./b", "/a/../b", "/a\0b"]) {
      expect(() => decodeProjectFolderPath(path)).toThrow();
    }
    expect(decodeProjectFolderPath("/Volumes/Shared Drive/Specs")).toBe(
      "/Volumes/Shared Drive/Specs",
    );
  });

  it("refuses a folder listed twice, one inside another, and lists past the limit", () => {
    const decode = (folders: ReadonlyArray<unknown>) =>
      decodeProject({ ...workProject, extraFolders: folders });
    expect(() => decode([folder("/a/notes"), folder("/a/notes")])).toThrow();
    expect(() => decode([folder("/a/notes"), folder("/a/notes/drafts")])).toThrow();
    expect(() => decode([folder("/a/notes/drafts"), folder("/a/notes")])).toThrow();
    expect(decode([folder("/a/notes"), folder("/a/notes-old")])).toMatchObject({
      extraFolders: [{ canonicalRoot: "/a/notes" }, { canonicalRoot: "/a/notes-old" }],
    });
    const many = Array.from({ length: 17 }, (_, index) => folder(`/a/folder-${index}`));
    expect(() => decode(many)).toThrow();
  });

  it("adds a folder only through a picker receipt and removes one by its path", () => {
    expect(
      decodeProjectCommand({
        kind: "add-project-extra-folder",
        projectId: ids.project,
        expectedVersion: 1,
        receiptId: ids.receipt,
      }),
    ).toMatchObject({ kind: "add-project-extra-folder" });
    expect(() =>
      decodeProjectCommand({
        kind: "add-project-extra-folder",
        projectId: ids.project,
        expectedVersion: 1,
        canonicalRoot: "/a/notes",
      }),
    ).toThrow();
    expect(
      decodeProjectCommand({
        kind: "remove-project-extra-folder",
        projectId: ids.project,
        expectedVersion: 1,
        canonicalRoot: "/a/notes",
      }),
    ).toMatchObject({ canonicalRoot: "/a/notes" });
  });

  it("journals who added or removed a folder and when, on a bound Project only", () => {
    const project = { ...workProject, extraFolders: [folder("/a/notes")] };
    expect(decodeProjectExtraFolderAdded({ project, folder: folder("/a/notes") })).toMatchObject({
      folder: { canonicalRoot: "/a/notes", addedBy: actor },
    });
    expect(
      decodeProjectExtraFolderRemoved({
        project: workProject,
        canonicalRoot: "/a/notes",
        removedBy: actor,
        removedAt: updatedAt,
      }),
    ).toMatchObject({ removedBy: actor, removedAt: updatedAt });
    expect(() =>
      decodeProjectExtraFolderAdded({ project: memoryProject, folder: folder("/a/notes") }),
    ).toThrow();
  });

  it("accepts canonical Windows drive and UNC folder paths while refusing invalid or nested Windows paths", () => {
    for (const path of [
      "C:\\Users\\person\\Notes",
      "C:/Users/person/Notes",
      "D:\\Shared Drive\\Specs",
      "\\\\fileserver\\share\\Specs",
      "\\\\fileserver\\share",
    ]) {
      expect(decodeProjectFolderPath(path)).toBe(path);
    }

    for (const path of [
      "",
      "   ",
      "notes",
      "C:",
      "C:\\",
      "C:/",
      "C:Users\\person",
      "\\Users\\person",
      "C:\\a\\",
      "C:/a/",
      "C:\\a\\\\b",
      "C:/a//b",
      "C:\\a\\.\\b",
      "C:\\a\\..\\b",
      "C:\\a\0b",
      "\\\\",
      "\\\\server",
      "\\\\server\\",
      "\\\\server\\share\\",
      "\\\\server\\share\\a\\",
      "\\\\server\\share\\..\\other",
      "\\\\server\\share\\.\\other",
      "\\\\server\\share\\\\other",
      "\\\\?\\C:\\Users\\person",
      "\\\\.\\pipe\\notes",
      "\\\\server\\share\\a\0b",
    ]) {
      expect(() => decodeProjectFolderPath(path)).toThrow();
    }

    const decode = (folders: ReadonlyArray<unknown>) =>
      decodeProject({ ...workProject, extraFolders: folders });
    expect(() => decode([folder("C:\\a\\notes"), folder("c:/a/notes")])).toThrow();
    expect(() => decode([folder("C:\\a\\notes"), folder("C:\\a\\notes\\drafts")])).toThrow();
    expect(() => decode([folder("C:\\a\\notes\\drafts"), folder("c:/a/Notes")])).toThrow();
    expect(() =>
      decode([folder("\\\\fileserver\\share"), folder("\\\\fileserver\\share\\specs")]),
    ).toThrow();
    expect(decode([folder("C:\\a\\notes"), folder("C:\\a\\notes-old")])).toMatchObject({
      extraFolders: [{ canonicalRoot: "C:\\a\\notes" }, { canonicalRoot: "C:\\a\\notes-old" }],
    });
    expect(
      decode([folder("\\\\fileserver\\share"), folder("\\\\fileserver\\share-old")]),
    ).toMatchObject({
      extraFolders: [
        { canonicalRoot: "\\\\fileserver\\share" },
        { canonicalRoot: "\\\\fileserver\\share-old" },
      ],
    });
  });
});
