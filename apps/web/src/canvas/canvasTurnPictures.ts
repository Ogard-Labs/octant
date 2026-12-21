import { createChatClient } from "@octant/client-runtime/chat-client";
import { createCodeClient } from "@octant/client-runtime/code-client";
import { createWorkTurnClient } from "@octant/client-runtime/work-turn-client";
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

/**
 * Stages a picture on a Canvas's owning thread, the way that thread's own
 * composer stages one, so a message the Canvas sends can carry it. The host
 * checks the thread and the picture exactly as it does for the composer; a
 * staged picture no message names is the composer's own leftover, which it
 * drops the same way.
 */
export interface CanvasTurnPictures {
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
  return {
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
