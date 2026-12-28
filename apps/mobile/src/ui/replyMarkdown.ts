// The parser alone: the package's root pulls in every client, which made a
// reply's first draw import seconds of modules it never uses.
import { citedFileFromCode, citedFileFromHref } from "@octant/client-runtime/cited-file";

export type ReplySegment =
  | { readonly kind: "prose"; readonly markdown: string }
  | { readonly kind: "code"; readonly language?: string; readonly code: string };

const FENCE = /^( {0,3})(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
// A fence wherever it stands: also deeper in a list, in a quote, or on the line
// of its own list mark.
const ANY_FENCE = /^[\s>]*(?:(?:[-*+]|\d{1,9}[.)])\s+)*(`{3,}|~{3,})([^`]*)$/;

/** The mark of the fence open after `line`, given the one open before it. */
function fenceAfter(line: string, open: string | undefined): string | undefined {
  const match = ANY_FENCE.exec(line);
  const mark = match?.[1];
  if (open === undefined) return mark;
  return mark?.startsWith(open) === true && match?.[2]?.trim() === "" ? undefined : open;
}

/**
 * Text taken apart at its fenced blocks, each run as it was written. A block in
 * a list step is indented to the step's text, and that indent is the list's:
 * left in, it broke a pasted script. A fence still being written is code
 * already, so a streaming reply does not jump. A block deeper in a list or in a
 * quote stays in the prose, since taking it out would end the list around it.
 */
function splitAtFences(text: string): ReadonlyArray<ReplySegment> {
  const runs: ReplySegment[] = [];
  let lines: string[] = [];
  let open:
    | { readonly indent: number; readonly mark: string; readonly language: string }
    | undefined;
  let inner: string | undefined;
  const endRun = () => {
    const written = lines.join("\n");
    if (open !== undefined) {
      runs.push({
        kind: "code",
        ...(open.language === "" ? {} : { language: open.language }),
        code: written,
      });
    } else if (lines.length > 0) {
      runs.push({ kind: "prose", markdown: written });
    }
    lines = [];
  };
  for (const line of text.replaceAll("\r\n", "\n").split("\n")) {
    let from = 0;
    while (open !== undefined && from < open.indent && line[from] === " ") from += 1;
    const written = line.slice(from);
    const match = FENCE.exec(written);
    const mark = match?.[2] ?? "";
    const language = match?.[3] ?? "";
    if (open === undefined && inner === undefined && mark !== "") {
      endRun();
      open = { indent: match?.[1]?.length ?? 0, mark, language };
    } else if (open !== undefined && mark.startsWith(open.mark) && language === "") {
      endRun();
      open = undefined;
    } else {
      if (open === undefined) inner = fenceAfter(line, inner);
      lines.push(written);
    }
  }
  endRun();
  return runs;
}

export interface ReplyLinks {
  /**
   * A file the reply links or names in inline code becomes a link that opens
   * it (see `citedFilePathFromReplyLink`).
   */
  readonly citedFiles?: boolean;
  /**
   * Whether this phone lists a thread, so a link that names it can open it (see
   * `threadIdFromReplyLink`). A link to any other thread reads as its words.
   */
  readonly listsThread?: (threadId: string) => boolean;
}

/** A reply as prose for the system's text and code for its own block. */
export function replySegments(text: string, options?: ReplyLinks): ReadonlyArray<ReplySegment> {
  return splitAtFences(text).flatMap((run): ReadonlyArray<ReplySegment> => {
    if (run.kind === "code") return [run];
    const written = run.markdown.replace(/^\n+|\s+$/g, "");
    const markdown = withoutRemoteMedia(withLinksSettled(written, options ?? {}));
    return markdown.length === 0 ? [] : [{ kind: "prose", markdown }];
  });
}

/**
 * Split already sanitised prose only at independent paragraph boundaries.
 * References, HTML and nested fences can reach across blank lines. Keep them
 * in one renderer. Preserve loose lists, indentation and heading margins too.
 * A large paste must not create an unbounded number of native text views.
 */
export function liveParagraphs(markdown: string): ReadonlyArray<string> {
  if (!markdown.includes("\n\n") || /^(?: {0,3}\[.+\]:|\s*<)|`{3}|~{3}/m.test(markdown))
    return [markdown];
  const paragraphs: string[] = [];
  let start = 0;
  for (const gap of markdown.matchAll(/\n{2,}/g)) {
    const next = gap.index + gap[0].length;
    if (/^(?:\s|[#>]|[-*+]\s|\d{1,9}[.)]\s)/.test(markdown.slice(next, next + 12))) continue;
    paragraphs.push(markdown.slice(start, gap.index));
    start = next;
    if (paragraphs.length === 63) break;
  }
  paragraphs.push(markdown.slice(start));
  return paragraphs;
}

/**
 * A person's message as they typed it: only a fenced block is taken apart, and
 * every other line break, indent, number and mark stays. A blank line beside a
 * block is the room the block already keeps around itself.
 */
export function sentSegments(text: string): ReadonlyArray<ReplySegment> {
  const runs = splitAtFences(text);
  return runs.flatMap((run, index): ReadonlyArray<ReplySegment> => {
    if (run.kind === "code") return [run];
    let markdown = run.markdown;
    if (index > 0) markdown = markdown.replace(/^[ \t]*\n/, "");
    if (index < runs.length - 1) markdown = markdown.replace(/\n[ \t]*$/, "");
    return runs.length > 1 && markdown.trim() === "" ? [] : [{ kind: "prose", markdown }];
  });
}

// Invisible, and enough to stop the two characters around it being read as one
// piece of syntax.
const APART = "\u200B";

/**
 * A picture in a reply becomes a link to it. Drawing one would have the phone
 * ask an address the reply chose, which tells that address where the person is
 * and when they read it.
 *
 * The plain form is rewritten so that it reads well. Every other way to write a
 * picture (nested brackets, references, unbalanced code) starts with the same
 * two characters, so parting those wherever they are left is what holds. Markup
 * that loads something is parted the same way.
 */
function withoutRemoteMedia(markdown: string): string {
  return withoutOtherSchemes(markdown)
    .replace(
      /(^|[^`\\])!\[([^[\]\n\\]{0,300})\]\(([^\s()<>]{1,2000})(?:[ \t]+["'][^"'\n]{0,300}["'])?\)/g,
      (_whole, before: string, alt: string, url: string) =>
        `${before}[${alt.trim() === "" ? url : alt}](${url})`,
    )
    .replaceAll("![", `!${APART}[`)
    .replace(
      /<(?=\/?(?:img|image|video|audio|source|track|picture|iframe|object|embed|svg|link|style)\b)/gi,
      `<${APART}`,
    );
}

// What is not the start of a web address and has, near its start, what a scheme
// needs: its colon, or a character Markdown reads as another one.
const OTHER_SCHEME = /(?!https?:\/\/)[^\s)]{0,100}?[:&\\%]/.source;

/**
 * A link in a reply leads to a web page or nowhere. The system opens some
 * schemes by itself, a call or another app, so any other is no link at all. A
 * destination is read as it is written, before Markdown's own escapes, so one
 * that uses them to spell a scheme is not a link either. Nothing is consumed
 * past the mark that makes a link, so one cannot hide behind another.
 */
function withoutOtherSchemes(markdown: string): string {
  return (
    markdown
      // Markdown skips white space, and a quote's own mark on the next line.
      .replace(
        new RegExp(`\\](?=[(:][\\s>]*(?![\\s>])(?:<\\s*(?!\\s)|(?!<))${OTHER_SCHEME})`, "gi"),
        `]${APART}`,
      )
      .replace(/<(?=[a-z][a-z0-9+.-]*:)(?!https?:\/\/)/gi, `<${APART}`)
      .replace(/<(?=[^\s<>@]{1,300}@)/g, `<${APART}`)
      // Written bare, these become links too.
      .replace(/\b(mailto|ftp):(?=\S)/gi, `$1${APART}:`)
  );
}

/**
 * A file link's target as this view writes it: a fragment naming the path in
 * hexadecimal. A path's own target would not survive what comes after: a line
 * suffix's colon or a percent-encoded space reads as a scheme there, and the
 * link is taken away.
 */
const CITED_FILE_LINK = "#octant-file-";

/** A thread link's target as this view writes it: `octant:` would read as another app's address. */
const THREAD_LINK = "#octant-thread-";
const THREAD_ID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";

// A link to a thread, whose title may hold brackets of its own; a link or a
// picture with its target; or a code span. Whichever starts first.
const LINK_OR_CODE = new RegExp(
  [
    `\\[((?:[^[\\]\\n]|\\[[^[\\]\\n]{0,300}\\]){1,300})\\]\\(octant:thread/(${THREAD_ID})\\)`,
    /(!?)\[([^[\]\n]{0,300})\]\(([^()\n]{1,4100})\)/.source,
    "(`+)([^`\\n]{1,4100}?)\\6(?!`)",
  ].join("|"),
  "g",
);
// What Markdown accepts between a link's parentheses: an address, bare or in
// angle brackets, and a title.
const TARGET = /^\s*(?:<([^<>]*)>|([^\s<>]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*$/;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const LIST_MARK = /^\s*(?:[-*+]|\d{1,9}[.)])\s/;

/**
 * Settles what each link that is not to a web page does. A thread this phone
 * lists is a link that opens it. With `citedFiles`, the files a reply cites
 * become links to them: a link whose target is a path, and inline code that
 * reads as one with a folder (`src/app.ts:42`). Every other link to a thread, a
 * path or a place in the page opens nothing here, so it reads as its words.
 * Code the prose still holds stays as it was written.
 */
function withLinksSettled(markdown: string, links: ReplyLinks): string {
  let fence: string | undefined;
  let list = false;
  return markdown
    .split("\n")
    .map((line) => {
      const before = fence;
      fence = fenceAfter(line, fence);
      if (before !== undefined || fence !== undefined) return line;
      if (LIST_MARK.test(line)) list = true;
      else if (/^\S/.test(line)) list = false;
      const indentedCode = !list && /^(?: {4}|\t)/.test(line);
      return indentedCode ? line : lineWithLinksSettled(line, links);
    })
    .join("\n");
}

function lineWithLinksSettled(line: string, links: ReplyLinks): string {
  const citedFiles = links.citedFiles === true;
  return line.replace(
    LINK_OR_CODE,
    (
      whole: string,
      threadTitle: string | undefined,
      threadId: string | undefined,
      bang: string | undefined,
      words: string | undefined,
      target: string | undefined,
      ticks: string | undefined,
      code: string | undefined,
    ) => {
      if (threadTitle !== undefined && threadId !== undefined) {
        return links.listsThread?.(threadId) === true
          ? `[${threadTitle}](${THREAD_LINK}${threadId})`
          : threadTitle;
      }
      if (ticks !== undefined) {
        const file = citedFiles && code !== undefined ? citedFileFromCode(code) : undefined;
        return file === undefined ? whole : `[${whole}](${citedFileLink(file.path)})`;
      }
      if (bang === "!" || words === undefined || target === undefined) return whole;
      const [, bracketed, bare] = TARGET.exec(target) ?? [];
      const address = bracketed ?? bare;
      if (address === undefined) return whole;
      const file = citedFileFromHref(address);
      if (file !== undefined && citedFiles) return `[${words}](${citedFileLink(file.path)})`;
      if (file === undefined && SCHEME.test(address)) return whole;
      return words.trim() === "" ? address : words;
    },
  );
}

function citedFileLink(path: string): string {
  const hex = Array.from(new TextEncoder().encode(path), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${CITED_FILE_LINK}${hex}`;
}

/** The thread a link this view made opens, or nothing for any other link. */
export function threadIdFromReplyLink(url: string): string | undefined {
  return url.startsWith(THREAD_LINK) ? url.slice(THREAD_LINK.length) : undefined;
}

/** The path a file link this view made opens, or nothing for any other link. */
export function citedFilePathFromReplyLink(url: string): string | undefined {
  if (!url.startsWith(CITED_FILE_LINK)) return undefined;
  const hex = url.slice(CITED_FILE_LINK.length);
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/u.test(hex)) return undefined;
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return new TextDecoder().decode(bytes);
}
