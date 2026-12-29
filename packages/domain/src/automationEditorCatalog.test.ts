import { describe, expect, it } from "vitest";
import type { AgentProfile } from "@octant/contracts/agent-profile";
import type {
  CheckoutThreadBootstrap,
  ThreadWithCheckout,
} from "@octant/contracts/checkout-threads";
import type { ProjectSummary } from "@octant/contracts/projects";
import { decodeBindingReceiptId } from "@octant/contracts/projects";
import {
  automationAuthorityDigest,
  automationCoordinatorOptions,
  buildAutomationEditorCatalog,
  durableCodeWorktreeReceiptId,
  durableWorkBindingReceiptId,
} from "./automationEditorCatalog";
import { AUTOMATION_UI_TEST_IDS } from "./automationFixtures";

const now = "2026-08-10T12:00:00.000Z";

function workProject(overrides: Partial<ProjectSummary> = {}): ProjectSummary {
  return {
    id: AUTOMATION_UI_TEST_IDS.project,
    name: "Docs Project",
    type: "work",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: now,
    updatedAt: now,
    binding: { canonicalRoot: "/Users/example/Docs" },
    bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
    ...overrides,
  } as ProjectSummary;
}

function codeProject(overrides: Partial<ProjectSummary> = {}): ProjectSummary {
  return {
    id: AUTOMATION_UI_TEST_IDS.otherProject,
    name: "Repo Project",
    type: "code",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 2,
    createdAt: now,
    updatedAt: now,
    binding: { canonicalRoot: "/Users/example/Repo" },
    bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
    codeAccessPersistence: "current-session",
    ...overrides,
  } as ProjectSummary;
}

function approvalGatedProfile(overrides: Partial<AgentProfile> = {}): AgentProfile {
  return {
    id: AUTOMATION_UI_TEST_IDS.executionProfile as AgentProfile["id"],
    displayName: "Work default",
    approvedSkillIds: [],
    toolConstraints: [],
    modelConstraints: ["approved-model" as never],
    defaultExecutionPolicy: "approval-gated",
    defaultPermissionPersistence: "current-session",
    compatibleModes: ["work"],
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as AgentProfile;
}

function managedCheckoutThreadBootstrap(): CheckoutThreadBootstrap {
  const thread = {
    id: AUTOMATION_UI_TEST_IDS.thread,
    projectId: AUTOMATION_UI_TEST_IDS.otherProject,
    bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
    repositoryId: AUTOMATION_UI_TEST_IDS.repository,
    checkoutId: AUTOMATION_UI_TEST_IDS.checkout,
    title: "Nightly",
    lifecycle: "active",
    providerInstanceId: AUTOMATION_UI_TEST_IDS.providerInstance,
    modelId: "approved-model",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/x",
      remoteName: "origin",
      proposedBaseRepository: AUTOMATION_UI_TEST_IDS.repository,
      proposedBaseBranch: "development",
      outcomeKind: "local-implementation",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
  } as ThreadWithCheckout;
  return {
    settings: {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      version: 1,
      updatedAt: now,
    },
    threads: [thread],
    checkouts: [
      {
        id: AUTOMATION_UI_TEST_IDS.checkout as never,
        repositoryId: AUTOMATION_UI_TEST_IDS.repository as never,
        kind: "managed-worktree",
        availability: "available",
        head: { kind: "branch", name: "feature/x", oid: "a".repeat(40) },
        ownershipReceiptId: AUTOMATION_UI_TEST_IDS.worktreeReceipt as never,
        observedAt: now as never,
      },
    ],
    activity: [],
  } as unknown as CheckoutThreadBootstrap;
}

describe("automationEditorCatalog", () => {
  it("derives a contract-valid durable Work binding receipt from revision facts", () => {
    const receiptId = durableWorkBindingReceiptId(
      AUTOMATION_UI_TEST_IDS.project,
      AUTOMATION_UI_TEST_IDS.bindingRevision,
    );
    expect(decodeBindingReceiptId(receiptId)).toBe(receiptId);
    expect(
      durableWorkBindingReceiptId(
        AUTOMATION_UI_TEST_IDS.project,
        AUTOMATION_UI_TEST_IDS.bindingRevision,
      ),
    ).toBe(receiptId);
    expect(
      durableWorkBindingReceiptId(
        AUTOMATION_UI_TEST_IDS.otherProject,
        AUTOMATION_UI_TEST_IDS.bindingRevision,
      ),
    ).not.toBe(receiptId);
  });

  it("hashes authority digests stably for the same authority snapshot", () => {
    const authority = {
      filesystem: true,
      shell: false,
      git: false,
      network: false,
      tools: true,
      subagents: false,
      executionPolicy: "approval-gated" as const,
      permissionPersistence: "current-session" as const,
    };
    const digest = automationAuthorityDigest(authority);
    expect(digest).toHaveLength(64);
    expect(automationAuthorityDigest(authority)).toBe(digest);
  });

  it("includes active folder and memory Projects, and skips archived ones", () => {
    const catalog = buildAutomationEditorCatalog({
      hostId: "local",
      hostLabel: "This Mac",
      actorId: AUTOMATION_UI_TEST_IDS.actor,
      projects: [
        workProject(),
        workProject({
          id: AUTOMATION_UI_TEST_IDS.otherProject as never,
          lifecycle: "archived",
          name: "Archived",
        }),
        {
          id: AUTOMATION_UI_TEST_IDS.otherProject,
          name: "Chat",
          type: "chat",
          lifecycle: "active",
          pinned: false,
          rank: "0/1",
          version: 1,
          createdAt: now,
          updatedAt: now,
        } as ProjectSummary,
      ],
      profiles: [],
      providerChoicesByMode: { work: [], code: [] },
    });

    expect(catalog.projects).toHaveLength(2);
    // A memory Project holds no folder, so its binding names only the Project.
    expect(catalog.projects[1]).toMatchObject({
      projectId: AUTOMATION_UI_TEST_IDS.otherProject,
      name: "Chat",
      mode: "chat",
      binding: {
        kind: "chat",
        hostId: "local",
        projectId: AUTOMATION_UI_TEST_IDS.otherProject,
        projectVersion: 1,
      },
    });
    expect(catalog.projects[0]).toMatchObject({
      projectId: AUTOMATION_UI_TEST_IDS.project,
      name: "Docs Project",
      mode: "work",
      projectVersion: 1,
      binding: {
        kind: "work",
        hostId: "local",
        projectId: AUTOMATION_UI_TEST_IDS.project,
        projectVersion: 1,
        bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
      },
    });
    expect(
      catalog.projects[0]!.binding.kind === "work" && catalog.projects[0]!.binding.bindingReceiptId,
    ).toBeTruthy();
  });

  it("derives a durable Code worktree receipt from Project + checkout facts", () => {
    const receiptId = durableCodeWorktreeReceiptId({
      projectId: AUTOMATION_UI_TEST_IDS.otherProject,
      bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
      repositoryId: AUTOMATION_UI_TEST_IDS.repository,
      checkoutId: AUTOMATION_UI_TEST_IDS.checkout,
    });
    expect(receiptId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(
      durableCodeWorktreeReceiptId({
        projectId: AUTOMATION_UI_TEST_IDS.otherProject,
        bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
        repositoryId: AUTOMATION_UI_TEST_IDS.repository,
        checkoutId: AUTOMATION_UI_TEST_IDS.checkout,
      }),
    ).toBe(receiptId);
    expect(
      durableCodeWorktreeReceiptId({
        projectId: AUTOMATION_UI_TEST_IDS.project,
        bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
        repositoryId: AUTOMATION_UI_TEST_IDS.repository,
        checkoutId: AUTOMATION_UI_TEST_IDS.checkout,
      }),
    ).not.toBe(receiptId);
  });

  it("includes checkout Projects with complete managed-checkout facts using durable receipt", () => {
    const withCheckout = buildAutomationEditorCatalog({
      hostId: "local",
      hostLabel: "This Mac",
      actorId: AUTOMATION_UI_TEST_IDS.actor,
      projects: [codeProject()],
      profiles: [],
      providerChoicesByMode: { work: [], code: [] },
      checkoutThreadBootstrap: managedCheckoutThreadBootstrap(),
    });
    expect(withCheckout.projects).toHaveLength(1);
    expect(withCheckout.projects[0]?.binding).toMatchObject({
      kind: "code",
      hostId: "local",
      projectId: AUTOMATION_UI_TEST_IDS.otherProject,
      projectVersion: 2,
      bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
      repositoryId: AUTOMATION_UI_TEST_IDS.repository,
      checkoutId: AUTOMATION_UI_TEST_IDS.checkout,
    });
    expect(
      withCheckout.projects[0]!.binding.kind === "code" &&
        withCheckout.projects[0]!.binding.worktreeReceiptId,
    ).toBe(
      durableCodeWorktreeReceiptId({
        projectId: AUTOMATION_UI_TEST_IDS.otherProject,
        bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
        repositoryId: AUTOMATION_UI_TEST_IDS.repository,
        checkoutId: AUTOMATION_UI_TEST_IDS.checkout,
      }),
    );
    // Prefer binding-revision-backed durable receipt over the ephemeral ownership id.
    expect(
      withCheckout.projects[0]!.binding.kind === "code" &&
        withCheckout.projects[0]!.binding.worktreeReceiptId,
    ).not.toBe(AUTOMATION_UI_TEST_IDS.worktreeReceipt);

    const withoutCheckout = buildAutomationEditorCatalog({
      hostId: "local",
      hostLabel: "This Mac",
      actorId: AUTOMATION_UI_TEST_IDS.actor,
      projects: [codeProject()],
      profiles: [],
      providerChoicesByMode: { work: [], code: [] },
    });
    expect(withoutCheckout.projects).toHaveLength(0);
  });

  it("includes checkout Projects from prepared checkout facts without inventing incomplete ones", () => {
    const preparedExisting = {
      projectId: AUTOMATION_UI_TEST_IDS.otherProject as never,
      bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision as never,
      checkout: {
        id: AUTOMATION_UI_TEST_IDS.checkout as never,
        repositoryId: AUTOMATION_UI_TEST_IDS.repository as never,
        kind: "existing-worktree" as const,
        availability: "available" as const,
        head: { kind: "branch" as const, name: "development" as never, oid: "b".repeat(40) },
        observedAt: now as never,
      },
    } as const;

    const withPrepared = buildAutomationEditorCatalog({
      hostId: "local",
      hostLabel: "This Mac",
      actorId: AUTOMATION_UI_TEST_IDS.actor,
      projects: [codeProject()],
      profiles: [],
      providerChoicesByMode: { work: [], code: [] },
      preparedCodeCheckouts: [preparedExisting as never],
    });
    expect(withPrepared.projects).toHaveLength(1);
    expect(withPrepared.projects[0]?.binding).toMatchObject({
      kind: "code",
      bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
      repositoryId: AUTOMATION_UI_TEST_IDS.repository,
      checkoutId: AUTOMATION_UI_TEST_IDS.checkout,
      worktreeReceiptId: durableCodeWorktreeReceiptId({
        projectId: AUTOMATION_UI_TEST_IDS.otherProject,
        bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
        repositoryId: AUTOMATION_UI_TEST_IDS.repository,
        checkoutId: AUTOMATION_UI_TEST_IDS.checkout,
      }),
    });

    const incompletePrepared = buildAutomationEditorCatalog({
      hostId: "local",
      hostLabel: "This Mac",
      actorId: AUTOMATION_UI_TEST_IDS.actor,
      projects: [codeProject()],
      profiles: [],
      providerChoicesByMode: { work: [], code: [] },
      preparedCodeCheckouts: [
        {
          ...preparedExisting,
          checkout: {
            ...preparedExisting.checkout,
            availability: "unavailable",
          },
        } as never,
      ],
    });
    expect(incompletePrepared.projects).toHaveLength(0);

    const revisionMismatch = buildAutomationEditorCatalog({
      hostId: "local",
      hostLabel: "This Mac",
      actorId: AUTOMATION_UI_TEST_IDS.actor,
      projects: [codeProject()],
      profiles: [],
      providerChoicesByMode: { work: [], code: [] },
      preparedCodeCheckouts: [
        {
          ...preparedExisting,
          bindingRevisionId: "bb000000-0000-4000-8000-000000000099" as never,
        } as never,
      ],
    });
    expect(revisionMismatch.projects).toHaveLength(0);
  });

  it("omits checkout Projects whose managed checkout lacks an ownership receipt", () => {
    const bootstrap = managedCheckoutThreadBootstrap();
    const catalog = buildAutomationEditorCatalog({
      hostId: "local",
      hostLabel: "This Mac",
      actorId: AUTOMATION_UI_TEST_IDS.actor,
      projects: [codeProject()],
      profiles: [],
      providerChoicesByMode: { work: [], code: [] },
      checkoutThreadBootstrap: {
        ...bootstrap,
        checkouts: [
          {
            id: AUTOMATION_UI_TEST_IDS.checkout as never,
            repositoryId: AUTOMATION_UI_TEST_IDS.repository as never,
            kind: "existing-worktree",
            availability: "available",
            head: { kind: "branch", name: "feature/x" as never, oid: "a".repeat(40) },
            observedAt: now as never,
          },
        ],
        activity: [],
      } as unknown as CheckoutThreadBootstrap,
    });
    expect(catalog.projects).toHaveLength(0);
    // Workflows read the Project's own folder, not a routine's checkout, so
    // the Workflows page still has this Project and never says "No Projects".
    expect(catalog.workflowProjects).toEqual([
      { projectId: AUTOMATION_UI_TEST_IDS.otherProject, name: "Repo Project", mode: "code" },
    ]);
  });

  it("binds a checkout Project on a server to the checkout its host derives, and skips one the host did not derive", () => {
    const derived = {
      bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
      repositoryId: AUTOMATION_UI_TEST_IDS.repository,
      checkoutId: AUTOMATION_UI_TEST_IDS.checkout,
    } as never;
    const catalog = buildAutomationEditorCatalog({
      hostId: "local",
      hostLabel: "This Mac",
      actorId: AUTOMATION_UI_TEST_IDS.actor,
      projects: [],
      profiles: [],
      providerChoicesByMode: { work: [], code: [] },
      serverProjects: {
        code: [
          {
            projectId: AUTOMATION_UI_TEST_IDS.otherProject as never,
            name: "App on devbox",
            location: "devbox:/srv/app",
            codeBinding: derived,
          },
          {
            projectId: AUTOMATION_UI_TEST_IDS.project as never,
            name: "From an older host",
            location: "devbox:/srv/old",
          },
        ],
        work: [],
      },
    });
    expect(catalog.projects).toEqual([
      {
        projectId: AUTOMATION_UI_TEST_IDS.otherProject,
        name: "App on devbox",
        mode: "code",
        projectVersion: 1,
        serverLocation: "devbox:/srv/app",
        binding: {
          kind: "code",
          hostId: "local",
          projectId: AUTOMATION_UI_TEST_IDS.otherProject,
          projectVersion: 1,
          bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
          repositoryId: AUTOMATION_UI_TEST_IDS.repository,
          checkoutId: AUTOMATION_UI_TEST_IDS.checkout,
          worktreeReceiptId: durableCodeWorktreeReceiptId({
            projectId: AUTOMATION_UI_TEST_IDS.otherProject,
            bindingRevisionId: AUTOMATION_UI_TEST_IDS.bindingRevision,
            repositoryId: AUTOMATION_UI_TEST_IDS.repository,
            checkoutId: AUTOMATION_UI_TEST_IDS.checkout,
          }),
        },
      },
    ]);
  });

  it("maps approval-gated profiles into execution and authority receipts and excludes full-access", () => {
    const catalog = buildAutomationEditorCatalog({
      hostId: "local",
      hostLabel: "This Mac",
      actorId: AUTOMATION_UI_TEST_IDS.actor,
      projects: [workProject()],
      profiles: [
        approvalGatedProfile(),
        approvalGatedProfile({
          id: AUTOMATION_UI_TEST_IDS.codeExecutionProfile as never,
          displayName: "Full access",
          defaultExecutionPolicy: "full-access",
          compatibleModes: ["work", "code"],
        }),
      ],
      providerChoicesByMode: {
        work: [
          {
            providerInstanceId: AUTOMATION_UI_TEST_IDS.providerInstance,
            modelId: "approved-model",
          },
        ],
        code: [],
      },
    });

    expect(catalog.executionProfiles).toHaveLength(1);
    expect(catalog.executionProfiles[0]).toMatchObject({
      label: "Work default",
      receipt: {
        profileId: AUTOMATION_UI_TEST_IDS.executionProfile,
        hostId: "local",
        mode: "work",
        projectId: AUTOMATION_UI_TEST_IDS.project,
        providerInstanceId: AUTOMATION_UI_TEST_IDS.providerInstance,
        modelId: "approved-model",
        executionPolicy: "approval-gated",
      },
    });
    expect(catalog.authorityProfiles).toHaveLength(1);
    expect(catalog.authorityProfiles[0]?.receipt.effective.executionPolicy).toBe("approval-gated");
    expect(catalog.authorityProfiles[0]?.receipt.effective.shell).toBe(true);
    expect(catalog.authorityProfiles[0]?.receipt.effective.git).toBe(true);
    expect(catalog.authorityProfiles[0]?.receipt.effectiveAuthorityDigest).toHaveLength(64);
  });

  it("offers a memory Project a profile whose authority has no folder, shell, or Git", () => {
    const catalog = buildAutomationEditorCatalog({
      hostId: "local",
      hostLabel: "This Mac",
      actorId: AUTOMATION_UI_TEST_IDS.actor,
      projects: [
        {
          id: AUTOMATION_UI_TEST_IDS.otherProject,
          name: "Briefings",
          type: "chat",
          lifecycle: "active",
          pinned: false,
          rank: "0/1",
          version: 3,
          createdAt: now,
          updatedAt: now,
        } as ProjectSummary,
      ],
      profiles: [approvalGatedProfile({ compatibleModes: ["chat", "work"] })],
      providerChoicesByMode: {
        chat: [
          {
            providerInstanceId: AUTOMATION_UI_TEST_IDS.providerInstance,
            modelId: "approved-model",
          },
        ],
        work: [],
        code: [],
      },
    });

    expect(catalog.executionProfiles).toHaveLength(1);
    expect(catalog.executionProfiles[0]?.receipt).toMatchObject({
      mode: "chat",
      projectId: AUTOMATION_UI_TEST_IDS.otherProject,
      modelId: "approved-model",
    });
    const chat = catalog.authorityProfiles.find((option) => !option.receipt.effective.filesystem);
    expect(chat?.receipt.effective).toMatchObject({ shell: false, git: false, subagents: false });
    expect(chat?.receipt.effectiveAuthorityDigest).toHaveLength(64);
    // The profile's Work authority is still offered beside it.
    expect(catalog.authorityProfiles).toHaveLength(2);
  });

  it("lists only active named Code coordinators on accessible Projects and excludes ordinary or routing-only threads", () => {
    const projectA = "10000000-0000-4000-8000-000000000001";
    const projectB = "10000000-0000-4000-8000-000000000002";
    const inaccessibleProject = "10000000-0000-4000-8000-000000000003";
    const coordA = "20000000-0000-4000-8000-000000000001";
    const coordB = "20000000-0000-4000-8000-000000000002";
    const routingConversation = "20000000-0000-4000-8000-000000000003";

    const options = automationCoordinatorOptions({
      hostId: "local",
      accessibleProjectIds: new Set([projectA, projectB]),
      projectNames: new Map([
        [projectA, "Octant"],
        [projectB, "Octant"],
        [inaccessibleProject, "Octant"],
      ]),
      projectConversationIds: new Set([routingConversation]),
      threads: [
        { threadId: coordA, projectId: projectA, title: "Release lead", coordinator: true },
        { threadId: coordB, projectId: projectB, title: "Release lead", coordinator: true },
        // Duplicate of coordA should not repeat.
        { threadId: coordA, projectId: projectA, title: "Release lead", coordinator: true },
        // Ordinary thread.
        { threadId: "20000000-0000-4000-8000-000000000010", projectId: projectA, title: "Worker" },
        // Routing-only by projectConversationIds.
        {
          threadId: routingConversation,
          projectId: projectA,
          title: "Project chat",
          coordinator: true,
        },
        // Routing-only by flag.
        {
          threadId: "20000000-0000-4000-8000-000000000011",
          projectId: projectA,
          title: "Routing chat",
          coordinator: true,
          routingOnly: true,
        },
        // Inaccessible Project.
        {
          threadId: "20000000-0000-4000-8000-000000000012",
          projectId: inaccessibleProject,
          title: "Hidden lead",
          coordinator: true,
        },
        // Completed / settled coordinators.
        {
          threadId: "20000000-0000-4000-8000-000000000013",
          projectId: projectA,
          title: "Done lead",
          coordinator: true,
          markedDone: true,
        },
        {
          threadId: "20000000-0000-4000-8000-000000000014",
          projectId: projectA,
          title: "Completed lead",
          coordinator: true,
          completedAt: now,
        },
      ],
    });

    expect(options).toEqual([
      {
        hostId: "local",
        projectId: projectA,
        projectName: "Octant",
        threadId: coordA,
        title: "Release lead",
      },
      {
        hostId: "local",
        projectId: projectB,
        projectName: "Octant",
        threadId: coordB,
        title: "Release lead",
      },
    ]);
  });
});
