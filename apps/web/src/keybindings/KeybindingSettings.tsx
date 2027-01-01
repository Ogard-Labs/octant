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
  type OctantKeybindingActionId,
} from "@octant/domain";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { offerUndo } from "../app/threadRestUndoStore";
import { isApplePlatform, isDesktopApp } from "../platform";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantKbd } from "../ui/base/OctantKbd";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import {
  SETTINGS_REVEAL_EVENT,
  SettingRow,
  SettingsEmptyRow,
  SettingsFold,
  SettingsSection,
} from "../settings/primitives";
import { useKeybindings, type KeybindingController } from "./useKeybindings";
import { OctantAlert } from "../ui/base/OctantAlert";
import "../settings/settings-json-block.css";
import "./keybinding-settings.css";

type KeybindingAction = (typeof OCTANT_KEYBINDING_ACTIONS)[number];
type KeybindingArea = KeybindingAction["area"];

type ThreadJumpId = Extract<OctantKeybindingActionId, `thread-jump-${number}`>;

/**
 * Open thread 1 to 9 are nine actions and one choice: the keys held with the
 * number. They are one row, and recording it binds all nine.
 */
const THREAD_JUMPS: ReadonlyArray<ThreadJumpId> = [
  "thread-jump-1",
  "thread-jump-2",
  "thread-jump-3",
  "thread-jump-4",
  "thread-jump-5",
  "thread-jump-6",
  "thread-jump-7",
  "thread-jump-8",
  "thread-jump-9",
];
const THREAD_JUMP_IDS: ReadonlySet<string> = new Set(THREAD_JUMPS);

interface ShortcutRow {
  /** The row's key, and the first of the actions it stands for. */
  readonly id: OctantKeybindingActionId;
  readonly label: string;
  readonly area: KeybindingArea;
  readonly actions: ReadonlyArray<KeybindingAction>;
}

/** The page's sections, from the whole window to the smaller parts of it. */
const AREAS: ReadonlyArray<KeybindingArea> = [
  "App",
  "Threads",
  "Composer",
  "Files",
  "Review",
  "Terminal",
];

/**
 * The order the rows are read in. The table's own order decides which of two
 * actions keeps a shared chord, so it grows at its end and tells a reader
 * nothing: these group what belongs together, and any other row follows.
 */
const READING_ORDER: ReadonlyArray<OctantKeybindingActionId> = [
  "command-palette",
  "home",
  "open-navigator",
  "new-todo",
  "context-usage",
  "toggle-sidebar",
  "toggle-side-panel",
  "zen-mode",
  "zen-next-space",
  "zen-previous-space",
  "new-thread",
  "new-coordinator",
  "thread-search",
  "next-waiting-thread",
  "thread-next",
  "thread-previous",
  "thread-jump-1",
  "reply-detail-cycle",
  "thread-stop",
  "terminal-toggle",
  "terminal-new",
  "terminal-close",
  "terminal-split-right",
  "terminal-split-down",
  "terminal-cycle-next",
  "terminal-cycle-previous",
  "terminal-find",
];

/** What a part of the app is, on the first row that names it. */
const HINTS: Readonly<Partial<Record<OctantKeybindingActionId, string>>> = {
  "open-navigator": "Navigator is the assistant you ask about all your work.",
  "zen-mode": "Zen shows several threads side by side on one full screen.",
  "zen-next-space": "A Zen space is one set of threads and widgets you arranged there.",
  "new-coordinator": "A coordinator splits a Project's work into threads and follows them.",
};

function readingPlace(row: ShortcutRow): number {
  const place = READING_ORDER.indexOf(row.id);
  return place === -1 ? READING_ORDER.length : place;
}

/** One row per action, with the nine numbered thread jumps drawn as one. */
const SHORTCUT_ROWS: ReadonlyArray<ShortcutRow> = OCTANT_KEYBINDING_ACTIONS.flatMap(
  (action): ReadonlyArray<ShortcutRow> => {
    if (!THREAD_JUMP_IDS.has(action.id)) {
      return [{ id: action.id, label: action.label, area: action.area, actions: [action] }];
    }
    if (action.id !== THREAD_JUMPS[0]) return [];
    return [
      {
        id: action.id,
        label: "Open thread 1 to 9",
        area: action.area,
        actions: OCTANT_KEYBINDING_ACTIONS.filter((entry) => THREAD_JUMP_IDS.has(entry.id)),
      },
    ];
  },
).toSorted((left, right) => readingPlace(left) - readingPlace(right));

type ShortcutFilter = "all" | "changed" | "not-set";

/** What a row shows now: its keys, whether they are the person's own, and what stops them. */
interface ShortcutReading {
  /** `undefined` while no action of the row has a chord. */
  readonly keys: string | undefined;
  readonly custom: boolean;
  /** Every way to write the row's keys, for the search. */
  readonly written: ReadonlyArray<string>;
}

function readRow(row: ShortcutRow, controller: KeybindingController, apple: boolean) {
  const chords = row.actions.flatMap((action) => {
    const chord = controller.keybindings.bindings.get(action.id);
    return chord === undefined ? [] : [{ action, chord }];
  });
  // A cleared shortcut is the person's own choice too.
  const custom = row.actions.some((action) => {
    const chord = controller.keybindings.bindings.get(action.id);
    const own = chord === undefined ? undefined : formatChord(chord);
    return own !== defaultChordFor(action, apple, isDesktopApp());
  });
  const first = chords[0];
  const last = chords.at(-1);
  let keys: string | undefined;
  if (first !== undefined && last !== undefined) {
    const held = `${String(first.chord.mod)}${String(first.chord.alt)}${String(first.chord.shift)}`;
    // Nine numbers under the same keys read as one range; anything else was
    // written by hand in the JSON, action by action.
    const range =
      chords.length === row.actions.length &&
      chords.every(
        ({ chord }, index) =>
          `${String(chord.mod)}${String(chord.alt)}${String(chord.shift)}` === held &&
          chord.key === String(index + 1),
      );
    keys =
      row.actions.length === 1
        ? describeChord(first.chord, apple)
        : range
          ? `${describeChord(first.chord, apple)} to ${describeChord(last.chord, apple)}`
          : "Set one by one";
  }
  const reading: ShortcutReading = {
    keys,
    custom,
    written: chords.flatMap(({ chord }) => [describeChord(chord, apple), formatChord(chord)]),
  };
  return reading;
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
 * Change which shortcut reaches which surface.
 *
 * Two ways in, because they answer different questions: pressing the keys is
 * how you find out whether a shortcut is comfortable, and the JSON is how you
 * move a set of them between machines. Both write the same document, and the list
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
  // The window holds the whole document, so a reset is taken back, not asked about.
  const resetAll = () => {
    const before = controller.document;
    controller.resetAll();
    setDraft(undefined);
    setDraftError(undefined);
    if (before === "" || controller.documentError !== undefined) return;
    offerUndo({
      title: "Shortcuts reset",
      detail: "Every shortcut is back on its default.",
      undo: () => void controller.saveDocument(before),
    });
  };
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ShortcutFilter>("all");
  const needle = query.trim().toLowerCase();
  const showAll = () => {
    setQuery("");
    setFilter("all");
  };

  /**
   * A search matches the action's name or its keys, written either way: the
   * symbols the list shows (⌘⇧P) or the words the JSON uses (Mod+Shift+P).
   */
  const matches = (row: ShortcutRow, reading: ShortcutReading): boolean => {
    if (filter === "changed" && !reading.custom) return false;
    if (filter === "not-set" && reading.keys !== undefined) return false;
    if (needle === "") return true;
    if ([row, ...row.actions].some((named) => named.label.toLowerCase().includes(needle))) {
      return true;
    }
    return reading.written.some((text) => text.toLowerCase().includes(needle));
  };

  // Every area keeps its section while a search runs, so the page's "On this
  // page" row keeps its links: an area with no match is hidden, not removed,
  // and following its link clears the search. Removing it emptied the row and
  // left a blank band where the links had been.
  const groups = AREAS.map((area) => ({
    area,
    rows: SHORTCUT_ROWS.filter((row) => row.area === area)
      .map((row) => ({ row, reading: readRow(row, controller, apple) }))
      .filter(({ row, reading }) => matches(row, reading)),
  }));
  const nothingMatches = groups.every((group) => group.rows.length === 0);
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
      // The delete key alone takes the shortcut away; with another key held it
      // is a chord like any other.
      if (
        (event.key === "Backspace" || event.key === "Delete") &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        if (THREAD_JUMP_IDS.has(actionId)) {
          controller.bindAll(new Map(THREAD_JUMPS.map((id) => [id, ""])));
        } else {
          controller.bind(actionId, "");
        }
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
      if (THREAD_JUMP_IDS.has(actionId)) {
        if (!/^[1-9]$/.test(parsed.chord.key)) {
          setRecordError("Hold your keys and press a number from 1 to 9.");
          return;
        }
        controller.bindAll(
          new Map(
            THREAD_JUMPS.map((id, index) => [
              id,
              formatChord({ ...parsed.chord, key: String(index + 1) }),
            ]),
          ),
        );
      } else {
        controller.bind(actionId, candidate);
      }
      setRecording(undefined);
      setRecordError(undefined);
    },
    [apple, controller],
  );

  useEffect(() => {
    if (recording === undefined) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      // Left running when the person went to a thread, it would take every key.
      if (document.querySelector(".settings-layer[hidden]") !== null) setRecording(undefined);
      else recordKeyEvent(recording, event);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordKeyEvent, recording]);

  /** The first of the row's keys an earlier action already holds, and which action that is. */
  const conflictOf = (row: ShortcutRow): string | undefined => {
    const action = row.actions.find((entry) =>
      isShadowedKeybinding(controller.keybindings, entry.id),
    );
    const chord = action === undefined ? undefined : controller.keybindings.bindings.get(action.id);
    if (action === undefined || chord === undefined) return undefined;
    const holder = keybindingHolder(controller.keybindings, action.id);
    const label = OCTANT_KEYBINDING_ACTIONS.find((other) => other.id === holder)?.label;
    return `Shares ${describeChord(chord, apple)} with ${label ?? "another action"} and will not run.`;
  };

  /** The actions that will not run because this row holds their keys. */
  const blockedBy = (row: ShortcutRow): string | undefined => {
    const own = new Set<string>(row.actions.map((entry) => entry.id));
    const blocked = OCTANT_KEYBINDING_ACTIONS.filter((other) => {
      const holder = keybindingHolder(controller.keybindings, other.id);
      return holder !== undefined && own.has(holder) && !own.has(other.id);
    }).map((other) => other.label);
    if (blocked.length === 0) return undefined;
    return `${blocked.join(" and ")} ${blocked.length === 1 ? "uses" : "use"} these keys too and will not run.`;
  };

  // One section per area with the area as its heading, so each joins the
  // page's "On this page" chips; the list was one card about 3,000px tall. The
  // search, the filter and Reset all lead them in the first row.
  return (
    <>
      <div className="settings-card-section settings-card-section--open">
        <div className="setgroup">
          <SettingRow
            description="Click a shortcut and press the new keys, or press Delete to clear it."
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
            <OctantToggleGroup<ShortcutFilter>
              aria-label="Which shortcuts to show"
              onValueChange={(value) => {
                const next = value[0];
                if (next !== undefined) setFilter(next);
              }}
              value={[filter]}
            >
              <OctantToggleGroupItem value="all">All</OctantToggleGroupItem>
              <OctantToggleGroupItem value="changed">Changed</OctantToggleGroupItem>
              <OctantToggleGroupItem value="not-set">Not set</OctantToggleGroupItem>
            </OctantToggleGroup>
            <OctantButton
              aria-label="Reset all to defaults"
              disabled={controller.document === ""}
              onClick={resetAll}
              size="sm"
              type="button"
              variant="secondary"
            >
              Reset all
            </OctantButton>
          </SettingRow>
          {nothingMatches ? (
            <SettingsEmptyRow
              action={
                <OctantButton onClick={showAll} size="sm" type="button" variant="secondary">
                  Show all
                </OctantButton>
              }
            >
              {needle !== ""
                ? "No shortcuts match."
                : filter === "changed"
                  ? "Every shortcut is on its default."
                  : "Every action has a shortcut."}
            </SettingsEmptyRow>
          ) : null}
        </div>
      </div>
      {groups.map((group) => {
        const headingId = `keybinding-settings-${group.area.toLowerCase()}`;
        return (
          <FilteredArea hidden={group.rows.length === 0} key={group.area} onReveal={showAll}>
            <SettingsSection id={headingId} title={group.area}>
              <ul className="setgroup keybinding-settings__list">
                {group.rows.map(({ row, reading }) => {
                  const conflict = conflictOf(row) ?? blockedBy(row);
                  return (
                    <li key={row.id}>
                      <span className="keybinding-settings__action">
                        <span>{row.label}</span>
                        {HINTS[row.id] === undefined ? null : (
                          <span className="setrow-hint">{HINTS[row.id]}</span>
                        )}
                      </span>
                      <OctantButton
                        aria-label={`Change the shortcut for ${row.label}`}
                        onBlur={() => {
                          if (recording === row.id) {
                            setRecording(undefined);
                            setRecordError(undefined);
                          }
                        }}
                        onClick={() => {
                          setRecordError(undefined);
                          setRecording(recording === row.id ? undefined : row.id);
                        }}
                        size="sm"
                        variant={recording === row.id ? "secondary" : "ghost"}
                      >
                        {recording === row.id ? (
                          "Press the keys, Delete to clear or Esc to cancel"
                        ) : reading.keys === undefined ? (
                          <span className="keybinding-settings__unset">Not set</span>
                        ) : (
                          <OctantKbd className="keybinding-settings__keys" form="cap" tone="strong">
                            {reading.keys}
                          </OctantKbd>
                        )}
                      </OctantButton>
                      {reading.custom ? (
                        <OctantButton
                          aria-label={`Reset ${row.label} to its default shortcut`}
                          onClick={() => controller.reset(...row.actions.map((entry) => entry.id))}
                          size="sm"
                          variant="ghost"
                        >
                          Reset
                        </OctantButton>
                      ) : null}
                      {recording === row.id && recordError !== undefined ? (
                        /* ui-boundary-exception: inline-field-error */
                        <p className="keybinding-settings__warning" role="alert">
                          {recordError}
                        </p>
                      ) : null}
                      {conflict === undefined ? null : (
                        <span className="keybinding-settings__warning" role="note">
                          {conflict}
                        </span>
                      )}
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
            {action === undefined ? "" : `${action.label}, `}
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
            <div className="settings-json-block">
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
                  disabled={draft === undefined || draft === controller.document}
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
