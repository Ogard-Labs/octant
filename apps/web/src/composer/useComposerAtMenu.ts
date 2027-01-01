import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  createElement,
  lazy,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type {
  ProjectId,
  ProviderExecutionPolicy,
  ProviderInstanceId,
  ProviderMention,
  ProviderSlashCommand,
  ThreadNativeSetupChoice,
  ThreadNativeSetupRequest,
} from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import { atMentionTail, insertAtMentionText } from "@octant/domain/agent-mentions";
import {
  isMoveComputerQuery,
  readThreadMovePrompt,
  threadMoveChoices,
} from "@octant/domain/thread-move-prompt";
import { useThreadMovePrompt } from "../environment/threadMove/ThreadMovePromptScope";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { useComposerAgents } from "./useComposerAgents";
import type { ComposerAgentScope } from "./agentMenu";
import { Bot, Folder, Globe, Monitor, Plug, Sparkles } from "../ui/icons";
import { filterOctantCommands } from "../palette/commandModel";
import { useOctantCommands } from "../palette/CommandRegistry";
import { FileGlyph } from "../checkout/FileGlyph";
import { readPathMentionQuery, type PathMentionCandidate } from "../checkout/pathMentions";
import { useThreadNativeSetupServices } from "../providers/ThreadNativeSetupContext";
import { OctantListbox, OctantListboxOption, useOctantListbox } from "../ui/base/OctantListbox";
import { commandListRef } from "./commandListRef";
import type { ComposerInputElement } from "./ComposerInput";
import {
  SERVER_THREAD_UNAVAILABLE_ROW,
  type ServerConnectorReach,
} from "../folderless/useServerConnectorReach";
const SubagentModelPicker = lazy(() =>
  import("./SubagentModelPicker").then((module) => ({ default: module.SubagentModelPicker })),
);

/** How many skills, servers, and connectors one query lists before files. */
const MAX_EXTENSION_ROWS = 12;

type AtMenuIcon = "skill" | "server" | "computer" | "browser" | "file" | "folder" | "model";

export interface AtMenuRow {
  readonly id: string;
  readonly title: string;
  readonly label?: string;
  readonly meta: string;
  readonly icon: AtMenuIcon;
  readonly provider?: { readonly driverKind: string; readonly name: string };
  /** The heading this row stands first under, in the list a bare `@` opens. */
  readonly heading?: string;
  /** Shown but not chosen; `meta` then says why. */
  readonly unavailable?: true;
  /** Runs after the `@…` token is out of the draft; never grants anything. */
  readonly choose: () => void;
}

/** The provider's own skills, plugins, and Project-scoped commands for a composer. */
export interface ComposerProviderMentions {
  /** The provider's name, so each row says whose skill, plugin, or command it is. */
  readonly label: string;
  readonly mentions: ReadonlyArray<ProviderMention>;
  /** Account-level slash commands from the picker group, before any Project-scoped refresh. */
  readonly commands?: ReadonlyArray<ProviderSlashCommand> | undefined;
  /**
   * Lowercase slash-command names belonging to provider skills hidden by the
   * current native-setup choice, kept so they do not reappear under Provider
   * commands while skills are disabled.
   */
  readonly excludedCommandNames?: ReadonlySet<string>;
  /**
   * Identifies the thread/Project/setup scope of `load`. Changing it drops
   * earlier folder-scoped mentions and commands immediately so stale Project
   * entries never appear after switching threads or turning Project skills off.
   */
  readonly scopeKey?: string;
  /** Loads thread- or Project-scoped mentions when `/`, `$`, or `@` opens. */
  readonly load?: () => Promise<ReadonlyArray<ProviderMention>>;
  /** Loads thread- or Project-scoped mentions and slash commands together. */
  readonly loadScoped?: () => Promise<{
    readonly mentions: ReadonlyArray<ProviderMention>;
    readonly commands?: ReadonlyArray<ProviderSlashCommand>;
  }>;
}

function filterInitialProviderMentions(
  group: PickerGroup,
  threadChoice?: ThreadNativeSetupChoice,
): {
  readonly mentions: ReadonlyArray<ProviderMention>;
  readonly excludedCommandNames: ReadonlySet<string>;
} {
  const mentions = group.providerMentions ?? [];
  if (group.instance.driverKind !== "claude") {
    return { mentions, excludedCommandNames: new Set() };
  }
  const accountNativeSetup =
    "nativeSetup" in group.instance ? group.instance.nativeSetup : undefined;
  const allowsSkills =
    threadChoice === "off" ? false : threadChoice === "on" ? true : accountNativeSetup !== false;
  if (allowsSkills) return { mentions, excludedCommandNames: new Set() };
  const excludedCommandNames = new Set(
    mentions
      .filter((mention) => mention.kind === "skill" && mention.invocation === "/")
      .map((mention) => mention.name.toLowerCase()),
  );
  return {
    mentions: mentions.filter((mention) => mention.kind !== "skill"),
    excludedCommandNames,
  };
}

function takeWithExactMatchFirst<T>(
  items: ReadonlyArray<T>,
  limit: number,
  isExact: (item: T) => boolean,
): ReadonlyArray<T> {
  if (items.length <= limit) return items;
  const exact: Array<T> = [];
  const rest: Array<T> = [];
  for (const item of items) {
    if (isExact(item)) exact.push(item);
    else rest.push(item);
  }
  if (exact.length === 0) return items.slice(0, limit);
  return [...exact, ...rest].slice(0, limit);
}

/** The selected provider's own skills and plugins, as its picker group carries them. */
export function composerProviderMentions(
  groups: ReadonlyArray<PickerGroup> | undefined,
  instanceId: ProviderInstanceId | undefined,
  threadChoice?: ThreadNativeSetupChoice,
): ComposerProviderMentions | undefined {
  if (instanceId === undefined) return undefined;
  const group = groups?.find((candidate) => String(candidate.instance.id) === String(instanceId));
  if (group === undefined) return undefined;
  const { mentions, excludedCommandNames } = filterInitialProviderMentions(group, threadChoice);
  if (mentions.length === 0 && excludedCommandNames.size === 0) return undefined;
  return {
    label: group.driverLabel,
    mentions,
    ...(excludedCommandNames.size === 0 ? {} : { excludedCommandNames }),
    ...(group.providerCommands === undefined ? {} : { commands: group.providerCommands }),
  };
}

/**
 * The selected provider's skills and plugins for an existing Chat thread,
 * honoring the thread's own `nativeSetup` override (`on` / `off` / `inherit`)
 * on top of the account switch.
 */
export function useFolderlessProviderMentions(
  groups: ReadonlyArray<PickerGroup> | undefined,
  instanceId: ProviderInstanceId | undefined,
  threadId: string | null | undefined,
): ComposerProviderMentions | undefined {
  const services = useThreadNativeSetupServices();
  const readChoice = services?.read;
  const revision = services?.revision ?? 0;
  const group =
    instanceId === undefined
      ? undefined
      : groups?.find((candidate) => String(candidate.instance.id) === String(instanceId));
  const needsChoice =
    threadId !== undefined &&
    threadId !== null &&
    readChoice !== undefined &&
    group?.instance.driverKind === "claude";
  const [loaded, setLoaded] = useState<
    { readonly threadId: string; readonly choice: ThreadNativeSetupChoice } | undefined
  >(undefined);

  useEffect(() => {
    if (!needsChoice || threadId === undefined || threadId === null || readChoice === undefined) {
      return;
    }
    let cancelled = false;
    void readChoice(threadId)
      .then((choice) => {
        if (!cancelled) setLoaded({ threadId, choice });
      })
      .catch(() => {
        if (!cancelled) setLoaded(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [needsChoice, readChoice, revision, threadId]);

  const threadChoice =
    loaded !== undefined && loaded.threadId === threadId ? loaded.choice : undefined;
  return composerProviderMentions(groups, instanceId, threadChoice);
}

export type ThreadProviderMentionsTarget =
  | {
      readonly kind: "thread";
      readonly mode: FolderBoundRoute;
      readonly threadId: string;
      readonly projectId?: ProjectId | undefined;
      readonly providerInstanceId: ProviderInstanceId | undefined;
      readonly executionPolicy?: ProviderExecutionPolicy | undefined;
    }
  | {
      readonly kind: "draft";
      readonly mode: FolderBoundRoute;
      readonly projectId: ProjectId | undefined;
      readonly providerInstanceId: ProviderInstanceId | undefined;
      readonly executionPolicy?: ProviderExecutionPolicy | undefined;
    };

/**
 * The selected provider's skills and plugins for a folder or checkout thread or
 * draft. Starts with the account-level mentions from the picker group and
 * refreshes from the host when `@` opens so Project skills appear (labeled
 * "Project") only while the thread's launch actually loads them.
 */
export function useThreadProviderMentions(
  groups: ReadonlyArray<PickerGroup> | undefined,
  target: ThreadProviderMentionsTarget,
): ComposerProviderMentions | undefined {
  const services = useThreadNativeSetupServices();
  const readMentions = services?.readMentions;
  const readScoped = services?.readProviderMentionsAndCommands;
  const revision = services?.revision ?? 0;
  const instanceId = target.providerInstanceId;
  const group =
    instanceId === undefined
      ? undefined
      : groups?.find((candidate) => String(candidate.instance.id) === String(instanceId));
  const accountNativeSetup =
    group !== undefined && "nativeSetup" in group.instance ? group.instance.nativeSetup : undefined;
  const project =
    target.projectId === undefined
      ? undefined
      : services?.projects?.find((candidate) => String(candidate.id) === String(target.projectId));
  const trustedKey =
    project !== undefined && project.type !== THREAD_ROUTE.text
      ? (project.nativeProviders ?? []).join(",")
      : "";
  const request = useMemo<
    Extract<ThreadNativeSetupRequest, { kind: "mentions" | "draft-mentions" }> | undefined
  >(() => {
    if (
      (readMentions === undefined && readScoped === undefined) ||
      group === undefined ||
      instanceId === undefined
    ) {
      return undefined;
    }
    if (target.kind === "thread") {
      return { kind: "mentions", mode: target.mode, threadId: target.threadId };
    }
    if (target.projectId === undefined) return undefined;
    return {
      kind: "draft-mentions",
      mode: target.mode,
      projectId: target.projectId,
      providerInstanceId: instanceId,
      ...(target.executionPolicy === undefined ? {} : { executionPolicy: target.executionPolicy }),
    };
  }, [
    readMentions,
    readScoped,
    group,
    instanceId,
    target.kind,
    target.mode,
    target.kind === "thread" ? target.threadId : undefined,
    target.projectId,
    target.executionPolicy,
  ]);
  const scopeKey =
    request === undefined
      ? undefined
      : [
          request.kind,
          request.mode,
          request.kind === "mentions" ? request.threadId : String(request.projectId),
          String(instanceId),
          target.executionPolicy ?? "",
          accountNativeSetup === false ? "acct-off" : "acct-on",
          trustedKey,
          String(revision),
        ].join(":");
  return useMemo<ComposerProviderMentions | undefined>(() => {
    if (group === undefined) return undefined;
    const { mentions, excludedCommandNames } = filterInitialProviderMentions(group);
    const commands = group.providerCommands;
    const loadScoped =
      request === undefined
        ? undefined
        : readScoped !== undefined
          ? () => readScoped(request)
          : readMentions !== undefined
            ? () => readMentions(request).then((loaded) => ({ mentions: loaded }))
            : undefined;
    if (loadScoped === undefined || scopeKey === undefined) {
      return mentions.length === 0 &&
        excludedCommandNames.size === 0 &&
        (commands === undefined || commands.length === 0)
        ? undefined
        : {
            label: group.driverLabel,
            mentions,
            ...(excludedCommandNames.size === 0 ? {} : { excludedCommandNames }),
            ...(commands === undefined ? {} : { commands }),
          };
    }
    return {
      label: group.driverLabel,
      mentions,
      ...(excludedCommandNames.size === 0 ? {} : { excludedCommandNames }),
      ...(commands === undefined ? {} : { commands }),
      scopeKey,
      load: () => loadScoped().then((result) => result.mentions),
      loadScoped,
    };
  }, [group, request, readMentions, readScoped, scopeKey]);
}

/** The runtime's own reference for a skill or plugin, as its own composer writes it. */
export function providerMentionReference(mention: ProviderMention): string {
  const sigil = mention.invocation ?? (mention.kind === "skill" ? "$" : "@");
  return `${sigil}${mention.name}`;
}

function headed(heading: string, rows: ReadonlyArray<AtMenuRow>): ReadonlyArray<AtMenuRow> {
  return rows.map((row, index) => (index === 0 ? { ...row, heading } : row));
}

/** An application mention that is already open for the same `@` token. */
export interface AtMenuApp {
  readonly kind: "computer" | "browser";
  readonly controller: { readonly open: boolean; readonly choose: () => void };
}

/** The Work and Code file picker, offered as rows beside the extensions. */
export interface AtMenuFiles {
  readonly open: boolean;
  readonly candidates: ReadonlyArray<PathMentionCandidate>;
  readonly choose: (candidate: PathMentionCandidate) => void;
}

/**
 * The one `@` picker every composer shares.
 *
 * Agent choices come from the host's read-only catalog for this scope. The
 * menu also lists what the host's effective snapshot offers — skills, plugin
 * MCP servers, and connectors — then the thread's provider's own skills and
 * plugins, labelled as the provider's, plus the files the thread's confined
 * listing returned in Work and Code. Choosing an Octant row only hands the
 * reference to the composer's ordinary draft-resolution path, which the host
 * re-checks at send; choosing a provider's row writes the runtime's own
 * reference (`$name`, `@name`) into the draft, which its driver resolves
 * against its own listing at send. Nothing here installs, trusts, enables, or
 * elevates anything.
 */
export function useComposerAtMenu(input: {
  readonly draft: string;
  readonly onDraftChange: (draft: string, caret?: number) => void;
  readonly onResolveExtensionReference?: (reference: string) => Promise<boolean>;
  readonly textarea?: () => ComposerInputElement | null;
  readonly apps?: ReadonlyArray<AtMenuApp>;
  readonly files?: AtMenuFiles;
  readonly provider?: ComposerProviderMentions | undefined;
  /** A bound thread or a new draft. The host checks the caller's actual reach. */
  readonly agentScope?: ComposerAgentScope | undefined;
  readonly modelGroups?: ReadonlyArray<PickerGroup> | undefined;
  /**
   * The thread works in a Project on a server: only connectors reached over
   * an address are offered, and the rest are listed as unavailable. The host
   * refuses them at send either way.
   */
  readonly serverReach?: ServerConnectorReach | undefined;
}) {
  const listId = useId();
  const commands = useOctantCommands();
  const [token, setToken] = useState<ReturnType<typeof readPathMentionQuery>>();
  const [highlightedId, setHighlightedId] = useState<string>();
  const [resolving, setResolving] = useState(false);
  const [loadedMentions, setLoadedMentions] = useState<
    { readonly scopeKey: string; readonly mentions: ReadonlyArray<ProviderMention> } | undefined
  >(undefined);
  const loadedForOpenRef = useRef<string | undefined>(undefined);
  const raw = token === undefined ? undefined : `@${token.query}`;
  const tokenIsCurrent =
    token !== undefined &&
    raw !== undefined &&
    input.draft.slice(token.start, token.start + raw.length) === raw;
  const move = useThreadMovePrompt(input.agentScope?.threadId);
  const movePrompt = move && readThreadMovePrompt(input.draft, move.computers);
  const destinations =
    move && tokenIsCurrent ? threadMoveChoices(move.computers, input.draft, token) : undefined;
  const ordinaryToken = tokenIsCurrent && destinations === undefined;
  const providerLoad = input.provider?.load;
  const providerScopeKey = input.provider?.scopeKey;
  useEffect(() => {
    if (!ordinaryToken) {
      loadedForOpenRef.current = undefined;
      return;
    }
    if (providerLoad === undefined || providerScopeKey === undefined) return;
    if (loadedForOpenRef.current === providerScopeKey) return;
    loadedForOpenRef.current = providerScopeKey;
    let current = true;
    let settled = false;
    void providerLoad()
      .then((mentions) => {
        settled = true;
        if (current) setLoadedMentions({ scopeKey: providerScopeKey, mentions });
      })
      .catch(() => {
        settled = true;
      });
    return () => {
      current = false;
      // If `load` identity changed before the in-flight request settled, allow
      // the next effect run for the same scope to start a fresh request.
      if (!settled && loadedForOpenRef.current === providerScopeKey) {
        loadedForOpenRef.current = undefined;
      }
    };
  }, [ordinaryToken, providerLoad, providerScopeKey]);
  const providerMentions =
    providerScopeKey !== undefined && loadedMentions?.scopeKey === providerScopeKey
      ? loadedMentions.mentions
      : (input.provider?.mentions ?? []);

  const focusPrompt = (caret: number) => {
    queueMicrotask(() => {
      const textarea = input.textarea?.();
      if (textarea?.isConnected !== true) return;
      textarea.focus();
      textarea.setSelectionRange(caret, caret);
    });
  };
  const agents = useComposerAgents({
    scope: input.agentScope,
    groups: input.modelGroups,
    draft: input.draft,
    token: ordinaryToken ? token : undefined,
    closeMenu: () => setToken(undefined),
    onDraftChange: input.onDraftChange,
    focus: focusPrompt,
  });
  const { modelPicker } = agents;
  const extensions: Array<AtMenuRow> = [];
  const paths: Array<AtMenuRow> = [];
  if (tokenIsCurrent && destinations) {
    const caret = token.start + raw.length;
    const range = { start: token.start, end: caret + atMentionTail(input.draft, caret).length };
    for (const item of destinations) {
      extensions.push({
        id: "move:" + item.memberId,
        title: item.label,
        meta: "Move this thread",
        icon: "computer",
        choose: () => {
          const next = insertAtMentionText(input.draft, range, item.reference);
          input.onDraftChange(next.draft, next.caret);
          focusPrompt(next.caret);
        },
      });
    }
  } else if (tokenIsCurrent) {
    for (const app of input.apps ?? []) {
      if (!app.controller.open) continue;
      extensions.push({
        id: `app:${app.kind}`,
        title: app.kind === "computer" ? "Computer" : "Browser",
        meta: app.kind === "computer" ? "Computer use" : "Built-in browser",
        icon: app.kind,
        choose: app.controller.choose,
      });
    }
    const query = token.query.toLowerCase();
    const resolve = input.onResolveExtensionReference;
    if (resolve !== undefined) {
      // Skills live under `/` and `$`; `@` keeps tools, connectors, and servers.
      const addressable = commands.filter(
        (command) => command.action.kind === "address" && command.group !== "Skills",
      );
      // Scan the full list for exact title matches before `filterOctantCommands`
      // applies its 60-result cap so an exact connector or server is never cut.
      const exactAddressable =
        query.length > 0
          ? addressable.filter(
              (candidate) => candidate.title.toLowerCase().replace(/^[@$]/, "") === query,
            )
          : [];
      const exactIds = new Set(exactAddressable.map((candidate) => candidate.id));
      const rankedAddressable = filterOctantCommands(
        exactIds.size === 0
          ? addressable
          : addressable.filter((candidate) => !exactIds.has(candidate.id)),
        token.query,
      );
      for (const command of [...exactAddressable, ...rankedAddressable].slice(
        0,
        MAX_EXTENSION_ROWS,
      )) {
        if (command.action.kind !== "address") continue;
        const reference = command.action.reference;
        const icon = "server" as const;
        if (input.serverReach !== undefined && !input.serverReach.hostedReferences.has(reference)) {
          extensions.push({
            id: command.id,
            title: command.title,
            meta: SERVER_THREAD_UNAVAILABLE_ROW,
            icon,
            unavailable: true,
            choose: () => undefined,
          });
          continue;
        }
        extensions.push({
          id: command.id,
          title: command.title,
          meta: command.detail ?? command.group,
          icon,
          choose: () => {
            const start = token.start;
            const draft = `${input.draft.slice(0, start)}${input.draft.slice(start + raw.length)}`;
            input.onDraftChange(draft, start);
            queueMicrotask(() => {
              const textarea = input.textarea?.();
              if (textarea?.isConnected !== true) return;
              textarea.focus();
              textarea.setSelectionRange(start, start);
            });
            setResolving(true);
            void resolve(reference)
              .catch(() => false)
              .finally(() => setResolving(false));
          },
        });
      }
    }
    const provider = input.provider;
    for (const mention of takeWithExactMatchFirst(
      providerMentions.filter(
        (candidate) => candidate.kind === "plugin" && candidate.name.toLowerCase().includes(query),
      ),
      MAX_EXTENSION_ROWS,
      (candidate) => query.length > 0 && candidate.name.toLowerCase() === query,
    )) {
      const reference = providerMentionReference(mention);
      const providerLabel = provider?.label ?? "Provider";
      const origin =
        mention.scope === "project"
          ? `Project · ${providerLabel}'s own ${mention.kind}`
          : `${providerLabel}'s own ${mention.kind}`;
      extensions.push({
        id: `provider-mention:${mention.kind}:${mention.name}`,
        title: reference,
        meta: [origin, mention.description]
          .filter((part) => part !== undefined && part.length > 0)
          .join(" · "),
        icon: "server",
        choose: () => {
          const start = token.start;
          const written = `${reference} `;
          const draft = `${input.draft.slice(0, start)}${written}${input.draft.slice(start + raw.length)}`;
          const caret = start + written.length;
          input.onDraftChange(draft, caret);
          queueMicrotask(() => {
            const textarea = input.textarea?.();
            if (textarea?.isConnected !== true) return;
            textarea.focus();
            textarea.setSelectionRange(caret, caret);
          });
        },
      });
    }
    if (input.files?.open === true) {
      const files = input.files;
      for (const candidate of files.candidates) {
        const split = candidate.path.lastIndexOf("/");
        const kind = candidate.kind === "directory" ? "Folder" : "File";
        paths.push({
          id: `file:${candidate.path}`,
          label: `${kind} ${candidate.path}`,
          title: candidate.path.slice(split + 1),
          meta: split > 0 ? candidate.path.slice(0, split) : kind,
          icon: candidate.kind === "directory" ? "folder" : "file",
          choose: () => files.choose(candidate),
        });
      }
    }
  }
  // Keep matching models, providers and computers grouped cleanly above files
  // and tools; exact filename, connector, or plugin matches always win at
  // index 0 whether or not any agent matched.
  const query = token?.query.toLowerCase();
  const isExactPath = (row: AtMenuRow) =>
    query !== undefined &&
    query.length > 0 &&
    (row.title.toLowerCase() === query || row.id.toLowerCase() === `file:${query}`);
  const isExactExtension = (row: AtMenuRow) =>
    query !== undefined &&
    query.length > 0 &&
    row.title.toLowerCase().replace(/^[@$]/, "") === query;
  const promotedPaths = paths.filter(isExactPath);
  const remainingPaths =
    promotedPaths.length === 0 ? paths : paths.filter((row) => !isExactPath(row));
  const promotedExtensions = extensions.filter(isExactExtension);
  const remainingExtensions =
    promotedExtensions.length === 0
      ? extensions
      : extensions.filter((row) => !isExactExtension(row));
  // A bare `@` shows each kind under its heading; typing after `@` keeps
  // matching models, providers and computers grouped together above files and tools.
  const rows: ReadonlyArray<AtMenuRow> =
    agents.rows.length === 0
      ? [...promotedPaths, ...promotedExtensions, ...remainingPaths, ...remainingExtensions]
      : query === ""
        ? [
            ...headed("Agents", agents.rows),
            ...headed("Files", paths),
            ...headed("Tools", extensions),
          ]
        : [
            ...promotedPaths,
            ...promotedExtensions,
            ...agents.rows,
            ...remainingPaths,
            ...remainingExtensions,
          ];
  const waiting = agents.pending && rows.length === 0 && modelPicker === undefined;
  const open = rows.length > 0 || modelPicker !== undefined || waiting;
  // A late catalog, skill or path result can move a highlighted row. Keep
  // keyboard and pointer selection on the chosen item, not on its old index.
  const activeIndex = Math.max(
    0,
    rows.findIndex((row) => row.id === highlightedId),
  );
  const setActiveIndex = (index: number) => setHighlightedId(rows[index]?.id);

  const sync = (draft: string, caret: number | null) => {
    const next = caret === null ? undefined : readPathMentionQuery(draft, caret);
    if (next?.query !== token?.query || next?.start !== token?.start) {
      setToken(next);
      setHighlightedId(undefined);
    }
    return !!move && !!next && isMoveComputerQuery(draft, next);
  };
  const choose = (row: AtMenuRow) => {
    if (resolving || row.unavailable === true) return;
    setToken(undefined);
    setHighlightedId(undefined);
    row.choose();
  };
  const listbox = useOctantListbox({
    activeIndex,
    allowHomeEnd: false,
    allowTabActivate: true,
    count: open && modelPicker === undefined ? rows.length : 0,
    disabled: !open || modelPicker !== undefined || resolving,
    onActivate: (index) => {
      const row = rows[index];
      if (row !== undefined) choose(row);
    },
    onActiveIndexChange: setActiveIndex,
    isIndexDisabled: (index) => rows[index]?.unavailable === true,
    onDismiss: open && modelPicker === undefined ? () => setToken(undefined) : undefined,
  });
  const handleKeyDown = (event: KeyboardEvent<ComposerInputElement>): boolean => {
    if (event.nativeEvent.isComposing) return false;
    if (resolving) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        return true;
      }
      return false;
    }
    // Until the picker's search takes focus (its code may still be loading),
    // the prompt keeps the keyboard: Enter must not fall through to the
    // composer's send, and Escape cancels the picker.
    if (modelPicker !== undefined) {
      if (event.key === "Escape") {
        event.preventDefault();
        modelPicker.onDismiss();
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        return true;
      }
      return false;
    }
    if (waiting && (event.key === "Enter" || event.key === "Tab")) {
      event.preventDefault();
      return true;
    }
    return listbox.handleKeyDown(event);
  };
  return {
    askingToMove: movePrompt !== undefined,
    reviewMove() {
      if (!move || !movePrompt) return false;
      setToken(undefined);
      move.review(movePrompt);
      return true;
    },
    active: rows[listbox.activeIndex],
    activeIndex: listbox.activeIndex,
    choose,
    handleKeyDown,
    listId,
    modelPicker,
    open,
    waiting,
    renderAgentChip: agents.renderAgentChip,
    resolving,
    rows,
    setActiveIndex,
    sync,
  };
}

const ICONS = {
  skill: Sparkles,
  server: Plug,
  computer: Monitor,
  browser: Globe,
  folder: Folder,
  model: Bot,
} as const;

export function ComposerAtTypeahead(props: {
  readonly controller: ReturnType<typeof useComposerAtMenu>;
}) {
  const { controller } = props;
  if (!controller.open) return null;
  const picker = controller.modelPicker;
  if (picker !== undefined) {
    return createElement(Suspense, { fallback: null }, createElement(SubagentModelPicker, picker));
  }
  return createElement(
    "div",
    { className: "folderless-composer__command-typeahead" },
    createElement(
      OctantListbox,
      {
        activeDescendantId:
          controller.active === undefined
            ? undefined
            : `${controller.listId}-${controller.active.id}`,
        "aria-label": "Models, providers, computers, tools and files you can mention",
        as: "ul",
        className: "folderless-composer__command-list scroll-fade",
        id: controller.listId,
        ref: commandListRef,
      },
      controller.waiting
        ? createElement(
            "li",
            { className: "folderless-composer__command-empty", role: "status" },
            "Loading…",
          )
        : null,
      ...controller.rows.flatMap((row, index) => [
        row.heading === undefined
          ? null
          : createElement(
              "li",
              {
                "aria-hidden": true,
                className: "folderless-composer__command-group-label",
                key: `heading:${row.heading}`,
              },
              row.heading,
            ),
        createElement(
          "li",
          { className: "folderless-composer__command-option", key: row.id, role: "presentation" },
          createElement(
            OctantListboxOption,
            {
              id: `${controller.listId}-${row.id}`,
              ...(row.label === undefined ? {} : { "aria-label": row.label, title: row.label }),
              ...(row.unavailable === true ? { disabled: true } : {}),
              onClick: () => controller.choose(row),
              onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault(),
              onMouseEnter: () => controller.setActiveIndex(index),
              selected: row.id === controller.active?.id,
              size: "sm",
              variant: row.id === controller.active?.id ? "secondary" : "ghost",
            },
            row.provider !== undefined
              ? createElement(ProviderGlyph, {
                  driverKind: row.provider.driverKind,
                  displayName: row.provider.name,
                  size: 16,
                })
              : row.icon === "file"
                ? createElement(FileGlyph, { path: row.title })
                : createElement(ICONS[row.icon], { "aria-hidden": true, size: 16 }),
            createElement("span", { className: "folderless-composer__command-title" }, row.title),
            createElement("span", { className: "folderless-composer__command-meta" }, row.meta),
          ),
        ),
      ]),
    ),
  );
}
