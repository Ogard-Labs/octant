import type { ArtifactKind } from "@octant/contracts/artifact-library";
import type { ReactNode } from "react";
import { artifactKindHue } from "../canvas/CanvasMiniature";
import {
  ChartNoAxesColumn,
  Code,
  FileSpreadsheet,
  FileText,
  Image,
  Layers,
  LayoutGrid,
  List,
  ListChecks,
  MousePointerClick,
  Network,
  Rows2,
  SquarePen,
  Video,
} from "../ui/icons";

/** Each kind's glyph, in its row's mark and in the New menu. */
export const ARTIFACT_KIND_ICON: Readonly<Record<ArtifactKind, ReactNode>> = {
  document: <FileText size={16} />,
  spreadsheet: <FileSpreadsheet size={16} />,
  design: <SquarePen size={16} />,
  prototype: <MousePointerClick size={16} />,
  deck: <Rows2 size={16} />,
  dashboard: <LayoutGrid size={16} />,
  diagram: <Network size={16} />,
  chart: <ChartNoAxesColumn size={16} />,
  table: <List size={16} />,
  plan: <ListChecks size={16} />,
  code: <Code size={16} />,
  image: <Image size={16} />,
  video: <Video size={16} />,
  mixed: <Layers size={16} />,
};

/** An artifact's kind as a glyph on its tint, at the start of its row. The row says the kind in words. */
export function ArtifactKindMark(props: { readonly kind: ArtifactKind }) {
  return (
    <span aria-hidden="true" className="artifact-kind" data-hue={artifactKindHue(props.kind)}>
      {ARTIFACT_KIND_ICON[props.kind]}
    </span>
  );
}
