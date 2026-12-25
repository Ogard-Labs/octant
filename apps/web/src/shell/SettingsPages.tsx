import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { DialogPresenceContext } from "../ui/base/OctantDialogPresence";
import { useDialogsOf, useTypedText } from "./settingsText";

/**
 * The page of Settings in front. Another one left with text nobody saved stays
 * out of sight exactly as it was until the person comes back to it; every other
 * page is taken down as it is left, and drawn again on what the host says then.
 */
export function SettingsPages(props: { readonly page: string; readonly children: ReactNode }) {
  const { page, children } = props;
  const drawn = useRef(new Map<string, ReactNode>());
  drawn.current.set(page, children);
  const [front, setFront] = useState(page);
  const [behind, setBehind] = useState<ReadonlyArray<string>>([]);
  if (front !== page) {
    setFront(page);
    setBehind([...behind.filter((other) => other !== page), front]);
  }
  return [...behind.filter((other) => other !== page), page].map((key) => (
    <SettingsPage
      key={key}
      onLeft={() => {
        drawn.current.delete(key);
        setBehind((current) => current.filter((other) => other !== key));
      }}
      shown={key === page}
    >
      {drawn.current.get(key)}
    </SettingsPage>
  ));
}

function SettingsPage(props: {
  readonly shown: boolean;
  /** Told that the person went to another page and nothing here is unsaved. */
  readonly onLeft: () => void;
  readonly children: ReactNode;
}) {
  const { shown, onLeft } = props;
  const { layer, onInputCapture, unsavedOnLeaving } = useTypedText();
  const dialogs = useDialogsOf(useContext(DialogPresenceContext).open && shown);
  const wasShown = useRef(shown);
  useLayoutEffect(() => {
    const left = wasShown.current && !shown;
    wasShown.current = shown;
    if (left && !unsavedOnLeaving()) onLeft();
  }, [shown, unsavedOnLeaving, onLeft]);
  return (
    <div
      className="settings-view__one-page"
      hidden={!shown}
      onInputCapture={onInputCapture}
      ref={layer}
    >
      <DialogPresenceContext value={dialogs}>{props.children}</DialogPresenceContext>
    </div>
  );
}
