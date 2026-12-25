import type { OfficePackage } from "./workOfficePackage";
import { editParagraph, plainDrawingFormat, slideShapeTree } from "./workOfficeTextRevision";
import {
  type OfficeEdit,
  type OfficeNode,
  escapeOfficeText,
  officeAttribute,
  officeChild,
  officeDescendants,
  officeText,
  requireOffice,
  requireOfficeParents,
} from "./workOfficeXml";

function noteRun(line: string): string {
  return "<a:r><a:t>" + escapeOfficeText(line) + "</a:t></a:r>";
}

function noteParagraphs(lines: readonly string[]): string {
  return lines.map((line) => "<a:p>" + noteRun(line) + "</a:p>").join("");
}

function noteBody(lines: readonly string[]): string {
  return "<p:txBody><a:bodyPr/><a:lstStyle/>" + noteParagraphs(lines) + "</p:txBody>";
}

function placeholder(root: OfficeNode, type: "body" | "sldImg") {
  const tree = slideShapeTree(root);
  const matches = [...officeDescendants(root, "p:ph")].filter(
    (node) => node.attributes.get("type") === type,
  );
  const ph = matches[0];
  requireOffice(ph && matches.length === 1);
  const shape = tree.children.find(
    (node) => node.name === "p:sp" && node.start < ph.start && node.end > ph.end,
  );
  requireOffice(shape);
  const properties = officeChild(officeChild(shape, "p:nvSpPr"), "p:nvPr");
  requireOffice(officeChild(properties, "p:ph") === ph);
  if (type === "body") {
    for (const lock of officeDescendants(shape, "a:spLocks"))
      requireOffice(["0", "false"].includes(lock.attributes.get("noTextEdit") ?? "0"));
  }
  return { shape, ph };
}

function fillParagraph(paragraph: OfficeNode, line: string): OfficeEdit {
  requireOffice(
    paragraph.children.every((child) => child.name === "a:pPr" || child.name === "a:endParaRPr"),
  );
  const run = noteRun(line);
  if (paragraph.openEnd === paragraph.end)
    return { start: paragraph.end - 2, end: paragraph.end, replacement: ">" + run + "</a:p>" };
  const at =
    paragraph.children.find((node) => node.name === "a:endParaRPr")?.start ?? paragraph.closeStart;
  return { start: at, end: at, replacement: run };
}

function changeBody(file: OfficePackage, name: string, original: string, lines: readonly string[]) {
  const notes = file.part(name, "presentationml.notesSlide", "p:notes");
  const { shape } = placeholder(notes, "body");
  requireOfficeParents(shape, { "p:txBody": "p:sp" });
  if (officeDescendants(shape, "p:txBody").next().done) {
    requireOffice(!original);
    // An empty placeholder can inherit all its geometry from the master.
    const at = shape.children.find((node) => node.name === "p:extLst")?.start ?? shape.closeStart;
    file.edit(name, [{ start: at, end: at, replacement: noteBody(lines) }]);
    return;
  }
  const body = officeChild(shape, "p:txBody");
  requireOffice(body.children.every(plainDrawingFormat));
  requireOfficeParents(body, { "a:p": "p:txBody", "a:t": "a:r", "a:r": "a:p" });
  requireOffice(
    officeDescendants(body, "a:br").next().done && officeDescendants(body, "a:fld").next().done,
  );
  const paragraphs = body.children.filter((node) => node.name === "a:p");
  const visible = paragraphs.filter((paragraph) =>
    [...officeDescendants(paragraph, "a:t")].some((node) => officeText(node).length),
  );
  const previous = visible.map((paragraph) =>
    [...officeDescendants(paragraph, "a:t")].map(officeText).join(""),
  );
  requireOffice(previous.join("\n") === original && previous.every((line) => !/[\r\n]/.test(line)));
  const edits: OfficeEdit[] = [];
  // A new first line must not take the formatting of an unchanged suffix.
  let prefix = 0;
  while (prefix < previous.length && previous[prefix] === lines[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < Math.min(previous.length, lines.length) - prefix &&
    previous.at(-1 - suffix) === lines.at(-1 - suffix)
  )
    suffix++;
  const keepFrom = visible.length - suffix;
  const nextEnd = lines.length - suffix;
  for (let i = prefix; i < keepFrom; i++) {
    const paragraph = visible[i];
    requireOffice(paragraph);
    editParagraph(paragraph, i < nextEnd ? (lines[i] ?? "") : "", edits);
  }
  let used = keepFrom;
  const first = paragraphs[0];
  if (!visible.length && first && lines[0]) {
    if (officeDescendants(first, "a:r").next().done) edits.push(fillParagraph(first, lines[0]));
    else editParagraph(first, lines[0], edits);
    used++;
  }
  if (nextEnd > used) {
    const at = visible[keepFrom]?.start ?? body.closeStart;
    edits.push({ start: at, end: at, replacement: noteParagraphs(lines.slice(used, nextEnd)) });
  }
  file.edit(name, edits);
}

function createNotes(
  file: OfficePackage,
  slide: string,
  lines: readonly string[],
  master: string | undefined,
) {
  let bodyIndex = "1";
  let imageIndex = "0";
  if (master) {
    const root = file.part(master, "presentationml.notesMaster", "p:notesMaster");
    bodyIndex = placeholder(root, "body").ph.attributes.get("idx") ?? "0";
    imageIndex = placeholder(root, "sldImg").ph.attributes.get("idx") ?? "0";
    requireOffice(
      [bodyIndex, imageIndex].every(
        (value) => /^\d+$/.test(value) && Number(value) <= 0xffffffff,
      ) && Number(bodyIndex) !== Number(imageIndex),
    );
  }
  const shape = (id: number, type: string, index: string, content: string) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${type}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>` +
    `<p:nvPr><p:ph type="${type}" idx="${index}"/></p:nvPr></p:nvSpPr><p:spPr/>${content}</p:sp>`;
  const xml =
    '<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
    '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
    shape(2, "sldImg", imageIndex, "") +
    shape(3, "body", bodyIndex, noteBody(lines)) +
    "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>";
  file.addNotesSlide(slide, xml, master);
}

/** Follow the selected slide's relationship, never its ordinal or its filename. */
export function reviseSpeakerNotes(
  file: OfficePackage,
  slide: string,
  original: string,
  next: string,
): void {
  const lines = next ? next.split("\n") : [];
  requireOffice(lines.every((line) => line && !line.includes("\r")));
  const presentation = "ppt/presentation.xml";
  const deck = file.main(presentation, "presentationml.presentation.main", "p:presentation");
  const master = file.optionalTarget(presentation, "notesMaster");
  requireOfficeParents(deck, {
    "p:notesMasterIdLst": "p:presentation",
    "p:notesMasterId": "p:notesMasterIdLst",
  });
  if (master) {
    const item = officeChild(officeChild(deck, "p:notesMasterIdLst"), "p:notesMasterId");
    requireOffice(
      file.target(presentation, officeAttribute(item, "r:id"), "notesMaster") === master,
    );
  } else requireOffice(officeDescendants(deck, "p:notesMasterId").next().done);
  const name = file.notesForSlide(slide);
  if (!name) {
    requireOffice(!original && next);
    createNotes(file, slide, lines, master);
    return;
  }
  requireOffice(name.startsWith("ppt/notesSlides/") && name.endsWith(".xml"));
  if (master) placeholder(file.part(master, "presentationml.notesMaster", "p:notesMaster"), "body");
  const back = file.optionalTarget(name, "slide");
  requireOffice((!back || back === slide) && file.optionalTarget(name, "notesMaster") === master);
  changeBody(file, name, original, lines);
}
