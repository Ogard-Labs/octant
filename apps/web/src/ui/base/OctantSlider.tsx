import { forwardRef, type ComponentProps, type CSSProperties } from "react";
import { Slider } from "../shadcn/slider";
import { cn } from "../shadcn/utils";

export type OctantSliderProps = Omit<ComponentProps<typeof Slider>, "type"> & {
  /** The control alone, for a handle that is drawn by what it moves: the line between two panes. */
  readonly bare?: boolean;
};

/**
 * Octant slider adapter over the owned shadcn Slider recipe. Its track is a row
 * of dots, in ink as far as the thumb has come. They are drawn beside the input,
 * which has no part of its own that can be told where the thumb stands.
 */
export const OctantSlider = forwardRef<HTMLInputElement, OctantSliderProps>(function OctantSlider(
  { bare = false, className, ...props },
  ref,
) {
  if (bare) {
    return <Slider className={cn("window-no-drag", className)} ref={ref} {...props} />;
  }
  const min = Number(props.min ?? 0);
  const max = Number(props.max ?? 100);
  const value = Number(props.value ?? props.defaultValue ?? min);
  const share = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
  return (
    <span
      className={cn("octant-slider-field", className)}
      data-disabled={props.disabled === true ? "true" : undefined}
      style={{ "--oct-slider-at": share } as CSSProperties}
    >
      <Slider className="window-no-drag" ref={ref} {...props} />
    </span>
  );
});
