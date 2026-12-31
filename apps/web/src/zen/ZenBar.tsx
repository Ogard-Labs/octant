import { NavigatorAvatar } from "../bots/BotAvatar";
import type { IconComponent } from "../ui/icons";
import { ChevronDown, ChevronUp, Image, MessagesSquare, Plus } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";

/** The sheets the bar opens, one at a time and in one place. */
export type ZenSheetName = "threads" | "add" | "navigator" | "appearance";

export interface ZenBarProps {
  readonly collapsed: boolean;
  /** The sheet that is open, whose key is held down and closes it again. */
  readonly open?: ZenSheetName | undefined;
  readonly onExit: () => void;
  readonly onExpand?: () => void;
  readonly onHide?: () => void;
  readonly onOpenAdd?: () => void;
  readonly onOpenAppearance?: () => void;
  readonly onOpenNavigator?: () => void;
  readonly onOpenThreads?: () => void;
}

/**
 * The one bar a focus surface carries.
 *
 * It held nine text controls, a model label, and a prompt field, which is more
 * chrome than the surface it sits on. Four destinations are left, each one a
 * place to go rather than a thing to read: what to put on the wall, what is
 * already on it, the Navigator, and how it looks. The three a person goes to
 * while working carry their names, and so does the way out, which is never a
 * glyph to decode; the look of the desk and folding the bar away are glyphs
 * with tooltips.
 */
export function ZenBar(props: ZenBarProps) {
  if (props.collapsed) {
    return (
      <div className="zen-pill octant-glass window-no-drag" role="group" aria-label="Zen pill">
        <BarControl icon={ChevronUp} label="Show Navigator bar" onClick={props.onExpand} />
        <BarControl label="Exit Zen" onClick={props.onExit} />
      </div>
    );
  }

  return (
    <div className="zen-bar octant-glass window-no-drag" role="toolbar" aria-label="Navigator Bar">
      <BarControl
        deferrable
        icon={MessagesSquare}
        label="Threads"
        onClick={props.onOpenThreads}
        open={props.open === "threads"}
        showLabel
      />
      <BarControl
        deferrable
        icon={Plus}
        label="Add"
        onClick={props.onOpenAdd}
        open={props.open === "add"}
        showLabel
      />
      <BarControl
        deferrable
        icon={NavigatorAvatar}
        label="Navigator"
        onClick={props.onOpenNavigator}
        open={props.open === "navigator"}
        showLabel
      />
      <BarControl
        deferrable
        icon={Image}
        label="Appearance"
        onClick={props.onOpenAppearance}
        open={props.open === "appearance"}
      />
      <BarControl icon={ChevronDown} label="Hide Navigator bar" onClick={props.onHide} />
      <span className="zen-bar-sep" aria-hidden="true" />
      <BarControl label="Exit Zen" onClick={props.onExit} />
    </div>
  );
}

/**
 * A destination with no handler here is shown but refuses, rather than
 * disappearing: the bar keeps its shape whichever surface hosts it.
 */
function BarControl(props: {
  /** Left out where the name alone is the clearest key, as the way out is. */
  readonly icon?: IconComponent;
  readonly label: string;
  readonly onClick?: (() => void) | undefined;
  readonly deferrable?: boolean;
  /** Set for a key that opens a sheet: whether that sheet is the one open. */
  readonly open?: boolean;
  /** Shows the name beside the glyph. */
  readonly showLabel?: boolean;
}) {
  const Icon = props.icon;
  const named = props.showLabel === true || Icon === undefined;
  const deferred = props.deferrable === true && props.onClick === undefined;
  const button = (
    <OctantButton
      {...(deferred ? { "aria-disabled": true } : {})}
      {...(props.open === undefined ? {} : { "aria-expanded": props.open })}
      aria-label={props.label}
      className={[
        "zen-bar__button",
        deferred ? "zen-bar__button--deferred" : "",
        named ? "zen-bar__button--named" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      onClick={(event) => {
        event.preventDefault();
        props.onClick?.();
      }}
      size={named ? "default" : "icon"}
      type="button"
      variant={props.open === true ? "secondary" : "ghost"}
    >
      {Icon === undefined ? null : <Icon aria-hidden="true" size={16} />}
      {named ? <span aria-hidden="true">{props.label}</span> : null}
    </OctantButton>
  );
  // A key that shows its name has no tooltip saying it again: Threads named
  // itself twice, once on the key and once above it.
  return named ? (
    button
  ) : (
    <OctantTooltip label={props.label} side="top">
      {button}
    </OctantTooltip>
  );
}
