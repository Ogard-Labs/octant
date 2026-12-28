import type { DesignStudioExploreBrief, DesignStudioStartSource } from "./designStudioHost";
import type { StudioMark, StudioPick } from "./studioTypes";

/**
 * The messages Design Studio sends to the agent of the Canvas's owning
 * thread. Each names the Canvas, its version, and the design it is about, so
 * the agent reads the head with the Canvas tool before it changes anything.
 * They are the person's own words plus where they point; they grant nothing.
 */
export interface StudioPromptCanvas {
  readonly canvasTitle: string;
  readonly canvasId: string;
  readonly sequence: number;
  readonly block: {
    readonly blockId: string;
    readonly title: string;
    readonly frames: ReadonlyArray<{ readonly frameId: string; readonly title: string }>;
  };
}

/** The rubric Critique reviews against, in the order findings are grouped. */
export const STUDIO_CRITIQUE_RUBRIC = [
  "hierarchy",
  "spacing",
  "alignment",
  "contrast",
  "consistency with the look",
  "accessibility",
] as const;

/** The most findings a critique leaves, so the comments stay readable. */
export const STUDIO_CRITIQUE_MAX_FINDINGS = 12;

function designLine(canvas: StudioPromptCanvas): string {
  return `the design "${canvas.block.title}" (blockId ${canvas.block.blockId}) on the artifact "${canvas.canvasTitle}" (canvasId ${canvas.canvasId}, version ${String(canvas.sequence)})`;
}

function frameName(canvas: StudioPromptCanvas, frameId: string): string {
  const frame = canvas.block.frames.find((entry) => entry.frameId === frameId);
  return frame === undefined
    ? `frame ${frameId}`
    : `frame "${frame.title}" (frameId ${frame.frameId})`;
}

function layerList(layerIds: ReadonlyArray<string>): string {
  return layerIds.length === 0 ? "no layer" : layerIds.map((id) => `#${id}`).join(", ");
}

function point(value: { readonly x: number; readonly y: number }): string {
  return `(${String(Math.round(value.x))}, ${String(Math.round(value.y))})`;
}

function bounds(points: ReadonlyArray<{ readonly x: number; readonly y: number }>): {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
} {
  const xs = points.map((entry) => entry.x);
  const ys = points.map((entry) => entry.y);
  return {
    left: Math.round(Math.min(...xs)),
    top: Math.round(Math.min(...ys)),
    right: Math.round(Math.max(...xs)),
    bottom: Math.round(Math.max(...ys)),
  };
}

export function studioPickLine(canvas: StudioPromptCanvas, pick: StudioPick): string {
  switch (pick.kind) {
    case "frame":
      return `- the whole ${frameName(canvas, pick.frameId)}`;
    case "layer":
      return `- layer #${pick.layerId} in ${frameName(canvas, pick.frameId)}`;
    case "region":
      return `- a region of ${frameName(canvas, pick.frameId)} at x ${String(Math.round(pick.rect.left))}, y ${String(Math.round(pick.rect.top))}, ${String(Math.round(pick.rect.width))} × ${String(Math.round(pick.rect.height))} px, covering ${layerList(pick.layerIds)}`;
  }
}

export function studioMarkLine(canvas: StudioPromptCanvas, mark: StudioMark): string {
  const where = frameName(canvas, mark.frameId);
  const covers = `covering ${layerList(mark.layerIds)}`;
  const first = mark.points[0] ?? { x: 0, y: 0 };
  const last = mark.points[mark.points.length - 1] ?? first;
  switch (mark.kind) {
    case "arrow":
      return `- an arrow in ${where} from ${point(first)} to ${point(last)}, pointing at ${layerList(mark.layerIds)}`;
    case "circle": {
      const box = bounds(mark.points);
      return `- a circle in ${where} around x ${String(box.left)}–${String(box.right)}, y ${String(box.top)}–${String(box.bottom)}, ${covers}`;
    }
    case "scribble": {
      const box = bounds(mark.points);
      return `- a scribble in ${where} over x ${String(box.left)}–${String(box.right)}, y ${String(box.top)}–${String(box.bottom)}, ${covers}`;
    }
    case "note":
      return `- a note in ${where} at ${point(first)}, ${covers}: ${JSON.stringify(mark.text ?? "")}`;
  }
}

/** Every layer a pick or a mark points at, once, in the order they were picked. */
export function studioPickedLayers(
  picks: ReadonlyArray<StudioPick>,
  marks: ReadonlyArray<StudioMark>,
): ReadonlyArray<{ readonly frameId: string; readonly layerId?: string }> {
  const seen = new Set<string>();
  const out: Array<{ readonly frameId: string; readonly layerId?: string }> = [];
  const add = (frameId: string, layerId?: string) => {
    const key = `${frameId}\u0000${layerId ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(layerId === undefined ? { frameId } : { frameId, layerId });
  };
  for (const pick of picks) {
    if (pick.kind === "frame") add(pick.frameId);
    else if (pick.kind === "layer") add(pick.frameId, pick.layerId);
    else if (pick.layerIds.length === 0) add(pick.frameId);
    else for (const layerId of pick.layerIds) add(pick.frameId, layerId);
  }
  for (const mark of marks) {
    if (mark.layerIds.length === 0) add(mark.frameId);
    else for (const layerId of mark.layerIds) add(mark.frameId, layerId);
  }
  return out;
}

export function studioAskPrompt(input: {
  readonly canvas: StudioPromptCanvas;
  readonly prompt: string;
  readonly picks: ReadonlyArray<StudioPick>;
  readonly marks: ReadonlyArray<StudioMark>;
  /** The frames whose picture, with the marks drawn on it, rides with the message. */
  readonly picturedFrameIds?: ReadonlyArray<string>;
}): string {
  const { canvas } = input;
  const pictured = input.picturedFrameIds ?? [];
  return [
    `Revise ${designLine(canvas)}.`,
    `Request: ${input.prompt.trim()}`,
    ...(input.picks.length === 0
      ? []
      : ["I picked:", ...input.picks.map((pick) => studioPickLine(canvas, pick))]),
    ...(input.marks.length === 0
      ? []
      : [
          "I drew marks over the frames; they are not part of the design. Coordinates are frame pixels from the top left:",
          ...input.marks.map((mark) => studioMarkLine(canvas, mark)),
        ]),
    ...(pictured.length === 0
      ? []
      : [
          `Attached: a picture of ${pictured.map((frameId) => frameName(canvas, frameId)).join(", ")} with my marks drawn over it, so you can see what they point at. The marks are mine, not the design's.`,
        ]),
    "Read the artifact with the octant_canvas tool and preview it to see the frames. Change only what the request and the picks name, with designEdits and layerOps on those frames, and keep every other frame and layer as it is.",
  ].join("\n");
}

export function studioCritiquePrompt(input: {
  readonly canvas: StudioPromptCanvas;
  readonly frameIds: ReadonlyArray<string>;
}): string {
  const { canvas } = input;
  const frames =
    input.frameIds.length === 0
      ? canvas.block.frames.map((frame) => frame.frameId)
      : input.frameIds;
  return [
    `Critique ${designLine(canvas)}: ${frames.map((frameId) => frameName(canvas, frameId)).join(", ")}.`,
    `Preview the rendered frames, then review them against this rubric: ${STUDIO_CRITIQUE_RUBRIC.join(", ")}.`,
    `Leave each finding with the octant_canvas tool's comment operation: one finding per comment, at most ${String(STUDIO_CRITIQUE_MAX_FINDINGS)}, each naming the rubric point, what is wrong, and what to change. Anchor it to the layer it is about, {"kind": "frame", "blockId": "${canvas.block.blockId}", "frameId": "<frameId>", "elementId": "<the layer's data-octant-id>"}, or leave out elementId for a finding about the whole frame.`,
    "Do not revise the artifact; the person addresses the comments.",
  ].join("\n");
}

export function studioExplorePrompt(input: {
  readonly canvas: StudioPromptCanvas;
  readonly compareGroup: string;
  readonly directions: ReadonlyArray<{
    readonly directionId: string;
    readonly blockId: string;
    readonly brief: DesignStudioExploreBrief;
  }>;
}): string {
  const { canvas } = input;
  return [
    `Explore ${String(input.directions.length)} directions for ${designLine(canvas)}.`,
    "I made a named direction for each, holding its own copy of the design:",
    ...input.directions.map((direction, index) => {
      const model =
        direction.brief.providerInstanceId === undefined || direction.brief.modelId === undefined
          ? "your usual routing (omit providerInstanceId and modelId)"
          : `providerInstanceId ${String(direction.brief.providerInstanceId)}, modelId ${String(direction.brief.modelId)}`;
      return `${String(index + 1)}. "${direction.brief.name}" (directionId ${direction.directionId}, blockId ${direction.blockId}), with ${model}: ${direction.brief.brief.trim()}`;
    }),
    `Start one agent per direction with the agents tool's delegate, each with compareGroup "${input.compareGroup}" and the provider and model named above. Give each agent the canvasId, its blockId, and its brief, and tell it to revise only that block with the octant_canvas tool, taking the version each revise returns, and to keep every other block as it is.`,
    "Then wait for them and tell me what each direction became, without choosing one: I compare and adopt them in the artifact.",
  ].join("\n");
}

export function studioStartFromPrompt(input: {
  readonly canvas: StudioPromptCanvas;
  readonly source: DesignStudioStartSource;
  readonly note: string;
}): string {
  const { canvas } = input;
  const asset =
    input.source.kind === "project-file"
      ? `{"kind": "project-file", "path": ${JSON.stringify(input.source.path)}}`
      : `{"kind": "browser-capture", "captureId": ${JSON.stringify(input.source.captureId)}}`;
  return [
    `Recreate a picture as editable layers in ${designLine(canvas)}.`,
    `Declare it as a design asset, ${asset}, show it in a frame titled "Reference", and draw a new frame beside it that recreates it in HTML and CSS in the design's look, with every heading, text, button, and image its own layer.`,
    "Never copy the picture's remote images, styles, or fonts into a frame; draw them in the design's own tokens.",
    ...(input.note.trim() === "" ? [] : [`Note: ${input.note.trim()}`]),
  ].join("\n");
}

export function studioGenerateImagePrompt(input: {
  readonly canvas: StudioPromptCanvas;
  readonly frameId: string;
  readonly layerId: string;
  readonly prompt: string;
}): string {
  const { canvas } = input;
  return [
    `Generate an image for layer #${input.layerId} in ${frameName(canvas, input.frameId)} of ${designLine(canvas)}.`,
    `Image: ${input.prompt.trim()}`,
    'Make it with your image generator, declare the finished image as a design asset ({"kind": "generated-image", "imageId": "<its attachment id>"}), and draw it in that layer with octant-asset:<assetId>, keeping the layer\'s size and every other layer as it is.',
  ].join("\n");
}

/** One component from the Project's design system, as Studio offers it. */
export interface StudioSystemComponent {
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly states: ReadonlyArray<string>;
  readonly props: ReadonlyArray<string>;
}

export function studioSystemComponentPrompt(input: {
  readonly canvas: StudioPromptCanvas;
  readonly systemName: string;
  readonly component: StudioSystemComponent;
  readonly frameId: string;
  readonly afterLayerId?: string;
}): string {
  const { canvas, component } = input;
  const place =
    input.afterLayerId === undefined
      ? `place one instance of it at the end of ${frameName(canvas, input.frameId)}`
      : `place one instance of it after layer #${input.afterLayerId} in ${frameName(canvas, input.frameId)}`;
  return [
    `Add the ${component.name} component from the Project's design system "${input.systemName}" to ${designLine(canvas)}.`,
    ...(component.description === undefined ? [] : [`It is: ${component.description}`]),
    ...(component.props.length === 0
      ? []
      : [`Its props: ${component.props.join(", ")}; make each that holds text a slot.`]),
    ...(component.states.length === 0
      ? []
      : [
          `Its states: ${component.states.join(", ")}; draw the first, and name the others in the component's name only if they need their own.`,
        ]),
    `Follow the design system's rules and tokens, define it in the design's "components" with the id "${component.id}" if that id is free, and ${place}. Change nothing else.`,
  ].join("\n");
}

export function studioBuildInCodePrompt(input: {
  readonly canvas: StudioPromptCanvas;
  readonly frameIds: ReadonlyArray<string>;
  readonly lookName: string | undefined;
}): string {
  const { canvas } = input;
  const frames =
    input.frameIds.length === 0
      ? canvas.block.frames.map((frame) => frame.frameId)
      : input.frameIds;
  return [
    `Build ${designLine(canvas)} in this Project's own stack.`,
    `Frames to build: ${frames.map((frameId) => frameName(canvas, frameId)).join(", ")}.`,
    input.lookName === undefined
      ? "Take colours, type, and spacing from the design's own styles."
      : `Take colours, type, and spacing from the look "${input.lookName}", mapped onto the Project's own theme.`,
    "Read the artifact with the octant_canvas tool and preview the frames first. Use the Project's existing components and conventions; the design's HTML is a picture of the result, not code to copy.",
  ].join("\n");
}
