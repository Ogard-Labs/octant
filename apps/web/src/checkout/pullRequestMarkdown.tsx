import { MARKDOWN_TARGET } from "@octant/domain/markdown-words";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Markdown } from "../markdown/Markdown";
import { MarkdownLinkActionsContext } from "../markdown/markdownLinkActions";
import { ChevronLeft, ChevronRight, ExternalLink, Image, X } from "../ui/icons";
import { OctantButton, OctantIconButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantDialog } from "../ui/base/OctantDialog";
import { DialogPresenceContext } from "../ui/base/OctantDialogPresence";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import type { StatusTone } from "@octant/theme/status-presentation";

export interface PullRequestImageRef {
  readonly src: string;
  readonly alt: string;
}

const PullRequestImageLightboxContext = createContext<
  ((image: PullRequestImageRef) => void) | undefined
>(undefined);

export type PullRequestMarkdownSegment =
  | { readonly kind: "markdown"; readonly body: string }
  | {
      readonly kind: "disclosure";
      readonly summary: string;
      readonly body: string;
      readonly defaultOpen: boolean;
    };

export interface ReviewFindingCallout {
  readonly severity: "high" | "medium" | "low";
  readonly label: string;
  readonly tone: StatusTone;
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const BLANK_LINE = /^[ \t]*$/;
const INDENTED_CODE_LINE = /^(?: {4}|\t)/;
const LIST_ITEM_START = /^ {0,3}(?:[-*+]|\d+[.)])(?:\s|$)/;

/**
 * Splits raw GitHub markdown into code blocks (fenced blocks and
 * blank-line-separated 4-space/tab indented code blocks) and prose runs so
 * HTML preprocessing (comment stripping, `<br>` normalization, `<details>`
 * parsing, image extraction) never mutates code samples.
 */
function splitByCodeBlocks(
  raw: string,
): ReadonlyArray<{ readonly codeBlock: boolean; readonly text: string }> {
  const lines = raw.split(/\r?\n/);
  const parts: Array<{ readonly codeBlock: boolean; readonly text: string }> = [];
  let buffer: string[] = [];
  let fence: string | undefined;
  let inIndentedCode = false;
  let pendingBlanks: string[] = [];
  let sawBlankOrStart = true;
  let inList = false;

  const flush = (codeBlock: boolean) => {
    if (buffer.length === 0) return;
    parts.push({ codeBlock, text: buffer.join("\n") });
    buffer = [];
  };

  for (const line of lines) {
    if (fence !== undefined) {
      buffer.push(line);
      const closer = FENCE_OPEN.exec(line)?.[1];
      if (
        closer !== undefined &&
        closer[0] === fence[0] &&
        closer.length >= fence.length &&
        line.trim() === closer
      ) {
        flush(true);
        fence = undefined;
        sawBlankOrStart = true;
        inList = false;
      }
      continue;
    }

    if (inIndentedCode) {
      if (BLANK_LINE.test(line)) {
        pendingBlanks.push(line);
        continue;
      }
      if (INDENTED_CODE_LINE.test(line)) {
        buffer.push(...pendingBlanks, line);
        pendingBlanks = [];
        continue;
      }
      flush(true);
      inIndentedCode = false;
      if (pendingBlanks.length > 0) {
        buffer.push(...pendingBlanks);
        pendingBlanks = [];
        sawBlankOrStart = true;
      } else {
        sawBlankOrStart = false;
      }
      inList = false;
    }

    const opener = FENCE_OPEN.exec(line)?.[1];
    if (opener !== undefined) {
      flush(false);
      fence = opener;
      buffer.push(line);
      sawBlankOrStart = false;
      inList = false;
      continue;
    }

    if (BLANK_LINE.test(line)) {
      buffer.push(line);
      sawBlankOrStart = true;
      continue;
    }

    if (sawBlankOrStart && !inList && INDENTED_CODE_LINE.test(line)) {
      flush(false);
      inIndentedCode = true;
      buffer.push(line);
      sawBlankOrStart = false;
      continue;
    }

    buffer.push(line);
    if (LIST_ITEM_START.test(line)) {
      inList = true;
    } else if (!/^(?: {2,}|\t)/.test(line)) {
      inList = false;
    }
    sawBlankOrStart = false;
  }

  if (inIndentedCode) {
    flush(true);
    if (pendingBlanks.length > 0) {
      parts.push({ codeBlock: false, text: pendingBlanks.join("\n") });
    }
  } else {
    flush(fence !== undefined);
  }
  return parts;
}

/**
 * Finds the exclusive end offset of a CommonMark inline code span starting at
 * `start` (which must point to a backtick), or `-1` if no matching backtick run
 * closes it before a blank line.
 */
function findInlineCodeSpanEnd(text: string, start: number): number {
  let tickEnd = start + 1;
  while (tickEnd < text.length && text[tickEnd] === "`") tickEnd += 1;
  const tickLen = tickEnd - start;
  let scan = tickEnd;
  while (scan < text.length) {
    if (text[scan] === "\n" && text[scan + 1] === "\n") return -1;
    if (text[scan] !== "`") {
      scan += 1;
      continue;
    }
    let runEnd = scan + 1;
    while (runEnd < text.length && text[runEnd] === "`") runEnd += 1;
    if (runEnd - scan === tickLen) return runEnd;
    scan = runEnd;
  }
  return -1;
}

/**
 * Splits a non-fenced markdown block into inline code spans and plain prose
 * runs so HTML preprocessing never mutates or reinterprets backtick-quoted
 * examples like `` `<br>` ``, `` `<!-- marker -->` ``, or `` `<details>` ``.
 */
function splitInlineCode(
  prose: string,
): ReadonlyArray<{ readonly code: boolean; readonly text: string }> {
  const parts: Array<{ readonly code: boolean; readonly text: string }> = [];
  let cursor = 0;
  let plainStart = 0;
  const pushPlain = (end: number) => {
    if (end > plainStart) parts.push({ code: false, text: prose.slice(plainStart, end) });
  };

  while (cursor < prose.length) {
    const ch = prose[cursor];
    if (ch === "\\") {
      cursor += 2;
      continue;
    }
    if (ch !== "`") {
      cursor += 1;
      continue;
    }
    const spanEnd = findInlineCodeSpanEnd(prose, cursor);
    if (spanEnd >= 0) {
      pushPlain(cursor);
      parts.push({ code: true, text: prose.slice(cursor, spanEnd) });
      cursor = spanEnd;
      plainStart = spanEnd;
    } else {
      let runEnd = cursor + 1;
      while (runEnd < prose.length && prose[runEnd] === "`") runEnd += 1;
      cursor = runEnd;
    }
  }

  pushPlain(prose.length);
  return parts;
}

/**
 * Removes HTML comments (`<!-- ... -->`) outside inline code spans until a
 * fixed point so nested or reconstructed comment openers (such as `<!<!--->`)
 * never survive preprocessing while inline code examples stay intact.
 */
function stripProseHtmlComments(block: string): string {
  let text = block;
  for (;;) {
    let changed = false;
    let out = "";
    let i = 0;
    while (i < text.length) {
      if (text[i] === "\\") {
        out += text.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (text[i] === "`") {
        const spanEnd = findInlineCodeSpanEnd(text, i);
        if (spanEnd >= 0) {
          out += text.slice(i, spanEnd);
          i = spanEnd;
          continue;
        }
        let runEnd = i + 1;
        while (runEnd < text.length && text[runEnd] === "`") runEnd += 1;
        out += text.slice(i, runEnd);
        i = runEnd;
        continue;
      }
      if (text.startsWith("<!--", i)) {
        const closeIndex = text.indexOf("-->", i + 4);
        if (closeIndex >= 0) {
          i = closeIndex + 3;
          changed = true;
          continue;
        }
      }
      out += text[i];
      i += 1;
    }
    if (!changed) return out;
    text = out;
  }
}

function trimBlankLines(text: string): string {
  if (/^[ \t\r\n]*$/.test(text)) return "";
  return text.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
}

/** Strips HTML comments and normalizes `<br>` tags outside code blocks and inline code. */
export function cleanPullRequestMarkdownProse(raw: string): string {
  return trimBlankLines(
    splitByCodeBlocks(raw)
      .map((part) => {
        if (part.codeBlock) return part.text;
        const withoutComments = stripProseHtmlComments(part.text);
        const normalized = splitInlineCode(withoutComments)
          .map((chunk) => (chunk.code ? chunk.text : chunk.text.replace(/<br\s*\/?>/gi, "  \n")))
          .join("");
        return normalized.replace(/\n{3,}/g, "\n\n");
      })
      .join("\n"),
  );
}

function stripInlineHtmlTags(input: string): string {
  return input
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const LINK_DEFINITION_START_RE = /^ {0,3}\[(?!\^)[^\]]+\]:(.*)$/;
const LINK_DEFINITION_TITLE_LINE_RE = /^ {0,3}(?:"[^"]*"|'[^']*'|\([^)]*\))\s*$/;

/**
 * Extracts Markdown link reference definitions (`[label]: url "title"`) outside
 * fenced code blocks so reference-style links keep resolving even when a
 * `<details>` disclosure splits a document into multiple `<Markdown>` mounts.
 */
function extractLinkReferenceDefinitions(cleaned: string): string {
  const definitions: string[] = [];
  for (const part of splitByCodeBlocks(cleaned)) {
    if (part.codeBlock) continue;
    const proseOnly = splitInlineCode(part.text)
      .map((chunk) => (chunk.code ? "" : chunk.text))
      .join("");
    const lines = proseOnly.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? "";
      const match = LINK_DEFINITION_START_RE.exec(line);
      if (match === null) continue;
      const entry = [line];
      const remainder = (match[1] ?? "").trim();
      if (remainder.length === 0 && i + 1 < lines.length) {
        const destinationLine = lines[i + 1] ?? "";
        if (destinationLine.trim().length > 0) {
          entry.push(destinationLine);
          i += 1;
        }
      }
      if (i + 1 < lines.length && LINK_DEFINITION_TITLE_LINE_RE.test(lines[i + 1] ?? "")) {
        entry.push(lines[i + 1] ?? "");
        i += 1;
      }
      definitions.push(entry.join("\n"));
    }
  }
  return definitions.join("\n");
}

function withReferenceDefinitions(body: string, definitions: string | undefined): string {
  if (definitions === undefined || definitions.length === 0 || body.trim().length === 0) {
    return body;
  }
  return `${body}\n\n${definitions}`;
}

const DETAILS_OPEN_RE = /<details\b([^>]*)>/i;
const DETAILS_CLOSE_RE = /<\/details>/i;
const SUMMARY_RE = /<summary\b[^>]*>([\s\S]*?)<\/summary>/i;

/**
 * Parses GitHub-flavored PR markdown into prose segments and top-level
 * `<details><summary>...</summary>...</details>` disclosures. Fenced code
 * blocks and inline code spans are preserved verbatim; comments and `<br>` tags
 * outside code are normalized so automated PR templates read cleanly.
 */
export function parsePullRequestMarkdown(raw: string): ReadonlyArray<PullRequestMarkdownSegment> {
  const cleaned = cleanPullRequestMarkdownProse(raw);
  if (cleaned.length === 0) return [];

  // Mask fenced blocks and inline code spans with collision-free sentinels so
  // `<details>` / `<summary>` matching only inspects prose.
  let sentinelPrefix = "@@OCTANT_CODE_";
  while (cleaned.includes(sentinelPrefix)) sentinelPrefix += "_";
  const sentinelPattern = new RegExp(`${sentinelPrefix}(\\d+)@@`, "g");

  const codeSpans: string[] = [];
  const maskCode = (code: string): string => {
    const index = codeSpans.length;
    codeSpans.push(code);
    return `${sentinelPrefix}${String(index)}@@`;
  };

  const masked = splitByCodeBlocks(cleaned)
    .map((part) => {
      if (part.codeBlock) return maskCode(part.text);
      return splitInlineCode(part.text)
        .map((chunk) => (chunk.code ? maskCode(chunk.text) : chunk.text))
        .join("");
    })
    .join("\n");

  const unmask = (text: string): string =>
    text.replace(sentinelPattern, (_match, rawIndex: string) => {
      const index = Number(rawIndex);
      return codeSpans[index] ?? "";
    });

  const segments: Array<PullRequestMarkdownSegment> = [];
  let cursor = 0;

  while (cursor < masked.length) {
    const rest = masked.slice(cursor);
    const openMatch = DETAILS_OPEN_RE.exec(rest);
    if (openMatch === null) {
      const trailing = trimBlankLines(unmask(rest));
      if (trailing.length > 0) segments.push({ kind: "markdown", body: trailing });
      break;
    }

    const before = trimBlankLines(unmask(rest.slice(0, openMatch.index)));
    if (before.length > 0) segments.push({ kind: "markdown", body: before });

    const openAttrs = openMatch[1] ?? "";
    const defaultOpen = /\bopen\b/i.test(openAttrs);
    const bodyStart = cursor + openMatch.index + openMatch[0].length;

    // Track nested <details> depth so nested disclosures stay intact inside their parent.
    let depth = 1;
    let scan = bodyStart;
    let closeStart = -1;
    let closeEnd = -1;
    while (scan < masked.length && depth > 0) {
      const slice = masked.slice(scan);
      const nextOpen = DETAILS_OPEN_RE.exec(slice);
      const nextClose = DETAILS_CLOSE_RE.exec(slice);
      if (nextClose === null) break;
      if (nextOpen !== null && nextOpen.index < nextClose.index) {
        depth += 1;
        scan += nextOpen.index + nextOpen[0].length;
      } else {
        depth -= 1;
        if (depth === 0) {
          closeStart = scan + nextClose.index;
          closeEnd = closeStart + nextClose[0].length;
        }
        scan += nextClose.index + nextClose[0].length;
      }
    }

    if (closeStart < 0) {
      // Unclosed `<details>`: render the remainder as plain markdown rather than dropping text.
      const fallback = trimBlankLines(unmask(masked.slice(cursor + openMatch.index)));
      if (fallback.length > 0) segments.push({ kind: "markdown", body: fallback });
      break;
    }

    const maskedInner = masked.slice(bodyStart, closeStart);
    const summaryMatch = SUMMARY_RE.exec(maskedInner);
    const summary =
      summaryMatch === null
        ? "Details"
        : unmask(stripInlineHtmlTags(summaryMatch[1] ?? "")) || "Details";
    const disclosureBody = trimBlankLines(
      unmask(
        summaryMatch === null
          ? maskedInner
          : `${maskedInner.slice(0, summaryMatch.index)}${maskedInner.slice(summaryMatch.index + summaryMatch[0].length)}`,
      ),
    );

    segments.push({
      kind: "disclosure",
      summary,
      body: disclosureBody,
      defaultOpen,
    });
    cursor = closeEnd;
  }

  return segments;
}

const HIGH_SEVERITY_RE =
  /(?:^|\s)(?:\*\*)?(?:\[?(?:P0|P1|HIGH|CRITICAL|BLOCKER|SEVERE)\]?|🔴|🚨)(?:\*\*)?(?=[\s:)\]-]|$)/iu;
const MEDIUM_SEVERITY_RE =
  /(?:^|\s)(?:\*\*)?(?:\[?(?:P2|MEDIUM|WARNING|WARN)\]?|🟡|🟠|⚠️)(?:\*\*)?(?=[\s:)\]-]|$)/iu;
const LOW_SEVERITY_RE =
  /(?:^|\s)(?:\*\*)?(?:\[?(?:P3|P4|LOW|NIT|SUGGESTION|INFO)\]?|🔵|ℹ️)(?:\*\*)?(?=[\s:)\]-]|$)/iu;

/**
 * Inspects the opening lines of a GitHub review or comment to surface
 * structured severity markers from automated reviewers as a crisp chip.
 */
export function detectReviewFindingCallout(body: string): ReviewFindingCallout | undefined {
  const lead = cleanPullRequestMarkdownProse(body).slice(0, 260);
  if (lead.length === 0) return undefined;
  const firstLines = lead.split("\n").slice(0, 3).join("\n");
  if (HIGH_SEVERITY_RE.test(firstLines)) {
    return { severity: "high", label: "High", tone: "negative" };
  }
  if (MEDIUM_SEVERITY_RE.test(firstLines)) {
    return { severity: "medium", label: "Medium", tone: "held" };
  }
  if (LOW_SEVERITY_RE.test(firstLines)) {
    return { severity: "low", label: "Low", tone: "neutral" };
  }
  return undefined;
}

const MARKDOWN_LINK = new RegExp(String.raw`!?\[([^\]]*)\]${MARKDOWN_TARGET}`, "g");

/** First non-empty plain-text line of a markdown body, for collapsed comment previews. */
export function firstPlainLine(body: string): string {
  const cleaned = cleanPullRequestMarkdownProse(body);
  for (const rawLine of cleaned.split("\n")) {
    const line = rawLine
      .replace(/^#+\s*/, "")
      .replace(/^[-*+>\s]+/, "")
      .replace(/[*_`~]/g, "")
      .replace(MARKDOWN_LINK, "$1")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (line.length > 0) return line;
  }
  return "";
}

const MARKDOWN_IMAGE_RE = /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)(?:\s+"[^"]*")?\)/gi;
const HTML_IMAGE_RE = /<img\b[^>]*>/gi;

function extractHtmlAttribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

function safeImageHttpUrl(raw: string): string | undefined {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Extracts valid `http(s)` screenshot/image references outside fenced code
 * blocks so a PR reader can offer click-to-zoom lightbox inspection without
 * auto-fetching remote images during initial render.
 */
export function extractPullRequestImages(raw: string): ReadonlyArray<PullRequestImageRef> {
  const seen = new Set<string>();
  const images: PullRequestImageRef[] = [];
  const push = (rawSrc: string | undefined, rawAlt: string | undefined) => {
    if (rawSrc === undefined) return;
    const src = safeImageHttpUrl(rawSrc);
    if (src === undefined || seen.has(src)) return;
    seen.add(src);
    const cleanedAlt = rawAlt?.trim() ?? "";
    images.push({
      src,
      alt: cleanedAlt.length > 0 ? cleanedAlt : `Screenshot ${String(images.length + 1)}`,
    });
  };
  for (const part of splitByCodeBlocks(raw)) {
    if (part.codeBlock) continue;
    const stripped = stripProseHtmlComments(part.text);
    for (const chunk of splitInlineCode(stripped)) {
      if (chunk.code) continue;
      MARKDOWN_IMAGE_RE.lastIndex = 0;
      for (
        let match = MARKDOWN_IMAGE_RE.exec(chunk.text);
        match !== null;
        match = MARKDOWN_IMAGE_RE.exec(chunk.text)
      ) {
        push(match[2], match[1]);
      }
      HTML_IMAGE_RE.lastIndex = 0;
      for (
        let match = HTML_IMAGE_RE.exec(chunk.text);
        match !== null;
        match = HTML_IMAGE_RE.exec(chunk.text)
      ) {
        push(extractHtmlAttribute(match[0], "src"), extractHtmlAttribute(match[0], "alt"));
      }
    }
  }
  return images;
}

export function PullRequestImageGalleryProvider(props: {
  readonly images: ReadonlyArray<PullRequestImageRef>;
  readonly children: ReactNode;
}) {
  const linkActions = useContext(MarkdownLinkActionsContext);
  const [activeIndex, setActiveIndex] = useState<number | undefined>(undefined);
  const openImage = (target: PullRequestImageRef) => {
    const index = props.images.findIndex((candidate) => candidate.src === target.src);
    setActiveIndex(index >= 0 ? index : 0);
  };
  const active = activeIndex === undefined ? undefined : props.images[activeIndex];
  const count = props.images.length;
  // Put away with its page under Settings, it leaves the window's keys alone.
  const shown = useContext(DialogPresenceContext).open;

  useEffect(() => {
    if (activeIndex === undefined || count < 2 || !shown) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setActiveIndex((current) =>
          current === undefined ? undefined : (current - 1 + count) % count,
        );
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setActiveIndex((current) => (current === undefined ? undefined : (current + 1) % count));
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [activeIndex, count, shown]);

  return (
    <PullRequestImageLightboxContext.Provider value={openImage}>
      {props.children}
      <OctantDialog
        className="pr-lightbox"
        label={active?.alt ?? "Pull request image"}
        onClose={() => setActiveIndex(undefined)}
        open={active !== undefined}
      >
        {active === undefined ? null : (
          <div className="pr-lightbox__frame">
            <header className="pr-lightbox__head">
              <div className="pr-lightbox__caption">
                <h2 className="pr-lightbox__title">{active.alt}</h2>
                {count > 1 && activeIndex !== undefined ? (
                  <span className="pr-lightbox__counter">
                    {activeIndex + 1} / {count}
                  </span>
                ) : null}
              </div>
              <div className="pr-lightbox__actions">
                {count > 1 ? (
                  <>
                    <OctantIconButton
                      label="Previous image"
                      onClick={() =>
                        setActiveIndex((current) =>
                          current === undefined ? undefined : (current - 1 + count) % count,
                        )
                      }
                      size="icon-sm"
                      variant="ghost"
                    >
                      <ChevronLeft aria-hidden="true" size={16} />
                    </OctantIconButton>
                    <OctantIconButton
                      label="Next image"
                      onClick={() =>
                        setActiveIndex((current) =>
                          current === undefined ? undefined : (current + 1) % count,
                        )
                      }
                      size="icon-sm"
                      variant="ghost"
                    >
                      <ChevronRight aria-hidden="true" size={16} />
                    </OctantIconButton>
                  </>
                ) : null}
                {linkActions !== undefined ? (
                  <OctantIconButton
                    label="Open image in browser"
                    onClick={() => linkActions.openExternal(active.src)}
                    size="icon-sm"
                    variant="ghost"
                  >
                    <ExternalLink aria-hidden="true" size={16} />
                  </OctantIconButton>
                ) : (
                  <a
                    aria-label="Open image in browser"
                    className={octantButtonClassName({ variant: "ghost", size: "icon-sm" })}
                    href={active.src}
                    rel="noreferrer"
                    target="_blank"
                  >
                    <ExternalLink aria-hidden="true" size={16} />
                  </a>
                )}
                <OctantIconButton
                  label="Close image preview"
                  onClick={() => setActiveIndex(undefined)}
                  size="icon-sm"
                  variant="ghost"
                >
                  <X aria-hidden="true" size={16} />
                </OctantIconButton>
              </div>
            </header>
            <div className="pr-lightbox__stage">
              <img
                alt={active.alt}
                className="pr-lightbox__img"
                referrerPolicy="no-referrer"
                src={active.src}
              />
            </div>
          </div>
        )}
      </OctantDialog>
    </PullRequestImageLightboxContext.Provider>
  );
}

export function PullRequestMarkdown(props: {
  readonly body: string;
  readonly className?: string;
  readonly inheritedReferenceDefs?: string;
}) {
  const segments = parsePullRequestMarkdown(props.body);
  const images = extractPullRequestImages(props.body);
  const openLightbox = useContext(PullRequestImageLightboxContext);
  const [localImage, setLocalImage] = useState<PullRequestImageRef | undefined>(undefined);
  if (segments.length === 0 && images.length === 0) return null;
  const hasDisclosure = segments.some((segment) => segment.kind === "disclosure");
  const ownDefinitions = hasDisclosure
    ? extractLinkReferenceDefinitions(cleanPullRequestMarkdownProse(props.body))
    : "";
  const combinedDefinitions = [ownDefinitions, props.inheritedReferenceDefs ?? ""]
    .filter((entry) => entry.length > 0)
    .join("\n");
  const imageStrip =
    images.length === 0 ? null : (
      <div aria-label="Pull request screenshots" className="pr-md__images" role="group">
        {images.map((image) => (
          <OctantButton
            key={image.src}
            onClick={() => {
              if (openLightbox !== undefined) openLightbox(image);
              else setLocalImage(image);
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            <Image aria-hidden="true" size={16} />
            <span className="pr-md__image-label">{image.alt}</span>
          </OctantButton>
        ))}
        {openLightbox !== undefined ? null : (
          <OctantDialog
            className="pr-lightbox"
            label={localImage?.alt ?? "Pull request image"}
            onClose={() => setLocalImage(undefined)}
            open={localImage !== undefined}
          >
            {localImage === undefined ? null : (
              <div className="pr-lightbox__frame">
                <header className="pr-lightbox__head">
                  <div className="pr-lightbox__caption">
                    <h2 className="pr-lightbox__title">{localImage.alt}</h2>
                  </div>
                  <div className="pr-lightbox__actions">
                    <OctantIconButton
                      label="Close image preview"
                      onClick={() => setLocalImage(undefined)}
                      size="icon-sm"
                      variant="ghost"
                    >
                      <X aria-hidden="true" size={16} />
                    </OctantIconButton>
                  </div>
                </header>
                <div className="pr-lightbox__stage">
                  <img
                    alt={localImage.alt}
                    className="pr-lightbox__img"
                    referrerPolicy="no-referrer"
                    src={localImage.src}
                  />
                </div>
              </div>
            )}
          </OctantDialog>
        )}
      </div>
    );
  if (segments.length === 1 && segments[0]?.kind === "markdown" && imageStrip === null) {
    return (
      <Markdown
        body={withReferenceDefinitions(segments[0].body, props.inheritedReferenceDefs)}
        {...(props.className === undefined ? {} : { className: props.className })}
        skipHtml
      />
    );
  }
  return (
    <div className={props.className ? `pr-md ${props.className}` : "pr-md"}>
      {segments.map((segment, index) =>
        segment.kind === "markdown" ? (
          <Markdown
            body={withReferenceDefinitions(segment.body, combinedDefinitions)}
            key={`md-${String(index)}`}
            skipHtml
          />
        ) : (
          <PullRequestDisclosure
            body={segment.body}
            defaultOpen={segment.defaultOpen}
            inheritedReferenceDefs={combinedDefinitions}
            key={`disc-${String(index)}`}
            summary={segment.summary}
          />
        ),
      )}
      {imageStrip}
    </div>
  );
}

function PullRequestDisclosure(props: {
  readonly summary: string;
  readonly body: string;
  readonly defaultOpen: boolean;
  readonly inheritedReferenceDefs?: string;
}) {
  const [open, setOpen] = useState(props.defaultOpen);
  return (
    <OctantCollapsible
      chevron="start"
      chevronSize={12}
      className="pr-md__disclosure"
      onToggle={(event) => setOpen(event.currentTarget.open)}
      open={open}
      summary={<span className="pr-md__disclosure-label">{props.summary}</span>}
      summaryClassName="pr-md__disclosure-trigger"
    >
      {props.body.length === 0 ? null : (
        <div className="pr-md__disclosure-body">
          <PullRequestMarkdown
            body={props.body}
            {...(props.inheritedReferenceDefs === undefined
              ? {}
              : { inheritedReferenceDefs: props.inheritedReferenceDefs })}
          />
        </div>
      )}
    </OctantCollapsible>
  );
}

export function ReviewFindingBadge(props: { readonly body: string }) {
  const finding = detectReviewFindingCallout(props.body);
  if (finding === undefined) return null;
  return (
    <OctantStatusChip className="pr-finding-badge" tone={finding.tone}>
      {finding.label}
    </OctantStatusChip>
  );
}
