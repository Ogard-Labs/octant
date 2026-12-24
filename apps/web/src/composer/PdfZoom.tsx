import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { Minus, Plus } from "../ui/icons";

export function PdfZoom({
  zoom,
  resize,
}: {
  readonly zoom: number;
  readonly resize: (percent: number) => void;
}) {
  return (
    <div className="pdf-zoom" role="group" aria-label="PDF zoom">
      <OctantIconButton
        label="Zoom out"
        disabled={zoom <= 50}
        onClick={() => resize(zoom - 25)}
        type="button"
      >
        <Minus aria-hidden="true" size={16} />
      </OctantIconButton>
      <OctantButton
        aria-label="Fit to width"
        title="Fit to width"
        onClick={() => resize(100)}
        variant="ghost"
        type="button"
      >
        {zoom}%
      </OctantButton>
      <OctantIconButton
        label="Zoom in"
        disabled={zoom >= 200}
        onClick={() => resize(zoom + 25)}
        type="button"
      >
        <Plus aria-hidden="true" size={16} />
      </OctantIconButton>
    </div>
  );
}
