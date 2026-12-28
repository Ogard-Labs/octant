import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import type { MobileInboxRow } from "@octant/client-runtime";
import { MOBILE_COPY } from "../copy";
import type { GoToAction } from "../navigation/goToHits";

interface ThreadSearch {
  readonly hostId: string;
  readonly threadId: string;
  readonly mode: MobileInboxRow["mode"];
  readonly actions: ReadonlyArray<GoToAction>;
}

const Current = createContext<ThreadSearch | undefined>(undefined);
const Publish = createContext<Dispatch<SetStateAction<ThreadSearch | undefined>> | undefined>(
  undefined,
);

export function ThreadSearchProvider({ children }: { readonly children: ReactNode }) {
  const [current, publish] = useState<ThreadSearch>();
  return (
    <Publish.Provider value={publish}>
      <Current.Provider value={current}>{children}</Current.Provider>
    </Publish.Provider>
  );
}

/** A focus filter must not offer a tool for a thread outside that filter. */
export function useThreadSearchActions(
  rows: ReadonlyArray<MobileInboxRow>,
  restricted: boolean,
): ReadonlyArray<GoToAction> {
  const current = useContext(Current);
  if (
    !current ||
    (restricted &&
      !rows.some(
        (row) =>
          row.hostId === current.hostId &&
          row.mode === current.mode &&
          row.threadId === current.threadId,
      ))
  )
    return [];
  return current.actions;
}

/** The main visible thread publishes only actions its own menus can open. */
export function usePublishThreadSearch(input: {
  readonly identity: string | undefined;
  readonly row: MobileInboxRow | undefined;
  readonly changes: boolean;
  readonly files: boolean;
  readonly actions: boolean;
  readonly openPane: (pane: "review" | "files") => void;
  readonly openActions: () => void;
}) {
  const publish = useContext(Publish);
  const { identity, row, changes, files, actions } = input;
  const hostId = row?.hostId;
  const threadId = row?.threadId;
  const mode = row?.mode;
  // Transcript updates may change handlers, never the list of actions.
  const latest = useRef(input);
  useLayoutEffect(() => {
    latest.current = input;
  });
  useLayoutEffect(() => {
    if (!publish || !identity || !hostId || !threadId || !mode || !(changes || files || actions))
      return;
    let active = true;
    const available: GoToAction[] = [];
    if (files)
      available.push({
        id: "thread-files",
        label: MOBILE_COPY.threadFiles,
        icon: "folder-outline",
        onPress: () => {
          if (active) latest.current.openPane("files");
        },
      });
    if (changes)
      available.push({
        id: "thread-changes",
        label: MOBILE_COPY.threadChanges,
        icon: "git-branch-outline",
        onPress: () => {
          if (active) latest.current.openPane("review");
        },
      });
    if (actions)
      available.push({
        id: "thread-actions",
        label: MOBILE_COPY.projectActionsTitle,
        icon: "play-outline",
        onPress: () => {
          if (active) latest.current.openActions();
        },
      });
    const registration = { hostId, threadId, mode, actions: available };
    publish(registration);
    return () => {
      active = false;
      publish((current) => (current === registration ? undefined : current));
    };
  }, [publish, identity, hostId, threadId, mode, changes, files, actions]);
}
