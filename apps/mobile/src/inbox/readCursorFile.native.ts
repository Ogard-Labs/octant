import { File, Paths } from "expo-file-system";

// Thread ids and positions, no titles or text, so it needs no keychain entry.
const kept = (source: "reads" | "recap") =>
  source === "recap"
    ? new File(Paths.cache, "thread-recap.v1.json")
    : new File(Paths.document, "thread-read-cursors.v1.json");

export function loadReadCursors(source: "reads" | "recap" = "reads"): string | null {
  try {
    const file = kept(source);
    return file.exists ? file.textSync() : null;
  } catch {
    return null;
  }
}

export function keepReadCursors(text: string, source: "reads" | "recap" = "reads"): void {
  try {
    const file = kept(source);
    if (!file.exists) file.create();
    file.writeSync(text);
  } catch {
    // The count starts over next time.
  }
}
