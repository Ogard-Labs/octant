import { Platform } from "react-native";
import type { MobileFilePreviewRead } from "@octant/client-runtime";
import { MOBILE_COPY } from "../copy";
import { presentNativeFilePreview } from "../ui/octantNativeUi";
import {
  bytesFromImageDataUrl,
  imageDataUriFromBytes,
  isPreviewImage,
  writeFilePreviewCache,
} from "./filePreviewCache";

/**
 * Showing a file the host sent: a picture in the app's own image preview, any
 * other file in the system's viewer (Quick Look on iOS, the system viewer on
 * Android), and what went wrong in words. The Files and Review panes and the
 * files a Code reply cites all open files this way.
 */
export interface ImagePreviewModalState {
  readonly title: string;
  readonly uri: string;
  readonly mediaType: string;
  readonly bytes: Uint8Array;
}

export async function openCachedNativePreview(
  input: {
    readonly title: string;
    readonly mediaType: string;
    readonly bytes: Uint8Array;
  },
  onError: (message: string) => void,
): Promise<void> {
  const cached = writeFilePreviewCache({ fileName: input.title, bytes: input.bytes });
  const outcome = await presentNativeFilePreview({
    fileUri: cached.uri,
    title: input.title,
    mimeType: input.mediaType,
  });
  if (Platform.OS === "ios") cached.cleanup();
  if (outcome === "unsupported") onError(MOBILE_COPY.filePreviewUnsupported);
  else if (outcome !== "presented") onError(MOBILE_COPY.filePreviewUnavailable);
}

export async function handleFilePreviewRead(
  read: MobileFilePreviewRead,
  callbacks: {
    readonly onImage: (image: ImagePreviewModalState) => void;
    readonly onError: (message: string) => void;
  },
): Promise<void> {
  if (read.status === "refused" || read.status === "unavailable") {
    callbacks.onError(read.message);
    return;
  }
  if (read.status === "ready-image-data-url") {
    const bytes = bytesFromImageDataUrl(read.dataUrl);
    callbacks.onImage({
      title: read.fileName,
      uri: read.dataUrl,
      mediaType: read.mediaType,
      bytes: bytes ?? new Uint8Array(),
    });
    return;
  }
  if (isPreviewImage(read.fileName, read.mediaType)) {
    callbacks.onImage({
      title: read.fileName,
      uri: imageDataUriFromBytes(read.bytes, read.mediaType),
      mediaType: read.mediaType,
      bytes: read.bytes,
    });
    return;
  }
  await openCachedNativePreview(
    { title: read.fileName, mediaType: read.mediaType, bytes: read.bytes },
    callbacks.onError,
  );
}
