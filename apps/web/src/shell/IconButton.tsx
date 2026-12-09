import type { IconComponent } from "../ui/icons";
import { forwardRef } from "react";
import { OctantIconButton, type OctantIconButtonProps } from "../ui/base/OctantButton";

/**
 * The glyph a shell icon control draws: 16, a header or toolbar control on its
 * 28px face as well (maintainer decision, 2026-12-09). 20 only for a glyph the
 * family draws at no size under 20 (the bottom panel's toggles, Show side panel
 * and a Canvas's Open to the side), because a drawing is never scaled, and for
 * Hide side panel so the toggle's two states match.
 */
type IconButtonGlyph =
  | { readonly icon: IconComponent<16>; readonly iconSize?: 16 }
  | { readonly icon: IconComponent<20>; readonly iconSize: 20 };

export type IconButtonProps = Omit<OctantIconButtonProps, "children" | "label"> &
  IconButtonGlyph & {
    readonly label: string;
  };

/** Shell icon control backed by the Octant/shadcn button recipe. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(props, ref) {
    const {
      className,
      icon: _icon,
      iconSize: _iconSize,
      label,
      title = label,
      ...buttonProps
    } = props;
    return (
      <OctantIconButton
        {...buttonProps}
        className={className}
        label={label}
        ref={ref}
        title={title}
      >
        {props.iconSize === 20 ? (
          <props.icon aria-hidden="true" size={20} />
        ) : (
          <props.icon aria-hidden="true" size={16} />
        )}
      </OctantIconButton>
    );
  },
);
