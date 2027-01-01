import type { CoordinatorFilter } from "../shell/coordinatorFilter";
import type { SidebarThreadStatus } from "@octant/contracts/sidebar-thread-status";
import type { ProjectViewSwitcherPresentation } from "@octant/contracts/shell";
import type { ProjectViewEnvironment, ProjectViewFilters } from "../checkout/codeProjectViewModel";
import type { SidebarThreadArrangement } from "../shell/activityViewModel";
import {
  OctantMenuCheckboxItem,
  OctantMenuGroup,
  OctantMenuGroupLabel,
  OctantMenuItem as OctantMenuActionItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRadioGroup,
  OctantMenuRadioItem,
  OctantMenuSeparator,
  OctantMenuSub,
  OctantMenuSubPopup,
  OctantMenuSubTrigger,
} from "../ui/base/OctantMenu";

/** Whether the sidebar shows archived threads, and the way to change it. */
export interface ArchivedThreadsChoice {
  readonly shown: boolean;
  readonly onChange: (shown: boolean) => void;
}

/** What the items read that the sidebar also holds; handed in, so this module imports none of it. */
export interface ListMenuKit {
  readonly normalizeFilters: (filters: undefined) => ProjectViewFilters;
  readonly statusOrder: ReadonlyArray<SidebarThreadStatus>;
  readonly statusLabel: Readonly<Record<SidebarThreadStatus, string>>;
  readonly ThreadListViewGroup: (props: {
    readonly arrangement: SidebarThreadArrangement;
    readonly onChange: (arrangement: SidebarThreadArrangement) => void;
  }) => React.ReactNode;
  readonly ListShowsItems: (props: {
    readonly archivedThreads?: ArchivedThreadsChoice | undefined;
    readonly coordinatorFilter?: CoordinatorFilter | undefined;
  }) => React.ReactNode;
}

const PROJECT_VIEW_GROUPING_OPTIONS = [
  { id: "project", label: "Project" },
  { id: "environment", label: "Computer" },
  { id: "status", label: "Status" },
  { id: "none", label: "None" },
] as const;
const PROJECT_VIEW_SORTING_OPTIONS = [
  { id: "recency", label: "Recency" },
  { id: "alphabetical", label: "Alphabetical" },
  { id: "created", label: "Created time" },
  { id: "status", label: "Status order" },
] as const;
const PROJECT_VIEW_ACTIVITY_OPTIONS = [
  { id: "all", label: "Any time" },
  { id: "today", label: "Today" },
  { id: "3-days", label: "Last 3 days" },
  { id: "7-days", label: "Last 7 days" },
  { id: "14-days", label: "Last 14 days" },
  { id: "30-days", label: "Last 30 days" },
  { id: "custom", label: "Custom range" },
] as const;

/** What works on the whole list; each is absent where it does not apply. */
export interface ListCommands {
  readonly foldAll?: { readonly label: "Collapse all" | "Expand all"; readonly run: () => void };
  readonly onNewGroup?: () => void;
  readonly onAddProject?: () => void;
  readonly onCreateView?: () => void;
  readonly onAskAgentToOrganize?: () => void;
}

export interface ListMenuViews {
  readonly environmentOptions: ReadonlyArray<ProjectViewEnvironment>;
  readonly filters: ProjectViewFilters;
  readonly onChange: (filters: ProjectViewFilters) => void;
  readonly onRangeOpen: () => void;
  readonly presentation: ProjectViewSwitcherPresentation;
  readonly onPresentationChange?: (presentation: ProjectViewSwitcherPresentation) => void;
}

/**
 * The items of the list's menu, loaded when it first opens rather than with
 * the sidebar: the arrangement, what the list keeps to, how it looks, and what
 * works on the whole of it.
 */
export function ListMenuItems(props: {
  readonly kit: ListMenuKit;
  readonly activeCount: number;
  readonly commands: ListCommands;
  readonly coordinatorFilter?: CoordinatorFilter | undefined;
  /** Whether the list shows archived threads too; absent where it cannot read them. */
  readonly archivedThreads?: ArchivedThreadsChoice | undefined;
  readonly arrangement?: SidebarThreadArrangement;
  readonly onArrangementChange?: (arrangement: SidebarThreadArrangement) => void;
  readonly onCustomizeRows?: () => void;
  /** Absent where the list has no Projects to filter by. */
  readonly views?: ListMenuViews;
}) {
  const { commands, views } = props;
  // Grouping and empty Projects are about Projects; the other views list threads.
  const listsProjects = props.arrangement === undefined || props.arrangement === "projects";
  return (
    <OctantMenuPortal>
      <OctantMenuPositioner align="end" className="outline-none window-no-drag" side="bottom">
        <OctantMenuPopup aria-label="List options" className="min-w-[14rem]">
          {props.arrangement === undefined || props.onArrangementChange === undefined ? null : (
            <>
              <props.kit.ThreadListViewGroup
                arrangement={props.arrangement}
                onChange={props.onArrangementChange}
              />
              <OctantMenuSeparator />
            </>
          )}
          {props.archivedThreads === undefined && props.coordinatorFilter === undefined ? null : (
            <>
              <OctantMenuGroup aria-label="Show">
                <props.kit.ListShowsItems
                  archivedThreads={props.archivedThreads}
                  coordinatorFilter={props.coordinatorFilter}
                />
              </OctantMenuGroup>
              <OctantMenuSeparator />
            </>
          )}
          {views === undefined ? null : (
            <>
              <ListFilters kit={props.kit} listsProjects={listsProjects} views={views} />
              <OctantMenuSeparator />
            </>
          )}
          {/* How the list looks, set once and seldom changed, waits one level down. */}
          {views === undefined ? (
            props.onCustomizeRows === undefined ? null : (
              <OctantMenuActionItem onClick={props.onCustomizeRows}>
                Customize thread rows…
              </OctantMenuActionItem>
            )
          ) : !listsProjects &&
            views.onPresentationChange === undefined &&
            props.onCustomizeRows === undefined ? null : (
            <OctantMenuSub>
              <OctantMenuSubTrigger>View options</OctantMenuSubTrigger>
              <OctantMenuSubPopup>
                {listsProjects ? (
                  <OctantMenuCheckboxItem
                    checked={views.filters.showEmptyProjects}
                    onCheckedChange={(checked) =>
                      views.onChange({ ...views.filters, showEmptyProjects: checked })
                    }
                  >
                    Show empty Projects
                  </OctantMenuCheckboxItem>
                ) : null}
                {views.onPresentationChange === undefined ? null : (
                  <>
                    {listsProjects ? <OctantMenuSeparator /> : null}
                    <FilterRadioGroup
                      label="Show views as"
                      onValueChange={views.onPresentationChange}
                      options={PROJECT_VIEW_PRESENTATION_OPTIONS}
                      value={views.presentation}
                    />
                  </>
                )}
                {props.onCustomizeRows === undefined ? null : (
                  <>
                    {listsProjects || views.onPresentationChange !== undefined ? (
                      <OctantMenuSeparator />
                    ) : null}
                    <OctantMenuActionItem onClick={props.onCustomizeRows}>
                      Customize thread rows…
                    </OctantMenuActionItem>
                  </>
                )}
              </OctantMenuSubPopup>
            </OctantMenuSub>
          )}
          {commands.foldAll === undefined ? null : (
            <OctantMenuActionItem onClick={commands.foldAll.run}>
              {commands.foldAll.label}
            </OctantMenuActionItem>
          )}
          <NewInList commands={commands} />
          {props.activeCount === 0 ? null : (
            <>
              <OctantMenuSeparator />
              <OctantMenuActionItem
                onClick={() => {
                  if (props.coordinatorFilter?.onReset !== undefined) {
                    props.coordinatorFilter.onReset();
                  } else {
                    props.coordinatorFilter?.onChange(false);
                    props.coordinatorFilter?.onShowProjectConversationsChange?.(true);
                    props.coordinatorFilter?.onShowNamedCoordinatorsChange?.(true);
                  }
                  views?.onChange(props.kit.normalizeFilters(undefined));
                }}
              >
                Reset filters
              </OctantMenuActionItem>
            </>
          )}
        </OctantMenuPopup>
      </OctantMenuPositioner>
    </OctantMenuPortal>
  );
}

/** What the person can add to the list, and who may help to order it. */
function NewInList(props: { readonly commands: ListCommands }) {
  const { onAddProject, onAskAgentToOrganize, onCreateView, onNewGroup } = props.commands;
  if ([onAddProject, onAskAgentToOrganize, onCreateView, onNewGroup].every((run) => !run)) {
    return null;
  }
  return (
    <>
      <OctantMenuSeparator />
      {onNewGroup === undefined ? null : (
        <OctantMenuActionItem onClick={onNewGroup}>New group…</OctantMenuActionItem>
      )}
      {onAddProject === undefined ? null : (
        <OctantMenuActionItem onClick={onAddProject}>Add Project…</OctantMenuActionItem>
      )}
      {onCreateView === undefined ? null : (
        <OctantMenuActionItem onClick={onCreateView}>New view…</OctantMenuActionItem>
      )}
      {onAskAgentToOrganize === undefined ? null : (
        <OctantMenuActionItem onClick={onAskAgentToOrganize}>
          Ask an agent to organize
        </OctantMenuActionItem>
      )}
    </>
  );
}

/**
 * The filters over Projects and their threads. Each row says what it is set to,
 * so the menu is read without opening any of them.
 */
function ListFilters(props: {
  readonly kit: ListMenuKit;
  readonly listsProjects: boolean;
  readonly views: ListMenuViews;
}) {
  const { environmentOptions, filters, onRangeOpen } = props.views;
  const environmentSelection = filters.environmentIds;
  const statuses = filters.statuses ?? [];
  const computer = environmentOptions.find(({ id }) => id === environmentSelection[0]);
  function update(change: Partial<ProjectViewFilters>): void {
    props.views.onChange({ ...filters, ...change });
  }

  function toggleEnvironment(id: string): void {
    if (environmentSelection.length === 0) {
      update({ environmentIds: [id] });
      return;
    }
    const next = environmentSelection.includes(id)
      ? environmentSelection.filter((candidate) => candidate !== id)
      : [...environmentSelection, id];
    update({ environmentIds: next });
  }
  return (
    <OctantMenuGroup aria-label="Filters">
      <ProjectViewStatusMenu
        kit={props.kit}
        onChange={(next) => update({ statuses: next })}
        statuses={statuses}
      />
      {environmentOptions.length < 2 && environmentSelection.length === 0 ? null : (
        <OctantMenuSub>
          <FilterSubTrigger
            label="Computer"
            value={
              environmentSelection.length === 0
                ? "All"
                : environmentSelection.length === 1 && computer !== undefined
                  ? computer.name
                  : String(environmentSelection.length)
            }
          />
          <OctantMenuSubPopup>
            <OctantMenuCheckboxItem
              checked={environmentSelection.length === 0}
              onCheckedChange={(checked) => {
                if (checked) update({ environmentIds: [] });
              }}
            >
              All computers
            </OctantMenuCheckboxItem>
            {environmentOptions.map((option) => (
              <OctantMenuCheckboxItem
                checked={environmentSelection.includes(option.id)}
                key={option.id}
                onCheckedChange={() => toggleEnvironment(option.id)}
              >
                {option.name}
              </OctantMenuCheckboxItem>
            ))}
          </OctantMenuSubPopup>
        </OctantMenuSub>
      )}
      <FilterRadioSubmenu
        closeOnPick
        label="Last active"
        onValueChange={(activity) => {
          update({ activity });
          if (activity === "custom") onRangeOpen();
        }}
        options={PROJECT_VIEW_ACTIVITY_OPTIONS}
        value={filters.activity}
      />
      <FilterRadioSubmenu
        label="Sort by"
        onValueChange={(sorting) => update({ sorting })}
        options={PROJECT_VIEW_SORTING_OPTIONS}
        value={filters.sorting}
      />
      {props.listsProjects ? (
        <FilterRadioSubmenu
          label="Group by"
          onValueChange={(grouping) => update({ grouping })}
          options={PROJECT_VIEW_GROUPING_OPTIONS}
          value={filters.grouping}
        />
      ) : null}
    </OctantMenuGroup>
  );
}

/**
 * Which thread statuses a saved view lists.
 *
 * Nothing ticked means no constraint rather than nothing shown, the same way
 * this menu's Computer filter reads, so a reader who opens the submenu and
 * closes it again has not quietly emptied their sidebar. "Any status" is the
 * way back to that state without unticking each word.
 */
function ProjectViewStatusMenu(props: {
  readonly kit: ListMenuKit;
  readonly onChange: (statuses: ReadonlyArray<SidebarThreadStatus>) => void;
  readonly statuses: ReadonlyArray<SidebarThreadStatus>;
}) {
  const selected = props.statuses;
  const [only] = selected;
  return (
    <OctantMenuSub>
      <FilterSubTrigger
        label="Status"
        value={
          only === undefined
            ? "Any"
            : selected.length === 1
              ? props.kit.statusLabel[only]
              : String(selected.length)
        }
      />
      <OctantMenuSubPopup>
        <OctantMenuGroup aria-label="Status">
          {props.kit.statusOrder.map((status) => (
            <OctantMenuCheckboxItem
              checked={selected.includes(status)}
              key={status}
              onCheckedChange={(checked) =>
                props.onChange(
                  checked
                    ? props.kit.statusOrder.filter(
                        (candidate) => candidate === status || selected.includes(candidate),
                      )
                    : selected.filter((candidate) => candidate !== status),
                )
              }
            >
              {props.kit.statusLabel[status]}
            </OctantMenuCheckboxItem>
          ))}
        </OctantMenuGroup>
        <OctantMenuSeparator />
        <OctantMenuActionItem closeOnClick={false} onClick={() => props.onChange([])}>
          Any status
        </OctantMenuActionItem>
      </OctantMenuSubPopup>
    </OctantMenuSub>
  );
}

/** The same two choices Settings › Sidebar offers for the Project view switcher. */
const PROJECT_VIEW_PRESENTATION_OPTIONS = [
  { id: "dropdown", label: "Dropdown" },
  { id: "inline", label: "Buttons" },
] as const satisfies ReadonlyArray<{
  readonly id: ProjectViewSwitcherPresentation;
  readonly label: string;
}>;

/** A filter's row: its name, and what it is set to in quiet ink. */
function FilterSubTrigger(props: { readonly label: string; readonly value: string }) {
  return (
    <OctantMenuSubTrigger className="[&>svg]:ml-0">
      {props.label} <span className="ml-auto truncate pl-4 text-(--oct-meta)">{props.value}</span>
    </OctantMenuSubTrigger>
  );
}

/** A labelled set of choices inside View options; a pick keeps the menu open. */
function FilterRadioGroup<Id extends string>(props: {
  readonly label: string;
  readonly onValueChange: (value: Id) => void;
  readonly options: ReadonlyArray<{ readonly id: Id; readonly label: string }>;
  readonly value: Id;
}) {
  return (
    <OctantMenuGroup>
      <OctantMenuGroupLabel>{props.label}</OctantMenuGroupLabel>
      <FilterRadioItems {...props} />
    </OctantMenuGroup>
  );
}

function FilterRadioSubmenu<Id extends string>(props: {
  readonly label: string;
  readonly closeOnPick?: boolean;
  readonly onValueChange: (value: Id) => void;
  readonly options: ReadonlyArray<{ readonly id: Id; readonly label: string }>;
  readonly value: Id;
}) {
  return (
    <OctantMenuSub>
      <FilterSubTrigger
        label={props.label}
        value={props.options.find(({ id }) => id === props.value)?.label ?? ""}
      />
      <OctantMenuSubPopup>
        <FilterRadioItems {...props} />
      </OctantMenuSubPopup>
    </OctantMenuSub>
  );
}

function FilterRadioItems<Id extends string>(props: {
  readonly label: string;
  readonly closeOnPick?: boolean;
  readonly onValueChange: (value: Id) => void;
  readonly options: ReadonlyArray<{ readonly id: Id; readonly label: string }>;
  readonly value: Id;
}) {
  return (
    <OctantMenuRadioGroup
      aria-label={props.label}
      onValueChange={(value) => {
        const option = props.options.find(({ id }) => id === value);
        if (option !== undefined) props.onValueChange(option.id);
      }}
      value={props.value}
    >
      {props.options.map((option) => (
        <OctantMenuRadioItem
          closeOnClick={props.closeOnPick === true}
          key={option.id}
          value={option.id}
        >
          {option.label}
        </OctantMenuRadioItem>
      ))}
    </OctantMenuRadioGroup>
  );
}
