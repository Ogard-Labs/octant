import { OctantKbd } from "../ui/base/OctantKbd";
import { Check } from "../ui/icons";

/**
 * The number that picks an option. Only the first nine options have one, since
 * only 1–9 pick. It is a hint for the eye: the option is already named and
 * reachable, so assistive technology skips it.
 */
export function OptionKey(props: { readonly index: number }) {
  if (props.index > 8) return null;
  return (
    <OctantKbd className="octant-tooltip__key" decorative>
      {props.index + 1}
    </OctantKbd>
  );
}

/**
 * What leads an option of which one is chosen: the number that picks it, which
 * fills with the accent once it is. Past nine there is no number to press, so
 * the option leads with a radio's mark.
 */
export function OptionMark(props: { readonly index: number }) {
  return props.index > 8 ? (
    <span aria-hidden="true" className="questionnaire__mark" />
  ) : (
    <span aria-hidden="true" className="questionnaire__number">
      {props.index + 1}
    </span>
  );
}

/** The tick at the end of the option that is chosen; hidden on the others. */
export function OptionCheck() {
  return <Check aria-hidden="true" className="questionnaire__check" size={16} />;
}
