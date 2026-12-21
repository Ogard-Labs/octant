import { createChatClient } from "@octant/client-runtime/chat-client";
import { createCodeClient } from "@octant/client-runtime/code-client";
import { createNativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { createWorkThreadClient } from "@octant/client-runtime/work-thread-client";
import { createWorkTurnClient } from "@octant/client-runtime/work-turn-client";
import type { SeesImagesAvailability } from "@octant/contracts";
import {
  decodeChatAttachmentId,
  decodeChatThreadId,
  decodeCodeAttachmentId,
  decodeCodeAttachmentMediaType,
  decodeCodeThreadId,
  decodeWorkAttachmentId,
  decodeWorkAttachmentMediaType,
  decodeWorkThreadId,
} from "@octant/contracts";
import type { OctantMode } from "@octant/contracts/modes";
import type { PickerGroup } from "@octant/domain";
import { selectedModelReadsImages } from "../work/composer/useWorkComposerImages";

/**
 * Stages a picture on a Canvas's owning thread, the way that thread's own
 * composer stages one, so a message the Canvas sends can carry it. The host
 * checks the thread and the picture exactly as it does for the composer; a
 * staged picture no message names is the composer's own leftover, which it
 * drops the same way.
 */
export interface CanvasTurnPictures {
  /**
   * Whether the thread takes a picture now (`threadTakesPictures`), from the
   * model the thread runs on and the picker's word for it in the thread's
   * own mode.
   */
  readonly takesPictures: (input: {
    readonly mode: OctantMode;
    readonly threadId: string;
    readonly groups: ReadonlyArray<PickerGroup>;
  }) => Promise<boolean>;
  readonly upload: (input: {
    readonly mode: OctantMode;
    readonly threadId: string;
    readonly name: string;
    readonly bytes: Uint8Array;
  }) => Promise<string>;
  readonly discard: (input: {
    readonly mode: OctantMode;
    readonly threadId: string;
    readonly attachmentId: string;
  }) => Promise<void>;
}

const PNG = "image/png";

/** The model a thread runs on, as the thread's own read answers it. */
export interface CanvasThreadModel {
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly projectId?: string;
}

/**
 * Whether a thread takes a picture: a model the picker says reads images
 * takes one, and any other takes one only when Sees images could describe
 * it. The host counts a model it does not know reads images as one that
 * cannot, so a model the picker does not describe counts the same way here:
 * with nothing to describe the picture, the marks go as text rather than in
 * a message the host refuses whole. A Sees images answer that does not come
 * is a no.
 */
export async function threadTakesPictures(input: {
  readonly model: CanvasThreadModel;
  readonly readsImages: boolean | undefined;
  readonly seesImages: (model: CanvasThreadModel) => Promise<SeesImagesAvailability>;
}): Promise<boolean> {
  if (input.readsImages === true) return true;
  const answer = await input.seesImages(input.model).catch(() => undefined);
  return answer?.kind === "available";
}

function threadModel(thread: {
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly projectId?: string | undefined;
}): CanvasThreadModel {
  return {
    providerInstanceId: String(thread.providerInstanceId),
    modelId: String(thread.modelId),
    ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
  };
}

/** The three composers' own staging, reached with this window's capability. */
export function createCanvasTurnPictures(port: {
  readonly serverUrl: string;
  readonly windowCapability: string;
}): CanvasTurnPictures {
  const options = {
    baseUrl: port.serverUrl,
    fetch: globalThis.fetch.bind(globalThis),
    windowCapability: port.windowCapability,
  };
  // Each client is made when first used, so a window that never sends a
  // picture never makes one.
  let chat: ReturnType<typeof createChatClient> | undefined;
  let work: ReturnType<typeof createWorkTurnClient> | undefined;
  let code: ReturnType<typeof createCodeClient> | undefined;
  let workThreads: ReturnType<typeof createWorkThreadClient> | undefined;
  let harness: ReturnType<typeof createNativeHarnessClient> | undefined;
  const modelOf = async (mode: OctantMode, threadId: string): Promise<CanvasThreadModel> => {
    switch (mode) {
      case "chat":
        chat ??= createChatClient(options);
        return threadModel((await chat.thread(decodeChatThreadId(threadId))).thread);
      case "work": {
        workThreads ??= createWorkThreadClient(options);
        if (workThreads.thread === undefined)
          throw new Error("This window cannot read the thread.");
        return threadModel(await workThreads.thread(threadId));
      }
      case "code":
        code ??= createCodeClient(options);
        return threadModel((await code.thread(decodeCodeThreadId(threadId))).thread);
    }
  };
  return {
    takesPictures: async (input) => {
      const model = await modelOf(input.mode, input.threadId);
      return threadTakesPictures({
        model,
        readsImages: selectedModelReadsImages(input.groups, model),
        seesImages: (asked) => {
          harness ??= createNativeHarnessClient(options);
          return harness.seesImages(asked);
        },
      });
    },
    upload: async (input) => {
      const attachmentId = globalThis.crypto.randomUUID();
      const displayName = input.name.trim() === "" ? "Picture.png" : input.name;
      switch (input.mode) {
        case "chat":
          chat ??= createChatClient(options);
          await chat.upload({
            threadId: decodeChatThreadId(input.threadId),
            attachmentId: decodeChatAttachmentId(attachmentId),
            displayName,
            mediaType: PNG,
            bytes: input.bytes,
          });
          return attachmentId;
        case "work":
          work ??= createWorkTurnClient(options);
          await work.putAttachment({
            threadId: decodeWorkThreadId(input.threadId),
            attachmentId: decodeWorkAttachmentId(attachmentId),
            displayName,
            mediaType: decodeWorkAttachmentMediaType(PNG),
            bytes: input.bytes,
          });
          return attachmentId;
        case "code":
          code ??= createCodeClient(options);
          await code.putAttachment({
            threadId: decodeCodeThreadId(input.threadId),
            attachmentId: decodeCodeAttachmentId(attachmentId),
            displayName,
            mediaType: decodeCodeAttachmentMediaType(PNG),
            bytes: input.bytes,
          });
          return attachmentId;
      }
    },
    discard: async (input) => {
      switch (input.mode) {
        case "chat":
          chat ??= createChatClient(options);
          await chat.discard({
            threadId: decodeChatThreadId(input.threadId),
            attachmentId: decodeChatAttachmentId(input.attachmentId),
          });
          return;
        case "work":
          work ??= createWorkTurnClient(options);
          await work.discardAttachment(
            decodeWorkThreadId(input.threadId),
            decodeWorkAttachmentId(input.attachmentId),
          );
          return;
        case "code":
          code ??= createCodeClient(options);
          await code.discardAttachment(
            decodeCodeThreadId(input.threadId),
            decodeCodeAttachmentId(input.attachmentId),
          );
          return;
      }
    },
  };
}
