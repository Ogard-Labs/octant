import type { ReactNode } from "react";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantCard } from "../ui/base/OctantCard";
import { X } from "../ui/icons";
import { scrollFadeRef } from "../ui/scrollFade";

/**
 * A sheet of the desk: Threads, Add and Appearance. Each opens in the one
 * place Navigator opens in too (the desk's left edge), under one head with one
 * way to close it, and its body scrolls under that head.
 */
export function ZenSheet(props: {
  /** Names the dialog where its title alone says too little. */
  readonly label?: string;
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    /* ui-boundary-exception: non-modal-panel */
    <OctantCard
      aria-label={props.label ?? props.title}
      className="zen-panel zen-sheet gap-0 p-0"
      role="dialog"
      variant="glass"
    >
      <header className="zen-sheet__head">
        <h2>{props.title}</h2>
        <OctantIconButton label="Close" onClick={props.onClose} type="button">
          <X aria-hidden="true" size={16} />
        </OctantIconButton>
      </header>
      <div className="zen-sheet__body scroll-fade" ref={scrollFadeRef}>
        {props.children}
      </div>
    </OctantCard>
  );
}
