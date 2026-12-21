import { describe, expect, it, vi } from "vitest";
import {
  drawStudioMarks,
  stageStudioMarksPictures,
  STUDIO_MARKS_MAX_PICTURES,
  studioNoteLines,
  type StudioMarksPen,
  type StudioMarksPicturePort,
} from "./studioMarksPicture";
import type { StudioMark } from "./studioTypes";

/** A pen that writes down what it was asked to draw. */
function recordingPen(): { readonly pen: StudioMarksPen; readonly calls: string[] } {
  const calls: string[] = [];
  const record =
    (name: string) =>
    (...args: ReadonlyArray<unknown>) => {
      calls.push(`${name}(${args.map((arg) => String(arg)).join(",")})`);
    };
  const pen = {
    strokeStyle: "",
    fillStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    textBaseline: "alphabetic",
    beginPath: record("beginPath"),
    moveTo: record("moveTo"),
    lineTo: record("lineTo"),
    closePath: record("closePath"),
    stroke: record("stroke"),
    fill: record("fill"),
    ellipse: record("ellipse"),
    arc: record("arc"),
    fillRect: record("fillRect"),
    fillText: record("fillText"),
    save: record("save"),
    restore: record("restore"),
    // Every character is 7 pixels wide.
    measureText: (text: string) => ({ width: text.length * 7 }) as TextMetrics,
  } as unknown as StudioMarksPen;
  return { pen, calls };
}

const ink = { ink: "#2563eb", inkOn: "#ffffff" };

function mark(kind: StudioMark["kind"], extra: Partial<StudioMark> = {}): StudioMark {
  return {
    markId: `${kind}-1`,
    frameId: "home",
    kind,
    points: [
      { x: 10, y: 20 },
      { x: 30, y: 25 },
      { x: 60, y: 80 },
    ],
    layerIds: [],
    ...extra,
  };
}

describe("a picture of the marks", () => {
  it("draws an arrow from its first point to its last, scaled to the picture, with a head", () => {
    const { pen, calls } = recordingPen();
    drawStudioMarks(pen, [mark("arrow")], 2, ink);
    // The halo, then the ink, each from the first point to the last.
    expect(calls.filter((call) => call === "moveTo(20,40)")).toHaveLength(2);
    expect(calls.filter((call) => call === "lineTo(120,160)")).toHaveLength(2);
    expect(calls).toContain("closePath()");
    expect(calls).toContain("fill()");
  });

  it("draws a circle round the box of its points, and a scribble through every point", () => {
    const circle = recordingPen();
    drawStudioMarks(circle.pen, [mark("circle")], 1, ink);
    expect(circle.calls).toContain(`ellipse(35,50,25,30,0,0,${String(Math.PI * 2)})`);
    const scribble = recordingPen();
    drawStudioMarks(scribble.pen, [mark("scribble")], 1, ink);
    expect(scribble.calls.filter((call) => call.startsWith("lineTo"))).toEqual([
      "lineTo(30,25)",
      "lineTo(60,80)",
      "lineTo(30,25)",
      "lineTo(60,80)",
    ]);
  });

  it("pins a note and writes its text in lines on the ink", () => {
    const { pen, calls } = recordingPen();
    drawStudioMarks(
      pen,
      [mark("note", { points: [{ x: 100, y: 50 }], text: "Make this one quieter" })],
      1,
      ink,
    );
    expect(calls[2]).toBe(`arc(100,50,5,0,${String(Math.PI * 2)})`);
    expect(calls.some((call) => call.startsWith("fillRect("))).toBe(true);
    expect(calls.filter((call) => call.startsWith("fillText(")).join(" ")).toContain("quieter");
  });

  it("wraps a note's words at its width and never splits one", () => {
    const { pen } = recordingPen();
    expect(studioNoteLines(pen, "one two three four", 70)).toEqual(["one two", "three four"]);
    expect(studioNoteLines(pen, "  ", 70)).toEqual([]);
    expect(studioNoteLines(pen, "unbreakablewordthatislong", 70)).toEqual([
      "unbreakablewordthatislong",
    ]);
  });
});

describe("staging the pictures of the marks", () => {
  function port(overrides: Partial<StudioMarksPicturePort> = {}) {
    const uploads: string[] = [];
    const discarded: string[] = [];
    const value: StudioMarksPicturePort = {
      framePicture: async () => new Blob(["frame"], { type: "image/png" }),
      frameWidth: () => 390,
      draw: async () => new Blob(["marked"], { type: "image/png" }),
      upload: async (picture) => {
        uploads.push(picture.name);
        return `id-${String(uploads.length)}`;
      },
      discard: async (attachmentId) => {
        discarded.push(attachmentId);
      },
      ...overrides,
    };
    return { value, uploads, discarded };
  }

  it("stages one picture per marked frame, in the order they were marked, up to the limit", async () => {
    const marks = ["checkout", "home", "checkout", "a", "b", "c"].map((frameId, index) =>
      mark("arrow", { markId: `m${String(index)}`, frameId }),
    );
    const draw = vi.fn(
      async (_input: { readonly marks: ReadonlyArray<StudioMark>; readonly frameWidth: number }) =>
        new Blob(["marked"]),
    );
    const { value, uploads } = port({ draw });
    const staged = await stageStudioMarksPictures(value, {
      frameTitle: (frameId) => `Frame ${frameId}`,
      marks,
    });
    expect(staged?.frameIds).toEqual(["checkout", "home", "a", "b"]);
    expect(staged?.frameIds).toHaveLength(STUDIO_MARKS_MAX_PICTURES);
    expect(uploads[0]).toBe("Frame checkout with marks.png");
    // Each frame's picture carries only its own marks.
    expect(draw.mock.calls[0]?.[0].frameWidth).toBe(390);
    expect(draw.mock.calls[0]?.[0].marks).toHaveLength(2);
  });

  it("leaves out a frame whose picture cannot be drawn, and stages nothing when none can", async () => {
    const some = port({
      framePicture: async (frameId) => (frameId === "home" ? undefined : new Blob(["frame"])),
    });
    const staged = await stageStudioMarksPictures(some.value, {
      frameTitle: () => "Frame",
      marks: [mark("arrow", { frameId: "home" }), mark("circle", { frameId: "cart" })],
    });
    expect(staged?.frameIds).toEqual(["cart"]);
    const none = port({ framePicture: async () => undefined });
    expect(
      await stageStudioMarksPictures(none.value, {
        frameTitle: () => "Frame",
        marks: [mark("arrow")],
      }),
    ).toBeUndefined();
    expect(none.uploads).toEqual([]);
  });

  it("leaves the marks as text alone for a thread that takes no picture", async () => {
    const framePicture = vi.fn(async () => new Blob(["frame"], { type: "image/png" }));
    const refusing = port({ takesPictures: async () => false, framePicture });
    expect(
      await stageStudioMarksPictures(refusing.value, {
        frameTitle: () => "Frame",
        marks: [mark("arrow")],
      }),
    ).toBeUndefined();
    expect(framePicture).not.toHaveBeenCalled();
    expect(refusing.uploads).toEqual([]);
    // A question that cannot be answered is a no.
    const unknown = port({
      takesPictures: async () => {
        throw new Error("offline");
      },
    });
    expect(
      await stageStudioMarksPictures(unknown.value, {
        frameTitle: () => "Frame",
        marks: [mark("arrow")],
      }),
    ).toBeUndefined();
    const taking = port({ takesPictures: async () => true });
    const staged = await stageStudioMarksPictures(taking.value, {
      frameTitle: () => "Frame",
      marks: [mark("arrow", { frameId: "home" })],
    });
    expect(staged?.frameIds).toEqual(["home"]);
  });

  it("keeps none of a set that could not be staged whole", async () => {
    let calls = 0;
    const { value, discarded } = port({
      upload: async () => {
        calls += 1;
        if (calls === 2) throw new Error("refused");
        return `id-${String(calls)}`;
      },
    });
    expect(
      await stageStudioMarksPictures(value, {
        frameTitle: () => "Frame",
        marks: [mark("arrow", { frameId: "a" }), mark("arrow", { frameId: "b" })],
      }),
    ).toBeUndefined();
    expect(discarded).toEqual(["id-1"]);
  });
});
