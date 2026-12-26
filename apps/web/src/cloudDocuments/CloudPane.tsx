import type { ReactNode, Ref } from "react";
import { useFileDisplay } from "../privacy/displayMask";
import { PaneBar } from "../shell/PaneBar";
import { OctantIconButton } from "../ui/base/OctantButton";
import { ArrowLeft } from "../ui/icons";

export function CloudPane(props: {
  readonly title: string;
  readonly onBack: () => void;
  readonly busy?: boolean;
  /** What the whole item offers, at the bar's end. */
  readonly actions?: ReactNode;
  readonly page?: Ref<HTMLDivElement>;
  readonly children: ReactNode;
}) {
  const title = useFileDisplay().text(props.title);
  return (
    <section className="dock-document-tool cloud-document" aria-label="Cloud documents">
      <PaneBar
        lead={
          <>
            <OctantIconButton label="Back" disabled={props.busy} onClick={props.onBack}>
              <ArrowLeft size={16} aria-hidden="true" />
            </OctantIconButton>
            <h3 className="pane-bar__title" title={title}>
              {title}
            </h3>
          </>
        }
      >
        {props.actions}
      </PaneBar>
      <div className="cloud-document-body" ref={props.page}>
        {props.children}
      </div>
    </section>
  );
}
