import {
  createElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { ProviderInstanceId, ProviderMention, ProviderSlashCommand } from "@octant/contracts";
import { describeChord, type PickerGroup } from "@octant/domain";
import { insertAtMentionText } from "@octant/domain/agent-mentions";
import { readComposerArtifactCommand } from "@octant/domain/composer-artifact-command";
import {
  applySlashCommandToken,
  filterOctantCommands,
  filterSkillCommands,
  groupOctantCommands,
  parseSkillMentionToken,
  parseSlashCommandToken,
  type OctantCommand,
  type SlashCommandToken,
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
import { providerMentionReference, type ComposerProviderMentions } from "./useComposerAtMenu";
import {
  SERVER_THREAD_UNAVAILABLE_ROW,
  type ServerConnectorReach,
} from "../folderless/useServerConnectorReach";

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
 * could never run. Commands already listed under Skills with `/` invocation
 * are also omitted here so they appear once.
 */
export function providerCommandEntries(
  provider: ComposerProviderCommands | undefined,
  excludedSlashNames?: ReadonlySet<string>,
): ReadonlyArray<OctantCommand> {
  if (provider === undefined) return [];
  return provider.commands
    .filter(
      (command) =>
        readComposerArtifactCommand(`/${command.name}`) === undefined &&
        !(excludedSlashNames?.has(command.name.toLowerCase()) ?? false),
    )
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

/**
 * Unified Skills entries for `/` and `$`: Octant's effective skills plus the
 * active provider's own skills (account and trusted Project skills). Duplicate
 * entries from a provider's own skill folder are deduplicated when that
 * provider advertises the skill natively.
 */
export function skillCommandEntries(input: {
  readonly octantCommands: ReadonlyArray<OctantCommand>;
  readonly providerLabel: string | undefined;
  readonly providerMentions: ReadonlyArray<ProviderMention>;
  readonly canResolveOctantSkills: boolean;
  readonly serverReach?: ServerConnectorReach | undefined;
}): ReadonlyArray<OctantCommand> {
  const providerSkills = input.providerMentions.filter((mention) => mention.kind === "skill");
  const nativeSkillNames = new Set(providerSkills.map((mention) => mention.name.toLowerCase()));
  const activeProviderFolderLabel =
    input.providerLabel === undefined
      ? undefined
      : `${input.providerLabel} folder · Octant skill`.toLowerCase();
  const entries: Array<OctantCommand> = [];

  if (input.canResolveOctantSkills) {
    for (const command of input.octantCommands) {
      if (command.action.kind !== "address" || command.group !== "Skills") continue;
      if (nativeSkillNames.size > 0) {
        const normalizedTitle = command.title.trim().toLowerCase();
        const skillNameCandidate =
          command.keywords?.find((keyword) => nativeSkillNames.has(keyword.toLowerCase())) ??
          (nativeSkillNames.has(normalizedTitle) ? normalizedTitle : undefined);
        if (
          skillNameCandidate !== undefined &&
          activeProviderFolderLabel !== undefined &&
          command.detail?.toLowerCase() === activeProviderFolderLabel
        ) {
          continue;
        }
      }
      if (
        input.serverReach !== undefined &&
        !input.serverReach.hostedReferences.has(command.action.reference)
      ) {
        entries.push({
          ...command,
          detail: SERVER_THREAD_UNAVAILABLE_ROW,
          unavailable: true,
        });
        continue;
      }
      const rawDetail = command.detail ?? "Skill";
      const overlapsNative =
        nativeSkillNames.size > 0 &&
        (nativeSkillNames.has(command.title.trim().toLowerCase()) ||
          (command.keywords ?? []).some((keyword) => nativeSkillNames.has(keyword.toLowerCase())));
      const detail =
        overlapsNative && !rawDetail.toLowerCase().includes("octant")
          ? `Octant · ${rawDetail}`
          : rawDetail;
      entries.push({
        ...command,
        detail,
      });
    }
  }

  const label = input.providerLabel ?? "Provider";
  for (const mention of providerSkills) {
    const reference = providerMentionReference(mention);
    if (reference.startsWith("/") && readComposerArtifactCommand(reference) !== undefined) {
      continue;
    }
    const origin =
      mention.scope === "project" ? `Project · ${label}'s own skill` : `${label}'s own skill`;
    entries.push({
      id: `provider-skill:${mention.name}`,
      title: reference,
      rankedTitle: mention.name,
      group: "Skills",
      detail: [origin, mention.description]
        .filter((part) => part !== undefined && part.length > 0)
        .join(" · "),
      keywords: [
        "skill",
        mention.name,
        reference,
        label,
        ...(mention.scope === "project" ? ["project"] : []),
      ],
      action: { kind: "address", reference: `${reference} ` },
    });
  }

  return entries;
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
 * Octant's artifact commands, skills (Octant's and the provider's own), and
 * the provider's own slash commands; a bare `/` shows those alone, because a
 * list of every page and thread buried them. What goes somewhere else (pages,
 * threads, Projects, Settings, tools) joins once the query names it. Where a
 * composer has none of the first four, a bare `/` lists what there is. The
 * person's saved prompts stand last at rest, the most recently changed ones,
 * and rank with the rest once a query names one. `promptsLast` keeps them last
 * under a query too, for prompts that arrived while the list was open: the
 * rows already in it then stay in their order.
 */
export function slashCommandRows(
  sources: {
    readonly thread: ReadonlyArray<OctantCommand>;
    readonly window: ReadonlyArray<OctantCommand>;
    readonly artifacts: ReadonlyArray<OctantCommand>;
    readonly skills?: ReadonlyArray<OctantCommand>;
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
  const skills = sources.skills ?? [];
  const own = [...sources.artifacts, ...skills, ...sources.provider];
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

type ActiveTrigger =
  | { readonly kind: "slash"; readonly token: SlashCommandToken }
  | { readonly kind: "skill"; readonly token: SlashCommandToken };

function readTrigger(draft: string, caret: number | null): ActiveTrigger | undefined {
  const slash = parseSlashCommandToken(draft, caret);
  if (slash !== undefined) return { kind: "slash", token: slash };
  const skill = parseSkillMentionToken(draft, caret);
  if (skill !== undefined) return { kind: "skill", token: skill };
  return undefined;
}

/**
 * Shared `/` and `$` behavior for every composer, including first-turn drafts.
 *
 * `/` at the start of a message runs Octant's commands, artifact shortcuts
 * (`/doc`, `/sheet`, `/deck`, `/design`), all effective skills (Octant skills
 * and the active provider's own skills), the active provider's slash commands,
 * and saved prompts. `$` at any word boundary opens the Skills list alone so
 * skills can also be inserted mid-sentence.
 */
export function useComposerSlashCommands(input: {
  readonly threadCommands?: ReadonlyArray<OctantCommand>;
  readonly draft: string;
  readonly onDraftChange: (draft: string, caret?: number) => void;
  readonly onResolveExtensionReference?: (reference: string) => Promise<boolean>;
  readonly textarea?: () => ComposerInputElement | null;
  readonly provider?: ComposerProviderCommands | undefined;
  readonly providerMentions?: ComposerProviderMentions | undefined;
  readonly serverReach?: ServerConnectorReach | undefined;
}) {
  const listId = useId();
  const octantCommands = useOctantCommands();
  const artifactCommands = useComposerArtifactCommands();
  const [trigger, setTrigger] = useState<ActiveTrigger>();
  const [highlightedId, setHighlightedId] = useState<string>();
  const [promptsLate, setPromptsLate] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [loadedScoped, setLoadedScoped] = useState<
    | {
        readonly scopeKey: string;
        readonly mentions: ReadonlyArray<ProviderMention>;
        readonly commands?: ReadonlyArray<ProviderSlashCommand>;
      }
    | undefined
  >(undefined);
  const loadedForOpenRef = useRef<string | undefined>(undefined);
  const dismissedRef = useRef<{ readonly draft: string; readonly caret: number } | undefined>(
    undefined,
  );

  const tokenIsCurrent =
    trigger !== undefined &&
    trigger.token.end <= input.draft.length &&
    input.draft.slice(trigger.token.start, trigger.token.start + 1 + trigger.token.query.length) ===
      `${trigger.kind === "slash" ? "/" : "$"}${trigger.token.query}`;

  const notes = useSavedNotes(tokenIsCurrent && trigger.kind === "slash")?.read;
  const savedNotes = notes === undefined || notes.status === "loading" ? undefined : notes.view;
  const prompts = savedPromptCommands(savedNotes);

  const providerLoadScoped = input.providerMentions?.loadScoped;
  const providerLoad = input.providerMentions?.load;
  const providerScopeKey = input.providerMentions?.scopeKey;
  useEffect(() => {
    if (!tokenIsCurrent) {
      loadedForOpenRef.current = undefined;
      return;
    }
    const loadScoped:
      | (() => Promise<{
          readonly mentions: ReadonlyArray<ProviderMention>;
          readonly commands?: ReadonlyArray<ProviderSlashCommand>;
        }>)
      | undefined =
      providerLoadScoped !== undefined
        ? providerLoadScoped
        : providerLoad !== undefined
          ? () => providerLoad().then((mentions) => ({ mentions }))
          : undefined;
    if (loadScoped === undefined || providerScopeKey === undefined) {
      return;
    }
    if (loadedForOpenRef.current === providerScopeKey) return;
    loadedForOpenRef.current = providerScopeKey;
    let current = true;
    let settled = false;
    void loadScoped()
      .then((result) => {
        settled = true;
        if (current) {
          setLoadedScoped({
            scopeKey: providerScopeKey,
            mentions: result.mentions,
            ...(result.commands === undefined ? {} : { commands: result.commands }),
          });
        }
      })
      .catch(() => {
        settled = true;
      });
    return () => {
      current = false;
      if (!settled && loadedForOpenRef.current === providerScopeKey) {
        loadedForOpenRef.current = undefined;
      }
    };
  }, [tokenIsCurrent, providerLoadScoped, providerLoad, providerScopeKey]);

  const effectiveProviderMentions =
    providerScopeKey !== undefined && loadedScoped?.scopeKey === providerScopeKey
      ? loadedScoped.mentions
      : (input.providerMentions?.mentions ?? []);

  const effectiveProviderCommands = useMemo<ComposerProviderCommands | undefined>(() => {
    const scopedCommands =
      providerScopeKey !== undefined && loadedScoped?.scopeKey === providerScopeKey
        ? loadedScoped.commands
        : undefined;
    if (scopedCommands !== undefined) {
      if (scopedCommands.length === 0) return undefined;
      return {
        label: input.provider?.label ?? input.providerMentions?.label ?? "Provider",
        commands: scopedCommands,
      };
    }
    return input.provider;
  }, [input.provider, input.providerMentions?.label, loadedScoped, providerScopeKey]);

  const hasScopedCommands =
    providerScopeKey !== undefined &&
    loadedScoped?.scopeKey === providerScopeKey &&
    loadedScoped.commands !== undefined;
  const providerSkillSlashNames = useMemo(() => {
    const names = new Set(
      effectiveProviderMentions
        .filter((mention) => mention.kind === "skill" && mention.invocation === "/")
        .map((mention) => mention.name.toLowerCase()),
    );
    if (!hasScopedCommands && input.providerMentions?.excludedCommandNames !== undefined) {
      for (const name of input.providerMentions.excludedCommandNames) {
        names.add(name);
      }
    }
    return names;
  }, [effectiveProviderMentions, hasScopedCommands, input.providerMentions?.excludedCommandNames]);

  const skillEntries = useMemo(
    () =>
      skillCommandEntries({
        octantCommands,
        providerLabel: input.providerMentions?.label ?? input.provider?.label,
        providerMentions: effectiveProviderMentions,
        canResolveOctantSkills: input.onResolveExtensionReference !== undefined,
        serverReach: input.serverReach,
      }),
    [
      octantCommands,
      input.providerMentions?.label,
      input.provider?.label,
      effectiveProviderMentions,
      input.onResolveExtensionReference,
      input.serverReach,
    ],
  );

  const sources = useMemo(
    () => ({
      thread: input.threadCommands ?? [],
      window: octantCommands,
      artifacts: artifactCommands,
      skills: skillEntries,
      provider: providerCommandEntries(effectiveProviderCommands, providerSkillSlashNames),
      prompts,
    }),
    [
      input.threadCommands,
      octantCommands,
      artifactCommands,
      skillEntries,
      effectiveProviderCommands,
      providerSkillSlashNames,
      prompts,
    ],
  );
  const offered = useMemo(() => slashCommandRows(sources, "").length > 0, [sources]);

  // Rows stand under their group's label, each group once, in the order its
  // best match ranked; the arrow keys walk the rows in that same order.
  const groups = useMemo(() => {
    if (trigger === undefined) return [];
    if (trigger.kind === "skill") {
      return groupOctantCommands(filterSkillCommands(skillEntries, trigger.token.query));
    }
    return slashCommandRows(sources, trigger.token.query, promptsLate);
  }, [promptsLate, skillEntries, sources, trigger]);
  const matches = useMemo(() => groups.flatMap((group) => group.commands), [groups]);

  // `/` opens even with zero matches to tell the user it stays plain text;
  // `$` opens only when at least one skill matches so `$50` or `$HOME` never
  // interrupts typing.
  const open = tokenIsCurrent && (trigger.kind === "slash" ? offered : matches.length > 0);
  // Kept on the chosen command, not on its place: rows can arrive around it.
  const activeIndex = Math.max(
    0,
    matches.findIndex(({ id }) => id === highlightedId),
  );

  const sync = (draft: string, caret: number | null) => {
    if (
      dismissedRef.current !== undefined &&
      dismissedRef.current.draft === draft &&
      dismissedRef.current.caret === caret
    ) {
      return;
    }
    dismissedRef.current = undefined;
    const next = readTrigger(draft, caret);
    if (
      next?.kind === trigger?.kind &&
      next?.token.start === trigger?.token.start &&
      next?.token.end === trigger?.token.end &&
      next?.token.query === trigger?.token.query
    ) {
      return;
    }
    setTrigger(next);
    setPromptsLate(savedNotes === undefined);
    setHighlightedId(undefined);
  };

  const choose = (command: OctantCommand) => {
    if (trigger === undefined || !tokenIsCurrent || resolving || command.unavailable === true) {
      return;
    }
    const removed = applySlashCommandToken(input.draft, trigger.token);
    if (
      command.action.kind === "address" &&
      command.id.startsWith("skill:") &&
      input.onResolveExtensionReference !== undefined
    ) {
      const reference = command.action.reference;
      dismissedRef.current = { draft: removed.draft, caret: removed.caretIndex };
      input.onDraftChange(removed.draft, removed.caretIndex);
      setTrigger(undefined);
      setHighlightedId(undefined);
      queueMicrotask(() => {
        const textarea = input.textarea?.();
        if (textarea?.isConnected !== true) return;
        textarea.focus();
        textarea.setSelectionRange(removed.caretIndex, removed.caretIndex);
      });
      setResolving(true);
      void input
        .onResolveExtensionReference(reference)
        .catch(() => false)
        .finally(() => setResolving(false));
      return;
    }
    let applied: { readonly draft: string; readonly caretIndex: number };
    if (trigger.kind === "skill" && command.action.kind === "address") {
      const inserted = insertAtMentionText(
        input.draft,
        trigger.token,
        command.action.reference.trimEnd(),
      );
      applied = { draft: inserted.draft, caretIndex: inserted.caret };
    } else {
      const after = removed.draft.slice(removed.caretIndex);
      const reference =
        command.action.kind === "address" ? spacedReference(command.action.reference, after) : "";
      applied = {
        draft: `${removed.draft.slice(0, removed.caretIndex)}${reference}${after}`,
        caretIndex: removed.caretIndex + reference.length,
      };
    }
    // Keep the menu closed at this exact `(draft, caret)` so Enter's keyUp
    // does not immediately reopen `$` when a skill lands right before
    // punctuation (such as `use $review|, now`).
    dismissedRef.current = { draft: applied.draft, caret: applied.caretIndex };
    input.onDraftChange(applied.draft, applied.caretIndex);
    setTrigger(undefined);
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
    disabled: !open || resolving,
    isIndexDisabled: (index) => matches[index]?.unavailable === true,
    onActivate: (index) => {
      const command = matches[index];
      if (command !== undefined) choose(command);
    },
    onActiveIndexChange: (index) => setHighlightedId(matches[index]?.id),
    onDismiss: open ? () => setTrigger(undefined) : undefined,
  });
  const active = open && listbox.activeIndex >= 0 ? matches[listbox.activeIndex] : undefined;
  const handleKeyDown = (event: KeyboardEvent<ComposerInputElement>): boolean => {
    if (event.nativeEvent.isComposing) return false;
    if (resolving) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        return true;
      }
      return false;
    }
    return listbox.handleKeyDown(event);
  };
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
    resolving,
    sync,
    triggerKind: trigger?.kind,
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
            "aria-label":
              controller.triggerKind === "skill" ? "Skills you can use" : "Commands you can run",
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
                    ...(command.unavailable === true ? { disabled: true } : {}),
                    id: `${controller.listId}-${command.id}`,
                    key: command.id,
                    onClick: () => controller.choose(command),
                    onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault(),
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
