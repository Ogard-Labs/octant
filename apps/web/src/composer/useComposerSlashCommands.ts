import { createElement, useId, useMemo, useState, type KeyboardEvent } from "react";
import type { ProviderInstanceId, ProviderSlashCommand } from "@octant/contracts";
import { describeChord, type PickerGroup } from "@octant/domain";
import { readComposerArtifactCommand } from "@octant/domain/composer-artifact-command";
import {
  applySlashCommandToken,
  filterOctantCommands,
  groupOctantCommands,
  parseSlashCommandToken,
  type OctantCommand,
} from "../palette/commandModel";
import { useKeybindings } from "../keybindings/useKeybindings";
import { commandIcon } from "../palette/commandIcon";
import { keybindingActionForCommand } from "../palette/commandKeybinding";
import { useOctantCommands } from "../palette/CommandRegistry";
import { isApplePlatform } from "../platform";
import { OctantKbd } from "../ui/base/OctantKbd";
import { OctantListbox, OctantListboxOption, useOctantListbox } from "../ui/base/OctantListbox";
import { useComposerArtifactCommands } from "./artifactCommands";
import type { ComposerInputElement } from "./ComposerInput";
import { commandListRef } from "./commandListRef";
import { useSavedNotes } from "../todos/savedNotes";
import { PROMPTS_AT_REST, savedPromptCommands, spacedReference } from "./savedPromptCommands";

/** The provider's own slash commands a composer lists beside Octant's. */
export interface ComposerProviderCommands {
  /** The provider's name, so each row says whose command it is. */
  readonly label: string;
  readonly commands: ReadonlyArray<ProviderSlashCommand>;
}

/**
 * The selected provider's own commands, as its picker group carries them.
 * Every mode lists and runs them, Chat and Plan included; the thread's level
 * decides on the host what a command may then do.
 */
export function composerProviderCommands(
  groups: ReadonlyArray<PickerGroup> | undefined,
  instanceId: ProviderInstanceId | undefined,
): ComposerProviderCommands | undefined {
  if (instanceId === undefined) return undefined;
  const group = groups?.find((candidate) => String(candidate.instance.id) === String(instanceId));
  const commands = group?.providerCommands;
  if (group === undefined || commands === undefined || commands.length === 0) return undefined;
  return { label: group.driverLabel, commands };
}

/**
 * The provider's own commands as `/` menu rows, each writing `/name ` into the
 * draft. One a leading `/doc`, `/sheet`, `/deck` or `/design` would name is
 * left out: Octant reads those words as its own command, so the provider's
 * could never run.
 */
export function providerCommandEntries(
  provider: ComposerProviderCommands | undefined,
): ReadonlyArray<OctantCommand> {
  if (provider === undefined) return [];
  return provider.commands
    .filter((command) => readComposerArtifactCommand(`/${command.name}`) === undefined)
    .map((command) => ({
      id: `provider-command:${command.name}`,
      title: `/${command.name}`,
      rankedTitle: command.name,
      group: "Provider commands",
      detail: [`${provider.label}'s own`, command.argumentHint, command.description]
        .filter((part) => part !== undefined && part.length > 0)
        .join(" · "),
      keywords: [command.name, provider.label],
      action: { kind: "address", reference: `/${command.name} ` },
    }));
}

/** The window's commands that act on the thread in front, by id. */
const THIS_THREAD = /^thread:(?:front:|reply-detail)/;
/**
 * The ones a bare `/` leaves to a query: one row per snooze time or reply
 * level pushed everything else out of the list.
 */
const THREAD_DETAIL = /^thread:(?:front:(?:snooze|auto-settle)|reply-detail:)/;

/**
 * What the `/` list offers. The thread's own commands stand first, then
 * Octant's artifact commands and the provider's own; a bare `/` shows those
 * alone, because a list of every page and thread buried them. What goes
 * somewhere else (pages, threads, Projects, Settings, tools) joins once the
 * query names it. Where a composer has none of the first three, a bare `/`
 * lists what there is. The person's saved prompts stand last at rest, the most
 * recently changed ones, and rank with the rest once a query names one.
 * `promptsLast` keeps them last under a query too, for prompts that arrived
 * while the list was open: the rows already in it then stay in their order.
 */
export function slashCommandRows(
  sources: {
    readonly thread: ReadonlyArray<OctantCommand>;
    readonly window: ReadonlyArray<OctantCommand>;
    readonly artifacts: ReadonlyArray<OctantCommand>;
    readonly provider: ReadonlyArray<OctantCommand>;
    readonly prompts: ReadonlyArray<OctantCommand>;
  },
  query: string,
  promptsLast = false,
): ReturnType<typeof groupOctantCommands> {
  const window = sources.window.filter((command) => command.action.kind === "run");
  const thread = [...sources.thread, ...window.filter(({ id }) => THIS_THREAD.test(id))].map(
    (command): OctantCommand => ({ ...command, group: "This thread" }),
  );
  const own = [...sources.artifacts, ...sources.provider];
  const elsewhere = window.filter(({ id }) => !THIS_THREAD.test(id));
  const atRest = [...thread.filter(({ id }) => !THREAD_DETAIL.test(id)), ...own];
  if (query === "") {
    return groupOctantCommands([
      ...(atRest.length > 0 ? atRest : filterOctantCommands(elsewhere, query)),
      ...sources.prompts.slice(0, PROMPTS_AT_REST),
    ]);
  }
  return groupOctantCommands(
    promptsLast
      ? [
          ...filterOctantCommands([...thread, ...own, ...elsewhere], query),
          ...filterOctantCommands(sources.prompts, query),
        ]
      : filterOctantCommands([...thread, ...own, ...sources.prompts, ...elsewhere], query),
  );
}

/**
 * Shared `/` behavior for every composer, including first-turn drafts. `/`
 * runs Octant's commands and lists the thread's provider's own commands
 * beside them, labelled as the provider's; choosing one of those writes
 * `/name ` into the draft, which is sent to the runtime as the prompt.
 * Octant's artifact commands (`/doc`, `/sheet`, `/deck`, `/design`) write
 * theirs too, and the composer's send step reads them before anything is
 * sent (see `useArtifactCommandStep`). A saved prompt writes its whole text;
 * the window's list of them is read while a `/` list is open, and the list
 * never waits for it.
 * Skills, plugin servers, and connectors are picked with `@` (see
 * `useComposerAtMenu`).
 */
export function useComposerSlashCommands(input: {
  readonly threadCommands?: ReadonlyArray<OctantCommand>;
  readonly draft: string;
  readonly onDraftChange: (draft: string, caret?: number) => void;
  readonly textarea?: () => ComposerInputElement | null;
  readonly provider?: ComposerProviderCommands | undefined;
}) {
  const listId = useId();
  const octantCommands = useOctantCommands();
  const artifactCommands = useComposerArtifactCommands();
  const [token, setToken] = useState<ReturnType<typeof parseSlashCommandToken>>();
  const tokenIsCurrent =
    token !== undefined && input.draft.slice(token.start, token.end) === `/${token.query}`;
  const notes = useSavedNotes(tokenIsCurrent)?.read;
  const savedNotes = notes === undefined || notes.status === "loading" ? undefined : notes.view;
  const prompts = savedPromptCommands(savedNotes);
  const sources = useMemo(
    () => ({
      thread: input.threadCommands ?? [],
      window: octantCommands,
      artifacts: artifactCommands,
      provider: providerCommandEntries(input.provider),
      prompts,
    }),
    [input.threadCommands, octantCommands, artifactCommands, input.provider, prompts],
  );
  const offered = useMemo(() => slashCommandRows(sources, "").length > 0, [sources]);
  const [highlightedId, setHighlightedId] = useState<string>();
  // The words after `/` were typed before the prompts were here.
  const [promptsLate, setPromptsLate] = useState(false);
  // Rows stand under their group's label, each group once, in the order its
  // best match ranked; the arrow keys walk the rows in that same order.
  const groups = useMemo(
    () => (token === undefined ? [] : slashCommandRows(sources, token.query, promptsLate)),
    [sources, token, promptsLate],
  );
  const matches = useMemo(() => groups.flatMap((group) => group.commands), [groups]);
  const open = tokenIsCurrent && offered;
  // Kept on the chosen command, not on its place: rows can arrive around it.
  const activeIndex = Math.max(
    0,
    matches.findIndex(({ id }) => id === highlightedId),
  );
  const sync = (draft: string, caret: number | null) => {
    const next = parseSlashCommandToken(draft, caret);
    if (next?.start === token?.start && next?.end === token?.end && next?.query === token?.query) {
      return;
    }
    setToken(next);
    setPromptsLate(savedNotes === undefined);
    setHighlightedId(undefined);
  };
  const choose = (command: OctantCommand) => {
    if (token === undefined || !tokenIsCurrent) return;
    const removed = applySlashCommandToken(input.draft, token);
    const after = removed.draft.slice(removed.caretIndex);
    const reference =
      command.action.kind === "address" ? spacedReference(command.action.reference, after) : "";
    const applied = {
      draft: `${removed.draft.slice(0, removed.caretIndex)}${reference}${after}`,
      caretIndex: removed.caretIndex + reference.length,
    };
    input.onDraftChange(applied.draft, applied.caretIndex);
    setToken(undefined);
    setHighlightedId(undefined);
    queueMicrotask(() => {
      const textarea = input.textarea?.();
      if (textarea?.isConnected !== true) return;
      textarea.focus();
      textarea.setSelectionRange(applied.caretIndex, applied.caretIndex);
    });
    if (command.action.kind === "run") command.action.run();
  };
  const listbox = useOctantListbox({
    activeIndex,
    allowHomeEnd: false,
    allowTabActivate: true,
    count: open ? matches.length : 0,
    disabled: !open,
    onActivate: (index) => {
      const command = matches[index];
      if (command !== undefined) choose(command);
    },
    onActiveIndexChange: (index) => setHighlightedId(matches[index]?.id),
    onDismiss: open ? () => setToken(undefined) : undefined,
  });
  const active = open && listbox.activeIndex >= 0 ? matches[listbox.activeIndex] : undefined;
  const handleKeyDown = (event: KeyboardEvent<ComposerInputElement>): boolean =>
    listbox.handleKeyDown(event);
  return {
    active,
    activeIndex: listbox.activeIndex,
    choose,
    groups,
    handleKeyDown,
    listId,
    matches,
    /** Whether `/` lists anything in this composer. */
    offered,
    open,
    sync,
  };
}

export function ComposerSlashTypeahead(props: {
  readonly controller: ReturnType<typeof useComposerSlashCommands>;
}) {
  const { controller } = props;
  const { keybindings } = useKeybindings();
  if (!controller.open) return null;
  const apple = isApplePlatform();
  const activeOptionId =
    controller.active === undefined ? undefined : `${controller.listId}-${controller.active.id}`;
  // Each group's name is its label, said once; a "/" glyph and the group's
  // name on every row repeated what the label and the trigger already say.
  const content =
    controller.matches.length === 0
      ? createElement(
          "p",
          { className: "folderless-composer__command-empty", role: "status" },
          "No commands match. Leaving this as ordinary text.",
        )
      : createElement(
          OctantListbox,
          {
            activeDescendantId: activeOptionId,
            "aria-label": "Commands you can run",
            className: "folderless-composer__command-list scroll-fade",
            ref: commandListRef,
            id: controller.listId,
          },
          ...controller.groups.map((group) =>
            createElement(
              "div",
              {
                "aria-label": group.group,
                className: "folderless-composer__command-group",
                key: group.group,
                role: "group",
              },
              createElement(
                "p",
                { "aria-hidden": true, className: "folderless-composer__command-group-label" },
                group.group,
              ),
              ...group.commands.map((command) => {
                const index = controller.matches.indexOf(command);
                const active = index === controller.activeIndex;
                const Icon = commandIcon(command);
                const actionId = keybindingActionForCommand(command.id);
                const chord =
                  actionId === undefined ? undefined : keybindings.bindings.get(actionId);
                return createElement(
                  OctantListboxOption,
                  {
                    active,
                    className: "folderless-composer__command-row",
                    ...(command.preview === undefined ? {} : { "data-saved-text": "" }),
                    id: `${controller.listId}-${command.id}`,
                    key: command.id,
                    onClick: () => controller.choose(command),
                    selected: active,
                    size: "sm",
                    variant: active ? "secondary" : "ghost",
                  },
                  // The four columns stand on every row, empty or not, so the
                  // names, what they do and the keys each share an edge.
                  createElement(
                    "span",
                    { "aria-hidden": true, className: "folderless-composer__command-icon" },
                    Icon === undefined ? null : createElement(Icon, { size: 16 }),
                  ),
                  createElement(
                    "span",
                    { className: "folderless-composer__command-title" },
                    command.title,
                  ),
                  createElement(
                    "span",
                    { className: "folderless-composer__command-meta" },
                    command.detail ?? command.preview,
                  ),
                  chord === undefined
                    ? null
                    : createElement(OctantKbd, {
                        form: "bare",
                        children: describeChord(chord, apple),
                      }),
                );
              }),
            ),
          ),
        );
  return createElement("div", { className: "folderless-composer__command-typeahead" }, content);
}
