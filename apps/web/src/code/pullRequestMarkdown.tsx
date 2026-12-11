import { useState } from "react";
import { Markdown } from "../markdown/Markdown";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import type { StatusTone } from "@octant/theme/status-presentation";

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

/**
 * Splits raw GitHub markdown into fenced code blocks and prose runs so HTML
 * preprocessing (comment stripping, `<br>` normalization, `<details>` parsing)
 * never mutates code samples inside fenced blocks.
 */
function splitByFences(
  raw: string,
): ReadonlyArray<{ readonly fenced: boolean; readonly text: string }> {
  const lines = raw.split(/\r?\n/);
  const parts: Array<{ readonly fenced: boolean; readonly text: string }> = [];
  let buffer: string[] = [];
  let fence: string | undefined;

  const flush = (fenced: boolean) => {
    if (buffer.length === 0) return;
    parts.push({ fenced, text: buffer.join("\n") });
    buffer = [];
  };

  for (const line of lines) {
    const opener = FENCE_OPEN.exec(line)?.[1];
    if (fence === undefined) {
      if (opener !== undefined) {
        flush(false);
        fence = opener;
        buffer.push(line);
      } else {
        buffer.push(line);
      }
    } else {
      buffer.push(line);
      if (
        opener !== undefined &&
        opener[0] === fence[0] &&
        opener.length >= fence.length &&
        line.trim() === opener
      ) {
        flush(true);
        fence = undefined;
      }
    }
  }
  flush(fence !== undefined);
  return parts;
}

/** Strips HTML comments and normalizes `<br>` tags outside fenced code blocks. */
export function cleanPullRequestMarkdownProse(raw: string): string {
  return splitByFences(raw)
    .map((part) => {
      if (part.fenced) return part.text;
      return part.text
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<br\s*\/?>/gi, "  \n")
        .replace(/\n{3,}/g, "\n\n");
    })
    .join("\n")
    .trim();
}

function stripInlineHtmlTags(input: string): string {
  return input
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const DETAILS_OPEN_RE = /<details\b([^>]*)>/i;
const DETAILS_CLOSE_RE = /<\/details>/i;
const SUMMARY_RE = /<summary\b[^>]*>([\s\S]*?)<\/summary>/i;

/**
 * Parses GitHub-flavored PR markdown into prose segments and top-level
 * `<details><summary>...</summary>...</details>` disclosures. Fenced code
 * blocks are preserved verbatim; comments and `<br>` tags outside fences are
 * normalized so automated PR templates read cleanly.
 */
export function parsePullRequestMarkdown(raw: string): ReadonlyArray<PullRequestMarkdownSegment> {
  const cleaned = cleanPullRequestMarkdownProse(raw);
  if (cleaned.length === 0) return [];

  // Mask fenced blocks with unique sentinels so `<details>` matching only sees prose.
  const fencedBlocks: string[] = [];
  const masked = splitByFences(cleaned)
    .map((part) => {
      if (!part.fenced) return part.text;
      const index = fencedBlocks.length;
      fencedBlocks.push(part.text);
      return `@@OCTANT_FENCE_${String(index)}@@`;
    })
    .join("\n");

  const unmask = (text: string): string =>
    text.replace(/@@OCTANT_FENCE_(\d+)@@/g, (_match, rawIndex: string) => {
      const index = Number(rawIndex);
      return fencedBlocks[index] ?? "";
    });

  const segments: Array<PullRequestMarkdownSegment> = [];
  let cursor = 0;

  while (cursor < masked.length) {
    const rest = masked.slice(cursor);
    const openMatch = DETAILS_OPEN_RE.exec(rest);
    if (openMatch === null) {
      const trailing = unmask(rest).trim();
      if (trailing.length > 0) segments.push({ kind: "markdown", body: trailing });
      break;
    }

    const before = unmask(rest.slice(0, openMatch.index)).trim();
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
      const fallback = unmask(masked.slice(cursor + openMatch.index)).trim();
      if (fallback.length > 0) segments.push({ kind: "markdown", body: fallback });
      break;
    }

    const inner = unmask(masked.slice(bodyStart, closeStart));
    const summaryMatch = SUMMARY_RE.exec(inner);
    const summary =
      summaryMatch === null ? "Details" : stripInlineHtmlTags(summaryMatch[1] ?? "") || "Details";
    const disclosureBody =
      summaryMatch === null
        ? inner.trim()
        : `${inner.slice(0, summaryMatch.index)}${inner.slice(summaryMatch.index + summaryMatch[0].length)}`.trim();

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

/** First non-empty plain-text line of a markdown body, for collapsed comment previews. */
export function firstPlainLine(body: string): string {
  const cleaned = cleanPullRequestMarkdownProse(body);
  for (const rawLine of cleaned.split("\n")) {
    const line = rawLine
      .replace(/^#+\s*/, "")
      .replace(/^[-*+>\s]+/, "")
      .replace(/[*_`~]/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (line.length > 0) return line;
  }
  return "";
}

export function PullRequestMarkdown(props: { readonly body: string; readonly className?: string }) {
  const segments = parsePullRequestMarkdown(props.body);
  if (segments.length === 0) return null;
  if (segments.length === 1 && segments[0]?.kind === "markdown") {
    return (
      <Markdown
        body={segments[0].body}
        {...(props.className === undefined ? {} : { className: props.className })}
        skipHtml
      />
    );
  }
  return (
    <div className={props.className ? `pr-md ${props.className}` : "pr-md"}>
      {segments.map((segment, index) =>
        segment.kind === "markdown" ? (
          <Markdown body={segment.body} key={`md-${String(index)}`} skipHtml />
        ) : (
          <PullRequestDisclosure
            body={segment.body}
            defaultOpen={segment.defaultOpen}
            key={`disc-${String(index)}`}
            summary={segment.summary}
          />
        ),
      )}
    </div>
  );
}

function PullRequestDisclosure(props: {
  readonly summary: string;
  readonly body: string;
  readonly defaultOpen: boolean;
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
          <PullRequestMarkdown body={props.body} />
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
