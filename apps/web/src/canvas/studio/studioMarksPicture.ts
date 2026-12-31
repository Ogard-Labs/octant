import type { StudioMark } from "./studioTypes";

/**
 * A picture of the marks: the frame as the host draws it, with the person's
 * marks drawn over it in frame pixels, sent with their message beside the
 * text that describes the same marks. The marks stay out of the design; the
 * picture is a copy of what the person saw, made for this one message.
 */

/** The most frames one message pictures; more marked frames travel as text alone. */
export const STUDIO_MARKS_MAX_PICTURES = 4;

/** The drawing calls the marks need, so a test can record them. */
export type StudioMarksPen = Pick<
  CanvasRenderingContext2D,
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "closePath"
  | "stroke"
  | "fill"
  | "ellipse"
  | "arc"
  | "fillRect"
  | "fillText"
  | "measureText"
  | "save"
  | "restore"
> & {
  strokeStyle: CanvasRenderingContext2D["strokeStyle"];
  fillStyle: CanvasRenderingContext2D["fillStyle"];
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  font: string;
  textBaseline: CanvasTextBaseline;
};

/**
 * The ink the marks are drawn in, and the colour on it: a note's text, and
 * the halo that keeps a stroke readable on any frame.
 */
export interface StudioMarksInk {
  readonly ink: string;
  readonly inkOn: string;
}

const STROKE = 3;
const HEAD = 12;
const NOTE_FONT_SIZE = 13;
const NOTE_PADDING = 6;
const NOTE_MAX_WIDTH = 220;

function boundsOf(points: StudioMark["points"]) {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
}

/** A note's text in lines no wider than the note may be. */
export function studioNoteLines(
  pen: Pick<StudioMarksPen, "measureText">,
  text: string,
  maxWidth: number,
): ReadonlyArray<string> {
  const lines: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/)) {
    if (word === "") continue;
    const next = line === "" ? word : `${line} ${word}`;
    if (line !== "" && pen.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line !== "") lines.push(line);
  return lines;
}

/**
 * Draws each mark as Studio draws it, `scale` picture pixels to a frame
 * pixel: each line first in a light halo, so it reads on a dark frame too.
 */
export function drawStudioMarks(
  pen: StudioMarksPen,
  marks: ReadonlyArray<StudioMark>,
  scale: number,
  colours: StudioMarksInk,
): void {
  const at = (point: { readonly x: number; readonly y: number }) => ({
    x: point.x * scale,
    y: point.y * scale,
  });
  const trace = (path: () => void) => {
    pen.save();
    pen.lineCap = "round";
    pen.lineJoin = "round";
    pen.strokeStyle = colours.inkOn;
    pen.lineWidth = (STROKE + 3) * scale;
    pen.beginPath();
    path();
    pen.stroke();
    pen.strokeStyle = colours.ink;
    pen.lineWidth = STROKE * scale;
    pen.beginPath();
    path();
    pen.stroke();
    pen.restore();
  };
  for (const mark of marks) {
    const first = mark.points[0];
    const last = mark.points[mark.points.length - 1];
    if (first === undefined || last === undefined) continue;
    switch (mark.kind) {
      case "arrow": {
        const from = at(first);
        const to = at(last);
        trace(() => {
          pen.moveTo(from.x, from.y);
          pen.lineTo(to.x, to.y);
        });
        const angle = Math.atan2(to.y - from.y, to.x - from.x);
        const size = HEAD * scale;
        pen.save();
        pen.fillStyle = colours.ink;
        pen.beginPath();
        pen.moveTo(to.x, to.y);
        pen.lineTo(
          to.x - size * Math.cos(angle - Math.PI / 7),
          to.y - size * Math.sin(angle - Math.PI / 7),
        );
        pen.lineTo(
          to.x - size * Math.cos(angle + Math.PI / 7),
          to.y - size * Math.sin(angle + Math.PI / 7),
        );
        pen.closePath();
        pen.fill();
        pen.restore();
        break;
      }
      case "circle": {
        const box = boundsOf(mark.points);
        trace(() =>
          pen.ellipse(
            (box.left + box.width / 2) * scale,
            (box.top + box.height / 2) * scale,
            Math.max(4, box.width / 2) * scale,
            Math.max(4, box.height / 2) * scale,
            0,
            0,
            Math.PI * 2,
          ),
        );
        break;
      }
      case "scribble":
        trace(() => {
          mark.points.forEach((point, index) => {
            const drawn = at(point);
            if (index === 0) pen.moveTo(drawn.x, drawn.y);
            else pen.lineTo(drawn.x, drawn.y);
          });
        });
        break;
      case "note": {
        const pin = at(first);
        pen.save();
        pen.fillStyle = colours.ink;
        pen.beginPath();
        pen.arc(pin.x, pin.y, 5 * scale, 0, Math.PI * 2);
        pen.fill();
        const size = NOTE_FONT_SIZE * scale;
        pen.font = `500 ${String(size)}px system-ui, sans-serif`;
        pen.textBaseline = "top";
        const lines = studioNoteLines(pen, mark.text ?? "", NOTE_MAX_WIDTH * scale);
        if (lines.length > 0) {
          const padding = NOTE_PADDING * scale;
          const lineHeight = size * 1.35;
          const width = Math.max(...lines.map((line) => pen.measureText(line).width));
          const left = pin.x + 8 * scale;
          const top = pin.y - 8 * scale;
          pen.fillRect(left, top, width + padding * 2, lines.length * lineHeight + padding * 2);
          pen.fillStyle = colours.inkOn;
          lines.forEach((line, index) => {
            pen.fillText(line, left + padding, top + padding + index * lineHeight);
          });
        }
        pen.restore();
        break;
      }
    }
  }
}

/**
 * The frame's picture with the marks drawn over it, as a PNG, or undefined
 * when this window cannot draw one. `frameWidth` is the frame's own width,
 * which the marks' points are measured in.
 */
export async function studioMarksPicture(input: {
  readonly picture: Blob;
  readonly marks: ReadonlyArray<StudioMark>;
  readonly frameWidth: number;
  readonly colours: StudioMarksInk;
}): Promise<Blob | undefined> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return undefined;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(input.picture);
  } catch {
    return undefined;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const pen = canvas.getContext("2d");
    if (pen === null) return undefined;
    pen.drawImage(bitmap, 0, 0);
    drawStudioMarks(pen, input.marks, bitmap.width / Math.max(1, input.frameWidth), input.colours);
    return await new Promise<Blob | undefined>((resolve) => {
      canvas.toBlob((blob) => resolve(blob ?? undefined), "image/png");
    });
  } finally {
    bitmap.close();
  }
}

/**
 * A theme token as a colour a 2D canvas can read. The token itself may hold
 * `light-dark()` or another token, so the browser resolves it on a probe; a
 * token the theme lacks falls back to the window's text colour.
 */
function resolvedColour(root: Document, token: string): string {
  const probe = root.createElement("span");
  probe.style.color = `var(${token})`;
  probe.hidden = true;
  root.body.append(probe);
  try {
    return getComputedStyle(probe).color;
  } finally {
    probe.remove();
  }
}

/** The ink Studio draws marks in, read from the window's theme. */
export function studioMarksInk(): StudioMarksInk {
  if (typeof document === "undefined") return { ink: "CanvasText", inkOn: "Canvas" };
  return {
    ink: resolvedColour(document, "--oct-artwork-mark"),
    inkOn: resolvedColour(document, "--oct-artwork-mark-on"),
  };
}

export interface StudioMarksPicturePort {
  /**
   * Whether the owning thread takes a picture: its model reads one, or Sees
   * images describes one for it. Answering false leaves the marks as text
   * alone, and nothing is drawn or staged.
   */
  readonly takesPictures?: () => Promise<boolean>;
  /** The frame's picture at the version the message names, or undefined. */
  readonly framePicture: (frameId: string) => Promise<Blob | undefined>;
  /** The frame's own width, which the marks' points are measured in. */
  readonly frameWidth: (frameId: string) => number;
  /** Draws the marks over a picture; `studioMarksPicture` in the window. */
  readonly draw: (input: {
    readonly picture: Blob;
    readonly marks: ReadonlyArray<StudioMark>;
    readonly frameWidth: number;
  }) => Promise<Blob | undefined>;
  /** Stages a picture on the owning thread and answers its attachment id. */
  readonly upload: (picture: {
    readonly name: string;
    readonly bytes: Uint8Array;
  }) => Promise<string>;
  readonly discard: (attachmentId: string) => Promise<void>;
}

export interface StudioMarksPictures {
  readonly attachmentIds: ReadonlyArray<string>;
  /** The frames pictured, in the order their marks were drawn. */
  readonly frameIds: ReadonlyArray<string>;
  /** Drops every staged picture, when the message they were for was not sent. */
  readonly discard: () => Promise<void>;
}

/**
 * One picture per marked frame, up to `STUDIO_MARKS_MAX_PICTURES`, staged on
 * the owning thread. A frame whose picture cannot be drawn is left out and
 * its marks travel as text alone; when the thread takes no picture, nothing
 * can be staged, or a stage fails part way, nothing is kept and the answer
 * is undefined.
 */
export async function stageStudioMarksPictures(
  port: StudioMarksPicturePort,
  input: {
    readonly frameTitle: (frameId: string) => string;
    readonly marks: ReadonlyArray<StudioMark>;
  },
): Promise<StudioMarksPictures | undefined> {
  if (port.takesPictures !== undefined && !(await port.takesPictures().catch(() => false))) {
    return undefined;
  }
  const frameIds = [...new Set(input.marks.map((mark) => mark.frameId))].slice(
    0,
    STUDIO_MARKS_MAX_PICTURES,
  );
  const drawn: Array<{ readonly frameId: string; readonly picture: Blob }> = [];
  for (const frameId of frameIds) {
    const frame = await port.framePicture(frameId).catch(() => undefined);
    if (frame === undefined) continue;
    const picture = await port
      .draw({
        picture: frame,
        marks: input.marks.filter((mark) => mark.frameId === frameId),
        frameWidth: port.frameWidth(frameId),
      })
      .catch(() => undefined);
    if (picture !== undefined) drawn.push({ frameId, picture });
  }
  if (drawn.length === 0) return undefined;
  const attachmentIds: string[] = [];
  const discard = async () => {
    await Promise.all(attachmentIds.map((id) => port.discard(id).catch(() => undefined)));
  };
  try {
    for (const entry of drawn) {
      const name = `${
        input
          .frameTitle(entry.frameId)
          .replace(/[\\/]+/g, "-")
          .trim() || "Frame"
      } with marks.png`;
      attachmentIds.push(
        await port.upload({ name, bytes: new Uint8Array(await entry.picture.arrayBuffer()) }),
      );
    }
  } catch {
    // Half a set of pictures would describe the marks partly; none are kept.
    await discard();
    return undefined;
  }
  return { attachmentIds, frameIds: drawn.map((entry) => entry.frameId), discard };
}
