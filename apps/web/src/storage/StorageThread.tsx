import type { StorageLink } from "@octant/contracts/storage";
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { scheduleVisibleTimeout } from "../polling/documentVisibility";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { StorageHostContext, StorageObservation } from "./storageHost";
import type { StorageTarget } from "./StoragePicker";

const StorageFiles = lazy(async () => ({ default: (await import("./StorageFiles")).StorageFiles }));
const StoragePicker = lazy(async () => ({
  default: (await import("./StoragePicker")).StoragePicker,
}));

interface StorageThread {
  readonly threadId: string;
  readonly links: ReadonlyArray<StorageLink>;
  readonly open: (id?: string) => void;
}
export const StorageThreadContext = createContext<StorageThread | undefined>(undefined);
export function StorageThreadProvider(props: {
  readonly threadId: string | undefined;
  readonly model?: string | undefined;
  readonly provider?: string | undefined;
  readonly onTurn: (turnId: string) => void;
  readonly children: ReactNode;
}) {
  const host = useContext(StorageHostContext);
  const { threadId, model, provider } = props;
  const scope = JSON.stringify([threadId, model, provider]);
  const [reading, setReading] = useState<{
    readonly scope: string;
    readonly links: ReadonlyArray<StorageLink>;
  }>();
  const [dialog, setDialog] = useState<{
    readonly scope: string;
    readonly linkId?: string | undefined;
  }>();
  useEffect(() => {
    if (!threadId || !host) return;
    let cancelRefresh: (() => void) | undefined;
    let previous: string | undefined;
    let controller: AbortController | undefined;
    const read = () => {
      cancelRefresh?.();
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      void host.request({ kind: "state", threadId }, signal).then((result) => {
        if (signal.aborted) return;
        if (result.outcome !== "state" || result.links.some((link) => link.threadId !== threadId)) {
          setReading(undefined);
          setDialog(undefined);
          previous = undefined;
          return;
        }
        // Read only local link state, and only while this thread is visible.
        // Re-arm after completion so a slow read cannot queue another request.
        if (result.links.length) cancelRefresh = scheduleVisibleTimeout(read, 5000);
        const version = JSON.stringify(result);
        if (previous === version) return;
        setReading({ scope, links: result.links });
        if (previous !== undefined)
          host.changes.dispatchEvent(new StorageObservation(threadId, result));
        previous = version;
      });
    };
    const invalidate = () => {
      previous = undefined;
      setDialog(undefined);
      setReading(undefined);
      read();
    };
    read();
    host.changes.addEventListener(threadId, read);
    host.changes.addEventListener("profiles", invalidate);
    window.addEventListener("focus", read);
    return () => {
      cancelRefresh?.();
      controller?.abort();
      host.changes.removeEventListener(threadId, read);
      host.changes.removeEventListener("profiles", invalidate);
      window.removeEventListener("focus", read);
    };
  }, [threadId, host, scope]);
  useEffect(() => {
    setDialog(undefined);
    setReading(undefined);
  }, [scope, host]);
  const value =
    host && threadId
      ? {
          threadId,
          links: reading?.scope === scope ? reading.links : [],
          open: (linkId?: string) => setDialog({ scope, linkId }),
        }
      : undefined;
  return (
    <StorageThreadContext value={value}>
      {props.children}
      <Suspense fallback={null}>
        <OctantDialogPresence>
          {value && dialog && dialog.scope === scope ? (
            <StorageFiles
              key={scope}
              threadId={value.threadId}
              linkId={dialog.linkId}
              onClose={() => setDialog(undefined)}
              onTurn={props.onTurn}
            />
          ) : null}
        </OctantDialogPresence>
      </Suspense>
    </StorageThreadContext>
  );
}

export function useStorageActions(target: StorageTarget | undefined) {
  const host = useContext(StorageHostContext);
  const thread = useContext(StorageThreadContext);
  const [picked, setPicked] = useState<StorageTarget>();
  const enabled =
    !!host &&
    !!target &&
    !target.remote &&
    (!target.threadId || thread?.threadId === target.threadId);
  const matches =
    enabled &&
    picked &&
    target.threadId === picked.threadId &&
    target.provider === picked.provider &&
    target.model === picked.model &&
    target.createsScratchProject === picked.createsScratchProject &&
    target.projectId === picked.projectId;
  useEffect(() => {
    if (!matches) setPicked(undefined);
  }, [matches]);
  return {
    enabled,
    thread: enabled && target?.threadId ? thread : undefined,
    pick: () => setPicked(target),
    picker: (onAttach?: (file: File) => void) => (
      <Suspense fallback={null}>
        <OctantDialogPresence>
          {matches ? (
            <StoragePicker {...picked} onAttach={onAttach} onClose={() => setPicked(undefined)} />
          ) : null}
        </OctantDialogPresence>
      </Suspense>
    ),
  };
}

export function StorageFileTools(props: { readonly threadId: string }) {
  const { thread, pick, picker } = useStorageActions({ threadId: props.threadId });
  if (!thread) return null;
  return (
    <div className="storage-actions">
      <OctantButton variant="ghost" onClick={pick}>
        Open from storage
      </OctantButton>
      <OctantButton variant="ghost" onClick={() => thread.open()}>
        Changed in this thread
      </OctantButton>
      {picker()}
    </div>
  );
}

export function LinkedAttachment(props: {
  readonly threadId: string;
  readonly attachmentId: string;
}) {
  const thread = useContext(StorageThreadContext);
  if (!thread || thread.threadId !== props.threadId) return null;
  const link = thread.links.find((l) => l.attachmentId === props.attachmentId);
  return link ? (
    <OctantButton type="button" variant="ghost" size="sm" onClick={() => thread.open(link.linkId)}>
      {link.status === "unconfirmed"
        ? "Check result"
        : link.status === "conflict"
          ? "Original changed"
          : link.needsReview
            ? "Review current version"
            : link.proposal
              ? "Review change"
              : link.status === "saved-locally"
                ? "Saved locally"
                : link.status === "saved-to-provider"
                  ? "Saved to provider"
                  : "Linked original"}
    </OctantButton>
  ) : null;
}
