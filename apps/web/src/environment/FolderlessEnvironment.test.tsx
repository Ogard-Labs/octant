import {
  decodeFolderlessThreadBootstrap,
  decodeFolderlessThreadView,
  decodeProjectId,
  decodeWorkspaceTab,
  type ProjectSummary,
  type WorkspaceTab,
} from "@octant/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { FolderlessThreadController } from "../folderless/useFolderlessThreadController";
import { FolderlessEnvironment } from "./FolderlessEnvironment";

const now = "2026-07-28T16:00:00.000Z";
const projectId = decodeProjectId("00000000-0000-4000-8000-000000000901");
const threadId = "00000000-0000-4000-8000-000000000701";
const providerId = "00000000-0000-4000-8000-000000000902";
const tabA = chatTab("30000000-0000-4000-8000-00000000000a");
const tabB = chatTab("30000000-0000-4000-8000-00000000000b");

function chatTab(
  id: string,
): Extract<WorkspaceTab, { readonly kind: "thread"; readonly mode: "chat" }> {
  return decodeWorkspaceTab({
    kind: "thread",
    id,
    threadId,
    mode: "chat",
    title: "Release plan",
  }) as Extract<WorkspaceTab, { readonly kind: "thread"; readonly mode: "chat" }>;
}

function memoryProject(): ProjectSummary {
  return {
    id: projectId,
    type: "chat",
    name: "Planning",
    lifecycle: "active",
    pinned: true,
    rank: "0/1" as ProjectSummary["rank"],
    version: 1 as ProjectSummary["version"],
    createdAt: now as ProjectSummary["createdAt"],
    updatedAt: now as ProjectSummary["updatedAt"],
  } as ProjectSummary;
}

function controller(): FolderlessThreadController {
  const thread = {
    id: threadId,
    projectId,
    title: "Release plan",
    lifecycle: "active" as const,
    providerInstanceId: providerId,
    modelId: "model-a",
    researchEnabled: false,
    researchRouting: "automatic" as const,
    personalityInstructions: "Be concise.",
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
  const activeView = decodeFolderlessThreadView({
    thread,
    turns: [],
    lastSequence: 0,
    contents: [],
    attachments: [
      {
        id: "10000000-0000-4000-8000-000000000001",
        threadId,
        displayName: "brief.txt",
        mediaType: "text/plain",
        byteLength: 5,
        digest: "a".repeat(64),
        status: "finalized",
        createdAt: now,
      },
    ],
    citations: [],
    workItems: [],
    workListVersion: 0,
    followUpVersion: 0,
  });
  return {
    activeView,
    bootstrap: decodeFolderlessThreadBootstrap({
      settings: {
        defaultProviderInstanceId: providerId,
        defaultModelId: "model-a",
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be concise.",
        version: 1,
        updatedAt: now,
      },
      threads: [thread],
    }),
    errorMessage: undefined,
    execute: vi.fn(),
    navigation: [],
    pendingDraft: "",
    retry: vi.fn(),
    sendTurn: vi.fn(),
    setPendingDraft: vi.fn(),
    status: "ready",
    upload: vi.fn(),
    discard: vi.fn(),
  } as unknown as FolderlessThreadController;
}

/** The row that leads with this name. */
const rowOf = (name: string) => screen.getByText(name).closest(".environment-row");

describe("the text thread environment summary", () => {
  it("shows only the active tab view's Environment for two views of the same thread", async () => {
    const authoritative = controller();

    render(
      <>
        <FolderlessEnvironment
          controller={authoritative}
          environmentOpen
          projects={[memoryProject()]}
          tab={tabA}
        >
          <div>First view</div>
        </FolderlessEnvironment>
        <FolderlessEnvironment
          active={false}
          controller={authoritative}
          environmentOpen
          projects={[memoryProject()]}
          tab={tabB}
        >
          <div>Second view</div>
        </FolderlessEnvironment>
      </>,
    );

    expect(screen.queryByRole("button", { name: "Open Environment" })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getAllByRole("region", { name: "Environment details" })).toHaveLength(1),
    );
    expect(rowOf("Attachments")).toHaveTextContent(/^Attachments\s*1$/);
    // Project-scoped memory is the constant case and is left unsaid; only an
    // unfiled Chat, where memory is unavailable, gets a row.
    expect(screen.queryByText("Memory")).not.toBeInTheDocument();
    expect(screen.getByText("First view")).toBeVisible();
    expect(screen.getByText("Second view")).toBeVisible();
  });

  it("fails closed when the authoritative thread references an unresolved Project", async () => {
    render(
      <FolderlessEnvironment controller={controller()} environmentOpen projects={[]} tab={tabA}>
        <div />
      </FolderlessEnvironment>,
    );

    const environment = await screen.findByRole("region", { name: "Environment details" });
    expect(environment).toHaveAttribute("data-environment-status", "unavailable");
    expect(screen.getByText("Thread · Project unavailable")).toBeVisible();
    expect(screen.getByText("This thread's Project could not be found.")).toBeVisible();
    expect(screen.queryByText("Choose a Project first")).not.toBeInTheDocument();
    expect(screen.queryByText("Attachments")).not.toBeInTheDocument();
    expect(screen.queryByText("Git")).not.toBeInTheDocument();
    expect(screen.queryByText("Approvals")).not.toBeInTheDocument();
  });

  it("counts the whole thread's attachments when only its newest messages are loaded", async () => {
    const windowed = controller();
    const loaded = windowed.activeView!;
    const attachment = loaded.attachments[0]!;
    const whole = decodeFolderlessThreadView({
      ...loaded,
      attachments: [
        attachment,
        { ...attachment, id: "10000000-0000-4000-8000-000000000002", displayName: "older.txt" },
      ],
    });
    const readWholeThread = vi.fn(async () => whole);
    render(
      <FolderlessEnvironment
        controller={{
          ...windowed,
          readWholeThread,
          transcriptWindow: {
            threadKey: threadId,
            windowed: true,
            hasEarlier: true,
            offerEarlier: true,
            supersededTurnCount: 0,
            earlier: "idle",
            shownRun: 0,
          },
        }}
        environmentOpen
        projects={[memoryProject()]}
        tab={tabA}
      >
        <div />
      </FolderlessEnvironment>,
    );

    await waitFor(() => expect(rowOf("Attachments")).toHaveTextContent(/^Attachments\s*2$/));
    expect(readWholeThread).toHaveBeenCalledWith(loaded.thread.id);
  });

  const windowState = {
    threadKey: threadId,
    windowed: true,
    hasEarlier: true,
    offerEarlier: true,
    supersededTurnCount: 0,
    earlier: "idle" as const,
    shownRun: 0,
  };
  const turn = (index: number) => ({
    id: `40000000-0000-4000-8000-00000000000${String(index)}`,
    threadId,
    sequence: index + 1,
    userMessageRef: {
      contentId: `50000000-0000-4000-8000-00000000000${String(index)}`,
      digest: "a".repeat(64),
      byteLength: 1,
    },
    attachmentIds: [],
    attempts: [],
    createdAt: now,
  });

  it("does not read the whole thread again when an earlier page loads", async () => {
    const base = controller();
    const loaded = base.activeView!;
    const newestOnly = decodeFolderlessThreadView({ ...loaded, turns: [turn(2)] });
    const withEarlier = decodeFolderlessThreadView({ ...loaded, turns: [turn(1), turn(2)] });
    const readWholeThread = vi.fn(async () => withEarlier);
    const environment = (activeView: typeof loaded) => (
      <FolderlessEnvironment
        controller={{ ...base, activeView, readWholeThread, transcriptWindow: windowState }}
        environmentOpen
        projects={[memoryProject()]}
        tab={tabA}
      >
        <div />
      </FolderlessEnvironment>
    );
    const { rerender } = render(environment(newestOnly));
    await waitFor(() => expect(rowOf("Turns")).toHaveTextContent(/^Turns\s*2$/));

    rerender(environment(withEarlier));
    await waitFor(() => expect(rowOf("Turns")).toHaveTextContent(/^Turns\s*2$/));

    expect(readWholeThread).toHaveBeenCalledOnce();
  });

  it("says when the totals could not be read and reads them again on request", async () => {
    const base = controller();
    const readWholeThread = vi
      .fn<() => Promise<NonNullable<FolderlessThreadController["activeView"]>>>()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValue(base.activeView!);
    render(
      <FolderlessEnvironment
        controller={{ ...base, readWholeThread, transcriptWindow: windowState }}
        environmentOpen
        projects={[memoryProject()]}
        tab={tabA}
      >
        <div />
      </FolderlessEnvironment>,
    );

    expect(await screen.findByText(/totals could not be read/)).toBeVisible();
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(rowOf("Attachments")).toHaveTextContent(/^Attachments\s*1$/));
    expect(readWholeThread).toHaveBeenCalledTimes(2);
  });

  it("leaves out a count of none, keeps Counting and Unavailable, and never drops a Project named for a number", async () => {
    const base = controller();
    const zeroName = { ...memoryProject(), name: "0 Ventures" } as ProjectSummary;
    const first = render(
      <FolderlessEnvironment controller={base} environmentOpen projects={[zeroName]} tab={tabA}>
        <div />
      </FolderlessEnvironment>,
    );
    await screen.findByText("Attachments");
    expect(screen.getByText("0 Ventures")).toBeVisible();
    expect(screen.queryByText("Sources")).not.toBeInTheDocument();
    expect(screen.queryByText("Turns")).not.toBeInTheDocument();
    first.unmount();

    const pending = render(
      <FolderlessEnvironment
        controller={{
          ...base,
          readWholeThread: () => new Promise(() => {}),
          transcriptWindow: windowState,
        }}
        environmentOpen
        projects={[memoryProject()]}
        tab={tabA}
      >
        <div />
      </FolderlessEnvironment>,
    );
    expect((await screen.findAllByText("Counting")).length).toBe(3);
    pending.unmount();

    render(
      <FolderlessEnvironment
        controller={{
          ...base,
          readWholeThread: async () => {
            throw new Error("unavailable");
          },
          transcriptWindow: windowState,
        }}
        environmentOpen
        projects={[memoryProject()]}
        tab={tabA}
      >
        <div />
      </FolderlessEnvironment>,
    );
    await waitFor(() => expect(screen.getAllByText("Unavailable").length).toBe(3));
  });
});
