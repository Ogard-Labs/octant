import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ComposerThreadAction } from "./ComposerAttachButton";

/**
 * What a composer offers in its + menu besides attachments: everything that is
 * not where the thread runs, its model or its access (the thread's info, an
 * image, web research, the computer a tool works on). The control that owns
 * the panel, dialog or setting registers the action, so the action and what it
 * opens stay in one component while the menu lists them.
 */
type Register = (key: string, action: ComposerThreadAction | undefined) => void;

// Two contexts: the controls that register never re-render when the list does.
const RegisterContext = createContext<Register | undefined>(undefined);
const ActionsContext = createContext<ReadonlyArray<ComposerThreadAction>>([]);

export function ComposerMenuActionProvider(props: {
  /** False while the + menu is not drawn (a held thread): controls keep their own button. */
  readonly offered: boolean;
  readonly children: ReactNode;
}) {
  const [entries, setEntries] = useState<ReadonlyMap<string, ComposerThreadAction>>(new Map());
  const register = useCallback((key: string, action: ComposerThreadAction | undefined) => {
    setEntries((current) => {
      const existing = current.get(key);
      if (action === undefined && existing === undefined) return current;
      if (
        action !== undefined &&
        existing !== undefined &&
        existing.label === action.label &&
        existing.description === action.description &&
        existing.disabled === action.disabled &&
        existing.showing === action.showing &&
        existing.choices === action.choices &&
        existing.onSelect === action.onSelect
      ) {
        return current;
      }
      const next = new Map(current);
      if (action === undefined) next.delete(key);
      else next.set(key, action);
      return next;
    });
  }, []);
  const actions = useMemo(() => [...entries.values()], [entries]);
  return (
    <RegisterContext.Provider value={props.offered ? register : undefined}>
      <ActionsContext.Provider value={actions}>{props.children}</ActionsContext.Provider>
    </RegisterContext.Provider>
  );
}

/** The actions registered by the composer's controls, in the order they registered. */
export function useComposerMenuActions(): ReadonlyArray<ComposerThreadAction> {
  return useContext(ActionsContext);
}

/**
 * Offers `action` in the + menu while this component is mounted. Pass
 * `undefined` to withdraw it. Where no composer provides a menu the action is
 * simply not offered, so the caller keeps its own control.
 */
export function useRegisterComposerMenuAction(
  key: string,
  action: ComposerThreadAction | undefined,
): boolean {
  const register = useContext(RegisterContext);
  // The latest select wins without re-registering on every render.
  const onSelect = useRef(action?.onSelect);
  onSelect.current = action?.onSelect;
  const label = action?.label;
  const description = action?.description;
  const disabled = action?.disabled;
  const about = action?.about;
  const showing = action?.showing;
  const destructive = action?.destructive;
  const icon = useRef(action?.icon);
  icon.current = action?.icon;
  const offered = label !== undefined;
  const stable = useCallback(() => onSelect.current?.(), []);
  // The list is taken by what it says, since a caller builds it on every render.
  const choose = useRef(action?.choices?.onChange);
  choose.current = action?.choices?.onChange;
  const listed = action?.choices;
  const listedKey =
    listed === undefined ? undefined : JSON.stringify([listed.value, listed.options]);
  const choices = useMemo(
    () =>
      listed === undefined
        ? undefined
        : { ...listed, onChange: (value: string) => choose.current?.(value) },
    [listedKey],
  );
  useEffect(() => {
    if (register === undefined) return;
    register(
      key,
      label === undefined
        ? undefined
        : {
            label,
            about,
            ...(description === undefined ? {} : { description }),
            ...(destructive === undefined ? {} : { destructive }),
            ...(disabled === undefined ? {} : { disabled }),
            ...(showing === undefined ? {} : { showing }),
            ...(choices === undefined ? {} : { choices }),
            ...(icon.current === undefined ? {} : { icon: icon.current }),
            onSelect: stable,
          },
    );
  }, [register, key, label, description, about, destructive, disabled, showing, choices, stable]);
  // Withdrawn only with its control: taken out and put back on each change, a
  // row went last in the menu as soon as the person wrote something.
  useEffect(
    () => (register === undefined ? undefined : () => register(key, undefined)),
    [register, key],
  );
  return register !== undefined && offered;
}
