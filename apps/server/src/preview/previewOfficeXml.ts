import { posix } from "node:path";

const decoder = new TextDecoder("utf-8", { fatal: true });
const namespaces = new Map([
  ["http://schemas.openxmlformats.org/spreadsheetml/2006/main", "x"],
  ["http://schemas.openxmlformats.org/wordprocessingml/2006/main", "w"],
  ["http://schemas.openxmlformats.org/presentationml/2006/main", "p"],
  ["http://schemas.openxmlformats.org/drawingml/2006/main", "a"],
  ["http://schemas.openxmlformats.org/officeDocument/2006/relationships", "r"],
  ["http://schemas.openxmlformats.org/package/2006/relationships", "pkg"],
  ["http://purl.oclc.org/ooxml/spreadsheetml/main", "x"],
  ["http://purl.oclc.org/ooxml/wordprocessingml/main", "w"],
  ["http://purl.oclc.org/ooxml/presentationml/main", "p"],
  ["http://purl.oclc.org/ooxml/drawingml/main", "a"],
  ["http://purl.oclc.org/ooxml/officeDocument/relationships", "r"],
]);

function invalid(): never {
  throw new Error("Invalid Office preview part");
}

function unescapeXml(text: string): string {
  return text.replace(/&(?:amp;|lt;|gt;|quot;|apos;|#(?:x[\da-fA-F]+|\d+);)?/g, (entity) => {
    switch (entity) {
      case "&amp;":
        return "&";
      case "&lt;":
        return "<";
      case "&gt;":
        return ">";
      case "&quot;":
        return '"';
      case "&apos;":
        return "'";
      case "&":
        return invalid();
      default: {
        const code =
          entity[2] === "x"
            ? Number.parseInt(entity.slice(3), 16)
            : Number.parseInt(entity.slice(2), 10);
        if (code === 0 || (code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff) return invalid();
        return String.fromCodePoint(code);
      }
    }
  });
}

interface Element {
  readonly raw: string;
  readonly name: string;
  readonly prefixes: ReadonlyMap<string, string>;
  text: string;
}

interface Visitor {
  readonly open?: (
    name: string,
    attrs: ReadonlyMap<string, string>,
    parent: string | undefined,
    depth: number,
  ) => void;
  readonly close?: (name: string, text: string, parent: string | undefined) => void;
}

// A streaming subset for UTF-8 Office parts already bounded by readWorkZip.
// Match namespaces, not publisher-specific prefixes. Only direct text and
// ordinary attributes are exposed. No DTD, entity declarations or DOM.
export function visitOfficeXml(bytes: Uint8Array, root: string, visitor: Visitor): void {
  visitBoundedXml(bytes, root, visitor, namespaces);
}

/** Other bounded formats supply their own namespace allowlist. */
export function visitBoundedXml(
  bytes: Uint8Array,
  root: string,
  visitor: Visitor,
  allowed: ReadonlyMap<string, string>,
): void {
  const decoded = decoder.decode(bytes);
  // Match workbook revisions. Normalize literal line endings before decoding
  // character references so an explicit &#13; remains a carriage return.
  const xml =
    root === "x:worksheet" || root === "x:sst" ? decoded.replace(/\r\n?/g, "\n") : decoded;
  const stack: Element[] = [];
  let rootSeen = false;
  const token =
    /([^<]+)|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/(\w[\w:.-]*)\s*>|<(\w[\w:.-]*)/y;
  const attribute = /\s+([\w:.-]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
  const end = /\s*(\/?)>/y;
  let cursor = 0;
  while (cursor < xml.length) {
    token.lastIndex = cursor;
    const match = token.exec(xml) ?? invalid();
    cursor = token.lastIndex;
    const parent = stack.at(-1);
    if (match[1] !== undefined || match[2] !== undefined) {
      const value = match[2] ?? unescapeXml(match[1] ?? "");
      if (parent) parent.text += value;
      else if (value.trim()) invalid();
    } else if (match[3] !== undefined) {
      if (!parent || parent.raw !== match[3]) invalid();
      stack.pop();
      visitor.close?.(parent.name, parent.text, stack.at(-1)?.name);
    } else if (match[4] !== undefined) {
      if ((!parent && rootSeen) || stack.length >= 128) invalid();
      rootSeen = true;
      const attrs = new Map<string, string>();
      let own: Map<string, string> | undefined;
      let count = 0;
      while (true) {
        attribute.lastIndex = cursor;
        const attr = attribute.exec(xml);
        if (!attr) break;
        cursor = attribute.lastIndex;
        if (++count > 256) invalid();
        const key = attr[1] ?? "";
        const value = unescapeXml(attr[2] ?? attr[3] ?? "");
        if (key === "xmlns" || key.startsWith("xmlns:")) {
          own ??= new Map(parent?.prefixes);
          own.set(key.slice(6), allowed.get(value) ?? "?");
          if (own.size > 256) invalid();
        } else {
          if (attrs.has(key)) invalid();
          attrs.set(key, value);
        }
      }
      end.lastIndex = cursor;
      const terminator = end.exec(xml) ?? invalid();
      cursor = end.lastIndex;
      const prefixes = own ?? parent?.prefixes ?? new Map<string, string>();
      const raw = match[4];
      const split = raw.indexOf(":");
      const prefix = split < 0 ? "" : raw.slice(0, split);
      const name = (prefixes.get(prefix) ?? "?") + ":" + raw.slice(split + 1);
      if (!parent && name !== root) invalid();
      // Normalize qualified attributes only after resolving declarations on
      // this element. A publisher can choose any prefix for Word or relationships.
      let qualified: Map<string, string> | undefined;
      for (const [key, value] of attrs) {
        const colon = key.indexOf(":");
        if (colon < 0) continue;
        attrs.delete(key);
        const family = prefixes.get(key.slice(0, colon));
        const local = key.slice(colon + 1);
        if (family !== "w" && !(family === "r" && local === "id")) continue;
        const canonical = family + ":" + local;
        qualified ??= new Map();
        if (qualified.has(canonical)) invalid();
        qualified.set(canonical, value);
      }
      if (qualified) {
        for (const [key, value] of qualified) attrs.set(key, value);
      }
      visitor.open?.(name, attrs, parent?.name, stack.length);
      if (terminator[1]) visitor.close?.(name, "", parent?.name);
      else stack.push({ raw, name, prefixes, text: "" });
    }
  }
  if (!rootSeen || stack.length) invalid();
}

/** Resolve only typed, internal ZIP parts within their designated directory. */
export function officeRelationships(
  entries: ReadonlyMap<string, Uint8Array>,
  part: string,
  kind: "slide" | "worksheet" | "styles" | "notesSlide" | "numbering",
): ReadonlyMap<string, string> {
  const dir = posix.dirname(part);
  const data = entries.get(dir + "/_rels/" + posix.basename(part) + ".rels");
  const paths = new Map<string, string>();
  if (!data) return paths;
  const folder = {
    numbering: "word/",
    worksheet: "xl/worksheets/",
    styles: "xl/",
    slide: "ppt/slides/",
    notesSlide: "ppt/notesSlides/",
  }[kind];
  visitOfficeXml(data, "pkg:Relationships", {
    open(name, attrs, parent) {
      if (name !== "pkg:Relationship" || parent !== "pkg:Relationships") return;
      const id = attrs.get("Id");
      const target = attrs.get("Target");
      const type = attrs.get("Type");
      if (!id || !target || !type || (attrs.get("TargetMode") ?? "Internal") !== "Internal") return;
      if (
        type !== "http://schemas.openxmlformats.org/officeDocument/2006/relationships/" + kind &&
        type !== "http://purl.oclc.org/ooxml/officeDocument/relationships/" + kind
      )
        return;
      if (/[:\\?#]/.test(target) || target.startsWith("//")) return;
      const path = posix.resolve("/", dir, target).slice(1);
      if (!path.startsWith(folder) || !path.endsWith(".xml") || !entries.has(path)) return;
      if (paths.has(id)) invalid();
      paths.set(id, path);
    },
  });
  return paths;
}
