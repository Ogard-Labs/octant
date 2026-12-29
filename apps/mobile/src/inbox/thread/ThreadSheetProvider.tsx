import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { ModelSearch } from "../../ui/ModelPickerSheet";
import type { ModelDraft } from "./useThreadModelPicker";
import type { FolderlessModelChoice } from "./useFolderlessThread";

type OpenSheet =
  | {
      readonly kind: "folderless";
      readonly choice: FolderlessModelChoice | undefined;
      readonly search: RefObject<ModelSearch | undefined>;
    }
  | {
      readonly kind: "model";
      readonly draft: ModelDraft;
      readonly search: RefObject<ModelSearch | undefined>;
    }
  | { readonly kind: "attach" | "details" | "level" };

interface OpenThreadSheet {
  readonly thread: string;
  readonly session: string;
  readonly transport: MobileRemoteTransport;
  readonly sheet: OpenSheet;
}

interface Layout {
  readonly wide: boolean;
  readonly incoming: RefObject<OpenThreadSheet | undefined>;
  readonly open: RefObject<OpenThreadSheet | undefined>;
}
const SheetContext = createContext<Layout | undefined>(undefined);

/**
 * Each navigation tree owns its slot. Only a layout change takes a copy before
 * the old screens unmount. Back, a dismissed sheet and a new app session leave
 * nothing to restore, even if the person later opens the very same thread.
 */
export function ThreadSheetProvider(props: {
  readonly wide: boolean;
  readonly children: ReactNode;
}) {
  const [layout, setLayout] = useState<Layout>(() => ({
    wide: props.wide,
    incoming: { current: undefined },
    open: { current: undefined },
  }));
  if (layout.wide !== props.wide) {
    setLayout({
      wide: props.wide,
      incoming: { current: layout.open.current },
      open: { current: undefined },
    });
  }
  return <SheetContext.Provider value={layout}>{props.children}</SheetContext.Provider>;
}

/** Keep the draft inert until the new screen has checked its own live reads. */
export function useThreadSheet(input: {
  readonly thread: string;
  readonly session: string | undefined;
  readonly transport: MobileRemoteTransport | undefined;
  readonly active: boolean;
  readonly open: OpenSheet | undefined;
  readonly restore: (sheet: OpenSheet) => "pending" | void;
}) {
  const layout = useContext(SheetContext);
  const [carried, setCarried] = useState(() => {
    // The previous tablet stage can mount first, before navigation takes
    // the phone's page. It must not consume another thread's sheet.
    const incoming = layout?.incoming.current;
    return incoming?.thread === input.thread ? incoming : undefined;
  });
  useEffect(() => {
    if (!layout) return;
    const { thread, session, transport, active, open } = input;
    let next: OpenThreadSheet | undefined;
    if (carried) {
      if (layout.incoming.current === carried) layout.incoming.current = undefined;
      const same = active && !open && transport === carried.transport && thread === carried.thread;
      if (
        same &&
        (session === undefined ||
          (session === carried.session && input.restore(carried.sheet) === "pending"))
      ) {
        next = carried;
      } else {
        setCarried(undefined);
      }
    }
    if (active && transport && session && open) next = { thread, session, transport, sheet: open };
    if (!next) return;
    layout.open.current = next;
    return () => {
      if (layout.open.current === next) layout.open.current = undefined;
    };
  });
}
