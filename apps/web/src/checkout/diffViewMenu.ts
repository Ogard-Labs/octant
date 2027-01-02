import type { CodeDiffLayout } from "@octant/contracts/checkout-threads";
import type { DockBarMenu } from "../shell/dockBarControls";

/** The name of Review's one menu, the same over every view of it. */
export const DIFF_MENU_LABEL = "More review actions";

export interface DiffView {
  readonly layout?: {
    readonly value: CodeDiffLayout;
    readonly defaultValue: CodeDiffLayout;
    readonly onChange: (layout: CodeDiffLayout) => void;
    /** Back to following the default, which is not the same as choosing it. */
    readonly onReset: () => void;
  };
  readonly whitespace?: {
    readonly value: boolean;
    readonly onChange: (ignore: boolean) => void;
    /** What it says when it does not ignore every kind of whitespace. */
    readonly label?: string;
  };
}

/**
 * How a comparison is drawn, as the rows of Review's menu. Both choices are made
 * once and stay, so they are not two buttons that sit on the bar all day. The
 * menu's button wears a dot, and `active` as its words, while either is off its
 * default, and Reset puts both back.
 */
export function diffViewMenu(view: DiffView): Pick<DockBarMenu, "items" | "active" | "onSelect"> {
  const { layout, whitespace } = view;
  const whitespaceLabel = whitespace?.label ?? "Ignore whitespace";
  const active = [
    layout === undefined || layout.value === layout.defaultValue
      ? undefined
      : `Layout: ${layout.value === "unified" ? "Unified" : "Side by side"}`,
    whitespace?.value === true ? `${whitespaceLabel} on` : undefined,
  ]
    .filter((part): part is string => part !== undefined)
    .join(", ");
  return {
    items: [
      ...(layout === undefined
        ? []
        : [
            {
              id: "layout-unified",
              label: "Unified",
              choice: "radio" as const,
              checked: layout.value === "unified",
            },
            {
              id: "layout-side-by-side",
              label: "Side by side",
              choice: "radio" as const,
              checked: layout.value === "side-by-side",
            },
          ]),
      ...(whitespace === undefined
        ? []
        : [
            {
              id: "whitespace",
              label: whitespaceLabel,
              choice: "check" as const,
              checked: whitespace.value,
            },
          ]),
      // One switch that is on is put back by pressing it again.
      ...(active === "" || layout === undefined ? [] : [{ id: "reset", label: "Reset" }]),
    ],
    ...(active === "" ? {} : { active }),
    onSelect: (id) => {
      if (id === "layout-unified") layout?.onChange("unified");
      else if (id === "layout-side-by-side") layout?.onChange("side-by-side");
      else if (id === "whitespace") whitespace?.onChange(!whitespace.value);
      else if (id === "reset") {
        layout?.onReset();
        if (whitespace?.value === true) whitespace.onChange(false);
      }
    },
  };
}
