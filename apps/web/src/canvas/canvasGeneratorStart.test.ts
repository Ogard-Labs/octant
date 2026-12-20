import type { ProjectId } from "@octant/contracts/projects";
import type { ModelPickerSelection } from "@octant/domain";
import { describe, expect, it, vi } from "vitest";
import type { LinkedModels } from "../app/PromptLinkHost";
import type { CanvasGeneratorRequest } from "./CanvasGeneratorDialog";
import { startCanvasGeneratorThread, type CanvasGeneratorStartPort } from "./canvasGeneratorStart";

const projectId = "90000000-0000-4000-8000-000000000001" as ProjectId;
const selection = { providerInstanceId: "b", modelId: "second" } as unknown as ModelPickerSelection;

function picture(name: string): File {
  return new File(["picture"], name, { type: "image/png" });
}

function request(overrides: Partial<CanvasGeneratorRequest> = {}): CanvasGeneratorRequest {
  return {
    kind: "look",
    title: "New look",
    prompt: "Make a new look for my Canvases.",
    selection,
    place: { kind: "chat" },
    pictures: [],
    ...overrides,
  };
}

const thread = {
  id: "thread-1",
  title: "New look",
  version: 1,
  providerInstanceId: "a",
  modelId: "first",
};

function port(options: { readonly uploadFailsAfter?: number; readonly keep?: string } = {}) {
  let uploads = 0;
  const execute = vi.fn(async (command: { readonly kind: string }) => {
    if (command.kind === "create-chat-thread") return { kind: "thread-created", thread };
    if (command.kind === "change-chat-provider") {
      return {
        kind: "thread-updated",
        thread: { ...thread, version: 2, providerInstanceId: "b", modelId: "second" },
      };
    }
    return { kind: "turn-sent" };
  });
  const upload = vi.fn(async () => {
    uploads += 1;
    if (options.uploadFailsAfter !== undefined && uploads > options.uploadFailsAfter) {
      throw new Error("The upload was refused.");
    }
    return {};
  });
  const discard = vi.fn(async () => undefined);
  const reportError = vi.fn();
  const drafts = { write: vi.fn(), writeImages: vi.fn() };
  let linked: LinkedModels = {} as LinkedModels;
  let projects: Record<string, ProjectId | undefined> = {};
  const actions = {
    resetNewTaskDraft: vi.fn(() => ({ status: options.keep ?? "nothing" })),
    closeWorkspaceReaders: vi.fn(),
    setDraftError: vi.fn(),
    setDraftPendingMessage: vi.fn(),
    aimDraftAtThisComputer: vi.fn(),
    setDraftProjectSelection: vi.fn(
      (update: (current: Record<string, ProjectId | undefined>) => typeof projects) => {
        projects = update(projects);
      },
    ),
    setPendingDraftPrompt: vi.fn(),
    openDraftThread: vi.fn(async () => undefined),
  };
  const value = {
    chat: { execute, upload, discard, reportError, lastExecuteError: { current: undefined } },
    chatProjectId: undefined,
    openThread: vi.fn(async () => true),
    seedDraft: vi.fn(),
    closeDialog: vi.fn(),
    projectDraft: {
      actions,
      drafts,
      setLinkedModels: (update: (current: LinkedModels) => LinkedModels) => {
        linked = update(linked);
      },
    },
  };
  return {
    value: value as unknown as CanvasGeneratorStartPort,
    execute,
    upload,
    discard,
    reportError,
    drafts,
    actions,
    linked: () => linked,
    projects: () => projects,
    openThread: value.openThread,
    seedDraft: value.seedDraft,
    closeDialog: value.closeDialog,
  };
}

describe("starting the generator's thread", () => {
  it("starts a Chat thread on the chosen model and sends the message with the pictures attached", async () => {
    const started = port();
    const refused = await startCanvasGeneratorThread(
      request({ pictures: [picture("reference-1.png"), picture("reference-2.png")] }),
      started.value,
    );
    expect(refused).toBeUndefined();
    expect(started.execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "change-chat-provider", modelId: "second" }),
    );
    expect(started.upload).toHaveBeenCalledTimes(2);
    expect(started.upload).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: "thread-1",
        displayName: "reference-1.png",
        mediaType: "image/png",
      }),
    );
    const sent = started.execute.mock.calls
      .map(([command]) => command as { readonly kind: string; readonly attachmentIds?: unknown })
      .find((command) => command.kind === "send-chat-turn");
    expect(sent).toMatchObject({ expectedVersion: 2, prompt: "Make a new look for my Canvases." });
    expect(sent?.attachmentIds).toHaveLength(2);
    expect(started.closeDialog).toHaveBeenCalledOnce();
    expect(started.reportError).not.toHaveBeenCalled();
  });

  it("keeps none of the pictures when one cannot be attached, and leaves the message to send", async () => {
    const started = port({ uploadFailsAfter: 1 });
    await startCanvasGeneratorThread(
      request({ pictures: [picture("reference-1.png"), picture("reference-2.png")] }),
      started.value,
    );
    expect(started.discard).toHaveBeenCalledOnce();
    expect(started.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "send-chat-turn" }),
    );
    expect(started.seedDraft).toHaveBeenCalledWith("thread-1", "Make a new look for my Canvases.");
    expect(started.reportError).toHaveBeenCalledWith(
      expect.stringContaining("could not be attached"),
    );
  });

  it("opens the Project's new thread holding the message, the pictures, and the model", async () => {
    const started = port();
    const pictures = [picture("reference-1.png")];
    const refused = await startCanvasGeneratorThread(
      request({ place: { kind: "project", mode: "code", projectId }, pictures }),
      started.value,
    );
    expect(refused).toBeUndefined();
    expect(started.execute).not.toHaveBeenCalled();
    expect(started.upload).not.toHaveBeenCalled();
    expect(started.actions.resetNewTaskDraft).toHaveBeenCalledWith("code");
    expect(started.drafts.write).toHaveBeenCalledWith(
      "code:new-thread",
      "Make a new look for my Canvases.",
    );
    expect(started.drafts.writeImages).toHaveBeenCalledWith("code:new-thread", pictures);
    expect(started.projects()).toEqual({ code: projectId });
    expect(started.linked()).toEqual({
      code: { mode: "code", providerInstanceId: "b", modelId: "second" },
    });
    expect(started.actions.openDraftThread).toHaveBeenCalledWith("code", projectId);
    expect(started.closeDialog).toHaveBeenCalledOnce();
  });

  it("changes nothing when the draft already open there cannot be kept", async () => {
    const started = port({ keep: "failed" });
    const refused = await startCanvasGeneratorThread(
      request({ place: { kind: "project", mode: "work", projectId } }),
      started.value,
    );
    expect(refused).toContain("could not be kept");
    expect(started.drafts.write).not.toHaveBeenCalled();
    expect(started.actions.openDraftThread).not.toHaveBeenCalled();
    expect(started.closeDialog).not.toHaveBeenCalled();
  });
});
