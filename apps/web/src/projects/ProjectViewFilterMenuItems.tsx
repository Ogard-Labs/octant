import { useId } from "react";
import type { CoordinatorFilter } from "../shell/coordinatorFilter";
import type { SidebarThreadStatus } from "@octant/contracts/sidebar-thread-status";
import type { ProjectViewSwitcherPresentation } from "@octant/contracts/shell";
import type { ProjectViewEnvironment, ProjectViewFilters } from "../code/codeProjectViewModel";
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

/** What the items read that the sidebar also holds; handed in, so this module imports none of it. */
export interface ProjectViewFilterKit {
  readonly normalizeFilters: (filters: undefined) => ProjectViewFilters;
  readonly statusOrder: ReadonlyArray<SidebarThreadStatus>;
  readonly statusLabel: Readonly<Record<SidebarThreadStatus, string>>;
  readonly ThreadListViewGroup: (props: {
    readonly arrangement: SidebarThreadArrangement;
    readonly onChange: (arrangement: SidebarThreadArrangement) => void;
  }) => React.ReactNode;
}

const PROJECT_VIEW_LIFECYCLE_OPTIONS = [
  { id: "active", label: "Active" },
  { id: "archived", label: "Archived" },
  { id: "all", label: "All" },
] as const;
const PROJECT_VIEW_GROUPING_OPTIONS = [
  { id: "project", label: "Project" },
  { id: "environment", label: "Computer" },
  { id: "status", label: "Status" },
  { id: "none", label: "None" },
] as const;
// "Status" named three things in this one menu: the list's arrangement, a
// sort and a filter. The sort and the filter say what they do instead.
const PROJECT_VIEW_SORTING_OPTIONS = [
  { id: "recency", label: "Recency" },
  { id: "alphabetical", label: "Alphabetical" },
  { id: "created", label: "Created time" },
  { id: "status", label: "Status order" },
] as const;
const PROJECT_VIEW_ACTIVITY_OPTIONS = [
  { id: "all", label: "Any activity" },
  { id: "today", label: "Today" },
  { id: "3-days", label: "Last 3 days" },
  { id: "7-days", label: "Last 7 days" },
  { id: "14-days", label: "Last 14 days" },
  { id: "30-days", label: "Last 30 days" },
  { id: "custom", label: "Custom range" },
] as const;

/**
 * The Project view filter menu's items, loaded when the menu first opens
 * rather than with the sidebar.
 */
export function ProjectViewFilterMenuItems(props: {
  readonly kit: ProjectViewFilterKit;
  readonly activeCount: number;
  readonly coordinatorFilter?: CoordinatorFilter | undefined;
  readonly environmentOptions: ReadonlyArray<ProjectViewEnvironment>;
  readonly filters: ProjectViewFilters;
  readonly onChange: (filters: ProjectViewFilters) => void;
  readonly onRangeOpen: () => void;
  readonly presentation: ProjectViewSwitcherPresentation;
  readonly onPresentationChange?: (presentation: ProjectViewSwitcherPresentation) => void;
  readonly arrangement?: SidebarThreadArrangement;
  readonly onArrangementChange?: (arrangement: SidebarThreadArrangement) => void;
  readonly onCreateView?: () => void;
  /** Absent where the row beside the menu already offers it. */
  readonly onAddProject?: () => void;
  readonly onCustomizeRows?: () => void;
}) {
  const environmentSelection = props.filters.environmentIds;
  // Grouping arranges the Project tree's Projects; the other arrangements list
  // threads, not Projects, and leave it unused.
  const groupingApplies = props.arrangement === undefined || props.arrangement === "projects";
  const groupById = useId();
  function update(change: Partial<ProjectViewFilters>): void {
    props.onChange({ ...props.filters, ...change });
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
    <OctantMenuPortal>
      <OctantMenuPositioner align="end" className="outline-none window-no-drag" side="bottom">
        <OctantMenuPopup aria-label="Project view filters" className="min-w-[14rem]">
          {props.arrangement === undefined || props.onArrangementChange === undefined ? null : (
            <>
              <props.kit.ThreadListViewGroup
                arrangement={props.arrangement}
                onChange={props.onArrangementChange}
              />
              <OctantMenuSeparator />
            </>
          )}
          <OctantMenuGroup>
            <OctantMenuGroupLabel>Filters</OctantMenuGroupLabel>
            {props.coordinatorFilter && (
              <OctantMenuCheckboxItem
                checked={props.coordinatorFilter.active}
                onCheckedChange={props.coordinatorFilter.onChange}
              >
                {/* Said as what the tick does: a bare "Coordinators" with no
                    tick read as neither on nor off. */}
                Only coordinators
              </OctantMenuCheckboxItem>
            )}
            <FilterRadioSubmenu
              label="Projects"
              onValueChange={(value) => {
                const option = PROJECT_VIEW_LIFECYCLE_OPTIONS.find(
                  (candidate) => candidate.id === value,
                );
                if (option !== undefined) update({ lifecycle: option.id });
              }}
              options={PROJECT_VIEW_LIFECYCLE_OPTIONS}
              value={props.filters.lifecycle}
            />
            <OctantMenuSub>
              <OctantMenuSubTrigger>Computer</OctantMenuSubTrigger>
              <OctantMenuSubPopup>
                <OctantMenuCheckboxItem
                  checked={environmentSelection.length === 0}
                  onCheckedChange={(checked) => {
                    if (checked) update({ environmentIds: [] });
                  }}
                >
                  All computers
                </OctantMenuCheckboxItem>
                {props.environmentOptions.map((option) => (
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
            <ProjectViewStatusMenu
              kit={props.kit}
              onChange={(statuses) => update({ statuses })}
              statuses={props.filters.statuses}
            />
            <OctantMenuSub>
              <OctantMenuSubTrigger>Activity</OctantMenuSubTrigger>
              <OctantMenuSubPopup>
                <OctantMenuRadioGroup
                  onValueChange={(value) => {
                    const option = PROJECT_VIEW_ACTIVITY_OPTIONS.find(
                      (candidate) => candidate.id === value,
                    );
                    if (option !== undefined) update({ activity: option.id });
                  }}
                  value={props.filters.activity}
                >
                  {PROJECT_VIEW_ACTIVITY_OPTIONS.map((option) => (
                    <OctantMenuRadioItem
                      closeOnClick
                      key={option.id}
                      value={option.id}
                      onClick={() => {
                        if (option.id === "custom") props.onRangeOpen();
                      }}
                    >
                      {option.label}
                    </OctantMenuRadioItem>
                  ))}
                </OctantMenuRadioGroup>
              </OctantMenuSubPopup>
            </OctantMenuSub>
            <OctantMenuCheckboxItem
              checked={props.filters.showEmptyProjects}
              onCheckedChange={(checked) => update({ showEmptyProjects: checked })}
            >
              Show empty Projects
            </OctantMenuCheckboxItem>
          </OctantMenuGroup>
          {/* How the list is laid out, set once and seldom changed, waits one
              level down: in the open menu it made thirteen rows in five groups,
              too long to read at a glance. */}
          <OctantMenuSeparator />
          <OctantMenuSub>
            <OctantMenuSubTrigger>View options</OctantMenuSubTrigger>
            <OctantMenuSubPopup>
              {groupingApplies ? (
                <FilterRadioGroup
                  label="Group by"
                  onValueChange={(value) => {
                    const option = PROJECT_VIEW_GROUPING_OPTIONS.find(
                      (candidate) => candidate.id === value,
                    );
                    if (option !== undefined) update({ grouping: option.id });
                  }}
                  options={PROJECT_VIEW_GROUPING_OPTIONS}
                  value={props.filters.grouping}
                />
              ) : (
                // Only the Project tree groups its Projects. Shown as the
                // list, a checked "Project" said one thing about it while Show
                // threads as said another.
                <OctantMenuActionItem
                  aria-describedby={`${groupById}-reason`}
                  aria-labelledby={`${groupById}-label`}
                  disabled
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span id={`${groupById}-label`}>Group by</span>
                    <span
                      className="oct-menu-detail whitespace-normal leading-snug"
                      id={`${groupById}-reason`}
                    >
                      Only for the Project tree
                    </span>
                  </span>
                </OctantMenuActionItem>
              )}
              <OctantMenuSeparator />
              <FilterRadioGroup
                label="Sort by"
                onValueChange={(value) => {
                  const option = PROJECT_VIEW_SORTING_OPTIONS.find(
                    (candidate) => candidate.id === value,
                  );
                  if (option !== undefined) update({ sorting: option.id });
                }}
                options={PROJECT_VIEW_SORTING_OPTIONS}
                value={props.filters.sorting}
              />
              {props.onPresentationChange === undefined ? null : (
                <>
                  <OctantMenuSeparator />
                  <FilterRadioGroup
                    label="Show views as"
                    onValueChange={(value) => {
                      const option = PROJECT_VIEW_PRESENTATION_OPTIONS.find(
                        (candidate) => candidate.id === value,
                      );
                      if (option !== undefined) props.onPresentationChange?.(option.id);
                    }}
                    options={PROJECT_VIEW_PRESENTATION_OPTIONS}
                    value={props.presentation}
                  />
                </>
              )}
              {props.onCustomizeRows === undefined ? null : (
                <>
                  <OctantMenuSeparator />
                  <OctantMenuActionItem onClick={props.onCustomizeRows}>
                    Customize thread rows…
                  </OctantMenuActionItem>
                </>
              )}
            </OctantMenuSubPopup>
          </OctantMenuSub>
          {props.onCreateView === undefined ? null : (
            <OctantMenuActionItem onClick={props.onCreateView}>New view</OctantMenuActionItem>
          )}
          {props.onAddProject === undefined ? null : (
            <OctantMenuActionItem onClick={props.onAddProject}>Add Project</OctantMenuActionItem>
          )}
          {props.activeCount === 0 ? null : (
            <>
              <OctantMenuSeparator />
              <OctantMenuActionItem
                onClick={() => {
                  props.coordinatorFilter?.onChange(false);
                  props.onChange(props.kit.normalizeFilters(undefined));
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

/**
 * Which thread statuses a saved view lists.
 *
 * Nothing ticked means no constraint rather than nothing shown, the same way
 * this menu's Computer filter reads, so a reader who opens the submenu and
 * closes it again has not quietly emptied their sidebar. "Any status" is the
 * way back to that state without unticking each word.
 */
function ProjectViewStatusMenu(props: {
  readonly kit: ProjectViewFilterKit;
  readonly onChange: (statuses: ReadonlyArray<SidebarThreadStatus>) => void;
  readonly statuses: ReadonlyArray<SidebarThreadStatus> | undefined;
}) {
  const selected = props.statuses ?? [];
  return (
    <OctantMenuSub>
      <OctantMenuSubTrigger>Show threads that are…</OctantMenuSubTrigger>
      <OctantMenuSubPopup>
        <OctantMenuGroup aria-label="Show threads that are">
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

/** A labelled set of choices inside View options; a pick keeps the menu open. */
function FilterRadioGroup(props: {
  readonly label: string;
  readonly onValueChange: (value: string) => void;
  readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly value: string;
}) {
  return (
    <OctantMenuGroup>
      <OctantMenuGroupLabel>{props.label}</OctantMenuGroupLabel>
      <OctantMenuRadioGroup
        aria-label={props.label}
        onValueChange={(value) => {
          if (typeof value === "string") props.onValueChange(value);
        }}
        value={props.value}
      >
        {props.options.map((option) => (
          <OctantMenuRadioItem closeOnClick={false} key={option.id} value={option.id}>
            {option.label}
          </OctantMenuRadioItem>
        ))}
      </OctantMenuRadioGroup>
    </OctantMenuGroup>
  );
}

function FilterRadioSubmenu(props: {
  readonly label: string;
  readonly onValueChange: (value: string) => void;
  readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly value: string;
}) {
  return (
    <OctantMenuSub>
      <OctantMenuSubTrigger>{props.label}</OctantMenuSubTrigger>
      <OctantMenuSubPopup>
        <OctantMenuRadioGroup
          onValueChange={(value) => {
            if (typeof value === "string") props.onValueChange(value);
          }}
          value={props.value}
        >
          {props.options.map((option) => (
            <OctantMenuRadioItem closeOnClick={false} key={option.id} value={option.id}>
              {option.label}
            </OctantMenuRadioItem>
          ))}
        </OctantMenuRadioGroup>
      </OctantMenuSubPopup>
    </OctantMenuSub>
  );
}
