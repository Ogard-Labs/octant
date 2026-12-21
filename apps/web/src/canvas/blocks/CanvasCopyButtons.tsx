import { useEffect, useRef, useState } from "react";
import { OctantButton } from "../../ui/base/OctantButton";
import {
  canvasReadingsMarkdown,
  copyCanvasText,
  copyPngToClipboard,
  copySvgAsPng,
} from "../canvasCopyOut";

type Outcome = "copied" | "failed" | undefined;

const SAID: Readonly<Record<Exclude<Outcome, undefined>, string>> = {
  copied: "Copied",
  failed: "Not copied",
};

/**
 * A small copy action that says, for a moment, in its own name, whether the
 * copy happened, as the app's other copy buttons do. It keeps no live region:
 * one under every chart and table stayed exposed beside an open dialog.
 * `context` names what it copies to a screen reader, where several sit in one
 * list.
 */
function CopyButton({
  label,
  copy,
  context,
}: {
  readonly label: string;
  readonly copy: () => Promise<boolean>;
  readonly context?: string;
}) {
  const [outcome, setOutcome] = useState<Outcome>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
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
      {outcome === undefined ? label : SAID[outcome]}
      {context === undefined ? null : <span className="sr-only">{`, ${context}`}</span>}
    </OctantButton>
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

/**
 * Copy as PNG: the block's one picture, on the surface it was drawn on. A
 * board passes `viewBox`, its fitted view, so the copy holds the whole
 * drawing whatever the reader has zoomed into.
 */
export function CopyPictureButton({
  picture,
  viewBox,
}: {
  readonly picture: () => SVGSVGElement | null;
  readonly viewBox?: string;
}) {
  return (
    <CopyButton
      copy={async () => {
        const svg = picture();
        return svg === null ? false : copySvgAsPng(svg, groundOf(svg), viewBox);
      }}
      label="Copy as PNG"
    />
  );
}

/**
 * Copy as PNG for a picture the host draws, such as a deck slide: the
 * clipboard is handed the picture as it arrives, within the click.
 */
export function CopyDrawnPictureButton({
  picture,
  context,
}: {
  readonly picture: () => Promise<Blob>;
  readonly context: string;
}) {
  return (
    <CopyButton context={context} copy={() => copyPngToClipboard(picture)} label="Copy as PNG" />
  );
}
