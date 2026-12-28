import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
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
    prompt: "Make a new look for my artifacts.",
    selection,
    place: { kind: "folderless" },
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

function port(
  options: {
    readonly uploadFailsAfter?: number;
    readonly keep?: string;
    readonly sendFails?: boolean;
    readonly versionUnreadable?: boolean;
  } = {},
) {
  let uploads = 0;
  const execute = vi.fn(async (command: { readonly kind: string }) => {
    if (command.kind === THREAD_COMMAND.text.create) return { kind: "thread-created", thread };
    if (command.kind === THREAD_COMMAND.text.changeProvider) {
      return {
        kind: "thread-updated",
        thread: { ...thread, version: 2, providerInstanceId: "b", modelId: "second" },
      };
    }
    if (options.sendFails === true) return undefined;
    return { kind: "turn-sent" };
  });
  // The host journals each attachment on the thread, which moves its version
  // on from the 2 the model change left.
  const readThreadVersion = vi.fn(async () => {
    if (options.versionUnreadable === true) throw new Error("The thread could not be read.");
    return 2 + uploads;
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
    textClient: { execute, upload, discard, reportError, lastExecuteError: { current: undefined } },
    memoryProjectId: undefined,
    openThread: vi.fn(async () => true),
    readThreadVersion,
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
    readThreadVersion,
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
  it("starts a text thread on the chosen model and sends the message with the pictures attached", async () => {
    const started = port();
    const refused = await startCanvasGeneratorThread(
      request({ pictures: [picture("reference-1.png"), picture("reference-2.png")] }),
      started.value,
    );
    expect(refused).toBeUndefined();
    expect(started.execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: THREAD_COMMAND.text.changeProvider, modelId: "second" }),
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
      .find((command) => command.kind === THREAD_COMMAND.text.sendTurn);
    expect(sent).toMatchObject({ expectedVersion: 4, prompt: "Make a new look for my artifacts." });
    expect(sent?.attachmentIds).toHaveLength(2);
    expect(started.closeDialog).toHaveBeenCalledOnce();
    expect(started.reportError).not.toHaveBeenCalled();
  });

  it("sends at the version the model change left when there are no pictures", async () => {
    const started = port();
    await startCanvasGeneratorThread(request(), started.value);
    expect(started.readThreadVersion).not.toHaveBeenCalled();
    expect(started.execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: THREAD_COMMAND.text.sendTurn, expectedVersion: 2 }),
    );
  });

  it("puts the message back and notes the pictures when the first message is refused", async () => {
    const started = port({ sendFails: true });
    await startCanvasGeneratorThread(
      request({ pictures: [picture("reference-1.png")] }),
      started.value,
    );
    expect(started.seedDraft).toHaveBeenCalledWith(
      "thread-1",
      "Make a new look for my artifacts.",
      true,
    );
    expect(started.reportError).toHaveBeenCalledWith(expect.stringContaining("could not be sent"));
  });

  it("sends nothing when the thread cannot be read again after the pictures", async () => {
    const started = port({ versionUnreadable: true });
    await startCanvasGeneratorThread(
      request({ pictures: [picture("reference-1.png")] }),
      started.value,
    );
    expect(started.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: THREAD_COMMAND.text.sendTurn }),
    );
    expect(started.seedDraft).toHaveBeenCalledWith(
      "thread-1",
      "Make a new look for my artifacts.",
      true,
    );
  });

  it("keeps none of the pictures when one cannot be attached, and leaves the message to send", async () => {
    const started = port({ uploadFailsAfter: 1 });
    await startCanvasGeneratorThread(
      request({ pictures: [picture("reference-1.png"), picture("reference-2.png")] }),
      started.value,
    );
    expect(started.discard).toHaveBeenCalledOnce();
    expect(started.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: THREAD_COMMAND.text.sendTurn }),
    );
    expect(started.seedDraft).toHaveBeenCalledWith(
      "thread-1",
      "Make a new look for my artifacts.",
      true,
    );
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
      "thread.checkout:new-thread",
      "Make a new look for my artifacts.",
    );
    expect(started.drafts.writeImages).toHaveBeenCalledWith("thread.checkout:new-thread", pictures);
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
