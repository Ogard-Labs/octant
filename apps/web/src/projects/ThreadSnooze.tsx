import { createContext, lazy, Suspense, useContext, useState, type ReactNode } from "react";
import type { CodeCheckChoice } from "../checkout/checkoutThreadCommands";
import { LazyPartBoundary } from "../shell/windowNotice";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";

const SnoozeDialog = lazy(() =>
  import("./ThreadSnoozeDialog").then((module) => ({ default: module.SnoozeDialog })),
);

export interface SnoozeCheckChoices {
  readonly threadId: string;
  readonly load: (threadId: string) => Promise<readonly CodeCheckChoice[]>;
  readonly choose: (threadId: string, choice: CodeCheckChoice) => void;
}
export interface SnoozeTarget {
  readonly title: string;
  readonly onSnooze: (until: string) => void;
  readonly checkChoices?: SnoozeCheckChoices | undefined;
}
export interface SnoozeRequest extends SnoozeTarget {
  readonly choosePreset?: boolean;
}
const ActiveSnoozeContext = createContext<SnoozeRequest | undefined>(undefined);
const SnoozeDialogContext = createContext<
  ((request: SnoozeRequest | undefined) => void) | undefined
>(undefined);

export function useSnoozeDialog() {
  return useContext(SnoozeDialogContext);
}

// Keep the target alive after the menu or palette closes. A batch is collected
// only when the person actually chooses a time for the captured selection.
export function ThreadSnoozeProvider({ children }: { readonly children: ReactNode }) {
  const [request, open] = useState<SnoozeRequest>();

  return (
    <SnoozeDialogContext.Provider value={open}>
      <ActiveSnoozeContext.Provider value={request}>{children}</ActiveSnoozeContext.Provider>
    </SnoozeDialogContext.Provider>
  );
}

// Only the host observes a pending choice. The sidebar and command registry
// keep a stable opener when the focused menu unmounts.
export function ThreadSnoozeHost() {
  const request = useContext(ActiveSnoozeContext);
  const open = useSnoozeDialog();
  return (
    <OctantDialogPresence>
      {request === undefined ? null : (
        <LazyPartBoundary what="snooze choices">
          <Suspense fallback={null}>
            <SnoozeDialog request={request} onClose={() => open?.(undefined)} />
          </Suspense>
        </LazyPartBoundary>
      )}
    </OctantDialogPresence>
  );
}
