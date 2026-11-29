import { CANVAS_MAX_DESIGN_MARKUP_LENGTH, type CanvasDesignFrame } from "@octant/contracts/canvas";
import { canvasDesignMarkupRefusal, canvasDesignStylesheetRefusal } from "./canvasDesignPolicy";

export const DESIGN_MAX_LAYER_OPS_PER_EDIT = 48;
export const DESIGN_MAX_ELEMENTS_PER_FRAME = 3_000;
const LAYER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const CSS_PROP_PATTERN = /^(?:--[A-Za-z0-9_-]+|[a-zA-Z][a-zA-Z0-9-]{0,63})$/;
const SAFE_ATTR_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9:._-]{0,63}$/;
const REFUSED_ATTR_NAMES = new Set(["action", "formaction", "ping", "srcdoc"]);

const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

/** HTML raw-text and RCDATA elements whose contents are literal text, never child elements. */
const RAW_TEXT_HTML_TAGS = new Set(["style", "script", "textarea", "title", "xmp"]);

/** Start tags that implicitly close an open `<p>` element in HTML5 tree construction. */
const P_CLOSING_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "details",
  "dialog",
  "div",
  "dl",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "hr",
  "main",
  "menu",
  "nav",
  "ol",
  "p",
  "pre",
  "search",
  "section",
  "table",
  "ul",
]);
const P_TARGETS = new Set(["p"]);
const P_SCOPE_BARRIERS = new Set([
  "applet",
  "button",
  "caption",
  "html",
  "marquee",
  "math",
  "object",
  "svg",
  "table",
  "td",
  "template",
  "th",
]);
const LI_TARGETS = new Set(["li"]);
const LI_SCOPE_BARRIERS = new Set([
  "caption",
  "math",
  "menu",
  "ol",
  "svg",
  "table",
  "td",
  "template",
  "th",
  "ul",
]);
const DL_ITEM_TARGETS = new Set(["dd", "dt"]);
const DL_SCOPE_BARRIERS = new Set([
  "caption",
  "dl",
  "math",
  "svg",
  "table",
  "td",
  "template",
  "th",
]);
const OPTION_TARGETS = new Set(["option"]);
const OPTION_SCOPE_BARRIERS = new Set([
  "datalist",
  "math",
  "optgroup",
  "select",
  "svg",
  "template",
]);
const OPTION_OPTGROUP_TARGETS = new Set(["optgroup", "option"]);
const SELECT_SCOPE_BARRIERS = new Set(["math", "select", "svg", "template"]);
const RUBY_ITEM_TARGETS = new Set(["rb", "rp", "rt"]);
const RUBY_ITEM_BARRIERS = new Set(["math", "rtc", "ruby", "svg", "template"]);
const RUBY_ALL_TARGETS = new Set(["rb", "rp", "rt", "rtc"]);
const RUBY_GROUP_BARRIERS = new Set(["math", "ruby", "svg", "template"]);
const TABLE_CELL_TARGETS = new Set(["caption", "colgroup", "td", "th"]);
const TABLE_ROW_BARRIERS = new Set([
  "math",
  "svg",
  "table",
  "tbody",
  "template",
  "tfoot",
  "thead",
  "tr",
]);
const TABLE_ROW_TARGETS = new Set(["caption", "colgroup", "td", "th", "tr"]);
const TABLE_SECTION_BARRIERS = new Set([
  "math",
  "svg",
  "table",
  "tbody",
  "template",
  "tfoot",
  "thead",
]);
const TABLE_CHILD_TARGETS = new Set([
  "caption",
  "colgroup",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
]);
const TABLE_BARRIERS = new Set(["math", "svg", "table", "template"]);
const CAPTION_TARGETS = new Set(["caption"]);
const COL_BARRIERS = new Set(["colgroup", "math", "svg", "table", "template"]);

export interface DesignHtmlAttribute {
  readonly name: string;
  readonly value: string | null;
  /** Original raw attribute text from parsed HTML so untouched character references round-trip verbatim. */
  readonly rawValue?: string;
}

export type DesignHtmlNode =
  | {
      readonly kind: "element";
      readonly tag: string;
      readonly attributes: ReadonlyArray<DesignHtmlAttribute>;
      readonly selfClosing: boolean;
      readonly children: ReadonlyArray<DesignHtmlNode>;
    }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "comment"; readonly text: string };

export interface DesignLayerSummary {
  readonly id: string;
  readonly tag: string;
  readonly label: string;
  readonly depth: number;
  readonly parentId?: string;
  readonly hidden: boolean;
  readonly textPreview?: string;
  /** Full HTML-decoded text content for inspector editing (never truncated like `textPreview`). */
  readonly textContent?: string;
  readonly childIds: ReadonlyArray<string>;
  readonly styles: Readonly<Record<string, string>>;
}

export type CanvasDesignLayerOp =
  | {
      readonly op: "insert-html";
      readonly parentId?: string;
      readonly beforeId?: string;
      readonly html: string;
    }
  | {
      readonly op: "set-text";
      readonly targetId: string;
      readonly text: string;
    }
  | {
      readonly op: "set-style";
      readonly targetId: string;
      readonly styles: Readonly<Record<string, string | null>>;
    }
  | {
      readonly op: "set-attribute";
      readonly targetId: string;
      readonly attributes: Readonly<Record<string, string | null>>;
    }
  | {
      readonly op: "duplicate";
      readonly targetId: string;
      readonly count?: number;
    }
  | {
      readonly op: "delete";
      readonly targetId: string;
    }
  | {
      readonly op: "reorder";
      readonly targetId: string;
      readonly parentId?: string;
      readonly beforeId?: string;
    };

export type ApplyDesignFrameLayerOpsOutcome =
  | {
      readonly ok: true;
      readonly frame: CanvasDesignFrame;
      readonly createdIds: ReadonlyArray<string>;
      readonly duplicatedIdMap: Readonly<Record<string, string>>;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export interface CuratedDesignFontPreset {
  readonly family: string;
  readonly category: "sans" | "serif" | "display" | "mono";
  readonly source: "bundled" | "google-font";
}

export const BUNDLED_DESIGN_FONTS: ReadonlyArray<CuratedDesignFontPreset> = [
  { family: "Geist Variable", category: "sans", source: "bundled" },
  { family: "Geist Mono Variable", category: "mono", source: "bundled" },
  { family: "Fraunces", category: "serif", source: "bundled" },
  { family: "Plus Jakarta Sans", category: "sans", source: "bundled" },
];

export const CURATED_GOOGLE_FONTS: ReadonlyArray<CuratedDesignFontPreset> = [
  { family: "Inter", category: "sans", source: "google-font" },
  { family: "Instrument Serif", category: "serif", source: "google-font" },
  { family: "Newsreader", category: "serif", source: "google-font" },
  { family: "Playfair Display", category: "serif", source: "google-font" },
  { family: "DM Sans", category: "sans", source: "google-font" },
  { family: "Space Grotesk", category: "display", source: "google-font" },
  { family: "Bricolage Grotesque", category: "display", source: "google-font" },
  { family: "Syne", category: "display", source: "google-font" },
  { family: "Outfit", category: "sans", source: "google-font" },
  { family: "Manrope", category: "sans", source: "google-font" },
  { family: "Sora", category: "sans", source: "google-font" },
  { family: "Cormorant Garamond", category: "serif", source: "google-font" },
  { family: "Lora", category: "serif", source: "google-font" },
  { family: "Source Serif 4", category: "serif", source: "google-font" },
  { family: "JetBrains Mono", category: "mono", source: "google-font" },
  { family: "IBM Plex Mono", category: "mono", source: "google-font" },
  { family: "IBM Plex Sans", category: "sans", source: "google-font" },
  { family: "Work Sans", category: "sans", source: "google-font" },
  { family: "Rubik", category: "sans", source: "google-font" },
  { family: "Archivo", category: "display", source: "google-font" },
];

/**
 * Verify a byte buffer starts with the WOFF2 signature (`wOF2`) and meets the
 * 44-byte WOFF2 header minimum.
 */
export function sniffWoff2FontBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 44 &&
    bytes[0] === 0x77 &&
    bytes[1] === 0x4f &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x32
  );
}

/**
 * Normalize and validate a Google Font family name for host-side catalog
 * downloads. Rejects control characters, URL delimiters, and CSS injection.
 */
export function normalizeGoogleFontFamily(raw: string): string | undefined {
  const normalized = raw.trim().replace(/\s+/g, " ");
  if (!/^[A-Za-z0-9][A-Za-z0-9 -]{0,79}$/.test(normalized)) return undefined;
  return normalized;
}

function unescapeHtmlEntities(text: string): string {
  return text.replace(
    /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|(amp|lt|gt|quot|apos|nbsp));/g,
    (match, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
      if (hex !== undefined) {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      if (dec !== undefined) {
        const code = Number.parseInt(dec, 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      switch (named) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        case "nbsp":
          return "\u00a0";
        default:
          return match;
      }
    },
  );
}

function unescapeAttrValue(raw: string): string {
  return unescapeHtmlEntities(raw);
}

function escapeAttrValue(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeTextNode(raw: string): string {
  return raw.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function parseAttributes(raw: string): ReadonlyArray<DesignHtmlAttribute> {
  const attrs: DesignHtmlAttribute[] = [];
  let i = 0;
  const len = raw.length;
  while (i < len) {
    while (i < len && /\s/.test(raw.charAt(i))) i += 1;
    if (i >= len) break;
    if (raw.charAt(i) === "/") {
      i += 1;
      continue;
    }
    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(raw.charAt(i))) i += 1;
    const name = raw.slice(nameStart, i);
    if (name.length === 0) {
      i += 1;
      continue;
    }
    while (i < len && /\s/.test(raw.charAt(i))) i += 1;
    if (raw.charAt(i) !== "=") {
      attrs.push({ name, value: null });
      continue;
    }
    i += 1; // skip '='
    while (i < len && /\s/.test(raw.charAt(i))) i += 1;
    const quote = raw.charAt(i);
    if (quote === '"' || quote === "'") {
      i += 1;
      const valStart = i;
      while (i < len && raw.charAt(i) !== quote) i += 1;
      const rawValue = raw.slice(valStart, i);
      const value = unescapeAttrValue(rawValue);
      if (i < len) i += 1;
      attrs.push({ name, value, rawValue });
    } else {
      const valStart = i;
      while (i < len && !/[\s>]/.test(raw.charAt(i))) i += 1;
      const rawValue = raw.slice(valStart, i);
      attrs.push({ name, value: unescapeAttrValue(rawValue), rawValue });
    }
  }
  return attrs;
}

function findTagEnd(html: string, start: number): number {
  let quote: '"' | "'" | undefined;
  for (let i = start; i < html.length; i += 1) {
    const ch = html.charAt(i);
    if (quote !== undefined) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

interface MutableElement {
  readonly kind: "element";
  readonly tag: string;
  attributes: DesignHtmlAttribute[];
  readonly selfClosing: boolean;
  children: Array<
    | MutableElement
    | { readonly kind: "text"; readonly text: string }
    | { readonly kind: "comment"; readonly text: string }
  >;
}

type MutableNode =
  | MutableElement
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "comment"; readonly text: string };

function popImplicitScope(
  stack: MutableElement[],
  targets: ReadonlySet<string>,
  barriers: ReadonlySet<string>,
  deepest: boolean,
): void {
  let matchIdx = -1;
  for (let idx = stack.length - 1; idx >= 0; idx -= 1) {
    const tag = stack[idx]?.tag.toLowerCase();
    if (tag === undefined) break;
    if (targets.has(tag)) {
      matchIdx = idx;
      if (!deepest) break;
    } else if (barriers.has(tag)) {
      break;
    }
  }
  if (matchIdx !== -1) {
    stack.length = matchIdx;
  }
}

function closeImplicitlyEndedTags(stack: MutableElement[], lowerTag: string): void {
  if (stack.length === 0) return;
  for (const open of stack) {
    const openLower = open.tag.toLowerCase();
    if (openLower === "svg" || openLower === "math") return;
  }
  if (P_CLOSING_TAGS.has(lowerTag)) {
    popImplicitScope(stack, P_TARGETS, P_SCOPE_BARRIERS, false);
  }
  if (lowerTag === "li") {
    popImplicitScope(stack, LI_TARGETS, LI_SCOPE_BARRIERS, false);
  } else if (lowerTag === "dt" || lowerTag === "dd") {
    popImplicitScope(stack, DL_ITEM_TARGETS, DL_SCOPE_BARRIERS, false);
  } else if (lowerTag === "option") {
    popImplicitScope(stack, OPTION_TARGETS, OPTION_SCOPE_BARRIERS, false);
  } else if (lowerTag === "optgroup" || lowerTag === "hr") {
    popImplicitScope(stack, OPTION_OPTGROUP_TARGETS, SELECT_SCOPE_BARRIERS, true);
  } else if (lowerTag === "rt" || lowerTag === "rp") {
    popImplicitScope(stack, RUBY_ITEM_TARGETS, RUBY_ITEM_BARRIERS, false);
  } else if (lowerTag === "rb" || lowerTag === "rtc") {
    popImplicitScope(stack, RUBY_ALL_TARGETS, RUBY_GROUP_BARRIERS, true);
  } else if (lowerTag === "td" || lowerTag === "th") {
    popImplicitScope(stack, TABLE_CELL_TARGETS, TABLE_ROW_BARRIERS, true);
  } else if (lowerTag === "tr") {
    popImplicitScope(stack, TABLE_ROW_TARGETS, TABLE_SECTION_BARRIERS, true);
  } else if (
    lowerTag === "thead" ||
    lowerTag === "tbody" ||
    lowerTag === "tfoot" ||
    lowerTag === "caption" ||
    lowerTag === "colgroup"
  ) {
    popImplicitScope(stack, TABLE_CHILD_TARGETS, TABLE_BARRIERS, true);
  } else if (lowerTag === "col") {
    popImplicitScope(stack, CAPTION_TARGETS, COL_BARRIERS, false);
  }
}

/**
 * Parse a design frame's HTML/SVG fragment into a deterministic element tree
 * suitable for layer inspection and targeted edits.
 */
export function parseDesignHtmlTree(html: string): ReadonlyArray<DesignHtmlNode> {
  const rootChildren: MutableNode[] = [];
  const stack: MutableElement[] = [];
  const currentList = (): MutableNode[] => {
    const top = stack.at(-1);
    return top === undefined ? rootChildren : top.children;
  };

  let cursor = 0;
  const len = html.length;
  while (cursor < len) {
    const nextLt = html.indexOf("<", cursor);
    if (nextLt === -1) {
      const trailing = html.slice(cursor);
      if (trailing.length > 0) currentList().push({ kind: "text", text: trailing });
      break;
    }
    if (nextLt > cursor) {
      currentList().push({ kind: "text", text: html.slice(cursor, nextLt) });
    }
    if (html.startsWith("<!--", nextLt)) {
      const commentEnd = html.indexOf("-->", nextLt + 4);
      if (commentEnd === -1) {
        currentList().push({ kind: "comment", text: html.slice(nextLt + 4) });
        break;
      }
      currentList().push({ kind: "comment", text: html.slice(nextLt + 4, commentEnd) });
      cursor = commentEnd + 3;
      continue;
    }
    if (html.startsWith("</", nextLt)) {
      const closeEnd = html.indexOf(">", nextLt + 2);
      if (closeEnd === -1) break;
      const closeTag = html
        .slice(nextLt + 2, closeEnd)
        .trim()
        .toLowerCase();
      for (let idx = stack.length - 1; idx >= 0; idx -= 1) {
        if (stack[idx]?.tag.toLowerCase() === closeTag) {
          stack.length = idx;
          break;
        }
      }
      cursor = closeEnd + 1;
      continue;
    }
    const tagEnd = findTagEnd(html, nextLt + 1);
    if (tagEnd === -1) {
      currentList().push({ kind: "text", text: html.slice(nextLt) });
      break;
    }
    const rawInside = html.slice(nextLt + 1, tagEnd);
    const trimmed = rawInside.trim();
    const nameMatch = /^([A-Za-z][A-Za-z0-9:-]*)/.exec(trimmed);
    if (nameMatch === null || nameMatch[1] === undefined) {
      currentList().push({ kind: "text", text: html.slice(nextLt, tagEnd + 1) });
      cursor = tagEnd + 1;
      continue;
    }
    const tag = nameMatch[1];
    const lowerTag = tag.toLowerCase();
    const explicitSelfClosing = trimmed.endsWith("/");
    const attrSlice = trimmed.slice(
      tag.length,
      explicitSelfClosing ? trimmed.length - 1 : trimmed.length,
    );
    const selfClosing = explicitSelfClosing || VOID_HTML_TAGS.has(lowerTag);
    closeImplicitlyEndedTags(stack, lowerTag);
    const element: MutableElement = {
      kind: "element",
      tag,
      attributes: [...parseAttributes(attrSlice)],
      selfClosing,
      children: [],
    };
    currentList().push(element);
    cursor = tagEnd + 1;

    if (!selfClosing && RAW_TEXT_HTML_TAGS.has(lowerTag)) {
      const closeRe = new RegExp(`<\\/${lowerTag}\\s*>`, "i");
      const rest = html.slice(cursor);
      const closeMatch = closeRe.exec(rest);
      if (closeMatch === null) {
        if (rest.length > 0) element.children.push({ kind: "text", text: rest });
        break;
      }
      if (closeMatch.index > 0) {
        element.children.push({ kind: "text", text: rest.slice(0, closeMatch.index) });
      }
      cursor += closeMatch.index + closeMatch[0].length;
      continue;
    }

    if (!selfClosing) {
      stack.push(element);
    }
  }

  return rootChildren;
}

/** Serialize a parsed design HTML tree back into canonical HTML markup. */
export function serializeDesignHtmlTree(nodes: ReadonlyArray<DesignHtmlNode>): string {
  const parts: string[] = [];
  const visit = (node: DesignHtmlNode, rawParent: boolean) => {
    if (node.kind === "text") {
      parts.push(rawParent ? node.text : node.text);
      return;
    }
    if (node.kind === "comment") {
      parts.push(`<!--${node.text}-->`);
      return;
    }
    parts.push(`<${node.tag}`);
    for (const attr of node.attributes) {
      if (attr.value === null) {
        parts.push(` ${attr.name}`);
      } else if (attr.rawValue !== undefined) {
        const safeRaw = attr.rawValue
          .replaceAll('"', "&quot;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;");
        parts.push(` ${attr.name}="${safeRaw}"`);
      } else {
        parts.push(` ${attr.name}="${escapeAttrValue(attr.value)}"`);
      }
    }
    if (node.selfClosing) {
      parts.push(VOID_HTML_TAGS.has(node.tag.toLowerCase()) ? ">" : " />");
      return;
    }
    parts.push(">");
    const isRaw = node.tag.toLowerCase() === "style" || node.tag.toLowerCase() === "script";
    for (const child of node.children) {
      visit(child, isRaw);
    }
    parts.push(`</${node.tag}>`);
  };
  for (const node of nodes) visit(node, false);
  return parts.join("");
}

function normalizeCssPropertyName(raw: string): string {
  const trimmed = raw.trim();
  // CSS custom properties (`--brandColor`) are case-sensitive by spec.
  return trimmed.startsWith("--") ? trimmed : trimmed.toLowerCase();
}

/** Parse an inline CSS `style="..."` string into a normalized property map. */
export function parseInlineStyle(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  let depth = 0;
  let quote: '"' | "'" | undefined;
  let start = 0;
  const pushDecl = (segment: string) => {
    const colon = segment.indexOf(":");
    if (colon === -1) return;
    const prop = normalizeCssPropertyName(segment.slice(0, colon));
    const val = segment.slice(colon + 1).trim();
    if (prop.length > 0 && val.length > 0) {
      result[prop] = val;
    }
  };
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charAt(i);
    if (quote !== undefined) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")" && depth > 0) {
      depth -= 1;
    } else if (ch === ";" && depth === 0) {
      pushDecl(raw.slice(start, i));
      start = i + 1;
    }
  }
  pushDecl(raw.slice(start));
  return result;
}

/** Serialize a CSS property map into an inline `style` attribute value. */
export function serializeInlineStyle(styles: Readonly<Record<string, string>>): string {
  return Object.entries(styles)
    .filter(([prop, val]) => prop.trim().length > 0 && val.trim().length > 0)
    .map(([prop, val]) => `${prop.trim()}: ${val.trim()}`)
    .join("; ");
}

function getAttr(
  element: DesignHtmlNode & { readonly kind: "element" },
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  const found = element.attributes.find((attr) => attr.name.toLowerCase() === lower);
  return found?.value ?? undefined;
}

function setAttr(
  attributes: ReadonlyArray<DesignHtmlAttribute>,
  name: string,
  value: string | null,
): DesignHtmlAttribute[] {
  const lower = name.toLowerCase();
  const next = attributes.filter((attr) => attr.name.toLowerCase() !== lower);
  if (value !== null) {
    next.push({ name, value });
  }
  return next;
}

function collectUsedIds(nodes: ReadonlyArray<DesignHtmlNode>, out: Set<string>): void {
  for (const node of nodes) {
    if (node.kind !== "element") continue;
    const id = getAttr(node, "data-octant-id");
    if (id !== undefined && id.length > 0) out.add(id);
    collectUsedIds(node.children, out);
  }
}

function countElements(nodes: ReadonlyArray<DesignHtmlNode>): number {
  let count = 0;
  for (const node of nodes) {
    if (node.kind !== "element") continue;
    count += 1 + countElements(node.children);
  }
  return count;
}

function nextUniqueId(used: Set<string>, prefix = "layer"): string {
  let n = used.size + 1;
  while (used.has(`${prefix}-${String(n)}`)) n += 1;
  const candidate = `${prefix}-${String(n)}`;
  used.add(candidate);
  return candidate;
}

function cloneWithFreshIds(
  node: DesignHtmlNode,
  used: Set<string>,
  idMap: Record<string, string>,
): DesignHtmlNode {
  if (node.kind !== "element") return node;
  const oldId = getAttr(node, "data-octant-id");
  const basePrefix = oldId === undefined ? node.tag.toLowerCase() : `${oldId}-copy`;
  const freshId = nextUniqueId(
    used,
    basePrefix.slice(0, 48).replace(/[^A-Za-z0-9_-]/g, "") || "layer",
  );
  if (oldId !== undefined) {
    idMap[oldId] = freshId;
  }
  const nextAttrs = setAttr(node.attributes, "data-octant-id", freshId);
  return {
    ...node,
    attributes: nextAttrs,
    children: node.children.map((child) => cloneWithFreshIds(child, used, idMap)),
  };
}

function reserveExplicitFragmentIds(
  nodes: ReadonlyArray<DesignHtmlNode>,
  used: Set<string>,
): string | undefined {
  for (const node of nodes) {
    if (node.kind !== "element") continue;
    const rawId = getAttr(node, "data-octant-id");
    if (rawId !== undefined) {
      const id = rawId.trim();
      if (id.length > 0) {
        if (used.has(id)) {
          return `layer id "${id}" already exists in this frame.`;
        }
        used.add(id);
      }
    }
    const childErr = reserveExplicitFragmentIds(node.children, used);
    if (childErr !== undefined) return childErr;
  }
  return undefined;
}

function stampMissingIds(
  nodes: ReadonlyArray<DesignHtmlNode>,
  used: Set<string>,
  assigned: string[],
  insideSvg = false,
): ReadonlyArray<DesignHtmlNode> {
  return nodes.map((node) => {
    if (node.kind !== "element") return node;
    const lowerTag = node.tag.toLowerCase();
    if (lowerTag === "style" || lowerTag === "script") return node;
    const existing = getAttr(node, "data-octant-id");
    let attributes = node.attributes;
    if (!insideSvg && (existing === undefined || existing.trim().length === 0)) {
      const fresh = nextUniqueId(used, lowerTag);
      assigned.push(fresh);
      attributes = setAttr(attributes, "data-octant-id", fresh);
    }
    const nextInsideSvg = insideSvg || lowerTag === "svg";
    return {
      ...node,
      attributes,
      children: stampMissingIds(node.children, used, assigned, nextInsideSvg),
    };
  });
}

/**
 * Ensure every editable HTML element (and root `<svg>` element) in a static
 * design frame carries a stable unique `data-octant-id` attribute.
 */
export function ensureDesignLayerIds(html: string): {
  readonly html: string;
  readonly assignedIds: ReadonlyArray<string>;
} {
  const tree = parseDesignHtmlTree(html);
  const used = new Set<string>();
  collectUsedIds(tree, used);
  const assigned: string[] = [];
  const stamped = stampMissingIds(tree, used, assigned, false);
  return {
    html: serializeDesignHtmlTree(stamped),
    assignedIds: assigned,
  };
}

function extractRawText(node: DesignHtmlNode): string {
  if (node.kind === "text") return unescapeHtmlEntities(node.text);
  if (node.kind === "comment") return "";
  if (node.tag.toLowerCase() === "style" || node.tag.toLowerCase() === "script") return "";
  return node.children.map(extractRawText).join("");
}

/**
 * Read the flat ordered layer hierarchy for a design frame so both the Design
 * Studio Layers panel and agent tools inspect the same layer tree.
 */
export function readDesignFrameLayers(html: string): ReadonlyArray<DesignLayerSummary> {
  const tree = parseDesignHtmlTree(html);
  const summaries: DesignLayerSummary[] = [];

  const visit = (
    nodes: ReadonlyArray<DesignHtmlNode>,
    depth: number,
    parentId: string | undefined,
    insideSvg: boolean,
  ): string[] => {
    const directIds: string[] = [];
    for (const node of nodes) {
      if (node.kind !== "element") continue;
      const lowerTag = node.tag.toLowerCase();
      if (lowerTag === "style" || lowerTag === "script") continue;
      const id = getAttr(node, "data-octant-id");
      const nextInsideSvg = insideSvg || lowerTag === "svg";
      if (id !== undefined && id.trim().length > 0) {
        const styleAttr = getAttr(node, "style") ?? "";
        const styles = parseInlineStyle(styleAttr);
        const hidden = styles["display"] === "none" || styles["visibility"] === "hidden";
        const textContent = lowerTag === "svg" ? "" : extractRawText(node);
        const textPreviewRaw = textContent.replace(/\s+/g, " ").trim();
        const textPreview = textPreviewRaw.length > 0 ? textPreviewRaw.slice(0, 64) : undefined;
        const placeholderIndex = summaries.length;
        const label =
          textPreview !== undefined && textPreview.length <= 28
            ? textPreview
            : (getAttr(node, "aria-label") ?? getAttr(node, "data-name") ?? id);
        summaries.push({
          id,
          tag: lowerTag,
          label,
          depth,
          ...(parentId === undefined ? {} : { parentId }),
          hidden,
          ...(textPreview === undefined ? {} : { textPreview }),
          ...(textContent.length === 0 ? {} : { textContent }),
          childIds: [],
          styles,
        });
        const childIds =
          lowerTag === "svg" ? [] : visit(node.children, depth + 1, id, nextInsideSvg);
        const entry = summaries[placeholderIndex];
        if (entry !== undefined && childIds.length > 0) {
          summaries[placeholderIndex] = { ...entry, childIds };
        }
        directIds.push(id);
      } else if (!nextInsideSvg) {
        const nested = visit(node.children, depth, parentId, false);
        directIds.push(...nested);
      }
    }
    return directIds;
  };

  visit(tree, 0, undefined, false);
  return summaries;
}

function containsTargetId(node: DesignHtmlNode, targetId: string): boolean {
  if (node.kind !== "element") return false;
  if (getAttr(node, "data-octant-id") === targetId) return true;
  return node.children.some((child) => containsTargetId(child, targetId));
}

function findElementById(
  nodes: ReadonlyArray<DesignHtmlNode>,
  targetId: string,
): (DesignHtmlNode & { readonly kind: "element" }) | undefined {
  for (const node of nodes) {
    if (node.kind !== "element") continue;
    if (getAttr(node, "data-octant-id") === targetId) return node;
    const nested = findElementById(node.children, targetId);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

function mapElementById(
  nodes: ReadonlyArray<DesignHtmlNode>,
  targetId: string,
  transform: (
    element: DesignHtmlNode & { readonly kind: "element" },
  ) => DesignHtmlNode | ReadonlyArray<DesignHtmlNode> | null,
): { readonly nodes: ReadonlyArray<DesignHtmlNode>; readonly matched: boolean } {
  let matched = false;
  const out: DesignHtmlNode[] = [];
  for (const node of nodes) {
    if (node.kind !== "element") {
      out.push(node);
      continue;
    }
    if (getAttr(node, "data-octant-id") === targetId) {
      matched = true;
      const replacement = transform(node);
      if (replacement === null) continue;
      if ("kind" in replacement) {
        out.push(replacement);
      } else {
        out.push(...replacement);
      }
      continue;
    }
    const childResult = mapElementById(node.children, targetId, transform);
    if (childResult.matched) {
      matched = true;
      out.push({ ...node, children: childResult.nodes });
    } else {
      out.push(node);
    }
  }
  return { nodes: out, matched };
}

function insertIntoList(
  list: ReadonlyArray<DesignHtmlNode>,
  inserted: ReadonlyArray<DesignHtmlNode>,
  beforeId: string | undefined,
):
  | { readonly ok: true; readonly nodes: ReadonlyArray<DesignHtmlNode> }
  | { readonly ok: false; readonly message: string } {
  if (beforeId === undefined) {
    return { ok: true, nodes: [...list, ...inserted] };
  }
  const idx = list.findIndex(
    (node) => node.kind === "element" && getAttr(node, "data-octant-id") === beforeId,
  );
  if (idx === -1) {
    return { ok: false, message: `beforeId "${beforeId}" was not found in the target container.` };
  }
  return {
    ok: true,
    nodes: [...list.slice(0, idx), ...inserted, ...list.slice(idx)],
  };
}

/**
 * Apply an atomic batch of layer operations to one `CanvasDesignFrame`.
 * Every CSS value and resulting HTML document is re-checked against Octant's
 * design markup policy before returning.
 */
export function applyDesignFrameLayerOps(input: {
  readonly frame: CanvasDesignFrame;
  readonly ops: ReadonlyArray<CanvasDesignLayerOp>;
  readonly declaredAssets?: ReadonlySet<string>;
  readonly runsScript?: boolean;
}): ApplyDesignFrameLayerOpsOutcome {
  if (input.ops.length === 0) {
    return { ok: false, message: "At least one layer operation is required." };
  }
  if (input.ops.length > DESIGN_MAX_LAYER_OPS_PER_EDIT) {
    return {
      ok: false,
      message: `At most ${String(DESIGN_MAX_LAYER_OPS_PER_EDIT)} layer operations are allowed per frame edit.`,
    };
  }
  const declaredAssets = input.declaredAssets ?? new Set<string>();
  const runsScript = input.runsScript ?? false;

  let tree = parseDesignHtmlTree(input.frame.html);
  const usedIds = new Set<string>();
  collectUsedIds(tree, usedIds);
  const createdIds: string[] = [];
  const duplicatedIdMap: Record<string, string> = {};

  for (const [index, op] of input.ops.entries()) {
    const step = `Layer operation ${String(index + 1)} (${op.op})`;

    if (op.op === "insert-html") {
      const fragmentRefusal = canvasDesignMarkupRefusal(op.html, declaredAssets, runsScript);
      if (fragmentRefusal !== undefined) {
        return { ok: false, message: `${step} refused: ${fragmentRefusal}` };
      }
      const parsedFragment = parseDesignHtmlTree(op.html);
      if (parsedFragment.length === 0) {
        return { ok: false, message: `${step} has empty HTML.` };
      }
      const idCollision = reserveExplicitFragmentIds(parsedFragment, usedIds);
      if (idCollision !== undefined) {
        return { ok: false, message: `${step} refused: ${idCollision}` };
      }
      const newlyAssigned: string[] = [];
      const stampedFragment = stampMissingIds(parsedFragment, usedIds, newlyAssigned, false);
      for (const node of stampedFragment) {
        if (node.kind === "element") {
          const id = getAttr(node, "data-octant-id");
          if (id !== undefined && !createdIds.includes(id)) createdIds.push(id);
        }
      }
      if (op.parentId === undefined) {
        const res = insertIntoList(tree, stampedFragment, op.beforeId);
        if (!res.ok) return { ok: false, message: `${step} refused: ${res.message}` };
        tree = res.nodes;
      } else {
        let insertErr: string | undefined;
        const mapped = mapElementById(tree, op.parentId, (parent) => {
          if (parent.selfClosing || RAW_TEXT_HTML_TAGS.has(parent.tag.toLowerCase())) {
            insertErr = `Element "${op.parentId}" cannot hold child layers.`;
            return parent;
          }
          const res = insertIntoList(parent.children, stampedFragment, op.beforeId);
          if (!res.ok) {
            insertErr = res.message;
            return parent;
          }
          return { ...parent, children: res.nodes };
        });
        if (!mapped.matched) {
          return { ok: false, message: `${step} refused: parent "${op.parentId}" was not found.` };
        }
        if (insertErr !== undefined) {
          return { ok: false, message: `${step} refused: ${insertErr}` };
        }
        tree = mapped.nodes;
      }
      continue;
    }

    if (op.op === "set-text") {
      const mapped = mapElementById(tree, op.targetId, (el) => ({
        ...el,
        children: op.text.length === 0 ? [] : [{ kind: "text", text: escapeTextNode(op.text) }],
      }));
      if (!mapped.matched) {
        return { ok: false, message: `${step} refused: layer "${op.targetId}" was not found.` };
      }
      tree = mapped.nodes;
      continue;
    }

    if (op.op === "set-style") {
      for (const [prop, value] of Object.entries(op.styles)) {
        if (!CSS_PROP_PATTERN.test(prop.trim())) {
          return { ok: false, message: `${step} refused: invalid CSS property "${prop}".` };
        }
        if (value !== null) {
          const cssRefusal = canvasDesignStylesheetRefusal(
            `.x { ${prop.trim()}: ${value}; }`,
            declaredAssets,
          );
          if (cssRefusal !== undefined) {
            return { ok: false, message: `${step} refused: ${cssRefusal}` };
          }
        }
      }
      const mapped = mapElementById(tree, op.targetId, (el) => {
        const currentStyle = parseInlineStyle(getAttr(el, "style") ?? "");
        for (const [prop, value] of Object.entries(op.styles)) {
          const key = normalizeCssPropertyName(prop);
          if (value === null || value.trim().length === 0) {
            delete currentStyle[key];
          } else {
            currentStyle[key] = value.trim();
          }
        }
        const serialized = serializeInlineStyle(currentStyle);
        return {
          ...el,
          attributes: setAttr(el.attributes, "style", serialized.length === 0 ? null : serialized),
        };
      });
      if (!mapped.matched) {
        return { ok: false, message: `${step} refused: layer "${op.targetId}" was not found.` };
      }
      tree = mapped.nodes;
      continue;
    }

    if (op.op === "set-attribute") {
      let renamedId: string | undefined;
      let removedId = false;
      for (const [attrName, attrVal] of Object.entries(op.attributes)) {
        const lower = attrName.trim().toLowerCase();
        if (!SAFE_ATTR_NAME_PATTERN.test(attrName.trim())) {
          return { ok: false, message: `${step} refused: invalid attribute name "${attrName}".` };
        }
        if (REFUSED_ATTR_NAMES.has(lower) || (!runsScript && lower.startsWith("on"))) {
          return { ok: false, message: `${step} refused: attribute "${attrName}" is not allowed.` };
        }
        if (lower === "data-octant-id") {
          if (attrVal === null) {
            removedId = true;
          } else {
            const trimmedId = attrVal.trim();
            if (!LAYER_ID_PATTERN.test(trimmedId)) {
              return {
                ok: false,
                message: `${step} refused: invalid data-octant-id "${attrVal}".`,
              };
            }
            if (trimmedId !== op.targetId && usedIds.has(trimmedId)) {
              return {
                ok: false,
                message: `${step} refused: layer id "${trimmedId}" already exists in this frame.`,
              };
            }
            renamedId = trimmedId;
          }
        }
      }
      const mapped = mapElementById(tree, op.targetId, (el) => {
        let nextAttrs = el.attributes;
        for (const [attrName, attrVal] of Object.entries(op.attributes)) {
          const trimmedName = attrName.trim();
          const nextValue =
            trimmedName.toLowerCase() === "data-octant-id" && attrVal !== null
              ? attrVal.trim()
              : attrVal;
          nextAttrs = setAttr(nextAttrs, trimmedName, nextValue);
        }
        return { ...el, attributes: nextAttrs };
      });
      if (!mapped.matched) {
        return { ok: false, message: `${step} refused: layer "${op.targetId}" was not found.` };
      }
      if (renamedId !== undefined && renamedId !== op.targetId) {
        usedIds.delete(op.targetId);
        usedIds.add(renamedId);
      } else if (removedId) {
        usedIds.delete(op.targetId);
      }
      tree = mapped.nodes;
      continue;
    }

    if (op.op === "duplicate") {
      const count = Math.min(12, Math.max(1, Math.trunc(op.count ?? 1)));
      const mapped = mapElementById(tree, op.targetId, (el) => {
        const copies: DesignHtmlNode[] = [el];
        for (let c = 0; c < count; c += 1) {
          const clone = cloneWithFreshIds(el, usedIds, duplicatedIdMap);
          if (clone.kind === "element") {
            const id = getAttr(clone, "data-octant-id");
            if (id !== undefined) createdIds.push(id);
          }
          copies.push(clone);
        }
        return copies;
      });
      if (!mapped.matched) {
        return { ok: false, message: `${step} refused: layer "${op.targetId}" was not found.` };
      }
      tree = mapped.nodes;
      continue;
    }

    if (op.op === "delete") {
      const mapped = mapElementById(tree, op.targetId, () => null);
      if (!mapped.matched) {
        return { ok: false, message: `${step} refused: layer "${op.targetId}" was not found.` };
      }
      tree = mapped.nodes;
      continue;
    }

    if (op.op === "reorder") {
      const target = findElementById(tree, op.targetId);
      if (target === undefined) {
        return { ok: false, message: `${step} refused: layer "${op.targetId}" was not found.` };
      }
      if (op.parentId !== undefined && containsTargetId(target, op.parentId)) {
        return {
          ok: false,
          message: `${step} refused: cannot move "${op.targetId}" inside itself or its descendant "${op.parentId}".`,
        };
      }
      if (op.beforeId === op.targetId) continue;
      const removed = mapElementById(tree, op.targetId, () => null);
      if (op.parentId === undefined) {
        const inserted = insertIntoList(removed.nodes, [target], op.beforeId);
        if (!inserted.ok) return { ok: false, message: `${step} refused: ${inserted.message}` };
        tree = inserted.nodes;
      } else {
        let moveErr: string | undefined;
        const reinserted = mapElementById(removed.nodes, op.parentId, (parent) => {
          if (parent.selfClosing || RAW_TEXT_HTML_TAGS.has(parent.tag.toLowerCase())) {
            moveErr = `Element "${op.parentId}" cannot hold child layers.`;
            return parent;
          }
          const inserted = insertIntoList(parent.children, [target], op.beforeId);
          if (!inserted.ok) {
            moveErr = inserted.message;
            return parent;
          }
          return { ...parent, children: inserted.nodes };
        });
        if (!reinserted.matched) {
          return { ok: false, message: `${step} refused: parent "${op.parentId}" was not found.` };
        }
        if (moveErr !== undefined) {
          return { ok: false, message: `${step} refused: ${moveErr}` };
        }
        tree = reinserted.nodes;
      }
    }
  }

  if (countElements(tree) > DESIGN_MAX_ELEMENTS_PER_FRAME) {
    return {
      ok: false,
      message: `Frame exceeds the ${String(DESIGN_MAX_ELEMENTS_PER_FRAME)}-element limit.`,
    };
  }

  const nextHtml = serializeDesignHtmlTree(tree);
  if (nextHtml.length > CANVAS_MAX_DESIGN_MARKUP_LENGTH) {
    return {
      ok: false,
      message: `Frame markup exceeds ${String(CANVAS_MAX_DESIGN_MARKUP_LENGTH)} characters.`,
    };
  }
  const finalRefusal = canvasDesignMarkupRefusal(nextHtml, declaredAssets, runsScript);
  if (finalRefusal !== undefined) {
    return { ok: false, message: `Resulting frame refused: ${finalRefusal}` };
  }

  return {
    ok: true,
    frame: {
      ...input.frame,
      html: nextHtml,
    },
    createdIds,
    duplicatedIdMap,
  };
}
