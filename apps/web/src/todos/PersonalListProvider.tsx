import type { ComponentProps } from "react";
import { SavedNotesProvider } from "./SavedNotesProvider";
import { TodoListHostSettingsContext } from "./todoListHostSettingsContext";

/** The person's own lists in this window: which computer keeps them, and the notes and prompts. */
export function PersonalListProvider(
  props: ComponentProps<typeof SavedNotesProvider> & {
    readonly settings: ComponentProps<typeof TodoListHostSettingsContext.Provider>["value"];
  },
) {
  const { settings, ...notes } = props;
  return (
    <TodoListHostSettingsContext.Provider value={settings}>
      <SavedNotesProvider {...notes} />
    </TodoListHostSettingsContext.Provider>
  );
}
