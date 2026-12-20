import { useEffect, useRef, useState, type ReactNode } from "react";
import { OctantButton } from "../../ui/base/OctantButton";
import { canvasReadingsMarkdown, copyCanvasText, copySvgAsPng } from "../canvasCopyOut";

type Outcome = "copied" | "failed" | undefined;

const SAID: Readonly<Record<Exclude<Outcome, undefined>, string>> = {
  copied: "Copied",
  failed: "This window offers no clipboard",
};

/** A small copy action that says, for a moment, whether the copy happened. */
function CopyButton({
  label,
  copy,
}: {
  readonly label: ReactNode;
  readonly copy: () => Promise<boolean>;
}) {
  const [outcome, setOutcome] = useState<Outcome>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <span className="canvas-copy">
      <OctantButton
        onClick={() => {
          void copy().then((copied) => {
            setOutcome(copied ? "copied" : "failed");
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setOutcome(undefined), 2_000);
          });
        }}
        size="sm"
        type="button"
        variant="ghost"
      >
        {label}
      </OctantButton>
      <span aria-live="polite" className="canvas-copy__status">
        {outcome === undefined ? "" : SAID[outcome]}
      </span>
    </span>
  );
}

/** Copy data: every reading table under `source` as Markdown, as the reader sees it. */
export function CopyDataButton({ source }: { readonly source: () => ParentNode | null }) {
  return (
    <CopyButton
      copy={async () => {
        const root = source();
        const markdown = root === null ? "" : canvasReadingsMarkdown(root);
        return markdown === "" ? false : copyCanvasText(markdown);
      }}
      label="Copy data"
    />
  );
}

/**
 * The colour a picture was drawn on: the nearest ancestor that paints one,
 * else the theme's background token. Where neither is set the picture keeps
 * a clear ground.
 */
function groundOf(element: Element): string {
  const view = element.ownerDocument.defaultView;
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    const colour = view?.getComputedStyle(node).backgroundColor ?? "";
    if (colour !== "" && colour !== "transparent" && !/rgba\(.*,\s*0\)$/.test(colour)) {
      return colour;
    }
  }
  const token = view?.getComputedStyle(element).getPropertyValue("--oct-bg").trim() ?? "";
  return token === "" ? "transparent" : token;
}

/** Copy as PNG: the block's one picture, on the surface it was drawn on. */
export function CopyPictureButton({ picture }: { readonly picture: () => SVGSVGElement | null }) {
  return (
    <CopyButton
      copy={async () => {
        const svg = picture();
        return svg === null ? false : copySvgAsPng(svg, groundOf(svg));
      }}
      label="Copy as PNG"
    />
  );
}
