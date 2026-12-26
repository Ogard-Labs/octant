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
import { slideTableCells, type SlideTablePreview } from "./workSlideTable";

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

function drawingParagraph(paragraph: OfficeNode): boolean {
  return paragraph.children.every(
    (child, i) =>
      child.name === "a:r" ||
      (i === 0 && child.name === "a:pPr") ||
      (i === paragraph.children.length - 1 && child.name === "a:endParaRPr"),
  );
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
    requireOffice(drawingParagraph(paragraph));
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

// A malformed identity must never alias a different shape on a conflict read.
function presentationId(value: string): number {
  requireOffice(/^\d+$/.test(value));
  const id = Number(value);
  requireOffice(id <= 0xffffffff);
  return id;
}

export function slideShapeTree(slide: OfficeNode): OfficeNode {
  requireOfficeParents(slide, { "p:cSld": slide.name, "p:spTree": "p:cSld" });
  const tree = officeChild(officeChild(slide, "p:cSld"), "p:spTree");
  const shapeIds = new Set<number>();
  for (const node of officeDescendants(tree, "p:cNvPr")) {
    const shapeId = presentationId(officeAttribute(node, "id"));
    requireOffice(!shapeIds.has(shapeId));
    shapeIds.add(shapeId);
  }
  return tree;
}

interface SlideField {
  readonly kind: "placeholder" | "box" | "cell";
  readonly prefix: string;
  readonly text: string;
  readonly paragraph: OfficeNode;
  readonly editable: boolean;
  readonly plainList: boolean;
}

interface OfficeSlide {
  readonly name: string;
  readonly tree: OfficeNode;
  readonly fields: readonly SlideField[];
}

// A text box can still carry behavior, or WordArt and 3D geometry. Check
// the entire shape, including links in defaults and nonvisual properties.
function plainBoxProperties(node: OfficeNode): boolean {
  switch (node.name) {
    case "p:ph":
    case "p:sp":
    case "a:custGeom":
    case "a:prstTxWarp":
    case "a:flatTx":
    case "a:scene3d":
    case "a:sp3d":
    case "a:hlinkClick":
    case "a:hlinkHover":
    case "a:hlinkMouseOver":
    case "a:br":
    case "a:fld":
      return false;
    case "a:bodyPr":
      if (!["0", "false"].includes(node.attributes.get("fromWordArt") ?? "0")) return false;
      break;
    case "a:prstGeom":
      if (node.attributes.get("prst") !== "rect") return false;
      break;
    case "a:spLocks":
      return (
        !node.children.length &&
        [...node.attributes.values()].every((value) => value === "0" || value === "false")
      );
  }
  return node.children.every(plainBoxProperties);
}

function plainTextBox(shape: OfficeNode, body: OfficeNode): boolean {
  if (!shape.children.every(plainBoxProperties)) return false;
  for (const child of shape.children) {
    if (child.name === "p:nvSpPr" || child === body) continue;
    if (child.name !== "p:style" && child.name !== "p:spPr") return false;
    if (!child.children.every(plainDrawingFormat)) return false;
  }
  for (const child of body.children) {
    if (!plainDrawingFormat(child)) return false;
    if (child.name === "a:bodyPr" || child.name === "a:lstStyle") continue;
    if (child.name !== "a:p" || !drawingParagraph(child)) return false;
    for (const run of child.children) {
      if (run.name !== "a:r") continue;
      const text = run.children.at(-1);
      if (
        text?.name !== "a:t" ||
        (run.children.length !== 1 &&
          !(run.children.length === 2 && run.children[0]?.name === "a:rPr")) ||
        text.children.length ||
        /[\r\n]/.test(officeText(text))
      )
        return false;
    }
  }
  return true;
}

function* presentationSlides(
  file: OfficePackage,
  preview?: SlideTablePreview,
): Generator<OfficeSlide> {
  const path = "ppt/presentation.xml";
  const deck = file.main(path, "presentationml.presentation.main", "p:presentation");
  requireOfficeParents(deck, { "p:sldIdLst": "p:presentation", "p:sldId": "p:sldIdLst" });
  const ordered = officeChild(deck, "p:sldIdLst").children;
  const ids = new Set<number>();
  const paths = new Set<string>();
  for (const [index, item] of ordered.entries()) {
    const id = presentationId(officeAttribute(item, "id"));
    requireOffice(item.name === "p:sldId" && id >= 256 && id < 2 ** 31 && !ids.has(id));
    ids.add(id);
    const name = file.target(path, officeAttribute(item, "r:id"), "slide");
    requireOffice(!paths.has(name));
    paths.add(name);
    const slide = file.part(name, "presentationml.slide", "p:sld");
    const tree = slideShapeTree(slide);
    const fields = slideFields(slide, tree, id, preview, index + 1);
    yield { name, tree, fields };
  }
}

function slideFields(
  slide: OfficeNode,
  tree: OfficeNode,
  id: number,
  preview: SlideTablePreview | undefined,
  slideNumber: number,
): readonly SlideField[] {
  // A character animation is indexed into the shape's original text. Even
  // edits in an earlier paragraph can change what the range points to.
  const characterTargets = new Set<number>();
  for (const target of officeDescendants(slide, "p:spTgt")) {
    if (!officeDescendants(target, "p:charRg").next().done)
      characterTargets.add(presentationId(officeAttribute(target, "spid")));
  }
  const fields: SlideField[] = [];
  let title: SlideField | undefined;
  let box = 0;
  const standalone = new Set(tree.children);
  for (const shape of officeDescendants(tree, "p:sp")) {
    const nonVisual = officeChild(shape, "p:nvSpPr");
    const properties = officeChild(nonVisual, "p:nvPr");
    const placeholders = properties.children.filter((child) => child.name === "p:ph");
    requireOffice(placeholders.length <= 1);
    const role = slidePlaceholderRole(placeholders[0]?.attributes.get("type"));
    if (!role) {
      if (!preview || placeholders.length || !standalone.has(shape)) continue;
      const settings = nonVisual.children.filter((child) => child.name === "p:cNvSpPr");
      const setting = settings[0];
      if (
        settings.length !== 1 ||
        !setting ||
        !["1", "true"].includes(setting.attributes.get("txBox") ?? "")
      )
        continue;
      box++;
      if (setting.children.some((child) => child.name !== "a:spLocks")) continue;
    }
    if (officeDescendants(shape, "p:txBody").next().done) continue;
    const body = officeChild(shape, "p:txBody");
    const identity = officeChild(nonVisual, "p:cNvPr");
    const shapeId = presentationId(officeAttribute(identity, "id"));
    const editable =
      standalone.has(shape) &&
      !characterTargets.has(shapeId) &&
      [...officeDescendants(nonVisual, "a:spLocks")].every((lock) =>
        ["0", "false"].includes(lock.attributes.get("noTextEdit") ?? "0"),
      );
    if (
      !role &&
      (!editable ||
        properties.children.length ||
        !["0", "false"].includes(identity.attributes.get("hidden") ?? "0") ||
        !["1", "true"].includes(slide.attributes.get("show") ?? "1") ||
        !plainTextBox(shape, body))
    )
      continue;
    // Default and level-specific list styles can supply links to runs with
    // no explicit properties. Keep the runs separate if any level does.
    const plainList = body.children.every(
      (child) =>
        child.name !== "a:lstStyle" ||
        [...officeDescendants(child, "a:defRPr")].every(plainDrawingFormat),
    );
    let line = 0;
    for (const paragraph of body.children) {
      if (paragraph.name !== "a:p") continue;
      line++;
      const text = slideTextLine([...officeDescendants(paragraph, "a:t")].map(officeText).join(""));
      if (!text) continue;
      // The local label uses presentation order. The two IDs distinguish
      // replacement shapes or slides at that position on a conflict read.
      const prefix =
        role === "title" ? "# " : role === "bullet" ? "- " : `@${box}.${line}/${id}.${shapeId} `;
      const field: SlideField = {
        kind: role ? "placeholder" : "box",
        prefix,
        text,
        paragraph,
        editable,
        plainList,
      };
      if (role === "title") {
        requireOffice(!title);
        title = field;
      } else fields.push(field);
    }
  }
  if (preview?.tables.has(slideNumber)) {
    for (const cell of slideTableCells(slide, tree, preview, slideNumber, characterTargets)) {
      fields.push({
        kind: "cell",
        prefix: `|${cell.table}.${cell.row}.${cell.column}/${id}.${cell.frameId} `,
        text: cell.text,
        paragraph: cell.paragraph,
        editable: true,
        plainList: true,
      });
    }
    fields.sort((a, b) => a.paragraph.start - b.paragraph.start);
  }
  if (title) fields.unshift(title);
  return fields;
}

export function reviseSlides(file: OfficePackage, content: string): void {
  const slides = parseMarkdownDeck(content, "revise");
  let index = 0;
  for (const { name, tree, fields } of presentationSlides(file)) {
    const next = slides[index++];
    requireOffice(next);
    const edits: OfficeEdit[] = [];
    let title = next.title || undefined;
    let bullet = 0;
    for (const field of fields) {
      const line = field.prefix === "# " ? title : next.bullets[bullet++];
      requireOffice(line !== undefined);
      if (field.prefix === "# ") title = undefined;
      if (line === field.text) continue;
      requireOffice(field.editable);
      editParagraph(field.paragraph, line, edits, field.plainList);
    }
    const blank = title === "Untitled" && !fields.length;
    requireOffice((title === undefined || blank) && bullet === next.bullets.length);
    if (edits.length) repairWorkTransforms(tree, edits);
    file.edit(name, edits);
  }
  requireOffice(index === slides.length);
}

// Construct the local review text and its patch from the same validated
// nodes. A client-supplied prefix never selects a shape or grants an edit.
export function localSlides(file: OfficePackage, preview: SlideTablePreview) {
  return Array.from(presentationSlides(file, preview), ({ name, tree, fields }) => ({
    name,
    text: fields.map((field) => field.prefix + field.text).join("\n"),
    revise(text: string) {
      requireOffice(fields.length <= 128);
      const lines = text.split("\n", fields.length + 1);
      requireOffice(lines.length === fields.length);
      const edits: OfficeEdit[] = [];
      let changed: SlideField["kind"] | undefined;
      for (const [index, field] of fields.entries()) {
        const line = lines[index];
        requireOffice(line !== undefined && line.startsWith(field.prefix));
        const value = line.slice(field.prefix.length);
        if (value === field.text) continue;
        requireOffice(!changed && field.editable && value && !value.includes("\r"));
        changed = field.kind;
        if (changed === "cell") requireOffice(value.trim() && !/[\u2028\u2029]/.test(value));
        editParagraph(field.paragraph, value, edits, field.plainList);
        if (changed === "placeholder") repairWorkTransforms(tree, edits);
      }
      requireOffice(changed && edits.length);
      file.edit(name, edits);
      return changed;
    },
  }));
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
