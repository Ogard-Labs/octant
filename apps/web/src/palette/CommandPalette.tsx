import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "../ui/icons";
import {
  describeChord,
  matchKeybinding,
  resolveKeybindings,
  type OctantKeybindings,
} from "@octant/domain";
import { isApplePlatform } from "../platform";
import { useKeybindings } from "../keybindings/useKeybindings";
import { ProjectNamed } from "../projects/ProjectMark";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantKbd } from "../ui/base/OctantKbd";
import {
  OctantListbox,
  OctantListboxInput,
  OctantListboxOption,
  useOctantListbox,
} from "../ui/base/OctantListbox";
import { commandIcon } from "./commandIcon";
import { keybindingActionForCommand } from "./commandKeybinding";
import { useNeedsYou, useOctantCommands } from "./CommandRegistry";
import { filterOctantCommands, groupOctantCommands, type OctantCommand } from "./commandModel";
import { buildNeedsYouCommands } from "./needsYouCommands";

const RESULTS_ID = "command-palette-results";

function optionId(index: number): string {
  return `command-palette-option-${index}`;
}

/**
 * Report whether a keyboard event is the palette chord.
 *
 * The chord is whatever the user has bound `command-palette` to, defaulting to
 * `Cmd+K` on Apple hardware and `Ctrl+K` elsewhere. On macOS — the shipping
 * target — `Ctrl+K` is Cocoa's "delete to end of line" in every text field, and
 * the handler that asks this question cancels the event, so `Mod` never stands
 * for Control there.
 */
export function isCommandPaletteEvent(
  event: globalThis.KeyboardEvent,
  keybindings: OctantKeybindings = resolveKeybindings({}, isApplePlatform()),
): boolean {
  return matchKeybinding(keybindings, event, isApplePlatform()) === "command-palette";
}

/**
 * The global command palette (`Cmd/Ctrl+K`).
 *
 * It runs the same host-derived commands the `/` composer affordance offers,
 * plus shell navigation. Only `run` commands appear: an `address` command
 * writes a reference into a composer draft, and the palette has no draft to
 * write into, so offering one here would be exactly the dead entry this surface
 * must not show.
 *
 * Keyboard operation is the whole contract. The combobox keeps focus while
 * Up/Down/Home/End move an active option, Enter runs it, and Escape dismisses;
 * the dialog traps focus while open and returns it to the element that was
 * focused when the chord fired. When the host can list what is waiting on the
 * person, a Needs you group comes first and the list is read again each time
 * the palette opens. The active row is marked by `aria-selected` and
 * `aria-activedescendant` for assistive technology, and by a fill *and* a
 * visible `Enter` affordance on screen, so its state never rests on colour.
 */
export function CommandPalette() {
  const registryCommands = useOctantCommands();
  const commands = useMemo(
    () => registryCommands.filter((command) => command.action.kind === "run"),
    [registryCommands],
  );
  const needsYou = useNeedsYou();
  const refreshNeedsYou = useRef(needsYou?.refresh);
  refreshNeedsYou.current = needsYou?.refresh;
  const { keybindings } = useKeybindings();
  const apple = isApplePlatform();
  const inputRef = useRef<HTMLInputElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const available = commands.length > 0;

  useEffect(() => {
    if (!available) return;
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing) return;
      if (!isCommandPaletteEvent(event, keybindings)) return;
      event.preventDefault();
      if (open) {
        setOpen(false);
        return;
      }
      restoreFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setQuery("");
      setOpen(true);
      refreshNeedsYou.current?.();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [available, keybindings, open]);

  const waitingCommands = useMemo(
    () =>
      !open || needsYou === undefined
        ? []
        : buildNeedsYouCommands({ ...needsYou, nowMs: Date.now() }),
    [needsYou, open],
  );

  // One order for everything. Grouping is the palette's affordance — a query
  // that matches a Project and a thread says so — but it reorders the ranked
  // results, so the grouped order is flattened and *that* is what the arrow
  // keys move through and what Enter runs. Indexing the ranked list instead
  // would run a different command than the row drawn as active.
  const { groups, results, indexOfCommand } = useMemo(() => {
    if (!open) {
      return {
        groups: [],
        results: [],
        indexOfCommand: new Map<string, number>(),
      };
    }
    const nextGroups = groupOctantCommands(
      filterOctantCommands([...waitingCommands, ...commands], query),
    );
    const nextResults = nextGroups.flatMap((group) => group.commands);
    return {
      groups: nextGroups,
      results: nextResults,
      indexOfCommand: new Map(nextResults.map((command, index) => [command.id, index])),
    };
  }, [commands, open, query, waitingCommands]);

  function close(): void {
    setOpen(false);
  }

  function run(command: OctantCommand | undefined): void {
    if (command === undefined || command.action.kind !== "run") return;
    setOpen(false);
    command.action.run();
  }

  const listbox = useOctantListbox({
    count: results.length,
    onActivate: (index) => run(results[index]),
  });
  const active = listbox.activeIndex;
  const activeCommandIdRef = useRef<string | undefined>(undefined);

  function clearSearch(): void {
    activeCommandIdRef.current = undefined;
    setQuery("");
    listbox.setActiveIndex(0);
    inputRef.current?.focus();
  }

  const previousResultsRef = useRef(results);
  const lastPointerPositionRef = useRef<
    { readonly x: number; readonly y: number; readonly target: EventTarget } | undefined
  >(undefined);
  const statusMessage =
    results.length === 0
      ? "No commands match."
      : `${results.length} matching command${results.length === 1 ? "" : "s"}.`;

  const resetActiveIndexRef = useRef(listbox.setActiveIndex);
  resetActiveIndexRef.current = listbox.setActiveIndex;
  useEffect(() => {
    if (open) {
      activeCommandIdRef.current = undefined;
      lastPointerPositionRef.current = undefined;
      resetActiveIndexRef.current(0);
    }
  }, [open]);

  // Preserve the user's highlighted command when async Needs you items prepend
  // above it after the palette has already opened.
  useEffect(() => {
    if (!open) {
      previousResultsRef.current = results;
      activeCommandIdRef.current = undefined;
      return;
    }
    const resultsChanged = previousResultsRef.current !== results;
    previousResultsRef.current = results;
    if (resultsChanged) {
      const previousId = activeCommandIdRef.current;
      if (previousId !== undefined) {
        const movedIndex = indexOfCommand.get(previousId);
        if (movedIndex !== undefined && movedIndex !== active) {
          resetActiveIndexRef.current(movedIndex);
          return;
        }
      }
    }
    activeCommandIdRef.current = results[active]?.id;
  }, [active, indexOfCommand, open, results]);

  return (
    <OctantDialogPresence>
      {open ? (
        <OctantDialog
          className="command-palette"
          initialFocus={inputRef}
          label="Command palette"
          onClose={close}
          open
          popupId="command-palette-dialog"
          restoreFocus={restoreFocusRef}
        >
          <div className="command-palette__field">
            <Search aria-hidden="true" size={16} />
            <OctantListboxInput
              activeDescendantId={active >= 0 ? optionId(active) : undefined}
              aria-label="Search commands"
              autoComplete="off"
              controlsId={results.length > 0 ? RESULTS_ID : undefined}
              expanded={results.length > 0}
              onChange={(event) => {
                activeCommandIdRef.current = undefined;
                setQuery(event.target.value);
                listbox.setActiveIndex(0);
              }}
              onKeyDown={(event) => listbox.handleKeyDown(event)}
              placeholder="Search commands"
              ref={inputRef}
              value={query}
            />
          </div>
          <p
            aria-atomic="true"
            aria-live="polite"
            className="command-palette__status sr-only"
            role="status"
          >
            {statusMessage}
          </p>
          {/* The one line a search with no match draws, where the rows were;
              outside the list, which holds options only. */}
          {results.length === 0 ? (
            <p className="command-palette__empty">
              No commands match.{" "}
              <OctantButton onClick={clearSearch} type="button" variant="link">
                Clear search
              </OctantButton>
            </p>
          ) : (
            <OctantListbox
              activeDescendantId={active >= 0 ? optionId(active) : undefined}
              aria-label="Command results"
              className="command-palette__results"
              id={RESULTS_ID}
            >
              {groups.map((group) => (
                <div
                  aria-label={group.group}
                  className="command-palette__group"
                  key={group.group}
                  role="group"
                >
                  <p aria-hidden="true" className="command-palette__group-label">
                    {group.group}
                  </p>
                  {group.commands.map((command) => {
                    const index = indexOfCommand.get(command.id) ?? -1;
                    const actionId = keybindingActionForCommand(command.id);
                    const chord =
                      actionId === undefined ? undefined : keybindings.bindings.get(actionId);
                    const shortcut = chord === undefined ? undefined : describeChord(chord, apple);
                    const Icon = commandIcon(command);
                    return (
                      <OctantListboxOption
                        as="div"
                        className="command-palette__result"
                        data-active={index === active}
                        id={optionId(index)}
                        key={command.id}
                        onClick={() => run(command)}
                        onMouseMove={(event) => {
                          const previous = lastPointerPositionRef.current;
                          if (
                            previous !== undefined &&
                            previous.x === event.clientX &&
                            previous.y === event.clientY &&
                            (event.clientX !== 0 ||
                              event.clientY !== 0 ||
                              event.currentTarget === previous.target)
                          ) {
                            return;
                          }
                          lastPointerPositionRef.current = {
                            x: event.clientX,
                            y: event.clientY,
                            target: event.currentTarget,
                          };
                          listbox.setActiveIndex(index);
                        }}
                        selected={index === active}
                      >
                        <span aria-hidden="true" className="command-palette__result-icon">
                          {Icon === undefined ? null : <Icon size={16} />}
                        </span>
                        {/* What a command does stands under its name, in grey, as a
                          described menu row: at the row's end, beside the keys,
                          a sentence and a category word read as a third column. */}
                        <span className="command-palette__result-copy">
                          <span className="command-palette__result-title">{command.title}</span>
                          {command.detail === undefined ? null : (
                            <span className="command-palette__result-detail">
                              <ProjectNamed name={command.detail} projectId={command.projectId} />
                            </span>
                          )}
                        </span>
                        {shortcut === undefined ? null : (
                          <OctantKbd className="command-palette__shortcut">{shortcut}</OctantKbd>
                        )}
                        <span
                          aria-hidden={index !== active}
                          className="command-palette__result-hint"
                          data-visible={index === active}
                        >
                          <OctantKbd>Enter</OctantKbd>
                        </span>
                      </OctantListboxOption>
                    );
                  })}
                </div>
              ))}
            </OctantListbox>
          )}
          <footer className="command-palette__footer">
            {/* Keys a person can use, not where the commands come from: "Commands
                from this computer." told a person nothing they could act on. */}
            {results.length === 0 ? (
              <span />
            ) : (
              <span aria-hidden="true" className="command-palette__close-hint">
                <OctantKbd>↑</OctantKbd>
                <OctantKbd>↓</OctantKbd>
                <span>Move</span>
              </span>
            )}
            <span aria-hidden="true" className="command-palette__close-hint">
              <OctantKbd>Esc</OctantKbd>
              <span>Close</span>
            </span>
          </footer>
        </OctantDialog>
      ) : null}
    </OctantDialogPresence>
  );
}
