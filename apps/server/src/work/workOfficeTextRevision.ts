import type { OfficePackage } from "./workOfficePackage";
import {
  type OfficeEdit,
  type OfficeNode,
  editText,
  officeAttribute,
  officeChild,
  officeDescendants,
  officeText,
  requireOffice,
} from "./workOfficeXml";
import { parseMarkdownDeck } from "./workPptxAdapter";

/**
 * A line of plain text has no style information. Only replace a run if every
 * other run still matches verbatim, and exactly one run could own the change.
 * In particular an insertion on a style boundary has no unique owner.
 */
function editParagraph(paragraph: OfficeNode, next: string, edits: OfficeEdit[]): void {
  const word = paragraph.name === "w:p";
  const prefix = word ? "w" : "a";
  const nodes = [...officeDescendants(paragraph, prefix + ":t")];
  const text = nodes.map(officeText).join("");
  if (text === next) return;
  const allowed = word ? ["w:pPr", "w:r"] : ["a:pPr", "a:r", "a:endParaRPr"];
  requireOffice(paragraph.children.every((child) => allowed.includes(child.name)));
  const runs = paragraph.children.filter((child) => child.name === prefix + ":r");
  requireOffice(nodes.length === runs.length);
  let start = 0;
  let prefixLength = 0;
  let suffixLength = 0;
  while (prefixLength < text.length && text[prefixLength] === next[prefixLength]) prefixLength++;
  while (suffixLength < text.length && text.at(-1 - suffixLength) === next.at(-1 - suffixLength))
    suffixLength++;
  let change: OfficeEdit | undefined;
  for (const [index, run] of runs.entries()) {
    const node = officeChild(run, prefix + ":t");
    requireOffice(
      nodes[index] === node &&
        run.children.every((child) => child === node || child.name === prefix + ":rPr"),
    );
    const end = start + officeText(node).length;
    const tail = text.length - end;
    if (prefixLength >= start && suffixLength >= tail && start + tail <= next.length) {
      requireOffice(!change);
      const value = next.slice(start, next.length - tail);
      if (word && value.trim() !== value && node.attributes.get("xml:space") !== "preserve") {
        requireOffice(!node.attributes.has("xml:space"));
        edits.push({
          start: node.openEnd - 1,
          end: node.openEnd - 1,
          replacement: ' xml:space="preserve"',
        });
      }
      change = editText(node, value);
    }
    start = end;
  }
  requireOffice(change);
  edits.push(change);
}

export function reviseWord(file: OfficePackage, content: string): void {
  const path = "word/document.xml";
  const body = officeChild(
    file.main(path, "wordprocessingml.document.main", "w:document"),
    "w:body",
  );
  for (const [reference, kind, root] of [
    ["w:headerReference", "header", "w:hdr"],
    ["w:footerReference", "footer", "w:ftr"],
  ] as const) {
    for (const node of officeDescendants(body, reference)) {
      const target = file.target(path, officeAttribute(node, "r:id"), kind);
      file.part(target, "wordprocessingml." + kind, root);
    }
  }
  // Field instructions and results can span several paragraphs.
  requireOffice(officeDescendants(body, "w:fldChar").next().done);
  const lines = content.split("\n");
  const edits: OfficeEdit[] = [];
  let index = 0;
  function visit(node: OfficeNode, parentPath: string) {
    if (node.name === "w:p") {
      const line = lines[index++];
      requireOffice(line !== undefined && officeDescendants(node, "w:p").next().done);
      if (parentPath === "w:body" || parentPath === "w:body/w:tbl/w:tr/w:tc") {
        editParagraph(node, line, edits);
      } else {
        requireOffice([...officeDescendants(node, "w:t")].map(officeText).join("") === line);
      }
      return;
    }
    const path = parentPath ? parentPath + "/" + node.name : node.name;
    for (const child of node.children) visit(child, path);
  }
  visit(body, "");
  requireOffice(index === lines.length);
  file.edit(path, edits);
}

function shapeText(shape: OfficeNode): OfficeNode[] {
  const body = officeChild(shape, "p:txBody");
  return body.children.filter(
    (child) =>
      child.name === "a:p" &&
      [...officeDescendants(child, "a:t")].some((node) => officeText(node).length),
  );
}

export function reviseSlides(file: OfficePackage, content: string): void {
  const path = "ppt/presentation.xml";
  const deck = file.main(path, "presentationml.presentation.main", "p:presentation");
  const ordered = officeChild(deck, "p:sldIdLst").children;
  const slides = parseMarkdownDeck(content);
  requireOffice(ordered.length === slides.length);
  const ids = new Set<number>();
  const paths = new Set<string>();
  for (const [index, item] of ordered.entries()) {
    const next = slides[index];
    const id = Number(officeAttribute(item, "id"));
    requireOffice(
      next &&
        item.name === "p:sldId" &&
        Number.isInteger(id) &&
        id >= 256 &&
        id < 2 ** 31 &&
        !ids.has(id),
    );
    ids.add(id);
    const name = file.target(path, officeAttribute(item, "r:id"), "slide");
    requireOffice(!paths.has(name));
    paths.add(name);
    const slide = file.part(name, "presentationml.slide", "p:sld");
    const tree = officeChild(officeChild(slide, "p:cSld"), "p:spTree");
    const shapeIds = new Set<number>();
    for (const node of officeDescendants(tree, "p:cNvPr")) {
      const shapeId = Number(officeAttribute(node, "id"));
      requireOffice(
        Number.isInteger(shapeId) &&
          shapeId >= 0 &&
          shapeId <= 0xffffffff &&
          !shapeIds.has(shapeId),
      );
      shapeIds.add(shapeId);
    }
    const edits: OfficeEdit[] = [];
    const titles: OfficeNode[] = [];
    const bullets: OfficeNode[] = [];
    for (const shape of tree.children) {
      if (shape.name !== "p:sp") continue;
      const properties = officeChild(officeChild(shape, "p:nvSpPr"), "p:nvPr");
      const placeholders = properties.children.filter((child) => child.name === "p:ph");
      requireOffice(placeholders.length <= 1);
      const type = placeholders[0]?.attributes.get("type");
      if (type === "title" || type === "ctrTitle") titles.push(...shapeText(shape));
      if (type === "body") bullets.push(...shapeText(shape));
    }
    requireOffice(titles.length === (next.title ? 1 : 0) && bullets.length === next.bullets.length);
    if (titles[0]) editParagraph(titles[0], next.title, edits);
    for (const [i, bullet] of bullets.entries())
      editParagraph(bullet, next.bullets[i] ?? "", edits);
    if (edits.length) repairWorkTransforms(tree, edits);
    file.edit(name, edits);
  }
}

// Only the former Work title and body geometry used p:xfrm in p:spPr.
// A graphic frame (for example a table) legitimately uses p:xfrm.
function repairWorkTransforms(tree: OfficeNode, edits: OfficeEdit[]): void {
  for (const properties of officeDescendants(tree, "p:spPr")) {
    const transform = properties.children.find((child) => child.name === "p:xfrm");
    if (!transform) continue;
    const original = transform.xml.slice(transform.start, transform.end);
    requireOffice(
      !properties.children.some((child) => child.name === "a:xfrm") &&
        (original ===
          '<p:xfrm><a:off x="457200" y="274638"/><a:ext cx="8229600" cy="1143000"/></p:xfrm>' ||
          original ===
            '<p:xfrm><a:off x="457200" y="1600200"/><a:ext cx="8229600" cy="4572000"/></p:xfrm>'),
    );
    edits.push({
      start: transform.start,
      end: transform.end,
      replacement: original.replaceAll("p:xfrm", "a:xfrm"),
    });
  }
}
