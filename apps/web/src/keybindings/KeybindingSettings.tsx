import {
  OCTANT_KEYBINDING_ACTIONS,
  chordFromEvent,
  chordRulesFor,
  defaultChordFor,
  describeChord,
  formatChord,
  isShadowedKeybinding,
  keybindingHolder,
  parseChord,
  type OctantChord,
  type OctantKeybindingActionId,
} from "@octant/domain";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isApplePlatform, isDesktopApp } from "../platform";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantKbd } from "../ui/base/OctantKbd";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { SettingsDisclosure, SettingsOutlineRegistration } from "../settings/primitives";
import { useKeybindings, type KeybindingController } from "./useKeybindings";
import { OctantAlert } from "../ui/base/OctantAlert";

type KeybindingAction = (typeof OCTANT_KEYBINDING_ACTIONS)[number];
type KeybindingArea = KeybindingAction["area"];

const ARROW_SYMBOLS: Readonly<Record<string, string>> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

/** The chord as the keycaps read: an arrow is its arrow, not the word. */
function chordKeys(chord: OctantChord, apple: boolean): string {
  return describeChord(chord, apple).replace(
    /Arrow(?:Up|Down|Left|Right)/g,
    (name) => ARROW_SYMBOLS[name] ?? name,
  );
}

export interface KeybindingSettingsProps {
  /** Injected in tests; otherwise the app's own store. */
  readonly controller?: KeybindingController;
}

/**
 * Change which chord reaches which surface.
 *
 * Two ways in, because they answer different questions: pressing the keys is
 * how you find out whether a chord is comfortable, and the JSON is how you move
 * a set of them between machines. Both write the same document, and the list
 * always shows what is actually in effect — including a chord that two actions
 * ended up sharing, which is otherwise only discoverable by pressing it.
 */
export function KeybindingSettings(props: KeybindingSettingsProps) {
  const fallback = useKeybindings();
  const controller = props.controller ?? fallback;
  const apple = isApplePlatform();
  const [recording, setRecording] = useState<OctantKeybindingActionId>();
  const [recordError, setRecordError] = useState<string>();
  const [draft, setDraft] = useState<string>();
  const [draftError, setDraftError] = useState<string>();
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const resetAllRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();

  /**
   * A search matches the action's name or its keys, written either way: the
   * symbols the list shows (⌘⇧P) or the words the JSON uses (Mod+Shift+P).
   */
  const matches = (action: KeybindingAction): boolean => {
    if (needle === "") return true;
    if (action.label.toLowerCase().includes(needle)) return true;
    const chord = controller.keybindings.bindings.get(action.id);
    if (chord === undefined) return false;
    return [chordKeys(chord, apple), describeChord(chord, apple), formatChord(chord)].some((text) =>
      text.toLowerCase().includes(needle),
    );
  };

  const groups = OCTANT_KEYBINDING_ACTIONS.reduce<
    Array<{ readonly area: KeybindingArea; readonly actions: Array<KeybindingAction> }>
  >((result, action) => {
    if (!matches(action)) return result;
    const group = result.find((candidate) => candidate.area === action.area);
    if (group === undefined) {
      result.push({ area: action.area, actions: [action] });
    } else {
      group.actions.push(action);
    }
    return result;
  }, []);

  const recordKeyEvent = useCallback(
    (actionId: OctantKeybindingActionId, event: globalThis.KeyboardEvent) => {
      // Modifier keys arrive on their own while the chord is still being held;
      // waiting for a real key is what lets the user press Cmd then Shift then P.
      if (["Meta", "Control", "Shift", "Alt"].includes(event.key)) return;
      // Bare Tab / Shift+Tab cancels recording and lets normal focus navigation
      // move on without trapping keyboard users in the recorder button.
      if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        setRecording(undefined);
        setRecordError(undefined);
        return;
      }
      event.preventDefault();
      // While recording, the chord is being named, not used. Capturing on
      // window stops app-wide capture listeners (like Cmd+F or Escape) before
      // they fire their action mid-recording.
      event.stopPropagation();
      // Only a bare Escape cancels: a modified one is a chord the terminal's way
      // out may legitimately be recorded as.
      if (
        event.key === "Escape" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        setRecording(undefined);
        setRecordError(undefined);
        return;
      }
      const candidate = formatChord(chordFromEvent(event, apple));
      // A page's own commands may be a bare key and a terminal's may be a
      // modified Escape; every other chord must hold Mod or Alt, which
      // parseChord enforces.
      const action = OCTANT_KEYBINDING_ACTIONS.find((entry) => entry.id === actionId);
      const parsed = parseChord(candidate, action === undefined ? {} : chordRulesFor(action));
      if (parsed.status !== "ok") {
        setRecordError(parsed.reason);
        return;
      }
      controller.bind(actionId, candidate);
      setRecording(undefined);
      setRecordError(undefined);
    },
    [apple, controller],
  );

  useEffect(() => {
    if (recording === undefined) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      recordKeyEvent(recording, event);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordKeyEvent, recording]);

  const conflictingLabel = (action: KeybindingAction): string | undefined => {
    const holder = keybindingHolder(controller.keybindings, action.id);
    return OCTANT_KEYBINDING_ACTIONS.find((other) => other.id === holder)?.label;
  };

  return (
    <div className="keybinding-settings">
      <OctantInput
        aria-label="Search shortcuts"
        className="keybinding-settings__search"
        onChange={(event) => setQuery(event.currentTarget.value)}
        placeholder="Search by action or key"
        type="search"
        value={query}
      />
      {groups.length === 0 ? (
        <OctantEmpty
          detail="Search by what the shortcut does, or by its keys."
          layout="line"
          title={`No shortcut matches “${query.trim()}”.`}
        />
      ) : null}
      {groups.map((group) => {
        const headingId = `keybinding-settings-${group.area.toLowerCase()}`;
        return (
          <KeybindingGroup area={group.area} headingId={headingId} key={group.area}>
            <ul className="keybinding-settings__list">
              {group.actions.map((action) => {
                const chord = controller.keybindings.bindings.get(action.id);
                const bound = chord === undefined ? "Not set" : chordKeys(chord, apple);
                const custom =
                  chord !== undefined &&
                  formatChord(chord) !== defaultChordFor(action, apple, isDesktopApp());
                const shadowed = isShadowedKeybinding(controller.keybindings, action.id);
                const conflict = shadowed ? conflictingLabel(action) : undefined;
                return (
                  <li key={action.id}>
                    <span className="keybinding-settings__action">
                      <span>{action.label}</span>
                    </span>
                    <OctantButton
                      aria-label={`Change the chord for ${action.label}`}
                      onBlur={() => {
                        if (recording === action.id) {
                          setRecording(undefined);
                          setRecordError(undefined);
                        }
                      }}
                      onClick={() => {
                        setRecordError(undefined);
                        setRecording(recording === action.id ? undefined : action.id);
                      }}
                      size="sm"
                      variant={recording === action.id ? "secondary" : "ghost"}
                    >
                      {recording === action.id ? (
                        "Press a chord…"
                      ) : chord === undefined ? (
                        bound
                      ) : (
                        <OctantKbd form="cap">{bound}</OctantKbd>
                      )}
                    </OctantButton>
                    {custom ? (
                      <OctantButton
                        aria-label={`Reset ${action.label} to its default chord`}
                        onClick={() => controller.reset(action.id)}
                        size="sm"
                        variant="ghost"
                      >
                        Reset
                      </OctantButton>
                    ) : null}
                    {recording === action.id && recordError !== undefined ? (
                      /* ui-boundary-exception: inline-field-error */
                      <p className="keybinding-settings__warning" role="alert">
                        {recordError}
                      </p>
                    ) : null}
                    {shadowed ? (
                      <span className="keybinding-settings__warning" role="note">
                        Shares {bound} with {conflict === undefined ? "another action" : conflict}{" "}
                        and will not run.
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </KeybindingGroup>
        );
      })}
      {controller.keybindings.rejected.map((rejection) => {
        const action = OCTANT_KEYBINDING_ACTIONS.find((entry) => entry.id === rejection.actionId);
        return (
          <OctantAlert key={`${rejection.actionId}-${rejection.chord}`} tone="warning">
            {action === undefined ? "" : `${action.label} — `}
            {rejection.actionId}: {rejection.reason} Using the default instead.
          </OctantAlert>
        );
      })}
      {controller.documentError === undefined ? null : (
        <OctantAlert tone="warning">
          Saved keybindings could not be read: {controller.documentError} Every action is on its
          default.
        </OctantAlert>
      )}
      <SettingsDisclosure
        className="keybinding-settings__advanced"
        title="Edit keybindings JSON"
        variant="inline"
      >
        <div className="keybinding-settings__advanced-body">
          <label className="keybinding-settings__json">
            Keybindings JSON
            <OctantTextarea
              onChange={(event) => setDraft(event.target.value)}
              rows={8}
              value={draft ?? controller.document}
            />
          </label>
          <div className="keybinding-settings__actions">
            <OctantButton
              disabled={draft === undefined}
              onClick={() => {
                if (draft === undefined) return;
                const failure = controller.saveDocument(draft);
                setDraftError(failure);
                if (failure === undefined) setDraft(undefined);
              }}
              size="sm"
              variant="secondary"
            >
              Save JSON
            </OctantButton>
            <OctantButton
              onClick={() => setConfirmResetAll(true)}
              ref={resetAllRef}
              size="sm"
              variant="ghost"
            >
              Reset all to defaults
            </OctantButton>
          </div>
          {draftError === undefined ? null : (
            /* ui-boundary-exception: inline-field-error */
            <p role="alert">{draftError}</p>
          )}
        </div>
      </SettingsDisclosure>
      <OctantDialogPresence>
        {confirmResetAll ? (
          <OctantConfirmDialog
            cancelLabel="Keep shortcuts"
            confirmLabel="Reset all"
            destructive
            onCancel={() => setConfirmResetAll(false)}
            onConfirm={() => {
              setConfirmResetAll(false);
              controller.resetAll();
              setDraft(undefined);
              setDraftError(undefined);
            }}
            restoreFocus={resetAllRef}
            title="Reset all keybindings to defaults?"
          >
            All custom keyboard shortcuts will be cleared and returned to their defaults.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </div>
  );
}

/**
 * One area's shortcuts. Inside Settings the area joins the page's "On this
 * page" row, so a long list is one click from Terminal or Review.
 */
function KeybindingGroup(props: {
  readonly area: KeybindingArea;
  readonly headingId: string;
  readonly children: ReactNode;
}) {
  const register = useContext(SettingsOutlineRegistration);
  const element = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (register === undefined || element.current === null) return;
    return register({ id: props.headingId, title: props.area, element: element.current });
  }, [register, props.headingId, props.area]);
  return (
    <section aria-labelledby={props.headingId} className="keybinding-settings__group" ref={element}>
      <h3 className="oct-section-label" id={props.headingId}>
        {props.area}
      </h3>
      {props.children}
    </section>
  );
}
