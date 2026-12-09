import type { IconComponent } from "../ui/icons";
import { forwardRef } from "react";
import { OctantIconButton, type OctantIconButtonProps } from "../ui/base/OctantButton";

export type IconButtonProps = Omit<OctantIconButtonProps, "children" | "label"> & {
  /**
   * The glyph, drawn at 16: a header or toolbar control on its 28px face
   * draws 16 as every control does (maintainer decision, 2026-12-09).
   */
  readonly icon: IconComponent<16>;
  readonly label: string;
};

/** Shell icon control backed by the Octant/shadcn button recipe. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(props, ref) {
    const { className, icon: _icon, label, title = label, ...buttonProps } = props;
    return (
      <OctantIconButton
        {...buttonProps}
        className={className}
        label={label}
        ref={ref}
        title={title}
      >
        <props.icon aria-hidden="true" size={16} />
      </OctantIconButton>
    );
  },
);
