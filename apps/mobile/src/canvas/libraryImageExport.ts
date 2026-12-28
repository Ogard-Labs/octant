import { Platform, Share } from "react-native";
import type { ArtifactLibraryImageEntry } from "@octant/contracts/artifact-library";
import { writeFilePreviewCache } from "../surfaces/filePreviewCache";

type ImageType = ArtifactLibraryImageEntry["mime"];

export const imageFileNames: Readonly<Record<ImageType, string>> = {
  "image/png": "image.png",
  "image/jpeg": "image.jpg",
  "image/webp": "image.webp",
  "image/gif": "image.gif",
};

/** Keep private prompt text out of filenames and share sheet titles. */
export async function exportLibraryImage(
  bytes: Uint8Array,
  mediaType: ImageType,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  const fileName = imageFileNames[mediaType];
  if (Platform.OS === "ios") {
    const file = writeFilePreviewCache({ fileName, bytes });
    try {
      await Share.share({ url: file.uri, title: fileName });
    } finally {
      file.cleanup();
    }
    return;
  }
  if (Platform.OS === "android") {
    // Share on Android sends text, never the file. Use a user-selected folder.
    const { Directory } = await import("expo-file-system");
    if (signal.aborted) return;
    let folder: InstanceType<typeof Directory>;
    try {
      folder = await Directory.pickDirectoryAsync();
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
      if (code === "ERR_PICKER_CANCELLED" || code === "ERR_FILE_PICKING_CANCELLED") return;
      throw error;
    }
    if (signal.aborted) return;
    const name = `octant-${globalThis.crypto.randomUUID()}-${fileName}`;
    folder.createFile(name, mediaType).write(bytes);
    return "saved";
  }
}
