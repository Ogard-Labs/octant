import { useProjectModels, type ProjectPickerScope } from "./useProjectModels";
import { useThreadControlNavigation } from "../composer/threadControlNavigation";
import { useComposerControl } from "../composer/composerControl";
import { useComposerPopupOffset } from "../composer/composerPopupOffset";
import { useKeybindings } from "../keybindings/useKeybindings";
import type {
  ProviderInstanceId,
  ProviderModelId,
  ProviderModelOptionValues,
  ThreadHelperModel,
} from "@octant/contracts";
import type { ModelPickerSelection, PickerGroup, PickerModel } from "@octant/domain";
import {
  eventRunsKeybinding,
  findPickerModel,
  pickerCatalogs,
  providerAccountAccent,
} from "@octant/domain";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Clock,
  Lightning,
  Plus,
  Search,
  Star,
  X,
} from "../ui/icons";
import "./composer-model-picker.css";
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isApplePlatform } from "../platform";
import {
  modelFavoriteKey,
  readModelFavorites,
  toggleModelFavorite,
  writeModelFavorites,
} from "./modelFavorites";
import { useComposerContextMeterScope } from "../context/composerContextMeterScope";
import { OctantBadge } from "../ui/base/OctantBadge";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { ChatOnlyVerify } from "./ChatOnlyVerify";
import { readableModelId } from "./providerModelLabel";
import { OctantKbd } from "../ui/base/OctantKbd";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantListbox, OctantListboxOption } from "../ui/base/OctantListbox";
import { OctantMenu } from "../ui/base/OctantMenu";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { rememberModelChoice } from "./modelChoiceMemory";
import { readRecentModels, rememberModel } from "./modelRecents";
import { isConstrained, roomOf } from "../usage/providerRoom";
import { useProviderRooms } from "../usage/useProviderRooms";
import { accountUsageLines, usageWindowLines } from "../usage/accountUsage";
import { usePlanUsageReading } from "../usage/PlanUsageContext";
import { RailUsage } from "../usage/RailUsage";
import { ProviderGlyph } from "./ProviderGlyph";
import { useModelToolVerifier } from "./ModelToolVerificationContext";
import { ComposerBenchmarkHint, type ComposerBenchmarkScope } from "./ComposerBenchmarkHint";
import { findSupportedReasoningOption, isComposerReasoningOption } from "./composerReasoningOption";
import { pickerHasReadyInstance } from "./pickerReadiness";
import { useAgentsModelSettings } from "./agentsModelSettings";
import {
  AGENTS_LIST_TITLE,
  AgentsSettingRow,
  agentsMenuItems,
  agentsRowValue,
} from "./composerAgentsModel";

export { findSupportedReasoningOption, isComposerReasoningOption };

/**
 * One selectable option the selected model declares (effort, reasoning, speed
 * tier). `value` is the thread's current choice; absent means provider default.
 */
export interface ComposerModelPickerModelOption {
  readonly id: string;
  readonly displayName: string;
  readonly values: ReadonlyArray<string>;
  readonly value?: string;
}

/** Whether an option is the speed or service tier: Standard beside Fast. */
export function isComposerServiceTierOption(option: {
  readonly id: string;
  readonly displayName: string;
}): boolean {
  return /(service.?tier|speed)/i.test(`${option.id} ${option.displayName}`);
}

/** The first rows a long list shows before "Show more" reveals the rest. */
const FIRST_ROWS = 5;
/** How many rows carry a ⌘ digit hint. */
const SHORTCUT_ROWS = 9;
/** Everything the arrow keys walk: model rows and the Show more row. */
const NAV_SELECTOR = '[role="option"]:not(:disabled), [data-picker-nav]:not(:disabled)';

/** Sentinel meaning “use the provider default” rather than a declared value. */
const DEFAULT_LEVEL_ID = "__default__";
/**
 * The one word for "no level asked for". Nothing is sent, so the provider runs
 * at its own default level; it does not adapt per turn, which "Auto" claimed.
 * The row, its menu and the composer's trigger all say this word.
 */
const DEFAULT_LEVEL_LABEL = "Default";
const STANDARD_TIER_ID = "__standard__";

export interface ComposerModelPickerProps {
  readonly draftScope?: ProjectPickerScope;
  readonly benchmarkScope?: ComposerBenchmarkScope | undefined;
  readonly threadId?: string;
  readonly rememberChoice?: boolean;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly selectedProviderInstanceId?: ProviderInstanceId | undefined;
  readonly selectedModelId?: ProviderModelId | undefined;
  readonly unselectedLabel?: string;
  /** Existing threads return the promise that confirms or refuses the model change. */
  readonly onSelect: (selection: ModelPickerSelection) => void | Promise<void>;
  /**
   * Shift-click (or Shift+Enter, Shift+Space) adds a model to, or takes it
   * out of, the models a start composer also starts the prompt on, keeping
   * the chosen one; they show checked beside it.
   */
  readonly onShiftSelect?: (selection: ModelPickerSelection) => void;
  readonly alsoSelected?: ReadonlyArray<ModelPickerSelection>;
  readonly onOpenSettings?: () => void;
  /**
   * Empty `groups` can mean no instance is ready, or a Project policy hid
   * every ready one. Setup is only the first of those; pass true when ready
   * instances exist before policy so the picker does not send the user to
   * add another provider.
   */
  readonly providersReady?: boolean;
  /** Opens Model roles on Settings › Orchestration, linked from the Octant entry's note. */
  readonly onOpenHarnessSettings?: () => void;
  readonly disabled?: boolean;
  /**
   * The model cannot change for the rest of this thread's life (a completed
   * thread), as opposed to being busy for now. The name is a fact to read, so
   * it keeps its ink; every other disabled picker keeps the disabled look.
   */
  readonly locked?: boolean;
  readonly ariaLabel?: string;
  /**
   * The selected model's declared options, shown beside its configuration
   * choices. Reasoning uses inline segments when they fit and a menu otherwise.
   */
  readonly modelOptions?: ReadonlyArray<ComposerModelPickerModelOption>;
  readonly modelOptionValues?: ProviderModelOptionValues;
  /** Absent leaves model option controls out; undefined restores the default. */
  readonly onModelOptionChange?: (optionId: string, value: string | undefined) => void;
  /**
   * Which side of the trigger the menu opens on. Most composers sit at the
   * bottom of their view, so the menu opens upward by default; a composer
   * that sits mid-screen (Work/Code composer bars, the Chat welcome and
   * Project quick-start forms) passes "bottom" so it opens downward instead.
   */
  readonly menuSide?: "top" | "bottom";
  /**
   * The thread's own choice of the model its agents run on, for a thread a
   * person started or is about to start. Given it, and with Choose agent
   * models per thread on in Settings, the footer gains the Agents row. Absent
   * on a coordinator, a worker and every picker that is not a thread's.
   */
  readonly agentsChoice?: ComposerAgentsChoice | undefined;
}

/** A thread's choice of its agents' model, as its picker reads and saves it. */
export interface ComposerAgentsChoice {
  /** The stored choice; absent is Use Settings. */
  readonly choice: ThreadHelperModel | undefined;
  /** Saves the choice; undefined returns the thread to Settings. */
  readonly onChange: (choice: ThreadHelperModel | undefined) => void | Promise<void>;
}

const FAVORITES_RAIL_ID = "favorites";
const RECENT_RAIL_ID = "recent";
/** One rail entry for every endpoint the native harness drives. */
const OCTANT_RAIL_ID = "octant-harness";
type RailId =
  | ProviderInstanceId
  | typeof FAVORITES_RAIL_ID
  | typeof RECENT_RAIL_ID
  | typeof OCTANT_RAIL_ID;

function railIdFor(group: PickerGroup | undefined): RailId | undefined {
  if (group === undefined) return undefined;
  return group.runtime === "octant-harness" ? OCTANT_RAIL_ID : group.instance.id;
}

export function pickerHasListedModel(groups: ReadonlyArray<PickerGroup>): boolean {
  return groups.some((group) => group.sections.some((section) => section.models.length > 0));
}

export { pickerHasReadyInstance };

function pickerHasBoundCurrent(groups: ReadonlyArray<PickerGroup>): boolean {
  return groups.some(
    (group) => group.hiddenCurrent !== undefined || group.unavailableCurrent !== undefined,
  );
}

interface ModelRow {
  readonly picker: PickerModel;
  readonly sectionId: string;
  readonly sectionLabel: string;
  readonly group: PickerGroup;
}

/** Maps a reasoning/effort level label to 1–4 visual signal bars. */
function effortSignalBars(level: string | undefined): 1 | 2 | 3 | 4 | undefined {
  if (level === undefined) return undefined;
  const normalized = level.trim().toLowerCase();
  if (normalized === "minimal" || normalized === "low" || normalized === "fast") return 1;
  if (normalized === "medium" || normalized === "default" || normalized === "balanced") return 2;
  if (normalized === "high") return 3;
  if (
    normalized === "max" ||
    normalized === "ultra" ||
    normalized === "xhigh" ||
    normalized === "extra high" ||
    normalized === "extra-high" ||
    normalized === "highest"
  ) {
    return 4;
  }
  return undefined;
}

export function ComposerModelPicker(input: ComposerModelPickerProps) {
  const [open, setOpen] = useState(false);
  const pickerElement = useRef<HTMLDivElement>(null);
  const composerOffset = useComposerPopupOffset(open, pickerElement);
  const bound = input.benchmarkScope;
  const projectScope: ProjectPickerScope | undefined =
    input.draftScope ??
    (bound !== undefined &&
    input.threadId !== undefined &&
    (bound.kind === "code" || bound.kind === "work")
      ? { mode: bound.kind, threadId: input.threadId, projectId: bound.projectId }
      : undefined);
  const groups = useProjectModels(input.groups, open, projectScope);
  const props = { ...input, groups };
  const [selectionPending, setSelectionPending] = useState(false);
  const controlsDisabled = props.disabled === true || props.locked === true || selectionPending;
  // The Agents row is the thread's and not the model's: it shows only where
  // the caller gave the thread's choice and Settings lets a thread choose.
  const agentsSettings = useAgentsModelSettings();
  const agents =
    props.agentsChoice !== undefined && agentsSettings?.perThread === true
      ? { ...props.agentsChoice, settings: agentsSettings }
      : undefined;
  // The picker's list while it chooses the agents' model instead of the thread's.
  const [agentsListOpen, setAgentsListOpen] = useState(false);
  const agentsList = agents !== undefined && agentsListOpen;
  const agentsRowElement = useRef<HTMLButtonElement>(null);
  const agentsListNow = useRef(agentsList);
  agentsListNow.current = agentsList;
  // A request from outside the picker (the limit notice under a compaction)
  // opens it; the count it mounted with is no request.
  // Only the active pane's thread composer answers: the scope spans the whole
  // workspace, and every other picker under it is gated off.
  const { modelPickerNonce, visible } = useComposerContextMeterScope();
  const seenModelPickerNonce = useRef(modelPickerNonce);
  useEffect(() => {
    if (modelPickerNonce === seenModelPickerNonce.current) return;
    seenModelPickerNonce.current = modelPickerNonce;
    if (visible && !controlsDisabled) setOpen(true);
  }, [modelPickerNonce, visible, controlsDisabled]);
  const modelsElement = useRef<HTMLDivElement>(null);
  const railReasonId = useId();
  const [fadeBottom, setFadeBottom] = useState(false);
  const [query, setQuery] = useState("");
  const [catalogFilter, setCatalogFilter] = useState<string | undefined>(undefined);
  // The list whose "Show more" was pressed; any other list starts short again.
  const [expandedKey, setExpandedKey] = useState<string | undefined>(undefined);
  const searchElement = useRef<HTMLInputElement>(null);
  const clearSearch = () => {
    setQuery("");
    searchElement.current?.focus();
  };
  // Back and Escape leave the agents' list for the footer it was opened from.
  const leaveAgentsList = () => {
    setAgentsListOpen(false);
    setQuery("");
    requestAnimationFrame(() => agentsRowElement.current?.focus());
  };
  const leaveAgentsListNow = useRef(leaveAgentsList);
  leaveAgentsListNow.current = leaveAgentsList;
  // The row that opened the list leaves with the footer, so the keyboard
  // lands on the list's search field.
  useEffect(() => {
    if (!agentsList) return;
    const frame = requestAnimationFrame(() => searchElement.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [agentsList]);
  // The latest rows that carry a ⌘ digit and the function that chooses one; the
  // document listener below reads them so it is bound once per open.
  const shortcuts = useRef<{
    readonly rows: ReadonlyArray<ModelRow>;
    readonly choose: (row: ModelRow) => void;
  }>({ rows: [], choose: () => undefined });
  const [favorites, setFavorites] = useState<ReadonlySet<string>>(() => readModelFavorites());
  const [recentModels, setRecentModels] = useState<ReadonlyArray<string>>(() => readRecentModels());
  const ariaLabel = props.ariaLabel ?? "Provider and model";
  const verifyTools = useModelToolVerifier();
  // The key of the model being verified, and what the last request found.
  const [verifyingTools, setVerifyingTools] = useState<string>();
  const [toolVerifyNotes, setToolVerifyNotes] = useState<Readonly<Record<string, string>>>({});

  const selectedGroup = useMemo(
    () =>
      props.groups.find((group) => group.instance.id === props.selectedProviderInstanceId) ??
      props.groups[0],
    [props.groups, props.selectedProviderInstanceId],
  );
  const [activeRailId, setActiveRailId] = useState<RailId | undefined>(railIdFor(selectedGroup));
  // The effort chord opens the menu with the keyboard on the Reasoning row.
  const [focusReasoning, setFocusReasoning] = useState(false);
  const reasoningElement = useRef<HTMLDivElement>(null);
  const { keybindings } = useKeybindings();
  const keybindingsNow = useRef(keybindings);
  keybindingsNow.current = keybindings;
  // What the composer's chords reach once the model's options are known; the
  // empty picker answers none of them.
  const chordTarget = useRef<ChordTarget>(NO_CHORD_TARGET);
  const harnessGroups = useMemo(
    () => props.groups.filter((group) => group.runtime === "octant-harness"),
    [props.groups],
  );
  const rooms = useProviderRooms();
  // What each account in the rail has left, drawn as a ring round its logo.
  // Read for the accounts the menu lists, so a ring never depends on which
  // accounts the window handed the shared reading.
  const planUsage = usePlanUsageReading();
  const usageByInstance = useMemo(
    () =>
      new Map(
        accountUsageLines(
          planUsage.snapshot?.entries ?? [],
          planUsage.now,
          props.groups.map((group) => group.instance),
        ).map((line) => [String(line.instance.id), line] as const),
      ),
    [planUsage, props.groups],
  );
  // Accounts with room come first and the ones at their limit last; within
  // each, the person's own provider order stands (the sort is stable).
  const railGroups = useMemo(
    () =>
      props.groups
        .filter((group) => group.runtime !== "octant-harness")
        .sort(
          (a, b) =>
            Number(isConstrained(roomOf(rooms, String(a.instance.id)))) -
            Number(isConstrained(roomOf(rooms, String(b.instance.id)))),
        ),
    [props.groups, rooms],
  );
  // The Octant entry sits where the first harness endpoint sat in the user's
  // provider order, so folding endpoints together does not move Octant to
  // the front or the back on its own.
  const octantRailIndex = props.groups.findIndex((group) => group.runtime === "octant-harness");

  useEffect(() => {
    if (!open) return;
    // Provider discovery is live and can replace the groups array while the
    // menu is open. Keep the rail the user chose as long as that entry still
    // exists; resetting to the selected model on every refresh made the pane
    // appear to bounce between providers under the pointer. Reconcile only
    // when the active entry was actually removed.
    setActiveRailId((current) => {
      const stillAvailable =
        current === FAVORITES_RAIL_ID ||
        current === RECENT_RAIL_ID ||
        (current === OCTANT_RAIL_ID && harnessGroups.length > 0) ||
        (current !== undefined && props.groups.some((group) => group.instance.id === current));
      return stillAvailable ? current : (railIdFor(selectedGroup) ?? railIdFor(props.groups[0]));
    });
  }, [open, props.groups, selectedGroup, harnessGroups.length]);

  // While the picker is open, ⌘1…⌘9 choose the numbered row, and a printable key
  // typed anywhere inside it goes to the search field. Nothing is bound while it
  // is closed, so no shortcut is global.
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      // Escape leaves the agents' list first; a second Escape closes the picker.
      if (event.key === "Escape" && agentsListNow.current) {
        event.preventDefault();
        event.stopPropagation();
        leaveAgentsListNow.current();
        return;
      }
      const apple = isApplePlatform();
      const providerStep = eventRunsKeybinding(
        keybindingsNow.current,
        "model-picker-next-provider",
        event,
        apple,
      )
        ? 1
        : eventRunsKeybinding(
              keybindingsNow.current,
              "model-picker-previous-provider",
              event,
              apple,
            )
          ? -1
          : 0;
      if (providerStep !== 0) {
        event.preventDefault();
        event.stopPropagation();
        chordTarget.current.stepProvider(providerStep);
        return;
      }
      const modPressed = apple
        ? event.metaKey && !event.ctrlKey
        : (event.ctrlKey && !event.metaKey) || (event.metaKey && !event.ctrlKey);
      if (modPressed && !event.altKey && /^[1-9]$/.test(event.key)) {
        const row = shortcuts.current.rows[Number(event.key) - 1];
        event.preventDefault();
        event.stopPropagation();
        if (row !== undefined) shortcuts.current.choose(row);
        return;
      }
      const target = event.target;
      if (
        !(target instanceof HTMLElement) ||
        target.closest(".composer-model-picker__menu") === null ||
        event.key.length !== 1 ||
        event.key === " " ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        target.closest("input, textarea, select, [contenteditable]") !== null
      )
        return;
      event.preventDefault();
      setQuery((current) => current + event.key);
      searchElement.current?.focus();
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  // A model with more settings can shrink the list while the picker stays open.
  useEffect(() => {
    if (!open) return;
    let frame = 0;
    let tries = 0;
    const settle = () => {
      const list = modelsElement.current;
      if (list === null) {
        // The popup mounts through a portal a frame or two after `open`.
        if (tries < 10) {
          tries += 1;
          frame = requestAnimationFrame(settle);
        }
        return;
      }
      showChosenRow(list);
    };
    frame = requestAnimationFrame(settle);
    return () => cancelAnimationFrame(frame);
  }, [open, props.selectedModelId, props.selectedProviderInstanceId]);

  // Keep the bottom fade visible only while additional model rows remain below
  // the scroll viewport so short lists and scrolled-to-end lists stay crisp.
  useLayoutEffect(() => {
    if (!open) return;
    const element = modelsElement.current;
    if (element === null) return;
    const syncFade = () => {
      setFadeBottom(element.scrollHeight - element.scrollTop - element.clientHeight > 2);
    };
    syncFade();
    element.addEventListener("scroll", syncFade, { passive: true });
    if (typeof ResizeObserver === "undefined") {
      return () => element.removeEventListener("scroll", syncFade);
    }
    const observer = new ResizeObserver(syncFade);
    observer.observe(element);
    return () => {
      element.removeEventListener("scroll", syncFade);
      observer.disconnect();
    };
  }, [open, activeRailId, catalogFilter, expandedKey, query, props.groups]);

  useThreadControlNavigation(props.threadId, "provider", () => {
    if (controlsDisabled) return;
    setQuery("");
    setCatalogFilter(undefined);
    setFavorites(readModelFavorites());
    setRecentModels(readRecentModels());
    setActiveRailId(railIdFor(selectedGroup) ?? railIdFor(props.groups[0]));
    setOpen(true);
  });

  // The model and effort chords open this picker; the person still picks.
  function openFromChord(onReasoning: boolean): boolean {
    if (controlsDisabled || !chordTarget.current.listed) return false;
    setQuery("");
    setCatalogFilter(undefined);
    setExpandedKey(undefined);
    setFavorites(readModelFavorites());
    setRecentModels(readRecentModels());
    setActiveRailId(railIdFor(selectedGroup) ?? railIdFor(props.groups[0]));
    setFocusReasoning(onReasoning && chordTarget.current.hasLevels);
    setOpen(true);
    return true;
  }
  useComposerControl("model", () => openFromChord(false));
  useComposerControl("effort", () => openFromChord(true));
  useComposerControl("effort-up", () => !controlsDisabled && chordTarget.current.stepEffort(1));
  useComposerControl("effort-down", () => !controlsDisabled && chordTarget.current.stepEffort(-1));
  useEffect(() => {
    if (!open || !focusReasoning) return;
    const frame = requestAnimationFrame(() => {
      const target =
        reasoningElement.current?.querySelector<HTMLElement>('button[aria-haspopup="menu"]') ??
        reasoningElement.current?.querySelector<HTMLElement>('button[aria-pressed="true"]') ??
        reasoningElement.current?.querySelector<HTMLElement>("button");
      target?.focus();
      setFocusReasoning(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [open, focusReasoning]);
  // The rail scrolls inside the picker, and stepping providers from the
  // keyboard moves its choice without moving focus: a provider under the
  // rail's fold was chosen out of sight.
  useEffect(() => {
    if (!open) return;
    searchElement.current
      ?.closest('[role="dialog"]')
      ?.querySelector<HTMLElement>('.composer-model-picker__rail [aria-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeRailId]);

  chordTarget.current = NO_CHORD_TARGET;

  if (!pickerHasListedModel(props.groups) && !pickerHasBoundCurrent(props.groups)) {
    const providerReady = props.providersReady === true || pickerHasReadyInstance(props.groups);
    const offerSetup = props.onOpenSettings !== undefined && !providerReady;
    if (!offerSetup) {
      return (
        <div className="composer-model-picker composer-model-picker--empty">
          <OctantButton
            aria-label={ariaLabel}
            className="composer-model-picker__trigger window-no-drag"
            disabled
            size="sm"
            title="Configure and check a provider in Settings."
            type="button"
            variant="bare"
          >
            <span className="composer-model-picker__trigger-label">
              {providerReady ? "No models available" : "No provider ready"}
            </span>
          </OctantButton>
        </div>
      );
    }
    return (
      <div className="composer-model-picker composer-model-picker--empty">
        <OctantButton
          aria-label="Set up a provider"
          variant="default"
          className="window-no-drag composer-model-picker__setup"
          disabled={controlsDisabled}
          onClick={props.onOpenSettings}
          size="sm"
          type="button"
        >
          <span className="composer-model-picker__trigger-label">
            Set up<span className="composer-model-picker__setup-detail"> a provider</span>
          </span>
        </OctantButton>
      </div>
    );
  }

  const trimmedQuery = query.trim().toLowerCase();
  const searching = trimmedQuery !== "";
  const octantActive = !searching && activeRailId === OCTANT_RAIL_ID;
  const activeGroup =
    props.groups.find((group) => group.instance.id === activeRailId) ??
    (activeRailId === OCTANT_RAIL_ID ? harnessGroups[0] : undefined) ??
    props.groups[0]!;
  const describedLabel = selectedModelLabel(
    props.groups,
    props.selectedProviderInstanceId,
    props.selectedModelId,
  );
  const selectedLabel =
    // A model nobody described carries its own id as its display name.
    (describedLabel === undefined || describedLabel === String(props.selectedModelId)
      ? props.selectedModelId === undefined
        ? undefined
        : readableModelId(String(props.selectedModelId))
      : describedLabel) ??
    props.unselectedLabel ??
    selectedGroup?.sections[0]?.models[0]?.model.displayName ??
    selectedGroup?.instance.displayName ??
    "Choose model";
  // The inline level control shows only when the caller owns the option value
  // and the selected model actually declares a reasoning/effort option.
  const selectedModel = findPickerModel(
    props.groups,
    props.selectedProviderInstanceId === undefined || props.selectedModelId === undefined
      ? undefined
      : {
          providerInstanceId: props.selectedProviderInstanceId,
          modelId: props.selectedModelId,
        },
  );
  // The model the list marks as chosen: the thread's, or its agents' while
  // the list chooses theirs.
  const pickedAgentsModel = agents?.choice?.kind === "model" ? agents.choice : undefined;
  const listedProviderInstanceId = agentsList
    ? pickedAgentsModel?.providerInstanceId
    : props.selectedProviderInstanceId;
  const listedModelId = agentsList ? pickedAgentsModel?.modelId : props.selectedModelId;
  const declaredOptions = selectedModel?.model.options ?? [];
  const configuration = selectedModel?.model.configuration;
  const configuredModels =
    selectedGroup === undefined || configuration === undefined
      ? []
      : flattenModels(selectedGroup).filter(
          (row) =>
            row.picker.unavailableReason === undefined &&
            row.picker.model.configuration?.family === configuration.family,
        );
  const modelOptions =
    props.modelOptions ??
    declaredOptions.flatMap((option) =>
      option.kind === "selection"
        ? [
            {
              id: option.id,
              displayName: option.displayName,
              values: option.values,
              ...(props.modelOptionValues?.[option.id] === undefined
                ? {}
                : { value: props.modelOptionValues[option.id] }),
            },
          ]
        : [],
    );
  const levelOption = modelOptions.find(isComposerReasoningOption);
  const selectedModelOptionValues: ProviderModelOptionValues =
    props.modelOptionValues ??
    Object.fromEntries(
      modelOptions.flatMap((option) =>
        option.value === undefined ? [] : ([[option.id, option.value]] as const),
      ),
    );
  const tierOption = modelOptions.find(
    (option) => !isComposerReasoningOption(option) && isComposerServiceTierOption(option),
  );
  const extraOptions =
    props.onModelOptionChange === undefined
      ? []
      : modelOptions.filter((option) => option !== levelOption && option !== tierOption);
  // Standard is the provider's own choice, so it is the segment for "no value"
  // unless the provider also declares a value of that name.
  const tierSegments: ReadonlyArray<ChoiceSegment> =
    tierOption === undefined
      ? []
      : [
          {
            id: STANDARD_TIER_ID,
            label: "Standard",
            value: tierOption.values.includes("standard") ? "standard" : undefined,
          },
          ...tierOption.values
            .filter((value) => value !== "standard")
            .map((value) => ({
              id: value,
              label: levelLabel(value),
              value,
              ...(value === "fast" || value === "priority" ? { fast: true } : {}),
            })),
        ];
  const tierSelectedId =
    tierOption?.value !== undefined &&
    tierSegments.some((segment) => segment.id === tierOption.value)
      ? tierOption.value
      : STANDARD_TIER_ID;
  const levelValue =
    levelOption !== undefined &&
    levelOption.value !== undefined &&
    levelOption.values.includes(levelOption.value)
      ? levelOption.value
      : DEFAULT_LEVEL_ID;
  // The trigger names the level wherever the footer offers it, in the footer's
  // own word, so "Default" reads the same in both places. A picker that cannot
  // set options (Settings, a helper's role) names only a level someone chose.
  const triggerLevel =
    levelOption === undefined ||
    (props.onModelOptionChange === undefined && levelValue === DEFAULT_LEVEL_ID)
      ? undefined
      : levelValue === DEFAULT_LEVEL_ID
        ? DEFAULT_LEVEL_LABEL
        : levelLabel(levelValue);
  // The providers in the rail's order, Octant where it is drawn: the provider
  // chords step through these, never Favorites or Recent.
  const providerRailIds: Array<RailId> = [];
  railGroups.forEach((group, index) => {
    if (harnessGroups.length > 0 && index === Math.min(octantRailIndex, railGroups.length)) {
      providerRailIds.push(OCTANT_RAIL_ID);
    }
    providerRailIds.push(group.instance.id);
  });
  if (harnessGroups.length > 0 && octantRailIndex >= railGroups.length) {
    providerRailIds.push(OCTANT_RAIL_ID);
  }
  const levelStops: ReadonlyArray<string | undefined> =
    levelOption === undefined ? [] : [undefined, ...orderedLevels(levelOption.values)];
  chordTarget.current = {
    listed: true,
    hasLevels: levelOption !== undefined && props.onModelOptionChange !== undefined,
    // One step along the Reasoning row, through the command a pick sends.
    stepEffort: (step) => {
      if (levelOption === undefined || props.onModelOptionChange === undefined) return false;
      const current = levelStops.indexOf(levelValue === DEFAULT_LEVEL_ID ? undefined : levelValue);
      const next = current + step;
      if (current < 0 || next < 0 || next >= levelStops.length) return false;
      changeModelOption(levelOption.id, levelStops[next]);
      return true;
    },
    stepProvider: (step) => {
      if (providerRailIds.length === 0) return;
      const current = activeRailId === undefined ? -1 : providerRailIds.indexOf(activeRailId);
      const next =
        current < 0
          ? step > 0
            ? 0
            : providerRailIds.length - 1
          : (current + step + providerRailIds.length) % providerRailIds.length;
      setQuery("");
      setCatalogFilter(undefined);
      setActiveRailId(providerRailIds[next]);
    },
  };
  const recentActive = !searching && activeRailId === RECENT_RAIL_ID;
  const favoritesActive = !searching && activeRailId === FAVORITES_RAIL_ID;
  const mixedList = searching || favoritesActive || recentActive || octantActive;
  // With a search query, matches span every provider; the Favorites rail entry
  // lists starred models across providers; otherwise the list shows the active
  // provider's models.
  const allModels: ReadonlyArray<ModelRow> = searching
    ? props.groups.flatMap((group) =>
        flattenModels(group).filter((row) => matchesQuery(row, trimmedQuery)),
      )
    : recentActive
      ? props.groups
          .flatMap((group) => flattenModels(group))
          .filter((row) =>
            recentModels.includes(modelFavoriteKey(row.group.instance.id, row.picker.model.id)),
          )
          .sort(
            (a, b) =>
              recentModels.indexOf(modelFavoriteKey(a.group.instance.id, a.picker.model.id)) -
              recentModels.indexOf(modelFavoriteKey(b.group.instance.id, b.picker.model.id)),
          )
      : favoritesActive
        ? props.groups.flatMap((group) =>
            flattenModels(group).filter((row) =>
              favorites.has(modelFavoriteKey(group.instance.id, row.picker.model.id)),
            ),
          )
        : octantActive
          ? harnessGroups.flatMap((group) => flattenModels(group))
          : flattenModels(activeGroup);
  // One OpenCode or router instance fronts many upstream catalogs, so its pane
  // is where "which of these hundred models is a Qwen model" gets answered. A
  // provider serving a single catalog gains nothing from the split.
  const catalogs =
    searching || favoritesActive || recentActive || octantActive ? [] : pickerCatalogs(activeGroup);
  const filteringCatalog = catalogs.length > 1 ? catalogFilter : undefined;
  const models: ReadonlyArray<ModelRow> =
    filteringCatalog === undefined
      ? allModels
      : allModels.filter((row) => row.picker.catalog === filteringCatalog);
  const blocks: ReadonlyArray<{
    readonly catalog: string | undefined;
    readonly rows: ReadonlyArray<ModelRow>;
  }> = octantActive
    ? groupByEndpoint(models)
    : catalogs.length > 1 && filteringCatalog === undefined
      ? groupByCatalog(models, catalogs)
      : [{ catalog: undefined, rows: models }];
  // A long list shows its first rows and a quiet "Show more"; the list scrolls
  // inside the fixed frame, so revealing the rest never grows it. A search
  // shows every match, and the chosen model is never left behind the fold.
  const listKey = `${String(activeRailId)}:${filteringCatalog ?? ""}`;
  const orderedRows = blocks.flatMap((block) => block.rows);
  const selectedPosition = orderedRows.findIndex(
    (row) =>
      listedProviderInstanceId === row.group.instance.id && listedModelId === row.picker.model.id,
  );
  const rowLimit =
    searching || expandedKey === listKey
      ? orderedRows.length
      : Math.max(FIRST_ROWS, selectedPosition + 1);
  const hiddenRowCount = Math.max(0, orderedRows.length - rowLimit);
  let rowBudget = rowLimit;
  const shownBlocks = blocks
    .map((block) => {
      const rows = block.rows.slice(0, rowBudget);
      rowBudget -= rows.length;
      return { catalog: block.catalog, rows };
    })
    .filter((block) => block.rows.length > 0);
  const rowKeyOf = (row: ModelRow) =>
    `${String(row.group.instance.id)}:${row.sectionLabel}:${String(row.picker.model.id)}`;
  // Only rows that can be chosen are numbered, so ⌘N always lands on a model.
  const shortcutRows = shownBlocks
    .flatMap((block) => block.rows)
    .filter((row) => row.picker.unavailableReason === undefined)
    .slice(0, SHORTCUT_ROWS);

  function changeModelOption(id: string, value: string | undefined) {
    if (
      props.rememberChoice !== false &&
      props.selectedProviderInstanceId !== undefined &&
      props.selectedModelId !== undefined
    ) {
      rememberModelChoice(
        { providerInstanceId: props.selectedProviderInstanceId, modelId: props.selectedModelId },
        { id, value },
      );
    }
    props.onModelOptionChange?.(id, value);
  }

  function toggleFavorite(key: string) {
    setFavorites((current) => {
      const next = toggleModelFavorite(current, key);
      writeModelFavorites(next);
      return next;
    });
  }

  function selectModel(selection: ModelPickerSelection) {
    if (controlsDisabled) return;
    const confirmation = props.onSelect(selection);
    if (confirmation === undefined) return;
    // A second axis must use the pairing the parent confirmed. The parent
    // reports refusals; either outcome releases the controls for another try.
    setSelectionPending(true);
    void confirmation.then(
      () => setSelectionPending(false),
      () => setSelectionPending(false),
    );
  }

  function chooseRow(row: ModelRow) {
    if (row.picker.unavailableReason !== undefined) return;
    if (agentsList && agents !== undefined) {
      if (controlsDisabled) return;
      // Choosing the model already picked keeps its reasoning level.
      const kept =
        pickedAgentsModel !== undefined &&
        String(pickedAgentsModel.providerInstanceId) === String(row.group.instance.id) &&
        String(pickedAgentsModel.modelId) === String(row.picker.model.id)
          ? pickedAgentsModel.reasoning
          : undefined;
      void agents.onChange({
        kind: "model",
        providerInstanceId: row.group.instance.id,
        modelId: row.picker.model.id,
        ...(kept === undefined ? {} : { reasoning: kept }),
      });
      leaveAgentsList();
      return;
    }
    // The menu stays open: the next thing a person often does is set
    // the reasoning level for the model they just chose.
    chooseModel({
      providerInstanceId: row.group.instance.id,
      modelId: row.picker.model.id,
    });
  }
  function chooseModel(selection: ModelPickerSelection) {
    if (controlsDisabled) return;
    // A Project-only row must not become the default for another folder.
    if (findPickerModel(input.groups, selection) !== undefined) {
      rememberModel(selection.providerInstanceId, selection.modelId);
      if (props.rememberChoice !== false) rememberModelChoice(selection);
    }
    selectModel(selection);
  }
  shortcuts.current = { rows: shortcutRows, choose: chooseRow };

  function showMore() {
    const before = modelsElement.current?.querySelectorAll(NAV_SELECTOR).length ?? 0;
    setExpandedKey(listKey);
    // The button that was pressed leaves with the fold; focus moves to the
    // first row it revealed so the keyboard keeps its place.
    requestAnimationFrame(() => {
      const next = modelsElement.current?.querySelectorAll<HTMLElement>(NAV_SELECTOR)[before - 1];
      next?.focus({ preventScroll: true });
      next?.scrollIntoView?.({ block: "nearest" });
    });
  }

  function renderModelRow(row: ModelRow, showCatalog: boolean) {
    const { picker, sectionId, sectionLabel, group } = row;
    const modelId = picker.model.id;
    const favoriteKey = modelFavoriteKey(group.instance.id, modelId);
    const favorited = favorites.has(favoriteKey);
    const selected =
      (listedProviderInstanceId === group.instance.id && listedModelId === modelId) ||
      (!agentsList &&
        (props.alsoSelected ?? []).some(
          (each) =>
            String(each.providerInstanceId) === String(group.instance.id) &&
            String(each.modelId) === String(modelId),
        ));
    const unavailable = picker.unavailableReason !== undefined;
    // The generic "all models" section adds nothing next to the provider name;
    // only informative sections get a suffix. The catalog is left out when a
    // heading directly above the row already names it.
    // A mixed list (Favorites, Recent, a search) names the account under the
    // model: two accounts of one provider share a mark.
    const detail = [
      searching || favoritesActive || recentActive ? group.instance.displayName : undefined,
      showCatalog ? picker.catalog : undefined,
      sectionId === "all-models" ||
      sectionId === "tool-capable" ||
      sectionLabel === group.instance.displayName
        ? undefined
        : sectionLabel,
    ]
      .filter((part): part is string => part !== undefined)
      .join(" · ");
    const shortcutIndex = shortcutRows.findIndex((entry) => rowKeyOf(entry) === rowKeyOf(row));
    // A Chat-only model on an endpoint Octant drives can be proven otherwise.
    // Work and Code list it disabled, so the action is always there; Chat lists
    // every model, so only the one in use carries it.
    const verifyKey = `${String(group.instance.id)}:${String(modelId)}`;
    const verifyNote = toolVerifyNotes[verifyKey];
    const offersToolVerification =
      verifyTools !== undefined &&
      picker.toolsVerifiable === true &&
      (unavailable || selected || verifyNote !== undefined);
    // The chosen model is a check, never a fill: a fill means only that the
    // pointer or keyboard is on the row. The mark is what opening scrolls to.
    const chosen = listedProviderInstanceId === group.instance.id && listedModelId === modelId;
    return (
      <div
        className="composer-model-picker__row"
        data-chosen={chosen ? "true" : undefined}
        key={rowKeyOf(row)}
      >
        <OctantListboxOption
          aria-label={presentedModelName(picker.model)}
          aria-description={detail === "" ? undefined : detail}
          aria-keyshortcuts={shortcutIndex < 0 ? undefined : `Meta+${shortcutIndex + 1}`}
          className={`composer-model-picker__model${unavailable ? " composer-model-picker__model--unavailable" : ""}`}
          disabled={unavailable || controlsDisabled}
          onClick={(event) => {
            const addTo = agentsList ? undefined : props.onShiftSelect;
            if (event.shiftKey && addTo !== undefined && !unavailable && !controlsDisabled) {
              addTo({ providerInstanceId: group.instance.id, modelId });
              return;
            }
            chooseRow(row);
          }}
          onKeyDown={(event) => {
            // Not every browser carries Shift into the click a key makes, so
            // the keyboard's way to add a model is read from the key itself.
            const addTo = agentsList ? undefined : props.onShiftSelect;
            if (
              addTo === undefined ||
              !event.shiftKey ||
              (event.key !== "Enter" && event.key !== " ") ||
              unavailable ||
              controlsDisabled
            ) {
              return;
            }
            event.preventDefault();
            addTo({ providerInstanceId: group.instance.id, modelId });
          }}
          selected={selected}
          title={picker.unavailableReason}
          variant="ghost"
        >
          {/* Mixed lists (search, Favorites, Recent, Octant Harness) keep each
              row's provider mark; a single-provider tab omits the repeated logo
              so model names scan cleanly. */}
          {mixedList ? (
            <ProviderGlyph
              className="composer-model-picker__model-glyph"
              displayName={group.instance.displayName}
              driverKind={group.instance.driverKind}
              size={15}
            />
          ) : null}
          <span className="composer-model-picker__model-copy">
            <span className="composer-model-picker__model-title">
              <span className="oct-menu-option composer-model-picker__model-name">
                {presentedModelName(picker.model)}
              </span>
            </span>
            {detail === "" ? null : (
              <span className="composer-model-picker__model-detail">{detail}</span>
            )}
          </span>
          {/* The chosen model carries a check just before its ⌘ digit so both
              keep the row's trailing edge. */}
          {selected && !unavailable ? (
            <Check aria-hidden="true" className="composer-model-picker__model-check" size={16} />
          ) : null}
          {/* A Chat-only model that can be verified says so once, in the
              "Chat only · Verify tools" line under it. */}
          {unavailable &&
          !(
            offersToolVerification &&
            compactUnavailableLabel(picker.unavailableReason) === "Chat only"
          ) ? (
            <OctantBadge className="composer-model-picker__model-badge" variant="secondary">
              {compactUnavailableLabel(picker.unavailableReason)}
            </OctantBadge>
          ) : shortcutIndex < 0 ? null : (
            <OctantKbd className="composer-model-picker__hint" decorative form="bare">
              {`⌘${shortcutIndex + 1}`}
            </OctantKbd>
          )}
        </OctantListboxOption>
        {offersToolVerification ? (
          <div className="composer-model-picker__verify">
            {verifyNote === "Tools verified." ? (
              <span>{verifyNote}</span>
            ) : (
              <>
                <ChatOnlyVerify
                  disabled={verifyingTools !== undefined}
                  onVerify={() => {
                    setVerifyingTools(verifyKey);
                    void verifyTools(group.instance.id, modelId)
                      .then((outcome) =>
                        setToolVerifyNotes((notes) => ({
                          ...notes,
                          [verifyKey]:
                            outcome === "supported"
                              ? "Tools verified."
                              : outcome === "unsupported"
                                ? "Did not call the test tool."
                                : "Could not verify tools.",
                        })),
                      )
                      .finally(() => setVerifyingTools(undefined));
                  }}
                  subject={`${picker.model.displayName} (${group.instance.displayName})`}
                  verifying={verifyingTools === verifyKey}
                />
                {verifyNote === undefined ? null : <span>{verifyNote}</span>}
              </>
            )}
          </div>
        ) : null}
        <OctantButton
          aria-label={`${favorited ? "Remove" : "Add"} ${picker.model.displayName} (${group.instance.displayName}) ${favorited ? "from" : "to"} favorites`}
          aria-pressed={favorited}
          className={`composer-model-picker__star${favorited ? " composer-model-picker__star--on" : ""}`}
          onClick={(event) => {
            event.stopPropagation();
            toggleFavorite(favoriteKey);
          }}
          title={`${favorited ? "Remove" : "Add"} ${picker.model.displayName} (${group.instance.displayName}) ${favorited ? "from" : "to"} favorites`}
          type="button"
          variant="bare"
        >
          <Star aria-hidden="true" weight={favorited ? "fill" : "regular"} size={16} />
        </OctantButton>
      </div>
    );
  }

  function renderRailItem(group: PickerGroup) {
    const active = !searching && group.instance.id === activeRailId;
    const room = roomOf(rooms, String(group.instance.id));
    const readiness = readinessState(group.readiness);
    const usage = isConstrained(room)
      ? room.standing === "limited"
        ? { words: "Usage limit reached", usable: false }
        : { words: "Near usage limit", usable: true }
      : undefined;
    // Both are said when both hold: a degraded account at its limit was named
    // "Degraded" alone, and nothing else on the rail tells of the limit.
    const state =
      readiness !== undefined && usage !== undefined
        ? {
            words: `${readiness.words}, ${usage.words.charAt(0).toLowerCase()}${usage.words.slice(1)}`,
            usable: readiness.usable && usage.usable,
          }
        : (readiness ??
          usage ??
          (group.unavailableNote === undefined
            ? undefined
            : { words: "Not available in this thread", usable: false }));
    const name =
      state === undefined
        ? group.instance.displayName
        : `${group.instance.displayName}: ${state.words}`;
    // The host's own sentence says what to do about it (a command to run, a
    // version to install); the name keeps to the state.
    const reason =
      group.unavailableNote ?? (group.readiness === "ready" ? undefined : group.readinessReason);
    // A tooltip is not read with the item, so the sentence is its description too.
    const reasonId =
      reason === undefined ? undefined : `${railReasonId}-${String(group.instance.id)}`;
    // What the account has left, one line per window, said as well as drawn:
    // the ring alone would be the colour and the length of an arc.
    const usageLine = usageByInstance.get(String(group.instance.id));
    const usageWords = usageLine === undefined ? [] : usageWindowLines(usageLine);
    const usageId =
      usageLine === undefined ? undefined : `${railReasonId}-usage-${String(group.instance.id)}`;
    const describedBy = [usageId, reasonId].filter((id) => id !== undefined).join(" ");
    const accent = providerAccountAccent(group.instance);
    return (
      <OctantTooltip
        key={String(group.instance.id)}
        label={
          <>
            {name}
            {usageWords.map((words) => (
              <Fragment key={words}>
                <br />
                {words}
              </Fragment>
            ))}
            {reason === undefined ? null : (
              <>
                <br />
                {reason}
              </>
            )}
          </>
        }
        side="right"
      >
        <OctantListboxOption
          aria-describedby={describedBy === "" ? undefined : describedBy}
          aria-label={name}
          className={`composer-model-picker__rail-item${active ? " composer-model-picker__rail-item--active" : ""}`}
          data-unavailable={state?.usable === false ? "true" : undefined}
          onClick={() => {
            setQuery("");
            setCatalogFilter(undefined);
            setActiveRailId(group.instance.id);
          }}
          selected={active}
        >
          <ProviderGlyph
            displayName={group.instance.displayName}
            driverKind={group.instance.driverKind}
            size={16}
          />
          {usageLine === undefined ? null : <RailUsage fit="logo" line={usageLine} />}
          {/* The account's own colour, which the person picked to tell two
              accounts of one provider apart. It is an identity mark and never
              a state; the name in the tooltip tells the two apart in words. */}
          {accent === undefined ? null : (
            <span
              aria-hidden="true"
              className="composer-model-picker__rail-accent"
              data-accent={accent}
            />
          )}
          {usageId === undefined ? null : (
            <span hidden id={usageId}>
              {`${usageWords.join(". ")}.`}
            </span>
          )}
          {reasonId === undefined ? null : (
            <span hidden id={reasonId}>
              {reason}
            </span>
          )}
        </OctantListboxOption>
      </OctantTooltip>
    );
  }

  function renderOctantRailItem() {
    const active = octantActive;
    // Octant is usable while any endpoint it drives is; it names the first
    // endpoint that is not ready and that endpoint's state, so a fault is never
    // hidden behind it and never reads as Octant's own.
    const states = harnessGroups.map((group) => readinessState(group.readiness));
    const faulty = harnessGroups.find((group) => readinessState(group.readiness) !== undefined);
    const worst = faulty === undefined ? undefined : readinessState(faulty.readiness);
    const usable = states.some((state) => state === undefined || state.usable);
    const name =
      faulty === undefined || worst === undefined
        ? "Octant"
        : `Octant: ${faulty.instance.displayName}, ${worst.words.charAt(0).toLowerCase()}${worst.words.slice(1)}`;
    return (
      <OctantTooltip
        key={OCTANT_RAIL_ID}
        label={worst === undefined ? "Octant — native harness" : `${name} — native harness`}
        side="right"
      >
        <OctantListboxOption
          aria-label={name}
          className={`composer-model-picker__rail-item composer-model-picker__rail-item--octant${active ? " composer-model-picker__rail-item--active" : ""}`}
          data-unavailable={usable ? undefined : "true"}
          onClick={() => {
            setQuery("");
            setCatalogFilter(undefined);
            setActiveRailId(OCTANT_RAIL_ID);
          }}
          selected={active}
        >
          <ProviderGlyph displayName="Octant" driverKind="octant-harness" size={16} />
        </OctantListboxOption>
      </OctantTooltip>
    );
  }

  const configurationRows =
    configuration?.choices.map((choice) => {
      const candidates = configuredModels.filter((row) =>
        configuration.choices.every(
          (other) =>
            other.id === choice.id ||
            row.picker.model.configuration?.choices.some(
              (candidate) => candidate.id === other.id && candidate.value === other.value,
            ),
        ),
      );
      return (
        <SettingMenuRow
          disabled={controlsDisabled || candidates.length < 2}
          items={candidates.map((row) => ({
            value: String(row.picker.model.id),
            label:
              row.picker.model.configuration?.choices.find(
                (candidate) => candidate.id === choice.id,
              )?.value ?? row.picker.model.displayName,
          }))}
          key={`configuration:${choice.id}`}
          label={choice.displayName}
          onChoose={(id) => {
            const target = candidates.find((row) => String(row.picker.model.id) === id);
            if (target === undefined) return;
            const selection = {
              providerInstanceId: target.group.instance.id,
              modelId: target.picker.model.id,
            };
            rememberModel(selection.providerInstanceId, selection.modelId);
            const values = Object.fromEntries(
              modelOptions.flatMap((option) =>
                option.value !== undefined &&
                target.picker.model.options.some(
                  (candidate) =>
                    candidate.id === option.id &&
                    candidate.kind === "selection" &&
                    candidate.values.includes(option.value ?? ""),
                )
                  ? [[option.id, option.value]]
                  : [],
              ),
            );
            if (props.rememberChoice !== false) {
              rememberModelChoice(selection);
              for (const [optionId, value] of Object.entries(values))
                rememberModelChoice(selection, { id: optionId, value });
            }
            selectModel(
              Object.keys(values).length === 0
                ? selection
                : { ...selection, modelOptionValues: values },
            );
          }}
          value={String(props.selectedModelId)}
        />
      );
    }) ?? [];
  const optionRows =
    props.onModelOptionChange === undefined
      ? []
      : [
          ...extraOptions.map((option) => (
            <SettingMenuRow
              disabled={controlsDisabled}
              items={[
                { value: DEFAULT_LEVEL_ID, label: DEFAULT_LEVEL_LABEL },
                ...option.values.map((value) => ({ value, label: levelLabel(value) })),
              ]}
              key={`option:${option.id}`}
              label={option.displayName}
              onChoose={(value) =>
                changeModelOption(option.id, value === DEFAULT_LEVEL_ID ? undefined : value)
              }
              value={
                option.value !== undefined && option.values.includes(option.value)
                  ? option.value
                  : DEFAULT_LEVEL_ID
              }
            />
          )),
          ...(levelOption === undefined
            ? []
            : [
                // The effort chord focuses the selected level or its menu.
                <div key={`level:${levelOption.id}`} ref={reasoningElement}>
                  <SettingMenuRow
                    inlineLevels
                    disabled={controlsDisabled}
                    items={[
                      { value: DEFAULT_LEVEL_ID, label: DEFAULT_LEVEL_LABEL },
                      ...orderedLevels(levelOption.values).map((value) => ({
                        value,
                        label: levelLabel(value),
                      })),
                    ]}
                    label={levelOption.displayName}
                    onChoose={(value) =>
                      changeModelOption(
                        levelOption.id,
                        value === DEFAULT_LEVEL_ID ? undefined : value,
                      )
                    }
                    value={levelValue}
                  />
                </div>,
              ]),
          ...(tierOption === undefined
            ? []
            : // Only a tier whose second choice is the faster one is a switch: the
              // switch says "Fast mode", and any other pair of tiers under it would
              // be named wrongly.
              tierSegments.length === 2 && tierSegments[1]?.fast === true
              ? [
                  <TierSwitchRow
                    ariaLabel={tierOption.displayName}
                    disabled={controlsDisabled}
                    fastSegment={tierSegments[1]}
                    isFast={tierSelectedId === tierSegments[1].id}
                    key={`tier:${tierOption.id}`}
                    onToggle={(fast) => {
                      const target = fast ? tierSegments[1] : tierSegments[0];
                      changeModelOption(tierOption.id, target?.value);
                    }}
                  />,
                ]
              : [
                  <SettingMenuRow
                    disabled={controlsDisabled}
                    items={tierSegments.map((segment) => ({
                      value: segment.id,
                      label: segment.label,
                    }))}
                    key={`tier:${tierOption.id}`}
                    label={tierOption.displayName}
                    onChoose={(id) =>
                      changeModelOption(
                        tierOption.id,
                        tierSegments.find((segment) => segment.id === id)?.value,
                      )
                    }
                    value={tierSelectedId}
                  />,
                ]),
        ];
  const settingRows = [...configurationRows, ...optionRows];
  // The picked agents' model as the list has it, for its name and its levels.
  const agentsModelEntry = (choice: Extract<ThreadHelperModel, { kind: "model" }>) =>
    findPickerModel(props.groups, {
      providerInstanceId: choice.providerInstanceId,
      modelId: choice.modelId,
    });
  const agentsLevelsOf = (
    choice: Extract<ThreadHelperModel, { kind: "model" }>,
  ): ReadonlyArray<string> => {
    const option = agentsModelEntry(choice)?.model.options.find(
      (entry) => entry.kind === "selection" && isComposerReasoningOption(entry),
    );
    return option?.kind === "selection" ? orderedLevels(option.values) : [];
  };
  const agentsRow =
    agents === undefined ? null : (
      <AgentsSettingRow
        disabled={controlsDisabled}
        items={agentsMenuItems(agents.settings, agents.choice)}
        key="agents"
        onChoose={(value) => {
          if (value === "model") {
            setQuery("");
            setCatalogFilter(undefined);
            setExpandedKey(undefined);
            setAgentsListOpen(true);
            return;
          }
          void agents.onChange(value === "settings" ? undefined : { kind: value });
        }}
        triggerRef={agentsRowElement}
        value={agents.choice?.kind ?? "settings"}
        valueText={agentsRowValue({
          settings: agents.settings,
          choice: agents.choice,
          modelName: (choice) => {
            const entry = agentsModelEntry(choice);
            return entry === undefined
              ? readableModelId(String(choice.modelId))
              : presentedModelName(entry.model);
          },
          // The level is named wherever the model offers one, in the footer's
          // own word for none asked for.
          levelName: (choice) =>
            choice.reasoning !== undefined
              ? levelLabel(choice.reasoning)
              : agentsLevelsOf(choice).length > 0
                ? DEFAULT_LEVEL_LABEL
                : undefined,
        })}
      />
    );
  // The agents' list has a footer of its own: the picked model's reasoning level.
  const agentsLevels = pickedAgentsModel === undefined ? [] : agentsLevelsOf(pickedAgentsModel);
  const agentsLevelRow =
    agents === undefined || pickedAgentsModel === undefined || agentsLevels.length === 0 ? null : (
      <SettingMenuRow
        disabled={controlsDisabled}
        items={[
          { value: DEFAULT_LEVEL_ID, label: DEFAULT_LEVEL_LABEL },
          ...agentsLevels.map((value) => ({ value, label: levelLabel(value) })),
        ]}
        key="agents-level"
        label="Reasoning"
        onChoose={(value) => {
          const { reasoning: _previous, ...model } = pickedAgentsModel;
          void agents.onChange(value === DEFAULT_LEVEL_ID ? model : { ...model, reasoning: value });
        }}
        value={
          pickedAgentsModel.reasoning !== undefined &&
          agentsLevels.includes(pickedAgentsModel.reasoning)
            ? pickedAgentsModel.reasoning
            : DEFAULT_LEVEL_ID
        }
      />
    );
  // A model with no settings of its own still shows the footer for the
  // thread's Agents row, which stands above the model's own settings.
  const footerRows = agentsList
    ? agentsLevelRow === null
      ? []
      : [agentsLevelRow]
    : [...(agentsRow === null ? [] : [agentsRow]), ...settingRows];
  // Size for the longest unfiltered provider list. Switching tabs or typing
  // must not move the search field. Group headings and notes need extra room.
  const longestList = Math.max(
    ...props.groups.map((group) =>
      group.sections.reduce((count, section) => count + section.models.length, 0),
    ),
  );
  const unavailableNote = props.groups.some((group) => group.unavailableNote !== undefined);
  const hasRuntimeNote = harnessGroups.length > 0 || unavailableNote;
  let menuClass = "composer-model-picker__menu";
  if (props.groups.length === 1 && longestList === 1 && footerRows.length === 0) {
    menuClass += hasRuntimeNote
      ? " composer-model-picker__menu--single-with-note"
      : " composer-model-picker__menu--single";
  } else if (
    longestList > 0 &&
    longestList <= FIRST_ROWS &&
    !unavailableNote &&
    props.groups.every((group) => pickerCatalogs(group).length <= 1)
  ) {
    // Two rows leave room for the rail. Each setting after the first
    // takes another row, up to the full frame. The endpoint models' note and
    // their group's name add their own room: given the full frame, three
    // endpoint models stood over 120px of nothing.
    // The agents' list keeps the frame its footer view had, so opening it
    // does not resize the picker under the pointer.
    const footerCount = agentsList ? settingRows.length + 1 : footerRows.length;
    const rows = Math.max(2, longestList) + Math.max(0, footerCount - 1);
    if (rows <= 6) {
      menuClass += ` composer-model-picker__menu--short composer-model-picker__menu--rows-${rows}`;
      if (harnessGroups.length > 0) menuClass += " composer-model-picker__menu--short-with-note";
    }
  }

  return (
    <div className="composer-model-picker" ref={pickerElement}>
      <OctantPopover
        align="start"
        className={agentsList ? `${menuClass} composer-model-picker__menu--agents-list` : menuClass}
        collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "none" }}
        modal
        onOpenChange={(next) => {
          if (next) {
            setFocusReasoning(false);
            setAgentsListOpen(false);
            setQuery("");
            setCatalogFilter(undefined);
            setExpandedKey(undefined);
            setFavorites(readModelFavorites());
            setRecentModels(readRecentModels());
            setActiveRailId(railIdFor(selectedGroup) ?? railIdFor(props.groups[0]));
          }
          setOpen(next);
        }}
        open={open}
        side={props.menuSide ?? "top"}
        // Above a thread's composer it stands 8px clear of the composer's top
        // edge; from the button it covered the prompt.
        sideOffset={(props.menuSide ?? "top") === "top" ? composerOffset : 4}
        title={agentsList ? AGENTS_LIST_TITLE : "Choose provider and model"}
        trigger={
          <>
            {selectedGroup === undefined ? null : (
              <ProviderGlyph
                className="composer-model-picker__trigger-glyph"
                displayName={selectedGroup.instance.displayName}
                driverKind={selectedGroup.instance.driverKind}
                size={14}
              />
            )}
            <span className="composer-model-picker__trigger-label">{selectedLabel}</span>
            {/* The level rides on the trigger in quieter ink alongside a compact
                signal-bar indicator so the reasoning depth reads at a glance. */}
            {triggerLevel === undefined ? null : (
              <span className="composer-model-picker__trigger-level">
                <span className="composer-model-picker__level-label">{` · ${triggerLevel}`}</span>
                {(() => {
                  const bars = effortSignalBars(triggerLevel);
                  if (bars === undefined) return null;
                  return (
                    <span
                      aria-hidden="true"
                      className="composer-effort-bars"
                      data-bars={String(bars)}
                    >
                      <span />
                      <span />
                      <span />
                      <span />
                    </span>
                  );
                })()}
              </span>
            )}
            <ChevronDown aria-hidden="true" className="composer-model-picker__chevron" size={12} />
          </>
        }
        triggerClassName={`composer-model-picker__trigger${props.locked === true ? " composer-model-picker__trigger--locked" : ""}`}
        triggerLabel={ariaLabel}
        triggerVariant="ghost"
        triggerDisabled={controlsDisabled}
      >
        {agentsList ? (
          <div className="composer-model-picker__agents-head">
            <OctantButton
              aria-label="Back"
              className="composer-model-picker__agents-back"
              onClick={leaveAgentsList}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <ChevronLeft aria-hidden="true" size={16} />
            </OctantButton>
            <span aria-hidden="true" className="composer-model-picker__agents-title">
              {AGENTS_LIST_TITLE}
            </span>
          </div>
        ) : null}
        {!open ||
        agentsList ||
        controlsDisabled ||
        props.benchmarkScope === undefined ||
        props.selectedProviderInstanceId === undefined ||
        props.selectedModelId === undefined ? null : (
          <ComposerBenchmarkHint
            key={`${props.benchmarkScope.kind}:${props.benchmarkScope.projectId}`}
            scope={props.benchmarkScope}
            groups={props.groups}
            selected={{
              providerInstanceId: props.selectedProviderInstanceId,
              modelId: props.selectedModelId,
              modelOptionValues: selectedModelOptionValues,
            }}
            onSelect={chooseModel}
          />
        )}
        <label className="composer-model-picker__search">
          <Search aria-hidden="true" size={16} />
          <OctantInput
            autoFocus
            aria-label="Search models"
            ref={searchElement}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                modelsElement.current?.querySelector<HTMLElement>(NAV_SELECTOR)?.focus();
                return;
              }
              if (event.key === "Enter" && query.trim() !== "") {
                const first = modelsElement.current?.querySelector<HTMLElement>(NAV_SELECTOR);
                if (first !== null && first !== undefined) {
                  event.preventDefault();
                  first.click();
                }
              }
            }}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Search models…"
            type="search"
            unstyled
            value={query}
          />
          {query === "" ? null : (
            <OctantIconButton
              className="composer-model-picker__clear"
              label="Clear search"
              onClick={clearSearch}
              size="icon-sm"
              type="button"
            >
              <X aria-hidden="true" className="composer-model-picker__clear-icon" size={16} />
            </OctantIconButton>
          )}
        </label>
        <OctantListbox
          aria-label="Providers"
          className="composer-model-picker__rail"
          navigation="roving"
          orientation="vertical"
        >
          <OctantTooltip label="Favorites" side="right">
            <OctantListboxOption
              aria-label="Favorites"
              className={`composer-model-picker__rail-item composer-model-picker__rail-item--favorites${favoritesActive ? " composer-model-picker__rail-item--active" : ""}`}
              onClick={() => {
                setQuery("");
                setCatalogFilter(undefined);
                setActiveRailId(FAVORITES_RAIL_ID);
              }}
              selected={favoritesActive}
            >
              <Star aria-hidden="true" weight={favoritesActive ? "fill" : "regular"} size={16} />
            </OctantListboxOption>
          </OctantTooltip>
          <OctantTooltip label="Recent" side="right">
            <OctantListboxOption
              aria-label="Recent"
              className={`composer-model-picker__rail-item composer-model-picker__rail-item--recent${recentActive ? " composer-model-picker__rail-item--active" : ""}`}
              onClick={() => {
                setQuery("");
                setCatalogFilter(undefined);
                setActiveRailId(RECENT_RAIL_ID);
              }}
              selected={recentActive}
            >
              <Clock aria-hidden="true" size={16} />
            </OctantListboxOption>
          </OctantTooltip>
          {railGroups.flatMap((group, index) => {
            const entries = [];
            if (
              harnessGroups.length > 0 &&
              index === Math.min(octantRailIndex, railGroups.length)
            ) {
              entries.push(renderOctantRailItem());
            }
            entries.push(renderRailItem(group));
            return entries;
          })}
          {harnessGroups.length > 0 && octantRailIndex >= railGroups.length
            ? renderOctantRailItem()
            : null}
          {props.onOpenSettings === undefined ? null : (
            <OctantTooltip label="Provider settings" side="right">
              <OctantButton
                aria-label="Provider settings"
                className="composer-model-picker__rail-item composer-model-picker__rail-item--settings"
                onClick={props.onOpenSettings}
                variant="bare"
                type="button"
              >
                <Plus aria-hidden="true" size={16} />
              </OctantButton>
            </OctantTooltip>
          )}
        </OctantListbox>
        <div className="composer-model-picker__pane">
          {octantActive ? (
            <p className="composer-model-picker__runtime-note">
              Octant runs these endpoint models with its own tools, routing, and advisor.{" "}
              {props.onOpenHarnessSettings === undefined ? null : (
                <OctantButton
                  className="composer-model-picker__runtime-link"
                  onClick={props.onOpenHarnessSettings}
                  type="button"
                  variant="link"
                >
                  Model roles
                </OctantButton>
              )}
            </p>
          ) : null}
          {!searching &&
          !favoritesActive &&
          !recentActive &&
          !octantActive &&
          activeGroup?.unavailableNote !== undefined ? (
            <p
              className="composer-model-picker__runtime-note composer-model-picker__unavailable-note"
              role="note"
            >
              {activeGroup.unavailableNote}
            </p>
          ) : null}
          {catalogs.length > 1 ? (
            <div
              aria-label="Catalogs"
              className="composer-model-picker__catalogs"
              // A fresh row per provider: a reused one kept the sideways
              // offset of the provider before it, so this one's All chip
              // opened out of view.
              key={String(activeRailId)}
              role="group"
            >
              <OctantButton
                aria-pressed={filteringCatalog === undefined}
                className={`composer-model-picker__catalog${filteringCatalog === undefined ? " composer-model-picker__catalog--on" : ""}`}
                onClick={() => setCatalogFilter(undefined)}
                type="button"
                variant="bare"
              >
                All
              </OctantButton>
              {catalogs.map((catalog) => (
                <OctantButton
                  aria-pressed={filteringCatalog === catalog}
                  className={`composer-model-picker__catalog${filteringCatalog === catalog ? " composer-model-picker__catalog--on" : ""}`}
                  key={catalog}
                  onClick={() => setCatalogFilter(catalog)}
                  type="button"
                  variant="bare"
                >
                  {catalog}
                </OctantButton>
              ))}
            </div>
          ) : null}
          <OctantListbox
            aria-label="Models"
            {...(props.onShiftSelect === undefined ? {} : { "aria-multiselectable": true })}
            className={`composer-model-picker__models${mixedList ? "" : " composer-model-picker__models--single"}`}
            data-fade-bottom={hiddenRowCount === 0 && fadeBottom ? "true" : undefined}
            itemSelector={NAV_SELECTOR}
            loop={false}
            navigation="roving"
            onMoveBeforeFirst={() => searchElement.current?.focus()}
            ref={modelsElement}
          >
            {models.length === 0 ? (
              <p className="composer-model-picker__models-empty" role="status">
                {searching ? (
                  <>
                    No models match.{" "}
                    <OctantButton
                      className="composer-model-picker__runtime-link"
                      onClick={clearSearch}
                      type="button"
                      variant="link"
                    >
                      Clear search
                    </OctantButton>
                  </>
                ) : recentActive ? (
                  "Models you choose appear here."
                ) : favoritesActive ? (
                  "No favorites yet. Star a model to keep it here."
                ) : filteringCatalog === undefined ? (
                  "No models reported for this provider."
                ) : (
                  `No ${filteringCatalog} models from this provider.`
                )}
              </p>
            ) : (
              shownBlocks.map((block) => {
                const rows = block.rows.map((row) =>
                  renderModelRow(row, block.catalog === undefined),
                );
                if (block.catalog === undefined) return rows;
                return (
                  <div
                    aria-label={block.catalog}
                    className="composer-model-picker__catalog-group"
                    key={block.catalog}
                    role="group"
                  >
                    <p className="composer-model-picker__catalog-heading">{block.catalog}</p>
                    {rows}
                  </div>
                );
              })
            )}
            {hiddenRowCount === 0 ? null : (
              <OctantButton
                className="composer-model-picker__more"
                data-picker-nav=""
                onClick={showMore}
                type="button"
                variant="bare"
              >
                <ChevronDown aria-hidden="true" size={16} />
                Show {hiddenRowCount} more {hiddenRowCount === 1 ? "model" : "models"}
              </OctantButton>
            )}
          </OctantListbox>
        </div>
        <p className="sr-only">↓ Browse · Enter select · Esc close</p>
        {/* Keep the footer out of the way when it has no row to show. */}
        {footerRows.length === 0 ? null : (
          <div
            aria-label={agentsList ? `${AGENTS_LIST_TITLE} settings` : "Model settings"}
            aria-busy={selectionPending}
            className="composer-model-picker__settings"
            role="group"
          >
            {footerRows}
          </div>
        )}
      </OctantPopover>
    </div>
  );
}

interface ChordTarget {
  readonly listed: boolean;
  readonly hasLevels: boolean;
  readonly stepEffort: (step: 1 | -1) => boolean;
  readonly stepProvider: (step: 1 | -1) => void;
}

const NO_CHORD_TARGET: ChordTarget = {
  listed: false,
  hasLevels: false,
  stepEffort: () => false,
  stepProvider: () => undefined,
};

/**
 * “medium” reads as “Medium” beside the model the control belongs to. A
 * provider's “xhigh” capitalised as “Xhigh”, which reads as a typo, so it is
 * spelled out.
 */
function levelLabel(value: string): string {
  if (value === "xhigh") return "Extra high";
  return value.length === 0 ? value : `${value[0]?.toUpperCase() ?? ""}${value.slice(1)}`;
}

const LEVEL_RANK = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

/**
 * Levels read from least to most thinking. A provider may list them the other
 * way round; names this list does not know keep the provider's own order.
 */
function orderedLevels(values: ReadonlyArray<string>): ReadonlyArray<string> {
  if (!values.every((value) => LEVEL_RANK.includes(value))) return values;
  return [...values].sort((a, b) => LEVEL_RANK.indexOf(a) - LEVEL_RANK.indexOf(b));
}

interface ChoiceSegment {
  readonly id: string;
  readonly label: string;
  /** What the option is set to; absent means the provider's own choice. */
  readonly value: string | undefined;
  readonly fast?: boolean;
}

interface SettingRowProps {
  readonly label: string;
  readonly items: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChoose: (value: string) => void;
}

function SettingMenuRow(props: SettingRowProps & { readonly inlineLevels?: boolean }) {
  // The thread's saved value comes back over a round trip; reading only that
  // made the row snap back to the old value after every choice and then jump.
  const [pending, setPending] = useState<string | undefined>();
  const previousDisabled = useRef(props.disabled);
  useEffect(() => setPending(undefined), [props.value]);
  useEffect(() => {
    if (previousDisabled.current && !props.disabled) setPending(undefined);
    previousDisabled.current = props.disabled;
  }, [props.disabled]);
  const value = pending ?? props.value;
  const chosen = props.items.find((item) => item.value === value)?.label ?? "";
  function choose(next: string) {
    setPending(next);
    props.onChoose(next);
  }
  const menu = (
    <OctantMenu
      align="end"
      items={props.items}
      onValueChange={choose}
      trigger={
        <>
          <span className="composer-model-picker__setting-label">{props.label}</span>
          <span className="composer-model-picker__setting-value">{chosen}</span>
          <ChevronDown
            aria-hidden="true"
            className="composer-model-picker__setting-chevron"
            size={12}
          />
        </>
      }
      triggerClassName="composer-model-picker__setting-row"
      triggerDisabled={props.disabled}
      triggerLabel={`${props.label}: ${chosen}`}
      value={value}
    />
  );
  return props.inlineLevels ? (
    <EffortSegmentRow {...props} value={value} onChoose={choose} menu={menu} />
  ) : (
    menu
  );
}

// Measure the actual labels, including custom levels and the person's font.
// Keep the strip measurable but inert while its compact menu takes its place.
function EffortSegmentRow(props: SettingRowProps & { readonly menu: React.ReactNode }) {
  const strip = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const group = strip.current;
    const room = group?.parentElement;
    if (!group || !room) return;
    const fit = () => setCompact(group.scrollWidth > room.clientWidth);
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(room);
    observer.observe(group);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      {compact ? props.menu : null}
      <div className="composer-model-picker__effort-row" inert={compact} aria-hidden={compact}>
        <span className="composer-model-picker__effort-label">{props.label}</span>
        <div className="composer-model-picker__effort-track">
          <OctantToggleGroup<string>
            aria-label={props.label}
            className="composer-model-picker__effort-segments"
            ref={strip}
            disabled={props.disabled}
            onValueChange={(next) => {
              const chosen = next[0];
              if (chosen === undefined) return;
              props.onChoose(chosen);
            }}
            value={[props.value]}
          >
            {props.items.map((item) => (
              <OctantToggleGroupItem
                className="composer-model-picker__effort-segment"
                disabled={props.disabled}
                key={item.value}
                value={item.value}
              >
                {item.label}
              </OctantToggleGroupItem>
            ))}
          </OctantToggleGroup>
        </div>
      </div>
    </>
  );
}

/**
 * A faster tier beside standard is on or off, so it is a switch on the same
 * 32px row as the other settings rather than a menu of two.
 */
function TierSwitchRow(props: {
  readonly ariaLabel: string;
  readonly disabled: boolean;
  readonly fastSegment: ChoiceSegment;
  readonly isFast: boolean;
  readonly onToggle: (fast: boolean) => void;
}) {
  const [pending, setPending] = useState<boolean | undefined>();
  const previousDisabled = useRef(props.disabled);
  useEffect(() => setPending(undefined), [props.isFast]);
  useEffect(() => {
    if (previousDisabled.current && !props.disabled) setPending(undefined);
    previousDisabled.current = props.disabled;
  }, [props.disabled]);
  const checked = pending === undefined ? props.isFast : pending;
  const title =
    props.fastSegment.id === "priority"
      ? "Priority speed"
      : props.fastSegment.id === "fast"
        ? "Fast mode"
        : props.fastSegment.label;
  return (
    <div
      aria-label={props.ariaLabel}
      className="composer-model-picker__tier-row"
      role="group"
      title="Faster tokens when available"
    >
      <span className="composer-model-picker__tier-title">
        <Lightning aria-hidden="true" className="composer-model-picker__tier-icon" size={16} />
        <span>{title}</span>
      </span>
      <OctantSwitch
        checked={checked}
        disabled={props.disabled}
        label={title}
        onCheckedChange={(next) => {
          setPending(next);
          props.onToggle(next);
        }}
      />
    </div>
  );
}

function matchesQuery(row: ModelRow, trimmedQuery: string): boolean {
  // The catalog counts as a match so "qwen" finds every Qwen-served model even
  // when the provider's display name for it never says Qwen.
  return (
    row.picker.model.displayName.toLowerCase().includes(trimmedQuery) ||
    (row.picker.catalog ?? "").toLowerCase().includes(trimmedQuery)
  );
}

function groupByCatalog(
  rows: ReadonlyArray<ModelRow>,
  catalogs: ReadonlyArray<string>,
): ReadonlyArray<{ readonly catalog: string | undefined; readonly rows: ReadonlyArray<ModelRow> }> {
  const blocks: Array<{ catalog: string | undefined; rows: ModelRow[] }> = [];
  // Models the provider left un-namespaced lead, unheaded: inventing a catalog
  // name for them would claim an origin the provider never reported.
  const loose = rows.filter((row) => row.picker.catalog === undefined);
  if (loose.length > 0) blocks.push({ catalog: undefined, rows: loose });
  for (const catalog of catalogs) {
    const matching = rows.filter((row) => row.picker.catalog === catalog);
    if (matching.length > 0) blocks.push({ catalog, rows: matching });
  }
  return blocks;
}

/** Under the Octant entry, models are headed by the endpoint that serves them. */
function groupByEndpoint(
  rows: ReadonlyArray<ModelRow>,
): ReadonlyArray<{ readonly catalog: string | undefined; readonly rows: ReadonlyArray<ModelRow> }> {
  const blocks: Array<{ catalog: string; rows: ModelRow[] }> = [];
  for (const row of rows) {
    const label = row.group.instance.displayName;
    const block = blocks.find((entry) => entry.catalog === label);
    if (block === undefined) blocks.push({ catalog: label, rows: [row] });
    else block.rows.push(row);
  }
  return blocks;
}

function flattenModels(group: PickerGroup): ReadonlyArray<ModelRow> {
  return group.sections.flatMap((section) =>
    section.models.map((picker) => ({
      picker,
      sectionId: section.id,
      sectionLabel: section.label,
      group,
    })),
  );
}

function selectedModelLabel(
  groups: ReadonlyArray<PickerGroup>,
  providerInstanceId: ProviderInstanceId | undefined,
  modelId: ProviderModelId | undefined,
): string | undefined {
  if (providerInstanceId === undefined || modelId === undefined) return undefined;
  const group = groups.find((entry) => entry.instance.id === providerInstanceId);
  if (group === undefined) return undefined;
  for (const section of group.sections) {
    const match = section.models.find((picker) => picker.model.id === modelId);
    if (match !== undefined) return match.model.displayName;
  }
  return group.hiddenCurrent?.model.displayName ?? group.unavailableCurrent?.model.displayName;
}

/** A model nobody described carries its raw id as its display name. */
function presentedModelName(model: { readonly id: unknown; readonly displayName: string }): string {
  return model.displayName === String(model.id)
    ? readableModelId(model.displayName)
    : model.displayName;
}

/**
 * A provider's state in the words its rail item is named with, and whether its
 * models can be chosen now. A provider still being checked is "Checking": it
 * was announced as "Unavailable" before its first probe had answered.
 */
function readinessState(
  readiness: PickerGroup["readiness"],
): { readonly words: string; readonly usable: boolean } | undefined {
  switch (readiness) {
    case "degraded":
      return { words: "Degraded", usable: true };
    case "unauthenticated":
      return { words: "Not signed in", usable: false };
    case "unavailable":
      return { words: "Unavailable", usable: false };
    case "incompatible":
      return { words: "Incompatible", usable: false };
    case "checking":
      return { words: "Checking", usable: false };
    case "ready":
      return undefined;
  }
}

/**
 * Brings the chosen model's row into the list's visible box, centred, when it
 * opened outside it. Seven models with the last one chosen opened with that
 * row below the fold.
 */
function showChosenRow(list: HTMLElement): void {
  const row = list.querySelector<HTMLElement>('[data-chosen="true"]');
  if (row === null) return;
  const listBox = list.getBoundingClientRect();
  const rowBox = row.getBoundingClientRect();
  const more = list.querySelector<HTMLElement>("[data-picker-nav]");
  const fades = list.scrollHeight - list.scrollTop - list.clientHeight > 2;
  const visibleBottom =
    more && more.offsetHeight > 0
      ? more.getBoundingClientRect().top
      : listBox.bottom - (fades ? 12 : 0);
  if (rowBox.top >= listBox.top && rowBox.bottom <= visibleBottom) return;
  list.scrollTop += rowBox.top - listBox.top - (visibleBottom - listBox.top - rowBox.height) / 2;
}

function compactUnavailableLabel(reason: string | undefined): string {
  if (reason === undefined) return "Unavailable";
  if (/tool calling/i.test(reason)) return "Chat only";
  if (/no longer listed/i.test(reason)) return "Unavailable";
  if (/not available/i.test(reason)) return "Unavailable";
  // A Project on a server refuses such a model outright, so none is partly usable.
  if (/Octant Harness only/.test(reason)) return "Unavailable";
  return "Limited";
}
