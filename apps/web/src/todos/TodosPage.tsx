import { useCallback, useRef, type ReactNode } from "react";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { NotesView, type NotesPageProps } from "./NotesView";
import { TodosView, type TodosPageProps as TodosViewProps } from "./TodosView";

export type TodosPageView = "todos" | "note" | "prompt";

export interface TodosPageProps {
  readonly todos: TodosViewProps;
  readonly notes: NotesPageProps;
  readonly view: TodosPageView;
  readonly onViewChange: (view: TodosPageView) => void;
  /** A new note or prompt was asked for from the command palette. */
  readonly begin: boolean;
  readonly onBegun: () => void;
}

const VIEWS = [
  { value: "todos", label: "To-dos" },
  { value: "note", label: "Notes" },
  { value: "prompt", label: "Prompts" },
] as const;

/** The To-dos destination: the to-dos, and beside them the person's notes and prompts. */
export function TodosPage(props: TodosPageProps & { readonly boards?: TodosViewProps["boards"] }) {
  const { onViewChange, view } = props;
  // Each view draws the bar anew, so the switch it was picked in is gone: the
  // focus goes to the one that stands in its place.
  const picked = useRef(false);
  const stay = (item: HTMLElement | null) => {
    if (item === null || !picked.current) return;
    picked.current = false;
    item.focus();
  };
  const pick = useCallback(
    (value: ReadonlyArray<TodosPageView>) => {
      const [next] = value;
      if (next === undefined) return;
      picked.current = true;
      onViewChange(next);
    },
    [onViewChange],
  );
  const views: ReactNode = (
    <OctantToggleGroup<TodosPageView>
      aria-label="Choose a view"
      className="todos-page-views"
      onValueChange={pick}
      value={[view]}
    >
      {VIEWS.map(({ value, label }) => (
        <OctantToggleGroupItem key={value} value={value} {...(value === view ? { ref: stay } : {})}>
          {label}
        </OctantToggleGroupItem>
      ))}
    </OctantToggleGroup>
  );
  return view === "todos" ? (
    <TodosView
      {...props.todos}
      {...(props.boards === undefined ? {} : { boards: props.boards })}
      views={views}
    />
  ) : (
    <NotesView
      {...props.notes}
      begin={props.begin}
      key={`${props.notes.listKey}:${view}`}
      kind={view}
      onBegun={props.onBegun}
      views={views}
    />
  );
}
