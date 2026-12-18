/** The home prefix repeats on every path; show `~` and keep the full path for a title or a screen reader. */
export function homeRelativePath(path: string): string {
  return path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
}

/** The longest folder path a row writes out whole: it fits the row at 900 wide. */
const FOLDER_PATH_CHARACTERS = 32;

/**
 * A folder a person only reads: home-relative, and when long, its first and
 * last folders with the middle folded at a folder boundary ("~/…/repository").
 * The row's tooltip holds the whole path; cut at the row's edge, a long path
 * lost the one folder that named it.
 */
export function shortFolderPath(folder: string): string {
  const path = homeRelativePath(folder);
  const parts = path.split("/").filter((part) => part !== "");
  if (path.length <= FOLDER_PATH_CHARACTERS || parts.length <= 2) return path;
  const head = path.startsWith("~") ? "~" : `/${parts[0] ?? ""}`;
  return `${head}/…/${parts.at(-1) ?? ""}`;
}
