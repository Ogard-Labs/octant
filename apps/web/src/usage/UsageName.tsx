import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { USAGE_ERASED_THREADS_KEY } from "@octant/contracts";
import { THREAD_SCOPE_LABEL } from "../shell/threadScopeLabels";
import { createContext, useContext, type ReactNode } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";

const UsageNames = createContext<ReadonlyMap<string, string>>(new Map());
const FilterableUsageNames = createContext<ReadonlyMap<string, string> | undefined>(undefined);

/** Keep the query bound to the actual model when its label contains a price. */
export function useUsageModelFilter(modelId: string = "") {
  const display = useSettingsDisplay();
  const value = display.label(modelId);
  return { value, readOnly: value !== modelId };
}

/** The names a filter may offer, keyed as UsageName reads them. */
export function useFilterableUsageNames(): ReadonlyMap<string, string> {
  const names = useContext(UsageNames);
  return useContext(FilterableUsageNames) ?? names;
}

export function UsageNamesProvider(props: {
  readonly names: ReadonlyMap<string, string>;
  /** The names whose usage this window may read; absent where it may read them all. */
  readonly filterable?: ReadonlyMap<string, string>;
  readonly children: ReactNode;
}) {
  return (
    <UsageNames.Provider value={props.names}>
      <FilterableUsageNames.Provider value={props.filterable}>
        {props.children}
      </FilterableUsageNames.Provider>
    </UsageNames.Provider>
  );
}

const KIND_LABELS: Readonly<Record<string, string>> = {
  provider: "Provider",
  "thread.text": THREAD_SCOPE_LABEL[THREAD_ROUTE.text],
  "thread.folder": THREAD_SCOPE_LABEL[THREAD_ROUTE.folder],
  "thread.checkout": THREAD_SCOPE_LABEL[THREAD_ROUTE.checkout],
  "image-job": "Image job",
  project: "Project",
  "code-project": "Project",
  host: "Computer",
  thread: "Thread",
  "chat-turn": "Turn outside a Project",
  "work-turn": "Turn in a folder",
  "code-turn": "Turn in a Project",
  "code-provider-turn": "Turn by a provider's agent",
  "agent-run-turn": "Turn by an agent",
};

/** What a usage subject is, in words, including older conversations. */
export function usageKindLabel(kind: string): string {
  const known = KIND_LABELS[kind];
  if (known !== undefined) return known;
  const words = kind.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Resolve only already-loaded identities; opening Usage never fetches task
 * content. Usage from a purged thread has no identity to name, so it reads as
 * erased threads rather than as a broken reference.
 */
export function UsageName(props: { readonly kind: string; readonly id: string | null }) {
  const names = useContext(UsageNames);
  const display = useSettingsDisplay();
  if (props.id === null || (props.kind === "thread" && props.id === USAGE_ERASED_THREADS_KEY)) {
    return <span title={ERASED_THREADS_TITLE}>Erased threads</span>;
  }
  // Spend a checkout Project made without a thread is named by the Project.
  const key = props.kind === "thread" ? props.id : `${props.kind}/${props.id}`;
  const known = names.get(key.replace(/^code-project\//, "project/"));
  const id = display.label(props.id);
  const fallback =
    id.length > 24 ? `${KIND_LABELS[props.kind] ?? "Item"} · ${id.slice(0, 8)}…` : id;
  // The tooltip holds the whole name, where a table cuts it to one line, over
  // the id it stands for.
  return (
    <span title={known === undefined ? id : display.label(`${known}\n${props.id}`)}>
      {known === undefined ? fallback : display.label(known)}
    </span>
  );
}

const ERASED_THREADS_TITLE =
  "These threads were deleted. Their tokens stay in the totals; their names do not.";
