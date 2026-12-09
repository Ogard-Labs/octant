import type { IconComponent } from "../ui/icons";
import { forwardRef } from "react";
import { OctantIconButton, type OctantIconButtonProps } from "../ui/base/OctantButton";

/**
 * The glyph a shell icon control draws. A control in a header or toolbar whose
 * face is the 28px chrome step draws 20; every other control draws 16. The
 * glyph must be drawn at the size asked, because the family is never scaled.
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
