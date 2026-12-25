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
  HostTower,
  Plus,
  Square,
  Terminal,
  Ticket,
  Type,
  X,
  type IconComponent,
} from "../ui/icons";
import { ProjectIconContext, useProjectIconSource } from "../projects/ProjectIcon";
import {
  SidebarThreadRowContent,
  sidebarRowShowsComputer,
  type SidebarThreadRowEnvironment,
  type SidebarThreadRowState,
  similarTitles,
} from "../projects/SidebarThreadRowContent";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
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
  environment: { label: "Computer", Icon: HostTower },
  branch: { label: "Branch", Icon: GitBranch },
  "pull-request": { label: "Pull request", Icon: GitPullRequest },
  "linked-issues": { label: "Linked issues", Icon: Ticket },
  "running-terminals": { label: "Running terminals", Icon: Terminal },
  "running-subagents": { label: "Working agents", Icon: Bot },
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
      projectId: SAMPLE_PREVIEW_PROJECTS.octant
        .projectId as PreviewPullRequest["identity"]["projectId"],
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

/**
 * The Projects the previews' sample rows name. A row with a Project carries
 * that Project's letters in its own colour, which follows from the id; without
 * one it draws the folder of a thread with no Project.
 */
export const SAMPLE_PREVIEW_PROJECTS = {
  octant: { projectId: "10000000-0000-4000-8000-000000000001", projectName: "Octant" },
  website: { projectId: "10000000-0000-4000-8000-000000000002", projectName: "Website" },
  docs: { projectId: "10000000-0000-4000-8000-000000000003", projectName: "Docs" },
} as const;

// Titles short enough to show whole in a sidebar-wide preview: a cut title
// reads as a fault of the layout being chosen. Two samples run on other
// computers, so the Computer field shows where a real row would show it.
export const SAMPLE_SIDEBAR_PREVIEW_THREADS: ReadonlyArray<SidebarRowPreviewThread> = [
  {
    id: "working",
    title: "Add sidebar row layouts",
    ...SAMPLE_PREVIEW_PROJECTS.octant,
    environment: { label: "Studio", kind: "remote" },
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
    title: "Rename settings sections",
    active: true,
    ...SAMPLE_PREVIEW_PROJECTS.website,
    environment: { label: "build-linux", kind: "remote" },
    checkout: { checkoutKind: "managed-worktree", label: "chore/settings" },
    provider: { displayName: "Codex", driverKind: "codex-cli" },
    age: { label: "2m" },
    state: {
      status: "attention",
      text: "Needs you: input",
      word: "Input",
      tone: "held",
      glyph: "question",
    },
  },
  {
    id: "unread",
    title: "Fix the flaky deploy check",
    ...SAMPLE_PREVIEW_PROJECTS.octant,
    environment: { label: "Laptop", kind: "local" },
    pullRequest: samplePullRequest(18630, "merged", "unknown"),
    issueKey: { reference: "ENG-41", name: "Linear issue ENG-41" },
    provider: { displayName: "Claude", driverKind: "claude-code" },
    age: { label: "12m", title: "12 minutes ago" },
    state: {
      status: "unread",
      text: "Finished",
      word: "Finished",
      tone: "positive",
      glyph: "check-circle",
    },
  },
  {
    id: "approval",
    title: "Update editor keybindings",
    ...SAMPLE_PREVIEW_PROJECTS.website,
    environment: { label: "Laptop", kind: "local" },
    pullRequest: samplePullRequest(18660, "draft", "pending"),
    runningTerminalCount: 1,
    provider: { displayName: "Codex", driverKind: "codex-cli" },
    age: { label: "5m" },
    state: {
      status: "attention",
      text: "Needs you: permission",
      word: "Permission",
      tone: "held",
      glyph: "shield",
    },
  },
  {
    id: "woke",
    title: "Review onboarding copy",
    ...SAMPLE_PREVIEW_PROJECTS.docs,
    environment: { label: "Laptop", kind: "local" },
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
  readonly threads?: ReadonlyArray<SidebarRowPreviewThread> | undefined;
}) {
  const source =
    props.threads !== undefined && props.threads.length > 0
      ? props.threads
      : SAMPLE_SIDEBAR_PREVIEW_THREADS;
  const activityFeed = props.view === "activity" && isDefaultActivityRow(props.layout);
  const showsTimeAndStatus = sidebarRowLayoutHasField(props.layout, "time-and-status");
  const rows = props.count === undefined ? source : source.slice(0, props.count);
  // The preview cuts a title as the sidebar would among these rows.
  const similar = similarTitles(rows.map((sample) => sample.title));
  return (
    <>
      {rows.map((sample) => (
        <div
          className="sidebar-navigation__thread sidebar-row-layout-preview__row"
          data-active={sample.active === true ? "true" : undefined}
          key={sample.id}
        >
          <SidebarThreadRowContent
            layout={{ ...props.layout, activityFeed }}
            {...(similar.has(sample.title) ? { similarTitle: true } : {})}
            title={sample.title}
            {...(props.view === "activity" && sample.projectName !== undefined
              ? {
                  projectName: sample.projectName,
                  ...(sample.projectId === undefined ? {} : { projectId: sample.projectId }),
                }
              : {})}
            {...(sidebarRowShowsComputer(sample.environment)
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
            {...(sample.state === undefined ? {} : { state: sample.state })}
            {...(sample.activity === undefined ? {} : { activity: sample.activity })}
            {...(sample.host === undefined ? {} : { host: sample.host })}
          />
        </div>
      ))}
    </>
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

/** The one sentence under the editor's name, in the dialog and on the Settings page. */
export const SIDEBAR_ROW_LAYOUT_SENTENCE =
  "Choose what each thread row shows, where it sits, and whether rows share one height.";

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
 * Interactive editor for sidebar thread rows in the list and in the Project
 * tree: live preview, layout presets, draggable Top/Middle/Bottom/Hidden
 * slots, flexible spacers, per-field display styles, and Fit vs. Same height.
 */
export function SidebarRowLayoutEditor(props: SidebarRowLayoutEditorProps) {
  const titleId = useId();
  const descriptionId = useId();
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
  const hasLiveThreads = props.previewThreads !== undefined && props.previewThreads.length > 0;
  const showsLiveThreads = previewSource === "live" && hasLiveThreads;
  const projectIcons = useProjectIconSource();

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
      className="sidebar-row-layout-views"
      onValueChange={(next) => {
        const selected = next[0];
        if (selected === "activity" || selected === "projects") setView(selected);
      }}
      value={[view]}
    >
      {/* The sidebar's own names for its two arrangements. The values are
          the stored layout keys, which keep the words they were saved under. */}
      <OctantToggleGroupItem data-setting-id="sidebar-activity-rows" value="activity">
        List
      </OctantToggleGroupItem>
      <OctantToggleGroupItem data-setting-id="sidebar-projects-rows" value="projects">
        Project tree
      </OctantToggleGroupItem>
    </OctantToggleGroup>
  );
  const preview = (
    <div aria-label="Row preview" className="sidebar-row-layout-preview" role="region">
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
      <div className="sidebar-row-layout-preview__viewport">
        <div
          className="project-nav sidebar-row-layout-preview__column"
          data-activity-feed={
            (view === "activity" && isDefaultActivityRow(activeLayout)) || undefined
          }
        >
          {/* No computer is asked for a sample Project's icon. */}
          <ProjectIconContext.Provider value={showsLiveThreads ? projectIcons : undefined}>
            <SidebarRowPreviewList
              layout={activeLayout}
              threads={showsLiveThreads ? props.previewThreads : undefined}
              view={view}
            />
          </ProjectIconContext.Provider>
        </div>
      </div>
    </div>
  );
  const layoutBar = (
    <div className="sidebar-row-layout-editor__bar">
      <span className="sidebar-row-layout-editor__heading">Layout · drag items to move them</span>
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
        <OctantButton
          draggable
          onClick={() => updateActive(addSidebarRowSpacer(activeLayout, "middle"))}
          onDragEnd={clearDrag}
          onDragStart={(event) => handleDragStart({ zone: "new-spacer" }, event)}
          title="Click to add a spacer to the middle line, or drag onto any line"
          type="button"
          variant="ghost"
        >
          <Plus aria-hidden="true" size={16} />
          Spacer
        </OctantButton>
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
        A status such as Working or Input replaces the time; with the time hidden, it ends the top
        line.
      </p>
    </>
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
      type="button"
      variant="secondary"
    >
      {otherView === "activity" ? "Copy from List" : "Copy from Project tree"}
    </OctantButton>
  );
  const reset = (
    <OctantButton
      onClick={() => updateActive(resetSidebarRowLayout(view))}
      type="button"
      variant="secondary"
    >
      Reset
    </OctantButton>
  );
  // One editor in both places, part for part and word for word: the dialog
  // and the Settings page were drawn as two (a fold, a second caption, the
  // preview beside or above, Reset at the top or the foot), and a person who
  // saw both could not tell they changed the same rows. Where it is drawn
  // decides only the frame: the dialog's title and Done, the page's section.
  const body = (
    <>
      {viewToggle}
      {preview}
      <div className="sidebar-row-layout-editor">
        {layoutBar}
        {fieldZones}
      </div>
      {rowHeight}
    </>
  );
  const foot = (
    <>
      {copyFromOther}
      {reset}
    </>
  );

  if (props.placement === "page") {
    // The section's own heading and sentence name the editor on the page,
    // and a change is saved as it is made, so there is no Done.
    return (
      <div className="sidebar-row-layout-page">
        {body}
        <div className="sidebar-row-layout-page__foot">{foot}</div>
      </div>
    );
  }

  return (
    <OctantDialog
      className="sidebar-row-layout-dialog"
      describedBy={descriptionId}
      label="Thread rows"
      labelledBy={titleId}
      onClose={props.onClose}
      open={props.open}
      {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
    >
      <OctantDialogHeader
        description={SIDEBAR_ROW_LAYOUT_SENTENCE}
        descriptionId={descriptionId}
        title="Thread rows"
        titleId={titleId}
      />
      <div className="sidebar-row-layout-dialog__body">{body}</div>
      <OctantDialogFooter leading={foot}>
        <OctantButton onClick={props.onClose} type="button" variant="solid">
          Done
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
