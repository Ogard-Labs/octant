/**
 * Preview a child of the host-reported default folder using the separator
 * already in that path. The host canonicalizes `DefaultFolder`; this renderer
 * must not import Node `path`, and it must not invent a Windows execution
 * contract.
 */
export function joinDefaultFolderDisplayPath(folder: string, child: string): string {
  const windows = folder.includes("\\") && !folder.includes("/");
  const separator = windows ? "\\" : "/";
  let base = folder;
  while (base.endsWith(separator)) {
    base = base.slice(0, -1);
  }
  return `${base}${separator}${child}`;
}

/** Longest home-relative path shown whole beside the row's Change button. */
const SHOWN_WHOLE = 32;

/**
 * The default folder as one short line: home-relative, and past the length
 * that fits beside Change, its first folder and its own name with the middle
 * left out ("~/…/Octant"). Cut by the text box instead, the folder's own name
 * fell past the ellipsis or hung loose after it on a line of its own.
 */
export function shortDefaultFolderPath(folder: string): string {
  const relative = folder.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
  if (relative.length <= SHOWN_WHOLE) return relative;
  const windows = relative.includes("\\") && !relative.includes("/");
  const separator = windows ? "\\" : "/";
  const parts = relative.split(separator).filter((part, index) => index === 0 || part !== "");
  if (parts.length <= 3) return relative;
  const first = parts[0] === "" ? `${separator}${parts[1] ?? ""}` : (parts[0] ?? "");
  return `${first}${separator}…${separator}${parts.at(-1) ?? ""}`;
}
