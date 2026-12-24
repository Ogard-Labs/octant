import type { CanvasEditableSlide } from "./canvasEditableDeck";
import type { CanvasPaperLook } from "./canvasLooks";

// A 16:9 PowerPoint page is 960 × 540 points. Keep its 5% horizontal
// margin and the same reading order as the slide kit.
function emu(points: number): string {
  return String(Math.round(points * 12_700));
}

interface Frame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function bounds(box: Frame): string {
  return `<a:off x="${emu(box.x)}" y="${emu(box.y)}"/><a:ext cx="${emu(box.width)}" cy="${emu(box.height)}"/>`;
}

interface Typography {
  readonly size: number;
  readonly bold?: boolean;
  readonly centered?: boolean;
  readonly list?: boolean;
}

type Escape = (text: string, fallback: string) => string;

function paragraph(text: string, style: Typography, look: CanvasPaperLook, escape: Escape): string {
  const bullet = style.list && /^[-*+]\s+/.test(text);
  const content = bullet ? text.replace(/^[-*+]\s+/, "") : text;
  const face = style.bold ? look.headingFont : look.bodyFont;
  const color = (style.bold ? look.heading : look.text) ?? "1F2328";
  return (
    (bullet
      ? '<a:p><a:pPr marL="304800" indent="-304800"><a:buChar char="•"/></a:pPr>'
      : `<a:p><a:pPr algn="${style.centered ? "ctr" : "l"}"><a:buNone/></a:pPr>`) +
    `<a:r><a:rPr sz="${String(style.size * 100)}" b="${style.bold ? "1" : "0"}">` +
    `<a:solidFill><a:srgbClr val="${escape(color, "1F2328")}"/></a:solidFill>` +
    `<a:latin typeface="${escape(face ?? "Arial", "Arial")}"/></a:rPr>` +
    `<a:t>${escape(content, content.trim() ? "[redacted]" : "")}</a:t></a:r></a:p>`
  );
}

function table(
  rows: ReadonlyArray<ReadonlyArray<string>>,
  frame: Frame,
  look: CanvasPaperLook,
  escape: Escape,
): string {
  const columns = rows[0]?.length ?? 1;
  const width = emu(frame.width / columns);
  const height = Math.min(54, frame.height / rows.length);
  const body = rows.map((row, index) => {
    const fill = index === 0 ? (look.band ?? "E9EFFB") : "FFFFFF";
    const cells = row.map(
      (cell) =>
        "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>" +
        paragraph(cell, { size: 14, bold: index === 0 }, look, escape) +
        '</a:txBody><a:tcPr anchor="ctr">' +
        `<a:solidFill><a:srgbClr val="${escape(fill, "FFFFFF")}"/></a:solidFill></a:tcPr></a:tc>`,
    );
    return `<a:tr h="${emu(height)}">${cells.join("")}</a:tr>`;
  });
  return (
    '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Table"/>' +
    "<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>" +
    `<p:xfrm>${bounds({ ...frame, height: rows.length * height })}</p:xfrm>` +
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">' +
    '<a:tbl><a:tblPr firstRow="1"/><a:tblGrid>' +
    `<a:gridCol w="${width}"/>`.repeat(columns) +
    `</a:tblGrid>${body.join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
  );
}

/** Native shapes only. A picture never hides a heading or replaces an unsupported body. */
export function editableSlideShapes(
  slide: CanvasEditableSlide,
  look: CanvasPaperLook,
  escape: Escape,
): string {
  function box(id: number, name: string, text: string, frame: Frame, style: Typography): string {
    if (!text) return "";
    const placeholder =
      id === 2 ? '<p:ph type="title"/>' : id === 4 ? '<p:ph type="body" idx="1"/>' : "";
    const lines = text.split(/\r\n?|\n/).map((line) => paragraph(line, style, look, escape));
    return (
      `<p:sp><p:nvSpPr><p:cNvPr id="${String(id)}" name="${name}"/>` +
      (placeholder
        ? `<p:cNvSpPr/><p:nvPr>${placeholder}</p:nvPr>`
        : '<p:cNvSpPr txBox="1"/><p:nvPr/>') +
      `</p:nvSpPr><p:spPr><a:xfrm>${bounds(frame)}</a:xfrm>` +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>' +
      '<p:txBody><a:bodyPr anchor="ctr" lIns="0" tIns="0" rIns="0" bIns="0"><a:normAutofit/></a:bodyPr>' +
      `<a:lstStyle/>${lines.join("")}</p:txBody></p:sp>`
    );
  }
  const { body, split } = slide;
  const frame = split
    ? { x: 416, y: 72, width: 496, height: 390 }
    : { x: 48, y: 138, width: 864, height: slide.takeaway ? 246 : 322 };
  const title = split
    ? { x: 48, y: 72, width: 320, height: 158 }
    : { x: 48, y: 52, width: 864, height: 76 };
  const takeaway = split
    ? { x: 48, y: 240, width: 320, height: 222 }
    : { x: 48, y: 392, width: 864, height: 76 };
  const content =
    body.kind === "table"
      ? table(body.rows, frame, look, escape)
      : body.kind === "number"
        ? box(
            4,
            "Value",
            body.value,
            { ...frame, height: 150 },
            { size: 74, bold: true, centered: true },
          ) +
          (body.label === slide.title
            ? ""
            : box(
                5,
                "Label",
                body.label,
                { ...frame, y: 290, height: 82 },
                { size: 24, centered: true },
              ))
        : box(4, "Text", body.lines.join("\n"), frame, { size: 22, list: true });
  return (
    box(2, "Title", slide.title, title, { size: 30, bold: true }) +
    box(
      3,
      "Header",
      slide.header,
      { x: 48, y: 22, width: 864, height: 26 },
      { size: 14, bold: true },
    ) +
    content +
    box(6, "Takeaway", slide.takeaway, takeaway, { size: 18, bold: true }) +
    box(7, "Footer", slide.footer, { x: 48, y: 478, width: 755, height: 30 }, { size: 14 }) +
    box(
      8,
      "Position",
      slide.position,
      { x: 834, y: 478, width: 78, height: 30 },
      { size: 14, centered: true },
    )
  );
}
