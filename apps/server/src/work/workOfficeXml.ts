import { ooxmlTags, ooxmlText } from "@octant/domain/canvas-ooxml-archive";
import { WorkAdapterUnsupportedInputError } from "./workFormatAdapter";

export const OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const MAX_OFFICE_XML_NODES = 150_000;
const namespaces = new Map([
  ["w", "http://schemas.openxmlformats.org/wordprocessingml/2006/main"],
  ["a", "http://schemas.openxmlformats.org/drawingml/2006/main"],
  ["p", "http://schemas.openxmlformats.org/presentationml/2006/main"],
  ["r", OFFICE_REL],
  ["xml", "http://www.w3.org/XML/1998/namespace"],
]);

export function requireOffice(condition: unknown): asserts condition {
  if (!condition) throw new WorkAdapterUnsupportedInputError("Unsupported Office package or edit");
}

export function isOfficeXmlText(content: string): boolean {
  return !/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(content);
}

export interface OfficeNode {
  readonly xml: string;
  readonly name: string;
  readonly attributes: ReadonlyMap<string, string>;
  readonly children: readonly OfficeNode[];
  readonly start: number;
  readonly openEnd: number;
  readonly closeStart: number;
  readonly end: number;
}

export interface OfficeEdit {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
}

export function officeChild(parent: OfficeNode, name: string): OfficeNode {
  const matches = parent.children.filter((child) => child.name === name);
  const child = matches[0];
  requireOffice(child && matches.length === 1);
  return child;
}

export function officeAttribute(node: OfficeNode, name: string): string {
  const value = node.attributes.get(name);
  requireOffice(value);
  return value;
}

export function* officeDescendants(parent: OfficeNode, name: string): Generator<OfficeNode> {
  for (const child of parent.children) {
    if (child.name === name) yield child;
    yield* officeDescendants(child, name);
  }
}

/** Direct-child readers must account for the same structure as readers
 * that follow compatibility alternatives or scan all descendants. */
export function requireOfficeParents(root: OfficeNode, parents: Readonly<Record<string, string>>) {
  function visit(parent: OfficeNode) {
    for (const child of parent.children) {
      if (Object.hasOwn(parents, child.name)) {
        const expected = parents[child.name];
        requireOffice(expected === parent.name && (expected !== root.name || parent === root));
      }
      visit(child);
    }
  }
  visit(root);
}

export function officeText(node: OfficeNode): string {
  requireOffice(node.children.length === 0);
  return ooxmlText(node.xml.slice(node.openEnd, node.closeStart));
}

export function escapeOfficeText(value: string): string {
  requireOffice(isOfficeXmlText(value));
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#13;");
}

export function editText(node: OfficeNode, value: string): OfficeEdit {
  requireOffice(node.openEnd < node.end && node.children.length === 0);
  return { start: node.openEnd, end: node.closeStart, replacement: escapeOfficeText(value) };
}

/** Apply absolute offsets to a whole part or to a copy of one element. */
export function editXml(source: string | OfficeNode, edits: readonly OfficeEdit[]): string {
  const {
    xml,
    start,
    end: limit,
  } = typeof source === "string" ? { xml: source, start: 0, end: source.length } : source;
  let at = start;
  const chunks: string[] = [];
  for (const { start, end, replacement } of edits.toSorted((a, b) => a.start - b.start)) {
    requireOffice(at <= start && start <= end && end <= limit);
    chunks.push(xml.slice(at, start), replacement);
    at = end;
  }
  chunks.push(xml.slice(at, limit));
  return chunks.join("");
}

const qualifiedName = /^[A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?$/;
function attributePattern(): RegExp {
  return /[ \t\r\n]+([\w.:-]+)[ \t\r\n]*=[ \t\r\n]*(?:"([^"<]*)"|'([^'<]*)')/y;
}

/** Skip whole quoted values, even if one contains text that looks like an attribute. */
export function editOfficeAttribute(
  node: OfficeNode,
  key: string,
  value: number | "preserve" | null,
): OfficeEdit {
  const pattern = attributePattern();
  pattern.lastIndex = node.start + 1 + node.name.length;
  for (let match = pattern.exec(node.xml); match; match = pattern.exec(node.xml)) {
    if (match[1] !== key) continue;
    if (value === null) return { start: match.index, end: pattern.lastIndex, replacement: "" };
    const end = pattern.lastIndex - 1;
    const start = end - (match[2] ?? match[3] ?? "").length;
    return { start, end, replacement: String(value) };
  }
  throw new WorkAdapterUnsupportedInputError("Missing Office attribute");
}

function readAttributes(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  const pattern = attributePattern();
  let offset = 0;
  while (offset < source.length) {
    const match = pattern.exec(source);
    if (!match) break;
    const key = match[1];
    requireOffice(key && qualifiedName.test(key) && !attributes.has(key) && attributes.size < 256);
    attributes.set(key, ooxmlText(match[2] ?? match[3] ?? ""));
    offset = pattern.lastIndex;
  }
  requireOffice(/^[ \t\r\n]*$/.test(source.slice(offset)));
  return attributes;
}

/**
 * Bound the editable XML subset more tightly than the text-only reader.
 * Retain exact offsets so an edit never serializes surrounding markup.
 * Reject constructs the shared scanner skips or cannot parse unambiguously.
 */
export function parseOfficeXml(data: Uint8Array, limit = MAX_OFFICE_XML_NODES) {
  const xml = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
  const prologue =
    /^\uFEFF?(?:<\?xml\s+version=(?:"1\.0"|'1\.0')(?:\s+encoding=(?:"UTF-8"|'UTF-8'))?(?:\s+standalone=(?:"(?:yes|no)"|'(?:yes|no)'))?\s*\?>)?/i.exec(
      xml,
    )?.[0] ?? "";
  requireOffice(
    isOfficeXmlText(xml) &&
      !xml.includes("<!") &&
      !xml.includes("<?", prologue.length) &&
      !xml.includes("]]>"),
  );
  requireOffice(!/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/.test(xml));
  for (const match of xml.matchAll(/&#(?:x[0-9a-fA-F]+|\d+);/g))
    requireOffice(ooxmlText(match[0]) !== "\uFFFD");

  const stack: { node: OfficeNode; children: OfficeNode[]; declared: string[] }[] = [];
  const bound = new Map<string, string>([["xml", "http://www.w3.org/XML/1998/namespace"]]);
  let root: OfficeNode | undefined;
  let at = prologue.length;
  let count = 0;
  for (const tag of ooxmlTags(xml)) {
    const gap = xml.slice(at, tag.start);
    requireOffice(!gap.includes("<") && (stack.length > 0 || !gap.trim()));
    at = tag.end;
    const { name, start, end } = tag;
    requireOffice(qualifiedName.test(name));
    if (tag.kind === "close") {
      const frame = stack.pop();
      requireOffice(
        frame && frame.node.name === name && !xml.slice(start + 2 + name.length, end - 1).trim(),
      );
      for (const prefix of frame.declared) bound.delete(prefix);
      const node = { ...frame.node, closeStart: start, end };
      const parent = stack.at(-1);
      if (parent) parent.children.push(node);
      else root = node;
      continue;
    }
    requireOffice(!root && stack.length < 96 && ++count <= limit);
    const attributes = readAttributes(
      xml.slice(start + 1 + name.length, end - (tag.kind === "empty" ? 2 : 1)),
    );
    const declared: string[] = [];
    // The writer addresses these vocabularies by their conventional prefixes.
    // Reject aliases that could hide a protected range or a dependent formula.
    for (const [key, value] of attributes) {
      if (key !== "xmlns" && !key.startsWith("xmlns:")) continue;
      // The viewer recognizes Strict OOXML aliases. This patcher cannot
      // resolve them alongside transitional elements in the same part.
      requireOffice(!value.startsWith("http://purl.oclc.org/ooxml/"));
      const prefix = key.slice(6);
      requireOffice(value && (!namespaces.has(prefix) || namespaces.get(prefix) === value));
      if (value === "http://schemas.openxmlformats.org/spreadsheetml/2006/main")
        requireOffice(!prefix);
      for (const [key, uri] of namespaces) if (uri === value) requireOffice(key === prefix);
      if (bound.has(prefix)) requireOffice(bound.get(prefix) === value);
      else {
        bound.set(prefix, value);
        declared.push(prefix);
      }
    }
    for (const key of [name, ...attributes.keys()]) {
      const colon = key.indexOf(":");
      if (colon > 0 && !key.startsWith("xmlns:")) requireOffice(bound.has(key.slice(0, colon)));
    }
    const children: OfficeNode[] = [];
    const node = { xml, name, attributes, children, start, openEnd: end, closeStart: end, end };
    if (tag.kind === "open") stack.push({ node, children, declared });
    else {
      for (const prefix of declared) bound.delete(prefix);
      const parent = stack.at(-1);
      if (parent) parent.children.push(node);
      else root = node;
    }
  }
  requireOffice(root && stack.length === 0 && !xml.slice(at).trim());
  return { root, count };
}
