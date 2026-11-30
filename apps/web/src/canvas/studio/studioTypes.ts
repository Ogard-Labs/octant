export type StudioTool = "select" | "hand" | "frame" | "box" | "text" | "comment";

export interface StudioSelection {
  readonly frameId: string;
  readonly layerId?: string;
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
}

export const STUDIO_FRAME_PRESETS: ReadonlyArray<StudioFramePreset> = [
  { id: "desktop", label: "Desktop", width: 1440, height: 900 },
  { id: "bento", label: "Bento", width: 1200, height: 900 },
  { id: "tablet", label: "Tablet", width: 820, height: 1180 },
  { id: "phone", label: "Phone", width: 390, height: 844 },
  { id: "slide", label: "Slide", width: 1920, height: 1080 },
  { id: "card", label: "Card", width: 800, height: 600 },
];

export const STUDIO_DEFAULT_BOX_HTML =
  '<div style="width:240px;height:140px;border-radius:12px;background:var(--oct-surface, whitesmoke);border:1px solid var(--oct-border, silver);padding:16px;box-sizing:border-box"></div>';

export const STUDIO_DEFAULT_TEXT_HTML =
  '<p style="font-size:18px;font-weight:500;color:var(--oct-fg, currentColor);margin:0;line-height:1.4">New text</p>';
