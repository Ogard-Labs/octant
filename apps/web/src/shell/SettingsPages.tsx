import {
  useContext,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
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
  /** Told once the person went to another page and nothing here is unsaved. */
  readonly onLeft: () => void;
  readonly children: ReactNode;
}) {
  const { shown } = props;
  const { layerProps, leave } = useTypedText();
  const onLeft = useEffectEvent(props.onLeft);
  const dialogs = useDialogsOf(useContext(DialogPresenceContext).open && shown);
  const [hidden, setHidden] = useState(false);
  useLayoutEffect(() => {
    // Keep the field focusable until leave has blurred it, then hide before paint.
    setHidden(!shown);
    return shown ? undefined : leave(() => onLeft());
  }, [shown, leave]);
  return (
    <div className="settings-view__one-page" hidden={!shown && hidden} {...layerProps}>
      <DialogPresenceContext value={dialogs}>{props.children}</DialogPresenceContext>
    </div>
  );
}
