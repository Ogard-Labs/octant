import type { ReactNode } from "react";
import { CANVAS_QUICK_STARTS, type CanvasStart } from "@octant/domain/canvas-quick-starts";
import { KIND_BLOCKS, type MiniatureBlock } from "../canvas/CanvasMiniature";
import { QUICK_START_BLOCKS } from "../canvas/CanvasStartChooser";
import { LayoutTemplate, Palette } from "../ui/icons";
import { KIND_LABEL } from "./ArtifactCard";
import { ARTIFACT_KIND_ICON } from "./ArtifactKindMark";

/** What this window can start; each absent one takes its way to start away. */
export interface ArtifactStartHandlers {
  /** Opens a blank document, sheet, presentation or design beside a new thread. */
  readonly onStart?: (start: CanvasStart) => void;
  /** Opens the Image generator. */
  readonly onOpenImageStudio?: () => void;
  /** Opens the templates to start from. */
  readonly onFromTemplate?: () => void;
  /** Asks an agent to make a look. */
  readonly onNewLook?: () => void;
}

/** One way to start, as a row of the New menu and, where it has a picture, a start tile. */
export interface ArtifactStart {
  readonly value: string;
  readonly label: string;
  readonly icon: ReactNode;
  /** What the start tile draws and says; a way to start without it is in the menu alone. */
  readonly tile?: { readonly blocks: ReadonlyArray<MiniatureBlock>; readonly line: string };
  readonly startsGroup?: true;
  readonly onSelect: () => void;
}

/** A blank artboard. The palette's Design Studio returns to the last one; New makes one. */
const DESIGN_START: CanvasStart = {
  templateId: "design-studio",
  title: "New design",
  untitled: "Untitled design",
};

const QUICK_START_WORDS = {
  document: {
    label: KIND_LABEL.document,
    icon: ARTIFACT_KIND_ICON.document,
    line: "A blank page to write in.",
  },
  sheet: {
    label: KIND_LABEL.spreadsheet,
    icon: ARTIFACT_KIND_ICON.spreadsheet,
    line: "A grid for numbers and formulas.",
  },
  presentation: {
    label: KIND_LABEL.deck,
    icon: ARTIFACT_KIND_ICON.deck,
    line: "A title slide and one to build on.",
  },
} as const;

/** The ways to start an artifact from the Artifacts page, in the order both places show them. */
export function artifactStarts(handlers: ArtifactStartHandlers): ReadonlyArray<ArtifactStart> {
  const { onStart, onOpenImageStudio, onFromTemplate, onNewLook } = handlers;
  return [
    ...(onStart === undefined
      ? []
      : [
          ...CANVAS_QUICK_STARTS.map((start) => ({
            value: start.kind,
            label: QUICK_START_WORDS[start.kind].label,
            icon: QUICK_START_WORDS[start.kind].icon,
            tile: {
              blocks: QUICK_START_BLOCKS[start.kind],
              line: QUICK_START_WORDS[start.kind].line,
            },
            onSelect: () => onStart(start),
          })),
          {
            value: "design",
            label: KIND_LABEL.design,
            icon: ARTIFACT_KIND_ICON.design,
            tile: { blocks: KIND_BLOCKS.design, line: "An artboard in Design Studio." },
            onSelect: () => onStart(DESIGN_START),
          },
        ]),
    ...(onOpenImageStudio === undefined
      ? []
      : [
          {
            value: "image",
            label: KIND_LABEL.image,
            icon: ARTIFACT_KIND_ICON.image,
            tile: { blocks: KIND_BLOCKS.image, line: "Describe one in the Image generator." },
            onSelect: onOpenImageStudio,
          },
        ]),
    ...(onFromTemplate === undefined
      ? []
      : [
          {
            value: "template",
            label: "From a template…",
            icon: <LayoutTemplate size={16} />,
            tile: {
              blocks: KIND_BLOCKS.dashboard,
              line: "Plans, reports and prototypes.",
            },
            startsGroup: true as const,
            onSelect: onFromTemplate,
          },
        ]),
    ...(onNewLook === undefined
      ? []
      : [
          {
            value: "look",
            label: "New look…",
            icon: <Palette size={16} />,
            ...(onFromTemplate === undefined ? { startsGroup: true as const } : {}),
            onSelect: onNewLook,
          },
        ]),
  ];
}
