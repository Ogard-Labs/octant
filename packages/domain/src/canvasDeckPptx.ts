import type { CanvasBlockId, CanvasVersion } from "@octant/contracts/canvas";
import { CANVAS_HTML_FILE_MAX_BYTES } from "@octant/contracts/canvas-export";
import { isCanvasShareSafeText } from "@octant/contracts/canvas-share";
import {
  canvasDeckExportText,
  canvasEditableDeck,
  type CanvasEditableDeck,
  type CanvasEditableSlide,
} from "./canvasEditableDeck";
import { canvasSlidePaint, type CanvasSlidePaint } from "./canvasEditableSlideLayout";
import { editableSlideShapes } from "./canvasEditableSlideXml";
import { canvasExportStem } from "./canvasExportFolderPolicy";
import { canvasPaperLook, type CanvasPaperLook } from "./canvasLooks";
import { canvasShareActiveBlocks } from "./canvasSharePolicy";
import { buildSupportBundleZip } from "./supportBundlePolicy";

/**
 * A deck as a PowerPoint file: one picture per slide, written without a
 * dependency, as the Word export is.
 *
 * Each slide holds its picture across the whole 16:9 slide and, beneath it,
 * the slide's title in the title placeholder, so the file's outline and a
 * screen reader name every slide while the picture is what shows. The
 * picture carries the title as its description too. The slides are pictures:
 * their text cannot be edited, and the file says so in its description.
 * Translating HTML and CSS into slide shapes would need a second layout
 * engine. Speaker notes stay on the host, as every export leaves them.
 */

export interface CanvasDeckPptxSlide {
  /** The slide's title, for the outline and the picture's description. */
  readonly title: string;
  /** The slide drawn as a PNG. */
  readonly picture: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** A 16:9 slide in English Metric Units, 13.333 by 7.5 inches. */
export const CANVAS_DECK_PPTX_SLIDE_EMU = { width: 12_192_000, height: 6_858_000 } as const;

/** What the file says about itself, in its properties. */
export const CANVAS_DECK_PPTX_DESCRIPTION =
  "Each slide is a picture of the deck as Octant draws it. Its text cannot be edited here.";

const PRESENTATION_NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * Text as an XML document may hold it: the characters XML 1.0 refuses are
 * dropped, and text the share filter would hold back is replaced, as the
 * Word export replaces it.
 */
function xmlText(value: string, fallback: string): string {
  return escapeXml(canvasDeckExportText(value, fallback));
}

function relationships(entries: ReadonlyArray<readonly [string, string, string]>): string {
  return (
    XML_HEAD +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    entries
      .map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`)
      .join("") +
    "</Relationships>"
  );
}

const GROUP_HEAD =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
  '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/>' +
  '<a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

/** The title placeholder, empty, as the master and the layout declare it. */
function titlePlaceholder(frame: string): string {
  return (
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/>' +
    '<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>' +
    `<p:spPr>${frame}</p:spPr>` +
    '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>'
  );
}

const TITLE_FRAME =
  '<a:xfrm><a:off x="838200" y="365125"/><a:ext cx="10515600" cy="1325563"/></a:xfrm>' +
  '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';

function bodyPlaceholder(master: boolean): string {
  const frame = master
    ? '<a:xfrm><a:off x="609600" y="1752600"/><a:ext cx="10972800" cy="4089400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
    : "";
  return (
    '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/>' +
    '<p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>' +
    `<p:spPr>${frame}</p:spPr>` +
    '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>'
  );
}

function slideMasterXml(editable: boolean): string {
  return (
    XML_HEAD +
    `<p:sldMaster ${PRESENTATION_NS}>` +
    `<p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>` +
    `<p:spTree>${GROUP_HEAD}${titlePlaceholder(TITLE_FRAME)}${editable ? bodyPlaceholder(true) : ""}</p:spTree></p:cSld>` +
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" ' +
    'accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
    '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>' +
    "<p:txStyles>" +
    '<p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"/></a:lvl1pPr></p:titleStyle>' +
    '<p:bodyStyle><a:lvl1pPr><a:defRPr sz="2800"/></a:lvl1pPr></p:bodyStyle>' +
    '<p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle>' +
    "</p:txStyles></p:sldMaster>"
  );
}

function slideLayoutXml(editable: boolean): string {
  return (
    XML_HEAD +
    `<p:sldLayout ${PRESENTATION_NS} type="${editable ? "tx" : "titleOnly"}" preserve="1">` +
    `<p:cSld name="${editable ? "Editable slide" : "Slide picture"}"><p:spTree>${GROUP_HEAD}${titlePlaceholder("")}${editable ? bodyPlaceholder(false) : ""}</p:spTree></p:cSld>` +
    "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"
  );
}

function solidFills(): string {
  return '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3);
}

function themeXml(): string {
  return (
    XML_HEAD +
    '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Octant">' +
    "<a:themeElements>" +
    '<a:clrScheme name="Octant">' +
    '<a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>' +
    '<a:dk2><a:srgbClr val="1F2328"/></a:dk2><a:lt2><a:srgbClr val="F2F3F5"/></a:lt2>' +
    '<a:accent1><a:srgbClr val="3B6FD8"/></a:accent1><a:accent2><a:srgbClr val="2E9E6A"/></a:accent2>' +
    '<a:accent3><a:srgbClr val="C2553D"/></a:accent3><a:accent4><a:srgbClr val="7A5AC8"/></a:accent4>' +
    '<a:accent5><a:srgbClr val="2B8FA8"/></a:accent5><a:accent6><a:srgbClr val="8A8F98"/></a:accent6>' +
    '<a:hlink><a:srgbClr val="3B6FD8"/></a:hlink><a:folHlink><a:srgbClr val="7A5AC8"/></a:folHlink>' +
    "</a:clrScheme>" +
    '<a:fontScheme name="Octant">' +
    '<a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>' +
    '<a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>' +
    "</a:fontScheme>" +
    '<a:fmtScheme name="Octant">' +
    `<a:fillStyleLst>${solidFills()}</a:fillStyleLst>` +
    "<a:lnStyleLst>" +
    [6350, 12700, 19050]
      .map(
        (width) =>
          `<a:ln w="${String(width)}"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>`,
      )
      .join("") +
    "</a:lnStyleLst>" +
    `<a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst>` +
    `<a:bgFillStyleLst>${solidFills()}</a:bgFillStyleLst>` +
    "</a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>"
  );
}

/** Where a picture sits: as large as the slide holds it, centred, never stretched. */
function fitted(slide: CanvasDeckPptxSlide): {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
} {
  const { width, height } = CANVAS_DECK_PPTX_SLIDE_EMU;
  if (slide.width <= 0 || slide.height <= 0) return { x: 0, y: 0, width, height };
  const scale = Math.min(width / slide.width, height / slide.height);
  const drawnWidth = Math.round(slide.width * scale);
  const drawnHeight = Math.round(slide.height * scale);
  return {
    x: Math.round((width - drawnWidth) / 2),
    y: Math.round((height - drawnHeight) / 2),
    width: drawnWidth,
    height: drawnHeight,
  };
}

function slideXml(slide: CanvasDeckPptxSlide, position: number): string {
  const title = xmlText(slide.title, `Slide ${String(position)}`);
  const box = fitted(slide);
  return (
    XML_HEAD +
    `<p:sld ${PRESENTATION_NS}><p:cSld><p:spTree>${GROUP_HEAD}` +
    // The title comes first, beneath the picture: the outline and a screen
    // reader read it, and the picture, which already shows it, covers it.
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/>' +
    '<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>' +
    "<p:spPr/>" +
    `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${title}</a:t></a:r></a:p></p:txBody></p:sp>` +
    `<p:pic><p:nvPicPr><p:cNvPr id="3" name="Slide ${String(position)} picture" descr="${title}"/>` +
    '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>' +
    '<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
    `<p:spPr><a:xfrm><a:off x="${String(box.x)}" y="${String(box.y)}"/>` +
    `<a:ext cx="${String(box.width)}" cy="${String(box.height)}"/></a:xfrm>` +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>' +
    "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"
  );
}

/**
 * The PowerPoint file of a deck's slide pictures, in slide order. A deck with
 * no slides has no file to write; the caller refuses before it asks.
 */
export function buildCanvasDeckPptx(input: {
  readonly title: string;
  readonly slides: ReadonlyArray<CanvasDeckPptxSlide>;
  readonly modifiedAt: Date;
}): Uint8Array {
  return presentationFile({
    title: input.title,
    modifiedAt: input.modifiedAt,
    editable: false,
    slides: input.slides.map((slide, index) => ({
      xml: slideXml(slide, index + 1),
      picture: slide.picture,
    })),
  });
}

/** Check again after replacing punctuation and bounding the name. */
export function canvasEditablePptxFileName(title: string): string {
  const name = `${canvasExportStem(title).toWellFormed()}.pptx`;
  return isCanvasShareSafeText(title) && isCanvasShareSafeText(name) ? name : "canvas.pptx";
}

export type CanvasEditablePptxPreview =
  | Extract<CanvasEditableDeck, { readonly kind: "unavailable" }>
  | { readonly kind: "too-large" }
  | {
      readonly kind: "ready";
      readonly fileName: string;
      readonly byteLength: number;
      /** The slides the file holds, already checked and redacted. */
      readonly slides: ReadonlyArray<CanvasEditableSlide>;
      readonly paint: CanvasSlidePaint;
      readonly matches: (bytes: Uint8Array) => boolean;
    };

export function canvasEditablePptxPreview(
  { definition, createdAt }: Pick<CanvasVersion, "definition" | "createdAt">,
  blockId: CanvasBlockId | undefined,
): CanvasEditablePptxPreview {
  const deck = canvasEditableDeck(canvasShareActiveBlocks(definition), blockId);
  if (deck.kind === "unavailable") return deck;
  // The version dates both the document properties and the stored ZIP. The
  // same writer can therefore check every part and the archive itself exactly.
  const look = canvasPaperLook(definition.designSystem);
  const expected = buildCanvasEditablePptx(deck, new Date(createdAt), look);
  if (expected.byteLength > CANVAS_HTML_FILE_MAX_BYTES) return { kind: "too-large" };
  return {
    kind: "ready",
    fileName: canvasEditablePptxFileName(definition.title),
    byteLength: expected.byteLength,
    slides: deck.slides,
    paint: canvasSlidePaint(look),
    matches: (bytes) =>
      bytes.byteLength === expected.byteLength &&
      expected.every((byte, index) => bytes[index] === byte),
  };
}

/** Only a deck that passed the same checks as the preview can enter this writer. */
export function buildCanvasEditablePptx(
  deck: Extract<CanvasEditableDeck, { kind: "ready" }>,
  modifiedAt: Date,
  look: CanvasPaperLook,
): Uint8Array {
  return presentationFile({
    title: deck.title,
    modifiedAt,
    editable: true,
    slides: deck.slides.map((slide) => ({
      xml:
        XML_HEAD +
        `<p:sld ${PRESENTATION_NS}><p:cSld><p:spTree>${GROUP_HEAD}` +
        editableSlideShapes(slide, look, xmlText) +
        "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>",
    })),
  });
}

function presentationFile(input: {
  readonly title: string;
  readonly modifiedAt: Date;
  readonly editable: boolean;
  readonly slides: ReadonlyArray<{ readonly xml: string; readonly picture?: Uint8Array }>;
}): Uint8Array {
  const { editable } = input;
  const description = editable
    ? "Editable PowerPoint slides. Speaker notes and animations are omitted."
    : CANVAS_DECK_PPTX_DESCRIPTION;
  const count = input.slides.length;
  const slideNumbers = input.slides.map((_, index) => index + 1);
  const contentTypes =
    XML_HEAD +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    (editable ? "" : '<Default Extension="png" ContentType="image/png"/>') +
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
    '<Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/>' +
    '<Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>' +
    slideNumbers
      .map(
        (number) =>
          `<Override PartName="/ppt/slides/slide${String(number)}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
      )
      .join("") +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    "</Types>";
  const rootRels = relationships([
    ["rId1", `${REL}/officeDocument`, "ppt/presentation.xml"],
    [
      "rId2",
      "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
      "docProps/core.xml",
    ],
    ["rId3", `${REL}/extended-properties`, "docProps/app.xml"],
  ]);
  // rId1 and rId2 are the master and theme; the slides follow from rId3, and
  // the presentation's properties after them.
  const slideRelId = (number: number) => `rId${String(number + 2)}`;
  const presentation =
    XML_HEAD +
    `<p:presentation ${PRESENTATION_NS} saveSubsetFonts="1">` +
    '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
    "<p:sldIdLst>" +
    slideNumbers
      .map((number) => `<p:sldId id="${String(255 + number)}" r:id="${slideRelId(number)}"/>`)
      .join("") +
    "</p:sldIdLst>" +
    `<p:sldSz cx="${String(CANVAS_DECK_PPTX_SLIDE_EMU.width)}" cy="${String(CANVAS_DECK_PPTX_SLIDE_EMU.height)}"/>` +
    '<p:notesSz cx="6858000" cy="9144000"/>' +
    "</p:presentation>";
  const presentationRels = relationships([
    ["rId1", `${REL}/slideMaster`, "slideMasters/slideMaster1.xml"],
    ["rId2", `${REL}/theme`, "theme/theme1.xml"],
    ...slideNumbers.map(
      (number) =>
        [slideRelId(number), `${REL}/slide`, `slides/slide${String(number)}.xml`] as const,
    ),
    [`rId${String(count + 3)}`, `${REL}/presProps`, "presProps.xml"],
    [`rId${String(count + 4)}`, `${REL}/viewProps`, "viewProps.xml"],
  ]);
  const stamp = input.modifiedAt.toISOString().replace(/\.\d{3}Z$/, "Z");
  const core =
    XML_HEAD +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${xmlText(input.title, "Deck")}</dc:title>` +
    `<dc:description>${escapeXml(description)}</dc:description>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified>` +
    "</cp:coreProperties>";
  const app =
    XML_HEAD +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">' +
    `<Application>Octant</Application><Slides>${String(count)}</Slides></Properties>`;
  return buildSupportBundleZip(
    [
      { path: "[Content_Types].xml", contents: contentTypes },
      { path: "_rels/.rels", contents: rootRels },
      { path: "docProps/core.xml", contents: core },
      { path: "docProps/app.xml", contents: app },
      { path: "ppt/presentation.xml", contents: presentation },
      { path: "ppt/_rels/presentation.xml.rels", contents: presentationRels },
      { path: "ppt/presProps.xml", contents: `${XML_HEAD}<p:presentationPr ${PRESENTATION_NS}/>` },
      { path: "ppt/viewProps.xml", contents: `${XML_HEAD}<p:viewPr ${PRESENTATION_NS}/>` },
      { path: "ppt/theme/theme1.xml", contents: themeXml() },
      { path: "ppt/slideMasters/slideMaster1.xml", contents: slideMasterXml(editable) },
      {
        path: "ppt/slideMasters/_rels/slideMaster1.xml.rels",
        contents: relationships([
          ["rId1", `${REL}/slideLayout`, "../slideLayouts/slideLayout1.xml"],
          ["rId2", `${REL}/theme`, "../theme/theme1.xml"],
        ]),
      },
      { path: "ppt/slideLayouts/slideLayout1.xml", contents: slideLayoutXml(editable) },
      {
        path: "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
        contents: relationships([
          ["rId1", `${REL}/slideMaster`, "../slideMasters/slideMaster1.xml"],
        ]),
      },
      ...input.slides.flatMap((slide, index) => {
        const number = String(index + 1);
        const layout = ["rId1", `${REL}/slideLayout`, "../slideLayouts/slideLayout1.xml"] as const;
        const path = `ppt/slides/slide${number}.xml`;
        const rels = `ppt/slides/_rels/slide${number}.xml.rels`;
        if (slide.picture === undefined) {
          return [
            { path, contents: slide.xml },
            { path: rels, contents: relationships([layout]) },
          ];
        }
        return [
          { path, contents: slide.xml },
          {
            path: rels,
            contents: relationships([
              layout,
              ["rId2", `${REL}/image`, `../media/slide${number}.png`],
            ]),
          },
          { path: `ppt/media/slide${number}.png`, contents: slide.picture },
        ];
      }),
    ],
    input.modifiedAt,
  );
}
