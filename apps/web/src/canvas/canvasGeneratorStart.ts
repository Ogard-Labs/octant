import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { AggregateVersion } from "@octant/contracts/events";
import type { ThreadId } from "@octant/contracts/thread-id";
import { decodeFolderlessAttachmentId } from "@octant/contracts/folderless-threads";
import type { ProjectId } from "@octant/contracts/projects";
import type { Dispatch, SetStateAction } from "react";
import type { LinkedModels } from "../app/PromptLinkHost";
import type { ShellActions } from "../app/shellActions";
import type { FolderlessThreadController } from "../folderless/useFolderlessThreadController";
import { fitAttachmentImage } from "../composer/attachmentImageFit";
import { afterDraftKept } from "../composer/newThreadDrafts";
import { newThreadDraftScope, type NewTaskDrafts } from "../composer/useNewTaskPrompt";
import type { CanvasGeneratorRequest } from "./CanvasGeneratorDialog";

/** What starting the generator's thread needs from the window. */
export interface CanvasGeneratorStartPort {
  readonly [THREAD_ROUTE.text]: Pick<
    FolderlessThreadController,
    "execute" | "lastExecuteError" | "reportError" | "upload" | "discard"
  >;
  /** The memory Project on screen, when it is an active memory Project. */
  readonly memoryProjectId: ProjectId | undefined;
  readonly openThread: (threadId: ThreadId, title: string, prompt: string) => Promise<boolean>;
  /** The thread's version as the host holds it now, or undefined when it cannot be read. */
  readonly readThreadVersion: (threadId: ThreadId) => Promise<AggregateVersion | undefined>;
  /** Puts the message back in the open thread's composer; it notes pictures that were not kept. */
  readonly seedDraft: (threadId: string, prompt: string, picturesDropped: boolean) => void;
  readonly closeDialog: () => void;
  /** Opens a folder or checkout Project's New thread draft; see `fillProjectDraft`. */
  readonly projectDraft: CanvasGeneratorDraftPort;
}

/** What filling a Project's New thread draft needs from the window. */
export interface CanvasGeneratorDraftPort {
  readonly actions: Pick<
    ShellActions,
    | "resetNewTaskDraft"
    | "closeWorkspaceReaders"
    | "setDraftError"
    | "setDraftPendingMessage"
    | "aimDraftAtThisComputer"
    | "setDraftProjectSelection"
    | "setPendingDraftPrompt"
    | "openDraftThread"
  >;
  readonly drafts: NewTaskDrafts | undefined;
  readonly setLinkedModels: Dispatch<SetStateAction<LinkedModels>>;
}

/**
 * Start the generator's thread. In Chat it is an ordinary text thread, in the
 * memory Project on screen if there is one, with the chosen model and a first
 * message, with the chosen pictures, that sends the agent to the Canvas
 * tool's guide. In a folder or checkout Project it is that Project's New thread
 * draft, holding the message, the pictures, and the model, which the person
 * sends: a checkout thread starts only on what they confirm in its composer.
 * Resolves to why it could not start, or undefined once it has. The window
 * loads this only when the person starts one.
 */
export async function startCanvasGeneratorThread(
  request: CanvasGeneratorRequest,
  port: CanvasGeneratorStartPort,
): Promise<string | undefined> {
  // The composer scales a picture down before it is sent; these do the same.
  const pictures = await Promise.all(request.pictures.map((file) => fitAttachmentImage(file)));
  if (request.place.kind === "project") {
    const opened = await fillProjectDraft(port.projectDraft, {
      mode: request.place.mode,
      projectId: request.place.projectId,
      prompt: request.prompt,
      pictures,
      selection: request.selection,
    });
    if (!opened) return "Your open draft could not be kept, so nothing changed. Try again.";
    port.closeDialog();
    return undefined;
  }

  const { chat, memoryProjectId } = port;
  const { prompt } = request;
  const created = await chat.execute({
    kind: THREAD_COMMAND.text.create,
    title: request.title,
    ...(memoryProjectId === undefined ? {} : { projectId: memoryProjectId }),
  });
  if (created?.kind !== "thread-created") {
    return chat.lastExecuteError.current ?? "The thread could not be created.";
  }
  let thread = created.thread;
  const { providerInstanceId, modelId } = request.selection;
  if (thread.providerInstanceId !== providerInstanceId || thread.modelId !== modelId) {
    const changed = await chat.execute({
      kind: THREAD_COMMAND.text.changeProvider,
      threadId: thread.id,
      expectedVersion: thread.version,
      providerInstanceId,
      modelId,
    });
    if (changed?.kind !== "thread-updated") {
      // The thread exists; open it with the message ready, as a draft does.
      if (await port.openThread(thread.id, thread.title, prompt)) {
        chat.reportError(
          "The chosen model could not be applied. Choose it in the open thread and send.",
        );
        port.seedDraft(String(thread.id), prompt, pictures.length > 0);
      }
      return undefined;
    }
    thread = changed.thread;
  }
  // The pictures are the thread's own attachments, staged before the first
  // message names them.
  const attachmentIds = await uploadPictures(chat, thread.id, pictures);
  port.closeDialog();
  if (!(await port.openThread(thread.id, thread.title, prompt))) return undefined;
  if (attachmentIds === undefined) {
    port.seedDraft(String(thread.id), prompt, true);
    chat.reportError(
      "The pictures could not be attached. Attach them in the open thread, then send.",
    );
    return undefined;
  }
  // Each picture journals an attachment on the thread and moves its version
  // on, so the first message expects the version the host now holds.
  const expectedVersion =
    attachmentIds.length === 0
      ? thread.version
      : await port.readThreadVersion(thread.id).catch(() => undefined);
  const sent =
    expectedVersion === undefined
      ? undefined
      : await chat
          .execute({
            kind: THREAD_COMMAND.text.sendTurn,
            threadId: thread.id,
            expectedVersion,
            prompt,
            ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
          })
          .catch(() => undefined);
  if (sent === undefined) {
    port.seedDraft(String(thread.id), prompt, attachmentIds.length > 0);
    chat.reportError("The first message could not be sent. Retry from the open thread.");
  }
  return undefined;
}

async function uploadPictures(
  textClient: CanvasGeneratorStartPort[typeof THREAD_ROUTE.text],
  threadId: ThreadId,
  pictures: ReadonlyArray<File>,
): Promise<ReadonlyArray<ReturnType<typeof decodeFolderlessAttachmentId>> | undefined> {
  const uploaded: Array<ReturnType<typeof decodeFolderlessAttachmentId>> = [];
  try {
    for (const picture of pictures) {
      const attachmentId = decodeFolderlessAttachmentId(globalThis.crypto.randomUUID());
      await textClient.upload({
        threadId,
        attachmentId,
        displayName: picture.name,
        mediaType: picture.type || "image/png",
        bytes: new Uint8Array(await picture.arrayBuffer()),
      });
      uploaded.push(attachmentId);
    }
  } catch {
    // Half a set of references would mislead the agent; none are kept.
    await Promise.all(
      uploaded.map((attachmentId) =>
        textClient.discard({ threadId, attachmentId }).catch(() => undefined),
      ),
    );
    return undefined;
  }
  return uploaded;
}

/**
 * Open a folder or checkout Project's New thread draft holding the generator's
 * request: the message, the pictures as the composer's own, and the model
 * for that draft alone. A draft already open is kept among Drafts first, as
 * any other fill does; resolves to false when it could not be kept.
 */
export async function fillProjectDraft(
  port: CanvasGeneratorDraftPort,
  fill: {
    readonly mode: FolderBoundRoute;
    readonly projectId: ProjectId;
    readonly prompt: string;
    readonly pictures: ReadonlyArray<File>;
    readonly selection: CanvasGeneratorRequest["selection"];
  },
): Promise<boolean> {
  const { actions, drafts } = port;
  return afterDraftKept(actions.resetNewTaskDraft(fill.mode), () => {
    actions.closeWorkspaceReaders();
    actions.setDraftError(undefined);
    actions.setDraftPendingMessage(undefined);
    actions.aimDraftAtThisComputer();
    const scope = newThreadDraftScope(fill.mode);
    if (drafts === undefined) actions.setPendingDraftPrompt(fill.prompt);
    else {
      drafts.write(scope, fill.prompt);
      drafts.writeImages(scope, fill.pictures);
    }
    actions.setDraftProjectSelection((current) => ({ ...current, [fill.mode]: fill.projectId }));
    port.setLinkedModels((current) => ({
      ...current,
      [fill.mode]: {
        mode: fill.mode,
        providerInstanceId: fill.selection.providerInstanceId,
        modelId: fill.selection.modelId,
      },
    }));
    void actions.openDraftThread(fill.mode, fill.projectId);
  });
}
