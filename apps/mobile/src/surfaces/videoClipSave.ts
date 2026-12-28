import { requireOptionalNativeModule } from "expo";
import { Directory, type File } from "expo-file-system";
import { Platform } from "react-native";
import { t } from "../language/translate";

interface OctantVideoSave {
  pick(): Promise<string | null>;
  copy(selection: string, clipUri: string): Promise<void>;
  discard(selection: string): Promise<void>;
}

export function supportsVideoSave(): boolean {
  if (Platform.OS === "android") return typeof Directory.pickDirectoryAsync === "function";
  if (Platform.OS !== "ios") return false;
  const native = requireOptionalNativeModule<OctantVideoSave>("OctantVideoSave");
  return (
    typeof native?.pick === "function" &&
    typeof native.copy === "function" &&
    typeof native.discard === "function"
  );
}

export async function saveVideoClip(file: File, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return false;
  if (Platform.OS === "ios") {
    const native = requireOptionalNativeModule<OctantVideoSave>("OctantVideoSave");
    if (!native) throw new Error(t("Video saving requires the native Octant app."));
    const selection = await native.pick();
    if (selection === null) return false;
    try {
      if (signal.aborted) return false;
      await native.copy(selection, file.uri);
      return true;
    } finally {
      await native.discard(selection);
    }
  }

  const directory = await Directory.pickDirectoryAsync();
  // Access can change while the person is choosing a folder.
  if (signal.aborted) return false;
  await file.copy(directory, { overwrite: false });
  return true;
}
