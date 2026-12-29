import type { SlideTable } from "@octant/contracts/previews";
import { officeDescendants, officeText, type OfficeNode } from "./workOfficeXml";

export interface SlideTablePreview {
  /** Title and paragraphs, including table text, in presentation order. */
  readonly slides: readonly string[];
  readonly tables: ReadonlyMap<number, readonly SlideTable[]>;
  /** Index of each grid among all a:tbl nodes in its slide, including flat fallbacks. */
  readonly tableIndexes: ReadonlyMap<number, readonly number[]>;
}

export function unmergedSlideCell(attrs: ReadonlyMap<string, string>): boolean {
  return (
    (attrs.get("gridSpan") ?? "1") === "1" &&
    (attrs.get("rowSpan") ?? "1") === "1" &&
    /^(0|false)$/.test(attrs.get("hMerge") ?? "0") &&
    /^(0|false)$/.test(attrs.get("vMerge") ?? "0")
  );
}

function names(node: OfficeNode) {
  return node.children.map((child) => child.name).join(" ");
}

// Keep ordinary typography, alignment, fills and borders. Unknown elements
// can carry behaviour, including links on paragraph or list defaults.
const formatting = new Set([
  "a:bodyPr",
  "a:lstStyle",
  "a:pPr",
  "a:defRPr",
  "a:endParaRPr",
  "a:rPr",
  "a:latin",
  "a:ea",
  "a:cs",
  "a:sym",
  "a:buNone",
  "a:noAutofit",
  "a:normAutofit",
  "a:lnSpc",
  "a:spcBef",
  "a:spcAft",
  "a:spcPts",
  "a:spcPct",
  "a:tcPr",
  "a:lnL",
  "a:lnR",
  "a:lnT",
  "a:lnB",
  "a:prstDash",
  "a:noFill",
  "a:solidFill",
  "a:srgbClr",
  "a:schemeClr",
  "a:lumMod",
  "a:lumOff",
  "a:alpha",
  "a:tblPr",
  "a:tableStyleId",
]);

function plainProperties(node: OfficeNode): boolean {
  return (
    formatting.has(node.name) &&
    [...node.attributes.keys()].every((key) => !key.includes(":")) &&
    node.children.every(plainProperties)
  );
}

// The whole cell must form one formatting group for editParagraph, even
// when the proposed change would touch just one of its runs.
function cellParagraph(cell: OfficeNode) {
  const [body, properties] = cell.children;
  if (
    !body ||
    !/^a:txBody( a:tcPr)?$/.test(names(cell)) ||
    (properties && !plainProperties(properties)) ||
    !/^a:bodyPr (a:lstStyle )?a:p$/.test(names(body)) ||
    !["0", "false"].includes(body.children[0]?.attributes.get("fromWordArt") ?? "0") ||
    !body.children.slice(0, -1).every(plainProperties)
  )
    return;
  const paragraph = body.children.at(-1);
  if (!paragraph || !/^(a:pPr )?a:r( a:r)*( a:endParaRPr)?$/.test(names(paragraph))) return;
  let format: string | undefined;
  let text = "";
  for (const run of paragraph.children) {
    if (run.name !== "a:r") {
      if (!plainProperties(run)) return;
      continue;
    }
    if (run.attributes.size || !/^(a:rPr )?a:t$/.test(names(run))) return;
    const node = run.children.at(-1);
    if (!node || node.children.length || node.attributes.size) return;
    const style = run.children.length === 2 ? run.children[0] : undefined;
    if (style && !plainProperties(style)) return;
    const current = style ? style.xml.slice(style.start, style.end) : "";
    if (format !== undefined && format !== current) return;
    format = current;
    text += officeText(node);
  }
  if (text.trim() && !/[\r\n\u2028\u2029]/.test(text)) return { paragraph, text };
}

function standaloneTable(frame: OfficeNode) {
  const [nonVisual, transform, graphic] = frame.children;
  if (
    names(frame) !== "p:nvGraphicFramePr p:xfrm a:graphic" ||
    !nonVisual ||
    !transform ||
    !graphic ||
    names(nonVisual) !== "p:cNvPr p:cNvGraphicFramePr p:nvPr" ||
    names(transform) !== "a:off a:ext" ||
    transform.children.some((child) => child.children.length) ||
    names(graphic) !== "a:graphicData"
  )
    return;
  const [identity, settings, properties] = nonVisual.children;
  const data = graphic.children[0];
  const table = data?.children[0];
  if (
    !identity ||
    identity.children.length ||
    !["0", "false"].includes(identity.attributes.get("hidden") ?? "0") ||
    !settings ||
    settings.attributes.size ||
    settings.children.length > 1 ||
    !properties ||
    properties.children.length ||
    !settings.children.every(
      (lock) =>
        lock.name === "a:graphicFrameLocks" &&
        !lock.children.length &&
        [...lock.attributes.values()].every((value) => value === "0" || value === "false"),
    ) ||
    data?.attributes.get("uri") !== "http://schemas.openxmlformats.org/drawingml/2006/table" ||
    !table ||
    names(data) !== "a:tbl" ||
    !/^(a:tblPr )?a:tblGrid( a:tr)+$/.test(names(table))
  )
    return;
  const grid = table.children.find((child) => child.name === "a:tblGrid");
  if (
    !grid ||
    !grid.children.length ||
    !grid.children.every((column) => column.name === "a:gridCol" && !column.children.length) ||
    !table.children.every((child) => child.name !== "a:tblPr" || plainProperties(child))
  )
    return;
  const rows = table.children.filter((child) => child.name === "a:tr");
  if (
    !rows.every(
      (row) =>
        row.children.length === grid.children.length &&
        row.children.every(
          (cell) =>
            cell.name === "a:tc" &&
            [...cell.attributes.keys()].every((key) => !key.includes(":")) &&
            unmergedSlideCell(cell.attributes),
        ),
    )
  )
    return;
  return { table, rows, identity };
}

// Find the exact source element for each rendered grid. Grouped tables
// count in the viewer, while merged or otherwise flattened tables do not.
export function* slideTableCells(
  slide: OfficeNode,
  tree: OfficeNode,
  preview: SlideTablePreview,
  slideNumber: number,
  characterTargets: ReadonlySet<number>,
) {
  const tables = preview.tables.get(slideNumber);
  const indexes = preview.tableIndexes.get(slideNumber);
  const text = preview.slides[slideNumber - 1];
  if (!tables || !indexes || !text || !["1", "true"].includes(slide.attributes.get("show") ?? "1"))
    return;
  const source = [...officeDescendants(slide, "a:tbl")];
  const positions = new Map(indexes.map((index, position) => [source[index], position]));
  for (const frame of tree.children) {
    if (frame.name !== "p:graphicFrame") continue;
    const target = standaloneTable(frame);
    if (!target) continue;
    // slideShapeTree has already checked every ID and rejected aliases.
    const frameId = Number(target.identity.attributes.get("id"));
    if (characterTargets.has(frameId)) continue;
    const index = positions.get(target.table);
    if (index === undefined) continue;
    const visible = tables[index];
    if (!visible || visible.rows.length !== target.rows.length) continue;
    for (const [r, row] of target.rows.entries()) {
      for (const [c, cell] of row.children.entries()) {
        const range = visible.rows[r]?.[c];
        const value = cellParagraph(cell);
        if (range && value && text.slice(range.startOffset, range.endOffset) === value.text)
          yield { ...value, frameId, table: index + 1, row: r + 1, column: c + 1 };
      }
    }
  }
}
