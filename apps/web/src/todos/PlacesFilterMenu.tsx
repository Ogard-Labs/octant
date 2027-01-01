import type { ReactNode } from "react";
import { FilterMenu } from "../surface/FilterMenu";
import {
  OctantMenuCheckboxItem,
  OctantMenuGroup,
  OctantMenuGroupLabel,
  OctantMenuSeparator,
} from "../ui/base/OctantMenu";
import { NO_PROJECT, projectKey, type TodoFilter, type TodoProjectChoice } from "./todoListModel";

type Places = Pick<TodoFilter, "projects" | "tags">;

function toggled(set: ReadonlySet<string>, value: string, on: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (on) next.add(value);
  else next.delete(value);
  return next;
}

/** The page's one Filter: by Project and tag in every view, then what the view adds. */
export function PlacesFilterMenu(props: {
  readonly filter: Places;
  readonly choices: ReadonlyArray<TodoProjectChoice>;
  readonly tags: ReadonlyArray<string>;
  /** How many of the view's own choices are on. */
  readonly count?: number;
  readonly onChange: (filter: Places) => void;
  readonly onReset: () => void;
  readonly children?: ReactNode;
}) {
  const { projects, tags } = props.filter;
  const projectItem = (key: string, name: string) => (
    <OctantMenuCheckboxItem
      checked={projects.has(key)}
      closeOnClick={false}
      key={key}
      label={name}
      onCheckedChange={(on) => props.onChange({ projects: toggled(projects, key, on), tags })}
    >
      {name}
    </OctantMenuCheckboxItem>
  );
  return (
    <FilterMenu count={projects.size + tags.size + (props.count ?? 0)} onReset={props.onReset}>
      <OctantMenuGroup>
        <OctantMenuGroupLabel>Project</OctantMenuGroupLabel>
        {props.choices.map(({ link }) => projectItem(projectKey(link), link.name))}
        {projectItem(NO_PROJECT, "No Project")}
      </OctantMenuGroup>
      {props.tags.length === 0 ? null : (
        <>
          <OctantMenuSeparator />
          <OctantMenuGroup>
            <OctantMenuGroupLabel>Tag</OctantMenuGroupLabel>
            {props.tags.map((tag) => (
              <OctantMenuCheckboxItem
                checked={tags.has(tag)}
                closeOnClick={false}
                key={tag}
                label={tag}
                onCheckedChange={(on) => props.onChange({ projects, tags: toggled(tags, tag, on) })}
              >
                {tag}
              </OctantMenuCheckboxItem>
            ))}
          </OctantMenuGroup>
        </>
      )}
      {props.children}
    </FilterMenu>
  );
}
