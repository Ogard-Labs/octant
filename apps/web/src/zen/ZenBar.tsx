import type { IconComponent } from "../ui/icons";
import {
  ChevronDown,
  ChevronUp,
  LogOut,
  MessagesSquare,
  Palette,
  Plus,
  Sparkles,
} from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";

export interface ZenBarProps {
  readonly collapsed: boolean;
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
 * already on it, how it looks, and the Navigator. They sit in one glass dock;
 * a row of words was the loudest thing on a calm surface, so at most three
 * keys are glyphs alone. Every key keeps its name for assistive technology,
 * and a key that is a glyph alone says it in a tooltip too.
 */
export function ZenBar(props: ZenBarProps) {
  if (props.collapsed) {
    return (
      <div className="zen-pill window-no-drag" role="group" aria-label="Zen pill">
        <BarControl icon={ChevronUp} label="Show Navigator bar" onClick={props.onExpand} />
        <BarControl icon={LogOut} label="Exit Zen" onClick={props.onExit} showLabel />
      </div>
    );
  }

  return (
    <div className="zen-bar window-no-drag" role="toolbar" aria-label="Navigator Bar">
      {/* The empty desk's sentence names Threads and Add, and the way out is
          never a glyph to decode, so those three carry their names; the
          other three stay glyphs with tooltips. */}
      <BarControl
        deferrable
        icon={MessagesSquare}
        label="Threads"
        onClick={props.onOpenThreads}
        showLabel
      />
      <BarControl deferrable icon={Plus} label="Add" onClick={props.onOpenAdd} showLabel />
      <BarControl deferrable icon={Sparkles} label="Navigator" onClick={props.onOpenNavigator} />
      <BarControl deferrable icon={Palette} label="Appearance" onClick={props.onOpenAppearance} />
      <span className="zen-bar-sep" aria-hidden="true" />
      <BarControl icon={ChevronDown} label="Hide Navigator bar" onClick={props.onHide} />
      <BarControl icon={LogOut} label="Exit Zen" onClick={props.onExit} showLabel />
    </div>
  );
}

/**
 * A destination with no handler here is shown but refuses, rather than
 * disappearing: the bar keeps its shape whichever surface hosts it.
 */
function BarControl(props: {
  readonly icon: IconComponent;
  readonly label: string;
  readonly onClick?: (() => void) | undefined;
  readonly deferrable?: boolean;
  /** Shows the name beside the glyph, for a control a sentence elsewhere names. */
  readonly showLabel?: boolean;
}) {
  const Icon = props.icon;
  const named = props.showLabel === true;
  const deferred = props.deferrable === true && props.onClick === undefined;
  const button = (
    <OctantButton
      {...(deferred ? { "aria-disabled": true } : {})}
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
      size={named ? "sm" : "icon"}
      type="button"
      variant="ghost"
    >
      <Icon aria-hidden="true" size={16} />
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
