import { forwardRef, type ReactNode, type RefAttributes, type SVGAttributes } from "react";
import { dotPaths } from "./dots";

/**
 * The sizes an icon is shown at. 16 is what every control draws, the rail's
 * included, and 24 is an empty page's mark; the family draws each glyph
 * separately at both. 12 is a small mark beside small text: the family draws a
 * few glyphs there (chevrons, a cross, the solid state marks) and the rest
 * show their 16px drawing fitted to it. Nothing is shown at another size: a
 * line that falls between pixels reads soft on a screen at normal density.
 */
export type IconSize = 12 | 16 | 24;

/**
 * `"fill"` draws the solid drawing where the icon has one (a stop square, a
 * chosen star); everywhere else it draws the regular one.
 */
export type IconWeight = "regular" | "fill";

/**
 * One drawing on its own square box: solid shapes, 1.5-unit lines, or both, or
 * the nine dots of a state's mark. A drawing is data, so the first load holds
 * the path and no code for it.
 */
export interface IconDrawing {
  readonly box: IconSize;
  /** Three rows of three dots, as `dotPaths` reads them. */
  readonly dots?: string;
  readonly fill?: string;
  /** The solid shapes' holes follow the even-odd rule instead of the winding. */
  readonly evenOdd?: true;
  readonly line?: string;
}

/** The drawings an icon registers, one per size it is drawn at. */
export type IconDrawings<S extends IconSize> = { readonly [Size in S]: IconDrawing };

/**
 * What a call site may pass. The size sets the width and height and the drawing
 * its own fill and stroke, so those are not props: a caller that needs a solid
 * shape asks for `weight="fill"`.
 */
export type IconProps<S extends IconSize = IconSize> = Omit<
  SVGAttributes<SVGSVGElement>,
  "fill" | "stroke" | "strokeWidth" | "width" | "height" | "viewBox" | "fontSize"
> & {
  /** One of the sizes this icon is drawn at; omitted means 16, or its smallest drawing. */
  readonly size?: S;
  readonly weight?: IconWeight;
};

/**
 * An icon that accepts `size` from `S`. The parameter names the sizes a caller
 * needs, so an icon drawn at more sizes fits wherever fewer are asked for:
 * `IconComponent` (16, what every control draws) is the common currency,
 * `IconComponent<24>` an empty page's mark, and `IconComponent<12>` a small
 * mark.
 */
export type IconComponent<S extends IconSize = 16> = ((
  props: IconProps<S> & RefAttributes<SVGSVGElement>,
) => ReactNode) & { readonly displayName?: string | undefined };

/** What one icon registered, read by the icon contract test and the sweep guide. */
export interface IconRegistration {
  readonly name: string;
  readonly regular: ReadonlyMap<IconSize, IconDrawing>;
  readonly filled: ReadonlyMap<IconSize, IconDrawing>;
}

const registrations = new WeakMap<object, IconRegistration>();

/** The drawings behind an icon from the module, or undefined for anything else. */
export function iconRegistration(icon: object): IconRegistration | undefined {
  return registrations.get(icon);
}

const SIZES: ReadonlyArray<IconSize> = [12, 16, 24];

function drawingTable<S extends IconSize>(
  drawings: Partial<IconDrawings<S>> | undefined,
): ReadonlyMap<IconSize, IconDrawing> {
  const table = new Map<IconSize, IconDrawing>();
  if (drawings === undefined) return table;
  const bySize: Partial<Record<IconSize, IconDrawing>> = drawings;
  for (const size of SIZES) {
    const drawing = bySize[size];
    if (drawing !== undefined) table.set(size, drawing);
  }
  return table;
}

/**
 * Makes one icon from its drawings: one per size, and a solid one for the
 * sizes a surface draws solid. Every call site then gets the same defaults:
 * the glyph is hidden from assistive technology unless it is named, `size`
 * picks a drawing, and a stable `octant-icon-<name>` class lets a test find it.
 */
export function makeIcon<S extends IconSize>(
  name: string,
  regular: IconDrawings<S>,
  filled?: Partial<IconDrawings<S>>,
): IconComponent<S> {
  const regularBySize = drawingTable<S>(regular);
  const filledBySize = drawingTable<S>(filled);
  const smallest = SIZES.find((size) => regularBySize.has(size));
  const defaultSize: IconSize = regularBySize.has(16) || smallest === undefined ? 16 : smallest;

  const Icon = forwardRef<SVGSVGElement, IconProps<S>>(function OctantIcon(props, ref) {
    const { weight, className, size, ...rest } = props;
    // The type refuses a size this icon is not drawn at. Code that gets past
    // it (an untyped value) draws the default drawing rather than nothing.
    const asked: IconSize = size !== undefined && regularBySize.has(size) ? size : defaultSize;
    const drawing =
      (weight === "fill" ? filledBySize.get(asked) : undefined) ?? regularBySize.get(asked);
    if (drawing === undefined) return null;
    const named = rest["aria-label"] !== undefined || rest["aria-labelledby"] !== undefined;
    return (
      <svg
        aria-hidden={named ? undefined : true}
        {...rest}
        className={
          className === undefined ? `octant-icon-${name}` : `octant-icon-${name} ${className}`
        }
        fill="currentColor"
        height={asked}
        ref={ref}
        viewBox={`0 0 ${String(drawing.box)} ${String(drawing.box)}`}
        width={asked}
      >
        {drawing.fill === undefined ? null : (
          <path d={drawing.fill} fillRule={drawing.evenOdd === true ? "evenodd" : undefined} />
        )}
        {drawing.dots === undefined ? null : dotPaths([drawing.dots], drawing.box)}
        {drawing.line === undefined ? null : (
          <path
            d={drawing.line}
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.5}
          />
        )}
      </svg>
    );
  });
  Icon.displayName = `Icon(${name})`;
  registrations.set(Icon, { name, regular: regularBySize, filled: filledBySize });
  return Icon;
}
