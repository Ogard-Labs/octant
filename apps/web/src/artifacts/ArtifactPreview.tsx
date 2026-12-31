import type { ArtifactKind } from "@octant/contracts/artifact-library";
import { useMemo } from "react";
import { CanvasMiniature, KIND_BLOCKS } from "../canvas/CanvasMiniature";

/**
 * The four neutral colours the host draws an artifact in when it wears no look,
 * and the window's own ink for each. Such an artifact is read on the window's
 * paper, so its picture is too: drawn as it arrives, eight light sheets were the
 * brightest thing in a dark window.
 */
const NEUTRAL_INKS: ReadonlyArray<readonly [drawn: string, ink: string]> = [
  ["#f4f4f5", "var(--artifact-paper)"],
  ["#3f3f46", "var(--artifact-ink)"],
  ["#a1a1aa", "var(--artifact-quiet)"],
  ["#6b7280", "var(--artifact-mark)"],
];

const GROUND = /<rect width="\d+" height="\d+" fill="(#[0-9a-f]{6})"/iu;

type Paper = "window" | "dark" | "light";

/** Whether a picture stands on the window's paper, or on a look's dark or light one. */
function paperOf(markup: string): Paper {
  const ground = GROUND.exec(markup)?.[1]?.toLowerCase();
  if (ground === undefined) return "light";
  if (ground === NEUTRAL_INKS[0]?.[0]) return "window";
  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(ground.slice(at, at + 2), 16));
  const light = 0.299 * (red ?? 0) + 0.587 * (green ?? 0) + 0.114 * (blue ?? 0);
  return light < 128 ? "dark" : "light";
}

/**
 * An artifact's picture: the host's own drawing, or a miniature of its kind
 * where the host drew none. It is decoration; the name beside it says what it is.
 */
export function ArtifactPreview(props: {
  readonly markup: string | undefined;
  readonly kind?: ArtifactKind;
}) {
  const { kind = "mixed", markup } = props;
  const drawn = useMemo(() => {
    if (markup === undefined) return undefined;
    const paper = paperOf(markup);
    if (paper !== "window") return { paper, markup };
    return {
      paper,
      markup: NEUTRAL_INKS.reduce(
        (inked, [from, to]) => inked.replaceAll(`"${from}"`, `"${to}"`),
        markup,
      ),
    };
  }, [markup]);
  if (drawn === undefined) return <CanvasMiniature blocks={KIND_BLOCKS[kind]} />;
  return (
    // The markup is the host's own drawing, and the contract refuses script and
    // external references before it can be carried at all.
    <span
      className="artifact-preview"
      dangerouslySetInnerHTML={{ __html: drawn.markup }}
      data-paper={drawn.paper}
    />
  );
}
