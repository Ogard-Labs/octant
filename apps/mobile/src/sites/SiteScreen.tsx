import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useTheme } from "../../design-system";

export interface SiteScreenProps {
  /** Android's Back, or Escape on a keyboard. */
  readonly onLeave: () => void;
  readonly children: ReactNode;
}

const SCREEN: CSSProperties = {
  boxSizing: "border-box",
  position: "fixed",
  inset: 0,
  width: "100%",
  height: "100%",
  maxWidth: "none",
  maxHeight: "none",
  margin: 0,
  padding: 0,
  border: 0,
};

/**
 * The web build's sheets are dialogs, which a browser draws over everything
 * that is not one, so the site's screen is a dialog too.
 */
export function SiteScreen(props: SiteScreenProps) {
  const { colors } = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element === null || element.open) return;
    if (typeof element.showModal === "function") element.showModal();
    else element.setAttribute("open", "");
  }, []);
  return (
    <dialog
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        props.onLeave();
      }}
      ref={dialog}
      style={{ ...SCREEN, background: colors.canvas }}
    >
      <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
        {props.children}
      </div>
    </dialog>
  );
}
