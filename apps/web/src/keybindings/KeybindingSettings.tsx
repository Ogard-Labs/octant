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
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { isApplePlatform, isDesktopApp } from "../platform";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantKbd } from "../ui/base/OctantKbd";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import {
  SettingRow,
  SettingsEmptyRow,
  SettingsFold,
  SettingsSection,
} from "../settings/primitives";
import { useKeybindings, type KeybindingController } from "./useKeybindings";
import { OctantAlert } from "../ui/base/OctantAlert";
import "../theme/theme-transfer.css";
import "./keybinding-settings.css";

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
  /** A Settings search or deep link landed on the shortcuts. */
  readonly focused?: boolean;
  /** A Settings search or deep link landed on the JSON. */
  readonly jsonFocused?: boolean;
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

  // Every area keeps its section while a search runs, so the page's "On this
  // page" row keeps its links: an area with no match is hidden, not removed,
  // and following its link clears the search. Removing it emptied the row and
  // left a blank band where the links had been.
  const groups = OCTANT_KEYBINDING_ACTIONS.reduce<
    Array<{ readonly area: KeybindingArea; readonly actions: Array<KeybindingAction> }>
  >((result, action) => {
    const group = result.find((candidate) => candidate.area === action.area);
    if (!matches(action)) {
      if (group === undefined) result.push({ area: action.area, actions: [] });
      return result;
    }
    if (group === undefined) {
      result.push({ area: action.area, actions: [action] });
    } else {
      group.actions.push(action);
    }
    return result;
  }, []);
  const nothingMatches = groups.every((group) => group.actions.length === 0);
  const jsonErrorId = useId();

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

  // One grey group per area, each a Settings section with the area as its
  // heading, so each joins the page's "On this page" chips; the list was one
  // card about 3,000px tall. The search leads them as the first group's row.
  return (
    <>
      <div className="settings-card-section settings-card-section--open">
        <div className="setgroup">
          <SettingRow
            description="Click a shortcut, then press the new keys."
            more="Changes apply at once."
            focused={props.focused === true}
            label="Shortcuts"
            scope="app"
            settingId="keybindings"
          >
            <OctantInput
              aria-label="Search shortcuts"
              className="keybinding-settings__search"
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder="Search by action or key"
              type="search"
              value={query}
            />
          </SettingRow>
          {nothingMatches ? (
            <SettingsEmptyRow>
              No shortcuts match.{" "}
              <OctantButton onClick={() => setQuery("")} type="button" variant="link">
                Clear search
              </OctantButton>
            </SettingsEmptyRow>
          ) : null}
        </div>
      </div>
      {groups.map((group) => {
        const headingId = `keybinding-settings-${group.area.toLowerCase()}`;
        return (
          <FilteredArea
            hidden={group.actions.length === 0}
            key={group.area}
            onReveal={() => setQuery("")}
          >
            <SettingsSection id={headingId} title={group.area}>
              <ul className="setgroup keybinding-settings__list">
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
                          <span className="keybinding-settings__unset">{bound}</span>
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
            </SettingsSection>
          </FilteredArea>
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
      <SettingsSection id="keybinding-settings-file" title="Keybindings file">
        <div className="setgroup">
          <SettingsFold defaultOpen={props.jsonFocused === true} title="Edit keybindings JSON">
            {/* The one JSON block of Settings, as Appearance's theme file draws
                it: the label over a monospace field, its error line under the
                field, and the answers ending on the content edge. */}
            <div className="settings-view__theme-transfer">
              <SettingRow
                focused={props.jsonFocused === true}
                label="Keybindings JSON"
                scope="app"
                settingId="keybindings.json"
              >
                <OctantTextarea
                  aria-describedby={draftError === undefined ? undefined : jsonErrorId}
                  aria-invalid={draftError === undefined ? undefined : true}
                  aria-label="Keybindings JSON"
                  className="textarea settings-view__textarea"
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setDraftError(undefined);
                  }}
                  value={draft ?? controller.document}
                />
                {draftError === undefined ? null : (
                  <OctantFieldError id={jsonErrorId}>{draftError}</OctantFieldError>
                )}
              </SettingRow>
              <div className="settings-view__actions">
                <OctantButton
                  onClick={() => setConfirmResetAll(true)}
                  ref={resetAllRef}
                  size="sm"
                  variant="ghost"
                >
                  Reset all to defaults
                </OctantButton>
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
              </div>
            </div>
          </SettingsFold>
        </div>
      </SettingsSection>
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
    </>
  );
}

/**
 * An area the search filtered out: hidden, but still a section the page's
 * "On this page" row links to. Following that link opens it the way it opens
 * a folded section, by the reveal event, and the area answers by clearing the
 * search so the link lands on the whole list.
 */
function FilteredArea(props: {
  readonly hidden: boolean;
  readonly onReveal: () => void;
  readonly children: ReactNode;
}) {
  const element = useRef<HTMLDivElement>(null);
  const { hidden, onReveal } = props;
  useEffect(() => {
    const area = element.current;
    if (!hidden || area === null) return;
    area.addEventListener(SETTINGS_REVEAL_EVENT, onReveal);
    return () => area.removeEventListener(SETTINGS_REVEAL_EVENT, onReveal);
  }, [hidden, onReveal]);
  return (
    <div
      className="keybinding-settings__area"
      data-settings-fold={hidden ? "closed" : undefined}
      hidden={hidden}
      ref={element}
    >
      {props.children}
    </div>
  );
}

/** The event `revealSettingsAncestors` sends to a closed section on a link's way in. */
const SETTINGS_REVEAL_EVENT = "settings-reveal";
