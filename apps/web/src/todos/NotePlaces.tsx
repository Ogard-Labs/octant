import {
  TODO_MAX_PROJECTS,
  TODO_MAX_TAGS,
  TODO_TAG_MAX_CHARACTERS,
  type TodoProjectLink,
} from "@octant/contracts/todos";
import type { StableHostId } from "@octant/contracts/remote-access";
import { useId, useState } from "react";
import { ProjectMark } from "../projects/ProjectMark";
import {
  OctantListbox,
  OctantListboxInput,
  OctantListboxOption,
  useOctantListbox,
} from "../ui/base/OctantListbox";
import {
  OctantMenuCheckboxItem,
  OctantMenuGroup,
  OctantMenuGroupLabel,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { OctantPopover } from "../ui/base/OctantPopover";
import { Check, Hash, Plus } from "../ui/icons";
import {
  projectKey,
  projectLabel,
  type TodoProjectChoice,
  type TodoProjectSource,
} from "./todoListModel";

/** Where one belongs, in its quiet line: the Projects by mark and name, changed from their own menu. */
export function NoteProjects(props: {
  readonly links: ReadonlyArray<TodoProjectLink>;
  readonly choices: ReadonlyArray<TodoProjectChoice>;
  readonly projects: ReadonlyArray<TodoProjectSource>;
  readonly hostId: StableHostId;
  /** Absent where it cannot be changed: the names stand as words. */
  readonly onChange?: ((links: ReadonlyArray<TodoProjectLink>) => void) | undefined;
}) {
  const { links, onChange } = props;
  const chosen = new Set(links.map(projectKey));
  const names = links.map((link) => (
    <span className="note-places__project" key={projectKey(link)}>
      <ProjectMark name={link.name} projectId={String(link.projectId)} />
      <span>{projectLabel(link, props.hostId, props.projects)}</span>
    </span>
  ));
  if (onChange === undefined)
    return links.length === 0 ? null : <span className="note-places__set">{names}</span>;
  // A link this window does not offer (another computer's, or a Project since
  // removed) is listed too, so it can be taken away.
  const offered = [
    ...props.choices.map((choice) => choice.link),
    ...links.filter(
      (link) => !props.choices.some((choice) => projectKey(choice.link) === projectKey(link)),
    ),
  ];
  if (offered.length === 0) return null;
  return (
    <OctantMenuRoot>
      <OctantMenuTrigger
        aria-label={
          links.length === 0
            ? "Add Project"
            : `Projects: ${links.map((link) => link.name).join(", ")}`
        }
        className="note-places__set"
      >
        {links.length === 0 ? (
          <span className="note-places__add">
            <Plus aria-hidden="true" size={16} />
            Add Project
          </span>
        ) : (
          names
        )}
      </OctantMenuTrigger>
      <OctantMenuPortal>
        <OctantMenuPositioner align="start" className="outline-none window-no-drag">
          <OctantMenuPopup aria-label="Projects" className="min-w-[14rem]">
            <OctantMenuGroup>
              <OctantMenuGroupLabel>Projects</OctantMenuGroupLabel>
              {offered.map((link) => {
                const key = projectKey(link);
                const name = projectLabel(link, props.hostId, props.projects);
                return (
                  <OctantMenuCheckboxItem
                    checked={chosen.has(key)}
                    closeOnClick={false}
                    disabled={!chosen.has(key) && links.length >= TODO_MAX_PROJECTS}
                    key={key}
                    label={name}
                    onCheckedChange={(on) =>
                      onChange(
                        on ? [...links, link] : links.filter((each) => projectKey(each) !== key),
                      )
                    }
                  >
                    {name}
                  </OctantMenuCheckboxItem>
                );
              })}
            </OctantMenuGroup>
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}

/** Its tags, in the same line: pick one the list already has, or write a new one. */
export function NoteTags(props: {
  readonly tags: ReadonlyArray<string>;
  /** Every tag the person's notes and prompts have. */
  readonly known: ReadonlyArray<string>;
  readonly onChange?: ((tags: ReadonlyArray<string>) => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const { tags, onChange } = props;
  // It does not open again by itself once they can be changed again.
  if (open && onChange === undefined) setOpen(false);
  const words = tags.map((tag) => <span className="note-places__tag" key={tag}>{`#${tag}`}</span>);
  if (onChange === undefined)
    return tags.length === 0 ? null : <span className="note-places__set">{words}</span>;
  return (
    <OctantPopover
      className="note-tags"
      onOpenChange={setOpen}
      open={open}
      title="Tags"
      trigger={
        tags.length === 0 ? (
          <span className="note-places__add">
            <Hash aria-hidden="true" size={16} />
            Add tag
          </span>
        ) : (
          words
        )
      }
      triggerClassName="note-places__set"
      triggerLabel={tags.length === 0 ? "Add tag" : `Tags: ${tags.join(", ")}`}
    >
      <TagPicker known={props.known} onChange={onChange} tags={tags} />
    </OctantPopover>
  );
}

function TagPicker(props: {
  readonly tags: ReadonlyArray<string>;
  readonly known: ReadonlyArray<string>;
  readonly onChange: (tags: ReadonlyArray<string>) => void;
}) {
  const { tags } = props;
  const [query, setQuery] = useState("");
  const listId = useId();
  const typed = query.trim().replace(/^#/, "").trim();
  const wanted = typed.toLocaleLowerCase();
  // Fixed while the menu is open, so a row stays where it was picked.
  const [first] = useState(tags);
  const all = [...new Set([...first, ...tags, ...props.known])];
  const found = all.filter((tag) => tag.toLocaleLowerCase().includes(wanted));
  const fresh = typed !== "" && !all.includes(typed) ? typed : undefined;
  const options = fresh === undefined ? found : [...found, fresh];
  const full = tags.length >= TODO_MAX_TAGS;
  const pick = (tag: string) => {
    if (tags.includes(tag)) props.onChange(tags.filter((each) => each !== tag));
    else if (!full) props.onChange([...tags, tag]);
    setQuery("");
  };
  const list = useOctantListbox({
    allowHomeEnd: false,
    count: options.length,
    isIndexDisabled: (index) => full && !tags.includes(options[index] ?? ""),
    onActivate: (index) => {
      const tag = options[index];
      if (tag !== undefined) pick(tag);
    },
  });
  const optionId = (index: number) => `${listId}-${String(index)}`;
  return (
    <>
      <OctantListboxInput
        activeDescendantId={list.activeIndex < 0 ? undefined : optionId(list.activeIndex)}
        aria-label="Find or add a tag"
        controlsId={options.length === 0 ? undefined : listId}
        expanded={options.length > 0}
        maxLength={TODO_TAG_MAX_CHARACTERS}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          list.setActiveIndex(0);
        }}
        onKeyDown={(event) => {
          list.handleKeyDown(event);
        }}
        placeholder="Find or add a tag"
        value={query}
      />
      {options.length === 0 ? null : (
        <OctantListbox
          aria-label="Tags"
          aria-multiselectable
          className="note-tags__list"
          id={listId}
        >
          {options.map((tag, index) => (
            <OctantListboxOption
              active={index === list.activeIndex}
              as="div"
              className="oct-menu-option note-tags__option"
              disabled={full && !tags.includes(tag)}
              id={optionId(index)}
              key={tag}
              onClick={() => {
                if (!full || tags.includes(tag)) pick(tag);
              }}
              // Focus stays in the field, so the next tag can be typed.
              onMouseDown={(event) => event.preventDefault()}
              selected={tags.includes(tag)}
            >
              <span className="note-tags__check">
                {tags.includes(tag) ? <Check aria-hidden="true" size={16} /> : null}
              </span>
              <span className="note-tags__name">{tag === fresh ? `Add “${tag}”` : tag}</span>
            </OctantListboxOption>
          ))}
        </OctantListbox>
      )}
    </>
  );
}
