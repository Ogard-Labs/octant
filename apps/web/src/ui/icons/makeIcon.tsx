import {
  forwardRef,
  type FunctionComponent,
  type ReactNode,
  type RefAttributes,
  type SVGAttributes,
} from "react";

/**
 * The sizes an icon is drawn at. The family draws each glyph separately at
 * each of these (a 1px line at 12, 16 and 20, a 1.5px line at 24), so a
 * drawing is only ever shown at its own size: a 16px drawing shown at 14px
 * gets a 0.875px line and reads soft. 24 is the rail's alone: its
 * destinations draw the heavier drawing in their 36px faces, and every other
 * control draws 16 (maintainer decision, 2026-12-09). The few drawings in
 * ./fittedDrawings are the exception, for sizes the family lacks.
 */
export type IconSize = 12 | 16 | 20 | 24;

/**
 * `"fill"` draws the Filled drawing of the asked size where the icon has one
 * (the selected rail destination, a stop square, a chosen star, a tick inside
 * a filled mark); everywhere else it draws Regular.
 */
export type IconWeight = "regular" | "fill";

/** One drawing at one fixed size: a glyph from the family, or one of its drawings fitted to a size it lacks. */
export type IconDrawing = FunctionComponent<DrawingProps>;

/**
 * What the wrapper hands a drawing. `className` and `fontSize` are restated
 * without `undefined`, because the family declares them that way and the app
 * compiles with `exactOptionalPropertyTypes`.
 */
export type DrawingProps = Omit<SVGAttributes<SVGElement>, "className" | "fontSize"> &
  RefAttributes<SVGSVGElement> & { readonly className?: string };

/** The drawings an icon registers, one per size it is drawn at. */
export type IconDrawings<S extends IconSize> = { readonly [Size in S]: IconDrawing };

/**
 * What a call site may pass. The drawing sets its own width, height and fill,
 * and the family is not stroked, so those are not props: a caller that needs a
 * solid shape asks for `weight="fill"`.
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
 * `IconComponent<24>` is what the rail asks for, `IconComponent<20>` a
 * standalone mark, and `IconComponent<12>` a small mark.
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

const SIZES: ReadonlyArray<IconSize> = [12, 16, 20, 24];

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
 * Makes one icon from its drawings: Regular per size, and Filled for the sizes
 * a surface draws solid. Every call site then gets the same defaults: the
 * glyph is hidden from assistive technology unless it is named, `size` picks
 * a drawing and never scales one, and a stable `octant-icon-<name>` class lets
 * a test find it.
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
    const Drawing =
      (weight === "fill" ? filledBySize.get(asked) : undefined) ?? regularBySize.get(asked);
    if (Drawing === undefined) return null;
    const named = rest["aria-label"] !== undefined || rest["aria-labelledby"] !== undefined;
    return (
      <Drawing
        aria-hidden={named ? undefined : true}
        {...rest}
        className={
          className === undefined ? `octant-icon-${name}` : `octant-icon-${name} ${className}`
        }
        ref={ref}
      />
    );
  });
  Icon.displayName = `Icon(${name})`;
  registrations.set(Icon, { name, regular: regularBySize, filled: filledBySize });
  return Icon;
}
