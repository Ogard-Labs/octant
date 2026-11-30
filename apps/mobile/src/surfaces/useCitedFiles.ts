import { useCallback, useRef, useState } from "react";
import { Alert } from "react-native";
import { loadMobileCitedFilePreview, type MobileRemoteTransport } from "@octant/client-runtime";
import { useWhileHere } from "../ui/useWhileHere";
import { handleFilePreviewRead, type ImagePreviewModalState } from "./presentFilePreview";

/**
 * Opening the files a Code thread's replies cite. The host places the path
 * the reply wrote and says what it is; a file the phone can show opens as
 * one from the Files pane does, and anything else is said in a notice, in the
 * host's words when it refused.
 */
export function useCitedFiles(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly threadId: string | undefined;
  readonly checkoutId: string | undefined;
}): {
  readonly open: (path: string) => Promise<void>;
  /** A cited picture, shown in the app's image preview until it is closed. */
  readonly image: ImagePreviewModalState | undefined;
  readonly closeImage: () => void;
} {
  const { transport, threadId, checkoutId } = input;
  const whileHere = useWhileHere();
  const [image, setImage] = useState<ImagePreviewModalState>();
  // One file at a time: a second tap while the first is read is not a second open.
  const opening = useRef(false);
  const open = useCallback(
    async (path: string) => {
      if (transport === undefined || threadId === undefined || checkoutId === undefined) return;
      if (opening.current) return;
      opening.current = true;
      try {
        const read = await loadMobileCitedFilePreview({ transport, threadId, checkoutId, path });
        const name =
          path
            .split("/")
            .filter((part) => part.length > 0)
            .at(-1) ?? path;
        await handleFilePreviewRead(read, {
          onImage: (shown) => whileHere(() => setImage(shown))(),
          onError: (message) => whileHere(() => Alert.alert(name, message))(),
        });
      } finally {
        opening.current = false;
      }
    },
    [checkoutId, threadId, transport, whileHere],
  );
  const closeImage = useCallback(() => setImage(undefined), []);
  return { open, image, closeImage };
}
