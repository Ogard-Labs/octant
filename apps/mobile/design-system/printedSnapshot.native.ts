import { File } from "expo-file-system";

/**
 * Deletes a print's old picture file. Each redraw writes a full-screen one to
 * the cache, so trying themes left dozens behind. Best effort: the system
 * empties the cache too.
 */
export function discardSnapshot(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Already gone, or not a file this app may delete.
  }
}
