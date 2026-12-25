import type { OfficePackage } from "./workOfficePackage";
import {
  type OfficeEdit,
  type OfficeNode,
  editOfficeAttribute,
  editText,
  officeAttribute,
  officeChild,
  officeDescendants,
  officeText,
  requireOffice,
  requireOfficeParents,
} from "./workOfficeXml";
import { parseMarkdownDeck, slidePlaceholderRole, slideTextLine } from "./workPptxAdapter";

interface TextRun {
  readonly node: OfficeNode;
  readonly start: number;
  readonly end: number;
  readonly format: string | undefined;
}

function hasWordRevision(node: OfficeNode): boolean {
  return (
    node.name.endsWith("PrChange") ||
    node.name === "w:tblGridChange" ||
    node.name === "w:tblPrExChange" ||
    ["w:ins", "w:del", "w:moveFrom", "w:moveTo", "w:cellIns", "w:cellDel", "w:cellMerge"].includes(
      node.name,
    ) ||
    node.children.some(hasWordRevision)
  );
}

// An Office reader may process the contents of an extension or choose
// either compatibility branch. Check every alternative, but stop at the
// next Word element so a sibling row or paragraph stays independent.
function* tableProperties(node: OfficeNode): Generator<OfficeNode> {
  for (const child of node.children) {
    if (["w:tblPr", "w:tblGrid", "w:tblPrEx", "w:trPr", "w:tcPr"].includes(child.name)) {
      yield child;
    } else if (!child.name.startsWith("w:")) {
      yield* tableProperties(child);
    }
  }
}

function isWordCellMerge(property: OfficeNode): boolean {
  return (
    property.name === "w:vMerge" ||
    property.name === "w:hMerge" ||
    (property.name === "w:gridSpan" && property.attributes.get("w:val") !== "1") ||
    property.children.some(isWordCellMerge)
  );
}

// A hyperlink or extension can carry behavior even when it looks like formatting.
export function plainDrawingFormat(node: OfficeNode): boolean {
  return (
    node.name.startsWith("a:") &&
    !["a:hlinkClick", "a:hlinkMouseOver", "a:extLst"].includes(node.name) &&
    [...node.attributes.keys()].every((key) => !key.includes(":")) &&
    node.children.every(plainDrawingFormat)
  );
}

// Compare original properties verbatim. An undefined format keeps the run
// separate even from another run with the same unsupported metadata.
function runFormat(run: OfficeNode, node: OfficeNode): string | undefined {
  requireOffice(run.children.length <= 2 && run.children.at(-1) === node);
  const properties = run.children.length === 2 ? run.children[0] : undefined;
  if (run.name === "w:r") {
    // Revision session IDs stay on their runs and don't change the style.
    if (
      [...run.attributes.keys()].some((key) => key !== "w:rsidR" && key !== "w:rsidRPr") ||
      [...node.attributes.keys()].some((key) => key !== "xml:space")
    )
      return undefined;
  } else if (
    run.attributes.size ||
    node.attributes.size ||
    (properties && !plainDrawingFormat(properties))
  ) {
    return undefined;
  }
  return properties ? properties.xml.slice(properties.start, properties.end) : "";
}

export function editRun(node: OfficeNode, value: string, edits: OfficeEdit[]): void {
  if (
    (node.name === "w:t" || node.name === "t") &&
    value.trim() !== value &&
    node.attributes.get("xml:space") !== "preserve"
  ) {
    if (node.attributes.get("xml:space") === "default") {
      edits.push(editOfficeAttribute(node, "xml:space", "preserve"));
    } else {
      requireOffice(!node.attributes.has("xml:space"));
      edits.push({
        start: node.openEnd - 1,
        end: node.openEnd - 1,
        replacement: ' xml:space="preserve"',
      });
    }
  }
  edits.push(editText(node, value));
}

function paragraphRuns(
  paragraph: OfficeNode,
  nodes: readonly OfficeNode[],
  prefix: "w" | "a",
): TextRun[] {
  if (prefix === "w") {
    requireOffice(
      !hasWordRevision(paragraph) &&
        paragraph.children.every(
          (child, i) => child.name === "w:r" || (i === 0 && child.name === "w:pPr"),
        ),
    );
  } else {
    requireOffice(
      paragraph.children.every(
        (child, i) =>
          child.name === "a:r" ||
          (i === 0 && child.name === "a:pPr") ||
          (i === paragraph.children.length - 1 && child.name === "a:endParaRPr"),
      ),
    );
  }
  const runs: TextRun[] = [];
  const plainDefaults =
    prefix === "w" || [...officeDescendants(paragraph, "a:defRPr")].every(plainDrawingFormat);
  let offset = 0;
  for (const run of paragraph.children) {
    if (run.name !== prefix + ":r") continue;
    const node = officeChild(run, prefix + ":t");
    requireOffice(
      nodes[runs.length] === node &&
        run.children.every((child) => child === node || child.name === prefix + ":rPr"),
    );
    const format = runFormat(run, node);
    const end = offset + officeText(node).length;
    runs.push({ node, start: offset, end, format: plainDefaults ? format : undefined });
    offset = end;
  }
  requireOffice(nodes.length === runs.length);
  return runs;
}

// Only a single formatting group can own new text in an empty notes paragraph.
export function emptyNoteRun(paragraph: OfficeNode): TextRun | undefined {
  const runs = paragraphRuns(paragraph, [...officeDescendants(paragraph, "a:t")], "a");
  const first = runs[0];
  requireOffice(
    runs.every((run) => run.end === 0 && run.format !== undefined && run.format === first?.format),
  );
  return first;
}

export function editParagraph(
  paragraph: OfficeNode,
  next: string,
  edits: OfficeEdit[],
  allowJoining = true,
): void {
  const prefix = paragraph.name === "w:p" ? "w" : "a";
  const nodes = [...officeDescendants(paragraph, prefix + ":t")];
  const text = nodes.map(officeText).join("");
  if (prefix === "a" && /[\r\n]/.test(text)) {
    requireOffice(slideTextLine(text) === next);
    return;
  }
  if (text === next) return;
  editRuns(text, paragraphRuns(paragraph, nodes, prefix), next, edits, allowJoining);
}

/**
 * A plain text edit needs exactly one possible owner, even for repeated
 * text or insertions on a style boundary.
 */
export function editRuns(
  text: string,
  runs: readonly TextRun[],
  next: string,
  edits: OfficeEdit[],
  allowJoining = true,
): void {
  let prefixLength = 0;
  let suffixLength = 0;
  while (prefixLength < text.length && text[prefixLength] === next[prefixLength]) prefixLength++;
  while (suffixLength < text.length && text.at(-1 - suffixLength) === next.at(-1 - suffixLength))
    suffixLength++;
  let first = 0;
  let groupStart = 0;
  let change: readonly TextRun[] | undefined;
  for (const [index, run] of runs.entries()) {
    if (allowJoining && run.format !== undefined && run.format === runs[index + 1]?.format)
      continue;
    const tail = text.length - run.end;
    if (prefixLength >= groupStart && suffixLength >= tail && groupStart + tail <= next.length) {
      requireOffice(!change);
      change = runs.slice(first, index + 1);
    }
    first = index + 1;
    groupStart = run.end;
  }
  const last = change?.at(-1);
  requireOffice(change && last);

  // Keep untouched runs byte-for-byte. Insert once in the first affected
  // run and keep the surviving suffix in the last, including its whitespace.
  const unchangedTail = text.length - last.end;
  const shorterLength = Math.min(text.length, next.length);
  const from = Math.min(prefixLength, shorterLength - unchangedTail);
  let suffix = Math.min(suffixLength, shorterLength - from);
  // Two different code points may share only a low surrogate.
  if (suffix && /[\uDC00-\uDFFF]/.test(text.charAt(text.length - suffix))) suffix--;
  const to = text.length - suffix;
  let replacement = next.slice(from, next.length - suffix);
  for (const { node, start, end } of change) {
    if (node.openEnd === node.end) continue;
    if (end < from || (end === from && from !== to)) continue;
    const value = text.slice(start, from) + replacement + text.slice(to, end);
    if (value !== text.slice(start, end)) editRun(node, value, edits);
    if (end >= to) return;
    replacement = "";
  }
  // A group of self-closing text nodes has nowhere to insert content.
  requireOffice(false);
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
  function visit(node: OfficeNode, parentPath: string, readOnly: boolean) {
    if (node.name === "w:p") {
      const line = lines[index++];
      requireOffice(line !== undefined && officeDescendants(node, "w:p").next().done);
      // Only direct table → row → cell steps may repeat. A wrapper at
      // any depth keeps its paragraphs in the text view but read-only.
      if (!readOnly && /^w:body(?:\/w:tbl\/w:tr\/w:tc)*$/.test(parentPath)) {
        editParagraph(node, line, edits);
      } else {
        requireOffice([...officeDescendants(node, "w:t")].map(officeText).join("") === line);
      }
      return;
    }
    // A revision in the enclosing structure also covers nested cells.
    // Inspect only its properties so a tracked sibling stays independent.
    const properties = ["w:tbl", "w:tr", "w:tc"].includes(node.name)
      ? [...tableProperties(node)]
      : [];
    const protectedContent = readOnly || properties.some(hasWordRevision);
    const path = parentPath ? parentPath + "/" + node.name : node.name;
    const merged = properties.some(
      (property) => property.name === "w:tcPr" && isWordCellMerge(property),
    );
    for (const child of node.children) {
      // A nested edit needs an unmerged cell at every level. Keep the
      // existing rules for paragraphs directly in a top-level cell.
      const nestedMerge = merged && (child.name === "w:tbl" || parentPath.includes("/w:tc/"));
      visit(child, path, protectedContent || nestedMerge);
    }
  }
  visit(body, "", false);
  requireOffice(index === lines.length);
  file.edit(path, edits);
}

function shapeText(body: OfficeNode): OfficeNode[] {
  return body.children.filter(
    (child) =>
      child.name === "a:p" &&
      [...officeDescendants(child, "a:t")].some((node) => officeText(node).length),
  );
}

export function slideShapeTree(slide: OfficeNode): OfficeNode {
  requireOfficeParents(slide, { "p:cSld": slide.name, "p:spTree": "p:cSld" });
  const tree = officeChild(officeChild(slide, "p:cSld"), "p:spTree");
  const shapeIds = new Set<number>();
  for (const node of officeDescendants(tree, "p:cNvPr")) {
    const shapeId = Number(officeAttribute(node, "id"));
    requireOffice(
      Number.isInteger(shapeId) && shapeId >= 0 && shapeId <= 0xffffffff && !shapeIds.has(shapeId),
    );
    shapeIds.add(shapeId);
  }
  return tree;
}

export function reviseSlides(
  file: OfficePackage,
  content: string,
  readOnly = false,
): readonly string[] {
  const path = "ppt/presentation.xml";
  const deck = file.main(path, "presentationml.presentation.main", "p:presentation");
  requireOfficeParents(deck, { "p:sldIdLst": "p:presentation", "p:sldId": "p:sldIdLst" });
  const ordered = officeChild(deck, "p:sldIdLst").children;
  const slides = parseMarkdownDeck(content, "revise");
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
    // A character animation is indexed into the shape's original text. Even
    // edits in an earlier paragraph can change what the range points to.
    const characterTargets = new Set<number>();
    for (const target of officeDescendants(slide, "p:spTgt")) {
      if (!officeDescendants(target, "p:charRg").next().done)
        characterTargets.add(Number(officeAttribute(target, "spid")));
    }
    const tree = slideShapeTree(slide);
    const edits: OfficeEdit[] = [];
    let title = next.title || undefined;
    let bullet = 0;
    // Read in the same order as the Markdown projection, including groups.
    // Only standalone placeholders can be revised.
    const standalone = new Set(tree.children);
    for (const shape of officeDescendants(tree, "p:sp")) {
      const nonVisual = officeChild(shape, "p:nvSpPr");
      const properties = officeChild(nonVisual, "p:nvPr");
      const placeholders = properties.children.filter((child) => child.name === "p:ph");
      requireOffice(placeholders.length <= 1);
      const type = placeholders[0]?.attributes.get("type");
      const role = slidePlaceholderRole(type);
      if (!role) continue;
      // A placeholder with no text body contributes no line and needs no edit.
      if (officeDescendants(shape, "p:txBody").next().done) continue;
      const before = edits.length;
      const body = officeChild(shape, "p:txBody");
      // Default and level-specific list styles can supply links to runs with
      // no explicit properties. Keep the runs separate if any level does.
      const plainList = body.children.every(
        (child) =>
          child.name !== "a:lstStyle" ||
          [...officeDescendants(child, "a:defRPr")].every(plainDrawingFormat),
      );
      for (const paragraph of shapeText(body)) {
        const line = role === "title" ? title : next.bullets[bullet++];
        requireOffice(line !== undefined);
        if (role === "title") title = undefined;
        editParagraph(paragraph, line, edits, plainList);
      }
      if (edits.length !== before) {
        requireOffice(standalone.has(shape));
        const shapeId = Number(officeAttribute(officeChild(nonVisual, "p:cNvPr"), "id"));
        requireOffice(!characterTargets.has(shapeId));
        for (const lock of officeDescendants(nonVisual, "a:spLocks"))
          requireOffice(["0", "false"].includes(lock.attributes.get("noTextEdit") ?? "0"));
      }
    }
    // The adapter keeps a slide with no projected placeholders in order
    // with a synthetic heading. It has no text owner and cannot be edited.
    const blank = title === "Untitled" && bullet === 0 && !edits.length;
    requireOffice((title === undefined || blank) && bullet === next.bullets.length);
    if (edits.length) {
      requireOffice(!readOnly);
      repairWorkTransforms(tree, edits);
    }
    file.edit(name, edits);
  }
  return [...paths];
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
