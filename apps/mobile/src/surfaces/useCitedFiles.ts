import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { useCallback, useRef, useState } from "react";
import { Alert } from "react-native";
import {
  loadMobileFolderlessCitedFilePreview,
  loadMobileCitedFilePreview,
  loadMobileWorkCitedFilePreview,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { useWhileHere } from "../ui/useWhileHere";
import { handleFilePreviewRead, type ImagePreviewModalState } from "./presentFilePreview";
import { tShared } from "../language/translate";

/**
 * Opening the files a text, folder or checkout thread's replies cite. The host
 * places the path the reply wrote and says what it is; a file the phone can
 * show opens as one from the Files pane does, and anything else is said in a
 * notice, in the host's words when it refused.
 */
export function useCitedFiles(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly mode?: ThreadRoute | undefined;
  readonly threadId: string | undefined;
  readonly projectId?: string | undefined;
  readonly checkoutId?: string | undefined;
}): {
  readonly open: (path: string) => Promise<void>;
  /** A cited picture, shown in the app's image preview until it is closed. */
  readonly image: ImagePreviewModalState | undefined;
  readonly closeImage: () => void;
} {
  const { transport, threadId, projectId, checkoutId } = input;
  const mode = input.mode ?? (checkoutId !== undefined ? THREAD_ROUTE.checkout : undefined);
  const whileHere = useWhileHere();
  const [image, setImage] = useState<ImagePreviewModalState>();
  // One file at a time: a second tap while the first is read is not a second open.
  const opening = useRef(false);
  const open = useCallback(
    async (path: string) => {
      if (transport === undefined || threadId === undefined || mode === undefined) return;
      if (mode === THREAD_ROUTE.checkout && checkoutId === undefined) return;
      if (mode === THREAD_ROUTE.folder && projectId === undefined) return;
      if (opening.current) return;
      opening.current = true;
      try {
        const read =
          mode === THREAD_ROUTE.checkout && checkoutId !== undefined
            ? await loadMobileCitedFilePreview({ transport, threadId, checkoutId, path })
            : mode === THREAD_ROUTE.folder && projectId !== undefined
              ? await loadMobileWorkCitedFilePreview({ transport, projectId, threadId, path })
              : await loadMobileFolderlessCitedFilePreview({ transport, threadId, path });
        const name =
          path
            .split("/")
            .filter((part) => part.length > 0)
            .at(-1) ?? path;
        await handleFilePreviewRead(read, {
          onImage: (shown) => whileHere(() => setImage(shown))(),
          onError: (message) => whileHere(() => Alert.alert(name, tShared(message)))(),
        });
      } finally {
        opening.current = false;
      }
    },
    [checkoutId, mode, projectId, threadId, transport, whileHere],
  );
  const closeImage = useCallback(() => setImage(undefined), []);
  return { open, image, closeImage };
}
