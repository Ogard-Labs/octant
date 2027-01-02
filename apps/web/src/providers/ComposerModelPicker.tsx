import { useProjectModels, type ProjectPickerScope } from "./useProjectModels";
import { useThreadControlNavigation } from "../composer/threadControlNavigation";
import { useComposerControl } from "../composer/composerControl";
import { composerBoxOffset } from "../composer/composerPopupOffset";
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
  selectedModelOptionValue,
} from "@octant/domain";
import { Check, ChevronDown, ChevronLeft, Clock, Plus, Search, Star, X } from "../ui/icons";
import "./composer-model-picker.css";
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { isApplePlatform } from "../platform";
import {
  modelFavoriteKey,
  readModelFavorites,
  toggleModelFavorite,
  writeModelFavorites,
} from "./modelFavorites";
import { useComposerContextMeterScope } from "../context/composerContextMeterScope";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { VerifyModelTools } from "./VerifyModelTools";
import { modelName, resolvedModelName } from "./providerModelLabel";
import { OctantKbd } from "../ui/base/OctantKbd";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantListbox, OctantListboxOption } from "../ui/base/OctantListbox";
import { OctantPopover } from "../ui/base/OctantPopover";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { rememberModelChoice } from "./modelChoiceMemory";
import { readRecentModels, rememberModel } from "./modelRecents";
import { isConstrained, roomOf } from "../usage/providerRoom";
import { useProviderRooms } from "../usage/useProviderRooms";
import { accountUsageLines, usageWindowLines, type AccountUsageLine } from "../usage/accountUsage";
import { usePlanUsageReading } from "../usage/PlanUsageContext";
import { ProviderGlyph } from "./ProviderGlyph";
import { useHostProviderAccounts } from "./hostProviderAccounts";
import { useModelToolVerifier } from "./ModelToolVerificationContext";
import { useOctantHarnessOff } from "./octantHarnessOff";
import { findSupportedReasoningOption, isComposerReasoningOption } from "./composerReasoningOption";
import { pickerHasReadyInstance } from "./pickerReadiness";
import { useAgentsModelSettings } from "./agentsModelSettings";
import {
  DEFAULT_LEVEL_ID,
  DEFAULT_LEVEL_LABEL,
  LevelList,
  SettingMenuRow,
  TierSwitchRow,
  levelItems,
  levelLabel,
  orderedLevels,
} from "./composerModelSettings";
import {
  AGENTS_LIST_TITLE,
  AgentsSettingRow,
  agentsMenuItems,
  agentsRowValue,
} from "./composerAgentsModel";

export { findSupportedReasoningOption, isComposerReasoningOption };

type SelectionOption = Extract<PickerModel["model"]["options"][number], { kind: "selection" }>;

/** The option that sets how much a model thinks. */
function isLevelOption(option: PickerModel["model"]["options"][number]): option is SelectionOption {
  return option.kind === "selection" && isComposerReasoningOption(option);
}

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
const FIRST_ROWS = 24;
/** The rows the frame is tall enough for: never fewer than the first, never more than the last. */
const FRAME_ROWS = [5, 11] as const;

/** How tall the menu stands, in rows, and whether it keeps a settings column. */
interface PickerFrame {
  readonly hasSettings: boolean;
  readonly rows: number;
}
/** How many rows carry a ⌘ digit hint. */
const SHORTCUT_ROWS = 9;
/** Everything the arrow keys walk: model rows and the Show more row. */
const NAV_SELECTOR = '[role="option"]:not(:disabled), [data-picker-nav]:not(:disabled)';

const STANDARD_TIER_ID = "__standard__";

export interface ComposerModelPickerProps {
  readonly projectScope?: Omit<ProjectPickerScope, "threadId">;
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
  readonly onOpenSettings?: (() => void) | undefined;
  /**
   * How the setup button is drawn when no provider is ready. A composer has
   * the one filled action; a Settings page can hold several model rows, so
   * there the button is `secondary` and stands on the row like any other.
   */
  readonly setupVariant?: "default" | "secondary";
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
   * The selected model's declared options, shown beside the list: its levels
   * as a column, the rest under them.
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
   * models per thread on in Settings, the settings end in the Agents row. Absent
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
/** One rail entry for every endpoint Octant Harness drives. */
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

export function ComposerModelPicker(input: ComposerModelPickerProps) {
  const [open, setOpen] = useState(false);
  const pickerElement = useRef<HTMLDivElement>(null);
  const menuElement = useRef<HTMLDivElement>(null);
  // In a composer the menu lines up with the message box, as wide as it and
  // clear of it and its cards; anywhere else it stands by its button.
  const [overBox, setOverBox] = useState(false);
  useLayoutEffect(() => {
    if (open) setOverBox(composerBox(pickerElement.current) !== null);
  }, [open]);
  const given = useProjectModels(
    input.groups,
    open,
    input.projectScope === undefined
      ? undefined
      : { ...input.projectScope, threadId: input.threadId },
  );
  // An account Octant Harness keeps back while it is off is given only to name
  // the model chosen before. The menu draws nothing of it.
  const groups = useMemo(() => given.filter((group) => group.keptBack === undefined), [given]);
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
  const frame = useRef<PickerFrame>({ hasSettings: false, rows: FRAME_ROWS[0] });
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
  const triggerWordsId = useId();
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
  // Back and Escape leave the agents' list for the row it was opened from.
  const leaveAgentsList = () => {
    setAgentsListOpen(false);
    setQuery("");
    requestAnimationFrame(() => agentsRowElement.current?.focus());
  };
  const leaveAgentsListNow = useRef(leaveAgentsList);
  leaveAgentsListNow.current = leaveAgentsList;
  // The row that opened the list leaves with the settings, so the keyboard
  // lands on the list's search field.
  useEffect(() => {
    if (!agentsList) return;
    const frame = requestAnimationFrame(() => {
      // A quick key is past the search field by now, on a row or on Back.
      const pane = searchElement.current?.closest(".composer-model-picker__pane");
      if (pane?.contains(document.activeElement) !== true) searchElement.current?.focus();
    });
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
  // The ⌘ digits show only while the key is held: nine of them down a list
  // that is mostly read were noise.
  const [modHeld, setModHeld] = useState(false);
  // The row the keyboard is on. Its star is the one Tab reaches, so the
  // settings beside the list are never a list of stars away.
  const [rowInHand, setRowInHand] = useState<string>();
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
  // The account the button is marked with. One the list leaves out (signed out,
  // turned off, or an endpoint while Octant Harness is off) is read from the
  // computer's own list: the first listed account's mark named the wrong provider.
  const accounts = useHostProviderAccounts();
  const keptBack = given.find(
    (group) =>
      group.keptBack === true && group.instance.id === props.selectedProviderInstanceId,
  );
  const chosenAccount =
    selectedGroup !== undefined &&
    (props.selectedProviderInstanceId === undefined ||
      selectedGroup.instance.id === props.selectedProviderInstanceId)
      ? selectedGroup.instance
      : (keptBack?.instance ??
        accounts.find((account) => account.id === props.selectedProviderInstanceId));
  // Why the chosen model waits. It keeps its name on the button even where no
  // other provider is set up, and the empty menu says this.
  const harnessOffHere = useOctantHarnessOff(props.selectedProviderInstanceId);
  const harnessOff = harnessOffHere ?? keptBack?.unavailableCurrent?.unavailableReason;
  const [activeRailId, setActiveRailId] = useState<RailId | undefined>(railIdFor(selectedGroup));
  // The effort chord opens the menu with the keyboard on the chosen level.
  const [focusReasoning, setFocusReasoning] = useState(false);
  const levelsElement = useRef<HTMLDivElement>(null);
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
  // What each account in the rail has left. Read for the accounts the menu
  // lists, so it never depends on which accounts the window handed the shared
  // reading.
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

  // While the picker is open, ⌘1…⌘9 choose the numbered row, the arrows across
  // step between its columns, and a printable key typed anywhere inside it goes
  // to the search field. Nothing is bound while it is closed, so no shortcut is
  // global.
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
      if (event.key === "Meta" || (!apple && event.key === "Control")) setModHeld(true);
      const target = event.target;
      if (
        !(target instanceof HTMLElement) ||
        target.closest(".composer-model-picker__menu") === null ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        target.closest("input, textarea, select, [contenteditable]") !== null
      )
        return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        if (stepColumn(target, event.key === "ArrowRight" ? 1 : -1)) event.preventDefault();
        return;
      }
      if (event.key.length !== 1 || event.key === " ") return;
      event.preventDefault();
      setQuery((current) => current + event.key);
      searchElement.current?.focus();
    }
    const release = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Meta" && event.key !== "Control") return;
      setModHeld(false);
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("keyup", release, true);
    window.addEventListener("blur", release);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("keyup", release, true);
      window.removeEventListener("blur", release);
      setModHeld(false);
    };
  }, [open]);

  // A model with more settings can shrink the list while the picker stays open.
  const shownSinceOpen = useRef(false);
  useEffect(() => {
    if (!open) {
      shownSinceOpen.current = false;
      return;
    }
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
      showChosenRow(list, shownSinceOpen.current ? "nearest" : "center");
      shownSinceOpen.current = true;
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

  useThreadControlNavigation(props.threadId, "provider", () => void openFromChord(false));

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
    setAgentsListOpen(false);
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
        levelsElement.current?.querySelector<HTMLElement>('button[aria-pressed="true"]') ??
        levelsElement.current?.querySelector<HTMLElement>("button");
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

  if (
    harnessOff === undefined &&
    !pickerHasListedModel(props.groups) &&
    !pickerHasBoundCurrent(props.groups)
  ) {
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
    const { setupVariant = "default" } = props;
    const setup = (
      <OctantButton
        aria-label="Set up a provider"
        variant={setupVariant}
        // A row that also holds a note is a grid, which would stretch it.
        className="window-no-drag composer-model-picker__setup justify-self-end"
        disabled={controlsDisabled}
        onClick={props.onOpenSettings}
        size="sm"
        type="button"
      >
        <span className="composer-model-picker__trigger-label">
          Set up<span className="composer-model-picker__setup-detail"> a provider</span>
        </span>
      </OctantButton>
    );
    if (setupVariant === "secondary") return setup;
    return <div className="composer-model-picker composer-model-picker--empty">{setup}</div>;
  }

  const trimmedQuery = query.trim().toLowerCase();
  const searching = trimmedQuery !== "";
  const octantActive = !searching && activeRailId === OCTANT_RAIL_ID;
  // None while the chosen model waits for Octant Harness and no other provider
  // is set up.
  const activeGroup =
    props.groups.find((group) => group.instance.id === activeRailId) ??
    (activeRailId === OCTANT_RAIL_ID ? harnessGroups[0] : undefined) ??
    props.groups[0];
  const selectedLabel =
    (props.selectedModelId === undefined
      ? undefined
      : modelName(
          props.selectedModelId,
          selectedModelLabel(given, props.selectedProviderInstanceId, props.selectedModelId),
        )) ??
    props.unselectedLabel ??
    selectedGroup?.sections[0]?.models[0]?.model.displayName ??
    selectedGroup?.instance.displayName ??
    "Choose model";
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
    declaredOptions.flatMap((option) => {
      if (option.kind !== "selection") return [];
      const selectedValue = selectedModelOptionValue(
        props.modelOptionValues,
        option.id,
        selectedGroup?.instance.driverKind,
      );
      return [
        {
          id: option.id,
          displayName: option.displayName,
          values: option.values,
          ...(selectedValue === undefined ? {} : { value: selectedValue }),
        },
      ];
    });
  const levelOption = modelOptions.find(isComposerReasoningOption);
  const tierOption = modelOptions.find(
    (option) => !isComposerReasoningOption(option) && isComposerServiceTierOption(option),
  );
  const extraOptions =
    props.onModelOptionChange === undefined
      ? []
      : modelOptions.filter((option) => option !== levelOption && option !== tierOption);
  // Standard is the provider's own choice, so it stands for "no value" unless
  // the provider also declares a value of that name.
  const tierChoices: ReadonlyArray<TierChoice> =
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
    tierOption?.value !== undefined && tierChoices.some((tier) => tier.id === tierOption.value)
      ? tierOption.value
      : STANDARD_TIER_ID;
  const levelValue =
    levelOption !== undefined &&
    levelOption.value !== undefined &&
    levelOption.values.includes(levelOption.value)
      ? levelOption.value
      : DEFAULT_LEVEL_ID;
  // Beside the model's name a level is named only when someone chose one: the
  // name alone means the provider's own.
  const triggerLevel =
    levelOption === undefined || levelValue === DEFAULT_LEVEL_ID
      ? undefined
      : levelLabel(levelValue);
  // "Default (Opus 5.6)" is a choice of its own in the list and in Settings; on
  // a thread's button it is the model it stands for.
  const triggerName =
    props.onModelOptionChange === undefined ? selectedLabel : resolvedModelName(selectedLabel);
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
    // One step along the levels, through the command a pick sends.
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
          : activeGroup === undefined
            ? []
            : flattenModels(activeGroup);
  // One OpenCode or router instance fronts many upstream catalogs, so its pane
  // is where "which of these hundred models is a Qwen model" gets answered. A
  // provider serving a single catalog gains nothing from the split.
  const accountShown =
    searching || favoritesActive || recentActive || octantActive ? undefined : activeGroup;
  const catalogs = accountShown === undefined ? [] : pickerCatalogs(accountShown);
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
  // The list scrolls inside the fixed frame. One of hundreds shows its first
  // rows and a quiet "Show more"; a search shows every match, and the chosen
  // model is never left behind the fold.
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
      return;
    }
    // The menu stays open, on this list as on the agents': the next thing a
    // person often does is set the level for the model they just chose.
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
    // A mixed list (Favorites, Recent, a search) names the account after the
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
    const rowKey = rowKeyOf(row);
    const shortcutIndex = shortcutRows.findIndex((entry) => rowKeyOf(entry) === rowKey);
    // A model on an endpoint Octant drives can verify that it supports tools.
    // Work and Code list it disabled, so the action is always there; Chat lists
    // every model, so only the one in use carries it.
    const verifyKey = `${String(group.instance.id)}:${String(modelId)}`;
    const verifyNote = toolVerifyNotes[verifyKey];
    const offersToolVerification =
      verifyTools !== undefined &&
      picker.toolsVerifiable === true &&
      (unavailable || selected || verifyNote !== undefined);
    // The mark is what opening scrolls to; a model that starts beside the
    // chosen one is filled and checked as it is.
    const chosen = listedProviderInstanceId === group.instance.id && listedModelId === modelId;
    const name = modelName(picker.model.id, picker.model.displayName);
    const favoriteLabel = `${favorited ? "Remove" : "Add"} ${picker.model.displayName} (${group.instance.displayName}) ${favorited ? "from" : "to"} favorites`;
    // A model with unverified tools says so once, in the "Verify tools" line
    // under it.
    const state = unavailable ? compactUnavailableLabel(picker.unavailableReason) : undefined;
    const saysState = state !== undefined && !(offersToolVerification && state === "No tools");
    return (
      <div
        className="composer-model-picker__row"
        data-chosen={chosen ? "true" : undefined}
        data-selected={selected ? "true" : undefined}
        key={rowKey}
        onFocus={() => setRowInHand(rowKey)}
      >
        <OctantListboxOption
          aria-label={name}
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
              className="composer-model-picker__mark"
              displayName={group.instance.displayName}
              driverKind={group.instance.driverKind}
              size={16}
            />
          ) : null}
          <span className="oct-menu-option composer-model-picker__model-name">{name}</span>
          {detail === "" ? null : (
            <span className="composer-model-picker__model-detail">{detail}</span>
          )}
          {saysState ? <span className="composer-model-picker__model-state">{state}</span> : null}
          <span aria-hidden="true" className="composer-model-picker__model-end">
            {selected && !unavailable ? (
              <Check className="composer-model-picker__model-check" size={16} />
            ) : null}
            {shortcutIndex < 0 ? null : (
              <OctantKbd className="composer-model-picker__hint" decorative form="bare">
                {`⌘${shortcutIndex + 1}`}
              </OctantKbd>
            )}
          </span>
        </OctantListboxOption>
        {offersToolVerification ? (
          <div className="composer-model-picker__verify">
            {verifyNote === "Tools verified." ? (
              <span>{verifyNote}</span>
            ) : (
              <>
                <VerifyModelTools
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
          aria-label={favoriteLabel}
          aria-pressed={favorited}
          className={`composer-model-picker__star${favorited ? " composer-model-picker__star--on" : ""}`}
          onClick={(event) => {
            event.stopPropagation();
            toggleFavorite(favoriteKey);
          }}
          tabIndex={rowInHand === rowKey ? 0 : -1}
          title={favoriteLabel}
          type="button"
          variant="bare"
        >
          <Star aria-hidden="true" weight={favorited ? "fill" : "regular"} size={16} />
        </OctantButton>
      </div>
    );
  }

  function showRail(id: RailId) {
    setQuery("");
    setCatalogFilter(undefined);
    setActiveRailId(id);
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
    const reason = unavailableReason(group);
    // A tooltip is not read with the item, so the sentence is its description too.
    const reasonId =
      reason === undefined ? undefined : `${railReasonId}-${String(group.instance.id)}`;
    // What the account has left, one line per window. The row says it only
    // when little is left; the tip and the foot of the list have the rest.
    const usageLine = usageByInstance.get(String(group.instance.id));
    const usageWords = usageLine === undefined ? [] : usageWindowLines(usageLine);
    const usageId =
      usageLine === undefined ? undefined : `${railReasonId}-usage-${String(group.instance.id)}`;
    const describedBy = [usageId, reasonId].filter((id) => id !== undefined).join(" ");
    const more = [...usageWords, ...(reason === undefined ? [] : [reason])];
    return (
      <RailRow
        accent={providerAccountAccent(group.instance)}
        active={active}
        describedBy={describedBy === "" ? undefined : describedBy}
        key={String(group.instance.id)}
        label={name}
        low={
          room.standing === "limited"
            ? "Limited"
            : room.standing === "near"
              ? (usageLine?.lowest.standing ?? "Near limit")
              : undefined
        }
        mark={
          <ProviderGlyph
            displayName={group.instance.displayName}
            driverKind={group.instance.driverKind}
            size={16}
          />
        }
        menu={menuElement}
        more={state === undefined && more.length === 0 ? undefined : more}
        name={group.instance.displayName}
        onChoose={() => showRail(group.instance.id)}
        unavailable={state?.usable === false}
      >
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
      </RailRow>
    );
  }

  function renderOctantRailItem() {
    // Octant is usable while any endpoint it drives is; it names the first
    // endpoint that is not ready and that endpoint's state, so a fault is never
    // hidden behind it and never reads as Octant's own.
    const states = harnessGroups.map((group) => readinessState(group.readiness));
    const faulty = harnessGroups.find((group) => readinessState(group.readiness) !== undefined);
    const worst = faulty === undefined ? undefined : readinessState(faulty.readiness);
    const usable = states.some((state) => state === undefined || state.usable);
    const name =
      faulty === undefined || worst === undefined
        ? "Octant Harness"
        : `Octant Harness: ${faulty.instance.displayName}, ${worst.words.charAt(0).toLowerCase()}${worst.words.slice(1)}`;
    return (
      <RailRow
        active={octantActive}
        key={OCTANT_RAIL_ID}
        label={name}
        mark={<ProviderGlyph displayName="Octant Harness" driverKind="octant-harness" size={16} />}
        menu={menuElement}
        more={["Experimental"]}
        name="Octant Harness"
        onChoose={() => showRail(OCTANT_RAIL_ID)}
        unavailable={!usable}
      />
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
  const levels =
    levelOption === undefined || props.onModelOptionChange === undefined ? null : (
      <LevelList
        disabled={controlsDisabled}
        items={levelItems(levelOption.values)}
        key={`level:${levelOption.id}`}
        label={levelOption.displayName}
        onChoose={(value) =>
          changeModelOption(levelOption.id, value === DEFAULT_LEVEL_ID ? undefined : value)
        }
        ref={levelsElement}
        value={levelValue}
      />
    );
  // Only a tier whose second choice is the faster one is a switch: the switch
  // says "Fast mode", and any other pair of tiers under it would be named
  // wrongly.
  const [standardTier, fastTier] = tierChoices;
  const tierRow =
    tierOption === undefined ||
    props.onModelOptionChange === undefined ? null : tierChoices.length === 2 &&
      fastTier?.fast === true ? (
      <TierSwitchRow
        ariaLabel={tierOption.displayName}
        disabled={controlsDisabled}
        fast={fastTier}
        isFast={tierSelectedId === fastTier.id}
        key={`tier:${tierOption.id}`}
        onToggle={(fast) =>
          changeModelOption(tierOption.id, (fast ? fastTier : standardTier)?.value)
        }
      />
    ) : (
      <SettingMenuRow
        disabled={controlsDisabled}
        items={tierChoices.map((tier) => ({ value: tier.id, label: tier.label }))}
        key={`tier:${tierOption.id}`}
        label={tierOption.displayName}
        onChoose={(id) =>
          changeModelOption(tierOption.id, tierChoices.find((tier) => tier.id === id)?.value)
        }
        value={tierSelectedId}
      />
    );
  const otherRows = [
    ...(tierRow === null ? [] : [tierRow]),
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
    ...configurationRows,
  ];
  // The picked agents' model as the list has it, for its name and its levels.
  const agentsModelEntry = (choice: Extract<ThreadHelperModel, { kind: "model" }>) =>
    findPickerModel(props.groups, {
      providerInstanceId: choice.providerInstanceId,
      modelId: choice.modelId,
    });
  const agentsLevelOption = (choice: Extract<ThreadHelperModel, { kind: "model" }>) =>
    agentsModelEntry(choice)?.model.options.find(isLevelOption);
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
          modelName: (choice) =>
            modelName(choice.modelId, agentsModelEntry(choice)?.model.displayName),
          // The level is named wherever the model offers one, in the settings'
          // own word for none asked for.
          levelName: (choice) =>
            choice.reasoning !== undefined
              ? levelLabel(choice.reasoning)
              : agentsLevelOption(choice) === undefined
                ? undefined
                : DEFAULT_LEVEL_LABEL,
        })}
      />
    );
  // The agents' list has settings of its own: the picked model's level.
  const agentsLevels =
    pickedAgentsModel === undefined ? undefined : agentsLevelOption(pickedAgentsModel);
  const settingGroups: ReadonlyArray<ReactNode> = agentsList
    ? agents === undefined || pickedAgentsModel === undefined || agentsLevels === undefined
      ? []
      : [
          <LevelList
            disabled={controlsDisabled}
            items={levelItems(agentsLevels.values)}
            key="agents-level"
            label={agentsLevels.displayName}
            onChoose={(value) => {
              const { reasoning: _previous, ...model } = pickedAgentsModel;
              void agents.onChange(
                value === DEFAULT_LEVEL_ID ? model : { ...model, reasoning: value },
              );
            }}
            value={
              pickedAgentsModel.reasoning !== undefined &&
              agentsLevels.values.includes(pickedAgentsModel.reasoning)
                ? pickedAgentsModel.reasoning
                : DEFAULT_LEVEL_ID
            }
          />,
        ]
    : [levels, otherRows.length === 0 ? null : otherRows, agentsRow].filter(
        (group) => group !== null,
      );
  // The frame is as tall as its longest column could need, whichever provider
  // is open and whatever is typed: the search field, the rows and the foot
  // stay where they are. The settings keep their place for the same reason, as
  // long as any listed model has some or the thread has its Agents row. It is
  // worked out only while the picker is open, since the row under a message
  // draws on every key, and the last one is kept so the menu closes at the size
  // it had.
  const measureFrame = (): PickerFrame => {
    const settingRowsOf = (model: PickerModel["model"]) =>
      props.onModelOptionChange === undefined && agents === undefined
        ? (model.configuration?.choices.length ?? 0)
        : model.options.reduce(
            (count, option) =>
              option.kind !== "selection"
                ? count
                : isComposerReasoningOption(option)
                  ? count + option.values.length + 2
                  : count + 1,
            model.configuration?.choices.length ?? 0,
          );
    const mostSettings = Math.max(
      settingGroups.length,
      ...props.groups.flatMap((group) =>
        flattenModels(group).map((row) => settingRowsOf(row.picker.model)),
      ),
    );
    const endpointRows = harnessGroups.reduce(
      // A note over the list and each endpoint's own heading take rows too.
      (count, group) => count + flattenModels(group).length + 1,
      harnessGroups.length === 0 ? 0 : 2,
    );
    const longestList = Math.max(
      endpointRows,
      ...railGroups.map((group) => flattenModels(group).length),
    );
    return {
      hasSettings: mostSettings > 0 || agents !== undefined,
      rows: Math.min(
        FRAME_ROWS[1],
        Math.max(
          FRAME_ROWS[0],
          providerRailIds.length + (props.onOpenSettings === undefined ? 2 : 3),
          longestList + (usageByInstance.size === 0 ? 1 : 2),
          mostSettings + (agentsRow === null ? 0 : 2),
        ),
      ),
    };
  };
  if (open) frame.current = measureFrame();
  const paneNote = accountShown === undefined ? undefined : unavailableReason(accountShown);
  const activeUsage =
    accountShown === undefined ? undefined : usageByInstance.get(String(accountShown.instance.id));
  return (
    <div className="composer-model-picker" ref={pickerElement}>
      <OctantPopover
        align="end"
        anchor={overBox ? () => composerBox(pickerElement.current) : undefined}
        className={[
          "composer-model-picker__menu",
          overBox ? "composer-model-picker__menu--over-box" : "",
          frame.current.hasSettings ? "composer-model-picker__menu--with-settings" : "",
        ]
          .filter((name) => name !== "")
          .join(" ")}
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
        popupRef={menuElement}
        popupStyle={{ "--picker-rows": frame.current.rows } as CSSProperties}
        side={props.menuSide ?? "top"}
        sideOffset={({ positioner, side }) =>
          overBox
            ? composerBoxOffset(
                composerBox(pickerElement.current),
                positioner.height,
                side === "top" ? "top" : "bottom",
              )
            : 4
        }
        title={agentsList ? AGENTS_LIST_TITLE : "Choose provider and model"}
        trigger={
          <>
            {chosenAccount === undefined ? null : (
              <ProviderGlyph
                className="composer-model-picker__trigger-glyph"
                displayName={chosenAccount.displayName}
                driverKind={chosenAccount.driverKind}
                size={14}
              />
            )}
            <span className="composer-model-picker__trigger-label">{triggerName}</span>
            {triggerLevel === undefined ? null : (
              <span className="composer-model-picker__trigger-level">{` ${triggerLevel}`}</span>
            )}
            <ChevronDown aria-hidden="true" className="composer-model-picker__chevron" size={12} />
          </>
        }
        triggerClassName={`composer-model-picker__trigger${props.locked === true ? " composer-model-picker__trigger--locked" : ""}`}
        triggerDescribedBy={triggerWordsId}
        triggerLabel={ariaLabel}
        triggerVariant="ghost"
        triggerDisabled={controlsDisabled}
      >
        <div className="composer-model-picker__frame">
          <div className="composer-model-picker__side">
            <OctantListbox
              aria-label="Providers"
              className="composer-model-picker__rail"
              navigation="roving"
              orientation="vertical"
            >
              <RailRow
                active={favoritesActive}
                label="Favorites"
                mark={
                  <Star
                    aria-hidden="true"
                    weight={favoritesActive ? "fill" : "regular"}
                    size={16}
                  />
                }
                menu={menuElement}
                name="Favorites"
                onChoose={() => showRail(FAVORITES_RAIL_ID)}
              />
              <RailRow
                active={recentActive}
                label="Recent"
                mark={<Clock aria-hidden="true" size={16} />}
                menu={menuElement}
                name="Recent"
                onChoose={() => showRail(RECENT_RAIL_ID)}
              />
              <span aria-hidden="true" className="composer-model-picker__rule" />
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
            </OctantListbox>
            {props.onOpenSettings === undefined ? null : (
              <OctantButton
                aria-label="Add provider"
                className="composer-model-picker__rail-item composer-model-picker__add"
                onClick={props.onOpenSettings}
                title="Add provider"
                type="button"
                variant="bare"
              >
                <Plus aria-hidden="true" size={16} />
                <span className="composer-model-picker__rail-name">Add provider</span>
              </OctantButton>
            )}
          </div>
          <div className="composer-model-picker__pane" data-mod-held={modHeld ? "" : undefined}>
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
                placeholder="Search models"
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
            {octantActive ? (
              <p className="composer-model-picker__note">
                Octant Harness runs these models with its own tools, routing, and advisor.{" "}
                {props.onOpenHarnessSettings === undefined ? null : (
                  <OctantButton
                    className="composer-model-picker__note-link"
                    onClick={props.onOpenHarnessSettings}
                    type="button"
                    variant="link"
                  >
                    Model roles
                  </OctantButton>
                )}
              </p>
            ) : null}
            {paneNote === undefined ? null : (
              <p
                className="composer-model-picker__note composer-model-picker__note--reason"
                role="note"
              >
                {paneNote}
              </p>
            )}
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
              className="composer-model-picker__models"
              data-fade-bottom={fadeBottom ? "true" : undefined}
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
                        className="composer-model-picker__note-link"
                        onClick={clearSearch}
                        type="button"
                        variant="link"
                      >
                        Clear search
                      </OctantButton>
                    </>
                  ) : recentActive ? (
                    "No recent models yet."
                  ) : favoritesActive ? (
                    "No favorites yet. Star a model to keep it here."
                  ) : activeGroup === undefined ? (
                    harnessOff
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
                  Show {hiddenRowCount} more
                </OctantButton>
              )}
            </OctantListbox>
            {activeUsage === undefined ? null : (
              <p className="composer-model-picker__usage">{tightestWindowWords(activeUsage)}</p>
            )}
          </div>
          {frame.current.hasSettings ? (
            <div
              aria-label={agentsList ? `${AGENTS_LIST_TITLE} settings` : "Model settings"}
              aria-busy={selectionPending}
              className="composer-model-picker__settings"
              role="group"
            >
              {settingGroups.length === 0 ? (
                <p className="composer-model-picker__settings-none">
                  {listedModelId === undefined
                    ? "Choose a model to see its settings."
                    : "No settings for this model."}
                </p>
              ) : (
                settingGroups.map((group, index) => (
                  // The groups keep their order and hold their own keyed rows.
                  <Fragment key={index}>
                    {index === 0 ? null : (
                      <span aria-hidden="true" className="composer-model-picker__rule" />
                    )}
                    {group}
                  </Fragment>
                ))
              )}
            </div>
          ) : null}
          <p className="sr-only">
            ↓ Browse · ← → Move between the columns · Enter select · Esc close
          </p>
        </div>
      </OctantPopover>
      <span className="sr-only" id={triggerWordsId}>
        {[
          chosenAccount?.displayName,
          triggerName,
          triggerLevel === undefined
            ? undefined
            : `${levelOption?.displayName ?? ""} ${triggerLevel}`,
        ]
          .filter((words) => words !== undefined)
          .join(", ")}
      </span>
    </div>
  );
}

/** The message box a picker stands in, if it stands in one. */
function composerBox(picker: Element | null): Element | null {
  return picker?.closest(".thread-composer__surface") ?? null;
}

/**
 * A row of the rail: the provider's mark and name, and in ember how little is
 * left when it is running out. A narrow menu folds the rows to their marks.
 */
function RailRow(props: {
  /** What the row is read out as: its name, and its state when it has one. */
  readonly label: string;
  readonly name: string;
  readonly mark: ReactNode;
  readonly low?: string | undefined;
  /** What the tip says under the label; absent leaves the tip to a name that does not show whole. */
  readonly more?: ReadonlyArray<string> | undefined;
  readonly active: boolean;
  readonly unavailable?: boolean;
  readonly describedBy?: string | undefined;
  readonly accent?: string | undefined;
  readonly menu: RefObject<HTMLElement | null>;
  readonly onChoose: () => void;
  readonly children?: ReactNode;
}) {
  const nameElement = useRef<HTMLSpanElement>(null);
  return (
    <OctantTooltip
      label={
        <>
          {props.label}
          {props.more?.map((line) => (
            <Fragment key={line}>
              <br />
              {line}
            </Fragment>
          ))}
        </>
      }
      outsideOf={props.menu}
      side="left"
      when={() => props.more !== undefined || !showsWhole(nameElement.current)}
    >
      <OctantListboxOption
        aria-describedby={props.describedBy}
        aria-label={props.label}
        className={`composer-model-picker__rail-item${props.active ? " composer-model-picker__rail-item--active" : ""}`}
        data-unavailable={props.unavailable === true ? "true" : undefined}
        onClick={props.onChoose}
        selected={props.active}
      >
        <span className="composer-model-picker__mark">
          {props.mark}
          {/* The account's own colour, which the person picked to tell two
              accounts of one provider apart. It is an identity mark and never
              a state; the names tell the two apart in words. */}
          {props.accent === undefined ? null : (
            <span
              aria-hidden="true"
              className="composer-model-picker__rail-accent"
              data-accent={props.accent}
            />
          )}
        </span>
        <span className="composer-model-picker__rail-name" ref={nameElement}>
          {props.name}
        </span>
        {props.low === undefined ? null : (
          <span aria-hidden="true" className="composer-model-picker__rail-low">
            {props.low}
          </span>
        )}
        {props.children}
      </OctantListboxOption>
    </OctantTooltip>
  );
}

/** Whether a name is drawn in full: a narrow menu hides it, and a long one is cut. */
function showsWhole(name: HTMLElement | null): boolean {
  return name !== null && name.offsetWidth > 0 && name.scrollWidth <= name.clientWidth;
}

/**
 * Moves the keyboard to the column beside the one it is in, onto what is
 * chosen there. False at the outer columns, where the key does nothing.
 */
function stepColumn(from: Element, step: 1 | -1): boolean {
  const frame = from.closest(".composer-model-picker__frame");
  const columns = [
    [".composer-model-picker__side", '[role="option"][aria-selected="true"]', '[role="option"]'],
    [".composer-model-picker__models", '[data-chosen="true"] [role="option"]', NAV_SELECTOR],
    [".composer-model-picker__settings", 'button[aria-pressed="true"]', "button"],
  ] as const;
  const at = columns.findIndex(([column]) => from.closest(column) !== null);
  const next = at < 0 ? undefined : columns[at + step];
  if (next === undefined) return false;
  const column = frame?.querySelector(next[0]);
  const target =
    column?.querySelector<HTMLElement>(`${next[1]}:not(:disabled)`) ??
    column?.querySelector<HTMLElement>(next[2]);
  target?.focus();
  return target !== null && target !== undefined;
}

/** The host's own sentence on why an account cannot run here, or not now. */
function unavailableReason(group: PickerGroup): string | undefined {
  return group.unavailableNote ?? (group.readiness === "ready" ? undefined : group.readinessReason);
}

/** The window that stops work first, as the tip's line says it. */
function tightestWindowWords(line: AccountUsageLine): string {
  return usageWindowLines(line)[line.windows.indexOf(line.lowest)] ?? line.lowest.standing;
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

/** One of the speeds an option offers, "Standard" being the provider's own. */
interface TierChoice {
  readonly id: string;
  readonly label: string;
  /** What the option is set to; absent means the provider's own choice. */
  readonly value: string | undefined;
  readonly fast?: boolean;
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
 * Brings the chosen model's row into the list's visible box when it is outside
 * it: centred as the menu opens, and by the shortest way after a choice, so the
 * list never jumps under the pointer that chose.
 */
function showChosenRow(list: HTMLElement, place: "center" | "nearest"): void {
  const row = list.querySelector<HTMLElement>('[data-chosen="true"]');
  if (row === null) return;
  const listBox = list.getBoundingClientRect();
  const rowBox = row.getBoundingClientRect();
  // The last 20px fade while more rows wait below.
  const fades = list.scrollHeight - list.scrollTop - list.clientHeight > 2;
  const visibleBottom = listBox.bottom - (fades ? 20 : 0);
  const above = rowBox.top - listBox.top;
  const below = rowBox.bottom - visibleBottom;
  if (above >= 0 && below <= 0) return;
  if (place === "nearest") list.scrollTop += above < 0 ? above : below;
  else list.scrollTop += above - (visibleBottom - listBox.top - rowBox.height) / 2;
}

function compactUnavailableLabel(reason: string | undefined): string {
  if (reason === undefined) return "Unavailable";
  if (/tool calling/i.test(reason)) return "No tools";
  if (/no longer listed/i.test(reason)) return "Unavailable";
  if (/not available/i.test(reason)) return "Unavailable";
  // A Project on a server refuses such a model outright, so none is partly usable.
  if (/Octant Harness only/.test(reason)) return "Unavailable";
  return "Limited";
}
