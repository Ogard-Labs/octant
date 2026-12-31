import { createContext, use, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { OctantIconButton } from "../ui/base/OctantButton";
import { ArrowLeft } from "../ui/icons";

/**
 * The place in the bar over the open page, in the window's own top row. Null
 * until the bar is drawn; undefined where a page stands in no bar.
 */
export const SettingsPageBarPlace = createContext<HTMLElement | null | undefined>(undefined);

/**
 * Draws what a page itself puts in the bar over it: its own tabs, or the name
 * and the way back of a page inside it.
 */
export function InSettingsPageBar(props: { readonly children: ReactNode }): ReactNode {
  const place = use(SettingsPageBarPlace);
  if (place === undefined) return props.children;
  return place === null ? null : createPortal(props.children, place);
}

export interface SettingsSubPageHeadProps {
  /** Where the way back leads: "Back to Provider catalog". */
  readonly backLabel: string;
  readonly onBack: () => void;
  readonly name: string;
  readonly headingId: string;
  readonly headingRef: Ref<HTMLHeadingElement>;
  /** The header itself: it stands outside the page's own element. */
  readonly ref?: Ref<HTMLElement>;
  /** One line of state, after the name. */
  readonly state: ReactNode;
  readonly action?: ReactNode;
}

/** The head of a page opened from a row on a Settings page. */
export function SettingsSubPageHead(props: SettingsSubPageHeadProps) {
  return (
    <InSettingsPageBar>
      <header className="settings-view__header" ref={props.ref}>
        <OctantIconButton label={props.backLabel} onClick={props.onBack} type="button">
          <ArrowLeft aria-hidden="true" size={16} />
        </OctantIconButton>
        <h1 className="oct-page-title" id={props.headingId} ref={props.headingRef} tabIndex={-1}>
          {props.name}
        </h1>
        <p className="settings-view__description settings-view__description--state">
          {props.state}
        </p>
        {props.action}
      </header>
    </InSettingsPageBar>
  );
}
