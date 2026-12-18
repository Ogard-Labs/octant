import type { ReactNode } from "react";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";

interface FirstRunOptionProps {
  readonly label: string;
  /** What the closed option holds or says, in the meta ink at the row's end. */
  readonly state?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}

/**
 * One optional answer of the last step, drawn as the Settings fold: a row of
 * its group with the chevron at its start, the title, and its state at the
 * end. A trailing chevron read as a row that opens a page, beside rows that
 * end in a button.
 *
 * Reveal only the option the person opened. Later query results and native
 * find-in-page must not pull them back after they have moved on.
 */
export function FirstRunOption({
  label,
  state,
  children,
  className,
  open,
  onOpenChange,
}: FirstRunOptionProps) {
  return (
    <OctantCollapsible
      className={["setfold first-run__optional", className].filter(Boolean).join(" ")}
      chevron="start"
      chevronSize={16}
      open={open}
      summaryClassName="setfold__head"
      summary={
        <>
          <span className="setfold__title">{label}</span>
          {state === undefined ? null : <span className="setfold__state">{state}</span>}
        </>
      }
      summaryProps={{
        onClick: (event) => {
          const section = event.currentTarget.closest("details");
          if (!section) return;
          const opening = !section.open;
          if (onOpenChange) {
            event.preventDefault();
            onOpenChange(opening);
          }
          if (opening) {
            requestAnimationFrame(() => {
              if (section.isConnected && section.open) {
                section.scrollIntoView?.({ block: "nearest" });
              }
            });
          }
        },
      }}
    >
      <div className="setfold__body">{children}</div>
    </OctantCollapsible>
  );
}
