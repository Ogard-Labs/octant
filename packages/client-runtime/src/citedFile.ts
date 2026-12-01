// A paired phone and a window must agree on what a reply cites, so the rules
// live here rather than in one app.

/**
 * A file a reply cites, and where in it. The path is as the reply wrote it:
 * only the host can place it, because only the host knows the checkout's
 * root and its own home.
 */
export interface CitedFile {
  readonly path: string;
  readonly line?: number;
  readonly column?: number;
}

const MAX_CITED_PATH_LENGTH = 4_096;
/** `name.ext`: the last segment carries a short extension. */
const FILE_EXTENSION = /\.[A-Za-z0-9_-]{1,12}$/u;
/** `:42`, `:42:7`, `:42-60`, or GitHub's `#L42`, `#L42C7`, `#L42-L60`. */
const LINE_SUFFIX = /(?::(\d+)(?::(\d+))?(?:-\d+)?|#L(\d+)(?:C(\d+))?(?:-L?\d+)?)$/u;
const URL_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/u;
const UNSAFE_CHARACTERS = /[<>"|*?\r\n\t]/u;

/**
 * A Markdown link target that names a file: an absolute path, one under
 * `~/`, a path relative to the thread's folder, or a `file://` URL, with an
 * optional line. Agents link files this way when they cite them.
 */
export function citedFileFromHref(href: string): CitedFile | undefined {
  let target = href.trim();
  if (target.startsWith("file://")) {
    target = target.slice("file://".length);
    if (!target.startsWith("/")) return undefined;
  } else if (target.startsWith("//") || startsWithScheme(target)) {
    return undefined;
  }
  try {
    target = decodeURI(target);
  } catch {
    return undefined;
  }
  return citedFile(target, { requireFolder: false });
}

/**
 * Inline code that reads as a file path, as agents print one by default
 * (`src/app.ts:42`). Stricter than a link: the span must name a folder, so
 * a bare `index.ts` or a dotted identifier stays code.
 */
export function citedFileFromCode(text: string): CitedFile | undefined {
  const target = text.trim();
  if (/\s/u.test(target) || startsWithScheme(target)) return undefined;
  return citedFile(target, { requireFolder: true });
}

/**
 * `README.md:42` and `Makefile:12` match the scheme pattern as `mailto:` does,
 * but they name a file: their first colon starts a line suffix, and the name
 * before it has an extension or a capital letter. A scheme is written in
 * lowercase (RFC 3986) and the common ones carry no dot, so `tel:123` stays
 * a phone link rather than a file named `tel`.
 */
function startsWithScheme(target: string): boolean {
  const scheme = URL_SCHEME.exec(target);
  if (scheme === null) return false;
  const name = scheme[0].slice(0, -1);
  const suffix = LINE_SUFFIX.exec(target);
  const colonStartsLine = suffix !== null && suffix.index === name.length;
  return !(colonStartsLine && (FILE_EXTENSION.test(name) || /[A-Z]/u.test(name)));
}

function citedFile(
  target: string,
  options: { readonly requireFolder: boolean },
): CitedFile | undefined {
  if (target === "" || target.length > MAX_CITED_PATH_LENGTH) return undefined;
  if (target.includes("\u0000") || UNSAFE_CHARACTERS.test(target)) return undefined;
  const suffix = LINE_SUFFIX.exec(target);
  const path = suffix === null ? target : target.slice(0, suffix.index);
  const lineText = suffix?.[1] ?? suffix?.[3];
  const columnText = suffix?.[2] ?? suffix?.[4];
  if (path === "" || path.endsWith("/")) return undefined;
  const lastSegment = path.slice(path.lastIndexOf("/") + 1);
  if (lastSegment === "" || lastSegment === "." || lastSegment === "..") return undefined;
  // A line suffix says "file" on its own (`Makefile:12`); without one the
  // name needs an extension, or every relative link would read as a file.
  if (lineText === undefined && !FILE_EXTENSION.test(lastSegment)) return undefined;
  if (options.requireFolder && !path.includes("/")) return undefined;
  const line = lineText === undefined ? undefined : Number(lineText);
  const column = columnText === undefined ? undefined : Number(columnText);
  return {
    path,
    ...(line === undefined || line < 1 ? {} : { line }),
    ...(column === undefined || column < 1 || line === undefined ? {} : { column }),
  };
}
