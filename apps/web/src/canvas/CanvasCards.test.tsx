import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CanvasCreationContext } from "./CreateCanvasDraft";
import { CanvasThreadReferenceCard } from "./CanvasThreadReferenceCard";
import { CreateCanvasDraft } from "./CreateCanvasDraft";
import { CanvasCreatePanel } from "./CanvasCreatePanel";
import { CanvasGeneratorContext } from "./canvasGeneratorContext";
import { CanvasThreadReferenceCardList } from "./CanvasThreadReferenceCardList";
import { InlineThreadCanvas, ThreadCanvases } from "./InlineThreadCanvas";
import { useThreadCanvasCards } from "./useThreadCanvasCards";
import { CANVAS_SCHEMA_VERSION } from "@octant/contracts/canvas";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { ThreadMessageQueueClient } from "../messageQueue/threadMessageQueueClient";

const threadId = "11111111-1111-4111-8111-111111111111";
const projectId = "22222222-2222-4222-8222-222222222222";

const chatContext: CanvasCreationContext = {
  hostId: "local" as import("@octant/contracts/host").HostId,
  mode: "chat",
  workspace: { kind: "chat-virtual", projectId: null },
  originThreadId: threadId as import("@octant/contracts/canvas-cards").CanvasOriginThreadId,
  requestedAuthority: {
    filesystem: false,
    shell: false,
    git: false,
    network: false,
    tools: true,
    subagents: false,
    executionPolicy: "plan",
    permissionPersistence: "current-session",
  },
  sourceManifest: [],
};

const workContext: CanvasCreationContext = {
  ...chatContext,
  mode: "work",
  workspace: {
    kind: "work-root",
    projectId: projectId as import("@octant/contracts/projects").ProjectId,
    rootId:
      "33333333-3333-4333-8333-333333333333" as import("@octant/contracts/thread-creation").ThreadCreationRootId,
  },
};

const codeContext: CanvasCreationContext = {
  ...chatContext,
  mode: "code",
  workspace: {
    kind: "code-worktree",
    projectId: projectId as import("@octant/contracts/projects").ProjectId,
    repositoryId:
      "repo_12345678901234567890123456789012" as import("@octant/contracts/code").CodeRepositoryId,
    bindingRevisionId:
      "44444444-4444-4444-8444-444444444444" as import("@octant/contracts/projects").BindingRevisionId,
    checkoutId:
      "55555555-5555-4555-8555-555555555555" as import("@octant/contracts/code").CodeCheckoutId,
    verified: true,
  },
};

function referenceCardFixture(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1 as const,
    kind: "canvas-reference-card" as const,
    cardId: "20000000-0000-4000-8000-000000000001",
    canvasId: "20000000-0000-4000-8000-000000000002",
    versionId: "20000000-0000-4000-8000-000000000003",
    title: "Canvas card",
    scope: {
      hostId: "local",
      mode: "chat" as const,
      workspace: { kind: "chat-virtual" as const, projectId: null },
    },
    originThreadId: threadId,
    status: "ready" as const,
    authority: {
      filesystem: false,
      shell: false,
      git: false,
      network: false,
      tools: true,
      subagents: false,
      executionPolicy: "plan" as const,
      permissionPersistence: "current-session" as const,
    },
    actorId: "99999999-9999-4999-8999-999999999999",
    providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    modelId: "octant-test-model",
    createdAt: "2026-08-01T21:00:00.000Z",
    actionCount: 0,
    ...overrides,
  } as import("@octant/contracts/canvas-cards").CanvasThreadReferenceCard;
}

describe("CanvasThreadReferenceCard", () => {
  it("names the Canvas and when it changed, without the host's internal scope", () => {
    render(<CanvasThreadReferenceCard card={referenceCardFixture()} />);
    expect(screen.getByTestId("canvas-card-title")).toHaveTextContent("Canvas card");
    expect(screen.getByTestId("canvas-card-meta")).toHaveTextContent(/^Canvas · Updated /);
    expect(screen.queryByText("chat-virtual", { exact: false })).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows summary when present", () => {
    render(<CanvasThreadReferenceCard card={referenceCardFixture({ summary: "Summary text" })} />);
    expect(screen.getByTestId("canvas-card-summary")).toHaveTextContent("Summary text");
  });

  it("hides summary when absent", () => {
    render(<CanvasThreadReferenceCard card={referenceCardFixture()} />);
    expect(screen.queryByTestId("canvas-card-summary")).not.toBeInTheDocument();
  });

  it("says when a Canvas is not ready, and how many actions it offers", () => {
    render(
      <CanvasThreadReferenceCard
        card={referenceCardFixture({ status: "stale", actionCount: 5 })}
      />,
    );
    expect(screen.getByTestId("canvas-card-meta")).toHaveTextContent(
      /^Out of date · 5 actions · Updated /,
    );
  });

  it("previews a plan and says how far it has got and what comes next", async () => {
    const definition = {
      schemaVersion: 4,
      title: "Launch plan",
      provenance: {
        mode: "chat",
        hostId: "local",
        projectId,
        threadId,
        actor: { kind: "agent", actorId: "99999999-9999-4999-8999-999999999999" },
        providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        modelId: "octant-test-model",
        createdAt: "2026-08-01T21:00:00.000Z",
      },
      sourceManifest: [],
      blocks: [
        {
          blockId: "plan",
          schemaVersion: 1,
          kind: "plan",
          title: "Launch",
          phases: [{ phaseId: "ship", title: "Ship" }],
          tasks: [
            { taskId: "fix", phaseId: "ship", title: "Ship the fix", status: "done" },
            { taskId: "note", phaseId: "ship", title: "Write the note", status: "todo" },
          ],
        },
      ],
    };
    const client = {
      get: vi.fn().mockResolvedValue({
        kind: "ready",
        version: {
          schemaVersion: 4,
          canvasId: "20000000-0000-4000-8000-000000000002",
          versionId: "20000000-0000-4000-8000-000000000003",
          sequence: 1,
          definition,
          createdBy: definition.provenance.actor,
          createdAt: "2026-08-01T21:00:00.000Z",
        },
      }),
    } as unknown as CanvasClient;
    const { container } = render(
      <CanvasThreadReferenceCard card={referenceCardFixture()} client={client} onOpen={vi.fn()} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("canvas-card-meta")).toHaveTextContent(
        /^Plan · 2 tasks · next: Write the note · Updated /,
      );
    });
    expect(container.querySelector(".canvas-ref__progress-label")).toHaveTextContent("1 of 2 done");
    expect(screen.getByTestId("canvas-card")).toHaveAttribute("data-kind", "plan");
    // The miniature is decorative: nothing inside it is reachable or announced.
    const preview = container.querySelector(".canvas-ref__preview");
    expect(preview).toHaveAttribute("aria-hidden", "true");
    expect(preview).toHaveAttribute("inert");
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("opens the Canvas from the whole row", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<CanvasThreadReferenceCard card={referenceCardFixture()} onOpen={onOpen} />);
    await user.click(screen.getByRole("button", { name: /Canvas card/ }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ title: "Canvas card" }));
  });
});

describe("CreateCanvasDraft", () => {
  function receiptFixture() {
    return {
      schemaVersion: 1,
      kind: "canvas-create-receipt" as const,
      receiptId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      canvasId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      versionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      intent: "prompt" as const,
      originThreadId: threadId,
      scope: {
        hostId: "local",
        mode: "chat" as const,
        workspace: { kind: "chat-virtual" as const, projectId },
      },
      title: "Generated canvas",
      effectiveAuthority: {
        filesystem: false,
        shell: false,
        git: false,
        network: false,
        tools: true,
        subagents: false,
        executionPolicy: "plan" as const,
        permissionPersistence: "current-session" as const,
      },
      outcome: "ready" as const,
      createdAt: "2026-08-01T21:00:00.000Z",
    };
  }

  it("passes context fields through unchanged", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn().mockResolvedValue(receiptFixture());
    render(<CreateCanvasDraft context={chatContext} onCreate={onCreate} />);

    await user.type(screen.getByTestId("title-input"), "My canvas");
    await user.type(screen.getByTestId("prompt-input"), "Build a plan");
    await user.click(screen.getByTestId("create-button"));

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledTimes(1);
    });
    const request = (onCreate.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(request.mode).toBe("chat");
    expect(request.kind).toBe("canvas-create");
    expect(request.hostId).toBe("local");
    expect(request.originThreadId).toBe(threadId);
    expect(request.workspace).toEqual({ kind: "chat-virtual", projectId: null });
    expect(request.requestedAuthority).toEqual(chatContext.requestedAuthority);
    expect(request.sourceManifest).toEqual([]);
  });

  it("shows the success screen after create", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn().mockResolvedValue(receiptFixture());
    render(<CreateCanvasDraft context={chatContext} onCreate={onCreate} />);

    await user.type(screen.getByTestId("title-input"), "My canvas");
    await user.type(screen.getByTestId("prompt-input"), "Build a plan");
    await user.click(screen.getByTestId("create-button"));

    await waitFor(() => {
      expect(screen.getByTestId("canvas-create-success")).toBeInTheDocument();
    });
    expect(screen.getByTestId("receipt-status")).toHaveTextContent("ready");
  });

  it("keeps the form visible when onCreate returns null", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn().mockResolvedValue(null);
    render(<CreateCanvasDraft context={chatContext} onCreate={onCreate} />);

    await user.click(screen.getByTestId("create-button"));

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalled();
    });
    expect(screen.queryByTestId("canvas-create-success")).not.toBeInTheDocument();
    expect(screen.getByTestId("canvas-create-form")).toBeInTheDocument();
  });

  it("sets intent to prompt when prompt is provided", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn().mockResolvedValue(receiptFixture());
    render(<CreateCanvasDraft context={codeContext} onCreate={onCreate} />);

    await user.type(screen.getByTestId("prompt-input"), "Build a plan");
    await user.click(screen.getByTestId("create-button"));

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalled();
    });
    const request = (onCreate.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(request.intent).toBe("prompt");
    expect(request.mode).toBe("code");
  });

  it("sets intent to blank when no prompt is provided", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn().mockResolvedValue(receiptFixture());
    render(<CreateCanvasDraft context={workContext} onCreate={onCreate} />);

    await user.type(screen.getByTestId("title-input"), "Code canvas");
    await user.click(screen.getByTestId("create-button"));

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalled();
    });
    const request = (onCreate.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(request.intent).toBe("blank");
    expect(request.mode).toBe("work");
  });

  it("does not fabricate any provenance fields", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn().mockResolvedValue(receiptFixture());
    render(<CreateCanvasDraft context={chatContext} onCreate={onCreate} />);

    await user.click(screen.getByTestId("create-button"));

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalled();
    });
    const request = (onCreate.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(typeof request.requestId).toBe("string");
    expect((request.requestId as string).length).toBeGreaterThan(0);
  });
});

describe("Start a Canvas from a recipe", () => {
  const recipes = [
    {
      id: "implementation-plan",
      title: "Implementation plan",
      summary: "Goal, phased tasks with status, risks, and what done means.",
      whenToUse: "When someone asks to write a plan.",
      skeleton: [
        { kind: "heading", role: "Goal" },
        { kind: "plan", role: "Phases and tasks." },
      ],
    },
    {
      id: "field-notes",
      title: "Field notes",
      whenToUse: "When a skill offers field notes.",
      skeleton: [{ kind: "rich-text", role: "The notes." }],
    },
  ];

  function createdReceipt(intent: "blank" | "template" = "template") {
    return {
      schemaVersion: 1,
      kind: "canvas-create-receipt",
      receiptId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      canvasId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      versionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      intent,
      originThreadId: threadId,
      scope: {
        hostId: "local",
        mode: "chat",
        workspace: { kind: "chat-virtual", projectId: null },
      },
      title: "Implementation plan",
      effectiveAuthority: chatContext.requestedAuthority,
      outcome: "ready",
      createdAt: "2026-08-01T21:00:00.000Z",
    };
  }

  function recipeClient() {
    return {
      recipes: vi.fn().mockResolvedValue({ recipes }),
      create: vi.fn().mockResolvedValue({
        kind: "accepted",
        receipt: createdReceipt(),
        card: referenceCardFixture(),
      }),
    };
  }

  it("offers the starting points in groups, and choosing a group chooses its first one", async () => {
    const user = userEvent.setup();
    const client = recipeClient();
    render(<CanvasCreatePanel client={client as unknown as CanvasClient} context={chatContext} />);

    const groups = await screen.findByRole("tablist", { name: "Template groups" });
    // A recipe the renderer does not know, such as a skill's, has a group of its own.
    expect(
      within(groups)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Documents", "Engineering", "Slides and data", "From skills"]);
    const blank = screen.getByRole("radio", { name: "Blank" });
    expect(blank).toHaveAttribute("aria-checked", "true");
    expect(blank).toHaveAccessibleDescription("An empty Canvas with its title.");
    // Only the open group's options can be reached.
    expect(screen.queryByRole("radio", { name: "Implementation plan" })).toBeNull();

    within(groups).getByRole("tab", { name: "Documents" }).focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("tab", { name: "Engineering" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const plan = screen.getByRole("radio", { name: "Implementation plan" });
    expect(plan).toHaveAttribute("aria-checked", "true");
    expect(plan).toHaveAccessibleDescription(
      "Goal, phased tasks with status, risks, and what done means.",
    );
    expect(plan.tabIndex).toBe(0);
    expect(screen.queryByRole("radio", { name: "Blank" })).toBeNull();

    await user.click(screen.getByRole("tab", { name: "From skills" }));
    // A contributed recipe without a summary still says when it fits.
    expect(screen.getByRole("radio", { name: "Field notes" })).toHaveAccessibleDescription(
      "When a skill offers field notes.",
    );
    expect(screen.getByRole("radio", { name: "Field notes" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("opens a quick start as the host's own template, named for its kind until titled", async () => {
    const user = userEvent.setup();
    const client = recipeClient();
    client.recipes.mockResolvedValue({ recipes: [] });
    render(<CanvasCreatePanel client={client as unknown as CanvasClient} context={chatContext} />);

    // The quick starts are offered even where the host offers no recipe.
    await user.click(await screen.findByRole("tab", { name: "Slides and data" }));
    expect(screen.getByRole("radio", { name: "New presentation" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(screen.getByRole("radio", { name: "New sheet" }));
    expect(screen.getByRole("radio", { name: "New sheet" })).toHaveAccessibleDescription(
      "An empty grid for numbers and formulas.",
    );
    expect(screen.queryByTestId("prompt-input")).toBeNull();
    expect(screen.getByTestId("title-input")).toHaveAttribute("placeholder", "Untitled sheet");
    await user.click(screen.getByRole("button", { name: "Create Canvas" }));

    await waitFor(() => expect(client.create).toHaveBeenCalledOnce());
    const request = client.create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(request).toMatchObject({
      intent: "template",
      templateId: "quick-start-sheet",
      title: "Untitled sheet",
    });
    expect(request).not.toHaveProperty("prompt");
  });

  it("starts the recipe's skeleton without asking anyone when no thread is attached", async () => {
    const user = userEvent.setup();
    const client = recipeClient();
    render(<CanvasCreatePanel client={client as unknown as CanvasClient} context={chatContext} />);

    await user.click(await screen.findByRole("tab", { name: "Engineering" }));
    expect(screen.getByRole("radio", { name: "Implementation plan" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.queryByRole("checkbox", { name: /fill it in/i })).toBeNull();
    expect(screen.queryByTestId("prompt-input")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Create Canvas" }));

    await waitFor(() => expect(client.create).toHaveBeenCalledOnce());
    const request = client.create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(request).toMatchObject({
      intent: "template",
      templateId: "implementation-plan",
      title: "Implementation plan",
      requestedAuthority: chatContext.requestedAuthority,
    });
    expect(request).not.toHaveProperty("prompt");
  });

  it("asks the attached thread's agent to fill the new Canvas, after it exists", async () => {
    const user = userEvent.setup();
    const client = recipeClient();
    const order: string[] = [];
    client.create.mockImplementation(async () => {
      order.push("create");
      return { kind: "accepted", receipt: createdReceipt(), card: referenceCardFixture() };
    });
    const onAskAgentToFill = vi.fn(async () => {
      order.push("fill");
      return true;
    });
    render(
      <CanvasCreatePanel
        client={client as unknown as CanvasClient}
        context={chatContext}
        onAskAgentToFill={onAskAgentToFill}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Engineering" }));
    expect(screen.getByRole("radio", { name: "Implementation plan" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(
      screen.getByRole("checkbox", { name: "Ask this thread's agent to fill it in" }),
    ).toBeChecked();
    await user.type(screen.getByLabelText("What should it cover?"), "The sync rewrite");
    await user.click(screen.getByRole("button", { name: "Create and ask agent" }));

    await waitFor(() => expect(onAskAgentToFill).toHaveBeenCalledOnce());
    expect(order).toEqual(["create", "fill"]);
    expect(onAskAgentToFill).toHaveBeenCalledWith({
      receipt: expect.objectContaining({ canvasId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }),
      recipe: expect.objectContaining({ id: "implementation-plan" }),
      notes: "The sync rewrite",
    });
  });

  it("creates only the skeleton when the person unticks the fill-in", async () => {
    const user = userEvent.setup();
    const client = recipeClient();
    const onAskAgentToFill = vi.fn(async () => true);
    render(
      <CanvasCreatePanel
        client={client as unknown as CanvasClient}
        context={chatContext}
        onAskAgentToFill={onAskAgentToFill}
      />,
    );
    await user.click(await screen.findByRole("tab", { name: "Engineering" }));
    expect(screen.getByRole("radio", { name: "Implementation plan" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(
      screen.getByRole("checkbox", { name: "Ask this thread's agent to fill it in" }),
    );
    await user.click(screen.getByRole("button", { name: "Create Canvas" }));
    await waitFor(() => expect(client.create).toHaveBeenCalledOnce());
    expect(onAskAgentToFill).not.toHaveBeenCalled();
  });

  const template = {
    templateId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    title: "Board update",
    savedAt: "2026-12-01T10:00:00.000Z",
    blockCount: 7,
    lookName: "Stage",
    omitted: [{ blockId: "photo", what: "project-file", label: "Team photo" }],
  };

  function libraryClient() {
    const library = (templates: ReadonlyArray<typeof template>) => ({
      kind: "canvas-library",
      library: { looks: [], templates },
    });
    return {
      ...recipeClient(),
      library: vi.fn().mockResolvedValue(library([template])),
      changeLibrary: vi.fn().mockResolvedValue(library([])),
    };
  }

  it("starts a Canvas from one of the person's own templates", async () => {
    const user = userEvent.setup();
    const client = libraryClient();
    render(
      <CanvasCreatePanel
        client={client as unknown as CanvasClient}
        context={chatContext}
        onAskAgentToFill={vi.fn(async () => true)}
      />,
    );
    await user.click(await screen.findByRole("tab", { name: "Your templates" }));
    const board = screen.getByRole("radio", { name: "Board update" });
    expect(board).toHaveAttribute("aria-checked", "true");
    expect(board).toHaveAccessibleDescription("7 blocks, in Stage");
    expect(screen.getByText(/A note marks each picture/)).toBeInTheDocument();
    // A template brings its own content; nobody is asked to fill it.
    expect(screen.queryByRole("checkbox", { name: /fill it in/i })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Create Canvas" }));
    await waitFor(() => expect(client.create).toHaveBeenCalledOnce());
    const request = client.create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(request).toMatchObject({
      intent: "blank",
      libraryTemplateId: template.templateId,
      title: "Board update",
    });
    expect(request).not.toHaveProperty("templateId");
    expect(request).not.toHaveProperty("prompt");
  });

  it("starts a Canvas from a template a skill offers, by its id alone", async () => {
    const user = userEvent.setup();
    const offered = {
      templateId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      skill: "Brand kit",
      title: "Launch brief",
      summary: "A one-page launch brief in the brand's look.",
      blockCount: 4,
      lookName: "Harbor",
      omitted: [],
    };
    const client = {
      ...recipeClient(),
      library: vi.fn().mockResolvedValue({
        kind: "canvas-library",
        library: { looks: [], templates: [], contributed: { looks: [], templates: [offered] } },
      }),
      changeLibrary: vi.fn(),
    };
    render(<CanvasCreatePanel client={client as unknown as CanvasClient} context={chatContext} />);
    await user.click(await screen.findByRole("tab", { name: "From skills" }));
    const brief = await screen.findByRole("radio", { name: "Launch brief" });
    expect(brief).toHaveAccessibleDescription(
      "From Brand kit: A one-page launch brief in the brand's look.",
    );
    await user.click(brief);
    expect(
      screen.getByText("Opens with the Brand kit skill's 4 blocks, in Harbor."),
    ).toBeInTheDocument();
    // Nothing to take out: the template leaves with its skill.
    expect(screen.queryByRole("button", { name: /Remove from your templates/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Create Canvas" }));
    await waitFor(() => expect(client.create).toHaveBeenCalledOnce());
    const request = client.create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(request).toMatchObject({
      intent: "blank",
      libraryTemplateId: offered.templateId,
      title: "Launch brief",
    });
    expect(request).not.toHaveProperty("templateId");
    expect(client.changeLibrary).not.toHaveBeenCalled();
  });

  it("hands New template… to the generator, stepping its own dialog aside", async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    const onCancel = vi.fn();
    render(
      <CanvasGeneratorContext value={{ open }}>
        <CanvasCreatePanel
          client={recipeClient() as unknown as CanvasClient}
          context={chatContext}
          onCancel={onCancel}
        />
      </CanvasGeneratorContext>,
    );
    await user.click(await screen.findByRole("button", { name: "New template…" }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith("deck");
  });

  it("takes a template out of the person's library", async () => {
    const user = userEvent.setup();
    const client = libraryClient();
    render(<CanvasCreatePanel client={client as unknown as CanvasClient} context={chatContext} />);
    await user.click(await screen.findByRole("tab", { name: "Your templates" }));
    await user.click(screen.getByRole("button", { name: "Remove from your templates" }));
    expect(client.changeLibrary).toHaveBeenCalledWith({
      kind: "remove-template",
      templateId: template.templateId,
    });
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Your templates" })).toBeNull());
    expect(screen.getByRole("radio", { name: "Blank" })).toHaveAttribute("aria-checked", "true");
  });
});

describe("Import HTML on the Create Canvas panel", () => {
  const imported = {
    kind: "imported" as const,
    receipt: {} as never,
    card: referenceCardFixture({ title: "habit-tracker" }),
    frame: "running" as const,
    dropped: [
      { kind: "script-file" as const, count: 1, examples: ["https://cdn.tailwindcss.com"] },
      {
        kind: "file" as const,
        count: 4,
        examples: ["https://images.test/a.png", "https://images.test/b.png"],
      },
    ],
    kitLibraries: ["D3"],
  };

  it("sends a chosen file to the host in the thread's scope and says what was taken out", async () => {
    const user = userEvent.setup();
    const importHtml = vi.fn().mockResolvedValue(imported);
    const onImported = vi.fn();
    const client = { create: vi.fn(), importHtml } as unknown as CanvasClient;
    render(<CanvasCreatePanel client={client} context={chatContext} onImported={onImported} />);

    await user.click(screen.getByRole("button", { name: "Import HTML…" }));
    const page = '<!doctype html><title>Tracker</title><button onclick="add()">Add</button>';
    await user.upload(
      screen.getByLabelText("HTML file"),
      new File([page], "habit-tracker.html", { type: "text/html" }),
    );
    await user.click(screen.getByRole("button", { name: "Import" }));

    await waitFor(() => expect(onImported).toHaveBeenCalledWith(imported));
    expect(importHtml).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "canvas-html-import",
        source: "file",
        fileName: "habit-tracker.html",
        html: page,
        mode: "chat",
        workspace: chatContext.workspace,
        originThreadId: threadId,
      }),
    );
    expect(importHtml.mock.calls[0]?.[0]).not.toHaveProperty("title");
    const result = screen.getByTestId("canvas-import-html-result");
    expect(within(result).getByText("“habit-tracker” is ready")).toBeInTheDocument();
    expect(
      within(result).getByText(/runs its own script, contained like any Canvas prototype/),
    ).toBeInTheDocument();
    const dropped = within(result).getByTestId("canvas-import-html-dropped");
    expect(dropped).toHaveTextContent("1 script file");
    expect(dropped).toHaveTextContent("https://cdn.tailwindcss.com");
    expect(dropped).toHaveTextContent("4 images, fonts, or media files");
    expect(dropped).toHaveTextContent("https://images.test/a.png, https://images.test/b.png, …");
    // A file that was a library of the kit is not missing: the page uses the kit's copy.
    expect(within(result).getByTestId("canvas-import-html-kit")).toHaveTextContent(
      "It uses D3 from Octant's library kit, not the copy the page loaded.",
    );
  });

  it("names every kit library a page used in place of its own copies", async () => {
    const user = userEvent.setup();
    const importHtml = vi.fn().mockResolvedValue({ ...imported, kitLibraries: ["D3", "React"] });
    const client = { create: vi.fn(), importHtml } as unknown as CanvasClient;
    render(<CanvasCreatePanel client={client} context={chatContext} />);

    await user.click(screen.getByRole("button", { name: "Import HTML…" }));
    await user.upload(
      screen.getByLabelText("HTML file"),
      new File(["<!doctype html><title>Chart</title>"], "chart.html", { type: "text/html" }),
    );
    await user.click(screen.getByRole("button", { name: "Import" }));

    expect(await screen.findByTestId("canvas-import-html-kit")).toHaveTextContent(
      "It uses D3 and React from Octant's library kit, not the copies the page loaded.",
    );
  });

  it("imports pasted markup and shows the host's refusal without reporting a Canvas", async () => {
    const user = userEvent.setup();
    const importHtml = vi.fn().mockResolvedValue({
      kind: "refused",
      reason: "unparseable",
      message: "A tag in this page never ends.",
    });
    const onImported = vi.fn();
    const client = { create: vi.fn(), importHtml } as unknown as CanvasClient;
    render(<CanvasCreatePanel client={client} context={chatContext} onImported={onImported} />);

    await user.click(screen.getByRole("button", { name: "Import HTML…" }));
    await user.click(screen.getByRole("button", { name: "Paste" }));
    const pasted = screen.getByLabelText("Page HTML");
    fireEvent.change(pasted, { target: { value: '<div class="open' } });
    await user.type(screen.getByLabelText("Title (optional)"), "Draft");
    await user.click(screen.getByRole("button", { name: "Import" }));

    expect(await screen.findByTestId("canvas-import-html-problem")).toHaveTextContent(
      "A tag in this page never ends.",
    );
    expect(importHtml).toHaveBeenCalledWith(
      expect.objectContaining({ source: "paste", html: '<div class="open', title: "Draft" }),
    );
    expect(importHtml.mock.calls[0]?.[0]).not.toHaveProperty("fileName");
    expect(onImported).not.toHaveBeenCalled();
  });

  it("refuses a file past the import bound without sending it", async () => {
    const user = userEvent.setup();
    const importHtml = vi.fn();
    const client = { create: vi.fn(), importHtml } as unknown as CanvasClient;
    render(<CanvasCreatePanel client={client} context={chatContext} />);

    await user.click(screen.getByRole("button", { name: "Import HTML…" }));
    await user.upload(
      screen.getByLabelText("HTML file"),
      new File(["x".repeat(300_000)], "huge.html", { type: "text/html" }),
    );
    await user.click(screen.getByRole("button", { name: "Import" }));

    expect(await screen.findByTestId("canvas-import-html-problem")).toHaveTextContent(
      "larger than 256 KB",
    );
    expect(importHtml).not.toHaveBeenCalled();
  });

  it("offers no import on a host without the import route", () => {
    const client = { create: vi.fn() } as unknown as CanvasClient;
    render(<CanvasCreatePanel client={client} context={chatContext} />);
    expect(screen.queryByRole("button", { name: "Import HTML…" })).not.toBeInTheDocument();
  });
});

describe("Canvas create panel and card list", () => {
  it("surfaces a typed create denial", async () => {
    const user = userEvent.setup();
    const client = {
      create: vi.fn().mockResolvedValue({
        kind: "denied",
        denialCode: "unauthorized",
        message: "Canvas creation is not authorized.",
      }),
    } as unknown as CanvasClient;
    render(<CanvasCreatePanel client={client} context={chatContext} />);
    await user.click(screen.getByTestId("create-button"));
    await waitFor(() => {
      expect(screen.getByTestId("canvas-create-panel-denial")).toHaveTextContent(
        "Canvas creation is not authorized.",
      );
    });
  });

  it("offers a paired browser, which has no plain create, the HTML import alone", () => {
    const client = { importHtml: vi.fn() } as unknown as CanvasClient;
    render(<CanvasCreatePanel client={client} context={chatContext} />);
    expect(screen.getByRole("button", { name: "Import HTML…" })).toBeInTheDocument();
    expect(screen.queryByTestId("create-button")).toBeNull();
  });

  it("offers nothing to a client with neither a create nor an import", () => {
    const { container } = render(
      <CanvasCreatePanel client={{} as CanvasClient} context={chatContext} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("loads and renders durable thread cards", async () => {
    const card = referenceCardFixture();
    const client = {
      threadReferenceCards: vi.fn().mockResolvedValue({
        mode: "chat",
        threadId,
        projectId: null,
        cards: [card],
      }),
    } as unknown as CanvasClient;
    function ThreadCards() {
      const loaded = useThreadCanvasCards({
        client,
        mode: "chat",
        projectId: null,
        threadId: threadId as never,
      });
      return <CanvasThreadReferenceCardList cards={loaded.cards} error={loaded.error} />;
    }
    render(<ThreadCards />);
    await waitFor(() => {
      expect(screen.getByTestId("canvas-card-title")).toHaveTextContent("Canvas card");
    });
    expect(client.threadReferenceCards).toHaveBeenCalledWith({
      mode: "chat",
      threadId,
      projectId: null,
    });
  });

  it("drops the previous thread's Canvases as soon as another thread opens", async () => {
    const otherThread = "33333333-3333-4333-8333-333333333333";
    const threadReferenceCards = vi
      .fn()
      .mockResolvedValueOnce({
        mode: "chat",
        threadId,
        projectId: null,
        cards: [referenceCardFixture()],
      })
      // The other thread's read never settles, so only the reset can clear the list.
      .mockReturnValueOnce(new Promise(() => undefined));
    const client = { threadReferenceCards } as unknown as CanvasClient;
    function ThreadCards(props: { readonly threadId: string }) {
      const loaded = useThreadCanvasCards({
        client,
        mode: "chat",
        projectId: null,
        threadId: props.threadId as never,
      });
      return <CanvasThreadReferenceCardList cards={loaded.cards} error={loaded.error} />;
    }
    const view = render(<ThreadCards threadId={threadId} />);
    await screen.findByTestId("canvas-card-title");

    view.rerender(<ThreadCards threadId={otherThread} />);
    expect(screen.queryByTestId("canvas-card-title")).not.toBeInTheDocument();
  });

  it("keeps the thread's Canvases on screen while its project resolves", async () => {
    const threadReferenceCards = vi
      .fn()
      .mockResolvedValueOnce({
        mode: "work",
        threadId,
        projectId: null,
        cards: [referenceCardFixture()],
      })
      // The re-read for the resolved project never settles, so only a reset could clear the row.
      .mockReturnValueOnce(new Promise(() => undefined));
    const client = { threadReferenceCards } as unknown as CanvasClient;
    function ThreadCards(props: { readonly projectId: string | null }) {
      const loaded = useThreadCanvasCards({
        client,
        mode: "work",
        projectId: props.projectId as never,
        threadId: threadId as never,
      });
      return <CanvasThreadReferenceCardList cards={loaded.cards} error={loaded.error} />;
    }
    const view = render(<ThreadCards projectId={null} />);
    await screen.findByTestId("canvas-card-title");

    view.rerender(<ThreadCards projectId="44444444-4444-4444-8444-444444444444" />);
    expect(screen.getByTestId("canvas-card-title")).toBeInTheDocument();
  });
  describe("a Canvas drawn inside its thread", () => {
    const definition = {
      schemaVersion: 4,
      title: "Weekly signups",
      provenance: {
        mode: "chat",
        hostId: "local",
        projectId,
        threadId,
        actor: { kind: "agent", actorId: "99999999-9999-4999-8999-999999999999" },
        providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        modelId: "octant-test-model",
        createdAt: "2026-08-01T21:00:00.000Z",
      },
      sourceManifest: [],
      presentation: "inline",
      blocks: [
        {
          blockId: "signups",
          schemaVersion: 1,
          kind: "metric",
          label: "Signups this week",
          value: 1284,
        },
      ],
    };
    const inlineCard = () =>
      referenceCardFixture({
        title: "Weekly signups",
        presentation: "inline",
        canvasCreatedAt: "2026-08-01T21:00:00.000Z",
      }) as never;
    const clientWith = () =>
      ({
        get: vi.fn().mockResolvedValue({
          kind: "ready",
          version: {
            schemaVersion: 4,
            canvasId: "20000000-0000-4000-8000-000000000002",
            versionId: "20000000-0000-4000-8000-000000000003",
            sequence: 1,
            definition,
            createdBy: definition.provenance.actor,
            createdAt: "2026-08-01T21:00:00.000Z",
          },
        }),
      }) as unknown as CanvasClient;

    it("draws the Canvas's blocks in the conversation and opens the same Canvas in the sidebar", async () => {
      const user = userEvent.setup();
      const onOpen = vi.fn();
      const client = clientWith();
      render(<InlineThreadCanvas card={inlineCard()} client={client} onOpen={onOpen} />);

      expect(
        await screen.findByText("Signups this week", {}, { timeout: 5000 }),
      ).toBeInTheDocument();
      expect(client.get).toHaveBeenCalledWith("20000000-0000-4000-8000-000000000002");
      // The frame names the Canvas once; the document inside does not repeat it as a page title.
      expect(screen.queryByRole("heading", { level: 1 })).toBeNull();

      await user.click(screen.getByRole("button", { name: "Open in sidebar" }));
      expect(onOpen).toHaveBeenCalledWith(
        expect.objectContaining({ canvasId: "20000000-0000-4000-8000-000000000002" }),
      );
    });

    it("offers a Canvas taller than its frame in the sidebar under a name apart from the header's", async () => {
      const user = userEvent.setup();
      localStorage.clear();
      const onOpen = vi.fn();
      const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(2000);
      try {
        render(<InlineThreadCanvas card={inlineCard()} client={clientWith()} onOpen={onOpen} />);
        await screen.findByRole("button", { name: "Show the whole Canvas" });

        // The header's icon keeps its own name; the offer under the fade names the Canvas.
        expect(screen.getAllByRole("button", { name: "Open in sidebar" })).toHaveLength(1);
        await user.click(screen.getByRole("button", { name: "Open in sidebar: Weekly signups" }));
        expect(onOpen).toHaveBeenCalledWith(
          expect.objectContaining({ canvasId: "20000000-0000-4000-8000-000000000002" }),
        );
      } finally {
        tall.mockRestore();
        localStorage.clear();
      }
    });

    it("folds to a card on request and stays folded when the thread is opened again", async () => {
      const user = userEvent.setup();
      localStorage.clear();
      const first = render(<InlineThreadCanvas card={inlineCard()} client={clientWith()} />);
      await screen.findByText("Signups this week");
      // The header keeps its size action; showing as a card and restore wait in "…".
      const header = screen.getByTestId("thread-canvas").querySelector("header");
      expect(
        [...(header?.querySelectorAll("button") ?? [])].map((button) =>
          button.getAttribute("aria-label"),
        ),
      ).toEqual(["Expand in thread", "More Canvas actions"]);

      await user.click(screen.getByRole("button", { name: "More Canvas actions" }));
      await user.click(await screen.findByRole("menuitem", { name: "Show as card" }));
      expect(screen.queryByText("Signups this week")).toBeNull();
      first.unmount();

      const client = clientWith();
      render(<InlineThreadCanvas card={inlineCard()} client={client} />);
      expect(screen.getByRole("button", { name: "Show in thread" })).toBeInTheDocument();
      expect(client.get).not.toHaveBeenCalled();
      localStorage.clear();
    });

    // A long document with a board the agent placed in the sidebar, so the
    // thread first shows it as a row.
    const longDefinition = {
      ...definition,
      title: "Launch review",
      presentation: "sidebar",
      blocks: [
        {
          blockId: "flow",
          schemaVersion: 1,
          kind: "diagram",
          nodes: [
            { nodeId: "draft", label: "Draft" },
            { nodeId: "ship", label: "Ship" },
          ],
          edges: [{ edgeId: "next", source: "draft", target: "ship" }],
        },
        ...Array.from({ length: 39 }, (_unused, index) => ({
          blockId: `finding-${String(index)}`,
          schemaVersion: 1,
          kind: "rich-text",
          text: `Finding ${String(index + 1)}`,
        })),
      ],
    };
    const rowCard = () =>
      referenceCardFixture({ title: "Launch review", canvasCreatedAt: "2026-08-01T21:00:00.000Z" });
    // Only a read: any write the thread attempted would fail on this client.
    const readOnlyClient = () =>
      ({
        get: vi.fn().mockResolvedValue({
          kind: "ready",
          version: {
            schemaVersion: 4,
            canvasId: "20000000-0000-4000-8000-000000000002",
            versionId: "20000000-0000-4000-8000-000000000003",
            sequence: 1,
            definition: longDefinition,
            createdBy: definition.provenance.actor,
            createdAt: "2026-08-01T21:00:00.000Z",
          },
        }),
      }) as unknown as CanvasClient;

    it("expands a Canvas shown as a row in place, board and all, without a way to change it", async () => {
      const user = userEvent.setup();
      localStorage.clear();
      const onOpen = vi.fn();
      render(
        <ThreadCanvases
          cards={[rowCard()]}
          client={readOnlyClient()}
          onOpen={onOpen}
          openLabel="Open Canvas"
        />,
      );

      await user.click(await screen.findByRole("button", { name: "Expand in thread" }));
      expect(await screen.findByText("Finding 39")).toBeInTheDocument();
      const board = screen.getByRole("group", { name: "Board" });
      // No layout runtime reaches the thread, so a drag can never journal a version.
      expect(board).toHaveAttribute("data-editable", "false");
      expect(onOpen).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Open Canvas" }));
      expect(onOpen).toHaveBeenCalledTimes(1);
      await user.click(screen.getByRole("button", { name: "Show as card" }));
      expect(screen.queryByRole("region", { name: "Launch review content" })).toBeNull();
      expect(screen.getByTestId("canvas-card-title")).toHaveTextContent("Launch review");
      localStorage.clear();
    });

    it("runs a prototype expanded in its thread when the person presses Run, and keeps it running while they use the frame", async () => {
      const user = userEvent.setup();
      localStorage.clear();
      const prototype = {
        blockId: "cart",
        schemaVersion: 18,
        kind: "design",
        title: "Cart",
        size: "phone",
        runsScript: true,
        frames: [{ frameId: "cart", title: "Cart", html: '<button onclick="add()">Add</button>' }],
      };
      const runDesign = vi.fn(async () => ({
        kind: "ready" as const,
        url: "http://127.0.0.1:13773/api/canvas/design-page?ticket=t",
      }));
      const client = {
        get: vi.fn().mockResolvedValue({
          kind: "ready",
          version: {
            schemaVersion: 18,
            canvasId: "20000000-0000-4000-8000-000000000002",
            versionId: "20000000-0000-4000-8000-000000000003",
            sequence: 1,
            definition: { ...definition, schemaVersion: 18, blocks: [prototype] },
            createdBy: definition.provenance.actor,
            createdAt: "2026-08-01T21:00:00.000Z",
          },
        }),
        runDesign,
      } as unknown as CanvasClient;
      // A design that runs script is always a row first; the person expands it.
      const view = render(<ThreadCanvases cards={[rowCard()]} client={client} />);
      await user.click(await screen.findByRole("button", { name: "Expand in thread" }));

      // In the thread a prototype waits for the person.
      expect(screen.queryByTitle("Cart, running prototype")).toBeNull();
      expect(runDesign).not.toHaveBeenCalled();
      await user.click(await screen.findByRole("button", { name: "Run" }));
      const frame = await screen.findByTitle("Cart, running prototype");
      expect(frame).toHaveAttribute("sandbox", "allow-scripts");

      // The thread redraws around the frame all the time: a new turn, a
      // scroll, a focus. The Canvas is the same version, so the prototype
      // keeps running with its state instead of going back to Run.
      view.rerender(<ThreadCanvases cards={[rowCard()]} client={client} />);
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByTitle("Cart, running prototype")).toBe(frame);
      expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
      expect(runDesign).toHaveBeenCalledTimes(1);
      localStorage.clear();
    });

    it("keeps keyboard focus on the Canvas when a row is expanded in place", async () => {
      const user = userEvent.setup();
      localStorage.clear();
      render(<ThreadCanvases cards={[rowCard()]} client={readOnlyClient()} />);
      const expand = await screen.findByRole("button", { name: "Expand in thread" });
      expand.focus();
      await user.keyboard("{Enter}");
      await screen.findByRole("region", { name: "Launch review content" });
      // The row and its button are gone; focus moves to the frame's own control
      // instead of falling back to the page.
      expect(screen.getByRole("button", { name: "Show as card" })).toHaveFocus();
      localStorage.clear();
    });

    it("leaves the wheel with the thread until the person focuses the expanded Canvas", async () => {
      const user = userEvent.setup();
      localStorage.clear();
      render(<ThreadCanvases cards={[rowCard()]} client={readOnlyClient()} />);
      await user.click(await screen.findByRole("button", { name: "Expand in thread" }));
      const region = await screen.findByRole("region", { name: "Launch review content" });
      expect(region).toHaveAttribute("data-wheel", "thread");

      await user.click(screen.getByText("Finding 3"));
      expect(region).toHaveAttribute("data-wheel", "canvas");

      // Escape hands the wheel back and leaves focus on the frame's own control.
      await user.keyboard("{Escape}");
      expect(region).toHaveAttribute("data-wheel", "thread");
      expect(screen.getByRole("button", { name: "Show as card" })).toHaveFocus();
      localStorage.clear();
    });

    it("zooms an expanded board only on a ctrl or meta wheel", async () => {
      const user = userEvent.setup();
      localStorage.clear();
      render(<ThreadCanvases cards={[rowCard()]} client={readOnlyClient()} />);
      await user.click(await screen.findByRole("button", { name: "Expand in thread" }));
      const board = await screen.findByRole("group", { name: "Board" });
      const surface = board.querySelector("svg.canvas-board__svg");
      expect(surface).not.toBeNull();
      if (surface === null) return;

      // A plain wheel is left for the thread to scroll.
      expect(fireEvent.wheel(surface, { deltaY: -100 })).toBe(true);
      expect(within(board).getByText("100%")).toBeInTheDocument();
      // A zoom wheel is consumed: in Electron an unconsumed ctrl+wheel also
      // scrolls the thread, so the board would zoom and the thread jump at once.
      expect(fireEvent.wheel(surface, { deltaY: -100, ctrlKey: true })).toBe(false);
      expect(within(board).getByText("120%")).toBeInTheDocument();
      expect(fireEvent.wheel(surface, { deltaY: -100, metaKey: true })).toBe(false);
      expect(within(board).getByText("144%")).toBeInTheDocument();
      localStorage.clear();
    });

    it("lets the wheel chain to the thread while the expanded Canvas is unfocused", () => {
      // An unfocused body is overflow: hidden, which is still a scroll
      // container; Electron 43 (Chromium 150) stops the wheel at it when it
      // also carries overscroll-behavior: contain, so the thread never scrolls.
      const css = readFileSync(
        join(dirname(fileURLToPath(import.meta.url)), "../styles/canvas-inline.css"),
        "utf8",
      );
      const containing = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((rule) =>
        /overscroll-behavior[^:]*:\s*contain/.test(rule[2] ?? ""),
      );
      const bodyRules = containing.filter((match) =>
        (match[1] ?? "").includes("thread-canvas__body"),
      );
      // The focused Canvas still keeps its own scroll from chaining to the thread.
      expect(bodyRules.length).toBeGreaterThan(0);
      for (const rule of bodyRules) expect(rule[1]).toContain('[data-wheel="canvas"]');
    });

    it("never draws an expanded Canvas shorter than the one it expanded from", () => {
      // At the 600px minimum window height the viewport rule alone gives 376px,
      // which would clip a Canvas that fit in the 560px resting frame.
      const css = readFileSync(
        join(dirname(fileURLToPath(import.meta.url)), "../styles/canvas-inline.css"),
        "utf8",
      );
      const resting = /\.thread-canvas__body\s*\{[^}]*max-height:\s*(\d+)px/.exec(css)?.[1];
      const expanded =
        /data-shown-as="expanded"\]\s*\.thread-canvas__body\s*\{[^}]*max-height:\s*max\((\d+)px,/.exec(
          css,
        )?.[1];
      expect(resting).toBeDefined();
      expect(Number(expanded)).toBeGreaterThanOrEqual(Number(resting));
    });

    it("remembers an expanded Canvas, and folding it to a card ends the expansion", async () => {
      const user = userEvent.setup();
      localStorage.clear();
      const first = render(<InlineThreadCanvas card={inlineCard()} client={clientWith()} />);
      await screen.findByText("Signups this week");
      await user.click(screen.getByRole("button", { name: "Expand in thread" }));
      expect(screen.getByTestId("thread-canvas")).toHaveAttribute("data-shown-as", "expanded");
      first.unmount();

      const second = render(<InlineThreadCanvas card={inlineCard()} client={clientWith()} />);
      expect(screen.getByTestId("thread-canvas")).toHaveAttribute("data-shown-as", "expanded");
      await user.click(screen.getByRole("button", { name: "More Canvas actions" }));
      await user.click(await screen.findByRole("menuitem", { name: "Show as card" }));
      second.unmount();

      render(<InlineThreadCanvas card={inlineCard()} client={clientWith()} />);
      expect(screen.getByTestId("thread-canvas")).toHaveAttribute("data-shown-as", "card");
      localStorage.clear();
    });

    describe("visualizations the agent asked to show inline", () => {
      const clientShowing = (
        blocks: ReadonlyArray<unknown>,
        presentation: "inline" | "sidebar" = "inline",
      ) => {
        const runDesign = vi.fn(async () => ({
          kind: "ready" as const,
          url: "http://127.0.0.1:13773/api/canvas/design-page?ticket=t",
        }));
        const client = {
          get: vi.fn().mockResolvedValue({
            kind: "ready",
            version: {
              schemaVersion: CANVAS_SCHEMA_VERSION,
              canvasId: "20000000-0000-4000-8000-000000000002",
              versionId: "20000000-0000-4000-8000-000000000003",
              sequence: 1,
              definition: {
                ...definition,
                schemaVersion: CANVAS_SCHEMA_VERSION,
                presentation,
                blocks,
              },
              createdBy: definition.provenance.actor,
              createdAt: "2026-08-01T21:00:00.000Z",
            },
          }),
          runDesign,
        } as unknown as CanvasClient;
        return { client, runDesign };
      };
      const chart = {
        blockId: "signups-chart",
        schemaVersion: 1,
        kind: "chart",
        chartType: "bar",
        series: [
          {
            seriesId: "signups",
            label: "Signups",
            points: [
              { x: "Mon", y: 180 },
              { x: "Tue", y: 214 },
            ],
          },
        ],
      };
      const board = {
        blockId: "architecture",
        schemaVersion: 1,
        kind: "diagram",
        nodes: [
          { nodeId: "web", label: "Web" },
          { nodeId: "api", label: "API" },
        ],
        edges: [{ edgeId: "calls", source: "web", target: "api" }],
      };

      it("draws a chart in the conversation without expanding it", async () => {
        localStorage.clear();
        render(<ThreadCanvases cards={[inlineCard()]} client={clientShowing([chart]).client} />);
        expect(await screen.findByText("View chart data")).toBeInTheDocument();
        expect(screen.getByTestId("thread-canvas")).toHaveAttribute("data-shown-as", "inline");
        localStorage.clear();
      });

      it("draws a board in the conversation that can be looked at but not rearranged", async () => {
        localStorage.clear();
        render(<ThreadCanvases cards={[inlineCard()]} client={clientShowing([board]).client} />);
        const drawn = await screen.findByRole("group", { name: "Board" });
        expect(screen.getByTestId("thread-canvas")).toHaveAttribute("data-shown-as", "inline");
        // No layout runtime reaches the thread, so a drag can never journal a version.
        expect(drawn).toHaveAttribute("data-editable", "false");
        localStorage.clear();
      });

      it("draws a document that runs script in the conversation and waits for the person's Run", async () => {
        const user = userEvent.setup();
        localStorage.clear();
        const page = {
          blockId: "explorer",
          schemaVersion: 18,
          kind: "design",
          title: "Rate explorer",
          size: "document",
          theme: "none",
          runsScript: true,
          frames: [
            {
              frameId: "explorer",
              title: "Explorer",
              html: '<input type="range" oninput="draw(this.value)"><output>4%</output>',
            },
          ],
        };
        const { client, runDesign } = clientShowing([page]);
        render(<ThreadCanvases cards={[inlineCard()]} client={client} />);

        const run = await screen.findByRole("button", { name: "Run" });
        expect(screen.getByTestId("thread-canvas")).toHaveAttribute("data-shown-as", "inline");
        expect(runDesign).not.toHaveBeenCalled();
        expect(screen.queryByTitle("Rate explorer, running prototype")).toBeNull();

        await user.click(run);
        // The same frame the sidebar draws: scripts and nothing else.
        const frame = await screen.findByTitle("Rate explorer, running prototype");
        expect(frame).toHaveAttribute("sandbox", "allow-scripts");
        expect(runDesign).toHaveBeenCalledTimes(1);
        localStorage.clear();
      });

      it("runs an inline HTML visual immediately without a Run button, renders chromeless with a quiet footer, and folds cleanly to a card", async () => {
        const user = userEvent.setup();
        localStorage.clear();
        const visual = {
          blockId: "inline-visual",
          schemaVersion: 32,
          kind: "design",
          title: "Interface Audit",
          size: "document",
          theme: "workspace",
          runsScript: true,
          frames: [
            {
              frameId: "page",
              title: "Interface Audit",
              customSize: { width: 728, height: 480 },
              html: '<button onclick="flip()">Compare</button>',
            },
          ],
        };
        const { client, runDesign } = clientShowing([visual]);
        render(<ThreadCanvases cards={[inlineCard()]} client={client} />);

        const frame = await screen.findByTitle("Interface Audit, running prototype");
        expect(frame).toHaveAttribute("sandbox", "allow-scripts");
        expect(runDesign).toHaveBeenCalledTimes(1);
        expect(runDesign).toHaveBeenCalledWith(
          expect.objectContaining({
            blockId: "inline-visual",
            frameTheme: expect.objectContaining({
              scheme: expect.stringMatching(/^(light|dark)$/),
            }),
          }),
        );
        const container = screen.getByTestId("thread-canvas");
        expect(container).toHaveAttribute("data-visual", "true");
        expect(container).toHaveAttribute(
          "data-transcript-canvas",
          referenceCardFixture().canvasId,
        );
        expect(container.querySelector(".thread-canvas__header")).toBeNull();
        await user.click(screen.getByRole("button", { name: "Stop" }));
        expect(frame).not.toBeInTheDocument();
        await user.click(await screen.findByRole("button", { name: "Run again" }));
        expect(await screen.findByTitle("Interface Audit, running prototype")).not.toBe(frame);
        expect(runDesign).toHaveBeenCalledTimes(2);

        // Folding to a card collapses the visual into a compact header row.
        await user.click(screen.getByRole("button", { name: "Show as card" }));
        expect(screen.getByTestId("thread-canvas")).toHaveAttribute("data-shown-as", "card");
        expect(screen.queryByTitle("Interface Audit, running prototype")).toBeNull();
        localStorage.clear();
      });

      it("resolves declared workspace images inline for static inline HTML visuals", async () => {
        localStorage.clear();
        const staticVisual = {
          blockId: "inline-visual",
          schemaVersion: 32,
          kind: "design",
          title: "Before & After",
          size: "document",
          theme: "workspace",
          assets: [
            {
              assetId: "img-1",
              source: {
                kind: "generated-image",
                imageId: "44444444-4444-4444-8444-444444444444",
              },
            },
          ],
          frames: [
            {
              frameId: "page",
              title: "Before & After",
              html: '<img src="octant-asset:img-1" alt="Before">',
            },
          ],
        };
        const { client } = clientShowing([staticVisual]);
        const designAssets = vi.fn(
          async (input: Parameters<NonNullable<CanvasClient["designAssets"]>>[0]) => ({
            kind: "ready" as const,
            canvasId: input.canvasId,
            versionId: input.versionId as never,
            blockId: input.blockId as never,
            assets: [
              {
                assetId: "img-1" as never,
                status: "resolved" as const,
                mediaType: "image/png" as const,
                data: "iVBORw0KGgo=",
              },
            ],
          }),
        );
        render(<ThreadCanvases cards={[inlineCard()]} client={{ ...client, designAssets }} />);

        const frame = (await screen.findByTitle("Before & After, document")) as HTMLIFrameElement;
        await waitFor(() =>
          expect(frame.getAttribute("srcdoc")).toContain("data:image/png;base64,iVBORw0KGgo="),
        );
        expect(designAssets).toHaveBeenCalledWith(
          expect.objectContaining({ blockId: "inline-visual", marks: "recorded" }),
        );
        localStorage.clear();
      });

      it("shows a device-size design asked for inline as a read-only preview card that opens the sidebar", async () => {
        const user = userEvent.setup();
        localStorage.clear();
        const onOpen = vi.fn();
        const phone = {
          blockId: "checkout",
          schemaVersion: 18,
          kind: "design",
          title: "Checkout",
          size: "phone",
          frames: [{ frameId: "cart", title: "Cart", html: "<h1>Cart</h1>" }],
        };
        // The host lists it as a sidebar Canvas; its definition keeps the inline request.
        const sidebarCard = referenceCardFixture({
          title: "Checkout",
          presentation: "sidebar",
          canvasCreatedAt: "2026-08-01T21:00:00.000Z",
        });
        render(
          <ThreadCanvases
            cards={[sidebarCard]}
            client={clientShowing([phone]).client}
            onOpen={onOpen}
          />,
        );

        await waitFor(() =>
          expect(screen.getByTestId("canvas-card")).toHaveAttribute("data-shown-as", "preview"),
        );
        expect(screen.queryByTestId("thread-canvas")).toBeNull();
        // The miniature is a picture: nothing in it can take focus or a click.
        const preview = screen.getByTestId("canvas-card").querySelector(".canvas-ref__preview");
        expect(preview).toHaveAttribute("inert");
        expect(preview).toHaveAttribute("aria-hidden", "true");
        await user.click(screen.getByRole("button", { name: "Open Checkout" }));
        expect(onOpen).toHaveBeenCalledWith(
          expect.objectContaining({ canvasId: "20000000-0000-4000-8000-000000000002" }),
        );
        localStorage.clear();
      });

      it("keeps a Canvas the agent put in the sidebar as a row", async () => {
        localStorage.clear();
        const phone = {
          blockId: "checkout",
          schemaVersion: 18,
          kind: "design",
          title: "Checkout",
          size: "phone",
          frames: [{ frameId: "cart", title: "Cart", html: "<h1>Cart</h1>" }],
        };
        const { client } = clientShowing([phone], "sidebar");
        render(<ThreadCanvases cards={[rowCard()]} client={client} />);
        await waitFor(() => expect(client.get).toHaveBeenCalled());
        await act(async () => {
          await Promise.resolve();
        });
        expect(screen.getByTestId("canvas-card")).toHaveAttribute("data-shown-as", "row");
        localStorage.clear();
      });

      it("offers one-click Restore before this turn and previews conflicts before acknowledging", async () => {
        const user = userEvent.setup();
        const v1 = "30000000-0000-4000-8000-000000000001";
        const v2 = "30000000-0000-4000-8000-000000000002";
        const card = referenceCardFixture({
          versionId: v2,
          presentation: "sidebar",
        });
        const restoreVersion = vi
          .fn()
          .mockResolvedValueOnce({
            kind: "denied",
            denialCode: "restore-conflicts",
            message: "Restoring v1 will overwrite manual edits made in v2.",
            conflicts: [],
          })
          .mockResolvedValueOnce({
            kind: "accepted",
            sequence: 3,
          });
        const base = clientShowing(
          [
            {
              blockId: "checkout",
              schemaVersion: 18,
              kind: "design",
              title: "Checkout",
              size: "phone",
              frames: [{ frameId: "cart", title: "Cart", html: "<h1>Cart</h1>" }],
            },
          ],
          "sidebar",
        ).client;
        const client: CanvasClient = {
          ...base,
          history: vi.fn(async () => ({
            kind: "ready" as const,
            history: {
              canvasId: card.canvasId,
              currentVersionId: card.versionId,
              entries: [
                {
                  versionId: v1,
                  sequence: 1,
                  createdAt: "2026-08-01T20:00:00.000Z",
                  actor: { kind: "agent", actorId: "00000000-0000-4000-8000-000000000001" },
                },
                {
                  versionId: v2,
                  sequence: 2,
                  createdAt: "2026-08-01T21:00:00.000Z",
                  actor: { kind: "agent", actorId: "00000000-0000-4000-8000-000000000001" },
                },
              ],
            },
          })) as unknown as CanvasClient["history"],
          restoreVersion: restoreVersion as unknown as NonNullable<CanvasClient["restoreVersion"]>,
        };

        render(<ThreadCanvases cards={[card]} client={client} />);
        await user.click(await screen.findByTestId("canvas-card-restore"));
        expect(await screen.findByTestId("canvas-card-restore-conflict")).toHaveTextContent(
          "overwrite manual edits",
        );
        expect(restoreVersion).toHaveBeenCalledWith(
          expect.objectContaining({
            targetVersionId: v1,
            acknowledgeConflicts: false,
          }),
        );

        await user.click(screen.getByRole("button", { name: "Restore anyway" }));
        expect(await screen.findByTestId("canvas-card-restore-status")).toHaveTextContent(
          "Restored v1.",
        );
        expect(restoreVersion).toHaveBeenLastCalledWith(
          expect.objectContaining({
            targetVersionId: v1,
            acknowledgeConflicts: true,
          }),
        );
      });

      it("restores the baseline before a multi-revision agent turn even after a later manual edit", async () => {
        const user = userEvent.setup();
        const v1 = "22222222-2222-4222-8222-222222222201";
        const v2 = "22222222-2222-4222-8222-222222222202";
        const v3 = "22222222-2222-4222-8222-222222222203";
        const v4 = "22222222-2222-4222-8222-222222222204";
        const card = referenceCardFixture({
          versionId: v4,
          presentation: "sidebar",
        });
        const restoreVersion = vi.fn(async () => ({
          kind: "accepted" as const,
          canvasId: card.canvasId,
          versionId: "22222222-2222-4222-8222-222222222205",
          sequence: 5,
          restoredFromVersionId: v1,
          restoredFromSequence: 1,
        }));
        const base = clientShowing(
          [
            {
              blockId: "checkout",
              schemaVersion: 18,
              kind: "design",
              title: "Checkout",
              size: "phone",
              frames: [{ frameId: "cart", title: "Cart", html: "<h1>Cart</h1>" }],
            },
          ],
          "sidebar",
        ).client;
        const client: CanvasClient = {
          ...base,
          history: vi.fn(async () => ({
            kind: "ready" as const,
            history: {
              canvasId: card.canvasId,
              currentVersionId: v4,
              entries: [
                {
                  versionId: v1,
                  sequence: 1,
                  createdAt: "2026-08-01T20:00:00.000Z",
                  createdBy: { kind: "agent", actorId: "00000000-0000-4000-8000-000000000001" },
                },
                {
                  versionId: v2,
                  sequence: 2,
                  createdAt: "2026-08-01T20:01:00.000Z",
                  createdBy: { kind: "agent", actorId: "00000000-0000-4000-8000-000000000001" },
                  checkpoint: { kind: "agent-turn", turnId: "turn-multi" },
                },
                {
                  versionId: v3,
                  sequence: 3,
                  createdAt: "2026-08-01T20:02:00.000Z",
                  createdBy: { kind: "agent", actorId: "00000000-0000-4000-8000-000000000001" },
                  checkpoint: { kind: "agent-turn", turnId: "turn-multi" },
                },
                {
                  versionId: v4,
                  sequence: 4,
                  createdAt: "2026-08-01T20:03:00.000Z",
                  createdBy: {
                    kind: "local-user",
                    actorId: "00000000-0000-4000-8000-000000000002",
                  },
                  checkpoint: { kind: "manual-edit" },
                },
              ],
            },
          })) as unknown as CanvasClient["history"],
          restoreVersion: restoreVersion as unknown as NonNullable<CanvasClient["restoreVersion"]>,
        };

        render(<ThreadCanvases cards={[card]} client={client} />);
        await user.click(await screen.findByTestId("canvas-card-restore"));
        expect(await screen.findByTestId("canvas-card-restore-status")).toHaveTextContent(
          "Restored v1.",
        );
        expect(restoreVersion).toHaveBeenCalledWith(
          expect.objectContaining({
            targetVersionId: v1,
            expectedSequence: 4,
            scope: { kind: "agent-turn", turnId: "turn-multi" },
            acknowledgeConflicts: false,
          }),
        );
      });

      it("renders a map, read-only plan, and interactive compact choice inline and sends only to the owning thread", async () => {
        const user = userEvent.setup();
        localStorage.clear();
        const mapBlock = {
          blockId: "kyoto-map",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "map",
          title: "Two days in Kyoto",
          markers: [
            {
              markerId: "fushimi",
              label: "Fushimi Inari Taisha",
              lat: 34.9671,
              lng: 135.7727,
              order: 1,
            },
          ],
        };
        const planBlock = {
          blockId: "kyoto-plan",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "plan",
          title: "Weekend schedule",
          phases: [{ phaseId: "day-1", title: "Day 1" }],
          tasks: [
            {
              taskId: "t1",
              phaseId: "day-1",
              title: "Walk Fushimi Inari",
              status: "todo",
            },
          ],
        };
        const choiceBlock = {
          blockId: "kyoto-choice",
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "choice",
          prompt: "Next action",
          questions: [
            {
              id: "action",
              prompt: "Next action",
              selection: "single",
              options: [
                { id: "tea", label: "Add a tea ceremony" },
                { id: "book", label: "Book the route" },
              ],
            },
          ],
        };

        const mapTile = vi.fn(async () => ({
          kind: "unavailable" as const,
          reason: "offline",
        }));
        const client = {
          ...clientShowing([mapBlock, planBlock, choiceBlock]).client,
          mapTile,
        } as unknown as CanvasClient;

        const execute = vi.fn(async () => ({
          status: "accepted" as const,
          snapshot: {
            schemaVersion: 1,
            scope: { mode: "chat" as const, threadId },
            version: 1,
            entries: [],
          },
        }));
        const queueClient: ThreadMessageQueueClient = {
          read: vi.fn(async () => ({
            schemaVersion: 1,
            scope: { mode: "chat" as const, threadId },
            version: 0,
            entries: [],
          })) as unknown as ThreadMessageQueueClient["read"],
          execute: execute as unknown as ThreadMessageQueueClient["execute"],
        };

        // Foreign thread provenance keeps the inline choice read-only.
        const foreignView = render(
          <ThreadCanvases
            cards={[inlineCard()]}
            client={client}
            thread={{
              mode: "chat",
              threadId: "99999999-9999-4999-8999-999999999999",
              queueClient,
            }}
          />,
        );
        expect(await screen.findByTestId("canvas-map")).toBeInTheDocument();
        expect(screen.getByText("Walk Fushimi Inari")).toBeInTheDocument();
        expect(screen.queryByTestId("canvas-choice-send")).not.toBeInTheDocument();
        // Plan renders read-only inline (no Start action button).
        expect(screen.queryByRole("button", { name: /^Start\b/ })).not.toBeInTheDocument();
        expect(mapTile).not.toHaveBeenCalled();
        foreignView.unmount();

        // Owning thread enables interactive inline quick-reply choice send onto the thread queue.
        render(
          <ThreadCanvases
            cards={[inlineCard()]}
            client={client}
            thread={{ mode: "chat", threadId, queueClient }}
          />,
        );
        const send = await screen.findByTestId("canvas-choice-send");
        expect(send).toBeDisabled();
        await user.click(screen.getByTestId("canvas-choice-option-tea"));
        expect(execute).not.toHaveBeenCalled();
        await user.click(send);
        await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
        expect(execute).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: "enqueue",
            scope: { mode: "chat", threadId },
            payload: expect.objectContaining({
              prompt: expect.stringContaining("Add a tea ceremony"),
            }),
          }),
        );
        expect(await screen.findByTestId("canvas-choice-sent")).toHaveTextContent(
          "Add a tea ceremony",
        );
        localStorage.clear();
      });
    });
  });
});
