import { t } from "../language/translate";
export type PullRequestMarkdownBlock =
  | { readonly kind: "markdown"; readonly text: string }
  | { readonly kind: "details"; readonly summary: string; readonly body: string }
  | { readonly kind: "image-link"; readonly alt: string; readonly url: string }
  | {
      readonly kind: "badge";
      readonly severity: "critical" | "high" | "medium" | "low" | "info";
      readonly label: string;
    };

const BR_TAG_RE = /<br\s*\/?>/gi;
const DETAILS_RE =
  /<details(?:\s+[^>]*)?>\s*(?:<summary(?:\s+[^>]*)?>([\s\S]*?)<\/summary>)?([\s\S]*?)<\/details>/gi;
const HTML_IMG_RE = /<img\b[^>]*>/gi;
const MD_IMG_RE = /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)(?:\s+"[^"]*")?\)/g;
const SEVERITY_BADGE_RE =
  /^\s*\[(critical|high|medium|low|note|warning|caution|important|tip)\]\s*:?\s*(.+)$/i;

function readHtmlAttr(tag: string, name: string): string | undefined {
  const re = new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = re.exec(tag);
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Removes HTML comments (`<!-- ... -->`) iteratively until none remain, so
 * nested markers like `<!<!--x-->-- ... -->` cannot reform a comment and
 * unclosed `<!--` tails are dropped cleanly without regex backtracking.
 */
function stripHtmlComments(raw: string): string {
  let current = raw;
  for (;;) {
    const start = current.indexOf("<!--");
    if (start === -1) return current;
    const end = current.indexOf("-->", start + 4);
    if (end === -1) return current.slice(0, start);
    current = current.slice(0, start) + current.slice(end + 3);
  }
}

function normalizeInlineMarkdown(raw: string): string {
  return stripHtmlComments(raw)
    .replace(BR_TAG_RE, "\n")
    .replace(/<\/?(?:p|div|span|center|sub|sup|kbd)[^>]*>/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractImagesAndBadges(text: string): ReadonlyArray<PullRequestMarkdownBlock> {
  const blocks: PullRequestMarkdownBlock[] = [];
  const extractedImages: Array<{ readonly alt: string; readonly url: string }> = [];

  // Replace HTML <img> and remote Markdown images with placeholders so remote
  // hosts are never fetched automatically on the phone; instead they render as
  // explicit confirmation links.
  const withoutHtmlImages = text.replace(HTML_IMG_RE, (tag) => {
    const src = readHtmlAttr(tag, "src")?.trim();
    if (src === undefined || !isSafeHttpUrl(src)) return "";
    const alt = readHtmlAttr(tag, "alt")?.trim() || t("Attached image");
    extractedImages.push({ alt, url: src });
    return "";
  });

  const withoutMdImages = withoutHtmlImages.replace(
    MD_IMG_RE,
    (_full, alt: string, url: string) => {
      if (!isSafeHttpUrl(url)) return "";
      extractedImages.push({ alt: alt.trim() || t("Attached image"), url });
      return "";
    },
  );

  const cleaned = normalizeInlineMarkdown(withoutMdImages);
  if (cleaned.length > 0) {
    const lines = cleaned.split("\n");
    const proseBuffer: string[] = [];
    const flushProse = () => {
      const joined = proseBuffer.join("\n").trim();
      proseBuffer.length = 0;
      if (joined.length > 0) blocks.push({ kind: "markdown", text: joined });
    };
    for (const line of lines) {
      const badgeMatch = SEVERITY_BADGE_RE.exec(line);
      if (badgeMatch !== null && badgeMatch[1] !== undefined && badgeMatch[2] !== undefined) {
        flushProse();
        const rawSeverity = badgeMatch[1].toLowerCase();
        const severity =
          rawSeverity === "critical" || rawSeverity === "caution"
            ? "critical"
            : rawSeverity === "high" || rawSeverity === "warning"
              ? "high"
              : rawSeverity === "medium" || rawSeverity === "important"
                ? "medium"
                : rawSeverity === "low"
                  ? "low"
                  : "info";
        blocks.push({
          kind: "badge",
          severity,
          label: `${badgeMatch[1].toUpperCase()}: ${badgeMatch[2].trim()}`,
        });
      } else {
        proseBuffer.push(line);
      }
    }
    flushProse();
  }

  for (const image of extractedImages) {
    blocks.push({ kind: "image-link", alt: image.alt, url: image.url });
  }
  return blocks;
}

/**
 * Normalizes GitHub/GHE pull-request markdown for mobile reading:
 * - strips HTML comments (`<!-- ... -->`)
 * - splits `<details><summary>...</summary>...</details>` into collapsible blocks
 * - normalizes `<br>` breaks
 * - converts remote `<img>` / `![](https://...)` into explicit confirmation links
 * - surfaces severity markers as compact badges
 */
export function parsePullRequestMarkdown(raw: string): ReadonlyArray<PullRequestMarkdownBlock> {
  const stripped = stripHtmlComments(raw);
  const out: PullRequestMarkdownBlock[] = [];
  let cursor = 0;
  DETAILS_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DETAILS_RE.exec(stripped)) !== null) {
    if (match.index > cursor) {
      out.push(...extractImagesAndBadges(stripped.slice(cursor, match.index)));
    }
    const summary = normalizeInlineMarkdown(match[1] ?? t("Details")) || t("Details");
    const body = normalizeInlineMarkdown(match[2] ?? "");
    if (body.length > 0) {
      out.push({ kind: "details", summary, body });
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < stripped.length) {
    out.push(...extractImagesAndBadges(stripped.slice(cursor)));
  }
  return out;
}
