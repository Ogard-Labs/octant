import type {
  PullRequestStackPlace,
  SidebarRowFieldId,
  SidebarRowHeightMode,
  SidebarRowItemDisplay,
  SidebarRowLayout,
  SidebarRowLayouts,
  SidebarRowLineKey,
  SidebarRowPullRequestDisplay,
  SidebarRowSlotItem,
  SidebarRowTimeDisplay,
  SidebarRowTitleDisplay,
  ThreadBoardPullRequestSummaries,
} from "@octant/contracts";
import {
  SIDEBAR_ROW_FIELDS_FOR_VIEW,
  SIDEBAR_ROW_LAYOUT_PRESET_IDS,
  addSidebarRowSpacer,
  copySidebarRowLayout,
  defaultSidebarRowSlotItem,
  hiddenSidebarRowFields,
  isDefaultActivityRow,
  matchingSidebarRowLayoutPreset,
  moveSidebarRowItem,
  removeSidebarRowSpacer,
  resetSidebarRowLayout,
  setSidebarRowHeightMode,
  setSidebarRowItemDisplay,
  setSidebarRowPullRequestDisplay,
  setSidebarRowTimeDisplay,
  setSidebarRowTitleDisplay,
  shiftSidebarRowItemInLine,
  sidebarRowLayoutHasField,
  sidebarRowLayoutPreset,
  type SidebarRowItemSource,
  type SidebarRowLayoutPresetId,
  type SidebarRowLayoutView,
} from "@octant/domain";
import { useEffect, useId, useState, type DragEvent, type RefObject } from "react";
import {
  Activity,
  Bot,
  Clock,
  Cpu,
  Folder,
  GitBranch,
  GitPullRequest,
  GripVertical,
  HostTower,
  Plus,
  Square,
  Terminal,
  Ticket,
  Type,
  X,
  type IconComponent,
} from "../ui/icons";
import {
  SidebarThreadRowContent,
  type SidebarThreadRowEnvironment,
  type SidebarThreadRowState,
} from "../projects/SidebarThreadRowContent";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { OctantSelectField, type OctantSelectOption } from "../ui/base/OctantSelect";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import "../styles/sidebar-row-layout.css";

type PreviewPullRequest = ThreadBoardPullRequestSummaries["items"][number];

const LINE_LABELS: ReadonlyArray<{ readonly key: SidebarRowLineKey; readonly label: string }> = [
  { key: "top", label: "Top" },
  { key: "middle", label: "Middle" },
  { key: "bottom", label: "Bottom" },
];

const PRESET_LABELS: Readonly<Record<SidebarRowLayoutPresetId, string>> = {
  compact: "Compact",
  default: "Default",
  detailed: "Detailed",
};

const FIELD_META: Readonly<
  Record<SidebarRowFieldId, { readonly label: string; readonly Icon: IconComponent }>
> = {
  title: { label: "Thread title", Icon: Type },
  "time-and-status": { label: "Time and status", Icon: Clock },
  "project-icon": { label: "Project icon", Icon: Square },
  "project-name": { label: "Project name", Icon: Folder },
  environment: { label: "Environment", Icon: HostTower },
  branch: { label: "Branch", Icon: GitBranch },
  "pull-request": { label: "Pull request", Icon: GitPullRequest },
  "linked-issues": { label: "Linked issues", Icon: Ticket },
  "running-terminals": { label: "Running terminals", Icon: Terminal },
  "running-subagents": { label: "Running agents", Icon: Bot },
  provider: { label: "Provider", Icon: Cpu },
  "live-step": { label: "Live step", Icon: Activity },
};

const TITLE_DISPLAY_OPTIONS: ReadonlyArray<OctantSelectOption> = [
  { id: "one-line", label: "One line" },
  { id: "two-lines", label: "Two lines" },
];

const ITEM_DISPLAY_OPTIONS: ReadonlyArray<OctantSelectOption> = [
  { id: "icon-and-name", label: "Icon and name" },
  { id: "icon-only", label: "Icon only" },
  { id: "name-only", label: "Name only" },
];

const TIME_DISPLAY_OPTIONS: ReadonlyArray<OctantSelectOption> = [
  { id: "compact", label: "Compact" },
  { id: "with-label", label: "With label" },
];

const PULL_REQUEST_DISPLAY_OPTIONS: ReadonlyArray<OctantSelectOption> = [
  { id: "icon-and-number", label: "Icon and number" },
  { id: "icon-only", label: "Icon only" },
  { id: "with-checks", label: "With checks" },
];

export interface SidebarRowPreviewThread {
  readonly id: string;
  readonly title: string;
  readonly active?: boolean;
  readonly projectId?: string;
  readonly projectName?: string;
  readonly environment: SidebarThreadRowEnvironment;
  readonly checkout?: {
    readonly checkoutKind: "existing-worktree" | "managed-worktree";
    readonly label: string;
  };
  readonly pullRequest?: PreviewPullRequest;
  readonly morePullRequests?: number;
  readonly stack?: PullRequestStackPlace;
  readonly issueKey?: { readonly reference: string; readonly name: string };
  readonly issueCount?: number;
  readonly runningTerminalCount?: number;
  readonly runningSubagentCount?: number;
  readonly provider?: { readonly displayName: string; readonly driverKind: string };
  readonly age?: { readonly label: string; readonly title?: string };
  readonly state?: SidebarThreadRowState;
  readonly activity?: string;
  readonly host?: string;
}

function samplePullRequest(
  number: number,
  state: PreviewPullRequest["state"],
  checks: PreviewPullRequest["checks"] = state === "open" ? "passing" : "unknown",
): PreviewPullRequest {
  return {
    identity: {
      projectId:
        "10000000-0000-4000-8000-000000000001" as PreviewPullRequest["identity"]["projectId"],
      repositoryOwner: "octant",
      repositoryName: "app",
      number,
    },
    title: `Pull request #${String(number)}`,
    state,
    checks,
    review: "none",
    mergeability: state === "open" ? "mergeable" : "unknown",
    freshness: "fresh",
    readyToMerge: state === "open" && checks === "passing",
  };
}

export const SAMPLE_SIDEBAR_PREVIEW_THREADS: ReadonlyArray<SidebarRowPreviewThread> = [
  {
    id: "working",
    title: "Add customizable sidebar thread row layout",
    projectName: "octant",
    environment: { label: "Studio Mac", kind: "remote" },
    checkout: { checkoutKind: "managed-worktree", label: "feat/row-layout" },
    pullRequest: samplePullRequest(18642, "open", "passing"),
    issueCount: 2,
    runningTerminalCount: 1,
    runningSubagentCount: 2,
    provider: { displayName: "Claude", driverKind: "claude-code" },
    age: { label: "4m" },
    state: {
      status: "working",
      text: "Working 4m",
      word: "Working",
      tone: "progress",
      glyph: "spinner",
    },
    activity: "Running bun run test",
  },
  {
    id: "input",
    title: "Rename the settings sections for clarity",
    active: true,
    projectName: "website",
    environment: { label: "build-linux", kind: "remote" },
    checkout: { checkoutKind: "managed-worktree", label: "chore/settings" },
    provider: { displayName: "Codex", driverKind: "codex-cli" },
    age: { label: "2m" },
    state: { status: "attention", text: "Input", word: "Input", tone: "held", glyph: "question" },
  },
  {
    id: "unread",
    title: "Fix the flaky deploy check on release tags",
    projectName: "octant",
    environment: { label: "Studio Mac", kind: "local" },
    pullRequest: samplePullRequest(18630, "merged", "unknown"),
    issueKey: { reference: "ENG-41", name: "Linear issue ENG-41" },
    provider: { displayName: "Claude", driverKind: "claude-code" },
    age: { label: "12m", title: "12 minutes ago" },
    state: {
      status: "unread",
      text: "Ready",
      word: "Ready",
      tone: "positive",
      glyph: "check-circle",
    },
  },
  {
    id: "approval",
    title: "Upgrade the editor keybinding resolver",
    projectName: "website",
    environment: { label: "Studio Mac", kind: "local" },
    pullRequest: samplePullRequest(18660, "draft", "pending"),
    runningTerminalCount: 1,
    provider: { displayName: "Codex", driverKind: "codex-cli" },
    age: { label: "5m" },
    state: {
      status: "attention",
      text: "Permission",
      word: "Permission",
      tone: "held",
      glyph: "shield",
    },
  },
  {
    id: "woke",
    title: "Review the onboarding walkthrough copy",
    projectName: "docs",
    environment: { label: "Studio Mac", kind: "local" },
    pullRequest: samplePullRequest(18664, "open", "failing"),
    provider: { displayName: "Claude", driverKind: "claude-code" },
    state: {
      status: "woke",
      text: "Snooze ended",
      word: "Snooze ended",
      tone: "neutral",
      glyph: "clock",
    },
  },
];

export function SidebarRowPreviewList(props: {
  readonly layout: SidebarRowLayout;
  readonly view: SidebarRowLayoutView;
  readonly count?: number;
  readonly threads?: ReadonlyArray<SidebarRowPreviewThread>;
}) {
  const source =
    props.threads !== undefined && props.threads.length > 0
      ? props.threads
      : SAMPLE_SIDEBAR_PREVIEW_THREADS;
  const activityFeed = props.view === "activity" && isDefaultActivityRow(props.layout);
  const showsTimeAndStatus = sidebarRowLayoutHasField(props.layout, "time-and-status");
  const rows = props.count === undefined ? source : source.slice(0, props.count);
  return (
    <>
      {rows.map((sample) => (
        <div
          className="sidebar-row-layout-preview__row"
          data-active={sample.active === true ? "true" : undefined}
          key={sample.id}
        >
          <SidebarThreadRowContent
            layout={{ ...props.layout, activityFeed }}
            title={sample.title}
            {...(props.view === "activity" && sample.projectName !== undefined
              ? {
                  projectName: sample.projectName,
                  ...(sample.projectId === undefined ? {} : { projectId: sample.projectId }),
                }
              : {})}
            {...(activityFeed || sample.environment.kind === "remote"
              ? { environment: sample.environment }
              : {})}
            {...(sample.checkout === undefined ? {} : { checkout: sample.checkout })}
            {...(sample.pullRequest === undefined ? {} : { pullRequest: sample.pullRequest })}
            {...(sample.morePullRequests === undefined
              ? {}
              : { morePullRequests: sample.morePullRequests })}
            {...(sample.stack === undefined ? {} : { stack: sample.stack })}
            {...(sample.issueKey === undefined ? {} : { issueKey: sample.issueKey })}
            {...(sample.issueCount === undefined ? {} : { issueCount: sample.issueCount })}
            {...(sample.runningTerminalCount === undefined
              ? {}
              : { runningTerminalCount: sample.runningTerminalCount })}
            {...(sample.runningSubagentCount === undefined
              ? {}
              : { runningSubagentCount: sample.runningSubagentCount })}
            {...(sample.provider === undefined ? {} : { provider: sample.provider })}
            {...(showsTimeAndStatus && sample.age !== undefined ? { age: sample.age } : {})}
            {...(sample.state === undefined
              ? {}
              : {
                  state:
                    activityFeed && sample.state.status === "attention"
                      ? { ...sample.state, word: sample.state.text }
                      : sample.state,
                })}
            {...(sample.activity === undefined ? {} : { activity: sample.activity })}
            {...(sample.host === undefined ? {} : { host: sample.host })}
          />
        </div>
      ))}
    </>
  );
}

function HeightWireframe(props: { readonly mode: SidebarRowHeightMode }) {
  return (
    <span aria-hidden="true" className="sidebar-row-layout-height__wireframe">
      <svg fill="none" height="54" viewBox="0 0 56 54" width="56">
        {props.mode === "fit" ? (
          <>
            <rect
              height="18"
              rx="3"
              stroke="currentColor"
              strokeOpacity="0.32"
              width="52"
              x="2"
              y="2"
            />
            <rect
              fill="currentColor"
              height="2.5"
              opacity="0.85"
              rx="1.25"
              width="32"
              x="7"
              y="6"
            />
            <rect fill="currentColor" height="2" opacity="0.4" rx="1" width="22" x="7" y="10.5" />
            <rect fill="currentColor" height="2" opacity="0.28" rx="1" width="28" x="7" y="14.5" />

            <rect
              height="11"
              rx="3"
              stroke="currentColor"
              strokeOpacity="0.32"
              width="52"
              x="2"
              y="23"
            />
            <rect
              fill="currentColor"
              height="2.5"
              opacity="0.85"
              rx="1.25"
              width="36"
              x="7"
              y="27.25"
            />

            <rect
              height="15"
              rx="3"
              stroke="currentColor"
              strokeOpacity="0.32"
              width="52"
              x="2"
              y="37"
            />
            <rect
              fill="currentColor"
              height="2.5"
              opacity="0.85"
              rx="1.25"
              width="28"
              x="7"
              y="41"
            />
            <rect fill="currentColor" height="2" opacity="0.4" rx="1" width="20" x="7" y="45.5" />
          </>
        ) : (
          <>
            <rect
              height="15"
              rx="3"
              stroke="currentColor"
              strokeOpacity="0.32"
              width="52"
              x="2"
              y="2"
            />
            <rect
              fill="currentColor"
              height="2.5"
              opacity="0.85"
              rx="1.25"
              width="32"
              x="7"
              y="6"
            />
            <rect fill="currentColor" height="2" opacity="0.4" rx="1" width="22" x="7" y="10.5" />

            <rect
              height="15"
              rx="3"
              stroke="currentColor"
              strokeOpacity="0.32"
              width="52"
              x="2"
              y="19.5"
            />
            <rect
              fill="currentColor"
              height="2.5"
              opacity="0.85"
              rx="1.25"
              width="36"
              x="7"
              y="25.75"
            />

            <rect
              height="15"
              rx="3"
              stroke="currentColor"
              strokeOpacity="0.32"
              width="52"
              x="2"
              y="37"
            />
            <rect
              fill="currentColor"
              height="2.5"
              opacity="0.85"
              rx="1.25"
              width="28"
              x="7"
              y="41"
            />
            <rect fill="currentColor" height="2" opacity="0.4" rx="1" width="20" x="7" y="45.5" />
          </>
        )}
      </svg>
    </span>
  );
}

interface RememberedHiddenDisplays {
  readonly environment: SidebarRowItemDisplay;
  readonly branch: SidebarRowItemDisplay;
  readonly "time-and-status": SidebarRowTimeDisplay;
  readonly "pull-request": SidebarRowPullRequestDisplay;
}

const DEFAULT_HIDDEN_DISPLAYS: RememberedHiddenDisplays = {
  environment: "icon-and-name",
  branch: "icon-and-name",
  "time-and-status": "compact",
  "pull-request": "icon-and-number",
};

type PreviewSourceMode = "sample" | "live";

interface DropTarget {
  readonly line: SidebarRowLineKey;
  readonly index: number;
  readonly edge: "before" | "after";
}

interface SidebarRowLayoutEditorShared {
  readonly layouts: SidebarRowLayouts;
  readonly onChange: (next: SidebarRowLayouts) => void;
  readonly initialView?: SidebarRowLayoutView;
  readonly previewThreads?: ReadonlyArray<SidebarRowPreviewThread>;
}

export interface SidebarRowLayoutDialogProps extends SidebarRowLayoutEditorShared {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
}

/**
 * Where the editor is drawn. From the sidebar's own menu it is a dialog over
 * the app. On Settings › Sidebar it is part of the page: opened as a dialog
 * there it was a second panel over the Settings sheet, and the page it edits
 * showed through it.
 */
export type SidebarRowLayoutEditorProps =
  | (SidebarRowLayoutDialogProps & { readonly placement: "dialog" })
  | (SidebarRowLayoutEditorShared & { readonly placement: "page" });

/** The editor as a dialog of its own, opened from the sidebar. */
export function SidebarRowLayoutDialog(props: SidebarRowLayoutDialogProps) {
  return <SidebarRowLayoutEditor {...props} placement="dialog" />;
}

/**
 * Interactive editor for sidebar thread rows across Activity & Status and the
 * Projects tree: live preview, layout presets, draggable Top/Middle/Bottom/Hidden
 * slots, flexible spacers, per-field display styles, and Fit vs. Same height.
 */
export function SidebarRowLayoutEditor(props: SidebarRowLayoutEditorProps) {
  const titleId = useId();
  const [view, setView] = useState<SidebarRowLayoutView>(props.initialView ?? "activity");
  const shown = props.placement === "page" || props.open;
  useEffect(() => {
    if (shown && props.initialView !== undefined) {
      setView(props.initialView);
    }
  }, [shown, props.initialView]);
  const [previewSource, setPreviewSource] = useState<PreviewSourceMode>("sample");
  const [dragging, setDragging] = useState<SidebarRowItemSource | undefined>();
  const [dragOverZone, setDragOverZone] = useState<SidebarRowLineKey | "hidden" | undefined>();
  const [dropTarget, setDropTarget] = useState<DropTarget | undefined>();
  const [hiddenDisplaysByView, setHiddenDisplaysByView] = useState<
    Readonly<Record<SidebarRowLayoutView, RememberedHiddenDisplays>>
  >({
    activity: DEFAULT_HIDDEN_DISPLAYS,
    projects: DEFAULT_HIDDEN_DISPLAYS,
  });

  const activeLayout = props.layouts[view];
  const otherView: SidebarRowLayoutView = view === "activity" ? "projects" : "activity";
  const hiddenFields = hiddenSidebarRowFields(activeLayout, view);
  const hiddenDisplays = hiddenDisplaysByView[view];
  const activePreset = matchingSidebarRowLayoutPreset(activeLayout, view);
  const [customFieldsOpen, setCustomFieldsOpen] = useState(() => activePreset === undefined);
  useEffect(() => {
    if (activePreset === undefined) setCustomFieldsOpen(true);
  }, [activePreset]);
  const hasLiveThreads = props.previewThreads !== undefined && props.previewThreads.length > 0;
  const activePreviewThreads =
    previewSource === "live" && hasLiveThreads
      ? props.previewThreads
      : SAMPLE_SIDEBAR_PREVIEW_THREADS;

  function updateActive(next: SidebarRowLayout): void {
    props.onChange({
      ...props.layouts,
      [view]: next,
    });
  }

  function rememberHiddenDisplay(item: SidebarRowSlotItem): void {
    if (item.kind !== "field") return;
    if (item.field === "environment" || item.field === "branch") {
      const field = item.field;
      const display = item.display;
      setHiddenDisplaysByView((current) => ({
        ...current,
        [view]: { ...current[view], [field]: display },
      }));
      return;
    }
    if (item.field === "time-and-status") {
      const display = item.display ?? "compact";
      setHiddenDisplaysByView((current) => ({
        ...current,
        [view]: { ...current[view], "time-and-status": display },
      }));
      return;
    }
    if (item.field === "pull-request") {
      const display = item.display ?? "icon-and-number";
      setHiddenDisplaysByView((current) => ({
        ...current,
        [view]: { ...current[view], "pull-request": display },
      }));
    }
  }

  function hiddenSlotItemFor(field: SidebarRowFieldId): SidebarRowSlotItem {
    switch (field) {
      case "environment":
        return { kind: "field", field: "environment", display: hiddenDisplays.environment };
      case "branch":
        return { kind: "field", field: "branch", display: hiddenDisplays.branch };
      case "time-and-status":
        return {
          kind: "field",
          field: "time-and-status",
          display: hiddenDisplays["time-and-status"],
        };
      case "pull-request":
        return { kind: "field", field: "pull-request", display: hiddenDisplays["pull-request"] };
      default:
        return defaultSidebarRowSlotItem(field);
    }
  }

  function hidePlacedItem(line: SidebarRowLineKey, index: number): void {
    const item = activeLayout.lines[line][index];
    if (item !== undefined) rememberHiddenDisplay(item);
    updateActive(moveSidebarRowItem(activeLayout, { zone: line, index }, { zone: "hidden" }));
  }

  function clearDrag(): void {
    setDragging(undefined);
    setDragOverZone(undefined);
    setDropTarget(undefined);
  }

  function handleDragStart(source: SidebarRowItemSource, event: DragEvent<HTMLElement>): void {
    setDragging(source);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", JSON.stringify(source));
  }

  function resolveSource(event: DragEvent<HTMLElement>): SidebarRowItemSource | undefined {
    if (dragging !== undefined) return dragging;
    const raw = event.dataTransfer.getData("text/plain");
    if (raw === "") return undefined;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null) return undefined;
      const zone = Reflect.get(parsed, "zone");
      if (zone === "new-spacer") return { zone: "new-spacer" };
      if (zone === "top" || zone === "middle" || zone === "bottom") {
        const index = Reflect.get(parsed, "index");
        if (typeof index === "number" && Number.isInteger(index) && index >= 0) {
          return { zone, index };
        }
        return undefined;
      }
      if (zone === "hidden") {
        const field = Reflect.get(parsed, "field");
        const allowed = SIDEBAR_ROW_FIELDS_FOR_VIEW[view];
        if (typeof field === "string" && allowed.includes(field as SidebarRowFieldId)) {
          return { zone: "hidden", field: field as SidebarRowFieldId };
        }
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  function chipDropEdge(event: DragEvent<HTMLElement>): "before" | "after" {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return "before";
    return event.clientX >= rect.left + rect.width / 2 ? "after" : "before";
  }

  function handleDropOnLine(
    line: SidebarRowLineKey,
    index: number,
    event: DragEvent<HTMLElement>,
  ): void {
    event.preventDefault();
    event.stopPropagation();
    const source = resolveSource(event);
    clearDrag();
    if (source === undefined) return;
    const enrichedSource: SidebarRowItemSource =
      source.zone === "hidden" && source.item === undefined
        ? { ...source, item: hiddenSlotItemFor(source.field) }
        : source;
    updateActive(moveSidebarRowItem(activeLayout, enrichedSource, { zone: line, index }));
  }

  function handleDropOnChip(
    line: SidebarRowLineKey,
    index: number,
    event: DragEvent<HTMLElement>,
  ): void {
    const edge =
      dropTarget !== undefined && dropTarget.line === line && dropTarget.index === index
        ? dropTarget.edge
        : chipDropEdge(event);
    handleDropOnLine(line, edge === "after" ? index + 1 : index, event);
  }

  function handleDropOnHidden(event: DragEvent<HTMLElement>): void {
    event.preventDefault();
    event.stopPropagation();
    const source = resolveSource(event);
    clearDrag();
    if (source === undefined) return;
    if (source.zone !== "hidden" && source.zone !== "new-spacer") {
      const item = activeLayout.lines[source.zone][source.index];
      if (item !== undefined) rememberHiddenDisplay(item);
    }
    updateActive(moveSidebarRowItem(activeLayout, source, { zone: "hidden" }));
  }

  function cycleLine(line: SidebarRowLineKey, index: number, direction: "prev" | "next"): void {
    const order: ReadonlyArray<SidebarRowLineKey> = ["top", "middle", "bottom"];
    const currentPos = order.indexOf(line);
    const targetLine = order[direction === "prev" ? currentPos - 1 : currentPos + 1];
    if (targetLine === undefined) return;
    updateActive(
      moveSidebarRowItem(
        activeLayout,
        { zone: line, index },
        { zone: targetLine, index: activeLayout.lines[targetLine].length },
      ),
    );
  }

  function renderFieldDisplaySelect(
    field: SidebarRowFieldId,
    placedItem: Extract<SidebarRowSlotItem, { readonly kind: "field" }> | undefined,
  ) {
    const meta = FIELD_META[field];
    if (field === "title" && placedItem?.field === "title") {
      return (
        <OctantSelectField
          aria-label="Thread title lines"
          onValueChange={(value) => {
            if (value === "one-line" || value === "two-lines") {
              updateActive(
                setSidebarRowTitleDisplay(activeLayout, value as SidebarRowTitleDisplay),
              );
            }
          }}
          options={TITLE_DISPLAY_OPTIONS}
          value={placedItem.display}
          variant="bare"
        />
      );
    }
    if (field === "environment" || field === "branch") {
      const currentValue =
        placedItem !== undefined &&
        (placedItem.field === "environment" || placedItem.field === "branch")
          ? placedItem.display
          : hiddenDisplays[field];
      return (
        <OctantSelectField
          aria-label={`${meta.label} display`}
          onValueChange={(value) => {
            if (value === "icon-and-name" || value === "icon-only" || value === "name-only") {
              const display = value as SidebarRowItemDisplay;
              if (placedItem !== undefined) {
                updateActive(setSidebarRowItemDisplay(activeLayout, field, display));
              } else {
                setHiddenDisplaysByView((current) => ({
                  ...current,
                  [view]: { ...current[view], [field]: display },
                }));
              }
            }
          }}
          options={ITEM_DISPLAY_OPTIONS}
          value={currentValue}
          variant="bare"
        />
      );
    }
    if (field === "time-and-status") {
      const currentValue: SidebarRowTimeDisplay =
        placedItem !== undefined && placedItem.field === "time-and-status"
          ? (placedItem.display ?? "compact")
          : hiddenDisplays["time-and-status"];
      return (
        <OctantSelectField
          aria-label={`${meta.label} display`}
          onValueChange={(value) => {
            if (value === "compact" || value === "with-label") {
              const display = value as SidebarRowTimeDisplay;
              if (placedItem !== undefined) {
                updateActive(setSidebarRowTimeDisplay(activeLayout, display));
              } else {
                setHiddenDisplaysByView((current) => ({
                  ...current,
                  [view]: { ...current[view], "time-and-status": display },
                }));
              }
            }
          }}
          options={TIME_DISPLAY_OPTIONS}
          value={currentValue}
          variant="bare"
        />
      );
    }
    if (field === "pull-request") {
      const currentValue: SidebarRowPullRequestDisplay =
        placedItem !== undefined && placedItem.field === "pull-request"
          ? (placedItem.display ?? "icon-and-number")
          : hiddenDisplays["pull-request"];
      return (
        <OctantSelectField
          aria-label={`${meta.label} display`}
          onValueChange={(value) => {
            if (value === "icon-and-number" || value === "icon-only" || value === "with-checks") {
              const display = value as SidebarRowPullRequestDisplay;
              if (placedItem !== undefined) {
                updateActive(setSidebarRowPullRequestDisplay(activeLayout, display));
              } else {
                setHiddenDisplaysByView((current) => ({
                  ...current,
                  [view]: { ...current[view], "pull-request": display },
                }));
              }
            }
          }}
          options={PULL_REQUEST_DISPLAY_OPTIONS}
          value={currentValue}
          variant="bare"
        />
      );
    }
    return null;
  }

  function renderPlacedChip(
    item: SidebarRowSlotItem,
    line: SidebarRowLineKey,
    index: number,
    lineLength: number,
  ) {
    const isDragging = dragging !== undefined && dragging.zone === line && dragging.index === index;
    const isDropBefore =
      dropTarget?.line === line && dropTarget.index === index && dropTarget.edge === "before";
    const isDropAfter =
      dropTarget?.line === line && dropTarget.index === index && dropTarget.edge === "after";

    if (item.kind === "spacer") {
      return (
        <div
          className="sidebar-row-layout-chip sidebar-row-layout-chip--spacer"
          data-dragging={isDragging ? "true" : undefined}
          data-drop-after={isDropAfter ? "true" : undefined}
          data-drop-before={isDropBefore ? "true" : undefined}
          draggable
          key={`spacer-${line}-${String(index)}`}
          onDragEnd={clearDrag}
          onDragOver={(event) => {
            event.preventDefault();
            event.stopPropagation();
            const edge = chipDropEdge(event);
            setDragOverZone((current) => (current === line ? current : line));
            setDropTarget((current) =>
              current?.line === line && current.index === index && current.edge === edge
                ? current
                : { line, index, edge },
            );
          }}
          onDragStart={(event) => handleDragStart({ zone: line, index }, event)}
          onDrop={(event) => handleDropOnChip(line, index, event)}
        >
          <span>space</span>
          <span className="sidebar-row-layout-chip__actions">
            {index > 0 ? (
              <OctantButton
                aria-label={`Move spacer on ${line} line left`}
                onClick={() =>
                  updateActive(shiftSidebarRowItemInLine(activeLayout, line, index, "left"))
                }
                size="icon-xs"
                title="Move left"
                type="button"
                variant="bare"
              >
                <span aria-hidden="true">←</span>
              </OctantButton>
            ) : null}
            {index < lineLength - 1 ? (
              <OctantButton
                aria-label={`Move spacer on ${line} line right`}
                onClick={() =>
                  updateActive(shiftSidebarRowItemInLine(activeLayout, line, index, "right"))
                }
                size="icon-xs"
                title="Move right"
                type="button"
                variant="bare"
              >
                <span aria-hidden="true">→</span>
              </OctantButton>
            ) : null}
            {line !== "top" ? (
              <OctantButton
                aria-label={`Move spacer on ${line} line up a line`}
                onClick={() => cycleLine(line, index, "prev")}
                size="icon-xs"
                title="Move up a line"
                type="button"
                variant="bare"
              >
                <span aria-hidden="true">↑</span>
              </OctantButton>
            ) : null}
            {line !== "bottom" ? (
              <OctantButton
                aria-label={`Move spacer on ${line} line down a line`}
                onClick={() => cycleLine(line, index, "next")}
                size="icon-xs"
                title="Move down a line"
                type="button"
                variant="bare"
              >
                <span aria-hidden="true">↓</span>
              </OctantButton>
            ) : null}
            <OctantButton
              aria-label={`Remove spacer from ${line} line`}
              onClick={() => updateActive(removeSidebarRowSpacer(activeLayout, line, index))}
              size="icon-xs"
              title="Remove spacer"
              type="button"
              variant="bare"
            >
              <X aria-hidden="true" size={12} />
            </OctantButton>
          </span>
        </div>
      );
    }

    const meta = FIELD_META[item.field];
    const Icon = meta.Icon;
    return (
      <div
        className="sidebar-row-layout-chip"
        data-dragging={isDragging ? "true" : undefined}
        data-drop-after={isDropAfter ? "true" : undefined}
        data-drop-before={isDropBefore ? "true" : undefined}
        data-field={item.field}
        draggable
        key={item.field}
        onDragEnd={clearDrag}
        onDragOver={(event) => {
          event.preventDefault();
          event.stopPropagation();
          const edge = chipDropEdge(event);
          setDragOverZone((current) => (current === line ? current : line));
          setDropTarget((current) =>
            current?.line === line && current.index === index && current.edge === edge
              ? current
              : { line, index, edge },
          );
        }}
        onDragStart={(event) => handleDragStart({ zone: line, index }, event)}
        onDrop={(event) => handleDropOnChip(line, index, event)}
      >
        <GripVertical aria-hidden="true" className="sidebar-row-layout-chip__grip" size={16} />
        <Icon aria-hidden="true" className="sidebar-row-layout-chip__icon" size={16} />
        <span className="sidebar-row-layout-chip__label">{meta.label}</span>
        {renderFieldDisplaySelect(item.field, item)}
        <span className="sidebar-row-layout-chip__actions">
          {index > 0 ? (
            <OctantButton
              aria-label={`Move ${meta.label} left`}
              onClick={() =>
                updateActive(shiftSidebarRowItemInLine(activeLayout, line, index, "left"))
              }
              size="icon-xs"
              title="Move left"
              type="button"
              variant="bare"
            >
              <span aria-hidden="true">←</span>
            </OctantButton>
          ) : null}
          {index < lineLength - 1 ? (
            <OctantButton
              aria-label={`Move ${meta.label} right`}
              onClick={() =>
                updateActive(shiftSidebarRowItemInLine(activeLayout, line, index, "right"))
              }
              size="icon-xs"
              title="Move right"
              type="button"
              variant="bare"
            >
              <span aria-hidden="true">→</span>
            </OctantButton>
          ) : null}
          {line !== "top" ? (
            <OctantButton
              aria-label={`Move ${meta.label} up a line`}
              onClick={() => cycleLine(line, index, "prev")}
              size="icon-xs"
              title="Move up a line"
              type="button"
              variant="bare"
            >
              <span aria-hidden="true">↑</span>
            </OctantButton>
          ) : null}
          {line !== "bottom" ? (
            <OctantButton
              aria-label={`Move ${meta.label} down a line`}
              onClick={() => cycleLine(line, index, "next")}
              size="icon-xs"
              title="Move down a line"
              type="button"
              variant="bare"
            >
              <span aria-hidden="true">↓</span>
            </OctantButton>
          ) : null}
          {item.field === "title" ? null : (
            <OctantButton
              aria-label={`Hide ${meta.label}`}
              onClick={() => hidePlacedItem(line, index)}
              size="icon-xs"
              title={`Hide ${meta.label}`}
              type="button"
              variant="bare"
            >
              <X aria-hidden="true" size={12} />
            </OctantButton>
          )}
        </span>
      </div>
    );
  }

  const viewToggle = (
    <OctantToggleGroup<SidebarRowLayoutView>
      aria-label="Sidebar view"
      onValueChange={(next) => {
        const selected = next[0];
        if (selected === "activity" || selected === "projects") setView(selected);
      }}
      value={[view]}
    >
      <OctantToggleGroupItem data-setting-id="sidebar-activity-rows" value="activity">
        Activity &amp; Status
      </OctantToggleGroupItem>
      <OctantToggleGroupItem data-setting-id="sidebar-projects-rows" value="projects">
        Projects
      </OctantToggleGroupItem>
    </OctantToggleGroup>
  );
  const preview = (
    <div aria-label="Row preview" className="sidebar-row-layout-preview" role="region">
      {/* On the page the preview stands beside the layout, so it is named; in
          the dialog it is the first thing under the title and needs no name
          until there is a choice of threads to show. */}
      {hasLiveThreads || props.placement === "page" ? (
        <div className="sidebar-row-layout-preview__bar">
          <span className="sidebar-row-layout-preview__caption">Preview</span>
          {hasLiveThreads ? (
            <OctantToggleGroup<PreviewSourceMode>
              aria-label="Preview threads"
              onValueChange={(next) => {
                const selected = next[0];
                if (selected === "sample" || selected === "live") setPreviewSource(selected);
              }}
              value={[previewSource]}
            >
              <OctantToggleGroupItem value="sample">Sample</OctantToggleGroupItem>
              <OctantToggleGroupItem value="live">Your threads</OctantToggleGroupItem>
            </OctantToggleGroup>
          ) : null}
        </div>
      ) : null}
      <div className="sidebar-row-layout-preview__viewport">
        <div className="sidebar-row-layout-preview__column">
          <SidebarRowPreviewList layout={activeLayout} threads={activePreviewThreads} view={view} />
        </div>
      </div>
    </div>
  );
  const fieldZones = (
    <>
      <div className="sidebar-row-layout-zones">
        {LINE_LABELS.map(({ key, label }) => {
          const items = activeLayout.lines[key];
          return (
            <div
              aria-label={`${label} line`}
              className="sidebar-row-layout-zone"
              data-drag-over={dragOverZone === key ? "true" : undefined}
              data-zone={key}
              key={key}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setDragOverZone(undefined);
                  setDropTarget(undefined);
                }
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setDragOverZone(key);
                setDropTarget(undefined);
              }}
              onDrop={(event) => handleDropOnLine(key, items.length, event)}
            >
              <span className="sidebar-row-layout-zone__label">{label}</span>
              <div className="sidebar-row-layout-zone__items">
                {items.length === 0 ? (
                  <span className="sidebar-row-layout-zone__empty">Drop items here</span>
                ) : (
                  items.map((item, index) => renderPlacedChip(item, key, index, items.length))
                )}
              </div>
            </div>
          );
        })}

        <div
          aria-label="Hidden items"
          className="sidebar-row-layout-zone"
          data-drag-over={dragOverZone === "hidden" ? "true" : undefined}
          data-zone="hidden"
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setDragOverZone(undefined);
            }
          }}
          onDragOver={(event) => {
            event.preventDefault();
            setDragOverZone("hidden");
            setDropTarget(undefined);
          }}
          onDrop={handleDropOnHidden}
        >
          <span className="sidebar-row-layout-zone__label">Hidden</span>
          <div className="sidebar-row-layout-zone__items">
            {hiddenFields.length === 0 ? (
              <span className="sidebar-row-layout-zone__empty">Drag items here to hide them</span>
            ) : (
              hiddenFields.map((field) => {
                const meta = FIELD_META[field];
                const Icon = meta.Icon;
                const isDragging =
                  dragging !== undefined && dragging.zone === "hidden" && dragging.field === field;
                return (
                  <div
                    className="sidebar-row-layout-chip"
                    data-dragging={isDragging ? "true" : undefined}
                    data-field={field}
                    draggable
                    key={field}
                    onDragEnd={clearDrag}
                    onDragStart={(event) =>
                      handleDragStart(
                        { zone: "hidden", field, item: hiddenSlotItemFor(field) },
                        event,
                      )
                    }
                  >
                    <GripVertical
                      aria-hidden="true"
                      className="sidebar-row-layout-chip__grip"
                      size={16}
                    />
                    <Icon aria-hidden="true" className="sidebar-row-layout-chip__icon" size={16} />
                    <span className="sidebar-row-layout-chip__label">{meta.label}</span>
                    {renderFieldDisplaySelect(field, undefined)}
                    <span className="sidebar-row-layout-chip__actions">
                      <OctantButton
                        aria-label={`Show ${meta.label}`}
                        onClick={() =>
                          updateActive(
                            moveSidebarRowItem(
                              activeLayout,
                              { zone: "hidden", field, item: hiddenSlotItemFor(field) },
                              {
                                zone: field === "live-step" ? "bottom" : "middle",
                                index:
                                  activeLayout.lines[field === "live-step" ? "bottom" : "middle"]
                                    .length,
                              },
                            ),
                          )
                        }
                        size="icon-xs"
                        title={`Add ${meta.label}`}
                        type="button"
                        variant="bare"
                      >
                        <Plus aria-hidden="true" size={12} />
                      </OctantButton>
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      <p className="sidebar-row-layout-note">
        A thread&apos;s status, such as Working or Needs you, shows in place of its time. With the
        time hidden, the status stays at the end of the top line.
      </p>
    </>
  );
  const editor = (
    <div className="sidebar-row-layout-editor">
      <div className="sidebar-row-layout-editor__bar">
        <span className="sidebar-row-layout-editor__heading">
          {props.placement === "page" ? "Preset" : "Layout · drag items to move them"}
        </span>
        <div className="sidebar-row-layout-editor__controls">
          <OctantToggleGroup<SidebarRowLayoutPresetId>
            aria-label="Layout preset"
            onValueChange={(next) => {
              const chosen = next[0];
              if (chosen === "compact" || chosen === "default" || chosen === "detailed") {
                updateActive(sidebarRowLayoutPreset(view, chosen));
              }
            }}
            value={activePreset === undefined ? [] : [activePreset]}
          >
            {SIDEBAR_ROW_LAYOUT_PRESET_IDS.map((preset) => (
              <OctantToggleGroupItem key={preset} value={preset}>
                {PRESET_LABELS[preset]}
              </OctantToggleGroupItem>
            ))}
          </OctantToggleGroup>
          {props.placement === "dialog" ? (
            <OctantButton
              draggable
              onClick={() => updateActive(addSidebarRowSpacer(activeLayout, "middle"))}
              onDragEnd={clearDrag}
              onDragStart={(event) => handleDragStart({ zone: "new-spacer" }, event)}
              size="sm"
              title="Click to add a spacer to the middle line, or drag onto any line"
              type="button"
              variant="ghost"
            >
              <Plus aria-hidden="true" size={12} />
              Spacer
            </OctantButton>
          ) : null}
        </div>
      </div>

      {props.placement === "page" ? (
        <OctantCollapsible
          chevron="end"
          chevronSize={16}
          className="sidebar-row-layout-customize"
          onToggle={(event) => setCustomFieldsOpen(event.currentTarget.open)}
          open={customFieldsOpen}
          summary={
            <span className="sidebar-row-layout-customize__summary">
              Customize fields{activePreset === undefined ? " · Custom" : ""}
            </span>
          }
        >
          <div className="sidebar-row-layout-customize__body">
            <div className="sidebar-row-layout-customize__actions">
              <span className="sidebar-row-layout-editor__heading">
                Drag items between lines or hide them
              </span>
              <OctantButton
                draggable
                onClick={() => updateActive(addSidebarRowSpacer(activeLayout, "middle"))}
                onDragEnd={clearDrag}
                onDragStart={(event) => handleDragStart({ zone: "new-spacer" }, event)}
                size="sm"
                title="Click to add a spacer to the middle line, or drag onto any line"
                type="button"
                variant="ghost"
              >
                <Plus aria-hidden="true" size={12} />
                Spacer
              </OctantButton>
            </div>
            {fieldZones}
          </div>
        </OctantCollapsible>
      ) : (
        fieldZones
      )}
    </div>
  );
  const rowHeight = (
    <div className="sidebar-row-layout-height">
      <span className="sidebar-row-layout-height__heading">Row height</span>
      <OctantRadioGroup<SidebarRowHeightMode>
        appearance="bare"
        aria-label="Row height"
        className="sidebar-row-layout-height__grid"
        onValueChange={(value) => {
          if (value === "fit" || value === "uniform") {
            updateActive(setSidebarRowHeightMode(activeLayout, value));
          }
        }}
        value={activeLayout.rowHeight}
      >
        <OctantRadioGroupItem
          className="sidebar-row-layout-height__option"
          value="fit"
          variant="bare"
        >
          <HeightWireframe mode="fit" />
          <span className="sidebar-row-layout-height__dot" />
          <span className="sidebar-row-layout-height__copy">
            <span className="sidebar-row-layout-height__label">Fit each thread</span>
            <span className="sidebar-row-layout-height__hint">Empty lines collapse per row</span>
          </span>
        </OctantRadioGroupItem>
        <OctantRadioGroupItem
          className="sidebar-row-layout-height__option"
          value="uniform"
          variant="bare"
        >
          <HeightWireframe mode="uniform" />
          <span className="sidebar-row-layout-height__dot" />
          <span className="sidebar-row-layout-height__copy">
            <span className="sidebar-row-layout-height__label">Same height</span>
            <span className="sidebar-row-layout-height__hint">Every row keeps matching tracks</span>
          </span>
        </OctantRadioGroupItem>
      </OctantRadioGroup>
    </div>
  );
  const copyFromOther = (
    <OctantButton
      onClick={() => updateActive(copySidebarRowLayout(props.layouts[otherView], view))}
      size="sm"
      type="button"
      variant="ghost"
    >
      {otherView === "activity" ? "Copy from Activity & Status" : "Copy from Projects"}
    </OctantButton>
  );
  const reset = (
    <OctantButton
      onClick={() => updateActive(resetSidebarRowLayout(view))}
      size="sm"
      type="button"
      variant="secondary"
    >
      Reset
    </OctantButton>
  );

  if (props.placement === "page") {
    // On the Settings page the section's own heading names the editor, and a
    // change is saved as it is made, so there is no title and no Done. The
    // preview stands beside the layout, where a change can be watched.
    return (
      <div className="sidebar-row-layout-page">
        <div className="sidebar-row-layout-page__bar">
          {viewToggle}
          <div className="sidebar-row-layout-page__actions">
            {copyFromOther}
            {reset}
          </div>
        </div>
        <div className="sidebar-row-layout-page__columns">
          <div className="sidebar-row-layout-page__layout">
            {editor}
            {rowHeight}
          </div>
          {preview}
        </div>
      </div>
    );
  }

  return (
    <OctantDialog
      className="sidebar-row-layout-dialog"
      label="Sidebar thread rows"
      labelledBy={titleId}
      onClose={props.onClose}
      open={props.open}
      {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
    >
      <div className="sidebar-row-layout-dialog__header">
        <div className="sidebar-row-layout-dialog__heading">
          <h1 className="sidebar-row-layout-dialog__title" id={titleId}>
            Sidebar thread rows
          </h1>
          <p className="sidebar-row-layout-dialog__subtitle">
            Choose what each thread row shows, and where.
          </p>
        </div>
        {viewToggle}
      </div>

      <div className="sidebar-row-layout-dialog__body">
        {preview}
        {editor}
        {rowHeight}
      </div>

      <div className="sidebar-row-layout-dialog__footer">
        {copyFromOther}
        <div className="sidebar-row-layout-dialog__footer-actions">
          {reset}
          <OctantButton onClick={props.onClose} type="button" variant="solid">
            Done
          </OctantButton>
        </div>
      </div>
    </OctantDialog>
  );
}
