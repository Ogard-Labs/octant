import type { ReactNode } from "react";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import type { IconComponent } from "../ui/icons";

interface FirstRunOptionProps {
  readonly icon: IconComponent;
  readonly label: string;
  readonly children: ReactNode;
  readonly className?: string;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}

/** Reveal only the option the person opened. Later query results and native
 * find-in-page must not pull them back after they have moved on. */
export function FirstRunOption({
  icon: Icon,
  label,
  children,
  className,
  open,
  onOpenChange,
}: FirstRunOptionProps) {
  return (
    <OctantCollapsible
      className={["first-run__optional", className].filter(Boolean).join(" ")}
      chevron="end"
      open={open}
      summary={
        <>
          <Icon aria-hidden="true" size={16} />
          <span>{label}</span>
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
      {children}
    </OctantCollapsible>
  );
}
