import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createFolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import { createCheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import { createNativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { createFolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import { createFolderTurnClient } from "@octant/client-runtime/folder-turn-client";
import type { SeesImagesAvailability } from "@octant/contracts";
import {
  decodeFolderlessAttachmentId,
  decodeThreadId,
  decodeCheckoutAttachmentId,
  decodeCheckoutAttachmentMediaType,
  decodeFolderAttachmentId,
  decodeFolderAttachmentMediaType,
} from "@octant/contracts";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { PickerGroup } from "@octant/domain";
import { selectedModelReadsImages } from "../folder/composer/useFolderComposerImages";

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
    readonly mode: ThreadRoute;
    readonly threadId: string;
    readonly groups: ReadonlyArray<PickerGroup>;
  }) => Promise<boolean>;
  readonly upload: (input: {
    readonly mode: ThreadRoute;
    readonly threadId: string;
    readonly name: string;
    readonly bytes: Uint8Array;
  }) => Promise<string>;
  readonly discard: (input: {
    readonly mode: ThreadRoute;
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
  let textClient: ReturnType<typeof createFolderlessThreadClient> | undefined;
  let folderClient: ReturnType<typeof createFolderTurnClient> | undefined;
  let checkoutClient: ReturnType<typeof createCheckoutThreadClient> | undefined;
  let folderThreads: ReturnType<typeof createFolderThreadClient> | undefined;
  let harness: ReturnType<typeof createNativeHarnessClient> | undefined;
  const modelOf = async (mode: ThreadRoute, threadId: string): Promise<CanvasThreadModel> => {
    switch (mode) {
      case THREAD_ROUTE.text:
        textClient ??= createFolderlessThreadClient(options);
        return threadModel((await textClient.thread(decodeThreadId(threadId))).thread);
      case THREAD_ROUTE.folder: {
        folderThreads ??= createFolderThreadClient(options);
        if (folderThreads.thread === undefined)
          throw new Error("This window cannot read the thread.");
        return threadModel(await folderThreads.thread(threadId));
      }
      case THREAD_ROUTE.checkout:
        checkoutClient ??= createCheckoutThreadClient(options);
        return threadModel((await checkoutClient.thread(decodeThreadId(threadId))).thread);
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
        case THREAD_ROUTE.text:
          textClient ??= createFolderlessThreadClient(options);
          await textClient.upload({
            threadId: decodeThreadId(input.threadId),
            attachmentId: decodeFolderlessAttachmentId(attachmentId),
            displayName,
            mediaType: PNG,
            bytes: input.bytes,
          });
          return attachmentId;
        case THREAD_ROUTE.folder:
          folderClient ??= createFolderTurnClient(options);
          await folderClient.putAttachment({
            threadId: decodeThreadId(input.threadId),
            attachmentId: decodeFolderAttachmentId(attachmentId),
            displayName,
            mediaType: decodeFolderAttachmentMediaType(PNG),
            bytes: input.bytes,
          });
          return attachmentId;
        case THREAD_ROUTE.checkout:
          checkoutClient ??= createCheckoutThreadClient(options);
          await checkoutClient.putAttachment({
            threadId: decodeThreadId(input.threadId),
            attachmentId: decodeCheckoutAttachmentId(attachmentId),
            displayName,
            mediaType: decodeCheckoutAttachmentMediaType(PNG),
            bytes: input.bytes,
          });
          return attachmentId;
      }
    },
    discard: async (input) => {
      switch (input.mode) {
        case THREAD_ROUTE.text:
          textClient ??= createFolderlessThreadClient(options);
          await textClient.discard({
            threadId: decodeThreadId(input.threadId),
            attachmentId: decodeFolderlessAttachmentId(input.attachmentId),
          });
          return;
        case THREAD_ROUTE.folder:
          folderClient ??= createFolderTurnClient(options);
          await folderClient.discardAttachment(
            decodeThreadId(input.threadId),
            decodeFolderAttachmentId(input.attachmentId),
          );
          return;
        case THREAD_ROUTE.checkout:
          checkoutClient ??= createCheckoutThreadClient(options);
          await checkoutClient.discardAttachment(
            decodeThreadId(input.threadId),
            decodeCheckoutAttachmentId(input.attachmentId),
          );
          return;
      }
    },
  };
}
