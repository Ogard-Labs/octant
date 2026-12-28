import type { OfficePackage } from "./workOfficePackage";
import {
  editParagraph,
  emptyNoteRun,
  plainDrawingFormat,
  slideShapeTree,
} from "./workOfficeTextRevision";
import {
  type OfficeEdit,
  type OfficeNode,
  editText,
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

function requireNoLinks(node: OfficeNode): void {
  for (const link of ["a:hlinkClick", "a:hlinkHover", "a:hlinkMouseOver"])
    requireOffice(officeDescendants(node, link).next().done);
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
    requireNoLinks(shape);
    // Notes can inherit a link from a master list level outside the placeholder.
    if (root.name === "p:notesMaster") {
      for (const style of officeDescendants(root, "p:notesStyle")) requireNoLinks(style);
    }
    for (const lock of officeDescendants(shape, "a:spLocks"))
      requireOffice(["0", "false"].includes(lock.attributes.get("noTextEdit") ?? "0"));
  }
  return { shape, ph };
}

function emptyFormat(paragraph: OfficeNode): string {
  const properties = paragraph.children
    .filter((node) => node.name !== "a:r")
    .map((node) => node.xml.slice(node.start, node.end));
  return JSON.stringify([[...paragraph.attributes], properties, emptyNoteRun(paragraph)?.format]);
}

function fillParagraph(paragraph: OfficeNode, line: string): OfficeEdit {
  const text = emptyNoteRun(paragraph)?.node;
  if (text) {
    if (text.openEnd !== text.end) return editText(text, line);
    return {
      start: text.end - 2,
      end: text.end,
      replacement: ">" + escapeOfficeText(line) + "</a:t>",
    };
  }
  const run = noteRun(line);
  if (paragraph.openEnd === paragraph.end)
    return { start: paragraph.end - 2, end: paragraph.end, replacement: ">" + run + "</a:p>" };
  const at =
    paragraph.children.find((node) => node.name === "a:endParaRPr")?.start ?? paragraph.closeStart;
  return { start: at, end: at, replacement: run };
}

// Match unchanged paragraphs in order, including interior lines. Each
// occurrence is visited once, even when thousands of cues have the same text.
function* matchingParagraphs(previous: readonly string[], lines: readonly string[]) {
  const positions = new Map<string, { indexes: number[]; used: number }>();
  for (const [i, text] of previous.entries()) {
    if (!text) continue;
    const match = positions.get(text);
    if (match) match.indexes.push(i);
    else positions.set(text, { indexes: [i], used: 0 });
  }
  let last = -1;
  for (const [i, text] of lines.entries()) {
    const match = positions.get(text);
    if (!match) continue;
    const index = match.indexes[match.used++];
    requireOffice(index !== undefined && index > last);
    last = index;
    yield [index, i] as const;
  }
  // A change in the number of identical cues cannot identify which
  // differently formatted occurrence to keep.
  for (const { indexes, used } of positions.values())
    requireOffice(!used || used === indexes.length);
  yield [previous.length, lines.length] as const;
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
  const paragraphs = body.children
    .filter((node) => node.name === "a:p")
    .map((node) => {
      const runs = [...officeDescendants(node, "a:t")];
      const text = runs.map(officeText).join("");
      requireOffice(!/[\r\n]/.test(text));
      return { node, text, hasRun: runs.length > 0 };
    });
  const previous = paragraphs.map((paragraph) => paragraph.text);
  requireOffice(previous.filter(Boolean).join("\n") === original);
  const edits: OfficeEdit[] = [];
  let start = 0;
  let next = 0;
  for (const [end, nextEnd] of matchingParagraphs(previous, lines)) {
    // Preserve empty spacing when replacing visible text. When adding text,
    // reuse cleared runs before empty placeholders or new paragraphs.
    const gap = paragraphs.slice(start, end);
    let available = nextEnd - next;
    let cleared = 0;
    for (const { text, hasRun } of gap) {
      if (text) available--;
      else if (hasRun) cleared++;
    }
    const slots = { run: Math.min(available, cleared), paragraph: available - cleared };
    // A partial refill loses the association between lines and their old
    // paragraphs. Only choose by position when every candidate looks alike.
    for (const kind of ["run", "paragraph"] as const) {
      if (slots[kind] <= 0) continue;
      const choices = gap.filter(({ text, hasRun }) => !text && hasRun === (kind === "run"));
      if (slots[kind] < choices.length) {
        // Even identical empty cues can straddle a revised paragraph.
        // Picking the earlier one would shift that paragraph into its style.
        const first = choices[0];
        const last = choices.at(-1);
        requireOffice(
          first && last && gap.indexOf(last) - gap.indexOf(first) + 1 === choices.length,
        );
        requireOffice(new Set(choices.map(({ node }) => emptyFormat(node))).size === 1);
      }
    }
    for (const { node, text, hasRun } of gap) {
      if (!text) {
        const kind = hasRun ? "run" : "paragraph";
        if (slots[kind] <= 0) continue;
        slots[kind]--;
      }
      const line = next < nextEnd ? lines[next++] : "";
      requireOffice(line !== undefined);
      if (text) editParagraph(node, line, edits);
      else edits.push(fillParagraph(node, line));
    }
    if (next < nextEnd) {
      const at = paragraphs[end]?.node.start ?? body.closeStart;
      edits.push({ start: at, end: at, replacement: noteParagraphs(lines.slice(next, nextEnd)) });
    }
    start = end + 1;
    next = nextEnd + 1;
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
