import type { ReactNode } from "react";
import {
  ArrowUp,
  File,
  Globe,
  Monitor,
  Palette,
  Plug,
  Plus,
  ReviewDiff,
  Shield,
  Terminal,
} from "../ui/icons";
import type { GuidedTourPictureId } from "./guidedTourSteps";

/**
 * A small picture of a feature, drawn as the interface draws it: the box with
 * a request in it, a Project with its threads, a tool beside a thread. Its
 * viewBox is the size it is shown at, so its lines stand on whole pixels. It is
 * decoration, so it is hidden from assistive technology; the step's title and
 * body carry the meaning. Colour comes from the stylesheet's classes, so it
 * follows the theme.
 */
export function GuidedTourPicture(props: { readonly id: GuidedTourPictureId }) {
  return (
    <svg
      aria-hidden="true"
      className="guided-tour__picture-art"
      focusable="false"
      viewBox="0 0 312 136"
    >
      {PICTURES[props.id]}
    </svg>
  );
}

const PICTURES: Record<GuidedTourPictureId, ReactNode> = {
  compose: (
    <>
      <rect className="gt-card" height="86" rx="16" width="263" x="24.5" y="25.5" />
      <text className="gt-text gt-text--request" x="40" y="54">
        Round the order total once
      </text>
      <Plus className="gt-icon" x={38} y={83} />
      <rect className="gt-mark" height="12" rx="3" width="12" x="68" y="85" />
      <text className="gt-text gt-quiet" x="86" y="95">
        Storefront
      </text>
      <Shield className="gt-icon" x={158} y={83} />
      <text className="gt-text gt-quiet" x="180" y="95">
        Ask first
      </text>
      <circle className="gt-accent" cx="266" cy="91" r="12" />
      <ArrowUp className="gt-on-accent" x={258} y={83} />
    </>
  ),
  // Two of the list's rows, and the one at work under its heading at the foot, as the step says.
  threads: (
    <>
      <rect className="gt-card" height="140" rx="12" width="223" x="44.5" y="-6.5" />
      <rect className="gt-mark gt-mark--other" height="12" rx="3" width="12" x="62" y="8" />
      <text className="gt-text gt-quiet" x="80" y="18">
        Handbook
      </text>
      <text className="gt-text gt-quiet" textAnchor="end" x="253" y="18">
        4m
      </text>
      <text className="gt-text" x="62" y="37">
        Plan the release notes
      </text>
      <Monitor className="gt-icon" x={60} y={44} />
      <text className="gt-text gt-quiet" x="80" y="56">
        This computer
      </text>
      <path className="gt-divider" d="M45 69.5h222" />
      <text className="gt-text gt-quiet" x="62" y="87">
        Working
      </text>
      <text className="gt-text gt-quiet" textAnchor="end" x="253" y="87">
        1
      </text>
      <rect className="gt-mark" height="12" rx="3" width="12" x="62" y="96" />
      <text className="gt-text gt-quiet" x="80" y="106">
        Storefront
      </text>
      <path className="gt-working" d="M247 96.5a5.5 5.5 0 1 0 5.5 5.5" />
      <text className="gt-text" x="62" y="125">
        Round the order total
      </text>
    </>
  ),
  tools: (
    <>
      <rect className="gt-card" height="130" rx="12" width="271" x="20.5" y="18.5" />
      <path className="gt-divider" d="M140.5 19v117M141 47.5h150" />
      <rect className="gt-bubble" height="24" rx="8" width="76" x="54" y="34" />
      <rect className="gt-line" height="4" rx="2" width="54" x="65" y="44" />
      <rect className="gt-line" height="4" rx="2" width="92" x="34" y="74" />
      <rect className="gt-line" height="4" rx="2" width="80" x="34" y="86" />
      <rect className="gt-line" height="4" rx="2" width="58" x="34" y="98" />
      <rect className="gt-selected" height="22" rx="6" width="26" x="148" y="22" />
      <ReviewDiff className="gt-icon gt-icon--on" x={153} y={25} />
      <File className="gt-icon" x={185} y={25} />
      <Globe className="gt-icon" x={217} y={25} />
      <Terminal className="gt-icon" x={249} y={25} />
      <rect className="gt-line" height="4" rx="2" width="96" x="156" y="62" />
      <rect className="gt-removed" height="18" width="150" x="141" y="74" />
      <rect className="gt-removed-line" height="4" rx="2" width="82" x="156" y="81" />
      <rect className="gt-added" height="18" width="150" x="141" y="92" />
      <rect className="gt-added-line" height="4" rx="2" width="104" x="156" y="99" />
      <rect className="gt-line" height="4" rx="2" width="66" x="156" y="120" />
    </>
  ),
  settings: (
    <>
      <rect className="gt-card" height="140" rx="12" width="239" x="36.5" y="18.5" />
      <Palette className="gt-icon" x={50} y={31} />
      <text className="gt-text" x="76" y="43">
        Appearance
      </text>
      <rect className="gt-swatch-light" height="17" rx="5" width="21" x="219.5" y="30.5" />
      <rect className="gt-swatch-dark" height="17" rx="5" width="21" x="244.5" y="30.5" />
      <path className="gt-divider" d="M50 60.5h212M50 100.5h212" />
      <Plug className="gt-icon" x={50} y={72} />
      <text className="gt-text" x="76" y="84">
        Providers
      </text>
      <text className="gt-text gt-quiet" textAnchor="end" x="262" y="84">
        2 ready
      </text>
      <Shield className="gt-icon" x={50} y={112} />
      <text className="gt-text" x="76" y="124">
        Permissions
      </text>
      <text className="gt-text gt-quiet" textAnchor="end" x="262" y="124">
        Ask first
      </text>
    </>
  ),
};
