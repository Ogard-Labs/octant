import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import "../styles/zen.css";
import "../styles/zen-surface.css";
import {
  FileText,
  Globe,
  Link,
  ListChecks,
  Maximize2,
  MessageCircle,
  Minus,
  NotebookPen,
  Sparkles,
  Terminal,
  Timer,
  X,
} from "../ui/icons";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { resolveAccessibilityFallbacks, resolveZenLiveCardActivity } from "@octant/domain";
import type { ResolvedAppBackground, ZenLiveCardActivity } from "@octant/domain";
import type {
  ZenAssistantSnapshot,
  ZenAppearance,
  ZenChecklistItemId,
  ZenElementPayload,
  ZenFocusZone,
  ZenGeometry,
  ZenGroundEffect,
  ZenSourceContext,
  ZenSpace,
  ZenSpaceId,
  ZenSpaceLayout,
  ZenTimerAction,
  ZenThreadCatalogEntry,
  ZenThreadCatalogRef,
  ZenViewport,
} from "@octant/contracts/zen";
import {
  DEFAULT_ZEN_BACKGROUND,
  DEFAULT_ZEN_TIMER_DURATION_MS,
  LEGACY_DEFAULT_ZEN_GROUND_COLOR,
  getZenBuiltinBackground,
} from "@octant/contracts/zen";
import type { NavigatorAssistantModelRef, SettingsDeepLink } from "@octant/contracts";
import type { CodeTerminalId } from "@octant/contracts/checkout-threads";
import type { ProjectId } from "@octant/contracts/projects";
import type { RunningProjectShell } from "@octant/contracts/project-terminals";
import {
  ASK_PRESENTATION,
  NEEDS_YOU_PRESENTATION,
  type AskPresentationState,
} from "@octant/theme/status-presentation";
import { projectShellOpenedWhere } from "../projects/projectShellOpened";
import type { NavigatorConversationClients } from "../navigator/NavigatorPanel";
import {
  UNSUPPORTED_NAVIGATOR_ASSISTANT,
  type NavigatorAssistantController,
} from "../navigator/useNavigatorAssistant";
import { ProjectMark } from "../projects/ProjectMark";
import { ListedThreadActivityContext, threadAgeAgo } from "../projects/threadRowShortAge";
import { readableModelId } from "../providers/providerModelLabel";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { StateWord } from "../ui/StatusMark";
import { AppBackdrop, type BackgroundImageFetcher } from "../theme/AppBackdrop";
import { useIncreasedContrast } from "../theme/ThemeSettingsProvider";
import { useLightScheme } from "../theme/useLightScheme";
import { useMediaQueryMatches } from "../theme/useMediaQueryMatches";
import { ZenAppearancePanel } from "./ZenAppearancePanel";
import { ZenGroundEffectLayer } from "./ZenGroundEffectLayer";
import { useZenFrost } from "./zenFrost";
import { ZenBar, type ZenSheetName } from "./ZenBar";
import { ZenAssistant } from "./ZenAssistant";
import { ZenSheet } from "./ZenSheet";
import { ZenSpaceSwitcher } from "./ZenSpaceSwitcher";
import { ZenThreadElement, type ZenLiveThreadCard } from "./ZenThreadElement";
import { ZenThreadPicker } from "./ZenThreadPicker";
import { ZenTimer } from "./widgets/ZenTimer";
import { ZenChecklist } from "./widgets/ZenChecklist";
import { ZenNotes } from "./widgets/ZenNotes";
import { ZenReference } from "./widgets/ZenReference";
import { useZenArrivals } from "./useZenArrivals";
import { readReferenceAddress } from "./zenReferenceAddress";
import { scrollFadeRef } from "../ui/scrollFade";
import {
  bringElementToFront,
  carryCard,
  computeVisibleRegion,
  drawnPlace,
  fitDesk,
  holdPlace,
  inReadingOrder,
  nudgeGeometry,
  sizeCard,
  standWithin,
  tileCards,
  tileCardsBesideBrowser,
  wholeDesk,
  type ZenDeskView,
  type ZenHeldDesk,
  type ZenHeldDesks,
  type ZenRequestRoom,
  type ZenRequestRooms,
  type ZenResizeEdge,
} from "./zenGeometry";

export interface ZenSurfaceProps {
  readonly barCollapsed: boolean;
  /** The spaces this window holds, or null before the zone has been read. */
  readonly focusZone?: ZenFocusZone | null;
  readonly spacesBusy?: boolean;
  readonly onAddSpace?: (name: string) => void;
  readonly onRemoveSpace?: (spaceId: ZenSpaceId) => void;
  readonly onRenameSpace?: (spaceId: ZenSpaceId, name: string) => void;
  readonly onShowSpace?: (spaceId: ZenSpaceId) => void;
  readonly message?: string;
  readonly onDismissMessage?: () => void;
  readonly onExit: () => void;
  readonly onAddTimer?: (durationMs: number) => void;
  /** Adds a terminal owned by the chosen checkout thread to this space. */
  readonly onAddTerminal?: (sourceContext: ZenSourceContext) => void;
  /** Whether the checkout thread is present in the current Code snapshot. */
  readonly canAddTerminal?: (sourceContext: ZenSourceContext) => boolean;
  /** Docks a research browser for the chosen folder or checkout thread. */
  readonly onAddBrowser?: (sourceContext: ZenSourceContext) => void;
  /** Reads the thread catalog without opening the Threads panel. */
  readonly onLoadThreads?: () => void;
  /**
   * The checkout Project this window holds, offered as "This Project" for a
   * terminal with no thread. Absent when the window holds no checkout Project or
   * the host cannot open Project terminals.
   */
  readonly projectTerminalTarget?: { readonly projectId: ProjectId; readonly name: string };
  /** Starts a terminal at that Project's root and pins its card. */
  readonly onAddProjectTerminal?: (projectId: ProjectId) => void;
  /**
   * Reads that Project's running shells this window may pick up, each with
   * where it was opened, asked each time the Add terminal list opens.
   */
  readonly readProjectShells?: (
    projectId: ProjectId,
  ) => Promise<ReadonlyArray<RunningProjectShell>>;
  /** Pins a card onto a shell another window or device of the person opened. */
  readonly onPickUpProjectTerminal?: (projectId: ProjectId, terminalId: CodeTerminalId) => void;
  /**
   * The folder or checkout Project this window holds, offered as "This Project" for
   * a browser with no thread. Absent when the window holds neither.
   */
  readonly projectBrowserTarget?: { readonly projectId: ProjectId; readonly name: string };
  /** Docks that Project's own browser at the space's edge. */
  readonly onAddProjectBrowser?: (projectId: ProjectId) => void;
  readonly onExpandBar: () => void;
  readonly onHideBar: () => void;
  readonly onCreateWidget?: (kind: "notes" | "checklist") => void;
  readonly onCreateReference?: (url: string, label?: string) => void;
  readonly onUploadBackground?: (file: File) => void;
  /**
   * The application's own ground, already resolved against the theme and the
   * accessibility settings. A space whose background is `theme` stands on
   * this one rather than on a ground of Zen's own; without it, such a space
   * shows the plain workspace ground.
   */
  readonly appBackground?: ResolvedAppBackground;
  /** Reads an application-ground photo through the window's own authority. */
  readonly appBackgroundFetcher?: BackgroundImageFetcher;
  readonly backgroundImageUrl?: string;
  readonly backgroundStatus?: "ready" | "loading" | "unavailable";
  readonly onSaveNotes?: (
    elementId: ZenElementPayload["elementId"],
    content: string,
    expectedWidgetVersion: number,
  ) => Promise<void>;
  readonly onAddChecklistItem?: (
    elementId: ZenElementPayload["elementId"],
    text: string,
    expectedWidgetVersion: number,
  ) => Promise<void>;
  readonly onSetChecklistItemCompleted?: (
    elementId: ZenElementPayload["elementId"],
    itemId: ZenChecklistItemId,
    done: boolean,
    expectedWidgetVersion: number,
  ) => Promise<void>;
  readonly onReorderChecklistItem?: (
    elementId: ZenElementPayload["elementId"],
    itemId: ZenChecklistItemId,
    beforeItemId: ZenChecklistItemId | null,
    expectedWidgetVersion: number,
  ) => Promise<void>;
  readonly onRemoveChecklistItem?: (
    elementId: ZenElementPayload["elementId"],
    itemId: ZenChecklistItemId,
    expectedWidgetVersion: number,
  ) => Promise<void>;
  readonly onRemoveElement?: (elementId: ZenElementPayload["elementId"]) => void;
  readonly onUpdateElement: (element: ZenElementPayload) => void | Promise<void>;
  readonly onUpdateViewport: (viewport: ZenViewport) => void;
  /** Switches the space between the wall and a hand-made arrangement. */
  readonly onSetLayout?: (layout: ZenSpaceLayout) => void;
  readonly assistant?: ZenAssistantSnapshot | null;
  readonly assistantOpen?: boolean;
  readonly panelBusy?: boolean;
  readonly threadEntries?: ReadonlyArray<ZenThreadCatalogEntry>;
  /** The threads that wait for the person's answer, by id, each with what it asks for. */
  readonly waitingThreadAsks?: ReadonlyMap<string, AskPresentationState>;
  readonly threadPickerOpen?: boolean;
  readonly threadQuery?: string;
  readonly onPinThread?: (catalogRef: ZenThreadCatalogRef) => void;
  /** Leaves the desk for the thread, to answer what its card has no room to show. */
  readonly onOpenThread?: (entry: ZenThreadCatalogEntry) => void;
  readonly onCloseAssistant?: () => void;
  readonly onCloseThreadPicker?: () => void;
  /**
   * Builds the live surface for one pinned card, or returns undefined when
   * this window hosts no live card for that source context. The focus zone holds no
   * thread clients of its own: it says which cards may stream and hands each
   * one its own source context, and the shell decides what that context is
   * allowed to open. Nothing here is shared between cards.
   */
  readonly renderLiveThread?: (input: {
    readonly sourceContext: ZenSourceContext;
    readonly entry: ZenThreadCatalogEntry;
    readonly activity: ZenLiveCardActivity;
  }) => ZenLiveThreadCard | undefined;
  /**
   * Builds the surface for one pinned terminal, or returns undefined when this
   * window cannot open one. The focus zone holds no Code client of its own: it
   * says which cards may stream and hands each one the shell it was pinned to,
   * and the shell decides what that terminal is allowed to do.
   */
  readonly renderTerminal?: (input: {
    readonly element: Extract<ZenElementPayload, { kind: "terminal" }>;
    readonly activity: ZenLiveCardActivity;
  }) => ReactNode | undefined;
  /**
   * Builds the surface for one pinned Project terminal, or returns undefined
   * when this window cannot open one. The card names a Project and a shell and
   * nothing else; the host decides what that shell may still do.
   */
  readonly renderProjectTerminal?: (input: {
    readonly element: Extract<ZenElementPayload, { kind: "project-terminal" }>;
    readonly activity: ZenLiveCardActivity;
  }) => ReactNode | undefined;
  /**
   * Builds the surface for one pinned canvas, or returns undefined when this
   * window cannot read one. The focus zone holds no Canvas client of its own:
   * it hands over the document the card was pinned to, and the host decides
   * whether that canvas may be read at all.
   */
  readonly renderCanvas?: (input: {
    readonly element: Extract<ZenElementPayload, { kind: "canvas" }>;
  }) => ReactNode | undefined;
  /**
   * Builds the docked research browser, or returns undefined when this window
   * cannot show one. Rendered outside the canvas on purpose: the page is a
   * native view the host places by absolute window bounds, so it cannot live
   * under the canvas's CSS transform. As with every other surface here, the
   * zone holds no browser client of its own and only hands over the dock the
   * space is bound to.
   */
  readonly renderResearchDock?: (input: {
    readonly dock: NonNullable<ZenSpace["research"]>;
    /** The bound thread's name, where the desk already knows it. */
    readonly threadTitle?: string;
  }) => ReactNode | undefined;
  /**
   * Opens this window's Zen assistant surface. Awaited before a turn is sent,
   * because opening is what binds the surface to the conversation, and a turn
   * that overtakes the binding is answered without Zen's own actions.
   */
  readonly onOpenAssistant?: () => void | Promise<void>;
  readonly onOpenThreads?: (query?: string) => void;
  readonly onOpenSettings?: (target: SettingsDeepLink) => void;
  /**
   * The shared Navigator reader. Absent means this Zen surface was given no
   * Navigator, which its assistant reports rather than papers over.
   */
  readonly navigatorAssistant?: NavigatorAssistantController;
  /** What the window lends Navigator to show its conversation as a thread. */
  readonly navigatorConversation?: NavigatorConversationClients;
  /** What the window shows above Navigator's conversation. */
  readonly navigatorLead?: ReactNode;
  /** Saves the model Navigator runs on inline, matching the other Navigator fronts. */
  readonly onChooseNavigatorModel?: (model: NavigatorAssistantModelRef) => void;
  /**
   * Re-reads what is Zen's about the assistant surface once a turn has stopped
   * running. The conversation is the host's, but what the turn's tool calls
   * did to this space is Zen's, and nothing else asks the host for it.
   */
  readonly onAssistantTurn?: () => void | Promise<void>;
  readonly onTimerAction?: (
    elementId: ZenElementPayload["elementId"],
    action: ZenTimerAction,
    durationMs?: number,
  ) => void;
  readonly onRefreshTimers?: () => void;
  readonly onUpdateAppearance?: (
    patch: Partial<ZenAppearance> & Pick<ZenAppearance, "dimming" | "elementOpacity">,
  ) => void;
  readonly space: ZenSpace;
  /**
   * Where the window keeps what it holds of its desks, so leaving Zen and
   * coming back finds them as they stood. Without it they last as long as this
   * surface.
   */
  readonly heldDesks?: { current: ZenHeldDesks };
}

type ElementInteraction = {
  readonly kind: "move" | "resize";
  readonly edge: ZenResizeEdge;
  /** The card at the place a move here starts from, in front of the others. */
  readonly element: ZenElementPayload;
  /** The desk as it was drawn when the card was taken hold of. */
  readonly desk: ZenDeskView;
  readonly startX: number;
  readonly startY: number;
};

/** A card on its way: its place, and where this window draws it. */
type ElementPreview = {
  readonly elementId: string;
  readonly place: ZenGeometry;
  readonly geometry: ZenGeometry;
};

/** A press that slips by less than this many pixels is still a press. */
const DRAG_THRESHOLD = 4;

/* Every edge and corner resizes. One invisible corner grip was the only way
   to size a card, and nobody found it. */
const RESIZE_EDGES: ReadonlyArray<ZenResizeEdge> = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

function useZenEffectiveAppearance(appearance: ZenAppearance): ZenAppearance {
  const reducedMotion = useMediaQueryMatches("(prefers-reduced-motion: reduce)");
  const reducedTransparency = useMediaQueryMatches("(prefers-reduced-transparency: reduce)");
  // The app's Increased contrast setting reaches Zen as well as the system's.
  const increasedContrast = useIncreasedContrast();

  return useMemo(
    () =>
      resolveAccessibilityFallbacks(
        appearance,
        reducedMotion,
        reducedTransparency,
        increasedContrast,
      ),
    [appearance, increasedContrast, reducedMotion, reducedTransparency],
  );
}

export function ZenSurface(props: ZenSurfaceProps) {
  const listedAt = useContext(ListedThreadActivityContext);
  const navigatorAssistant = props.navigatorAssistant ?? UNSUPPORTED_NAVIGATOR_ASSISTANT;
  // What a turn's tool calls did to this space is Zen's to read; the
  // conversation itself is the host's. Kept in a ref so the panel's settled
  // effect does not re-run for a new callback identity.
  const assistantTurn = useRef(props.onAssistantTurn);
  assistantTurn.current = props.onAssistantTurn;
  const onAssistantTurnSettled = useCallback(() => void assistantTurn.current?.(), []);
  const [focusedId, setFocusedId] = useState<string | undefined>(undefined);
  const [interaction, setInteraction] = useState<ElementInteraction | null>(null);
  const [previewGeometry, setPreviewGeometry] = useState<ElementPreview | undefined>(undefined);
  // "Add" and "Widgets" were two panels for one act, and both offered a way to
  // pin a thread. One destination now holds everything a person can put on the
  // wall.
  const [manualPanel, setManualPanel] = useState<"add" | "appearance" | null>(null);
  const [toolTarget, setToolTarget] = useState<"terminal" | "browser" | null>(null);
  // The four sheets open in one place, so opening one closes the one before it.
  useEffect(() => {
    if (props.threadPickerOpen) {
      setManualPanel(null);
      setToolTarget(null);
    }
  }, [props.threadPickerOpen]);
  useEffect(() => {
    if (props.assistantOpen) {
      setManualPanel(null);
      setToolTarget(null);
    }
  }, [props.assistantOpen]);
  const openSheet: ZenSheetName | undefined =
    manualPanel ??
    (props.threadPickerOpen === true
      ? "threads"
      : props.assistantOpen === true
        ? "navigator"
        : undefined);
  const sheetOpen = openSheet !== undefined;
  const [timerMinutes, setTimerMinutes] = useState(DEFAULT_ZEN_TIMER_DURATION_MS / 60_000);
  const [referenceUrl, setReferenceUrl] = useState("");
  const [referenceLabel, setReferenceLabel] = useState("");
  const [removingElement, setRemovingElement] = useState<ZenElementPayload>();
  const [removingSpace, setRemovingSpace] = useState<{
    readonly spaceId: ZenSpaceId;
    readonly name: string;
  }>();
  const [referenceProblem, setReferenceProblem] = useState<string>();
  // The card a press in the Threads sheet asked to see.
  const [broughtForward, setBroughtForward] = useState<string>();
  const surfaceRef = useRef<HTMLDivElement>(null);
  // Which cards may stream depends on how much of the space is on screen, and
  // the surface fills the window, so the only thing that changes that size is a
  // window resize. The cards move in the same step as the window: left to
  // React, a busy computer shows them past the edge of a smaller one first.
  const [surfaceSize, setSurfaceSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    function measure(): void {
      const node = surfaceRef.current;
      if (node === null) return;
      setSurfaceSize({ width: node.clientWidth, height: node.clientHeight });
    }
    const follow = () => flushSync(measure);
    measure();
    window.addEventListener("resize", follow);
    return () => window.removeEventListener("resize", follow);
  }, []);
  const storedAppearance = useMemo(
    () => withCurrentDefaultGround(props.space.appearance),
    [props.space.appearance],
  );
  const appearance = useZenEffectiveAppearance(storedAppearance);
  const sorted = useMemo(
    () => [...props.space.elements].sort((a, b) => a.zIndex - b.zIndex),
    [props.space.elements],
  );
  // A space is a desk: every card stays where the person puts it and sizes
  // the way they drag it. The wall's tiling survives as two things only: the
  // first arrangement of a space that has never been arranged (it is written
  // down as ordinary geometry, below), and Tidy, which re-tiles on request. A
  // wall that re-tiled on its own refused every drag, so a card could not be
  // moved or resized at all outside a mode nobody found.
  const wall = props.space.layout === "wall";
  // The spaces bar floats over the top of the surface and the Navigator bar
  // over the bottom; tiles that filled the whole area would put their first
  // and last rows underneath them.
  const wallInsets = useMemo(
    () => ({
      insetTop: ZEN_WALL_INSET_TOP,
      insetBottom: props.barCollapsed ? ZEN_WALL_INSET_BOTTOM_COLLAPSED : ZEN_WALL_INSET_BOTTOM,
    }),
    [props.barCollapsed],
  );
  // Several cards being written down together stand where they are going until
  // the last write lands, so the desk is never drawn half moved.
  const [arranging, setArranging] = useState<ReadonlyMap<string, ZenGeometry>>();
  // A window smaller than the one the desk was arranged in shows it squeezed
  // by one share, or tiled where a squeezed card would be too small to read.
  // The arrangement stays as the person left it. A card moved on a squeezed
  // desk moves in the arrangement too, by the same share and alone; one moved
  // on a tiled desk stays where it was put in this window, and nothing is
  // stored. What that takes is held here by space, for as long as the window
  // keeps its size and the space its cards.
  const deskId = String(props.space.spaceId);
  const windowDesks = props.heldDesks;
  const [heldDesks, setHeldDesks] = useState<ZenHeldDesks>(() => windowDesks?.current ?? new Map());
  const heldDesk = heldDesks.get(deskId);
  // What each request that waits takes of its card, as the card measures it.
  const [requestRooms, setRequestRooms] = useState<ZenRequestRooms>(() => new Map());
  const holdRequestRoom = useCallback(
    (elementId: ZenElementPayload["elementId"], room: ZenRequestRoom | undefined) =>
      setRequestRooms((rooms) => {
        const card = String(elementId);
        const held = rooms.get(card);
        if (held?.least === room?.least && held?.whole === room?.whole) return rooms;
        const next = new Map(rooms);
        if (room === undefined) next.delete(card);
        else next.set(card, room);
        return next;
      }),
    [],
  );
  // A desk that is being tiled is written down whole, so nothing arrives on it.
  const cards = useZenArrivals(
    sorted,
    surfaceSize,
    wallInsets,
    wall || arranging !== undefined ? undefined : heldDesk,
    props.onUpdateElement,
  );
  const desk = useMemo(() => {
    if (!wall && arranging !== undefined) {
      const arranged = cards.map((element) => {
        const geometry = arranging.get(String(element.elementId));
        return geometry === undefined ? element : { ...element, geometry };
      });
      return wholeDesk(arranged, surfaceSize, heldDesk);
    }
    if (!wall) return fitDesk(cards, surfaceSize, wallInsets, heldDesk, requestRooms);
    const tiles = tileCards(props.space.elements, surfaceSize, {
      ...wallInsets,
      // A sheet opens at the left edge and the wall stands beside it. A window
      // too narrow for a card beside the sheet keeps the whole width, and the
      // sheet lies over the cards there.
      insetLeft: sheetOpen && surfaceSize.width >= ZEN_SHEET_MIN_SURFACE ? ZEN_SHEET_INSET : 0,
    });
    const tiled = props.space.elements.map((element, index) => {
      const tile = tiles[index];
      return tile === undefined ? element : { ...element, geometry: tile };
    });
    return wholeDesk(tiled, surfaceSize, heldDesk);
  }, [
    arranging,
    cards,
    heldDesk,
    props.space.elements,
    requestRooms,
    sheetOpen,
    surfaceSize,
    wall,
    wallInsets,
  ]);
  const laidOut = desk.elements;
  // The page holds the cards in the space's own order, and z-index alone says
  // which lies over which. A card that moved in the page as a press raised it
  // lost that press.
  const drawnCards = useMemo(() => {
    const cards = new Map(laidOut.map((element) => [String(element.elementId), element]));
    return props.space.elements.flatMap((element) => cards.get(String(element.elementId)) ?? []);
  }, [laidOut, props.space.elements]);
  const holdDesk = useCallback(
    (held: ZenHeldDesk | undefined) =>
      setHeldDesks((desks) => {
        if (desks.get(deskId) === held) return desks;
        const next = new Map(desks);
        if (held === undefined) next.delete(deskId);
        else next.set(deskId, held);
        return next;
      }),
    [deskId],
  );
  useEffect(() => holdDesk(desk.held), [desk.held, holdDesk]);
  useEffect(() => {
    if (windowDesks !== undefined) windowDesks.current = heldDesks;
  }, [heldDesks, windowDesks]);
  const background = appearance.background;
  const forceOpaque = appearance.reducedTransparency || appearance.increasedContrast;
  const focusedElement = props.space.elements.find(
    (element) => String(element.elementId) === focusedId,
  );
  const focusedThreadContext =
    focusedElement?.kind === "thread" ? focusedElement.sourceContext : undefined;
  // The Project this window holds, when it can take a terminal or browser of
  // its own. Offered first in the pickers, before any thread.
  const projectTerminal =
    props.onAddProjectTerminal === undefined ? undefined : props.projectTerminalTarget;
  const projectBrowser =
    props.onAddProjectBrowser === undefined ? undefined : props.projectBrowserTarget;
  // The Project's running shells, offered under "This Project" unless this
  // space already shows them.
  const [projectShells, setProjectShells] = useState<ReadonlyArray<RunningProjectShell>>([]);
  const { readProjectShells } = props;
  const projectShellsFor = projectTerminal?.projectId;
  const listingProjectShells = toolTarget === "terminal" && manualPanel === "add";
  useEffect(() => {
    if (!listingProjectShells || projectShellsFor === undefined || readProjectShells === undefined)
      return;
    let current = true;
    void readProjectShells(projectShellsFor)
      .then((shells) => {
        if (current) setProjectShells(shells);
      })
      .catch(() => {
        if (current) setProjectShells([]);
      });
    return () => {
      current = false;
      setProjectShells([]);
    };
  }, [listingProjectShells, projectShellsFor, readProjectShells]);
  const projectShellsToPickUp =
    props.onPickUpProjectTerminal === undefined
      ? []
      : projectShells.filter(
          (shell) =>
            !props.space.elements.some(
              (element) =>
                element.kind === "project-terminal" &&
                String(element.terminalId) === String(shell.terminalId),
            ),
        );
  // The threads a terminal or browser can open in, the focused card's first.
  const toolCandidates = (props.threadEntries ?? [])
    .filter((entry) =>
      toolTarget === "terminal"
        ? entry.sourceContext.threadKind === THREAD_ROUTE.checkout &&
          props.canAddTerminal?.(entry.sourceContext) !== false
        : entry.sourceContext.threadKind === THREAD_ROUTE.checkout ||
          entry.sourceContext.threadKind === THREAD_ROUTE.folder,
    )
    .sort((left, right) => {
      const focused = (entry: ZenThreadCatalogEntry) =>
        focusedThreadContext !== undefined &&
        String(entry.threadId) === String(focusedThreadContext.threadId)
          ? 0
          : 1;
      return focused(left) - focused(right);
    });
  const threadCardActivity = useMemo(() => {
    const focusedElementId = focusedElement?.elementId;
    const resolved = resolveZenLiveCardActivity({
      // The laid-out geometry, not the stored one: on a wall the stored
      // rectangles are whatever an earlier arrangement left behind, and a card
      // would be judged off screen while it is plainly in front of the reader.
      elements: laidOut,
      // The desk is the window: nothing is off screen to pan to, and a pan or
      // zoom stored by the old canvas would strand cards out of reach, so the
      // surface always draws at one to one.
      visibleRegion: computeVisibleRegion({ panX: 0, panY: 0, scale: 1 }, surfaceSize),
      ...(focusedElementId === undefined ? {} : { focusedElementId }),
    });
    return new Map(resolved.map((card) => [String(card.elementId), card]));
  }, [focusedElement?.elementId, laidOut, surfaceSize]);

  // A space still on the wall is settled once: its tiles are written as each
  // card's geometry, in order, and the space leaves the wall. From then on the
  // cards are where they were drawn, and moving one moves only that one.
  const settledSpace = useRef<string | undefined>(undefined);
  const onUpdateElement = props.onUpdateElement;
  const onSetLayout = props.onSetLayout;
  useEffect(() => {
    if (!wall || onSetLayout === undefined) return;
    if (surfaceSize.width === 0 || surfaceSize.height === 0) return;
    const spaceId = String(props.space.spaceId);
    if (settledSpace.current === spaceId) return;
    settledSpace.current = spaceId;
    const tiles = laidOut;
    void (async () => {
      try {
        for (const element of tiles) {
          await onUpdateElement(element);
        }
        onSetLayout("arrange");
      } catch {
        // A write that failed leaves the space on the wall, where nothing
        // moves. Forget that it was settled so the next render tries again
        // rather than stranding it for the session.
        if (settledSpace.current === spaceId) settledSpace.current = undefined;
      }
    })();
  }, [laidOut, onSetLayout, onUpdateElement, props.space.spaceId, surfaceSize, wall]);

  // A space arranged under the old canvas kept the geometry its pan and zoom
  // drew it at, up to thousands of pixels outside any window. With no pan or
  // zoom left to reach them, such windows are tidied onto the desk once when
  // the space opens. A desk arranged on a larger display is left alone: it is
  // shown squeezed here and returns whole there.
  const rescuedSpace = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (wall || surfaceSize.width === 0 || surfaceSize.height === 0) return;
    const spaceId = String(props.space.spaceId);
    if (rescuedSpace.current === spaceId) return;
    rescuedSpace.current = spaceId;
    if (props.space.elements.some((element) => fromOldCanvas(element.geometry, surfaceSize))) {
      void tidy();
    }
    // Once per space: tidy reads the elements and surface it is called with.
  }, [props.space.spaceId, surfaceSize, wall]);

  /** Re-tiles every card to the room the surface has now, in the order they are read here. */
  async function tidy(): Promise<void> {
    const ordered = inReadingOrder(laidOut).map(storedElement);
    const surface = surfaceRef.current?.getBoundingClientRect();
    const browser = surfaceRef.current
      ?.querySelector(".zen-research:not(.zen-research--collapsed)")
      ?.getBoundingClientRect();
    const tiles = tileCardsBesideBrowser(
      ordered,
      surfaceSize,
      wallInsets,
      requestRooms,
      surface === undefined || browser === undefined || browser.width === 0
        ? undefined
        : { left: browser.left - surface.left, right: browser.right - surface.left },
    );
    await arrange(
      ordered.flatMap((element, index) => {
        const tile = tiles[index];
        return tile === undefined || sameGeometry(tile, element.geometry)
          ? []
          : [{ ...element, geometry: tile, minimized: false }];
      }),
    );
  }

  /**
   * Writes the cards down one at a time, drawn where they are going. That is
   * the arrangement from then on, so nothing of the one before it is held.
   */
  async function arrange(elements: ReadonlyArray<ZenElementPayload>): Promise<void> {
    setArranging(new Map(elements.map((next) => [String(next.elementId), next.geometry])));
    try {
      for (const element of elements) await props.onUpdateElement(element);
    } finally {
      setArranging(undefined);
      holdDesk(undefined);
    }
  }

  /** A card as it is stored: what it is drawn at may be squeezed to this window. */
  function storedElement(element: ZenElementPayload): ZenElementPayload {
    return (
      props.space.elements.find((candidate) => candidate.elementId === element.elementId) ?? element
    );
  }

  /** The card at its own place: the arrangement's on a squeezed desk, else as it is drawn. */
  function placedElement(element: ZenElementPayload): ZenElementPayload {
    if (previewGeometry?.elementId === element.elementId)
      return { ...element, geometry: previewGeometry.place };
    return desk.shareX === 1 && desk.shareY === 1 ? element : storedElement(element);
  }

  /**
   * Puts one card where a person moved or sized it, and writes down no other.
   * A place on a tiled desk is held for this window and not stored, and a press
   * gives no place at all: either stores no more than the card coming forward.
   * What a request has been given on a tiled desk since the drag began stays.
   */
  function placeCard(
    on: ZenDeskView,
    card: ZenElementPayload,
    place?: ZenGeometry,
  ): void | Promise<void> {
    const stored = storedElement(card);
    const same = on.tiled && desk.tiled && on.held?.key === desk.held?.key;
    if (place !== undefined) holdDesk(holdPlace(same ? desk : on, card.elementId, place));
    const geometry = place === undefined || on.tiled ? stored.geometry : place;
    if (card.zIndex === stored.zIndex && sameGeometry(geometry, stored.geometry)) return;
    return props.onUpdateElement({ ...stored, zIndex: card.zIndex, geometry });
  }

  /**
   * The card's own reading of its own thread.
   *
   * Every lookup is keyed by this element's source context, never by whatever
   * the shell happens to have open, so a card can only ever show the thread it
   * was pinned to.
   */
  function resolveThreadCard(element: Extract<ZenElementPayload, { kind: "thread" }>): {
    readonly entry?: ZenThreadCatalogEntry;
    readonly live?: ZenLiveThreadCard;
  } {
    const entry = props.threadEntries?.find(
      (candidate) =>
        candidate.mode === element.sourceContext.mode &&
        String(candidate.threadId) === String(element.sourceContext.threadId),
    );
    if (entry === undefined) return {};
    const activity = threadCardActivity.get(String(element.elementId));
    if (props.renderLiveThread === undefined || activity === undefined) return { entry };
    const live = props.renderLiveThread({
      sourceContext: element.sourceContext,
      entry,
      activity,
    });
    return live === undefined ? { entry } : { entry, live };
  }
  /**
   * The card's own window onto its own shell, keyed by the terminal it was
   * pinned to rather than by whatever Code the shell happens to be showing.
   */
  function renderTerminalCard(
    element: Extract<ZenElementPayload, { kind: "terminal" }>,
  ): ReactNode | undefined {
    const activity = threadCardActivity.get(String(element.elementId));
    if (props.renderTerminal === undefined || activity === undefined) return undefined;
    return props.renderTerminal({ element, activity });
  }

  function renderProjectTerminalCard(
    element: Extract<ZenElementPayload, { kind: "project-terminal" }>,
  ): ReactNode | undefined {
    const activity = threadCardActivity.get(String(element.elementId));
    if (props.renderProjectTerminal === undefined || activity === undefined) return undefined;
    return props.renderProjectTerminal({ element, activity });
  }

  const resolvedBackground = resolveZenBackgroundStyle(background, props.backgroundImageUrl);
  /**
   * The application ground as this space should show it.
   *
   * The value arrives already resolved against the theme and the app's own
   * accessibility settings, and Zen draws that rather than deciding again —
   * so Increased contrast, which resolves the ground to `none`, clears it
   * here exactly as it does under the shell. Zen resolves the same two
   * preferences for its own surface as well, and honours whichever reading
   * asks for less, rather than moving a picture a space was told to hold
   * still.
   */
  const appGround =
    !resolvedBackground.appGround || props.appBackground === undefined
      ? undefined
      : appearance.increasedContrast
        ? undefined
        : appearance.reducedMotion && props.appBackground.backgroundAnimated
          ? {
              ...props.appBackground,
              backgroundAnimated: false,
              backgroundUrl: props.appBackground.backgroundStillUrl,
            }
          : props.appBackground;
  const groundEffectLayer = resolveGroundEffect(appearance, props.backgroundImageUrl);
  // Glass shows the ground through itself. Over a picture, Zen's or the one
  // the application's ground shows, that takes the picture blurred; a colour
  // or a gradient is already smooth and is shown as it is; and a drawn
  // ground, or no readable picture, keeps the dense fill.
  const lightScheme = useLightScheme();
  const appGroundPicture =
    forceOpaque || appGround === undefined || props.appBackgroundFetcher === undefined
      ? undefined
      : resolveAppGroundPicture(appGround, lightScheme);
  const appGroundPhotoUrl = useAppGroundPhotoUrl(
    props.appBackgroundFetcher,
    appGroundPicture?.kind === "photo" ? appGroundPicture.backgroundId : undefined,
  );
  const frostPicture = forceOpaque
    ? undefined
    : appGroundPicture === undefined
      ? resolveGroundPicture(background, props.backgroundImageUrl)
      : {
          src: appGroundPicture.kind === "photo" ? appGroundPhotoUrl : appGroundPicture.src,
          fill: "cover" as const,
        };
  const frostUrl = useZenFrost({
    src: frostPicture?.src,
    fill: frostPicture?.fill ?? "cover",
    opacity: appGroundPicture?.kind === "photo" ? appGroundPicture.opacity : 1,
    viewport: surfaceSize,
  });
  const glassGround = forceOpaque
    ? "plain"
    : frostUrl !== undefined
      ? "picture"
      : background.kind === "solid" || background.kind === "gradient"
        ? "smooth"
        : "plain";
  const overlay = Math.max(
    appearance.dimming,
    background.kind === "image" || background.kind === "builtin" ? background.overlay : 0,
  );

  function focusElement(element: ZenElementPayload): void {
    setFocusedId(element.elementId);
    // Raising a card is how one stops hiding another. Nothing on a wall is
    // behind anything, so focusing a card writes no z-index there; the wall
    // reads the space's own order and would ignore the new one anyway.
    if (wall) return;
    const raised = bringElementToFront(props.space.elements, element.elementId);
    const next = raised.find((el) => el.elementId === element.elementId);
    if (next !== undefined && next.zIndex !== element.zIndex) {
      props.onUpdateElement(next);
    }
  }

  function beginElementInteraction(
    event: PointerEvent<HTMLElement>,
    element: ZenElementPayload,
    kind: "move" | "resize",
    edge: ZenResizeEdge = "se",
  ): void {
    if (element.locked) return;
    if (event.button !== 0) return;
    // For the moment a never-arranged space is being written down, its cards
    // are still drawn from the wall; a drag started then would begin from a
    // rectangle the stored one has not caught up with.
    if (wall) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is unavailable in the DOM test environment; the
      // surface-level pointer handlers still complete the interaction there.
    }
    setFocusedId(element.elementId);
    const raised = bringElementToFront(props.space.elements, element.elementId).find(
      (candidate) => candidate.elementId === element.elementId,
    );
    pendingPreviewRef.current = undefined;
    setInteraction({
      kind,
      edge,
      element: { ...(raised ?? element), geometry: placedElement(element).geometry },
      desk,
      startX: event.clientX,
      startY: event.clientY,
    });
  }

  const pendingPreviewRef = useRef<ElementPreview | undefined>(undefined);
  const previewFrameRef = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      if (previewFrameRef.current !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(previewFrameRef.current);
      }
      previewFrameRef.current = undefined;
      pendingPreviewRef.current = undefined;
    },
    [],
  );

  function handlePointerMove(event: PointerEvent<HTMLElement>): void {
    if (interaction === null) return;
    const dx = event.clientX - interaction.startX;
    const dy = event.clientY - interaction.startY;
    if (pendingPreviewRef.current === undefined && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    const { desk: on, element, edge } = interaction;
    const place =
      interaction.kind === "move"
        ? carryCard(on, element, dx, dy)
        : sizeCard(on, element, edge, dx, dy);
    const nextPreview = {
      elementId: element.elementId,
      place,
      geometry: drawnPlace(on, place),
    };
    pendingPreviewRef.current = nextPreview;
    if (typeof requestAnimationFrame !== "function") {
      setPreviewGeometry(nextPreview);
      return;
    }
    if (previewFrameRef.current !== undefined) return;
    previewFrameRef.current = requestAnimationFrame(() => {
      previewFrameRef.current = undefined;
      const latest = pendingPreviewRef.current;
      if (latest !== undefined) setPreviewGeometry(latest);
    });
  }

  function finishPointerInteraction(): void {
    if (interaction === null) return;
    if (previewFrameRef.current !== undefined && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(previewFrameRef.current);
      previewFrameRef.current = undefined;
    }
    const elementId = interaction.element.elementId;
    const latestPreview =
      pendingPreviewRef.current ??
      (previewGeometry?.elementId === elementId ? previewGeometry : undefined);
    pendingPreviewRef.current = undefined;
    const completion = placeCard(interaction.desk, interaction.element, latestPreview?.place);
    setInteraction(null);
    if (completion === undefined) {
      setPreviewGeometry(undefined);
      return;
    }
    setPreviewGeometry(latestPreview);
    void completion.finally(() => {
      setPreviewGeometry((current) => (current === latestPreview ? undefined : current));
    });
  }

  function handleElementKeyDown(
    event: KeyboardEvent<HTMLDivElement>,
    element: ZenElementPayload,
  ): void {
    if (event.target !== event.currentTarget) return;
    if (element.locked) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      if (props.onRemoveElement !== undefined) {
        setRemovingElement(element);
      }
      return;
    }
    if (
      event.key !== "ArrowLeft" &&
      event.key !== "ArrowRight" &&
      event.key !== "ArrowUp" &&
      event.key !== "ArrowDown"
    ) {
      return;
    }
    // Nudge and resize move a card within an arrangement. On a wall they would
    // write a geometry the wall ignores, so the arrows stay with the surface
    // and Delete keeps working.
    if (wall) return;
    event.preventDefault();
    // Where the arrow takes the card across the window. The desk reads it as it
    // reads the pointer's travel.
    const card = placedElement(element);
    const to = nudgeGeometry(element.geometry, event.key, event.shiftKey && !event.altKey);
    const dx = to.x - element.geometry.x;
    const dy = to.y - element.geometry.y;
    const place = event.altKey
      ? sizeCard(desk, card, dx === 0 ? "s" : "e", dx, dy)
      : carryCard(desk, card, dx, dy);
    void placeCard(desk, card, place);
  }

  // What a person wrote goes with the card and nothing brings it back, so ×
  // asks first. Every other card leaves at once.
  function requestRemoval(element: ZenElementPayload, card: Element | null): void {
    const typed = card?.querySelector("textarea")?.value.trim() ?? "";
    const holdsWords =
      (element.kind === "notes" && (element.content.trim().length > 0 || typed.length > 0)) ||
      (element.kind === "checklist" && element.items.length > 0);
    if (holdsWords) setRemovingElement(element);
    else props.onRemoveElement?.(element.elementId);
  }

  // Only the space in front is known here, so another one is always asked about.
  function requestSpaceRemoval(spaceId: ZenSpaceId): void {
    const empty =
      String(spaceId) === String(props.space.spaceId) &&
      props.space.elements.length === 0 &&
      (props.space.research ?? null) === null;
    const name = props.focusZone?.spaces.find(
      (candidate) => String(candidate.spaceId) === String(spaceId),
    )?.name;
    if (empty || name === undefined) props.onRemoveSpace?.(spaceId);
    else setRemovingSpace({ spaceId, name });
  }

  // The cards that hold a thread, so the Threads sheet can say which already stand here.
  const threadCards = new Map(
    props.space.elements.flatMap((element) =>
      element.kind === "thread"
        ? [[`${element.sourceContext.mode}:${String(element.sourceContext.threadId)}`, element]]
        : [],
    ),
  );

  function showOnDesk(element: ZenElementPayload): void {
    closeSheet();
    const raised = bringElementToFront(props.space.elements, element.elementId).find(
      (candidate) => candidate.elementId === element.elementId,
    );
    if (element.minimized) {
      const open = { ...(raised ?? element), minimized: false };
      props.onUpdateElement({ ...open, geometry: standWithin(open, desk.reach) });
    }
    setBroughtForward(String(element.elementId));
  }

  useEffect(() => {
    if (broughtForward === undefined) return;
    const element = props.space.elements.find(
      (candidate) => String(candidate.elementId) === broughtForward,
    );
    // A folded card is opened first, so raising it does not fold it again.
    if (element?.minimized === true) return;
    setBroughtForward(undefined);
    surfaceRef.current
      ?.querySelector<HTMLElement>(`[data-element-id="${CSS.escape(broughtForward)}"]`)
      ?.focus();
  }, [broughtForward, props.space.elements]);

  function addReference(): void {
    const address = readReferenceAddress(referenceUrl);
    if (address.kind === "refused") {
      setReferenceProblem(address.message);
      return;
    }
    props.onCreateReference?.(
      address.url,
      referenceLabel.trim().length === 0 ? undefined : referenceLabel.trim(),
    );
    setReferenceUrl("");
    setReferenceLabel("");
    setReferenceProblem(undefined);
    setManualPanel(null);
  }

  /**
   * Closes the sheet that is open, so the next one takes its place. True when
   * it was `asked`: pressing the key of the open sheet closes it.
   */
  function closeSheet(asked?: ZenSheetName): boolean {
    const wasAsked = asked !== undefined && openSheet === asked;
    setToolTarget(null);
    setManualPanel(null);
    if (props.threadPickerOpen === true) props.onCloseThreadPicker?.();
    if (props.assistantOpen === true) props.onCloseAssistant?.();
    return wasAsked;
  }

  function openThreads(): void {
    closeSheet();
    props.onOpenThreads?.();
  }

  function handleSurfaceKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== "Escape") return;
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    props.onExit();
  }

  // Escape closes what is open before it leaves Zen. Handled on the document
  // because a panel holds focus inside itself, so the key never reaches the
  // surface, and a person pressing Escape in the thread picker expects the
  // picker to close, not the whole focus zone.
  const closeTopPanel = useCallback((): boolean => {
    if (removingElement !== undefined || removingSpace !== undefined) {
      return false;
    }
    if (manualPanel !== null) {
      setManualPanel(null);
      return true;
    }
    if (props.threadPickerOpen === true) {
      props.onCloseThreadPicker?.();
      return true;
    }
    if (props.assistantOpen === true) {
      props.onCloseAssistant?.();
      return true;
    }
    return false;
  }, [manualPanel, props, removingElement, removingSpace]);

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Let modal dialogs, menus, selects, and popovers nested inside a Zen
      // panel handle Escape first instead of dismissing the whole panel underneath them.
      if (event.target instanceof Element) {
        const nestedOverlay = event.target.closest(
          '[role="alertdialog"], [role="menu"], [role="listbox"], [data-slot="dialog-popup"], [data-slot="popover-popup"], [data-slot="select-popup"]',
        );
        if (nestedOverlay !== null) return;
      }
      if (!closeTopPanel()) return;
      event.preventDefault();
      event.stopPropagation();
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [closeTopPanel]);

  // A pane draws the frost offset by where it stands, so each one is told. A
  // window's place is its stored geometry; the bars and sheets are placed by
  // the stylesheet, so theirs is measured whenever layout-affecting state
  // changes or a pane changes size.
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (surface === null || glassGround === "plain") return;
    const place = () => {
      const panes = [...surface.querySelectorAll<HTMLElement>(ZEN_MEASURED_PANES)];
      const origin = surface.getBoundingClientRect();
      const rects = panes.map((pane) => pane.getBoundingClientRect());
      panes.forEach((pane, index) => {
        const rect = rects[index];
        if (rect === undefined) return;
        pane.style.setProperty("--zen-pane-x", `${String(rect.left - origin.left)}px`);
        pane.style.setProperty("--zen-pane-y", `${String(rect.top - origin.top)}px`);
      });
      return panes;
    };
    const panes = place();
    if (typeof ResizeObserver === "undefined") return;
    let frameId: number | undefined;
    const schedulePlace = () => {
      if (typeof requestAnimationFrame !== "function") {
        place();
        return;
      }
      if (frameId !== undefined) return;
      frameId = requestAnimationFrame(() => {
        frameId = undefined;
        place();
      });
    };
    const observer = new ResizeObserver(schedulePlace);
    observer.observe(surface);
    for (const pane of panes) observer.observe(pane);
    return () => {
      if (frameId !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameId);
      }
      observer.disconnect();
    };
  }, [
    glassGround,
    openSheet,
    props.barCollapsed,
    props.space.elements.length,
    props.space.layout,
    props.space.spaceId,
    surfaceSize.height,
    surfaceSize.width,
  ]);

  return (
    <div
      aria-label="Zen workspace"
      className="zen-surface"
      data-glass-ground={glassGround}
      data-layout={wall ? "wall" : "arrange"}
      onKeyDown={handleSurfaceKeyDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointerInteraction}
      onPointerCancel={finishPointerInteraction}
      ref={surfaceRef}
      role="region"
      style={
        {
          ...resolvedBackground.style,
          "--zen-frost-image":
            frostUrl !== undefined
              ? `url("${frostUrl}")`
              : glassGround === "smooth"
                ? (resolvedBackground.style.backgroundImage ?? "none")
                : "none",
          ...(glassGround === "smooth"
            ? { "--zen-frost-color": resolvedBackground.style.backgroundColor }
            : {}),
          "--zen-surface-width": `${String(surfaceSize.width)}px`,
          "--zen-surface-height": `${String(surfaceSize.height)}px`,
        } as CSSProperties
      }
      tabIndex={0}
    >
      {resolvedBackground.systemGround ? <div aria-hidden="true" className="zen-ground" /> : null}
      {appGround === undefined || props.appBackgroundFetcher === undefined ? null : (
        <AppBackdrop fetcher={props.appBackgroundFetcher} placement="zen" resolved={appGround} />
      )}
      {groundEffectLayer === null ? null : <ZenGroundEffectLayer {...groundEffectLayer} />}
      <div className="zen-surface__titlebar window-drag-region" aria-hidden="true" />
      {(props.focusZone === null || props.focusZone === undefined) &&
      props.message === undefined ? null : (
        <div className="zen-surface__spaces-anchor window-no-drag">
          {props.focusZone === null || props.focusZone === undefined ? null : (
            <ZenSpaceSwitcher
              busy={props.spacesBusy === true}
              zone={props.focusZone}
              {...(props.onAddSpace === undefined ? {} : { onAddSpace: props.onAddSpace })}
              {...(props.onRemoveSpace === undefined ? {} : { onRemoveSpace: requestSpaceRemoval })}
              {...(props.onRenameSpace === undefined ? {} : { onRenameSpace: props.onRenameSpace })}
              {...(props.onShowSpace === undefined ? {} : { onShowSpace: props.onShowSpace })}
            />
          )}
          {/* Beside the space names, the one row no window stands in. */}
          {props.message === undefined ? null : (
            <div className="zen-surface__message" role="status">
              <span>{props.message}</span>
              {props.onDismissMessage === undefined ? null : (
                <OctantIconButton
                  label="Dismiss message"
                  onClick={props.onDismissMessage}
                  type="button"
                >
                  <X aria-hidden="true" size={16} />
                </OctantIconButton>
              )}
            </div>
          )}
        </div>
      )}
      {overlay > 0 ? (
        <div
          aria-hidden="true"
          className="zen-surface__overlay"
          style={{ opacity: overlay / 100 }}
        />
      ) : null}
      {background.kind === "image" && props.backgroundStatus !== "ready" ? (
        <div className="zen-surface__background-status" role="status">
          {props.backgroundStatus === "loading"
            ? "Loading local Zen background…"
            : "Zen background unavailable; using the safe default."}
        </div>
      ) : null}
      {props.space.elements.length === 0 ? (
        <div className="zen-surface__empty">
          <strong>Put your threads side by side</strong>
          <span>
            Open Threads to pin the ones you are following. Add brings a terminal, a browser, notes,
            a checklist, or a timer.
          </span>
        </div>
      ) : null}
      <div className="zen-surface__canvas" data-interacting={interaction?.kind}>
        {drawnCards.map((element) => {
          const threadCard = element.kind === "thread" ? resolveThreadCard(element) : undefined;
          // A live card draws the request itself. One that is folded or paused
          // says that its thread waits.
          const asks =
            threadCard?.entry === undefined || threadCard.live?.status === "streaming"
              ? undefined
              : props.waitingThreadAsks?.get(String(threadCard.entry.threadId));
          // The thread's own last move, as its sidebar row ages it.
          const threadAt =
            threadCard?.entry === undefined
              ? undefined
              : (listedAt.get(String(threadCard.entry.threadId)) ??
                threadCard.entry.recentActivityAt);
          const title =
            element.kind === "terminal" || element.kind === "project-terminal"
              ? `Terminal · ${element.title ?? "Terminal"}`
              : element.kind === "reference"
                ? (element.label ?? referenceSiteName(element.url))
                : "title" in element && typeof element.title === "string"
                  ? element.title
                  : element.kind === "notes"
                    ? "Notes"
                    : element.kind === "checklist"
                      ? "Checklist"
                      : element.kind === "thread"
                        ? // A card that hosts a conversation is named by that
                          // thread; three cards all labelled "Thread" tell a
                          // keyboard reader nothing about which one they are on.
                          (threadCard?.entry?.title ?? "Thread")
                        : element.kind === "timer"
                          ? "Timer"
                          : element.kind === "canvas"
                            ? // A card that hosts a document is named by that
                              // document; three cards all labelled "Canvas" tell
                              // a keyboard reader nothing about which one they
                              // are on.
                              (element.title ?? "Artifact")
                            : element.kind;
          const geometry =
            previewGeometry?.elementId === element.elementId
              ? previewGeometry.geometry
              : element.geometry;
          return (
            <div
              aria-label={title}
              className={`zen-el${focusedId === element.elementId ? " zen-element--focused" : ""}`}
              data-element-id={element.elementId}
              data-locked={element.locked ? "true" : undefined}
              data-minimized={element.minimized ? "true" : undefined}
              key={element.elementId}
              onFocus={() => focusElement(element)}
              onKeyDown={(event) => handleElementKeyDown(event, element)}
              role="group"
              style={{
                left: geometry.x,
                top: geometry.y,
                width: geometry.width,
                // A minimised card keeps only its title bar, so the bar's own
                // height is the honest one; the stored geometry height waits
                // for the restore.
                ...(element.minimized ? {} : { height: geometry.height }),
                zIndex: element.zIndex,
                opacity: forceOpaque ? 1 : appearance.elementOpacity,
                ...paneOrigin(geometry.x, geometry.y),
              }}
              tabIndex={0}
            >
              <header
                className="zen-el-head"
                onPointerDown={(event) => beginElementInteraction(event, element, "move")}
              >
                {threadCard?.entry === undefined || threadCard.entry.projectId === null ? (
                  <ZenElementIcon kind={element.kind} />
                ) : (
                  <span className="zen-el-mark" title={threadPlace(threadCard.entry)}>
                    <ProjectMark
                      name={threadCard.entry.projectLabel}
                      projectId={String(threadCard.entry.projectId)}
                      size={16}
                    />
                  </span>
                )}
                <span className="zen-el-title">{title}</span>
                {/* What answers and how long ago the thread last moved, or how
                    far a list has come: what a person following several
                    windows reads before anything in the body. */}
                {threadCard?.entry === undefined ? null : (
                  <span
                    className="zen-el-state"
                    // The words the thread's sidebar row has in its tooltip.
                    title={
                      asks === undefined
                        ? undefined
                        : `${NEEDS_YOU_PRESENTATION[asks].label}: ${ASK_PRESENTATION[asks].label.toLowerCase()}`
                    }
                  >
                    {asks === undefined ? (
                      <span className="zen-el-model" title={threadCard.entry.modelId}>
                        {readableModelId(threadCard.entry.modelId)}
                      </span>
                    ) : (
                      <StateWord state={NEEDS_YOU_PRESENTATION[asks]} />
                    )}
                    {threadAt === undefined ? null : (
                      <time dateTime={threadAt}>{threadAgeAgo(threadAt)}</time>
                    )}
                  </span>
                )}
                {element.kind !== "checklist" || element.items.length === 0 ? null : (
                  <span className="zen-el-state">
                    {`${String(element.items.filter((item) => item.done).length)} of ${String(element.items.length)}`}
                  </span>
                )}
                {/* Two quiet icons instead of two words. Folding a window away
                    is offered under the pointer or the keyboard; the way to
                    take it off the desk is always there. */}
                <span
                  className="zen-el-actions window-no-drag"
                  onPointerDown={(event) => event.stopPropagation()}
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <OctantIconButton
                    className="zen-el-fold"
                    disabled={element.locked}
                    label={`${element.minimized ? "Restore" : "Minimize"} ${title}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      // A card folded at the desk's foot opens whole, above it.
                      const next = { ...storedElement(element), minimized: !element.minimized };
                      props.onUpdateElement(
                        next.minimized
                          ? next
                          : { ...next, geometry: standWithin(next, desk.reach) },
                      );
                    }}
                    type="button"
                  >
                    {element.minimized ? (
                      <Maximize2 aria-hidden="true" size={16} />
                    ) : (
                      <Minus aria-hidden="true" size={16} />
                    )}
                  </OctantIconButton>
                  <OctantIconButton
                    disabled={element.locked}
                    label={`Remove ${title}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      requestRemoval(element, event.currentTarget.closest(".zen-el"));
                    }}
                    type="button"
                  >
                    <X aria-hidden="true" size={16} />
                  </OctantIconButton>
                </span>
              </header>
              {element.minimized ? null : (
                <>
                  <div className="zen-el-body scroll-fade" ref={scrollFadeRef}>
                    {element.kind === "thread" ? (
                      <ZenThreadElement
                        {...(threadCard ?? {})}
                        asks={asks}
                        onOpenThread={props.onOpenThread}
                        onRequestRoom={(room) => holdRequestRoom(element.elementId, room)}
                        sourceContext={element.sourceContext}
                      />
                    ) : element.kind === "notes" ? (
                      <ZenNotes
                        element={element}
                        {...(props.onSaveNotes === undefined ? {} : { onSave: props.onSaveNotes })}
                      />
                    ) : element.kind === "checklist" ? (
                      <ZenChecklist
                        element={element}
                        {...(props.onAddChecklistItem === undefined
                          ? {}
                          : { onAddItem: props.onAddChecklistItem })}
                        {...(props.onRemoveChecklistItem === undefined
                          ? {}
                          : { onRemoveItem: props.onRemoveChecklistItem })}
                        {...(props.onReorderChecklistItem === undefined
                          ? {}
                          : { onReorder: props.onReorderChecklistItem })}
                        {...(props.onSetChecklistItemCompleted === undefined
                          ? {}
                          : { onSetCompleted: props.onSetChecklistItemCompleted })}
                      />
                    ) : element.kind === "timer" ? (
                      <ZenTimer
                        onAction={(action) => props.onTimerAction?.(element.elementId, action)}
                        onElapsed={() => props.onRefreshTimers?.()}
                        reducedMotion={appearance.reducedMotion}
                        timer={element}
                      />
                    ) : element.kind === "recipe" ? (
                      <ZenRecipeElement
                        recipe={props.space.recipes?.find(
                          (candidate) => candidate.recipeId === element.recipeId,
                        )}
                        state={element.state}
                      />
                    ) : element.kind === "reference" ? (
                      <ZenReference element={element} />
                    ) : element.kind === "terminal" ? (
                      (renderTerminalCard(element) ?? (
                        <p role="status">This window cannot open a terminal.</p>
                      ))
                    ) : element.kind === "project-terminal" ? (
                      (renderProjectTerminalCard(element) ?? (
                        <p role="status">This window cannot open a terminal.</p>
                      ))
                    ) : element.kind === "canvas" ? (
                      (props.renderCanvas?.({ element }) ?? (
                        <p role="status">This window cannot read an artifact.</p>
                      ))
                    ) : (
                      "Unsupported Zen element"
                    )}
                  </div>
                  {/* Every edge and corner is a handle. The corner one also
                      carries a small mark so a person can see a card resizes
                      at all; the others show only as a cursor. */}
                  {wall || element.locked
                    ? null
                    : RESIZE_EDGES.map((edge) => (
                        <span
                          aria-hidden="true"
                          className={`zen-el-resize zen-el-resize--${edge} window-no-drag`}
                          key={edge}
                          onMouseDown={(event) => event.stopPropagation()}
                          onPointerDown={(event) =>
                            beginElementInteraction(event, element, "resize", edge)
                          }
                          // Above a live thread's composer, which stacks at 2.
                          style={{ zIndex: 4 }}
                        />
                      ))}
                </>
              )}
            </div>
          );
        })}
      </div>

      {props.space.research === null || props.space.research === undefined
        ? null
        : props.renderResearchDock?.(researchDockInput(props.space.research, props.threadEntries))}

      {/* The one layout control a desk needs: put everything back in a
          tidy grid. Moving and sizing are the cards' own handles. */}
      {props.space.elements.length < 2 ? null : (
        <div className="zen-bar zen-surface__controls window-no-drag">
          <OctantButton
            aria-label="Tidy windows"
            onClick={() => void tidy()}
            size="sm"
            type="button"
            variant="ghost"
          >
            Tidy
          </OctantButton>
        </div>
      )}

      {openSheet === undefined ? null : (
        <div className="zen-surface__sheet window-no-drag">
          {openSheet === "threads" ? (
            <ZenThreadPicker
              {...(props.panelBusy === undefined ? {} : { busy: props.panelBusy })}
              entries={props.threadEntries ?? []}
              onPin={(catalogRef) => props.onPinThread?.(catalogRef)}
              onDesk={threadCards}
              onShowOnDesk={showOnDesk}
              onClose={() => props.onCloseThreadPicker?.()}
              onQueryChange={(query) => props.onOpenThreads?.(query)}
              query={props.threadQuery ?? ""}
            />
          ) : openSheet === "navigator" ? (
            <ZenAssistant
              lead={props.navigatorLead}
              controller={navigatorAssistant}
              {...(props.navigatorConversation === undefined
                ? {}
                : { conversation: props.navigatorConversation })}
              {...(props.onChooseNavigatorModel === undefined
                ? {}
                : { onChooseModel: props.onChooseNavigatorModel })}
              onTurnSettled={onAssistantTurnSettled}
              onClose={() => props.onCloseAssistant?.()}
              onOpenSettings={(target) => props.onOpenSettings?.(target)}
              onOpenThreads={openThreads}
              snapshot={props.assistant ?? null}
            />
          ) : openSheet === "appearance" ? (
            <ZenSheet
              label="Zen appearance"
              onClose={() => setManualPanel(null)}
              title="Appearance"
            >
              <ZenAppearancePanel
                appearance={storedAppearance}
                {...(props.onUpdateAppearance === undefined
                  ? {}
                  : { onUpdateAppearance: props.onUpdateAppearance })}
                {...(props.onUploadBackground === undefined
                  ? {}
                  : { onUploadBackground: props.onUploadBackground })}
              />
            </ZenSheet>
          ) : (
            <ZenSheet label="Add to this space" onClose={() => setManualPanel(null)} title="Add">
              <div className="zen-add">
                <section className="zen-add__section">
                  <h3 className="zen-appearance__heading">Windows</h3>
                  <div className="zen-add__tiles">
                    <AddTile
                      icon={MessageCircle}
                      label="Pin a thread"
                      onClick={() => {
                        openThreads();
                      }}
                      text="Thread"
                    />
                    <AddTile
                      disabled={props.onAddTerminal === undefined && projectTerminal === undefined}
                      expanded={toolTarget === "terminal"}
                      icon={Terminal}
                      label="Add terminal"
                      onClick={() => setToolTarget(toolTarget === "terminal" ? null : "terminal")}
                      text="Terminal"
                    />
                    <AddTile
                      disabled={props.onAddBrowser === undefined && projectBrowser === undefined}
                      expanded={toolTarget === "browser"}
                      icon={Globe}
                      label="Add browser"
                      onClick={() => setToolTarget(toolTarget === "browser" ? null : "browser")}
                      text="Browser"
                    />
                  </div>
                  {/* A terminal runs in the chosen thread's checkout and a browser in
                    its browsing context, under that thread's authority. The person picks which one here instead of first
                    having to focus a card they may not have pinned. */}
                  {toolTarget === null ? null : (
                    <div
                      aria-label={
                        toolTarget === "terminal"
                          ? "Choose where the terminal runs"
                          : "Choose a browser"
                      }
                      className="zen-add-targets"
                      role="group"
                    >
                      {/* The Project itself comes first: a terminal at its root
                        or its own browser, with no thread's authority. */}
                      {toolTarget === "terminal" && projectTerminal !== undefined ? (
                        <OctantButton
                          aria-label={`Add terminal for this Project, ${projectTerminal.name}`}
                          className="zen-add-target"
                          onClick={() => {
                            props.onAddProjectTerminal?.(projectTerminal.projectId);
                            setToolTarget(null);
                            setManualPanel(null);
                          }}
                          type="button"
                          variant="ghost"
                        >
                          <span className="zen-add-target__title">This Project</span>
                          <span className="zen-add-target__detail">
                            {projectTerminal.name} · a terminal at its root
                          </span>
                        </OctantButton>
                      ) : null}
                      {toolTarget === "terminal" && projectTerminal !== undefined
                        ? projectShellsToPickUp.map((shell) => {
                            const where = projectShellOpenedWhere(shell.openedFrom, "window");
                            return (
                              <OctantButton
                                aria-label={`Pick up the ${projectTerminal.name} terminal opened ${where}`}
                                className="zen-add-target"
                                key={String(shell.terminalId)}
                                onClick={() => {
                                  props.onPickUpProjectTerminal?.(
                                    projectTerminal.projectId,
                                    shell.terminalId,
                                  );
                                  setToolTarget(null);
                                  setManualPanel(null);
                                }}
                                type="button"
                                variant="ghost"
                              >
                                <span className="zen-add-target__title">Running terminal</span>
                                <span className="zen-add-target__detail">
                                  {projectTerminal.name} · opened {where}
                                </span>
                              </OctantButton>
                            );
                          })
                        : null}
                      {toolTarget === "browser" && projectBrowser !== undefined ? (
                        <OctantButton
                          aria-label={`Add browser for this Project, ${projectBrowser.name}`}
                          className="zen-add-target"
                          onClick={() => {
                            props.onAddProjectBrowser?.(projectBrowser.projectId);
                            setToolTarget(null);
                            setManualPanel(null);
                          }}
                          type="button"
                          variant="ghost"
                        >
                          <span className="zen-add-target__title">This Project</span>
                          <span className="zen-add-target__detail">
                            {projectBrowser.name} · its own browser
                          </span>
                        </OctantButton>
                      ) : null}
                      <p className="zen-add-picker__hint">
                        {(toolTarget === "terminal" ? projectTerminal : projectBrowser) ===
                        undefined
                          ? "Choose the thread it belongs to."
                          : "Or choose a thread."}
                      </p>
                      {toolCandidates.length === 0 ? (
                        <p className="zen-add-picker__hint" role="status">
                          {toolTarget === "terminal"
                            ? "No thread can open a terminal yet. Start a thread in a Project with a checkout first."
                            : "Start a thread with folder access first."}
                        </p>
                      ) : (
                        toolCandidates.map((entry) => (
                          <OctantButton
                            className="zen-add-target"
                            key={String(entry.catalogRef)}
                            onClick={() => {
                              if (toolTarget === "terminal")
                                props.onAddTerminal?.(entry.sourceContext);
                              else props.onAddBrowser?.(entry.sourceContext);
                              setToolTarget(null);
                              setManualPanel(null);
                            }}
                            type="button"
                            variant="ghost"
                          >
                            <span className="zen-add-target__title">{entry.title}</span>
                            <span className="zen-add-target__detail">
                              {entry.hostLabel} · {entry.projectLabel}
                            </span>
                          </OctantButton>
                        ))
                      )}
                    </div>
                  )}
                </section>

                <section className="zen-add__section">
                  <h3 className="zen-appearance__heading">On this desk</h3>
                  <div className="zen-add__tiles">
                    <AddTile
                      disabled={props.onCreateWidget === undefined}
                      icon={NotebookPen}
                      label="Add Notes"
                      onClick={() => {
                        props.onCreateWidget?.("notes");
                        setManualPanel(null);
                      }}
                      text="Notes"
                    />
                    <AddTile
                      disabled={props.onCreateWidget === undefined}
                      icon={ListChecks}
                      label="Add Checklist"
                      onClick={() => {
                        props.onCreateWidget?.("checklist");
                        setManualPanel(null);
                      }}
                      text="Checklist"
                    />
                  </div>
                  <div className="zen-add__row">
                    <Timer aria-hidden="true" className="zen-add__row-icon" size={16} />
                    <OctantInput
                      aria-label="Timer duration in minutes"
                      className="zen-add__minutes"
                      max="480"
                      min="1"
                      onChange={(event) => setTimerMinutes(Number(event.currentTarget.value))}
                      type="number"
                      value={timerMinutes}
                    />
                    <span className="zen-add__unit">min</span>
                    <OctantButton
                      aria-label="Add timer"
                      className="zen-add__row-action"
                      disabled={
                        !Number.isInteger(timerMinutes) || timerMinutes < 1 || timerMinutes > 480
                      }
                      onClick={() => {
                        props.onAddTimer?.(timerMinutes * 60 * 1000);
                        setManualPanel(null);
                      }}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Add timer
                    </OctantButton>
                  </div>
                  <div className="zen-add__row zen-add__row--link">
                    <Link aria-hidden="true" className="zen-add__row-icon" size={16} />
                    <OctantInput
                      aria-label="Reference URL"
                      aria-invalid={referenceProblem === undefined ? undefined : true}
                      onChange={(event) => {
                        setReferenceUrl(event.currentTarget.value);
                        setReferenceProblem(undefined);
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter" || referenceUrl.trim().length === 0) return;
                        event.preventDefault();
                        addReference();
                      }}
                      placeholder="https://"
                      type="url"
                      value={referenceUrl}
                    />
                    <OctantInput
                      aria-label="Reference label"
                      onChange={(event) => setReferenceLabel(event.currentTarget.value)}
                      placeholder="Label"
                      type="text"
                      value={referenceLabel}
                    />
                    <OctantButton
                      aria-label="Add Reference"
                      className="zen-add__row-action"
                      disabled={
                        props.onCreateReference === undefined || referenceUrl.trim().length === 0
                      }
                      onClick={addReference}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Add link
                    </OctantButton>
                  </div>
                  {referenceProblem === undefined ? null : (
                    /* ui-boundary-exception: inline-field-error */
                    <p className="zen-add__problem" role="alert">
                      {referenceProblem}
                    </p>
                  )}
                  <p className="zen-appearance__note">
                    Notes, checklists, timers, and links stay local to this Zen space.
                  </p>
                </section>
              </div>
            </ZenSheet>
          )}
        </div>
      )}

      <div className="zen-surface__bar-anchor window-no-drag">
        <ZenBar
          collapsed={props.barCollapsed}
          onExit={props.onExit}
          onExpand={props.onExpandBar}
          onHide={props.onHideBar}
          open={openSheet}
          {...(props.onOpenAssistant === undefined
            ? {}
            : {
                onOpenNavigator: () => {
                  if (closeSheet("navigator")) return;
                  void props.onOpenAssistant?.();
                },
              })}
          onOpenAdd={() => {
            if (closeSheet("add")) return;
            setManualPanel("add");
            // The catalog is read when the panel opens, so the terminal and
            // browser choices list today's threads without opening Threads.
            props.onLoadThreads?.();
          }}
          onOpenAppearance={() => {
            if (closeSheet("appearance")) return;
            setManualPanel("appearance");
          }}
          onOpenThreads={() => {
            if (closeSheet("threads")) return;
            props.onOpenThreads?.();
          }}
        />
      </div>
      <OctantDialogPresence>
        {removingElement !== undefined ? (
          <OctantConfirmDialog
            confirmLabel="Remove card"
            destructive
            onCancel={() => setRemovingElement(undefined)}
            onConfirm={() => {
              const target = removingElement;
              setRemovingElement(undefined);
              props.onRemoveElement?.(target.elementId);
            }}
            title={`Remove ${
              "title" in removingElement &&
              typeof removingElement.title === "string" &&
              removingElement.title.trim().length > 0
                ? removingElement.title
                : removingElement.kind
            } from this space?`}
          >
            {removingElement.kind === "notes"
              ? "The note is erased with it. This can't be undone."
              : removingElement.kind === "checklist"
                ? "The list is erased with it. This can't be undone."
                : "This removes the card from this Zen space."}
          </OctantConfirmDialog>
        ) : null}
        {removingSpace !== undefined ? (
          <OctantConfirmDialog
            confirmLabel="Remove space"
            destructive
            onCancel={() => setRemovingSpace(undefined)}
            onConfirm={() => {
              const target = removingSpace;
              setRemovingSpace(undefined);
              props.onRemoveSpace?.(target.spaceId);
            }}
            title={`Remove ${removingSpace.name}?`}
          >
            Every window on it goes too, with its notes and checklists. This can't be undone. Your
            threads stay.
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </div>
  );
}

function researchDockInput(
  dock: NonNullable<ZenSpace["research"]>,
  entries: ReadonlyArray<ZenThreadCatalogEntry> | undefined,
) {
  if ("project" in dock) return { dock };
  const entry = entries?.find(
    (candidate) => String(candidate.threadId) === String(dock.sourceContext.threadId),
  );
  return entry === undefined ? { dock } : { dock, threadTitle: entry.title };
}

function referenceSiteName(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "Link";
  }
}

function ZenRecipeElement(props: {
  readonly recipe: ZenSpace["recipes"] extends ReadonlyArray<infer Recipe> | undefined
    ? Recipe | undefined
    : undefined;
  readonly state: Record<string, unknown>;
}) {
  if (props.recipe === undefined) return <p role="status">Recipe source is unavailable.</p>;
  return (
    <section aria-label={`${props.recipe.name} recipe`} className="zen-recipe">
      <p>{props.recipe.description ?? "Saved Zen recipe"}</p>
      <ul>
        {props.recipe.primitives.map((primitive) => (
          <li key={primitive}>{primitive}</li>
        ))}
      </ul>
      {props.recipe.fields.map((field) => (
        <p key={field.key}>
          <strong>{field.label}</strong>:{" "}
          {String(props.state[field.key] ?? field.defaultValue ?? "—")}
        </p>
      ))}
    </section>
  );
}

type ResolvedZenBackground = {
  readonly style: CSSProperties;
  /**
   * True when the surface shows the system's own ground, which also renders
   * the design system's dot grid. The grid appears only here: over a user's
   * colour or imagery it would read as the app's texture on their choice.
   */
  readonly systemGround: boolean;
  /**
   * True when the space stands on the application's ground. The cloud is
   * drawn by the app's own backdrop over the theme's workspace colour, so
   * the dot grid stays off: two textures on one floor read as neither.
   */
  readonly appGround: boolean;
};

/* The theme's workspace ground. Used whenever no user choice paints the
   surface, so the safe fallback is the same ground every other surface
   stands on rather than a colour of Zen's own. */
/* Room the wall leaves for the surface's own floating chrome: the spaces bar
   above, and the Navigator bar (or its collapsed bar) below. */
const ZEN_WALL_INSET_TOP = 56;
const ZEN_WALL_INSET_BOTTOM = 88;
const ZEN_WALL_INSET_BOTTOM_COLLAPSED = 64;
/* A sheet: 400px wide at the surface's 16px edge inset, so the wall starts
   416px in. Below 880px it would leave the wall less than 432px, so the wall
   keeps the whole width. */
const ZEN_SHEET_INSET = 416;
const ZEN_SHEET_MIN_SURFACE = 880;

const SYSTEM_GROUND = "var(--oct-bg)";

/**
 * A space stored with the old flat default never had a ground chosen for it,
 * so it stands on today's default picture, and the Appearance panel shows that
 * picture as the current choice rather than a colour nobody picked.
 */
function withCurrentDefaultGround(appearance: ZenAppearance): ZenAppearance {
  return appearance.background.kind === "solid" &&
    appearance.background.color.toLowerCase() === LEGACY_DEFAULT_ZEN_GROUND_COLOR
    ? { ...appearance, background: DEFAULT_ZEN_BACKGROUND }
    : appearance;
}

function resolveZenBackgroundStyle(
  background: ZenAppearance["background"],
  uploadedImageUrl?: string,
): ResolvedZenBackground {
  if (background.kind === "theme") {
    // The colour under the cloud is the theme's own workspace ground, the
    // same one the shell draws the cloud over, so a space configured this way
    // reads as the application rather than as a Zen colour that happens to
    // match it. What the cloud shows is the app's Background setting; nothing
    // about it is decided here.
    return { style: { backgroundColor: SYSTEM_GROUND }, systemGround: false, appGround: true };
  }
  if (background.kind === "solid") {
    return { style: { backgroundColor: background.color }, systemGround: false, appGround: false };
  }
  if (background.kind === "gradient") {
    const style = background.style ?? "linear";
    if (style === "radial") {
      return {
        style: {
          backgroundColor: background.to,
          backgroundImage: `radial-gradient(circle at 50% 40%, ${background.from}, ${background.to})`,
        },
        systemGround: false,
        appGround: false,
      };
    }
    if (style === "conic") {
      return {
        style: {
          backgroundColor: background.to,
          backgroundImage: `conic-gradient(from ${background.angle}deg, ${background.from}, ${background.to}, ${background.from})`,
        },
        systemGround: false,
        appGround: false,
      };
    }
    return {
      style: {
        backgroundColor: background.to,
        backgroundImage: `linear-gradient(${background.angle}deg, ${background.from}, ${background.to})`,
      },
      systemGround: false,
      appGround: false,
    };
  }
  if (background.kind === "builtin") {
    const preset = getZenBuiltinBackground(background.presetId);
    return {
      style: mediaBackgroundStyle(preset.src, background.fill ?? "cover"),
      systemGround: false,
      appGround: false,
    };
  }
  if (uploadedImageUrl === undefined) {
    // The chosen image is not readable here, so the surface stands on the
    // system ground until it is — the status line says which case this is.
    return { style: { backgroundColor: SYSTEM_GROUND }, systemGround: true, appGround: false };
  }
  return {
    style: mediaBackgroundStyle(uploadedImageUrl, background.fill ?? "cover"),
    systemGround: false,
    appGround: false,
  };
}

/** The floating chrome and sheets, which the stylesheet places and the surface measures. */
const ZEN_MEASURED_PANES =
  '.zen-bar, .zen-pill, .zen-surface__empty, .zen-research, [data-slot="card"][data-variant="glass"]';

/** Where a pane stands on the surface, for the frost it draws behind itself. */
function paneOrigin(x: number, y: number): CSSProperties {
  return { "--zen-pane-x": `${String(x)}px`, "--zen-pane-y": `${String(y)}px` } as CSSProperties;
}

function sameGeometry(left: ZenGeometry, right: ZenGeometry): boolean {
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height
  );
}

/**
 * The picture the ground shows, when it shows one. An animated picture gives
 * its still frame: glass over a moving picture keeps one frost.
 */
function resolveGroundPicture(
  background: ZenAppearance["background"],
  uploadedImageUrl: string | undefined,
): { readonly src: string; readonly fill: "cover" | "contain" | "tile" } | undefined {
  if (background.kind === "builtin") {
    const preset = getZenBuiltinBackground(background.presetId);
    const src = "stillSrc" in preset ? preset.stillSrc : preset.src;
    return { src, fill: background.fill ?? "cover" };
  }
  if (background.kind === "image" && uploadedImageUrl !== undefined) {
    return { src: uploadedImageUrl, fill: background.fill ?? "cover" };
  }
  return undefined;
}

/**
 * The picture the application's ground shows in a space, for the frost, or
 * undefined where a frost of a picture would not match what is on screen.
 * That ground always covers the window, centred, so its frost does too.
 *
 * A pixelated print keeps each cell's average colour, and a dithered one is
 * built to average back to it, so with cells of at most 16px either one
 * blurred 48px is its picture blurred, and a frost of the picture lines up
 * with the ground around the pane. An ASCII print sets a glyph in each cell
 * over the cell's colour at half strength: blurred, it is darker and flatter
 * than its picture, so a frost of the picture would be a brighter patch than
 * the ground, and the pane keeps the dense fill. The drawn grounds (the ASCII
 * field, the pixel ground, Flowing) are drawn live from the theme's ink and
 * accent and hold no picture to blur.
 */
function resolveAppGroundPicture(
  ground: ResolvedAppBackground,
  lightScheme: boolean,
):
  | { readonly kind: "asset"; readonly src: string }
  | { readonly kind: "photo"; readonly backgroundId: string; readonly opacity: number }
  | undefined {
  if (ground.effect.kind === "ascii") return undefined;
  if (ground.kind === "builtin") {
    // A built-in with a light print follows the window's scheme, plain or printed.
    const src =
      lightScheme && ground.backgroundLightUrl !== null
        ? ground.backgroundLightUrl
        : ground.backgroundStillUrl;
    return src === null ? undefined : { kind: "asset", src };
  }
  if (ground.kind === "photo" && ground.backgroundId !== null) {
    return { kind: "photo", backgroundId: ground.backgroundId, opacity: ground.photoOpacity };
  }
  return undefined;
}

/**
 * The application ground's photo as a URL the frost may draw. It is read
 * through the window's own authority, as the ground reads it, and handed
 * over as an object URL: same-origin, so drawing it never taints the frost's
 * canvas. Undefined while it is being read, and when it cannot be.
 */
function useAppGroundPhotoUrl(
  fetcher: BackgroundImageFetcher | undefined,
  backgroundId: string | undefined,
): string | undefined {
  const [photo, setPhoto] = useState<{
    readonly backgroundId: string;
    readonly url: string;
  } | null>(null);
  useEffect(() => {
    if (fetcher === undefined || backgroundId === undefined) return;
    let cancelled = false;
    let url: string | undefined;
    fetcher(backgroundId)
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setPhoto({ backgroundId, url });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [fetcher, backgroundId]);
  return photo !== null && photo.backgroundId === backgroundId ? photo.url : undefined;
}

/**
 * The picture a space's pixel or dither effect prints, or null when the
 * effect is off or the ground is not a picture. An animated picture is
 * printed from its still frame: a canvas holds one frame, and a dithered
 * picture that moved would re-quantize every frame for nothing.
 */
function resolveGroundEffect(
  appearance: ZenAppearance,
  uploadedImageUrl: string | undefined,
): {
  readonly src: string;
  readonly fill: "cover" | "contain" | "tile";
  readonly effect: ZenGroundEffect;
} | null {
  const effect = appearance.groundEffect;
  if (effect === undefined || effect.kind === "none") return null;
  const background = appearance.background;
  if (background.kind === "builtin") {
    const preset = getZenBuiltinBackground(background.presetId);
    const src = "stillSrc" in preset ? preset.stillSrc : preset.src;
    return { src, fill: background.fill ?? "cover", effect };
  }
  if (background.kind === "image" && uploadedImageUrl !== undefined) {
    return { src: uploadedImageUrl, fill: background.fill ?? "cover", effect };
  }
  return null;
}

function mediaBackgroundStyle(src: string, fill: "cover" | "contain" | "tile"): CSSProperties {
  if (fill === "tile") {
    return {
      backgroundColor: SYSTEM_GROUND,
      backgroundImage: `url("${src}")`,
      backgroundPosition: "center",
      backgroundRepeat: "repeat",
      backgroundSize: "480px auto",
    };
  }
  return {
    backgroundColor: SYSTEM_GROUND,
    backgroundImage: `url("${src}")`,
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
    backgroundSize: fill,
  };
}

/** The largest display a desk is taken to have been arranged on. */
const LARGEST_DESK = { width: 5120, height: 2880 };

/** Where a thread runs, for the mark that stands for its Project. */
function threadPlace(entry: ZenThreadCatalogEntry): string {
  return `${entry.hostLabel} · ${entry.projectLabel}`;
}

/** True for a place no display has: the old canvas's pan and zoom left it there. */
function fromOldCanvas(
  geometry: ZenGeometry,
  surface: { readonly width: number; readonly height: number },
): boolean {
  return (
    geometry.x + geometry.width <= 0 ||
    geometry.x >= Math.max(surface.width, LARGEST_DESK.width) ||
    geometry.y < 0 ||
    geometry.y >= Math.max(surface.height, LARGEST_DESK.height)
  );
}

/** One thing the Add sheet can put on the desk: its mark over its name. */
function AddTile(props: {
  readonly icon: typeof MessageCircle;
  readonly label: string;
  readonly text: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly expanded?: boolean;
}) {
  const Icon = props.icon;
  return (
    <OctantButton
      {...(props.expanded === undefined ? {} : { "aria-expanded": props.expanded })}
      aria-label={props.label}
      className="zen-add__tile"
      disabled={props.disabled === true}
      onClick={props.onClick}
      type="button"
      variant="outline"
    >
      <Icon aria-hidden="true" size={16} />
      <span>{props.text}</span>
    </OctantButton>
  );
}

/** The kind of window, as the small mark before its title. */
export function ZenElementIcon(props: {
  readonly kind: ZenElementPayload["kind"] | "browser" | "project-browser";
}) {
  const Icon =
    props.kind === "thread"
      ? MessageCircle
      : props.kind === "terminal" || props.kind === "project-terminal"
        ? Terminal
        : props.kind === "browser" || props.kind === "project-browser"
          ? Globe
          : props.kind === "notes"
            ? NotebookPen
            : props.kind === "checklist"
              ? ListChecks
              : props.kind === "timer"
                ? Timer
                : props.kind === "reference"
                  ? Link
                  : props.kind === "canvas"
                    ? FileText
                    : Sparkles;
  return <Icon aria-hidden="true" className="zen-el-icon" size={16} />;
}
