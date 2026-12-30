export type StudioTool =
  | "select"
  | "hand"
  | "frame"
  | "box"
  | "text"
  | "comment"
  | "lasso"
  | "mark";

export interface StudioSelection {
  readonly frameId: string;
  readonly layerId?: string;
  /**
   * The responsive width the selection was made at. A style set while it is
   * chosen is written as a media rule for that width and narrower.
   */
  readonly width?: number;
}

/**
 * What the person has picked to send to the agent: whole frames, layers,
 * and regions drawn with the lasso, in the order they were picked.
 */
export type StudioPick =
  | { readonly kind: "frame"; readonly frameId: string }
  | { readonly kind: "layer"; readonly frameId: string; readonly layerId: string }
  | {
      readonly kind: "region";
      readonly frameId: string;
      readonly rect: StudioElementRect;
      /** The layers the region covers, outermost first. */
      readonly layerIds: ReadonlyArray<string>;
    };

export type StudioMarkKind = "arrow" | "circle" | "scribble" | "note";

/**
 * A mark drawn over a frame. Marks are view state: they travel with a prompt
 * and are never written into the design. Points are in frame pixels.
 */
export interface StudioMark {
  readonly markId: string;
  readonly frameId: string;
  readonly kind: StudioMarkKind;
  readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  /** A note's text. */
  readonly text?: string;
  /** The layers the mark covers, found when it was drawn. */
  readonly layerIds: ReadonlyArray<string>;
}

export interface StudioElementRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface StudioDistanceGuide {
  readonly orientation: "horizontal" | "vertical";
  readonly x: number;
  readonly y: number;
  readonly length: number;
  readonly distance: number;
}

export interface StudioFramePreset {
  readonly id: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly group: "devices" | "print" | "social";
}

/**
 * Frame sizes Studio offers. Print pages are their CSS pixel size at 96 dpi,
 * so a frame prints at its paper size; social sizes are the ones the common
 * networks crop to.
 */
export const STUDIO_FRAME_PRESETS: ReadonlyArray<StudioFramePreset> = [
  { id: "desktop", label: "Desktop", width: 1440, height: 900, group: "devices" },
  { id: "bento", label: "4:3 screen", width: 1200, height: 900, group: "devices" },
  { id: "tablet", label: "Tablet", width: 820, height: 1180, group: "devices" },
  { id: "phone", label: "Phone", width: 390, height: 844, group: "devices" },
  { id: "slide", label: "Slide", width: 1920, height: 1080, group: "devices" },
  { id: "card", label: "Card", width: 800, height: 600, group: "devices" },
  { id: "a4", label: "A4 page", width: 794, height: 1123, group: "print" },
  { id: "letter", label: "Letter page", width: 816, height: 1056, group: "print" },
  { id: "square-post", label: "Square post", width: 1080, height: 1080, group: "social" },
  { id: "link-card", label: "Link card", width: 1200, height: 630, group: "social" },
  { id: "story", label: "Vertical story", width: 1080, height: 1920, group: "social" },
];

export const STUDIO_PRESET_GROUP_LABEL: Readonly<Record<StudioFramePreset["group"], string>> = {
  devices: "Devices",
  print: "Print",
  social: "Social",
};

/**
 * Widths a frame can be shown at side by side. A style set while one is
 * chosen is written as a media rule for that width.
 */
export const STUDIO_RESPONSIVE_WIDTHS: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly width: number;
}> = [
  { id: "phone", label: "Phone", width: 390 },
  { id: "tablet", label: "Tablet", width: 820 },
];

export const STUDIO_DEFAULT_BOX_HTML =
  '<div style="width:240px;height:140px;border-radius:12px;background:var(--oct-surface, whitesmoke);border:1px solid var(--oct-border, silver);padding:16px;box-sizing:border-box"></div>';

/** A box where the person drew it, standing over the frame's own layout. */
export function studioDrawnBoxHtml(rect: {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}): string {
  return `<div style="position:absolute;left:${String(rect.left)}px;top:${String(rect.top)}px;width:${String(rect.width)}px;height:${String(rect.height)}px;border-radius:12px;background:var(--oct-surface, whitesmoke);border:1px solid var(--oct-border, silver);padding:16px;box-sizing:border-box"></div>`;
}

export const STUDIO_DEFAULT_TEXT_HTML =
  '<p style="font-size:18px;font-weight:500;color:var(--oct-fg, currentColor);margin:0;line-height:1.4">New text</p>';
