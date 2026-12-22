import { createElement, useId, useMemo, useState, type KeyboardEvent } from "react";
import type { ProviderInstanceId, ProviderSlashCommand } from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import { readComposerArtifactCommand } from "@octant/domain/composer-artifact-command";
import {
  applySlashCommandToken,
  filterOctantCommands,
  groupOctantCommands,
  parseSlashCommandToken,
  type OctantCommand,
} from "../palette/commandModel";
import { useOctantCommands } from "../palette/CommandRegistry";
import { OctantListbox, OctantListboxOption, useOctantListbox } from "../ui/base/OctantListbox";
import { useComposerArtifactCommands } from "./artifactCommands";
import type { ComposerInputElement } from "./ComposerInput";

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
      group: "Provider commands",
      detail: [`${provider.label}'s own`, command.argumentHint, command.description]
        .filter((part) => part !== undefined && part.length > 0)
        .join(" · "),
      keywords: [command.name, provider.label],
      action: { kind: "address", reference: `/${command.name} ` },
    }));
}

/**
 * Shared `/` behavior for every composer, including first-turn drafts. `/`
 * runs Octant's commands and lists the thread's provider's own commands
 * beside them, labelled as the provider's; choosing one of those writes
 * `/name ` into the draft, which is sent to the runtime as the prompt.
 * Octant's artifact commands (`/doc`, `/sheet`, `/deck`, `/design`) write
 * theirs too, and the composer's send step reads them before anything is
 * sent (see `useArtifactCommandStep`).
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
  const commands = useMemo(
    () => [
      ...(input.threadCommands ?? []),
      ...octantCommands.filter((command) => command.action.kind === "run"),
      ...artifactCommands,
      ...providerCommandEntries(input.provider),
    ],
    [input.threadCommands, octantCommands, artifactCommands, input.provider],
  );
  const [token, setToken] = useState<ReturnType<typeof parseSlashCommandToken>>();
  const [activeIndex, setActiveIndex] = useState(0);
  // Rows stand under their group's label, each group once, in the order its
  // best match ranked; the arrow keys walk the rows in that same order.
  const groups = useMemo(
    () =>
      token === undefined ? [] : groupOctantCommands(filterOctantCommands(commands, token.query)),
    [commands, token],
  );
  const matches = useMemo(() => groups.flatMap((group) => group.commands), [groups]);
  const commandIds = useMemo(() => commands.map((command) => command.id), [commands]);
  const tokenIsCurrent =
    token !== undefined && input.draft.slice(token.start, token.end) === `/${token.query}`;
  const open = tokenIsCurrent && commands.length > 0;
  const sync = (draft: string, caret: number | null) => {
    const next = parseSlashCommandToken(draft, caret);
    if (next?.start === token?.start && next?.end === token?.end && next?.query === token?.query) {
      return;
    }
    setToken(next);
    setActiveIndex(0);
  };
  const choose = (command: OctantCommand) => {
    if (token === undefined || !tokenIsCurrent) return;
    const removed = applySlashCommandToken(input.draft, token);
    const reference = command.action.kind === "address" ? command.action.reference : "";
    const applied = {
      draft: `${removed.draft.slice(0, removed.caretIndex)}${reference}${removed.draft.slice(removed.caretIndex)}`,
      caretIndex: removed.caretIndex + reference.length,
    };
    input.onDraftChange(applied.draft, applied.caretIndex);
    setToken(undefined);
    setActiveIndex(0);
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
    onActiveIndexChange: setActiveIndex,
    onDismiss: open ? () => setToken(undefined) : undefined,
  });
  const active = open && listbox.activeIndex >= 0 ? matches[listbox.activeIndex] : undefined;
  const handleKeyDown = (event: KeyboardEvent<ComposerInputElement>): boolean =>
    listbox.handleKeyDown(event);
  return {
    active,
    activeIndex: listbox.activeIndex,
    commandIds,
    choose,
    groups,
    handleKeyDown,
    listId,
    matches,
    open,
    sync,
  };
}

export function ComposerSlashTypeahead(props: {
  readonly controller: ReturnType<typeof useComposerSlashCommands>;
}) {
  const { controller } = props;
  if (!controller.open) return null;
  const activeOptionId =
    controller.active === undefined ? undefined : `${controller.listId}-${controller.active.id}`;
  // Each group's name is its label, said once; a "/" glyph and the group's
  // name on every row repeated what the label and the trigger already say.
  const content =
    controller.matches.length === 0
      ? createElement(
          "p",
          { className: "chat-composer__command-empty", role: "status" },
          "No commands match. Leaving this as ordinary text.",
        )
      : createElement(
          OctantListbox,
          {
            activeDescendantId: activeOptionId,
            "aria-label": "Commands you can run",
            className: "chat-composer__command-list",
            id: controller.listId,
          },
          ...controller.groups.map((group) =>
            createElement(
              "div",
              {
                "aria-label": group.group,
                className: "chat-composer__command-group",
                key: group.group,
                role: "group",
              },
              createElement(
                "p",
                { "aria-hidden": true, className: "chat-composer__command-group-label" },
                group.group,
              ),
              ...group.commands.map((command) => {
                const index = controller.matches.indexOf(command);
                const active = index === controller.activeIndex;
                return createElement(
                  OctantListboxOption,
                  {
                    active,
                    className: "chat-composer__command-row",
                    id: `${controller.listId}-${command.id}`,
                    key: command.id,
                    onClick: () => controller.choose(command),
                    selected: active,
                    size: "sm",
                    variant: active ? "secondary" : "ghost",
                  },
                  createElement("span", null, command.title),
                  command.detail === undefined
                    ? null
                    : createElement(
                        "span",
                        { className: "chat-composer__command-meta" },
                        command.detail,
                      ),
                );
              }),
            ),
          ),
        );
  return createElement("div", { className: "chat-composer__command-typeahead" }, content);
}
