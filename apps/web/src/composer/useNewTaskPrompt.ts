import { overviewDraftScope, welcomeDraftScope } from "./threadDraftScopes";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { composerTextReplaced } from "@octant/client-runtime/typed-composer-text";
import {
  decodeMentionableThreadId,
  type GithubIssueContextRequest,
  type LinearIssueContextRequest,
  type TerminalSessionImportRequest,
} from "@octant/contracts";
import type { CodeNewThreadWorkspace } from "@octant/contracts/projects";
import type { PermissionMode } from "@octant/contracts/providers";
import type { ModelPickerSelection } from "@octant/domain";
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useState,
  useSyncExternalStore,
} from "react";
import type { ComposerExtensionSelection } from "./composerExtensionSelection";

export type NewTaskCreateFromSelection =
  | {
      readonly kind: "github";
      readonly request: GithubIssueContextRequest;
      readonly label: string;
    }
  | {
      readonly kind: "linear";
      readonly request: LinearIssueContextRequest;
      readonly label: string;
    }
  | {
      readonly kind: "terminal";
      readonly request: TerminalSessionImportRequest;
      readonly label: string;
    };

export interface NewTaskCodeCheckoutDraft {
  /** The Project the branch, remote and worktree choices were made in. */
  readonly projectId?: string;
  readonly baseBranch: string;
  readonly baseBranchChosen: boolean;
  readonly workspaceOverride?: CodeNewThreadWorkspace;
  readonly worktreeRemote?: string;
  readonly startFromOriginOverride?: boolean;
  /** The models added beside the chosen one, each starting a thread of its own. */
  readonly fanOutModels?: ReadonlyArray<ModelPickerSelection>;
}

export interface NewTaskMentionChip {
  readonly threadId: string;
  readonly title: string;
  readonly mode: ThreadRoute;
  readonly placementLabel: string;
}

export function mentionChipsToDraft(
  chips: ReadonlyArray<{
    readonly threadId: string | { readonly [key: string]: unknown };
    readonly title: string;
    readonly mode: ThreadRoute;
    readonly placementLabel: string;
  }>,
): ReadonlyArray<NewTaskMentionChip> {
  return chips.map((chip) => ({
    threadId: String(chip.threadId),
    title: chip.title,
    mode: chip.mode,
    placementLabel: chip.placementLabel,
  }));
}

export function mentionChipsFromDraft(chips: ReadonlyArray<NewTaskMentionChip>): ReadonlyArray<{
  readonly threadId: ReturnType<typeof decodeMentionableThreadId>;
  readonly title: string;
  readonly mode: ThreadRoute;
  readonly placementLabel: string;
}> {
  const restored: Array<{
    readonly threadId: ReturnType<typeof decodeMentionableThreadId>;
    readonly title: string;
    readonly mode: ThreadRoute;
    readonly placementLabel: string;
  }> = [];
  for (const chip of chips) {
    try {
      restored.push({
        threadId: decodeMentionableThreadId(chip.threadId),
        title: chip.title,
        mode: chip.mode,
        placementLabel: chip.placementLabel,
      });
    } catch {
      continue;
    }
  }
  return restored;
}

/** A restricted draft must never resume with ordinary execution enabled. */
export interface ToolsOffDraft {
  readonly selection?: ModelPickerSelection;
}

export interface NewTaskDrafts {
  /** The window supplies the authority for durable background starts. */
  readonly firstSendHost?: () => Promise<string>;
  readonly readToolsOff: (scope: string) => ToolsOffDraft | undefined;
  readonly writeToolsOff: (scope: string, draft: ToolsOffDraft | undefined) => void;
  /** Drafts' + uses the active composer so it saves linked selections too. */
  readonly saveActive: React.RefObject<(() => void) | null>;
  readonly windowId: string | undefined;
  readonly discardRecovery: (scope: string) => void;
  readonly pendingDiscard: (scope: string) => Promise<void> | undefined;
  readonly read: (scope: string) => string;
  readonly write: (scope: string, text: string) => void;
  readonly readImages: (scope: string) => ReadonlyArray<File>;
  readonly writeImages: (scope: string, files: ReadonlyArray<File>) => void;
  readonly readCreateFrom: (scope: string) => NewTaskCreateFromSelection | undefined;
  readonly writeCreateFrom: (
    scope: string,
    selection: NewTaskCreateFromSelection | undefined,
  ) => void;
  readonly readCodeCheckout: (scope: string) => NewTaskCodeCheckoutDraft | undefined;
  readonly writeCodeCheckout: (
    scope: string,
    checkout: NewTaskCodeCheckoutDraft | undefined,
  ) => void;
  /**
   * The level the person picked for a draft with a folder binding; a draft
   * with none follows its Project. It goes where the draft goes: into Saved
   * drafts, with a start that stays, or back with a message that never started.
   */
  readonly readAccessMode: (scope: string) => PermissionMode | undefined;
  readonly writeAccessMode: (scope: string, mode: PermissionMode | undefined) => void;
  readonly readMentionChips: (scope: string) => ReadonlyArray<NewTaskMentionChip>;
  readonly writeMentionChips: (scope: string, chips: ReadonlyArray<NewTaskMentionChip>) => void;
  readonly readExtensionReceipts: (scope: string) => ReadonlyArray<ComposerExtensionSelection>;
  readonly writeExtensionReceipts: (
    scope: string,
    receipts: ReadonlyArray<ComposerExtensionSelection>,
  ) => void;
  /**
   * Whether the draft's Environment card is open. It is the draft's, not its
   * pane's: a Project chosen from the question moves the window, and every
   * pane mounts again.
   */
  readonly readEnvironmentOpen: (scope: string) => boolean;
  readonly writeEnvironmentOpen: (scope: string, open: boolean) => void;
  /** Monotonic counter for a scope, incremented on edits and resets. */
  readonly generation: (scope: string) => number;
  readonly bumpGeneration: (scope: string) => void;
  readonly subscribe: (onStoreChange: () => void) => () => void;
}

const NO_IMAGES: ReadonlyArray<File> = [];

function sameDraftFiles(left: ReadonlyArray<File>, right: ReadonlyArray<File>): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  return left.every((file, index) => file === right[index]);
}

function sameCodeCheckout(
  left: NewTaskCodeCheckoutDraft | undefined,
  right: NewTaskCodeCheckoutDraft | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.projectId === right.projectId &&
    left.baseBranch === right.baseBranch &&
    left.baseBranchChosen === right.baseBranchChosen &&
    left.workspaceOverride === right.workspaceOverride &&
    left.worktreeRemote === right.worktreeRemote &&
    left.startFromOriginOverride === right.startFromOriginOverride &&
    left.fanOutModels === right.fanOutModels
  );
}

export function createNewTaskDrafts(windowId?: string): NewTaskDrafts {
  const drafts = new Map<string, string>();
  const discards = new Map<string, Promise<void>>();
  const images = new Map<string, ReadonlyArray<File>>();
  const createFrom = new Map<string, NewTaskCreateFromSelection>();
  const codeCheckouts = new Map<string, NewTaskCodeCheckoutDraft>();
  const accessModes = new Map<string, PermissionMode>();
  const mentionChips = new Map<string, ReadonlyArray<NewTaskMentionChip>>();
  const extensionReceipts = new Map<string, ReadonlyArray<ComposerExtensionSelection>>();
  const toolsOff = new Map<string, ToolsOffDraft>();
  const environmentOpen = new Set<string>();
  const generations = new Map<string, number>();
  const listeners = new Set<() => void>();
  const bump = (scope: string) => {
    generations.set(scope, (generations.get(scope) ?? 0) + 1);
  };
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    windowId,
    discardRecovery: (scope) => {
      if (globalThis.indexedDB === undefined) return;
      const done = Promise.all([discards.get(scope), import("./composerStashStore")])
        .then(([, { discardComposerNewTaskRecovery }]) =>
          discardComposerNewTaskRecovery(scope, windowId),
        )
        .catch(() => undefined);
      discards.set(scope, done);
      void done.then(() => {
        if (discards.get(scope) === done) discards.delete(scope);
      });
    },
    pendingDiscard: (scope) => discards.get(scope),
    saveActive: { current: null },
    read: (scope) => drafts.get(scope) ?? "",
    write: (scope, text) => {
      const current = drafts.get(scope) ?? "";
      if (text === current) return;
      if (text.length === 0) drafts.delete(scope);
      else drafts.set(scope, text);
      bump(scope);
      notify();
    },
    readImages: (scope) => images.get(scope) ?? NO_IMAGES,
    writeImages: (scope, files) => {
      const current = images.get(scope) ?? NO_IMAGES;
      if (sameDraftFiles(current, files)) return;
      if (files.length === 0) images.delete(scope);
      else images.set(scope, files);
      bump(scope);
      notify();
    },
    readCreateFrom: (scope) => createFrom.get(scope),
    writeCreateFrom: (scope, selection) => {
      if (selection === undefined) createFrom.delete(scope);
      else createFrom.set(scope, selection);
    },
    readCodeCheckout: (scope) => codeCheckouts.get(scope),
    // A draft's Environment card follows the Where choice as it changes, so a
    // change is announced; the composer writes the same choice on every
    // render of its own state, and that announces nothing.
    writeCodeCheckout: (scope, checkout) => {
      if (sameCodeCheckout(codeCheckouts.get(scope), checkout)) return;
      if (checkout === undefined) codeCheckouts.delete(scope);
      else codeCheckouts.set(scope, checkout);
      notify();
    },
    readAccessMode: (scope) => accessModes.get(scope),
    writeAccessMode: (scope, mode) => {
      if (accessModes.get(scope) === mode) return;
      if (mode === undefined) accessModes.delete(scope);
      else accessModes.set(scope, mode);
      notify();
    },
    readMentionChips: (scope) => mentionChips.get(scope) ?? [],
    writeMentionChips: (scope, chips) => {
      if (chips.length === 0) mentionChips.delete(scope);
      else mentionChips.set(scope, chips);
    },
    readExtensionReceipts: (scope) => extensionReceipts.get(scope) ?? [],
    writeExtensionReceipts: (scope, receipts) => {
      if (receipts.length === 0) extensionReceipts.delete(scope);
      else extensionReceipts.set(scope, receipts);
    },
    readToolsOff: (scope) => toolsOff.get(scope),
    writeToolsOff: (scope, draft) => {
      if (draft === toolsOff.get(scope)) return;
      if (draft === undefined) toolsOff.delete(scope);
      else toolsOff.set(scope, draft);
      bump(scope);
      notify();
    },
    readEnvironmentOpen: (scope) => environmentOpen.has(scope),
    writeEnvironmentOpen: (scope, open) => {
      if (environmentOpen.has(scope) === open) return;
      if (open) environmentOpen.add(scope);
      else environmentOpen.delete(scope);
      notify();
    },
    generation: (scope) => generations.get(scope) ?? 0,
    bumpGeneration: bump,
    subscribe: (onStoreChange) => {
      listeners.add(onStoreChange);
      return () => {
        listeners.delete(onStoreChange);
      };
    },
  };
}

export const NewTaskDraftsContext = createContext<NewTaskDrafts | undefined>(undefined);
export const NewTaskDraftScopeContext = createContext<string | undefined>(undefined);

function discardNewTaskDraftScope(
  drafts: NewTaskDrafts,
  scope: string,
  recovery: "discard" | "replace" = "discard",
): void {
  if (recovery === "discard") drafts.discardRecovery(scope);
  drafts.bumpGeneration(scope);
  drafts.write(scope, "");
  drafts.writeImages(scope, []);
  drafts.writeCreateFrom(scope, undefined);
  drafts.writeCodeCheckout(scope, undefined);
  drafts.writeAccessMode(scope, undefined);
  drafts.writeMentionChips(scope, []);
  drafts.writeExtensionReceipts(scope, []);
  drafts.writeToolsOff(scope, undefined);
  drafts.writeEnvironmentOpen(scope, false);
}

/**
 * The scope New thread's draft is kept under: one per mode in the window, not
 * one per pane. The draft stays in the window until it is sent or discarded
 * (maintainer decision, 2026-12-05); keyed by its pane, it was dropped as soon
 * as that pane showed a thread, and pressing New thread again started empty.
 */
export function newThreadDraftScope(mode: ThreadRoute): string {
  return `${mode}:new-thread`;
}

/** Whether the window's New thread draft in this mode holds anything the person put there. */
export function newThreadDraftHasContent(
  drafts: NewTaskDrafts | undefined,
  mode: ThreadRoute,
): boolean {
  if (drafts === undefined) return false;
  const scope = newThreadDraftScope(mode);
  return (
    drafts.readToolsOff(scope) !== undefined ||
    drafts.read(scope).trim().length > 0 ||
    drafts.readImages(scope).length > 0 ||
    drafts.readCreateFrom(scope) !== undefined ||
    drafts.readMentionChips(scope).length > 0 ||
    drafts.readExtensionReceipts(scope).length > 0
  );
}

/** A sidebar restore replaces recovery in the same transaction that consumes the saved draft. */
export function discardNewThreadDraft(
  drafts: NewTaskDrafts | undefined,
  mode: ThreadRoute,
  recovery: "discard" | "replace" = "discard",
): void {
  const scope = newThreadDraftScope(mode);
  composerTextReplaced(newTaskTypedScope(scope), "");
  if (drafts !== undefined) discardNewTaskDraftScope(drafts, scope, recovery);
}

/**
 * Drop a pane's persisted new-task text and images after that pane is
 * permanently closed. Settings unmounts leave the store alone so the same
 * draft comes back; a later default pane can reuse this pane id.
 */
export function discardNewTaskDraftForPane(
  drafts: NewTaskDrafts | undefined,
  mode: ThreadRoute,
  paneId: string,
): void {
  if (drafts === undefined) return;
  discardNewTaskDraftScope(drafts, `${mode}:${paneId}`);
  if (mode === THREAD_ROUTE.text) discardNewTaskDraftScope(drafts, welcomeDraftScope(paneId));
}

/** Drop a Project overview draft when its surface closes. */
export function discardNewTaskDraftForOverview(
  drafts: NewTaskDrafts | undefined,
  mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.folder,
  projectId: string,
): void {
  if (drafts === undefined) return;
  discardNewTaskDraftScope(drafts, overviewDraftScope(mode, projectId));
}

export interface ProjectOverviewDraftRef {
  readonly mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.folder;
  readonly projectId: string;
}

export interface PaneDraftRef {
  readonly mode: ThreadRoute;
  readonly paneId: string;
}

/**
 * Drafts to drop after a committed workspace update. Settings remounts start
 * from an empty previous list and therefore keep every current draft. An
 * optimistic preview reuses the committed version, so a refused open or close
 * can roll the surface back without this treating the preview as a permanent
 * drop.
 */
function committedDraftsToDiscard<T>(
  previous: ReadonlyArray<T>,
  next: ReadonlyArray<T>,
  keyOf: (surface: T) => string,
  previousCommit?: string | number,
  nextCommit?: string | number,
): ReadonlyArray<T> {
  if (
    previousCommit === undefined ||
    nextCommit === undefined ||
    String(previousCommit) === String(nextCommit)
  ) {
    return [];
  }
  const remaining = new Set(next.map(keyOf));
  const dropped: T[] = [];
  const seen = new Set<string>();
  for (const surface of previous) {
    const key = keyOf(surface);
    if (remaining.has(key) || seen.has(key)) continue;
    seen.add(key);
    dropped.push(surface);
  }
  return dropped;
}

/** Overview drafts to drop when that Project is no longer open in any pane. */
export function projectOverviewDraftsToDiscard(
  previous: ReadonlyArray<ProjectOverviewDraftRef>,
  next: ReadonlyArray<ProjectOverviewDraftRef>,
  previousCommit?: string | number,
  nextCommit?: string | number,
): ReadonlyArray<ProjectOverviewDraftRef> {
  return committedDraftsToDiscard(
    previous,
    next,
    (surface) => `${surface.mode}:${surface.projectId}`,
    previousCommit,
    nextCommit,
  );
}

/**
 * Draft-thread and welcome drafts to drop when that pane is no longer a
 * start composer. Opening a thread replaces the draft without closing the
 * pane, so a later default composer can reuse this pane id.
 */
export function paneDraftsToDiscard(
  previous: ReadonlyArray<PaneDraftRef>,
  next: ReadonlyArray<PaneDraftRef>,
  previousCommit?: string | number,
  nextCommit?: string | number,
): ReadonlyArray<PaneDraftRef> {
  return committedDraftsToDiscard(
    previous,
    next,
    (surface) => `${surface.mode}:${surface.paneId}`,
    previousCommit,
    nextCommit,
  );
}

const emptySubscribe = () => () => {};

/**
 * Keep a pane's unsent text while navigation temporarily unmounts its composer.
 *
 * The shared map is the source of truth when a scope is present: writes go
 * there immediately, and the live composer reloads when the scope changes or
 * the store is cleared. Create can open the new thread and unmount this
 * composer before React would flush a deferred write, and a later remount
 * would otherwise restore the submitted prompt.
 */
export function useNewTaskPrompt(promptScope?: string) {
  const drafts = useContext(NewTaskDraftsContext);
  const composerScope = useContext(NewTaskDraftScopeContext);
  const scope = promptScope ?? composerScope;
  const stored = useSyncExternalStore(
    drafts?.subscribe ?? emptySubscribe,
    () => (scope === undefined || drafts === undefined ? "" : drafts.read(scope)),
    () => "",
  );
  const [local, setLocal] = useState("");
  const prompt = drafts !== undefined && scope !== undefined ? stored : local;
  const setPrompt = useCallback(
    (update: string | ((current: string) => string)) => {
      if (scope !== undefined && drafts !== undefined) {
        const current = drafts.read(scope);
        drafts.write(scope, typeof update === "function" ? update(current) : update);
        return;
      }
      setLocal((current) => (typeof update === "function" ? update(current) : update));
    },
    [drafts, scope],
  );
  return [prompt, setPrompt] as const;
}

/** The level the person picked for this draft's thread, kept with the draft as its text is. */
export function useNewTaskAccessMode() {
  const drafts = useContext(NewTaskDraftsContext);
  const scope = useContext(NewTaskDraftScopeContext);
  const read = () =>
    scope === undefined || drafts === undefined ? undefined : drafts.readAccessMode(scope);
  const stored = useSyncExternalStore(drafts?.subscribe ?? emptySubscribe, read, read);
  const [local, setLocal] = useState<PermissionMode>();
  const pick = useCallback(
    (mode: PermissionMode | undefined) => {
      if (scope === undefined || drafts === undefined) setLocal(mode);
      else drafts.writeAccessMode(scope, mode);
    },
    [drafts, scope],
  );
  return [drafts !== undefined && scope !== undefined ? stored : local, pick] as const;
}

/** The typed-text provenance scope corresponding to a new-task draft scope. */
export function newTaskTypedScope(scope: string): string {
  return `new-task:${scope}`;
}

/**
 * The draft a new-task prompt holds, as the typed-text notes know it: the draft
 * scope the prompt is stored under, so a prompt shown again after navigating
 * away keeps the person's typing, and no other composer shares it.
 */
export function useNewTaskTypedScope(): string {
  const scope = useContext(NewTaskDraftScopeContext);
  const own = useId();
  return scope === undefined ? `composer:${own}` : newTaskTypedScope(scope);
}
