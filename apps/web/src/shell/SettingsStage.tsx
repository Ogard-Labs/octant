import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { DialogPresenceContext } from "../ui/base/OctantDialogPresence";
import { useDialogsOf, useTypedText } from "./settingsText";

export interface SettingsStageProps {
  readonly open: boolean;
  /** Draws Settings, asked only while it is open; `visit` counts the openings. */
  readonly children: (visit: number) => ReactNode;
}

const Covered = createContext(false);

/**
 * True where Settings stands over the caller. The threads' layer goes out of
 * sight as one; the side panel, the bottom panel and Environment's card stand
 * beside it, so each hides itself and keeps its tools and what was typed there.
 */
export function useBehindSettings(): boolean {
  return useContext(Covered);
}

/**
 * What Settings stands over. A dialog open there stood over Settings too, also
 * the one whose own link had opened it: it goes out of sight with the page it
 * belongs to, with what was typed in it, and is there again afterwards.
 */
export function BehindSettings(props: { readonly covered: boolean; readonly children: ReactNode }) {
  const dialogs = useDialogsOf(!props.covered);
  return (
    <Covered value={props.covered}>
      <DialogPresenceContext value={dialogs}>{props.children}</DialogPresenceContext>
    </Covered>
  );
}

/**
 * Settings' place in the window's stage, over the threads and beside the
 * sidebar.
 *
 * Leaving takes Settings down, so it opens again on what the host says now.
 * The exception is text the person typed and has not saved: it is kept out of
 * sight exactly as it was, with the props it last had, until they come back in
 * this window. A secret typed there is not kept. A dialog stands in the
 * document and not in here, so it is told to close with Settings and to open
 * again with it.
 */
export function SettingsStage({ open, children }: SettingsStageProps) {
  const { layerProps, leave } = useTypedText();
  const drawn = useRef<ReactNode>(null);
  const [visit, setVisit] = useState(open ? 1 : 0);
  const [stage, setStage] = useState<"open" | "kept" | "gone">(open ? "open" : "gone");
  const dialogs = useDialogsOf(open);
  if (open && stage !== "open") {
    setStage("open");
    setVisit(visit + 1);
  }
  if (open) drawn.current = children(visit);
  useLayoutEffect(() => {
    if (open) return undefined;
    if (drawn.current === null) {
      setStage("gone");
      return undefined;
    }
    setStage("kept");
    return leave(() => {
      drawn.current = null;
      setStage("gone");
    });
  }, [open, leave]);
  if (!open && stage === "gone") return null;
  return (
    <div className="settings-layer" hidden={stage === "kept"} {...layerProps}>
      <DialogPresenceContext value={dialogs}>{drawn.current}</DialogPresenceContext>
    </div>
  );
}
