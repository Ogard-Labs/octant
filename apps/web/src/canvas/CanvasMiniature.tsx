import "../styles/canvas-miniature.css";
import type { CanvasBlockKind, CanvasDesignSize } from "@octant/contracts/canvas";
import type { ArtifactKind } from "@octant/contracts/artifact-library";
import { Fragment, type ReactNode } from "react";

/** One block of the thing drawn: its kind, and the size a design slot names. */
export interface MiniatureBlock {
  readonly kind: CanvasBlockKind;
  readonly size?: CanvasDesignSize | undefined;
}

/** What a miniature of each kind of artifact holds, where the artifact itself has no picture. */
export const KIND_BLOCKS: Readonly<Record<ArtifactKind, ReadonlyArray<MiniatureBlock>>> = {
  document: [{ kind: "heading" }, { kind: "rich-text" }, { kind: "callout" }, { kind: "summary" }],
  spreadsheet: [{ kind: "spreadsheet" }],
  design: [{ kind: "design", size: "desktop" }],
  prototype: [{ kind: "design", size: "phone" }],
  deck: [{ kind: "design", size: "slide" }],
  dashboard: [{ kind: "metric" }, { kind: "metric" }, { kind: "metric" }, { kind: "chart" }],
  diagram: [{ kind: "diagram" }],
  chart: [{ kind: "heading" }, { kind: "chart" }, { kind: "summary" }],
  table: [{ kind: "heading" }, { kind: "table" }, { kind: "table" }],
  plan: [{ kind: "heading" }, { kind: "plan" }, { kind: "plan" }],
  code: [{ kind: "heading" }, { kind: "code-excerpt" }, { kind: "diff" }],
  image: [{ kind: "image" }],
  video: [{ kind: "video" }],
  mixed: [{ kind: "heading" }, { kind: "summary" }, { kind: "chart" }, { kind: "table" }],
};

type Tone = "ink" | "soft" | "faint" | "hue" | "tint" | "paper";

function Box(props: {
  readonly tone: Tone;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly r?: number;
}) {
  return (
    <rect
      className={`miniature__${props.tone}`}
      height={props.h}
      rx={props.r ?? Math.min(2, props.h / 2)}
      width={props.w}
      x={props.x}
      y={props.y}
    />
  );
}

/** Lines of words: each as wide as its share of the column. */
function Lines(props: {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly shares: ReadonlyArray<number>;
}) {
  return props.shares.map((share, index) => (
    <Box
      h={2.5}
      key={`${String(index)}:${String(share)}`}
      tone="soft"
      w={props.w * share}
      x={props.x}
      y={props.y + index * 6}
    />
  ));
}

const BARS = [0.4, 0.62, 0.5, 0.78, 0.68, 1];

function Bars(props: {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}) {
  const step = props.w / BARS.length;
  return BARS.map((share, index) => (
    <Box
      h={props.h * share}
      key={share}
      tone={index === BARS.length - 1 ? "hue" : "tint"}
      w={step - 4}
      x={props.x + index * step}
      y={props.y + props.h * (1 - share)}
    />
  ));
}

function Rows(props: {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly columns: number;
  readonly rows: number;
}) {
  const step = props.w / props.columns;
  return Array.from({ length: props.rows * props.columns }, (_, index) => {
    const column = index % props.columns;
    const row = Math.floor(index / props.columns);
    return (
      <Box
        h={row === 0 ? 3 : 2.5}
        key={index}
        tone={row === 0 ? "hue" : column === 0 ? "ink" : "soft"}
        w={step * (column === 0 ? 0.7 : 0.45)}
        x={props.x + column * step}
        y={props.y + row * 7}
      />
    );
  });
}

function Phone(props: { readonly x: number; readonly y: number }) {
  const { x, y } = props;
  return (
    <>
      <Box h={72} r={6} tone="paper" w={38} x={x} y={y} />
      <Box h={20} r={3} tone="tint" w={28} x={x + 5} y={y + 7} />
      <Box h={3} tone="ink" w={20} x={x + 5} y={y + 33} />
      <Lines shares={[1, 0.7]} w={28} x={x + 5} y={y + 41} />
      <Box h={8} r={3} tone="hue" w={28} x={x + 5} y={y + 57} />
    </>
  );
}

/** Boxes joined by lines, as every kind of diagram is drawn. */
function Nodes(props: { readonly x: number; readonly y: number; readonly unit: number }) {
  const { x, y, unit } = props;
  const box = (column: number, row: number, tone: Tone) => (
    <Box
      h={unit * 1.1}
      key={`${String(column)}:${String(row)}`}
      r={3}
      tone={tone}
      w={unit * 2}
      x={x + column * unit * 3}
      y={y + row * unit * 1.8}
    />
  );
  return (
    <>
      <path
        className="miniature__line"
        d={`M${String(x + unit * 2)} ${String(y + unit * 1.45)}h${String(unit * 0.5)}m0 0V${String(y + unit * 0.55)}h${String(unit * 0.5)}M${String(x + unit * 2.5)} ${String(y + unit * 1.45)}V${String(y + unit * 2.35)}h${String(unit * 0.5)}M${String(x + unit * 5)} ${String(y + unit * 0.55)}h${String(unit)}M${String(x + unit * 5)} ${String(y + unit * 2.35)}h${String(unit)}`}
      />
      {box(0, 0.5, "hue")}
      {box(1, 0, "tint")}
      {box(1, 1, "tint")}
      {box(2, 0, "paper")}
      {box(2, 1, "paper")}
    </>
  );
}

function Slide(props: { readonly x: number; readonly y: number }) {
  const { x, y } = props;
  return (
    <>
      <Box h={59} r={4} tone="paper" w={104} x={x + 8} y={y} />
      <Box h={59} r={4} tone="paper" w={104} x={x} y={y + 8} />
      <Box h={6} tone="ink" w={44} x={x + 9} y={y + 24} />
      <Box h={6} tone="ink" w={30} x={x + 9} y={y + 33} />
      <Box h={3} tone="soft" w={38} x={x + 9} y={y + 46} />
      <Box h={41} r={3} tone="hue" w={34} x={x + 61} y={y + 17} />
    </>
  );
}

/** The kinds drawn over the whole tile, because the page they stand on is theirs. */
function drawArt(block: MiniatureBlock): ReactNode | undefined {
  switch (block.kind) {
    case "design":
      switch (block.size) {
        case "document":
          return undefined;
        case "phone":
          return (
            <>
              <Phone x={36} y={14} />
              <Phone x={86} y={14} />
            </>
          );
        case "slide":
          return <Slide x={24} y={16} />;
        default:
          return (
            <>
              <Box h={74} r={5} tone="paper" w={124} x={18} y={14} />
              <Box h={3} tone="soft" w={16} x={26} y={21} />
              <Box h={3} tone="faint" w={30} x={104} y={21} />
              <Box h={6} tone="ink" w={42} x={26} y={36} />
              <Box h={6} tone="ink" w={28} x={26} y={45} />
              <Lines shares={[1, 0.7]} w={38} x={26} y={57} />
              <Box h={9} r={3} tone="hue" w={24} x={26} y={72} />
              <Box h={46} r={4} tone="tint" w={50} x={84} y={34} />
            </>
          );
      }
    case "deck":
      return <Slide x={24} y={16} />;
    case "flow":
      return (
        <>
          <path className="miniature__line" d="M46 50h18m32 0h18" />
          {[14, 64, 114].map((x, index) => (
            <Fragment key={x}>
              <Box h={60} r={5} tone="paper" w={32} x={x} y={20} />
              <Box h={index === 0 ? 24 : 12} r={2} tone="tint" w={24} x={x + 4} y={25} />
              <Box h={6} r={2} tone="hue" w={24} x={x + 4} y={69} />
            </Fragment>
          ))}
        </>
      );
    case "spreadsheet":
      return (
        <>
          <Box h={72} r={4} tone="paper" w={128} x={16} y={14} />
          <Box h={12} r={4} tone="tint" w={128} x={16} y={14} />
          <path
            className="miniature__line"
            d="M16 26h128M16 38h128M16 50h128M16 62h128M16 74h128M36 14v72M63 14v72M90 14v72M117 14v72"
          />
          {[31, 43, 55, 67].map((y, row) => (
            <Fragment key={y}>
              <Box h={2.5} tone="ink" w={16} x={41} y={y} />
              <Box h={2.5} tone="soft" w={12 - row * 2} x={72 + row * 2} y={y} />
              <Box h={2.5} tone="soft" w={14} x={97} y={y} />
            </Fragment>
          ))}
          <rect className="miniature__picked" height={12} width={27} x={117} y={62} />
        </>
      );
    case "diagram":
    case "sequence":
    case "state":
    case "er":
    case "swimlane":
    case "mindmap":
      return <Nodes unit={16} x={16} y={26} />;
    case "treemap":
      return (
        <>
          <Box h={72} r={3} tone="hue" w={52} x={16} y={14} />
          <Box h={40} r={3} tone="tint" w={42} x={71} y={14} />
          <Box h={40} r={3} tone="tint" w={28} x={116} y={14} />
          <Box h={29} r={3} tone="tint" w={26} x={71} y={57} />
          <Box h={29} r={3} tone="faint" w={44} x={100} y={57} />
        </>
      );
    case "map":
      return (
        <>
          <Box h={72} r={4} tone="paper" w={128} x={16} y={14} />
          <path className="miniature__line" d="M16 38h128M58 14v72M104 14v72M16 66h128" />
          <path className="miniature__route" d="M34 74c10-26 30-6 42-22s20-26 46-26" />
          <circle className="miniature__hue" cx={34} cy={74} r={4} />
          <circle className="miniature__hue" cx={122} cy={26} r={4} />
        </>
      );
    case "whiteboard":
      return (
        <>
          <Box h={32} r={3} tone="tint" w={38} x={18} y={16} />
          <Box h={32} r={3} tone="hue" w={38} x={64} y={30} />
          <Box h={32} r={3} tone="tint" w={38} x={104} y={14} />
          <Box h={26} r={3} tone="tint" w={38} x={30} y={62} />
          <Box h={22} r={3} tone="paper" w={38} x={100} y={64} />
        </>
      );
    case "image":
    case "video":
      return (
        <>
          <Box h={72} r={5} tone="tint" w={116} x={22} y={14} />
          {block.kind === "image" ? (
            <>
              <circle className="miniature__hue" cx={112} cy={34} r={8} />
              <path
                className="miniature__soft"
                d="M22 72l30-28 24 22 14-12 48 28v0a5 5 0 0 1-5 4H27a5 5 0 0 1-5-5z"
              />
            </>
          ) : (
            <path className="miniature__hue" d="M70 36v28l24-14z" />
          )}
        </>
      );
    default:
      return undefined;
  }
}

/** What a block looks like standing on a page, and the height it takes. */
function drawOnPage(
  block: MiniatureBlock,
  x: number,
  y: number,
  w: number,
): { readonly height: number; readonly art: ReactNode } {
  switch (block.kind) {
    case "heading":
      return { height: 10, art: <Box h={4} tone="ink" w={w * 0.46} x={x} y={y} /> };
    case "callout":
      return {
        height: 20,
        art: (
          <>
            <Box h={14} r={3} tone="tint" w={w} x={x} y={y} />
            <circle className="miniature__hue" cx={x + 7} cy={y + 7} r={2.5} />
            <Box h={2.5} tone="soft" w={w * 0.6} x={x + 14} y={y + 5.75} />
          </>
        ),
      };
    case "summary":
      return { height: 16, art: <Lines shares={[1, 0.64]} w={w} x={x} y={y} /> };
    case "chart":
      return { height: 42, art: <Bars h={34} w={w} x={x} y={y} /> };
    case "bar-list":
      return {
        height: 26,
        art: [0.9, 0.62, 0.4].map((share, index) => (
          <Box
            h={5}
            key={share}
            tone={index === 0 ? "hue" : "tint"}
            w={w * share}
            x={x}
            y={y + index * 8}
          />
        )),
      };
    case "table":
    case "key-value":
      return {
        height: 30,
        art: <Rows columns={block.kind === "table" ? 3 : 2} rows={4} w={w} x={x} y={y} />,
      };
    case "comparison-matrix":
      return {
        height: 30,
        art: [0, 1, 2].map((row) => (
          <Fragment key={row}>
            <Box h={2.5} tone="ink" w={w * 0.3} x={x} y={y + row * 9 + 2} />
            {[0, 1, 2].map((column) => (
              <circle
                className={(row + column) % 2 === 0 ? "miniature__hue" : "miniature__faint"}
                cx={x + w * (0.5 + column * 0.2)}
                cy={y + row * 9 + 3}
                key={column}
                r={3}
              />
            ))}
          </Fragment>
        )),
      };
    case "plan":
      return {
        height: 28,
        art: [0.72, 0.5, 0.62].map((share, index) => (
          <Fragment key={share}>
            <Box h={5} tone={index === 0 ? "hue" : "tint"} w={5} x={x} y={y + index * 9} />
            <Box h={2.5} tone="soft" w={w * share} x={x + 10} y={y + index * 9 + 1.25} />
          </Fragment>
        )),
      };
    case "timeline":
      return {
        height: 16,
        art: (
          <>
            <path className="miniature__line" d={`M${String(x)} ${String(y + 4)}h${String(w)}`} />
            {[0.05, 0.35, 0.62, 0.92].map((share, index) => (
              <circle
                className={index === 1 ? "miniature__hue" : "miniature__soft"}
                cx={x + w * share}
                cy={y + 4}
                key={share}
                r={3}
              />
            ))}
          </>
        ),
      };
    case "status":
      return {
        height: 12,
        art: (
          <>
            <circle className="miniature__hue" cx={x + 3} cy={y + 3} r={3} />
            <Box h={2.5} tone="soft" w={w * 0.4} x={x + 10} y={y + 1.75} />
          </>
        ),
      };
    case "code-excerpt":
    case "pseudocode":
    case "diff":
      return {
        height: 34,
        art: (
          <>
            <Box h={28} r={3} tone="faint" w={w} x={x} y={y} />
            {[0.4, 0.6, 0.3, 0.5].map((share, index) => (
              <Box
                h={2.5}
                key={share}
                tone={index === 1 ? "hue" : "soft"}
                w={w * share}
                x={x + 6 + (index % 3) * 5}
                y={y + 5 + index * 5.5}
              />
            ))}
          </>
        ),
      };
    case "design":
      return {
        height: 44,
        art: (
          <>
            <Box h={5} tone="ink" w={w * 0.62} x={x} y={y} />
            <Box h={2.5} tone="soft" w={w * 0.8} x={x} y={y + 9} />
            <Box h={22} r={3} tone="hue" w={w} x={x} y={y + 16} />
          </>
        ),
      };
    case "tabs":
      return {
        height: 13,
        art: [0, 1, 2].map((index) => (
          <Box
            h={7}
            key={index}
            tone={index === 0 ? "tint" : "faint"}
            w={w * 0.28}
            x={x + index * w * 0.32}
            y={y}
          />
        )),
      };
    case "diagram":
      return { height: 28, art: <Nodes unit={8} x={x} y={y} /> };
    default:
      return { height: 22, art: <Lines shares={[1, 0.94, 0.6]} w={w} x={x} y={y} /> };
  }
}

/** Figures side by side, as a page of them is laid out. */
function drawFigures(count: number, x: number, y: number, w: number): ReactNode {
  const step = w / count;
  return Array.from({ length: count }, (_, index) => (
    <Fragment key={index}>
      <Box h={20} r={3} tone="faint" w={step - 4} x={x + index * step} y={y} />
      <Box h={2} tone="soft" w={step * 0.4} x={x + index * step + 5} y={y + 4.5} />
      <Box
        h={5}
        tone={index === 0 ? "hue" : "ink"}
        w={step * 0.5}
        x={x + index * step + 5}
        y={y + 10}
      />
    </Fragment>
  ));
}

function drawPage(blocks: ReadonlyArray<MiniatureBlock>): ReactNode {
  // A page of figures is as wide as the tile; a page of text is a sheet of paper on it.
  const wide = blocks[0]?.kind === "metric";
  const [left, width] = wide ? [14, 132] : [30, 100];
  const x = left + 12;
  const w = width - 24;
  const drawn: ReactNode[] = [];
  let y = 22;
  for (let index = 0; index < blocks.length && y < 100; index += 1) {
    const block = blocks[index];
    if (block === undefined) break;
    let figures = 0;
    while (blocks[index + figures]?.kind === "metric") figures += 1;
    if (figures > 0) {
      drawn.push(<Fragment key={index}>{drawFigures(figures, x, y, w)}</Fragment>);
      index += figures - 1;
      y += 27;
      continue;
    }
    const { art, height } = drawOnPage(block, x, y, w);
    drawn.push(<Fragment key={index}>{art}</Fragment>);
    y += height;
  }
  return (
    <>
      <Box h={100} r={5} tone="paper" w={width} x={left} y={12} />
      {drawn}
    </>
  );
}

/** How far into a page the thing it is about may stand and still be what the tile shows. */
const ART_WITHIN = 3;

/**
 * A small drawing of a document, sheet, deck, board or template, made from the
 * blocks it holds. It is ink, two quiet steps of it and the one hue of its
 * kind, so it reads in every theme, and it is decoration: the name beside it
 * says what it is.
 */
export function CanvasMiniature(props: { readonly blocks: ReadonlyArray<MiniatureBlock> }) {
  const about = props.blocks.filter((block) => block.kind !== "heading").slice(0, ART_WITHIN);
  const art = about.map(drawArt).find((drawing) => drawing !== undefined);
  return (
    <svg
      aria-hidden="true"
      className="miniature"
      data-hue={miniatureHue(props.blocks)}
      preserveAspectRatio="xMidYMid slice"
      viewBox="0 0 160 100"
    >
      {art ?? drawPage(props.blocks)}
    </svg>
  );
}

export type MiniatureSection = "hero" | "features" | "testimonial" | "pricing" | "faq" | "footer";

function drawSection(section: MiniatureSection): ReactNode {
  switch (section) {
    case "hero":
      return (
        <>
          <Box h={8} tone="ink" w={84} x={38} y={26} />
          <Box h={3} tone="soft" w={64} x={48} y={42} />
          <Box h={3} tone="soft" w={44} x={58} y={49} />
          <Box h={11} r={3} tone="hue" w={30} x={48} y={62} />
          <Box h={11} r={3} tone="faint" w={30} x={82} y={62} />
        </>
      );
    case "features":
      return [18, 63, 108].map((x) => (
        <Fragment key={x}>
          <Box h={12} r={3} tone="tint" w={12} x={x} y={26} />
          <Box h={4} tone="ink" w={24} x={x} y={46} />
          <Lines shares={[1, 0.8, 0.5]} w={34} x={x} y={56} />
        </Fragment>
      ));
    case "testimonial":
      return (
        <>
          <Box h={12} r={2} tone="hue" w={4} x={30} y={26} />
          <Box h={12} r={2} tone="hue" w={4} x={37} y={26} />
          <Box h={5} tone="ink" w={84} x={48} y={28} />
          <Box h={5} tone="ink" w={60} x={48} y={39} />
          <circle className="miniature__tint" cx={53} cy={64} r={5} />
          <Box h={3} tone="soft" w={42} x={63} y={62.5} />
        </>
      );
    case "pricing":
      return [16, 61, 106].map((x, index) => (
        <Fragment key={x}>
          <Box h={64} r={4} tone={index === 1 ? "tint" : "paper"} w={38} x={x} y={18} />
          <Box h={3} tone="soft" w={18} x={x + 6} y={26} />
          <Box h={7} tone="ink" w={22} x={x + 6} y={34} />
          <Lines shares={[1, 0.7]} w={26} x={x + 6} y={48} />
          <Box h={8} r={3} tone={index === 1 ? "hue" : "faint"} w={26} x={x + 6} y={67} />
        </Fragment>
      ));
    case "faq":
      return [22, 42, 62].map((y, index) => (
        <Fragment key={y}>
          <Box h={3.5} tone="ink" w={[70, 54, 62][index] ?? 60} x={24} y={y} />
          <path
            className="miniature__route"
            d={index === 0 ? `M126 ${String(y + 3)}l4-4 4 4` : `M126 ${String(y)}l4 4 4-4`}
          />
          {index === 0 ? <Box h={2.5} tone="soft" w={92} x={24} y={y + 8} /> : null}
          <path className="miniature__line" d={`M24 ${String(y + 15)}h112`} />
        </Fragment>
      ));
    case "footer":
      return (
        <>
          <Box h={30} r={0} tone="faint" w={160} x={0} y={0} />
          <path className="miniature__line" d="M14 64h132" />
          <Box h={4} tone="ink" w={26} x={14} y={74} />
          {[92, 112, 132].map((x) => (
            <Box h={3} key={x} tone="soft" w={14} x={x} y={74.5} />
          ))}
        </>
      );
  }
}

/** One page section the Design Studio places, drawn as the wireframe of it. */
export function SectionMiniature(props: { readonly section: MiniatureSection }) {
  return (
    <svg
      aria-hidden="true"
      className="miniature"
      data-hue="pink"
      preserveAspectRatio="xMidYMid slice"
      viewBox="0 0 160 100"
    >
      {drawSection(props.section)}
    </svg>
  );
}

export type MiniatureHue = "blue" | "green" | "pink" | "purple" | "teal";

const HUE_OF_BLOCK: Partial<Record<CanvasBlockKind, MiniatureHue>> = {
  spreadsheet: "green",
  deck: "purple",
  plan: "purple",
  mockup: "pink",
  flow: "pink",
  diagram: "teal",
  sequence: "teal",
  state: "teal",
  er: "teal",
  swimlane: "teal",
  mindmap: "teal",
  image: "teal",
  video: "teal",
  map: "teal",
  whiteboard: "purple",
};

/** The hue of what the blocks are about; a page of text and figures is blue. */
function miniatureHue(blocks: ReadonlyArray<MiniatureBlock>): MiniatureHue {
  for (const block of blocks.filter((each) => each.kind !== "heading").slice(0, ART_WITHIN)) {
    if (block.kind === "design" && block.size !== "document") {
      return block.size === "slide" ? "purple" : "pink";
    }
    const hue = HUE_OF_BLOCK[block.kind];
    if (hue !== undefined) return hue;
  }
  return "blue";
}

/** An artifact kind's hue, for its glyph in a list. */
export function artifactKindHue(kind: ArtifactKind): MiniatureHue {
  return miniatureHue(KIND_BLOCKS[kind]);
}
