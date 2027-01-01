import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Search } from "../ui/icons";
import { describeChord } from "@octant/domain";
import { ASK_PRESENTATION } from "@octant/theme/status-presentation";
import { isApplePlatform } from "../platform";
import { useKeybindings } from "../keybindings/useKeybindings";
import { StatusGlyph } from "../ui/StatusGlyph";
import { ProjectMark } from "../projects/ProjectMark";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantEnterKey, OctantKbd } from "../ui/base/OctantKbd";
import {
  OctantListbox,
  OctantListboxInput,
  OctantListboxOption,
  useOctantListbox,
} from "../ui/base/OctantListbox";
import { scrollFadeRef } from "../ui/scrollFade";
import { commandIcon } from "./commandIcon";
import { keybindingActionForCommand } from "./commandKeybinding";
import { useNeedsYou, useOctantCommands, usePaletteThreads } from "./CommandRegistry";
import { filterOctantCommands, groupOctantCommands, type OctantCommand } from "./commandModel";
import { buildNeedsYouCommands } from "./needsYouCommands";
import {
  MESSAGE_SEARCH_ID,
  messageSearchRow,
  openingCommands,
  searchableCommands,
  withoutWaitingThreads,
} from "./paletteRows";

const RESULTS_ID = "command-palette-results";
/** What the field finds, said by its placeholder and to assistive technology. */
const SEARCH_LABEL = "Search threads, Projects and commands";
const NO_MATCH = "Nothing matches.";

function optionId(index: number): string {
  return `command-palette-option-${index}`;
}

/**
 * The palette itself, which `CommandPalette` loads and opens on its chord.
 *
 * It runs the same host-derived commands the `/` composer affordance offers,
 * plus shell navigation. Only `run` commands appear: an `address` command
 * writes a reference into a composer draft, and the palette has no draft to
 * write into, so offering one here would be exactly the dead entry this surface
 * must not show.
 *
 * An empty search opens on the person's own work: the threads waiting for
 * them, the five they were last in, the acts on the one in front, then the
 * places. Each word typed searches every command and every listed thread.
 *
 * Keyboard operation is the whole contract. The combobox keeps focus while
 * Up/Down/Home/End move an active option, Enter runs it, and Escape dismisses;
 * the dialog traps focus while open and returns it to the element that was
 * focused when the chord fired. The active row is marked by `aria-selected` and
 * `aria-activedescendant` for assistive technology, and by a fill *and* a
 * visible `Enter` affordance on screen, so its state never rests on colour.
 */
export function CommandPaletteDialog(props: {
  readonly onClose: () => void;
  readonly restoreFocus: RefObject<HTMLElement | null>;
  /** The search typed before the field had the keyboard, given up once. */
  readonly takeTypedAhead: () => string;
}) {
  const registryCommands = useOctantCommands();
  const commands = useMemo(
    () => registryCommands.filter((command) => command.action.kind === "run"),
    [registryCommands],
  );
  const needsYou = useNeedsYou();
  const threads = usePaletteThreads();
  // Read once, as it opens: a row that changed its words or its place while
  // the person was reading the list would move under the pointer.
  const [opened] = useState(() => {
    const read = threads?.read() ?? [];
    return {
      at: Date.now(),
      threads: threads === undefined ? undefined : { ...threads, read: () => read },
    };
  });
  const { keybindings } = useKeybindings();
  const apple = isApplePlatform();
  const inputRef = useRef<HTMLInputElement>(null);
  const { onClose, takeTypedAhead } = props;
  const [query, setQuery] = useState("");
  // The dialog's own focus comes a frame later, and every key until the field
  // has the keyboard is held for it.
  useEffect(() => inputRef.current?.focus(), []);

  const waitingCommands = useMemo(
    () => (needsYou === undefined ? [] : buildNeedsYouCommands({ ...needsYou, nowMs: Date.now() })),
    [needsYou],
  );

  // One order for everything. Grouping is the palette's affordance — a query
  // that matches a Project and a thread says so — but it reorders the ranked
  // results, so the grouped order is flattened and *that* is what the arrow
  // keys move through and what Enter runs. Indexing the ranked list instead
  // would run a different command than the row drawn as active.
  const { groups, results, indexOfCommand } = useMemo(() => {
    const nextGroups = groupOctantCommands(
      query.trim() === ""
        ? openingCommands(waitingCommands, commands, opened.threads, opened.at)
        : [
            ...filterOctantCommands(
              [
                ...waitingCommands,
                ...withoutWaitingThreads(
                  searchableCommands(commands, opened.threads, opened.at),
                  waitingCommands,
                ),
              ],
              query,
            ),
            ...messageSearchRow(commands, query),
          ],
    );
    const nextResults = nextGroups.flatMap((group) => group.commands);
    return {
      groups: nextGroups,
      results: nextResults,
      indexOfCommand: new Map(nextResults.map((command, index) => [command.id, index])),
    };
  }, [commands, opened, query, waitingCommands]);

  function run(command: OctantCommand | undefined): void {
    if (command === undefined || command.action.kind !== "run") return;
    onClose();
    command.action.run();
  }

  const listbox = useOctantListbox({
    count: results.length,
    onActivate: (index) => run(results[index]),
  });
  const active = listbox.activeIndex;
  const activeCommandIdRef = useRef<string | undefined>(undefined);

  function clearSearch(): void {
    setQuery("");
    listbox.setActiveIndex(0);
    inputRef.current?.focus();
  }

  // The one row left offers to look in the messages: nothing itself matched.
  const onlyMessages = results.length === 1 && results[0]?.id === MESSAGE_SEARCH_ID;
  const previousListRef = useRef({ query, results });
  const lastPointerPositionRef = useRef<
    { readonly x: number; readonly y: number; readonly target: EventTarget } | undefined
  >(undefined);
  const statusMessage =
    results.length === 0
      ? query.trim() === ""
        ? ""
        : NO_MATCH
      : onlyMessages
        ? `${NO_MATCH} ${results[0]?.title ?? ""}.`
        : `${String(results.length)} ${query.trim() === "" ? "" : "matching "}${
            results.length === 1 ? "result" : "results"
          }.`;

  const resetActiveIndexRef = useRef(listbox.setActiveIndex);
  resetActiveIndexRef.current = listbox.setActiveIndex;
  // Preserve the command the person moved to when async Needs you items prepend
  // above it after the palette has already opened. One still on the first row
  // stays on the first row, so Enter runs what stands at the top. A new search
  // starts over on its best match, one typed before the field had the keyboard
  // included.
  useEffect(() => {
    const previous = previousListRef.current;
    previousListRef.current = { query, results };
    if (previous.results !== results && previous.query === query) {
      const previousId = activeCommandIdRef.current;
      if (previousId !== undefined && previousId !== previous.results[0]?.id) {
        const movedIndex = indexOfCommand.get(previousId);
        if (movedIndex !== undefined && movedIndex !== active) {
          resetActiveIndexRef.current(movedIndex);
          return;
        }
      }
    }
    activeCommandIdRef.current = results[active]?.id;
  }, [active, indexOfCommand, query, results]);

  return (
    <OctantDialog
      className="command-palette"
      initialFocus={inputRef}
      label="Command palette"
      onClose={onClose}
      open
      popupId="command-palette-dialog"
      restoreFocus={props.restoreFocus}
    >
      <div className="command-palette__field">
        <Search aria-hidden="true" size={16} />
        <OctantListboxInput
          activeDescendantId={active >= 0 ? optionId(active) : undefined}
          aria-label={SEARCH_LABEL}
          autoComplete="off"
          controlsId={results.length > 0 ? RESULTS_ID : undefined}
          expanded={results.length > 0}
          onChange={(event) => {
            setQuery(event.target.value);
            listbox.setActiveIndex(0);
          }}
          onFocus={() => {
            const typed = takeTypedAhead();
            if (typed !== "") setQuery(typed);
          }}
          onKeyDown={(event) => listbox.handleKeyDown(event)}
          placeholder={SEARCH_LABEL}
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
              outside the list, which holds options only. The offer to search
              the messages stands under it. */}
      {results.length === 0 || onlyMessages ? (
        <p className="command-palette__empty">
          {query.trim() === "" ? (
            "Type to search."
          ) : (
            <>
              {NO_MATCH}{" "}
              <OctantButton onClick={clearSearch} type="button" variant="link">
                Clear search
              </OctantButton>
            </>
          )}
        </p>
      ) : null}
      {results.length === 0 ? null : (
        <OctantListbox
          activeDescendantId={active >= 0 ? optionId(active) : undefined}
          aria-label="Command results"
          className="command-palette__results scroll-fade"
          id={RESULTS_ID}
          ref={scrollFadeRef}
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
                    data-whole-detail={command.wholeDetail}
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
                    <span
                      aria-hidden="true"
                      className="command-palette__result-icon"
                      data-tone={command.asks === undefined ? undefined : "held"}
                    >
                      {command.mark !== undefined ? (
                        <ProjectMark
                          name={command.mark.name}
                          projectId={command.mark.projectId}
                          size={16}
                        />
                      ) : command.asks !== undefined ? (
                        <StatusGlyph glyph={ASK_PRESENTATION[command.asks].glyph} size={16} />
                      ) : Icon === undefined ? null : (
                        <Icon size={16} />
                      )}
                    </span>
                    {/* What a command does stands under its name, in grey, as a
                          described menu row: at the row's end, beside the keys,
                          a sentence and a category word read as a third column. */}
                    <span className="command-palette__result-copy">
                      <span className="command-palette__result-title">{command.title}</span>
                      {command.detail === undefined ? null : (
                        <span className="command-palette__result-detail">{command.detail}</span>
                      )}
                    </span>
                    {command.age === undefined ? null : (
                      <span className="command-palette__age">{command.age}</span>
                    )}
                    {shortcut === undefined ? null : (
                      <OctantKbd className="command-palette__shortcut">{shortcut}</OctantKbd>
                    )}
                    <span
                      aria-hidden={index !== active}
                      className="command-palette__result-hint"
                      data-visible={index === active}
                    >
                      <OctantEnterKey />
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
  );
}
